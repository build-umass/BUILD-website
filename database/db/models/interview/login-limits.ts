import { isIP } from "node:net";
import type { NextApiRequest } from "next";
import type { Prisma } from "@prisma/client";
import { InterviewError } from "../../../../src/server/interview/http";
import { prisma } from "../../prisma";
import { scopedDigest } from "./credentials";

const quarterHour = 15 * 60_000;
const day = 24 * 60 * 60_000;

export function loginSource(req: NextApiRequest): string {
  // Vercel supplies and replaces this header. Direct installations use the
  // connection address, including a shared proxy address when applicable.
  const forwarded = req.headers["x-vercel-forwarded-for"];
  if (process.env.VERCEL === "1" && typeof forwarded === "string" && isIP(forwarded)) return forwarded;
  return req.socket.remoteAddress ?? "unknown";
}

async function increment(
  tx: Prisma.TransactionClient, scope: string, key: string, start: Date, limit: number,
): Promise<boolean> {
  const rows = await tx.$queryRaw<{ attempts: number }[]>`
    INSERT INTO "interview_login_counters" (scope, key, "windowStart", attempts)
    VALUES (${scope}, ${key}, ${start}, 1)
    ON CONFLICT (scope, key, "windowStart") DO UPDATE SET attempts = "interview_login_counters".attempts + 1
    WHERE "interview_login_counters".attempts < ${limit}
    RETURNING attempts
  `;
  return rows.length === 1;
}

export async function enforceLoginLimits(
  kind: "candidate" | "interviewer", source: string, credential: string, secret: Buffer, now: Date,
) {
  const scope = kind === "candidate" ? "candidate" : "interviewer";
  const sourceKey = scopedDigest(secret, "login-source", source);
  const policies = [
    ["portal-daily", "all", day, 2400],
    [`${scope}-global-daily`, "all", day, kind === "candidate" ? 1500 : 900],
    [`${scope}-global`, "all", quarterHour, kind === "candidate" ? 240 : 180],
    [`${scope}-source`, sourceKey, quarterHour, 120],
    [`${scope}-credential-daily`, credential, day, 24],
    [`${scope}-credential`, credential, quarterHour, 8],
  ] as const;

  const allowed = await prisma.$transaction(async (tx) => {
    for (const [name, key, window, limit] of policies) {
      const start = new Date(Math.floor(now.getTime() / window) * window);
      if (!(await increment(tx, name, key, start, limit))) {
        return Math.ceil((start.getTime() + window - now.getTime()) / 1000);
      }
    }
    return 0;
  });
  if (allowed) throw new LoginThrottled(allowed);
}

export class LoginThrottled extends InterviewError {
  constructor(readonly retryAfter: number) {
    super(429, "TOO_MANY_ATTEMPTS", "Try again later");
  }
}
