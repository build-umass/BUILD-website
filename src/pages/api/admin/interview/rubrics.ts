import type { NextApiRequest, NextApiResponse } from "next";
import {
  readRubrics,
  saveRubric,
  saveRubricSchema,
} from "../../../../../database/db/models/interview/rubrics";
import { requireAdmin } from "../../../../server/admin-access";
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
    if (req.method === "GET")
      return res.status(200).json({ rubrics: await readRubrics() });
    const parsed = saveRubricSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(422).json({
        code: "INVALID_RUBRIC",
        error: "Review the rubric and try again.",
        fields: {
          definition: parsed.error.issues.map(({ message }) => message),
        },
      });
    }
    return res.status(200).json({ rubric: await saveRubric(parsed.data) });
  } catch (error) {
    if (sendInterviewError(res, error)) return;
    console.error("Could not process interview rubrics");
    return res
      .status(500)
      .json({
        code: "SERVER_ERROR",
        error: "Could not process the interview rubric.",
      });
  }
}
