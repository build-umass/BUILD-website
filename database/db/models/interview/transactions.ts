import type { InterviewPeriod, Prisma } from "@prisma/client";
import { InterviewError } from "../../../../src/server/interview/http";
import { prisma } from "../../prisma";

export async function lockPeriodCatalog(
  tx: Prisma.TransactionClient,
): Promise<void> {
  // Coordinate period creation with ATS writes that must discover every period.
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(206194783, 1)`;
}

export async function lockPeriods(
  tx: Prisma.TransactionClient,
): Promise<InterviewPeriod[]> {
  return tx.$queryRaw<
    InterviewPeriod[]
  >`SELECT * FROM "interview_periods" ORDER BY id FOR UPDATE`;
}

export async function withInterviewPeriod<T>(
  periodId: string,
  run: (tx: Prisma.TransactionClient, period: InterviewPeriod) => Promise<T>,
): Promise<T> {
  return prisma.$transaction(async (tx) => {
    const [period] = await tx.$queryRaw<InterviewPeriod[]>`
      SELECT * FROM "interview_periods" WHERE id = ${periodId} FOR UPDATE
    `;
    if (!period)
      throw new InterviewError(
        404,
        "PERIOD_NOT_FOUND",
        "Interview period not found",
      );
    return run(tx, period);
  });
}

export async function advanceInputRevision(
  tx: Prisma.TransactionClient,
  periodId: string,
): Promise<number> {
  const { inputRevision } = await tx.interviewPeriod.update({
    where: { id: periodId },
    data: { inputRevision: { increment: 1 } },
    select: { inputRevision: true },
  });
  return inputRevision;
}
