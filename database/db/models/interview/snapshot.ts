import { Prisma } from "@prisma/client";
import { InterviewError } from "../../../../src/server/interview/http";
import type { SchedulingSnapshot } from "../../../../src/types/interview";
import { prisma } from "../../prisma";
import { slotView } from "./period";

export async function readSchedulingSnapshot(periodId: string, now = new Date()): Promise<SchedulingSnapshot> {
  return prisma.$transaction(async (tx) => {
    const period = await tx.interviewPeriod.findUnique({
      where: { id: periodId }, select: { inputRevision: true, isOpen: true, bufferTimeMinutes: true },
    });
    if (!period) throw new InterviewError(404, "PERIOD_NOT_FOUND", "Interview period not found");
    if (!period.isOpen) throw new InterviewError(409, "PERIOD_CLOSED", "The interview period is closed");
    const slots = await tx.interviewSlot.findMany({
      where: { periodId }, orderBy: [{ startsAt: "asc" }, { id: "asc" }],
      select: { id: true, startsAt: true, endsAt: true, role: true, day: { select: { date: true } } },
    });
    const applications = await tx.interviewParticipation.findMany({
      where: {
        periodId, autoSchedulingBlocked: false,
        invitation: { revokedAt: null, expiresAt: { gt: now } },
        OR: [
          { softwareDeveloper: { stage: "INTERVIEW" } },
          { productManager: { stage: "INTERVIEW" } },
        ],
      },
      orderBy: { id: "asc" },
      select: {
        id: true, personId: true, role: true,
        selections: { orderBy: { slotId: "asc" }, select: { slotId: true } },
      },
    });
    const interviewers = await tx.interviewRoster.findMany({
      where: { periodId, removedAt: null, interviewer: { disabledAt: null } },
      orderBy: { interviewerId: "asc" },
      select: {
        interviewerId: true,
        interviewer: { select: { permittedRoles: true } },
        selections: { orderBy: { slotId: "asc" }, select: { slotId: true } },
      },
    });
    const fixedBookings = await tx.interviewBooking.findMany({
      where: { periodId, status: { not: "CANCELLED" } },
      orderBy: { id: "asc" },
      select: { participationId: true, personId: true, interviewerId: true, slotId: true },
    });
    return {
      periodId, inputRevision: period.inputRevision, bufferTimeMinutes: period.bufferTimeMinutes, slots: slots.map(slotView), fixedBookings,
      applications: applications.map(({ id, personId, role, selections }) => ({
        participationId: id, personId, role, slotIds: selections.map(({ slotId }) => slotId),
      })),
      interviewers: interviewers.map(({ interviewerId, interviewer, selections }) => ({
        interviewerId, permittedRoles: interviewer.permittedRoles, slotIds: selections.map(({ slotId }) => slotId),
      })),
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
