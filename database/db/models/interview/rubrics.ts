import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { rubricMaximum } from "../../../../src/lib/interview/rubric";
import { InterviewError } from "../../../../src/server/interview/http";
import type { CandidateRole } from "../../../../src/types/ats";
import {
  INTERVIEW_ROLES,
  type RubricDefinition,
  type RubricField,
  type RubricVersion,
  type SaveRubricRequest,
} from "../../../../src/types/interview";
import { prisma } from "../../prisma";

const fieldId = z
  .string()
  .regex(/^[a-z0-9][a-z0-9_-]{0,79}$/, "Use a stable field identifier");
const label = z.string().trim().min(1).max(300);
const baseField = { id: fieldId, label, required: z.boolean() };
const fieldSchema = z.discriminatedUnion("kind", [
  z
    .object({
      ...baseField,
      kind: z.literal("points"),
      min: z.number().int().min(0).max(1000),
      max: z.number().int().min(0).max(1000),
    })
    .strict(),
  z.object({ ...baseField, kind: z.literal("boolean") }).strict(),
  z
    .object({
      ...baseField,
      kind: z.literal("choice"),
      options: z
        .array(
          z
            .object({ id: fieldId, label, juniorOnly: z.boolean().optional() })
            .strict(),
        )
        .min(1)
        .max(30),
    })
    .strict(),
  z.object({ ...baseField, kind: z.literal("text") }).strict(),
]);
const uniqueIds = (rows: { id: string }[]) =>
  new Set(rows.map(({ id }) => id)).size === rows.length;

export const rubricDefinitionSchema = z
  .object({
    sections: z
      .array(
        z
          .object({
            id: fieldId,
            label,
            fields: z.array(fieldSchema).min(1).max(50),
          })
          .strict(),
      )
      .min(1)
      .max(30),
  })
  .strict()
  .superRefine(({ sections }, ctx) => {
    if (!uniqueIds(sections))
      ctx.addIssue({
        code: "custom",
        path: ["sections"],
        message: "Section IDs must be unique",
      });
    const fields = sections.flatMap((section) => section.fields);
    if (!uniqueIds(fields))
      ctx.addIssue({
        code: "custom",
        path: ["sections"],
        message: "Field IDs must be unique across the rubric",
      });
    sections.forEach(({ fields }, sectionIndex) =>
      fields.forEach((field, fieldIndex) => {
        const path = ["sections", sectionIndex, "fields", fieldIndex];
        if (field.kind === "points" && field.min > field.max) {
          ctx.addIssue({
            code: "custom",
            path,
            message: `${field.label}: minimum points exceed maximum points`,
          });
        }
        if (field.kind !== "choice") return;
        if (!uniqueIds(field.options))
          ctx.addIssue({
            code: "custom",
            path,
            message: `${field.label}: option IDs must be unique`,
          });
        if (
          field.required &&
          field.options.every(({ juniorOnly }) => juniorOnly)
        ) {
          ctx.addIssue({
            code: "custom",
            path,
            message: `${field.label}: add a choice available to every applicant`,
          });
        }
      }),
    );
  });

export const saveRubricSchema = z
  .object({
    role: z.enum(INTERVIEW_ROLES),
    definition: rubricDefinitionSchema,
    expectedVersion: z.number().int().positive().nullable(),
  })
  .strict();

const points = (
  id: string,
  label: string,
  max: number,
  required = true,
): RubricField => ({ id, label, max, required, min: 0, kind: "points" });

const numbered = (id: string, label: string, count: number, max: number) =>
  Array.from({ length: count }, (_, index) =>
    points(`${id}-q${index + 1}`, `${label} Q${index + 1}`, max),
  );

const monday: RubricField = {
  id: "monday-7",
  label: "Available Mondays at 7 PM",
  kind: "boolean",
  required: true,
};
const bonus = points("bonus", "Bonus", 2, false);
const feedback: RubricField = {
  id: "feedback",
  label: "Feedback",
  kind: "text",
  required: false,
};

