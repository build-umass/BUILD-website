import type { NextApiRequest, NextApiResponse } from "next";
import {
  INTERVIEW_WRITE_HEADERS,
  type InterviewApiError,
} from "../../types/interview";
import { interviewOrigin, interviewsEnabled } from "./feature";

export function allowMethods(
  req: NextApiRequest,
  res: NextApiResponse,
  methods: readonly string[],
): boolean {
  res.setHeader("Cache-Control", "no-store");
  if (req.method && methods.includes(req.method)) return true;
  res.setHeader("Allow", methods.join(", "));
  res
    .status(405)
    .json({ code: "METHOD_NOT_ALLOWED", error: "Method not allowed" });
  return false;
}

export function requireInterviewFeature(res: NextApiResponse): boolean {
  res.setHeader("Cache-Control", "no-store");
  if (interviewsEnabled()) return true;
  res.status(404).json({
    code: "INTERVIEWS_DISABLED",
    error: "Interview access is unavailable",
  });
  return false;
}

export function requireInterviewWrite(
  req: NextApiRequest,
  res: NextApiResponse,
): boolean {
  const origin = interviewOrigin();
  if (
    origin &&
    req.headers.origin === origin &&
    req.headers["x-interview-request"] ===
      INTERVIEW_WRITE_HEADERS["X-Interview-Request"]
  )
    return true;
  res
    .status(403)
    .json({ code: "INVALID_ORIGIN", error: "Same-origin request required" });
  return false;
}

export class InterviewError extends Error {
  constructor(
    readonly status: 401 | 403 | 404 | 409 | 422 | 429 | 503,
    readonly code: string,
    message: string,
    readonly details: Pick<
      InterviewApiError,
      "fields" | "bookingIds" | "missingAvailability"
    > = {},
  ) {
    super(message);
  }
}

export function sendInterviewError(
  res: NextApiResponse,
  error: unknown,
): boolean {
  if (!(error instanceof InterviewError)) return false;
  const body: InterviewApiError = {
    code: error.code,
    error: error.message,
    ...error.details,
  };
  res.status(error.status).json(body);
  return true;
}
