import type { NextApiRequest, NextApiResponse } from "next";
import {
  applicationRefSchema,
  eligibilitySchema,
  readEligibility,
  saveEligibility,
} from "../../../../../database/db/models/interview/eligibility";
import { requireAdmin } from "../../../../server/admin-access";
import { invalidInterviewBody } from "../../../../server/interview/evaluation-route";
import {
  allowMethods,
  requireInterviewFeature,
  requireInterviewWrite,
  sendInterviewError,
} from "../../../../server/interview/http";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (
    !requireInterviewFeature(res) ||
    !allowMethods(req, res, ["GET", "POST"]) ||
    !(await requireAdmin(req, res))
  )
    return;
  if (req.method === "POST" && !requireInterviewWrite(req, res)) return;
  try {
    if (req.method === "GET") {
      const parsed = applicationRefSchema.safeParse(req.query);
      if (!parsed.success) return invalidInterviewBody(res, parsed.error);
      return res.status(200).json(await readEligibility(parsed.data));
    }
    const parsed = eligibilitySchema.safeParse(req.body);
    if (!parsed.success) return invalidInterviewBody(res, parsed.error);
    return res.status(200).json(await saveEligibility(parsed.data));
  } catch (error) {
    if (sendInterviewError(res, error)) return;
    console.error("Could not process junior interview eligibility");
    return res
      .status(500)
      .json({
        code: "SERVER_ERROR",
        error: "Could not process junior eligibility.",
      });
  }
}
