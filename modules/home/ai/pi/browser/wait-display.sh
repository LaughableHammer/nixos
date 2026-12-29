#!/usr/bin/env bash
set -euo pipefail

pid="$1"
probe="$2"

# A VNC socket is created before XKB initialization. Require a successful X11
# handshake instead, and stop promptly if the display process dies.
for ((attempt = 0; attempt < 50; attempt++)); do
  if ! kill -0 "$pid" 2>/dev/null; then
    echo 'Pi browser: virtual display exited during initialization' >&2
    exit 1
  fi
  if timeout 1 "$probe" -display "$DISPLAY" >/dev/null 2>&1; then
    kill -0 "$pid" 2>/dev/null
    exit $?
  fi
  sleep 0.1
done
echo 'Pi browser: timed out waiting for a working X11 display' >&2
exit 1
