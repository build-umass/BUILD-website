const assert = require("node:assert/strict");
const { test } = require("node:test");
const { load } = require("./helpers/interview-db.cjs");

const rubrics = load("database/db/models/interview/rubrics.ts");
const evaluations = load("database/db/models/interview/evaluations.ts");
const { rubricMaximum } = load("src/lib/interview/rubric.ts");

function requiredAnswers(rubric, scoredValue, juniorEligible = false) {
  return Object.fromEntries(
    evaluations
      .allowedRubric(rubric, juniorEligible)
      .sections.flatMap(({ fields }) => fields)
      .filter(({ required }) => required)
      .map((field) => [
        field.id,
        field.kind === "points"
          ? scoredValue(field)
          : field.kind === "boolean"
            ? false
            : field.kind === "choice"
              ? field.options[0].id
              : "Text",
      ]),
  );
}

test("seed rubrics have immutable stable role IDs, preconfigured role maxima, and valid defaults", () => {
  const pm = rubrics.initialRubric("product_manager");
  const sd = rubrics.initialRubric("software_developer");
  assert.equal(pm.version, 1);
  assert.equal(sd.version, 1);
  assert.notEqual(pm.id, sd.id);
  assert.equal(rubrics.initialRubric("product_manager").id, pm.id);
  for (const [rubric, max] of [
    [pm, 32],
    [sd, 24],
  ]) {
    const { sections } = rubric;
    assert.equal(
      rubrics.rubricDefinitionSchema.safeParse({ sections }).success,
      true,
    );
    assert.equal(rubricMaximum(rubric), max);
    assert.equal(
      evaluations.scoreEvaluation(rubric, false, {
        ...requiredAnswers(rubric, ({ max }) => max),
        bonus: 2,
      }),
      max,
    );
    assert.equal(
      evaluations.scoreEvaluation(
        rubric,
        false,
        requiredAnswers(rubric, () => 0),
      ),
      0,
    );
  }
});

test("junior options, role-specific fields, required answers and numeric ranges are validated server side", () => {
  const pm = rubrics.initialRubric("product_manager");
  const sd = rubrics.initialRubric("software_developer");
  const answers = requiredAnswers(sd, () => 0);
  const juniorAnswer = {
    ...answers,
    "technical-selection": "binary-tree-level",
  };
  assert.throws(() => evaluations.scoreEvaluation(sd, false, juniorAnswer), {
    status: 422,
    code: "INVALID_EVALUATION",
    details: {
      fields: { "technical-selection": ["Choose an available option"] },
    },
  });
  assert.equal(evaluations.scoreEvaluation(sd, true, juniorAnswer), 0);
  assert.equal(
    evaluations
      .allowedRubric(sd, false)
      .sections.flatMap(({ fields }) => fields)
      .find(({ id }) => id === "technical-selection")
      .options.some(({ juniorOnly }) => juniorOnly),
    false,
  );
  assert.throws(
    () =>
      evaluations.scoreEvaluation(sd, false, {
        ...answers,
        "behavior-q1": 1.5,
      }),
    { status: 422 },
  );
  assert.throws(
    () =>
      evaluations.scoreEvaluation(sd, false, { ...answers, "behavior-q1": 3 }),
    { status: 422 },
  );
  assert.throws(
    () =>
      evaluations.scoreEvaluation(sd, false, {
        ...answers,
        "monday-7": undefined,
      }),
    { status: 422 },
  );
  assert.throws(() => evaluations.scoreEvaluation(pm, false, answers), {
    status: 422,
  });
  assert.equal(
    evaluations.evaluationSubmissionSchema.parse({ answers }).interviewNotes,
    "",
  );
  assert.equal(
    evaluations.evaluationSubmissionSchema.parse({
      answers,
      interviewNotes: "One\nTwo",
    }).interviewNotes,
    "One\nTwo",
  );
  assert.equal(
    evaluations.evaluationSubmissionSchema.safeParse({
      answers,
      interviewNotes: "a".repeat(20001),
    }).success,
    false,
  );
});

