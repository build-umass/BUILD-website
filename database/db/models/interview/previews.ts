import { Prisma, type InterviewPreview } from "@prisma/client";
import { z } from "zod";
import { InterviewError } from "../../../../src/server/interview/http";
import type {
  PreviewRequest,
  PreviewResponse,
  PreviewView,
  PublishResult,
} from "../../../../src/types/interview";
import { prisma } from "../../prisma";
import {
  bookingConflict,
  linkedApplication,
  participationDetails,
} from "./booking-data";
import { createBookings } from "./bookings";
import { scheduleInterviews } from "./scheduling";
import { readSchedulingSnapshot } from "./snapshot";
import { advanceInputRevision, withInterviewPeriod } from "./transactions";

const previewLifetimeMs = 30 * 60_000;
const id = z.string().trim().min(1).max(128);
export const previewRequestSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("create"),
      periodId: id,
      continueWithMissing: z.boolean(),
    })
    .strict(),
  z.object({ action: z.literal("discard"), previewId: id }).strict(),
  z
    .object({
      action: z.literal("publish"),
      previewId: id,
      inputRevision: z.number().int().positive(),
    })
    .strict(),
]);

type PreviewDraft = Omit<
  PreviewView,
  "id" | "periodId" | "inputRevision" | "expiresAt" | "status"
>;

function asPreview(row: InterviewPreview): PreviewView {
  const draft = row.proposed as unknown as PreviewDraft;
  return {
    ...draft,
    id: row.id,
    periodId: row.periodId,
    inputRevision: row.inputRevision,
    expiresAt: row.expiresAt.toISOString(),
    status: row.status,
  };
}

function stalePreview(): never {
  throw new InterviewError(
    409,
    "STALE_PREVIEW",
    "Scheduling inputs changed. Create and review a new preview.",
  );
}

function missingPreview(): never {
  throw new InterviewError(
    404,
    "PREVIEW_NOT_FOUND",
    "Interview preview not found",
  );
}

async function createPreview(
  request: Extract<PreviewRequest, { action: "create" }>,
  clock: () => Date,
) {
  const now = clock();
  const snapshot = await readSchedulingSnapshot(request.periodId, now);
  const fixed = new Set(
    snapshot.fixedBookings.map(({ participationId }) => participationId),
  );
  const missingApplications = snapshot.applications.filter(
    ({ slotIds, participationId }) =>
      !slotIds.length && !fixed.has(participationId),
  );
  const missingInterviewers = snapshot.interviewers.filter(
    ({ slotIds }) => !slotIds.length,
  );
  if (
    !request.continueWithMissing &&
    (missingApplications.length || missingInterviewers.length)
  ) {
    throw new InterviewError(
      409,
      "MISSING_AVAILABILITY",
      "Some invited applicants or interviewers have yet to submit availability.",
      {
        missingAvailability: {
          candidateApplications: missingApplications.length,
          interviewers: missingInterviewers.length,
        },
      },
    );
  }

  const schedule = scheduleInterviews(snapshot, { now });
  return withInterviewPeriod(snapshot.periodId, async (tx, period) => {
    if (!period.isOpen || period.inputRevision !== snapshot.inputRevision)
      stalePreview();
    const participationIds = [
      ...schedule.assignments,
      ...schedule.unscheduled,
    ].map(({ participationId }) => participationId);
    const interviewerIds = Array.from(
      new Set(schedule.assignments.map(({ interviewerId }) => interviewerId)),
    );
    const [participants, interviewers] = await Promise.all([
      tx.interviewParticipation.findMany({
        where: { periodId: period.id, id: { in: participationIds } },
        include: participationDetails,
      }),
      tx.interviewer.findMany({
        where: { id: { in: interviewerIds } },
        select: { id: true, name: true },
      }),
    ]);
    const people = new Map(
      participants.map((entry) => {
        const application = linkedApplication(entry);
        return [
          entry.id,
          {
            role: entry.role,
            applicationId: application.id,
            candidateName: application.fullName,
          },
        ];
      }),
    );
    const names = new Map(interviewers.map(({ id, name }) => [id, name]));
    const slots = new Map(snapshot.slots.map((slot) => [slot.id, slot]));
    const draft: PreviewDraft = {
      ...schedule,
      assignments: schedule.assignments.map((assignment) => {
        const application = people.get(assignment.participationId);
        const interviewerName = names.get(assignment.interviewerId);
        const slot = slots.get(assignment.slotId);
        if (!application || !interviewerName || !slot) stalePreview();
        return { ...assignment, ...application, interviewerName, slot };
      }),
      unscheduled: schedule.unscheduled.map((entry) => {
        const application = people.get(entry.participationId);
        if (!application) stalePreview();
        return { ...entry, ...application };
      }),
      distinctPeople: new Set(participants.map(({ personId }) => personId))
        .size,
    };
    const row = await tx.interviewPreview.create({
      data: {
        periodId: period.id,
        inputRevision: snapshot.inputRevision,
        complete: schedule.complete,
        proposed: draft as unknown as Prisma.InputJsonValue,
        expiresAt: new Date(clock().getTime() + previewLifetimeMs),
      },
    });
    return { preview: asPreview(row) };
  });
}

export async function savePreview(
  request: PreviewRequest,
  actorId?: string,
  clock = () => new Date(),
): Promise<PreviewResponse> {
  if (request.action === "create") return createPreview(request, clock);
  const stored = await prisma.interviewPreview.findUnique({
    where: { id: request.previewId },
    select: { periodId: true },
  });
  if (!stored) missingPreview();
  try {
    return await withInterviewPeriod(stored.periodId, async (tx, period) => {
      const row = await tx.interviewPreview.findUnique({
        where: { id: request.previewId },
      });
      if (!row) missingPreview();
      if (request.action === "discard") {
        if (row.status === "DISCARDED") return { preview: asPreview(row) };
        if (row.status === "PUBLISHED")
          throw new InterviewError(
            409,
            "PREVIEW_PUBLISHED",
            "This preview was already published",
          );
        const discarded = await tx.interviewPreview.update({
          where: { id: row.id },
          data: { status: "DISCARDED" },
        });
        return { preview: asPreview(discarded) };
      }

      if (request.inputRevision !== row.inputRevision) stalePreview();
      if (row.status === "PUBLISHED" && row.publishResult) {
        return { result: row.publishResult as unknown as PublishResult };
      }
      const now = clock();
      if (row.status !== "DRAFT")
        throw new InterviewError(
          409,
          "PREVIEW_DISCARDED",
          "This preview was discarded",
        );
      if (row.expiresAt <= now)
        throw new InterviewError(
          409,
          "PREVIEW_EXPIRED",
          "This preview expired. Create a new preview.",
        );
      if (!row.complete)
        throw new InterviewError(
          409,
          "PREVIEW_INCOMPLETE",
          "This preview could not verify an optimal schedule",
        );
      if (!period.isOpen || period.inputRevision !== row.inputRevision)
        stalePreview();
      const proposal = asPreview(row);
      const bookings = await createBookings(
        tx,
        period.id,
        proposal.assignments,
        actorId,
        now,
      );
      const result: PublishResult = { previewId: row.id, bookings };
      await tx.interviewPreview.update({
        where: { id: row.id },
        data: {
          status: "PUBLISHED",
          publishResult: result as unknown as Prisma.InputJsonValue,
          publishedAt: now,
        },
      });
      if (bookings.length) await advanceInputRevision(tx, period.id);
      return { result };
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    )
      bookingConflict();
    throw error;
  }
}
