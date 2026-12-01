#!/bin/bash
# Makes the stage file of the exploratory pilot of Widal.Code's variants on Gemini (bench/PREREGISTRATION.md,
# "Exploratory pilot, 1 Dec 2026") and the stage file of its dry run, from committed files:
#
#   bench/harbor/v1-gemini-pilot/make.sh
#
# The pilot is one stage, gemini-pilot-neon-medium: Gemini 4 Neon at the level medium in the Antigravity CLI
# 1.5.20, one run of five setups on 25 tasks (tasks.json), in one block:
#
#   gp-baseline       the model alone, as gw-baseline of change 15 (the reference)
#   gp-widal          Widal.Code as in change 15 (gw-widal): the cap on shell output at 10,000 characters and
#                     the cap on file reads at 200 lines
#   gp-out4k          Widal.Code with the cap on shell output at 4,000 characters and the cap on file reads off
#   gp-compact        gp-widal, and the CLI compacts a conversation at 40,000 tokens
#                     (AGY_CLI_AUTO_COMPACT_OVERRIDE=40000)
#   gp-out4k-compact  gp-out4k, and the CLI compacts a conversation at 40,000 tokens
#
# The 25 tasks are the first block of the 100 tasks of change 15 (bench/harbor/v1-gemini-widal/tasks.json, in the
# order that the seed 20261122 gives them), without the three tasks whose images cannot run Widal.Code's Node
# (correction of 30 Nov 2026, "the first block of gemini-widal-hydrogen-low"). None of the three is in that block.
#
# The setups are written in setups.json as they are, not copied: each is its own spec, so this script does not
# change that file. The stage file names the runner's paths: the records in /opt/bench/gemini-pilot, the Gemini
# key from /opt/bench/with-google.sh, and this file of setups in a checkout of its own at
# /opt/bench/widal-code-gemini-pilot, so that the checkout of change 15 (/opt/bench/widal-code-gemini-widal)
# stays where it is. The setups with Widal.Code upload Widal.Code's files from that checkout.
#
# WIDAL_CODE_COMMIT is the commit of Widal.Code that every trial runs. The stage runner refuses a checkout that
# is not clean or whose files of Widal.Code (cli, src, package.json, assets) differ from that commit. It is the
# merge commit of pull request 76, the last commit that changed those files: so a clean checkout of main runs it.
# Its files for the Antigravity CLI are the same as at e8920c7, the commit of change 15: pull request 76 changed
# only src/actions.mjs and src/codex.mjs, in the code of a cap for another agent, which is not in the containers.
#
# It also writes dry-run.json: the five setups on the 25 tasks in one block, with a made-up key
# (bench/with-made-up-key.sh), its own records folder and a cap of $1. No model answers a made-up key, so it
# spends nothing. It shows in real containers that the caps are set, that the line WIDAL_AT_START states them,
# and whether the CLI's hooks see AGY_CLI_AUTO_COMPACT_OVERRIDE.
#
# It starts no session and spends nothing. Run it again after a change of these files, and commit what it wrote.
set -eu
cd "$(dirname "$0")/../../.."
D=bench/harbor/v1-gemini-pilot
RUNNER_CHECKOUT=/opt/bench/widal-code-gemini-pilot
WIDAL_CODE_COMMIT=c1d8589dc917e93294d9a1c24e5b39b52d48ba03
SETUPS=gp-baseline,gp-widal,gp-out4k,gp-compact,gp-out4k-compact
TASKS_SUM=9caa97fbc7065d68
mkdir -p "$D/stages"
node bench/harbor-make-stage.mjs --name gemini-pilot-neon-medium --tasks "$D/tasks.json" --tasks-sum "$TASKS_SUM" \
  --setups "$SETUPS" --model gemini/gemini-4-neon-medium --provider google --agent antigravity --antigravity 1.5.20 \
  --cap 250 --google-cap 250 --concurrency 4 --block-size 25 --base /opt/bench/gemini-pilot \
  --command /opt/bench/with-google.sh,/opt/bench/harbor.sh --widal-code-commit "$WIDAL_CODE_COMMIT" \
  --setups-file "$D/setups.json" --setups-at "$RUNNER_CHECKOUT/$D/setups.json" --out "$D/stages/gemini-pilot-neon-medium.json"
node bench/harbor-make-stage.mjs --name gemini-pilot-dry-run --tasks "$D/tasks.json" --tasks-sum "$TASKS_SUM" \
  --setups "$SETUPS" --model gemini/gemini-4-neon-medium --provider google --agent antigravity --antigravity 1.5.20 \
  --cap 1 --google-cap 1 --concurrency 4 --block-size 25 --base /opt/bench/gemini-pilot-dry-run \
  --command "$RUNNER_CHECKOUT/bench/with-made-up-key.sh,/opt/bench/harbor.sh" --widal-code-commit "$WIDAL_CODE_COMMIT" \
  --setups-file "$D/setups.json" --setups-at "$RUNNER_CHECKOUT/$D/setups.json" --dry-run --out "$D/dry-run.json"
