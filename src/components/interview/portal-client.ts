import { useCallback, useEffect, useRef, useState } from "react";
import { INTERVIEW_WRITE_HEADERS } from "../../types/interview";

export class PortalRequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export async function portalRequest<T>(
  path: string,
  {
    method = "GET",
    body,
    signal,
  }: {
    method?: "GET" | "POST" | "DELETE";
    body?: object;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const response = await fetch(path, {
    method,
    signal,
    cache: "no-store",
    credentials: "same-origin",
    headers:
      method === "GET"
        ? undefined
        : {
            ...INTERVIEW_WRITE_HEADERS,
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new PortalRequestError(
      response.status,
      typeof data?.error === "string"
        ? data.error
        : "Could not complete the request. Try again.",
    );
  }
  if (!data) throw new Error("Could not read the response. Try again.");
  return data as T;
}

export function usePortalResource<T>(
  path: string,
  onSessionEnd: () => void,
  { poll = true }: { poll?: boolean } = {},
) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const request = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    try {
      const response = await portalRequest<T>(path, {
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setData(response);
      setError(null);
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error instanceof PortalRequestError && error.status === 401) {
        onSessionEnd();
        return;
      }
      setError(
        error instanceof Error
          ? error
          : new Error("Could not load. Try again."),
      );
    }
  }, [path, onSessionEnd]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void refresh();
    });
    function refreshVisible() {
      if (document.visibilityState === "visible") void refresh();
    }
    const interval = poll
      ? window.setInterval(refreshVisible, 20_000)
      : undefined;
    if (poll) {
      window.addEventListener("focus", refreshVisible);
      document.addEventListener("visibilitychange", refreshVisible);
    }
    return () => {
      active = false;
      window.clearInterval(interval);
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
      request.current?.abort();
    };
  }, [poll, refresh]);

  function replace(response: T) {
    request.current?.abort();
    setData(response);
    setError(null);
  }

  return { data, error, refresh, replace };
}
