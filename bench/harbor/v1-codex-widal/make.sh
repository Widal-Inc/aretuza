#!/bin/bash
# Makes the stage files of the Codex stages with Widal.Code (bench/PREREGISTRATION.md, change 16 and its
# corrections of 30 Nov 2026, the last of them "a cap of 1,000 tokens") from committed files, and writes the
# copies of the two setups for each stage into setups.json. A copy that is there already is made again from
# cw-baseline or cw-widal (--update-copies), so that a change of those two setups reaches every stage; when
# nothing changed, setups.json stays byte for byte as it was:
#
#   bench/harbor/v1-codex-widal/make.sh
#
# Each stage is one OpenAI model at one effort level, in Codex 0.171.0, with two setups on the Opus stage's 100
# tasks (tasks.json, checksum ea8ab6638d4f9538), one run each: Codex alone ("cap1000-<model>-<level>-baseline",
# the reference) and Codex with Widal.Code ("cap1000-<model>-<level>-widal"), which runs `widal connect` just
# before the session and checks that Codex's settings then hold Widal.Code's cap on tool output of 1,000 tokens.
#
# The stages are named "codex-cap1000-<model>-<level>". The first stages of change 16 ("codex-widal-<model>-
# <level>", setups "cw-<model>-<level>-...") ran with the cap of 2,500 tokens and stopped; their records count in
# no result, and their stage files and setups are gone. The new stages write their records into the same folder
# (/opt/bench/codex-widal), under their own names, so that the cap for OpenAI counts what the stopped stages
# spent too.
#
# Seven stages run: low, medium, high and xhigh for GPT-6.2 Sol, and low, medium and high for GPT-6.2 Astra.
# Astra at xhigh (estimate $1,462) is left out, because Nils approved $2,000 of OpenAI spend over all the stages
# (correction of 30 Nov 2026, "Nils approves $2,000"). The levels max and ultra are not registered: their
# estimates are made again from the measured cost of the xhigh stages, in a later correction that a person
# approves (correction of 30 Nov 2026).
#
# The stage files name the runner's paths: the records in /opt/bench/codex-widal, Harbor's script
# /opt/bench/harbor.sh, and this file of setups in the runner's checkout at /opt/bench/widal-code-codex-widal.
# The setup with Widal.Code uploads that checkout. Its Widal.Code must be that of WIDAL_CODE_COMMIT, and the
# stage runner refuses a checkout with changes or with other files of Widal.Code ("widalCodeCommit"). The OpenAI key is
# read by its name in the benchmark's key store ("keyNames" in the stage file, read by bench/with-stored-key.sh),
# /widal-bench/openai-api-key-2026-11-30 unless KEY_NAME names another.
#
# The stages wait for a person's OK on their spend: the stage files say "spendApproval": "pending", and the stage
# runner refuses to start them. Once a person has approved, a correction says so, and this script runs again with
# APPROVAL set to who approved and when, for example:
#
#   APPROVAL="<who>, <date>, correction of <date>" bench/harbor/v1-codex-widal/make.sh
#
# It also writes dry-run.json ("codex-cap1000-dry-run"): both setups of the first stage (GPT-6.2 Sol at low) on all
# 100 tasks in one block, with a made-up OpenAI key (bench/with-made-up-openai-key.sh) that no model takes, its own
# records folder (/opt/bench/codex-cap1000-dry-run, apart from the dry run of the first stages) and a cap of $1. No
# model answers a made-up key, so the dry run spends nothing and needs no approval of spend; the stage runner
# refuses it when a real key could reach Harbor ("dryRun").
#
# It starts no session and spends nothing. Run it again after a change of these files, and commit what it wrote.
set -eu
cd "$(dirname "$0")/../../.."
D=bench/harbor/v1-codex-widal
RUNNER_CHECKOUT=/opt/bench/widal-code-codex-widal
KEY_NAME=${KEY_NAME:-/widal-bench/openai-api-key-2026-11-30}
APPROVAL=${APPROVAL:-pending}
# The commit of Widal.Code that every stage runs: the merge commit of pull request 76, which set the cap on tool
# output in Codex to 1,000 tokens (CODEX_CAP_TOKENS in src/actions.mjs). The Gemini stages of change 15 run another
# commit (e8920c7) from their own checkout on benchmark runner 2. The checkout of the Codex stages on runner 1 must
# be at a commit whose files of Widal.Code are these (APP_FILES in src/app.mjs): the merge commit of the correction
# "a cap of 1,000 tokens", or a later commit that changes only the benchmark.
WIDAL_CODE_COMMIT=c1d8589dc917e93294d9a1c24e5b39b52d48ba03
# The most OpenAI may spend over these stages: the $2,000 that Nils approved on 30 Nov 2026, over every stage of
# change 16, the stopped ones too: the stage runner counts all the records in /opt/bench/codex-widal, so what the
# stopped stages spent counts against it. It is lower than the sum of the stages' caps, so it can stop a stage
# before that stage's own cap. The stages run cheapest first, and the forecast rule stops a stage before a block
# that would take the spend over this cap.
OPENAI_CAP=2000
# Codex's cap on tool output that `widal connect` sets, in tokens (CODEX_CAP_TOKENS in src/actions.mjs).
OUTPUT_CAP=1000
# A stage whose cap is above this runs alone ("runsAlone"): its blocks cost the most.
ALONE_ABOVE=500
mkdir -p "$D/stages"
total=0
# model, level, the estimate of the stage and its cap, in dollars at OpenAI's list prices, in the order in which
# the stages run: the cheapest first. Change 16 says how each estimate was made. A cap is at least 1.5 times its
# estimate.
while read -r model level estimate cap; do
  name="codex-cap1000-$model-$level"
  if [ $((2 * cap)) -lt $((3 * estimate)) ]; then
    echo "The cap of $name (\$$cap) is less than 1.5 times its estimate (\$$estimate)." >&2
    exit 1
  fi
  total=$((total + cap))
  alone=()
  if [ "$cap" -gt "$ALONE_ABOVE" ]; then alone=(--runs-alone); fi
  node bench/harbor-make-stage.mjs --name "$name" --tasks "$D/tasks.json" --tasks-sum ea8ab6638d4f9538 \
    --setups "cap1000-$model-$level-baseline=cw-baseline,cap1000-$model-$level-widal=cw-widal" \
    --model "openai/gpt-6.2-$model" --provider openai --agent codex --codex 0.171.0 --effort "$level" \
    --cap "$cap" --openai-cap "$OPENAI_CAP" --concurrency 4 --block-size 25 --base /opt/bench/codex-widal \
    --command /opt/bench/harbor.sh --key-name "$KEY_NAME" \
    --spend-approval "$APPROVAL" --widal-code-commit "$WIDAL_CODE_COMMIT" ${alone[@]+"${alone[@]}"} \
    --output-cap "$OUTPUT_CAP" --capped "cap1000-$model-$level-widal" --update-copies \
    --setups-file "$D/setups.json" --setups-at "$RUNNER_CHECKOUT/$D/setups.json" --out "$D/stages/$name.json"
