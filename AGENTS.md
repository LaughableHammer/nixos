# AGENTS.md

Personal NixOS flake configuration for host `hammernix`, user `laughablehammer`.

## Structure

- `flake.nix` — flake entry point; `mkHost` composes `configuration.nix`, `hosts/<name>/`, and home-manager (`home.nix` + `hosts/<name>/home.nix`). All modules receive `inputs`, `hostName`, and `userName` via specialArgs.
- `configuration.nix` — shared NixOS system config.
- `home.nix` — shared home-manager config.
- `hosts/hammernix/` — host-specific config (incl. `hardware-configuration.nix`, Hyprland monitor/workspace Lua).
- `modules/` — reusable NixOS (`modules/nixos`) and home-manager (`modules/home`) modules.
- `modules/home/ai/pi/` — Pi coding agent: launcher, settings/models, extensions, the Docker-backed tool sandbox in `sandbox/`, and the sandboxed browser in `browser/`.
- `hyprland/` — Hyprland Lua config fragments, imported by `modules/home/hyprland`.
- `noctalia-base.toml` / `noctalia-gui-overrides.toml` — Noctalia theming.

## Build & apply

- `sudo nixos-rebuild switch --flake .` (or `./build.sh`, which stages everything first).
- Update inputs: `nix flake update` (or target a single input), then rebuild — but read **Pinned inputs** first; several inputs must not be updated blindly.
- Never edit `flake.lock` or `hardware-configuration.nix` by hand.

## Pinned inputs

