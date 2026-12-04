#!/bin/sh
set -eu

file="${1:-.env}"
if [ ! -f "$file" ]; then
  (umask 077 && : >"$file")
fi

has_volume() {
  command -v docker >/dev/null 2>&1 && docker volume inspect "$1" >/dev/null 2>&1
}

set_key() {
  key="$1"
  value="$2"
  tmp="$(mktemp)"
  grep -Ev "^${key}=[[:space:]]*(#.*)?$" "$file" >"$tmp" || true
  printf '%s=%s\n' "$key" "$value" >>"$tmp"
  cat "$tmp" >"$file"
  rm -f "$tmp"
  echo "Added $key to $file"
}

ensure_key() {
  key="$1"
  volume="$2"
  legacy="$3"
  if grep -Eq "^${key}=[^[:space:]#]" "$file"; then
    return 0
  fi
  if [ -n "$volume" ] && has_volume "$volume"; then
    set_key "$key" "$legacy"
  else
    set_key "$key" "$(openssl rand -hex 32)"
  fi
}

ensure_key LITELLM_MASTER_KEY "" ""

# The flow token replaces the old engine token. Keep the same value if the old key is set.
if ! grep -Eq "^SOSHO_FLOW_API_TOKEN=[^[:space:]#]" "$file"; then
  old="$(sed -n 's/^SOSHO_ENGINE_API_TOKEN=\([^[:space:]#][^[:space:]#]*\).*$/\1/p' "$file" | tail -n 1)"
  if [ -n "$old" ]; then
    set_key SOSHO_FLOW_API_TOKEN "$old"
  else
    set_key SOSHO_FLOW_API_TOKEN "$(openssl rand -hex 32)"
  fi
fi

ensure_key SOSHO_PG_PASSWORD sosho_postgres postgres
