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
import { addCalendarDays } from "../../lib/interview/time";
import type { WeekScheduleResponse } from "../../types/interview";
import AssignmentDialog from "./AssignmentDialog";
import InterviewCalendar from "./InterviewCalendar";
import { PortalLoadError } from "./PortalCandidate";
import { scheduleHref, weekDays, weekLabel } from "./portal-calendar";
import { usePortalResource } from "./portal-client";
import { portalSecondary } from "./PortalSignIn";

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
  const assignments = resource.data?.assignments ?? [];
  const loading = !resource.data && !resource.error;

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
      <InterviewCalendar
        dates={weekDays(weekStart).map(({ date }) => date)}
        assignments={assignments}
        label="Weekly calendar"
        loading={loading}
        onOpen={setSelected}
      />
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
