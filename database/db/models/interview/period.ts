import type { InterviewPeriod, Prisma } from "@prisma/client";
import { z } from "zod";
import { candidateAccessEnd, openDaySlots, parseNewYorkDateTime } from "../../../../src/lib/interview/time";
import { InterviewError } from "../../../../src/server/interview/http";
import type { CandidateRole } from "../../../../src/types/ats";
import { MAX_INTERVIEW_BUFFER_MINUTES, type InterviewPeriodView, type InterviewSlotView, type PeriodConfig, type SavePeriodRequest } from "../../../../src/types/interview";
import { prisma } from "../../prisma";
import { findBookingSpacingConflict } from "./booking-spacing";
import { lockPeriodCatalog, withInterviewPeriod } from "./transactions";

const id = z.string().min(1).max(128);
const revision = z.number().int().positive();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const duration = z.number().int().positive().max(1439);
const softwareDeveloperSlotDurationMinutes = duration.optional();
const bufferTimeMinutes = z.number().int().min(0).max(MAX_INTERVIEW_BUFFER_MINUTES).optional();
const fields = {
  name: z.string().trim().min(1).max(160),
  startDate: date,
  endDate: date,
  openDates: z.array(date).min(1),
  startTime: time,
  endTime: time,
};

export const periodQuerySchema = z.object({ periodId: id.optional() }).strict();
export const savePeriodSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("create"), ...fields, slotDurationMinutes: duration.default(30), softwareDeveloperSlotDurationMinutes, bufferTimeMinutes,
  }).strict(),
  z.object({
    action: z.literal("update"), periodId: id, expectedRevision: revision,
    ...fields, slotDurationMinutes: duration, softwareDeveloperSlotDurationMinutes, bufferTimeMinutes,
  }).strict(),
  z.object({ action: z.literal("close"), periodId: id, expectedRevision: revision, confirm: z.literal(true) }).strict(),
]);

export const periodInclude = { days: { orderBy: { date: "asc" as const }, select: { date: true } } };
type PeriodWithDays = Prisma.InterviewPeriodGetPayload<{ include: typeof periodInclude }>;

function toView(period: PeriodWithDays): InterviewPeriodView {
  const { id, name, startDate, endDate, startTime, endTime, slotDurationMinutes, isOpen, gridVersion, inputRevision } = period;
  return {
    id, name, startDate, endDate, startTime, endTime, slotDurationMinutes, isOpen, gridVersion, inputRevision,
    softwareDeveloperSlotDurationMinutes: period.softwareDeveloperSlotDurationMinutes ?? slotDurationMinutes,
    bufferTimeMinutes: period.bufferTimeMinutes,
    openDates: period.days.map(({ date }) => date),
    candidateAccessEndsAt: period.candidateAccessEndsAt.toISOString(),
    geometryFrozen: period.geometryFrozenAt !== null,
  };
}

export function slotView(slot: {
  id: string; startsAt: Date; endsAt: Date; role?: CandidateRole | null; day: { date: string };
}): InterviewSlotView {
  return {
    id: slot.id, date: slot.day.date, startsAt: slot.startsAt.toISOString(), endsAt: slot.endsAt.toISOString(),
    ...(slot.role && { role: slot.role }),
  };
}

export async function readPeriod(periodId?: string): Promise<InterviewPeriodView | null> {
  const period = await prisma.interviewPeriod.findFirst({
    where: periodId ? { id: periodId } : { isOpen: true },
    include: periodInclude,
  });
  if (!period && periodId) throw new InterviewError(404, "PERIOD_NOT_FOUND", "Interview period not found");
  return period && toView(period);
}

function invalidGeometry(field: string, error: unknown): never {
  const message = error instanceof RangeError ? error.message : "Invalid interview period geometry";
  throw new InterviewError(422, "INVALID_INPUT", message, { fields: { [field]: [message] } });
}

