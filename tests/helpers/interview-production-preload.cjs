const { randomBytes } = require("node:crypto");
const { writeFileSync } = require("node:fs");

// A production test process only talks to its loopback services. Seed tests
// inject a fake provider in their own process and capture the synthetic mail.
const realFetch = globalThis.fetch;
globalThis.fetch = (input, options) => {
  const url = new URL(
    typeof input === "object" && "url" in input ? input.url : input,
  );
  if (
    url.href === "https://api.resend.com/emails" &&
    process.env.RESEND_API_KEY === "synthetic-provider-fixture"
  ) {
    const { to } = JSON.parse(options.body);
    if (
      !Array.isArray(to) ||
      !to.length ||
      to.some(
        (email) =>
          typeof email !== "string" ||
          !email.toLowerCase().endsWith("@example.test"),
      )
    ) {
      throw new Error("The fake provider only accepts synthetic recipients");
    }
    return Promise.resolve(
      Response.json({ id: `wave4-fixture-${randomBytes(8).toString("hex")}` }),
    );
  }
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    throw new Error(
      "External network is disabled in the interview release fixture",
    );
  }
  return realFetch(input, options);
};

if (process.env.INTERVIEW_TEST_TRACE_FILE) {
  const connections = [];
  // Collect just the installed Prisma 6 engine's checkout spans. Keep SQL and
  // span attributes out of the report and flush after the timed requests.
  globalThis.PRISMA_INSTRUMENTATION = {
    helper: {
      isEnabled: () => true,
      getTraceParent: () =>
        `00-${randomBytes(16).toString("hex")}-${randomBytes(8).toString("hex")}-01`,
      getActiveContext: () => undefined,
      runInChildSpan: (_, callback) => callback(),
      dispatchEngineSpans(spans) {
        for (const span of spans) {
          if (span.name === "prisma:engine:connection")
            connections.push({ start: span.startTime, end: span.endTime });
        }
      },
    },
  };
  process.on("SIGUSR2", () => {
    writeFileSync(
      process.env.INTERVIEW_TEST_TRACE_FILE,
      JSON.stringify(connections),
      { mode: 0o600 },
    );
  });
}
