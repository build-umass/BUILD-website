import Link from "next/link";
import { useRouter } from "next/router";
import { useEffect, useId, useRef, useState } from "react";
import {
  formatInterviewDateTime,
  newYorkWeekStart,
} from "../../lib/interview/time";
import { ROLE_LABELS } from "../../types/ats";
import type {
  EvaluationResponse,
  InterviewerAssignment,
  StartBookingRequest,
} from "../../types/interview";
import { scoringHref } from "./portal-calendar";
import { PortalRequestError, portalRequest } from "./portal-client";
import { portalAction, portalSecondary } from "./PortalSignIn";

interface Props {
  assignment: InterviewerAssignment | undefined;
  weekStart?: string;
  onClose: () => void;
  onSessionEnd: () => void;
  onRefresh: () => void;
}

export default function AssignmentDialog({
  assignment,
  weekStart,
  onClose,
  onSessionEnd,
  onRefresh,
}: Props) {
  const router = useRouter();
  const dialog = useRef<HTMLDialogElement>(null);
  const dismiss = useRef<HTMLButtonElement>(null);
  const heading = useId();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    const trigger = document.activeElement;
    element.showModal();
    dismiss.current?.focus();
    return () => {
      element.close();
      if (trigger instanceof HTMLElement && trigger.isConnected)
        trigger.focus();
    };
  }, []);

  const href =
    assignment &&
    scoringHref(
      assignment.id,
      weekStart ?? newYorkWeekStart(assignment.slot.startsAt),
    );

  async function start() {
    if (!assignment || !href) return;
    setError("");
    setSaving(true);
    try {
      const body: StartBookingRequest = {
        expectedVersion: assignment.version,
        confirm: true,
      };
      await portalRequest<EvaluationResponse>(
        `/api/interview/bookings/${encodeURIComponent(assignment.id)}/start`,
        {
          method: "POST",
          body,
        },
      );
      const navigated = await router.push(href);
      if (!navigated)
        throw new Error(
          "Could not open the score form. Refresh the assignment to resume.",
        );
    } catch (error) {
      if (error instanceof PortalRequestError && error.status === 401) {
        onSessionEnd();
        return;
      }
      setError(
        error instanceof Error
          ? error.message
          : "Could not start the interview.",
      );
      onRefresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        if (!saving) onClose();
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-md rounded-xl border border-gray-200 bg-white p-5 text-gray-900 shadow-xl backdrop:bg-gray-950/50 sm:p-6"
    >
      <h2 id={heading} className="font-montserrat text-xl font-bold">
        {assignment?.candidateName ?? "Interview unavailable"}
      </h2>
      {assignment ? (
        <div className="my-4 space-y-1 text-gray-800">
          <p className="font-semibold">{ROLE_LABELS[assignment.role]}</p>
          <p className="text-sm">
            {formatInterviewDateTime(assignment.slot.startsAt)}
          </p>
          {assignment.status === "CANCELLED" && (
            <p className="text-sm font-medium">This interview was cancelled.</p>
          )}
          {assignment.status === "COMPLETED" && (
            <p className="text-sm font-medium">Interview completed.</p>
          )}
        </div>
      ) : (
        <p className="my-4 text-sm text-gray-700">
          This interview is no longer on your schedule.
        </p>
      )}
      {error && (
        <p
          role="alert"
          className="my-3 rounded-md bg-build-red-50 p-3 text-sm text-build-red-800"
        >
          {error}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <button
          ref={dismiss}
          type="button"
          onClick={onClose}
          disabled={saving}
          className={portalSecondary}
        >
          {assignment?.status === "SCHEDULED" ? "Cancel" : "Close"}
        </button>
        {assignment?.status === "SCHEDULED" && (
          <button
            type="button"
            onClick={start}
            disabled={saving}
            className={portalAction}
          >
            {saving ? "Starting…" : "Start interview"}
          </button>
        )}
        {href && assignment?.status === "IN_PROGRESS" && (
          <Link href={href} className={portalAction}>
            Resume interview
          </Link>
        )}
        {href && assignment?.status === "COMPLETED" && (
          <Link href={href} className={portalSecondary}>
            View result
          </Link>
        )}
      </div>
    </dialog>
  );
}
