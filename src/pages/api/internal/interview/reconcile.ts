import type { NextApiRequest, NextApiResponse } from "next";
import {
  deliveryResolutionSchema, listUncertainDeliveries, reconcileInterviewDelivery,
} from "../../../../../database/db/models/interview/reconciliation";
import { allowMethods, requireInterviewFeature, sendInterviewError } from "../../../../server/interview/http";
import { requireInterviewWorker } from "../../../../server/interview/worker-access";

export const config = { api: { bodyParser: { sizeLimit: "4kb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!requireInterviewFeature(res) || !allowMethods(req, res, ["GET", "PATCH"]) || !requireInterviewWorker(req, res)) return;
  try {
    if (req.method === "GET") return res.json({ deliveries: await listUncertainDeliveries() });
    const parsed = deliveryResolutionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ code: "INVALID_INPUT", error: "Confirm a valid delivery resolution" });
    return res.json(await reconcileInterviewDelivery(parsed.data));
  } catch (error) {
    if (sendInterviewError(res, error)) return;
    console.error("Interview delivery reconciliation failed");
    return res.status(500).json({ code: "RECONCILIATION_FAILED", error: "Unable to reconcile delivery" });
  }
}
