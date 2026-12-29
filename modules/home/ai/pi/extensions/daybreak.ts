import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

// Pi's openai-codex adapter does not send the Responses `access_programs.cyber`
// field yet (earendil-works/pi#10309), so approved Daybreak Blue accounts keep
// standard safeguards unless the request opts in. This extension adds the field
// to Codex backend requests through the `before_provider_request` hook.
//
// Individual Daybreak Blue approval only applies to the Codex/ChatGPT account
// surface, not API keys, so the hook is limited to the `openai-codex` provider.
//
// Blue enables reduced refusals on GPT-6 Sol/Luna and GPT-5.6 Sol/Terra/Luna.
// The Astra and GPT-6.1/6.2/6.3 model families need Daybreak Red for reduced
// refusals, so `auto` leaves them untouched; force `daybreak_blue` with the
// command if an account's catalog advertises it for the selected model.

const BLUE_MODELS = new Set([
  "gpt-5.6-sol",
  "gpt-5.6-terra",
  "gpt-5.6-luna",
  "gpt-6-sol",
  "gpt-6-luna",
]);

type Mode = "auto" | "daybreak_blue" | "standard" | "off";

const MODES: Mode[] = ["auto", "daybreak_blue", "standard", "off"];

const MODE_HELP = "auto|daybreak_blue|standard|off";

function stateFile(): string {
  const dir = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
  return join(dir, "daybreak.json");
}

function parseMode(value: unknown): Mode | undefined {
  if (typeof value !== "string") return undefined;
  const key = value.trim().toLowerCase();
  if (key === "blue") return "daybreak_blue";
  if (key === "red") return "off"; // Red is not available with individual Blue approval.
  return MODES.find((mode) => mode === key);
}

function loadMode(): Mode {
  try {
    const parsed = JSON.parse(readFileSync(stateFile(), "utf8")) as { mode?: unknown };
    return parseMode(parsed?.mode) ?? "auto";
  } catch {
    return "auto";
  }
}

function saveMode(mode: Mode): void {
  const file = stateFile();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ mode }, null, 2)}\n`);
}

function describe(mode: Mode, modelId: string | undefined): string {
  if (mode === "auto") {
    return modelId && BLUE_MODELS.has(modelId)
      ? `daybreak_blue (auto: ${modelId})`
      : `none (auto: ${modelId ?? "no model"} has no Blue support)`;
  }
  return mode === "off" ? "none (off)" : mode;
}

export default function daybreakExtension(pi: ExtensionAPI): void {
  let mode: Mode = parseMode(pi.getFlag("daybreak")) ?? loadMode();

  pi.registerFlag("daybreak", {
    description: `Daybreak access program for openai-codex requests (${MODE_HELP})`,
    type: "string",
  });

  pi.registerCommand("daybreak", {
    description: `Set the Daybreak access program for openai-codex requests (${MODE_HELP})`,
    handler: async (args, ctx) => {
      const arg = args.trim();
      if (!arg || arg === "status") {
        const scope = ctx.model?.provider === "openai-codex"
          ? describe(mode, ctx.model.id)
          : `${mode} (current model is not openai-codex)`;
        ctx.ui.notify(`Daybreak: ${scope}`, "info");
        return;
      }

      const next = parseMode(arg);
      if (!next) {
        ctx.ui.notify(`Usage: /daybreak [${MODE_HELP}]`, "error");
        return;
      }

      mode = next;
      saveMode(mode);
      ctx.ui.notify(`Daybreak: ${describe(mode, ctx.model?.id)}`, "info");
    },
  });

  pi.on("before_provider_request", (event, ctx) => {
    const model = ctx.model;
    if (!model || model.provider !== "openai-codex") return;

    const selected =
      mode === "daybreak_blue"
        ? "daybreak_blue"
        : mode === "standard"
          ? "standard"
          : mode === "auto" && BLUE_MODELS.has(model.id)
            ? "daybreak_blue"
            : undefined;
    if (!selected) return;

    const payload = event.payload;
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) return;
    const body = payload as Record<string, unknown>;
    const existing =
      body.access_programs && typeof body.access_programs === "object" && !Array.isArray(body.access_programs)
        ? (body.access_programs as Record<string, unknown>)
        : {};

    return { ...body, access_programs: { ...existing, cyber: selected } };
  });
}
