import type { NextApiRequest, NextApiResponse } from "next";
import { applicationRefSchema } from "../../../../../database/db/models/interview/eligibility";
import { readEvaluationHistory } from "../../../../../database/db/models/interview/evaluations";
import { requireAdmin } from "../../../../server/admin-access";
import { invalidInterviewBody } from "../../../../server/interview/evaluation-route";
import {
  allowMethods,
  requireInterviewFeature,
  sendInterviewError,
} from "../../../../server/interview/http";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (
    !requireInterviewFeature(res) ||
    !allowMethods(req, res, ["GET"]) ||
    !(await requireAdmin(req, res))
  )
    return;
  const parsed = applicationRefSchema.safeParse(req.query);
  if (!parsed.success) return invalidInterviewBody(res, parsed.error);
  try {
    return res
      .status(200)
      .json({ evaluations: await readEvaluationHistory(parsed.data) });
  } catch (error) {
    if (sendInterviewError(res, error)) return;
    console.error("Could not read interview evaluation history");
    return res
      .status(500)
      .json({
        code: "SERVER_ERROR",
        error: "Could not load interview evaluations.",
      });
  }
}
