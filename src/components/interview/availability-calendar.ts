import type { InterviewSlotView } from "../../types/interview";
import { wallMinutes } from "./portal-calendar";

export function availabilityWindows(slots: readonly InterviewSlotView[]) {
  return slots.map((slot) => ({
    ...slot,
    startMinute: wallMinutes(slot.startsAt),
    endMinute: wallMinutes(slot.endsAt) || 24 * 60,
  }));
}

export type AvailabilityWindow = ReturnType<typeof availabilityWindows>[number];
export type CalendarPoint = { day: number; minute: number };

export function availabilityRange(
  dates: readonly string[],
  windows: readonly AvailabilityWindow[],
  anchor: CalendarPoint,
  end: CalendarPoint,
) {
  const selectedDates = new Set(
    dates.slice(
      Math.min(anchor.day, end.day),
      Math.max(anchor.day, end.day) + 1,
    ),
  );
  const startMinute = Math.min(anchor.minute, end.minute);
  const endMinute = Math.max(anchor.minute, end.minute);
  return windows.filter(
    (slot) =>
      selectedDates.has(slot.date) &&
      slot.startMinute <= endMinute &&
      slot.endMinute > startMinute,
  );
}
