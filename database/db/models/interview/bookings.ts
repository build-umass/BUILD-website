import { Prisma, type InterviewPeriod } from "@prisma/client";
import { z } from "zod";
import { InterviewError } from "../../../../src/server/interview/http";
import {
  BOOKING_TRANSITIONS,
  type BookingsResponse,
  type BookingPeriodsResponse,
  type SaveBookingRequest,
  type SchedulingAssignment,
} from "../../../../src/types/interview";
import { prisma } from "../../prisma";
import {
  adminBookingView,
  bookingAuditState,
  bookingConflict,
  bookingDetails,
  eligibleApplication,
  linkedApplication,
  participationDetails,
  validateAssignments,
  type BookingWithDetails,
} from "./booking-data";
import { enqueueBookingNotice } from "./outbox";
import { slotView } from "./period";
import { advanceInputRevision, withInterviewPeriod } from "./transactions";

const id = z.string().trim().min(1).max(128);
const confirm = z.literal(true);
const version = z.number().int().positive();
export const bookingsQuerySchema = z.union([
  z.object({ periodId: id }).strict(),
  z.object({ periods: z.literal("1") }).strict(),
]);
export const saveBookingSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("assign"),
      periodId: id,
      expectedRevision: version,
      participationId: id,
      interviewerId: id,
      slotId: id,
      confirm,
    })
    .strict(),
  z
    .object({
      action: z.literal("move"),
      bookingId: id,
      expectedVersion: version,
      interviewerId: id,
      slotId: id,
      confirm,
    })
    .strict(),
  z
    .object({
      action: z.literal("cancel"),
      bookingId: id,
      expectedVersion: version,
      confirm,
    })
    .strict(),
  z
    .object({
      action: z.literal("reopen"),
      periodId: id,
      expectedRevision: version,
      participationId: id,
      confirm,
    })
    .strict(),
]);

const candidateRecipient = (booking: BookingWithDetails) => ({
  key: `candidate:${booking.participationId}`,
  email: linkedApplication(booking.participation).email,
});
const interviewerRecipient = (booking: BookingWithDetails) => ({
  key: `interviewer:${booking.interviewerId}`,
  email: booking.roster.interviewer.normalizedEmail,
});

function noticePayload(booking: BookingWithDetails) {
  return {
    role: booking.role,
    candidateName: linkedApplication(booking.participation).fullName,
    interviewerName: booking.roster.interviewer.name,
    startsAt: booking.slot.startsAt.toISOString(),
    endsAt: booking.slot.endsAt.toISOString(),
  };
}

async function recordBooking(
  tx: Prisma.TransactionClient,
  booking: BookingWithDetails,
  actorId: string | undefined,
  previous?: BookingWithDetails,
) {
  await tx.interviewBookingHistory.create({
    data: {
      bookingId: booking.id,
      version: booking.version,
      actorKind: "ADMIN",
      actorId,
      before: previous ? bookingAuditState(previous) : undefined,
      after: bookingAuditState(booking),
    },
  });
  const baseEvent = {
    bookingId: booking.id,
    participationId: booking.participationId,
    revision: booking.version,
  };
  const payload = noticePayload(booking);
  if (previous && previous.interviewerId !== booking.interviewerId) {
    await enqueueBookingNotice(tx, {
      ...baseEvent,
      kind: "BOOKING_CANCELLED",
      recipients: [interviewerRecipient(previous)],
      payload: noticePayload(previous),
    });
  }
  await enqueueBookingNotice(tx, {
    ...baseEvent,
    kind:
      booking.status === "CANCELLED"
        ? "BOOKING_CANCELLED"
        : previous
          ? "BOOKING_CHANGED"
          : "BOOKING_CONFIRMED",
    recipients: [candidateRecipient(booking), interviewerRecipient(booking)],
    payload:
      previous &&
      booking.status !== "CANCELLED" &&
      previous.slotId !== booking.slotId
        ? {
            ...payload,
            previousStartsAt: previous.slot.startsAt.toISOString(),
            previousEndsAt: previous.slot.endsAt.toISOString(),
          }
        : payload,
  });
}

