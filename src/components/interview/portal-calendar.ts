import {
  addCalendarDays,
  newYorkWeekStart,
  parseNewYorkDateTime,
} from "../../lib/interview/time";
import {
  INTERVIEW_TIME_ZONE,
  type InterviewCalendarAssignment,
} from "../../types/interview";

const weekdayFormat = new Intl.DateTimeFormat("en-US", {
  weekday: "short",
  timeZone: INTERVIEW_TIME_ZONE,
});
const dayFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: INTERVIEW_TIME_ZONE,
});
const weekFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: INTERVIEW_TIME_ZONE,
});
const wallTimeFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: INTERVIEW_TIME_ZONE,
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

const timeLabelFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  hour: "numeric",
});

const eventStartFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: INTERVIEW_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
});
const eventEndFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: INTERVIEW_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});

export function portalWeekStart(
  value: string | string[] | undefined,
  fallback: string,
) {
  if (typeof value !== "string") return fallback;
  try {
    // Require the Monday represented by the route, including weeks crossing DST.
    return newYorkWeekStart(parseNewYorkDateTime(value, "12:00")) === value
      ? value
      : fallback;
  } catch {
    return fallback;
  }
}

export function scheduleHref(weekStart?: string) {
  return weekStart
    ? `/interview?tab=schedule&weekStart=${encodeURIComponent(weekStart)}`
    : "/interview?tab=schedule";
}

export function scoringHref(assignmentId: string, weekStart: string) {
  return `/interview/score/${encodeURIComponent(assignmentId)}?weekStart=${encodeURIComponent(weekStart)}`;
}

export function weekLabel(weekStart: string, weekEnd: string) {
  const start = parseNewYorkDateTime(weekStart, "12:00");
  const end = parseNewYorkDateTime(weekEnd, "12:00");
  const startFormat =
    weekStart.slice(0, 4) === weekEnd.slice(0, 4) ? dayFormat : weekFormat;
  return `${startFormat.format(start)} – ${weekFormat.format(end)}`;
}

export function weekDays(weekStart: string) {
  return calendarDays(
    Array.from({ length: 7 }, (_, index) => addCalendarDays(weekStart, index)),
  );
}

export function calendarDays(dates: readonly string[]) {
  return dates.map((date) => {
    const noon = parseNewYorkDateTime(date, "12:00");
    return {
      date,
      weekday: weekdayFormat.format(noon),
      label: dayFormat.format(noon),
    };
  });
}

const minutesPerHour = 60;
const minutesPerDay = 24 * minutesPerHour;
const minimumCardMinutes = 30;

export function wallMinutes(instant: string) {
  const [hours, minutes] = wallTimeFormat
    .format(new Date(instant))
    .split(":")
    .map(Number);
  return hours * minutesPerHour + minutes;
}

export function calendarTimeRange({
  startsAt,
  endsAt,
}: Pick<InterviewCalendarAssignment["slot"], "startsAt" | "endsAt">) {
  const startParts = eventStartFormat.formatToParts(new Date(startsAt));
  const endParts = eventEndFormat.formatToParts(new Date(endsAt));
  const period = (parts: Intl.DateTimeFormatPart[]) =>
    parts.find(({ type }) => type === "dayPeriod")?.value;
  const start = (
    period(startParts) === period(endParts)
      ? startParts.filter(({ type }) => type !== "dayPeriod")
      : startParts
  )
    .map(({ value }) => value)
    .join("")
    .trimEnd();
  const end = endParts.map(({ value }) => value).join("");
  return `${start}–${end}`;
}

interface CalendarEntry {
  assignment: InterviewCalendarAssignment;
  start: number;
  end: number;
}

interface CalendarPlacement extends CalendarEntry {
  lane: number;
  lanes: number;
}

function placeDay(entries: CalendarEntry[]): CalendarPlacement[] {
  const placements: CalendarPlacement[] = [];
  let cluster: Omit<CalendarPlacement, "lanes">[] = [];
  let laneEnds: number[] = [];

  function finishCluster() {
    for (const entry of cluster)
      placements.push({ ...entry, lanes: laneEnds.length });
    cluster = [];
    laneEnds = [];
  }

  for (const entry of entries) {
    if (laneEnds.every((end) => end <= entry.start)) finishCluster();
    const freeLane = laneEnds.findIndex((end) => end <= entry.start);
    const lane = freeLane === -1 ? laneEnds.length : freeLane;
    laneEnds[lane] = entry.end;
    cluster.push({ ...entry, lane });
  }
  finishCluster();
  return placements;
}

export function layoutCalendarWeek(
  assignments: readonly InterviewCalendarAssignment[],
  periodHours?: { startTime: string; endTime: string },
) {
  const hoursFromClock = (time: string) =>
    Number(time.slice(0, 2)) + Number(time.slice(3)) / minutesPerHour;
  let firstHour = periodHours
    ? Math.floor(hoursFromClock(periodHours.startTime))
    : 8;
  let lastHour = periodHours
    ? Math.ceil(hoursFromClock(periodHours.endTime))
    : 18;
  const entriesByDate = new Map<string, CalendarEntry[]>();

  for (const assignment of assignments) {
    const { date, startsAt, endsAt } = assignment.slot;
    const start = Math.min(
      wallMinutes(startsAt),
      minutesPerDay - minimumCardMinutes,
    );
    const wallEnd = wallMinutes(endsAt);
    const end = Math.max(start + minimumCardMinutes, wallEnd || minutesPerDay);
    firstHour = Math.min(firstHour, Math.floor(start / minutesPerHour));
    lastHour = Math.max(lastHour, Math.ceil(end / minutesPerHour));
    const entries = entriesByDate.get(date) ?? [];
    entries.push({ assignment, start, end });
    entriesByDate.set(date, entries);
  }

  const byDate = new Map<string, CalendarPlacement[]>();
  for (const [date, entries] of entriesByDate) {
    entries.sort(
      (a, b) =>
        a.start - b.start ||
        a.assignment.slot.startsAt.localeCompare(b.assignment.slot.startsAt),
    );
    byDate.set(date, placeDay(entries));
  }

  const hours = Array.from({ length: lastHour - firstHour }, (_, index) => {
    const hour = firstHour + index;
    return { hour, label: timeLabelFormat.format(Date.UTC(2000, 0, 1, hour)) };
  });

  return { startMinute: firstHour * minutesPerHour, hours, byDate };
}
