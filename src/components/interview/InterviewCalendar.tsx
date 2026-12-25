import { clsx } from "clsx";
import type { CSSProperties } from "react";
import { newYorkDate } from "../../lib/interview/time";
import { ROLE_LABELS } from "../../types/ats";
import type { InterviewCalendarAssignment } from "../../types/interview";
import { Skeleton } from "../ui/skeleton";
import {
  calendarDays,
  calendarTimeRange,
  layoutCalendarWeek,
} from "./portal-calendar";

const hourHeight = 88;
const minuteHeight = hourHeight / 60;
const statusLabels: Record<InterviewCalendarAssignment["status"], string> = {
  SCHEDULED: "Scheduled",
  IN_PROGRESS: "In progress",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
  PROPOSED: "Proposed",
};
const roleAppearance = {
  product_manager: {
    label: "PM",
    style: "border-l-rose-500 bg-rose-50 text-rose-950 hover:bg-rose-100",
  },
  software_developer: {
    label: "SD",
    style:
      "border-l-indigo-500 bg-indigo-50 text-indigo-950 hover:bg-indigo-100",
  },
};

function CalendarAppointment({
  assignment,
  style,
  onOpen,
}: {
  assignment: InterviewCalendarAssignment;
  style: CSSProperties;
  onOpen?: (id: string) => void;
}) {
  const { candidateName, slot, role, status } = assignment;
  const time = calendarTimeRange(slot);
  const description = `${candidateName}, ${ROLE_LABELS[role]}, ${slot.date}, ${time}, ${statusLabels[status]}`;
  const className = clsx(
    "absolute z-10 flex min-w-0 flex-col justify-start overflow-hidden rounded-md border-l-[3px] px-1.5 py-0.5 text-left shadow-sm",
    onOpen &&
      "transition-colors focus-visible:z-20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-build-red-700",
    status === "CANCELLED"
      ? "border-l-slate-400 bg-slate-100 text-slate-800"
      : roleAppearance[role].style,
  );
  const content = (
    <>
      <span
        className={clsx(
          "w-full truncate text-xs font-semibold leading-4",
          status === "CANCELLED" && "line-through",
        )}
      >
        {candidateName}
      </span>
      <span className="w-full truncate text-[11px] tabular-nums leading-3">
        {time}
      </span>
      <span className="w-full truncate text-[10px] font-medium leading-3 opacity-80">
        {roleAppearance[role].label} · {statusLabels[status]}
      </span>
    </>
  );
  if (!onOpen) {
    return (
      <div
        aria-label={description}
        title={description}
        style={style}
        className={className}
      >
        {content}
      </div>
    );
  }
  return (
    <button
      type="button"
      aria-label={description}
      title={description}
      aria-haspopup="dialog"
      style={style}
      onClick={() => onOpen(assignment.id)}
      className={className}
    >
      {content}
    </button>
  );
}

export default function InterviewCalendar({
  dates,
  assignments,
  label,
  periodHours,
  loading = false,
  onOpen,
}: {
  dates: readonly string[];
  assignments: readonly InterviewCalendarAssignment[];
  label: string;
  periodHours?: { startTime: string; endTime: string };
  loading?: boolean;
  onOpen?: (id: string) => void;
}) {
  const days = calendarDays(dates);
  const today = newYorkDate(new Date());
  const { hours, byDate, startMinute } = layoutCalendarWeek(
    assignments,
    periodHours,
  );
  const timelineHeight = hours.length * hourHeight;
  const columns = {
    gridTemplateColumns: `4.25rem repeat(${days.length}, minmax(7.8rem, 1fr))`,
  };
  if (!days.length) return null;

  return (
    <div
      tabIndex={0}
      role="region"
      aria-label={label}
      className="max-h-[70vh] overflow-auto border-y border-border focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-build-red-700"
    >
      <div
        className={clsx(
          "grid",
          "sticky top-0 z-30 border-b border-border bg-white",
        )}
        style={columns}
      >
        <div className="sticky left-0 z-10 flex items-end border-r border-border bg-slate-50 px-2.5 pb-3 text-xs font-semibold text-slate-600">
          Time
        </div>
        {days.map(({ date, weekday, label }) => {
          const isToday = date === today;
          return (
            <div
              key={date}
              aria-current={isToday ? "date" : undefined}
              className={clsx(
                "border-r border-border px-3 py-3 last:border-r-0",
                isToday && "bg-build-red-50",
              )}
            >
              <div className="text-xs font-semibold text-slate-500">
                {weekday}
              </div>
              <div
                className={clsx(
                  "mt-0.5 text-sm font-semibold",
                  isToday ? "text-build-red-700" : "text-slate-900",
                )}
              >
                {label}
              </div>
            </div>
          );
        })}
      </div>
      <div className="grid" style={columns}>
        <div
          aria-hidden="true"
          className="sticky left-0 z-20 border-r border-border bg-slate-50 text-right"
        >
          {hours.map(({ hour, label }) => (
            <div
              key={hour}
              style={{ height: hourHeight }}
              className="border-b border-border px-2.5 pt-2 text-xs font-medium tabular-nums text-slate-600"
            >
              {label}
            </div>
          ))}
        </div>
        {days.map(({ date, weekday, label }, dayIndex) => (
          <section
            key={date}
            aria-label={`${weekday}, ${label}`}
            style={{ height: timelineHeight }}
            className={clsx(
              "relative border-r border-border last:border-r-0",
              (weekday === "Sat" || weekday === "Sun") && "bg-slate-50/50",
            )}
          >
            {hours.map(({ hour }) => (
              <div
                key={hour}
                aria-hidden="true"
                style={{ height: hourHeight }}
                className="flex items-center border-b border-border"
              >
                <div className="w-full border-t border-dashed border-slate-100" />
              </div>
            ))}
            {loading && dayIndex === 0 && (
              <Skeleton
                aria-hidden="true"
                className="absolute inset-x-2 top-2 h-10"
              />
            )}
            {byDate
              .get(date)
              ?.map(({ assignment, start, end, lane, lanes }) => (
                <CalendarAppointment
                  key={assignment.id}
                  assignment={assignment}
                  onOpen={onOpen}
                  style={{
                    top: (start - startMinute) * minuteHeight + 1,
                    height: (end - start) * minuteHeight - 2,
                    left: `calc(${(lane * 100) / lanes}% + 2px)`,
                    width: `calc(${100 / lanes}% - 4px)`,
                  }}
                />
              ))}
          </section>
        ))}
      </div>
    </div>
  );
}
