import { useId, useMemo, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import {
  INTERVIEW_WRITE_HEADERS,
  type AvailabilityResponse,
  type InterviewApiError,
} from "../../types/interview";
import AvailabilityCalendar from "./AvailabilityCalendar";
import { availabilityWindows } from "./availability-calendar";

interface Props {
  availability: AvailabilityResponse;
  onSaved: (availability: AvailabilityResponse) => void;
}

export default function AvailabilityPicker({ availability, onSaved }: Props) {
  // Switching periods or versions replaces the selections from the server.
  const versionKey = [
    availability.periodId,
    availability.gridVersion,
    availability.availabilityVersion,
    availability.selectedCellIds.join(","),
    availability.requiredCellIds.join(","),
  ].join(":");
  return (
    <AvailabilityForm
      key={versionKey}
      availability={availability}
      onSaved={onSaved}
    />
  );
}

function AvailabilityForm({ availability, onSaved }: Props) {
  const headingId = useId();
  const [selected, setSelected] = useState(
    () => new Set(availability.selectedCellIds),
  );
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const [stale, setStale] = useState(false);
  const windows = useMemo(
    () => availabilityWindows(availability.cells),
    [availability.cells],
  );
  const dates = [...new Set(windows.map(({ date }) => date))].sort();
  const required = new Set(availability.requiredCellIds);
  const editable = availability.editable && !saving && !stale;

  function paint(ids: ReadonlySet<string>, add: boolean) {
    setSelected((previous) => {
      const next = new Set(previous);
      for (const id of ids) {
        if (add) next.add(id);
        else if (!required.has(id)) next.delete(id);
      }
      return next;
    });
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const now = Date.now();
    const cellIds = availability.cells
      .filter(({ id, endsAt }) => selected.has(id) && Date.parse(endsAt) > now)
      .map(({ id }) => id);
    if (!cellIds.length && !required.size) {
      setFailure("Select at least one available time.");
      return;
    }
    setSaving(true);
    setFailure("");
    try {
      const res = await fetch("/api/interview/availability", {
        method: "PUT",
        headers: {
          "Content-Type": "application/json",
          ...INTERVIEW_WRITE_HEADERS,
        },
        body: JSON.stringify({
          periodId: availability.periodId,
          gridVersion: availability.gridVersion,
          availabilityVersion: availability.availabilityVersion,
          cellIds,
        }),
      });
      const data = (await res.json()) as
        | AvailabilityResponse
        | InterviewApiError;
      if (!res.ok && "error" in data) {
        setStale(res.status === 409);
        throw new Error(data.error);
      }
      if (!res.ok || "error" in data)
        throw new Error("Could not save availability.");
      onSaved(data);
    } catch (error) {
      setFailure(
        error instanceof Error ? error.message : "Could not save availability.",
      );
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
      const data = (await res.json()) as AvailabilityResponse;
      setSelected(new Set(data.selectedCellIds));
      setStale(false);
      onSaved(data);
    } catch (error) {
      setFailure(
        error instanceof Error
          ? error.message
          : "Could not refresh availability.",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="flex min-w-0 flex-col gap-4"
      aria-labelledby={headingId}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={headingId} className="text-lg font-semibold">
          Availability
        </h2>
        {windows.length > 0 && (
          <p className="text-sm text-muted-foreground">New York time</p>
        )}
      </div>
      <AvailabilityCalendar
        dates={dates}
        windows={windows}
        selected={selected}
        required={required}
        editable={editable}
        onPaint={paint}
      />
      {editable && (
        <p className="text-sm text-muted-foreground">
          Select in 15-minute increments. Interviews are scheduled within the
          time you select.
        </p>
      )}
      {!availability.submittedAt && availability.selectedCellIds.length > 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          Your draft is saved. Select enough time for a full interview to submit
          it.
        </p>
      )}
      {failure && (
        <p role="alert" className="text-sm text-red-700">
          {failure}
        </p>
      )}
      {stale ? (
        <Button
          type="button"
          variant="outline"
          onClick={refresh}
          disabled={saving}
          className="self-start"
        >
          Refresh availability
        </Button>
      ) : (
        availability.editable && (
          <Button
            type="submit"
            disabled={saving}
            className="self-start bg-build-red-700 text-white hover:bg-build-red-800"
          >
            {saving ? "Saving…" : "Save availability"}
          </Button>
        )
      )}
    </form>
  );
}
