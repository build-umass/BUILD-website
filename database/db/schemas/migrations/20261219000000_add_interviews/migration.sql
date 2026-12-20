-- CreateEnum
CREATE TYPE "CandidateRole" AS ENUM ('software_developer', 'product_manager');

-- CreateEnum
CREATE TYPE "InterviewBookingStatus" AS ENUM ('SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "InterviewPreviewStatus" AS ENUM ('DRAFT', 'DISCARDED', 'PUBLISHED');

-- CreateEnum
CREATE TYPE "InterviewNotificationKind" AS ENUM ('INVITATION', 'BOOKING_CONFIRMED', 'BOOKING_CHANGED', 'BOOKING_CANCELLED');

-- CreateEnum
CREATE TYPE "InterviewDeliveryStatus" AS ENUM ('PENDING', 'SENDING', 'SENT', 'FAILED', 'UNCERTAIN', 'SUPPRESSED', 'EXPIRED');

-- CreateTable
CREATE TABLE "interview_periods" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isOpen" BOOLEAN NOT NULL DEFAULT true,
    "startDate" TEXT NOT NULL,
    "endDate" TEXT NOT NULL,
    "startTime" TEXT NOT NULL,
    "endTime" TEXT NOT NULL,
    "slotDurationMinutes" INTEGER NOT NULL DEFAULT 30,
    "candidateAccessEndsAt" TIMESTAMPTZ(3) NOT NULL,
    "geometryFrozenAt" TIMESTAMPTZ(3),
    "gridVersion" INTEGER NOT NULL DEFAULT 1,
    "inputRevision" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "interview_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_days" (
    "id" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "date" TEXT NOT NULL,

    CONSTRAINT "interview_days_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_slots" (
    "id" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "dayId" TEXT NOT NULL,
    "startsAt" TIMESTAMPTZ(3) NOT NULL,
    "endsAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "interview_slots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_people" (
    "id" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "normalizedEmail" TEXT NOT NULL,

    CONSTRAINT "interview_people_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_participations" (
    "id" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "role" "CandidateRole" NOT NULL,
    "softwareDeveloperId" TEXT,
    "productManagerId" TEXT,
    "juniorEligible" BOOLEAN NOT NULL DEFAULT false,
    "autoSchedulingBlocked" BOOLEAN NOT NULL DEFAULT false,
    "availabilityVersion" INTEGER NOT NULL DEFAULT 0,
    "submittedAt" TIMESTAMPTZ(3),

    CONSTRAINT "interview_participations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_invitations" (
    "participationId" TEXT NOT NULL,
    "codeDigest" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "issuedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "interview_invitations_pkey" PRIMARY KEY ("participationId")
);

-- CreateTable
CREATE TABLE "interview_issued_codes" (
    "digest" TEXT NOT NULL,
    "issuedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "interview_issued_codes_pkey" PRIMARY KEY ("digest")
);

-- CreateTable
CREATE TABLE "interviewers" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "normalizedEmail" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "permittedRoles" "CandidateRole"[],
    "disabledAt" TIMESTAMPTZ(3),
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "interviewers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_roster" (
    "periodId" TEXT NOT NULL,
    "interviewerId" TEXT NOT NULL,
    "availabilityVersion" INTEGER NOT NULL DEFAULT 0,
    "submittedAt" TIMESTAMPTZ(3),
    "removedAt" TIMESTAMPTZ(3),

    CONSTRAINT "interview_roster_pkey" PRIMARY KEY ("periodId","interviewerId")
);

-- CreateTable
CREATE TABLE "interview_portal_sessions" (
    "id" TEXT NOT NULL,
    "tokenDigest" TEXT NOT NULL,
    "participationId" TEXT,
    "invitationVersion" INTEGER,
    "interviewerId" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "revokedAt" TIMESTAMPTZ(3),

    CONSTRAINT "interview_portal_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_login_counters" (
    "scope" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "windowStart" TIMESTAMPTZ(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "interview_login_counters_pkey" PRIMARY KEY ("scope","key","windowStart")
);

-- CreateTable
CREATE TABLE "interview_candidate_selections" (
    "periodId" TEXT NOT NULL,
    "participationId" TEXT NOT NULL,
    "slotId" TEXT NOT NULL,

    CONSTRAINT "interview_candidate_selections_pkey" PRIMARY KEY ("participationId","slotId")
);

-- CreateTable
CREATE TABLE "interview_interviewer_selections" (
    "periodId" TEXT NOT NULL,
    "interviewerId" TEXT NOT NULL,
    "slotId" TEXT NOT NULL,

    CONSTRAINT "interview_interviewer_selections_pkey" PRIMARY KEY ("periodId","interviewerId","slotId")
);

-- CreateTable
CREATE TABLE "interview_previews" (
    "id" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "inputRevision" INTEGER NOT NULL,
    "status" "InterviewPreviewStatus" NOT NULL DEFAULT 'DRAFT',
    "complete" BOOLEAN NOT NULL,
    "proposed" JSONB NOT NULL,
    "publishResult" JSONB,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,
    "publishedAt" TIMESTAMPTZ(3),

    CONSTRAINT "interview_previews_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_bookings" (
    "id" TEXT NOT NULL,
    "periodId" TEXT NOT NULL,
    "participationId" TEXT NOT NULL,
    "personId" TEXT NOT NULL,
    "role" "CandidateRole" NOT NULL,
    "interviewerId" TEXT NOT NULL,
    "slotId" TEXT NOT NULL,
    "status" "InterviewBookingStatus" NOT NULL DEFAULT 'SCHEDULED',
    "version" INTEGER NOT NULL DEFAULT 1,
    "rubricVersionId" TEXT,
    "juniorEligibleAtStart" BOOLEAN,
    "startedAt" TIMESTAMPTZ(3),
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "interview_bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_booking_history" (
    "id" TEXT NOT NULL,
    "bookingId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "actorKind" TEXT NOT NULL,
    "actorId" TEXT,
    "before" JSONB,
    "after" JSONB NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "interview_booking_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_rubric_versions" (
    "id" TEXT NOT NULL,
    "role" "CandidateRole" NOT NULL,
    "version" INTEGER NOT NULL,
    "definition" JSONB NOT NULL,
    "maxPoints" INTEGER NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "interview_rubric_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_evaluations" (
    "bookingId" TEXT NOT NULL,
    "interviewerId" TEXT NOT NULL,
    "answers" JSONB NOT NULL,
    "points" INTEGER NOT NULL,
    "maxPoints" INTEGER NOT NULL,
    "interviewNotes" TEXT NOT NULL DEFAULT '',
    "submittedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "interview_evaluations_pkey" PRIMARY KEY ("bookingId")
);

-- CreateTable
CREATE TABLE "interview_notifications" (
    "id" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "revision" INTEGER NOT NULL,
    "recipientKey" TEXT NOT NULL,
    "recipientEmail" TEXT NOT NULL,
    "kind" "InterviewNotificationKind" NOT NULL,
    "participationId" TEXT NOT NULL,
    "bookingId" TEXT,
    "payload" JSONB NOT NULL,
    "status" "InterviewDeliveryStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "availableAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "claimedAt" TIMESTAMPTZ(3),
    "sentAt" TIMESTAMPTZ(3),
    "providerId" TEXT,
    "lastError" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "interview_notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "interview_invitation_secrets" (
    "notificationId" TEXT NOT NULL,
    "ciphertext" BYTEA NOT NULL,
    "expiresAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "interview_invitation_secrets_pkey" PRIMARY KEY ("notificationId")
);

-- CreateIndex
CREATE UNIQUE INDEX "interview_days_periodId_date_key" ON "interview_days"("periodId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "interview_days_periodId_id_key" ON "interview_days"("periodId", "id");

-- CreateIndex
CREATE INDEX "interview_slots_periodId_dayId_idx" ON "interview_slots"("periodId", "dayId");

-- CreateIndex
CREATE UNIQUE INDEX "interview_slots_periodId_id_key" ON "interview_slots"("periodId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "interview_slots_periodId_startsAt_key" ON "interview_slots"("periodId", "startsAt");

-- CreateIndex
CREATE UNIQUE INDEX "interview_people_periodId_normalizedEmail_key" ON "interview_people"("periodId", "normalizedEmail");

-- CreateIndex
CREATE UNIQUE INDEX "interview_people_periodId_id_key" ON "interview_people"("periodId", "id");

-- CreateIndex
CREATE INDEX "interview_participations_softwareDeveloperId_idx" ON "interview_participations"("softwareDeveloperId");

-- CreateIndex
CREATE INDEX "interview_participations_productManagerId_idx" ON "interview_participations"("productManagerId");

-- CreateIndex
CREATE INDEX "interview_participations_periodId_personId_idx" ON "interview_participations"("periodId", "personId");

-- CreateIndex
CREATE UNIQUE INDEX "interview_participations_periodId_softwareDeveloperId_key" ON "interview_participations"("periodId", "softwareDeveloperId");

-- CreateIndex
CREATE UNIQUE INDEX "interview_participations_periodId_productManagerId_key" ON "interview_participations"("periodId", "productManagerId");

-- CreateIndex
CREATE UNIQUE INDEX "interview_participations_periodId_id_key" ON "interview_participations"("periodId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "interview_participation_booking_key" ON "interview_participations"("periodId", "id", "personId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "interview_invitations_codeDigest_key" ON "interview_invitations"("codeDigest");

-- CreateIndex
CREATE INDEX "interview_invitations_expiresAt_idx" ON "interview_invitations"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "interviewers_normalizedEmail_key" ON "interviewers"("normalizedEmail");

-- CreateIndex
CREATE INDEX "interview_roster_interviewerId_idx" ON "interview_roster"("interviewerId");

-- CreateIndex
CREATE UNIQUE INDEX "interview_portal_sessions_tokenDigest_key" ON "interview_portal_sessions"("tokenDigest");

-- CreateIndex
CREATE INDEX "interview_portal_sessions_expiresAt_idx" ON "interview_portal_sessions"("expiresAt");

-- CreateIndex
CREATE INDEX "interview_portal_sessions_participationId_idx" ON "interview_portal_sessions"("participationId");

-- CreateIndex
CREATE INDEX "interview_portal_sessions_interviewerId_idx" ON "interview_portal_sessions"("interviewerId");

-- CreateIndex
CREATE INDEX "interview_login_counters_windowStart_idx" ON "interview_login_counters"("windowStart");

-- CreateIndex
CREATE INDEX "interview_candidate_selections_periodId_participationId_idx" ON "interview_candidate_selections"("periodId", "participationId");

-- CreateIndex
CREATE INDEX "interview_candidate_selections_periodId_slotId_idx" ON "interview_candidate_selections"("periodId", "slotId");

-- CreateIndex
CREATE INDEX "interview_interviewer_selections_periodId_slotId_idx" ON "interview_interviewer_selections"("periodId", "slotId");

-- CreateIndex
CREATE INDEX "interview_previews_periodId_status_idx" ON "interview_previews"("periodId", "status");

-- CreateIndex
CREATE INDEX "interview_previews_expiresAt_idx" ON "interview_previews"("expiresAt");

-- CreateIndex
CREATE INDEX "interview_bookings_periodId_participationId_idx" ON "interview_bookings"("periodId", "participationId");

-- CreateIndex
CREATE INDEX "interview_bookings_periodId_slotId_idx" ON "interview_bookings"("periodId", "slotId");

-- CreateIndex
CREATE INDEX "interview_bookings_periodId_interviewerId_status_idx" ON "interview_bookings"("periodId", "interviewerId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "interview_bookings_id_interviewerId_key" ON "interview_bookings"("id", "interviewerId");

-- CreateIndex
CREATE UNIQUE INDEX "interview_booking_history_bookingId_version_key" ON "interview_booking_history"("bookingId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "interview_rubric_versions_role_version_key" ON "interview_rubric_versions"("role", "version");

-- CreateIndex
CREATE UNIQUE INDEX "interview_rubric_versions_id_role_key" ON "interview_rubric_versions"("id", "role");

-- CreateIndex
CREATE INDEX "interview_evaluations_interviewerId_idx" ON "interview_evaluations"("interviewerId");

-- CreateIndex
CREATE UNIQUE INDEX "interview_evaluations_bookingId_interviewerId_key" ON "interview_evaluations"("bookingId", "interviewerId");

-- CreateIndex
CREATE INDEX "interview_notifications_status_availableAt_idx" ON "interview_notifications"("status", "availableAt");

-- CreateIndex
CREATE INDEX "interview_notifications_participationId_status_idx" ON "interview_notifications"("participationId", "status");

-- CreateIndex
CREATE INDEX "interview_notifications_bookingId_revision_idx" ON "interview_notifications"("bookingId", "revision");

-- CreateIndex
CREATE UNIQUE INDEX "interview_notifications_eventKey_revision_recipientKey_key" ON "interview_notifications"("eventKey", "revision", "recipientKey");

-- CreateIndex
CREATE INDEX "interview_invitation_secrets_expiresAt_idx" ON "interview_invitation_secrets"("expiresAt");

-- AddForeignKey
ALTER TABLE "interview_days" ADD CONSTRAINT "interview_days_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "interview_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_slots" ADD CONSTRAINT "interview_slots_periodId_dayId_fkey" FOREIGN KEY ("periodId", "dayId") REFERENCES "interview_days"("periodId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_people" ADD CONSTRAINT "interview_people_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "interview_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_participations" ADD CONSTRAINT "interview_participations_periodId_personId_fkey" FOREIGN KEY ("periodId", "personId") REFERENCES "interview_people"("periodId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_participations" ADD CONSTRAINT "interview_participations_softwareDeveloperId_fkey" FOREIGN KEY ("softwareDeveloperId") REFERENCES "software_developers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_participations" ADD CONSTRAINT "interview_participations_productManagerId_fkey" FOREIGN KEY ("productManagerId") REFERENCES "product_managers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_invitations" ADD CONSTRAINT "interview_invitations_participationId_fkey" FOREIGN KEY ("participationId") REFERENCES "interview_participations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_roster" ADD CONSTRAINT "interview_roster_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "interview_periods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_roster" ADD CONSTRAINT "interview_roster_interviewerId_fkey" FOREIGN KEY ("interviewerId") REFERENCES "interviewers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_portal_sessions" ADD CONSTRAINT "interview_portal_sessions_participationId_fkey" FOREIGN KEY ("participationId") REFERENCES "interview_participations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_portal_sessions" ADD CONSTRAINT "interview_portal_sessions_interviewerId_fkey" FOREIGN KEY ("interviewerId") REFERENCES "interviewers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_candidate_selections" ADD CONSTRAINT "interview_candidate_selections_periodId_participationId_fkey" FOREIGN KEY ("periodId", "participationId") REFERENCES "interview_participations"("periodId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_candidate_selections" ADD CONSTRAINT "interview_candidate_selections_periodId_slotId_fkey" FOREIGN KEY ("periodId", "slotId") REFERENCES "interview_slots"("periodId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_interviewer_selections" ADD CONSTRAINT "interview_interviewer_selections_periodId_interviewerId_fkey" FOREIGN KEY ("periodId", "interviewerId") REFERENCES "interview_roster"("periodId", "interviewerId") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_interviewer_selections" ADD CONSTRAINT "interview_interviewer_selections_periodId_slotId_fkey" FOREIGN KEY ("periodId", "slotId") REFERENCES "interview_slots"("periodId", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_previews" ADD CONSTRAINT "interview_previews_periodId_fkey" FOREIGN KEY ("periodId") REFERENCES "interview_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_bookings" ADD CONSTRAINT "interview_bookings_periodId_participationId_personId_role_fkey" FOREIGN KEY ("periodId", "participationId", "personId", "role") REFERENCES "interview_participations"("periodId", "id", "personId", "role") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_bookings" ADD CONSTRAINT "interview_bookings_periodId_interviewerId_fkey" FOREIGN KEY ("periodId", "interviewerId") REFERENCES "interview_roster"("periodId", "interviewerId") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_bookings" ADD CONSTRAINT "interview_bookings_periodId_slotId_fkey" FOREIGN KEY ("periodId", "slotId") REFERENCES "interview_slots"("periodId", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_bookings" ADD CONSTRAINT "interview_bookings_rubricVersionId_role_fkey" FOREIGN KEY ("rubricVersionId", "role") REFERENCES "interview_rubric_versions"("id", "role") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_booking_history" ADD CONSTRAINT "interview_booking_history_bookingId_fkey" FOREIGN KEY ("bookingId") REFERENCES "interview_bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_evaluations" ADD CONSTRAINT "interview_evaluations_bookingId_interviewerId_fkey" FOREIGN KEY ("bookingId", "interviewerId") REFERENCES "interview_bookings"("id", "interviewerId") ON DELETE CASCADE ON UPDATE RESTRICT;

-- AddForeignKey
ALTER TABLE "interview_evaluations" ADD CONSTRAINT "interview_evaluations_interviewerId_fkey" FOREIGN KEY ("interviewerId") REFERENCES "interviewers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "interview_invitation_secrets" ADD CONSTRAINT "interview_invitation_secrets_notificationId_fkey" FOREIGN KEY ("notificationId") REFERENCES "interview_notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Invariants that Prisma cannot express in the schema.
CREATE UNIQUE INDEX "interview_periods_one_open" ON "interview_periods" ("isOpen") WHERE "isOpen";

ALTER TABLE "interview_periods"
    ADD CONSTRAINT "interview_period_bounds_check" CHECK ("startDate" <= "endDate" AND "startTime" < "endTime" AND "slotDurationMinutes" > 0);
ALTER TABLE "interview_slots"
    ADD CONSTRAINT "interview_slot_duration_check" CHECK ("startsAt" < "endsAt");

ALTER TABLE "interview_participations"
    ADD CONSTRAINT "interview_participation_application_check" CHECK (
        ("role" = 'software_developer' AND "softwareDeveloperId" IS NOT NULL AND "productManagerId" IS NULL)
        OR
        ("role" = 'product_manager' AND "productManagerId" IS NOT NULL AND "softwareDeveloperId" IS NULL)
    );

ALTER TABLE "interviewers"
    ALTER COLUMN "permittedRoles" SET NOT NULL,
    ADD CONSTRAINT "interviewer_roles_check" CHECK (
        cardinality("permittedRoles") > 0 AND array_position("permittedRoles", NULL) IS NULL
    );

ALTER TABLE "interview_portal_sessions"
    ADD CONSTRAINT "interview_portal_session_owner_check" CHECK (
        ("participationId" IS NOT NULL AND "invitationVersion" IS NOT NULL AND "interviewerId" IS NULL)
        OR
        ("participationId" IS NULL AND "invitationVersion" IS NULL AND "interviewerId" IS NOT NULL)
    );

CREATE UNIQUE INDEX "interview_bookings_active_participation" ON "interview_bookings" ("participationId") WHERE "status" <> 'CANCELLED';
CREATE UNIQUE INDEX "interview_bookings_active_person_slot" ON "interview_bookings" ("periodId", "personId", "slotId") WHERE "status" <> 'CANCELLED';
CREATE UNIQUE INDEX "interview_bookings_active_interviewer_slot" ON "interview_bookings" ("periodId", "interviewerId", "slotId") WHERE "status" <> 'CANCELLED';

ALTER TABLE "interview_bookings"
    ADD CONSTRAINT "interview_booking_start_check" CHECK (
        ("status" IN ('IN_PROGRESS', 'COMPLETED') AND "rubricVersionId" IS NOT NULL AND "juniorEligibleAtStart" IS NOT NULL AND "startedAt" IS NOT NULL)
        OR
        ("status" IN ('SCHEDULED', 'CANCELLED') AND "rubricVersionId" IS NULL AND "juniorEligibleAtStart" IS NULL AND "startedAt" IS NULL)
    );

ALTER TABLE "interview_rubric_versions"
    ADD CONSTRAINT "interview_rubric_max_points_check" CHECK ("maxPoints" >= 0);
ALTER TABLE "interview_evaluations"
    ADD CONSTRAINT "interview_evaluation_points_check" CHECK ("points" >= 0 AND "points" <= "maxPoints");
