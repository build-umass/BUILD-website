const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { resolve } = require("node:path");
const { setTimeout: pause } = require("node:timers/promises");
const { isolatedInterviewUrl } = require("./interview-db.cjs");

const origin = "http://127.0.0.1:4317";
const adminPassword = "Wave 4 synthetic administrator password";
const fixtureEnv = {
  INTERVIEW_FEATURE_ENABLED: "true",
  INTERVIEW_PORTAL_ORIGIN: origin,
  INTERVIEW_CREDENTIAL_KEY: "12".repeat(32),
  INTERVIEW_DELIVERY_KEY: "34".repeat(32),
  INTERVIEW_WORKER_SECRET: "56".repeat(32),
  ATS_FROM_EMAIL: "Recruiting <recruiting@example.test>",
  RESEND_API_KEY: "synthetic-provider-fixture",
};

async function startProduction(databaseUrl, overrides = {}, traceFile = "") {
  assert.ok(
    isolatedInterviewUrl(databaseUrl),
    "A disposable PostgreSQL URL is required",
  );
  const server = spawn(
    process.execPath,
    [
      "--require",
      resolve("tests/helpers/interview-production-preload.cjs"),
      "node_modules/next/dist/bin/next",
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      "4317",
    ],
    {
      env: {
        ...process.env,
        ...fixtureEnv,
        NODE_ENV: "production",
        TZ: "Asia/Tokyo",
        DATABASE_URL: databaseUrl,
        NEXTAUTH_URL: origin,
        NEXTAUTH_SECRET: "wave-4-synthetic-nextauth-secret",
        ADMIN_PASSWORD: adminPassword,
        INTERVIEW_TEST_TRACE_FILE: traceFile,
        ...overrides,
      },
      stdio: ["ignore", "inherit", "inherit"],
    },
  );
  async function stop() {
    if (server.exitCode !== null || server.signalCode !== null) return;
    const exited = once(server, "exit");
    server.kill("SIGTERM");
    const forceStop = setTimeout(() => server.kill("SIGKILL"), 2500);
    try {
      await exited;
    } finally {
      clearTimeout(forceStop);
    }
  }
  try {
    for (let attempt = 0; attempt < 50; attempt++) {
      if (server.exitCode !== null)
        throw new Error("Production test server exited");
      try {
        const response = await fetch(origin, {
          signal: AbortSignal.timeout(1000),
        });
        if (response.ok) return { server, stop };
      } catch {}
      await pause(100);
    }
    throw new Error("Production test server did not start");
  } catch (error) {
    await stop();
    throw error;
  }
}

function client(initialCookie) {
  const cookies = new Map(initialCookie ? [initialCookie] : []);
  async function request(path, options = {}) {
    const {
      method = "GET",
      body,
      status = 200,
      headerOrigin = origin,
      raw = false,
      html = false,
    } = options;
    const headers = new Headers(options.headers);
    if (cookies.size)
      headers.set(
        "cookie",
        [...cookies].map(([name, value]) => `${name}=${value}`).join("; "),
      );
    if (method !== "GET") {
      headers.set("origin", headerOrigin);
      headers.set("x-interview-request", "1");
    }
    if (body)
      headers.set(
        "content-type",
        raw ? "application/x-www-form-urlencoded" : "application/json",
      );
    const response = await fetch(origin + path, {
      method,
      headers,
      body: raw ? body : body && JSON.stringify(body),
      redirect: "manual",
      signal: AbortSignal.timeout(15000),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [name, value] = cookie.split(";")[0].split(/=(.*)/s);
      if (value) cookies.set(name, value);
      else cookies.delete(name);
    }
    assert.equal(response.status, status, `${method} ${path}`);
    if (
      path.startsWith("/api/interview/") ||
      path.startsWith("/api/admin/interview/")
    ) {
      assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    }
    return html ? response.text() : response.json();
  }
  request.sessionCookie = (suffix = ".session-token") =>
    [...cookies].find(([name]) => name.endsWith(suffix));
  return request;
}

function requiredAnswers(form) {
  const answers = {};
  for (const { fields } of form.rubric.sections) {
    for (const field of fields) {
      if (field.kind === "points" && field.required)
        answers[field.id] = field.min;
      if (field.kind === "boolean" && field.required) answers[field.id] = false;
      if (field.kind === "choice" && field.required)
        answers[field.id] = field.options[0].id;
    }
  }
  return answers;
}

module.exports = {
  adminPassword,
  client,
  fixtureEnv,
  origin,
  requiredAnswers,
  startProduction,
};
