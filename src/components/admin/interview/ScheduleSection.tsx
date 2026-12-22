import { Alert, AlertDescription } from "@/components/ui/alert";
import { Label } from "@/components/ui/label";
import { AdminSelect } from "@/components/admin/AdminSelect";
import { Button } from "@/components/ui/button";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { formatInterviewDateTime } from "../../../lib/interview/time";
import { ROLE_LABELS } from "../../../types/ats";
import {
  INTERVIEW_WRITE_HEADERS,
  type AdminBookingView,
  type BookingResponse,
  type BookingPeriodsResponse,
  type BookingStatus,
  type BookingsResponse,
  type InterviewApiError,
  type PreviewRequest,
  type PreviewResponse,
  type PreviewView,
  type SaveBookingRequest,
  type UnscheduledReason,
} from "../../../types/interview";
import PreviewSchedule from "./PreviewSchedule";

const statusLabels: Record<BookingStatus, string> = {
  SCHEDULED: "Scheduled",
  IN_PROGRESS: "In progress",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
};
const reasonLabels: Record<UnscheduledReason, string> = {
  MISSING_AVAILABILITY: "Availability missing",
  NO_QUALIFIED_INTERVIEWER: "No interviewer covers this role",
  NO_SHARED_TIME: "No shared time with a qualified interviewer",
  PERSON_CONFLICT: "The candidate’s other interview uses the available time",
  OCCUPIED_SLOTS: "Shared times are already booked",
  COMPETITION: "Other applications use the available capacity",
  SEARCH_INCOMPLETE: "The search reached its limit",
};

class ScheduleRequestError extends Error {
  constructor(readonly data: Partial<InterviewApiError>) {
    super(data.error ?? "Could not load interview scheduling");
  }
}

async function jsonRequest<T>(
  url: string,
  signal?: AbortSignal,
  body?: unknown,
): Promise<T> {
  const response = await fetch(url, {
    signal,
    ...(body
      ? {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            ...INTERVIEW_WRITE_HEADERS,
          },
          body: JSON.stringify(body),
        }
      : {}),
  });
  const data = await response.json();
  if (!response.ok) throw new ScheduleRequestError(data);
  return data as T;
}

async function fetchSchedule(
  selectedId: string | undefined,
  signal?: AbortSignal,
) {
  const { periods } = await jsonRequest<BookingPeriodsResponse>(
    "/api/admin/interview/bookings?periods=1",
    signal,
  );
  const period = periods.find(({ id }) => id === selectedId) ?? periods[0];
  if (!period) return { periods, bookings: null };
  const query = new URLSearchParams({ periodId: period.id });
  const bookings = await jsonRequest<BookingsResponse>(
    `/api/admin/interview/bookings?${query}`,
    signal,
  );
  return { periods, bookings };
}

type ManualAction =
  | { kind: "assign" }
  | { kind: "move" | "cancel"; booking: AdminBookingView }
  | { kind: "reopen"; participationId: string; label: string };

