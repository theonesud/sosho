#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/.."

FLOW_PORT="${SOSHO_ENGINE_PORT:-3000}"
export SOSHO_ENGINE_URL="http://127.0.0.1:${FLOW_PORT}"

if [ -z "${SOSHO_ENGINE_API_TOKEN:-}" ]; then
  SOSHO_ENGINE_API_TOKEN="$(docker exec flow-api printenv SOSHO_ENGINE_API_TOKEN 2>/dev/null || true)"
fi
if [ -z "${SOSHO_ENGINE_API_TOKEN}" ]; then
  echo "flow-seed.sh: SOSHO_ENGINE_API_TOKEN is not set and the flow-api container does not give it." >&2
  exit 1
fi
export SOSHO_ENGINE_API_TOKEN

exec .venv/bin/python -m sosho_flow seed
