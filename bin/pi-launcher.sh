#!/usr/bin/env bash
set -e

IMAGE_NAME="pi-sandbox:latest"
COMPOSE_NETWORK="sosho-net"
SELF_REAL="$(readlink -f "${BASH_SOURCE[0]}")"
SCRIPT_DIR="$(dirname "$SELF_REAL")"
SOSHO_ROOT="${SOSHO_ROOT:-$(dirname "$SCRIPT_DIR")}"
SOSHO_PI="$SOSHO_ROOT/.pi"
# shellcheck source-path=SCRIPTDIR source=pi-model-prep.sh
. "$SCRIPT_DIR/pi-model-prep.sh"

print_help() {
  cat <<'EOF'
Usage: pi [launcher options] [pi arguments]

Modes:
  container (default)  Run pi in the pi-sandbox:latest Docker container.
                       The workspace mounts at the same path. The container
                       joins the sosho-net network and has no host PID namespace.
                       Config URLs point at compose services. Run make up first.
  raw                  Run pi directly on the host, with host URLs. Use raw mode
                       for host-level skills: dokobot, social-x, youtube-digest
                       feeds, sys-admin, and the security-lab network probe.

Launcher options:
  --raw                Select raw mode. The option is not passed to pi.
  --no-warmup          Skip the local model warm-up.
  --launcher-help      Show this help and exit. Option --help goes to pi.

Environment:
  PI_MODE              container or raw. Default: container.
  PI_SKIP_WARMUP       1 skips the local model warm-up.
  PI_VERSION           Raw mode only. The pi version for the npx fallback.
  SOSHO_PI_STATE       root forces the repository .pi state and cache for any
                       working folder. The workflow host worker sets it.
  SOSHO_ROOT           Repository root. Default: parent of the script directory.
  PHOENIX_COLLECTOR_ENDPOINT
                       Raw mode only. Default: http://127.0.0.1:6006.
                       Container mode uses http://phoenix:6006.
EOF
}

is_service_secret() {
  case "$1" in
    SOSHO_ENGINE_* | SOSHO_PG_* | SOSHO_POSTGRES_* | *DATABASE_URL | *_DB_URL) return 0 ;;
  esac
  return 1
}

filter_env_file() {
  local file="$1" line key
  while IFS= read -r line || [ -n "$line" ]; do
    key="${line%%=*}"
    if is_service_secret "$key"; then continue; fi
    printf '%s\n' "$line"
  done <"$file"
}

load_env_file() {
  local file="$1" line key attrs
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in
      '' | '#'*) continue ;;
    esac
    key="${line%%=*}"
    [ "$key" != "$line" ] || continue
    [[ "$key" =~ ^[A-Za-z_][A-Za-z0-9_]*$ ]] || continue
    if is_service_secret "$key"; then continue; fi
    attrs="$(declare -p "$key" 2>/dev/null || true)"
    attrs="${attrs#declare }"
    attrs="${attrs%% *}"
    case "$attrs" in
      -*r*) continue ;;
    esac
    export "${line?}"
  done <"$file"
}

find_host_pi() {
  local found
  found="$(type -P pi 2>/dev/null || true)"
  if [ -n "$found" ] && [ "$(readlink -f "$found")" != "$SELF_REAL" ]; then
    printf '%s\n' "$found"
    return 0
  fi
  return 1
}

FORWARD_ARGS=()
SKIP_WARMUP="${PI_SKIP_WARMUP:-0}"
MODE="${PI_MODE:-container}"
while [ "$#" -gt 0 ]; do
  case "$1" in
    --launcher-help)
      print_help
      exit 0
      ;;
    -h | --help)
      SKIP_WARMUP=1
      FORWARD_ARGS+=("$1")
      shift
      ;;
    --raw)
      MODE=raw
      shift
      ;;
    --no-warmup)
      SKIP_WARMUP=1
      shift
      ;;
    *)
      FORWARD_ARGS+=("$1")
      shift
      ;;
  esac
done

case "$MODE" in
  container | raw) ;;
  *)
    echo "Error: unknown mode '$MODE' (expected container or raw)." >&2
    exit 1
    ;;
esac

SUBCOMMANDS=("update" "auth" "install" "remove" "list")
IS_SUBCOMMAND=0
for sub in "${SUBCOMMANDS[@]}"; do
  if [ "${FORWARD_ARGS[0]:-}" = "$sub" ]; then
    IS_SUBCOMMAND=1
    break
  fi
done
FINAL_ARGS=()
if [ "$IS_SUBCOMMAND" -eq 1 ]; then
  FINAL_ARGS=("${FORWARD_ARGS[@]}" --approve)
else
  FINAL_ARGS=(--approve "${FORWARD_ARGS[@]}")
fi

WORKSPACE="$(pwd)"
WORKSPACE_ENV="$WORKSPACE/.env"
[ ! -f "$WORKSPACE_ENV" ] && [ -f "$SOSHO_ROOT/.env" ] && WORKSPACE_ENV="$SOSHO_ROOT/.env"

