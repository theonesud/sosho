#!/bin/sh

root=$(cd "$(dirname "$0")/.." && pwd) || exit 0
mode=${1:-}
input=$(cat || true)

mapped=$(printf '%s' "$input" | python3 -c '
import json, sys
try:
    p = json.load(sys.stdin)
except Exception:
    p = {}
tc = p.get("toolCall") if isinstance(p, dict) else None
if isinstance(tc, dict):
    p = {"tool_name": tc.get("name", ""), "tool_input": tc.get("args") or {}}
print(json.dumps(p))
' 2>/dev/null)

case "$mode" in
  pre)
    err=$(printf '%s' "$mapped" | "$root/bin/agent-guard.py" 2>&1 >/dev/null)
    if [ $? -eq 2 ]; then
      printf '%s' "$err" | python3 -c '
import json, sys
print(json.dumps({"decision": "deny", "reason": sys.stdin.read().strip()}))
'
    fi
    ;;
  post)
    errfile=$(mktemp) || {
      printf '{}\n'
      exit 0
    }
    printf '%s' "$mapped" | "$root/bin/agent-post-edit.sh" >/dev/null 2>"$errfile"
    code=$?
    printf '%s' "$mapped" | "$root/bin/agent-format.sh" >/dev/null 2>&1
    printf '%s' "$input" | python3 -c '
import json, sys
sys.path.insert(0, sys.argv[1])
import antigravity_state as st
code, errfile = int(sys.argv[2]), sys.argv[3]
st.record_post(json.loads(sys.stdin.read() or "{}"), code, open(errfile).read())
' "$root/bin" "$code" "$errfile" 2>/dev/null
    rm -f "$errfile"
    printf '{}\n'
    ;;
  turn)
    printf '%s' "$input" | python3 -c '
import json, sys
sys.path.insert(0, sys.argv[1])
import antigravity_state as st
try:
    out = st.turn(json.loads(sys.stdin.read() or "{}"))
except Exception:
    out = {"injectSteps": [], "terminationBehavior": ""}
print(json.dumps(out))
' "$root/bin" 2>/dev/null || printf '{"injectSteps": [], "terminationBehavior": ""}\n'
    ;;
esac

exit 0
