import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { InterviewError } from "../../../../src/server/interview/http";
import {
  BOOKING_TRANSITIONS,
  type ApplicationRef,
  type BookingStatus,
  type EvaluationResponse,
  type EvaluationResult,
  type EvaluationSubmission,
  type InterviewEvaluationHistory,
  type RubricField,
  type RubricVersion,
  type StartBookingRequest,
} from "../../../../src/types/interview";
import { prisma } from "../../prisma";
import { slotView } from "./period";
import { pinCurrentRubric, rubricView } from "./rubrics";
import {
  recheckPortalSession,
  type InterviewerPortalSession,
} from "./sessions";

export const evaluationBookingQuery = z
  .object({ id: z.string().min(1).max(128) })
  .strict();
export const startBookingSchema = z
  .object({
    expectedVersion: z.number().int().positive(),
    confirm: z.literal(true),
  })
  .strict();
export const evaluationSubmissionSchema = z
  .object({
    answers: z.record(
      z.string().min(1).max(80),
      z.union([z.number(), z.boolean(), z.string().max(20000)]),
    ),
    interviewNotes: z.string().max(20000).default(""),
  })
  .strict();

function storedAnswers(
  value: Prisma.JsonValue,
): EvaluationSubmission["answers"] {
  return evaluationSubmissionSchema.shape.answers.parse(value);
}

export function allowedRubric(
  rubric: RubricVersion,
  juniorEligible: boolean,
): RubricVersion {
  if (juniorEligible) return rubric;
  const sections = rubric.sections
    .map((section) => ({
      ...section,
      fields: section.fields.flatMap<RubricField>((field) => {
        if (field.kind !== "choice") return [field];
        const options = field.options.filter(({ juniorOnly }) => !juniorOnly);
        return options.length ? [{ ...field, options }] : [];
      }),
    }))
    .filter(({ fields }) => fields.length);
  return { ...rubric, sections };
}

export function scoreEvaluation(
  rubric: RubricVersion,
  juniorEligible: boolean,
  answers: EvaluationSubmission["answers"],
): number {
  const fields = allowedRubric(rubric, juniorEligible).sections.flatMap(
    ({ fields }) => fields,
  );
  const knownIds = new Set(fields.map(({ id }) => id));
  const errors = new Map<string, string[]>();
  if (Object.keys(answers).some((id) => !knownIds.has(id)))
    errors.set("answers", ["Remove answers for unrecognized questions"]);
  let points = 0;
  for (const field of fields) {
    const answer = Object.prototype.hasOwnProperty.call(answers, field.id)
      ? answers[field.id]
      : undefined;
    if (answer === undefined) {
      if (field.required) errors.set(field.id, ["An answer is required"]);
      continue;
    }
    if (field.kind === "points") {
      if (
        typeof answer !== "number" ||
        !Number.isInteger(answer) ||
        answer < field.min ||
        answer > field.max
      ) {
        errors.set(field.id, [
          `Enter a whole number from ${field.min} to ${field.max}`,
        ]);
      } else points += answer;
    } else if (field.kind === "boolean" && typeof answer !== "boolean") {
      errors.set(field.id, ["Choose Yes or No"]);
    } else if (
      field.kind === "choice" &&
      !field.options.some(({ id }) => id === answer)
    ) {
      errors.set(field.id, ["Choose an available option"]);
    } else if (
      field.kind === "text" &&
      (typeof answer !== "string" || (field.required && !answer.trim()))
    ) {
      errors.set(field.id, ["Enter text for this answer"]);
    }
  }
  if (errors.size)
    throw new InterviewError(
      422,
      "INVALID_EVALUATION",
      "Review the highlighted answers.",
      { fields: Object.fromEntries(errors) },
    );
  return points;
}

const bookingSelect = {
  id: true,
  status: true,
  version: true,
  role: true,
  participationId: true,
  interviewerId: true,
  slotId: true,
  rubricVersionId: true,
  juniorEligibleAtStart: true,
  rubric: true,
  participation: {
    select: {
      juniorEligible: true,
      productManager: { select: { fullName: true } },
      softwareDeveloper: { select: { fullName: true } },
    },
  },
  slot: {
    select: {
      id: true,
      startsAt: true,
      endsAt: true,
      day: { select: { date: true } },
    },
  },
  evaluation: true,
} as const satisfies Prisma.InterviewBookingSelect;
type EvaluationBooking = Prisma.InterviewBookingGetPayload<{
  select: typeof bookingSelect;
}>;

function bookingNotFound(): never {
  throw new InterviewError(
    404,
    "BOOKING_NOT_FOUND",
    "Interview booking not found",
  );
}

