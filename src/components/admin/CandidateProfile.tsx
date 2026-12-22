import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { AdminSelect } from "@/components/admin/AdminSelect";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import React, { useEffect, useRef, useState } from "react";
import {
  Candidate,
  CandidateUpdate,
  PIPELINE_STAGES,
  ROLE_LABELS,
  STAGE_LABELS,
  PipelineStage,
} from "../../types/ats";
import { answerLabel, displayAnswer, safeResumeUrl } from "./ats-filters";
import CandidateInterviewDetails from "./interview/CandidateInterviewDetails";

interface Props {
  candidate: Candidate;
  pending: boolean;
  interviewEnabled?: boolean;
  onClose: () => void;
  onUpdate: (
    candidate: Candidate,
    changes: CandidateUpdate,
  ) => Promise<boolean>;
}

export default function CandidateProfile({
  candidate,
  pending,
  interviewEnabled = false,
  onClose,
  onUpdate,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [notes, setNotes] = useState(candidate.internalNotes);
  const [reviewerScore, setReviewerScore] = useState(
    candidate.reviewerScore?.toString() ?? "",
  );
  const [technicalScore, setTechnicalScore] = useState(
    candidate.technicalScore?.toString() ?? "",
  );
  const [message, setMessage] = useState("");
  const resumeUrl = safeResumeUrl(candidate.resumeLink);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  async function changeProfile(changes: CandidateUpdate) {
    setMessage("");
    if (!(await onUpdate(candidate, changes)))
      setMessage("Changes could not be saved. Please try again.");
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setMessage("");
    const saved = await onUpdate(candidate, {
      internalNotes: notes,
      reviewerScore: reviewerScore === "" ? null : Number(reviewerScore),
      technicalScore: technicalScore === "" ? null : Number(technicalScore),
    });
    setMessage(
      saved
        ? "Review saved."
        : "Review could not be saved. Your edits are still here; please try again.",
    );
  }

  return (
    <dialog
      ref={dialog}
      onCancel={onClose}
      onClose={onClose}
      aria-labelledby="candidate-title"
      className="m-auto w-[calc(100%-2rem)] max-w-3xl max-h-[90vh] rounded-xl p-0 shadow-2xl backdrop:bg-black/50"
    >
      <div className="sticky top-0 z-10 flex items-start justify-between gap-4 border-b bg-card p-6">
        <div>
          <h2
            id="candidate-title"
            className="text-xl font-semibold text-foreground"
          >
            {candidate.fullName}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {ROLE_LABELS[candidate.role]} applicant
          </p>
        </div>
        <Button
          variant="ghost"
          size="sm"
          type="button"
          onClick={onClose}
          aria-label="Close candidate profile"
        >
          Close
        </Button>
      </div>
      <div className="space-y-6 p-6">
        <div className="flex flex-wrap items-center gap-4">
          <a
            className="break-all text-primary underline"
            href={`mailto:${candidate.email}`}
          >
            {candidate.email}
          </a>
          {resumeUrl ? (
            <a
              href={resumeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-primary underline"
            >
              Open resume ↗
            </a>
          ) : (
            <span className="text-sm text-muted-foreground">
              Resume URL is unavailable
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            type="button"
            disabled={pending}
            onClick={() => void changeProfile({ starred: !candidate.starred })}
            aria-pressed={candidate.starred}
          >
            {candidate.starred ? "★ Starred" : "☆ Star candidate"}
          </Button>
        </div>
        <Label className="block text-sm font-semibold">
          Pipeline stage
          <AdminSelect
            value={candidate.stage}
            disabled={pending}
            onChange={(e) =>
              void changeProfile({ stage: e.target.value as PipelineStage })
            }
            className="mt-1 block w-full"
          >
            {PIPELINE_STAGES.map((stage) => (
              <option key={stage} value={stage}>
                {STAGE_LABELS[stage]}
              </option>
            ))}
          </AdminSelect>
        </Label>
        <p className="text-xs text-muted-foreground">
          Applied {new Date(candidate.createdAt).toLocaleString()}
        </p>
        {message && (
          <p role="status" className="rounded-lg bg-muted p-3 text-sm">
            {message}
          </p>
        )}
        <section aria-labelledby="application-answers-title">
          <h3
            id="application-answers-title"
            className="mb-3 text-lg font-semibold"
          >
            Application answers
          </h3>
          <dl className="divide-y divide-border rounded-lg border px-4">
            {Object.entries(candidate.answers).map(([field, value]) => (
              <div key={field} className="py-3">
                <dt className="text-sm font-semibold text-muted-foreground">
                  {answerLabel(field)}
                </dt>
                <dd className="mt-1 whitespace-pre-wrap break-words text-sm text-foreground">
                  {displayAnswer(value)}
                </dd>
              </div>
            ))}
          </dl>
        </section>
        {interviewEnabled && (
          <CandidateInterviewDetails
            key={`${candidate.role}:${candidate.id}`}
            role={candidate.role}
            applicationId={candidate.id}
            disabled={pending}
          />
        )}
        <form onSubmit={save} className="border-t pt-6">
          <fieldset disabled={pending} className="space-y-4">
            <h3 className="text-lg font-semibold">Internal review</h3>
            <p className="text-sm text-muted-foreground">
              Scores use a 0–100 scale. Leave a score blank if it does not
              apply.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Label className="text-sm font-semibold">
                Reviewer score
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="any"
                  value={reviewerScore}
                  onChange={(e) => {
                    setReviewerScore(e.target.value);
                    setMessage("");
                  }}
                  className="mt-1 block w-full"
                />
              </Label>
              <Label className="text-sm font-semibold">
                Technical interview score
                <Input
                  type="number"
                  min="0"
                  max="100"
                  step="any"
                  value={technicalScore}
                  onChange={(e) => {
                    setTechnicalScore(e.target.value);
                    setMessage("");
                  }}
                  className="mt-1 block w-full"
                />
              </Label>
            </div>
            <Label className="block text-sm font-semibold">
              Internal notes
              <Textarea
                rows={5}
                maxLength={20000}
                value={notes}
                onChange={(e) => {
                  setNotes(e.target.value);
                  setMessage("");
                }}
                className="mt-1 block w-full font-normal"
              />
            </Label>

            <Button
              variant="default"
              size="sm"
              disabled={pending}
              type="submit"
            >
              {pending ? "Saving…" : "Save review"}
            </Button>
          </fieldset>
        </form>
      </div>
    </dialog>
  );
}
