import type { InterviewBooking, Prisma } from "@prisma/client";
import { InterviewError } from "../../../../src/server/interview/http";
import type {
  AdminBookingView,
  InterviewerAssignment,
  SchedulingAssignment,
} from "../../../../src/types/interview";
import { slotView } from "./period";

export const participationDetails = {
  productManager: {
    select: { id: true, fullName: true, email: true, stage: true, graduatingYear: true },
  },
  softwareDeveloper: {
    select: { id: true, fullName: true, email: true, stage: true, graduatingYear: true },
  },
} satisfies Prisma.InterviewParticipationInclude;

export const bookingDetails = {
  participation: { include: participationDetails },
  roster: {
    include: { interviewer: { select: { name: true, normalizedEmail: true } } },
  },
  slot: { include: { day: { select: { date: true } } } },
} satisfies Prisma.InterviewBookingInclude;

export type BookingWithDetails = Prisma.InterviewBookingGetPayload<{
  include: typeof bookingDetails;
}>;
type LinkedApplication = BookingWithDetails["participation"];
type ValidatedAssignment = SchedulingAssignment &
  Pick<InterviewBooking, "personId" | "role">;
type SlotBounds = { startsAt: Date; endsAt: Date };

function reserveTime(
  calendar: Map<string, SlotBounds[]>,
  id: string,
  slot: SlotBounds,
) {
  const reserved = calendar.get(id) ?? [];
  if (reserved.some(({ startsAt, endsAt }) => startsAt < slot.endsAt && slot.startsAt < endsAt)) {
    bookingConflict();
  }
  reserved.push(slot);
  calendar.set(id, reserved);
}

export function linkedApplication(
  participation: Pick<
    LinkedApplication,
    "role" | "productManager" | "softwareDeveloper"
  >,
) {
  const application =
    participation.role === "product_manager"
      ? participation.productManager
      : participation.softwareDeveloper;
  if (!application)
    throw new Error("Interview participation has no application");
  return application;
}

export function interviewerAssignment(
  booking: BookingWithDetails,
): InterviewerAssignment {
  return {
    id: booking.id,
    candidateName: linkedApplication(booking.participation).fullName,
    role: booking.role,
    slot: slotView(booking.slot),
    status: booking.status,
    version: booking.version,
  };
}

export function adminBookingView(
  booking: BookingWithDetails,
): AdminBookingView {
  return {
    ...interviewerAssignment(booking),
    applicationId: linkedApplication(booking.participation).id,
    participationId: booking.participationId,
    interviewerId: booking.interviewerId,
    interviewerName: booking.roster.interviewer.name,
    slotId: booking.slotId,
  };
}

export function bookingAuditState(
  booking: InterviewBooking,
): Prisma.InputJsonObject {
  return {
    status: booking.status,
    version: booking.version,
    interviewerId: booking.interviewerId,
    slotId: booking.slotId,
    participationId: booking.participationId,
  };
}

export function eligibleApplication(
  now: Date,
): Prisma.InterviewParticipationWhereInput {
  return {
    invitation: { revokedAt: null, expiresAt: { gt: now } },
    OR: [
      { productManager: { stage: "INTERVIEW" } },
      { softwareDeveloper: { stage: "INTERVIEW" } },
    ],
  };
}

export function bookingConflict(): never {
  throw new InterviewError(
    409,
    "BOOKING_CONFLICT",
    "Interview availability or eligibility changed. Review the schedule again.",
  );
}