function staleBooking(): never {
  throw new InterviewError(
    409,
    "STALE_BOOKING",
    "This booking changed. Refresh your schedule and try again.",
  );
}

async function ownedBooking(
  tx: Prisma.TransactionClient,
  principal: InterviewerPortalSession,
  bookingId: string,
) {
  const current = await recheckPortalSession(tx, principal);
  if (
    current?.kind !== "interviewer" ||
    current.interviewerId !== principal.interviewerId
  ) {
    throw new InterviewError(
      401,
      "UNAUTHORIZED",
      "Sign in again to access this interview.",
    );
  }
  const booking = await tx.interviewBooking.findFirst({
    where: { id: bookingId, interviewerId: current.interviewerId },
    select: bookingSelect,
  });
  if (
    !booking ||
    (booking.status !== "COMPLETED" &&
      !current.permittedRoles.includes(booking.role))
  )
    bookingNotFound();
  return booking;
}

function evaluationResult(
  evaluation: NonNullable<EvaluationBooking["evaluation"]>,
): EvaluationResult {
  return {
    bookingId: evaluation.bookingId,
    points: evaluation.points,
    maxPoints: evaluation.maxPoints,
    submittedAt: evaluation.submittedAt.toISOString(),
  };
}

function completed(booking: EvaluationBooking): EvaluationResponse {
  if (!booking.evaluation)
    throw new Error("Completed booking has no evaluation");
  return { status: "COMPLETED", result: evaluationResult(booking.evaluation) };
}

function pinnedForm(booking: EvaluationBooking): EvaluationResponse {
  if (!booking.rubric || booking.juniorEligibleAtStart === null)
    throw new Error("Started booking has no pinned rubric");
  const candidate =
    booking.participation.productManager ??
    booking.participation.softwareDeveloper;
  if (!candidate) throw new Error("Interview application could not be read");
  return {
    status: "IN_PROGRESS",
    form: {
      booking: {
        id: booking.id,
        candidateName: candidate.fullName,
        role: booking.role,
        slot: slotView(booking.slot),
        status: "IN_PROGRESS",
        version: booking.version,
      },
      rubric: allowedRubric(
        rubricView(booking.rubric),
        booking.juniorEligibleAtStart,
      ),
      juniorEligible: booking.juniorEligibleAtStart,
    },
  };
}

function auditSnapshot(booking: EvaluationBooking): Prisma.InputJsonObject {
  const {
    status,
    version,
    interviewerId,
    slotId,
    participationId,
    rubricVersionId,
    juniorEligibleAtStart,
  } = booking;
  return {
    status,
    version,
    interviewerId,
    slotId,
    participationId,
    rubricVersionId,
    juniorEligibleAtStart,
  };
}

async function audit(
  tx: Prisma.TransactionClient,
  booking: EvaluationBooking,
  after: EvaluationBooking,
  createdAt: Date,
) {
  await tx.interviewBookingHistory.create({
    data: {
      bookingId: booking.id,
      version: after.version,
      actorKind: "INTERVIEWER",
      actorId: booking.interviewerId,
      before: auditSnapshot(booking),
      after: auditSnapshot(after),
      createdAt,
    },
  });
}

function bookingVersion(booking: EvaluationBooking) {
  return {
    id: booking.id,
    interviewerId: booking.interviewerId,
    status: booking.status,
    version: booking.version,
  };
}

function canTransition(booking: EvaluationBooking, next: BookingStatus) {
  return BOOKING_TRANSITIONS[booking.status].includes(next);
}

export async function startInterview(
  principal: InterviewerPortalSession,
  bookingId: string,
  request: StartBookingRequest,
  clock = () => new Date(),
): Promise<EvaluationResponse> {
  return prisma.$transaction(async (tx) => {
    const initial = await ownedBooking(tx, principal, bookingId);
    if (initial.status === "IN_PROGRESS") return pinnedForm(initial);
    if (
      !canTransition(initial, "IN_PROGRESS") ||
      initial.version !== request.expectedVersion
    )
      staleBooking();

    // Eligibility edits hold this participation before changing the value.
    // Taking the shared lock before the booking CAS also follows cancellation lock order.
    await tx.$queryRaw`SELECT id FROM "interview_participations" WHERE id = ${initial.participationId} FOR SHARE`;
    const booking = await ownedBooking(tx, principal, bookingId);
    if (booking.status === "IN_PROGRESS") return pinnedForm(booking);
    if (
      !canTransition(booking, "IN_PROGRESS") ||
      booking.version !== request.expectedVersion
    )
      staleBooking();
    const rubric = await pinCurrentRubric(tx, booking.role);
    const startedAt = clock();
    const { count } = await tx.interviewBooking.updateMany({
      where: bookingVersion(booking),
      data: {
        status: "IN_PROGRESS",
        startedAt,
        version: { increment: 1 },
        rubricVersionId: rubric.id,
        juniorEligibleAtStart: booking.participation.juniorEligible,
      },
    });
    const after = await ownedBooking(tx, principal, bookingId);
    if (after.status !== "IN_PROGRESS") staleBooking();
    if (count) await audit(tx, booking, after, startedAt);
    return pinnedForm(after);
  });
}

