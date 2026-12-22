import { useEffect, useState, type FormEvent } from "react";
import { formatInterviewDateTime } from "../../../lib/interview/time";
import {
  INTERVIEW_WRITE_HEADERS, MAX_INTERVIEW_BUFFER_MINUTES, type InterviewApiError, type InterviewPeriodView,
  type PeriodResponse, type SavePeriodRequest,
} from "../../../types/interview";

const emptyDraft = {
  name: "", startDate: "", endDate: "", startTime: "09:00", endTime: "17:00",
  openDates: "", slotDurationMinutes: "30", softwareDeveloperSlotDurationMinutes: "30", bufferTimeMinutes: "0",
};
const inputClass = "block w-full rounded border border-gray-300 px-3 py-2 text-sm disabled:bg-gray-100";
const fieldClass = "space-y-1 text-sm font-medium text-gray-800";

function draftFor(period: InterviewPeriodView | null) {
  if (!period) return emptyDraft;
  const { name, startDate, endDate, startTime, endTime, openDates, slotDurationMinutes } = period;
  return {
    name, startDate, endDate, startTime, endTime, openDates: openDates.join("\n"),
    slotDurationMinutes: String(slotDurationMinutes),
    softwareDeveloperSlotDurationMinutes: String(period.softwareDeveloperSlotDurationMinutes),
    bufferTimeMinutes: String(period.bufferTimeMinutes),
  };
}

async function fetchPeriod(signal?: AbortSignal) {
  const res = await fetch("/api/admin/interview/period", { signal });
  if (!res.ok) throw new Error("Could not load the interview period.");
  return (await res.json() as PeriodResponse).period;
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
    fetchPeriod(controller.signal).then((current) => {
      setPeriod(current);
      setDraft(draftFor(current));
      setReady(true);
    }).catch(() => {
      if (!controller.signal.aborted) setError("Could not load the interview period.");
    }).finally(() => {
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
        headers: { "Content-Type": "application/json", ...INTERVIEW_WRITE_HEADERS },
        body: JSON.stringify(body),
      });
      const data = await res.json() as PeriodResponse | InterviewApiError;
      if ("error" in data) {
        setStale(res.status === 409 && data.code !== "BUFFER_CONFLICT");
        const details = Object.values(data.fields ?? {}).flat().join(" ");
        throw new Error(details || data.error);
      }
      if (!res.ok) throw new Error("Could not save the interview period.");
      const current = data.period?.isOpen ? data.period : null;
      setPeriod(current);
      setDraft(draftFor(current));
      setClosing(false);
      setMessage(body.action === "close" ? "Interview period closed." : "Interview period saved.");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save the interview period.");
    } finally {
      setSaving(false);
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const config = {
      ...draft,
      slotDurationMinutes: Number(draft.slotDurationMinutes),
      softwareDeveloperSlotDurationMinutes: Number(draft.softwareDeveloperSlotDurationMinutes),
      bufferTimeMinutes: Number(draft.bufferTimeMinutes),
      openDates: draft.openDates.split(/[\s,]+/).filter(Boolean),
    };
    void save(period ? { action: "update", periodId: period.id, expectedRevision: period.inputRevision, ...config }
      : { action: "create", ...config });
  }

  const frozen = Boolean(period?.geometryFrozen);
  return (
    <section className="space-y-4" aria-label="Interview period">
      <h3 className="text-lg font-semibold text-gray-900">Period</h3>
      {loading && <p role="status">Loading interview period…</p>}
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {message && <p role="status" className="text-sm text-green-800">{message}</p>}
      {(!ready || stale) && !loading && (
        <button type="button" className="rounded border border-gray-400 px-3 py-2" onClick={refresh}>
          Refresh period
        </button>
      )}
      {ready && (
        <form onSubmit={submit} className="max-w-2xl space-y-4">
          <label className={fieldClass}>
            Period name
            <input value={draft.name} onChange={({ target }) => edit("name", target.value)} required maxLength={160} className={inputClass} />
          </label>
          <fieldset disabled={frozen || saving} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <legend className="mb-2 text-sm font-semibold text-gray-900">Schedule grid · New York time</legend>
            <label className={fieldClass}>
              First date
              <input type="date" value={draft.startDate} onChange={({ target }) => edit("startDate", target.value)} required className={inputClass} />
            </label>
            <label className={fieldClass}>
              Final date
              <input type="date" value={draft.endDate} onChange={({ target }) => edit("endDate", target.value)} required className={inputClass} />
            </label>
            <label className={fieldClass}>
              Daily start
              <input type="time" value={draft.startTime} onChange={({ target }) => edit("startTime", target.value)} required className={inputClass} />
            </label>
            <label className={fieldClass}>
              Daily end
              <input type="time" value={draft.endTime} onChange={({ target }) => edit("endTime", target.value)} required className={inputClass} />
            </label>
            <label className={fieldClass}>
              PM slot length in minutes
              <input type="number" value={draft.slotDurationMinutes} min={1} max={1439} onChange={({ target }) => edit("slotDurationMinutes", target.value)} required className={inputClass} />
            </label>
            <label className={fieldClass}>
              SD slot length in minutes
              <input type="number" value={draft.softwareDeveloperSlotDurationMinutes} min={1} max={1439} onChange={({ target }) => edit("softwareDeveloperSlotDurationMinutes", target.value)} required className={inputClass} />
            </label>
            <label className={`${fieldClass} sm:col-span-2`}>
              Open dates (one YYYY-MM-DD date per line)
              <textarea value={draft.openDates} onChange={({ target }) => edit("openDates", target.value)} rows={4} required className={inputClass} />
            </label>
          </fieldset>
          <label className={fieldClass}>
            Buffer time in minutes
            <input type="number" value={draft.bufferTimeMinutes} min={0} max={MAX_INTERVIEW_BUFFER_MINUTES} step={1} onChange={({ target }) => edit("bufferTimeMinutes", target.value)} required disabled={saving} className={inputClass} />
            <span className="mt-1 block text-sm font-normal text-gray-600">
              Minimum break between interviews for each interviewer and candidate. Use 0 to allow back-to-back interviews.
            </span>
          </label>
          {frozen && <p className="text-sm text-gray-600">The first invitation or availability submission locked the grid. Open a new period to change dates, times, or slot lengths.</p>}
          {period && <p className="text-sm text-gray-600">Candidate access expires {formatInterviewDateTime(period.candidateAccessEndsAt)}.</p>}
          <div className="flex flex-wrap gap-3">
            <button type="submit" disabled={saving || loading || stale} className="rounded bg-build-red-600 px-4 py-2 font-medium text-white disabled:opacity-60">
              {period ? "Save period" : "Open period"}
            </button>
            {period && !closing && (
              <button type="button" onClick={() => setClosing(true)} disabled={saving || loading || stale} className="rounded border border-gray-400 px-4 py-2">
                Close period
              </button>
            )}
          </div>
        </form>
      )}
      {closing && period && (
        <div className="max-w-2xl space-y-2 rounded border border-gray-300 p-4">
          <p>Close {period.name}? This stops new invitations and availability changes for this period. Existing interviews and their history are retained.</p>
          <div className="flex flex-wrap gap-3">
            <button type="button" disabled={saving || stale} className="rounded bg-build-red-600 px-4 py-2 text-white" onClick={() => save({
              action: "close", periodId: period.id, expectedRevision: period.inputRevision, confirm: true,
            })}>Confirm closure</button>
            <button type="button" disabled={saving} className="rounded border border-gray-400 px-4 py-2" onClick={() => setClosing(false)}>Cancel</button>
          </div>
        </div>
      )}
    </section>
  );
}
