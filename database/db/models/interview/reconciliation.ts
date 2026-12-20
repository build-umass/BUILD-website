import { z } from "zod";
import { InterviewError } from "../../../../src/server/interview/http";
import { prisma } from "../../prisma";

const noticeId = z.string().min(1).max(128);
export const deliveryResolutionSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("accepted"), noticeId, confirm: z.literal(true),
    providerId: z.string().regex(/^[0-9a-z-]{1,128}$/i),
  }).strict(),
  z.object({ action: z.literal("suppress"), noticeId, confirm: z.literal(true) }).strict(),
]);

export async function listUncertainDeliveries() {
  return prisma.interviewNotification.findMany({
    where: { status: "UNCERTAIN" },
    orderBy: [{ claimedAt: "asc" }, { id: "asc" }],
    take: 50,
    select: {
      id: true, kind: true, eventKey: true, revision: true, recipientEmail: true,
      claimedAt: true, attempts: true, lastError: true,
    },
  });
}

export async function reconcileInterviewDelivery(resolution: z.infer<typeof deliveryResolutionSchema>) {
  return prisma.$transaction(async (tx) => {
    const accepted = resolution.action === "accepted";
    const { count } = await tx.interviewNotification.updateMany({
      where: { id: resolution.noticeId, status: "UNCERTAIN" },
      data: accepted
        ? { status: "SENT", providerId: resolution.providerId, sentAt: new Date(), lastError: null }
        : { status: "SUPPRESSED", lastError: "Suppressed after provider reconciliation" },
    });
    if (!count) throw new InterviewError(409, "DELIVERY_ALREADY_RESOLVED", "Delivery is unavailable for reconciliation");
    await tx.interviewInvitationSecret.deleteMany({ where: { notificationId: resolution.noticeId } });
    return { success: true as const };
  });
}
