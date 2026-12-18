import type { Candidate, CandidateRole } from "../../types/ats";

export interface CandidateFilters {
  search: string;
  role: CandidateRole | "";
  graduatingYear: string;
  hoursPerWeek: string;
  starredOnly: boolean;
  minTechnicalScore: string;
  answerField: string;
  answerValue: string;
}

export const EMPTY_FILTERS: CandidateFilters = {
  search: "",
  role: "",
  graduatingYear: "",
  hoursPerWeek: "",
  starredOnly: false,
  minTechnicalScore: "",
  answerField: "",
  answerValue: "",
};

// Both application forms store a numeric code for the selected range.
export const HOURS_PER_WEEK_LABELS: Readonly<Record<number, string>> = {
  1: "1–2 hours",
  2: "3–4 hours",
  3: "5–6 hours",
  4: "7–8 hours",
  5: "9–10 hours",
  6: "10+ hours",
};

export function candidateKey(
  candidate: Pick<Candidate, "role" | "id">,
): string {
  return `${candidate.role}:${candidate.id}`;
}

export function answerLabel(field: string): string {
  const labels: Record<string, string> = {
    fullName: "Full name",
    email: "Email",
    resumeLink: "Resume",
    linkedIn: "LinkedIn",
    github: "GitHub",
    graduatingYear: "Graduating year",
    whyBuild: "Why BUILD?",
    hoursPerWeek: "Hours per week",
    confidenceGit: "Git confidence",
    confidenceCloud: "Cloud confidence",
    confidenceDatabase: "Database confidence",
  };
  return (
    labels[field] ||
    field
      .replace(/^skill/, "Skill: ")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/^./, (c) => c.toUpperCase())
  );
}

export function displayAnswer(value: Candidate["answers"][string]): string {
  if (value === null || value === "") return "Not provided";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

export function matchesCandidate(
  candidate: Candidate,
  filters: CandidateFilters,
): boolean {
  if (filters.role && candidate.role !== filters.role) return false;
  if (
    filters.graduatingYear &&
    candidate.answers.graduatingYear !== Number(filters.graduatingYear)
  )
    return false;
  if (
    filters.hoursPerWeek &&
    candidate.answers.hoursPerWeek !== Number(filters.hoursPerWeek)
  )
    return false;
  if (filters.starredOnly && !candidate.starred) return false;
  if (
    filters.minTechnicalScore !== "" &&
    (candidate.technicalScore === null ||
      candidate.technicalScore < Number(filters.minTechnicalScore))
  )
    return false;
  const search = filters.search.trim().toLowerCase();
  if (
    search &&
    ![
      candidate.fullName,
      candidate.email,
      ...Object.values(candidate.answers).map(displayAnswer),
    ].some((value) => value.toLowerCase().includes(search))
  )
    return false;
  const expected = filters.answerValue.trim().toLowerCase();
  if (filters.answerField && expected) {
    const value = candidate.answers[filters.answerField];
    if (value === undefined || value === null) return false;
    if (typeof value === "boolean")
      return value
        ? ["true", "yes"].includes(expected)
        : ["false", "no"].includes(expected);
    if (typeof value === "number") return Number(expected) === value;
    return value.toLowerCase().includes(expected);
  }
  return true;
}

export function safeResumeUrl(value: string): string | null {
  try {
    const url = new URL(value);
    return ["http:", "https:"].includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}
