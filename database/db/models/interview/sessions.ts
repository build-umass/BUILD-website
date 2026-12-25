import type { Prisma } from "@prisma/client";
import type { NextApiRequest } from "next";
import { z } from "zod";
import type { CandidateRole } from "../../../../src/types/ats";
import type { PortalIdentity, SignInRequest } from "../../../../src/types/interview";
import { InterviewError } from "../../../../src/server/interview/http";
import { prisma } from "../../prisma";
import { credentialKey, scopedDigest, sessionDigest, sessionToken, verifyInterviewerPassword } from "./credentials";
import { enforceLoginLimits } from "./login-limits";
import { withInterviewPeriod } from "./transactions";

export const signInSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("candidate"), code: z.string().regex(/^\d{7}$/) }).strict(),
  z.object({ kind: z.literal("interviewer"), email: z.string().trim().toLowerCase().max(254).pipe(z.email()), password: z.string().min(1).max(1024) }).strict(),
]);

type ActiveSession = { sessionId: string; expiresAt: Date };
export type CandidatePortalSession = ActiveSession & {
  kind: "candidate"; participationId: string; periodId: string; role: CandidateRole;
};
export type InterviewerPortalSession = ActiveSession & {
  kind: "interviewer"; interviewerId: string; name: string; permittedRoles: CandidateRole[];
};
export type PortalSession = CandidatePortalSession | InterviewerPortalSession;

function cookieName() {
  return process.env.NODE_ENV === "production" ? "__Host-build-interview" : "build-interview";
}

export function portalCookie(token: string, expiresAt: Date): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  const expires = token ? `; Expires=${expiresAt.toUTCString()}` : "; Max-Age=0";
  return `${cookieName()}=${token}; Path=/; HttpOnly; SameSite=Strict${secure}${expires}`;
}

const sessionSelect = {
  id: true, expiresAt: true, invitationVersion: true,
  participation: {
    select: {
      id: true, periodId: true, role: true,
      invitation: { select: { version: true, expiresAt: true, revokedAt: true } },
      person: { select: { period: { select: { candidateAccessEndsAt: true } } } },
    },
  },
  interviewer: { select: { id: true, name: true, permittedRoles: true, disabledAt: true } },
} as const satisfies Prisma.InterviewPortalSessionSelect;

async function readSession(
  db: Prisma.TransactionClient,
  where: Prisma.InterviewPortalSessionWhereInput,
  now = new Date(),
): Promise<PortalSession | null> {
  const session = await db.interviewPortalSession.findFirst({
    where: { ...where, revokedAt: null, expiresAt: { gt: now } },
    select: sessionSelect,
  });
  if (!session) return null;
  const { interviewer, participation } = session;
  if (interviewer && !interviewer.disabledAt) {
    return {
      kind: "interviewer", sessionId: session.id, expiresAt: session.expiresAt,
      interviewerId: interviewer.id, name: interviewer.name, permittedRoles: interviewer.permittedRoles,
    };
  }
  const invitation = participation?.invitation;
  if (!participation || !invitation || invitation.revokedAt || session.invitationVersion !== invitation.version) return null;
  const expiresAt = new Date(Math.min(session.expiresAt.getTime(), invitation.expiresAt.getTime(),
    participation.person.period.candidateAccessEndsAt.getTime()));
  if (expiresAt <= now) return null;
  return {
    kind: "candidate", sessionId: session.id, expiresAt, participationId: participation.id,
    periodId: participation.periodId, role: participation.role,
  };
}

export async function getPortalSession(req: NextApiRequest): Promise<PortalSession | null> {
  const token = req.cookies[cookieName()];
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null;
  return readSession(prisma, { tokenDigest: sessionDigest(token) });
}

export function recheckPortalSession(tx: Prisma.TransactionClient, principal: PortalSession): Promise<PortalSession | null> {
  return readSession(tx, { id: principal.sessionId });
}

export function portalIdentity(session: PortalSession): PortalIdentity {
  const expiresAt = session.expiresAt.toISOString();
  if (session.kind === "candidate") return { kind: "candidate", role: session.role, expiresAt };
  return { kind: "interviewer", name: session.name, permittedRoles: session.permittedRoles, expiresAt };
}

export async function revokePortalSession(req: NextApiRequest): Promise<void> {
  const token = req.cookies[cookieName()];
  if (token && /^[A-Za-z0-9_-]{43}$/.test(token)) {
    await prisma.interviewPortalSession.updateMany({
      where: { tokenDigest: sessionDigest(token), revokedAt: null }, data: { revokedAt: new Date() },
    });
  }
}

function invalidCredentials(): never {
  throw new InterviewError(401, "UNAUTHORIZED", "Sign-in failed");
}

export async function signInPortal(data: SignInRequest, source: string, clock = () => new Date()) {
  const key = credentialKey();
  const token = sessionToken();
  const tokenDigest = sessionDigest(token);
  const credential = data.kind === "candidate" ? data.code : data.email.trim().toLowerCase();
  const digest = scopedDigest(key, data.kind === "candidate" ? "invitation" : "interviewer-login", credential);
  await enforceLoginLimits(data.kind, source, digest, key, clock());

  if (data.kind === "candidate") {
    const match = await prisma.interviewInvitation.findUnique({
      where: { codeDigest: digest }, select: { participation: { select: { periodId: true } } },
    });
    if (!match) return invalidCredentials();
    return withInterviewPeriod(match.participation.periodId, async (tx, period) => {
      const invitation = await tx.interviewInvitation.findUnique({
        where: { codeDigest: digest }, include: { participation: { select: { id: true, role: true, periodId: true } } },
      });
      if (!invitation || invitation.revokedAt || invitation.participation.periodId !== period.id) return invalidCredentials();
      const expiresAt = new Date(Math.min(invitation.expiresAt.getTime(), period.candidateAccessEndsAt.getTime()));
      if (expiresAt <= clock()) return invalidCredentials();
      await tx.interviewPortalSession.create({ data: {
        participationId: invitation.participationId, invitationVersion: invitation.version, tokenDigest, expiresAt,
      } });
      return { token, identity: { kind: "candidate", role: invitation.participation.role, expiresAt: expiresAt.toISOString() } satisfies PortalIdentity };
    });
  }

  const account = await prisma.interviewer.findUnique({ where: { normalizedEmail: credential } });
  const match = await verifyInterviewerPassword(data.password, account?.passwordHash);
  if (!match || !account || account.disabledAt) return invalidCredentials();
  return prisma.$transaction(async (tx) => {
    const [active] = await tx.$queryRaw<Pick<typeof account, "id" | "passwordHash" | "disabledAt" | "name" | "permittedRoles">[]>`
      SELECT id, "passwordHash", "disabledAt", name, "permittedRoles"::text[] AS "permittedRoles" FROM interviewers WHERE id = ${account.id} FOR UPDATE
    `;
    if (!active || active.disabledAt || active.passwordHash !== account.passwordHash) return invalidCredentials();
    const expiresAt = new Date(clock().getTime() + 8 * 60 * 60 * 1000);
    await tx.interviewPortalSession.create({ data: { interviewerId: account.id, tokenDigest, expiresAt } });
    return { token, identity: { kind: "interviewer", name: active.name, permittedRoles: active.permittedRoles, expiresAt: expiresAt.toISOString() } satisfies PortalIdentity };
  });
}
