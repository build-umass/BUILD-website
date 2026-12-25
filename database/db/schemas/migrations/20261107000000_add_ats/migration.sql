CREATE TYPE "PipelineStage" AS ENUM ('APPLIED', 'RESUME_REVIEW', 'INTERVIEW', 'FINAL_REVIEW', 'OFFER', 'HIRED');

-- Defaults turn existing applications into candidates without duplicating answers.
ALTER TABLE "software_developers"
    ADD COLUMN "stage" "PipelineStage" NOT NULL DEFAULT 'APPLIED',
    ADD COLUMN "starred" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "internalNotes" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "reviewerScore" DOUBLE PRECISION,
    ADD COLUMN "technicalScore" DOUBLE PRECISION,
    ADD CONSTRAINT "software_developers_reviewerScore_range" CHECK ("reviewerScore" >= 0 AND "reviewerScore" <= 100),
    ADD CONSTRAINT "software_developers_technicalScore_range" CHECK ("technicalScore" >= 0 AND "technicalScore" <= 100);

ALTER TABLE "product_managers"
    ADD COLUMN "stage" "PipelineStage" NOT NULL DEFAULT 'APPLIED',
    ADD COLUMN "starred" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "internalNotes" TEXT NOT NULL DEFAULT '',
    ADD COLUMN "reviewerScore" DOUBLE PRECISION,
    ADD COLUMN "technicalScore" DOUBLE PRECISION,
    ADD CONSTRAINT "product_managers_reviewerScore_range" CHECK ("reviewerScore" >= 0 AND "reviewerScore" <= 100),
    ADD CONSTRAINT "product_managers_technicalScore_range" CHECK ("technicalScore" >= 0 AND "technicalScore" <= 100);

CREATE INDEX "software_developers_stage_idx" ON "software_developers"("stage");
CREATE INDEX "product_managers_stage_idx" ON "product_managers"("stage");

CREATE TABLE "ats_email_templates" (
    "id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ats_email_templates_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ats_email_templates_role_kind_key" ON "ats_email_templates"("role", "kind");

-- Retain this independent ledger when applications are deleted.
CREATE TABLE "ats_email_deliveries" (
    "id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "sender" TEXT NOT NULL,
    "recipient" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "providerId" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "sentAt" TIMESTAMP(3),
    CONSTRAINT "ats_email_deliveries_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ats_email_deliveries_role_applicationId_kind_key" ON "ats_email_deliveries"("role", "applicationId", "kind");
CREATE INDEX "ats_email_deliveries_status_idx" ON "ats_email_deliveries"("status");
