import { readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { entryType, selected, selection } from "./state.ts";

function resources() {
  const root = realpathSync(join(homedir(), ".pi/profiles/pentest"));
  return {
    instructions: readFileSync(join(root, "SYSTEM.md"), "utf8").trim(),
    skillPaths: [realpathSync(join(root, "skills"))],
    promptPaths: [realpathSync(join(root, "prompts"))],
  };
}

export default function profiles(pi: ExtensionAPI) {
  let loaded: ReturnType<typeof resources> | undefined;
  let busy = false;

  pi.on("session_start", ({ reason }, ctx) => {
    ctx.ui.setStatus("profile", undefined);
    if (!selected(ctx.sessionManager.getBranch())) return;
    try {
      loaded = resources();
      ctx.ui.setStatus("profile", ctx.ui.theme.fg("accent", "Pentest"));
      // Interactive reload catches errors internally and invalidates the old ctx.
      // Hand the caller a verifier bound to the replacement runner, not session state.
      if (reason === "reload") {
        process.emit(`pi-profile:${ctx.sessionManager.getSessionId()}`, () => {
          ctx.ui.notify("Pentest profile enabled for this session.", "info");
        });
      }
    } catch (error) {
      ctx.ui.notify(`Cannot restore Pentest: ${error}. Fix resources and /reload.`, "error");
    }
  });

  pi.on("resources_discover", () => {
    if (loaded) return {
      skillPaths: loaded.skillPaths,
      promptPaths: loaded.promptPaths,
    };
  });
  pi.on("before_agent_start", (event) => {
    if (!loaded?.instructions) return;
    const options = event.systemPromptOptions;
    if (options.forceSystemPrompt !== undefined) {
      return { systemPrompt: `${event.systemPrompt}\n\n${loaded.instructions}` };
    }
    options.appendSystemPrompt = [options.appendSystemPrompt, loaded.instructions].filter(Boolean).join("\n\n");
  });

  // /tree alone reuses the loader. Pi can add paths but cannot retract them.
  pi.on("session_before_tree", ({ preparation }, ctx) => {
    const manager = ctx.sessionManager;
    const target = manager.getEntry(preparation.targetId);
    if (!target) return;
    const edit = target.type === "custom_message" || (target.type === "message" && target.message.role === "user");
    const leaf = edit ? target.parentId : target.id;
    if (selected(manager.getBranch()) !== Boolean(leaf && selected(manager.getBranch(leaf)))) {
      ctx.ui.notify("Use /fork to cross the profile activation point.", "warning");
      return { cancel: true };
    }
  });

  pi.registerCommand("pentest", {
    description: "Enable the Pentest profile for this session",
    async handler(args, ctx) {
      if (args.trim()) return ctx.ui.notify("Usage: /pentest", "warning");
      if (busy || !ctx.isIdle() || ctx.hasPendingMessages()) {
        return ctx.ui.notify("Wait for Pi to finish responding or compacting.", "warning");
      }
      const manager = ctx.sessionManager;
      const active = selected(manager.getBranch());
      if (active && loaded) return ctx.ui.notify("Pentest profile is already enabled for this session.", "info");
      busy = true;
      const event = `pi-profile:${manager.getSessionId()}`;
      let reloading = false;
      let verify: (() => void) | undefined;
      const receive = (check: () => void) => { verify = check; };
      try {
        resources();
        if (!active) pi.appendEntry(entryType, selection);
        ctx.ui.notify("Reloading Pi may discard temporary sandbox container state.", "warning");
        process.once(event, receive);
        reloading = true;
        await ctx.reload();
        if (!verify) throw new Error("Pentest reload not confirmed; fix errors and /reload or restart Pi");
        verify();
      } catch (error) {
        // Pi reports command errors; the original UI context can now be stale.
        if (reloading) throw error;
        ctx.ui.notify(`Pentest activation failed: ${error}`, "error");
      } finally {
        process.off(event, receive);
        busy = false;
      }
    },
  });
}
