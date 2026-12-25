import { Prisma } from "@prisma/client";
import { z } from "zod";
import { InterviewError } from "../../../../src/server/interview/http";
import { INTERVIEW_ROLES, type InterviewersResponse, type InterviewerView, type SaveInterviewerRequest } from "../../../../src/types/interview";
import { prisma } from "../../prisma";
import { hashInterviewerPassword } from "./credentials";
import { advanceInputRevision, lockPeriodCatalog, lockPeriods } from "./transactions";

const id = z.string().min(1).max(128);
const version = z.number().int().positive();
const name = z.string().trim().min(1).max(120);
const password = z.string().min(15).max(1024);
const permittedRoles = z.array(z.enum(INTERVIEW_ROLES)).min(1).max(2)
  .refine((roles) => new Set(roles).size === roles.length, "Choose each role once");

export const saveInterviewerSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("create"), name, email: z.string().trim().toLowerCase().max(254).pipe(z.email()), password, permittedRoles, periodId: id.optional() }).strict(),
  z.object({ action: z.literal("update"), interviewerId: id, expectedVersion: version, name: name.optional(), password: password.optional(), permittedRoles: permittedRoles.optional() }).strict(),
  z.object({ action: z.literal("disable"), interviewerId: id, expectedVersion: version, confirm: z.literal(true) }).strict(),
  z.object({ action: z.literal("set-roster"), interviewerId: id, expectedVersion: version, rostered: z.boolean(), periodId: id }).strict(),
]);

const viewFields = {
  id: true, name: true, normalizedEmail: true, permittedRoles: true, disabledAt: true, version: true,
} as const satisfies Prisma.InterviewerSelect;

function toView(account: Prisma.InterviewerGetPayload<{ select: typeof viewFields }>, rostered: boolean): InterviewerView {
  return {
    id: account.id, name: account.name, email: account.normalizedEmail, permittedRoles: account.permittedRoles,
    disabledAt: account.disabledAt?.toISOString() ?? null, rostered, version: account.version,
  };
}

export async function listInterviewers(): Promise<InterviewersResponse> {
  return prisma.$transaction(async (tx) => {
    const period = await tx.interviewPeriod.findFirst({ where: { isOpen: true }, select: { id: true } });
    const accounts = await tx.interviewer.findMany({
      select: {
        ...viewFields,
        roster: { where: { periodId: period?.id ?? "", removedAt: null }, select: { periodId: true } },
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
    return { interviewers: accounts.map((account) => toView(account, account.roster.length > 0)), periodId: period?.id ?? null };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}

export async function saveInterviewer(data: SaveInterviewerRequest): Promise<InterviewerView> {
  const passwordHash = "password" in data && data.password ? await hashInterviewerPassword(data.password) : undefined;
  try {
    return await prisma.$transaction(async (tx) => {
      await lockPeriodCatalog(tx);
      const periods = await lockPeriods(tx);
      const open = periods.find((period) => period.isOpen);
      if (data.action === "create") {
        if (data.periodId && data.periodId !== open?.id) {
          throw new InterviewError(409, "STALE_PERIOD", "The open interview period changed");
        }
        const account = await tx.interviewer.create({
          data: { name: data.name, normalizedEmail: data.email.trim().toLowerCase(), passwordHash: passwordHash!, permittedRoles: data.permittedRoles },
          select: viewFields,
        });
        if (data.periodId) {
          await tx.interviewRoster.create({ data: { periodId: data.periodId, interviewerId: account.id } });
          await advanceInputRevision(tx, data.periodId);
        }
        return toView(account, Boolean(data.periodId));
      }

      const [lock] = await tx.$queryRaw<{ id: string }[]>`SELECT id FROM interviewers WHERE id = ${data.interviewerId} FOR UPDATE`;
      if (!lock) throw new InterviewError(404, "INTERVIEWER_NOT_FOUND", "Interviewer not found");
      const current = await tx.interviewer.findUniqueOrThrow({
        where: { id: data.interviewerId },
        select: { ...viewFields, roster: { where: { removedAt: null }, select: { periodId: true } } },
      });
      if (current.version !== data.expectedVersion) {
        throw new InterviewError(409, "STALE_INTERVIEWER", "The interviewer changed. Refresh and try again.");
      }
      if (current.disabledAt) throw new InterviewError(409, "INTERVIEWER_DISABLED", "This interviewer is disabled");
      const rolesRemoved = data.action === "update" && data.permittedRoles
        ? current.permittedRoles.filter((role) => !data.permittedRoles!.includes(role))
        : [];
      if (rolesRemoved.length || data.action === "disable" || (data.action === "set-roster" && !data.rostered)) {
        const unresolved = await tx.interviewBooking.findMany({
          where: {
            interviewerId: current.id,
            status: { in: ["SCHEDULED", "IN_PROGRESS"] },
            ...(rolesRemoved.length ? { role: { in: rolesRemoved } } : {}),
            ...(data.action === "set-roster" ? { periodId: data.periodId } : {}),
          },
          orderBy: { id: "asc" },
          select: { id: true },
        });
        if (unresolved.length) {
          throw new InterviewError(409, "UNRESOLVED_INTERVIEWS", "Resolve these scheduled or in-progress interviews first",
            { bookingIds: unresolved.map(({ id }) => id) });
        }
      }

      const now = new Date();
      let rostered = current.roster.some(({ periodId }) => periodId === open?.id);
      const affected = new Set<string>();
      if (data.action === "set-roster") {
        if (data.periodId !== open?.id) throw new InterviewError(409, "STALE_PERIOD", "The open interview period changed");
        if (data.rostered !== rostered) {
          if (data.rostered) {
            await tx.interviewRoster.upsert({
              where: { periodId_interviewerId: { periodId: data.periodId, interviewerId: current.id } },
              create: { periodId: data.periodId, interviewerId: current.id },
              update: { removedAt: null },
            });
          } else {
            await tx.interviewRoster.update({
              where: { periodId_interviewerId: { periodId: data.periodId, interviewerId: current.id } },
              data: { removedAt: now },
            });
          }
          rostered = data.rostered;
          affected.add(data.periodId);
        }
      } else if (data.action === "disable" || data.permittedRoles || (data.name && data.name !== current.name)) {
        current.roster.forEach(({ periodId }) => affected.add(periodId));
      }

      const account = await tx.interviewer.update({
        where: { id: current.id },
        data: {
          version: { increment: 1 },
          ...(data.action === "disable" ? { disabledAt: now } : {}),
          ...(data.action === "update" ? { name: data.name, permittedRoles: data.permittedRoles, passwordHash } : {}),
        },
        select: viewFields,
      });

      if (data.action === "disable" || passwordHash) {
        await tx.interviewPortalSession.updateMany({
          where: { interviewerId: current.id, revokedAt: null }, data: { revokedAt: now },
        });
      }
      for (const period of periods) {
        if (affected.has(period.id)) await advanceInputRevision(tx, period.id);
      }
      return toView(account, rostered && data.action !== "disable");
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new InterviewError(409, "DUPLICATE_INTERVIEWER", "An interviewer already uses that email");
    }
    throw error;
  }
}
