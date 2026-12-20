const assert = require("node:assert/strict");
const { test } = require("node:test");
const { PrismaClient } = require("@prisma/client");
const { isolatedInterviewUrl, load } = require("./helpers/interview-db.cjs");

const databaseUrl = isolatedInterviewUrl(
  process.env.INTERVIEW_WAVE_TWO_TEST_URL,
);
const model = (file) => load(`database/db/models/interview/${file}.ts`);

test(
  "dual invitations, independent availability, tracking and exact matching",
  { skip: !databaseUrl },
  async (t) => {
    const db = new PrismaClient({ datasourceUrl: databaseUrl });
    globalThis.prisma = db;
    t.after(async () => {
      delete globalThis.prisma;
      await db.$disconnect();
    });
    t.mock.method(globalThis, "fetch", async () => {
      throw new Error(
        "The interview journey may only use its fake mail provider",
      );
    });
    const testEnv = {
      INTERVIEW_FEATURE_ENABLED: "true",
      INTERVIEW_PORTAL_ORIGIN: "https://build.example.test",
      INTERVIEW_CREDENTIAL_KEY: "12".repeat(32),
      INTERVIEW_DELIVERY_KEY: "34".repeat(32),
      RESEND_API_KEY: "synthetic-provider-key",
      ATS_FROM_EMAIL: "Recruiting <recruiting@example.test>",
    };
    const previousEnv = new Map(
      Object.keys(testEnv).map((key) => [key, process.env[key]]),
    );
    t.after(() => {
      for (const [key, value] of previousEnv) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });
    Object.assign(process.env, testEnv);
    const now = new Date("2099-01-14T18:00:00.000Z");
    const clock = () => now;

    const { savePeriod } = model("period");
    const period = await savePeriod({
      action: "create",
      name: "Synthetic January interviews",
      startDate: "2099-01-16",
      endDate: "2099-01-16",
      openDates: ["2099-01-16"],
      startTime: "09:00",
      endTime: "11:00",
      slotDurationMinutes: 60,
    });
    assert.equal(period.candidateAccessEndsAt, "2099-01-17T05:00:00.000Z");

    const { saveInterviewer } = model("interviewers");
    async function createInterviewer(role, label) {
      return saveInterviewer({
        action: "create",
        name: `${label} Example`,
        email: `${label}@example.test`,
        password: "A synthetic test password",
        permittedRoles: [role],
        periodId: period.id,
      });
    }
    const pmInterviewer = await createInterviewer("product_manager", "pm");
    const sdInterviewer = await createInterviewer("software_developer", "sd");
    const expectedInterviewers = {
      product_manager: pmInterviewer.id,
      software_developer: sdInterviewer.id,
    };

    const { queueInterviewInvitations } = model("invitations");
    await assert.rejects(
      queueInterviewInvitations(
        {
          kind: "interview",
          action: "send",
          expectedPeriodId: "previous",
        },
        { clock },
      ),
      { code: "STALE_PERIOD" },
    );
    const queued = await queueInterviewInvitations(
      { kind: "interview", action: "send", expectedPeriodId: period.id },
      {
        clock,
        drawCode: (() => {
          const codes = ["0123456", "0765432"];
          return () => codes.shift();
        })(),
      },
    );
    assert.equal(queued.queued, 2);
    assert.equal(queued.distinctPeople, 1);
    assert.deepEqual(queued.eligibleByRole, {
      product_manager: 1,
      software_developer: 1,
    });

    const inbox = [];
    const { drainInterviewOutbox } = model("outbox");
    await drainInterviewOutbox({
      clock,
      async deliver(message) {
        inbox.push(message);
        return { status: "sent", providerId: `fake-mail-${inbox.length}` };
      },
    });
    assert.equal(inbox.length, 2);

    const { signInPortal, portalCookie, getPortalSession } = model("sessions");
    const signIn = async (credentials) => {
      const result = await signInPortal(credentials, "integration-test", clock);
      const [name, token] = portalCookie(
        result.token,
        new Date(result.identity.expiresAt),
      )
        .split(";")[0]
        .split("=");
      const session = await getPortalSession({ cookies: { [name]: token } });
      assert.ok(session);
      return session;
    };
    const candidates = new Map();
    const codesByRole = new Map();
    for (const message of inbox) {
      assert.equal(message.to.toLowerCase(), "alex@example.test");
      const code = message.text.match(/\b\d{7}\b/)?.[0];
      assert.ok(code?.startsWith("0"));
      const session = await signIn({ kind: "candidate", code });
      candidates.set(session.role, session);
      codesByRole.set(session.role, code);
    }
    assert.equal(candidates.size, 2);
    assert.equal(
      (await db.interviewPeriod.findUniqueOrThrow({ where: { id: period.id } }))
        .geometryFrozenAt instanceof Date,
      true,
    );

    const { readTracking } = model("tracking");
    const before = await readTracking(period.id, now);
    assert.deepEqual(
      before.candidates.map(({ invitationStatus }) => invitationStatus),
      ["SENT", "SENT"],
    );
    assert.equal(before.missingCandidateApplications, 2);
    assert.equal(before.missingCandidatePeople, 1);
    assert.equal(before.missingInterviewers, 2);

    const { getAvailability, replaceAvailability } = model("availability");
    const pmSession = candidates.get("product_manager");
    const sdSession = candidates.get("software_developer");
    const availability = await getAvailability(pmSession, now);
    const [nine, ten] = availability.slots;
    assert.equal(nine.startsAt, "2099-01-16T14:00:00.000Z");
    assert.equal(ten.startsAt, "2099-01-16T15:00:00.000Z");

    const submit = async (session, slots) => {
      const current = await getAvailability(session, now);
      return replaceAvailability(
        session,
        {
          periodId: period.id,
          gridVersion: current.gridVersion,
          availabilityVersion: current.availabilityVersion,
          slotIds: slots.map(({ id }) => id),
        },
        now,
      );
    };
    await submit(pmSession, [nine, ten]);
    assert.deepEqual((await getAvailability(sdSession, now)).slotIds, []);
    await submit(sdSession, [nine]);
    const pmInterviewerSession = await signIn({
      kind: "interviewer",
      email: "pm@example.test",
      password: "A synthetic test password",
    });
    const sdInterviewerSession = await signIn({
      kind: "interviewer",
      email: "sd@example.test",
      password: "A synthetic test password",
    });
    await submit(pmInterviewerSession, [nine, ten]);
    await submit(sdInterviewerSession, [nine, ten]);
    const after = await readTracking(period.id, now);
    assert.equal(after.missingCandidateApplications, 0);
    assert.equal(after.missingCandidatePeople, 0);
    assert.equal(after.missingInterviewers, 0);

    const { readSchedulingSnapshot } = model("snapshot");
    const { scheduleInterviews } = model("scheduling");
    const snapshot = await readSchedulingSnapshot(period.id, now);
    assert.equal(
      new Set(snapshot.applications.map(({ personId }) => personId)).size,
      1,
    );
    const result = scheduleInterviews(snapshot, { now });
    assert.equal(result.complete, true);
    assert.deepEqual(result.unscheduled, []);
    assert.equal(result.assignments.length, 2);
    assert.equal(result.scheduledCount, 2);
    for (const assignment of result.assignments) {
      const application = snapshot.applications.find(
        ({ participationId }) => participationId === assignment.participationId,
      );
      assert.equal(
        assignment.interviewerId,
        expectedInterviewers[application.role],
      );
      assert.equal(
        assignment.slotId,
        application.role === "product_manager" ? ten.id : nine.id,
      );
    }
    const constrained = scheduleInterviews(
      { ...snapshot, slots: [nine] },
      { now },
    );
    assert.equal(constrained.complete, true);
    assert.equal(constrained.assignments.length, 1);
    assert.equal(constrained.unscheduled.length, 1);
    assert.equal(constrained.unscheduledCount, 1);
    assert.equal(constrained.unscheduled[0].reason, "PERSON_CONFLICT");

    await queueInterviewInvitations(
      {
        kind: "interview",
        action: "reissue",
        expectedPeriodId: period.id,
        confirm: true,
        application: { role: "product_manager", applicationId: "prior-pm" },
      },
      { clock, drawCode: () => "0314159" },
    );
    await assert.rejects(
      signIn({ kind: "candidate", code: codesByRole.get("product_manager") }),
      { code: "UNAUTHORIZED" },
    );
    assert.equal(
      (
        await signIn({
          kind: "candidate",
          code: codesByRole.get("software_developer"),
        })
      ).participationId,
      sdSession.participationId,
    );
    await assert.rejects(getAvailability(pmSession, now), {
      code: "UNAUTHORIZED",
    });
    await drainInterviewOutbox({
      clock,
      async deliver(message) {
        inbox.push(message);
        return { status: "sent", providerId: "fake-reissue" };
      },
    });
    assert.equal(inbox.length, 3);
    const replacementCode = inbox[2].text.match(/\b\d{7}\b/)?.[0];
    assert.equal(replacementCode, "0314159");
    const pmReplacement = await signIn({
      kind: "candidate",
      code: replacementCode,
    });
    assert.equal(pmReplacement.participationId, pmSession.participationId);
    assert.deepEqual((await getAvailability(pmReplacement, now)).slotIds, [
      nine.id,
      ten.id,
    ]);

    const config = await db.interviewPeriod.findUniqueOrThrow({
      where: { id: period.id },
    });
    await assert.rejects(
      savePeriod({
        action: "update",
        periodId: period.id,
        expectedRevision: config.inputRevision,
        name: config.name,
        startDate: config.startDate,
        endDate: config.endDate,
        openDates: [nine.date],
        startTime: "08:00",
        endTime: config.endTime,
        slotDurationMinutes: config.slotDurationMinutes,
      }),
      { status: 409 },
    );
    const input = {
      periodId: period.id,
      gridVersion: config.gridVersion,
      availabilityVersion: (await getAvailability(pmInterviewerSession, now))
        .availabilityVersion,
      slotIds: [nine.id],
    };
    await assert.rejects(
      replaceAvailability(
        pmReplacement,
        { ...input, periodId: "other-period" },
        now,
      ),
      { status: 404 },
    );
    await assert.rejects(
      replaceAvailability(
        pmInterviewerSession,
        { ...input, slotIds: ["other-slot"] },
        now,
      ),
      { status: 422 },
    );
    const concurrent = await Promise.allSettled([
      replaceAvailability(pmInterviewerSession, input, now),
      replaceAvailability(
        pmInterviewerSession,
        { ...input, slotIds: [ten.id] },
        now,
      ),
    ]);
    assert.equal(
      concurrent.filter(({ status }) => status === "fulfilled").length,
      1,
    );
    assert.equal(
      concurrent.find(({ status }) => status === "rejected").reason.code,
      "STALE_AVAILABILITY",
    );

    await submit(pmInterviewerSession, [nine, ten]);
    const pmApplication = snapshot.applications.find(
      ({ role }) => role === "product_manager",
    );
    await db.interviewBooking.create({
      data: {
        periodId: period.id,
        participationId: pmApplication.participationId,
        personId: pmApplication.personId,
        role: pmApplication.role,
        interviewerId: pmInterviewer.id,
        slotId: ten.id,
      },
    });
    assert.deepEqual(
      (await getAvailability(pmInterviewerSession, now)).requiredSlotIds,
      [ten.id],
    );
    await assert.rejects(submit(pmInterviewerSession, [nine]), { status: 422 });
  },
);
