#!/bin/bash
# Runs the stage "haiku-tools" (bench/PREREGISTRATION.md, change 8) from this checkout, on a machine that only
# runs the benchmark:
#
#   bench/harbor/v1-haiku-tools/run.sh [--shutdown <minutes>]
#
# It starts nothing when a file of the checkout differs from its commit, so the stage runs with committed
# code, setups and tasks only. The stage runner (bench/harbor-stage.mjs) waits for Docker, stops at the
# cap and at the account's usage limit, and skips every task a setup already finished, so the same
# command continues a stage that was stopped.
#
# It writes, in the folder above the stage's records ("out" in stage.json):
#   run.log                one line per step, with the time in UTC
#   stage-runner.log       what the stage runner printed
#   report-haiku-tools.md       the report of bench/harbor.mjs
#   analysis-haiku-tools.md     the registered analysis (analyze.mjs), with analysis-haiku-tools.json
#   DONE                   written last
#
# --shutdown <minutes> turns the machine off that many minutes after the end, whatever the end was.
# Nobody reads the report or the analysis before the stage has ended: while it runs, only the status
# file (status-haiku-tools.md beside the records) is looked at, which holds spend and health and no comparison.
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
STAGE="$HERE/stage.json"
SHUTDOWN=""
while [ $# -gt 0 ]; do
  case "$1" in
    --shutdown) SHUTDOWN="$2"; shift 2 ;;
    *) echo "usage: bench/harbor/v1-haiku-tools/run.sh [--shutdown <minutes>]" >&2; exit 1 ;;
  esac
done

cd "$ROOT" || exit 1
changed="$(git status --porcelain)"
if [ -n "$changed" ]; then
  echo "The checkout differs from its commit, so the stage does not start:" >&2
  echo "$changed" >&2
  exit 1
fi
OUT="$(node -e 'console.log(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).out)' "$STAGE")" || exit 1
JOBS="$(node -e 'console.log(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).jobs)' "$STAGE")" || exit 1
BASE="$(dirname "$OUT")"
mkdir -p "$BASE" || exit 1
LOG="$BASE/run.log"
log() { echo "$(date -u +%FT%TZ) $*" >> "$LOG"; }

log "stage haiku-tools starts; widal-code at $(git rev-parse HEAD); stage file $(sha256sum "$STAGE" | cut -c1-16), setups $(sha256sum "$HERE/setups.json" | cut -c1-16), analysis $(sha256sum "$HERE/analyze.mjs" | cut -c1-16)"
rm -f "$BASE/DONE"
node bench/harbor-stage.mjs --config "$STAGE" >> "$BASE/stage-runner.log" 2>&1
log "the stage runner ended with code $?: $(tail -n 1 "$BASE/stage-runner.log")"
node bench/harbor.mjs report --out "$OUT" --stage haiku-tools --baseline ht-base > "$BASE/report-haiku-tools.md" 2>> "$LOG"
log "the report ended with code $?"
# The runs of the stage "lean" on Haiku 5.5 count as one more run of their tasks in the pooled number,
# which the plan names as reported only. Its records are on this runner when the stage "lean" ran here.
MORE=()
[ -d /opt/bench/lean-haiku/harbor ] && MORE=(--more-records /opt/bench/lean-haiku --more-stage lean-haiku --more-base lean-h-base --more-arm lean-h-tools7)
node bench/harbor/v1-haiku-tools/analyze.mjs --records "$OUT" --jobs "$JOBS" --json "$BASE/analysis-haiku-tools.json" "${MORE[@]}" > "$BASE/analysis-haiku-tools.md" 2>> "$LOG"
log "the analysis ended with code $?"
touch "$BASE/DONE"
if [ -n "$SHUTDOWN" ]; then
  log "the machine turns off in $SHUTDOWN minutes"
  sudo shutdown -h "+$SHUTDOWN" >> "$LOG" 2>&1
fi
