import { useState } from "react";
import { cn } from "@/lib/utils";
import { formatInterviewDateTime } from "../../lib/interview/time";
import { ROLE_LABELS } from "../../types/ats";
import type {
  AvailabilityResponse,
  InterviewMeResponse,
  PortalIdentity,
} from "../../types/interview";
import AvailabilityPicker from "./AvailabilityPicker";
import { PortalRequestError, usePortalResource } from "./portal-client";
import { portalSecondary } from "./PortalSignIn";

type SessionEnd = () => void;

export function PortalLoadError({
  error,
  refresh,
}: {
  error: Error;
  refresh: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-md border border-build-red-200 bg-build-red-50 p-3">
      <p role="alert" className="text-sm text-build-red-800">
        {error.message}
      </p>
      <button type="button" onClick={refresh} className={portalSecondary}>
        Retry
      </button>
    </div>
  );
}

export function PortalAvailability({
  onSessionEnd,
  onSaved,
  interviewer = false,
}: {
  onSessionEnd: SessionEnd;
  onSaved?: (data: AvailabilityResponse) => void;
  interviewer?: boolean;
}) {
  const resource = usePortalResource<AvailabilityResponse>(
    "/api/interview/availability",
    onSessionEnd,
    { poll: false },
  );
  const [saved, setSaved] = useState(false);

  if (
    resource.error instanceof PortalRequestError &&
    resource.error.status === 404 &&
    interviewer
  ) {
    return (
      <p className="text-sm text-gray-700">
        Availability is unavailable for your account in the current period.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {resource.error && (
        <PortalLoadError error={resource.error} refresh={resource.refresh} />
      )}
      {saved && interviewer && (
        <p role="status" className="text-sm text-green-800">
          Availability saved.
        </p>
      )}
      {resource.data ? (
        <AvailabilityPicker
          availability={resource.data}
          onSaved={(data) => {
            resource.replace(data);
            if (data.submittedAt) setSaved(true);
            onSaved?.(data);
          }}
        />
      ) : (
        !resource.error && (
          <p role="status" className="text-sm text-gray-600">
            Loading availability…
          </p>
        )
      )}
    </div>
  );
}

export default function PortalCandidate({
  identity,
  onSessionEnd,
}: {
  identity: Extract<PortalIdentity, { kind: "candidate" }>;
  onSessionEnd: SessionEnd;
}) {
  const resource = usePortalResource<InterviewMeResponse>(
    "/api/interview/me",
    onSessionEnd,
  );
  const [submitted, setSubmitted] = useState(false);
  const state =
    resource.data?.kind === "candidate" && resource.data.role === identity.role
      ? resource.data
      : null;
  const status =
    state?.status === "NEEDS_AVAILABILITY" && submitted
      ? "AWAITING_BOOKING"
      : state?.status;

  return (
    <section
      className={cn(
        "mx-auto min-w-0 space-y-5 rounded-xl border border-gray-200 bg-white p-5 sm:p-8",
        status === "NEEDS_AVAILABILITY" ? "max-w-5xl" : "max-w-2xl",
      )}
      aria-labelledby="application-label"
    >
      <h2 id="application-label" className="font-montserrat text-xl font-bold">
        {ROLE_LABELS[identity.role]} interview
      </h2>
      {resource.error && (
        <PortalLoadError error={resource.error} refresh={resource.refresh} />
      )}
      {resource.data && !state && (
        <PortalLoadError
          error={new Error("Your sign-in changed. Sign in again to continue.")}
          refresh={onSessionEnd}
        />
      )}
      {!resource.data && !resource.error && (
        <p role="status" className="text-sm text-gray-600">
          Loading interview status…
        </p>
      )}
      {status === "NEEDS_AVAILABILITY" && (
        <>
          <p className="text-gray-700">
            Choose the New York times you can attend.
          </p>
          <PortalAvailability
            onSessionEnd={onSessionEnd}
            onSaved={(data) => {
              if (!data.submittedAt) return;
              setSubmitted(true);
              void resource.refresh();
            }}
          />
        </>
      )}
      {status === "AWAITING_BOOKING" && (
        <p role="status" className="rounded-lg bg-gray-50 p-4 text-gray-800">
          You will receive an interview slot shortly.
        </p>
      )}
      {status === "CANCELLED" && (
        <p role="status" className="rounded-lg bg-gray-50 p-4 text-gray-800">
          Your interview was cancelled.
        </p>
      )}
      {state?.slot &&
        status !== "CANCELLED" &&
        status !== "NEEDS_AVAILABILITY" &&
        status !== "AWAITING_BOOKING" && (
          <div
            role="status"
            className="rounded-lg border border-gray-200 bg-gray-50 p-4"
          >
            <p className="text-sm font-semibold text-gray-700">
              {status === "COMPLETED"
                ? "Interview completed"
                : status === "IN_PROGRESS"
                  ? "Interview in progress"
                  : "Confirmed interview"}
            </p>
            <p className="mt-1 text-lg font-semibold text-gray-900">
              {formatInterviewDateTime(state.slot.startsAt)}
            </p>
          </div>
        )}
    </section>
  );
}
