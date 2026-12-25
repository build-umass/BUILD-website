import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { useEffect, useState, type FormEvent } from "react";
import { formatInterviewDateTime } from "../../../lib/interview/time";
import {
  INTERVIEW_WRITE_HEADERS,
  MAX_INTERVIEW_BUFFER_MINUTES,
  type InterviewApiError,
  type InterviewPeriodView,
  type PeriodResponse,
  type SavePeriodRequest,
} from "../../../types/interview";

const emptyDraft = {
  name: "",
  startDate: "",
  endDate: "",
  startTime: "09:00",
  endTime: "17:00",
  openDates: "",
  slotDurationMinutes: "30",
  softwareDeveloperSlotDurationMinutes: "30",
  bufferTimeMinutes: "0",
};
const fieldClass = "space-y-1 text-sm font-medium text-gray-800";

function draftFor(period: InterviewPeriodView | null) {
  if (!period) return emptyDraft;
  const {
    name,
    startDate,
    endDate,
    startTime,
    endTime,
    openDates,
    slotDurationMinutes,
  } = period;
  return {
    name,
    startDate,
    endDate,
    startTime,
    endTime,
    openDates: openDates.join("\n"),
    slotDurationMinutes: String(slotDurationMinutes),
    softwareDeveloperSlotDurationMinutes: String(
      period.softwareDeveloperSlotDurationMinutes,
    ),
    bufferTimeMinutes: String(period.bufferTimeMinutes),
  };
}

async function fetchPeriod(signal?: AbortSignal) {
  const res = await fetch("/api/admin/interview/period", { signal });
  if (!res.ok) throw new Error("Could not load the interview period.");
  return ((await res.json()) as PeriodResponse).period;
}

