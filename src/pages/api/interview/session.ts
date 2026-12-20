import type { NextApiRequest, NextApiResponse } from "next";
import { LoginThrottled, loginSource } from "../../../../database/db/models/interview/login-limits";
import {
  getPortalSession, portalCookie, portalIdentity, revokePortalSession, signInPortal, signInSchema,
} from "../../../../database/db/models/interview/sessions";
import { allowMethods, requireInterviewFeature, requireInterviewWrite, sendInterviewError } from "../../../server/interview/http";

export const config = { api: { bodyParser: { sizeLimit: "4kb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!requireInterviewFeature(res) || !allowMethods(req, res, ["GET", "POST", "DELETE"])) return;
  if (req.method !== "GET" && !requireInterviewWrite(req, res)) return;
  try {
    if (req.method === "GET") {
      const session = await getPortalSession(req);
      if (!session) return res.status(401).json({ code: "UNAUTHORIZED", error: "Sign in to continue" });
      return res.json({ identity: portalIdentity(session) });
    }
    if (req.method === "DELETE") {
      await revokePortalSession(req);
      res.setHeader("Set-Cookie", portalCookie("", new Date(0)));
      return res.json({ success: true });
    }
    const parsed = signInSchema.safeParse(req.body);
    if (!parsed.success) return res.status(422).json({ code: "INVALID_INPUT", error: "Enter valid sign-in details" });
    const { token, identity } = await signInPortal(parsed.data, loginSource(req));
    await revokePortalSession(req);
    res.setHeader("Set-Cookie", portalCookie(token, new Date(identity.expiresAt)));
    return res.json({ identity });
  } catch (error) {
    if (error instanceof LoginThrottled) {
      console.warn("Interview sign-in throttled");
      res.setHeader("Retry-After", String(error.retryAfter));
    }
    if (sendInterviewError(res, error)) return;
    console.error("Interview session request failed");
    return res.status(500).json({ code: "SESSION_FAILED", error: "Unable to complete this request" });
  }
}