export function buildPeriodGeometry(config: PeriodConfig) {
  try {
    parseNewYorkDateTime(config.startDate, "00:00");
  } catch (error) {
    invalidGeometry("startDate", error);
  }
  let candidateAccessEndsAt;
  try {
    candidateAccessEndsAt = candidateAccessEnd(config.endDate);
  } catch (error) {
    invalidGeometry("endDate", error);
  }
  if (config.startDate > config.endDate) {
    invalidGeometry("endDate", new RangeError("The final day must be on or after the first day"));
  }
  const openDates = Array.from(new Set(config.openDates)).sort();
  if (
    !openDates.length || openDates.length !== config.openDates.length ||
    openDates.some((date) => date < config.startDate || date > config.endDate)
  ) {
    invalidGeometry("openDates", new RangeError("Choose distinct open days within the inclusive period dates"));
  }
  const pmMinutes = config.slotDurationMinutes;
  const sdMinutes = config.softwareDeveloperSlotDurationMinutes ?? pmMinutes;
  function slotsFor(date: string, minutes: number, role: CandidateRole | null, field: string) {
    try {
      return openDaySlots(date, config.startTime, config.endTime, minutes).map((slot) => ({ ...slot, role }));
    } catch (error) {
      invalidGeometry(field, error);
    }
  }
  const days = openDates.map((date) => ({
    date,
    slots: pmMinutes === sdMinutes
      ? slotsFor(date, pmMinutes, null, "slotDurationMinutes")
      : [
          ...slotsFor(date, pmMinutes, "product_manager", "slotDurationMinutes"),
          ...slotsFor(date, sdMinutes, "software_developer", "softwareDeveloperSlotDurationMinutes"),
        ],
  }));
  return { candidateAccessEndsAt, days };
}

function sameGeometry(current: PeriodWithDays, input: PeriodConfig): boolean {
  return current.startDate === input.startDate && current.endDate === input.endDate &&
    current.startTime === input.startTime && current.endTime === input.endTime &&
    current.slotDurationMinutes === input.slotDurationMinutes &&
    (current.softwareDeveloperSlotDurationMinutes ?? current.slotDurationMinutes) ===
      (input.softwareDeveloperSlotDurationMinutes ?? input.slotDurationMinutes) &&
    current.days.map(({ date }) => date).join(",") === [...input.openDates].sort().join(",");
}

async function saveGrid(
  tx: Prisma.TransactionClient,
  periodId: string,
  days: ReturnType<typeof buildPeriodGeometry>["days"],
) {
  const existing = await tx.interviewDay.findMany({
    where: { periodId },
    select: { id: true, date: true, slots: { select: { id: true, startsAt: true, endsAt: true, role: true } } },
  });
  const dates = new Set(days.map(({ date }) => date));
  const removed = existing.filter(({ date }) => !dates.has(date)).map(({ id }) => id);
  if (removed.length) await tx.interviewDay.deleteMany({ where: { periodId, id: { in: removed } } });

  const byDate = new Map(existing.map((day) => [day.date, day]));
  const bounds = ({ startsAt, endsAt }: { startsAt: Date; endsAt: Date }) =>
    `${startsAt.toISOString()}:${endsAt.toISOString()}`;
  for (const day of days) {
    const oldDay = byDate.get(day.date);
    const dayId = oldDay?.id ?? (await tx.interviewDay.create({ data: { periodId, date: day.date } })).id;
    const oldSlots = oldDay?.slots ?? [];
    const desired = new Set(day.slots.map(bounds));
    const obsoleteSlots = oldSlots.filter((slot) => !desired.has(bounds(slot))).map(({ id }) => id);
    if (obsoleteSlots.length) {
      await tx.interviewSlot.deleteMany({ where: { periodId, dayId, id: { in: obsoleteSlots } } });
    }
    const previous = new Map(oldSlots.map((slot) => [bounds(slot), slot]));
    const additions = day.slots.filter((slot) => !previous.has(bounds(slot)));
    // An unchanged interval retains its ID when the grid switches scopes.
    const scopeChanges = new Map<CandidateRole | null, string[]>();
    for (const slot of day.slots) {
      const oldSlot = previous.get(bounds(slot));
      if (!oldSlot || oldSlot.role === slot.role) continue;
      const ids = scopeChanges.get(slot.role) ?? [];
      ids.push(oldSlot.id);
      scopeChanges.set(slot.role, ids);
    }
    for (const [role, ids] of scopeChanges) {
      await tx.interviewSlot.updateMany({ where: { id: { in: ids } }, data: { role } });
    }
    if (additions.length) {
      await tx.interviewSlot.createMany({ data: additions.map((slot) => ({ ...slot, periodId, dayId })) });
    }
  }
}

