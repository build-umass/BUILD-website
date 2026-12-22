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
        className="inline-flex rounded-md border border-gray-300 p-0.5"
      >
        {views.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            aria-pressed={view === id}
            onClick={() => setView(id)}
            className="rounded px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-100 aria-pressed:bg-gray-900 aria-pressed:text-white"
          >
            {label}
          </button>
        ))}
      </div>
      {!calendar.interviewers.length ? (
        <p className="text-sm text-gray-600">No interviewers in this period.</p>
      ) : view === "full" ? (
        <>
          <p className="text-sm text-gray-600">
            Totals include existing bookings and proposed interviews.
          </p>
          <div className="overflow-x-auto rounded-md border border-gray-200">
            <table
              aria-label="Interviewer workload"
              className="w-full whitespace-nowrap text-left text-sm"
            >
              <thead className="border-b bg-gray-50 text-gray-700">
                <tr>
                  {[
                    "Interviewer",
                    "Interviews",
                    "Booked hours",
                    "Availability filled",
                    "Juniors",
                    "Seniors",
                  ].map((label) => (
                    <th
                      key={label}
                      scope="col"
                      className="px-3 py-2 font-medium"
                    >
                      {label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 tabular-nums">
                {calendar.interviewers.map((entry) => (
                  <tr key={entry.interviewerId}>
                    <th scope="row" className="px-3 py-2 text-left font-medium">
                      {entry.interviewerName}
                    </th>
                    <td className="px-3 py-2">{entry.assignments.length}</td>
                    <td className="px-3 py-2">
                      {number.format(entry.bookedMinutes / 60)}
                    </td>
                    <td className="px-3 py-2">
                      {entry.availableMinutes
                        ? `${Math.round((100 * entry.filledMinutes) / entry.availableMinutes)}%`
                        : "No availability"}
                    </td>
                    <td className="px-3 py-2">{entry.juniors}</td>
                    <td className="px-3 py-2">{entry.seniors}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        interviewer && (
          <>
            <label className="block max-w-sm space-y-1 text-sm font-medium">
              Interviewer
              <select
                value={interviewerId}
                onChange={({ target }) => setInterviewerId(target.value)}
                className="block w-full rounded border border-gray-300 bg-white px-3 py-2 text-sm"
              >
                {calendar.interviewers.map(
                  ({ interviewerId, interviewerName }) => (
                    <option key={interviewerId} value={interviewerId}>
                      {interviewerName}
                    </option>
                  ),
                )}
              </select>
            </label>
            <p className="text-sm text-gray-600">New York time</p>
            <InterviewCalendar
              dates={calendar.dates}
              assignments={interviewer.assignments}
              periodHours={calendar}
              label={`${interviewer.interviewerName}’s interview calendar`}
            />
            {!interviewer.assignments.length && (
              <p className="text-sm text-gray-600">No interviews scheduled.</p>
            )}
          </>
        )
      )}
    </div>
  );
}
