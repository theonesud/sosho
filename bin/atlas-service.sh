#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SECRETS_FILE="${SOSHO_SECRETS_FILE:-$ROOT/.env}"
UNIT_NAME="sosho-atlas.service"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT_PATH="$UNIT_DIR/$UNIT_NAME"
PYTHON="$ROOT/backend/.venv/bin/python"
STATE_DIR="/tmp/sosho-atlas"
PIDFILE="$STATE_DIR/atlas.pid"
LOG="$STATE_DIR/atlas.log"

has_systemd() {
  command -v systemctl >/dev/null 2>&1
}

stop_local() {
  local pid="" i
  [ -f "$PIDFILE" ] && pid="$(cat "$PIDFILE")"
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    kill "$pid" 2>/dev/null || true
    for ((i = 0; i < 5; i++)); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 1
    done
  fi
  rm -f "$PIDFILE"
}

start_local() {
  local pid
  [ -x "$PYTHON" ] || {
    echo "Error: $PYTHON not found. Run make setup first." >&2
    exit 1
  }
  stop_local
  mkdir -p "$STATE_DIR"
  nohup "$0" run >"$LOG" 2>&1 </dev/null &
  pid="$!"
  echo "$pid" >"$PIDFILE"
  sleep 1
  if ! kill -0 "$pid" 2>/dev/null; then
    echo "Error: Atlas service exited early. Read $LOG." >&2
    exit 1
  fi
  echo "Started Atlas service pid $pid. Log: $LOG"
}

trim() {
  local value="$1"
  value="${value#"${value%%[![:space:]]*}"}"
  printf '%s' "${value%"${value##*[![:space:]]}"}"
}

unquote() {
  local value="$1" first last
  first="${value:0:1}"
  last="${value: -1}"
  if [ "${#value}" -ge 2 ] && [ "$first" = "$last" ] && { [ "$first" = '"' ] || [ "$first" = "'" ]; }; then
    value="${value:1:${#value}-2}"
  fi
  printf '%s' "$value"
}

load_secrets() {
  local line key value
  [ -f "$SECRETS_FILE" ] || return 0
  while IFS= read -r line || [ -n "$line" ]; do
    line="$(trim "$line")"
    case "$line" in
      '' | '#'* | ';'*) continue ;;
    esac
    key="${line%%=*}"
    [ "$key" != "$line" ] || continue
    key="$(trim "$key")"
    [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    value="$(unquote "$(trim "${line#*=}")")"
    export "$key=$value"
  done <"$SECRETS_FILE"
}

bind_hosts() {
  local gateway=""
  if [ "$(uname -s)" = "Linux" ] && command -v docker >/dev/null 2>&1; then
    gateway="$(docker network inspect bridge -f '{{(index .IPAM.Config 0).Gateway}}' 2>/dev/null || true)"
  fi
  if [ -n "$gateway" ]; then
    printf '127.0.0.1,%s' "$gateway"
  else
    printf '127.0.0.1'
  fi
}

write_unit() {
  local uv_dir
  uv_dir="$(dirname "$(command -v uv 2>/dev/null || echo /usr/bin/uv)")"
  mkdir -p "$UNIT_DIR"
  cat >"$UNIT_PATH" <<UNIT
[Unit]
Description=Sosho Atlas host service

[Service]
Type=simple
WorkingDirectory=$ROOT
EnvironmentFile=-$SECRETS_FILE
Environment=SOSHO_ROOT=$ROOT
Environment=PYTHONUNBUFFERED=1
Environment=PATH=$uv_dir:$PATH
Environment=SOSHO_ATLAS_BIND_HOSTS=$(bind_hosts)
ExecStart=$PYTHON -m backend atlas
Restart=on-failure
RestartSec=5
TimeoutStopSec=30

[Install]
WantedBy=default.target
UNIT
}

main() {
  case "${1:-}" in
    run)
      load_secrets
      export SOSHO_ROOT="$ROOT"
      export SOSHO_ATLAS_BIND_HOSTS="${SOSHO_ATLAS_BIND_HOSTS:-$(bind_hosts)}"
      exec "$PYTHON" -m backend atlas
      ;;
    install)
      if has_systemd; then
        [ -x "$PYTHON" ] || {
          echo "Error: $PYTHON not found. Run make setup first." >&2
          exit 1
        }
        write_unit
        systemctl --user daemon-reload
        systemctl --user enable --now "$UNIT_NAME"
        systemctl --user restart "$UNIT_NAME"
        echo "Installed and started $UNIT_PATH"
      else
        start_local
      fi
      ;;
    uninstall)
      if has_systemd; then
        systemctl --user disable --now "$UNIT_NAME" 2>/dev/null || true
        rm -f "$UNIT_PATH"
        systemctl --user daemon-reload
        echo "Removed $UNIT_PATH"
      else
        stop_local
        rm -f "$LOG"
        echo "Stopped Atlas service"
      fi
      ;;
    restart)
      if has_systemd; then
        [ -f "$UNIT_PATH" ] || exec "$0" install
        systemctl --user restart "$UNIT_NAME"
        echo "Restarted $UNIT_NAME"
      else
        start_local
      fi
      ;;
    stop)
      if has_systemd; then
        [ -f "$UNIT_PATH" ] || exit 0
        systemctl --user stop "$UNIT_NAME" 2>/dev/null || true
        echo "Stopped $UNIT_NAME"
      else
        stop_local
        echo "Stopped Atlas service"
      fi
      ;;
    logs)
      if has_systemd; then
        exec journalctl --user -u "$UNIT_NAME" -f
      else
        [ -f "$LOG" ] || {
          echo "Error: $LOG not found." >&2
          exit 1
        }
        exec tail -f "$LOG"
      fi
      ;;
    *)
      echo "Usage: atlas-service.sh run|install|uninstall|restart|stop|logs" >&2
      exit 2
      ;;
  esac
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
fi
