const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { Prisma } = require("@prisma/client");
const zod = require("zod");
const { load } = require("./helpers/interview-db.cjs");

// Execute the real TypeScript modules against in-memory Prisma and HTTP doubles.
// No live database, Resend account, credentials, or additional test runner needed.
function loadTypeScript(relativePath, dependencies, globals = {}) {
  const filename = path.join(__dirname, "..", relativePath);
  const source = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
    compilerOptions: {
      target: ts.ScriptTarget.ES2020,
      module: ts.ModuleKind.CommonJS,
    },
  }).outputText;
  const exports = {};
  vm.runInNewContext(
    source,
    {
      exports,
      require(id) {
        if (!(id in dependencies))
          throw new Error(`Unexpected dependency: ${id}`);
        return dependencies[id];
      },
      console: { error() {} },
      ...globals,
    },
    { filename },
  );
  return exports;
}

const candidate = {
  id: "candidate-1",
  role: "software_developer",
  fullName: "Alex $& Doe",
  email: "alex@example.com",
};
const template = {
  subject: "Welcome {{firstName}}",
  body: "Hi {{fullName}}: {{position}} / {{email}}",
};
const identityKey = ({ role, applicationId, kind }) =>
  `${role}:${applicationId}:${kind}`;

function emailHarness({
  responses = [200],
  failSentWrite = false,
  applicants = [candidate],
  initialDeliveries = [],
} = {}) {
  const records = new Map(
    initialDeliveries.map((record) => [identityKey(record), { ...record }]),
  );
  const calls = [];
  let sequence = 100;
  const updatedAt = () => new Date(++sequence * 1000);
  const findById = (id) =>
    [...records.values()].find((record) => record.id === id);
  const copy = (record) => (record ? { ...record } : null);
  const stages = new Map(applicants.map((entry) => [entry.id, "INTERVIEW"]));
  const applicationModel = (role) => ({
    findUnique: async ({ where }) =>
      stages.has(where.id) ? { stage: stages.get(where.id) } : null,
    findMany: async ({ where }) =>
      applicants.filter(
        (entry) => entry.role === role && stages.get(entry.id) === where.stage,
      ),
  });
  const prisma = {
    softwareDeveloper: applicationModel("software_developer"),
    productManager: applicationModel("product_manager"),
    atsEmailTemplate: { findMany: async () => [] },
    atsEmailDelivery: {
      findUnique: async ({ where }) =>
        copy(records.get(identityKey(where.role_applicationId_kind))),
      findMany: async ({ where }) =>
        [...records.values()]
          .filter((record) => record.kind === where.kind)
          .map(copy),
      create: async ({ data }) => {
        const key = identityKey(data);
        if (records.has(key))
          throw new Prisma.PrismaClientKnownRequestError("duplicate", {
            code: "P2002",
            clientVersion: "test",
          });
        const record = {
          ...data,
          id: `delivery-${sequence}`,
          updatedAt: updatedAt(),
        };
        records.set(key, record);
        return copy(record);
      },
      updateMany: async ({ where, data }) => {
        const record = findById(where.id);
        if (!record || record.status !== where.status) return { count: 0 };
        Object.assign(record, data, { updatedAt: updatedAt() });
        return { count: 1 };
      },
      update: async ({ where, data }) => {
        if (failSentWrite && data.status === "sent")
          throw new Error("database unavailable");
        const record = findById(where.id);
        Object.assign(record, data, { updatedAt: updatedAt() });
        return copy(record);
      },
    },
  };
  const env = {
    RESEND_API_KEY: "test-key",
    ATS_FROM_EMAIL: "BUILD <build@example.com>",
  };
  const api = loadTypeScript(
    "database/db/models/ats-email.ts",
    {
      "@prisma/client": { Prisma },
      "node:crypto": require("node:crypto"),
      zod,
      "../prisma": { prisma },
      "../../../src/lib/email-format": load("src/lib/email-format.ts"),
      "../../../src/types/ats": {
        ROLE_LABELS: {
          software_developer: "Software Developer",
          product_manager: "Product Manager",
        },
      },
    },
    {
      process: { env },
      AbortController,
      setTimeout(callback, delay) {
        if (delay === 550) {
          queueMicrotask(callback);
          return 0;
        }
        return setTimeout(callback, delay);
      },
      clearTimeout,
      fetch: async (_url, options) => {
        calls.push(options);
        const response = responses.shift();
        if (response instanceof Error) throw response;
        assert.equal(
          typeof response,
          "number",
          "Every HTTP request must have a planned response",
        );
        return {
          ok: response === 200,
          status: response,
          json: async () => ({ id: "provider-id" }),
        };
      },
    },
  );
  return { api, calls, records, prisma, stages, env };
}

