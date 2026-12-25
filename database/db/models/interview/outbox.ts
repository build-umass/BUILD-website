import { createHash } from "node:crypto";
import type { Prisma, InterviewNotification } from "@prisma/client";
import { z } from "zod";
import { ROLE_LABELS } from "../../../../src/types/ats";
import { INTERVIEW_ROLES } from "../../../../src/types/interview";
import { InterviewError } from "../../../../src/server/interview/http";
import { formatInterviewDateTime } from "../../../../src/lib/interview/time";
import { escapeEmailHtml, formatEmailBody, plainEmailHtml } from "../../../../src/lib/email-format";
import { prisma } from "../../prisma";
import { hasInterviewCodePlaceholder, isDefinitiveEmailRejection, isEmailConfigured, renderEmailTemplate } from "../ats-email";
import { decryptInvitationCode, deliveryKey } from "./credentials";
import { invitationCipherContext, invitationPayloadSchema } from "./invitations";
import type { BookingNoticePayload } from "./notifications";

const MAX_ATTEMPTS = 5;
const MAX_BATCH = 8;
const STALE_CLAIM_MS = 15 * 60 * 1000;

type BookingEvent = {
  bookingId: string;
  participationId: string;
  revision: number;
  kind: "BOOKING_CONFIRMED" | "BOOKING_CHANGED" | "BOOKING_CANCELLED";
  payload: BookingNoticePayload;
  recipients: { key: string; email: string }[];
};

// Call inside the booking mutation transaction after advancing its version.
export async function enqueueBookingNotice(tx: Prisma.TransactionClient, event: BookingEvent): Promise<void> {
  const { bookingId, participationId, revision, kind, payload, recipients } = event;
  await tx.interviewNotification.updateMany({
    where: { bookingId, revision: { lt: revision }, status: { in: ["PENDING", "FAILED"] } },
    data: { status: "SUPPRESSED" },
  });
  await tx.interviewNotification.createMany({
    data: recipients.map(({ key, email }) => ({
      bookingId, participationId, revision, kind, payload: { ...payload },
      eventKey: `booking:${bookingId}`, recipientKey: key, recipientEmail: email.trim(),
    })),
    skipDuplicates: true,
  });
}

export interface InterviewMail {
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  idempotencyKey: string;
}
export type ProviderOutcome =
  | { status: "sent"; providerId: string }
  | { status: "failed" | "uncertain"; error: string };

const noticeSchema = z.object({
  role: z.enum(INTERVIEW_ROLES), candidateName: z.string(), interviewerName: z.string(),
  startsAt: z.iso.datetime(), endsAt: z.iso.datetime(), previousStartsAt: z.iso.datetime().optional(),
  previousEndsAt: z.iso.datetime().optional(), reason: z.literal("APPLICATION_DELETED").optional(),
});

async function claim(now: Date, invitationsOnly: boolean): Promise<InterviewNotification | undefined> {
  const [notice] = await prisma.$queryRaw<InterviewNotification[]>`
    WITH next AS (
      SELECT n.id FROM "interview_notifications" n
      WHERE n.status IN ('PENDING', 'FAILED') AND n."availableAt" <= ${now} AND n.attempts < ${MAX_ATTEMPTS}
        AND (NOT ${invitationsOnly} OR n.kind = 'INVITATION')
        AND NOT EXISTS (
          SELECT 1 FROM "interview_notifications" older
          WHERE older."bookingId" = n."bookingId" AND older.revision < n.revision
            AND (older.status IN ('PENDING', 'SENDING', 'UNCERTAIN') OR (older.status = 'FAILED' AND older.attempts < ${MAX_ATTEMPTS}))
        )
      ORDER BY n."availableAt", n."createdAt", n.id
      FOR UPDATE OF n SKIP LOCKED LIMIT 1
    )
    UPDATE "interview_notifications" n
    SET status = 'SENDING', "claimedAt" = ${now}, attempts = attempts + 1, "updatedAt" = ${now}
    FROM next WHERE n.id = next.id
    RETURNING n.*
  `;
  return notice;
}

async function reconcileStaleClaims(now: Date): Promise<void> {
  await prisma.$transaction(async (tx) => {
    await tx.interviewNotification.updateMany({
      where: { status: "SENDING", claimedAt: { lt: new Date(now.getTime() - STALE_CLAIM_MS) } },
      data: { status: "UNCERTAIN", lastError: "Interrupted delivery. Reconcile with the provider." },
    });
    await tx.interviewNotification.updateMany({
      where: { status: { in: ["PENDING", "FAILED"] }, kind: "INVITATION", secret: { expiresAt: { lte: now } } },
      data: { status: "EXPIRED", lastError: null },
    });
    await tx.interviewInvitationSecret.deleteMany({ where: { expiresAt: { lte: now } } });
    await tx.interviewLoginCounter.deleteMany({
      where: { windowStart: { lt: new Date(now.getTime() - 2 * 86400_000) } },
    });
    await tx.interviewPortalSession.deleteMany({
      where: { expiresAt: { lt: new Date(now.getTime() - 86400_000) } },
    });
  });
}