const initialDefinitions: Record<CandidateRole, RubricDefinition> = {
  product_manager: {
    sections: [
      {
        id: "intro",
        label: "Introduction",
        fields: numbered("intro", "Introduction", 4, 3),
      },
      {
        id: "behavioral",
        label: "Behavioral",
        fields: numbered("behavior", "Behavioral", 2, 3),
      },
      {
        id: "case",
        label: "Product and case",
        fields: [
          points("product-sense", "Product sense", 6),
          {
            id: "case-selection",
            label: "Case selection",
            kind: "choice",
            required: true,
            options: [
              { id: "volunteer", label: "The Volunteer Problem" },
              { id: "marketplace", label: "The Campus Marketplace" },
            ],
          },
          points("situational-case", "Situational case", 6),
        ],
      },
      { id: "wrap-up", label: "Wrap-up", fields: [monday, bonus, feedback] },
    ],
  },
  software_developer: {
    sections: [
      {
        id: "behavioral",
        label: "Behavioral",
        fields: numbered("behavior", "Behavioral", 3, 2),
      },
      {
        id: "product",
        label: "Product sense",
        fields: numbered("product", "Product sense", 2, 3),
      },
      {
        id: "technical",
        label: "Technical assessment",
        fields: [
          {
            id: "technical-selection",
            label: "Technical question",
            kind: "choice",
            required: true,
            options: [
              { id: "merge-sorted", label: "Merge Two Sorted Lists" },
              { id: "parentheses", label: "Valid Parentheses" },
              { id: "anagram", label: "Valid Anagram" },
              { id: "reverse-list", label: "Reverse Linked List" },
              {
                id: "binary-tree-level",
                label: "Binary Tree Level Order Traversal",
                juniorOnly: true,
              },
            ],
          },
          points("communication", "Communication", 4),
          points("progress", "Progress and solution", 6),
        ],
      },
      { id: "wrap-up", label: "Wrap-up", fields: [monday, bonus, feedback] },
    ],
  },
};

export function initialRubric(role: CandidateRole): RubricVersion {
  const definition = initialDefinitions[role];
  return {
    ...definition,
    id: `initial-rubric-${role}`,
    role,
    version: 1,
    maxPoints: rubricMaximum(definition),
  };
}

const rubricSelect = {
  id: true,
  role: true,
  version: true,
  maxPoints: true,
  definition: true,
} as const;
type RubricRow = Prisma.InterviewRubricVersionGetPayload<{
  select: typeof rubricSelect;
}>;

export function rubricView({
  definition,
  id,
  role,
  version,
  maxPoints,
}: RubricRow): RubricVersion {
  return {
    ...rubricDefinitionSchema.parse(definition),
    id,
    role,
    version,
    maxPoints,
  };
}

function latestRubric(tx: Prisma.TransactionClient, role: CandidateRole) {
  return tx.interviewRubricVersion.findFirst({
    where: { role },
    orderBy: { version: "desc" },
    select: rubricSelect,
  });
}

export async function pinCurrentRubric(
  tx: Prisma.TransactionClient,
  role: CandidateRole,
): Promise<RubricVersion> {
  const latest = await latestRubric(tx, role);
  if (latest) return rubricView(latest);
  const { id, sections, maxPoints } = initialRubric(role);
  await tx.interviewRubricVersion.createMany({
    data: { id, role, version: 1, maxPoints, definition: { sections } },
    skipDuplicates: true,
  });
  // A concurrent edit or initialization may already have installed the latest role rubric.
  const initialized = await latestRubric(tx, role);
  if (!initialized)
    throw new Error("Interview rubric initialization did not create a version");
  return rubricView(initialized);
}

export async function readRubrics(): Promise<RubricVersion[]> {
  return Promise.all(
    INTERVIEW_ROLES.map(async (role) => {
      const latest = await latestRubric(prisma, role);
      return latest ? rubricView(latest) : initialRubric(role);
    }),
  );
}

function staleRubric(): never {
  throw new InterviewError(
    409,
    "STALE_RUBRIC",
    "The rubric changed. Reload its current version before saving.",
  );
}

export async function saveRubric(
  request: SaveRubricRequest,
): Promise<RubricVersion> {
  const { role, definition, expectedVersion } = saveRubricSchema.parse(request);
  return prisma.$transaction(async (tx) => {
    const current = await pinCurrentRubric(tx, role);
    if (current.version !== expectedVersion) staleRubric();
    const version = current.version + 1;
    const { count } = await tx.interviewRubricVersion.createMany({
      data: { role, version, definition, maxPoints: rubricMaximum(definition) },
      skipDuplicates: true,
    });
    if (count !== 1) staleRubric();
    const saved = await tx.interviewRubricVersion.findUniqueOrThrow({
      where: { role_version: { role, version } },
      select: rubricSelect,
    });
    return rubricView(saved);
  });
}
