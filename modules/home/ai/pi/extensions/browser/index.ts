import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { mkdir, mkdtemp, chmod, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { BrowserControls } from "./controls";
import { SPECS } from "./specs";

const TOOL_TIMEOUT_MS = 300_000;
const START_TIMEOUT_MS = 180_000;
const APPROVAL_TITLE = "Allow browser site?";

function disabled(): boolean {
  return (
    process.env.PI_WEB === "0" ||
    process.env.PI_SANDBOX_NET === "0" ||
    process.env.PI_SANDBOX_STRICT === "1"
  );
}

function origin(raw: string): string {
  const url = new URL(raw);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password
  )
    throw new Error(
      "Only HTTP(S) URLs without embedded credentials are allowed",
    );
  return url.origin.toLowerCase();
}

// Mirror upstream navigate's bare-domain handling before pre-approving.
function navigateUrl(raw: string): string {
  try {
    new URL(raw);
    return raw;
  } catch {
    return raw.startsWith("localhost") ? `http://${raw}` : `https://${raw}`;
  }
}

// Pi only allows one custom UI at a time; approvals and questions share it.
const uiGlobal = globalThis as typeof globalThis & {
  __piSharedUiLock?: { withLock<T>(fn: () => T | Promise<T>): Promise<T> };
};
if (!uiGlobal.__piSharedUiLock) {
  let chain = Promise.resolve();
  uiGlobal.__piSharedUiLock = {
    withLock<T>(fn: () => T | Promise<T>): Promise<T> {
      const previous = chain;
      let release!: () => void;
      chain = new Promise<void>((resolve) => {
        release = resolve;
      });
      return previous.then(fn).finally(release);
    },
  };
}

function notify(body: string): void {
  const child = spawn(
    "notify-send",
    ["--app-name=Pi browser", "--icon=web-browser", "Pi browser", body],
    { stdio: "ignore" },
  );
  child.on("error", () => {});
  child.unref();
}

