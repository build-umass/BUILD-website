import type { ProductManager, SoftwareDeveloper } from "@prisma/client";
import { z } from "zod";
import { prisma } from "../prisma";
import { updateApplicationStage } from "./interview/ats-lifecycle";
import {
  PIPELINE_STAGES,
  type Candidate,
  type CandidateRole,
  type CandidateUpdate,
} from "../../../src/types/ats";

const score = z.number().finite().min(0).max(100).nullable();

export const candidateUpdateSchema = z
  .object({
    id: z.string().min(1).max(128),
    role: z.enum(["software_developer", "product_manager"]),
    stage: z.enum(PIPELINE_STAGES).optional(),
    starred: z.boolean().optional(),
    internalNotes: z.string().max(20000).optional(),
    reviewerScore: score.optional(),
    technicalScore: score.optional(),
  })
  .strict()
  .refine(
    (value) =>
      value.stage !== undefined ||
      value.starred !== undefined ||
      value.internalNotes !== undefined ||
      value.reviewerScore !== undefined ||
      value.technicalScore !== undefined,
    { message: "At least one candidate field must be updated" },
  );

export function toCandidate(
  application: SoftwareDeveloper | ProductManager,
  role: CandidateRole,
): Candidate {
  const {
    id,
    createdAt,
    updatedAt,
    stage,
    starred,
    internalNotes,
    reviewerScore,
    technicalScore,
    ...answers
  } = application;

  return {
    id,
    role,
    fullName: application.fullName,
    email: application.email,
    resumeLink: application.resumeLink,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    stage,
    starred,
    internalNotes,
    reviewerScore,
    technicalScore,
    answers,
  };
}

export async function listCandidates(): Promise<Candidate[]> {
  const [softwareDevelopers, productManagers] = await Promise.all([
    prisma.softwareDeveloper.findMany({ orderBy: { createdAt: "desc" } }),
    prisma.productManager.findMany({ orderBy: { createdAt: "desc" } }),
  ]);

  return [
    ...softwareDevelopers.map((application) =>
      toCandidate(application, "software_developer"),
    ),
    ...productManagers.map((application) =>
      toCandidate(application, "product_manager"),
    ),
  ].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function updateCandidate(
  id: string,
  role: CandidateRole,
  data: CandidateUpdate,
): Promise<Candidate> {
  if (data.stage !== undefined) {
    return toCandidate(await updateApplicationStage(id, role, data), role);
  }

  const application =
    role === "software_developer"
      ? await prisma.softwareDeveloper.update({ where: { id }, data })
      : await prisma.productManager.update({ where: { id }, data });

  return toCandidate(application, role);
}
