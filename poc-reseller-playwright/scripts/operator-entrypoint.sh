#!/bin/sh
set -eu

if [ ! -r /run/secrets/vnc_password ]; then
  echo '{"status":"vnc_secret_missing"}' >&2
  exit 1
fi

if [ "${OPERATOR_MODE:-}" != "smoke" ] && [ "${OPERATOR_MODE:-}" != "panel" ]; then
  echo '{"status":"operator_mode_invalid"}' >&2
  exit 1
fi

DISPLAY=:99
export DISPLAY
mkdir -p "$HOME" "$XDG_CACHE_HOME"

Xvfb "$DISPLAY" -screen 0 1400x900x24 -nolisten tcp > /tmp/operator-xvfb.log 2>&1 &
XVFB_PID=$!

ready=0
for attempt in $(seq 1 100); do
  if [ -S /tmp/.X11-unix/X99 ]; then
    ready=1
    break
  fi
  if ! kill -0 "$XVFB_PID" 2>/dev/null; then
    break
  fi
  sleep 0.1
done

if [ "$ready" -ne 1 ]; then
  echo '{"status":"virtual_display_failed"}' >&2
  exit 1
fi

x11vnc \
  -display "$DISPLAY" \
  -localhost \
  -rfbport 5900 \
  -passwdfile /run/secrets/vnc_password \
  -forever \
  -shared \
  -noxdamage \
  -quiet \
  -o /tmp/operator-x11vnc.log \
  >/dev/null 2>&1 &
VNC_PID=$!

websockify \
  --web=/usr/share/novnc \
  0.0.0.0:6080 \
  127.0.0.1:5900 \
  >/tmp/operator-websockify.log 2>&1 &
WEBSOCKIFY_PID=$!

node ./scripts/operator-session.mjs &
SESSION_PID=$!

cleanup() {
  kill "$SESSION_PID" "$WEBSOCKIFY_PID" "$VNC_PID" "$XVFB_PID" 2>/dev/null || true
  wait "$SESSION_PID" "$WEBSOCKIFY_PID" "$VNC_PID" "$XVFB_PID" 2>/dev/null || true
}

trap cleanup EXIT INT TERM
set +e
wait "$SESSION_PID"
STATUS=$?
set -e
exit "$STATUS"
