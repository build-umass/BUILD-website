import type { NextApiRequest, NextApiResponse } from "next";
import { getServerSession } from "next-auth/next";
import { authOptions } from "../../auth/[...nextauth]";
import {
  emailTemplatesSchema,
  getEmailTemplates,
  isEmailConfigured,
  saveEmailTemplates,
} from "../../../../../database/db/models/ats-email";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  const session = await getServerSession(req, res, authOptions);
  if (!session) return res.status(401).json({ error: "Unauthorized" });
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "GET" && req.method !== "PUT") {
    res.setHeader("Allow", "GET, PUT");
    return res.status(405).json({ error: "Method not allowed" });
  }
  try {
    if (req.method === "PUT") {
      const parsed = emailTemplatesSchema.safeParse(req.body);
      if (!parsed.success)
        return res.status(400).json({ error: parsed.error.issues[0].message });
      await saveEmailTemplates(parsed.data.templates);
    }
    return res
      .status(200)
      .json({
        templates: await getEmailTemplates(),
        emailConfigured: isEmailConfigured(),
      });
  } catch (error) {
    console.error("Error accessing ATS email templates:", error);
    return res.status(500).json({ error: "Failed to access email templates" });
  }
}
