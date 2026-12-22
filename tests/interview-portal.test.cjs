const assert = require("node:assert/strict");
const { test } = require("node:test");
const { load } = require("./helpers/interview-db.cjs");
const fixture = require("./fixtures/interview-contract.json");

const {
  calendarDays,
  calendarTimeRange,
  layoutCalendarWeek,
  portalWeekStart,
  scheduleHref,
  scoringHref,
  weekDays,
  weekLabel,
} = load("src/components/interview/portal-calendar.ts");
const { PortalRequestError, portalRequest } = load(
  "src/components/interview/portal-client.ts",
);
const { availabilityRange, availabilityWindows } = load("src/components/interview/availability-calendar.ts");
const { buildAvailabilityCells, cellsForAvailabilitySlots, slotsForAvailabilityCells } = load("database/db/models/interview/availability-cells.ts");

test("interview week links accept only New York Mondays and preserve the return week", () => {
  assert.equal(portalWeekStart("2027-03-08", "2027-01-11"), "2027-03-08");
  for (const invalid of [
    "2027-03-14",
    "2027-02-29",
    "2027-01",
    ["2027-03-08"],
    undefined,
  ]) {
    assert.equal(portalWeekStart(invalid, "2027-01-11"), "2027-01-11");
  }
  assert.equal(
    scheduleHref("2027-03-08"),
    "/interview?tab=schedule&weekStart=2027-03-08",
  );
  assert.equal(
    scoringHref("booking/id", "2027-03-08"),
    "/interview/score/booking%2Fid?weekStart=2027-03-08",
  );
  assert.equal(weekDays("2027-03-08").at(-1).date, "2027-03-14");
  assert.equal(
    weekLabel("2026-12-28", "2027-01-03"),
    "Dec 28, 2026 – Jan 3, 2027",
  );
});

test("the week retains its hourly grid without appointments", () => {
  const layout = layoutCalendarWeek([]);
  assert.equal(layout.startMinute, 8 * 60);
  assert.deepEqual(
    layout.hours.map(({ label }) => label),
    [
      "8 AM",
      "9 AM",
      "10 AM",
      "11 AM",
      "12 PM",
      "1 PM",
      "2 PM",
      "3 PM",
      "4 PM",
      "5 PM",
    ],
  );
  assert.equal(layout.byDate.size, 0);
});

test("a period calendar keeps only supplied dates and shows its hours on empty days", () => {
  const dates = ["2027-01-05", "2027-01-07"];
  assert.deepEqual(calendarDays(dates).map(({ date }) => date), dates);
  const layout = layoutCalendarWeek([], { startTime: "09:30", endTime: "11:15" });
  assert.deepEqual(layout.hours.map(({ label }) => label), ["9 AM", "10 AM", "11 AM"]);
  assert.equal(layout.byDate.size, 0);
});

test("availability drags snap to offered slots across the selected open dates", () => {
  const dates = ["2027-01-05", "2027-01-07"];
  const windows = availabilityWindows(dates.flatMap((date) =>
    [[0, "14:00", "14:30"], [1, "14:30", "15:00"], [2, "15:00", "15:30"]].map(([index, start, end]) => ({
      id: `${date}-${index}`,
      date,
      startsAt: `${date}T${start}:00Z`,
      endsAt: `${date}T${end}:00Z`,
    })),
  ));
  const start = { day: 0, minute: 9 * 60 + 12 };
  const end = { day: 1, minute: 9 * 60 + 45 };
  const included = ["2027-01-05-0", "2027-01-05-1", "2027-01-07-0", "2027-01-07-1"];
  assert.deepEqual(availabilityRange(dates, windows, start, end).map(({ id }) => id), included);
  assert.deepEqual(availabilityRange(dates, windows, end, start).map(({ id }) => id), included);
});

test("one availability grid saves every complete PM and SD slot covered by the selected times", () => {
  const date = "2027-01-05";
  const slot = (id, role, start, end) => ({
    id, role, date, startsAt: `${date}T${start}:00Z`, endsAt: `${date}T${end}:00Z`,
  });
  const slots = [
    slot("pm1", "product_manager", "14:00", "14:30"),
    slot("sd1", "software_developer", "14:00", "14:45"),
    slot("pm2", "product_manager", "14:30", "15:00"),
    slot("sd2", "software_developer", "14:45", "15:30"),
    slot("pm3", "product_manager", "15:00", "15:30"),
  ];
  const cells = buildAvailabilityCells([date], { startTime: "09:00", endTime: "10:30" });
  assert.equal(cells.length, 6);
  assert.ok(cells.every(({ startsAt, endsAt }) => Date.parse(endsAt) - Date.parse(startsAt) === 15 * 60_000));
  const now = new Date(`${date}T13:00:00Z`);
  const selected = new Set(cells.slice(0, 4).map(({ id }) => id));
  assert.deepEqual(slotsForAvailabilityCells(slots, selected, now), ["pm1", "sd1", "pm2"]);
  const booked = cellsForAvailabilitySlots(slots, new Set(["sd1"]));
  assert.deepEqual(booked, cells.slice(0, 3).map(({ id }) => id));
  assert.deepEqual(slotsForAvailabilityCells(slots, new Set(booked), now), ["pm1", "sd1"]);
  assert.deepEqual(slotsForAvailabilityCells(slots, selected, new Date(`${date}T14:01:00Z`)), ["pm2"]);
  const offQuarter = [slot("pm-offset", "product_manager", "14:07", "14:37")];
  assert.deepEqual(slotsForAvailabilityCells(offQuarter, new Set(cells.slice(0, 2).map(({ id }) => id)), now), []);
  assert.deepEqual(slotsForAvailabilityCells(offQuarter, new Set(cells.slice(0, 3).map(({ id }) => id)), now), ["pm-offset"]);
});

