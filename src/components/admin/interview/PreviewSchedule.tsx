import { Button } from "@/components/ui/button";
import {
  Table,
  TableHeader,
  TableRow,
  TableHead,
  TableBody,
  TableCell,
} from "@/components/ui/table";
import { Label } from "@/components/ui/label";
import { AdminSelect } from "@/components/admin/AdminSelect";
import { useState } from "react";
import type { PreviewView } from "../../../types/interview";
import InterviewCalendar from "../../interview/InterviewCalendar";

const views = [
  { id: "full", label: "Full view" },
  { id: "interviewer", label: "Per interviewer" },
] as const;

const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });

export default function PreviewSchedule({
  calendar,
}: {
  calendar: NonNullable<PreviewView["calendar"]>;
}) {
  const [view, setView] = useState<(typeof views)[number]["id"]>("full");
  const [interviewerId, setInterviewerId] = useState(
    calendar.interviewers[0]?.interviewerId ?? "",
  );
  const interviewer = calendar.interviewers.find(
    (entry) => entry.interviewerId === interviewerId,
  );

  return (
    <div className="space-y-3">
      <div
        role="group"
        aria-label="Schedule preview view"
        className="inline-flex rounded-md border border-input p-0.5"
      >
        {views.map(({ id, label }) => (
          <Button
            variant={view === id ? "secondary" : "ghost"}
            size="sm"
            key={id}
            type="button"
            aria-pressed={view === id}
            onClick={() => setView(id)}
          >
            {label}
          </Button>
        ))}
      </div>
      {!calendar.interviewers.length ? (
        <p className="text-sm text-muted-foreground">
          No interviewers in this period.
        </p>
      ) : view === "full" ? (
        <>
          <p className="text-sm text-muted-foreground">
            Totals include existing bookings and proposed interviews.
          </p>
          <div className="overflow-x-auto rounded-md border border-border">
            <Table
              aria-label="Interviewer workload"
              className="w-full whitespace-nowrap text-left text-sm"
            >
              <TableHeader className="border-b bg-muted/40 text-foreground">
                <TableRow>
                  {[
                    "Interviewer",
                    "Interviews",
                    "Booked hours",
                    "Availability filled",
                    "Juniors",
                    "Seniors",
                  ].map((label) => (
                    <TableHead
                      key={label}
                      scope="col"
                      className="px-3 py-2 font-medium"
                    >
                      {label}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody className="divide-y divide-border tabular-nums">
                {calendar.interviewers.map((entry) => (
                  <TableRow key={entry.interviewerId}>
                    <TableHead
                      scope="row"
                      className="px-3 py-2 text-left font-medium"
                    >
                      {entry.interviewerName}
                    </TableHead>
                    <TableCell className="px-3 py-2">
                      {entry.assignments.length}
                    </TableCell>
                    <TableCell className="px-3 py-2">
                      {number.format(entry.bookedMinutes / 60)}
                    </TableCell>
                    <TableCell className="px-3 py-2">
                      {entry.availableMinutes
                        ? `${Math.round((100 * entry.filledMinutes) / entry.availableMinutes)}%`
                        : "No availability"}
                    </TableCell>
                    <TableCell className="px-3 py-2">{entry.juniors}</TableCell>
                    <TableCell className="px-3 py-2">{entry.seniors}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </>
      ) : (
        interviewer && (
          <>
            <Label className="block max-w-sm space-y-1 text-sm font-medium">
              Interviewer
              <AdminSelect
                value={interviewerId}
                onChange={({ target }) => setInterviewerId(target.value)}
                className="block w-full"
              >
                {calendar.interviewers.map(
                  ({ interviewerId, interviewerName }) => (
                    <option key={interviewerId} value={interviewerId}>
                      {interviewerName}
                    </option>
                  ),
                )}
              </AdminSelect>
            </Label>
            <p className="text-sm text-muted-foreground">New York time</p>
            <InterviewCalendar
              dates={calendar.dates}
              assignments={interviewer.assignments}
              periodHours={calendar}
              label={`${interviewer.interviewerName}’s interview calendar`}
            />
            {!interviewer.assignments.length && (
              <p className="text-sm text-muted-foreground">
                No interviews scheduled.
              </p>
            )}
          </>
        )
      )}
    </div>
  );
}
