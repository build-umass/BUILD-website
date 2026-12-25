import { Prisma, type InterviewPeriod } from "@prisma/client";
import type { CandidateRole, CandidateUpdate } from "../../../../src/types/ats";
import { InterviewError } from "../../../../src/server/interview/http";
import { prisma } from "../../prisma";
import type { BookingNoticePayload } from "./notifications";
import {
  advanceInputRevision,
  lockPeriodCatalog,
  lockPeriods,
} from "./transactions";

function applicationScope(
  role: CandidateRole,
  id?: string,
): Prisma.InterviewParticipationWhereInput {
  return role === "software_developer"
    ? { role, softwareDeveloperId: id }
    : { role, productManagerId: id };
}

async function lockAtsPeriods(tx: Prisma.TransactionClient) {
  await lockPeriodCatalog(tx);
  return lockPeriods(tx);
}

async function suppressPendingMail(
  tx: Prisma.TransactionClient,
  participationIds: string[],
  invitationsOnly: boolean,
) {
  if (!participationIds.length) return;
  const scope: Prisma.InterviewNotificationWhereInput = {
    participationId: { in: participationIds },
    ...(invitationsOnly ? { kind: "INVITATION" } : {}),
  };
  await tx.interviewNotification.updateMany({
    where: { ...scope, status: { in: ["PENDING", "FAILED"] } },
    data: { status: "SUPPRESSED" },
  });
  await tx.interviewInvitationSecret.deleteMany({
    where: { notification: scope },
  });
}

async function invalidatePreviews(
  tx: Prisma.TransactionClient,
  periods: InterviewPeriod[],
  participations: { periodId: string }[],
  includeOpen: boolean,
) {
  const affected = new Set(participations.map(({ periodId }) => periodId));
  for (const { id, isOpen } of periods) {
    if (affected.has(id) || (includeOpen && isOpen))
      await advanceInputRevision(tx, id);
  }
}

export async function updateApplicationStage(
  id: string,
  role: CandidateRole,
  data: CandidateUpdate,
) {
  return prisma.$transaction(async (tx) => {
    const periods = await lockAtsPeriods(tx);
    const previous =
      role === "software_developer"
        ? await tx.softwareDeveloper.findUniqueOrThrow({
            where: { id },
            select: { stage: true },
          })
        : await tx.productManager.findUniqueOrThrow({
            where: { id },
            select: { stage: true },
          });

    if (
      previous.stage !== data.stage &&
      (previous.stage === "INTERVIEW" || data.stage === "INTERVIEW")
    ) {
      const participations = await tx.interviewParticipation.findMany({
        where: applicationScope(role, id),
        select: {
          id: true,
          periodId: true,
          bookings: {
            where: { status: { not: "CANCELLED" } },
            select: { id: true, status: true },
          },
        },
      });
      if (previous.stage === "INTERVIEW") {
        const unresolved = participations.flatMap(({ bookings }) =>
          bookings
            .filter(({ status }) => status !== "COMPLETED")
            .map(({ id }) => id),
        );
        if (unresolved.length) {
          throw new InterviewError(
            409,
            "UNRESOLVED_INTERVIEWS",
            "Resolve scheduled or in-progress interviews before moving this application",
            { bookingIds: unresolved },
          );
        }
        const unbookedIds = participations
          .filter(({ bookings }) => !bookings.length)
          .map(({ id }) => id);
        if (unbookedIds.length) {
          const where = {
            participationId: { in: unbookedIds },
            revokedAt: null,
          };
          const revokedAt = new Date();
          await tx.interviewInvitation.updateMany({
            where,
            data: { revokedAt },
          });
          await tx.interviewPortalSession.updateMany({
            where,
            data: { revokedAt },
          });
          await suppressPendingMail(tx, unbookedIds, true);
        }
      }
      await invalidatePreviews(tx, periods, participations, true);
    }
    return role === "software_developer"
      ? tx.softwareDeveloper.update({ where: { id }, data })
      : tx.productManager.update({ where: { id }, data });
  });
}