export async function validateAssignments(
  tx: Prisma.TransactionClient,
  periodId: string,
  assignments: SchedulingAssignment[],
  now: Date,
  excludeBookingId?: string,
): Promise<ValidatedAssignment[]> {
  if (!assignments.length) return [];
  const participationIds = Array.from(
    new Set(assignments.map(({ participationId }) => participationId)),
  );
  const interviewerIds = Array.from(
    new Set(assignments.map(({ interviewerId }) => interviewerId)),
  );
  const slotIds = Array.from(new Set(assignments.map(({ slotId }) => slotId)));
  if (participationIds.length !== assignments.length) bookingConflict();
  const [participants, roster, futureSlots] = await Promise.all([
    tx.interviewParticipation.findMany({
      where: {
        periodId,
        id: { in: participationIds },
        autoSchedulingBlocked: false,
        ...eligibleApplication(now),
      },
      select: {
        id: true,
        role: true,
        personId: true,
        selections: {
          where: { slotId: { in: slotIds } },
          select: { slotId: true },
        },
      },
    }),
    tx.interviewRoster.findMany({
      where: {
        periodId,
        interviewerId: { in: interviewerIds },
        removedAt: null,
        interviewer: { disabledAt: null },
      },
      select: {
        interviewerId: true,
        interviewer: { select: { permittedRoles: true } },
        selections: {
          where: { slotId: { in: slotIds } },
          select: { slotId: true },
        },
      },
    }),
    tx.interviewSlot.findMany({
      where: { periodId, id: { in: slotIds }, startsAt: { gt: now } },
      select: { id: true, role: true, startsAt: true, endsAt: true },
    }),
  ]);

  const byParticipant = new Map(participants.map((entry) => [entry.id, entry]));
  const byInterviewer = new Map(
    roster.map((entry) => [entry.interviewerId, entry]),
  );
  const future = new Map(futureSlots.map((slot) => [slot.id, slot]));
  const validated = assignments.map((assignment) => {
    const { participationId, interviewerId, slotId } = assignment;
    const participant = byParticipant.get(participationId);
    const interviewer = byInterviewer.get(interviewerId);
    const slot = future.get(slotId);
    if (
      !participant ||
      !interviewer ||
      !slot ||
      (slot.role && slot.role !== participant.role) ||
      !interviewer.interviewer.permittedRoles.includes(participant.role) ||
      !participant.selections.some(
        (selection) => selection.slotId === slotId,
      ) ||
      !interviewer.selections.some((selection) => selection.slotId === slotId)
    ) {
      bookingConflict();
    }
    return {
      participationId,
      interviewerId,
      slotId,
      personId: participant.personId,
      role: participant.role,
    };
  });

  const window = futureSlots.reduce<SlotBounds>((bounds, slot) => ({
    startsAt: slot.startsAt < bounds.startsAt ? slot.startsAt : bounds.startsAt,
    endsAt: slot.endsAt > bounds.endsAt ? slot.endsAt : bounds.endsAt,
  }), futureSlots[0]);
  const conflicting = await tx.interviewBooking.findMany({
    where: {
      id: excludeBookingId ? { not: excludeBookingId } : undefined,
      periodId,
      status: { not: "CANCELLED" },
      OR: [
        { participationId: { in: participationIds } },
        {
          slot: { startsAt: { lt: window.endsAt }, endsAt: { gt: window.startsAt } },
          OR: [
            { personId: { in: validated.map(({ personId }) => personId) } },
            { interviewerId: { in: interviewerIds } },
          ],
        },
      ],
    },
    select: {
      participationId: true,
      personId: true,
      interviewerId: true,
      slot: { select: { startsAt: true, endsAt: true } },
    },
  });

  const proposedParticipations = new Set(participationIds);
  const personSlots = new Map<string, SlotBounds[]>();
  const interviewerSlots = new Map<string, SlotBounds[]>();
  for (const booking of conflicting) {
    if (proposedParticipations.has(booking.participationId)) bookingConflict();
    reserveTime(personSlots, booking.personId, booking.slot);
    reserveTime(interviewerSlots, booking.interviewerId, booking.slot);
  }
  for (const {
    personId,
    interviewerId,
    slotId,
  } of validated) {
    const slot = future.get(slotId)!;
    reserveTime(personSlots, personId, slot);
    reserveTime(interviewerSlots, interviewerId, slot);
  }
  return validated;
}