async function finish(
  notice: InterviewNotification, status: "SENT" | "FAILED" | "UNCERTAIN" | "SUPPRESSED" | "EXPIRED", now: Date,
  providerId?: string, lastError?: string,
): Promise<void> {
  const terminal = ["SENT", "SUPPRESSED", "EXPIRED"].includes(status) || (status === "FAILED" && notice.attempts >= MAX_ATTEMPTS);
  await prisma.$transaction(async (tx) => {
    const { count } = await tx.interviewNotification.updateMany({
      where: { id: notice.id, status: "SENDING", claimedAt: notice.claimedAt, attempts: notice.attempts },
      data: {
        status, providerId, lastError: lastError ?? null,
        ...(status === "SENT" ? { sentAt: now } : {}),
        ...(status === "FAILED" ? { availableAt: new Date(now.getTime() + 60_000 * 2 ** (notice.attempts - 1)) } : {}),
      },
    });
    if (count && terminal) await tx.interviewInvitationSecret.deleteMany({ where: { notificationId: notice.id } });
  });
}

async function compose(
  notice: InterviewNotification, sender: string, now: Date,
): Promise<InterviewMail | "SUPPRESSED" | "EXPIRED"> {
  const senderDigest = createHash("sha256").update(sender).digest("hex");
  const fields = {
    from: sender, to: notice.recipientEmail, idempotencyKey: `interview/${notice.id}/${senderDigest}`,
  };
  if (notice.kind === "INVITATION") {
    const [invitation, secret] = await Promise.all([
      prisma.interviewInvitation.findUnique({
        where: { participationId: notice.participationId },
        select: {
          version: true, revokedAt: true, expiresAt: true,
          participation: { select: {
            productManager: { select: { stage: true } },
            softwareDeveloper: { select: { stage: true } },
          } },
        },
      }),
      prisma.interviewInvitationSecret.findUnique({ where: { notificationId: notice.id } }),
    ]);
    if (!invitation || invitation.version !== notice.revision || invitation.revokedAt) return "SUPPRESSED";
    const currentStage = invitation.participation.productManager?.stage ?? invitation.participation.softwareDeveloper?.stage;
    if (currentStage !== "INTERVIEW") return "SUPPRESSED";
    if (invitation.expiresAt <= now || (secret && secret.expiresAt <= now)) return "EXPIRED";
    if (!secret) throw new Error("Invitation material unavailable");
    const payload = invitationPayloadSchema.parse(notice.payload);
    const code = decryptInvitationCode(secret.ciphertext, deliveryKey(), invitationCipherContext(notice.participationId, notice.revision));
    const candidate = { id: notice.participationId, role: payload.role, fullName: payload.fullName, email: notice.recipientEmail };
    const interpolate = (part: string) => renderEmailTemplate(part, candidate, code);
    const roleLine = `Interview role: ${ROLE_LABELS[payload.role]}`;
    const expiryLine = `Access expires: ${formatInterviewDateTime(invitation.expiresAt)}`;
    const details = [
      ...(hasInterviewCodePlaceholder(payload.bodyTemplate) ? [] : [`Your seven-digit code: ${code}`]),
      expiryLine,
    ];
    const portalText = `Interview portal: ${payload.portalUrl}`;
    const link = /^https?:\/\//i.test(payload.portalUrl)
      ? `Interview portal: <a href="${escapeEmailHtml(payload.portalUrl)}">${escapeEmailHtml(payload.portalUrl)}</a>`
      : plainEmailHtml(portalText);
    const subject = renderEmailTemplate(payload.subjectTemplate, candidate).replace(/[\r\n]/g, " ");
    if (payload.bodyFormat === "formatted-v2") {
      const codeLine = `Your seven-digit code: ${code}`;
      const accessText = [codeLine, roleLine, portalText, expiryLine].join("\n");
      const accessHtml = [plainEmailHtml(codeLine), plainEmailHtml(roleLine), link, plainEmailHtml(expiryLine)].join("<br>");
      const template = hasInterviewCodePlaceholder(payload.bodyTemplate)
        ? payload.bodyTemplate
        : `{{code}}\n\n${payload.bodyTemplate}`;
      const body = formatEmailBody(
        template,
        (part) => renderEmailTemplate(part, candidate, accessText),
        (part) => part.split(/({{\s*code\s*}})/g)
          .map((segment, index) => index % 2 ? accessHtml : plainEmailHtml(interpolate(segment)))
          .join(""),
      );
      return { ...fields, subject, ...body };
    }
    const body = payload.bodyFormat
      ? formatEmailBody(payload.bodyTemplate, interpolate)
      : { text: interpolate(payload.bodyTemplate) };
    return {
      ...fields,
      subject,
      text: [body.text, "", roleLine, portalText, ...details].join("\n"),
      ...(body.html && { html: `${body.html}<p>${plainEmailHtml(roleLine)}<br>${link}<br>${plainEmailHtml(details.join("\n"))}</p>` }),
    };
  }

  if (notice.kind !== "BOOKING_CANCELLED") {
    if (!notice.bookingId) return "SUPPRESSED";
    const booking = await prisma.interviewBooking.findUnique({
      where: { id: notice.bookingId }, select: { id: true },
    });
    if (!booking) return "SUPPRESSED";
  }
  const payload = noticeSchema.parse(notice.payload);
  const action = notice.kind === "BOOKING_CONFIRMED" ? "confirmed" : notice.kind === "BOOKING_CHANGED" ? "updated" : "cancelled";
  const range = (start: string, end: string) => `${formatInterviewDateTime(start)} to ${formatInterviewDateTime(end)}`;
  return {
    ...fields,
    subject: `BUILD UMass ${ROLE_LABELS[payload.role]} interview ${action}`,
    text: [
      `Your ${ROLE_LABELS[payload.role]} interview was ${action}.`,
      `Candidate: ${payload.candidateName}`,
      `Interviewer: ${payload.interviewerName}`,
      `${action === "cancelled" ? "Cancelled time" : "Interview time"}: ${range(payload.startsAt, payload.endsAt)}`,
      ...(payload.previousStartsAt && payload.previousEndsAt ? [`Previous time: ${range(payload.previousStartsAt, payload.previousEndsAt)}`] : []),
    ].join("\n"),
  };
}