- `nixpkgs` tracks `nixos-unstable`; nothing else is pinned to a nixpkgs revision.
- `hyprland` tracks `github:hyprwm/Hyprland` and **must** keep `inputs.nixpkgs.follows = "nixpkgs"`. That `follows` is what stops Hyprland's graphics stack (aquamarine/libgbm/mesa) from desyncing from the system Mesa driver — the old failure was aquamarine hitting `gbm failed to create a device` and Hyprland dropping back to the login screen. Because it follows, a `nixpkgs` bump rebuilds Hyprland + aquamarine from source locally (cache miss), which costs build time but cannot reintroduce the mismatch.
- `noctalia` is pinned to a **release tag** (`v5.6.0`), not a rev or branch. `nix flake update` will not move it; bump the tag by hand when a release is wanted, and re-check `noctalia-base.toml`/`noctalia-gui-overrides.toml` against the changelog — settings keys get renamed between minors (e.g. 5.5.0's `surface_variant` → `surface_container`). The HM module runs `noctalia config validate` at build time (`programs.noctalia.checkConfig`, default on), so a bad key fails the build rather than the session. Noctalia rewrites the GUI-owned `noctalia-gui-overrides.toml` (symlinked into `~/.local/state/noctalia/settings.toml`) on first start after an upgrade — that diff is expected and belongs in the commit.
- `home-manager` and `nix-gaming` follow `nixpkgs` (`inputs.nixpkgs.follows = "nixpkgs"`), so they track `nixpkgs` automatically.
- Upgrading Hyprland across minors: `hyprland/*.lua` is the surface that drifts (the `hl.*` Lua API), not the inputs. Rebuild with `nixos-rebuild build`, then `nixos-rebuild test` so a broken session still leaves the previous generation as the boot default.
- The Pi sandbox Alpine base image is pinned by digest and hash in `modules/home/ai/pi/sandbox/default.nix`; update it with `nix-prefetch-docker` (see the comment there and `sandbox/README.md`).

## Pi sandbox

`modules/home/ai/pi/sandbox/` routes Pi's built-in tools into a Docker container while the harness (credentials, provider traffic, sessions, extensions) stays on the host:

- `default.nix` — all policy: the Alpine image pin, mount/refusal/masking rules (`pi-sandbox-lib.sh`), the container invocation (`pi-sandbox-exec`), the `pi` launcher, and the `pi-sandbox-shell`/`pi-sandbox-doctor`/`pi-sandbox-preflight` helpers. Options live under `my.piSandbox`.
- `sandboxd.mjs` — supervisor inside the container; serves read/write/mkdir/access and `bash -c` over newline-delimited JSON.
- `extension.ts` — thin client in the host Pi process: registers the sandboxed `read`/`write`/`edit`/`bash` tools and appends the short sandbox guidelines to the system prompt.
- Flags: `-cwd` (mount rw), `-cwdro` (mount ro), `-extraro DIR`/`-extrarw DIR` (extra mounts, repeatable, same checks and masks as `-cwd`), `-copy` (no mount, private copy; incompatible with extras), `-local` (no sandbox network), `-insecure` (no sandbox), `-yes` (accept broad-mount warning).
- Resume: each run stores its sandbox as a `pi-sandbox.config` custom session entry. `pi -r`/`-c`/`--session`/`--fork` without explicit flags defers preparation until the extension has offered reuse/default/exit, then validates the plan with `pi-sandbox-preflight`; explicit flags and `-insecure` bypass this. `-insecure` runs are never recorded.
- Keep policy in Nix, not in the extension: the container, not the client, decides what a path means.
- Requires rootless Docker (`virtualisation.docker.rootless`); `pi-sandbox-doctor <none|ro|rw|copy>` verifies isolation, masks and tooling, and `pi-sandbox-preflight` verifies a flag combination without starting a container.

## Pi browser

- `modules/home/ai/pi/browser/` runs the browser: `browserd.mjs` (container supervisor), `policy.mjs` (origin/Stop gate), the Nix image, and the pinned [pi-browser](https://github.com/larsderidder/pi-browser) sources fetched with `pkgs.fetchFromGitHub` in `browser/default.nix` (`rev` + `hash`). Upstream `src/` stays unmodified; bump the pin and re-check the tool lists in `browserd.mjs` and `extensions/browser/specs.ts`.
- `modules/home/ai/pi/extensions/browser/` is only a wrapper: it registers the interaction tool surface and proxies calls over Docker stdin/stdout. Playwright, Chromium, cookies and URLs stay in the container. Do not add origin policy or filesystem access on the host side.
- Every new top-level origin needs a manual approval, held at the container's route layer and lasting only for that browser session. `/browser allow <origin>` pre-approves manual-login redirects. The browser is always headed on the container's private Xvnc display and opens a viewer on demand.
- Esc aborts Pi's run, which aborts the tool call and stops browser control; tabs/logins survive until explicit Resume or Close. Playwright may finish an already-dispatched action, so never claim Stop undid a click.
- Rootless Docker is required. Validate with `node --test modules/home/ai/pi/browser/test-policy.mjs modules/home/ai/pi/browser/test-pointer.mjs modules/home/ai/pi/browser/test-controls.mjs`, then `nixos-rebuild build`/`test` and the acceptance list in `browser/README.md`.

## Pi extensions

- `modules/home/ai/pi/extensions/` is exposed recursively as `~/.pi/agent/extensions` and auto-discovered by Pi: adding `<name>.ts` there needs no Nix change, and `<name>/index.ts` works the same way for a multi-file extension (only the entry point is loaded; sibling modules are plain imports). The files are store symlinks, so rebuild (`sudo nixos-rebuild switch --flake .`) before restart/`/reload`, and document the extension in `extensions/README.md`.
- `modules/home/ai/pi/skills/` is exposed the same way as `~/.pi/agent/skills`: each `<name>/SKILL.md` is discovered recursively and loads on demand (or via `/skill:<name>`). Also needs a rebuild, since the files are store symlinks.
- Extensions run trusted in the host Pi process, outside the sandbox, with full filesystem and network access; the sandbox only covers Pi's built-in tools.
- `modules/home/ai/pi/sandbox/extension.ts` is the exception: the launcher force-loads it with `-e` and disables built-in tools with `-nbt`. A second sandbox-coupled extension needs a `writeText` binding, `my.piSandbox.extension` widened from a single path, and an extra `-e` argument in the launcher.

## Conventions

- Nix formatting: `nixfmt` style (2-space indent, attributes on one line where reasonable).
- No local package overrides; software comes from nixpkgs, flake inputs, or module options.
- Host-specific settings belong in `hosts/hammernix/`, shared settings in the top-level or `modules/` files.

## Testing changes

- `nix flake check` is not wired up; validate with `nixos-rebuild build --flake .` before switching, and prefer `nixos-rebuild test` for risky changes since a bad `switch` requires a rollback at boot.
- Pi sandbox changes: run `pi-sandbox-doctor none|ro|rw|copy` (and `PI_SANDBOX_DOCTOR_NET=0` for the `-local` network checks) after switching. Rootless Docker only exists after a switch, so the fallback path (uid-mapped container, no `apk`) is what runs before it.
