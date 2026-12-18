import type { NextApiRequest, NextApiResponse } from "next";
import { getServerSession } from "next-auth/next";
import { z } from "zod";
import { authOptions } from "../../auth/[...nextauth]";
import {
  isEmailConfigured,
  sendStageNotifications,
} from "../../../../../database/db/models/ats-email";

export const config = { maxDuration: 60 };
const notificationSchema = z
  .object({ kind: z.enum(["interview", "offer"]) })
  .strict();

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const session = await getServerSession(req, res, authOptions);
  if (!session) return res.status(401).json({ error: "Unauthorized" });
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  const parsed = notificationSchema.safeParse(req.body);
  if (!parsed.success)
    return res
      .status(400)
      .json({ error: "Choose interview or offer notifications" });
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
