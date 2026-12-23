import { createHash } from "node:crypto";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../prisma";
import { formatEmailBody } from "../../../src/lib/email-format";
import { ROLE_LABELS } from "../../../src/types/ats";
import type {
  CandidateRole,
  EmailKind,
  EmailTemplate,
} from "../../../src/types/ats";

const roles = ["software_developer", "product_manager"] as const;
const kinds = ["interview", "offer"] as const;
const placeholders = ["fullName", "firstName", "position", "email"];
const MAX_BATCH_SIZE = 10;

type DeliveryKind = EmailKind | "confirmation";
type DeliveryResult = "sent" | "skipped" | "failed" | "uncertain";
interface EmailCandidate {
  id: string;
  role: CandidateRole;
  fullName: string;
  email: string;
}

export function hasValidPlaceholders(
  value: string,
  allowCode = false,
): boolean {
  // Reject incomplete, nested, and unsupported template expressions.
  return !value
    .replace(
      allowCode
        ? /{{\s*(fullName|firstName|position|email|code)\s*}}/g
        : /{{\s*(fullName|firstName|position|email)\s*}}/g,
      "",
    )
    .match(/[{}]/);
}

export function hasInterviewCodePlaceholder(template: string): boolean {
  return /{{\s*code\s*}}/.test(template);
}

export const emailTemplateSchema = z
  .object({
    role: z.enum(roles),
    kind: z.enum(kinds),
    subject: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .refine((value) => !/[\r\n]/.test(value), "Subject must be one line")
      .refine(
        (subject) => hasValidPlaceholders(subject),
        `Use only ${placeholders.join(", ")} placeholders`,
      ),
    body: z.string().trim().min(1).max(20000),
  })
  .strict()
  .refine(
    ({ kind, body }) => hasValidPlaceholders(body, kind === "interview"),
    {
      path: ["body"],
      message: `Use only ${placeholders.join(", ")} placeholders. The code placeholder is available in interview messages.`,
    },
  );

export const emailTemplatesSchema = z
  .object({
    templates: z
      .array(emailTemplateSchema)
      .length(4)
      .refine(
        (templates) =>
          new Set(templates.map(({ role, kind }) => `${role}:${kind}`)).size ===
          4,
        "Provide one interview and one offer template for each position",
      ),
  })
  .strict();

export function isEmailConfigured(): boolean {
  return Boolean(
    process.env.RESEND_API_KEY?.trim() && process.env.ATS_FROM_EMAIL?.trim(),
  );
}

export function getDefaultEmailTemplates(): EmailTemplate[] {
  return roles.flatMap((role) =>
    kinds.map((kind) => ({
      role,
      kind,
      subject:
        kind === "interview"
          ? "BUILD UMass interview invitation — {{position}}"
          : "BUILD UMass offer — {{position}}",
      body:
        kind === "interview"
          ? "Hi {{firstName}},\n\nThank you for applying to BUILD UMass! We would like to invite you to interview for the {{position}} position. Our leadership team will follow up with interview details.\n\n{{code}}\n\nBest,\nBUILD UMass"
          : "Hi {{firstName}},\n\nCongratulations! We are pleased to offer you the {{position}} position at BUILD UMass. Our leadership team will follow up with next steps.\n\nBest,\nBUILD UMass",
    })),
  );
}

export async function getEmailTemplates(): Promise<EmailTemplate[]> {
  const saved = await prisma.atsEmailTemplate.findMany();
  return getDefaultEmailTemplates().map((template) => {
    const existing = saved.find(
      (entry) => entry.role === template.role && entry.kind === template.kind,
    );
    return existing
      ? { ...template, subject: existing.subject, body: existing.body }
      : template;
  });
}

export async function saveEmailTemplates(
  templates: EmailTemplate[],
): Promise<void> {
  await prisma.$transaction(
    templates.map(({ role, kind, subject, body }) =>
      prisma.atsEmailTemplate.upsert({
        where: { role_kind: { role, kind } },
        create: { role, kind, subject, body },
        update: { subject, body },
      }),
    ),
  );
}