function responseRecorder() {
  return {
    statusCode: 200,
    body: undefined,
    headers: {},
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
  };
}

function adminHandler(filename, authenticated, emailApi) {
  const guard = loadTypeScript("src/server/admin-access.ts", {
    "next-auth/next": {
      getServerSession: async () =>
        authenticated ? { user: { id: "admin" } } : null,
    },
    "../pages/api/auth/[...nextauth]": { authOptions: {} },
  });
  return loadTypeScript(`src/pages/api/admin/ats/${filename}.ts`, {
    "../../../../server/admin-access": guard,
    "../../../../server/interview/feature": { interviewsEnabled: () => false },
    "../../../../server/interview/http": {
      allowMethods(req, res, methods) {
        if (methods.includes(req.method)) return true;
        res.setHeader("Allow", methods.join(", "));
        res.status(405).json({ error: "Method not allowed" });
        return false;
      },
    },
    "../../../../../database/db/models/interview/invitations": {},
    "../../../../../database/db/models/ats-email": emailApi,
    zod,
  }).default;
}

test("concurrent notification claims send once; later attempts skip sent records", async () => {
  const h = emailHarness();
  const results = await Promise.all([
    h.api.deliverCandidateEmail(candidate, "interview", template),
    h.api.deliverCandidateEmail(candidate, "interview", template),
  ]);
  assert.deepEqual(results.sort(), ["sent", "skipped"]);
  assert.equal(
    await h.api.deliverCandidateEmail(candidate, "interview", template),
    "skipped",
  );
  assert.equal(h.calls.length, 1);
  assert.equal([...h.records.values()][0].status, "sent");
});

test("definitively rejected email retries its frozen payload and idempotency key", async () => {
  const h = emailHarness({ responses: [429, 200] });
  assert.equal(
    await h.api.deliverCandidateEmail(candidate, "interview", template),
    "failed",
  );
  h.env.RESEND_API_KEY = "updated-key";
  assert.equal(
    await h.api.deliverCandidateEmail(candidate, "interview", {
      subject: "Changed",
      body: "Changed",
    }),
    "sent",
  );
  assert.equal(h.calls[0].body, h.calls[1].body);
  assert.equal(h.calls[1].headers.Authorization, "Bearer updated-key");
  assert.equal(
    h.calls[0].headers["Idempotency-Key"],
    h.calls[1].headers["Idempotency-Key"],
  );
});

test("formatted templates send safe HTML and plain text and keep both across retries", async () => {
  const h = emailHarness({ responses: [429, 200] });
  const applicant = { ...candidate, fullName: 'Alex <img src=x> **example**' };
  h.stages.set(applicant.id, "OFFER");
  const rich = { ...template, body: "**Hi {{fullName}}**\n- <u>Read the details</u>\n- Reply to confirm" };
  assert.equal(await h.api.deliverCandidateEmail(applicant, "offer", rich), "failed");
  const payload = JSON.parse(h.calls[0].body);
  assert.equal(payload.text, 'Hi Alex <img src=x> **example**\n- Read the details\n- Reply to confirm');
  assert.match(payload.html, /<strong>Hi Alex &lt;img src=x&gt; \*\*example\*\*<\/strong>/);
  assert.match(payload.html, /<ul><li><u>Read the details<\/u><\/li><li>Reply to confirm<\/li><\/ul>/);
  assert.equal(await h.api.deliverCandidateEmail(applicant, "offer", template), "sent");
  assert.deepEqual(JSON.parse(h.calls[1].body), payload);
});

