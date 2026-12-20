const assert = require("node:assert/strict");
const { test } = require("node:test");
const { PrismaClient } = require("@prisma/client");
const { isolatedInterviewUrl, load } = require("./helpers/interview-db.cjs");

const databaseUrl = isolatedInterviewUrl(
  process.env.INTERVIEW_WAVE_THREE_TEST_URL,
);
const model = (file) => load(`database/db/models/interview/${file}.ts`);

test(
  "publication and scoring share safe transitions on PostgreSQL",
  { skip: !databaseUrl },
  async (t) => {
    const db = new PrismaClient({ datasourceUrl: databaseUrl });
    globalThis.prisma = db;
    t.after(async () => {
      delete globalThis.prisma;
      await db.$disconnect();
    });
    t.mock.method(globalThis, "fetch", async () => {
      throw new Error("Only the fake provider is allowed by this test");
    });
    const settings = {
      INTERVIEW_FEATURE_ENABLED: "true",
      INTERVIEW_PORTAL_ORIGIN: "https://build.example.test",
      INTERVIEW_CREDENTIAL_KEY: "12".repeat(32),
      INTERVIEW_DELIVERY_KEY: "34".repeat(32),
      RESEND_API_KEY: "synthetic-provider-key",
      ATS_FROM_EMAIL: "Recruiting <recruiting@example.test>",
    };
    const previousEnv = new Map(
      Object.keys(settings).map((key) => [key, process.env[key]]),
    );
    Object.assign(process.env, settings);
    t.after(() => {
      for (const [key, value] of previousEnv) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    });

    const now = new Date("2099-01-14T18:00:00.000Z");
    const clock = () => now;
    const actor = "synthetic-admin-session";
    const pmRole = "product_manager";
    const sdRole = "software_developer";
    const pmRef = { applicationId: "prior-pm", role: pmRole };
    const sdRef = { applicationId: "prior-sd", role: sdRole };

    const { savePeriod } = model("period");
    const { queueInterviewInvitations } = model("invitations");
    const { drainInterviewOutbox } = model("outbox");
    const { signInPortal, portalCookie, getPortalSession } = model("sessions");
    const { saveInterviewer } = model("interviewers");
    const { getAvailability, replaceAvailability } = model("availability");
    const { savePreview } = model("previews");
    const { listAdminBookings, saveBooking } = model("bookings");
    const { readInterviewMe, readInterviewWeek } = model("portal-schedule");
    const { readEligibility, saveEligibility } = model("eligibility");
    const { readRubrics, saveRubric } = model("rubrics");
    const {
      startInterview,
      submitEvaluation,
      readEvaluation,
      readEvaluationHistory,
    } = model("evaluations");

    const period = await savePeriod({
      action: "create",
      name: "Wave 3 synthetic interviews",
      startDate: "2099-01-16",
      endDate: "2099-01-16",
      openDates: ["2099-01-16"],
      startTime: "09:00",
      endTime: "12:00",
      slotDurationMinutes: 60,
    });
    const revision = async () =>
      (await db.interviewPeriod.findUniqueOrThrow({ where: { id: period.id } }))
        .inputRevision;

    const password = "A synthetic test password";
    async function makeInterviewer(name, role) {
      return saveInterviewer({
        action: "create",
        name,
        email: `${name}@example.test`,
        password,
        permittedRoles: [role],
        periodId: period.id,
      });
    }
    const pmInterviewer = await makeInterviewer("pm", pmRole);
    const sdInterviewer = await makeInterviewer("sd", sdRole);
    const codes = ["0182746", "0348576"];
    await queueInterviewInvitations(
      {
        kind: "interview",
        action: "send",
        expectedPeriodId: period.id,
      },
      { clock, drawCode: () => codes.shift() },
    );
    const inbox = [];
    await drainInterviewOutbox({
      clock,
      async deliver(message) {
        inbox.push(message);
        return { status: "sent", providerId: `invite-${inbox.length}` };
      },
    });
    assert.equal(inbox.length, 2);

    async function signIn(credentials) {
      const { token, identity } = await signInPortal(
        credentials,
        "synthetic-wave-three",
        clock,
      );
      const cookieName = portalCookie(
        token,
        new Date(identity.expiresAt),
      ).split("=")[0];
      const principal = await getPortalSession({
        cookies: { [cookieName]: token },
      });
      assert.ok(principal);
      return principal;
    }
    const candidates = new Map();
    for (const mail of inbox) {
      const session = await signIn({
        kind: "candidate",
        code: mail.text.match(/\b\d{7}\b/)[0],
      });
      candidates.set(session.role, session);
    }
    const pmCandidate = candidates.get(pmRole);
    const sdCandidate = candidates.get(sdRole);
    const pmPrincipal = await signIn({
      kind: "interviewer",
      email: pmInterviewer.email,
      password,
    });
    const sdPrincipal = await signIn({
      kind: "interviewer",
      email: sdInterviewer.email,
      password,
    });

    const preview = async () =>
      (
        await savePreview(
          {
            action: "create",
            periodId: period.id,
            continueWithMissing: true,
          },
          actor,
          clock,
        )
      ).preview;
    const publish = async (draft) =>
      (
        await savePreview(
          {
            action: "publish",
            previewId: draft.id,
            inputRevision: draft.inputRevision,
          },
          actor,
          clock,
        )
      ).result;
    const booking = (request) => saveBooking(request, actor, clock);
    const activeBooking = async (role) =>
      (await listAdminBookings(period.id, now)).bookings.find(
        (row) => row.role === role && row.status !== "CANCELLED",
      );

    await assert.rejects(
      savePreview(
        {
          action: "create",
          periodId: period.id,
          continueWithMissing: false,
        },
        actor,
        clock,
      ),
      { status: 409 },
    );
    const [nine, ten, eleven] = (await getAvailability(pmCandidate, now)).slots;
    async function selectTimes(principal, slots) {
      const availability = await getAvailability(principal, now);
      return replaceAvailability(
        principal,
        {
          periodId: period.id,
          gridVersion: availability.gridVersion,
          availabilityVersion: availability.availabilityVersion,
          slotIds: slots.map(({ id }) => id),
        },
        now,
      );
    }
    await Promise.all([
      selectTimes(pmCandidate, [nine, ten]),
      selectTimes(sdCandidate, [nine, ten, eleven]),
      selectTimes(pmPrincipal, [nine, ten]),
      selectTimes(sdPrincipal, [nine, ten, eleven]),
    ]);
    assert.equal(
      (await readInterviewMe(pmCandidate, now)).status,
      "AWAITING_BOOKING",
    );
    const discarded = await preview();
    assert.equal(discarded.scheduledCount, 2);
    await savePreview(
      { action: "discard", previewId: discarded.id },
      actor,
      clock,
    );
    await assert.rejects(publish(discarded), { status: 409 });
    assert.equal(await db.interviewBooking.count(), 0);
    assert.equal(
      await db.interviewNotification.count({
        where: { bookingId: { not: null } },
      }),
      0,
    );

    // A reviewed draft cannot introduce a booking if any row fails the
    // final eligibility check. Inject a stale row without advancing the period.
    const invalid = await preview();
    const stored = await db.interviewPreview.findUniqueOrThrow({
      where: { id: invalid.id },
    });
    const invalidRows = structuredClone(invalid.assignments);
    const invalidRow = invalidRows[invalidRows.length - 1];
    invalidRow.interviewerId =
      invalidRow.role === pmRole ? sdInterviewer.id : pmInterviewer.id;
    await db.interviewPreview.update({
      where: { id: invalid.id },
      data: { proposed: { ...stored.proposed, assignments: invalidRows } },
    });
    await assert.rejects(publish(invalid), { status: 409 });
    assert.equal(await db.interviewBooking.count(), 0);
    assert.equal(
      await db.interviewNotification.count({
        where: { bookingId: { not: null } },
      }),
      0,
    );

    const sdAssignment = {
      action: "assign",
      periodId: period.id,
      participationId: sdCandidate.participationId,
      slotId: nine.id,
      interviewerId: sdInterviewer.id,
      confirm: true,
    };
    await assert.rejects(
      booking({
        ...sdAssignment,
        expectedRevision: await revision(),
        interviewerId: pmInterviewer.id,
      }),
      (error) => [409, 422].includes(error.status),
    );
    await booking({ ...sdAssignment, expectedRevision: await revision() });

    async function changePmRoles(permittedRoles) {
      const account = await db.interviewer.findUniqueOrThrow({
        where: { id: pmInterviewer.id },
      });
      return saveInterviewer({
        action: "update",
        interviewerId: account.id,
        expectedVersion: account.version,
        permittedRoles,
      });
    }
    async function clearPmBooking() {
      const active = await activeBooking(pmRole);
      if (!active) return;
      await booking({
        action: "cancel",
        bookingId: active.id,
        expectedVersion: active.version,
        confirm: true,
      });
      await booking({
        action: "reopen",
        periodId: period.id,
        participationId: pmCandidate.participationId,
        expectedRevision: await revision(),
        confirm: true,
      });
    }

    // A role change can invalidate publication. A completed publication can
    // prevent removal of the required role. Both must never win.
    const roleDraft = await preview();
    const roleRace = await Promise.allSettled([
      publish(roleDraft),
      changePmRoles([sdRole]),
    ]);
    assert.equal(
      roleRace.filter(({ status }) => status === "fulfilled").length,
      1,
    );
    if (roleRace[0].status === "fulfilled") {
      assert.equal(roleRace[1].reason.code, "UNRESOLVED_INTERVIEWS");
      await clearPmBooking();
    } else {
      assert.equal(roleRace[0].reason.status, 409);
      assert.equal(await activeBooking(pmRole), undefined);
      await changePmRoles([pmRole]);
    }

    // The dual applicant's SD booking moves to the very slot under review for
    // PM. The period lock ensures the move and publication cannot overlap.
    const moveDraft = await preview();
    assert.equal(moveDraft.assignments[0].slotId, ten.id);
    const currentSd = await activeBooking(sdRole);
    const moveRace = await Promise.allSettled([
      publish(moveDraft),
      booking({
        action: "move",
        bookingId: currentSd.id,
        expectedVersion: currentSd.version,
        slotId: ten.id,
        interviewerId: sdInterviewer.id,
        confirm: true,
      }),
    ]);
    assert.equal(
      moveRace.filter(({ status }) => status === "fulfilled").length,
      1,
    );
    if (moveRace[0].status === "fulfilled") {
      assert.equal((await activeBooking(sdRole)).slot.id, nine.id);
      await clearPmBooking();
    } else {
      assert.equal(moveRace[0].reason.status, 409);
      assert.equal(await activeBooking(pmRole), undefined);
      const moved = await activeBooking(sdRole);
      await booking({
        action: "move",
        bookingId: moved.id,
        expectedVersion: moved.version,
        slotId: nine.id,
        interviewerId: sdInterviewer.id,
        confirm: true,
      });
    }

    const drafts = await Promise.all([preview(), preview()]);
    const publishRace = await Promise.allSettled(drafts.map(publish));
    assert.equal(
      publishRace.filter(({ status }) => status === "fulfilled").length,
      1,
    );
    const winningIndex = publishRace.findIndex(
      ({ status }) => status === "fulfilled",
    );
    const winner = publishRace[winningIndex].value;
    assert.equal(publishRace[1 - winningIndex].reason.status, 409);
    assert.deepEqual(await publish(drafts[winningIndex]), winner);
    assert.equal(winner.bookings.length, 1);
    let currentPm = await activeBooking(pmRole);
    assert.equal(currentPm.slot.id, ten.id);
    const substitute = await makeInterviewer("substitute", pmRole);
    const substitutePrincipal = await signIn({
      kind: "interviewer",
      email: substitute.email,
      password,
    });
    await selectTimes(substitutePrincipal, [ten]);
    async function reassignPm(interviewerId) {
      currentPm = (
        await booking({
          action: "move",
          bookingId: currentPm.id,
          expectedVersion: currentPm.version,
          slotId: ten.id,
          interviewerId,
          confirm: true,
        })
      ).booking;
    }
    await reassignPm(substitute.id);
    const changes = await db.interviewNotification.findMany({
      where: { bookingId: currentPm.id, revision: currentPm.version },
      orderBy: { recipientKey: "asc" },
    });
    assert.deepEqual(
      new Map(changes.map(({ recipientKey, kind }) => [recipientKey, kind])),
      new Map([
        [`candidate:${pmCandidate.participationId}`, "BOOKING_CHANGED"],
        [`interviewer:${substitute.id}`, "BOOKING_CHANGED"],
        [`interviewer:${pmInterviewer.id}`, "BOOKING_CANCELLED"],
      ]),
    );
    assert.equal(
      (await readInterviewMe(pmPrincipal, now)).nextAssignment,
      null,
    );
    await assert.rejects(readEvaluation(pmPrincipal, currentPm.id), {
      status: 404,
    });
    await reassignPm(pmInterviewer.id);
    const confirmed = await readInterviewMe(pmCandidate, now);
    assert.deepEqual(Object.keys(confirmed).sort(), [
      "kind",
      "role",
      "slot",
      "status",
    ]);
    assert.equal(confirmed.status, "SCHEDULED");
    assert.equal(confirmed.slot.id, ten.id);
    const sdWeek = await readInterviewWeek(
      sdPrincipal,
      { weekStart: "2099-01-12" },
      now,
    );
    assert.deepEqual(
      sdWeek.assignments.map(({ id }) => id),
      [currentSd.id],
    );

    let sendAttempts = 0;
    await drainInterviewOutbox({
      clock,
      async deliver() {
        sendAttempts++;
        return { status: "failed", error: "Synthetic provider outage" };
      },
    });
    assert.ok(sendAttempts > 0);
    assert.deepEqual(await readInterviewMe(pmCandidate, now), confirmed);

    const elig = await readEligibility(sdRef);
    assert.equal(elig.editable, true);
    await saveEligibility({
      ...sdRef,
      periodId: period.id,
      expectedRevision: elig.inputRevision,
      juniorEligible: true,
    });
    const rubrics = await readRubrics();
    assert.equal(rubrics.find(({ role }) => role === pmRole).maxPoints, 32);
    assert.equal(rubrics.find(({ role }) => role === sdRole).maxPoints, 24);

    const start = (principal, row) =>
      startInterview(
        principal,
        row.id,
        {
          expectedVersion: row.version,
          confirm: true,
        },
        clock,
      );
    let startRace = await Promise.allSettled([
      start(pmPrincipal, currentPm),
      booking({
        action: "cancel",
        bookingId: currentPm.id,
        expectedVersion: currentPm.version,
        confirm: true,
      }),
    ]);
    assert.equal(
      startRace.filter(({ status }) => status === "fulfilled").length,
      1,
    );
    if (startRace[0].status === "rejected") {
      assert.equal(startRace[0].reason.status, 409);
      await booking({
        action: "reopen",
        periodId: period.id,
        participationId: pmCandidate.participationId,
        expectedRevision: await revision(),
        confirm: true,
      });
      currentPm = (
        await booking({
          action: "assign",
          periodId: period.id,
          participationId: pmCandidate.participationId,
          expectedRevision: await revision(),
          slotId: ten.id,
          interviewerId: pmInterviewer.id,
          confirm: true,
        })
      ).booking;
      startRace = [
        { status: "fulfilled", value: await start(pmPrincipal, currentPm) },
      ];
    }
    const pmStarted = startRace[0].value;
    assert.equal(pmStarted.status, "IN_PROGRESS");
    assert.deepEqual(await start(pmPrincipal, currentPm), pmStarted);
    assert.equal(pmStarted.form.rubric.maxPoints, 32);
    const revised = structuredClone(pmStarted.form.rubric.sections);
    revised[0].fields[0].label += " (edited)";
    await saveRubric({
      role: pmRole,
      definition: { sections: revised },
      expectedVersion: pmStarted.form.rubric.version,
    });
    assert.deepEqual(
      await readEvaluation(pmPrincipal, currentPm.id),
      pmStarted,
    );

    const sdStarted = await start(sdPrincipal, await activeBooking(sdRole));
    assert.equal(sdStarted.form.juniorEligible, true);
    assert.ok(
      sdStarted.form.rubric.sections
        .flatMap(({ fields }) => fields)
        .some(
          (field) =>
            field.kind === "choice" &&
            field.options.some(({ juniorOnly }) => juniorOnly),
        ),
    );
    await assert.rejects(readEvaluation(pmPrincipal, currentSd.id), {
      status: 404,
    });
    await assert.rejects(
      submitEvaluation(
        pmPrincipal,
        currentPm.id,
        { answers: {}, interviewNotes: "" },
        clock,
      ),
      { status: 422 },
    );

    function evaluation(form, notes) {
      const answers = {};
      for (const { fields } of form.rubric.sections) {
        for (const field of fields) {
          if (field.kind === "points" && field.required)
            answers[field.id] = field.min;
          if (field.kind === "boolean" && field.required)
            answers[field.id] = false;
          if (field.kind === "choice" && field.required)
            answers[field.id] = field.options[0].id;
        }
      }
      return { answers, interviewNotes: notes };
    }
    const pmSubmission = evaluation(
      pmStarted.form,
      "PM private notes\nsecond line",
    );
    const submitPm = () =>
      submitEvaluation(pmPrincipal, currentPm.id, pmSubmission, clock);
    const [pmScore, replay, sdScore] = await Promise.all([
      submitPm(),
      submitPm(),
      submitEvaluation(
        sdPrincipal,
        currentSd.id,
        evaluation(sdStarted.form, "SD private notes"),
        clock,
      ),
    ]);
    assert.deepEqual(pmScore, replay);
    assert.equal(pmScore.result.points, 0);
    assert.equal(sdScore.result.maxPoints, 24);
    await assert.rejects(
      submitEvaluation(
        pmPrincipal,
        currentPm.id,
        {
          ...pmSubmission,
          interviewNotes: "Changed private notes",
        },
        clock,
      ),
      { status: 409 },
    );

    const pmHistory = await readEvaluationHistory(pmRef);
    const sdHistory = await readEvaluationHistory(sdRef);
    assert.equal(pmHistory[0].interviewNotes, pmSubmission.interviewNotes);
    assert.equal(
      pmHistory[0].rubric.sections[0].fields[0].label,
      pmStarted.form.rubric.sections[0].fields[0].label,
    );
    assert.equal(sdHistory[0].interviewNotes, "SD private notes");
    assert.equal(
      (
        await db.productManager.findUniqueOrThrow({
          where: { id: pmRef.applicationId },
        })
      ).reviewerScore,
      81,
    );
    assert.equal(await db.interviewEvaluation.count(), 2);
    const audits = await db.interviewBookingHistory.findMany({
      where: { bookingId: currentPm.id },
      orderBy: { version: "asc" },
    });
    assert.equal(audits[0].after.status, "SCHEDULED");
    assert.equal(audits[0].actorKind, "ADMIN");
    assert.deepEqual(
      audits.slice(-2).map(({ after }) => after.status),
      ["IN_PROGRESS", "COMPLETED"],
    );
    assert.deepEqual(
      audits.slice(-2).map(({ actorKind }) => actorKind),
      ["INTERVIEWER", "INTERVIEWER"],
    );
    assert.ok(!JSON.stringify(audits).includes("private notes"));
    const notices = await db.interviewNotification.findMany({
      where: { bookingId: { not: null } },
    });
    const uniqueNotices = new Set(
      notices.map(
        ({ eventKey, recipientKey, revision }) =>
          `${eventKey}/${recipientKey}/${revision}`,
      ),
    );
    assert.equal(uniqueNotices.size, notices.length);
    assert.ok(!JSON.stringify(notices).includes("private notes"));

    const { deleteApplications } = model("ats-lifecycle");
    await deleteApplications(pmRole, pmRef.applicationId);
    assert.equal(await db.interviewEvaluation.count(), 1);
    assert.equal(
      (await readEvaluationHistory(sdRef))[0].interviewNotes,
      "SD private notes",
    );
  },
);
