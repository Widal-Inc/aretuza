#!/bin/bash
# Makes the eleven stage files of the Gemini stages with Widal.Code (bench/PREREGISTRATION.md, change 15)
# from committed files, and adds the copies of the two setups for each stage to setups.json:
#
#   bench/harbor/v1-gemini-widal/make.sh
#
# Each stage is one Gemini 4 model at one thinking level, in the Antigravity CLI 1.5.20, with two setups on
# the Opus stage's 100 tasks (tasks.json, checksum ea8ab6638d4f9538), one run each: the model alone
# ("gw-<model>-<level>-baseline", the reference) and the model with Widal.Code ("gw-<model>-<level>-widal").
# The stage files name the runner's paths: the records in /opt/bench/gemini-widal, the Gemini key from
# /opt/bench/with-google.sh, and this file of setups in the runner's checkout at
# /opt/bench/widal-code-gemini-widal. The setup with Widal.Code uploads that checkout, so the stage runs the
# Widal.Code of the commit the checkout is at. The stage runner refuses to start when that Widal.Code's
# `widal connect` does not write the entries that setups.json names (the cap on shell output among them).
#
# It starts no session and spends nothing. Run it again after a change of these files, and commit what it
# wrote.
set -eu
cd "$(dirname "$0")/../../.."
D=bench/harbor/v1-gemini-widal
RUNNER_CHECKOUT=/opt/bench/widal-code-gemini-widal
mkdir -p "$D/stages"
# model, level, cap of the stage in dollars at Google's list prices
while read -r model level cap; do
  name="gemini-widal-$model-$level"
  node bench/harbor-make-stage.mjs --name "$name" --tasks "$D/tasks.json" --tasks-sum ea8ab6638d4f9538 \
    --setups "gw-$model-$level-baseline=gw-baseline,gw-$model-$level-widal=gw-widal" \
    --model "gemini/gemini-4-$model-$level" --provider google --agent antigravity --antigravity 1.5.20 \
    --cap "$cap" --google-cap 11250 --concurrency 4 --block-size 25 --base /opt/bench/gemini-widal \
    --command /opt/bench/with-google.sh,/opt/bench/harbor.sh \
    --setups-file "$D/setups.json" --setups-at "$RUNNER_CHECKOUT/$D/setups.json" --out "$D/stages/$name.json"
done <<'STAGES'
hydrogen low 100
hydrogen medium 200
hydrogen high 600
hydrogen xhigh 1450
neon low 250
neon medium 500
neon high 1050
neon xhigh 1800
carbon low 1750
carbon medium 1800
carbon high 1750
STAGES
