const assert = require("node:assert/strict");
const { test } = require("node:test");
const { PrismaClient } = require("@prisma/client");
const { setTimeout: pause } = require("node:timers/promises");
const { openChromium } = require("./helpers/interview-chromium.cjs");
const { isolatedInterviewUrl, load } = require("./helpers/interview-db.cjs");
const {
  adminPassword,
  client,
  fixtureEnv,
  origin,
  requiredAnswers,
  startProduction,
} = require("./helpers/interview-production.cjs");

const databaseUrl = isolatedInterviewUrl(
  process.env.INTERVIEW_RELEASE_HTTP_TEST_URL,
);
const model = (name) => load(`database/db/models/interview/${name}.ts`);
const password = "Wave 4 synthetic interviewer password";
const pmRole = "product_manager";
const sdRole = "software_developer";
const applicationQuery = (role, id) =>
  new URLSearchParams({ role, applicationId: id });
const startRequest = {
  method: "POST",
  body: { expectedVersion: 1, confirm: true },
};

async function waitForAvailability(page, expression) {
  for (let attempt = 0; attempt < 80; attempt++) {
    try {
      const value = await page.evaluate(expression);
      if (value) return value;
    } catch (error) {
      if (!/context|navigat/i.test(error.message)) throw error;
    }
    await pause(100);
  }
  throw new Error(`Availability UI timed out: ${expression}`);
}

function availablePoints(page, count) {
  return waitForAvailability(page, `(async () => {
    const slots = [...document.querySelectorAll('button[data-availability-slot]:enabled')];
    if (slots.length !== ${count}) return false;
    slots[0].scrollIntoView({block: 'center'});
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return slots.map(slot => {
      const rect = slot.getBoundingClientRect();
      return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
    });
  })()`);
}

