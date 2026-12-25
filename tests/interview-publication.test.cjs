const assert = require("node:assert/strict");
const { test } = require("node:test");
const { load } = require("./helpers/interview-db.cjs");

const { validateAssignments } = load(
  "database/db/models/interview/booking-data.ts",
);
const { saveBookingSchema } = load("database/db/models/interview/bookings.ts");
const { previewRequestSchema } = load(
  "database/db/models/interview/previews.ts",
);
const { previewWorkload } = load("database/db/models/interview/preview-workload.ts");
const calendar = load("database/db/models/interview/portal-schedule.ts");
const prismaModel = load("database/db/prisma.ts");
const sessions = load("database/db/models/interview/sessions.ts");
const time = new Date("2027-01-04T14:00:00Z");
const assignment = {
  participationId: "pm-participation",
  interviewerId: "pm-interviewer",
  slotId: "nine",
};
const secondAssignment = {
  participationId: "sd-participation",
  interviewerId: "sd-interviewer",
  slotId: "nine",
};
const slots = [
  { id: "nine", startsAt: new Date("2027-01-04T14:30Z"), endsAt: new Date("2027-01-04T15:00Z") },
  { id: "ten", startsAt: new Date("2027-01-04T15:00Z"), endsAt: new Date("2027-01-04T15:30Z") },
  { id: "eleven", startsAt: new Date("2027-01-04T16:00Z"), endsAt: new Date("2027-01-04T16:30Z") },
  {
    id: "sd-long", role: "software_developer",
    startsAt: new Date("2027-01-04T14:50Z"), endsAt: new Date("2027-01-04T15:50Z"),
  },
];

function bookingInputs(conflicting = [], samePerson = true) {
  return {
    interviewParticipation: {
      async findMany({ where }) {
        assert.equal(where.periodId, "winter");
        assert.equal(where.autoSchedulingBlocked, false);
        return [
          {
            id: "pm-participation",
            personId: "same-person",
            role: "product_manager",
            selections: [{ slotId: "nine" }, { slotId: "ten" }, { slotId: "sd-long" }],
          },
          {
            id: "sd-participation",
            personId: samePerson ? "same-person" : "different-person",
            role: "software_developer",
            selections: [{ slotId: "nine" }, { slotId: "sd-long" }],
          },
        ];
      },
    },
    interviewRoster: {
      async findMany({ where }) {
        assert.equal(where.periodId, "winter");
        assert.equal(where.interviewer.disabledAt, null);
        return [
          {
            interviewerId: "pm-interviewer",
            interviewer: { permittedRoles: ["product_manager", "software_developer"] },
            selections: [{ slotId: "nine" }, { slotId: "ten" }, { slotId: "sd-long" }],
          },
          {
            interviewerId: "sd-interviewer",
            interviewer: { permittedRoles: ["software_developer"] },
            selections: [{ slotId: "nine" }, { slotId: "sd-long" }],
          },
        ];
      },
    },
    interviewSlot: {
      async findMany({ where }) {
        assert.deepEqual(where.startsAt, { gt: time });
        return slots.filter(({ id }) => where.id.in.includes(id));
      },
    },
    interviewBooking: {
      async findMany() {
        return conflicting;
      },
    },
  };
}

test("shared assignment validator rejects wrong-role, unavailable, duplicate and dual-applicant collisions", async () => {
  const run = (rows, tx = bookingInputs()) =>
    validateAssignments(tx, "winter", rows, time);
  const conflict = { status: 409, code: "BOOKING_CONFLICT" };
  await assert.rejects(
    run([{ ...assignment, interviewerId: "sd-interviewer" }]),
    conflict,
  );
  await assert.rejects(run([{ ...assignment, slotId: "eleven" }]), conflict);
  await assert.rejects(run([{ ...assignment, slotId: "yesterday" }]), conflict);
  await assert.rejects(
    run([assignment, { ...assignment, slotId: "ten" }]),
    conflict,
  );
  await assert.rejects(run([assignment, secondAssignment]), conflict);
  await assert.rejects(
    run(
      [assignment],
      bookingInputs([{ ...secondAssignment, personId: "same-person", slot: slots[0] }]),
    ),
    conflict,
  );
  const proposal = await run([
    { ...assignment, slotId: "ten", action: "assign" },
    secondAssignment,
  ]);
  assert.deepEqual(proposal, [
    {
      ...assignment,
      slotId: "ten",
      personId: "same-person",
      role: "product_manager",
    },
    {
      ...secondAssignment,
      personId: "same-person",
      role: "software_developer",
    },
  ]);
});

