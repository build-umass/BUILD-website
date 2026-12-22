import type { GetServerSideProps } from "next";
import Head from "next/head";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/router";
import { useCallback, useEffect, useRef, useState } from "react";
import PortalCandidate, {
  PortalLoadError,
} from "../../components/interview/PortalCandidate";
import PortalDashboard from "../../components/interview/PortalDashboard";
import PortalSchedule from "../../components/interview/PortalSchedule";
import PortalSignIn, {
  portalSecondary,
} from "../../components/interview/PortalSignIn";
import {
  portalWeekStart,
  scheduleHref,
} from "../../components/interview/portal-calendar";
import {
  PortalRequestError,
  portalRequest,
} from "../../components/interview/portal-client";
import { newYorkWeekStart } from "../../lib/interview/time";
import { interviewsEnabled } from "../../server/interview/feature";
import type {
  PortalIdentity,
  SessionResponse,
  SuccessResponse,
} from "../../types/interview";

interface Props {
  currentWeekStart: string;
}

export const getServerSideProps: GetServerSideProps<Props> = async ({
  res,
}) => {
  res.setHeader("Cache-Control", "no-store");
  if (!interviewsEnabled()) return { notFound: true };
  return { props: { currentWeekStart: newYorkWeekStart(new Date()) } };
};

type SessionState =
  | { kind: "checking" | "signing-out" }
  | { kind: "signed-out"; notice: string }
  | { kind: "signed-in"; identity: PortalIdentity; generation: number }
  | { kind: "session-error" | "sign-out-error"; error: Error };

const tabClass =
  "inline-flex min-h-11 items-center border-b-2 px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-build-red-700";
function tabColor(active: boolean) {
  return active
    ? "border-build-red-700 text-build-red-800"
    : "border-transparent text-gray-700 hover:text-gray-900";
}

export default function InterviewPage({ currentWeekStart }: Props) {
  const router = useRouter();
  const [session, setSession] = useState<SessionState>({ kind: "checking" });
  const request = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const channel = useRef<BroadcastChannel | null>(null);
  const showSchedule = router.query.tab === "schedule";
  const weekStart = portalWeekStart(router.query.weekStart, currentWeekStart);

  const checkSession = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const { identity } = await portalRequest<SessionResponse>(
        "/api/interview/session",
        { signal: controller.signal },
      );
      if (!controller.signal.aborted)
        setSession({
          kind: "signed-in",
          identity,
          generation: ++generation.current,
        });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof PortalRequestError && error.status === 401) {
        setSession({ kind: "signed-out", notice: "" });
      } else {
        setSession({
          kind: "session-error",
          error:
            error instanceof Error
              ? error
              : new Error("Could not check your sign-in."),
        });
      }
    }
  }, []);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void checkSession();
    });
    if (typeof BroadcastChannel !== "undefined") {
      const connection = new BroadcastChannel("build-interview-session");
      channel.current = connection;
      connection.onmessage = () => {
        setSession({ kind: "checking" });
        void checkSession();
      };
    }
    return () => {
      active = false;
      request.current?.abort();
      channel.current?.close();
      channel.current = null;
    };
  }, [checkSession]);

  const onSessionEnd = useCallback(() => {
    request.current?.abort();
    setSession({
      kind: "signed-out",
      notice: "Your interview session has ended. Sign in to continue.",
    });
  }, []);

  const expiresAt =
    session.kind === "signed-in" ? session.identity.expiresAt : null;
  useEffect(() => {
    if (!expiresAt) return;
    // Date ranges may exceed the maximum browser timer duration.
    const delay = Math.max(Date.parse(expiresAt) - Date.now(), 0);
    if (delay > 2_147_483_647) return;
    const timeout = window.setTimeout(onSessionEnd, delay);
    return () => window.clearTimeout(timeout);
  }, [expiresAt, onSessionEnd]);

  function onSignIn(identity: PortalIdentity) {
    request.current?.abort();
    setSession({
      kind: "signed-in",
      identity,
      generation: ++generation.current,
    });
    channel.current?.postMessage("session-changed");
    void router.replace("/interview", undefined, { shallow: true });
  }

  async function signOut() {
    request.current?.abort();
    // Unmount both the role view and its in-flight reads as soon as logout starts.
    setSession({ kind: "signing-out" });
    try {
      await portalRequest<SuccessResponse>("/api/interview/session", {
        method: "DELETE",
      });
      setSession({ kind: "signed-out", notice: "" });
      channel.current?.postMessage("session-changed");
      void router.replace("/interview", undefined, { shallow: true });
    } catch (error) {
      setSession({
        kind: "sign-out-error",
        error: new Error(
          error instanceof Error
            ? `Could not sign out. ${error.message}`
            : "Could not sign out.",
        ),
      });
    }
  }

  return (
    <div className="min-h-screen bg-gray-50 text-gray-900">
      <Head>
        <title>Interview Portal | BUILD UMass</title>
        <meta name="robots" content="noindex, nofollow" />
      </Head>
      <header className="border-b border-gray-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <div className="flex items-center gap-3">
            <Image
              src="/images/logo/admin-logo.svg"
              alt=""
              width={36}
              height={36}
              unoptimized
            />
            <h1 className="font-montserrat text-xl font-bold tracking-tight text-build-red-800">
              BUILD UMass Interview Portal
            </h1>
          </div>
          {session.kind === "signed-in" && (
            <button type="button" className={portalSecondary} onClick={signOut}>
              Sign out
            </button>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        {session.kind === "checking" && (
          <p role="status">Checking your sign-in…</p>
        )}
        {session.kind === "signing-out" && <p role="status">Signing out…</p>}
        {session.kind === "session-error" && (
          <PortalLoadError error={session.error} refresh={checkSession} />
        )}
        {session.kind === "sign-out-error" && (
          <PortalLoadError error={session.error} refresh={signOut} />
        )}
        {session.kind === "signed-out" && (
          <PortalSignIn onSignIn={onSignIn} notice={session.notice} />
        )}
        {session.kind === "signed-in" &&
          (session.identity.kind === "candidate" ? (
            <PortalCandidate
              key={session.generation}
              identity={session.identity}
              onSessionEnd={onSessionEnd}
            />
          ) : (
            <div key={session.generation} className="space-y-6">
              <nav
                aria-label="Interviewer"
                className="flex gap-2 border-b border-gray-200"
              >
                <Link
                  href="/interview"
                  shallow
                  scroll={false}
                  aria-current={!showSchedule ? "page" : undefined}
                  className={`${tabClass} ${tabColor(!showSchedule)}`}
                >
                  Dashboard
                </Link>
                <Link
                  href={scheduleHref()}
                  shallow
                  scroll={false}
                  aria-current={showSchedule ? "page" : undefined}
                  className={`${tabClass} ${tabColor(showSchedule)}`}
                >
                  Schedule
                </Link>
              </nav>
              {showSchedule ? (
                <PortalSchedule
                  weekStart={weekStart}
                  onSessionEnd={onSessionEnd}
                />
              ) : (
                <PortalDashboard
                  identity={session.identity}
                  onSessionEnd={onSessionEnd}
                />
              )}
            </div>
          ))}
      </main>
    </div>
  );
}
