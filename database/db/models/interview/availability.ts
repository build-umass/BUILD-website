import { Prisma, type InterviewPeriod } from "@prisma/client";
import { z } from "zod";
import { InterviewError } from "../../../../src/server/interview/http";
import type {
  AvailabilityResponse,
  SaveAvailabilityRequest,
} from "../../../../src/types/interview";
import { prisma } from "../../prisma";
import {
  buildAvailabilityCells,
  cellsForAvailabilitySlots,
  slotsForAvailabilityCells,
} from "./availability-cells";
import { slotView } from "./period";
import { recheckPortalSession, type PortalSession } from "./sessions";
import { withInterviewPeriod } from "./transactions";

const id = z.string().min(1).max(128);
const revision = {
  periodId: id,
  gridVersion: z.number().int().positive(),
  availabilityVersion: z.number().int().nonnegative(),
};
const distinct = (ids: string[]) => new Set(ids).size === ids.length;
export const saveAvailabilitySchema = z.union([
  z
    .object({
      ...revision,
      cellIds: z.array(id).refine(distinct, "Select each time once"),
    })
    .strict(),
  z
    .object({
      ...revision,
      slotIds: z.array(id).min(1).refine(distinct, "Select each time once"),
    })
    .strict(),
]);

function periodNotFound(): never {
  throw new InterviewError(
    404,
    "PERIOD_NOT_FOUND",
    "Interview period not found",
  );
}

async function readOwner(
  tx: Prisma.TransactionClient,
  principal: PortalSession,
  periodId: string,
  now: Date,
) {
  if (principal.kind === "candidate") {
    if (principal.periodId !== periodId) periodNotFound();
    const participation = await tx.interviewParticipation.findUnique({
      where: { periodId_id: { periodId, id: principal.participationId } },
      select: {
        availabilityVersion: true,
        availabilityCellIds: true,
        submittedAt: true,
        selections: { select: { slotId: true } },
      },
    });
    if (!participation) periodNotFound();
    return { ...participation, requiredSlotIds: [] };
  }
  const roster = await tx.interviewRoster.findUnique({
    where: {
      periodId_interviewerId: {
        periodId,
        interviewerId: principal.interviewerId,
      },
    },
    select: {
      availabilityVersion: true,
      availabilityCellIds: true,
      submittedAt: true,
      removedAt: true,
      selections: { select: { slotId: true } },
      bookings: {
        where: {
          status: { not: "CANCELLED" },
          slot: { startsAt: { gt: now } },
        },
        select: { slotId: true },
      },
    },
  });
  if (!roster || roster.removedAt) periodNotFound();
  return {
    ...roster,
    requiredSlotIds: roster.bookings.map(({ slotId }) => slotId),
  };
}

async function getCurrentSession(
  tx: Prisma.TransactionClient,
  principal: PortalSession,
) {
  const current = await recheckPortalSession(tx, principal);
  if (!current)
    throw new InterviewError(
      401,
      "UNAUTHORIZED",
      "Interview session has expired or is unavailable",
    );
  return current;
}

function availableSlotScope(
  current: PortalSession,
  requiredSlotIds: string[],
): Prisma.InterviewSlotWhereInput {
  const roles =
    current.kind === "candidate" ? [current.role] : current.permittedRoles;
  return {
    OR: [
      { role: null },
      { role: { in: roles } },
      { id: { in: requiredSlotIds } },
    ],
  };
}

type AvailabilityPeriod = Pick<
  InterviewPeriod,
  "id" | "gridVersion" | "isOpen" | "startTime" | "endTime"
>;

async function readGrid(
  tx: Prisma.TransactionClient,
  current: PortalSession,
  period: AvailabilityPeriod,
  requiredSlotIds: string[],
) {
  const rows = await tx.interviewSlot.findMany({
    where: {
      periodId: period.id,
      ...availableSlotScope(current, requiredSlotIds),
    },
    orderBy: [{ startsAt: "asc" }, { role: "asc" }],
    select: {
      id: true,
      startsAt: true,
      endsAt: true,
      role: true,
      day: { select: { date: true } },
    },
  });
  const slots = rows.map(slotView);
  const dates = [...new Set(slots.map(({ date }) => date))].sort();
  return { slots, cells: buildAvailabilityCells(dates, period) };
}

async function readAvailability(
  tx: Prisma.TransactionClient,
  current: PortalSession,
  period: AvailabilityPeriod,
  now: Date,
): Promise<AvailabilityResponse> {
  const owner = await readOwner(tx, current, period.id, now);
  const { slots, cells } = await readGrid(
    tx,
    current,
    period,
    owner.requiredSlotIds,
  );
  const selected = new Set(owner.selections.map(({ slotId }) => slotId));
  const required = new Set(owner.requiredSlotIds);
  const selectedCells = new Set(
    owner.availabilityCellIds.length
      ? owner.availabilityCellIds
      : cellsForAvailabilitySlots(slots, selected),
  );
  const requiredCells = new Set(cellsForAvailabilitySlots(slots, required));
  const hasFutureCells = cells.some(
    ({ endsAt }) => Date.parse(endsAt) > now.getTime(),
  );
  return {
    periodId: period.id,
    gridVersion: period.gridVersion,
    slots,
    cells,
    selectedCellIds: cells
      .filter(({ id }) => selectedCells.has(id))
      .map(({ id }) => id),
    requiredCellIds: cells
      .filter(({ id }) => requiredCells.has(id))
      .map(({ id }) => id),
    slotIds: slots.filter(({ id }) => selected.has(id)).map(({ id }) => id),
    requiredSlotIds: slots
      .filter(({ id }) => required.has(id))
      .map(({ id }) => id),
    availabilityVersion: owner.availabilityVersion,
    submittedAt: owner.submittedAt?.toISOString() ?? null,
    editable:
      period.isOpen &&
      hasFutureCells &&
      (current.kind === "interviewer" || !owner.submittedAt),
  };
}

