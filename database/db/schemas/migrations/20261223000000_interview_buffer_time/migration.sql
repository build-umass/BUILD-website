ALTER TABLE "interview_periods"
    ADD COLUMN "bufferTimeMinutes" INTEGER NOT NULL DEFAULT 0,
    ADD CONSTRAINT "interview_period_buffer_time_check" CHECK ("bufferTimeMinutes" >= 0);
