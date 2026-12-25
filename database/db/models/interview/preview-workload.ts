import type {
  InterviewCalendarAssignment,
  InterviewSlotView,
  PreviewInterviewerSchedule,
} from "../../../../src/types/interview";

function minutesCovered(slots: readonly InterviewSlotView[]): number {
  const intervals = slots
    .map(({ startsAt, endsAt }) => ({
      start: Date.parse(startsAt),
      end: Date.parse(endsAt),
    }))
    .sort((a, b) => a.start - b.start);
  let milliseconds = 0;
  let coveredThrough = -Infinity;
  for (const { start, end } of intervals) {
    milliseconds += Math.max(0, end - Math.max(start, coveredThrough));
    coveredThrough = Math.max(coveredThrough, end);
  }
  return milliseconds / 60_000;
}

export function previewWorkload(
  availability: readonly InterviewSlotView[],
  interviews: readonly {
    assignment: InterviewCalendarAssignment;
    graduatingYear: number;
  }[],
  currentYear: number,
): Omit<PreviewInterviewerSchedule, "interviewerId" | "interviewerName"> {
  const assignments = interviews
    .map(({ assignment }) => assignment)
    .sort((a, b) => a.slot.startsAt.localeCompare(b.slot.startsAt));
  const bookedSlots = assignments.map(({ slot }) => slot);
  const bookedMinutes = minutesCovered(bookedSlots);
  const availableMinutes = minutesCovered(availability);
  const seniors = interviews.filter(
    ({ graduatingYear }) => graduatingYear - currentYear < 2,
  ).length;
  return {
    assignments,
    bookedMinutes,
    availableMinutes,
    // Count the intersection so a booking outside submitted availability never inflates utilization.
    filledMinutes:
      availableMinutes +
      bookedMinutes -
      minutesCovered([...availability, ...bookedSlots]),
    juniors: interviews.length - seniors,
    seniors,
  };
}