export function renderEmailTemplate(
  template: string,
  candidate: EmailCandidate,
  interviewCode?: string,
): string {
  const values: Record<string, string> = {
    fullName: candidate.fullName,
    firstName: candidate.fullName.trim().split(/\s+/)[0],
    position: ROLE_LABELS[candidate.role],
    email: candidate.email,
    code: interviewCode ?? "",
  };
  // A function replacement keeps dollar signs in application answers literal.
  return template.replace(
    /{{\s*(fullName|firstName|position|email|code)\s*}}/g,
    (_, key: string) => values[key],
  );
}

export function isDefinitiveEmailRejection(status: number): boolean {
  // A timeout, server failure or idempotency conflict may follow acceptance.
  return [400, 401, 403, 404, 405, 413, 422, 429].includes(status);
}

async function isCandidateInStage(
  candidate: EmailCandidate,
  kind: DeliveryKind,
): Promise<boolean> {
  if (kind === "confirmation") return true;
  const stage = kind === "interview" ? "INTERVIEW" : "OFFER";
  const current =
    candidate.role === "software_developer"
      ? await prisma.softwareDeveloper.findUnique({
          where: { id: candidate.id },
          select: { stage: true },
        })
      : await prisma.productManager.findUnique({
          where: { id: candidate.id },
          select: { stage: true },
        });
  return current?.stage === stage;
}

