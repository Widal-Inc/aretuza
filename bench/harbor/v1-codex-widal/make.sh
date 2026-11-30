#!/bin/bash
# Makes the twelve stage files of the Codex stages with Widal.Code (bench/PREREGISTRATION.md, change 16) from
# committed files, and adds the copies of the two setups for each stage to setups.json:
#
#   bench/harbor/v1-codex-widal/make.sh
#
# Each stage is one OpenAI model at one effort level, in Codex 0.171.0, with two setups on the Opus stage's 100
# tasks (tasks.json, checksum ea8ab6638d4f9538), one run each: Codex alone ("cw-<model>-<level>-baseline", the
# reference) and Codex with Widal.Code ("cw-<model>-<level>-widal"), which runs `widal connect` just before the
# session and checks that Codex's settings then hold Widal.Code's cap on tool output.
#
# The stage files name the runner's paths: the records in /opt/bench/codex-widal, Harbor's script
# /opt/bench/harbor.sh, and this file of setups in the runner's checkout at /opt/bench/widal-code-codex-widal.
# The setup with Widal.Code uploads that checkout, so the stage runs the Widal.Code of the commit the checkout is
# at. The OpenAI key is read by its name in the benchmark's key store ("keyNames" in the stage file, read by
# bench/with-stored-key.sh), /widal-bench/openai-api-key-2026-11-30 unless KEY_NAME names another.
#
# It starts no session and spends nothing. Run it again after a change of these files, and commit what it wrote.
set -eu
cd "$(dirname "$0")/../../.."
D=bench/harbor/v1-codex-widal
RUNNER_CHECKOUT=/opt/bench/widal-code-codex-widal
KEY_NAME=${KEY_NAME:-/widal-bench/openai-api-key-2026-11-30}
OPENAI_CAP=18000
mkdir -p "$D/stages"
# model, level, the estimate of the stage and its cap, in dollars at OpenAI's list prices, in the order in which
# the stages run: the cheapest first. Change 16 says how each estimate was made. A cap is at least 1.5 times its
# estimate.
while read -r model level estimate cap; do
  name="codex-widal-$model-$level"
  if [ $((2 * cap)) -lt $((3 * estimate)) ]; then
    echo "The cap of $name (\$$cap) is less than 1.5 times its estimate (\$$estimate)." >&2
    exit 1
  fi
  node bench/harbor-make-stage.mjs --name "$name" --tasks "$D/tasks.json" --tasks-sum ea8ab6638d4f9538 \
    --setups "cw-$model-$level-baseline=cw-baseline,cw-$model-$level-widal=cw-widal" \
    --model "openai/gpt-6.2-$model" --provider openai --agent codex --codex 0.171.0 --effort "$level" \
    --cap "$cap" --openai-cap "$OPENAI_CAP" --concurrency 4 --block-size 25 --base /opt/bench/codex-widal \
    --command /opt/bench/harbor.sh --key-name "$KEY_NAME" \
    --setups-file "$D/setups.json" --setups-at "$RUNNER_CHECKOUT/$D/setups.json" --out "$D/stages/$name.json"
done <<'STAGES'
sol low 42 70
sol medium 88 140
astra low 116 180
sol high 244 370
astra medium 244 370
sol xhigh 530 800
astra high 672 1050
astra xhigh 1462 2200
sol max 1500 2250
sol ultra 1500 2250
astra max 4142 6250
astra ultra 4142 6250
STAGES
