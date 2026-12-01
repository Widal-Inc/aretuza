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
# /opt/bench/widal-code-gemini-widal. The setup with Widal.Code uploads Widal.Code's files from that
# checkout. Every stage file names the one commit of Widal.Code that all eleven stages run
# (WIDAL_CODE_COMMIT, "widalCodeCommit"): the stage runner refuses a checkout that is not clean or whose
# files of Widal.Code differ from that commit, and it refuses to start when that Widal.Code's
# `widal connect` does not write the entries that setups.json names (correction of 30 Nov 2026 to change 15).
#
# It also writes dry-run.json: both setups on all 100 tasks in one block, with a made-up key
# (bench/with-made-up-key.sh), so that every task image shows whether it can run the Widal.Code setup
# before the first stage. No model answers a made-up key, so the dry run spends nothing.
#
# It starts no session and spends nothing. Run it again after a change of these files, and commit what it
# wrote.
set -eu
cd "$(dirname "$0")/../../.."
D=bench/harbor/v1-gemini-widal
RUNNER_CHECKOUT=/opt/bench/widal-code-gemini-widal
# The commit of Widal.Code that every trial of the eleven stages runs: the commit of the correction of
# 30 Nov 2026 to change 15 that carries its changes to Widal.Code (the shell of the cap on shell output, both
# names of a file read, and the notes of each cap).
WIDAL_CODE_COMMIT=e8920c7b2dc0979b7477d79fe7cd21168637451d
mkdir -p "$D/stages"
# model, level, cap of the stage in dollars at Google's list prices
while read -r model level cap; do
  name="gemini-widal-$model-$level"
  node bench/harbor-make-stage.mjs --name "$name" --tasks "$D/tasks.json" --tasks-sum ea8ab6638d4f9538 \
    --setups "gw-$model-$level-baseline=gw-baseline,gw-$model-$level-widal=gw-widal" \
    --model "gemini/gemini-4-$model-$level" --provider google --agent antigravity --antigravity 1.5.20 \
    --cap "$cap" --google-cap 11250 --concurrency 4 --block-size 25 --base /opt/bench/gemini-widal \
    --command /opt/bench/with-google.sh,/opt/bench/harbor.sh --widal-code-commit "$WIDAL_CODE_COMMIT" \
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
# The dry run: the setups of the first stage's model, all 100 tasks in one block, a made-up key, its own
# records folder, and a cap of $1 that no trial can reach.
node bench/harbor-make-stage.mjs --name gemini-widal-dry-run --tasks "$D/tasks.json" --tasks-sum ea8ab6638d4f9538 \
  --setups gw-dry-run-baseline=gw-baseline,gw-dry-run-widal=gw-widal \
  --model gemini/gemini-4-hydrogen-low --provider google --agent antigravity --antigravity 1.5.20 \
  --cap 1 --google-cap 1 --concurrency 4 --block-size 100 --base /opt/bench/gemini-widal-dry-run \
  --command "$RUNNER_CHECKOUT/bench/with-made-up-key.sh,/opt/bench/harbor.sh" --widal-code-commit "$WIDAL_CODE_COMMIT" \
  --setups-file "$D/setups.json" --setups-at "$RUNNER_CHECKOUT/$D/setups.json" --out "$D/dry-run.json"
