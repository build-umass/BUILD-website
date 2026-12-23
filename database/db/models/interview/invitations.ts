import type { InterviewPeriod, Prisma } from "@prisma/client";
import { z } from "zod";
import { interviewOrigin } from "../../../../src/server/interview/feature";
import { InterviewError } from "../../../../src/server/interview/http";
import type { CandidateRole } from "../../../../src/types/ats";
import {
  INTERVIEW_ROLES, type DeliveryStatus, type InvitationBatchRequest,
  type InvitationBatchResponse, type InvitationDeliveryResponse,
} from "../../../../src/types/interview";
import { prisma } from "../../prisma";
import { getDefaultEmailTemplates, isEmailConfigured } from "../ats-email";
import { createInvitationCode, credentialKey, deliveryKey, encryptInvitationCode, scopedDigest } from "./credentials";
import { lockPeriodCatalog, lockPeriods } from "./transactions";

const maxBatch = 10;
const periodId = z.string().min(1).max(128).optional();
const historicalStatuses = { sent: "SENT", sending: "SENDING", uncertain: "UNCERTAIN" } as const;
type InvitationOptions = { clock?: () => Date; drawCode?: () => string };
type InvitationPayload = {
  role: CandidateRole;
  fullName: string;
  portalUrl: string;
  subjectTemplate: string;
  bodyTemplate: string;
  bodyFormat?: "formatted-v1" | "formatted-v2";
};

export const invitationBatchSchema = z.union([
  z.object({ kind: z.literal("interview"), action: z.literal("send").optional(), expectedPeriodId: periodId }).strict(),
  z.object({
    kind: z.literal("interview"), action: z.literal("reissue"), confirm: z.literal(true), expectedPeriodId: periodId,
    application: z.object({ role: z.enum(INTERVIEW_ROLES), applicationId: z.string().min(1).max(128) }).strict(),
  }).strict(),
]);

function applicationKey(role: string, id: string): string {
  return `${role}:${id}`;
}

export function invitationEventKey(participationId: string): string {
  return `invitation:${participationId}`;
}
export function invitationCipherContext(participationId: string, revision: number): string {
  return `${invitationEventKey(participationId)}:${revision}`;
}
export const invitationPayloadSchema = z.object({
  role: z.enum(INTERVIEW_ROLES), fullName: z.string(), portalUrl: z.url(), subjectTemplate: z.string(), bodyTemplate: z.string(),
  bodyFormat: z.enum(["formatted-v1", "formatted-v2"]).optional(),
}).strict();

async function readEligible(tx: Prisma.TransactionClient, periodId: string) {
  const selection = {
    id: true, email: true, fullName: true, createdAt: true,
    interviewParticipations: { where: { periodId }, select: {
      id: true, invitation: { select: { version: true, codeDigest: true, revokedAt: true } },
    } },
  } as const;
  const [pms, sds, legacy] = await Promise.all([
    tx.productManager.findMany({ where: { stage: "INTERVIEW" }, select: selection }),
    tx.softwareDeveloper.findMany({ where: { stage: "INTERVIEW" }, select: selection }),
    tx.atsEmailDelivery.findMany({
      where: { kind: "interview", status: { in: Object.keys(historicalStatuses) } },
      select: { role: true, applicationId: true, status: true, updatedAt: true },
    }),
  ]);
  const legacyByApplication = new Map(legacy.map((item) => [applicationKey(item.role, item.applicationId), item]));
  return [
    ...pms.map((item) => ({ ...item, role: "product_manager" as const })),
    ...sds.map((item) => ({ ...item, role: "software_developer" as const })),
  ].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.role.localeCompare(b.role) || a.id.localeCompare(b.id))
    .map(({ interviewParticipations, ...item }) => ({
      ...item, participation: interviewParticipations[0], legacy: legacyByApplication.get(applicationKey(item.role, item.id)),
    }));
}

type EligibleApplication = Awaited<ReturnType<typeof readEligible>>[number];

