import type { NextApiRequest, NextApiResponse } from "next";
import { z } from "zod";
import { getAvailability, replaceAvailability, saveAvailabilitySchema } from "../../../../database/db/models/interview/availability";
import { getPortalSession } from "../../../../database/db/models/interview/sessions";
import { allowMethods, requireInterviewFeature, requireInterviewWrite, sendInterviewError } from "../../../server/interview/http";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!requireInterviewFeature(res) || !allowMethods(req, res, ["GET", "PUT"])) return;
  try {
    const principal = await getPortalSession(req);
    if (!principal) return res.status(401).json({ code: "UNAUTHORIZED", error: "Sign in to view availability" });
    if (req.method === "GET") return res.status(200).json(await getAvailability(principal));
    if (!requireInterviewWrite(req, res)) return;
    const parsed = saveAvailabilitySchema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({
      code: "INVALID_INPUT", error: "Review the availability selections", fields: z.flattenError(parsed.error).fieldErrors,
    });
    return res.status(200).json(await replaceAvailability(principal, parsed.data));
  } catch (error) {
    if (sendInterviewError(res, error)) return;
    console.error("Failed to handle interview availability");
    return res.status(500).json({ code: "SERVER_ERROR", error: "Could not load or save availability" });
  }
}