test("assignment validation checks slot roles and overlapping intervals for both resources", async () => {
  const conflict = { status: 409, code: "BOOKING_CONFLICT" };
  const sd = { ...secondAssignment, slotId: "sd-long" };
  const run = (rows, tx = bookingInputs()) => validateAssignments(tx, "winter", rows, time);
  await assert.rejects(run([{ ...assignment, slotId: "sd-long" }]), conflict);
  await assert.rejects(run([assignment, sd]), conflict);
  await assert.rejects(run([
    assignment,
    { ...sd, interviewerId: assignment.interviewerId },
  ], bookingInputs([], false)), conflict);
  await assert.rejects(run([assignment], bookingInputs([
    { ...sd, interviewerId: assignment.interviewerId, personId: "different-person", slot: slots[3] },
  ])), conflict);
});

test("assignment validation searches both sides of a booking for buffer conflicts", async () => {
  const proposed = { ...assignment, slotId: "ten" };
  const run = (start, end, personId, interviewerId) => {
    const tx = bookingInputs([{
      participationId: "another-application", personId, interviewerId,
      slot: { startsAt: new Date(`2027-01-04T${start}Z`), endsAt: new Date(`2027-01-04T${end}Z`) },
    }]);
    const findMany = tx.interviewBooking.findMany;
    tx.interviewBooking.findMany = ({ where }) => {
      assert.deepEqual(where.OR[1].slot, {
        startsAt: { lt: new Date("2027-01-04T15:35Z") },
        endsAt: { gt: new Date("2027-01-04T14:55Z") },
      });
      return findMany();
    };
    return validateAssignments(tx, "winter", [proposed], time, { bufferTimeMinutes: 5 });
  };
  const conflict = { status: 409, code: "BOOKING_CONFLICT" };
  await assert.rejects(run("14:29", "14:59", "other", "pm-interviewer"), conflict);
  await assert.rejects(run("15:31", "16:01", "same-person", "other"), conflict);
  assert.equal((await run("15:35", "16:05", "same-person", "other")).length, 1);
});

test("preview totals use actual minutes and count overlapping availability once", () => {
  const slot = (id, start, end) => ({
    id, date: "2027-01-04",
    startsAt: `2027-01-04T${start}:00Z`, endsAt: `2027-01-04T${end}:00Z`,
  });
  const interview = (time, graduatingYear, status = "PROPOSED") => ({
    graduatingYear,
    assignment: { id: time.id, candidateName: time.id, slot: time, status, role: "product_manager" },
  });
  const pm = slot("pm", "14:00", "14:30");
  const later = slot("later", "15:00", "15:30");
  const interviews = [interview(later, 2029, "SCHEDULED"), interview(pm, 2028)];
  assert.deepEqual(previewWorkload([pm, slot("sd", "14:00", "14:45")], interviews, 2027), {
    assignments: [interviews[1].assignment, interviews[0].assignment],
    bookedMinutes: 60,
    availableMinutes: 45,
    filledMinutes: 30,
    juniors: 1,
    seniors: 1,
  });
});

test("scheduling mutation schemas require confirmation and reject client-supplied preview assignments", () => {
  const cancel = {
    action: "cancel",
    bookingId: "booking",
    expectedVersion: 1,
    confirm: true,
  };
  assert.deepEqual(saveBookingSchema.parse(cancel), cancel);
  for (const change of [
    { confirm: false },
    { expectedVersion: 0 },
    { status: "COMPLETED" },
    { actorId: "other-session" },
  ]) {
    assert.equal(
      saveBookingSchema.safeParse({ ...cancel, ...change }).success,
      false,
    );
  }
  const publish = { action: "publish", previewId: "preview", inputRevision: 5 };
  assert.deepEqual(previewRequestSchema.parse(publish), publish);
  assert.equal(
    previewRequestSchema.safeParse({ ...publish, assignments: [assignment] })
      .success,
    false,
  );
});

