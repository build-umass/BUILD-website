BEGIN;

ALTER TABLE "interview_periods"
    ADD COLUMN "softwareDeveloperSlotDurationMinutes" INTEGER,
    ADD CONSTRAINT "interview_period_sd_slot_duration_check"
        CHECK ("softwareDeveloperSlotDurationMinutes" BETWEEN 1 AND 1439);

ALTER TABLE "interview_slots" ADD COLUMN "role" "CandidateRole";

CREATE UNIQUE INDEX "interview_slots_periodId_startsAt_endsAt_key"
    ON "interview_slots"("periodId", "startsAt", "endsAt");

DROP INDEX "interview_slots_periodId_startsAt_key";

COMMIT;
