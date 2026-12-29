# Sandboxed browser (pi-browser wrapper)

The browser tools are the [upstream pi-browser](https://github.com/larsderidder/pi-browser)
implementations, pinned by commit and NAR hash in `default.nix` with
`pkgs.fetchFromGitHub`. They run **inside** the rootless-Docker browser
container; the host Pi process only proxies tool calls over newline-delimited
JSON, exactly like the file/shell sandbox. Nothing about the daily-driver
browser is used or exposed.

## Layout

- `default.nix` — image (Chromium, Node, playwright-core, Xvnc), the
  `pi-browser-backend` launcher, viewer and `pi-browser-close` helper.
- `browserd.mjs` — container supervisor. Launches headed Chromium on the private
  Xvnc display, constructs upstream's `Context`, dispatches tool calls, and
  serves `stop`/`resume`/approval decisions.
- `policy.mjs` — origin parsing and the approval/Stop `Gate`. Policy lives here,
  in the container, not in the host extension.
- `default.nix` — also pins the upstream pi-browser sources (MIT, no LICENSE
  file upstream) via `pkgs.fetchFromGitHub`; `src/` is unmodified and only the
  subset of tool modules listed in `browserd.mjs` is bundled.
- `extensions/browser/` — the host wrapper: registers the interaction tool
  surface (`specs.ts`), forwards calls, and owns the Pi UX (controls, commands,
  approval dialog, Esc handling).
- `pointer.js` — page overlay showing the real pointer and click ripples. It is
  injected as an init script and never handles input or exposes an API.

## Tool surface

Navigation, snapshots, screenshots, click/hover/drag/select, typing, forms,
tabs, waiting, console messages, dialogs, mouse and resize. Deliberately not
exposed: `browser_evaluate`, cookie/web-storage tools, storage-state files,
network inspection/mocking, and file upload. Those upstream modules are
fetched but never bundled.

## Approval

Every top-level navigation request is held at Playwright's route layer until its
origin is approved. The container reports `approval_required`; the host shows a
confirm dialog and answers approve/decline. Redirects, new-window navigations
and agent-initiated `http(s)` links take the same path, and the original request
is continued (never replayed), so POST bodies and browser-managed credentials
stay intact. Approval lasts for the browser session only — the profile is a
tmpfs and is destroyed by Close. `/browser allow <origin>` pre-approves an
origin for manual login redirects. Non-HTTP(S) top-level navigations are
aborted.

Subresources, fetches and scripts may still contact third parties; this is an
origin-navigation policy, not a network allowlist.

## Stop, Esc and Resume

Pi's Esc aborts the run, which aborts the in-flight tool call. The wrapper
revokes the current generation, sends `stop`, and calls `ctx.abort()`. The
container pauses the route gate, releases pending approvals and marks the active
command failed. Tabs and logins stay alive for manual use; all further tool
calls are blocked until `/browser resume` (which asks Pi to re-inspect the page)
or `/browser close` (which destroys the profile). A Playwright request already
dispatched to its driver may still finish; no new action starts after Stop.

`/browser stop`, Ctrl+Alt+S and the in-Pi **STOP** button do the same thing.
Opening or closing the viewer is not a stop action.

## Viewer

Chromium always runs headed on `:99` inside the container, reachable only
through the VNC unix socket mounted into the run directory. It does not open
automatically: use `/browser open`, Ctrl+Alt+B or the **Open** button. Clipboard
sharing is disabled in both directions; manual typing works.

## Isolation boundaries

- Rootless Docker, read-only root filesystem, dropped capabilities,
  no-new-privileges, default seccomp, tmpfs profile/scratch, resource limits.
- Chromium's own sandbox and `chromium_sandbox` are disabled; this is not a VM.
- No CDP port, no HTTP control port: the model channel is Docker stdin/stdout,
  and VNC listens on a Unix socket only.
- The browser sees only the run's `/control` directory (viewer socket), never
  the host home, project, desktop display or Docker socket.
- Viewer state lives under `~/.pi/browser-runtime`; the Pi sandbox masks it and
  refuses mounts into `.pi` or Docker storage.
- Host extensions, root and deliberate host-side configuration changes are
  trusted. `-insecure` runs have unrestricted host shell access and therefore
  break the isolation guarantee.

## Updating upstream

1. Bump `rev` in the `pkgs.fetchFromGitHub` block in `default.nix`, then update
   its `hash` (for example `nix hash path --type sha256 --sri` on the extracted
   source, or `nix-prefetch-url --unpack <tarball>` converted to SRI).
2. Compare the upstream tool modules with the bundled list in `browserd.mjs` and
   with `extensions/browser/specs.ts`; add or remove names in both if the
   surface changed. Also re-check the `aria-ref=` shim in `browserd.mjs` and the
   tool lists in both files.
3. Rebuild and run the checks below before using real accounts.

`playwright-core` comes from the pinned nixpkgs (`pkgs.playwright-driver`) and
is bundled externally; upstream's `BrowserSession`/CDP path is not used because
the container launches its own headed Chromium. `browserd.mjs` also maps
snapshot refs to Playwright's `aria-ref=` engine, because upstream resolves them
with the removed `aria/` prefix (the upstream `src/` stays untouched).
Re-check that shim after a nixpkgs or upstream bump.

## Checks

```sh
node --test modules/home/ai/pi/browser/test-policy.mjs \
  modules/home/ai/pi/browser/test-pointer.mjs \
  modules/home/ai/pi/browser/test-controls.mjs
nixos-rebuild build --flake .
sudo nixos-rebuild test --flake .
```

Then, with disposable pages/accounts:

1. `/browser start` (container up, viewer closed), `/browser open`, and
   Ctrl+Alt+B. Confirm the headed page is live in the viewer.
2. Ask the model to navigate to a new origin. Decline: nothing loads. Approve:
   snapshot/click/type/scroll work, and screenshots render inline.
3. Navigate to a third-party link or trigger a redirect. It must pause for
   approval; approving opens it, declining leaves the old page.
4. Press Esc mid-action (and Ctrl+Alt+S, and the STOP button separately). Pi
   aborts, status shows STOPPED, tools are blocked, and the page remains for
   manual inspection. Resume asks Pi to re-inspect.
5. Log in manually while stopped after `/browser allow <origin>`, then Resume:
   the session survives.
6. Close Pi or `/browser close`; confirm `docker ps --filter
   label=pi.browser=true` is empty and a new start has an empty profile.
7. Run the Pi sandbox doctor modes; `.pi`, Docker storage and the run directory
   must stay inaccessible from sandbox tools.

Startup diagnostic on the host:

```sh
root="$HOME/.pi/browser-runtime"
mkdir -p "$root"; chmod 700 "$root"
dir=$(mktemp -d "$root/diagnostic-XXXXXXXX"); mkdir "$dir/view"
name="pi-browser-diagnostic-$(date +%s)"
pi-browser-backend "$dir/view" "$name" </dev/null
pi-browser-close "$name" && rm -r -- "$dir"
```
