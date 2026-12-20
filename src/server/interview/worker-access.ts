import { timingSafeEqual } from "node:crypto";
import type { NextApiRequest, NextApiResponse } from "next";

export function requireInterviewWorker(req: NextApiRequest, res: NextApiResponse): boolean {
  const secret = process.env.INTERVIEW_WORKER_SECRET;
  if (!secret || !/^[0-9a-f]{64}$/i.test(secret)) {
    res.status(503).json({ code: "WORKER_NOT_CONFIGURED", error: "Delivery worker is unavailable" });
    return false;
  }
  const expected = Buffer.from(`Bearer ${secret}`);
  const received = Buffer.from(req.headers.authorization ?? "");
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    res.status(401).json({ code: "UNAUTHORIZED", error: "Unauthorized" });
    return false;
  }
  return true;
}
