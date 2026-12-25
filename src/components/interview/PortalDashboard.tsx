import { useState } from "react";
import { formatInterviewDateTime } from "../../lib/interview/time";
import { ROLE_LABELS } from "../../types/ats";
import type {
  InterviewMeResponse,
  PortalIdentity,
} from "../../types/interview";
import AssignmentDialog from "./AssignmentDialog";
import { PortalAvailability, PortalLoadError } from "./PortalCandidate";
import { usePortalResource } from "./portal-client";
import { portalSecondary } from "./PortalSignIn";

export default function PortalDashboard({
  identity,
  onSessionEnd,
}: {
  identity: Extract<PortalIdentity, { kind: "interviewer" }>;
  onSessionEnd: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const resource = usePortalResource<InterviewMeResponse>(
    "/api/interview/me",
    onSessionEnd,
  );
  const dashboard =
    resource.data?.kind === "interviewer" ? resource.data : null;
  const next = dashboard?.nextAssignment;

  return (
    <section className="space-y-5" aria-labelledby="dashboard-title">
      <div>
        <h2 id="dashboard-title" className="font-montserrat text-xl font-bold">
          Dashboard
        </h2>
        <p className="mt-1 text-gray-700">Signed in as {identity.name}</p>
        <p className="mt-1 text-sm font-medium text-gray-700">
          Interview roles:{" "}
          {(dashboard?.permittedRoles ?? identity.permittedRoles)
            .map((role) => ROLE_LABELS[role])
            .join(", ")}
        </p>
      </div>
      {resource.error && (
        <PortalLoadError error={resource.error} refresh={resource.refresh} />
      )}
      {resource.data && !dashboard && (
        <PortalLoadError
          error={new Error("Your sign-in changed. Sign in again to continue.")}
          refresh={onSessionEnd}
        />
      )}
      {!resource.data && !resource.error && (
        <p role="status">Loading dashboard…</p>
      )}
      {dashboard && (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <h3 className="font-semibold">Interviews</h3>
            <dl className="mt-3 flex flex-wrap gap-6">
              <div>
                <dt className="text-sm text-gray-700">Scheduled</dt>
                <dd className="text-2xl font-bold">
                  {dashboard.remainingScheduled}
                </dd>
              </div>
              <div>
                <dt className="text-sm text-gray-700">In progress</dt>
                <dd className="text-2xl font-bold">{dashboard.inProgress}</dd>
              </div>
            </dl>
          </div>
          <div className="rounded-xl border border-gray-200 bg-white p-4">
            <h3 className="font-semibold">Next interview</h3>
            {next ? (
              <div className="mt-3 space-y-1">
                <p className="font-semibold">{next.candidateName}</p>
                <p className="text-sm text-gray-700">
                  {ROLE_LABELS[next.role]}
                </p>
                <p className="text-sm text-gray-700">
                  {formatInterviewDateTime(next.slot.startsAt)}
                </p>
                <button
                  type="button"
                  onClick={() => setSelected(next.id)}
                  className={`${portalSecondary} mt-2`}
                >
                  {next.status === "IN_PROGRESS"
                    ? "Resume interview"
                    : "View interview"}
                </button>
              </div>
            ) : (
              <p className="mt-2 text-sm text-gray-700">
                No upcoming interviews.
              </p>
            )}
          </div>
        </div>
      )}
      <div className="space-y-4 rounded-xl border border-gray-200 bg-white p-4">
        <button
          type="button"
          aria-expanded={editing}
          onClick={() => setEditing(!editing)}
          className={portalSecondary}
        >
          {editing ? "Close availability" : "Edit availability"}
        </button>
        {editing && (
          <PortalAvailability interviewer onSessionEnd={onSessionEnd} />
        )}
      </div>
      {selected && (
        <AssignmentDialog
          assignment={next?.id === selected ? next : undefined}
          onClose={() => setSelected(null)}
          onSessionEnd={onSessionEnd}
          onRefresh={resource.refresh}
        />
      )}
    </section>
  );
}
