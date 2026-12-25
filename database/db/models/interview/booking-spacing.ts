export type SlotBounds = { startsAt: Date; endsAt: Date };

type ScheduledTime = {
  personId: string;
  interviewerId: string;
  slot: SlotBounds;
};

export function findBookingSpacingConflict<T extends ScheduledTime>(
  bookings: readonly T[],
  bufferMs: number,
  after?: Date,
): [T, T] | undefined {
  const byPerson = new Map<string, T>();
  const byInterviewer = new Map<string, T>();
  const ordered = [...bookings].sort(
    (a, b) => a.slot.startsAt.getTime() - b.slot.startsAt.getTime(),
  );

  for (const booking of ordered) {
    const { startsAt, endsAt } = booking.slot;
    for (const [calendar, id] of [
      [byPerson, booking.personId],
      [byInterviewer, booking.interviewerId],
    ] as const) {
      const previous = calendar.get(id);
      if (!previous) {
        calendar.set(id, booking);
        continue;
      }
      if ((!after || startsAt > after) && startsAt.getTime() < previous.slot.endsAt.getTime() + bufferMs) {
        return [previous, booking];
      }
      if (endsAt > previous.slot.endsAt) calendar.set(id, booking);
    }
  }
}
