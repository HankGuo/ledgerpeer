#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
if [[ -n "${AGENTIC_WEB_CHECKER:-}" ]]; then
  CHECKER="$AGENTIC_WEB_CHECKER"
elif [[ -f "$ROOT/vendor/agentic-web/conformance/check_site.mjs" ]]; then
  CHECKER="$ROOT/vendor/agentic-web/conformance/check_site.mjs"
else
  CHECKER="/workspace/agentic-web-hackathon/repo/conformance/check_site.mjs"
fi

EXTRA_FLAGS=()
if [[ -z "${CONFORMANCE_OTARI_API_KEY:-}" ]]; then
  EXTRA_FLAGS+=(--scripted-only)
fi

node "$ROOT/server/dev-dual-origin.mjs" &
SERVER_PID=$!
trap 'kill "$SERVER_PID" 2>/dev/null || true' EXIT

sleep 1
echo "=== Conformance: Site A (http://127.0.0.1:8081) ==="
node "$CHECKER" --local-site "${EXTRA_FLAGS[@]}" http://127.0.0.1:8081
echo ""
echo "=== Conformance: Site B (http://127.0.0.1:8082) ==="
node "$CHECKER" --local-site "${EXTRA_FLAGS[@]}" http://127.0.0.1:8082
