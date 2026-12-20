import { useState } from "react";
import dynamic from "next/dynamic";

const sections = [
  {
    label: "Period",
    Component: dynamic(() => import("./interview/PeriodSection")),
  },
  {
    label: "Accounts",
    Component: dynamic(() => import("./interview/AccountsSection")),
  },
  {
    label: "Tracking",
    Component: dynamic(() => import("./interview/TrackingSection")),
  },
  {
    label: "Schedule",
    Component: dynamic(() => import("./interview/ScheduleSection")),
  },
  {
    label: "Scoring",
    Component: dynamic(() => import("./interview/ScoringSection")),
  },
  {
    label: "Delivery",
    Component: dynamic(() => import("./interview/DeliverySection")),
  },
] as const;

type Section = (typeof sections)[number]["label"];

export default function InterviewSettings() {
  const [section, setSection] = useState<Section>("Period");
  const { Component } =
    sections.find(({ label }) => label === section) ?? sections[0];

  return (
    <section
      className="space-y-5 p-6"
      aria-labelledby="interview-settings-heading"
    >
      <h2
        id="interview-settings-heading"
        className="text-xl font-bold text-build-red-600"
      >
        Interview Settings
      </h2>
      <nav
        className="flex flex-wrap gap-2 border-b border-gray-200 pb-3"
        aria-label="Interview settings sections"
      >
        {sections.map(({ label }) => (
          <button
            key={label}
            type="button"
            aria-pressed={section === label}
            onClick={() => setSection(label)}
            className={`rounded px-3 py-2 text-sm font-semibold transition-colors ${
              section === label
                ? "bg-build-red-600 text-white"
                : "text-gray-700 hover:bg-gray-100"
            }`}
          >
            {label}
          </button>
        ))}
      </nav>
      <Component />
    </section>
  );
}
