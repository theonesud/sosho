#!/usr/bin/env bash
set -euo pipefail

ROOT="${CLAUDE_PROJECT_DIR:-$(cd -P "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)}"
INPUT="$(cat || true)"
[ -z "$INPUT" ] && exit 0

FILE="$(printf '%s' "$INPUT" | python3 -c '
import json, sys
try:
    p = json.load(sys.stdin)
except Exception:
    p = {}
if not isinstance(p, dict):
    p = {}

def first_str(d, keys):
    for k in keys:
        v = d.get(k)
        if isinstance(v, str) and v:
            return v
    return ""

ti = p
for k in ("tool_input", "toolInput", "input", "args", "arguments"):
    if isinstance(p.get(k), dict):
        ti = p[k]
        break
print(first_str(ti, ("file_path", "filePath", "path", "TargetFile", "target_file", "AbsolutePath")))
')"
REL="${FILE#"$ROOT"/}"
REL="${REL#./}"

case "$REL" in
  AGENTS.md | .claude/* | .agents/rules/* | .agents/hooks.json | .agents/mcp_config.json | .mcp.json | .opencode/* | opencode.json | .pi/*.md | .pi/settings.json | .pi/mcp.json | bin/agent-* | bin/check-agent-docs.sh)
    "$ROOT/bin/check-agent-docs.sh"
    ;;
esac

case "$REL" in
  test_*.py | */test_*.py | *_test.py | conftest.py | */conftest.py | backend/tests/*.py | backend/packages/*/tests/*.py | *.test.ts | *.test.tsx)
    if [ -f "$ROOT/$REL" ]; then
      if ! out="$(cd "$ROOT" && uv run --project backend python bin/check-tests.py "$REL" 2>&1)"; then
        printf '%s\n' "$out" >&2
        exit 2
      fi
    fi
    ;;
esac

case "$REL" in
  frontend/*.test.ts | frontend/*.test.tsx) ;;
  frontend/*.css | frontend/*.tsx | frontend/*.ts)
    printf '%s\n' "Reminder: Verify layout and interaction states in Playwright MCP per docs/standards/design.md sections 4 to 6." >&2
    ;;
esac