test("New York wall time sets the same position on either side of daylight saving", () => {
  const assignment = fixture.bookingStates[0];
  const before = {
    ...assignment,
    id: "before",
    slot: {
      ...assignment.slot,
      date: "2027-03-13",
      startsAt: "2027-03-13T14:30:00.000Z",
      endsAt: "2027-03-13T15:00:00.000Z",
    },
  };
  const after = {
    ...assignment,
    id: "after",
    slot: {
      ...assignment.slot,
      date: "2027-03-14",
      startsAt: "2027-03-14T13:30:00.000Z",
      endsAt: "2027-03-14T14:00:00.000Z",
    },
  };
  const { byDate, hours } = layoutCalendarWeek([after, before]);
  assert.equal(hours.length, layoutCalendarWeek([]).hours.length);
  for (const entry of [before, after]) {
    assert.deepEqual(byDate.get(entry.slot.date), [
      { assignment: entry, start: 570, end: 600, lane: 0, lanes: 1 },
    ]);
  }
  assert.match(calendarTimeRange(before.slot), /9:30–10:00\sAM EST/);
  assert.match(calendarTimeRange(after.slot), /9:30–10:00\sAM EDT/);
  assert.match(
    calendarTimeRange({
      ...before.slot,
      startsAt: "2027-03-13T16:30:00Z",
      endsAt: "2027-03-13T17:00:00Z",
    }),
    /11:30\sAM–12:00\sPM EST/,
  );
});

test("calendar expands for early and late interviews and places overlaps side by side", () => {
  const fixtureAssignment = fixture.bookingStates[0];
  const assignment = (id, startsAt, endsAt) => ({
    ...fixtureAssignment,
    id,
    slot: { ...fixtureAssignment.slot, startsAt, endsAt },
  });
  const early = assignment(
    "early",
    "2027-01-16T12:00:00Z",
    "2027-01-16T13:30:00Z",
  );
  const overlap = assignment(
    "overlap",
    "2027-01-16T13:00:00Z",
    "2027-01-16T14:00:00Z",
  );
  const late = assignment(
    "late",
    "2027-01-16T23:30:00Z",
    "2027-01-17T00:30:00Z",
  );
  const { startMinute, hours, byDate } = layoutCalendarWeek([
    late,
    early,
    overlap,
  ]);
  assert.equal(startMinute, 7 * 60);
  assert.equal(hours.at(-1).label, "7 PM");
  assert.deepEqual(
    byDate
      .get(fixtureAssignment.slot.date)
      .map(({ assignment, start, end, lane, lanes }) => [
        assignment.id,
        start,
        end,
        lane,
        lanes,
      ]),
    [
      ["early", 420, 510, 0, 2],
      ["overlap", 480, 540, 1, 2],
      ["late", 1110, 1170, 0, 1],
    ],
  );
});

test("portal writes send the origin guard header and keep leading zeroes as text", async (t) => {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    calls.push({ url, ...options });
    return Response.json(fixture.signIn.pm);
  });
  const session = await portalRequest("/api/interview/session", {
    method: "POST",
    body: fixture.signIn.candidate,
  });
  assert.deepEqual(session, fixture.signIn.pm);
  assert.equal(calls[0].credentials, "same-origin");
  assert.equal(calls[0].cache, "no-store");
  assert.equal(calls[0].headers["X-Interview-Request"], "1");
  assert.equal(calls[0].headers["Content-Type"], "application/json");
  assert.equal(JSON.parse(calls[0].body).code, "0123456");
  await portalRequest("/api/interview/session", { method: "DELETE" });
  assert.equal(calls[1].body, undefined);
  assert.equal(calls[1].headers["X-Interview-Request"], "1");
});

test("portal requests preserve stale or expired status and handle unavailable responses", async (t) => {
  const responses = [
    Response.json(fixture.errors.stale.body, { status: 409 }),
    Response.json(fixture.errors.unauthenticated.body, { status: 401 }),
    new Response("<h1>Server error</h1>", { status: 502 }),
  ];
  t.mock.method(globalThis, "fetch", async () => responses.shift());
  await assert.rejects(
    portalRequest("/api/interview/bookings/b1/start"),
    (error) =>
      error instanceof PortalRequestError &&
      error.status === 409 &&
      error.message === fixture.errors.stale.body.error,
  );
  await assert.rejects(portalRequest("/api/interview/session"), {
    status: 401,
  });
  await assert.rejects(portalRequest("/api/interview/me"), {
    status: 502,
    message: "Could not complete the request. Try again.",
  });
});
