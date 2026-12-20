import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { InterviewError } from "../../../../src/server/interview/http";
import {
  INTERVIEW_ROLES,
  type ApplicationRef,
  type EligibilityRequest,
  type EligibilityResponse,
  type EligibilityStatusResponse,
} from "../../../../src/types/interview";
import { prisma } from "../../prisma";
import { advanceInputRevision, withInterviewPeriod } from "./transactions";

const id = z.string().min(1).max(128);
export const applicationRefSchema = z
  .object({ role: z.enum(INTERVIEW_ROLES), applicationId: id })
  .strict();
export const eligibilitySchema = applicationRefSchema
  .extend({
    periodId: id,
    juniorEligible: z.boolean(),
    expectedRevision: z.number().int().positive(),
  })
  .strict();

function readApplication(
  tx: Prisma.TransactionClient,
  { role, applicationId }: ApplicationRef,
) {
  const args = {
    where: { id: applicationId },
    select: { email: true, stage: true },
  } as const;
  return role === "product_manager"
    ? tx.productManager.findUnique(args)
    : tx.softwareDeveloper.findUnique(args);
}

function participationWhere(
  periodId: string,
  { role, applicationId }: ApplicationRef,
) {
  return role === "product_manager"
    ? {
        periodId_productManagerId: {
          periodId,
          productManagerId: applicationId,
        },
      }
    : {
        periodId_softwareDeveloperId: {
          periodId,
          softwareDeveloperId: applicationId,
        },
      };
}

function readParticipation(
  tx: Prisma.TransactionClient,
  periodId: string,
  ref: ApplicationRef,
) {
  return tx.interviewParticipation.findUnique({
    where: participationWhere(periodId, ref),
    select: { id: true, juniorEligible: true },
  });
}

function noApplication(): never {
  throw new InterviewError(
    404,
    "APPLICATION_NOT_FOUND",
    "Application not found",
  );
}

export async function readEligibility(
  ref: ApplicationRef,
): Promise<EligibilityStatusResponse> {
  return prisma.$transaction(
    async (tx) => {
      const application = await readApplication(tx, ref);
      if (!application) noApplication();
      const period = await tx.interviewPeriod.findFirst({
        where: { isOpen: true },
        select: { id: true, inputRevision: true },
      });
      if (!period)
        return {
          periodId: null,
          inputRevision: null,
          juniorEligible: false,
          editable: false,
        };
      const participation = await readParticipation(tx, period.id, ref);
      return {
        periodId: period.id,
        inputRevision: period.inputRevision,
        juniorEligible: participation?.juniorEligible ?? false,
        editable: application.stage === "INTERVIEW",
      };
    },
    { isolationLevel: "RepeatableRead" },
  );
}

export async function saveEligibility(
  request: EligibilityRequest,
): Promise<EligibilityResponse> {
  const { periodId, expectedRevision, juniorEligible, role, applicationId } =
    request;
  return withInterviewPeriod(periodId, async (tx, period) => {
    if (!period.isOpen || period.inputRevision !== expectedRevision) {
      throw new InterviewError(
        409,
        "STALE_PERIOD",
        "The interview period changed. Refresh the candidate’s eligibility before saving.",
      );
    }
    const application = await readApplication(tx, request);
    if (!application) noApplication();
    if (application.stage !== "INTERVIEW") {
      throw new InterviewError(
        409,
        "APPLICATION_NOT_ELIGIBLE",
        "Move the application to Interview before editing junior eligibility.",
      );
    }
    const participation = await readParticipation(tx, periodId, request);
    if ((participation?.juniorEligible ?? false) === juniorEligible) {
      return { juniorEligible, inputRevision: period.inputRevision };
    }
    if (participation) {
      await tx.interviewParticipation.update({
        where: { id: participation.id },
        data: { juniorEligible },
      });
    } else {
      // The invitation queue reuses this participation when it issues the first invitation.
      const normalizedEmail = application.email.trim().toLowerCase();
      const { id: personId } = await tx.interviewPerson.upsert({
        where: { periodId_normalizedEmail: { periodId, normalizedEmail } },
        create: { periodId, normalizedEmail },
        update: {},
        select: { id: true },
      });
      await tx.interviewParticipation.create({
        data: {
          periodId,
          personId,
          role,
          juniorEligible,
          ...(role === "product_manager"
            ? { productManagerId: applicationId }
            : { softwareDeveloperId: applicationId }),
        },
      });
    }
    return {
      juniorEligible,
      inputRevision: await advanceInputRevision(tx, periodId),
    };
  });
}
