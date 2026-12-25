import { Alert, AlertDescription } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { useEffect, useState } from "react";
import { formatInterviewDateTime } from "../../../lib/interview/time";
import type { CandidateRole } from "../../../types/ats";
import {
  INTERVIEW_WRITE_HEADERS,
  type EligibilityResponse,
  type EligibilityStatusResponse,
  type EvaluationHistoryResponse,
  type InterviewApiError,
  type InterviewEvaluationHistory,
  type RubricField,
} from "../../../types/interview";

function displayEvaluationAnswer(
  field: RubricField,
  answers: InterviewEvaluationHistory["answers"],
) {
  if (!Object.prototype.hasOwnProperty.call(answers, field.id))
    return "Unanswered";
  const value = answers[field.id];
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (field.kind === "choice")
    return (
      field.options.find((option) => option.id === value)?.label ??
      String(value)
    );
  return String(value);
}

async function readJson<T>(
  endpoint: string,
  request?: RequestInit,
): Promise<T> {
  const response = await fetch(endpoint, { ...request, cache: "no-store" });
  if (!response.ok) {
    const payload = (await response.json()) as InterviewApiError;
    throw new Error(payload.error);
  }
  return response.json() as Promise<T>;
}

function EvaluationHistory({
  evaluations,
}: {
  evaluations: InterviewEvaluationHistory[];
}) {
  return evaluations.length ? (
    <div className="space-y-3">
      {evaluations.map((evaluation) => (
        <details
          className="rounded-lg border bg-card px-4 py-3"
          key={evaluation.bookingId}
        >
          <summary className="cursor-pointer font-semibold">
            {evaluation.points} of {evaluation.maxPoints} points ·{" "}
            {evaluation.periodName}
          </summary>
          <p className="mt-2 text-sm text-foreground">
            {evaluation.authorName} ·{" "}
            {formatInterviewDateTime(evaluation.submittedAt)}
          </p>
          {evaluation.rubric.sections.map((section) => (
            <div key={section.id} className="mt-4">
              <h5 className="font-semibold">{section.label}</h5>
              <dl className="space-y-2 text-sm">
                {section.fields.map((field) => (
                  <div key={field.id}>
                    <dt className="text-muted-foreground">{field.label}</dt>
                    <dd className="whitespace-pre-wrap break-words">
                      {displayEvaluationAnswer(field, evaluation.answers)}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
          <h5 className="mt-4 border-t pt-3 font-semibold">Interview notes</h5>
          <p className="whitespace-pre-wrap break-words text-sm">
            {evaluation.interviewNotes || "No interview notes."}
          </p>
        </details>
      ))}
    </div>
  ) : (
    <p className="text-sm text-foreground">
      No interview evaluations submitted.
    </p>
  );
}

export default function CandidateInterviewDetails({
  role,
  applicationId,
  disabled,
}: {
  role: CandidateRole;
  applicationId: string;
  disabled: boolean;
}) {
  const [history, setHistory] = useState<InterviewEvaluationHistory[] | null>(
    null,
  );
  const [eligibility, setEligibility] =
    useState<EligibilityStatusResponse | null>(null);
  const [error, setError] = useState("");
  const [eligibilityError, setEligibilityError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const query = new URLSearchParams({ role, applicationId }).toString();
  const endpoint = "/api/admin/interview/eligibility";

  useEffect(() => {
    const controller = new AbortController();
    const request = { signal: controller.signal };
    void readJson<EvaluationHistoryResponse>(
      `/api/admin/interview/evaluations?${query}`,
      request,
    )
      .then(({ evaluations }) => {
        if (!controller.signal.aborted) setHistory(evaluations);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError("Could not load the interview evaluations.");
      });
    void readJson<EligibilityStatusResponse>(`${endpoint}?${query}`, request)
      .then((current) => {
        if (!controller.signal.aborted) setEligibility(current);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setEligibilityError("Could not load junior eligibility.");
      });
    return () => controller.abort();
  }, [query, attempt]);

  async function update(juniorEligible: boolean) {
    if (
      !eligibility?.editable ||
      !eligibility.periodId ||
      eligibility.inputRevision === null ||
      saving
    )
      return;
    setSaving(true);
    setEligibilityError("");
    setNotice("");
    try {
      const result = await readJson<EligibilityResponse>(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...INTERVIEW_WRITE_HEADERS,
        },
        body: JSON.stringify({
          role,
          applicationId,
          periodId: eligibility.periodId,
          expectedRevision: eligibility.inputRevision,
          juniorEligible,
        }),
      });
      setEligibility({ ...eligibility, ...result });
      setNotice("Junior eligibility saved.");
    } catch (failure) {
      setEligibilityError(
        failure instanceof Error
          ? failure.message
          : "Could not save junior eligibility.",
      );
      setAttempt((previous) => previous + 1);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section
      aria-labelledby="candidate-interview-title"
      className="space-y-3 border-t pt-5"
    >
      <h3 id="candidate-interview-title" className="text-lg font-semibold">
        Interview evaluations
      </h3>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {!history && !error && (
        <p role="status" className="text-sm text-foreground">
          Loading evaluations…
        </p>
      )}
      {history && <EvaluationHistory evaluations={history} />}
      {eligibility?.periodId && (
        <div className="space-y-1 rounded-lg border bg-muted/40 px-4 py-3">
          <Label className="flex items-start gap-2 text-sm font-medium">
            <input
              type="checkbox"
              className="mt-0.5"
              checked={eligibility.juniorEligible}
              disabled={disabled || saving || !eligibility.editable}
              onChange={(event) => void update(event.currentTarget.checked)}
            />
            Eligible for junior interview questions
          </Label>
          {eligibility.editable && (
            <p className="text-sm text-foreground">
              Applies when this application’s interview starts.
            </p>
          )}
        </div>
      )}
      {notice && (
        <p role="status" className="text-sm text-foreground">
          {notice}
        </p>
      )}
      {eligibilityError && (
        <Alert variant="destructive">
          <AlertDescription>{eligibilityError}</AlertDescription>
        </Alert>
      )}
      {(error || eligibilityError) && (
        <Button
          variant="outline"
          size="sm"
          type="button"
          className="text-primary underline"
          onClick={() => {
            setError("");
            setEligibilityError("");
            setAttempt((previous) => previous + 1);
          }}
        >
          Refresh interview details
        </Button>
      )}
    </section>
  );
}
