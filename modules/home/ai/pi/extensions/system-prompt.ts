import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { selected } from "./profiles/state.ts";

export default function systemPromptViewer(pi: ExtensionAPI): void {
  let lastEffectivePrompt: string | undefined;

  pi.on("session_start", () => {
    lastEffectivePrompt = undefined;
  });

  // This extension loads after the sandbox and profile extensions, so capture
  // their structured and per-turn changes while Pi is assembling the request.
  pi.on("before_agent_start", (_event, ctx) => {
    lastEffectivePrompt = ctx.getSystemPrompt();
  });

  pi.registerCommand("system-prompt", {
    description: "View the system prompt used for the latest agent request",
    async handler(args, ctx) {
      if (args.trim()) {
        ctx.ui.notify("Usage: /system-prompt", "warning");
        return;
      }
      if (!lastEffectivePrompt && selected(ctx.sessionManager.getBranch())) {
        ctx.ui.notify(
          "The Pentest prompt is assembled when an agent request starts. Send one message, then run /system-prompt.",
          "info",
        );
        return;
      }
      const prompt = lastEffectivePrompt ?? ctx.getSystemPrompt();
      await ctx.ui.editor("Effective system prompt (changes are discarded)", prompt);
    },
  });
}