async function sendWithResend(mail: InterviewMail): Promise<ProviderOutcome> {
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY!.trim()}`,
        "Content-Type": "application/json",
        "Idempotency-Key": mail.idempotencyKey,
      },
      body: JSON.stringify({ from: mail.from, to: [mail.to], subject: mail.subject, text: mail.text, ...(mail.html && { html: mail.html }) }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return {
      status: isDefinitiveEmailRejection(response.status) ? "failed" : "uncertain",
      error: `Resend returned HTTP ${response.status}`,
    };
    const body: unknown = await response.json();
    if (body && typeof body === "object" && "id" in body && typeof body.id === "string" && /^[0-9a-z-]{1,128}$/i.test(body.id)) {
      return { status: "sent", providerId: body.id };
    }
  } catch {
    // A timeout or malformed response can follow provider acceptance.
  }
  return { status: "uncertain", error: "Delivery outcome unknown. Reconcile with the provider." };
}

export async function drainInterviewOutbox(
  { clock = () => new Date(), deliver = sendWithResend, invitationsOnly = false }: {
    clock?: () => Date;
    deliver?: (mail: InterviewMail) => Promise<ProviderOutcome>;
    invitationsOnly?: boolean;
  } = {},
) {
  if (!isEmailConfigured()) throw new InterviewError(503, "EMAIL_NOT_CONFIGURED", "Recruiting email is unavailable");
  const sender = process.env.ATS_FROM_EMAIL!.trim();
  await reconcileStaleClaims(clock());
  const result = { sent: 0, failed: 0, uncertain: 0, expired: 0, suppressed: 0 };
  for (let index = 0; index < MAX_BATCH; index++) {
    const notice = await claim(clock(), invitationsOnly);
    if (!notice) break;

    let mail: Awaited<ReturnType<typeof compose>>;
    try {
      mail = await compose(notice, sender, clock());
    } catch {
      await finish(notice, "FAILED", clock(), undefined, "Unable to prepare message");
      result.failed++;
      continue;
    }
    if (typeof mail === "string") {
      await finish(notice, mail, clock());
      if (mail === "EXPIRED") result.expired++;
      else result.suppressed++;
      continue;
    }

    try {
      const outcome = await deliver(mail);
      if (outcome.status === "sent") {
        await finish(notice, "SENT", clock(), outcome.providerId);
      } else {
        const message = outcome.status === "failed" ? "Provider rejected the message" : "Delivery outcome unknown. Reconcile with the provider.";
        await finish(notice, outcome.status === "failed" ? "FAILED" : "UNCERTAIN", clock(), undefined, message);
      }
      result[outcome.status]++;
    } catch {
      await finish(notice, "UNCERTAIN", clock(), undefined, "Delivery outcome unknown. Reconcile with the provider.");
      result.uncertain++;
    }
  }
  return result;
}