export default function PeriodSection() {
  const [period, setPeriod] = useState<InterviewPeriodView | null>(null);
  const [draft, setDraft] = useState(emptyDraft);
  const [loading, setLoading] = useState(true);
  const [ready, setReady] = useState(false);
  const [saving, setSaving] = useState(false);
  const [closing, setClosing] = useState(false);
  const [stale, setStale] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetchPeriod(controller.signal)
      .then((current) => {
        setPeriod(current);
        setDraft(draftFor(current));
        setReady(true);
      })
      .catch(() => {
        if (!controller.signal.aborted)
          setError("Could not load the interview period.");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, []);

  function edit(name: keyof typeof emptyDraft, value: string) {
    setDraft((previous) => ({ ...previous, [name]: value }));
  }

  async function refresh() {
    setLoading(true);
    setError("");
    setMessage("");
    try {
      const current = await fetchPeriod();
      setPeriod(current);
      setDraft(draftFor(current));
      setClosing(false);
      setStale(false);
      setReady(true);
    } catch {
      setError("Could not load the interview period.");
    } finally {
      setLoading(false);
    }
  }

  async function save(body: SavePeriodRequest) {
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const res = await fetch("/api/admin/interview/period", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...INTERVIEW_WRITE_HEADERS,
        },
        body: JSON.stringify(body),
      });
      const data = (await res.json()) as PeriodResponse | InterviewApiError;
      if ("error" in data) {
        setStale(res.status === 409 && data.code !== "BUFFER_CONFLICT");
        const details = Object.values(data.fields ?? {})
          .flat()
          .join(" ");
        throw new Error(details || data.error);
      }
      if (!res.ok) throw new Error("Could not save the interview period.");
      const current = data.period?.isOpen ? data.period : null;
      setPeriod(current);
      setDraft(draftFor(current));
      setClosing(false);
      setMessage(
        body.action === "close"
          ? "Interview period closed."
          : "Interview period saved.",
      );
    } catch (failure) {
      setError(
        failure instanceof Error
          ? failure.message
          : "Could not save the interview period.",
      );
    } finally {
      setSaving(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const config = {
      ...draft,
      slotDurationMinutes: Number(draft.slotDurationMinutes),
      softwareDeveloperSlotDurationMinutes: Number(
        draft.softwareDeveloperSlotDurationMinutes,
      ),
      bufferTimeMinutes: Number(draft.bufferTimeMinutes),
      openDates: draft.openDates.split(/[\s,]+/).filter(Boolean),
    };
    void save(
      period
        ? {
            action: "update",
            periodId: period.id,
            expectedRevision: period.inputRevision,
            ...config,
          }
        : { action: "create", ...config },
    );
  }

  const frozen = Boolean(period?.geometryFrozen);
  return (
    <section className="space-y-4" aria-label="Interview period">
      <h3 className="text-lg font-semibold text-foreground">Period</h3>
      {loading && <p role="status">Loading interview period…</p>}
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {message && (
        <p role="status" className="text-sm text-green-800">
          {message}
        </p>
      )}
      {(!ready || stale) && !loading && (
        <Button
          variant="outline"
          size="sm"
          type="button"
          className=""
          onClick={refresh}
        >
          Refresh period
        </Button>
      )}
      {ready && (
        <form onSubmit={submit} className="max-w-2xl space-y-4">
          <Label className={fieldClass}>
            Period name
            <Input
              value={draft.name}
              onChange={({ target }) => edit("name", target.value)}
              required
              maxLength={160}
            />
          </Label>
          <fieldset
            disabled={frozen || saving}
            className="grid grid-cols-1 gap-3 sm:grid-cols-2"
          >
            <legend className="mb-2 text-sm font-semibold text-foreground">
              Schedule grid · New York time
            </legend>
            <Label className={fieldClass}>
              First date
              <Input
                type="date"
                value={draft.startDate}
                onChange={({ target }) => edit("startDate", target.value)}
                required
              />
            </Label>
            <Label className={fieldClass}>
              Final date
              <Input
                type="date"
                value={draft.endDate}
                onChange={({ target }) => edit("endDate", target.value)}
                required
              />
            </Label>
            <Label className={fieldClass}>
              Daily start
              <Input
                type="time"
                value={draft.startTime}
                onChange={({ target }) => edit("startTime", target.value)}
                required
              />
            </Label>
            <Label className={fieldClass}>
              Daily end
              <Input
                type="time"
                value={draft.endTime}
                onChange={({ target }) => edit("endTime", target.value)}
                required
              />
            </Label>
            <Label className={fieldClass}>
              PM slot length in minutes
              <Input
                type="number"
                value={draft.slotDurationMinutes}
                min={1}
                max={1439}
                onChange={({ target }) =>
                  edit("slotDurationMinutes", target.value)
                }
                required
              />
            </Label>
            <Label className={fieldClass}>
              SD slot length in minutes
              <Input
                type="number"
                value={draft.softwareDeveloperSlotDurationMinutes}
                min={1}
                max={1439}
                onChange={({ target }) =>
                  edit("softwareDeveloperSlotDurationMinutes", target.value)
                }
                required
              />
            </Label>
            <Label className={`${fieldClass} sm:col-span-2`}>
              Open dates (one YYYY-MM-DD date per line)
              <Textarea
                value={draft.openDates}
                onChange={({ target }) => edit("openDates", target.value)}
                rows={4}
                required
              />
            </Label>
          </fieldset>
          <Label className={fieldClass}>
            Buffer time in minutes
            <Input
              type="number"
              value={draft.bufferTimeMinutes}
              min={0}
              max={MAX_INTERVIEW_BUFFER_MINUTES}
              step={1}
              onChange={({ target }) => edit("bufferTimeMinutes", target.value)}
              required
              disabled={saving}
            />
            <span className="mt-1 block text-sm font-normal text-muted-foreground">
              Minimum break between interviews for each interviewer and
              candidate. Use 0 to allow back-to-back interviews.
            </span>
          </Label>
          {frozen && (
            <p className="text-sm text-muted-foreground">
              The first invitation or availability submission locked the grid.
              Open a new period to change dates, times, or slot lengths.
            </p>
          )}
          {period && (
            <p className="text-sm text-muted-foreground">
              Candidate access expires{" "}
              {formatInterviewDateTime(period.candidateAccessEndsAt)}.
            </p>
          )}
          <div className="flex flex-wrap gap-3">
            <Button
              variant="default"
              size="sm"
              type="submit"
              disabled={saving || loading || stale}
            >
              {period ? "Save period" : "Open period"}
            </Button>
            {period && !closing && (
              <Button
                variant="outline"
                size="sm"
                type="button"
                onClick={() => setClosing(true)}
                disabled={saving || loading || stale}
              >
                Close period
              </Button>
            )}
          </div>
        </form>
      )}
      {closing && period && (
        <div className="max-w-2xl space-y-2 rounded border border-input p-4">
          <p>
            Close {period.name}? This stops new invitations and availability
            changes. Scheduled and in-progress interviews will be permanently
            removed. Completed evaluations remain in applicant history.
          </p>
          <div className="flex flex-wrap gap-3">
            <Button
              variant="default"
              size="sm"
              type="button"
              disabled={saving || stale}
              className=""
              onClick={() =>
                save({
                  action: "close",
                  periodId: period.id,
                  expectedRevision: period.inputRevision,
                  confirm: true,
                })
              }
            >
              Confirm closure
            </Button>
            <Button
              variant="outline"
              size="sm"
              type="button"
              disabled={saving}
              className=""
              onClick={() => setClosing(false)}
            >
              Cancel
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
