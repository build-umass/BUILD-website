import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { useEffect, useState } from "react";
import { formatInterviewDateTime } from "../../../lib/interview/time";
import { ROLE_LABELS } from "../../../types/ats";
import type {
  CandidateTrackingRow,
  TrackingResponse,
} from "../../../types/interview";

const deliveryLabels: Record<CandidateTrackingRow["invitationStatus"], string> =
  {
    NOT_INVITED: "Awaiting invitation",
    PENDING: "Queued",
    SENDING: "Sending",
    SENT: "Accepted by provider",
    FAILED: "Delivery failed",
    UNCERTAIN: "Delivery needs review",
    SUPPRESSED: "Revoked",
    EXPIRED: "Expired",
  };

async function fetchTracking(signal?: AbortSignal) {
  const response = await fetch("/api/admin/interview/tracking", { signal });
  if (!response.ok) throw new Error("Could not load submission tracking.");
  return (await response.json()) as TrackingResponse;
}

export default function TrackingSection() {
  const [tracking, setTracking] = useState<TrackingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetchTracking(controller.signal)
      .then(setTracking)
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      })
      .finally(() => {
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
        <h3 className="text-lg font-semibold text-foreground">
          Availability tracking
        </h3>
        <Button
          variant="outline"
          size="sm"
          type="button"
          onClick={refresh}
          disabled={loading}
          className="py-1.5"
        >
          Refresh
        </Button>
      </div>
      {loading && <p role="status">Loading submissions…</p>}
      {failed && (
        <Alert variant="destructive">
          <AlertDescription>
            Could not load submission tracking.
          </AlertDescription>
        </Alert>
      )}
      {tracking && !tracking.periodId && (
        <p>Open an interview period to track submissions.</p>
      )}
      {tracking?.periodId && (
        <>
          <dl className="flex flex-wrap gap-6">
            <div>
              <dt>Applications missing availability</dt>
              <dd className="font-semibold">
                {tracking.missingCandidateApplications}
              </dd>
            </div>
            <div>
              <dt>Distinct people missing availability</dt>
              <dd className="font-semibold">
                {tracking.missingCandidatePeople}
              </dd>
            </div>
            <div>
              <dt>Interviewers missing availability</dt>
              <dd className="font-semibold">{tracking.missingInterviewers}</dd>
            </div>
          </dl>
          <div className="overflow-x-auto">
            <Table className="w-full text-left text-sm">
              <caption className="mb-2 text-left font-semibold">
                Applications in Interview
              </caption>
              <TableHeader className="bg-muted">
                <TableRow>
                  <TableHead scope="col" className="p-2">
                    Name
                  </TableHead>
                  <TableHead scope="col" className="p-2">
                    Role
                  </TableHead>
                  <TableHead scope="col" className="p-2">
                    Invitation
                  </TableHead>
                  <TableHead scope="col" className="p-2">
                    Availability
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tracking.candidates.map((row) => (
                  <TableRow
                    key={`${row.role}:${row.applicationId}`}
                    className="border-b border-border"
                  >
                    <TableCell className="p-2">{row.fullName}</TableCell>
                    <TableCell className="p-2">
                      {ROLE_LABELS[row.role]}
                    </TableCell>
                    <TableCell className="p-2">
                      {deliveryLabels[row.invitationStatus]}
                    </TableCell>
                    <TableCell className="p-2">
                      {row.submittedAt
                        ? formatInterviewDateTime(row.submittedAt)
                        : "Awaiting submission"}
                    </TableCell>
                  </TableRow>
                ))}
                {!tracking.candidates.length && (
                  <TableRow>
                    <TableCell colSpan={4} className="p-2">
                      No applications in Interview.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
          <div className="overflow-x-auto">
            <Table className="w-full text-left text-sm">
              <caption className="mb-2 text-left font-semibold">
                Rostered interviewers
              </caption>
              <TableHeader className="bg-muted">
                <TableRow>
                  <TableHead scope="col" className="p-2">
                    Name
                  </TableHead>
                  <TableHead scope="col" className="p-2">
                    Roles
                  </TableHead>
                  <TableHead scope="col" className="p-2">
                    Availability
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {tracking.interviewers.map((row) => (
                  <TableRow
                    key={row.interviewerId}
                    className="border-b border-border"
                  >
                    <TableCell className="p-2">{row.name}</TableCell>
                    <TableCell className="p-2">
                      {row.permittedRoles
                        .map((role) => ROLE_LABELS[role])
                        .join(", ")}
                    </TableCell>
                    <TableCell className="p-2">
                      {row.submittedAt
                        ? formatInterviewDateTime(row.submittedAt)
                        : "Awaiting submission"}
                    </TableCell>
                  </TableRow>
                ))}
                {!tracking.interviewers.length && (
                  <TableRow>
                    <TableCell colSpan={3} className="p-2">
                      No interviewers rostered.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </>
      )}
    </section>
  );
}
