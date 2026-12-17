#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
PYTHON="$ROOT/backend/.venv/bin/python"
SCRIPT="$ROOT/bin/idle_proxy.py"
STATE_DIR="/tmp/sosho-idle-proxy"
PIDFILE="$STATE_DIR/proxy.pid"
LOG="$STATE_DIR/proxy.log"

port_open() {
  "$PYTHON" -c "import socket, sys; s = socket.socket(); s.settimeout(0.5); rc = s.connect_ex(('127.0.0.1', 4000)); s.close(); sys.exit(0 if rc == 0 else 1)"
}

stop_proxy() {
  local pid="" i
  [ -f "$PIDFILE" ] && pid="$(cat "$PIDFILE")"
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null; then
    kill "$pid" 2>/dev/null || true
    for ((i = 0; i < 10; i++)); do
      kill -0 "$pid" 2>/dev/null || break
      sleep 0.5
    done
    if kill -0 "$pid" 2>/dev/null; then
      kill -9 "$pid" 2>/dev/null || true
    fi
  fi
  rm -f "$PIDFILE"
}

start_proxy() {
  local pid i
  [ -x "$PYTHON" ] || {
    echo "Error: $PYTHON not found. Run make setup first." >&2
    exit 1
  }
  stop_proxy
  mkdir -p "$STATE_DIR"
  pid="$("$PYTHON" -c "
import pathlib, subprocess, sys
log = pathlib.Path(sys.argv[1]).open('ab')
proc = subprocess.Popen(
    sys.argv[2:],
    stdin=subprocess.DEVNULL,
    stdout=log,
    stderr=log,
    start_new_session=True,
)
print(proc.pid)
" "$LOG" "$PYTHON" "$SCRIPT" "$@")"
  echo "$pid" >"$PIDFILE"
  for ((i = 0; i < 10; i++)); do
    if ! kill -0 "$pid" 2>/dev/null; then
      echo "Error: idle proxy exited early. Read $LOG." >&2
      exit 1
    fi
    if port_open; then
      echo "Started idle proxy pid $pid. Log: $LOG"
      return 0
    fi
    sleep 0.5
  done
  echo "Error: idle proxy did not listen on 127.0.0.1:4000. Read $LOG." >&2
  exit 1
}

status_proxy() {
  local pid=""
  [ -f "$PIDFILE" ] && pid="$(cat "$PIDFILE")"
  if [ -n "$pid" ] && kill -0 "$pid" 2>/dev/null && port_open; then
    echo "Idle proxy running pid $pid"
  else
    echo "Idle proxy stopped"
    return 1
  fi
}

main() {
  local cmd="${1:-}"
  shift || true
  case "$cmd" in
    start | restart) start_proxy "$@" ;;
    stop)
      stop_proxy
      echo "Stopped idle proxy"
      ;;
    status) status_proxy ;;
    logs)
      [ -f "$LOG" ] || {
        echo "Error: $LOG not found." >&2
        exit 1
      }
      exec tail -f "$LOG"
      ;;
    *)
      echo "Usage: idle-proxy-service.sh start|restart|stop|status|logs [--with-vite]" >&2
      exit 2
      ;;
  esac
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
fi
