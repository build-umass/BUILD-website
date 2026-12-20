import type { NextApiRequest, NextApiResponse } from "next";
import { z } from "zod";
import { periodQuerySchema, readPeriod, savePeriod, savePeriodSchema } from "../../../../../database/db/models/interview/period";
import { requireAdmin } from "../../../../server/admin-access";
import { allowMethods, requireInterviewFeature, requireInterviewWrite, sendInterviewError } from "../../../../server/interview/http";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!requireInterviewFeature(res) || !allowMethods(req, res, ["GET", "POST"]) || !(await requireAdmin(req, res))) return;
  try {
    if (req.method === "GET") {
      const parsed = periodQuerySchema.safeParse(req.query);
      if (!parsed.success) return res.status(422).json({ code: "INVALID_INPUT", error: "Enter a valid period ID" });
      return res.status(200).json({ period: await readPeriod(parsed.data.periodId) });
    }
    if (!requireInterviewWrite(req, res)) return;
    const parsed = savePeriodSchema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({
      code: "INVALID_INPUT", error: "Review the interview period fields", fields: z.flattenError(parsed.error).fieldErrors,
    });
    return res.status(200).json({ period: await savePeriod(parsed.data) });
  } catch (error) {
    if (sendInterviewError(res, error)) return;
    console.error("Failed to handle interview period");
    return res.status(500).json({ code: "SERVER_ERROR", error: "Could not load or save the interview period" });
  }
}
