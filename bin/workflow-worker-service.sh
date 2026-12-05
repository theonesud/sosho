#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SECRETS_FILE="${SOSHO_SECRETS_FILE:-$ROOT/.env}"
UNIT_NAME="sosho-workflow-worker.service"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
UNIT_PATH="$UNIT_DIR/$UNIT_NAME"
PYTHON="$ROOT/backend/.venv/bin/python"

need_systemd() {
  command -v systemctl >/dev/null 2>&1 || {
    echo "Error: systemctl not found. The workflow worker service needs systemd on Linux." >&2
    exit 1
  }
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
  local line key value attrs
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
    attrs="$(declare -p "$key" 2>/dev/null || true)"
    attrs="${attrs#declare }"
    attrs="${attrs%% *}"
    case "$attrs" in
      -*r*) continue ;;
    esac
    value="$(unquote "$(trim "${line#*=}")")"
    export "$key=$value"
  done <"$SECRETS_FILE"
}

host_tool_dirs() {
  local tool path dirs="" dir candidate
  for tool in dokobot node pi; do
    path="$("${SHELL:-/bin/bash}" -lic "command -v $tool" 2>/dev/null | tail -n 1 || true)"
    if [ -z "$path" ] || [ ! -x "$path" ]; then
      path=""
      for candidate in "${NVM_DIR:-$HOME/.nvm}"/versions/node/*/bin/"$tool"; do
        [ -x "$candidate" ] && path="$candidate"
      done
    fi
    [ -n "$path" ] && [ -x "$path" ] || continue
    dir="$(dirname "$path")"
    case ":$dirs:" in
      *":$dir:"*) ;;
      *) dirs="${dirs:+$dirs:}$dir" ;;
    esac
  done
  printf '%s' "$dirs"
}

write_unit() {
  local tool_dirs unit_path
  tool_dirs="$(host_tool_dirs)"
  unit_path="${tool_dirs:+$tool_dirs:}$PATH"
  mkdir -p "$UNIT_DIR"
  cat >"$UNIT_PATH" <<EOF
[Unit]
Description=Sosho workflow host worker for Agent nodes

[Service]
Type=simple
WorkingDirectory=$ROOT
EnvironmentFile=-$SECRETS_FILE
Environment=SOSHO_ROOT=$ROOT
Environment=PYTHONUNBUFFERED=1
Environment=PATH=$unit_path
ExecStart=$PYTHON -m backend worker
Restart=on-failure
RestartSec=5
TimeoutStopSec=30

[Install]
WantedBy=default.target
EOF
}

main() {
  case "${1:-}" in
    run)
      load_secrets
      export SOSHO_ROOT="$ROOT"
      exec "$PYTHON" -m backend worker
      ;;
    install)
      need_systemd
      [ -x "$PYTHON" ] || {
        echo "Error: $PYTHON not found. Run make setup first." >&2
        exit 1
      }
      write_unit
      systemctl --user daemon-reload
      systemctl --user enable --now "$UNIT_NAME"
      echo "Installed and started $UNIT_PATH"
      ;;
    uninstall)
      need_systemd
      systemctl --user disable --now "$UNIT_NAME" 2>/dev/null || true
      rm -f "$UNIT_PATH"
      systemctl --user daemon-reload
      echo "Removed $UNIT_PATH"
      ;;
    restart)
      command -v systemctl >/dev/null 2>&1 || exit 0
      [ -f "$UNIT_PATH" ] || exit 0
      if systemctl --user restart "$UNIT_NAME"; then
        echo "Restarted $UNIT_NAME"
      fi
      ;;
    stop)
      command -v systemctl >/dev/null 2>&1 || exit 0
      [ -f "$UNIT_PATH" ] || exit 0
      systemctl --user stop "$UNIT_NAME" 2>/dev/null || true
      echo "Stopped $UNIT_NAME"
      ;;
    logs)
      need_systemd
      exec journalctl --user -u "$UNIT_NAME" -f
      ;;
    *)
      echo "Usage: workflow-worker-service.sh run|install|uninstall|restart|logs" >&2
      exit 2
      ;;
  esac
}

if [ "${BASH_SOURCE[0]}" = "$0" ]; then
  main "$@"
fi
