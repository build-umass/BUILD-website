import type { NextApiRequest, NextApiResponse } from "next";
import { getServerSession } from "next-auth/next";
import { Prisma } from "@prisma/client";
import { authOptions } from "../../auth/[...nextauth]";
import {
  candidateUpdateSchema,
  listCandidates,
  updateCandidate,
} from "../../../../../database/db/models/ats";

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  res.setHeader("Cache-Control", "no-store");
  const session = await getServerSession(req, res, authOptions);
  if (!session) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  if (req.method !== "GET" && req.method !== "PATCH") {
    res.setHeader("Allow", "GET, PATCH");
    return res.status(405).json({ error: "Method not allowed" });
  }

  try {
    if (req.method === "GET") {
      return res.status(200).json({ candidates: await listCandidates() });
    }

    const parsed = candidateUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: "Invalid candidate update",
        details: parsed.error.flatten(),
      });
    }

    const { id, role, ...data } = parsed.data;
    const candidate = await updateCandidate(id, role, data);
    return res.status(200).json({ candidate });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025"
    ) {
      return res.status(404).json({ error: "Candidate not found" });
    }
    console.error("Error managing ATS candidates:", error);
    return res.status(500).json({ error: "Failed to manage candidates" });
  }
}
