const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { test } = require("node:test");
const ts = require("typescript");
const {
  PM,
  SD,
  now,
  slots,
  application,
  interviewer,
  assignment,
  unscheduled,
  snapshot,
  planCases,
} = require("./fixtures/interview-scheduling.cjs");

const filename = path.join(
  __dirname,
  "../database/db/models/interview/scheduling.ts",
);
const compiled = ts.transpileModule(fs.readFileSync(filename, "utf8"), {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
  },
}).outputText;
const engine = {};
new Function("exports", compiled)(engine);
const { scheduleInterviews } = engine;

for (const { name, input, assignments, unscheduled = [] } of planCases) {
  test(name, () => {
    assert.deepEqual(scheduleInterviews(input, { now }), {
      complete: true,
      assignments,
      unscheduled,
      scheduledCount: assignments.length,
      unscheduledCount: unscheduled.length,
    });
  });
}

test("splits two candidates between two interviewers with shared availability", () => {
  const input = snapshot(
    [
      application("alex", "alex", PM, "9", "10"),
      application("sam", "sam", PM, "9", "10"),
    ],
    [interviewer("a", [PM], "9", "10"), interviewer("b", [PM], "9", "10")],
  );
  const result = scheduleInterviews(input, { now });
  checkFeasibility(input, result);
  assert.equal(result.complete, true);
  assert.deepEqual(result.assignments.map(({ interviewerId }) => interviewerId).sort(), ["a", "b"]);
});

test("balances independent slots together and counts fixed bookings toward workload", () => {
  const input = snapshot(
    [
      application("alex", "alex", PM, "9"),
      application("sam", "sam", PM, "10"),
    ],
    [interviewer("a", [PM], "9", "10", "11"), interviewer("b", [PM], "9", "10")],
  );
  const result = scheduleInterviews(input, { now });
  assert.deepEqual(result.assignments.map(({ interviewerId }) => interviewerId).sort(), ["a", "b"]);

  input.fixedBookings.push({ ...assignment("fixed", "a", "11"), personId: "fixed" });
  input.applications.pop();
  const withFixedBooking = scheduleInterviews(input, { now });
  checkFeasibility(input, withFixedBooking);
  assert.deepEqual(withFixedBooking.assignments, [assignment("alex", "b", "9")]);
});

test("can balance through an occupied interviewer without dropping a candidate", () => {
  const input = snapshot(
    [
      application("alex", "alex", PM, "9"),
      application("blair", "blair", PM, "10"),
      application("sam", "sam", SD, "9"),
    ],
    [
      interviewer("a", [PM], "9", "10"),
      interviewer("b", [PM, SD], "9"),
      interviewer("c", [SD], "9"),
    ],
  );
  const result = scheduleInterviews(input, { now, maxStates: 2 });
  checkFeasibility(input, result);
  assert.equal(result.complete, true);
  assert.deepEqual(result.assignments, [
    assignment("alex", "b", "9"),
    assignment("blair", "a", "10"),
    assignment("sam", "c", "9"),
  ]);

  input.interviewers[2].slotIds = ["10"];
  const noAlternate = scheduleInterviews(input, { now });
  checkFeasibility(input, noAlternate);
  assert.deepEqual(noAlternate.assignments, [
    assignment("alex", "a", "9"),
    assignment("blair", "a", "10"),
    assignment("sam", "b", "9"),
  ]);
});

test("keeps fixed bookings and distinguishes all unscheduled reasons", () => {
  const input = snapshot(
    [
      application("alex-pm", "alex", PM, "9"),
      application("alex-sd", "alex", SD, "9", "10"),
      application("blair", "blair", PM),
      application("casey", "casey", PM, "9"),
      application("drew", "drew", SD, "10"),
      application("sky", "sky", PM, "11"),
    ],
    [interviewer("pm", [PM], "9"), interviewer("sd", [SD], "9", "10")],
    [{ ...assignment("alex-pm", "pm", "9"), personId: "alex" }],
  );
  assert.deepEqual(scheduleInterviews(input, { now }), {
    complete: true,
    assignments: [assignment("alex-sd", "sd", "10")],
    unscheduled: [
      unscheduled("blair", "MISSING_AVAILABILITY"),
      unscheduled("casey", "OCCUPIED_SLOTS"),
      unscheduled("drew", "COMPETITION"),
      unscheduled("sky", "NO_SHARED_TIME"),
    ],
    scheduledCount: 1,
    unscheduledCount: 4,
  });
  const conflictingFixed = snapshot(
    [application("alex-sd", "alex", SD, "9")],
    input.interviewers,
    input.fixedBookings,
  );
  assert.deepEqual(scheduleInterviews(conflictingFixed, { now }).unscheduled, [
    unscheduled("alex-sd", "PERSON_CONFLICT"),
  ]);
  const wrongRoleOnly = snapshot(
    [application("alex", "alex", PM, "9")],
    [interviewer("sd", [SD], "9")],
  );
  assert.deepEqual(scheduleInterviews(wrongRoleOnly, { now }).unscheduled, [
    unscheduled("alex", "NO_QUALIFIED_INTERVIEWER"),
  ]);
});