export default function browserExtension(pi: ExtensionAPI): void {
  let ctx: ExtensionContext | undefined;
  let child: ChildProcessWithoutNullStreams | undefined;
  let dir: string | undefined;
  let name: string | undefined;
  let paused = false;
  let generation = 0;
  let counter = 0;
  let starting: Promise<void> | undefined;
  let closing: Promise<void> | undefined;
  let ready = false;
  let busy = false;
  let announced = false;
  let controlsInstalled = false;
  let refreshControls: (() => void) | undefined;
  let resuming = false;
  // Host-side mirror of the container's session approvals, so a navigate can be
  // approved before paying for browser cold start.
  const approved = new Set<string>();
  const containerApproved = new Set<string>();
  const pending = new Map<
    number,
    {
      resolve: (value: any) => void;
      reject: (error: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();

  function draw(): void {
    if (ctx?.hasUI) {
      if (child || paused) {
        if (!controlsInstalled) {
          controlsInstalled = true;
          ctx.ui.setWidget(
            "browser-controls",
            (tui, theme) => {
              refreshControls = () => tui.requestRender();
              return new BrowserControls(
                () => ({
                  open: !!child && ready,
                  stop: !!child && (!paused || resuming),
                  resume:
                    !!child && ready && paused && !resuming && !disabled(),
                }),
                (action) => {
                  const operation =
                    action === "stop"
                      ? stop()
                      : action === "open"
                        ? open()
                        : resume();
                  void operation.catch((error) =>
                    ctx?.ui.notify(String(error), "error"),
                  );
                },
                (label, action, enabled) =>
                  theme.fg(
                    !enabled ? "dim" : action === "stop" ? "error" : "accent",
                    label,
                  ),
              );
            },
            { placement: "aboveEditor" },
          );
        }
        refreshControls?.();
      } else if (controlsInstalled) {
        ctx.ui.setWidget("browser-controls", undefined);
        controlsInstalled = false;
        refreshControls = undefined;
      }
    }
    ctx?.ui.setStatus(
      "browser",
      disabled()
        ? "◉ browser: disabled"
        : !child && !paused
          ? undefined
          : `◉ browser: ${paused ? "STOPPED" : ready ? (busy ? "active" : "connected") : "starting"} · Ctrl+Alt+B open · Ctrl+Alt+S stop`,
    );
  }

  function send(payload: Record<string, unknown>): void {
    if (!child || !ready) throw new Error("Browser is not ready");
    child.stdin.write(JSON.stringify(payload) + "\n", () => {});
  }

  async function syncApproved(): Promise<void> {
    if (!child || !ready) return;
    for (const site of approved) {
      if (containerApproved.has(site)) continue;
      await request({ action: "approve_origin", origin: site });
      containerApproved.add(site);
    }
  }

  function request(
    payload: Record<string, unknown>,
    timeout = 25000,
  ): Promise<any> {
    return new Promise((resolve, reject) => {
      if (!child || !ready) return reject(new Error("Browser is not ready"));
      const id = ++counter;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error("Browser command timed out"));
        if (payload.action !== "stop") void stop();
      }, timeout);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(
        JSON.stringify({ ...payload, id }) + "\n",
        (error) => {
          if (error) {
            clearTimeout(timer);
            pending.delete(id);
            reject(new Error("Browser channel closed"));
          }
        },
      );
    });
  }

  async function stop(): Promise<void> {
    // Revoke locally before awaiting I/O or Pi cancellation. Old approvals and
    // in-flight tool results cannot cross this generation boundary on Resume.
    paused = true;
    generation++;
    draw();
    const stopping = ready
      ? request({ action: "stop" }, 5000)
      : Promise.resolve();
    ctx?.abort();
    try {
      await stopping;
    } catch {
      ctx?.ui.notify(
        "Browser stop acknowledgement unavailable. Control remains revoked; use /browser close if needed.",
        "warning",
      );
    }
  }

  async function resume(): Promise<void> {
    if (resuming) return;
    resuming = true;
    draw();
    try {
      if (disabled()) throw new Error("Browser disabled by session policy");
      if (!child || !ready) throw new Error("Browser is not running");
      if (!paused) return;
      if (!ctx?.isIdle() || ctx.hasPendingMessages())
        throw new Error(
          "Wait for Pi to settle and clear queued prompts before resuming",
        );
      const epoch = generation;
      await request({ action: "resume" });
      if (epoch !== generation || disabled())
        throw new Error("Resume cancelled by Stop or session policy");
      paused = false;
      draw();
      notify("Browser control resumed. Ctrl+Alt+S stops it.");
      pi.sendUserMessage(
        "Browser control explicitly resumed by the user. Inspect the current page before continuing the previous task; manual changes may have occurred.",
      );
    } finally {
      resuming = false;
      draw();
    }
  }

  async function open(): Promise<void> {
    if (!dir || !ready) throw new Error("Start the browser first");
    const viewer = spawn("pi-browser-viewer", [dir], { stdio: "ignore" });
    viewer.on("error", () =>
      ctx?.ui.notify(
        "Cannot launch browser viewer; rebuild the configuration.",
        "error",
      ),
    );
    viewer.unref();
  }

  async function close(): Promise<void> {
    if (closing) return closing;
    closing = (async () => {
      await stop();
      const oldChild = child;
      const oldDir = dir;
      const oldName = name;
      child = undefined;
      ready = false;
      oldChild?.stdin.end();
      let removed = true;
      if (oldName) {
        removed = await new Promise<boolean>((resolve) => {
          const cleanup = spawn("pi-browser-close", [oldName], {
            stdio: "ignore",
          });
          cleanup.on("error", () => resolve(false));
          cleanup.on("exit", (code) => resolve(code === 0));
        });
      }
      oldChild?.kill("SIGTERM");
      for (const p of pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error("Browser closed"));
      }
      pending.clear();
      if (!removed)
        throw new Error(
          `Cannot verify browser container removal (${oldName}); run /browser close again or remove it on the host. Logins may remain live.`,
        );
      approved.clear();
      containerApproved.clear();
      if (oldDir) await rm(oldDir, { recursive: true, force: true });
      dir = undefined;
      name = undefined;
      draw();
    })();
    try {
      await closing;
    } finally {
      closing = undefined;
    }
  }

  async function start(): Promise<void> {
    if (closing) throw new Error("Browser is closing; retry when finished");
    if (disabled()) throw new Error("Browser disabled by session policy");
    if (starting) return starting;
    if (child && ready) return;
    if (paused)
      throw new Error(
        "Browser stopped; use /browser resume or /browser close then /browser start",
      );
    const startupEpoch = generation;
    starting = (async () => {
      const root = join(homedir(), ".pi", "browser-runtime");
      await mkdir(root, { recursive: true, mode: 0o700 });
      await chmod(root, 0o700);
      dir = await mkdtemp(join(root, "run-"));
      await mkdir(join(dir, "view"), { mode: 0o700 });
      if (startupEpoch !== generation)
        throw new Error("Browser startup cancelled");
      name = `pi-browser-${process.pid}-${Date.now()}`;
      if (startupEpoch !== generation)
        throw new Error("Browser startup cancelled");
      containerApproved.clear();
      child = spawn("pi-browser-backend", [join(dir, "view"), name], {
        stdio: "pipe",
      });
      const runningChild = child;
      child.stdin.on("error", () => {});
      // Drain diagnostic output, but never forward browser logs/URLs to the model.
      child.stderr.resume();
      draw();
      notify(
        "Browser starting in the background. Ctrl+Alt+B opens it; Ctrl+Alt+S stops control.",
      );
      announced = true;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("Browser startup timed out")),
          START_TIMEOUT_MS,
        );
        child!.once("error", () => {
          clearTimeout(timer);
          reject(new Error("Browser launcher unavailable; rebuild first"));
        });
        child!.once("exit", () => {
          clearTimeout(timer);
          if (child === runningChild) {
            ready = false;
            paused = true;
            generation++;
            draw();
            ctx?.abort();
          }
          for (const p of pending.values()) {
            clearTimeout(p.timer);
            p.reject(new Error("Browser exited"));
          }
          pending.clear();
          reject(new Error("Browser exited; check host-side setup"));
        });
        createInterface({ input: child!.stdout }).on("line", (line) => {
          if (child !== runningChild) return;
          try {
            const message = JSON.parse(line);
            if (message.event === "ready") {
              clearTimeout(timer);
              const missing = SPECS.filter(
                (spec) => !message.tools.includes(spec.name),
              ).map((spec) => spec.name);
              if (missing.length)
                reject(
                  new Error(
                    `Browser image is missing tools: ${missing.join(", ")}; rebuild the configuration.`,
                  ),
                );
              else {
                ready = true;
                draw();
                resolve();
                if (paused) void request({ action: "stop" }).catch(() => {});
              }
            } else if (message.event === "startup_error") {
              clearTimeout(timer);
              reject(
                new Error(
                  "Browser startup failed; run the host startup diagnostic in browser/README.md.",
                ),
              );
            } else if (message.event === "approval_required") {
              void handleApproval(message);
            } else {
              const p = pending.get(message.id);
              if (!p) return;
              pending.delete(message.id);
              clearTimeout(p.timer);
              if (message.error) p.reject(new Error(message.error));
              else p.resolve(message.result);
            }
          } catch {
            /* Ignore malformed diagnostics; request timeouts fail closed. */
          }
        });
      });
    })();
    try {
      await starting;
    } catch (error) {
      await close();
      throw error;
    } finally {
      starting = undefined;
    }
  }

  /**
   * Ask the user about an origin the container is holding a navigation on.
   * Runs while the tool call waits, so declining by Stop wins the race.
   */
  async function handleApproval(message: {
    approvalId: number;
    origin: string;
  }): Promise<void> {
    const approvalId = message.approvalId;
    const site = message.origin;
    const epoch = generation;
    let accepted = false;
    try {
      if (!paused && !disabled() && ctx?.hasUI) {
        accepted = await uiGlobal.__piSharedUiLock!.withLock(() =>
          ctx!.ui.confirm(
            APPROVAL_TITLE,
            `${site}\nAllow authenticated actions on this origin for this browser session?`,
          ),
        );
      }
    } catch {
      accepted = false;
    }
    if (paused || epoch !== generation || disabled()) accepted = false;
    if (accepted) {
      approved.add(site);
      containerApproved.add(site);
    }
    try {
      send({
        action: "decide_origin",
        approvalId,
        approve: accepted,
      });
    } catch {
      /* Browser already gone; nothing to release. */
    }
    ctx?.ui.notify(
      accepted ? `Browser: allowed ${site}` : `Browser: declined ${site}`,
      accepted ? "info" : "warning",
    );
  }

  async function approve(
    url: string,
    context: ExtensionContext,
  ): Promise<string> {
    const site = origin(url);
    if (!context.hasUI)
      throw new Error("Site approval requires interactive Pi");
    if (!approved.has(site)) {
      const epoch = generation;
      const accepted = await uiGlobal.__piSharedUiLock!.withLock(() =>
        context.ui.confirm(
          APPROVAL_TITLE,
          `${site}\nAllow authenticated actions on this origin for this browser session?`,
        ),
      );
      if (!accepted || epoch !== generation)
        throw new Error("Site approval declined or cancelled by browser stop");
      approved.add(site);
      ctx?.ui.notify(`Browser: allowed ${site}`, "info");
    }
    await syncApproved();
    return site;
  }

  function execute(name: string, signal?: AbortSignal, params?: unknown) {
    return async (context: ExtensionContext) => {
      ctx = context;
      if (disabled()) throw new Error("Browser disabled by session policy");
      if (paused) throw new Error("Browser stopped; manual Resume required");
      if (busy) throw new Error("Browser busy");
      busy = true;
      const epoch = generation;
      const abort = () => {
        void stop();
      };
      signal?.addEventListener("abort", abort, { once: true });
      try {
        if (signal?.aborted) throw new Error("Aborted");
        // Prompt before cold start: the container still enforces the origin
        // gate, but the user no longer waits for Docker/Xvnc/Chromium first.
        const raw = params as { url?: unknown } | undefined;
        if (name === "browser_navigate" && typeof raw?.url === "string")
          await approve(navigateUrl(raw.url), context);
        await start();
        if (paused || epoch !== generation || signal?.aborted || disabled())
          throw new Error("Browser stopped");
        await syncApproved();
        if (!announced) {
          notify(
            "Pi is using the browser. Ctrl+Alt+B opens it; Ctrl+Alt+S stops control.",
          );
          announced = true;
        }
        draw();
        const result = await request(
          { action: "tool", name, params },
          TOOL_TIMEOUT_MS,
        );
        if (paused || epoch !== generation || signal?.aborted)
          throw new Error("Browser stopped");
        return { content: result.content, details: result.details ?? {} };
      } finally {
        signal?.removeEventListener("abort", abort);
        busy = false;
        draw();
      }
    };
  }

  if (!disabled())
    for (const spec of SPECS) {
      pi.registerTool({
        name: spec.name,
        label: spec.label,
        description: spec.description,
        parameters: spec.parameters,
        ...(spec.promptGuidelines
          ? { promptGuidelines: spec.promptGuidelines }
          : {}),
        async execute(_id, params, signal, _update, context) {
          return execute(spec.name, signal, params)(context);
        },
      });
    }

  pi.registerCommand("browser", {
    description:
      "Browser: start, open, stop, resume, allow <origin>, close (erase logins)",
    handler: async (args, context) => {
      ctx = context;
      const [action, ...rest] = args.trim().split(/\s+/);
      try {
        if (action === "stop") await stop();
        else if (action === "close") {
          await close();
          paused = false;
          draw();
        } else if (disabled())
          throw new Error("Browser disabled by session policy");
        else if (action === "start") await start();
        else if (action === "open" || !action) await open();
        else if (action === "resume") await resume();
        else if (action === "allow") {
          if (!child || !ready) await start();
          await approve(rest.join(" "), context);
        } else
          throw new Error(
            "Usage: /browser start|open|stop|resume|allow <origin>|close",
          );
      } catch (error) {
        context.ui.notify(String(error), "error");
      }
    },
  });
  pi.registerShortcut("ctrl+alt+b", {
    description: "Open browser viewer",
    handler: async (context) => {
      ctx = context;
      try {
        await open();
      } catch (error) {
        context.ui.notify(String(error), "warning");
      }
    },
  });
  pi.registerShortcut("ctrl+alt+s", {
    description: "Disconnect browser and pause Pi",
    handler: async (context) => {
      ctx = context;
      await stop();
    },
  });
  pi.on("session_start", async (_event, context) => {
    if (child) await close();
    ctx = context;
    controlsInstalled = false;
    refreshControls = undefined;
    ctx.ui.setWidget("browser-controls", undefined);
    paused = false;
    draw();
  });
  pi.on("agent_settled", async () => {
    announced = false;
    draw();
  });
  pi.on("session_shutdown", async () => {
    if (child || dir) await close();
    ctx?.ui.setWidget("browser-controls", undefined);
    controlsInstalled = false;
    refreshControls = undefined;
  });
  pi.on("tool_call", async () =>
    paused
      ? {
          block: true,
          reason:
            "Browser Stop is active. Manually resume or close the browser before running tools.",
        }
      : undefined,
  );
  pi.on("agent_start", async (_event, context) => {
    ctx = context;
    if (paused) context.abort();
  });
  pi.on("before_agent_start", async (_event, context) => {
    ctx = context;
    if (disabled() && child) await stop();
    draw();
  });
}
