/**
 * Sandboxed browser supervisor (container side).
 *
 * Owns the only Chromium and the only Playwright instance. The host Pi process
 * never sees cookies, page URLs or CDP: it sends newline-delimited JSON tool
 * calls over stdin and receives upstream pi-browser tool results on stdout.
 *
 * The tool implementations are unmodified upstream pi-browser sources; this
 * file supplies the launch mode (headed Chromium on the container's private
 * Xvnc display), the origin gate, and Stop/Resume generations.
 */
import fs from "node:fs";
import { createInterface } from "node:readline";
import { chromium } from "playwright";
import { Context } from "./upstream/src/context.ts";
import { BrowserToolResult } from "./upstream/src/response.ts";
import { Tab } from "./upstream/src/tab.ts";
import { Gate, origin } from "./policy.mjs";

// Upstream resolves snapshot refs with the `aria/<ref>` prefix, but Playwright
// exposes those refs through the `aria-ref=` engine. Resolve refs here instead
// of editing the upstream sources.
const resolveRef = Tab.prototype.refLocator;
Tab.prototype.refLocator = async function (params) {
  if (params.ref && !params.selector) {
    const locator = this.page.locator(`aria-ref=${params.ref}`);
    return { locator, resolved: `locator('aria-ref=${params.ref}')` };
  }
  return resolveRef.call(this, params);
};

// Upstream waits 5s for the window load event after DOMContentLoaded, then
// lets title() stall for 2s and the aria snapshot for 5s. On a search page
// with hanging subresources or a busy main thread that stacks into ~12s
// before the tool call returns. Keep DOMContentLoaded, add a short load grace,
// and bound the metadata/snapshot reads so the caller is not blocked.
const LOAD_GRACE_MS = 1000;
const TITLE_TIMEOUT_MS = 500;
const SNAPSHOT_TIMEOUT_MS = 2500;

Tab.prototype.navigate = async function (url) {
  this._requests = [];
  this._consoleMessages = [];
  await this.page.goto(url, {
    waitUntil: "domcontentloaded",
    ...this.navigationTimeoutOptions,
  });
  await this.page
    .waitForLoadState("load", { timeout: LOAD_GRACE_MS })
    .catch(() => {});
};

Tab.prototype.headerSnapshot = async function () {
  let title = "";
  const url = this.page.url();
  let timedOut = false;
  if (!url.startsWith("chrome://") && !url.startsWith("chrome-extension://")) {
    try {
      title = await Promise.race([
        this.page.title(),
        new Promise((_, reject) => {
          setTimeout(() => reject(new Error("timeout")), TITLE_TIMEOUT_MS);
        }),
      ]);
    } catch {
      timedOut = true;
    }
  }
  // A busy main thread stalls the title call and ariaSnapshot alike; skip the
  // snapshot instead of waiting out its timeout as well.
  this._piTitleTimedOut = timedOut;
  return { title, url, current: this.isCurrentTab(), changed: true };
};

Tab.prototype.captureSnapshot = async function (selector) {
  const url = this.page.url();
  if (url.startsWith("chrome://") || url.startsWith("chrome-extension://"))
    return null;
  if (this._piTitleTimedOut) return null;
  try {
    const root = selector
      ? this.page.locator(selector)
      : this.page.locator(":root");
    const ariaSnapshot = await root.ariaSnapshot({
      timeout: SNAPSHOT_TIMEOUT_MS,
      signal: AbortSignal.timeout(SNAPSHOT_TIMEOUT_MS),
    });
    return { ariaSnapshot, modalStates: this.modalStates() };
  } catch {
    return null;
  }
};

import navigateTools from "./upstream/src/tools/navigate.ts";
import snapshotTools from "./upstream/src/tools/snapshot.ts";
import screenshotTools from "./upstream/src/tools/screenshot.ts";
import keyboardTools from "./upstream/src/tools/keyboard.ts";
import formTools from "./upstream/src/tools/form.ts";
import tabTools from "./upstream/src/tools/tabs.ts";
import waitTools from "./upstream/src/tools/wait.ts";
import commonTools from "./upstream/src/tools/common.ts";
import mouseTools from "./upstream/src/tools/mouse.ts";
import consoleTools from "./upstream/src/tools/console.ts";
import dialogTools from "./upstream/src/tools/dialogs.ts";

const CONFIG = { timeouts: { action: 10000, navigation: 30000 } };
const MAX_PENDING_APPROVALS = 8;

const gate = new Gate();
/** approvalId -> { resolve(boolean), site }; decisions arrive from the host wrapper. */
const approvals = new Map();
let nextApprovalId = 1;
let context;
/** Message id of the command currently running, or undefined. */
let active;
let cancelled = new Set();
let denials = 0;

const tools = new Map();
for (const module of [
  navigateTools,
  snapshotTools,
  screenshotTools,
  keyboardTools,
  formTools,
  tabTools,
  waitTools,
  commonTools,
  mouseTools,
  consoleTools,
  dialogTools,
]) {
  for (const tool of module) tools.set(tool.schema.name, tool);
}

function emit(value) {
  process.stdout.write(`${JSON.stringify(value)}\n`);
}

/** Playwright errors can embed URLs, selectors and typed values. */
function safeError(error) {
  if (error && error.message === "Browser stopped; manual Resume required") {
    return error.message;
  }
  if (error && error.name === "TimeoutError") {
    return "Browser action timed out. Inspect the viewer or take a fresh snapshot.";
  }
  return "Browser action failed. Take a fresh snapshot and retry, or inspect the viewer.";
}

