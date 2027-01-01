# Pi extensions

## Adding an extension

1. Add `<name>.ts` to this directory, default-exporting a function of the form
   `(pi: ExtensionAPI) => void` (see `notifications.ts` for the API in use).
   A multi-file extension goes in `<name>/index.ts` with plain relative imports
   for its siblings; Pi loads only the entry point (see `openrouter/`).
2. No Nix change is needed: `modules/home/ai/pi/default.nix` exposes this
   directory recursively as `~/.pi/agent/extensions`, which Pi auto-discovers.
3. Rebuild, then restart Pi or run `/reload`:
   `sudo nixos-rebuild switch --flake .` (or `./build.sh`).
4. Document the extension below.

The files exposed here are symlinks into the Nix store, so editing an extension
in this repository has no effect until the rebuild — `/reload` alone will not
pick up the change.

Extensions run in the host Pi process, outside the Docker sandbox, so they have
full filesystem and network access and may spawn host commands (as
`notifications.ts` does with Noctalia). Only the sandbox extension in
`../sandbox/extension.ts` mediates sandboxed tool calls; see
`../sandbox/README.md`.

## Learning tools

Vendored from [amosblomqvist/learn](https://github.com/amosblomqvist/learn) and
edited only where this config differs: imports were retargeted to
`@earendil-works/pi-coding-agent`, `@earendil-works/pi-tui` and `typebox`. The
`agents/`, `extensions/visual-tools/` and `skills/visualize/` pieces were left
out, because they need `pi-interactive-subagents` (tmux) to spawn the researcher
and diagram makers.

- `quiz.ts` — a graded multiple-choice/multi-select popup (`quiz` tool):
  required correct answer and explanation, instant ✓/✗ feedback, an “I don't
  know” choice, and an optional note field (Tab) that is passed back to the
  agent only when non-empty.
- `ask-user-question.ts` — an ungraded question popup (`ask_user_question`
  tool) with free-text or single-select answers.
- `md-log.ts` — mirrors the session into a Markdown file. `/md-log <file>` links
  a note (created if missing), `/md-unlog` stops; the link is stored as a
  `md-log` session entry, so it survives resume. Quiz and question turns are
  written as callouts.

`quiz` and `ask_user_question` serialize their popups through a shared
`globalThis` UI mutex (Pi only allows one `ui.custom` at a time). If another
`ask-user-question` implementation is ever added, replace it with this one
rather than keeping both: separate implementations take separate locks and
their popups can collide.

These extensions run host-side, like all extensions: `md-log` writes the linked
note directly with `node:fs`, so sandbox mount/mask policy does not apply to
the log file.

The teaching behaviour itself is the [`teach` skill](../skills/teach/SKILL.md),
exposed as `~/.pi/agent/skills`; see that file for its one local change (the
`researcher` subagent calls became `web_search`). It is available as
`/skill:teach` and otherwise loads when a teaching task matches its
`description`.

## `/plan`

Plan mode comes from the [`@narumitw/pi-plan-mode`](https://pi.dev/packages/@narumitw/pi-plan-mode)
package pinned in `packages` in `../default.nix`; there is no local `plan.ts`.
Pi installs the package into its managed npm directory on first start. It adds
a read-only `/plan` workflow (start, clarify, review, then implement in the same
or a fresh session) and its settings live in `~/.pi/agent/pi-plan-mode.json`.

The package's default tool policy targets Pi's built-in tool names. Under the
sandbox, `read`/`write`/`edit`/`bash` are provided by `../sandbox/extension.ts`
under those same names, so the policy applies as intended; mutating sandbox
tools stay blocked while planning.

Use `/plan settings` to choose the tool allowlist and other options.

## Compact tool and thinking display

The [eliaskg fork of pi-compact-tools](https://github.com/eliaskg/pi-compact-tools)
is pinned by Git commit in `packages` in `../default.nix` (version
`0.16.2-fork.3`). This fork preserves Pi's own working animation and folds
finished thinking into a clickable summary. It is not published to npm.
Pi installs the package on startup after rebuilding; restart Pi to load it.

Global settings in `~/.pi/agent/compact-tools.json` are Nix-managed: Compact
style with normal (non-silent) display. Change global preferences in
`../default.nix`, not through commands that save to the read-only global file.
Trusted project-level settings can override these defaults.

- `/compact-tools` opens the style selector; use project scope to save overrides.
- Click a row or press `Ctrl+O` to expand/collapse tool output.
- Click a finished thinking summary to expand it; `Ctrl+T` hides/shows thinking.
- `/silent on` hides tool rows, thinking, intermediate assistant turns, and
  error/status notices; `/silent off` restores them.
- `/compact-tools off` restores native rendering and reloads Pi.

This is display-only: sandbox tool execution and policy remain unchanged.
Custom-tool rendering is enabled by default, including the sandbox tools and
`web_search`; verify their display after restarting. The existing Catppuccin
theme remains selected; the package's bundled theme is optional.

## Daybreak access program

`daybreak.ts` opts `openai-codex` (ChatGPT/Codex OAuth) requests into OpenAI's
Daybreak trusted-access tiers through Pi's `before_provider_request` hook, which
adds `access_programs.cyber` to the Codex request body. Pi's built-in adapter
still omits the field (earendil-works/pi#10309), so without it approved Daybreak
Blue accounts keep standard safeguards.

- `auto` (default) sends `daybreak_blue` only for the models Blue covers: GPT-6
  Sol/Luna and GPT-5.6 Sol/Terra/Luna. The Astra and GPT-6.1/6.2/6.3 families
  need Daybreak Red for reduced refusals, so `auto` leaves them untouched.
- `/daybreak status` reports the current selection and effective value.
- `/daybreak daybreak_blue` forces Blue for every `openai-codex` request;
  `red` is not offered because individual Blue approval does not include it.
- `/daybreak standard` explicitly requests standard safeguards; `off` leaves
  the field absent. The choice is saved to `~/.pi/agent/daybreak.json`.
- `--daybreak <mode>` overrides the saved selection for one session.

The field is only added on the `openai-codex` provider: individual Daybreak
approval is tied to the approved ChatGPT account and does not carry over to
`OPENAI_API_KEY` requests. The `openai` provider with Sign in with ChatGPT can
set the same field through `samplingParams` in `models.json`, but OpenAI does
not document Daybreak entitlement for that token flow.

## OpenAI subscription usage

[`pi-openai-usage`](https://pi.dev/packages/pi-openai-usage) is pinned in
`packages` in `../default.nix`. It publishes the active OpenAI subscription's
5-hour and 7-day limits through `ctx.ui.setStatus()`, preserving Pi's default
footer. The status appears only for OAuth-backed `openai` and `openai-codex`
models unless its display mode is explicitly changed to `Always`.

Run `/openai-usage-settings` to configure its bars, reset countdowns, colors and
refresh interval.

## OpenRouter routing

`openrouter/` is a multi-file extension (`index.ts` entry point plus
`endpoints.ts`, `pins.ts`, `picker.ts` and `suggest.ts`). It pins every
OpenRouter request to a single ZDR endpoint; there is no automatic routing.

- `/or-model` lists the current model's ZDR, tool-capable endpoints with
  provider, quantization, context, p50 throughput and estimated cost. Rows are
  cheapest first; quantization defaults to >= 8-bit and `tab` shows the rest.
- The picked endpoint is stored per model in
  `~/.pi/agent/sessions/openrouter-pins.json`, so pins survive restarts and are
  shared by every Pi process. The footer shows `or: <provider> <quant>`.
- Every request carries `provider: { only: [tag], allow_fallbacks: false }`,
  and an unpinned model raises an error that says to run `/or-model`. Only the
  `openai-completions` transport honours that field, so models on other
  transports are not pinned and not routed here.

### Faster, cheaper endpoint suggestion

On the first user message of a Pi session that runs on an OpenRouter model, the
extension compares the pinned endpoint against the model's other ZDR,
tool-capable, >= 8-bit endpoints, using the same estimated cost as the picker
(100k-token agentic session with prompt caching) and p50 throughput. No other
model is ever suggested.

Any endpoint that is both faster and cheaper than the pinned one qualifies (a
1% gain is enough); the best tokens-per-second-per-dollar candidate wins, and
the top three are probed in turn. Endpoints that advertise a smaller context
window or output limit than the model's configured `contextWindow`/`maxTokens`
are skipped: OpenRouter's own router would avoid them, but a forced
`provider.only` pin does not, and the upstream then rejects the real request.

A candidate is offered only after it has been verified with a minimal live
completion (`max_tokens: 16`, a system message and one tool declaration, pinned
to its tag with `allow_fallbacks: false`), so a dead or misrouted provider is
never recommended. The dialog opens after the message is submitted and before it
is sent, and offers yes/no.

Accepting re-pins the model to the verified endpoint, exactly like `/or-model`
(including the save to `openrouter-pins.json`); declining (or Esc) keeps the
current pin and sends the message on it. The decision is not persisted, so the
next Pi session offers again. The check is silent when there is nothing better
or when the lookup fails, and a probe costs a few tokens.

A probe cannot prove that the provider accepts pi's full payload. If the first
response after an accepted suggestion fails (4xx, excluding 429), the extension
restores the previous pin and reports the status in an error notification, so
the next message is not stranded on the broken endpoint. A `429` keeps the pin
and lets Pi retry.

`PI_OR_SUGGEST=0 pi` disables the whole check.

### Live model discovery

`openrouter/discover.ts` makes models that OpenRouter has just published
selectable without a `models.json` entry. Pi's OpenRouter catalogue is a
snapshot bundled with `pi-ai` plus the pi.dev overlay that
`pi update --models` refreshes, and Pi's own `GET /models/user` call only
filters and re-prices models already in that catalogue — it never adds ids. A
model released between snapshots (for example `meta/muse-ember-1.1:free`) is
therefore absent from `/model` until models.dev/pi.dev publish it.

The extension registers the `openrouter` provider itself (Pi composes extension
providers over the built-in one, so it rebuilds the whole provider from
`@earendil-works/pi-ai/providers/all`) with a `fetchModels` overlay that merges:

- the bundled catalogue, as the static baseline (also the offline fallback),
- the pi.dev catalogue, so curated metadata stays as fresh as Pi's own,
- every chat model `https://openrouter.ai/api/v1/models` lists that neither
  catalogue knows, keeping only entries that support tools, emit text and are
  not expired.

Discovered models get their price, context window and output limit from
OpenRouter (prices converted from per-token to Pi's per-million), `reasoning`
from `supported_parameters`, and the OpenRouter compatibility flags
(`thinkingFormat: "openrouter"`, strict tool schemas, session affinity) from the
generated catalogue's entries. They use the `openai-completions` transport, so
`/or-model` pinning applies to them like any other routed model.

Chat models the active key may not use are hidden with `filterModels`, built
from the same `GET /models/user` call Pi's built-in personalisation uses; a key
that endpoint rejects (401/403/404, e.g. a proxy) leaves the catalogue
unfiltered. `models-store.json` caches the merged list, so an offline start and
`pi -p` still see it. Imports are limited to the subpaths Pi exposes to
extensions (`providers/all`, `pi-ai`), which is why the provider is rebuilt from
`builtinProviders()` rather than pi-ai's own provider factories.

## OpenRouter balance

`openrouter-balance.ts` adds an `or: $X.XX` item to the footer while an
OpenRouter model is selected. It reads the active key from Pi's model registry
and queries OpenRouter directly:

- a key with a fixed `limit` shows that limit minus its usage;
- an unlimited key shows the account's remaining credits
  (`total_credits - total_usage`).

The value is cached for a minute and refreshed on session start, model change,
and after each settled agent run. `/or-balance` forces a fresh lookup and
reports whether the number is a per-key limit or account credits.

## Web search

`brave-search.ts` adds a `web_search` tool backed by the Brave Search CLI
(`bx`, from `pkgs.brave-search-cli`). `bx context` returns pre-extracted,
token-budgeted page text in one call, so the extension does no HTTP or HTML
handling: it only builds the arguments, truncates the JSON to Pi's limits
(full output is written to a temp file when truncated), and renders the result.
The optional `maxTokens` parameter (512–8192, default 2048) maps to
`--max-tokens`.

Setup is manual because the key must not live in the Nix store:

```bash
bx config set-key          # interactive; writes ~/.config/brave-search/config.json
bx config path             # where the key is stored
```

`BRAVE_SEARCH_API_KEY` is also honoured. `~/.config` is in
`my.piSandbox.maskPaths`, so the container cannot read the key, and it must not
be mounted into the sandbox. The free Brave plan includes about 1,000 queries
per month; the CLI maps auth and rate-limit failures to distinct exit codes,
which the tool reports as hints.

`web_search` runs `bx` on the host, not in the container, so the sandbox's
network policy does not apply to it. Two things disable it instead:

- `pi -local` exports `PI_WEB=0` and the tool is not registered; the footer
  shows `web: off (network disabled by -local)`. `--network none` only covers
  the container, and Pi itself still needs the model provider, so host-side
  tools have to be told about `-local` explicitly.
- `my.piSandbox.strictTools = true` blocks host-side tools, and
  `PI_SANDBOX_STRICT=1` likewise skips registration.

`PI_WEB=0 pi` disables it independently of the sandbox, including under
`-insecure`.

## Sandboxed browser

`browser/index.ts` wraps the pinned upstream
[pi-browser](https://github.com/larsderidder/pi-browser) implementation
(fetched in `../browser/default.nix`). The
model gets that extension's interaction tools (`browser_navigate`,
`browser_snapshot`, `browser_click`, `browser_type`, `browser_fill_form`,
`browser_tabs`, screenshots, console, dialogs, mouse, waits and so on) instead
of the previous single `browser` tool. `browser/specs.ts` owns the registered
schemas; `../browser/browserd.mjs` owns the implementations inside the
rootless-Docker browser from [`../browser`](../browser/README.md). Evaluation,
cookie/storage and network-mocking tools are not exposed.

Every top-level navigation to a new origin is held at Playwright's route layer
and surfaced as a confirm dialog; approval lasts for the browser session. The
request is continued rather than replayed, so POST bodies and credentials are
not lost, and nothing is retried after a decline. Origin policy lives in the
container, not in this file.

Esc (which aborts Pi's run) aborts the in-flight tool call and therefore stops
browser control: the wrapper revokes the generation, pauses the container gate
and blocks further tools until `/browser resume` or `/browser close`. Tabs and
logins survive Stop for manual use; Close destroys the profile.

Only the viewer opens on demand. The persistent `◉ browser` status lists
**Ctrl+Alt+B** (open viewer) and **Ctrl+Alt+S** (stop control).
`/browser` commands provide start/open/stop/resume/allow/close; there is no
separate desktop control window. `browser/controls.ts` adds native
**Open / STOP / Resume** buttons above the prompt; STOP triggers on mouse-down.
The viewer shows a cyan page pointer and orange ripples on real pointer presses;
the overlay is injected inside the container and exposes no model tool.

`-local`/`PI_WEB=0` and strict-tools mode disable automation. `-insecure` keeps
the same browser features, but its unrestricted host shell is intentionally
outside the cookie-isolation guarantee. Closing the viewer is not a stop action.
See the browser README for the security boundary, limitations and validation
checklist.

## Desktop notifications

`notifications.ts` raises a desktop notification through Noctalia:

- when an agent run settles and Pi is waiting for the next prompt; the body
  includes the working directory and the start of Pi's last reply;
- when a blocking extension UI prompt opens (for example the `/plan` approval
  selector), marked as critical so it does not time out unnoticed.

Notifications are best-effort. On Hyprland, notifications are suppressed
whenever the kitty window containing Pi is the focused window, so dialogs you
are already looking at (for example `/or-model`) do not produce a desktop
notification. Toggle them with:

```text
/notify on
/notify off
/notify status
```

Set `PI_NOTIFICATIONS=0` before launching Pi to start with notifications off.

Kitty is configured separately (in `modules/home/software/notifications.nix`)
to use its built-in shell integration and to notify when an unfocused command
lasting at least five seconds finishes. Kitty only tracks commands entered at
the shell prompt; commands spawned by Pi's bash tool are captured by Pi rather
than reported as shell-integration jobs, so they do not produce completion
notifications.

## Run timing

`run-timing.ts` puts a light gray elapsed timer above the editor, on the left.
It starts when a prompt is accepted and stops at `agent_settled` — the point
where retries, overflow recovery, compaction and queued follow-ups are finished
and Pi is no longer working — so the final value covers the model's thinking,
every tool call and the complete answer. Time spent on the prompt before it
reaches the agent (prompt expansion, pre-prompt compaction) is included; an
invalid prompt, or one that another extension handles, never starts the
timer.

The final time stays visible until the next request replaces it. A new session
clears it. Nothing is written to the transcript or sent to the model.

Pi's own per-tool timers are untouched.

## System prompt viewer

`/system-prompt` opens the effective system prompt used for the latest agent
request in Pi's multiline editor. It includes active profile instructions,
sandbox guidelines, tools and loaded context; any edits made in the viewer are
discarded when it closes. Because profile replacements are assembled when a
request starts, run one agent turn after enabling `/pentest` before viewing it.

## Session profiles (`profiles/index.ts`)

`/pentest` selects a one-way, branch-local profile. Only the command manager is
always discovered. The manager reads `pi-profile.config` from `getBranch()` at
`session_start`, validates the selected resources, supplies paths at
`resources_discover`, and replaces the system prompt with the profile instructions at `before_agent_start`.
Pi 1.11.0 replaces the runtime on new/resume/fork and resets paths on reload.
`/tree` reuses an additive loader, so crossing the activation point requires a
fork instead. A one-shot process event passes a verification callback from the
replacement runner to the command; it does not store the profile selection.
See [profile resources](../../pentest/README.md) and the [lifecycle test](../../pentest-tests/test.mjs).
