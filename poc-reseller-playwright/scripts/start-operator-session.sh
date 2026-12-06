#!/bin/sh
set -eu

MODE=${1:-}
if [ "$MODE" != "smoke" ] && [ "$MODE" != "panel" ]; then
  echo '{"status":"usage_error","usage":"start-operator-session.sh smoke|panel"}' >&2
  exit 2
fi

CONTAINER_NAME=reseller-panel-operator
IMAGE_NAME=reseller-playwright-operator:issue-12
POC_DIR=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
TMP_ROOT=${OPERATOR_TMP_ROOT:-${TMPDIR:-/tmp}/opencode}
TMP_ROOT=${TMP_ROOT%/}

if docker inspect "$CONTAINER_NAME" >/dev/null 2>&1; then
  echo '{"status":"operator_container_already_exists"}' >&2
  exit 1
fi

if ! docker image inspect "$IMAGE_NAME" >/dev/null 2>&1; then
  echo '{"status":"operator_image_missing","hint":"build Dockerfile.operator first"}' >&2
  exit 1
fi

if [ "$MODE" = "panel" ]; then
  : "${PANEL_URL:?PANEL_URL is required}"
  : "${PANEL_ACCOUNT:?PANEL_ACCOUNT is required}"
  : "${EXPECTED_BUYER_NAME:?EXPECTED_BUYER_NAME is required}"

  PANEL_URL="$PANEL_URL" node --input-type=module <<'NODE'
const url = new URL(process.env.PANEL_URL);
if (url.protocol !== 'https:' || url.origin !== 'https://panel-web.resell.media') {
  console.error(JSON.stringify({ status: 'panel_origin_not_allowlisted' }));
  process.exit(1);
}
NODE
fi

mkdir -p "$TMP_ROOT"
chmod 700 "$TMP_ROOT"
SESSION_DIR=$(mktemp -d "$TMP_ROOT/reseller-operator.XXXXXX")
chmod 700 "$SESSION_DIR"
cleanup_on_error() {
  rm -f "$SESSION_DIR/vnc_password" "$SESSION_DIR/panel_target.json"
  rmdir "$SESSION_DIR" 2>/dev/null || true
}
trap cleanup_on_error EXIT INT TERM

openssl rand -hex 4 > "$SESSION_DIR/vnc_password"
chmod 600 "$SESSION_DIR/vnc_password"

if [ "$MODE" = "panel" ]; then
  PANEL_TARGET_FILE="$SESSION_DIR/panel_target.json" \
  PANEL_ACCOUNT="$PANEL_ACCOUNT" \
  EXPECTED_BUYER_NAME="$EXPECTED_BUYER_NAME" \
    node --input-type=module <<'NODE'
import { writeFileSync } from 'node:fs';

const account = process.env.PANEL_ACCOUNT.trim();
const buyerName = process.env.EXPECTED_BUYER_NAME.trim();
if (!account || !buyerName) process.exit(1);
writeFileSync(
  process.env.PANEL_TARGET_FILE,
  `${JSON.stringify({ account, buyerName })}\n`,
  { mode: 0o600 },
);
NODE
  chmod 600 "$SESSION_DIR/panel_target.json"
fi

set -- docker run \
  --detach \
  --name "$CONTAINER_NAME" \
  --label "org.reybraztech.operator-session-dir=$SESSION_DIR" \
  --network bridge \
  --publish 127.0.0.1:6080:6080 \
  --init \
  --read-only \
  --shm-size=1g \
  --tmpfs /tmp:rw,nosuid,nodev,size=512m \
  --cap-drop=ALL \
  --security-opt no-new-privileges \
  --security-opt "seccomp=$POC_DIR/seccomp_profile.json" \
  --mount "type=bind,source=$SESSION_DIR/vnc_password,target=/run/secrets/vnc_password,readonly" \
  --env "OPERATOR_MODE=$MODE" \
  --env "PANEL_URL=${PANEL_URL:-}" \
  --env "PANEL_TARGET_FILE=/run/secrets/panel_target.json"

if [ "$MODE" = "panel" ]; then
  set -- "$@" --mount "type=bind,source=$SESSION_DIR/panel_target.json,target=/run/secrets/panel_target.json,readonly"
fi

set -- "$@" "$IMAGE_NAME"

if ! "$@" >/dev/null; then
  echo '{"status":"operator_container_start_failed"}' >&2
  exit 1
fi

trap - EXIT INT TERM
echo '{"status":"viewer_started","url":"http://127.0.0.1:6080/vnc.html?autoconnect=1&resize=scale&path=websockify"}'
