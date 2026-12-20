import type { NextApiRequest, NextApiResponse } from "next";
import {
  readInterviewWeek,
  weekQuerySchema,
} from "../../../../database/db/models/interview/portal-schedule";
import { getPortalSession } from "../../../../database/db/models/interview/sessions";
import {
  allowMethods,
  requireInterviewFeature,
  sendInterviewError,
} from "../../../server/interview/http";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (!requireInterviewFeature(res) || !allowMethods(req, res, ["GET"])) return;
  try {
    const session = await getPortalSession(req);
    if (!session)
      return res
        .status(401)
        .json({ code: "UNAUTHORIZED", error: "Sign in to continue" });
    if (session.kind !== "interviewer")
      return res
        .status(403)
        .json({ code: "FORBIDDEN", error: "Interviewer access required" });
    const query = weekQuerySchema.safeParse(req.query);
    if (!query.success)
      return res
        .status(422)
        .json({
          code: "INVALID_WEEK",
          error: "Choose a Monday date in New York",
        });
    return res.status(200).json(await readInterviewWeek(session, query.data));
  } catch (error) {
    if (sendInterviewError(res, error)) return;
    console.error("Interview week request failed");
    return res
      .status(500)
      .json({
        code: "SCHEDULE_REQUEST_FAILED",
        error: "Unable to load your interview schedule",
      });
  }
}
