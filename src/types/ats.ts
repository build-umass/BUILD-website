export const PIPELINE_STAGES = [
  "APPLIED",
  "RESUME_REVIEW",
  "INTERVIEW",
  "FINAL_REVIEW",
  "OFFER",
  "HIRED",
] as const;

export type PipelineStage = (typeof PIPELINE_STAGES)[number];
export type CandidateRole = "software_developer" | "product_manager";

export const STAGE_LABELS: Record<PipelineStage, string> = {
  APPLIED: "Applied",
  RESUME_REVIEW: "Resume Review",
  INTERVIEW: "Interview",
  FINAL_REVIEW: "Final Review",
  OFFER: "Offer",
  HIRED: "Hired",
};

export const ROLE_LABELS: Record<CandidateRole, string> = {
  software_developer: "Software Developer",
  product_manager: "Product Manager",
};

export interface Candidate {
  id: string;
  role: CandidateRole;
  fullName: string;
  email: string;
  resumeLink: string;
  createdAt: string;
  updatedAt: string;
  stage: PipelineStage;
  starred: boolean;
  internalNotes: string;
  reviewerScore: number | null;
  technicalScore: number | null;
  answers: Record<string, string | number | boolean | null>;
}

export type CandidateUpdate = Partial<
  Pick<
    Candidate,
    "stage" | "starred" | "internalNotes" | "reviewerScore" | "technicalScore"
  >
>;

export type EmailKind = "interview" | "offer";

export interface EmailTemplate {
  role: CandidateRole;
  kind: EmailKind;
  subject: string;
  body: string;
}

export interface NotificationSummary {
  sent: number;
  skipped: number;
  failed: number;
  uncertain: number;
  remaining: number;
}