test(
  "release HTTP journey preserves role isolation and existing ATS access",
  { skip: !databaseUrl, timeout: 90_000 },
  async (t) => {
    const db = new PrismaClient({ datasourceUrl: databaseUrl });
    globalThis.prisma = db;
    t.after(async () => {
      delete globalThis.prisma;
      await db.$disconnect();
    });
    Object.assign(process.env, fixtureEnv);
    const realFetch = globalThis.fetch;
    t.mock.method(globalThis, "fetch", (input, init) => {
      assert.equal(
        new URL(input).origin,
        origin,
        "Use the fake provider for outgoing email",
      );
      return realFetch(input, init);
    });
    const signedOut = client();

    const disabledApp = await startProduction(databaseUrl, {
      INTERVIEW_FEATURE_ENABLED: "false",
    });
    try {
      for (const path of ["/", "/about", "/services", "/projects", "/contact", "/apply", "/apply/product-manager", "/apply/software-developer"]) {
        const html = await signedOut(path, { status: 200, html: true });
        assert.doesNotMatch(html, /aria-label="Admin navigation"/);
      }
      await signedOut("/interview", { status: 404, html: true });
      await signedOut("/interview/score/fixture", { status: 404, html: true });
      await signedOut("/api/interview/session", { status: 404 });
      await signedOut("/api/admin/interview/period", { status: 404 });
      await signedOut("/api/internal/interview/deliver", {
        method: "POST",
        status: 404,
      });
    } finally {
      await disabledApp.stop();
    }
    const unconfiguredApp = await startProduction(databaseUrl, {
      INTERVIEW_CREDENTIAL_KEY: "",
      INTERVIEW_WORKER_SECRET: "",
    });
    try {
      const login = await signedOut("/api/interview/session", {
        method: "POST",
        body: { kind: "interviewer", email: "pm@example.test", password },
        status: 503,
      });
      assert.equal(login.code, "INTERVIEW_ACCESS_UNAVAILABLE");
      await signedOut("/api/internal/interview/deliver", {
        method: "POST",
        status: 503,
      });
    } finally {
      await unconfiguredApp.stop();
    }

    const { savePeriod } = model("period");
    const { saveInterviewer } = model("interviewers");
    const { drainInterviewOutbox } = model("outbox");
    const period = await savePeriod({
      action: "create",
      name: "Wave 4 winter fixture",
      startDate: "2099-01-16",
      endDate: "2099-01-16",
      openDates: ["2099-01-16"],
      startTime: "09:00",
      endTime: "12:00",
      slotDurationMinutes: 60,
    });
    for (const [label, role] of [
      ["pm", pmRole],
      ["sd", sdRole],
    ]) {
      await saveInterviewer({
        action: "create",
        name: `${label} interviewer`,
        email: `${label}@example.test`,
        password,
        permittedRoles: [role],
        periodId: period.id,
      });
    }
    await db.productManager.update({
      where: { id: "prior-pm" },
      data: { stage: "RESUME_REVIEW" },
    });
    await db.softwareDeveloper.update({
      where: { id: "prior-sd" },
      data: { stage: "RESUME_REVIEW" },
    });
    const app = await startProduction(databaseUrl);
    t.after(app.stop);

    const admin = client();
    const { csrfToken } = await admin("/api/auth/csrf");
    await admin("/api/auth/callback/credentials", {
      method: "POST",
      raw: true,
      body: new URLSearchParams({
        csrfToken,
        password: adminPassword,
        callbackUrl: `${origin}/admin`,
        json: "true",
      }),
    });
    assert.equal((await admin("/api/auth/session")).user.id, "admin");
    const waitlist = await signedOut("/api/waitlist/join", {
      method: "POST",
      status: 201,
      body: { name: "Synthetic Waitlist", email: "waitlist@example.test" },
    });
    assert.equal(waitlist.success, true);
    const commonApplication = {
      fullName: "Synthetic new application",
      graduatingYear: 2031,
      majors: "Synthetic",
      resumeLink: "https://example.test/resume",
      hoursPerWeek: 4,
      availability: "Tuesday",
      previouslyApplied: false,
      whyBuild: "Synthetic",
    };
    const pmApplication = await signedOut("/api/applications/product-manager", {
      method: "POST",
      status: 201,
      body: {
        ...commonApplication,
        email: "new-pm@example.test",
        leadershipExperience: "Synthetic",
        excitingTechnology: "Synthetic",
      },
    });
    await signedOut("/api/applications/software-developer", {
      method: "POST",
      status: 201,
      body: {
        ...commonApplication,
        email: "new-sd@example.test",
        projectExperience: "Synthetic",
        technologyToLearn: "Synthetic",
        confidenceGit: 3,
        confidenceCloud: 3,
        confidenceDatabase: 3,
      },
    });
    await admin("/api/admin/ats/candidates", {
      method: "PATCH",
      body: {
        id: pmApplication.id,
        role: pmRole,
        stage: "OFFER",
      },
    });
    const offers = await admin("/api/admin/ats/notifications", {
      method: "POST",
      body: { kind: "offer" },
    });
    assert.equal(offers.sent, 1);
    assert.equal(
      await db.atsEmailDelivery.count({
        where: { kind: "confirmation", status: "sent" },
      }),
      2,
    );
    const data = await admin("/api/admin/data");
    assert.equal(data.waitlist[0].name, "Synthetic Waitlist");
    assert.equal(
      data.productManagers.find(({ id }) => id === "prior-pm").availability,
      "Monday",
    );
    assert.equal(
      data.softwareDevelopers.find(({ id }) => id === "prior-sd").availability,
      "Friday",
    );

    const chromium = process.env.INTERVIEW_CHROMIUM_BIN;
    if (chromium) {
      const browser = await openChromium(chromium);
      try {
        const [sessionName, token] = admin.sessionCookie();
        const page = await browser.page({ origin, token, sessionName });
        await page.navigate("/admin");
        async function waitFor(expression) {
          for (let attempt = 0; attempt < 80; attempt++) {
            try {
              const value = await page.evaluate(expression);
              if (value) return value;
            } catch (error) {
              if (!/context|navigat/i.test(error.message)) throw error;
            }
            await pause(100);
          }
          throw new Error(`Admin dashboard timed out: ${expression}`);
        }
        const chooseSection = (section) => waitFor(`(() => {
          const link = document.querySelector('nav[aria-label="Admin navigation"] a[href="/admin?section=${section}"]');
          if (!link) return false;
          link.click();
          return true;
        })()`);
        assert.equal(await waitFor("document.querySelector('main h1')?.textContent"), "Dashboard");
        await waitFor(`(() => {
          const logo = document.querySelector('a[aria-label="BUILD Admin"] img');
          return logo?.src.endsWith('/images/logo/admin-logo.svg') && logo.naturalWidth > 0;
        })()`);
        await waitFor(`(() => {
          const cards = [...document.querySelectorAll('[data-slot=card]')];
          return cards.some(card => card.textContent.includes('Waitlist members${data.waitlist.length}')) &&
            cards.filter(card => card.textContent.includes('Coming soon')).length === 2;
        })()`);
        await waitFor(`(() => {
          const trigger = document.querySelector('[data-sidebar=trigger]');
          if (!trigger) return false;
          trigger.click();
          return true;
        })()`);
        await waitFor('!!document.querySelector(\'[data-collapsible="icon"]\')');
        await chooseSection("budget");
        await waitFor("document.querySelector('main h1')?.textContent === 'Budget'");
        await chooseSection("attendance");
        await waitFor("document.querySelector('main h1')?.textContent === 'Attendance'");
        await chooseSection("ats");
        await waitFor("document.querySelector('[role=tab][aria-selected=true]')?.textContent === 'Pipeline'");
        const readStages = `[...document.querySelectorAll('[aria-label="Candidate pipeline"] section')].map(column => column.getAttribute('aria-label'))`;
        await waitFor(`(${readStages}).length === 6`);
        const scrolling = await page.evaluate(`(() => {
          const board = document.querySelector('[aria-label="Candidate pipeline"]');
          board.scrollLeft = board.scrollWidth;
          const result = {
            boardScrolled: board.scrollLeft > 0,
            pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
          };
          board.scrollLeft = 0;
          return result;
        })()`);
        assert.deepEqual(scrolling, { boardScrolled: true, pageOverflow: 0 });
        await page.evaluate(`(() => {
          const controls = document.querySelector('[aria-label="Visible pipeline stages"]');
          for (const button of controls.querySelectorAll('button[aria-pressed]')) {
            if (!['Resume Review', 'Interview'].includes(button.textContent.trim())) button.click();
          }
        })()`);
        await waitFor(`(${readStages}).length === 2`);
        assert.deepEqual(await page.evaluate(readStages), ["Resume Review stage", "Interview stage"]);
        await page.evaluate("window.beforePipelineReload = true");
        await page.navigate("/admin?section=ats");
        await waitFor(`!window.beforePipelineReload && (${readStages}).length === 2`);
        assert.deepEqual(await page.evaluate(readStages), ["Resume Review stage", "Interview stage"]);
        await page.evaluate(`[...document.querySelectorAll('[aria-label="Visible pipeline stages"] button')]
          .find(button => button.textContent.trim() === 'Show all').click()`);
        await waitFor(`(${readStages}).length === 6`);
        await waitFor(`(() => {
          const tab = [...document.querySelectorAll('[role=tab]')].find(tab => tab.textContent === 'ATS settings');
          if (!tab) return false;
          tab.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
          return true;
        })()`);
        await waitFor("document.querySelectorAll('main textarea').length === 4");
        await page.evaluate(`(() => {
          const field = document.querySelector('main textarea');
          const card = field.closest('[data-slot="card"]');
          field.setSelectionRange(0, 2);
          [...card.querySelectorAll('button')].find(button => button.textContent === 'Bold').click();
        })()`);
        await waitFor("document.querySelector('main textarea').value.startsWith('**')");
        await page.evaluate(`(() => {
          const field = document.querySelector('main textarea');
          const card = field.closest('[data-slot="card"]');
          field.setSelectionRange(2, 4);
          [...card.querySelectorAll('button')].find(button => button.textContent === 'Underline').click();
        })()`);
        await waitFor(`!!document.querySelector('main details strong u')`);
        await page.evaluate(`(() => {
          const field = document.querySelector('main textarea');
          const card = field.closest('[data-slot="card"]');
          field.setSelectionRange(0, 2);
          [...card.querySelectorAll('button')].find(button => button.textContent === 'Bullets').click();
          card.querySelector('details').open = true;
        })()`);
        await waitFor(`!!document.querySelector('main details[open] li strong u')`);
        await chooseSection("waitlist");
        await waitFor(`(() => {
          const remove = document.querySelector('main table button[title="Delete"]');
          if (!remove) return false;
          remove.click();
          return true;
        })()`);
        await waitFor("document.querySelector('[role=dialog]')?.textContent.includes('Confirm Delete')");
        await page.evaluate(`[...document.querySelectorAll('[role=dialog] button')]
          .find(button => button.textContent.trim() === 'Cancel').click()`);
        await waitFor("!document.querySelector('[role=dialog]')");
        await chooseSection("applications");
        await waitFor("document.querySelector('[role=tab][aria-selected=true]')?.textContent === 'Status'");
        for (const [label, filename, fixtureId] of [
          ["Product Managers", "product-managers.csv", "prior-pm"],
          ["Software Developers", "software-developers.csv", "prior-sd"],
        ]) {
          await waitFor(
            `(() => {
              const tab = [...document.querySelectorAll("[role=tab]")].find(tab => tab.textContent === ${JSON.stringify(label)});
              if (!tab) return false;
              tab.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
              return true;
            })()`,
          );
          await waitFor('[...document.querySelectorAll("button")].some(button => button.textContent.trim() === "Export CSV")');
          await page.evaluate(`(() => {
            const create = URL.createObjectURL.bind(URL);
            URL.createObjectURL = (blob) => {
              void blob.text().then(contents => window.fixtureCsv = contents);
              return create(blob);
            };
            const click = HTMLAnchorElement.prototype.click;
            HTMLAnchorElement.prototype.click = function () {
              if (this.download) window.fixtureFilename = this.download;
              else click.call(this);
            };
            window.fixtureFilename = null;
            window.fixtureCsv = null;
            [...document.querySelectorAll("button")].find(button => button.textContent.trim() === "Export CSV").click();
          })()`);
          assert.equal(await waitFor("window.fixtureFilename"), filename);
          assert.match(
            await waitFor("window.fixtureCsv"),
            new RegExp(fixtureId),
          );
        }
        const mobile = await browser.page({ origin, token, sessionName, width: 390 });
        await mobile.navigate("/admin");
        for (let attempt = 0; attempt < 80; attempt++) {
          const trigger = await mobile.evaluate('!!document.querySelector("[data-sidebar=trigger]")');
          if (trigger) break;
          await pause(100);
        }
        await mobile.evaluate('document.querySelector("[data-sidebar=trigger]").click()');
        const mobileLink = 'nav[aria-label="Admin navigation"] a[href="/admin?section=waitlist"]';
        for (let attempt = 0; attempt < 80; attempt++) {
          if (await mobile.evaluate(`!!document.querySelector(${JSON.stringify(mobileLink)})`)) break;
          await pause(100);
        }
        await mobile.evaluate(`document.querySelector(${JSON.stringify(mobileLink)}).click()`);
        let mobileWaitlist = false;
        for (let attempt = 0; attempt < 80; attempt++) {
          mobileWaitlist = await mobile.evaluate(`document.querySelector('main h1')?.textContent === 'Waitlist'
            && document.querySelector('main table')?.textContent.includes('Synthetic Waitlist')
            && !document.querySelector('[role=dialog]')
            && document.documentElement.scrollWidth <= window.innerWidth`);
          if (mobileWaitlist) break;
          await pause(100);
        }
        assert.equal(mobileWaitlist, true);
      } finally {
        await browser.close();
      }
    }
    for (const [role, id] of [
      [pmRole, "prior-pm"],
      [sdRole, "prior-sd"],
    ]) {
      await admin("/api/admin/ats/candidates", {
        method: "PATCH",
        body: { id, role, stage: "INTERVIEW" },
      });
    }
    const queued = await admin("/api/admin/ats/notifications", {
      method: "POST",
      body: { kind: "interview", expectedPeriodId: period.id },
    });
    assert.equal(queued.queued, 2);
    assert.equal(queued.distinctPeople, 1);
    const inbox = [];
    const fakeDelivery = async (message) => {
      inbox.push(message);
      return { status: "sent", providerId: `wave4-fake-${inbox.length}` };
    };
    assert.equal(
      (await drainInterviewOutbox({ deliver: fakeDelivery })).sent,
      2,
    );
    assert.equal(new Set(inbox.map(({ to }) => to.toLowerCase())).size, 1);
    const codes = inbox.map(({ text }) => text.match(/\b\d{7}\b/)[0]);
    assert.equal(new Set(codes).size, 2);
    assert.ok(
      inbox.every(
        ({ text }) =>
          text.includes("EST (New York)") &&
          text.includes(origin + "/interview"),
      ),
    );
    const persisted = JSON.stringify(await db.interviewNotification.findMany());
    for (const code of codes) assert.ok(!persisted.includes(code));
    assert.equal(await db.interviewInvitationSecret.count(), 0);

    const candidates = new Map();
    for (const code of codes) {
      const request = client();
      const { identity } = await request("/api/interview/session", {
        method: "POST",
        body: { kind: "candidate", code },
      });
      assert.deepEqual(Object.keys(identity).sort(), [
        "expiresAt",
        "kind",
        "role",
      ]);
      assert.equal(identity.expiresAt, "2099-01-17T05:00:00.000Z");
      candidates.set(identity.role, request);
    }
    const interviewers = new Map();
    for (const [label, role] of [
      ["pm", pmRole],
      ["sd", sdRole],
    ]) {
      const request = client();
      const { identity } = await request("/api/interview/session", {
        method: "POST",
        body: { kind: "interviewer", email: `${label}@example.test`, password },
      });
      assert.deepEqual(identity.permittedRoles, [role]);
      assert.deepEqual(Object.keys(identity).sort(), [
        "expiresAt",
        "kind",
        "name",
        "permittedRoles",
      ]);
      interviewers.set(role, request);
    }

    const adminRoutes = [
      ["GET", "/api/admin/interview/period"],
      ["GET", "/api/admin/interview/tracking"],
      ["GET", "/api/admin/interview/bookings?periods=1"],
      ["POST", "/api/admin/interview/previews"],
      ["GET", "/api/admin/interview/interviewers"],
      ["GET", "/api/admin/interview/rubrics"],
      [
        "GET",
        `/api/admin/interview/eligibility?${applicationQuery(pmRole, "prior-pm")}`,
      ],
      [
        "GET",
        `/api/admin/interview/evaluations?${applicationQuery(pmRole, "prior-pm")}`,
      ],
      ["GET", "/api/admin/ats/notifications"],
      ["GET", "/api/admin/ats/candidates"],
      ["DELETE", "/api/admin/delete"],
    ];
    for (const request of [
      signedOut,
      ...candidates.values(),
      ...interviewers.values(),
    ]) {
      for (const [method, path] of adminRoutes)
        await request(path, { method, status: 401 });
    }
    for (const request of [signedOut, admin]) {
      for (const path of [
        "/session",
        "/availability",
        "/me",
        "/schedule",
        "/bookings/fixture/evaluation",
      ]) {
        await request("/api/interview" + path, { status: 401 });
      }
      await request("/api/interview/bookings/fixture/start", {
        ...startRequest,
        status: 401,
      });
    }
    await admin("/api/internal/interview/deliver", {
      method: "POST",
      status: 401,
    });
    await admin("/api/internal/interview/reconcile", { status: 401 });
    const listed = await admin("/api/admin/interview/bookings?periods=1");
    assert.equal(listed.periods[0].id, period.id);

    for (const path of [
      "period",
      "bookings",
      "previews",
      "interviewers",
      "rubrics",
      "eligibility",
    ]) {
      await admin("/api/admin/interview/" + path, {
        method: "POST",
        body: {},
        headerOrigin: "https://unrelated.example.test",
        status: 403,
      });
    }
    const create = {
      method: "POST",
      body: {
        action: "create",
        periodId: period.id,
        continueWithMissing: false,
      },
    };
    const warning = await admin("/api/admin/interview/previews", {
      ...create,
      status: 409,
    });
    assert.deepEqual(warning.missingAvailability, {
      candidateApplications: 2,
      interviewers: 2,
    });
    const savedInBrowser = new Set();
    if (chromium) {
      const browser = await openChromium(chromium);
      try {
        for (const [request, input] of [[candidates.get(pmRole), "mouse"], [interviewers.get(pmRole), "touch"]]) {
          const [sessionName, token] = request.sessionCookie("build-interview");
          const page = await browser.page({ origin, sessionName, token });
          await page.navigate("/interview");
          const waitFor = (expression) => waitForAvailability(page, expression);
          await waitFor("document.querySelector('header img[src*=admin-logo]')?.naturalWidth > 0");
          if (input === "touch") {
            await waitFor(`(() => {
              const edit = [...document.querySelectorAll("button")].find(button => button.textContent === "Edit availability");
              if (!edit) return false;
              edit.click();
              return true;
            })()`);
          }
          const points = await availablePoints(page, 12);
          const selected = (size) => waitFor(`document.querySelectorAll('button[data-availability-slot][aria-pressed="true"]').length === ${size}`);
          await page.drag(points[0], points[1], input);
          await selected(2);
          await page.drag(points[0], points[1], input);
          await selected(0);
          if (input === "mouse") {
            await page.drag(points[0], points[0], input);
            await selected(1);
            await page.evaluate(`[...document.querySelectorAll("button")].find(button => button.textContent === "Save availability").click()`);
            await waitFor(`document.body.textContent.includes("Your draft is saved.")`);
            const draft = await request("/api/interview/availability");
            assert.equal(draft.submittedAt, null);
            assert.equal(draft.selectedCellIds.length, 1);
            assert.deepEqual(draft.slotIds, []);
            await page.evaluate("window.beforeAvailabilityReload = true");
            await page.navigate("/interview");
            await waitFor(`!window.beforeAvailabilityReload && document.body.textContent.includes("Your draft is saved.")`);
            await selected(1);
            const reloaded = await availablePoints(page, 12);
            await page.drag(reloaded[1], reloaded[11], input);
          } else {
            await page.drag(points[0], points[11], input);
          }
          await selected(12);
          await page.evaluate(`[...document.querySelectorAll("button")].find(button => button.textContent === "Save availability").click()`);
          await waitFor(`document.body.textContent.includes(${JSON.stringify(input === "mouse" ? "You will receive an interview slot shortly." : "Availability saved.")})`);
          const saved = await request("/api/interview/availability");
          assert.equal(saved.slotIds.length, 3);
          savedInBrowser.add(request);
        }
      } finally {
        await browser.close();
      }
    }
    for (const request of [...candidates.values(), ...interviewers.values()]) {
      const current = await request("/api/interview/availability");
      const write = {
        method: "PUT",
        body: {
          periodId: period.id,
          gridVersion: current.gridVersion,
          availabilityVersion: current.availabilityVersion,
          slotIds: current.slots.map(({ id }) => id),
        },
      };
      await request("/api/interview/availability", {
        ...write,
        status: 403,
        headerOrigin: "https://unrelated.example.test",
      });
      if (!savedInBrowser.has(request)) {
        assert.ok((await request("/api/interview/availability", write)).submittedAt);
      }
    }
    const { preview: beforeBuffer } = await admin("/api/admin/interview/previews", create);
    const { period: currentPeriod } = await admin("/api/admin/interview/period");
    const setBuffer = (bufferTimeMinutes, expectedRevision, status = 200) => {
      const { name, startDate, endDate, startTime, endTime, openDates, slotDurationMinutes, softwareDeveloperSlotDurationMinutes } = currentPeriod;
      return admin("/api/admin/interview/period", {
        method: "POST", status,
        body: {
          action: "update", periodId: currentPeriod.id, expectedRevision,
          name, startDate, endDate, startTime, endTime, openDates,
          slotDurationMinutes, softwareDeveloperSlotDurationMinutes, bufferTimeMinutes,
        },
      });
    };
    assert.equal(currentPeriod.geometryFrozen, true);
    const { period: bufferedPeriod } = await setBuffer(5, currentPeriod.inputRevision);
    assert.equal(bufferedPeriod.bufferTimeMinutes, 5);
    assert.equal(bufferedPeriod.gridVersion, currentPeriod.gridVersion);
    assert.equal(bufferedPeriod.inputRevision, currentPeriod.inputRevision + 1);
    const stale = await admin("/api/admin/interview/previews", {
      method: "POST", status: 409,
      body: { action: "publish", previewId: beforeBuffer.id, inputRevision: beforeBuffer.inputRevision },
    });
    assert.equal(stale.code, "STALE_PREVIEW");
    const { preview } = await admin("/api/admin/interview/previews", create);
    assert.equal(preview.scheduledCount, 2);
    assert.deepEqual(preview.calendar.dates, ["2099-01-16"]);
    assert.deepEqual(preview.calendar.interviewers.map((entry) => [
      entry.interviewerName, entry.assignments.length, entry.bookedMinutes, entry.availableMinutes, entry.filledMinutes,
    ]), [
      ["pm interviewer", 1, 60, 180, 60],
      ["sd interviewer", 1, 60, 180, 60],
    ]);
    if (chromium) {
      const browser = await openChromium(chromium);
      try {
        const [sessionName, token] = admin.sessionCookie();
        const page = await browser.page({ origin, token, sessionName });
        await page.navigate("/admin");
        async function waitFor(expression) {
          for (let attempt = 0; attempt < 80; attempt++) {
            try {
              const value = await page.evaluate(expression);
              if (value) return value;
            } catch (error) {
              if (!/context|navigat/i.test(error.message)) throw error;
            }
            await pause(100);
          }
          throw new Error(`Interview preview UI timed out: ${expression}`);
        }
        const click = (label) => waitFor(`(() => {
          const button = [...document.querySelectorAll("button")].find(
            button => button.textContent.trim() === ${JSON.stringify(label)} && !button.disabled
          );
          if (!button) return false;
          if (button.getAttribute("role") === "tab") {
            button.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
          } else button.click();
          return true;
        })()`);
        await waitFor(`(() => {
          const link = document.querySelector('nav[aria-label="Admin navigation"] a[href="/admin?section=interviews"]');
          if (!link) return false;
          link.click();
          return true;
        })()`);
        assert.equal(await waitFor(`(() => {
          const label = [...document.querySelectorAll("label")].find(label => label.textContent.includes("Buffer time in minutes"));
          const input = label?.querySelector("input");
          return input && !input.disabled && input.value;
        })()`), "5");
        for (const [tab, panel] of [
          ["Accounts", "Accounts"],
          ["Tracking", "Availability tracking"],
          ["Scoring", "Scoring rubrics"],
          ["Delivery", "Invitation delivery"],
        ]) {
          await click(tab);
          await waitFor(`[...document.querySelectorAll('[role=tabpanel] h3')].some(heading => heading.textContent === ${JSON.stringify(panel)})`);
        }
        await click("Schedule");
        await click("Create preview");
        const workload = await waitFor(`(() => {
          const row = document.querySelector('[aria-label="Interviewer workload"] tbody tr');
          return row && [...row.cells].slice(0, 4).map(cell => cell.textContent);
        })()`);
        assert.deepEqual(workload, ["pm interviewer", "1", "1", "33%"]);
        await click("Per interviewer");
        const days = await waitFor(`(() => {
          const calendar = document.querySelector('[aria-label="pm interviewer’s interview calendar"]');
          return calendar && [...calendar.querySelectorAll("section")].map(day => day.getAttribute("aria-label"));
        })()`);
        assert.deepEqual(days, ["Fri, Jan 16"]);
        await page.evaluate(`(() => {
          const select = document.querySelector('[aria-label="Draft interview schedule"] select');
          select.selectedIndex = 1;
          select.dispatchEvent(new Event("change", { bubbles: true }));
        })()`);
        await waitFor(`!!document.querySelector('[aria-label="sd interviewer’s interview calendar"]')`);
        await click("Discard preview");
      } finally {
        await browser.close();
      }
    }
    assert.equal(
      (await candidates.get(pmRole)("/api/interview/me")).status,
      "AWAITING_BOOKING",
    );
    const publish = {
      method: "POST",
      body: {
        action: "publish",
        previewId: preview.id,
        inputRevision: preview.inputRevision,
      },
    };
    const { result } = await admin("/api/admin/interview/previews", publish);
    assert.equal(result.bookings.length, 2);
    assert.notEqual(result.bookings[0].slot.id, result.bookings[1].slot.id);
    const [first, second] = result.bookings.map(({ slot }) => slot)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    assert.ok(Date.parse(second.startsAt) - Date.parse(first.endsAt) >= 5 * 60_000);
    const { period: publishedPeriod } = await admin("/api/admin/interview/period");
    const blocked = await setBuffer(61, publishedPeriod.inputRevision, 409);
    assert.equal(blocked.code, "BUFFER_CONFLICT");
    assert.deepEqual(blocked.bookingIds.sort(), result.bookings.map(({ id }) => id).sort());
    assert.deepEqual(await admin("/api/admin/interview/previews", publish), {
      result,
    });

    const { formatInterviewDateTime } = load("src/lib/interview/time.ts");
    assert.equal(
      (await drainInterviewOutbox({ deliver: fakeDelivery })).sent,
      4,
    );
    for (const booking of result.bookings) {
      const candidate = candidates.get(booking.role);
      const interviewer = interviewers.get(booking.role);
      const other = interviewers.get(booking.role === pmRole ? sdRole : pmRole);
      const start = `/api/interview/bookings/${booking.id}/start`;
      const evaluation = `/api/interview/bookings/${booking.id}/evaluation`;
      const publicStatus = await candidate("/api/interview/me");
      assert.deepEqual(Object.keys(publicStatus).sort(), [
        "kind",
        "role",
        "slot",
        "status",
      ]);
      assert.deepEqual(publicStatus.slot, booking.slot);
      assert.ok(
        inbox
          .slice(2)
          .some(({ text }) =>
            text.includes(formatInterviewDateTime(booking.slot.startsAt)),
          ),
      );
      assert.deepEqual(
        (
          await interviewer("/api/interview/schedule?weekStart=2099-01-12")
        ).assignments.map(({ id }) => id),
        [booking.id],
      );
      await candidate("/api/interview/schedule", { status: 403 });
      await candidate(start, { ...startRequest, status: 403 });
      await candidate(evaluation, { status: 403 });
      await other(start, { ...startRequest, status: 404 });
      await other(evaluation, { status: 404 });
      await interviewer(start, {
        ...startRequest,
        headerOrigin: "https://unrelated.example.test",
        status: 403,
      });
      const { form } = await interviewer(start, startRequest);
      assert.equal(form.rubric.maxPoints, booking.role === pmRole ? 32 : 24);
      assert.match(
        await interviewer(`/interview/score/${booking.id}`, { html: true }),
        /Loading evaluation/,
      );
      const notes = `Synthetic ${booking.role} notes\nsecond line`;
      const submission = {
        method: "POST",
        body: { answers: requiredAnswers(form), interviewNotes: notes },
      };
      const scored = await interviewer(evaluation, submission);
      assert.deepEqual(await interviewer(evaluation, submission), scored);
      const history = await admin(
        `/api/admin/interview/evaluations?${applicationQuery(booking.role, booking.applicationId)}`,
      );
      assert.deepEqual(
        history.evaluations.map(({ interviewNotes }) => interviewNotes),
        [notes],
      );
      assert.ok(
        !JSON.stringify(await candidate("/api/interview/me")).includes(notes),
      );
      assert.ok(
        !JSON.stringify(
          await interviewer("/api/interview/schedule?weekStart=2099-01-12"),
        ).includes(notes),
      );
    }

    await db.interviewer.update({
      where: { normalizedEmail: "pm@example.test" },
      data: { disabledAt: new Date() },
    });
    await db.interviewPortalSession.updateMany({
      where: { participationId: { not: null } },
      data: { expiresAt: new Date(0) },
    });
    for (const request of [interviewers.get(pmRole), ...candidates.values()]) {
      for (const path of [
        "/session",
        "/availability",
        "/me",
        "/schedule",
        "/bookings/fixture/evaluation",
      ]) {
        await request("/api/interview" + path, { status: 401 });
      }
      await request("/api/interview/bookings/fixture/start", {
        ...startRequest,
        status: 401,
      });
    }
    if (chromium) {
      const { period: finished } = await admin("/api/admin/interview/period");
      await savePeriod({ action: "close", periodId: finished.id, expectedRevision: finished.inputRevision, confirm: true });
      const mixed = await savePeriod({
        action: "create", name: "Mixed slot lengths", startDate: "2099-01-19", endDate: "2099-01-19",
        openDates: ["2099-01-19"], startTime: "09:00", endTime: "10:30",
        slotDurationMinutes: 30, softwareDeveloperSlotDurationMinutes: 45,
      });
      const email = "dual-role-interviewer@example.test";
      await saveInterviewer({ action: "create", name: "Dual-role interviewer", email, password, periodId: mixed.id, permittedRoles: [pmRole, sdRole] });
      const request = client();
      await request("/api/interview/session", { method: "POST", body: { kind: "interviewer", email, password } });
      const browser = await openChromium(chromium);
      try {
        const [sessionName, token] = request.sessionCookie("build-interview");
        const page = await browser.page({ origin, sessionName, token });
        await page.navigate("/interview");
        await waitForAvailability(page, `(() => {
          const edit = [...document.querySelectorAll("button")].find(button => button.textContent === "Edit availability");
          if (!edit) return false;
          edit.click();
          return true;
        })()`);
        const points = await availablePoints(page, 6);
        assert.equal(await page.evaluate(`document.querySelectorAll('[aria-label="Availability calendar"]').length`), 1);
        assert.equal(await page.evaluate(`!!document.querySelector('[aria-label="Availability by interview type"]')`), false);
        await page.drag(points[0], points[3]);
        await page.evaluate(`[...document.querySelectorAll("button")].find(button => button.textContent === "Save availability").click()`);
        await waitForAvailability(page, `document.body.textContent.includes("Availability saved.")`);
        const saved = await request("/api/interview/availability");
        const roles = saved.slots.filter(({ id }) => saved.slotIds.includes(id)).map(({ role }) => role).sort();
        assert.deepEqual(roles, [pmRole, pmRole, sdRole]);
      } finally {
        await browser.close();
      }
    }
  },
);
