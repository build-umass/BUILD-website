const assert = require("node:assert/strict");
const { test } = require("node:test");
const { PrismaClient } = require("@prisma/client");
const { isolatedInterviewUrl, load } = require("./helpers/interview-db.cjs");

const databaseUrl = isolatedInterviewUrl(process.env.INTERVIEW_ACCESS_TEST_URL);
const model = (file) => load(`database/db/models/interview/${file}.ts`);

test("account and invitation contention, expiry, reissue and retry persist safely on PostgreSQL", { skip: !databaseUrl }, async (t) => {
  const db = new PrismaClient({ datasourceUrl: databaseUrl });
  globalThis.prisma = db;
  t.after(async () => {
    delete globalThis.prisma;
    await db.$disconnect();
  });
  t.mock.method(globalThis, "fetch", async () => { throw new Error("Only the fake provider is allowed"); });
  const settings = {
    INTERVIEW_FEATURE_ENABLED: "true",
    INTERVIEW_PORTAL_ORIGIN: "https://build.example.test",
    INTERVIEW_CREDENTIAL_KEY: "12".repeat(32),
    INTERVIEW_DELIVERY_KEY: "34".repeat(32),
    RESEND_API_KEY: "synthetic-provider-key",
    ATS_FROM_EMAIL: "Recruiting <recruiting@example.test>",
  };
  const previousEnv = new Map(Object.keys(settings).map((key) => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of previousEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  Object.assign(process.env, settings);

  const { savePeriod } = model("period");
  const { saveInterviewer } = model("interviewers");
  const { queueInterviewInvitations } = model("invitations");
  const { drainInterviewOutbox } = model("outbox");
  const { signInPortal, portalCookie, getPortalSession } = model("sessions");
  const { getAvailability, replaceAvailability } = model("availability");
  const period = await savePeriod({
    action: "create", name: "Synthetic access checks", startDate: "2099-01-16", endDate: "2099-01-16",
    openDates: ["2099-01-16"], startTime: "09:00", endTime: "11:00", slotDurationMinutes: 30,
    softwareDeveloperSlotDurationMinutes: 60,
  });
  await db.atsEmailTemplate.create({
    data: {
      role: "product_manager", kind: "interview", subject: "Synthetic PM invitation",
      body: "**Interview access**\n{{ code }}\n- <u>Read the instructions</u>",
    },
  });
  let now = new Date("2099-01-14T18:00:00.000Z");
  const clock = () => now;
  const queue = (request, codes) => queueInterviewInvitations(request, { clock, drawCode: () => {
    const code = codes.shift();
    assert.ok(code);
    return code;
  } });
  const results = await Promise.all([
    queue({ kind: "interview" }, ["0123456", "0012345"]),
    queue({ kind: "interview" }, ["0123456", "0012345"]),
  ]);
  assert.deepEqual(results.map((result) => result.queued).sort(), [0, 2]);
  assert.equal(await db.interviewIssuedCode.count(), 2);
  const notices = await db.interviewNotification.findMany();
  for (const code of ["0123456", "0012345"]) {
    assert.equal(JSON.stringify(notices).includes(code), false);
  }
  assert.equal(await db.interviewInvitationSecret.count(), 2);
  const messages = [];
  const fakeProvider = async (mail) => {
    messages.push(mail);
    if (messages.length === 1) return { status: "failed", error: "Synthetic rejection" };
    if (messages.length === 2) return { status: "uncertain", error: "Synthetic lost response" };
    return { status: "sent", providerId: "synthetic-accepted" };
  };
  assert.deepEqual(await drainInterviewOutbox({ clock, deliver: fakeProvider }), { sent: 0, failed: 1, uncertain: 1, expired: 0, suppressed: 0 });
  assert.equal(await db.interviewInvitationSecret.count(), 2);
  assert.equal((await drainInterviewOutbox({ clock, deliver: fakeProvider })).sent, 0);
  now = new Date(now.getTime() + 60_000);
  assert.equal((await drainInterviewOutbox({ clock, deliver: fakeProvider })).sent, 1);
  assert.equal(messages[0].idempotencyKey, messages[2].idempotencyKey);
  assert.equal(messages[0].text, messages[2].text);
  assert.equal(messages[0].html, messages[2].html);
  assert.equal(await db.interviewInvitationSecret.count(), 1);
  const codesByRole = new Map(messages.slice(0, 2).map((mail) => [
    mail.text.includes("Interview role: Product Manager") ? "product_manager" : "software_developer",
    mail.text.match(/\b\d{7}\b/)[0],
  ]));
  const pmMail = messages.find(({ subject }) => subject === "Synthetic PM invitation");
  assert.ok(pmMail.text.startsWith(`Interview access\nYour seven-digit code: ${codesByRole.get("product_manager")}\nInterview role: Product Manager\n`));
  assert.match(pmMail.text, /Access expires: [^\n]+\n- Read the instructions$/);
  assert.match(pmMail.html, /^<strong>Interview access<\/strong><br>Your seven-digit code:/);
  assert.match(pmMail.html, /<ul><li><u>Read the instructions<\/u><\/li><\/ul>/);
  assert.match(pmMail.html, /<a href="https:\/\/build.example.test\/interview">/);
  assert.doesNotMatch(pmMail.text, /{{\s*code\s*}}/);
  assert.equal(pmMail.text.match(/Interview portal:/g).length, 1);
  assert.ok(messages.some(({ text }) => text.includes(`Your seven-digit code: ${codesByRole.get("software_developer")}`)));
  const login = (input) => signInPortal(input, "synthetic-campus", clock);
  function withCookie({ token, identity }) {
    const name = portalCookie(token, new Date(identity.expiresAt)).split("=")[0];
    return { cookies: { [name]: token } };
  }
  const oldPm = await login({ kind: "candidate", code: codesByRole.get("product_manager") });
  const sd = await login({ kind: "candidate", code: codesByRole.get("software_developer") });
  const pmSession = await getPortalSession(withCookie(oldPm));
  const pmAvailability = await getAvailability(pmSession, now);
  const sdAvailability = await getAvailability(await getPortalSession(withCookie(sd)), now);
  assert.equal(pmAvailability.slots.length, 4);
  assert.ok(pmAvailability.slots.every(({ role }) => role === "product_manager"));
  assert.equal(sdAvailability.slots.length, 2);
  assert.ok(sdAvailability.slots.every(({ role }) => role === "software_developer"));
  const savePm = (slotIds) => replaceAvailability(pmSession, {
    periodId: period.id, gridVersion: period.gridVersion, availabilityVersion: pmAvailability.availabilityVersion, slotIds,
  }, now);
  await assert.rejects(savePm([sdAvailability.slots[0].id]), { code: "INVALID_INPUT" });
  assert.deepEqual((await savePm([pmAvailability.slots[0].id])).slotIds, [pmAvailability.slots[0].id]);
  const repeat = await login({ kind: "candidate", code: codesByRole.get("product_manager") });
  assert.equal(repeat.identity.role, "product_manager");
  assert.notEqual(repeat.token, oldPm.token);

  await queue({
    kind: "interview", action: "reissue", application: { role: "product_manager", applicationId: "prior-pm" },
    confirm: true, expectedPeriodId: period.id,
  }, ["0123456", "0012345", "0000009"]);
  assert.equal(await db.interviewIssuedCode.count(), 3);
  assert.equal(await getPortalSession(withCookie(oldPm)), null);
  assert.equal(await getPortalSession(withCookie(repeat)), null);
  assert.equal((await getPortalSession(withCookie(sd))).role, "software_developer");
  assert.equal((await login({ kind: "candidate", code: "0000009" })).identity.role, "product_manager");

  const crowd = await Promise.allSettled(Array.from({ length: 60 }, (_, index) =>
    login({ kind: "candidate", code: String(3000000 + index) }),
  ));
  assert.ok(crowd.every(({ status, reason }) => status === "rejected" && reason.status === 401));
  const distributed = await Promise.allSettled(Array.from({ length: 10 }, (_, index) =>
    signInPortal({ kind: "candidate", code: "8777777" }, `synthetic-source-${index}`, clock),
  ));
  assert.equal(distributed.filter(({ reason }) => reason?.status === 429).length, 2);
  assert.ok(distributed.every(({ status, reason }) => status === "rejected" && [401, 429].includes(reason.status)));

  const password = "Synthetic interviewer password";
  const interviewer = await saveInterviewer({
    action: "create", name: "Synthetic Interviewer", email: "interviewer@example.test",
    permittedRoles: ["product_manager", "software_developer"], password, periodId: period.id,
  });
  assert.equal("passwordHash" in interviewer, false);
  const interviewerLogin = await login({ kind: "interviewer", email: interviewer.email, password });
  assert.deepEqual(interviewerLogin.identity.permittedRoles, ["product_manager", "software_developer"]);
  const interviewerAvailability = await getAvailability(await getPortalSession(withCookie(interviewerLogin)), now);
  assert.equal(interviewerAvailability.slots.length, 6);
  const candidate = await db.interviewParticipation.findFirstOrThrow({ where: { periodId: period.id, role: "product_manager" } });
  const slot = await db.interviewSlot.findFirstOrThrow({ where: { periodId: period.id, role: "product_manager" } });
  await db.interviewBooking.create({ data: {
    periodId: period.id, participationId: candidate.id, personId: candidate.personId, role: candidate.role,
    interviewerId: interviewer.id, slotId: slot.id,
  } });
  const target = { interviewerId: interviewer.id, expectedVersion: interviewer.version };
  await assert.rejects(saveInterviewer({ action: "update", ...target, permittedRoles: ["software_developer"] }), { code: "UNRESOLVED_INTERVIEWS" });
  await assert.rejects(saveInterviewer({ action: "disable", ...target, confirm: true }), { code: "UNRESOLVED_INTERVIEWS" });
  const reduced = await saveInterviewer({ action: "update", ...target, permittedRoles: ["product_manager"] });
  assert.deepEqual((await getPortalSession(withCookie(interviewerLogin))).permittedRoles, ["product_manager"]);
  const changed = await saveInterviewer({
    action: "update", interviewerId: interviewer.id, expectedVersion: reduced.version,
    password: "Replacement synthetic interviewer password",
  });
  assert.equal(await getPortalSession(withCookie(interviewerLogin)), null);
  await db.interviewBooking.updateMany({ where: { interviewerId: interviewer.id }, data: { status: "CANCELLED" } });
  await saveInterviewer({ action: "disable", interviewerId: interviewer.id, expectedVersion: changed.version, confirm: true });
  await assert.rejects(login({
    kind: "interviewer", email: interviewer.email, password: "Replacement synthetic interviewer password",
  }), { status: 401 });

  const interrupted = await db.interviewNotification.findFirstOrThrow({
    where: { kind: "INVITATION", status: "PENDING" },
  });
  await db.interviewNotification.update({
    where: { id: interrupted.id },
    data: { status: "SENDING", claimedAt: new Date(now.getTime() - 16 * 60_000), attempts: 1 },
  });
  let unexpectedSendCount = 0;
  await drainInterviewOutbox({ clock, deliver: async () => {
    unexpectedSendCount++;
    return { status: "failed", error: "Unexpected synthetic delivery" };
  } });
  assert.equal(unexpectedSendCount, 0);
  assert.equal((await db.interviewNotification.findUniqueOrThrow({ where: { id: interrupted.id } })).status, "UNCERTAIN");
  const { reconcileInterviewDelivery } = model("reconciliation");
  await reconcileInterviewDelivery({ action: "accepted", noticeId: interrupted.id, providerId: "synthetic-reconciled", confirm: true });
  assert.equal((await db.interviewNotification.findUniqueOrThrow({ where: { id: interrupted.id } })).status, "SENT");
  assert.equal(await db.interviewInvitationSecret.count({ where: { notificationId: interrupted.id } }), 0);

  const sdSession = await getPortalSession(withCookie(sd));
  await db.interviewInvitation.update({ where: { participationId: sdSession.participationId }, data: { expiresAt: new Date(0) } });
  assert.equal(await getPortalSession(withCookie(sd)), null);
  now = new Date("2099-01-17T05:00:00Z");
  await assert.rejects(login({ kind: "candidate", code: "0000009" }), { status: 401 });
  await drainInterviewOutbox({ clock, deliver: async () => { throw new Error("Expired invitation must not be sent"); } });
  assert.equal(await db.interviewInvitationSecret.count(), 0);
});