function counts(applications: EligibleApplication[]) {
  const eligibleByRole = { product_manager: 0, software_developer: 0 };
  const distinct = new Set<string>();
  for (const { email, role } of applications) {
    eligibleByRole[role]++;
    distinct.add(email.trim().toLowerCase());
  }
  return { eligibleByRole, distinctPeople: distinct.size };
}

function mayAutomaticallyInvite(application: EligibleApplication) {
  return !application.participation?.invitation && !application.legacy;
}

export async function listInvitationDelivery(): Promise<InvitationDeliveryResponse> {
  return prisma.$transaction(async (tx) => {
    const period = await tx.interviewPeriod.findFirst({ where: { isOpen: true }, select: { id: true, name: true } });
    if (!period) return {
      periodId: null, periodName: null, deliveries: [], eligibleByRole: { product_manager: 0, software_developer: 0 }, distinctPeople: 0,
    };
    const eligible = await readEligible(tx, period.id);
    const participatingIds = eligible.flatMap(({ participation }) => participation ? [participation.id] : []);
    const notices = await tx.interviewNotification.findMany({
      where: { kind: "INVITATION", participationId: { in: participatingIds } },
      orderBy: [{ revision: "desc" }, { id: "asc" }],
      distinct: ["participationId"],
      select: { participationId: true, status: true, updatedAt: true },
    });
    const statusByParticipation = new Map(notices.map((notice) => [notice.participationId, notice]));
    return {
      periodId: period.id, periodName: period.name, ...counts(eligible),
      deliveries: eligible.flatMap(({ id, role, fullName, participation, legacy }) => {
        const notice = participation ? statusByParticipation.get(participation.id) : undefined;
        const status: DeliveryStatus | undefined = notice?.status ?? historicalStatuses[legacy?.status as keyof typeof historicalStatuses];
        const updatedAt = notice?.updatedAt ?? legacy?.updatedAt;
        if (!status || !updatedAt) return [];
        return [{ role, applicationId: id, fullName, status, updatedAt: updatedAt.toISOString() }];
      }),
    };
  }, { isolationLevel: "RepeatableRead" });
}

async function issue(
  tx: Prisma.TransactionClient, period: InterviewPeriod, application: EligibleApplication,
  key: Buffer, encryptionKey: Buffer, portalUrl: string, now: Date, draw: () => string,
) {
  const { role, id, fullName } = application;
  const email = application.email.trim();
  const normalizedEmail = email.toLowerCase();
  const person = await tx.interviewPerson.upsert({
    where: { periodId_normalizedEmail: { periodId: period.id, normalizedEmail } },
    create: { periodId: period.id, normalizedEmail },
    update: {},
  });
  const participation = application.participation ?? await tx.interviewParticipation.create({
    data: {
      periodId: period.id, personId: person.id, role,
      ...(role === "product_manager" ? { productManagerId: id } : { softwareDeveloperId: id }),
    },
    select: { id: true },
  });
  const previous = application.participation?.invitation;
  const revision = (previous?.version ?? 0) + 1;
  const eventKey = invitationEventKey(participation.id);
  // Issuance across periods holds the catalog lock while selecting a unique code.
  let material: { codeDigest: string; ciphertext: Uint8Array<ArrayBuffer> } | undefined;
  for (let attempt = 0; attempt < 20; attempt++) {
    const code = draw();
    if (!/^\d{7}$/.test(code)) throw new Error("Invalid invitation generator output");
    const codeDigest = scopedDigest(key, "invitation", code);
    const collision = await tx.interviewInvitation.findUnique({ where: { codeDigest }, select: { participationId: true } });
    // Include earlier, superseded codes in the collision check so a reissued
    // code cannot accidentally restore a previously revoked credential.
    if (!collision && await reserveCodeDigest(tx, codeDigest, now)) {
      material = { codeDigest, ciphertext: encryptInvitationCode(code, encryptionKey, invitationCipherContext(participation.id, revision)) };
      break;
    }
  }
  if (!material) throw new InterviewError(503, "INVITATION_CODE_UNAVAILABLE", "Unable to allocate an invitation code");
  const expiresAt = period.candidateAccessEndsAt;
  const credential = { codeDigest: material.codeDigest, version: revision, issuedAt: now, expiresAt, revokedAt: null };
  await tx.interviewInvitation.upsert({
    where: { participationId: participation.id },
    create: { participationId: participation.id, ...credential },
    update: credential,
  });
  if (previous) {
    await tx.interviewPortalSession.updateMany({
      where: { participationId: participation.id, revokedAt: null }, data: { revokedAt: now },
    });
    await tx.interviewNotification.updateMany({
      where: { eventKey, status: { in: ["PENDING", "FAILED"] } }, data: { status: "SUPPRESSED" },
    });
    await tx.interviewInvitationSecret.deleteMany({ where: { notification: { eventKey } } });
  }
  const savedTemplate = await tx.atsEmailTemplate.findUnique({
    where: { role_kind: { role, kind: "interview" } }, select: { subject: true, body: true },
  });
  const template = savedTemplate ?? getDefaultEmailTemplates().find((entry) => entry.role === role && entry.kind === "interview")!;
  const payload: InvitationPayload = {
    role, fullName, portalUrl, subjectTemplate: template.subject, bodyTemplate: template.body, bodyFormat: "formatted-v2",
  };
  await tx.interviewNotification.create({
    data: {
      eventKey, revision, kind: "INVITATION", participationId: participation.id,
      recipientKey: `candidate:${participation.id}`, recipientEmail: email, availableAt: now, payload,
      secret: { create: { ciphertext: material.ciphertext, expiresAt } },
    },
    select: { id: true },
  });
}

