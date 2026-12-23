BEGIN;

WITH removed AS (
    DELETE FROM "interview_bookings" AS booking
    USING "interview_periods" AS period
    WHERE period.id = booking."periodId" AND NOT period."isOpen"
      AND booking.status IN ('SCHEDULED', 'IN_PROGRESS')
    RETURNING booking.id
)
UPDATE "interview_notifications"
SET status = 'SUPPRESSED', "updatedAt" = CURRENT_TIMESTAMP
WHERE "bookingId" IN (SELECT id FROM removed)
  AND kind IN ('BOOKING_CONFIRMED', 'BOOKING_CHANGED')
  AND status IN ('PENDING', 'FAILED');

COMMIT;