test("ignores slots at or before now and handles an empty period", () => {
  const input = snapshot(
    [application("alex", "alex", PM, "9", "10", "foreign")],
    [interviewer("pm", [PM], "9", "10", "foreign")],
  );
  assert.deepEqual(
    scheduleInterviews(input, { now: new Date(slots[0].startsAt) }).assignments,
    [assignment("alex", "pm", "10")],
  );
  assert.deepEqual(
    scheduleInterviews(snapshot([], []), { now, maxStates: 0 }),
    {
      complete: true,
      assignments: [],
      unscheduled: [],
      scheduledCount: 0,
      unscheduledCount: 0,
    },
  );
});

const requiresBranch = snapshot(
  [
    application("alex-pm", "alex", PM, "9"),
    application("alex-sd", "alex", SD, "9", "10"),
    application("sam", "sam", SD, "9", "10"),
  ],
  [interviewer("pm", [PM], "9"), interviewer("sd", [SD], "9", "10")],
);

test("branches across a same-person conflict and reports a provisional result when budget runs out", () => {
  const partial = scheduleInterviews(requiresBranch, { now, maxStates: 1 });
  assert.equal(partial.complete, false);
  assert.equal(partial.assignments.length, 2);
  assert.equal(partial.scheduledCount, 2);
  assert.equal(partial.unscheduledCount, 1);
  assert.deepEqual(partial.unscheduled, [
    unscheduled("alex-sd", "SEARCH_INCOMPLETE"),
  ]);

  assert.deepEqual(scheduleInterviews(requiresBranch, { now, maxStates: 2 }), {
    complete: true,
    assignments: [
      assignment("alex-pm", "pm", "9"),
      assignment("alex-sd", "sd", "10"),
      assignment("sam", "sd", "9"),
    ],
    unscheduled: [],
    scheduledCount: 3,
    unscheduledCount: 0,
  });
});

test("solves independent components without a cross-product of search states", () => {
  const input = snapshot([], []);
  for (const [group, startHour] of [
    ["a", 17],
    ["b", 19],
  ]) {
    input.slots = [
      ...input.slots,
      ...["9", "10"].map((slot, index) => ({
        id: group + slot,
        date: "2027-01-16",
        startsAt: `2027-01-16T${startHour + index}:00:00.000Z`,
        endsAt: `2027-01-16T${startHour + index}:30:00.000Z`,
      })),
    ];
    input.applications.push(
      ...requiresBranch.applications.map((row) => ({
        ...row,
        participationId: group + row.participationId,
        personId: group + row.personId,
        slotIds: row.slotIds.map((slot) => group + slot),
      })),
    );
    input.interviewers.push(
      ...requiresBranch.interviewers.map((row) => ({
        ...row,
        interviewerId: group + row.interviewerId,
        slotIds: row.slotIds.map((slot) => group + slot),
      })),
    );
  }
  const result = scheduleInterviews(input, { now, maxStates: 4 });
  assert.equal(result.complete, true);
  assert.equal(result.assignments.length, 6);
});

function overlaps(first, second, bufferTimeMinutes = 0) {
  const bufferMs = bufferTimeMinutes * 60_000;
  return Date.parse(first.startsAt) < Date.parse(second.endsAt) + bufferMs &&
    Date.parse(second.startsAt) < Date.parse(first.endsAt) + bufferMs;
}

function checkFeasibility(input, result) {
  assert.equal(result.scheduledCount, result.assignments.length);
  assert.equal(result.unscheduledCount, result.unscheduled.length);
  const pending = new Map(
    input.applications.map((app) => [app.participationId, app]),
  );
  const staff = new Map(
    input.interviewers.map((row) => [row.interviewerId, row]),
  );
  const bySlot = new Map(input.slots.map((slot) => [slot.id, slot]));
  const booked = [];
  function reserve(personId, interviewerId, slotId) {
    const slot = bySlot.get(slotId);
    for (const other of booked) {
      if (other.personId === personId || other.interviewerId === interviewerId)
        assert.equal(overlaps(slot, other.slot, input.bufferTimeMinutes), false);
    }
    booked.push({ slot, personId, interviewerId });
  }
  for (const fixed of input.fixedBookings) {
    pending.delete(fixed.participationId);
    reserve(fixed.personId, fixed.interviewerId, fixed.slotId);
  }
  for (const booking of result.assignments) {
    const app = pending.get(booking.participationId);
    assert.ok(app);
    pending.delete(booking.participationId);
    const iv = staff.get(booking.interviewerId);
    assert.ok(iv.permittedRoles.includes(app.role));
    assert.ok(app.slotIds.includes(booking.slotId));
    assert.ok(iv.slotIds.includes(booking.slotId));
    const slot = bySlot.get(booking.slotId);
    assert.ok(!slot.role || slot.role === app.role);
    assert.ok(
      Date.parse(input.slots.find(({ id }) => id === booking.slotId).startsAt) >
        now.getTime(),
    );
    reserve(app.personId, iv.interviewerId, booking.slotId);
  }
  assert.deepEqual(
    result.unscheduled.map(({ participationId }) => participationId).sort(),
    [...pending.keys()].sort(),
  );
}