function ManualBooking({
  data,
  action,
  busy,
  submit,
  close,
}: {
  data: BookingsResponse;
  action: ManualAction;
  busy: boolean;
  submit: (request: SaveBookingRequest) => void;
  close: () => void;
}) {
  const existing =
    action.kind === "move" || action.kind === "cancel" ? action.booking : null;
  const [participationId, setParticipation] = useState(
    existing?.participationId ?? "",
  );
  const [interviewerId, setInterviewer] = useState(
    existing?.interviewerId ?? "",
  );
  const [slotId, setSlot] = useState(existing?.slotId ?? "");
  const [confirmed, setConfirmed] = useState(false);
  const title = {
    assign: "Assign interview",
    move: "Move interview",
    cancel: "Cancel interview",
    reopen: "Reopen application",
  }[action.kind];
  const blocked = new Set(
    data.bookings
      .filter(({ status }) => status !== "CANCELLED")
      .map(({ participationId }) => participationId),
  );
  const assignable = data.candidates.filter(
    (entry) =>
      !entry.autoSchedulingBlocked && !blocked.has(entry.participationId),
  );
  const candidate = data.candidates.find(
    (entry) => entry.participationId === participationId,
  );
  const interviewers = data.interviewers.filter(
    (interviewer) =>
      candidate && interviewer.permittedRoles.includes(candidate.role),
  );
  const interviewer = interviewers.find(
    (entry) => entry.interviewerId === interviewerId,
  );
  const slots = data.slots.filter(
    ({ id, role }) =>
      (!role || candidate?.role === role) &&
      candidate?.slotIds.includes(id) &&
      interviewer?.slotIds.includes(id),
  );
  const validSelection = Boolean(
    candidate && interviewer && slots.some(({ id }) => id === slotId),
  );
  const selectAssignment = action.kind === "assign" || action.kind === "move";

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!confirmed) return;
    if (action.kind === "reopen") {
      submit({
        action: "reopen",
        periodId: data.periodId,
        expectedRevision: data.inputRevision,
        participationId: action.participationId,
        confirm: true,
      });
    } else if (action.kind === "cancel") {
      submit({
        action: "cancel",
        bookingId: action.booking.id,
        expectedVersion: action.booking.version,
        confirm: true,
      });
    } else if (action.kind === "move" && validSelection) {
      submit({
        action: "move",
        bookingId: action.booking.id,
        expectedVersion: action.booking.version,
        interviewerId,
        slotId,
        confirm: true,
      });
    } else if (action.kind === "assign" && validSelection) {
      submit({
        action: "assign",
        periodId: data.periodId,
        expectedRevision: data.inputRevision,
        participationId,
        interviewerId,
        slotId,
        confirm: true,
      });
    }
  }

  return (
    <form
      onSubmit={onSubmit}
      className="space-y-4 rounded border border-input bg-muted/40 p-4"
      aria-label={title}
    >
      <h4 className="font-semibold">{title}</h4>
      {existing && (
        <p className="text-sm">
          {existing.candidateName} · {ROLE_LABELS[existing.role]} ·{" "}
          {formatInterviewDateTime(existing.slot.startsAt)}
        </p>
      )}
      {action.kind === "reopen" && (
        <p className="text-sm">
          {action.label} can be considered for a new interview.
        </p>
      )}
      {selectAssignment && (
        <div className="grid gap-3 md:grid-cols-3">
          {action.kind === "assign" && (
            <Label className="space-y-1 text-sm font-medium">
              Application
              <AdminSelect
                value={participationId}
                required
                onChange={({ target }) => {
                  setParticipation(target.value);
                  setInterviewer("");
                  setSlot("");
                  setConfirmed(false);
                }}
              >
                <option value="">Choose an application</option>
                {assignable.map((entry) => (
                  <option
                    key={entry.participationId}
                    value={entry.participationId}
                  >
                    {entry.candidateName} · {ROLE_LABELS[entry.role]}
                  </option>
                ))}
              </AdminSelect>
            </Label>
          )}
          <Label className="space-y-1 text-sm font-medium">
            Interviewer
            <AdminSelect
              value={interviewerId}
              required
              disabled={!candidate}
              onChange={({ target }) => {
                setInterviewer(target.value);
                setSlot("");
                setConfirmed(false);
              }}
            >
              <option value="">Choose an interviewer</option>
              {interviewers.map((entry) => (
                <option key={entry.interviewerId} value={entry.interviewerId}>
                  {entry.interviewerName}
                </option>
              ))}
            </AdminSelect>
          </Label>
          <Label className="space-y-1 text-sm font-medium">
            Shared time in New York
            <AdminSelect
              value={slotId}
              required
              disabled={!interviewer}
              onChange={({ target }) => {
                setSlot(target.value);
                setConfirmed(false);
              }}
            >
              <option value="">
                {interviewer && !slots.length
                  ? "No future shared times"
                  : "Choose a time"}
              </option>
              {slots.map((slot) => (
                <option key={slot.id} value={slot.id}>
                  {formatInterviewDateTime(slot.startsAt)}
                </option>
              ))}
            </AdminSelect>
          </Label>
        </div>
      )}
      <Label className="flex items-center gap-2 text-sm font-medium">
        <input
          type="checkbox"
          checked={confirmed}
          onChange={({ target }) => setConfirmed(target.checked)}
        />
        Confirm this change
      </Label>
      <div className="flex flex-wrap gap-2">
        <Button
          variant="default"
          size="sm"
          type="submit"
          disabled={busy || !confirmed || (selectAssignment && !validSelection)}
        >
          {title}
        </Button>
        <Button
          variant="outline"
          size="sm"
          type="button"
          disabled={busy}
          onClick={close}
        >
          Go back
        </Button>
      </div>
    </form>
  );
}

