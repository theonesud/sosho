#!/usr/bin/env bash
input=$(cat 2>/dev/null)
R='\033[0m'
D='\033[2m'
C='\033[36m'
col() { if [ "$1" -ge 90 ]; then printf '\033[31m'; elif [ "$1" -ge 70 ]; then printf '\033[33m'; else printf '\033[32m'; fi; }
seg() {
  local label=$1 pct=$2 n i f="" e=""
  if [ -z "$pct" ] || [ "$pct" = "null" ]; then
    for ((i = 0; i < 10; i++)); do e+="░"; done
    printf '%b' "${D}${label} ${e} --${R}"
    return
  fi
  pct=${pct%%.*}
  [ -z "$pct" ] && pct=0
  n=$((pct / 10))
  [ $n -gt 10 ] && n=10
  [ $n -lt 0 ] && n=0
  for ((i = 0; i < n; i++)); do f+="▓"; done
  for ((i = n; i < 10; i++)); do e+="░"; done
  printf '%b' "${D}${label}${R} $(col "$pct")${f}${D}${e}${R} $(col "$pct")${pct}%${R}"
}
vals=$(printf '%s' "$input" | jq -r '[(.model.display_name // ""), (.effort.level // ""), (.context_window.used_percentage // "null"), (.rate_limits.five_hour.used_percentage // "null"), (.rate_limits.seven_day.used_percentage // "null"), (if .rate_limits then "1" else "0" end)] | join("\u001f")' 2>/dev/null)
IFS=$'\x1f' read -r model effort ctx h5 d7 hasrl <<<"$vals"
sep="${D} │ ${R}"
out="${C}${model}${R}"
[ -n "$effort" ] && out+="${D} · ${effort}${R}"
printf '%b' "$out"
[ -n "$out" ] && [ "$model" != "" ] && printf "%b" "$sep"
seg ctx "$ctx"
if [ "$hasrl" = "1" ]; then
  [ "$h5" != "null" ] && {
    printf '%b' "$sep"
    seg 5h "$h5"
  }
  [ "$d7" != "null" ] && {
    printf '%b' "$sep"
    seg 7d "$d7"
  }
fi
printf '\n'
exit 0
