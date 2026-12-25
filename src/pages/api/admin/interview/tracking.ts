import type { NextApiRequest, NextApiResponse } from "next";
import { periodQuerySchema } from "../../../../../database/db/models/interview/period";
import { readTracking } from "../../../../../database/db/models/interview/tracking";
import { requireAdmin } from "../../../../server/admin-access";
import { allowMethods, requireInterviewFeature, sendInterviewError } from "../../../../server/interview/http";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!requireInterviewFeature(res) || !allowMethods(req, res, ["GET"]) || !(await requireAdmin(req, res))) return;
  const parsed = periodQuerySchema.safeParse(req.query);
  if (!parsed.success) return res.status(422).json({ code: "INVALID_INPUT", error: "Enter a valid period ID" });
  try {
    return res.status(200).json(await readTracking(parsed.data.periodId));
  } catch (error) {
    if (sendInterviewError(res, error)) return;
    console.error("Failed to read interview tracking");
    return res.status(500).json({ code: "SERVER_ERROR", error: "Could not load interview tracking" });
  }
}
