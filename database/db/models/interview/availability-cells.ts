import { parseNewYorkDateTime } from "../../../../src/lib/interview/time";
import type { InterviewSlotView } from "../../../../src/types/interview";

const quarterHour = 15 * 60_000;
const floorQuarter = (time: number) =>
  Math.floor(time / quarterHour) * quarterHour;
const cellId = (time: number) => new Date(time).toISOString();

export function buildAvailabilityCells(
  dates: readonly string[],
  { startTime, endTime }: { startTime: string; endTime: string },
): InterviewSlotView[] {
  return dates.flatMap((date) => {
    const end = parseNewYorkDateTime(date, endTime).getTime();
    const cells: InterviewSlotView[] = [];
    for (
      let time = floorQuarter(parseNewYorkDateTime(date, startTime).getTime());
      time < end;
      time += quarterHour
    ) {
      const startsAt = cellId(time);
      cells.push({
        id: startsAt,
        date,
        startsAt,
        endsAt: cellId(time + quarterHour),
      });
    }
    return cells;
  });
}

function cellsOverlappingSlot({ startsAt, endsAt }: InterviewSlotView) {
  const ids: string[] = [];
  const end = Date.parse(endsAt);
  for (
    let time = floorQuarter(Date.parse(startsAt));
    time < end;
    time += quarterHour
  ) {
    ids.push(cellId(time));
  }
  return ids;
}

export function cellsForAvailabilitySlots(
  slots: readonly InterviewSlotView[],
  slotIds: ReadonlySet<string>,
) {
  return [
    ...new Set(
      slots.filter(({ id }) => slotIds.has(id)).flatMap(cellsOverlappingSlot),
    ),
  ];
}

export function slotsForAvailabilityCells(
  slots: readonly InterviewSlotView[],
  selected: ReadonlySet<string>,
  now: Date,
) {
  return slots
    .filter(
      (slot) =>
        Date.parse(slot.startsAt) > now.getTime() &&
        cellsOverlappingSlot(slot).every((id) => selected.has(id)),
    )
    .map(({ id }) => id);
}
