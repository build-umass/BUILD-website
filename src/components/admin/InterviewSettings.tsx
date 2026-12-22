import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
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

export default function InterviewSettings() {
  return (
    <Tabs defaultValue="Period" className="flex flex-col gap-4 p-4 sm:p-6">
      <TabsList
        className="h-auto flex-wrap justify-start self-start"
        aria-label="Interview settings sections"
      >
        {sections.map(({ label }) => (
          <TabsTrigger key={label} value={label}>
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      {sections.map(({ label, Component }) => (
        <TabsContent key={label} value={label} className="mt-0">
          <Component />
        </TabsContent>
      ))}
    </Tabs>
  );
}