export async function createBookings(
  tx: Prisma.TransactionClient,
  period: Pick<InterviewPeriod, "id" | "bufferTimeMinutes">,
  proposed: SchedulingAssignment[],
  actorId: string | undefined,
  now: Date,
) {
  const periodId = period.id;
  const rows = await validateAssignments(tx, periodId, proposed, now, { bufferTimeMinutes: period.bufferTimeMinutes });
  if (!rows.length) return [];
  const created = await tx.interviewBooking.createManyAndReturn({
    data: rows.map((assignment) => ({ ...assignment, periodId })),
    include: bookingDetails,
  });
  const byParticipation = new Map(
    created.map((booking) => [booking.participationId, booking]),
  );
  return Promise.all(
    proposed.map(async ({ participationId }) => {
      const booking = byParticipation.get(participationId);
      if (!booking) throw new Error("A booking returned no result");
      await recordBooking(tx, booking, actorId);
      return adminBookingView(booking);
    }),
  );
}

export function bookingNotFound(): never {
  throw new InterviewError(
    404,
    "BOOKING_NOT_FOUND",
    "Interview booking not found",
  );
}

function staleBooking(): never {
  throw new InterviewError(
    409,
    "STALE_BOOKING",
    "This interview changed. Refresh the schedule and try again.",
  );
}

function checkRevision(
  period: { isOpen: boolean; inputRevision: number },
  expectedRevision: number,
) {
  if (!period.isOpen)
    throw new InterviewError(
      409,
      "PERIOD_CLOSED",
      "The interview period is closed",
    );
  if (period.inputRevision !== expectedRevision) {
    throw new InterviewError(
      409,
      "STALE_PERIOD",
      "The interview period changed. Refresh the schedule and try again.",
    );
  }
}