test("a rejected send can retry with the current sender and a new idempotency key", async () => {
  const h = emailHarness({ responses: [403, 200] });
  assert.equal(
    await h.api.deliverCandidateEmail(candidate, "interview", template),
    "failed",
  );
  h.env.ATS_FROM_EMAIL = "BUILD <recruiting@buildumass.com>";
  const results = await Promise.all([
    h.api.deliverCandidateEmail(candidate, "interview", template),
    h.api.deliverCandidateEmail(candidate, "interview", template),
  ]);
  assert.deepEqual(results.sort(), ["sent", "skipped"]);
  assert.equal(h.calls.length, 2);
  assert.equal(JSON.parse(h.calls[1].body).from, h.env.ATS_FROM_EMAIL);
  assert.equal([...h.records.values()][0].sender, h.env.ATS_FROM_EMAIL);
  assert.notEqual(
    h.calls[0].headers["Idempotency-Key"],
    h.calls[1].headers["Idempotency-Key"],
  );
});

for (const [label, response] of [
  ["server error", 500],
  ["idempotency conflict", 409],
  ["lost network response", new Error("network")],
]) {
  test(`${label} becomes uncertain and is never automatically resent`, async () => {
    const h = emailHarness({ responses: [response] });
    assert.equal(
      await h.api.deliverCandidateEmail(candidate, "interview", template),
      "uncertain",
    );
    assert.equal(
      await h.api.deliverCandidateEmail(candidate, "interview", template),
      "uncertain",
    );
    assert.equal(h.calls.length, 1);
  });
}

test("provider acceptance followed by database failure cannot cause duplicate mail", async () => {
  const h = emailHarness({ failSentWrite: true });
  assert.equal(
    await h.api.deliverCandidateEmail(candidate, "interview", template),
    "uncertain",
  );
  assert.equal(
    await h.api.deliverCandidateEmail(candidate, "interview", template),
    "uncertain",
  );
  assert.equal(h.calls.length, 1);
});

test("candidate moved out of the notification stage is skipped before a claim", async () => {
  const h = emailHarness({ responses: [] });
  h.stages.set(candidate.id, "FINAL_REVIEW");
  assert.equal(
    await h.api.deliverCandidateEmail(candidate, "interview", template),
    "skipped",
  );
  assert.equal(h.records.size, 0);
  assert.equal(h.calls.length, 0);
});

test("batch limit and oldest-failure rotation prevent retry starvation", async () => {
  const applicants = Array.from({ length: 11 }, (_, index) => ({
    ...candidate,
    id: `candidate-${index}`,
    email: `alex${index}@example.com`,
  }));
  const initialDeliveries = applicants.map((applicant, index) => ({
    id: `initial-${index}`,
    role: applicant.role,
    applicationId: applicant.id,
    kind: "interview",
    status: "failed",
    sender: "BUILD <build@example.com>",
    recipient: applicant.email,
    subject: "Interview",
    body: "Invitation",
    updatedAt: new Date(index + 1),
  }));
  const h = emailHarness({
    applicants,
    initialDeliveries,
    responses: Array(20).fill(429),
  });
  const first = await h.api.sendStageNotifications("interview");
  assert.equal(first.failed, 10);
  assert.equal(first.remaining, 1);
  assert.equal(h.calls.length, 10);
  const second = await h.api.sendStageNotifications("interview");
  assert.equal(second.failed, 10);
  assert.equal(JSON.parse(h.calls[10].body).to[0], applicants[10].email);
});

test("template rendering preserves literal dollar signs and validates four unique role/kind pairs", () => {
  const h = emailHarness();
  assert.equal(
    h.api.renderEmailTemplate("{{fullName}} {{position}}", candidate),
    "Alex $& Doe Software Developer",
  );
  const templates = h.api.getDefaultEmailTemplates();
  const interviewBody = "Hi {{firstName}}, use {{ code }}.";
  assert.equal(h.api.renderEmailTemplate(interviewBody, candidate, "0012345"), "Hi Alex, use 0012345.");
  assert.equal(h.api.renderEmailTemplate(interviewBody, candidate), "Hi Alex, use .");
  assert.equal(h.api.emailTemplateSchema.safeParse({ ...templates[0], body: interviewBody }).success, true);
  assert.equal(h.api.emailTemplateSchema.safeParse({ ...templates[1], body: interviewBody }).success, false);
  assert.equal(h.api.emailTemplateSchema.safeParse({ ...templates[0], subject: "{{code}}" }).success, false);
  assert.equal(
    h.api.emailTemplatesSchema.safeParse({ templates }).success,
    true,
  );
  assert.equal(
    h.api.emailTemplatesSchema.safeParse({
      templates: Array(4).fill(templates[0]),
    }).success,
    false,
  );
  for (const body of ["{{unknown}}", "{{firstName}", "{{{firstName}}}", "{{first{{code}}Name}}"]) {
    assert.equal(
      h.api.emailTemplatesSchema.safeParse({
        templates: [{ ...templates[0], body }, ...templates.slice(1)],
      }).success,
      false,
    );
  }
  assert.equal(
    h.api.emailTemplatesSchema.safeParse({
      templates: [
        { ...templates[0], subject: "Subject\nBcc: another@example.com" },
        ...templates.slice(1),
      ],
    }).success,
    false,
  );
});

