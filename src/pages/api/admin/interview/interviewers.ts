import type { NextApiRequest, NextApiResponse } from "next";
import { listInterviewers, saveInterviewer, saveInterviewerSchema } from "../../../../../database/db/models/interview/interviewers";
import { requireAdmin } from "../../../../server/admin-access";
import { allowMethods, requireInterviewFeature, requireInterviewWrite, sendInterviewError } from "../../../../server/interview/http";

export const config = { api: { bodyParser: { sizeLimit: "8kb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!requireInterviewFeature(res) || !(await requireAdmin(req, res)) || !allowMethods(req, res, ["GET", "POST"])) return;
  if (req.method === "POST" && !requireInterviewWrite(req, res)) return;
  try {
    if (req.method === "GET") return res.json(await listInterviewers());
    const parsed = saveInterviewerSchema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ code: "INVALID_INPUT", error: parsed.error.issues[0].message });
    return res.json({ interviewer: await saveInterviewer(parsed.data) });
  } catch (error) {
    if (sendInterviewError(res, error)) return;
    console.error("Interview account request failed");
    return res.status(500).json({ code: "INTERVIEWER_REQUEST_FAILED", error: "Unable to manage interviewers" });
  }
}