/**
 * Hold every unapproved top-level navigation before it leaves Chromium. The
 * request is continued (never replayed), so POST bodies and browser-managed
 * credentials stay intact.
 */
async function route(route) {
  const request = route.request();
  if (!request.isNavigationRequest() || request.frame()?.parentFrame()) {
    return route.continue();
  }
  if (gate.permits(request.url())) return route.continue();

  let site;
  try {
    site = origin(request.url());
  } catch {
    denials++;
    return route.abort();
  }
  if (gate.paused || approvals.size >= MAX_PENDING_APPROVALS) {
    denials++;
    return route.abort();
  }

  const generation = gate.generation;
  const approvalId = nextApprovalId++;
  const decision = new Promise((resolve) => {
    approvals.set(approvalId, { resolve, site });
  });
  emit({ event: "approval_required", approvalId, origin: site });
  const allowed = await decision;
  if (!allowed || gate.paused || generation !== gate.generation) {
    denials++;
    return route.abort();
  }
  // Approval lasts for this browser session, like /browser allow.
  gate.approve(site);
  return route.continue();
}

function resolveApproval(approvalId, allowed) {
  const entry = approvals.get(approvalId);
  if (!entry) return;
  approvals.delete(approvalId);
  entry.resolve(allowed);
}

function stop(messageId) {
  gate.stop();
  for (const entry of approvals.values()) entry.resolve(false);
  approvals.clear();
  if (active !== undefined) {
    cancelled.add(active);
    emit({ id: active, error: "Stopped; manual Resume required" });
    active = undefined;
  }
  if (messageId !== undefined) emit({ id: messageId, result: { paused: true } });
}

async function runTool(message) {
  const generation = gate.generation;
  const id = message.id;
  const denialsBefore = denials;
  const tool = tools.get(message.name);
  if (!tool) {
    emit({ id, error: "Unsupported browser tool" });
    return;
  }
  // Screenshots are returned inline; a container-local file is never useful.
  const params = { ...(message.params ?? {}) };
  if (message.name === "browser_take_screenshot") delete params.filename;
  try {
    gate.check(generation);
    // Upstream's browser_close only reports intent, and closing the last tab
    // would take Chromium down with it. Keep one page alive.
    if (message.name === "browser_close") {
      const tab = context.currentTabOrDie();
      if (context.tabs().length <= 1) await context.newTab();
      await tab.page.close();
    } else if (
      message.name === "browser_tabs" &&
      params.action === "close" &&
      context.tabs().length <= 1
    ) {
      await context.newTab();
    }
    const result = new BrowserToolResult(context);
    if (message.name !== "browser_close")
      await tool.handle(context, params, result);
    else result.addTextResult("Page closed.");
    gate.check(generation);
    if (cancelled.has(id)) return;
    emit({ id, result: await result.build() });
  } catch (error) {
    if (cancelled.has(id)) return;
    if (denials > denialsBefore) {
      emit({
        id,
        error:
          "Navigation blocked: the origin is not approved. Approve it, then take a fresh snapshot. The original action was not replayed.",
      });
      return;
    }
    emit({ id, error: safeError(error) });
  } finally {
    cancelled.delete(id);
  }
}

async function start() {
  const browserContext = await chromium.launchPersistentContext("/tmp/profile", {
    executablePath: process.env.CHROMIUM,
    headless: false,
    viewport: { width: 1280, height: 800 },
    chromiumSandbox: false,
    handleSIGINT: false,
    handleSIGTERM: false,
    args: [
      "--disable-dev-shm-usage",
      "--disable-extensions",
      "--disable-sync",
      "--no-first-run",
      "--disable-background-networking",
    ],
  });

  context = new Context(browserContext, CONFIG);
  await browserContext.route("**/*", route);

  const pointer = fs.readFileSync(process.env.PI_BROWSER_POINTER, "utf8");
  await browserContext.addInitScript({ content: pointer });
  const tab = await context.ensureTab();
  await tab.page.evaluate(pointer).catch(() => {});
}

async function main() {
  try {
    await start();
  } catch {
    emit({ event: "startup_error", stage: "browser" });
    process.exit(1);
  }
  emit({ event: "ready", tools: [...tools.keys()] });

  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      emit({ event: "protocol_error" });
      return;
    }
    switch (message.action) {
      case "stop":
        stop(message.id);
        return;
      case "resume":
        gate.paused = false;
        emit({ id: message.id, result: { paused: false } });
        return;
      case "decide_origin":
        resolveApproval(message.approvalId, message.approve === true);
        emit({ id: message.id, result: { approved: message.approve === true } });
        return;
      case "approve_origin":
        try {
          gate.approve(origin(message.origin));
          emit({ id: message.id, result: { approved: true } });
        } catch {
          emit({ id: message.id, error: "Only HTTP(S) origins can be approved" });
        }
        return;
      case "tool":
        if (active !== undefined) {
          emit({ id: message.id, error: "Browser busy" });
          return;
        }
        active = message.id;
        void runTool(message).finally(() => {
          if (active === message.id) active = undefined;
        });
        return;
      default:
        emit({ id: message.id, error: "Unsupported browser command" });
    }
  });

  const shutdown = () => {
    stop();
    context?.dispose().catch(() => {});
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
  lines.on("close", shutdown);
}

main();