async function lockDeletedInterviewRecords(
  tx: Prisma.TransactionClient,
  role: CandidateRole,
  id?: string,
) {
  const application =
    role === "software_developer"
      ? Prisma.sql`p."softwareDeveloperId" = ${id}`
      : Prisma.sql`p."productManagerId" = ${id}`;
  const scope = Prisma.sql`p.role = ${role}::"CandidateRole" ${id ? Prisma.sql`AND ${application}` : Prisma.empty}`;
  // Start can hold a participation lock while waiting for its booking. Lock in
  // the same order before reading booking versions or cascading deletions.
  await tx.$queryRaw`
    SELECT p.id FROM "interview_participations" p
    WHERE ${scope} ORDER BY p.id FOR UPDATE OF p
  `;
  await tx.$queryRaw`
    SELECT b.id FROM "interview_bookings" b
    INNER JOIN "interview_participations" p ON p.id = b."participationId"
    WHERE ${scope} ORDER BY b.id FOR UPDATE OF b
  `;
}

export async function deleteApplications(role: CandidateRole, id?: string) {
  await prisma.$transaction(async (tx) => {
    const periods = await lockAtsPeriods(tx);
    await lockDeletedInterviewRecords(tx, role, id);
    const now = new Date();
    const participations = await tx.interviewParticipation.findMany({
      where: applicationScope(role, id),
      select: {
        id: true,
        periodId: true,
        softwareDeveloper: { select: { email: true, fullName: true } },
        productManager: { select: { email: true, fullName: true } },
        bookings: {
          where: {
            status: { in: ["SCHEDULED", "IN_PROGRESS"] },
            slot: { startsAt: { gt: now } },
          },
          select: {
            id: true,
            version: true,
            slot: { select: { startsAt: true, endsAt: true } },
            roster: {
              select: {
                interviewer: {
                  select: { id: true, normalizedEmail: true, name: true },
                },
              },
            },
          },
        },
      },
    });

    await suppressPendingMail(
      tx,
      participations.map(({ id }) => id),
      false,
    );
    const cancellations = participations.flatMap((participation) => {
      const application =
        participation.softwareDeveloper ?? participation.productManager;
      if (!application)
        throw new Error("Interview participation is missing its application");
      return participation.bookings.flatMap(
        ({ id, version, slot, roster: { interviewer } }) => {
          const payload: BookingNoticePayload = {
            role,
            candidateName: application.fullName,
            interviewerName: interviewer.name,
            startsAt: slot.startsAt.toISOString(),
            endsAt: slot.endsAt.toISOString(),
            reason: "APPLICATION_DELETED",
          };
          const event = {
            eventKey: `booking:${id}`,
            bookingId: id,
            revision: version + 1,
            kind: "BOOKING_CANCELLED" as const,
            participationId: participation.id,
            payload: { ...payload },
          };
          return [
            {
              ...event,
              recipientKey: `candidate:${participation.id}`,
              recipientEmail: application.email.trim(),
            },
            {
              ...event,
              recipientKey: `interviewer:${interviewer.id}`,
              recipientEmail: interviewer.normalizedEmail,
            },
          ];
        },
      );
    });
    if (cancellations.length)
      await tx.interviewNotification.createMany({ data: cancellations });

    // Unresolved drafts may contain applicant display data. A discarded draft
    // has no business value after one of its inputs has been deleted.
    const affectedPeriods = [
      ...new Set(participations.map(({ periodId }) => periodId)),
    ];
    if (affectedPeriods.length) {
      await tx.interviewPreview.deleteMany({
        where: {
          periodId: { in: affectedPeriods },
          status: { not: "PUBLISHED" },
        },
      });
    }
    await invalidatePreviews(tx, periods, participations, true);

    if (role === "software_developer") {
      if (id) await tx.softwareDeveloper.delete({ where: { id } });
      else await tx.softwareDeveloper.deleteMany();
    } else {
      if (id) await tx.productManager.delete({ where: { id } });
      else await tx.productManager.deleteMany();
    }
  });
}
