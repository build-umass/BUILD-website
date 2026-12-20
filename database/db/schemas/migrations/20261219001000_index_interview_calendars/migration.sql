CREATE INDEX "interview_slots_startsAt_idx" ON "interview_slots"("startsAt");
CREATE INDEX "interview_bookings_interviewer_calendar_idx" ON "interview_bookings"("interviewerId", "status", "slotId");
