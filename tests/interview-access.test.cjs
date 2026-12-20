const assert = require("node:assert/strict");
const { test } = require("node:test");
const { load } = require("./helpers/interview-db.cjs");

const model = (file) => load(`database/db/models/interview/${file}.ts`);

function setupEnv(t, values) {
  const previous = new Map(Object.keys(values).map((key) => [key, process.env[key]]));
  Object.assign(process.env, values);
  t.after(() => {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

function reply() {
  return {
    statusCode: 200, headers: {}, body: undefined,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(body) { this.body = body; return this; },
  };
}

test("invitation codes preserve leading zeroes, and delivery ciphertext is scoped to its revision", (t) => {
  setupEnv(t, { INTERVIEW_CREDENTIAL_KEY: "12".repeat(32), INTERVIEW_DELIVERY_KEY: "34".repeat(32) });
  const { createInvitationCode, credentialKey, deliveryKey, encryptInvitationCode, decryptInvitationCode, scopedDigest } = model("credentials");
  const code = createInvitationCode((size) => {
    assert.equal(size, 10_000_000);
    return 12345;
  });
  assert.equal(code, "0012345");
  const context = "invitation:pm-test:1";
  const ciphertext = encryptInvitationCode(code, deliveryKey(), context);
  assert.equal(ciphertext.includes(code), false);
  assert.equal(decryptInvitationCode(ciphertext, deliveryKey(), context), code);
  assert.throws(() => decryptInvitationCode(ciphertext, deliveryKey(), "invitation:pm-test:2"));
  assert.notEqual(scopedDigest(credentialKey(), "invitation", code), scopedDigest(credentialKey(), "login-source", code));
  process.env.INTERVIEW_DELIVERY_KEY = process.env.INTERVIEW_CREDENTIAL_KEY;
  assert.throws(deliveryKey, { status: 503 });
});

test("new interviewer passwords use salted scrypt, and role selection requires valid distinct roles", async () => {
  const { hashInterviewerPassword, verifyInterviewerPassword } = model("credentials");
  const cleartext = "A synthetic interviewer password";
  const hash = await hashInterviewerPassword(cleartext);
  assert.match(hash, /^scrypt-15-8-3:[a-f0-9]{32}:[a-f0-9]{64}$/);
  assert.notEqual(hash, await hashInterviewerPassword(cleartext));
  assert.equal(await verifyInterviewerPassword(cleartext, hash), true);
  assert.equal(await verifyInterviewerPassword("wrong password", hash), false);
  assert.equal(await verifyInterviewerPassword(cleartext, undefined), false);
  const { saveInterviewerSchema } = model("interviewers");
  const request = { action: "create", name: "Morgan Example", email: "MORGAN@EXAMPLE.TEST", password: cleartext };
  for (const permittedRoles of [["product_manager"], ["software_developer"], ["product_manager", "software_developer"]]) {
    assert.equal(saveInterviewerSchema.parse({ ...request, permittedRoles }).email, "morgan@example.test");
  }
  for (const permittedRoles of [[], ["not-a-role"], ["product_manager", "product_manager"]]) {
    assert.equal(saveInterviewerSchema.safeParse({ ...request, permittedRoles }).success, false);
  }
});

test("session route gates the feature, verifies origin, preserves opaque cookies and returns minimal public identity", async (t) => {
  setupEnv(t, {
    NODE_ENV: "production", INTERVIEW_FEATURE_ENABLED: "false", INTERVIEW_PORTAL_ORIGIN: "https://build.example.test",
  });
  const { default: handler } = load("src/pages/api/interview/session.ts");
  const sessions = model("sessions");
  let signedIn = false;
  let revocations = 0;
  const expiresAt = "2099-01-17T05:00:00.000Z";
  const token = "x".repeat(43);
  const identity = { kind: "candidate", role: "product_manager", expiresAt };
  t.mock.method(sessions, "signInPortal", async (body, source) => {
    assert.deepEqual(body, { kind: "candidate", code: "0123456" });
    assert.equal(source, "127.0.0.1");
    signedIn = true;
    return { token, identity };
  });
  t.mock.method(sessions, "getPortalSession", async () => signedIn
    ? { ...identity, expiresAt: new Date(expiresAt), sessionId: "secret-id", participationId: "pm-id", periodId: "period" }
    : null);
  t.mock.method(sessions, "revokePortalSession", async () => { revocations++; });
  const allowed = { origin: "https://build.example.test", "x-interview-request": "1" };
  async function invoke(method, body, headers = allowed) {
    const res = reply();
    await handler({ method, headers, body, cookies: {}, socket: { remoteAddress: "127.0.0.1" } }, res);
    assert.equal(res.headers["Cache-Control"], "no-store");
    return res;
  }
  assert.equal((await invoke("GET")).statusCode, 404);
  process.env.INTERVIEW_FEATURE_ENABLED = "true";
  assert.equal((await invoke("GET")).statusCode, 401);
  assert.equal((await invoke("PATCH")).statusCode, 405);
  assert.equal((await invoke("POST", {}, { origin: "https://outside.example.test", "x-interview-request": "1" })).statusCode, 403);
  assert.equal((await invoke("POST", { kind: "candidate", code: 123456 })).statusCode, 422);
  const created = await invoke("POST", { kind: "candidate", code: "0123456" });
  assert.deepEqual(created.body, { identity });
  assert.match(created.headers["Set-Cookie"], /^__Host-build-interview=x{43}; Path=\/; HttpOnly; SameSite=Strict; Secure;/);
  assert.deepEqual((await invoke("GET")).body, { identity });
  const logout = await invoke("DELETE");
  assert.deepEqual(logout.body, { success: true });
  assert.match(logout.headers["Set-Cookie"], /Max-Age=0/);
  assert.equal(revocations, 2);
});

test("the outbox route only invokes the worker with configured bearer authorization", async (t) => {
  setupEnv(t, { INTERVIEW_FEATURE_ENABLED: "true", INTERVIEW_WORKER_SECRET: "56".repeat(32) });
  const { default: handler } = load("src/pages/api/internal/interview/deliver.ts");
  let runs = 0;
  t.mock.method(model("outbox"), "drainInterviewOutbox", async () => {
    runs++;
    return { sent: 1 };
  });
  async function invoke(method, authorization) {
    const res = reply();
    await handler({ method, headers: { authorization } }, res);
    return res;
  }
  assert.equal((await invoke("GET")).statusCode, 405);
  assert.equal((await invoke("POST")).statusCode, 401);
  assert.equal((await invoke("POST", `Bearer ${"00".repeat(32)}`)).statusCode, 401);
  assert.equal((await invoke("POST", `Bearer ${process.env.INTERVIEW_WORKER_SECRET}`)).statusCode, 200);
  assert.equal(runs, 1);
});

test("reconciliation exposes uncertain delivery metadata and requires an explicitly confirmed resolution", async (t) => {
  setupEnv(t, { INTERVIEW_FEATURE_ENABLED: "true", INTERVIEW_WORKER_SECRET: "56".repeat(32) });
  const { default: handler } = load("src/pages/api/internal/interview/reconcile.ts");
  const reconciliation = model("reconciliation");
  const metadata = [{ id: "notice", kind: "INVITATION", eventKey: "invitation:application", revision: 1 }];
  t.mock.method(reconciliation, "listUncertainDeliveries", async () => metadata);
  const resolved = [];
  t.mock.method(reconciliation, "reconcileInterviewDelivery", async (request) => {
    resolved.push(request);
    return { success: true };
  });
  async function invoke(method, body, authorized = true) {
    const res = reply();
    const authorization = authorized ? `Bearer ${process.env.INTERVIEW_WORKER_SECRET}` : undefined;
    await handler({ method, body, headers: { authorization } }, res);
    assert.equal(res.headers["Cache-Control"], "no-store");
    return res;
  }
  assert.equal((await invoke("GET", undefined, false)).statusCode, 401);
  assert.deepEqual((await invoke("GET")).body, { deliveries: metadata });
  assert.equal((await invoke("PATCH", { action: "suppress", noticeId: "notice" })).statusCode, 422);
  assert.equal((await invoke("PATCH", { action: "accepted", noticeId: "notice", confirm: true })).statusCode, 422);
  const resolution = { action: "accepted", noticeId: "notice", confirm: true, providerId: "synthetic-provider-id" };
  assert.deepEqual((await invoke("PATCH", resolution)).body, { success: true });
  assert.deepEqual(resolved, [resolution]);
});