function PreviewDetails({
  preview,
  stale,
  busy,
  act,
}: {
  preview: PreviewView;
  stale: boolean;
  busy: boolean;
  act: (request: PreviewRequest) => void;
}) {
  return (
    <section
      className="space-y-3 rounded border border-input p-4"
      aria-label="Draft interview schedule"
    >
      <h4 className="font-semibold">Draft interview schedule</h4>
      <p className="text-sm">
        {preview.scheduledCount} scheduled applications ·{" "}
        {preview.unscheduledCount} unscheduled applications ·{" "}
        {preview.distinctPeople} people
      </p>
      {stale && (
        <p className="text-sm font-medium text-destructive">
          Scheduling inputs changed. Create a fresh preview before publishing.
        </p>
      )}
      {!preview.complete && (
        <p className="text-sm font-medium text-destructive">
          The search could not verify an optimal schedule. This draft cannot be
          published.
        </p>
      )}
      {preview.calendar && (
        <PreviewSchedule key={preview.id} calendar={preview.calendar} />
      )}
      {!preview.calendar && preview.assignments.length > 0 && (
        <ul className="divide-y text-sm">
          {preview.assignments.map((assignment) => (
            <li key={assignment.participationId} className="py-2">
              <strong>
                {assignment.candidateName} · {ROLE_LABELS[assignment.role]}
              </strong>
              <p>
                {assignment.interviewerName} ·{" "}
                {formatInterviewDateTime(assignment.slot.startsAt)}
              </p>
            </li>
          ))}
        </ul>
      )}
      {preview.unscheduled.length > 0 && (
        <>
          <h5 className="text-sm font-semibold">Unscheduled applications</h5>
          <ul className="space-y-1 text-sm">
            {preview.unscheduled.map((entry) => (
              <li key={entry.participationId}>
                {entry.candidateName} · {ROLE_LABELS[entry.role]} ·{" "}
                {reasonLabels[entry.reason]}
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          variant="default"
          size="sm"
          type="button"
          disabled={busy || stale || !preview.complete}
          onClick={() =>
            act({
              action: "publish",
              previewId: preview.id,
              inputRevision: preview.inputRevision,
            })
          }
        >
          Publish this preview
        </Button>
        <Button
          variant="outline"
          size="sm"
          type="button"
          disabled={busy}
          onClick={() => act({ action: "discard", previewId: preview.id })}
        >
          Discard preview
        </Button>
      </div>
    </section>
  );
}

export default function ScheduleSection() {
  const [schedule, setSchedule] = useState<{
    periods: BookingPeriodsResponse["periods"];
    bookings: BookingsResponse | null;
  }>({ periods: [], bookings: null });
  const { periods, bookings: data } = schedule;
  const openPeriod = Boolean(
    periods.find(({ id }) => id === data?.periodId)?.isOpen,
  );
  const selectedPeriod = useRef<string | undefined>(undefined);
  const [preview, setPreview] = useState<PreviewView | null>(null);
  const [manual, setManual] = useState<ManualAction | null>(null);
  const [missing, setMissing] =
    useState<InterviewApiError["missingAvailability"]>(undefined);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const latestRequest = useRef(0);
  const load = useCallback((signal?: AbortSignal) => {
    const request = ++latestRequest.current;
    const isCurrent = () =>
      !signal?.aborted && request === latestRequest.current;
    return fetchSchedule(selectedPeriod.current, signal)
      .then((result) => {
        if (isCurrent()) setSchedule(result);
      })
      .catch((failure: unknown) => {
        if (isCurrent())
          setError(
            failure instanceof Error
              ? failure.message
              : "Could not load the schedule",
          );
      })
      .finally(() => {
        if (isCurrent()) setLoading(false);
      });
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    const refresh = () => {
      if (document.visibilityState === "visible") void load(controller.signal);
    };
    window.addEventListener("focus", refresh);
    const interval = window.setInterval(refresh, 60_000);
    return () => {
      controller.abort();
      window.removeEventListener("focus", refresh);
      window.clearInterval(interval);
    };
  }, [load]);

  function choosePeriod(periodId: string) {
    selectedPeriod.current = periodId;
    setPreview(null);
    setMissing(undefined);
    setManual(null);
    setError("");
    setMessage("");
    setLoading(true);
    void load();
  }

  async function actOnPreview(request: PreviewRequest) {
    setBusy(true);
    setMessage("");
    setError("");
    setMissing(undefined);
    try {
      const response = await jsonRequest<PreviewResponse>(
        "/api/admin/interview/previews",
        undefined,
        request,
      );
      if ("result" in response) {
        setPreview(null);
        setMessage(
          `Published ${response.result.bookings.length} interview bookings.`,
        );
        await load();
      } else {
        setPreview(
          response.preview.status === "DRAFT" ? response.preview : null,
        );
        if (response.preview.status === "DISCARDED")
          setMessage("Preview discarded.");
      }
    } catch (failure) {
      if (
        failure instanceof ScheduleRequestError &&
        failure.data.code === "MISSING_AVAILABILITY" &&
        failure.data.missingAvailability
      ) {
        setMissing(failure.data.missingAvailability);
      } else {
        setError(
          failure instanceof Error
            ? failure.message
            : "Could not manage the preview",
        );
        await load();
      }
    } finally {
      setBusy(false);
    }
  }

  async function save(request: SaveBookingRequest) {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      await jsonRequest<BookingResponse>(
        "/api/admin/interview/bookings",
        undefined,
        request,
      );
      setManual(null);
      setMessage(
        request.action === "reopen"
          ? "Application reopened."
          : "Booking saved.",
      );
      await load();
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not change the booking",
      );
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className="space-y-4"
      aria-label="Interview scheduling"
      aria-busy={loading || busy}
    >
      <h3 className="text-lg font-semibold">Schedule</h3>
      {periods.length > 0 && (
        <Label className="block max-w-md space-y-1 text-sm font-medium">
          Interview period
          <AdminSelect
            value={data?.periodId ?? ""}
            disabled={busy || loading}
            onChange={({ target }) => choosePeriod(target.value)}
          >
            {periods.map((period) => (
              <option key={period.id} value={period.id}>
                {period.name}
                {period.isOpen ? "" : " (closed)"}
              </option>
            ))}
          </AdminSelect>
        </Label>
      )}
      {loading && <p role="status">Loading interview scheduling…</p>}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {message && (
        <p role="status" className="text-sm">
          {message}
        </p>
      )}
      {!loading && !data && (
        <div className="space-y-2">
          {!error && (
            <p className="text-sm text-foreground">
              Open an interview period before scheduling.
            </p>
          )}
          <Button
            variant="outline"
            size="sm"
            type="button"
            onClick={() => {
              setError("");
              void load();
            }}
          >
            Refresh
          </Button>
        </div>
      )}
      {data && !loading && (
        <>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="default"
              size="sm"
              type="button"
              disabled={
                busy ||
                loading ||
                !openPeriod ||
                Boolean(preview) ||
                Boolean(missing)
              }
              onClick={() =>
                actOnPreview({
                  action: "create",
                  periodId: data.periodId,
                  continueWithMissing: false,
                })
              }
            >
              Create preview
            </Button>
            <Button
              variant="outline"
              size="sm"
              type="button"
              disabled={busy || loading || !openPeriod}
              onClick={() => setManual({ kind: "assign" })}
            >
              Assign interview
            </Button>
            <Button
              variant="outline"
              size="sm"
              type="button"
              disabled={busy}
              onClick={() => {
                setError("");
                void load();
              }}
            >
              Refresh
            </Button>
          </div>
          {missing && openPeriod && (
            <div className="space-y-2 rounded border border-amber-300 bg-amber-50 p-4">
              <p role="alert" className="text-sm">
                {missing.candidateApplications} candidate applications and{" "}
                {missing.interviewers} interviewers are missing availability.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  variant="default"
                  size="sm"
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    actOnPreview({
                      action: "create",
                      periodId: data.periodId,
                      continueWithMissing: true,
                    })
                  }
                >
                  Continue
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  onClick={() => setMissing(undefined)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
          {preview && (
            <PreviewDetails
              preview={preview}
              stale={
                !openPeriod ||
                preview.periodId !== data.periodId ||
                preview.inputRevision !== data.inputRevision
              }
              busy={busy}
              act={actOnPreview}
            />
          )}
          {manual &&
            (openPeriod ||
              manual.kind === "move" ||
              manual.kind === "cancel") && (
              <ManualBooking
                key={
                  manual.kind === "move" || manual.kind === "cancel"
                    ? `${manual.kind}:${manual.booking.id}:${manual.booking.version}`
                    : manual.kind === "reopen"
                      ? `reopen:${manual.participationId}`
                      : manual.kind
                }
                data={data}
                action={manual}
                busy={busy}
                submit={save}
                close={() => setManual(null)}
              />
            )}
          <h4 className="font-semibold">Published bookings</h4>
          {data.bookings.length === 0 && (
            <p className="text-sm text-foreground">
              No interviews have been published.
            </p>
          )}
          <ul className="divide-y">
            {data.bookings.map((booking) => (
              <li
                key={booking.id}
                className="flex flex-wrap items-start justify-between gap-3 py-3 text-sm"
              >
                <div>
                  <strong>
                    {booking.candidateName} · {ROLE_LABELS[booking.role]}
                  </strong>
                  <p>
                    {statusLabels[booking.status]} ·{" "}
                    {formatInterviewDateTime(booking.slot.startsAt)} ·{" "}
                    {booking.interviewerName}
                  </p>
                </div>
                {booking.status === "SCHEDULED" && (
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      disabled={busy}
                      onClick={() => setManual({ kind: "move", booking })}
                    >
                      Move or reassign
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      type="button"
                      disabled={busy}
                      onClick={() => setManual({ kind: "cancel", booking })}
                    >
                      Cancel booking
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          {openPeriod &&
            data.candidates.some(
              ({ autoSchedulingBlocked }) => autoSchedulingBlocked,
            ) && (
              <section
                className="space-y-2"
                aria-label="Reopen cancelled applications"
              >
                <h4 className="font-semibold">Reopen cancelled applications</h4>
                {data.candidates
                  .filter(({ autoSchedulingBlocked }) => autoSchedulingBlocked)
                  .map((entry) => {
                    const label = `${entry.candidateName} · ${ROLE_LABELS[entry.role]}`;
                    return (
                      <div
                        key={entry.participationId}
                        className="flex flex-wrap items-center gap-3 text-sm"
                      >
                        <span>{label}</span>
                        <Button
                          variant="outline"
                          size="sm"
                          type="button"
                          disabled={busy}
                          onClick={() =>
                            setManual({
                              kind: "reopen",
                              participationId: entry.participationId,
                              label,
                            })
                          }
                        >
                          Reopen
                        </Button>
                      </div>
                    );
                  })}
              </section>
            )}
        </>
      )}
    </section>
  );
}
