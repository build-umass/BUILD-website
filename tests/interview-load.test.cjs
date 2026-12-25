const assert = require("node:assert/strict");
const { randomBytes } = require("node:crypto");
const { readFile, mkdtemp, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { performance } = require("node:perf_hooks");
const { test } = require("node:test");
const { setTimeout: pause } = require("node:timers/promises");
const { PrismaClient } = require("@prisma/client");
const { isolatedInterviewUrl, load } = require("./helpers/interview-db.cjs");
const {
  client,
  origin,
  requiredAnswers,
  startProduction,
} = require("./helpers/interview-production.cjs");
const { openChromium } = require("./helpers/interview-chromium.cjs");

const databaseUrl = isolatedInterviewUrl(process.env.INTERVIEW_LOAD_TEST_URL);
const chromium = process.env.INTERVIEW_CHROMIUM_BIN;
const participantCount = 60;
const weekStart = "2099-01-12";
const model = (name) => load(`database/db/models/interview/${name}.ts`);

function percentiles(values) {
  if (!values.length) return null;
  const sorted = values.toSorted((a, b) => a - b);
  return Object.fromEntries(
    [50, 95, 99].map((p) => [
      `p${p}`,
      Number(sorted[Math.ceil((sorted.length * p) / 100) - 1].toFixed(2)),
    ]),
  );
}

async function seed(db) {
  const period = await model("period").savePeriod({
    action: "create",
    name: "Synthetic concurrency",
    startDate: "2099-01-16",
    endDate: "2099-01-16",
    openDates: ["2099-01-16"],
    startTime: "09:00",
    endTime: "10:00",
    slotDurationMinutes: 60,
  });
  const slot = await db.interviewSlot.findFirstOrThrow({
    where: { periodId: period.id },
  });
  const { sessionDigest } = model("credentials");
  const roles = ["product_manager", "software_developer"];
  const fixtures = Array.from({ length: participantCount }, (_, index) => ({
    role: roles[index % roles.length],
    label: `Load candidate ${String(index).padStart(2, "0")}`,
    id: `wave4-${index}`,
    token: randomBytes(32).toString("base64url"),
  }));
  const common = {
    stage: "INTERVIEW",
    graduatingYear: 2030,
    majors: "Synthetic",
    resumeLink: "https://example.test/resume",
    hoursPerWeek: 4,
    availability: "Monday",
    previouslyApplied: false,
    whyBuild: "Synthetic test data",
  };
  await db.productManager.createMany({
    data: fixtures
      .filter(({ role }) => role === roles[0])
      .map(({ id, label }) => ({
        ...common,
        id,
        fullName: label,
        email: `${id}@example.test`,
        leadershipExperience: "Synthetic",
        excitingTechnology: "Synthetic",
      })),
  });
  await db.softwareDeveloper.createMany({
    data: fixtures
      .filter(({ role }) => role === roles[1])
      .map(({ id, label }) => ({
        ...common,
        id,
        fullName: label,
        email: `${id}@example.test`,
        projectExperience: "Synthetic",
        technologyToLearn: "Synthetic",
        confidenceGit: 3,
        confidenceCloud: 3,
        confidenceDatabase: 3,
      })),
  });
  await db.interviewPerson.createMany({
    data: fixtures.map(({ id }) => ({
      id: `person-${id}`,
      normalizedEmail: `${id}@example.test`,
      periodId: period.id,
    })),
  });
  await db.interviewParticipation.createMany({
    data: fixtures.map(({ id, role }) => ({
      id: `entry-${id}`,
      periodId: period.id,
      personId: `person-${id}`,
      role,
      ...(role === roles[0]
        ? { productManagerId: id }
        : { softwareDeveloperId: id }),
    })),
  });
  await db.interviewer.createMany({
    data: fixtures.map(({ id, role }) => ({
      id,
      name: `Interviewer ${id}`,
      normalizedEmail: `interviewer-${id}@example.test`,
      passwordHash: "synthetic-session-only",
      permittedRoles: [role],
    })),
  });
  await db.interviewRoster.createMany({
    data: fixtures.map(({ id }) => ({
      periodId: period.id,
      interviewerId: id,
    })),
  });
  await db.interviewBooking.createMany({
    data: fixtures.map(({ id, role }) => ({
      id,
      periodId: period.id,
      personId: `person-${id}`,
      participationId: `entry-${id}`,
      slotId: slot.id,
      role,
      interviewerId: id,
    })),
  });
  await db.interviewPortalSession.createMany({
    data: fixtures.map(({ id, token }) => ({
      interviewerId: id,
      tokenDigest: sessionDigest(token),
      expiresAt: new Date(Date.now() + 3600000),
    })),
  });
  return fixtures;
}

test(
  "60 simultaneous interviewers can read, start and submit on the production build",
  { skip: !databaseUrl, timeout: 240_000 },
  async (t) => {
    const db = new PrismaClient({ datasourceUrl: databaseUrl });
    globalThis.prisma = db;
    t.after(async () => {
      delete globalThis.prisma;
      await db.$disconnect();
    });
    const fixtures = await seed(db);
    const scratch = await mkdtemp(join(tmpdir(), "interview-load-evidence-"));
    const traceFile = join(scratch, "connections.json");
    const report = {};
    const failures = [];
    const app = await startProduction(databaseUrl, {}, traceFile);
    t.after(app.stop);

    async function burst(name, inputs, operation) {
      const settled = await Promise.allSettled(
        inputs.map(async (input) => {
          const started = performance.now();
          return {
            result: await operation(input),
            elapsed: performance.now() - started,
          };
        }),
      );
      const success = settled
        .filter(({ status }) => status === "fulfilled")
        .map(({ value }) => value);
      report[name] = {
        success: success.length,
        errors: settled.length - success.length,
        milliseconds: percentiles(success.map(({ elapsed }) => elapsed)),
      };
      failures.push(
        ...settled
          .filter(({ status }) => status === "rejected")
          .map(({ reason }) => `${name}: ${reason.message}`),
      );
      return success.map(({ result }) => result);
    }

    const actors = fixtures.map((entry) => ({
      ...entry,
      request: client(["__Host-build-interview", entry.token]),
    }));
    const scheduleApi = `/api/interview/schedule?weekStart=${weekStart}`;
    const schedule = `/interview?tab=schedule&weekStart=${weekStart}`;
    async function readSchedule({ request, id }) {
      const { assignments } = await request(scheduleApi);
      assert.deepEqual(
        assignments.map((booking) => booking.id),
        [id],
      );
    }
    await burst("apiSchedule", actors, readSchedule);
    if (chromium) {
      const browser = await openChromium(chromium);
      try {
        const cohort = process.env.INTERVIEW_BROWSER_COHORT === "true";
        const openPage = ({ token, label }) =>
          browser.page({ origin, token, candidateName: label });
        const pages = cohort
          ? await Promise.all(actors.map(openPage))
          : [await openPage(actors[0])];
        async function readBrowser(name, measure) {
          const observations = await measure();
          const observed = observations
            .filter(({ status }) => status === "fulfilled")
            .map(({ value }) => value);
          report[name] = {
            success: observed.length,
            errors: observations.length - observed.length,
            milliseconds: percentiles(observed),
          };
          failures.push(
            ...observations
              .filter(({ status }) => status === "rejected")
              .map(({ reason }) => `${name}: ${reason.message}`),
          );
        }
        for (const [name, cold, reload] of [
          ["browserCold", true, false],
          ["browserCachePrime", false, false],
          ["browserWarm", false, true],
        ]) {
          await readBrowser(name, async () => {
            if (cohort)
              return Promise.allSettled(
                pages.map((page) => page.measure(schedule, cold, reload)),
              );
            const samples = [];
            for (
              let index = 0;
              index < (name === "browserCachePrime" ? 1 : 30);
              index++
            ) {
              const [observation, ...companion] = await Promise.allSettled([
                pages[0].measure(schedule, cold, reload),
                ...actors.slice(1).map(readSchedule),
              ]);
              samples.push(observation);
              failures.push(
                ...companion
                  .filter(({ status }) => status === "rejected")
                  .map(({ reason }) => `companionApi: ${reason.message}`),
              );
            }
            return samples;
          });
        }
      } finally {
        await browser.close();
      }
    }
    const started = await burst("apiStart", actors, async (actor) => {
      const { form } = await actor.request(
        `/api/interview/bookings/${actor.id}/start`,
        {
          method: "POST",
          body: { expectedVersion: 1, confirm: true },
        },
      );
      return { ...actor, answers: requiredAnswers(form) };
    });
    await burst("apiSubmit", started, async ({ id, request, answers }) => {
      const { result } = await request(
        `/api/interview/bookings/${id}/evaluation`,
        {
          method: "POST",
          body: { answers, interviewNotes: `Synthetic load notes for ${id}` },
        },
      );
      assert.equal(result.bookingId, id);
    });
    const evaluations = await db.interviewEvaluation.findMany({
      select: { bookingId: true, interviewNotes: true },
    });
    const completed = await db.interviewBooking.count({
      where: { status: "COMPLETED" },
    });
    report.integrity = {
      completed,
      missing: participantCount - evaluations.length,
      duplicate:
        evaluations.length -
        new Set(evaluations.map(({ bookingId }) => bookingId)).size,
      mismatchedNotes: evaluations.filter(
        ({ bookingId, interviewNotes }) =>
          interviewNotes !== `Synthetic load notes for ${bookingId}`,
      ).length,
    };
    app.server.kill("SIGUSR2");
    for (let attempt = 0; attempt < 20; attempt++) {
      try {
        const spans = JSON.parse(await readFile(traceFile, "utf8"));
        const duration = ({ start, end }) =>
          Array.isArray(start) && Array.isArray(end)
            ? (end[0] - start[0]) * 1000 + (end[1] - start[1]) / 1e6
            : NaN;
        const durations = spans.map(duration).filter(Number.isFinite);
        report.poolAcquisition = {
          samples: durations.length,
          milliseconds: percentiles(durations),
        };
        break;
      } catch {
        await pause(100);
      }
    }

    const path =
      process.env.INTERVIEW_LOAD_REPORT ?? join(scratch, "load.json");
    await writeFile(path, JSON.stringify(report, null, 2) + "\n", {
      mode: 0o600,
    });
    t.diagnostic(JSON.stringify(report));
    t.diagnostic(`Load report: ${path}`);
    assert.deepEqual(failures, []);
    assert.deepEqual(report.integrity, {
      completed: participantCount,
      missing: 0,
      duplicate: 0,
      mismatchedNotes: 0,
    });
  },
);
