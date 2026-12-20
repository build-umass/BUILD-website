import type { NextApiRequest, NextApiResponse } from "next";
import { z } from "zod";
import { evaluationBookingQuery } from "../../../database/db/models/interview/evaluations";
import {
  getPortalSession,
  type InterviewerPortalSession,
} from "../../../database/db/models/interview/sessions";
import type { EvaluationResponse } from "../../types/interview";
import {
  allowMethods,
  InterviewError,
  requireInterviewFeature,
  requireInterviewWrite,
  sendInterviewError,
} from "./http";

export function invalidInterviewBody(res: NextApiResponse, error: z.ZodError) {
  return res.status(422).json({
    code: "INVALID_INPUT",
    error: "Review the interview fields and try again.",
    fields: z.flattenError(error).fieldErrors,
  });
}

export async function handleEvaluation(
  req: NextApiRequest,
  res: NextApiResponse,
  methods: readonly string[],
  run: (
    principal: InterviewerPortalSession,
    id: string,
  ) => Promise<EvaluationResponse>,
) {
  if (!requireInterviewFeature(res) || !allowMethods(req, res, methods)) return;
  if (req.method !== "GET" && !requireInterviewWrite(req, res)) return;
  try {
    const principal = await getPortalSession(req);
    if (!principal)
      throw new InterviewError(
        401,
        "UNAUTHORIZED",
        "Sign in to access the interview.",
      );
    if (principal.kind !== "interviewer")
      throw new InterviewError(
        403,
        "FORBIDDEN",
        "Interviewer access is required.",
      );
    const parsed = evaluationBookingQuery.safeParse(req.query);
    if (!parsed.success) return invalidInterviewBody(res, parsed.error);
    return res.status(200).json(await run(principal, parsed.data.id));
  } catch (error) {
    if (error instanceof z.ZodError) return invalidInterviewBody(res, error);
    if (sendInterviewError(res, error)) return;
    console.error("Could not process interview evaluation");
    return res
      .status(500)
      .json({
        code: "SERVER_ERROR",
        error: "Could not process this evaluation.",
      });
  }
}