done <<'STAGES'
sol low 42 70
sol medium 88 140
astra low 116 180
sol high 244 370
astra medium 244 370
sol xhigh 530 800
astra high 672 1050
STAGES
if [ "$total" -gt "$OPENAI_CAP" ]; then
  echo "The caps of the stages add up to \$$total; the approved cap for OpenAI over all of them is \$$OPENAI_CAP and stops them first." >&2
fi
# The dry run: the two setups of the first stage as they are (the loop above wrote them), all 100 tasks in one
# block, the made-up key, its own records folder, and a cap of $1, for the stage and for OpenAI, that no trial
# can reach. It names no key of the key store, and its command starts with the script that gives Harbor the
# made-up key and takes every other OpenAI key out of the environment.
node bench/harbor-make-stage.mjs --name codex-cap1000-dry-run --tasks "$D/tasks.json" --tasks-sum ea8ab6638d4f9538 \
  --setups cap1000-sol-low-baseline,cap1000-sol-low-widal \
  --model openai/gpt-6.2-sol --provider openai --agent codex --codex 0.171.0 --effort low \
  --cap 1 --openai-cap 1 --concurrency 4 --block-size 100 --base /opt/bench/codex-cap1000-dry-run \
  --command "$RUNNER_CHECKOUT/bench/with-made-up-openai-key.sh,/opt/bench/harbor.sh" --dry-run \
  --spend-approval "no spend to approve: a dry run with a made-up OpenAI key that no model takes (correction of 30 Nov 2026 after the second review of change 16)" \
  --widal-code-commit "$WIDAL_CODE_COMMIT" --output-cap "$OUTPUT_CAP" --capped cap1000-sol-low-widal \
  --setups-file "$D/setups.json" --setups-at "$RUNNER_CHECKOUT/$D/setups.json" --out "$D/dry-run.json"
