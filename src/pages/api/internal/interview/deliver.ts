import type { NextApiRequest, NextApiResponse } from "next";
import { drainInterviewOutbox } from "../../../../../database/db/models/interview/outbox";
import { allowMethods, requireInterviewFeature, sendInterviewError } from "../../../../server/interview/http";

import { requireInterviewWorker } from "../../../../server/interview/worker-access";

export const config = { maxDuration: 60 };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!requireInterviewFeature(res) || !allowMethods(req, res, ["POST"]) || !requireInterviewWorker(req, res)) return;
  try {
    return res.json(await drainInterviewOutbox());
  } catch (error) {
    if (sendInterviewError(res, error)) return;
    console.error("Interview delivery worker failed");
    return res.status(500).json({ code: "DELIVERY_FAILED", error: "Unable to complete the delivery batch" });
  }
}
