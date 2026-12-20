import type { NextApiRequest, NextApiResponse } from "next";
import type { Session } from "next-auth";
import { getServerSession } from "next-auth/next";
import { authOptions } from "../pages/api/auth/[...nextauth]";

export async function requireAdmin(
  req: NextApiRequest,
  res: NextApiResponse,
): Promise<Session | null> {
  res.setHeader("Cache-Control", "no-store");
  const session = await getServerSession(req, res, authOptions);
  if (!session) {
    res.status(401).json({ code: "UNAUTHORIZED", error: "Unauthorized" });
    return null;
  }
  if (session.user?.id !== "admin") {
    res.status(403).json({ code: "FORBIDDEN", error: "Admin access required" });
    return null;
  }
  return session;
}