// Keep historical digests out of notification payloads. Retire each seven-digit
// code permanently under its current credential key.
async function reserveCodeDigest(tx: Prisma.TransactionClient, key: string, now: Date): Promise<boolean> {
  const { count } = await tx.interviewIssuedCode.createMany({
    data: [{ digest: key, issuedAt: now }], skipDuplicates: true,
  });
  return count === 1;
}

export async function queueInterviewInvitations(
  request: InvitationBatchRequest, { clock = () => new Date(), drawCode = createInvitationCode }: InvitationOptions = {},
): Promise<InvitationBatchResponse> {
  const origin = interviewOrigin();
  if (!origin || !isEmailConfigured()) {
    throw new InterviewError(503, "INVITATION_CONFIGURATION_MISSING", "Configure the portal origin and recruiting email before sending invitations");
  }
  const key = credentialKey();
  const encryptionKey = deliveryKey();
  return prisma.$transaction(async (tx) => {
    await lockPeriodCatalog(tx);
    const period = (await lockPeriods(tx)).find(({ isOpen }) => isOpen);
    if (request.expectedPeriodId && request.expectedPeriodId !== period?.id) {
      throw new InterviewError(409, "STALE_PERIOD", "The open interview period changed. Refresh and confirm the new period.");
    }
    if (!period) throw new InterviewError(409, "NO_OPEN_PERIOD", "Open an interview period before inviting applicants");
    const now = clock();
    if (period.candidateAccessEndsAt <= now) throw new InterviewError(409, "PERIOD_ENDED", "Candidate access for this period has expired");
    const eligible = await readEligible(tx, period.id);
    const waiting = eligible.filter(mayAutomaticallyInvite);
    let batch = waiting.slice(0, maxBatch);
    if (request.action === "reissue") {
      const target = eligible.find(({ id, role }) => id === request.application.applicationId && role === request.application.role);
      if (!target) throw new InterviewError(404, "APPLICATION_NOT_ELIGIBLE", "Interview application not found in this period");
      batch = [target];
    }
    for (const application of batch) {
      await issue(tx, period, application, key, encryptionKey, `${origin}/interview`, now, drawCode);
    }
    if (batch.length) await tx.interviewPeriod.update({
      where: { id: period.id },
      data: { geometryFrozenAt: period.geometryFrozenAt ?? now, inputRevision: { increment: 1 } },
    });
    const queued = batch.length;
    const remaining = request.action === "reissue" ? waiting.filter((entry) => !batch.includes(entry)).length : waiting.length - queued;
    return { periodId: period.id, queued, remaining, sent: 0, failed: 0, uncertain: 0, skipped: eligible.length - queued - remaining, ...counts(eligible) };
  }, { timeout: 15000 });
}