export async function saveBooking(
  request: SaveBookingRequest,
  actorId?: string,
  clock = () => new Date(),
) {
  try {
    if (request.action === "assign" || request.action === "reopen") {
      return await withInterviewPeriod(request.periodId, async (tx, period) => {
        const now = clock();
        checkRevision(period, request.expectedRevision);
        if (request.action === "assign") {
          const [booking] = await createBookings(
            tx,
            period,
            [request],
            actorId,
            now,
          );
          await advanceInputRevision(tx, period.id);
          return { booking };
        }
        const result = await tx.interviewParticipation.updateMany({
          where: {
            id: request.participationId,
            periodId: period.id,
            autoSchedulingBlocked: true,
            ...eligibleApplication(now),
          },
          data: { autoSchedulingBlocked: false },
        });
        if (result.count !== 1) bookingConflict();
        await advanceInputRevision(tx, period.id);
        return { booking: null };
      });
    }

    const existing = await prisma.interviewBooking.findUnique({
      where: { id: request.bookingId },
      select: { periodId: true },
    });
    if (!existing) bookingNotFound();
    return await withInterviewPeriod(existing.periodId, async (tx, period) => {
      const current = await tx.interviewBooking.findUnique({
        where: { id: request.bookingId },
        include: bookingDetails,
      });
      if (!current) bookingNotFound();
      const nextStatus =
        request.action === "cancel" ? "CANCELLED" : "SCHEDULED";
      if (
        current.version !== request.expectedVersion ||
        !BOOKING_TRANSITIONS[current.status].includes(nextStatus)
      ) {
        staleBooking();
      }

      let change: Pick<
        Prisma.InterviewBookingUncheckedUpdateManyInput,
        "interviewerId" | "slotId"
      > = {};
      if (request.action === "cancel") {
        // Start locks participation before updating a booking to pin junior eligibility.
        await tx.interviewParticipation.update({
          where: { id: current.participationId },
          data: { autoSchedulingBlocked: true },
        });
      } else {
        const { interviewerId, slotId } = request;
        if (
          current.interviewerId === interviewerId &&
          current.slotId === slotId
        )
          return { booking: adminBookingView(current) };
        await validateAssignments(
          tx,
          period.id,
          [{ participationId: current.participationId, interviewerId, slotId }],
          clock(),
          { bufferTimeMinutes: period.bufferTimeMinutes, excludeBookingId: current.id },
        );
        change = { interviewerId, slotId };
      }

      const changed = await tx.interviewBooking.updateMany({
        where: {
          id: current.id,
          periodId: period.id,
          status: "SCHEDULED",
          version: request.expectedVersion,
        },
        data: { ...change, status: nextStatus, version: { increment: 1 } },
      });
      if (changed.count !== 1) staleBooking();

      const booking = await tx.interviewBooking.findUniqueOrThrow({
        where: { id: current.id },
        include: bookingDetails,
      });
      await recordBooking(tx, booking, actorId, current);
      await advanceInputRevision(tx, period.id);
      return { booking: adminBookingView(booking) };
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    )
      bookingConflict();
    throw error;
  }
}

export async function listBookingPeriods(): Promise<BookingPeriodsResponse> {
  const periods = await prisma.interviewPeriod.findMany({
    select: { id: true, name: true, isOpen: true },
    orderBy: [
      { isOpen: "desc" },
      { startDate: "desc" },
      { createdAt: "desc" },
      { id: "asc" },
    ],
  });
  return { periods };
}

export function listAdminBookings(
  periodId: string,
  now = new Date(),
): Promise<BookingsResponse> {
  return prisma.$transaction(
    async (tx) => {
      const period = await tx.interviewPeriod.findUnique({
        where: { id: periodId },
        select: { id: true, inputRevision: true },
      });
      if (!period)
        throw new InterviewError(
          404,
          "PERIOD_NOT_FOUND",
          "Interview period not found",
        );
      const [bookings, slots, candidates, interviewers] = await Promise.all([
        tx.interviewBooking.findMany({
          where: { periodId },
          include: bookingDetails,
          orderBy: [{ slot: { startsAt: "asc" } }, { id: "asc" }],
        }),
        tx.interviewSlot.findMany({
          where: { periodId, startsAt: { gt: now } },
          include: { day: true },
          orderBy: { startsAt: "asc" },
        }),
        tx.interviewParticipation.findMany({
          where: { periodId, ...eligibleApplication(now) },
          include: {
            ...participationDetails,
            selections: { select: { slotId: true } },
          },
        }),
        tx.interviewRoster.findMany({
          where: {
            periodId,
            removedAt: null,
            interviewer: { disabledAt: null },
          },
          include: {
            interviewer: { select: { name: true, permittedRoles: true } },
            selections: { select: { slotId: true } },
          },
          orderBy: [{ interviewer: { name: "asc" } }, { interviewerId: "asc" }],
        }),
      ]);
      return {
        periodId,
        inputRevision: period.inputRevision,
        bookings: bookings.map(adminBookingView),
        slots: slots.map(slotView),
        candidates: candidates
          .map((entry) => {
            const application = linkedApplication(entry);
            return {
              participationId: entry.id,
              role: entry.role,
              applicationId: application.id,
              candidateName: application.fullName,
              slotIds: entry.selections.map(({ slotId }) => slotId),
              autoSchedulingBlocked: entry.autoSchedulingBlocked,
            };
          })
          .sort(
            (a, b) =>
              a.candidateName.localeCompare(b.candidateName) ||
              a.role.localeCompare(b.role),
          ),
        interviewers: interviewers.map(
          ({ interviewerId, interviewer, selections }) => ({
            interviewerId,
            interviewerName: interviewer.name,
            permittedRoles: interviewer.permittedRoles,
            slotIds: selections.map(({ slotId }) => slotId),
          }),
        ),
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
