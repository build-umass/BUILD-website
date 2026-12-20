import type { GetServerSideProps } from "next";
import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useState, type FormEvent } from "react";
import {
  addCalendarDays,
  formatInterviewDateTime,
} from "../../../lib/interview/time";
import { interviewsEnabled } from "../../../server/interview/feature";
import { ROLE_LABELS } from "../../../types/ats";
import {
  INTERVIEW_WRITE_HEADERS,
  type EvaluationResponse,
  type InterviewApiError,
  type RubricField,
} from "../../../types/interview";

interface Props {
  bookingId: string;
  weekStart: string | null;
}

const inputClass =
  "mt-1 block w-full max-w-md rounded-lg border border-gray-300 bg-white px-3 py-2 text-gray-950 focus:border-build-red-600 focus:outline-none focus:ring-2 focus:ring-build-red-600";
const buttonClass =
  "rounded-lg bg-build-red-600 px-5 py-2.5 font-semibold text-white hover:bg-build-red-700 disabled:opacity-50";

function AnswerInput({
  field,
  value,
  onChange,
  errors,
}: {
  field: RubricField;
  value: string;
  onChange: (value: string) => void;
  errors?: string[];
}) {
  const inputId = `answer-${field.id}`;
  const errorId = `${inputId}-error`;
  const inputProps = {
    id: inputId,
    value,
    onChange: (
      event: React.ChangeEvent<
        HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
      >,
    ) => onChange(event.target.value),
    className: inputClass,
    "aria-invalid": Boolean(errors),
    "aria-describedby": errors ? errorId : undefined,
  };
  let input;
  switch (field.kind) {
    case "points":
      input = (
        <input
          {...inputProps}
          type="number"
          step={1}
          min={field.min}
          max={field.max}
        />
      );
      break;
    case "boolean":
      input = (
        <select {...inputProps}>
          <option value="">Select an answer</option>
          <option value="yes">Yes</option>
          <option value="no">No</option>
        </select>
      );
      break;
    case "choice":
      input = (
        <select {...inputProps}>
          <option value="">Select an answer</option>
          {field.options.map((option) => (
            <option key={option.id} value={option.id}>
              {option.label}
            </option>
          ))}
        </select>
      );
      break;
    case "text":
      input = <textarea {...inputProps} rows={3} maxLength={20000} />;
      break;
  }
  return (
    <div>
      <label htmlFor={inputId} className="font-medium text-gray-900">
        {field.label}
        <span className="ml-2 text-sm font-normal text-gray-600">
          {field.kind === "points" ? `${field.min}–${field.max} points` : ""}
          {!field.required &&
            (field.kind === "points" ? " · Optional" : "Optional")}
        </span>
      </label>
      {input}
      {errors && (
        <p id={errorId} className="mt-1 text-sm text-red-700">
          {errors.join(" ")}
        </p>
      )}
    </div>
  );
}