function requireOpen(period: InterviewPeriod) {
  if (!period.isOpen) throw new InterviewError(409, "PERIOD_CLOSED", "The interview period is closed");
}

export async function savePeriod(input: SavePeriodRequest): Promise<InterviewPeriodView> {
  if (input.action === "create") {
    const { action: _, openDates, slotDurationMinutes = 30, ...fields } = input;
    const geometry = buildPeriodGeometry({ ...fields, openDates, slotDurationMinutes });
    return prisma.$transaction(async (tx) => {
      await lockPeriodCatalog(tx);
      const openPeriod = await tx.interviewPeriod.findFirst({ where: { isOpen: true }, select: { id: true } });
      if (openPeriod) throw new InterviewError(409, "OPEN_PERIOD_EXISTS", "Close the current period before opening another");
      const created = await tx.interviewPeriod.create({
        data: { ...fields, slotDurationMinutes, candidateAccessEndsAt: geometry.candidateAccessEndsAt },
      });
      await saveGrid(tx, created.id, geometry.days);
      return toView({ ...created, days: geometry.days });
    });
  }

  return withInterviewPeriod(input.periodId, async (tx, period) => {
    if (period.inputRevision !== input.expectedRevision) {
      throw new InterviewError(409, "STALE_PERIOD", "The period changed. Refresh its settings and try again.");
    }
    requireOpen(period);
    if (input.action === "close") {
      await tx.$executeRaw`
        WITH removed AS (
          DELETE FROM "interview_bookings"
          WHERE "periodId" = ${period.id} AND status IN ('SCHEDULED', 'IN_PROGRESS')
          RETURNING id
        )
        UPDATE "interview_notifications"
        SET status = 'SUPPRESSED', "updatedAt" = CURRENT_TIMESTAMP
        WHERE "bookingId" IN (SELECT id FROM removed)
          AND kind IN ('BOOKING_CONFIRMED', 'BOOKING_CHANGED')
          AND status IN ('PENDING', 'FAILED')
      `;
      return toView(await tx.interviewPeriod.update({
        where: { id: period.id },
        data: { isOpen: false, inputRevision: { increment: 1 } },
        include: periodInclude,
      }));
    }
    const current = await tx.interviewPeriod.findUniqueOrThrow({ where: { id: period.id }, include: periodInclude });
    const geometryChanges = !sameGeometry(current, input);
    if (geometryChanges && period.geometryFrozenAt) {
      throw new InterviewError(409, "GEOMETRY_FROZEN",
        "The schedule grid is locked after the first invitation or submission. Review opening a new period to change it.");
    }
    const { name, startDate, endDate, startTime, endTime, slotDurationMinutes } = input;
    const nextBuffer = input.bufferTimeMinutes ?? period.bufferTimeMinutes;
    if (nextBuffer > period.bufferTimeMinutes) {
      const bookings = await tx.interviewBooking.findMany({
        where: { periodId: period.id, status: { not: "CANCELLED" } },
        select: { id: true, interviewerId: true, personId: true, slot: { select: { startsAt: true, endsAt: true } } },
      });
      const pair = findBookingSpacingConflict(bookings, nextBuffer * 60_000, new Date());
      if (pair) {
        throw new InterviewError(409, "BUFFER_CONFLICT",
          "Existing bookings leave less than this break. Move or cancel the affected interviews before increasing the buffer.",
          { bookingIds: pair.map(({ id }) => id) });
      }
    }
    if (!geometryChanges) {
      if (name === period.name && nextBuffer === period.bufferTimeMinutes) return toView(current);
      return toView(await tx.interviewPeriod.update({
        where: { id: period.id },
        data: { name, bufferTimeMinutes: nextBuffer, inputRevision: { increment: 1 } }, include: periodInclude,
      }));
    }
    const geometry = buildPeriodGeometry(input);
    await saveGrid(tx, period.id, geometry.days);
    return toView(await tx.interviewPeriod.update({
      where: { id: period.id },
      data: {
        name, startDate, endDate, startTime, endTime, slotDurationMinutes,
        bufferTimeMinutes: nextBuffer,
        softwareDeveloperSlotDurationMinutes: input.softwareDeveloperSlotDurationMinutes ?? null,
        candidateAccessEndsAt: geometry.candidateAccessEndsAt,
        gridVersion: { increment: 1 }, inputRevision: { increment: 1 },
      },
      include: periodInclude,
    }));
  });
}
