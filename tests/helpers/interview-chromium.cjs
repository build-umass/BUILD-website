const { spawn } = require("node:child_process");
const { mkdtemp, rm } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { setTimeout: pause } = require("node:timers/promises");

async function openChromium(binary) {
  const profile = await mkdtemp(join(tmpdir(), "interview-release-chromium-"));
  const browser = spawn(
    binary,
    [
      "--headless",
      "--remote-debugging-pipe",
      "--disable-background-networking",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      `--user-data-dir=${profile}`,
    ],
    { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] },
  );
  let serial = 0;
  let buffered = "";
  const pending = new Map();
  const closed = new Promise((resolve) => browser.once("close", resolve));
  browser.on("error", (error) => {
    for (const call of pending.values()) call.reject(error);
  });
  browser.on("close", () => {
    for (const call of pending.values())
      call.reject(new Error("Chromium exited"));
  });
  browser.stdio[4].on("data", (chunk) => {
    buffered += chunk.toString();
    let end;
    while ((end = buffered.indexOf("\0")) >= 0) {
      const message = JSON.parse(buffered.slice(0, end));
      buffered = buffered.slice(end + 1);
      const call = pending.get(message.id);
      if (!call) continue;
      pending.delete(message.id);
      if (message.error) call.reject(new Error(message.error.message));
      else call.resolve(message.result);
    }
  });
  async function command(method, params = {}, sessionId) {
    const id = ++serial;
    let timer;
    try {
      return await new Promise((resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Chromium timed out on ${method}`)),
          45_000,
        );
        pending.set(id, { resolve, reject });
        browser.stdio[3].write(
          JSON.stringify({ id, method, params, sessionId }) + "\0",
        );
      });
    } finally {
      clearTimeout(timer);
      pending.delete(id);
    }
  }
  async function page({
    origin,
    token,
    candidateName,
    width = 1240,
    sessionName = "__Host-build-interview",
  }) {
    const { browserContextId } = await command("Target.createBrowserContext");
    const { targetId } = await command("Target.createTarget", {
      url: "about:blank",
      browserContextId,
    });
    const { sessionId } = await command("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const send = (method, params) => command(method, params, sessionId);
    await send("Page.enable");
    await send("Network.enable");
    await send("Emulation.setTimezoneOverride", {
      timezoneId: "Pacific/Honolulu",
    });
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 900,
      deviceScaleFactor: 1,
      mobile: false,
    });
    const cookie = await send("Network.setCookie", {
      name: sessionName,
      value: token,
      url: origin,
      secure: sessionName.startsWith("__"),
      httpOnly: true,
      path: "/",
      sameSite: "Strict",
    });
    if (!cookie.success)
      throw new Error("Chromium could not set the fixture session cookie");
    await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(() => {
      const record = () => {
        const visible = Array.from(document.querySelectorAll("button")).some(button =>
          button.textContent.includes(${JSON.stringify(candidateName)}) &&
          !button.disabled && button.getClientRects().length
        );
        if (visible && !window.scheduleUsableAt) window.scheduleUsableAt = performance.now();
      };
      new MutationObserver(record).observe(document, { childList: true, subtree: true });
    })();`,
    });
    return {
      navigate: (path) => send("Page.navigate", { url: origin + path }),
      async drag(from, to, input = "mouse") {
        if (input === "touch") {
          await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [from] });
          await send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [to] });
          await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          return;
        }
        await send("Input.dispatchMouseEvent", { type: "mousePressed", button: "left", buttons: 1, clickCount: 1, ...from });
        await send("Input.dispatchMouseEvent", { type: "mouseMoved", buttons: 1, ...to });
        await send("Input.dispatchMouseEvent", { type: "mouseReleased", button: "left", clickCount: 1, ...to });
      },
      async evaluate(expression) {
        const { result, exceptionDetails } = await send("Runtime.evaluate", {
          expression,
          returnByValue: true,
          awaitPromise: true,
        });
        if (exceptionDetails) throw new Error(exceptionDetails.text);
        return result.value;
      },
      async measure(path, cold, reload = false) {
        await send("Network.setCacheDisabled", { cacheDisabled: cold });
        const url = origin + path;
        await send("Runtime.evaluate", {
          expression: "window.previousMeasurement = true",
        });
        const navigation = reload
          ? await send("Page.reload", { ignoreCache: false })
          : await send("Page.navigate", { url });
        if (navigation.errorText) throw new Error(navigation.errorText);
        for (let attempt = 0; attempt < 100; attempt++) {
          try {
            const { result } = await send("Runtime.evaluate", {
              expression:
                "window.previousMeasurement ? null : window.scheduleUsableAt || null",
              returnByValue: true,
            });
            if (typeof result.value === "number") return result.value;
          } catch (error) {
            if (!/context|navigat/i.test(error.message)) throw error;
          }
          await pause(150);
        }
        const { result } = await send("Runtime.evaluate", {
          expression: "document.body?.innerText.slice(0, 300)",
          returnByValue: true,
        });
        throw new Error(
          `Schedule never became usable. Rendered: ${result.value}`,
        );
      },
    };
  }
  return {
    page,
    async close() {
      browser.kill("SIGTERM");
      await closed;
      await rm(profile, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
    },
  };
}
module.exports = { openChromium };