export async function deliverCandidateEmail(
  candidate: EmailCandidate,
  kind: DeliveryKind,
  template: Pick<EmailTemplate, "subject" | "body">,
): Promise<DeliveryResult> {
  if (!isEmailConfigured()) return "failed";
  const sender = process.env.ATS_FROM_EMAIL!.trim();
  if (!(await isCandidateInStage(candidate, kind))) return "skipped";

  const identity = { role: candidate.role, applicationId: candidate.id, kind };
  let delivery = await prisma.atsEmailDelivery.findUnique({
    where: { role_applicationId_kind: identity },
  });
  if (delivery) {
    if (delivery.status !== "failed")
      return delivery.status === "uncertain" ? "uncertain" : "skipped";
    // Atomic compare-and-set prevents two admins from retrying a failure together.
    const claim = await prisma.atsEmailDelivery.updateMany({
      where: { id: delivery.id, status: "failed" },
      data: { status: "sending", sender, error: null },
    });
    if (claim.count !== 1) return "skipped";
    delivery = { ...delivery, sender };
  } else {
    const message = formatEmailBody(template.body, (part) =>
      renderEmailTemplate(part, candidate),
    );
    try {
      delivery = await prisma.atsEmailDelivery.create({
        data: {
          ...identity,
          status: "sending",
          sender,
          recipient: candidate.email,
          subject: renderEmailTemplate(template.subject, candidate).replace(
            /[\r\n]/g,
            " ",
          ),
          body: message.text,
          bodyHtml: message.html,
        },
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2002"
      )
        return "skipped";
      throw error;
    }
  }

  // Save the payload before calling Resend. Sent/inflight/uncertain deliveries
  // are never automatically reclaimed, even after Resend's 24-hour key expiry.
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  // Resend rejects a changed request body under the same idempotency key.
  const senderHash = createHash("sha256").update(delivery.sender).digest("hex");
  try {
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
        "Content-Type": "application/json",
        "Idempotency-Key": `ats/${delivery.id}/${senderHash}`,
      },
      body: JSON.stringify({
        from: delivery.sender,
        to: [delivery.recipient],
        subject: delivery.subject,
        text: delivery.body,
        ...(delivery.bodyHtml ? { html: delivery.bodyHtml } : {}),
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const status = isDefinitiveEmailRejection(response.status)
        ? "failed"
        : "uncertain";
      await prisma.atsEmailDelivery.update({
        where: { id: delivery.id },
        data: { status, error: `Resend returned HTTP ${response.status}` },
      });
      return status;
    }
    const result: unknown = await response.json();
    if (
      !result ||
      typeof result !== "object" ||
      !("id" in result) ||
      typeof result.id !== "string"
    ) {
      throw new Error("Resend did not return a delivery ID");
    }
    await prisma.atsEmailDelivery.update({
      where: { id: delivery.id },
      data: {
        status: "sent",
        providerId: result.id,
        sentAt: new Date(),
        error: null,
      },
    });
    return "sent";
  } catch {
    // The provider may have accepted mail even if the response or DB write failed.
    // Do not retry a delivery whose outcome cannot be established.
    await prisma.atsEmailDelivery.updateMany({
      where: { id: delivery.id, status: "sending" },
      data: {
        status: "uncertain",
        error:
          "Delivery outcome unknown; verify in Resend before any manual retry.",
      },
    });
    return "uncertain";
  } finally {
    clearTimeout(timeout);
  }
}

export async function sendApplicationConfirmation(
  candidate: EmailCandidate,
): Promise<void> {
  try {
    const result = await deliverCandidateEmail(candidate, "confirmation", {
      subject: "BUILD UMass application received — {{position}}",
      body: "Hi {{firstName}},\n\nThank you for applying for the {{position}} position at BUILD UMass. We have received your application. Our leadership team will review it and follow up with next steps.\n\nBest,\nBUILD UMass",
    });
    if (result === "failed" || result === "uncertain")
      console.error(
        `ATS confirmation ${result} for application ${candidate.id}`,
      );
  } catch {
    // Submission has already committed. An email/database outage must not cause
    // applicants to retry a successful application and receive a duplicate error.
    console.error(
      `ATS confirmation could not be recorded for application ${candidate.id}`,
    );
  }
}

export async function sendStageNotifications(kind: EmailKind) {
  const stage = kind === "interview" ? "INTERVIEW" : "OFFER";
  const [developers, managers, templates, deliveries] = await Promise.all([
    prisma.softwareDeveloper.findMany({
      where: { stage },
      select: { id: true, fullName: true, email: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.productManager.findMany({
      where: { stage },
      select: { id: true, fullName: true, email: true },
      orderBy: { createdAt: "asc" },
    }),
    getEmailTemplates(),
    prisma.atsEmailDelivery.findMany({
      where: { kind },
      select: {
        role: true,
        applicationId: true,
        status: true,
        updatedAt: true,
      },
    }),
  ]);
  const candidates: EmailCandidate[] = [
    ...developers.map((candidate) => ({
      ...candidate,
      role: "software_developer" as const,
    })),
    ...managers.map((candidate) => ({
      ...candidate,
      role: "product_manager" as const,
    })),
  ];
  const deliveryStatuses = new Map(
    deliveries.map((delivery) => [
      `${delivery.role}:${delivery.applicationId}`,
      delivery.status,
    ]),
  );
  const lastAttempts = new Map(
    deliveries.map((delivery) => [
      `${delivery.role}:${delivery.applicationId}`,
      delivery.updatedAt.getTime(),
    ]),
  );
  const counts = { sent: 0, skipped: 0, failed: 0, uncertain: 0, remaining: 0 };
  const eligible = candidates.filter((candidate) => {
    const status = deliveryStatuses.get(`${candidate.role}:${candidate.id}`);
    if (status === "uncertain" || status === "sending") {
      counts.uncertain++;
      return false;
    }
    if (status === "sent") {
      counts.skipped++;
      return false;
    }
    return true;
  });
  // New applications first, then oldest failures. Rotate rejected deliveries
  // so a persistently failing address cannot starve other retries.
  eligible.sort(
    (a, b) =>
      (lastAttempts.get(`${a.role}:${a.id}`) ?? 0) -
      (lastAttempts.get(`${b.role}:${b.id}`) ?? 0),
  );
  counts.remaining = Math.max(0, eligible.length - MAX_BATCH_SIZE);
  const batch = eligible.slice(0, MAX_BATCH_SIZE);
  for (let index = 0; index < batch.length; index++) {
    const candidate = batch[index];
    // Resend's default account rate is low; sequential pacing avoids a burst.
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, 550));
    const template = templates.find(
      (entry) => entry.role === candidate.role && entry.kind === kind,
    )!;
    const result = await deliverCandidateEmail(candidate, kind, template);
    counts[result]++;
  }
  return counts;
}
