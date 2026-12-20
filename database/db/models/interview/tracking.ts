import { Prisma } from "@prisma/client";
import { InterviewError } from "../../../../src/server/interview/http";
import type { CandidateRole } from "../../../../src/types/ats";
import type { CandidateTrackingRow, TrackingResponse } from "../../../../src/types/interview";
import { prisma } from "../../prisma";

export async function readTracking(periodId?: string, now = new Date()): Promise<TrackingResponse> {
  return prisma.$transaction(async (tx) => {
    const period = await tx.interviewPeriod.findFirst({
      where: periodId ? { id: periodId } : { isOpen: true }, select: { id: true },
    });
    if (!period && periodId) throw new InterviewError(404, "PERIOD_NOT_FOUND", "Interview period not found");
    if (!period) return {
      periodId: null, candidates: [], interviewers: [],
      missingCandidateApplications: 0, missingCandidatePeople: 0, missingInterviewers: 0,
    };
    const applicationSelect = { id: true, email: true, fullName: true } as const;
    const [productManagers, softwareDevelopers, participations, roster] = await Promise.all([
      tx.productManager.findMany({ where: { stage: "INTERVIEW" }, select: applicationSelect }),
      tx.softwareDeveloper.findMany({ where: { stage: "INTERVIEW" }, select: applicationSelect }),
      tx.interviewParticipation.findMany({
        where: { periodId: period.id },
        select: {
          id: true, role: true, productManagerId: true, softwareDeveloperId: true, submittedAt: true,
          invitation: { select: { expiresAt: true, revokedAt: true, version: true } },
        },
      }),
      tx.interviewRoster.findMany({
        where: { periodId: period.id, removedAt: null, interviewer: { disabledAt: null } },
        select: {
          interviewerId: true, submittedAt: true,
          interviewer: { select: { name: true, permittedRoles: true } },
        },
        orderBy: [{ interviewer: { name: "asc" } }, { interviewerId: "asc" }],
      }),
    ]);
    const notices = await tx.interviewNotification.findMany({
      where: { kind: "INVITATION", participationId: { in: participations.map(({ id }) => id) } },
      orderBy: { revision: "desc" },
      distinct: ["participationId"],
      select: { participationId: true, revision: true, status: true },
    });
    const noticeByParticipation = new Map(notices.map((notice) => [notice.participationId, notice]));
    const byApplication = new Map(participations.map((participation) => [
      `${participation.role}:${participation.productManagerId ?? participation.softwareDeveloperId}`, participation,
    ]));
    const missingPeople = new Set<string>();
    let missingCandidateApplications = 0;
    const trackingRow = ({ id, fullName, email }: typeof productManagers[number], role: CandidateRole): CandidateTrackingRow => {
      const entry = byApplication.get(`${role}:${id}`);
      const invitation = entry?.invitation;
      let invitationStatus: CandidateTrackingRow["invitationStatus"] = "NOT_INVITED";
      if (entry && invitation) {
        const notice = noticeByParticipation.get(entry.id);
        if (invitation.revokedAt) invitationStatus = "SUPPRESSED";
        else if (invitation.expiresAt <= now) invitationStatus = "EXPIRED";
        else invitationStatus = notice?.revision === invitation.version ? notice.status : "PENDING";
        if (!invitation.revokedAt && !entry.submittedAt) {
          missingCandidateApplications++;
          missingPeople.add(email.trim().toLowerCase());
        }
      }
      return { applicationId: id, role, fullName, invitationStatus, submittedAt: entry?.submittedAt?.toISOString() ?? null };
    };
    return {
      periodId: period.id,
      candidates: [
        ...productManagers.map((candidate) => trackingRow(candidate, "product_manager")),
        ...softwareDevelopers.map((candidate) => trackingRow(candidate, "software_developer")),
      ].sort((a, b) => a.fullName.localeCompare(b.fullName) || a.role.localeCompare(b.role) || a.applicationId.localeCompare(b.applicationId)),
      interviewers: roster.map(({ interviewerId, interviewer, submittedAt }) => ({
        interviewerId, ...interviewer, submittedAt: submittedAt?.toISOString() ?? null,
      })),
      missingCandidateApplications,
      missingCandidatePeople: missingPeople.size,
      missingInterviewers: roster.filter(({ submittedAt }) => submittedAt === null).length,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
}
