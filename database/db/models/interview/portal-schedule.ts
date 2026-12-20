import { Prisma } from "@prisma/client";
import { z } from "zod";
import {
  addCalendarDays,
  newYorkWeekStart,
  parseNewYorkDateTime,
} from "../../../../src/lib/interview/time";
import { InterviewError } from "../../../../src/server/interview/http";
import type {
  InterviewerAssignment,
  InterviewMeResponse,
  WeekScheduleRequest,
  WeekScheduleResponse,
} from "../../../../src/types/interview";
import { prisma } from "../../prisma";
import { slotView } from "./period";
import {
  recheckPortalSession,
  type InterviewerPortalSession,
  type PortalSession,
} from "./sessions";

const portalSlot = {
  id: true,
  startsAt: true,
  endsAt: true,
  day: { select: { date: true } },
} satisfies Prisma.InterviewSlotSelect;
const assignmentSelect = {
  id: true,
  role: true,
  status: true,
  version: true,
  slot: { select: portalSlot },
  participation: {
    select: {
      productManager: { select: { fullName: true } },
      softwareDeveloper: { select: { fullName: true } },
    },
  },
} satisfies Prisma.InterviewBookingSelect;
type PortalBooking = Prisma.InterviewBookingGetPayload<{
  select: typeof assignmentSelect;
}>;

function toAssignment(booking: PortalBooking): InterviewerAssignment {
  const candidate =
    booking.role === "product_manager"
      ? booking.participation.productManager
      : booking.participation.softwareDeveloper;
  if (!candidate) throw new Error("Interview booking has no application name");
  return {
    id: booking.id,
    role: booking.role,
    status: booking.status,
    version: booking.version,
    candidateName: candidate.fullName,
    slot: slotView(booking.slot),
  };
}

async function currentPrincipal(
  tx: Prisma.TransactionClient,
  principal: PortalSession,
) {
  const result = await recheckPortalSession(tx, principal);
  if (!result)
    throw new InterviewError(
      401,
      "UNAUTHORIZED",
      "Interview session has expired or is unavailable",
    );
  return result;
}

export function readInterviewMe(
  principal: PortalSession,
  now = new Date(),
): Promise<InterviewMeResponse> {
  return prisma.$transaction(
    async (tx) => {
      const current = await currentPrincipal(tx, principal);
      if (current.kind === "candidate") {
        const entry = await tx.interviewParticipation.findUnique({
          where: {
            periodId_id: {
              id: current.participationId,
              periodId: current.periodId,
            },
          },
          select: {
            role: true,
            submittedAt: true,
            autoSchedulingBlocked: true,
            bookings: {
              where: { status: { not: "CANCELLED" } },
              take: 1,
              select: { status: true, slot: { select: portalSlot } },
            },
          },
        });
        if (!entry)
          throw new InterviewError(
            404,
            "PARTICIPATION_NOT_FOUND",
            "Interview application not found",
          );
        const [booking] = entry.bookings;
        const status = entry.autoSchedulingBlocked
          ? "CANCELLED"
          : entry.submittedAt
            ? "AWAITING_BOOKING"
            : "NEEDS_AVAILABILITY";
        return {
          kind: "candidate",
          role: entry.role,
          status: booking?.status ?? status,
          slot: booking ? slotView(booking.slot) : null,
        };
      }

      const owner = {
        interviewerId: current.interviewerId,
        role: { in: current.permittedRoles },
      };
      const [remainingScheduled, inProgress, next] = await Promise.all([
        tx.interviewBooking.count({ where: { ...owner, status: "SCHEDULED" } }),
        tx.interviewBooking.count({
          where: { ...owner, status: "IN_PROGRESS" },
        }),
        tx.interviewBooking.findFirst({
          where: {
            ...owner,
            status: { in: ["SCHEDULED", "IN_PROGRESS"] },
            slot: { endsAt: { gt: now } },
          },
          orderBy: [{ slot: { startsAt: "asc" } }, { id: "asc" }],
          select: assignmentSelect,
        }),
      ]);
      return {
        kind: "interviewer",
        permittedRoles: current.permittedRoles,
        remainingScheduled,
        inProgress,
        nextAssignment: next ? toAssignment(next) : null,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

export const weekQuerySchema = z
  .object({ weekStart: z.string().max(10).optional() })
  .strict();

function weekBounds(weekStart: string) {
  try {
    const start = parseNewYorkDateTime(weekStart, "00:00");
    if (newYorkWeekStart(start) !== weekStart)
      throw new RangeError("Week starts on Monday");
    return {
      start,
      end: parseNewYorkDateTime(addCalendarDays(weekStart, 7), "00:00"),
      weekEnd: addCalendarDays(weekStart, 6),
    };
  } catch {
    throw new InterviewError(
      422,
      "INVALID_WEEK",
      "Choose a Monday date in New York",
      { fields: { weekStart: ["Choose a valid Monday date"] } },
    );
  }
}

export function readInterviewWeek(
  principal: InterviewerPortalSession,
  query: WeekScheduleRequest,
  now = new Date(),
): Promise<WeekScheduleResponse> {
  const weekStart = query.weekStart ?? newYorkWeekStart(now);
  const { start, end, weekEnd } = weekBounds(weekStart);
  return prisma.$transaction(
    async (tx) => {
      const current = await currentPrincipal(tx, principal);
      if (current.kind !== "interviewer")
        throw new InterviewError(
          403,
          "FORBIDDEN",
          "Interviewer access required",
        );
      const assignments = await tx.interviewBooking.findMany({
        where: {
          interviewerId: current.interviewerId,
          slot: { startsAt: { gte: start, lt: end } },
          OR: [
            { status: "COMPLETED" },
            { role: { in: current.permittedRoles } },
          ],
        },
        orderBy: [{ slot: { startsAt: "asc" } }, { id: "asc" }],
        select: assignmentSelect,
      });
      return { weekStart, weekEnd, assignments: assignments.map(toAssignment) };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}