function exhaustiveMaximum(input) {
  const unmatched = input.applications.filter(
    (app) =>
      !input.fixedBookings.some(
        (fixed) => fixed.participationId === app.participationId,
      ),
  );
  const slots = input.slots.filter(
    ({ startsAt }) => Date.parse(startsAt) > now.getTime(),
  );
  const bySlot = new Map(input.slots.map((slot) => [slot.id, slot]));
  const used = [...input.fixedBookings];
  function visit(index) {
    if (index === unmatched.length)
      return used.length - input.fixedBookings.length;

    let best = visit(index + 1);
    const app = unmatched[index];
    for (const slot of slots) {
      const { id: slotId, role } = slot;
      if (!app.slotIds.includes(slotId) || (role && role !== app.role)) continue;
      for (const iv of input.interviewers) {
        if (
          !iv.permittedRoles.includes(app.role) ||
          !iv.slotIds.includes(slotId)
        )
          continue;
        if (
          used.some(
            (booking) =>
              overlaps(bySlot.get(booking.slotId), slot, input.bufferTimeMinutes) &&
              (booking.personId === app.personId ||
                booking.interviewerId === iv.interviewerId),
          )
        )
          continue;
        used.push({
          slotId,
          personId: app.personId,
          interviewerId: iv.interviewerId,
        });
        best = Math.max(best, visit(index + 1));
        used.pop();
      }
    }
    return best;
  }
  return visit(0);
}

test("matches an exhaustive oracle on 1,000 generated calendars and is input-order independent", () => {
  let state = 0x230f0cb8;
  function random(limit) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor((state / 0x100000000) * limit);
  }
  const pick = (values) => values.filter(() => random(2));
  for (let i = 0; i < 1_000; i++) {
    const windows = i % 2 ? slots : mixedWindows(120);
    const ids = windows.map(({ id }) => id);
    const input = snapshot(
      Array.from({ length: random(7) }, (_, index) =>
        application(
          `a${index}`,
          `p${Math.floor(index / 2)}`,
          index % 2 ? PM : SD,
          ...pick(ids),
        ),
      ),
      Array.from({ length: random(4) }, (_, index) =>
        interviewer(`i${index}`, pick([PM, SD]), ...pick(ids)),
      ),
    );
    input.slots = windows;
    input.bufferTimeMinutes = i % 3 === 0 ? 5 : 0;
    if (i % 4 === 0 && input.applications.length && input.interviewers.length) {
      const { participationId, personId, role } = input.applications[0];
      input.fixedBookings.push({
        ...assignment(
          participationId,
          input.interviewers[0].interviewerId,
          windows.find((slot) => !slot.role || slot.role === role).id,
        ),
        personId,
      });
    }
    const result = scheduleInterviews(input, { now });
    assert.equal(result.complete, true, `calendar ${i}`);
    checkFeasibility(input, result);
    assert.equal(
      result.assignments.length,
      exhaustiveMaximum(input),
      `calendar ${i}`,
    );

    const reordered = {
      ...input,
      slots: [...input.slots].reverse(),
      applications: input.applications
        .map((app) => ({ ...app, slotIds: [...app.slotIds].reverse() }))
        .reverse(),
      interviewers: input.interviewers
        .map((iv) => ({
          ...iv,
          slotIds: [...iv.slotIds].reverse(),
          permittedRoles: [...iv.permittedRoles].reverse(),
        }))
        .reverse(),
    };
    assert.deepEqual(scheduleInterviews(reordered, { now }), result);
  }
});