export function getAvailability(
  principal: PortalSession,
  now = new Date(),
): Promise<AvailabilityResponse> {
  return prisma.$transaction(
    async (tx) => {
      const current = await getCurrentSession(tx, principal);
      const period = await tx.interviewPeriod.findFirst({
        where:
          current.kind === "candidate"
            ? { id: current.periodId }
            : { isOpen: true },
        select: {
          id: true,
          gridVersion: true,
          isOpen: true,
          startTime: true,
          endTime: true,
        },
      });
      if (!period) periodNotFound();
      return readAvailability(tx, current, period, now);
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead },
  );
}

function invalidSelection(message: string): never {
  throw new InterviewError(422, "INVALID_INPUT", message, {
    fields: { slotIds: [message] },
  });
}

export async function replaceAvailability(
  principal: PortalSession,
  input: SaveAvailabilityRequest,
  clock?: Date,
): Promise<AvailabilityResponse> {
  if (principal.kind === "candidate" && principal.periodId !== input.periodId)
    periodNotFound();
  return withInterviewPeriod(input.periodId, async (tx, period) => {
    const now = clock ?? new Date();
    const current = await getCurrentSession(tx, principal);
    const owner = await readOwner(tx, current, period.id, now);
    if (
      !period.isOpen ||
      period.gridVersion !== input.gridVersion ||
      owner.availabilityVersion !== input.availabilityVersion
    ) {
      throw new InterviewError(
        409,
        "STALE_AVAILABILITY",
        "Availability has changed. Refresh and try again.",
      );
    }
    if (current.kind === "candidate" && owner.submittedAt) {
      throw new InterviewError(
        409,
        "ALREADY_SUBMITTED",
        "Availability has already been submitted for this application",
      );
    }

    const future = { periodId: period.id, startsAt: { gt: now } };
    let slotIds: string[];
    let availabilityCellIds: string[] = [];
    if ("cellIds" in input) {
      const { slots, cells } = await readGrid(
        tx,
        current,
        period,
        owner.requiredSlotIds,
      );
      const futureCells = new Set(
        cells
          .filter(({ endsAt }) => Date.parse(endsAt) > now.getTime())
          .map(({ id }) => id),
      );
      const requested = new Set(input.cellIds);
      if (
        requested.size !== input.cellIds.length ||
        (!requested.size && !owner.requiredSlotIds.length)
      ) {
        invalidSelection("Select one or more distinct times");
      }
      if (input.cellIds.some((id) => !futureCells.has(id))) {
        invalidSelection(
          "Select available 15-minute times in the current interview period",
        );
      }
      const booked = new Set(owner.requiredSlotIds);
      const eligibleSlots = slots.filter(({ id }) => !booked.has(id));
      slotIds = [
        ...owner.requiredSlotIds,
        ...slotsForAvailabilityCells(eligibleSlots, requested, now),
      ];
      const previous = new Set(
        owner.availabilityCellIds.length
          ? owner.availabilityCellIds
          : cellsForAvailabilitySlots(
              slots,
              new Set(owner.selections.map(({ slotId }) => slotId)),
            ),
      );
      availabilityCellIds = cells
        .filter(
          ({ id }) =>
            requested.has(id) || (!futureCells.has(id) && previous.has(id)),
        )
        .map(({ id }) => id);
    } else {
      slotIds = input.slotIds;
      const requested = new Set(slotIds);
      if (!requested.size || requested.size !== slotIds.length)
        invalidSelection("Select one or more distinct times");
      if (owner.requiredSlotIds.some((id) => !requested.has(id))) {
        invalidSelection("Keep the times of your confirmed interviews");
      }
      const validSlots = await tx.interviewSlot.count({
        where: {
          ...future,
          ...availableSlotScope(current, owner.requiredSlotIds),
          id: { in: slotIds },
        },
      });
      if (validSlots !== requested.size)
        invalidSelection(
          "Select future times available for your interview roles",
        );
    }

    // A candidate can add to a draft until it covers a complete interview.
    const submittedAt =
      current.kind === "candidate" && !slotIds.length ? null : now;
    const versionUpdate = {
      availabilityVersion: { increment: 1 },
      availabilityCellIds,
      submittedAt,
    };
    if (current.kind === "candidate") {
      const { participationId } = current;
      await tx.interviewCandidateSelection.deleteMany({
        where: { periodId: period.id, participationId },
      });
      await tx.interviewCandidateSelection.createMany({
        data: slotIds.map((slotId) => ({
          slotId,
          participationId,
          periodId: period.id,
        })),
      });
      await tx.interviewParticipation.update({
        where: { id: participationId },
        data: versionUpdate,
      });
    } else {
      const { interviewerId } = current;
      // Historical selections stay in place and cannot be submitted again.
      await tx.interviewInterviewerSelection.deleteMany({
        where: { periodId: period.id, interviewerId, slot: future },
      });
      await tx.interviewInterviewerSelection.createMany({
        data: slotIds.map((slotId) => ({
          slotId,
          interviewerId,
          periodId: period.id,
        })),
      });
      await tx.interviewRoster.update({
        where: {
          periodId_interviewerId: { periodId: period.id, interviewerId },
        },
        data: versionUpdate,
      });
    }
    await tx.interviewPeriod.update({
      where: { id: period.id },
      data: {
        inputRevision: { increment: 1 },
        geometryFrozenAt: period.geometryFrozenAt ?? now,
      },
    });
    return readAvailability(tx, current, period, now);
  });
}
