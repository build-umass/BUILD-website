import {
  CalendarRange,
  ClipboardCheck,
  ClipboardList,
  FolderOpen,
  LayoutDashboard,
  LogOut,
  UsersRound,
  Wallet,
  Workflow,
} from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";

const sections = {
  dashboard: { label: "Dashboard", icon: LayoutDashboard },
  applications: { label: "Application Settings", icon: FolderOpen },
  waitlist: { label: "Waitlist", icon: UsersRound },
  ats: { label: "ATS", icon: Workflow },
  interviews: { label: "Interview Control Panel", icon: CalendarRange },
  budget: { label: "Budget", icon: Wallet },
  attendance: { label: "Attendance", icon: ClipboardCheck },
};

export type AdminSection = keyof typeof sections;

export function adminSection(value: unknown, interviewEnabled: boolean): AdminSection {
  if (value === "interviews" && !interviewEnabled) return "dashboard";
  return typeof value === "string" && Object.prototype.hasOwnProperty.call(sections, value)
    ? (value as AdminSection)
    : "dashboard";
}

export function adminHref(section: AdminSection, view?: string) {
  return {
    pathname: "/admin",
    query: section === "dashboard" ? {} : { section, ...(view && { view }) },
  };
}

function WorkspaceSidebar({
  section,
  interviewEnabled,
  onSignOut,
}: {
  section: AdminSection;
  interviewEnabled: boolean;
  onSignOut: () => void;
}) {
  const { setOpenMobile } = useSidebar();
  const closeMobile = () => setOpenMobile(false);

  return (
    <Sidebar collapsible="icon" className="border-sidebar-border">
      <SidebarHeader className="px-3 py-5 group-data-[collapsible=icon]:px-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton asChild size="lg" tooltip="BUILD Admin" className="group-data-[collapsible=icon]:!p-0">
              <Link href={adminHref("dashboard")} shallow onClick={closeMobile} aria-label="BUILD Admin">
                <Image
                  src="/images/logo/admin-logo.svg"
                  alt=""
                  width={32}
                  height={32}
                  className="size-8 shrink-0 object-contain"
                  unoptimized
                />
                <span className="truncate font-montserrat text-base font-bold tracking-tight">
                  BUILD <span className="font-medium text-muted-foreground">Admin</span>
                </span>
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent className="px-3 group-data-[collapsible=icon]:px-2">
        <nav aria-label="Admin navigation">
          <SidebarMenu className="gap-1.5">
            {(Object.keys(sections) as AdminSection[])
              .filter((key) => key !== "interviews" || interviewEnabled)
              .map((key) => {
                const { label, icon: Icon } = sections[key];
                const comingSoon = key === "budget" || key === "attendance";
                return (
                  <SidebarMenuItem key={key}>
                    <SidebarMenuButton asChild isActive={section === key} tooltip={label} size="lg">
                      <Link
                        href={adminHref(key)}
                        shallow
                        aria-label={comingSoon ? `${label} · Coming soon` : label}
                        aria-current={section === key ? "page" : undefined}
                        onClick={closeMobile}
                      >
                        <Icon aria-hidden="true" />
                        <span>{label}</span>
                        {comingSoon && <Badge variant="outline" className="ml-auto group-data-[collapsible=icon]:hidden">Coming soon</Badge>}
                      </Link>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
          </SidebarMenu>
        </nav>
      </SidebarContent>
      <SidebarFooter className="border-t px-3 py-3 group-data-[collapsible=icon]:px-2">
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton type="button" tooltip="Sign out" onClick={onSignOut}>
              <LogOut aria-hidden="true" />
              <span>Sign Out</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}

export function AdminWorkspace({
  section,
  interviewEnabled,
  onSignOut,
  children,
}: {
  section: AdminSection;
  interviewEnabled: boolean;
  onSignOut: () => void;
  children: ReactNode;
}) {
  return (
    <SidebarProvider className="admin-workspace">
      <WorkspaceSidebar section={section} interviewEnabled={interviewEnabled} onSignOut={onSignOut} />
      <SidebarInset className="min-w-0 bg-muted/40">
        <header className="flex min-h-16 items-center gap-3 border-b bg-background px-4 sm:px-7">
          <SidebarTrigger />
          <h1 className="font-montserrat text-lg font-semibold tracking-tight">
            {sections[section].label}
          </h1>
        </header>
        <div className="mx-auto flex w-full max-w-7xl min-w-0 flex-col gap-6 p-4 sm:p-7 lg:p-9">
          {children}
        </div>
      </SidebarInset>
    </SidebarProvider>
  );
}

function Count({ value, loading }: { value: number | undefined; loading: boolean }) {
  if (loading) return <Skeleton className="h-8 w-12" />;
  return <span className="text-3xl font-semibold tracking-tight tabular-nums">{value?.toLocaleString("en-US") ?? "—"}</span>;
}

export function WorkspaceOverview({
  softwareDevelopers,
  productManagers,
  waitlist,
  loading,
}: {
  softwareDevelopers?: number;
  productManagers?: number;
  waitlist?: number;
  loading: boolean;
}) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:gap-5">
      <Card>
        <CardHeader className="flex items-center justify-between gap-3">
          <CardTitle>Applicants</CardTitle>
          <ClipboardList aria-hidden="true" className="text-muted-foreground" />
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-4 px-5 pb-5">
          <div className="flex flex-col gap-1">
            <Count value={softwareDevelopers} loading={loading} />
            <span className="text-sm text-muted-foreground">Software Developers</span>
          </div>
          <div className="flex flex-col gap-1 border-l pl-4">
            <Count value={productManagers} loading={loading} />
            <span className="text-sm text-muted-foreground">Product Managers</span>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader className="flex items-center justify-between gap-3">
          <CardTitle>Waitlist members</CardTitle>
          <UsersRound aria-hidden="true" className="text-muted-foreground" />
        </CardHeader>
        <CardContent className="px-5 pb-5">
          <Count value={waitlist} loading={loading} />
        </CardContent>
      </Card>
      <ComingSoon section="budget" />
      <ComingSoon section="attendance" title="Attendance stats" />
    </div>
  );
}

export function ComingSoon({ section, title }: { section: "budget" | "attendance"; title?: string }) {
  const { label, icon: Icon } = sections[section];
  return (
    <Card>
      <CardHeader className="flex items-center justify-between gap-3">
        <CardTitle>{title ?? label}</CardTitle>
        <Icon aria-hidden="true" className="text-muted-foreground" />
      </CardHeader>
      <CardContent className="px-5 pb-5">
        <Badge variant="secondary">Coming soon</Badge>
      </CardContent>
    </Card>
  );
}