function ScoringForm({ bookingId, weekStart }: Props) {
  const router = useRouter();
  const back = {
    pathname: "/interview",
    query: weekStart ? { tab: "schedule", weekStart } : { tab: "schedule" },
  };
  const endpoint = `/api/interview/bookings/${encodeURIComponent(bookingId)}/evaluation`;
  const [response, setResponse] = useState<EvaluationResponse | null>(null);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [notes, setNotes] = useState("");
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [loadError, setLoadError] = useState("");
  const [submitError, setSubmitError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const result = await fetch(endpoint, {
          signal: controller.signal,
          cache: "no-store",
        });
        const data = (await result.json()) as
          | EvaluationResponse
          | InterviewApiError;
        if (controller.signal.aborted) return;
        if ("error" in data) throw new Error(data.error);
        if (!result.ok) throw new Error("Could not load this interview.");
        setResponse(data);
      } catch (error) {
        if (!controller.signal.aborted)
          setLoadError(
            error instanceof Error
              ? error.message
              : "Could not load this interview.",
          );
      }
    }
    void load();
    return () => controller.abort();
  }, [endpoint, attempt]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (response?.status !== "IN_PROGRESS" || saving) return;
    setSaving(true);
    setErrors({});
    setSubmitError("");
    const submission: Record<string, string | number | boolean> = {};
    for (const { id, kind } of response.form.rubric.sections.flatMap(
      ({ fields }) => fields,
    )) {
      const value = Object.prototype.hasOwnProperty.call(answers, id)
        ? answers[id]
        : "";
      if (value === "") continue;
      submission[id] =
        kind === "boolean"
          ? value === "yes"
          : kind === "points"
            ? Number(value)
            : value;
    }
    try {
      const result = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...INTERVIEW_WRITE_HEADERS,
        },
        body: JSON.stringify({ answers: submission, interviewNotes: notes }),
      });
      const data = (await result.json()) as
        | EvaluationResponse
        | InterviewApiError;
      if ("error" in data) {
        setErrors(data.fields ?? {});
        setSubmitError(data.error);
        return;
      }
      if (!result.ok || data.status !== "COMPLETED")
        throw new Error("Could not submit this evaluation.");
      setResponse(data);
      void router.push(back).catch(() => undefined);
    } catch (error) {
      setSubmitError(
        error instanceof Error
          ? error.message
          : "Could not submit this evaluation.",
      );
    } finally {
      setSaving(false);
    }
  }

  const form = response?.status === "IN_PROGRESS" ? response.form : null;
  return (
    <main className="min-h-screen bg-gray-50 px-4 py-8 font-montserrat text-gray-950">
      <div className="mx-auto max-w-3xl space-y-6">
        <Link
          className="text-sm font-semibold text-build-red-700 underline"
          href={back}
        >
          Back to Schedule
        </Link>
        {loadError && (
          <div className="space-y-3" role="alert">
            <p>{loadError}</p>
            <button
              type="button"
              className={buttonClass}
              onClick={() => {
                setLoadError("");
                setAttempt((previous) => previous + 1);
              }}
            >
              Retry
            </button>
          </div>
        )}
        {!response && !loadError && <p role="status">Loading evaluation…</p>}
        {response?.status === "COMPLETED" && (
          <section className="space-y-2 rounded-xl border bg-white p-6">
            <h1 className="text-2xl font-bold">Evaluation submitted</h1>
            <p>
              {response.result.points} of {response.result.maxPoints} points
            </p>
            <p className="text-sm text-gray-600">
              Submitted {formatInterviewDateTime(response.result.submittedAt)}
            </p>
          </section>
        )}
        {form && (
          <>
            <header className="space-y-1">
              <p className="font-semibold text-build-red-700">
                {ROLE_LABELS[form.booking.role]} interview
              </p>
              <h1 className="text-3xl font-bold">
                {form.booking.candidateName}
              </h1>
              <p className="text-sm text-gray-700">
                {formatInterviewDateTime(form.booking.slot.startsAt)}
              </p>
            </header>
            <form onSubmit={submit} noValidate className="space-y-5">
              <fieldset
                disabled={saving}
                className="space-y-5 disabled:opacity-70"
              >
                <legend className="sr-only">Interview evaluation</legend>
                {form.rubric.sections.map((section) => (
                  <section
                    key={section.id}
                    className="space-y-4 rounded-xl border bg-white p-5 sm:p-6"
                    aria-labelledby={`section-${section.id}`}
                  >
                    <h2
                      id={`section-${section.id}`}
                      className="text-lg font-bold"
                    >
                      {section.label}
                    </h2>
                    {section.fields.map((field) => (
                      <AnswerInput
                        key={field.id}
                        field={field}
                        value={
                          Object.prototype.hasOwnProperty.call(
                            answers,
                            field.id,
                          )
                            ? answers[field.id]
                            : ""
                        }
                        onChange={(value) =>
                          setAnswers((previous) => ({
                            ...previous,
                            [field.id]: value,
                          }))
                        }
                        errors={
                          Object.prototype.hasOwnProperty.call(errors, field.id)
                            ? errors[field.id]
                            : undefined
                        }
                      />
                    ))}
                  </section>
                ))}
                <section className="space-y-2 rounded-xl border bg-white p-5 sm:p-6">
                  <label
                    htmlFor="interview-notes"
                    className="text-lg font-bold"
                  >
                    Interview notes
                  </label>
                  <p id="notes-hint" className="text-sm text-gray-700">
                    Optional. Notes are saved when you submit the evaluation.
                  </p>
                  <textarea
                    id="interview-notes"
                    aria-describedby={
                      errors.interviewNotes
                        ? "notes-hint notes-error"
                        : "notes-hint"
                    }
                    aria-invalid={Boolean(errors.interviewNotes)}
                    rows={6}
                    maxLength={20000}
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    className={`${inputClass} max-w-none`}
                  />
                  {errors.interviewNotes && (
                    <p id="notes-error" className="text-sm text-red-700">
                      {errors.interviewNotes.join(" ")}
                    </p>
                  )}
                </section>
              </fieldset>
              {submitError && (
                <p
                  role="alert"
                  className="rounded-lg bg-red-50 p-3 text-sm text-red-700"
                >
                  {submitError} {errors.answers?.join(" ")}
                </p>
              )}
              <button type="submit" disabled={saving} className={buttonClass}>
                {saving ? "Submitting…" : "Submit evaluation"}
              </button>
            </form>
          </>
        )}
      </div>
    </main>
  );
}

export default function ScorePage(props: Props) {
  return <ScoringForm key={props.bookingId} {...props} />;
}

export const getServerSideProps: GetServerSideProps<Props> = async ({
  params,
  query,
  res,
}) => {
  res.setHeader("Cache-Control", "no-store");
  if (
    !interviewsEnabled() ||
    typeof params?.id !== "string" ||
    !params.id.length ||
    params.id.length > 128
  )
    return { notFound: true };
  let weekStart = null;
  if (typeof query.weekStart === "string") {
    try {
      weekStart = addCalendarDays(query.weekStart, 0);
    } catch {
      /* An invalid return-link date falls back to Schedule’s current week. */
    }
  }
  return { props: { bookingId: params.id, weekStart } };
};
