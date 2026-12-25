import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdmin } from "../../../../server/admin-access";
import { interviewsEnabled } from "../../../../server/interview/feature";
import { allowMethods, requireInterviewWrite, sendInterviewError } from "../../../../server/interview/http";
import { z } from "zod";
import {
  isEmailConfigured,
  sendStageNotifications,
} from "../../../../../database/db/models/ats-email";

import {
  invitationBatchSchema,
  listInvitationDelivery,
  queueInterviewInvitations,
} from "../../../../../database/db/models/interview/invitations";

export const config = { maxDuration: 60 };
const notificationSchema = z
  .object({ kind: z.enum(["interview", "offer"]) })
  .strict();

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (!(await requireAdmin(req, res))) return;
  const enabled = interviewsEnabled();
  if (!allowMethods(req, res, enabled ? ["GET", "POST"] : ["POST"])) return;
  if (enabled) {
    if (req.method === "POST" && !requireInterviewWrite(req, res)) return;
    if (req.method === "GET" || req.body?.kind === "interview") {
      try {
        if (req.method === "GET") return res.status(200).json(await listInvitationDelivery());
        const parsed = invitationBatchSchema.safeParse(req.body);
        if (!parsed.success) {
          return res.status(422).json({ code: "INVALID_INPUT", error: "Choose a valid invitation action" });
        }
        return res.status(200).json(await queueInterviewInvitations(parsed.data));
      } catch (error) {
        if (sendInterviewError(res, error)) return;
        console.error("Interview invitation request failed");
        return res.status(500).json({ code: "INVITATION_REQUEST_FAILED", error: "Unable to manage interview invitations" });
      }
    }
  }
  const parsed = notificationSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Choose interview or offer notifications" });
  }
  if (!isEmailConfigured())
    return res
      .status(503)
      .json({
        error:
          "Set RESEND_API_KEY and ATS_FROM_EMAIL to send recruiting emails",
      });
  try {
    return res.status(200).json(await sendStageNotifications(parsed.data.kind));
  } catch (error) {
    console.error("Error sending ATS notifications:", error);
    return res
      .status(500)
      .json({
        error:
          "Could not finish sending notifications. Sent emails are recorded and will be skipped on retry.",
      });
  }
}
