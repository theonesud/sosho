#!/bin/bash
set -euo pipefail

cd "$(dirname "$0")/.."

FLOW_PORT="${SOSHO_FLOW_PORT:-3100}"
WEB_PORT="${SOSHO_FLOW_WEB_PORT:-5174}"
FLOW_URL="http://127.0.0.1:${FLOW_PORT}"
WEB_URL="http://127.0.0.1:${WEB_PORT}"
STATE_DIR=/tmp/sosho-flow-web
LOG="${STATE_DIR}/vite.log"
PIDFILE="${STATE_DIR}/vite.pid"

die() {
  echo "flow-web.sh: $*" >&2
  exit 1
}

http_code() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$@" || true
}

load_token() {
  if [ -z "${SOSHO_ENGINE_API_TOKEN:-}" ]; then
    SOSHO_ENGINE_API_TOKEN="$(docker exec flow-api printenv SOSHO_FLOW_API_TOKEN 2>/dev/null || true)"
  fi
  [ -n "${SOSHO_ENGINE_API_TOKEN}" ] ||
    die "SOSHO_ENGINE_API_TOKEN is not set and the flow-api container does not give it."
  export SOSHO_ENGINE_API_TOKEN
}

workflows_code_with_token() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 5 \
    -H "@-" "$1/workflows" <<<"Authorization: Bearer ${SOSHO_ENGINE_API_TOKEN}" || true
}

wait_for_200() {
  local url=$1 seconds=$2 i
  for ((i = 0; i < seconds; i++)); do
    [ "$(http_code "${url}")" = 200 ] && return 0
    sleep 1
  done
  return 1
}

stop_server() {
  local pid=""
  [ -f "${PIDFILE}" ] && pid="$(cat "${PIDFILE}")"
  if [ -n "${pid}" ] && kill -0 "${pid}" 2>/dev/null; then
    kill -- "-${pid}" 2>/dev/null || kill "${pid}" 2>/dev/null || true
  fi
  rm -f "${PIDFILE}"
  sleep 1
}

start() {
  command -v pnpm >/dev/null || die "pnpm is not installed."
  [ "$(http_code "${FLOW_URL}/health")" = 200 ] || die "flow-api is down. Run docker compose -p sosho up -d flow-api."
  load_token
  [ "$(workflows_code_with_token "${FLOW_URL}")" = 200 ] || die "Token check failed."
  stop_server
  mkdir -p "${STATE_DIR}"
  SOSHO_FLOW_URL="${FLOW_URL}" setsid pnpm --filter @sosho/flow-web dev \
    >"${LOG}" 2>&1 </dev/null &
  echo "$!" >"${PIDFILE}"
  wait_for_200 "${WEB_URL}/" 60 || die "Dev server did not answer. Read ${LOG}."
  [ "$(workflows_code_with_token "${WEB_URL}/api")" = 200 ] || die "Proxy check failed."
  echo "URL: ${WEB_URL}/"
  echo "Log: ${LOG}"
}

case "${1:-start}" in
  start) start ;;
  stop) stop_server ;;
  status) echo "Dev server: $(http_code "${WEB_URL}/")" ;;
  logs) tail -f "${LOG}" ;;
  *) die "Usage: bin/flow-web.sh [start|stop|status|logs]" ;;
esac