test("interviewer calendar scopes to the session and applies New York week boundaries across DST", async (t) => {
  const owner = {
    kind: "interviewer",
    sessionId: "session",
    interviewerId: "interviewer",
    permittedRoles: ["product_manager"],
  };
  t.mock.method(sessions, "recheckPortalSession", async () => owner);
  const prisma = prismaModel.prisma;
  t.after(() => {
    prismaModel.prisma = prisma;
  });
  prismaModel.prisma = {
    $transaction: async (run) =>
      run({
        interviewBooking: {
          async findMany({ where }) {
            assert.equal(where.interviewerId, owner.interviewerId);
            assert.deepEqual(where.OR, [
              { status: "COMPLETED" },
              { role: { in: ["product_manager"] } },
            ]);
            assert.equal(
              where.slot.startsAt.gte.toISOString(),
              "2027-03-08T05:00:00.000Z",
            );
            assert.equal(
              where.slot.startsAt.lt.toISOString(),
              "2027-03-15T04:00:00.000Z",
            );
            return [
              {
                id: "visible",
                role: "product_manager",
                version: 1,
                status: "SCHEDULED",
                participation: {
                  productManager: {
                    fullName: "Example Candidate",
                    email: "private@example.test",
                  },
                },
                slot: {
                  id: "slot",
                  startsAt: new Date("2027-03-14T13:00:00Z"),
                  endsAt: new Date("2027-03-14T13:30:00Z"),
                  day: { date: "2027-03-14" },
                },
                evaluation: { interviewNotes: "private" },
              },
            ];
          },
        },
      }),
  };
  assert.throws(
    () => calendar.readInterviewWeek(owner, { weekStart: "2027-03-09" }),
    { status: 422 },
  );
  const result = await calendar.readInterviewWeek(owner, {
    weekStart: "2027-03-08",
  });
  assert.equal(result.weekEnd, "2027-03-14");
  assert.deepEqual(Object.keys(result.assignments[0]).sort(), [
    "candidateName",
    "id",
    "role",
    "slot",
    "status",
    "version",
  ]);
  assert.equal(result.assignments[0].candidateName, "Example Candidate");
});

test("admin booking routes keep closed periods accessible and require same-origin writes", async (t) => {
  const admin = load("src/server/admin-access.ts");
  const bookings = load("database/db/models/interview/bookings.ts");
  const { default: handler } = load(
    "src/pages/api/admin/interview/bookings.ts",
  );
  const previous = {
    flag: process.env.INTERVIEW_FEATURE_ENABLED,
    origin: process.env.INTERVIEW_PORTAL_ORIGIN,
  };
  t.after(() => {
    for (const [name, value] of [
      ["INTERVIEW_FEATURE_ENABLED", previous.flag],
      ["INTERVIEW_PORTAL_ORIGIN", previous.origin],
    ]) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
  });
  process.env.INTERVIEW_FEATURE_ENABLED = "true";
  process.env.INTERVIEW_PORTAL_ORIGIN = "https://build.example.test";

  t.mock.method(admin, "requireAdmin", async (_req, res) => {
    if (!res.allowAdmin) {
      res.status(401).json({ error: "Unauthorized" });
      return null;
    }
    return { adminSessionId: "leadership-session" };
  });
  const periods = [
    { id: "open", name: "Open round", isOpen: true },
    { id: "closed", name: "Closed round", isOpen: false },
  ];
  t.mock.method(bookings, "listBookingPeriods", async () => ({ periods }));
  t.mock.method(bookings, "listAdminBookings", async (periodId) => ({
    periodId,
    bookings: [],
  }));
  t.mock.method(bookings, "saveBooking", async (input, adminSessionId) => {
    assert.equal(adminSessionId, "leadership-session");
    assert.equal(input.action, "cancel");
    return { booking: { id: input.bookingId, status: "CANCELLED" } };
  });
  const invoke = async (req, allowAdmin = true) => {
    const res = {
      allowAdmin,
      statusCode: 200,
      headers: {},
      body: undefined,
      setHeader(name, value) {
        this.headers[name] = value;
      },
      status(code) {
        this.statusCode = code;
        return this;
      },
      json(value) {
        this.body = value;
        return this;
      },
    };
    await handler(req, res);
    assert.equal(res.headers["Cache-Control"], "no-store");
    return res;
  };
  assert.equal(
    (await invoke({ method: "GET", query: { periods: "1" } }, false))
      .statusCode,
    401,
  );
  assert.deepEqual(
    (await invoke({ method: "GET", query: { periods: "1" } })).body,
    { periods },
  );
  assert.equal(
    (
      await invoke({
        method: "GET",
        query: { periods: "1", periodId: "closed" },
      })
    ).statusCode,
    422,
  );
  assert.deepEqual(
    (await invoke({ method: "GET", query: { periodId: "closed" } })).body,
    { periodId: "closed", bookings: [] },
  );
  const cancel = {
    method: "POST",
    body: {
      action: "cancel",
      bookingId: "example",
      expectedVersion: 1,
      confirm: true,
    },
  };
  assert.equal(
    (
      await invoke({
        ...cancel,
        headers: { origin: "https://other.example.test" },
      })
    ).statusCode,
    403,
  );
  const result = await invoke({
    ...cancel,
    headers: {
      origin: "https://build.example.test",
      "x-interview-request": "1",
    },
  });
  assert.deepEqual(result.body, {
    booking: { id: "example", status: "CANCELLED" },
  });
});
