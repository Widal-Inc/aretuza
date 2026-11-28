#!/bin/bash
# Makes stage.json of the stage "haiku-tools" (bench/PREREGISTRATION.md, change 8) from committed files:
# the task list of version 1 without the tasks of left-out.json, in two setups with three runs each.
#
#   bench/harbor/v1-haiku-tools/make.sh
#
# bench/harbor-make-stage.mjs writes the stage file, and adds the copies of the two setups for run 2 and
# run 3 to setups.json when they are missing. Two fields are set after it, because it has no option for
# them: the path of the file of setups in the runner's checkout, and "runNumbersTogether", so that the six
# setups of a block run side by side and share the load of the machine.
set -eu
cd "$(dirname "$0")/../../.."
D=bench/harbor/v1-haiku-tools
node bench/harbor-make-stage.mjs --name haiku-tools --tasks bench/harbor/v1-tasks.json --exclude-from "$D/left-out.json" \
  --setups ht-base,ht-base-2,ht-base-3,ht-tools7,ht-tools7-2,ht-tools7-3 --reference ht-base \
  --model anthropic/claude-haiku-5-5 --provider api --cap 72 --seed 20261202 --concurrency 2 --block-size 25 \
  --task-sets-together --disk-cleanup 70 --base /opt/bench/haiku-tools \
  --command /opt/bench/with-key.sh,/opt/bench/harbor.sh --setups-file "$D/setups.json" --out "$D/stage.json"
node -e '
const fs = require("node:fs")
const file = process.argv[1]
const stage = JSON.parse(fs.readFileSync(file, "utf8"))
stage.setupsFile = "/opt/bench/widal-code-haiku-tools/bench/harbor/v1-haiku-tools/setups.json"
stage.runNumbersTogether = true
fs.writeFileSync(file, JSON.stringify(stage, null, 1) + "\n")
' "$D/stage.json"