for (const filename of ["templates", "notifications"]) {
  test(`${filename} endpoint requires authentication and rejects unsupported methods`, async () => {
    const h = emailHarness();
    const denied = responseRecorder();
    await adminHandler(
      filename,
      false,
      h.api,
    )({ method: "POST", body: {} }, denied);
    assert.equal(denied.statusCode, 401);
    const badMethod = responseRecorder();
    await adminHandler(
      filename,
      true,
      h.api,
    )({ method: "DELETE", body: {} }, badMethod);
    assert.equal(badMethod.statusCode, 405);
    assert.ok(badMethod.headers.Allow);
    assert.equal(h.calls.length, 0);
  });
}

test("notification endpoint validates kind and reports missing configuration without sending", async () => {
  const h = emailHarness();
  const handler = adminHandler("notifications", true, h.api);
  const invalid = responseRecorder();
  await handler({ method: "POST", body: { kind: "confirmation" } }, invalid);
  assert.equal(invalid.statusCode, 400);
  delete h.env.ATS_FROM_EMAIL;
  const unconfigured = responseRecorder();
  await handler({ method: "POST", body: { kind: "interview" } }, unconfigured);
  assert.equal(unconfigured.statusCode, 503);
  assert.equal(h.calls.length, 0);
});

test("template endpoint rejects duplicate templates before any write", async () => {
  const h = emailHarness();
  const handler = adminHandler("templates", true, h.api);
  const res = responseRecorder();
  await handler(
    {
      method: "PUT",
      body: { templates: Array(4).fill(h.api.getDefaultEmailTemplates()[0]) },
    },
    res,
  );
  assert.equal(res.statusCode, 400);
});

for (const [filename, role, model] of [
  ["software-developer", "software_developer", "softwareDeveloper"],
  ["product-manager", "product_manager", "productManager"],
]) {
  test(`${filename} submission returns 201 after persistence even when confirmation delivery fails`, async () => {
    const h = emailHarness({ responses: [new Error("network unavailable")] });
    let saved = false;
    const handler = loadTypeScript(
      `src/pages/api/applications/${filename}.ts`,
      {
        "../../../../database/db/prisma": {
          prisma: {
            [model]: {
              create: async ({ data }) => {
                saved = true;
                return { ...data, id: candidate.id };
              },
            },
          },
        },
        "../../../../database/db/models/ats-email": {
          sendApplicationConfirmation: async (application) => {
            assert.equal(
              saved,
              true,
              "application must commit before email delivery",
            );
            assert.equal(application.role, role);
            return h.api.sendApplicationConfirmation(application);
          },
        },
      },
    ).default;
    const body = {
      ...candidate,
      graduatingYear: 2028,
      majors: "CS",
      resumeLink: "https://example.com/resume",
      hoursPerWeek: 5,
      availability: "Monday",
      previouslyApplied: false,
      whyBuild: "Build useful tools",
      projectExperience: "Project",
      technologyToLearn: "TypeScript",
      confidenceGit: 3,
      confidenceCloud: 3,
      confidenceDatabase: 3,
      leadershipExperience: "Team",
      excitingTechnology: "Technology",
    };
    const res = responseRecorder();
    await handler({ method: "POST", body }, res);
    assert.equal(res.statusCode, 201);
    assert.equal(res.body.success, true);
    assert.equal(h.calls.length, 1);
    assert.equal([...h.records.values()][0].status, "uncertain");
  });
}
