import type { NextApiRequest, NextApiResponse } from "next";
import {
  previewRequestSchema,
  savePreview,
} from "../../../../../database/db/models/interview/previews";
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
  if (!requireInterviewFeature(res) || !allowMethods(req, res, ["POST"]))
    return;
  const session = await requireAdmin(req, res);
  if (!session || !requireInterviewWrite(req, res)) return;

  const request = previewRequestSchema.safeParse(req.body);
  if (!request.success)
    return res
      .status(422)
      .json({
        code: "INVALID_PREVIEW",
        error: "Choose a valid preview action",
      });
  try {
    return res
      .status(200)
      .json(await savePreview(request.data, session.adminSessionId));
  } catch (error) {
    if (sendInterviewError(res, error)) return;
    console.error("Admin interview preview request failed");
    return res
      .status(500)
      .json({
        code: "PREVIEW_REQUEST_FAILED",
        error: "Unable to manage the interview preview",
      });
  }
}
