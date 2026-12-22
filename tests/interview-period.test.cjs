const assert = require("node:assert/strict");
const { test } = require("node:test");
const { load } = require("./helpers/interview-db.cjs");

const time = load("src/lib/interview/time.ts");

test("New York wall times, display labels and midnight use EST and EDT", () => {
  const winter = time.parseNewYorkDateTime("2027-01-16", "09:00");
  const summer = time.parseNewYorkDateTime("2027-07-17", "09:00");
  assert.equal(winter.toISOString(), "2027-01-16T14:00:00.000Z");
  assert.equal(summer.toISOString(), "2027-07-17T13:00:00.000Z");
  assert.match(time.formatInterviewDateTime(winter), /9:00 AM EST \(New York\)$/);
  assert.match(time.formatInterviewDateTime(summer), /9:00 AM EDT \(New York\)$/);
  assert.equal(time.candidateAccessEnd("2027-01-16").toISOString(), "2027-01-17T05:00:00.000Z");
  assert.equal(time.candidateAccessEnd("2027-07-17").toISOString(), "2027-07-18T04:00:00.000Z");
  assert.equal(time.candidateAccessEnd("2027-12-31").toISOString(), "2028-01-01T05:00:00.000Z");
  assert.equal(time.newYorkWeekStart("2027-07-19T02:00:00Z"), "2027-07-12");
});

test("both DST transitions reject ambiguous or nonexistent wall times and grids crossing them", () => {
  assert.throws(() => time.parseNewYorkDateTime("2027-03-14", "02:30"), /does not exist/);
  assert.throws(() => time.parseNewYorkDateTime("2027-11-07", "01:30"), /ambiguous/);
  assert.throws(() => time.openDaySlots("2027-03-14", "00:30", "04:00", 30), /daylight saving/);
  assert.throws(() => time.openDaySlots("2027-11-07", "00:30", "03:00", 30), /daylight saving/);
  assert.equal(time.parseNewYorkDateTime("2027-03-14", "03:00").toISOString(), "2027-03-14T07:00:00.000Z");
  assert.equal(time.parseNewYorkDateTime("2027-11-07", "02:00").toISOString(), "2027-11-07T07:00:00.000Z");
});

test("period geometry uses inclusive dates and full slots on explicitly open days", () => {
  const { buildPeriodGeometry, savePeriodSchema } = load("database/db/models/interview/period.ts");
  const request = {
    action: "create", name: "Weekend sessions", startDate: "2027-01-16", endDate: "2027-01-18",
    startTime: "09:00", endTime: "10:15", openDates: ["2027-01-18", "2027-01-16"],
  };
  const parsed = savePeriodSchema.parse(request);
  assert.equal(parsed.slotDurationMinutes, 30);
  assert.equal(savePeriodSchema.parse({ ...request, bufferTimeMinutes: 5 }).bufferTimeMinutes, 5);
  for (const invalid of [-1, 1.5, "5"]) {
    assert.equal(savePeriodSchema.safeParse({ ...request, bufferTimeMinutes: invalid }).success, false);
  }
  const { days } = buildPeriodGeometry(parsed);
  assert.deepEqual(days.map(({ date }) => date), ["2027-01-16", "2027-01-18"]);
  assert.deepEqual(days[0].slots.map(({ startsAt, endsAt }) => [startsAt.toISOString(), endsAt.toISOString()]), [
    ["2027-01-16T14:00:00.000Z", "2027-01-16T14:30:00.000Z"],
    ["2027-01-16T14:30:00.000Z", "2027-01-16T15:00:00.000Z"],
  ]);
  const mixed = savePeriodSchema.parse({ ...request, slotDurationMinutes: 25, softwareDeveloperSlotDurationMinutes: 40 });
  assert.deepEqual(buildPeriodGeometry(mixed).days[0].slots.map(({ role, startsAt, endsAt }) => [
    role, startsAt.toISOString().slice(11, 16), endsAt.toISOString().slice(11, 16),
  ]), [
    ["product_manager", "14:00", "14:25"],
    ["product_manager", "14:25", "14:50"],
    ["product_manager", "14:50", "15:15"],
    ["software_developer", "14:00", "14:40"],
  ]);
  for (const change of [
    { startDate: "2027-02-30" }, { endDate: "2027-02-30" }, { endTime: "08:30" },
    { openDates: ["2027-01-19"] }, { openDates: ["2027-01-16", "2027-01-16"] }, { slotDurationMinutes: 90 },
    { softwareDeveloperSlotDurationMinutes: 90 },
  ]) {
    assert.throws(() => buildPeriodGeometry({ ...parsed, ...change }), { status: 422 });
  }
});

function response() {
  return {
    statusCode: 200, body: undefined, headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test("availability route checks feature, method, authentication, origin and strict body before saving", async (t) => {
  const vars = { INTERVIEW_FEATURE_ENABLED: process.env.INTERVIEW_FEATURE_ENABLED, INTERVIEW_PORTAL_ORIGIN: process.env.INTERVIEW_PORTAL_ORIGIN };
  t.after(() => {
    for (const [name, value] of Object.entries(vars)) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  process.env.INTERVIEW_FEATURE_ENABLED = "false";
  process.env.INTERVIEW_PORTAL_ORIGIN = "https://build.example.test";
  const { default: handler } = load("src/pages/api/interview/availability.ts");
  const sessions = load("database/db/models/interview/sessions.ts");
  const availability = load("database/db/models/interview/availability.ts");
  const fixture = require("./fixtures/interview-contract.json").availability;
  let principal = null;
  t.mock.method(sessions, "getPortalSession", async () => principal);
  t.mock.method(availability, "replaceAvailability", async (current, input) => {
    assert.equal(current, principal);
    assert.deepEqual(input, fixture.request);
    return fixture.saved;
  });
  const allowed = { origin: "https://build.example.test", "x-interview-request": "1" };
  const invoke = async (method, headers = allowed, body = fixture.request) => {
    const res = response();
    await handler({ method, headers, body }, res);
    assert.equal(res.headers["Cache-Control"], "no-store");
    return res;
  };
  assert.equal((await invoke("PUT")).statusCode, 404);
  process.env.INTERVIEW_FEATURE_ENABLED = "true";
  assert.equal((await invoke("POST")).statusCode, 405);
  assert.equal((await invoke("GET")).statusCode, 401);
  principal = { kind: "candidate", participationId: "pm-app", periodId: "winter", role: "product_manager" };
  assert.equal((await invoke("PUT", { ...allowed, origin: "https://other.example.test" })).statusCode, 403);
  assert.equal((await invoke("PUT", allowed, { ...fixture.request, participationId: "another-app" })).statusCode, 422);
  assert.equal((await invoke("PUT", allowed, { ...fixture.request, slotIds: [] })).statusCode, 422);
  assert.equal((await invoke("PUT", allowed, { ...fixture.request, slotIds: ["nine", "nine"] })).statusCode, 422);
  const success = await invoke("PUT");
  assert.equal(success.statusCode, 200);
  assert.deepEqual(success.body, fixture.saved);
  assert.equal(availability.replaceAvailability.mock.callCount(), 1);
});
