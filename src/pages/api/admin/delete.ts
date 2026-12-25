import type { NextApiRequest, NextApiResponse } from "next";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireAdmin } from "../../../server/admin-access";
import { interviewsEnabled } from "../../../server/interview/feature";
import {
  allowMethods,
  requireInterviewWrite,
} from "../../../server/interview/http";
import { INTERVIEW_ROLES } from "../../../types/interview";
import { deleteApplications } from "../../../../database/db/models/interview/ats-lifecycle";
import { prisma } from "../../../../database/db/prisma";

const deleteSchema = z
  .object({
    type: z.enum(["waitlist", ...INTERVIEW_ROLES]),
    id: z.string().min(1).max(128).nullish(),
    deleteAll: z.boolean().optional(),
  })
  .strict()
  .refine(({ id, deleteAll }) => (deleteAll === true ? !id : Boolean(id)));

export default async function handler(
  req: NextApiRequest,
  res: NextApiResponse,
) {
  if (!(await requireAdmin(req, res))) return;
  if (!allowMethods(req, res, ["DELETE"])) return;
  if (interviewsEnabled() && !requireInterviewWrite(req, res)) return;

  const parsed = deleteSchema.safeParse(req.body);
  if (!parsed.success) {
    return res
      .status(400)
      .json({ error: "Provide a record type and either an ID or deleteAll" });
  }
  const { type, id, deleteAll } = parsed.data;
  try {
    if (type === "waitlist") {
      if (id) await prisma.waitlistMember.delete({ where: { id } });
      else await prisma.waitlistMember.deleteMany();
    } else {
      await deleteApplications(type, id ?? undefined);
    }

    return res.status(200).json({
      success: true,
      message: deleteAll ? `All ${type} records deleted` : "Record deleted",
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2025"
    ) {
      return res.status(404).json({ error: "Record not found" });
    }
    console.error("Failed to delete admin record");
    return res.status(500).json({ error: "Failed to delete record" });
  }
}