test("rubric edits reject ambiguous IDs, inverted points and required junior-only questions", () => {
  const valid = {
    id: "p",
    label: "Points",
    required: true,
    kind: "points",
    min: 0,
    max: 2,
  };
  const parse = (fields) =>
    rubrics.rubricDefinitionSchema.safeParse({
      sections: [{ id: "s", label: "Section", fields }],
    });
  assert.equal(parse([valid]).success, true);
  assert.equal(parse([valid, valid]).success, false);
  assert.equal(parse([{ ...valid, min: 3 }]).success, false);
  const junior = {
    id: "question",
    label: "Question",
    required: true,
    kind: "choice",
    options: [{ id: "junior", label: "Junior", juniorOnly: true }],
  };
  assert.equal(parse([junior]).success, false);
  assert.equal(parse([{ ...junior, required: false }]).success, true);
});

function response() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    status(code) {
      this.statusCode = code;
      return this;
    },
    setHeader(name, value) {
      this.headers[name] = value;
    },
    json(body) {
      this.body = body;
      return this;
    },
  };
}

test("scoring routes gate cookies and roles, verify write origin and reject caller-supplied actor and scoring totals", async (t) => {
  const variables = ["INTERVIEW_FEATURE_ENABLED", "INTERVIEW_PORTAL_ORIGIN"];
  const previous = variables.map((key) => [key, process.env[key]]);
  t.after(() =>
    previous.forEach(([key, value]) =>
      value === undefined
        ? delete process.env[key]
        : (process.env[key] = value),
    ),
  );
  process.env.INTERVIEW_FEATURE_ENABLED = "false";
  process.env.INTERVIEW_PORTAL_ORIGIN = "https://build.example.test";
  const sessions = load("database/db/models/interview/sessions.ts");
  const { default: start } = load(
    "src/pages/api/interview/bookings/[id]/start.ts",
  );
  const { default: submit } = load(
    "src/pages/api/interview/bookings/[id]/evaluation.ts",
  );
  const guards = load("src/server/interview/http.ts");
  let principal = null;
  t.mock.method(sessions, "getPortalSession", async () => principal);
  t.mock.method(
    evaluations,
    "startInterview",
    async (actor, bookingId, body) => {
      assert.equal(actor, principal);
      assert.deepEqual(body, { expectedVersion: 1, confirm: true });
      if (bookingId !== "booking")
        throw new guards.InterviewError(
          404,
          "BOOKING_NOT_FOUND",
          "Interview booking not found",
        );
      return { status: "IN_PROGRESS", form: {} };
    },
  );
  t.mock.method(
    evaluations,
    "submitEvaluation",
    async (actor, bookingId, body) => {
      assert.equal(actor, principal);
      assert.equal(bookingId, "booking");
      assert.deepEqual(body, {
        answers: { first: 0, second: false },
        interviewNotes: "",
      });
      return { status: "COMPLETED", result: { bookingId } };
    },
  );
  const headers = {
    origin: "https://build.example.test",
    "x-interview-request": "1",
  };
  async function request(handler, body, overrides = {}) {
    const res = response();
    await handler(
      { method: "POST", query: { id: "booking" }, headers, body, ...overrides },
      res,
    );
    assert.equal(res.headers["Cache-Control"], "no-store");
    return res;
  }
  const startBody = { expectedVersion: 1, confirm: true };
  assert.equal((await request(start, startBody)).statusCode, 404);
  process.env.INTERVIEW_FEATURE_ENABLED = "true";
  assert.equal(
    (await request(start, startBody, { method: "GET" })).statusCode,
    405,
  );
  assert.equal((await request(start, startBody)).statusCode, 401);
  principal = { kind: "candidate" };
  assert.equal((await request(start, startBody)).statusCode, 403);
  principal = { kind: "interviewer", interviewerId: "qualified" };
  assert.equal(
    (
      await request(start, startBody, {
        headers: { ...headers, origin: "https://other.example.test" },
      })
    ).statusCode,
    403,
  );
  assert.equal(
    (
      await request(start, {
        ...startBody,
        interviewerId: "another-interviewer",
      })
    ).statusCode,
    422,
  );
  assert.equal(
    (await request(start, startBody, { query: { id: "inaccessible" } }))
      .statusCode,
    404,
  );
  assert.equal((await request(start, startBody)).statusCode, 200);
  const submission = { answers: { first: 0, second: false } };
  assert.equal(
    (await request(submit, { ...submission, points: 100 })).statusCode,
    422,
  );
  assert.equal((await request(submit, submission)).statusCode, 200);
});
