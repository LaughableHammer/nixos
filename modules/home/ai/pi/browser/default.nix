{ pkgs, ... }:
let
  # Pinned [pi-browser](https://github.com/larsderidder/pi-browser) sources,
  # bundled for the container. Playwright stays external: the container image
  # provides playwright-core from the same nixpkgs revision as Chromium.
  upstream = pkgs.fetchFromGitHub {
    owner = "larsderidder";
    repo = "pi-browser";
    rev = "48bd4abbb3f9ed88af6bc941e354374a647d2879";
    hash = "sha256-wunDvFQO6XfYpQIb9qivSedFalq0f8mtptcko9XOnDM=";
  };
  supervisor =
    pkgs.runCommand "pi-browserd"
      {
        nativeBuildInputs = [ pkgs.esbuild ];
      }
      ''
        mkdir -p $out
        ln -s ${upstream} $out/upstream
        cp ${./browserd.mjs} $out/browserd.mjs
        cp ${./policy.mjs} $out/policy.mjs
        cp ${./pointer.js} $out/pointer.js
        ${pkgs.esbuild}/bin/esbuild $out/browserd.mjs \
          --bundle --format=cjs --platform=node --target=node22 \
          --external:playwright --outfile=$out/browserd.bundle.cjs
        rm $out/browserd.mjs
      '';
  # playwright-core's derivation root *is* the package, so expose it under a
  # node_modules entry that NODE_PATH can resolve (CJS require only).
  nodeModules = pkgs.runCommand "pi-browser-node-modules" { } ''
    mkdir -p $out
    ln -s ${pkgs.playwright-driver} $out/playwright
  '';
  entry = pkgs.writeShellScript "pi-browser-entry" ''
    set -euo pipefail
    export HOME=/tmp/home DISPLAY=:99 XDG_RUNTIME_DIR=/tmp/runtime
    export NODE_PATH=${nodeModules}
    export PI_BROWSER_POINTER=${supervisor}/pointer.js
    mkdir -p "$HOME" "$XDG_RUNTIME_DIR"
    chmod 700 "$XDG_RUNTIME_DIR"
    ${pkgs.tigervnc}/bin/Xvnc :99 -geometry 1280x900 -depth 24 \
      -rfbport -1 -rfbunixpath /control/view.sock -rfbunixmode 0600 \
      -SecurityTypes None -nolisten tcp -AcceptCutText=0 -SendCutText=0 \
      -xkbdir ${pkgs.xkeyboard_config}/share/X11/xkb >&2 &
    display_pid=$!
    trap 'kill "$display_pid" 2>/dev/null || true' EXIT
    if ! ${pkgs.bash}/bin/bash ${./wait-display.sh} "$display_pid" ${pkgs.xdpyinfo}/bin/xdpyinfo; then
      printf '%s\n' '{"event":"startup_error","stage":"display"}'
      exit 1
    fi
    export CHROMIUM=${pkgs.chromium}/bin/chromium
    exec ${pkgs.nodejs}/bin/node ${supervisor}/browserd.bundle.cjs
  '';
  # Hash only image inputs, not this whole file: unrelated edits to the
  # launcher/viewer must not retag the image and force an 800MB `docker load`.
  imageTag = builtins.substring 0 16 (
    builtins.hashString "sha256" "${entry}:${fonts}:${supervisor}:${nodeModules}:${pkgs.coreutils}:${pkgs.cacert}:${pkgs.fontconfig}:${pkgs.dejavu_fonts}:${pkgs.nodejs}:${pkgs.tigervnc}:${pkgs.chromium}"
  );
  fonts = pkgs.writeText "pi-browser-fonts.conf" ''
    <?xml version="1.0"?>
    <!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">
    <fontconfig>
      <dir>${pkgs.dejavu_fonts}/share/fonts</dir>
      <cachedir>/tmp/font-cache</cachedir>
    </fontconfig>
  '';
  image = pkgs.dockerTools.buildLayeredImage {
    name = "pi-browser";
    tag = imageTag;
    contents = [
      # Xvnc invokes xkbcomp through /bin/sh; store-path bash alone is not enough.
      pkgs.dockerTools.binSh
      pkgs.coreutils
      pkgs.cacert
      pkgs.fontconfig
      pkgs.dejavu_fonts
      pkgs.nodejs
      nodeModules
    ];
    extraCommands = ''
      mkdir -p tmp control etc
      chmod 1777 tmp
      echo 'root:x:0:0:Browser:/tmp/home:/bin/false' > etc/passwd
      echo 'root:x:0:' > etc/group
    '';
    config = {
      Entrypoint = [ entry ];
      Env = [
        "SSL_CERT_FILE=${pkgs.cacert}/etc/ssl/certs/ca-bundle.crt"
        "FONTCONFIG_FILE=${fonts}"
      ];
    };
  };
  launcher = pkgs.writeShellApplication {
    name = "pi-browser-backend";
    runtimeInputs = [
      pkgs.docker
      pkgs.coreutils
      pkgs.gnugrep
    ];
    text = ''
      dir="$1"
      name="$2"
      export DOCKER_HOST="unix://''${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/docker.sock"
      docker info --format '{{json .SecurityOptions}}' | grep -q rootless || {
        echo 'Pi browser requires rootless Docker' >&2; exit 1;
      }
      # Load the exact Nix-built image, not a mutable registry tag.
      image_id=$(docker image inspect pi-browser:${imageTag} --format '{{.Id}}' 2>/dev/null || true)
      if [ -z "$image_id" ]; then
        docker load -i ${image} >&2
        image_id=$(docker image inspect pi-browser:${imageTag} --format '{{.Id}}')
      fi
      cleanup() { docker rm -f "$name" >/dev/null 2>&1 || true; }
      trap cleanup EXIT
      trap 'exit 130' INT TERM HUP
      docker run --rm -i --name "$name" --label pi.browser=true \
        --read-only --cap-drop ALL --security-opt no-new-privileges \
        --pids-limit 512 --memory 3g --cpus 2 \
        --tmpfs /tmp:rw,nosuid,nodev,size=1g --shm-size 256m \
        --mount "type=bind,src=$dir,dst=/control" \
        "$image_id"
    '';
  };
  viewer = pkgs.writeShellApplication {
    name = "pi-browser-viewer";
    runtimeInputs = [ pkgs.tigervnc ];
    text = ''
      exec ${pkgs.tigervnc}/bin/vncviewer -AcceptClipboard=0 -SendClipboard=0 \
        -SetPrimary=0 "$1/view/view.sock"
    '';
  };
in
{
  home.packages = [
    launcher
    viewer
    (pkgs.writeShellApplication {
      name = "pi-browser-close";
      runtimeInputs = [
        pkgs.docker
        pkgs.coreutils
      ];
      text = ''
        case "$1" in pi-browser-*) ;; *) exit 1 ;; esac
        export DOCKER_HOST="unix://''${XDG_RUNTIME_DIR:-/run/user/$(id -u)}/docker.sock"
        container_id=$(timeout 15 docker ps -aq --filter "name=^/$1$")
        if [ -n "$container_id" ]; then
          timeout 15 docker rm -f "$container_id" >/dev/null
        fi
      '';
    })
  ];
}
