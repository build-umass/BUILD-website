import { useId, useState, type FormEvent } from "react";
import { formatInterviewTimeRange } from "../../lib/interview/time";
import { ROLE_LABELS } from "../../types/ats";
import { INTERVIEW_WRITE_HEADERS, type AvailabilityResponse, type InterviewApiError, type InterviewSlotView } from "../../types/interview";

interface Props {
  availability: AvailabilityResponse;
  onSaved: (availability: AvailabilityResponse) => void;
}

export default function AvailabilityPicker({ availability, onSaved }: Props) {
  // Switching periods or versions replaces the selections from the server.
  const versionKey = [availability.periodId, availability.gridVersion, availability.availabilityVersion, availability.slotIds.join(","), availability.requiredSlotIds.join(",")].join(":");
  return <AvailabilityForm key={versionKey} availability={availability} onSaved={onSaved} />;
}

function AvailabilityForm({ availability, onSaved }: Props) {
  const headingId = useId();
  const [selected, setSelected] = useState(() => new Set([...availability.slotIds, ...availability.requiredSlotIds]));
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const [stale, setStale] = useState(false);
  const days = new Map<string, InterviewSlotView[]>();
  for (const slot of availability.slots) {
    const current = days.get(slot.date);
    if (current) current.push(slot);
    else days.set(slot.date, [slot]);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const now = Date.now();
    const slotIds = availability.slots
      .filter(({ id, startsAt }) => selected.has(id) && Date.parse(startsAt) > now)
      .map(({ id }) => id);
    if (!slotIds.length) {
      setFailure("Select at least one future time.");
      return;
    }
    setSaving(true);
    setFailure("");
    try {
      const res = await fetch("/api/interview/availability", {
        method: "PUT",
        headers: { "Content-Type": "application/json", ...INTERVIEW_WRITE_HEADERS },
        body: JSON.stringify({
          periodId: availability.periodId, gridVersion: availability.gridVersion,
          availabilityVersion: availability.availabilityVersion, slotIds,
        }),
      });
      const data = await res.json() as AvailabilityResponse | InterviewApiError;
      if (!res.ok && "error" in data) {
        setStale(res.status === 409);
        throw new Error(data.error);
      }
      if (!res.ok || "error" in data) throw new Error("Could not save availability.");
      onSaved(data);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Could not save availability.");
    } finally {
      setSaving(false);
    }
  }

  async function refresh() {
    setSaving(true);
    setFailure("");
    try {
      const res = await fetch("/api/interview/availability");
      if (!res.ok) throw new Error("Could not refresh availability.");
      const data = await res.json() as AvailabilityResponse;
      setSelected(new Set([...data.slotIds, ...data.requiredSlotIds]));
      setStale(false);
      onSaved(data);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Could not refresh availability.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="space-y-4" aria-labelledby={headingId}>
      <h2 id={headingId} className="text-lg font-semibold">Availability</h2>
      {Array.from(days, ([date, slots]) => (
        <fieldset key={date} className="rounded-lg border border-gray-200 p-3">
          <legend className="px-1 font-medium text-gray-800">{date}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {slots.map((slot) => {
              const required = availability.requiredSlotIds.includes(slot.id);
              const past = Date.parse(slot.startsAt) <= Date.now();
              return (
                <label key={slot.id} className="flex items-center gap-2 text-sm text-gray-800">
                  <input
                    type="checkbox" checked={selected.has(slot.id) || required}
                    disabled={saving || !availability.editable || required || past}
                    onChange={({ target }) => setSelected((previous) => {
                      const next = new Set(previous);
                      if (target.checked) next.add(slot.id);
                      else next.delete(slot.id);
                      return next;
                    })}
                  />
                  <span>
                    {slot.role && `${ROLE_LABELS[slot.role]} · `}
                    {formatInterviewTimeRange(slot.startsAt, slot.endsAt)}
                    {required && " · Booked"}{past && " · Past"}
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ))}
      {!days.size && <p>No interview times are available.</p>}
      {failure && <p role="alert" className="text-sm text-red-700">{failure}</p>}
      {stale ? (
        <button type="button" onClick={refresh} disabled={saving} className="rounded bg-gray-800 px-4 py-2 text-white">
          Refresh availability
        </button>
      ) : availability.editable && (
        <button type="submit" disabled={saving} className="rounded bg-build-red-600 px-4 py-2 font-medium text-white disabled:opacity-60">
          {saving ? "Saving…" : "Save availability"}
        </button>
      )}
    </form>
  );
}
