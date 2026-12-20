import { useEffect, useState } from "react";
import { formatInterviewDateTime } from "../../../lib/interview/time";
import { ROLE_LABELS } from "../../../types/ats";
import type { CandidateTrackingRow, TrackingResponse } from "../../../types/interview";

const deliveryLabels: Record<CandidateTrackingRow["invitationStatus"], string> = {
  NOT_INVITED: "Awaiting invitation", PENDING: "Queued", SENDING: "Sending", SENT: "Accepted by provider",
  FAILED: "Delivery failed", UNCERTAIN: "Delivery needs review", SUPPRESSED: "Revoked", EXPIRED: "Expired",
};

async function fetchTracking(signal?: AbortSignal) {
  const response = await fetch("/api/admin/interview/tracking", { signal });
  if (!response.ok) throw new Error("Could not load submission tracking.");
  return await response.json() as TrackingResponse;
}

export default function TrackingSection() {
  const [tracking, setTracking] = useState<TrackingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetchTracking(controller.signal).then(setTracking).catch(() => {
      if (!controller.signal.aborted) setFailed(true);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, []);

  async function refresh() {
    setLoading(true);
    setFailed(false);
    try {
      setTracking(await fetchTracking());
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="space-y-5" aria-label="Availability tracking">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-semibold text-gray-900">Availability tracking</h3>
        <button type="button" onClick={refresh} disabled={loading} className="rounded border border-gray-400 px-3 py-1.5 text-sm">
          Refresh
        </button>
      </div>
      {loading && <p role="status">Loading submissions…</p>}
      {failed && <p role="alert" className="text-red-700">Could not load submission tracking.</p>}
      {tracking && !tracking.periodId && <p>Open an interview period to track submissions.</p>}
      {tracking?.periodId && (
        <>
          <dl className="flex flex-wrap gap-6">
            <div><dt>Applications missing availability</dt><dd className="font-semibold">{tracking.missingCandidateApplications}</dd></div>
            <div><dt>Distinct people missing availability</dt><dd className="font-semibold">{tracking.missingCandidatePeople}</dd></div>
            <div><dt>Interviewers missing availability</dt><dd className="font-semibold">{tracking.missingInterviewers}</dd></div>
          </dl>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="mb-2 text-left font-semibold">Applications in Interview</caption>
              <thead className="bg-gray-100">
                <tr><th scope="col" className="p-2">Name</th><th scope="col" className="p-2">Role</th><th scope="col" className="p-2">Invitation</th><th scope="col" className="p-2">Availability</th></tr>
              </thead>
              <tbody>
                {tracking.candidates.map((row) => (
                  <tr key={`${row.role}:${row.applicationId}`} className="border-b border-gray-200">
                    <td className="p-2">{row.fullName}</td><td className="p-2">{ROLE_LABELS[row.role]}</td>
                    <td className="p-2">{deliveryLabels[row.invitationStatus]}</td>
                    <td className="p-2">{row.submittedAt ? formatInterviewDateTime(row.submittedAt) : "Awaiting submission"}</td>
                  </tr>
                ))}
                {!tracking.candidates.length && <tr><td colSpan={4} className="p-2">No applications in Interview.</td></tr>}
              </tbody>
            </table>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <caption className="mb-2 text-left font-semibold">Rostered interviewers</caption>
              <thead className="bg-gray-100">
                <tr><th scope="col" className="p-2">Name</th><th scope="col" className="p-2">Roles</th><th scope="col" className="p-2">Availability</th></tr>
              </thead>
              <tbody>
                {tracking.interviewers.map((row) => (
                  <tr key={row.interviewerId} className="border-b border-gray-200">
                    <td className="p-2">{row.name}</td><td className="p-2">{row.permittedRoles.map((role) => ROLE_LABELS[role]).join(", ")}</td>
                    <td className="p-2">{row.submittedAt ? formatInterviewDateTime(row.submittedAt) : "Awaiting submission"}</td>
                  </tr>
                ))}
                {!tracking.interviewers.length && <tr><td colSpan={3} className="p-2">No interviewers rostered.</td></tr>}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