test("a one-minute gap conflicts and an exact five-minute gap is valid", () => {
  const window = (id, start, end) => ({
    id, date: "2027-01-16",
    startsAt: `2027-01-16T${start}:00Z`, endsAt: `2027-01-16T${end}:00Z`,
  });
  const input = snapshot(
    [application("alex", "alex", PM, "first"), application("sam", "sam", PM, "close", "spaced")],
    [interviewer("pm", [PM], "first", "close", "spaced")],
  );
  input.slots = [
    window("first", "14:00", "14:30"),
    window("close", "14:31", "15:01"),
    window("spaced", "14:35", "15:05"),
  ];
  assert.equal(scheduleInterviews(input, { now }).assignments[1].slotId, "close");
  input.bufferTimeMinutes = 5;
  const result = scheduleInterviews(input, { now });
  checkFeasibility(input, result);
  assert.deepEqual(result.assignments, [assignment("alex", "pm", "first"), assignment("sam", "pm", "spaced")]);

  input.fixedBookings = [{ ...assignment("alex", "pm", "first"), personId: "alex" }];
  input.applications[1] = application("alex-sd", "alex", SD, "close", "spaced");
  input.interviewers.push(interviewer("sd", [SD], "close", "spaced"));
  assert.deepEqual(scheduleInterviews(input, { now }).assignments, [assignment("alex-sd", "sd", "spaced")]);
});

test("a positive buffer still lets the solver prove capacity on a packed calendar", () => {
  const windows = Array.from({ length: 24 }, (_, index) => ({
    id: `half-hour-${index}`, date: "2027-01-17",
    startsAt: new Date(Date.UTC(2027, 0, 17, 12, index * 30)).toISOString(),
    endsAt: new Date(Date.UTC(2027, 0, 17, 12, (index + 1) * 30)).toISOString(),
  }));
  const ids = windows.map(({ id }) => id);
  const input = {
    ...snapshot(
      Array.from({ length: 20 }, (_, index) => application(`candidate-${index}`, `person-${index}`, PM, ...ids)),
      [interviewer("pm", [PM], ...ids)],
    ),
    slots: windows, bufferTimeMinutes: 5,
  };
  const result = scheduleInterviews(input, { now, maxStates: 1 });
  assert.equal(result.complete, true);
  assert.equal(result.scheduledCount, 12);
  checkFeasibility(input, result);
});

function mixedWindows(dayMinutes) {
  return [[PM, 30], [SD, 45]].flatMap(([role, length]) =>
    Array.from({ length: Math.floor(dayMinutes / length) }, (_, index) => ({
      id: `${role}-${index}`, role, date: "2027-01-17",
      startsAt: new Date(Date.UTC(2027, 0, 17, 12, index * length)).toISOString(),
      endsAt: new Date(Date.UTC(2027, 0, 17, 12, (index + 1) * length)).toISOString(),
    })),
  );
}

test("a constrained mixed-duration calendar can prove an optimum without exhausting the search", () => {
  const windows = mixedWindows(720);
  const input = snapshot(
    Array.from({ length: 36 }, (_, i) => {
      const role = i % 2 ? PM : SD;
      return application(`a${i}`, `p${i >> 1}`, role, ...windows.filter((slot) => slot.role === role).map(({ id }) => id));
    }),
    [interviewer("i", [PM, SD], ...windows.map(({ id }) => id))],
  );
  input.slots = windows;
  const result = scheduleInterviews(input, { now, maxStates: 10 });
  assert.equal(result.complete, true);
  assert.equal(result.scheduledCount, 22);
  checkFeasibility(input, result);
});

test("dense synthetic dual-role fixture with 60 interviewers reaches the optimum", (t) => {
  const windows = Array.from({ length: 24 }, (_, index) => ({
    id: `slot-${index}`,
    date: "2027-01-17",
    startsAt: new Date(Date.UTC(2027, 0, 17, 12, index * 30)).toISOString(),
    endsAt: new Date(Date.UTC(2027, 0, 17, 12, (index + 1) * 30)).toISOString(),
  }));
  const slotIds = windows.map(({ id }) => id);
  const input = {
    ...snapshot(
      Array.from({ length: 240 }, (_, i) =>
        application(
          `a${String(i).padStart(3, "0")}`,
          `p${Math.floor(i / 2)}`,
          i % 2 ? PM : SD,
          ...slotIds,
        ),
      ),
      Array.from({ length: 60 }, (_, i) =>
        interviewer(`i${i}`, i % 3 ? [PM, SD] : [SD], ...slotIds),
      ),
    ),
    slots: windows,
  };
  const start = performance.now();
  const result = scheduleInterviews(input, { now, maxStates: 10 });
  t.diagnostic(
    `Solver elapsed time: ${Math.round(performance.now() - start)} ms`,
  );
  checkFeasibility(input, result);
  assert.equal(result.complete, true);
  assert.equal(result.assignments.length, 240);
  for (const { interviewerId } of input.interviewers) {
    assert.equal(result.assignments.filter((booking) => booking.interviewerId === interviewerId).length, 4);
  }
});
