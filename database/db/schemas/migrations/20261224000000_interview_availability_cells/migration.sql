BEGIN;

ALTER TABLE "interview_participations"
    ADD COLUMN "availabilityCellIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

ALTER TABLE "interview_roster"
    ADD COLUMN "availabilityCellIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

COMMIT;
