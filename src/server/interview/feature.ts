export function interviewsEnabled(): boolean {
  return process.env.INTERVIEW_FEATURE_ENABLED === "true";
}

export function interviewOrigin(): string | null {
  const value = process.env.INTERVIEW_PORTAL_ORIGIN;
  if (!value) return null;
  try {
    const url = new URL(value);
    if (value !== url.origin && value !== `${url.origin}/`) return null;
    if (url.protocol === "https:") return url.origin;
    if (
      url.protocol === "http:" &&
      ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    ) {
      return url.origin;
    }
  } catch {
    return null;
  }
  return null;
}