if [ "$MODE" = "container" ] && ! docker image inspect "$IMAGE_NAME" >/dev/null 2>&1; then
  echo "Image $IMAGE_NAME not found locally. Building from $SOSHO_ROOT..."
  docker build -t "$IMAGE_NAME" -f "$SOSHO_ROOT/docker/Dockerfile.pi" "$SOSHO_ROOT"
fi

if [ "$MODE" = "container" ] && ! docker network inspect "$COMPOSE_NETWORK" >/dev/null 2>&1; then
  echo "Error: Docker network $COMPOSE_NETWORK not found. Run make up first, or use pi --raw." >&2
  exit 1
fi

REAL_ROOT="$(realpath "$SOSHO_ROOT")"
REAL_WORKSPACE="$(realpath "$WORKSPACE")"
INSIDE_REPO=0
case "$REAL_WORKSPACE/" in
  "$REAL_ROOT"/*) INSIDE_REPO=1 ;;
esac
ROOT_STATE="$INSIDE_REPO"
[ "${SOSHO_PI_STATE:-}" = "root" ] && ROOT_STATE=1
if [ "$ROOT_STATE" -eq 1 ]; then
  TARGET_PI="$SOSHO_PI"
else
  TARGET_PI="$WORKSPACE/.pi"
fi
mkdir -p "$TARGET_PI/.cache" "$TARGET_PI/.config" "$TARGET_PI/scratchpad"

AUTO_UPDATE_STAMP="$TARGET_PI/.cache/.last_ext_update"
NOW=$(date +%s)
LAST_UPDATE=0
[ -f "$AUTO_UPDATE_STAMP" ] && LAST_UPDATE=$(cat "$AUTO_UPDATE_STAMP" 2>/dev/null || echo 0)
if [ "$MODE" = "container" ] && [ $((NOW - LAST_UPDATE)) -gt 86400 ] && [ "$SKIP_WARMUP" != "1" ]; then
  echo "Checking and updating Pi packages & extensions..."

  if command -v curl >/dev/null 2>&1 && command -v python3 >/dev/null 2>&1; then
    IMAGE_PI_VERSION="$(docker run --rm "$IMAGE_NAME" --version 2>/dev/null | head -n1 | tr -d '[:space:]' || true)"
    LATEST_PI_VERSION="$(curl -fsS -m 15 "https://registry.npmjs.org/@earendil-works%2fpi-coding-agent/latest" 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin).get("version",""))' 2>/dev/null || true)"
    if [ -n "$IMAGE_PI_VERSION" ] && [ -n "$LATEST_PI_VERSION" ] && [ "$IMAGE_PI_VERSION" != "$LATEST_PI_VERSION" ]; then
      echo "New pi version available ($IMAGE_PI_VERSION -> $LATEST_PI_VERSION). Rebuilding $IMAGE_NAME..."
      docker build --pull --build-arg "PI_CACHE_BUST=$NOW" -t "$IMAGE_NAME" -f "$SOSHO_ROOT/docker/Dockerfile.pi" "$SOSHO_ROOT" || true
    fi
  fi

  # Default bridge network: the update needs internet only, not the compose services.
  docker run --rm \
    --user "$(id -u):$(id -g)" \
    -e "HOME=$HOME" \
    -e "PI_CODING_AGENT_DIR=$TARGET_PI" \
    -e "npm_config_cache=$TARGET_PI/.cache/npm" \
    --tmpfs "$HOME:uid=$(id -u),gid=$(id -g),mode=0755" \
    -v "$WORKSPACE:$WORKSPACE" \
    -v "$TARGET_PI:$TARGET_PI" \
    -w "$WORKSPACE" \
    "$IMAGE_NAME" \
    update --all >/dev/null 2>&1 || true
  echo "$NOW" >"$AUTO_UPDATE_STAMP" 2>/dev/null || true
fi

if [ "$ROOT_STATE" -eq 0 ]; then
  if [ ! -f "$TARGET_PI/models.json" ] && [ -f "$SOSHO_PI/models.json" ]; then
    cp "$SOSHO_PI/models.json" "$TARGET_PI/models.json"
  fi
  sync_llama_context "$TARGET_PI" "$WORKSPACE_ENV"
  sync_compaction "$TARGET_PI"
fi

PHOENIX_URL="${PHOENIX_COLLECTOR_ENDPOINT:-http://127.0.0.1:6006}"
env_value() {
  if [ -f "$WORKSPACE_ENV" ]; then
    sed -n "s/^$1=//p" "$WORKSPACE_ENV" | tail -n 1
  fi
}
LITELLM_KEY="${LITELLM_MASTER_KEY:-$(env_value LITELLM_MASTER_KEY)}"

warm_local_model "$TARGET_PI" "$SOSHO_PI" "$SKIP_WARMUP" "$LITELLM_KEY"

if [ "$MODE" = "raw" ]; then
  if [ -f "$WORKSPACE_ENV" ]; then
    load_env_file "$WORKSPACE_ENV"
  fi
  export SOSHO_ROOT
  export HOME
  export LITELLM_BASE_URL="http://127.0.0.1:4000/v1"
  export SOSHO_EMBED_URL="http://127.0.0.1:4000/v1/embeddings"
  export PI_CODING_AGENT_DIR="$TARGET_PI"
  export XDG_CACHE_HOME="$TARGET_PI/.cache"
  export XDG_CONFIG_HOME="$TARGET_PI/.config"
  export npm_config_cache="$TARGET_PI/.cache/npm"
  export PHOENIX_COLLECTOR_ENDPOINT="$PHOENIX_URL"

  if HOST_PI="$(find_host_pi)"; then
    exec "$HOST_PI" "${FINAL_ARGS[@]}"
  fi

  command -v npx >/dev/null 2>&1 || {
    echo "Error: npx is required for raw mode without a host pi binary." >&2
    exit 1
  }
  exec npx -y --prefer-online "@earendil-works/pi-coding-agent@${PI_VERSION:-latest}" "${FINAL_ARGS[@]}"
fi

MOUNTS=(
  -v "$WORKSPACE:$WORKSPACE"
  -v "$TARGET_PI:$TARGET_PI"
)

CONFIG_DIR="$SOSHO_PI/run/container"
CONFIG_SRCS=()
for name in models.json model-roles.json; do
  if [ -f "$TARGET_PI/$name" ]; then CONFIG_SRCS+=("$TARGET_PI/$name"); fi
done
CONFIG_MOUNTS=()
if [ "${#CONFIG_SRCS[@]}" -gt 0 ]; then
  "$SCRIPT_DIR/pi-container-config.sh" "$CONFIG_DIR" "${CONFIG_SRCS[@]}" >/dev/null
  for src in "${CONFIG_SRCS[@]}"; do
    CONFIG_MOUNTS+=(-v "$CONFIG_DIR/$(basename "$src"):$src:ro")
  done
fi

[ "$INSIDE_REPO" -eq 1 ] && [ -d "$SOSHO_ROOT/packages" ] && MOUNTS+=(-v "$SOSHO_ROOT/packages:$SOSHO_ROOT/packages:ro")
[ "$INSIDE_REPO" -eq 1 ] && [ -d "$SOSHO_ROOT/backend" ] && MOUNTS+=(-v "$SOSHO_ROOT/backend:$SOSHO_ROOT/backend:ro")
[ "$INSIDE_REPO" -eq 1 ] && [ -d "$SOSHO_ROOT/frontend" ] && MOUNTS+=(-v "$SOSHO_ROOT/frontend:$SOSHO_ROOT/frontend:ro")
[ -f "$HOME/.gitconfig" ] && MOUNTS+=(-v "$HOME/.gitconfig:$HOME/.gitconfig:ro")

WORKTREES_DIR="$(realpath "$WORKSPACE/../worktrees" 2>/dev/null || echo "$(dirname "$WORKSPACE")/worktrees")"
mkdir -p "$WORKTREES_DIR" 2>/dev/null || true
[ -d "$WORKTREES_DIR" ] && MOUNTS+=(-v "$WORKTREES_DIR:$WORKTREES_DIR")

[ -d "$HOME/.dokobot" ] && MOUNTS+=(-v "$HOME/.dokobot:$HOME/.dokobot")
[ -d "$HOME/skills" ] && MOUNTS+=(-v "$HOME/skills:$HOME/skills:ro")

ENV_ARGS=()
if [ -f "$WORKSPACE_ENV" ]; then
  FILTERED_ENV="$SOSHO_PI/run/container/pi.env"
  mkdir -p "$(dirname "$FILTERED_ENV")"
  (umask 077 && filter_env_file "$WORKSPACE_ENV" >"$FILTERED_ENV")
  ENV_ARGS+=(--env-file "$FILTERED_ENV")
fi

DOCKER_INTERACTIVE_FLAGS=()
if [ -t 0 ] && [ -t 1 ]; then
  DOCKER_INTERACTIVE_FLAGS+=("-it")
fi

curl -fsS --max-time 60 -o /dev/null http://127.0.0.1:4000/health/liveliness || true

exec docker run "${DOCKER_INTERACTIVE_FLAGS[@]}" --rm \
  --network "$COMPOSE_NETWORK" \
  --add-host host.docker.internal:host-gateway \
  --user "$(id -u):$(id -g)" \
  -e "HOME=$HOME" \
  -e "LITELLM_BASE_URL=http://litellm:4000/v1" \
  -e "SOSHO_EMBED_URL=http://litellm:4000/v1/embeddings" \
  -e "PI_CODING_AGENT_DIR=$TARGET_PI" \
  -e "XDG_CACHE_HOME=$TARGET_PI/.cache" \
  -e "XDG_CONFIG_HOME=$TARGET_PI/.config" \
  -e "npm_config_cache=$TARGET_PI/.cache/npm" \
  -e "PHOENIX_COLLECTOR_ENDPOINT=http://phoenix:6006" \
  --tmpfs "$HOME:uid=$(id -u),gid=$(id -g),mode=0755" \
  "${ENV_ARGS[@]}" \
  "${MOUNTS[@]}" \
  "${CONFIG_MOUNTS[@]}" \
  -w "$WORKSPACE" \
  "$IMAGE_NAME" \
  "${FINAL_ARGS[@]}"
