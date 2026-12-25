import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useEffect, useState } from "react";
import { ROLE_LABELS } from "../../../types/ats";
import {
  INTERVIEW_WRITE_HEADERS,
  type DeliveryStatus,
  type InvitationDeliveryResponse,
  type InvitationDeliveryView,
} from "../../../types/interview";
import { formatInterviewDateTime } from "../../../lib/interview/time";

const endpoint = "/api/admin/ats/notifications";
const statusLabel: Record<DeliveryStatus, string> = {
  PENDING: "Queued",
  SENDING: "Sending",
  SENT: "Accepted by provider",
  FAILED: "Delivery failed",
  UNCERTAIN: "Needs review",
  SUPPRESSED: "Suppressed",
  EXPIRED: "Expired",
};
const button =
  "rounded-lg border border-gray-300 bg-card px-3 py-2 text-sm font-semibold hover:bg-gray-50 disabled:opacity-50";

export default function DeliverySection() {
  const [data, setData] = useState<InvitationDeliveryResponse | null>(null);
  const [revision, setRevision] = useState(0);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  function refresh() {
    setLoading(true);
    setError("");
    setRevision((count) => count + 1);
  }

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(endpoint, { signal: controller.signal });
        const payload = await response.json();
        if (!response.ok)
          throw new Error(
            payload.error || "Unable to load invitation deliveries",
          );
        setData(payload);
      } catch (cause) {
        if (!controller.signal.aborted)
          setError(
            cause instanceof Error
              ? cause.message
              : "Unable to load invitation deliveries",
          );
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void load();
    return () => controller.abort();
  }, [revision]);

  async function reissue({
    role,
    applicationId,
    fullName,
  }: InvitationDeliveryView) {
    if (!data?.periodId || sending) return;
    if (
      !window.confirm(
        `Issue a new ${ROLE_LABELS[role]} code for ${fullName}? Their earlier code and session will expire immediately.`,
      )
    )
      return;
    setSending(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...INTERVIEW_WRITE_HEADERS,
        },
        body: JSON.stringify({
          kind: "interview",
          action: "reissue",
          application: { role, applicationId },
          confirm: true,
          expectedPeriodId: data.periodId,
        }),
      });
      const payload = await response.json();
      if (!response.ok)
        throw new Error(payload.error || "Unable to reissue the invitation");
      setMessage(`New ${ROLE_LABELS[role]} invitation queued for ${fullName}.`);
      refresh();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Unable to reissue the invitation",
      );
    } finally {
      setSending(false);
    }
  }

  return (
    <section aria-labelledby="invitation-delivery-title" className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h3
          id="invitation-delivery-title"
          className="text-lg font-semibold text-foreground"
        >
          Invitation delivery
        </h3>
        <Button
          variant="outline"
          size="sm"
          type="button"
          disabled={loading || sending}
          onClick={refresh}
        >
          Refresh deliveries
        </Button>
      </div>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {message && (
        <p role="status" className="text-sm text-foreground">
          {message}
        </p>
      )}
      {loading && (
        <p role="status" className="text-sm text-muted-foreground">
          Loading deliveries…
        </p>
      )}
      {data &&
        (data.periodId ? (
          <>
            <p className="text-sm text-foreground">
              {data.periodName} · {data.eligibleByRole.product_manager} PM
              applications · {data.eligibleByRole.software_developer} SD
              applications · {data.distinctPeople} people
            </p>
            {!data.deliveries.length ? (
              <p className="text-sm text-muted-foreground">
                No invitations recorded for eligible applications.
              </p>
            ) : (
              <ul className="divide-y rounded-lg border border-border">
                {data.deliveries.map((entry) => (
                  <li
                    key={`${entry.role}:${entry.applicationId}`}
                    className="flex flex-wrap items-center justify-between gap-3 p-3"
                  >
                    <div>
                      <p className="font-semibold">
                        {entry.fullName} · {ROLE_LABELS[entry.role]}
                      </p>
                      <p className="text-sm text-foreground">
                        {statusLabel[entry.status]} ·{" "}
                        {formatInterviewDateTime(entry.updatedAt)}
                      </p>
                      {entry.status === "UNCERTAIN" && (
                        <p className="text-sm text-foreground">
                          Check Resend before issuing a new code.
                        </p>
                      )}
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      disabled={
                        loading || sending || entry.status === "SENDING"
                      }
                      onClick={() => void reissue(entry)}
                      aria-label={`Reissue ${ROLE_LABELS[entry.role]} code for ${entry.fullName}`}
                    >
                      Reissue code
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            No interview period is open.
          </p>
        ))}
    </section>
  );
}
