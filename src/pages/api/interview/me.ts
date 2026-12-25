import type { NextApiRequest, NextApiResponse } from "next";
import { readInterviewMe } from "../../../../database/db/models/interview/portal-schedule";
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
    return res.status(200).json(await readInterviewMe(session));
  } catch (error) {
    if (sendInterviewError(res, error)) return;
    console.error("Interview dashboard request failed");
    return res
      .status(500)
      .json({
        code: "DASHBOARD_REQUEST_FAILED",
        error: "Unable to load interviews",
      });
  }
}
