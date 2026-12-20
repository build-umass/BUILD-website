import { clsx } from "clsx";
import { ChevronLeft, ChevronRight, Clock3 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "../ui/card";
import { Skeleton } from "../ui/skeleton";
import { addCalendarDays, newYorkDate } from "../../lib/interview/time";
import { ROLE_LABELS } from "../../types/ats";
import type {
  BookingStatus,
  InterviewerAssignment,
  WeekScheduleResponse,
} from "../../types/interview";
import AssignmentDialog from "./AssignmentDialog";
import { PortalLoadError } from "./PortalCandidate";
import {
  calendarTimeRange,
  layoutCalendarWeek,
  scheduleHref,
  weekDays,
  weekLabel,
} from "./portal-calendar";
import { usePortalResource } from "./portal-client";
import { portalSecondary } from "./PortalSignIn";

const hourHeight = 88;
const minuteHeight = hourHeight / 60;
const statusLabels: Record<BookingStatus, string> = {
  SCHEDULED: "Scheduled",
  IN_PROGRESS: "In progress",
  COMPLETED: "Completed",
  CANCELLED: "Cancelled",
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

function AssignmentButton({
  assignment,
  style,
  onOpen,
}: {
  assignment: InterviewerAssignment;
  style: React.CSSProperties;
  onOpen: (id: string) => void;
}) {
  const { candidateName, slot, role, status } = assignment;
  const time = calendarTimeRange(slot);
  const description = `${candidateName}, ${ROLE_LABELS[role]}, ${slot.date}, ${time}, ${statusLabels[status]}`;
  return (
    <button
      type="button"
      aria-label={description}
      title={description}
      aria-haspopup="dialog"
      style={style}
      onClick={() => onOpen(assignment.id)}
      className={clsx(
        "absolute z-10 flex min-w-0 flex-col justify-start overflow-hidden rounded-md border-l-[3px] px-1.5 py-0.5 text-left shadow-sm transition-colors focus-visible:z-20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-build-red-700",
        status === "CANCELLED"
          ? "border-l-slate-400 bg-slate-100 text-slate-800 hover:bg-slate-200"
          : roleAppearance[role].style,
      )}
    >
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
    </button>
  );
}

interface ScheduleProps {
  weekStart: string;
  onSessionEnd: () => void;
}

export default function PortalSchedule({
  weekStart,
  onSessionEnd,
}: ScheduleProps) {
  return (
    <section aria-labelledby="schedule-title">
      <Card className="overflow-hidden">
        <CardHeader className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-2">
            <CardTitle id="schedule-title" className="font-montserrat text-xl">
              Schedule
            </CardTitle>
            <CardDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span>{weekLabel(weekStart, addCalendarDays(weekStart, 6))}</span>
              <span className="inline-flex items-center gap-1.5">
                <Clock3 className="size-3.5" aria-hidden="true" />
                New York
              </span>
            </CardDescription>
          </div>
          <nav aria-label="Schedule week" className="flex flex-wrap gap-2">
            <Link
              href={scheduleHref(addCalendarDays(weekStart, -7))}
              shallow
              scroll={false}
              className={`${portalSecondary} inline-flex items-center gap-1.5`}
            >
              <ChevronLeft className="size-4" aria-hidden="true" />
              Previous week
            </Link>
            <Link
              href={scheduleHref(addCalendarDays(weekStart, 7))}
              shallow
              scroll={false}
              className={`${portalSecondary} inline-flex items-center gap-1.5`}
            >
              Next week
              <ChevronRight className="size-4" aria-hidden="true" />
            </Link>
          </nav>
        </CardHeader>
        <CardContent>
          <ScheduleWeek
            key={weekStart}
            weekStart={weekStart}
            onSessionEnd={onSessionEnd}
          />
        </CardContent>
      </Card>
    </section>
  );
}

function ScheduleWeek({ weekStart, onSessionEnd }: ScheduleProps) {
  const [selected, setSelected] = useState<string | null>(null);
  const resource = usePortalResource<WeekScheduleResponse>(
    `/api/interview/schedule?weekStart=${encodeURIComponent(weekStart)}`,
    onSessionEnd,
  );
  const days = weekDays(weekStart);
  const today = newYorkDate(new Date());
  const assignments = resource.data?.assignments ?? [];
  const { hours, byDate, startMinute } = layoutCalendarWeek(assignments);
  const loading = !resource.data && !resource.error;
  const timelineHeight = hours.length * hourHeight;
  const gridColumns =
    "grid min-w-[59rem] grid-cols-[4.25rem_repeat(7,minmax(0,1fr))]";

  return (
    <>
      {resource.error && (
        <div className="border-t px-5 py-3">
          <PortalLoadError error={resource.error} refresh={resource.refresh} />
        </div>
      )}
      {loading && (
        <span role="status" className="sr-only">
          Loading schedule…
        </span>
      )}
      <div
        tabIndex={0}
        role="region"
        aria-label="Weekly calendar"
        className="max-h-[70vh] overflow-auto border-y border-border focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-build-red-700"
      >
        <div
          className={clsx(
            gridColumns,
            "sticky top-0 z-30 border-b border-border bg-white",
          )}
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
        <div className={gridColumns}>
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
                dayIndex >= 5 && "bg-slate-50/50",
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
                  <AssignmentButton
                    key={assignment.id}
                    assignment={assignment}
                    onOpen={setSelected}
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
      {resource.data && !assignments.length && (
        <p role="status" className="px-5 py-3 text-sm text-muted-foreground">
          No interviews this week.
        </p>
      )}
      {selected && (
        <AssignmentDialog
          assignment={assignments.find(({ id }) => id === selected)}
          weekStart={weekStart}
          onClose={() => setSelected(null)}
          onSessionEnd={onSessionEnd}
          onRefresh={resource.refresh}
        />
      )}
    </>
  );
}
