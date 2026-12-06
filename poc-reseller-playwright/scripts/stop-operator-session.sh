#!/bin/sh
set -eu

CONTAINER_NAME=reseller-panel-operator
TMP_ROOT=${OPERATOR_TMP_ROOT:-${TMPDIR:-/tmp}/opencode}
TMP_ROOT=${TMP_ROOT%/}

if ! docker inspect "$CONTAINER_NAME" >/dev/null 2>&1; then
  echo '{"status":"operator_container_not_found"}'
  exit 0
fi

SESSION_DIR=$(docker inspect --format '{{ index .Config.Labels "org.reybraztech.operator-session-dir" }}' "$CONTAINER_NAME")
RUNNING=$(docker inspect --format '{{.State.Running}}' "$CONTAINER_NAME")

if [ "$RUNNING" = "true" ]; then
  docker stop --time 10 "$CONTAINER_NAME" >/dev/null
fi
docker rm "$CONTAINER_NAME" >/dev/null 2>&1 || true

case "$SESSION_DIR" in
  "$TMP_ROOT"/reseller-operator.*)
    rm -f "$SESSION_DIR/vnc_password" "$SESSION_DIR/panel_target.json"
    rmdir "$SESSION_DIR" 2>/dev/null || true
    ;;
  *)
    echo '{"status":"operator_temp_path_not_removed"}' >&2
    exit 1
    ;;
esac

echo '{"status":"operator_session_stopped_and_tempfiles_removed"}'
