import { INTERVIEW_TIME_ZONE } from "../../types/interview";

const yearMonthDay = /^\d{4}-\d{2}-\d{2}$/;
const hourMinute = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const dayMs = 24 * 60 * 60 * 1000;
const minuteMs = 60 * 1000;

const localParts = new Intl.DateTimeFormat("en-US", {
  timeZone: INTERVIEW_TIME_ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
const dateTimeLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: INTERVIEW_TIME_ZONE,
  dateStyle: "full",
});
const timeLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: INTERVIEW_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
});
const wallTimeLabel = new Intl.DateTimeFormat("en-US", {
  timeZone: INTERVIEW_TIME_ZONE,
  hour: "numeric",
  minute: "2-digit",
});

function isoDate(date: Date): string {
  return date.toISOString().split("T")[0];
}

function calendarDate(value: string): Date {
  if (!yearMonthDay.test(value) || value.startsWith("0000")) {
    throw new RangeError("Enter a date in YYYY-MM-DD format");
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || isoDate(date) !== value) {
    throw new RangeError("Enter a valid calendar date");
  }
  return date;
}

function newYorkParts(value: Date): { date: string; time: string; seconds: string } {
  const parts = Object.fromEntries(localParts.formatToParts(value).map(({ type, value }) => [type, value]));
  return {
    date: `${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}`,
    time: `${parts.hour}:${parts.minute}`,
    seconds: parts.second,
  };
}

function utcOffset(epoch: number): number {
  const { date, time, seconds } = newYorkParts(new Date(epoch));
  return Date.parse(`${date}T${time}:${seconds}Z`) - epoch;
}

export function newYorkDate(value: Date | string): string {
  return newYorkParts(new Date(value)).date;
}

export function addCalendarDays(date: string, days: number): string {
  return isoDate(new Date(calendarDate(date).getTime() + days * dayMs));
}

export function newYorkWeekStart(value: Date | string): string {
  const date = newYorkDate(value);
  const day = calendarDate(date).getUTCDay();
  return addCalendarDays(date, -((day + 6) % 7));
}

export function parseNewYorkDateTime(date: string, time: string): Date {
  calendarDate(date);
  if (!hourMinute.test(time)) throw new RangeError("Enter a time in HH:mm format");
  const nominal = Date.parse(`${date}T${time}:00Z`);
  // Sample the offsets on both sides of the wall time, then round-trip each
  // possibility. A spring gap yields none and a fall overlap yields two.
  const offsets = new Set([utcOffset(nominal - dayMs), utcOffset(nominal + dayMs)]);
  const matches = Array.from(offsets, (offset) => new Date(nominal - offset)).filter((value) => {
    const parts = newYorkParts(value);
    return parts.date === date && parts.time === time && parts.seconds === "00";
  });
  if (matches.length !== 1) {
    throw new RangeError(`${date} ${time} is ambiguous or does not exist in New York`);
  }
  return matches[0];
}

export function candidateAccessEnd(endDate: string): Date {
  return parseNewYorkDateTime(addCalendarDays(endDate, 1), "00:00");
}

export function openDaySlots(date: string, startTime: string, endTime: string, duration: number) {
  if (!Number.isSafeInteger(duration) || duration <= 0) {
    throw new RangeError("Enter a positive slot duration in minutes");
  }
  const startsAt = parseNewYorkDateTime(date, startTime).getTime();
  const endsAt = parseNewYorkDateTime(date, endTime).getTime();
  const wallMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
  const wallDuration = (wallMinutes(endTime) - wallMinutes(startTime)) * minuteMs;
  if (wallDuration <= 0) throw new RangeError("Daily end time must be after the start time");
  if (endsAt - startsAt !== wallDuration) {
    throw new RangeError(`Daily hours on ${date} cross a New York daylight saving transition`);
  }
  const slotMs = duration * minuteMs;
  if (slotMs > wallDuration) throw new RangeError("Daily hours must fit at least one full slot");
  const slots: { startsAt: Date; endsAt: Date }[] = [];
  for (let cursor = startsAt; cursor + slotMs <= endsAt; cursor += slotMs) {
    slots.push({ startsAt: new Date(cursor), endsAt: new Date(cursor + slotMs) });
  }
  return slots;
}

export function formatInterviewTime(value: Date | string): string {
  return `${timeLabel.format(new Date(value))} (New York)`;
}

export function formatInterviewTimeRange(start: string, end: string): string {
  return `${wallTimeLabel.format(new Date(start))} – ${formatInterviewTime(end)}`;
}

export function formatInterviewDateTime(value: Date | string): string {
  return `${dateTimeLabel.format(new Date(value))}, ${formatInterviewTime(value)}`;
}
