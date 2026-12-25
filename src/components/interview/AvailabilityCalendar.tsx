import { useEffect, useId, useRef, useState, type PointerEvent } from "react";
import { Check, LockKeyhole } from "lucide-react";
import { cn } from "@/lib/utils";
import { formatInterviewTimeRange } from "../../lib/interview/time";
import { calendarDays, calendarTimeRange } from "./portal-calendar";
import {
  availabilityRange,
  type AvailabilityWindow,
  type CalendarPoint,
} from "./availability-calendar";

interface Props {
  dates: readonly string[];
  windows: readonly AvailabilityWindow[];
  selected: ReadonlySet<string>;
  required: ReadonlySet<string>;
  editable: boolean;
  onPaint: (ids: ReadonlySet<string>, add: boolean) => void;
}

const hourHeight = 76;
const minuteHeight = hourHeight / 60;
const hourLabel = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  timeZone: "UTC",
});

interface Gesture {
  pointerId: number;
  anchor: CalendarPoint;
  add: boolean;
  ids: ReadonlySet<string>;
}

export default function AvailabilityCalendar({
  dates,
  windows,
  selected,
  required,
  editable,
  onPaint,
}: Props) {
  const helpId = useId();
  const gesture = useRef<Gesture | null>(null);
  const [preview, setPreview] = useState<Gesture | null>(null);
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  if (!windows.length)
    return (
      <p className="text-sm text-muted-foreground">
        No interview times are available.
      </p>
    );

  const firstHour = Math.floor(
    Math.min(...windows.map((slot) => slot.startMinute)) / 60,
  );
  const lastHour = Math.ceil(
    Math.max(...windows.map((slot) => slot.endMinute)) / 60,
  );
  const hours = Array.from(
    { length: lastHour - firstHour },
    (_, index) => firstHour + index,
  );
  const days = calendarDays(dates);
  const columns = {
    gridTemplateColumns: `4rem repeat(${days.length}, minmax(7.5rem, 1fr))`,
    minWidth: `${4 + 7.5 * days.length}rem`,
  };
  const startMinute = firstHour * 60;
  const canChange = (slot: AvailabilityWindow) =>
    editable && !required.has(slot.id) && Date.parse(slot.endsAt) > now;
  const isSelected = (id: string) =>
    preview?.ids.has(id) ? preview.add : selected.has(id);

  function point(day: HTMLElement, clientY: number): CalendarPoint {
    return {
      day: Number(day.dataset.availabilityDay),
      minute:
        startMinute +
        (clientY - day.getBoundingClientRect().top) / minuteHeight,
    };
  }

  function begin(event: PointerEvent<HTMLDivElement>) {
    if (!editable || event.button !== 0 || gesture.current) return;
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>(
      "button[data-availability-slot]",
    );
    const day = button?.closest<HTMLElement>("[data-availability-day]");
    if (!button || !day || button.disabled) return;
    const id = button.dataset.availabilitySlot!;
    button.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = {
      pointerId: event.pointerId,
      anchor: point(day, event.clientY),
      add: !selected.has(id),
      ids: new Set([id]),
    };
    setPreview(gesture.current);
  }

  function extend(event: PointerEvent<HTMLDivElement>) {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    const day = document
      .elementFromPoint(event.clientX, event.clientY)
      ?.closest<HTMLElement>("[data-availability-day]");
    if (!day || !event.currentTarget.contains(day)) return;
    const end = point(day, event.clientY);
    const ids = new Set(
      availabilityRange(dates, windows, current.anchor, end)
        .filter(canChange)
        .map(({ id }) => id),
    );
    gesture.current = { ...current, ids };
    setPreview(gesture.current);
  }

  function finish(event: PointerEvent<HTMLDivElement>, commit: boolean) {
    const current = gesture.current;
    if (!current || current.pointerId !== event.pointerId) return;
    gesture.current = null;
    setPreview(null);
    if (commit && editable) onPaint(current.ids, current.add);
  }

  return (
    <div className="flex flex-col gap-2">
      {editable && (
        <p id={helpId} className="text-sm text-muted-foreground">
          Drag across times to select them. Start on a selected time to clear
          it, or click a single time to toggle it.
        </p>
      )}
      <div
        role="region"
        aria-label="Availability calendar"
        aria-describedby={editable ? helpId : undefined}
        tabIndex={0}
        className="max-h-[65vh] min-w-0 overflow-auto rounded-lg border border-border focus-visible:outline focus-visible:outline-2 focus-visible:outline-build-red-700"
      >
        <div
          className="sticky top-0 z-30 grid border-b border-border bg-card"
          style={columns}
        >
          <div className="sticky left-0 z-10 border-r border-border bg-muted px-2 py-2 text-xs font-medium text-muted-foreground">
            Time
          </div>
          {days.map(({ date, weekday, label }) => (
            <div
              key={date}
              className="border-r border-border px-3 py-2 last:border-r-0"
            >
              <span className="block text-xs text-muted-foreground">
                {weekday}
              </span>
              <span className="text-sm font-semibold">{label}</span>
            </div>
          ))}
        </div>
        <div
          className="grid"
          style={columns}
          onPointerDown={begin}
          onPointerMove={extend}
          onPointerUp={(event) => {
            extend(event);
            finish(event, true);
          }}
          onPointerCancel={(event) => finish(event, false)}
          onLostPointerCapture={(event) => finish(event, false)}
        >
          <div
            aria-hidden="true"
            className="sticky left-0 z-20 border-r border-border bg-muted text-right"
          >
            {hours.map((hour) => (
              <div
                key={hour}
                style={{ height: hourHeight }}
                className="border-b border-border px-2 pt-1 text-xs text-muted-foreground"
              >
                {hourLabel.format(Date.UTC(2000, 0, 1, hour))}
              </div>
            ))}
          </div>
          {days.map(({ date, weekday, label }, index) => {
            const dayWindows = windows
              .filter((slot) => slot.date === date)
              .sort((a, b) => a.startMinute - b.startMinute);
            const joins = (
              previous: AvailabilityWindow | undefined,
              next: AvailabilityWindow | undefined,
            ) =>
              previous &&
              next &&
              previous.endMinute === next.startMinute &&
              !required.has(previous.id) &&
              !required.has(next.id) &&
              isSelected(previous.id) &&
              isSelected(next.id);
            return (
              <section
                key={date}
                aria-label={`${weekday}, ${label}`}
                data-availability-day={index}
                className="relative select-none border-r border-border last:border-r-0"
              >
                {hours.map((hour) => (
                  <div
                    key={hour}
                    aria-hidden="true"
                    style={{ height: hourHeight }}
                    className="border-b border-border"
                  />
                ))}
                {dayWindows.map((slot, slotIndex) => {
                  const booked = required.has(slot.id);
                  const past = Date.parse(slot.endsAt) <= now;
                  const enabled = canChange(slot);
                  const active = booked || isSelected(slot.id);
                  const joinsPrevious = joins(dayWindows[slotIndex - 1], slot);
                  const joinsNext = joins(slot, dayWindows[slotIndex + 1]);
                  let finalIndex = slotIndex;
                  if (!joinsPrevious) {
                    while (
                      joins(dayWindows[finalIndex], dayWindows[finalIndex + 1])
                    )
                      finalIndex++;
                  }
                  const label = `${weekday}, ${date}, ${formatInterviewTimeRange(slot.startsAt, slot.endsAt)}${booked ? ", booked" : past ? ", past" : ""}`;
                  return (
                    <button
                      key={slot.id}
                      type="button"
                      disabled={!enabled}
                      data-availability-slot={slot.id}
                      aria-pressed={active}
                      aria-label={label}
                      title={label}
                      onClick={(event) => {
                        if (event.detail === 0)
                          onPaint(new Set([slot.id]), !selected.has(slot.id));
                      }}
                      style={{
                        top: (slot.startMinute - startMinute) * minuteHeight,
                        height:
                          (slot.endMinute - slot.startMinute) * minuteHeight,
                      }}
                      className={cn(
                        "absolute inset-x-1 flex min-w-0 items-center gap-1 overflow-hidden rounded-sm border px-1.5 text-left text-[11px] focus-visible:z-10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-build-red-700",
                        joinsPrevious && "rounded-t-none border-t-0",
                        joinsNext && "rounded-b-none border-b-0",
                        enabled && "touch-none cursor-crosshair",
                        booked
                          ? "border-slate-400 bg-slate-200 text-slate-800"
                          : active
                            ? "border-build-red-400 bg-build-red-100 font-semibold text-build-red-900"
                            : past
                              ? "border-transparent bg-muted text-muted-foreground"
                              : "border-border bg-background text-muted-foreground enabled:hover:bg-build-red-50",
                      )}
                    >
                      {!joinsPrevious && (
                        <>
                          {booked ? (
                            <LockKeyhole
                              aria-hidden="true"
                              className="size-3 shrink-0"
                            />
                          ) : (
                            active && (
                              <Check
                                aria-hidden="true"
                                className="size-3 shrink-0"
                              />
                            )
                          )}
                          <span className="truncate">
                            {booked
                              ? "Booked"
                              : calendarTimeRange({
                                  startsAt: slot.startsAt,
                                  endsAt: dayWindows[finalIndex].endsAt,
                                })}
                          </span>
                        </>
                      )}
                    </button>
                  );
                })}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}
