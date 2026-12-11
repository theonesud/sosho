#!/bin/bash
# Usage: ./run.sh [start|stop|status|logs|build]
set -euo pipefail

cd "$(dirname "$0")"

ENGINE_PORT="${SOSHO_ENGINE_PORT:-3000}"
WEB_PORT="${SOSHO_WEB_PORT:-5173}"
ENGINE_URL="http://127.0.0.1:${ENGINE_PORT}"
WEB_URL="http://127.0.0.1:${WEB_PORT}"
STATE_DIR=/tmp/sosho-web
LOG="${STATE_DIR}/vite.log"
PIDFILE="${STATE_DIR}/vite.pid"

die() {
  echo "run.sh: $*" >&2
  exit 1
}

http_code() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 5 "$@" || true
}

# Never print the token.
load_token() {
  if [ -z "${SOSHO_ENGINE_API_TOKEN:-}" ]; then
    SOSHO_ENGINE_API_TOKEN="$(docker exec workflow-api printenv SOSHO_ENGINE_API_TOKEN 2>/dev/null || true)"
  fi
  [ -n "${SOSHO_ENGINE_API_TOKEN}" ] ||
    die "SOSHO_ENGINE_API_TOKEN is not set and the workflow-api container does not give it. Set the variable and run again."
  export SOSHO_ENGINE_API_TOKEN
}

workflows_code_with_token() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 5 \
    -H "@-" "$1/workflow/workflows" <<<"Authorization: Bearer ${SOSHO_ENGINE_API_TOKEN}" || true
}

web_port_listener_pid() {
  lsof -t -iTCP:"${WEB_PORT}" -sTCP:LISTEN 2>/dev/null | head -n1 || true
}

wait_for_200() {
  local url=$1 seconds=$2
  local i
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
  pid="$(web_port_listener_pid)"
  if [ -n "${pid}" ]; then
    kill "${pid}" 2>/dev/null || true
    sleep 1
  fi
}

start() {
  command -v pnpm >/dev/null || die "pnpm is not installed."
  command -v curl >/dev/null || die "curl is not installed."

  local modules=frontend/node_modules/.modules.yaml
  if [ ! -f "${modules}" ] || [ frontend/pnpm-lock.yaml -nt "${modules}" ]; then
    pnpm --dir frontend install --frozen-lockfile
  fi

  if [ "$(http_code "${ENGINE_URL}/health")" != 200 ]; then
    echo "workflow-api is down. Start it with docker compose."
    command -v docker >/dev/null || die "docker is not installed."
    docker compose -p sosho up -d workflow-api
    wait_for_200 "${ENGINE_URL}/health" 120 || die "workflow-api health did not pass in 120 seconds."
  fi
  echo "workflow-api health: 200"

  load_token
  local status
  status="$(workflows_code_with_token "${ENGINE_URL}")"
  [ "${status}" = 200 ] || die "Token check failed. GET /workflow/workflows returned ${status}."
  echo "Token check: ${status}"

  stop_server
  mkdir -p "${STATE_DIR}"
  if command -v setsid >/dev/null 2>&1; then
    setsid pnpm --dir frontend dev --host 127.0.0.1 --port "${WEB_PORT}" --strictPort \
      >"${LOG}" 2>&1 </dev/null &
  else
    nohup pnpm --dir frontend dev --host 127.0.0.1 --port "${WEB_PORT}" --strictPort \
      >"${LOG}" 2>&1 </dev/null &
  fi
  echo "$!" >"${PIDFILE}"

  wait_for_200 "${WEB_URL}/" 60 || die "Dev server did not answer. Read ${LOG}."
  status="$(workflows_code_with_token "${WEB_URL}/api")"
  [ "${status}" = 200 ] || die "Proxy check failed. GET /workflow/workflows returned ${status}."
  echo "Proxy check: ${status}"
  echo "URL: ${WEB_URL}/"
  echo "Log: ${LOG}"
}

status() {
  echo "workflow-api health: $(http_code "${ENGINE_URL}/health")"
  local web
  web="$(http_code "${WEB_URL}/")"
  if [ "${web}" = 200 ]; then echo "Dev server: running"; else echo "Dev server: down"; fi
  echo "URL: ${WEB_URL}/ (${web})"
  if [ -f frontend/dist/index.html ]; then echo "Build: dist exists"; else echo "Build: no dist. Run ./run.sh build"; fi
  if load_token 2>/dev/null; then
    echo "Proxy auth: $(workflows_code_with_token "${WEB_URL}/api")"
  else
    echo "Proxy auth: no token"
  fi
}

build() {
  pnpm --dir frontend build
}

case "${1:-start}" in
  start) start ;;
  stop) stop_server ;;
  status) status ;;
  logs) tail -f "${LOG}" ;;
  build) build ;;
  *) die "Usage: ./run.sh [start|stop|status|logs|build]" ;;
esac