export async function readEvaluation(
  principal: InterviewerPortalSession,
  bookingId: string,
): Promise<EvaluationResponse> {
  return prisma.$transaction(
    async (tx) => {
      const booking = await ownedBooking(tx, principal, bookingId);
      if (booking.status === "COMPLETED") return completed(booking);
      if (booking.status !== "IN_PROGRESS") staleBooking();
      return pinnedForm(booking);
    },
    { isolationLevel: "RepeatableRead" },
  );
}

function identicalCompletion(
  booking: EvaluationBooking,
  submission: EvaluationSubmission,
): EvaluationResponse {
  const evaluation = booking.evaluation;
  if (!evaluation) throw new Error("Completed booking has no evaluation");
  const before = Object.entries(storedAnswers(evaluation.answers));
  const identical =
    before.length === Object.keys(submission.answers).length &&
    before.every(
      ([id, answer]) =>
        Object.prototype.hasOwnProperty.call(submission.answers, id) &&
        submission.answers[id] === answer,
    );
  if (!identical || evaluation.interviewNotes !== submission.interviewNotes) {
    throw new InterviewError(
      409,
      "EVALUATION_ALREADY_SUBMITTED",
      "The interview already has a submitted evaluation.",
    );
  }
  return completed(booking);
}

export async function submitEvaluation(
  principal: InterviewerPortalSession,
  bookingId: string,
  submission: EvaluationSubmission,
  clock = () => new Date(),
): Promise<EvaluationResponse> {
  return prisma.$transaction(async (tx) => {
    const booking = await ownedBooking(tx, principal, bookingId);
    if (booking.status === "COMPLETED")
      return identicalCompletion(booking, submission);
    if (!canTransition(booking, "COMPLETED")) staleBooking();
    if (!booking.rubric || booking.juniorEligibleAtStart === null)
      throw new Error("Started booking has no pinned rubric");
    const rubric = rubricView(booking.rubric);
    const points = scoreEvaluation(
      rubric,
      booking.juniorEligibleAtStart,
      submission.answers,
    );
    const { count } = await tx.interviewBooking.updateMany({
      where: bookingVersion(booking),
      data: { status: "COMPLETED", version: { increment: 1 } },
    });
    if (!count) {
      const current = await ownedBooking(tx, principal, bookingId);
      if (current.status === "COMPLETED")
        return identicalCompletion(current, submission);
      staleBooking();
    }
    const submittedAt = clock();
    const evaluation = await tx.interviewEvaluation.create({
      data: {
        bookingId,
        interviewerId: booking.interviewerId,
        points,
        maxPoints: rubric.maxPoints,
        submittedAt,
        answers: submission.answers,
        interviewNotes: submission.interviewNotes,
      },
    });
    await audit(
      tx,
      booking,
      { ...booking, status: "COMPLETED", version: booking.version + 1 },
      submittedAt,
    );
    return { status: "COMPLETED", result: evaluationResult(evaluation) };
  });
}

export async function readEvaluationHistory({
  role,
  applicationId,
}: ApplicationRef): Promise<InterviewEvaluationHistory[]> {
  const rows = await prisma.interviewEvaluation.findMany({
    where: {
      booking: {
        role,
        participation:
          role === "product_manager"
            ? { productManagerId: applicationId }
            : { softwareDeveloperId: applicationId },
      },
    },
    include: {
      author: { select: { name: true } },
      booking: {
        select: {
          rubric: true,
          juniorEligibleAtStart: true,
          roster: { select: { period: { select: { name: true } } } },
        },
      },
    },
    orderBy: [{ submittedAt: "desc" }, { bookingId: "desc" }],
  });
  return rows.map(({ author, booking, ...evaluation }) => {
    if (!booking.rubric || booking.juniorEligibleAtStart === null)
      throw new Error("Evaluation has no pinned rubric");
    return {
      ...evaluationResult(evaluation),
      answers: storedAnswers(evaluation.answers),
      interviewNotes: evaluation.interviewNotes,
      rubric: allowedRubric(
        rubricView(booking.rubric),
        booking.juniorEligibleAtStart,
      ),
      periodName: booking.roster.period.name,
      authorName: author.name,
    };
  });
}
