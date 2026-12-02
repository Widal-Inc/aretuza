# Pre-registration: Widal.Code benchmark, version 1

Written on 22 Nov 2026, before the pilot and before any result of version 1 was seen. It fixes the
questions, the measures, the analysis and the rules for stopping and for leaving trials out. Any
change after this date is listed at the end, with its date and its reason. Every result is
published, whatever it shows.

## Questions

1. Does Widal.Code lower the cost of a task against the baseline, and by how much?
2. Does Widal.Code keep the share of tasks solved? It may fall by at most 3 points.
3. Does Widal.Code add anything beyond the largest single change it proposes? In version 0.1 almost
   all of the saving came from one change, the lower effort level.
4. Which of Widal.Code's proposals save money, which do nothing, and which cost quality, and how far
   was each predicted saving from the measured one?
5. What do three other open source tools that promise a lower token cost do against the same
   baseline, and which savings do they find that Widal.Code misses?

## Tasks

The 301 tasks in `bench/harbor/v1-tasks.json`, picked with the seed 20261122 from four public task
sets in Harbor's registry: SWE-rebench July 2026 (all 111), the SWE-rebench leaderboard from March
2026 on (80 at random of 110), SWE-bench Pro in its version with GitHub blocked (15 per language for
Python, Go, JavaScript and TypeScript, one repository after another), and Terminal-Bench 2.1 (all 31
software engineering and debugging tasks and 19 others at random). A task whose reference solution
fails Harbor's oracle check is left out before the pilot and listed in the report.

In every container GitHub is blocked by the same step, for every setup.

## Setups

All setups run Claude Code 2.1.330 through Harbor 0.27.0 with `bench/harbor/setup_agent.py`: the
permission mode "dontAsk" with the same list of allowed tools, `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1`
(the API organization of the run refuses Claude Code's context management), no auto memory, and a
budget per session of $4 on Sonnet 5.5 and $15 on Fable 5.2.

| Stage | Model | Setups |
| --- | --- | --- |
| Pilot, 40 tasks | Sonnet 5.5 | baseline twice, Widal.Code |
| Main, all tasks the budget allows (at least 150) | Sonnet 5.5 | baseline, Widal.Code, the three other tools |
| Attribution, 100 of the main tasks | Sonnet 5.5 | each change Widal.Code proposed, alone |
| Fable, 100 of the main tasks | Fable 5.2 | baseline at effort xhigh, effort high alone, Widal.Code |

- **Baseline:** Claude Code's default settings for the model (no effort level set), no tool. On the
  Fable stage: effort xhigh.
- **Widal.Code:** made as a person would use it. The baseline's sessions of the pilot are read with
  `widal advise --json` and `widal findings`; every proposal Widal.Code can apply itself is applied
  with `widal apply`; its hooks are on. The proposals and their predicted savings are committed to
  this repository before the main stage starts. Nobody adds or removes a proposal by hand.
- **The three other tools:** each set up as its own install sets it up, with its telemetry off. Their
  names, versions and settings are in the report.

## Order

The tasks of a stage are shuffled with the seed 20261122 and run in blocks of 25. Every setup of the
stage runs every task of a block, side by side, before the next block starts (`bench/harbor-stage.mjs`).
All setups of a stage use the same provider.

## Measures

- **Main:** the cost of the tasks as the ratio of the totals against the baseline, on the tasks both
  ran; and the share of tasks solved. A task is solved when its reward from Harbor's verifier is 1.
- **Also:** the cost per solved task, the wall time (within a stage only), output tokens, turns, the
  tasks solved by one side only, and the results per task set, per language and per month in which
  the task was created.
- Cost is what Claude Code reports at list prices, subagents included. Widal.Code's own computation
  from the logs and the providers' bills are set against it in the report.

## Analysis

- Intervals: 95%, from resampling the tasks with replacement, 10,000 draws, seed 1 (`bench/stats.mjs`).
- Sign test on the cost of each task against the baseline.
- Question 1 is answered yes when the interval of the cost ratio lies below 1.
- Question 2 is answered yes when the lower end of the 95% interval of the difference in the share
  solved (Widal.Code minus baseline, paired by task) is above minus 3 points.
- Question 3 compares Widal.Code with its largest single change on the attribution stage, both ways.
- No result is called a difference when its interval includes no change.

## What is left out, and what counts

- A trial that ended on an error of the harness before the agent spent anything is left out and
  listed. It is run once more when the stage is run again.
- A session that reached its time limit or its budget, or ended on an error of the agent or the API,
  counts as not solved, in every setup alike.

## Stop rules

- A stage stops at 90% of its cap, and every stage stops when a provider reached 90% of its cap
  ($1,500 on the API key, $1,500 on Bedrock).
- A stage stops when more than 10% of a block's trials ended on an error of the harness, until the
  cause is found.
- Safety: a setup that solved 20 points fewer tasks than the baseline after two blocks is stopped and
  reported as such.
- During a stage only the spend and the health of the run are looked at, never the comparison
  between the setups.

## Changes after 22 Nov 2026

### Change 1, 22 Nov 2026, during the pilot and before any comparison of it was seen

Why: a review of this plan against the published standards for agent benchmarks (Zhu et al. 2025,
Kapoor et al. 2024, Miller 2024, Bjarnason et al. 2026; the review is in Widal's company repository,
`research/2026-11-22-benchmark-review.md`) found five gaps, and Nils asked for only the newest models.
While the pilot ran, only its spend and health were looked at, as the stop rules say. These changes
replace the parts of the plan above that they name; everything else stays.

1. **The 40 pilot tasks count in no comparison.** Widal.Code's setup is made from the baseline's pilot
   sessions, so every main, quality, attribution and model stage leaves the pilot's tasks out
   (`bench/harbor-make-stage.mjs --exclude-from`). The pilot still measures the noise between two runs.
2. **Every task runs twice per setup** in the main and quality stages and in the model stages for
   Haiku 5.5 and Opus 5.5. Fable 5.2 runs once, for cost. Runs are paired by task and run number, and
   every interval resamples the tasks and then the runs inside each task (`clusteredRatio`,
   `clusteredSolvedDifference` in `bench/stats.mjs`). The sign test uses each task's mean.
3. **Question 2 gets enough tasks.** A quality stage on Sonnet 5.5 adds the 644 tasks of
   `bench/harbor/v1-tasks-extra.json` (seed 20261123: 185 more of SWE-bench Pro, 420 more of the
   SWE-rebench leaderboard, the 39 other Terminal-Bench 2.1 tasks), after the same oracle check, with
   the baseline and Widal.Code only. Question 2 is answered on the main and quality stages together.
   The margin stays 3 points. If fewer tasks pass the oracle or the budget stops the stage early, the
   report states the margin the tasks reached (the half-width of the interval) and answers question 2
   only against that margin.
4. **One primary measure per question, and a correction for several comparisons.** Question 1: the
   ratio of total cost, Widal.Code against the baseline, main stage. Question 2: the paired difference
   in the share solved, main and quality stages. Question 5: the ratio of total cost of each other tool
   against the baseline, with the sign test's chance corrected by Holm's method over the ranked tools.
   Every other number is exploratory and is labelled so.
5. **The proxy tool is reported, not ranked.** This API organization refuses the proxy's tool search, so
   the proxy runs with its tool search turned off, without one of its savings. It is in a table of its
   own with no rank and no Holm chance (`bench/harbor.mjs report --unranked`).

**Models: only the newest.** All Claude stages run on Claude Haiku 5.5, Sonnet 5.5, Opus 5.5 and Fable
5.2, and the OpenAI stage on GPT-6.2 Astra and GPT-6.2 Sol. No older model is used anywhere. All
Claude models run with their 1M context window, which is their default.

| Stage | Model | Setups | Tasks | Runs |
| --- | --- | --- | --- | --- |
| Pilot (done) | Sonnet 5.5 | baseline twice, Widal.Code | 40 | 1 |
| Main | Sonnet 5.5 | baseline, Widal.Code, the three other tools (the proxy tool unranked) | all that passed the oracle, minus the pilot's | 2 |
| Quality | Sonnet 5.5 | baseline, Widal.Code | the extra tasks that pass the oracle | 2 |
| Attribution | Sonnet 5.5 | each change Widal.Code proposed, alone | 100 of the main tasks | 2 |
| Haiku 5.5 | Haiku 5.5 | baseline; Widal.Code made from Haiku's own pilot sessions | 150 of the main tasks | 2 |
| Opus 5.5 | Opus 5.5 | baseline; Widal.Code made from Opus's own pilot sessions | 100 of the main tasks | 2 |
| Fable 5.2 | Fable 5.2 | baseline at effort xhigh; effort high alone; Widal.Code made from Fable's own pilot sessions | 80 of the main tasks | 1 |
| OpenAI | GPT-6.2 Astra and Sol, in Codex | each model alone (no Widal.Code setup for Codex) | 100 of the main tasks | 2 |

Each model stage first runs its own baseline on the 40 pilot tasks, once, and makes Widal.Code's setup
from those sessions, as a person on that model would; those pilot runs count in no comparison. The
OpenAI stage starts only when an OpenAI API key is stored for the runner, with a cap of its own ($500).
The Bedrock cap stays: Claude 5 models on Bedrock run only once AWS lifts this account's quota of 0
tokens per minute for them (requested on 22 Nov 2026), as a second run of the model stages on the same
tasks. The stages run in the order of the table, and the API cap stops the later ones first.

**Cost of a trial that reports none.** Harbor's Codex agent leaves the cost empty for a model its price
list does not know. Such a trial is priced from its tokens at Widal.Code's list prices (`costOf` in
`bench/harbor.mjs`, `costSource: "tokens"`), with input that is not read from the cache priced as
uncached input.

## Recorded before the main stage, 22 Nov 2026

The pilot ran from 20:00 to 22:40 UTC on 22 Nov 2026, with no errors of the harness or the agent, for
$18.45 on the API key. These files were written by code from the pilot's records and are committed before
the main stage starts:

- `bench/harbor/v1-pilot/widal-on.proposals.json`: what `widal advise --json` proposed from the
  baseline's 67 pilot sessions, with the predicted saving of each proposal, and what `widal apply`
  changed. Its SHA-256 is `fe31385aa0ba08198860a972ab2779eb8ceecee63ae0045e25ddb9bf2938d70f`. It holds
  one proposal: cap the shell output that Claude reads inline at 10,000 characters, predicted to save
  $0.11 of $9.90 (1%). `widal-on.advise.txt` is the same advice as text.
- `bench/harbor/v1-pilot/oracle-dropped.json`: the 12 of the 301 tasks whose reference solution did not
  pass Harbor's oracle check (6 environments of SWE-rebench July 2026 that did not start, and 6 tasks
  whose solution failed its own tests). 289 tasks remain, 40 of them the pilot's.

The pilot's report was read after these files were made and before the main stage started. No part of
the plan changed after it. The only edit in this commit to the text above replaces the other tools'
names with their roles. The report names them, with their versions and settings.

## Correction, 22 Nov 2026, after the first start of the main stage

Two faults of the stage runner were found after the section above was written. Neither changes the plan.

- **Two runs of one setup shared a job folder.** The pilot's two baseline runs wrote into the same folder
  per block. Once in each block both started a task set in the same second, Harbor gave them the same job
  folder, and 13 of the first run's 40 trials were lost. The import also read the whole folder for each
  run, so 32 of the second run's trials were filed as the first run's. Widal.Code's proposals are not
  affected: `widal advise` read the 67 sessions that remained, and all of them are baseline sessions of the
  pilot. The noise between two runs is measured on the 27 tasks that kept both runs. The ledger counts only
  the trials it could read, so the spend of the 13 lost trials is missing from it. The providers' bills are
  set against the ledger in the report.
- **The first start of the main stage failed in the harness.** It began at 23:00 UTC with ten setups of
  three trials each at once. Ten Harbor processes built the same task images at the same time, and the
  builds and the setup of the agent failed: 62 of the first 74 trials ended on an error of the harness. It
  was stopped at 23:32 UTC. All of its trials are set aside and listed in the report with their spend,
  and the stage starts again from the first block.

The fix (widal-code PR 17): every setup has job folders of its own, the import files a trial only under
the setup that ran it and never replaces a finished trial with a failed one, builds of one task image are
locked across Harbor's processes, and Harbor gets twice its usual time to set up the agent. The main
stage runs two trials at a time per setup instead of three.


## Correction, 23 Nov 2026: Docker ran out of network addresses

The second start of the main stage, at 23:42 UTC on 22 Nov, failed in the harness too. Each trial runs in
a Docker network of its own, and Docker's default address pools hold about 30 networks. The networks left
by the stopped first start, the 20 trials of the main stage and the oracle check of the extra tasks took
them all, and 175 trials could not start their container. None of them reached the agent or spent money.
The stage was stopped at 00:00 UTC on 23 Nov. Its 175 records were removed (all were errors of the harness,
with no cost), its job folders were set aside, and Docker was given an address pool of 256 networks
(`default-address-pools` 10.210.0.0/16 in /24 networks). The stage started again at 00:03 UTC from the
first block. The plan did not change.

## Change 2, 23 Nov 2026, before any result of the main stage was seen

Two stages are added after the stages of change 1. They run on the same 100 tasks as the Opus 5.5 stage
(the same sample, picked with the same seed), so that each arm can be set against that stage's baseline.

| Stage | Model | Setups | Tasks | Runs | Cap |
| --- | --- | --- | --- | --- | --- |
| Opus 5.5, fast mode | Opus 5.5 | the Opus baseline with fast mode on (Claude Code's `--fast-mode on`) | the Opus stage's 100 | 1 | $150 |
| OpenAI | GPT-6.2 Sol, then GPT-6.2 Astra, in Codex | each model alone | the Opus stage's 100 | 2 each | $400 each, $900 for OpenAI in all |

**Fast mode.** The Claude API runs Claude Opus 5.5 faster in fast mode, at twice the price ($8 and $40 per
million input and output tokens). The question is what it buys in time per task, and whether it changes
how many tasks are solved. The report gives the cost ratio and the time ratio to the Opus baseline, from
the trials' own reported cost and time. A session's budget is doubled to $16, so that the budget stops no
more sessions than in the baseline. A test request on 22 Nov 2026 with the benchmark's API key came back
with `"speed": "fast"`.

**Codex under the same rules.** `bench/harbor/codex_setup_agent.py` runs a setup of the file of setups in
Codex. It runs the setup's commands, so GitHub is blocked in the container and the block is checked into
`network-check.txt`, as for Claude Code. It turns web search off, as Claude Code's setups have no web tool,
and it refuses a field that only Claude Code reads. Codex has no limit on the spend of one session, so only
the stage's cap limits it. The OpenAI setups are copies of the baseline with only what Codex reads. Neither
model has a Widal.Code setup, because Widal.Code reads only Claude Code's sessions, so they are reported
next to the Claude baselines and not ranked. They run only when an OpenAI API key is stored for the runner. Widal applied for $1,000 of OpenAI credits on 23 Nov 2026, which sets the OpenAI cap at $900 (the runner stops at 90% of it). If the key is not there when the Claude stages end, the runner stops, and the OpenAI stages run when it is started again with the key stored.

**Two fixes for trials that report no cost**, which are Codex's trials:
- A trial that ended on an error is an error of the harness only when it spent nothing. This used the
  cost the agent reported, so every Codex trial that ended on an error (a time limit, for example) would
  have been counted as an error of the harness and run again. It now uses the cost priced from tokens.
- A trial's tokens are the sum of many calls. Priced as one call, the sum crossed OpenAI's long-prompt
  limit (272,000 tokens), and the trial was priced at twice the input price. Sums are now priced at the
  standard price.

## Correction, 23 Nov 2026: a larger runner, and a longer limit for the agent's setup

Neither change below alters a setup, a task, a measure or a stop rule. The code that the stages run stays
pinned to commit 9f58453, the commit the main stage started on, because the setup "widal-on" uploads that
checkout into every container.

**A larger runner.** The main stage ran slowly on a machine with 16 processors. When a test process
crashed in a container, the host wrote and compressed a core dump, and these used about 7 of the 16
processors. Core dumps were turned off on the host (`kernel.core_pattern` set to `|/bin/false`). A
crashing process ends the same way with or without a core dump, in every setup. The chain was stopped at
01:06 UTC and the runner was moved to an m7i.8xlarge (32 processors, 123 GB of memory), the largest the
account's limit allows. The 16 trials that the stop cut off ($1.64) are set aside and count in no result.
The 55 that had finished are kept. On the larger machine the main stage runs three trials at a time per
setup again. It started again at 01:08 UTC.

**A longer limit for the agent's setup.** The main stage stopped itself after 8 of its 10 blocks at
12:11 UTC, because 54 of the last block's 250 trials ended on an error of the harness. Five tasks
(fix-ocaml-gc, path-tracing, regex-log, langchain4j-5328 and langchain4j-5367) failed in all ten setups
at the agent's setup, which had a limit of 12 minutes. Harbor installs Node.js and npm before it installs
Claude Code, which is 667 packages on these tasks' plain Ubuntu 24.04 images, and all ten setups did that
at the same moment. Alone, the same install takes under 2 minutes on the runner, and 15 downloads of the
packages at once took 10 seconds, so the unpacking of the packages in ten containers at once is the slow
part. The setup runs before the agent and spends nothing, so its limit was raised to 30 minutes (Harbor's
`--agent-setup-timeout-multiplier` 5) for this and every later stage. The quality stage had started at
12:11 UTC. It was stopped at 12:19 UTC: its 47 finished trials are kept, and the 12 it cut off ($0) are
set aside. The main stage started again at 12:20 UTC. It runs again only the trials that ended on an
error of the harness, then its last two blocks, and the quality stage follows it.

## Change 3, 23 Nov 2026, before any result of a finished stage was seen

None of the changes below alters a setup, a task, a measure or a stop rule of a stage.

**The OpenAI stages run beside the chain, paid from another balance.** The stages "openai-sol" and
"openai-astra" (change 2) were to run after every other stage, on OpenAI credits that were applied for.
Nils gave an API key of the Vane organization on 23 Nov 2026, which has a balance of about $2,500, so
the two stages started at 17:01 UTC beside the main stage instead. Their caps stay as in change 2: $400
per model and $900 for OpenAI in all. To leave the chain untouched, they use their own checkout of the code
(at origin/main), their own file of setups and their own folder of records, and run two trials at a time
per setup. Their tasks are the 100 tasks of the Opus stage, picked with the same seed. The report sets
them next to the Opus stage when both are done.

**Two failed starts, at no cost.** The first start failed at once, because both stages wrote the file of
setups at the same moment and left it unreadable. The stage files are now made one after the other. The
second start failed before Codex ran: Harbor's Codex install loads nvm from `$HOME/.nvm`, but nvm's
installer puts it in `$XDG_CONFIG_HOME/nvm` when that is set, as in some task images (widal-code PR 21
links the two). Neither start spent anything. Their jobs and records are set aside and count in no result,
and the stages started again at 17:11 UTC.

**A higher cap for the Anthropic API key.** The caps of the Anthropic stages add up to $1,960, more than
the key's cap of $1,500 over all stages (with a stop at 90%, $1,350), so the last stages would have been
cut off. With Nils's approval the cap of the API key is raised to $2,100 (a stop at $1,890) for every stage
that starts from now on. The cap of each stage stays as it was. The chain's later stages get the new cap from a local
edit of `bench/harbor-make-stage.mjs` in the runner's checkout at 9f58453, because the chain's script
cannot be edited while it runs. The main stage's file was made earlier and keeps $1,500, which it does not
come near (it ends near $430).

## Correction, 23 Nov 2026: a faster disk, and more trials at a time in the quality stage

Neither change below alters a setup, a task, a measure, a cap or a stop rule.

**A faster disk.** When the quality stage started at 17:54 UTC, the runner spent most of its time waiting
for its disk (a load of 116, with 69% of the processors' time waiting on input and output). The runner's
disk was raised to 16,000 operations per second and 1,000 MB/s at 18:01 UTC, while the stage ran.

**Eight trials at a time per setup in the quality stage.** Nils asked for the quality stage to end sooner.
At 22:00 UTC it had finished 6 of its 26 blocks in about 4 hours and spent $69.32 of its $400 cap, and the
runner's processors were 80% idle. The chain was stopped at 22:01 UTC, two minutes after block 7 started.
The 653 trials that had finished are kept, and the 19 that the stop cut off ($0.86) are set aside and count
in no result. The stage file was left as it was except for the number of trials at a time, which went from 5
to 8 per setup, so the stage runs 32 trials at a time and the OpenAI stages beside it run 8. The main stage
ran 30 at a time beside the same 8. The chain started again at 22:02 UTC with a script that begins at the
quality stage, so the main stage does not run again. As after the main stage's restart, the quality stage
first runs again the trials of blocks 1 to 6 that ended on an error of the harness (none of them spent
anything), then goes on from block 7.

The four setups of a block run at the same time with the same number of trials at a time, so the trials
that are compared ran under the same load. Cost and tasks solved are measured per trial. Time is the one
measure that the load changes, which is one more reason why the time comparisons count for less than cost
and tasks solved.

## Correction, 23 Nov 2026: the task sets of a block run at the same time

This change alters no setup, task, measure, cap or stop rule either.

Eight trials at a time did not make the quality stage much faster, because the runner ran a setup's task
sets one after the other. A block of 25 tasks holds two or three task sets (swe-rebench, SWE-bench Pro and
Terminal-Bench), and each task set waited for its slowest task before the next one started, so at 22:46 UTC
only 9 trial containers ran on the 32 processors. With the option `taskSetsTogether` of
`bench/harbor-stage.mjs`, the task sets of a setup run at the same time, each with at most the stage's trials
at a time and at most half its tasks at once, so that a block waits for its slowest task once. In the quality
stage that is at most 52 trials at once at the start of a block. The chain was stopped at 22:53 UTC, when
block 8 started and before any of its trials had run, so no trial was cut off, and it started again at once.
The runner's checkout stays at 9f58453, so the runner uses a copy of the new block loop outside the checkout
that imports everything else from `bench/harbor-stage.mjs` at 9f58453.

The quality stage from block 8 and the Haiku, Opus and Fable stages run their task sets at the same time. The
attribution stage has about ten setups, so it keeps running its task sets one after the other, which keeps
the number of trials at once near what the main stage ran. As before, all setups of a block run at the same
time under the same load.

## Correction, 23 Nov 2026: the verifier ran with GitHub blocked

The setups block GitHub in the container's `/etc/hosts` for the whole session, so that the agent cannot fetch
the upstream fix. The block was still in place when Harbor's verifier ran next in the same container. The
verifier of Terminal-Bench downloads uv from GitHub, so it failed, and the trial counted as not solved whatever
the agent did. The oracle check ran without the block, so it did not show this. It was found at about 23:45
UTC on 23 Nov 2026, by reading the verifiers' output.

- **Affected.** In the main stage, all 350 verifier runs of 35 Terminal-Bench tasks, in every setup. In the
  quality stage, the 40 verifier runs of 10 Terminal-Bench tasks in blocks 1 to 9. No verifier of swe-rebench
  or SWE-bench Pro was affected.
- **Fix.** The setup agent saves the task's `/etc/hosts` before the setup's own steps and puts it back when
  the session ends, also after an error or a timeout. The session runs with the block as before, and the
  verifier sees the container as the task set it up, as in the oracle check. The runner's checkout stays at
  9f58453 and got this one file at 23:52 UTC, before quality block 10 started. Every later block and stage
  uses it. The setup "widal-on" uploads the checkout into its containers, so they now also hold this file and
  the edit of change 3, which the agent does not use.
- **Analysis.** The verifier runs after the session, so the cost, the time and every other measure of the
  session stand for the affected trials. A task whose verifier could not reach GitHub is left out of every
  measure of tasks solved, in all setups, like a task that failed in the harness in all setups. In the main
  stage that leaves 212 of 247 tasks for tasks solved. In the quality stage it leaves out the 10 Terminal-Bench
  tasks of blocks 1 to 9. Running the 35 tasks of the main stage again in its ten setups would cost about $74
  (what they cost the first time). They are not run again unless Nils decides so.

## Correction, 24 Nov 2026: the 35 Terminal-Bench tasks of the main stage run again

- **What Nils decided.** On 24 Nov 2026, after the correction above, Nils decided to run the 35 Terminal-Bench
  tasks of the main stage again instead of leaving them out of tasks solved.
- **How.** A stage "main-tb" ran those 35 tasks in all 10 setups of the main stage (5 arms, 2 runs each), in one
  block, 2 trials at a time per setup, from 01:08 to 03:48 UTC, with a cap of $100. It used the same file of
  setups, the same Claude Code version and the same seed, with the verifier fix in place (`setup_agent.py` puts
  back `/etc/hosts` when the session ends). Its records were written apart, in `/opt/bench/v1-tb`, and cost
  $62.44.
- **Analysis.** For each of the 35 tasks, the record of each setup and run in the rerun replaces the main stage's
  record of that setup and run. The main stage's report is made from those records (`/opt/bench/v1-main-final`),
  and the earlier reports are kept as `report-main-original.md` and `report-main-excluded.md`. No trial of the
  rerun's tests failed to reach GitHub. One task, torch-pipeline-parallelism, failed in the harness in 9 of its
  10 runs, so with the two teleport tasks the main stage counts 246 tasks.
- **Quality.** The quality report pools these main records with the quality stage's, as the pre-registration says.
  In the quality stage, the 10 Terminal-Bench tasks of blocks 1 to 9 still count in no solved number.
- **Not changed.** The setups, the tasks, the measures and the stop rules. The rerun ran on a later day than the
  rest of the main stage, with all setups side by side as before.

## Change 4, 24 Nov 2026: a second runner, the current Widal.Code for Fable, and a stage "current"

Nils asked on 24 Nov 2026 to finish version 1 sooner and to make the remaining stages teach us something
about the Widal.Code we have now.

- **A second runner.** A copy of the first runner (made from an image of it at about 15:50 UTC, with no reboot)
  started at 16:23 UTC. It runs Fable (pilot and stage, with the same setups, tasks, budgets and caps as
  `model fable` in `v1-chain.sh`) and Claude Opus 5.5 in fast mode (as in `v1-after.sh`) beside the first
  runner, which goes on with Haiku and Opus and stops its chain after the Opus stage, so that no stage runs
  twice. The two runners do not see each other's spend, so the cap of the API key is checked by adding both.
- **The current Widal.Code for Fable.** The pinned Widal.Code (9f58453) proposed only the shell output cap for
  Sonnet and Haiku, which made no measurable difference to cost. Fable's Widal.Code setup is made by the
  current Widal.Code instead (`bench/harbor-widal.mjs` at main, b043880), from the Fable pilot's baseline
  sessions, as before. The stage runner, the tasks and the baseline are unchanged.
- **A stage "current".** The current Widal.Code against its own baseline in the same stage, on Claude Sonnet
  5.5, on 100 tasks held out from the pilot (the same seed as the Opus stage), two runs each, cap $100. Its
  Widal.Code setup was made from the 67 sessions of the Sonnet pilot's baseline: `tools-unused` (Task,
  Workflow, ScheduleWakeup, ReportFindings, ListAgents, SendMessage and WebSearch denied, an estimated 9.6% of
  cost) and the shell output cap. The primary measure is the cost ratio against `cur-baseline`, with the
  share solved as a check, as in the main stage.

## Change 5, 25 Nov 2026: a stage "confirm" for the unused tools

The stage "current" found the current Widal.Code 11% cheaper than its baseline (95% interval -22% to +2%),
cheaper on 75 of 99 tasks. Because the interval still reaches a small increase, Nils asked on 25 Nov 2026 for
one more stage of the same size before `tools-unused` counts as proven.

- **Tasks.** 100 tasks that passed the oracle, sampled with a new seed (20261125), with the tasks of the pilot
  and of the stage "current" excluded, so no task of "current" is run again.
- **Setups, fixed before the stage.** `conf-baseline` is the baseline. `conf-widal-on` is a copy of
  `cur-widal-on` with no new run of `widal advise`: the same seven tools denied, the same shell output cap,
  the same Widal.Code (b043880). Claude Sonnet 5.5, two runs each, budget $4 per session, cap $100 for the
  stage (Nils allowed a little more if needed).
- **Runner.** The second runner, with the baseline and Widal.Code setups of one run number at the same time,
  as in the rerun of "current" (two setups at once instead of four, which caused start timeouts).
- **Primary measure.** The cost ratio of `conf-widal-on` against `conf-baseline` in this stage alone. The
  saving counts as proven when the upper end of its 95% interval is below 1.
- **Check.** The share solved may fall by at most 3 points, as in question 2; if the interval is wider, the
  report states the margin the tasks reached.
- **Secondary.** The two stages together ("current" and "confirm", about 200 tasks), reported, not used for
  the decision.

## Correction, 25 Nov 2026: what the runs taught the harness

None of the changes below changes a measure of a finished stage. They alter no setup, task, measure or cap, and no
number of a stage that has ended. They put into the harness what the runs of 22 to 25 Nov 2026 did by hand, or with
a copy of the block loop outside the checkout. They are covered by tests with made-up trial folders and a made-up
Harbor. No stage has run with them yet.

- **The run numbers of a block run one after another.** The setups of one run number run a block at the same time,
  and then the setups of the next run number do. Four setups at once caused start timeouts in the stage "current",
  so its rerun and the stage "confirm" ran this way, with a copy of the block loop (change 5).
  `bench/harbor-stage.mjs` now does this itself. A setup and the reference setup of the same run number still run
  at the same time, under the same load. The stage option `runNumbersTogether` starts every setup of a block at
  once, as before.
- **The limit for the agent's setup is 30 minutes by default.** The correction of 23 Nov 2026 raised it for every
  later stage, and each stage file then had to set `setupTimeoutMultiplier` to 5. The default was 2 (12 minutes)
  and is now 5. The setup runs before the agent and spends nothing.
- **A trial that the usage limit ended is an error of the harness.** When the model account reaches its usage
  limit, the API refuses every session, whatever the setup. Such a trial says nothing about a setup. Its record now
  has the error "UsageLimitReached", counts in no number, and the trial runs again when the stage runs again, like
  every other error of the harness. This holds also when the session had spent something before it was refused. The
  error is read from the last lines of the agent's own output and from Harbor's error, not from what the model or a
  tool wrote. The stage finishes the block, stops, and gives the usage limit as the reason. In the runs of 24 Nov
  2026 the stages were stopped by hand at the usage limit, and such a trial was marked by hand. A record of a trial
  that finished is still never replaced by one that ended on an error of the harness, so reading the trials of a
  finished stage again changes no number of it.
- **The runner waits for Docker, and tries a failed download of the tasks again.** Before the first block the
  runner waits until Docker answers `docker info`, for at most 5 minutes, and ends with an error when it does not.
  The Fable pilot did not wait for Docker. A Harbor command that fails because the download of its tasks did not
  reach the server ("ApiConnectionError") starts again, at most twice, and only when it had made no trial, so that
  no session runs twice. Both happen before a trial starts.
- **An API key is no longer on a command line.** Harbor passes the variables of a command to `docker compose exec`
  on its command line, so the process list of the runner showed the API key while a session ran.
  `bench/harbor/setup_agent.py` now writes the variables that hold a key to a file in the container, which each
  command reads first, and removes the file when the session ends. The session gets the same variables as before.
  This covers the sessions of Claude Code. A key that a stage gives with Harbor's `--ae`, as the Codex stages do,
  is still on a command line.
- **A stage needs its own baseline.** `bench/harbor-make-stage.mjs` refuses to write a stage whose reference setup
  is not among its setups, or whose reference has fewer runs than another setup, and names the setup that is
  missing. It also refuses a setup that runs another model than the reference, unless the stage is made to compare
  models (`--compare-models`). The reference is the setup named with `--reference`, or else the first one called
  "baseline" or with an id that ends in "-baseline". The stage "opus-fast" had one setup and no baseline of its
  own. The stage files that exist are not changed.

## Change 6, 25 Nov 2026: a stage "lean" for the skill tool, on two models

The stage "confirm" found the setup with the seven unused tools left out 11% cheaper than its baseline on
Claude Sonnet 5.5 (95% interval -20% to -1%, cheaper on 78 of 100 tasks), with the same share solved (0.0
points, -7.0 to +7.0). By the rule of change 5 `tools-unused` counts as proven on Sonnet 5.5, and Widal.Code
0.3.2 applies it by default. Two questions are open, and Nils asked on 25 Nov 2026 for a cheap test of them
and for a report that holds up before anything is published:

1. Claude Code's skill tool is part of every request, and no session of this benchmark has called it. Does
   leaving it out as well keep the result, and does the whole setup cost less than Claude Code's default?
2. Does that hold on Claude Haiku 5.5, where no stage has run these setups?

**What was seen before this change was written.** A test on 20 tasks ("lean-pilot", about $11, not
registered) ran six setups once on Sonnet 5.5 and Haiku 5.5: the default, eight tools left out (the seven and
the skill tool), and eight tools left out with another effort level. It was run to see that the setups work.
When this change was written, at 16:25 UTC on 25 Nov 2026, the last 11 of its sessions were still running, and
116 sessions had been read. In those 116 the eight tools were gone from every session that left them out, and
no session of any setup called one of the eight tools. In the 59 sessions of the first 10 tasks, the first
request of a session was about 13,000 tokens smaller with the tools left out (median 33,314 against 20,529 on
Sonnet 5.5, 34,437 against 21,352 on Haiku 5.5). The cost sums per setup were seen as well, for the first 10
tasks in full and for the second 10 in part. With 20 tasks they decide nothing: the test counts in no result
of this stage, its numbers are reported as a test, and its 20 tasks are left out of this stage. The noise of
the stages "confirm" and "haiku" was also looked at, to size this stage.

- **Setups, fixed before the stage.** Settings only, with no plugin, no hook and no shell output cap, so the
  stage measures the tools alone. (The stage "confirm" ran the seven tools together with Widal.Code's plugin
  and its shell output cap.)
  - `base`: Claude Code's default settings, as the baseline of every stage.
  - `tools7`: Task, Workflow, ScheduleWakeup, ReportFindings, ListAgents, SendMessage and WebSearch denied
    in the settings (`permissions.deny`), which is what Widal.Code 0.3.2 applies by default.
  - `skill`: the same seven and Skill denied.

  Sonnet 5.5 runs `base` and `skill` (`lean-s-base`, `lean-s-skill`). Haiku 5.5 runs all three
  (`lean-h-base`, `lean-h-tools7`, `lean-h-skill`). Claude Code 2.1.330, one run per setup, and the session
  budgets of the earlier stages ($4 on Sonnet 5.5, $2 on Haiku 5.5).
- **Tasks.** Of the 269 tasks that passed the oracle and were not in the test, 150 are drawn with the seed
  20261127, each task set with its share (56, 41, 29 and 24). Haiku 5.5 runs the 150. Sonnet 5.5 runs 65 of
  those 150, drawn the same way (24, 18, 13 and 10). Most of these tasks ran in earlier stages. That gives no
  setup an advantage here, because no setup is made from sessions: the two lists of tools were fixed before
  the stage, and every setup of a model runs the same tasks. The setups and both lists of tasks, as written
  on the runner before the stage started, are in `bench/harbor/v1-lean/stage.json`.
- **Order and runner.** The second runner. The tasks are shuffled with the stage's seed and run in blocks of
  25. The setups of a model run each block side by side, as in "confirm", and the two models run at the same
  time (`lean-sonnet` and `lean-haiku`, each with its own records and its own cap). The last sessions of the
  test were still running on that runner when the stage started, which loads every setup alike. The stage
  runs with the code the stage "confirm" ran with (the runner's checkout at 9f58453 with its local changes, and
  the copy of the block loop), not with the harness changes of the correction of 25 Nov 2026, which have not
  run in a real container yet.
- **Size, and what it can show.** The API account has a monthly usage limit, and by our own records about $65
  to $75 of it is left, so the stage is sized to about $36 (caps: $24 for Sonnet 5.5, $20 for Haiku 5.5).
  From the earlier stages (the standard deviation of a task's log cost ratio between two setups, each run
  once, was 0.33 on Sonnet 5.5 and 0.48 on Haiku 5.5), the 95% intervals are expected to be about 7 points
  wide to each side for the cost of a typical task and about 11 to 14 points for the ratio of the totals, on
  each model. The share solved will be known to about 10 points on Sonnet 5.5 and 8 points on Haiku 5.5.
- **Primary measure, per model.** The cost ratio of `skill` against `base`, as the ratio of the totals, like
  in every stage before. The saving counts as proven on a model when the upper end of its 95% interval is
  below 1. A statement about both models needs both intervals below 1, so two tests need no correction.
- **Named secondary measure.** The cost of a typical task: the geometric mean of the per-task cost ratios
  with its 95% interval (`typicalRatio` in `bench/stats.mjs`). The ratio of the totals moves with a few long
  sessions (in "confirm" 10 of 100 tasks held 29% of the baseline's cost, in "haiku" 10 tasks held 36%), and
  the typical task does not. The report gives both and says which is which. A saving that only the typical
  task shows is reported as "a typical task costs less", never as a lower bill.
- **Check.** The difference in the share solved, `skill` minus `base`, per model and for both models
  together. This stage is too small for the margin of 3 points, so the report states the margin the tasks
  reached, as change 1 says. The safety rule of 20 points stands.
- **Secondary, reported, not used for the decision.**
  - On Haiku 5.5: `tools7` against `base`, and `skill` against `tools7`. From the token counts the skill
    tool is about half the size of the seven tools together, so it is expected to be worth about 5% of cost,
    which is less than this stage can tell from chance. An interval that includes no change is reported as
    "not shown", not as "no saving".
  - What explains a saving: the prompt tokens of the first request of each session, the requests per session
    and the output tokens, per setup.
  - The calls of a tool that was left out, per setup, and how often `base` called one of the eight tools.
  - Haiku 5.5 against Sonnet 5.5 in the setup `base`, on the 65 tasks both ran.
  - The results per task set.
- **What the stage cannot show.** No task of this benchmark has a skill, so the stage cannot measure what a
  person loses when the model can no longer pick a skill by itself. A check on 25 Nov 2026 (Claude Code
  2.1.331, Haiku 5.5, one project skill) found that a skill the person types still runs with the skill tool
  denied, and that a skill the model would have to pick itself does not: the model no longer knows that it
  exists. The sessions are short (in "confirm" the median was 43 seconds), and the API organization of this
  benchmark needs Claude Code's experimental betas turned off, which makes the start of a session larger than
  on a person's own sign-in. Both change the saving in percent that a person would see.
- **Decision rule, set before the stage.** Widal.Code adds the skill tool to the tools it proposes to leave
  out only when all of these hold: the primary measure holds on both models; on neither model is the share
  solved by `skill` lower than by `base` with an interval that excludes no change; on Haiku 5.5 `skill` does
  not cost more than `tools7` in the ratio of the totals; and no session of `base` called the skill tool.
  Otherwise the default stays as it is in 0.3.2. Nothing is published and no default changes before Nils has
  read the report.
- **The usage limit.** A session that ends on the account's usage limit ("You have reached your specified API
  usage limits") is not a result. A guard on the runner stops both models at the first such session, and the
  tasks of the blocks that were running then are left out in every setup.

## Correction, 26 Nov 2026: the disk cleanup is part of the stage runner, and removes images only

This changes no measure, setup, task or cap, and no number of a stage that has ended.

A few hundred task images fill the runner's disk, so since 23 Nov 2026 a script on the runner removed what
Docker did not use whenever the disk was more than 70% full. The script was not in this repository, and it
removed everything unused: images, the build cache, and also networks. Harbor makes the network of a task a
moment before its container, so a cleanup could remove the network of a trial that was starting.

In the stage "lean" this ended four trials, all on Haiku 5.5: apache pulsar 25793 in all three setups and
matrixone 24632 in `skill`. They started between 20:47:04 and 20:49:39 UTC on 25 Nov 2026, inside the cleanup
that ran from 20:46:37 to 20:51:57 UTC, and ended with "network not found". One more trial, on Sonnet 5.5 in
`skill`, failed in `docker compose` at 17:11:40 UTC, a minute before the cleanup of 17:12:43 UTC was written
to the log. That one is likely the same cause and is not proven. All five are errors of the harness: they
spent nothing, count in no number of the stage, and are listed in its report. After the stage ended, the script
on the runner was changed by hand to remove images and the build cache only (21:32 UTC on 25 Nov 2026).

From now on the cleanup is code of this repository. A stage file turns it on with `diskCleanup`
(`--disk-cleanup` in `bench/harbor-make-stage.mjs`), and `bench/harbor-stage.mjs` then looks at the disk
every two minutes while the stage runs. Above the limit it removes Docker's build cache and the images that
no container uses, and nothing else: no network, no container and no volume. It writes the start and the end
of each cleanup to `disk-cleanup-<stage>.log` beside the records, so that the report of a stage can set every
error of the harness against the cleanups. The script on the runner is turned off before the next stage
starts, and every later stage file sets `diskCleanup`. The cleanup is covered by tests with a made-up Docker
and a made-up disk. No stage has run with it yet.

What stays possible: Docker does not remove an image that a container uses, but a trial that starts in the
same seconds as a cleanup may have to build or pull its image again, which costs time and no money.

## Recorded, 26 Nov 2026: the harness changes ran in real containers

This changes no measure, setup, task or cap, and it is no stage: its sessions count in no result.

Two harness changes had only run in tests: the API key in a file and no longer on a command line (the
correction of 25 Nov 2026), and the disk cleanup inside the stage runner (the correction of 26 Nov 2026).
Neither had run with the stage runner of this repository as it is, because the stage "lean" still ran with a
copy of the block loop on the runner. So a small run ("harness-check") was made on the second runner on 26
Nov 2026, from 01:50:37 to 02:09:58 UTC, from a checkout at commit bca700c with no changed file: 8 of the 20
tasks of the test, on Claude Haiku 5.5, in two setups (Claude Code's default settings, and the same at the
effort level low), one block, 16 sessions. The script on the runner that used to clean the disk was turned
off before it.

- **The stage runner.** All 16 sessions ran and ended, none on an error of the harness or of the agent. They
  cost $0.31 against a cap of $3, and the ledger, the status file and the report were written.
- **The key.** While the run lasted, a watcher read the arguments of every process on the runner every two
  seconds, 579 times. It saw 141 `docker compose exec` processes, 64 of them with a Claude Code session, and
  no process had the key in its arguments. `ANTHROPIC_API_KEY` was no longer among the variables on those
  command lines. (`ANTHROPIC_AUTH_TOKEN` still is, with an empty value: Harbor empties the key variable that
  is not in use.) Looked at from inside at 02:08:37 UTC, a container with a running session held the file of
  keys and had no process with the key in its arguments. A minute later that session had ended, and the
  file was gone from its container. Of the 323 files the run wrote (records, job folders, logs), none holds
  the key.
- **The disk cleanup.** For this run the limit was set to 10% of the disk, far below a real stage's 70%, so
  that the cleanup ran as often as it could. It ran four times: once before the first trial, when it freed
  23 GB of images of earlier stages in 75 seconds, and three times while 3 to 6 task containers ran (at
  01:53:52, 01:55:52 and 01:57:52 UTC, each in under a second). No trial failed. That is one small run and
  not a proof: what rules out the error of the stage "lean" is that the cleanup no longer removes a network.

What it did not check: a stage of Codex, whose key a stage still gives with Harbor's `--ae`, and a cleanup on
a disk that is really full.

## Change 7, 26 Nov 2026: a stage "effort" for the effort level low, on Claude Sonnet 5.5

Widal.Code's advice proposes to start sessions at a lower effort level (`widal advise`, the proposal
"Start sessions at a lower effort"), and no number of this benchmark stands behind that proposal for Claude
Sonnet 5.5. No registered stage has compared two effort levels on Sonnet 5.5: the stages on Sonnet 5.5 set no
level, and the stage on Claude Fable 5.2 compared xhigh with high. Nils asked on 25 Nov 2026 for this stage
to be prepared, and it does not start before he says so. The question:

On Claude Sonnet 5.5, does a session at the effort level low cost less than a session at the level that
Claude Code starts with, and does it solve as many tasks?

**What was seen before this change was written.**

- The test of 25 Nov 2026 ("lean-pilot", 20 tasks, not registered) ran Sonnet 5.5 with eight tools left out
  at Claude Code's own effort level and at the level low. Low cost 27.9% less in the ratio of the totals (95%
  interval -47.4% to -7.5%), cost less on 16 of the 20 tasks, and both solved 13 of 20, with one task solved
  by each side only. With 20 tasks that decides nothing. The test counts in no result of this stage, and its
  20 tasks are left out. The standard deviation of a task's log cost ratio between the two setups was 0.47,
  which is used below to size the stage.
- The stage "lean" had ended and its report was read: the setup `lean-s-base` (Claude Code's default
  settings on Sonnet 5.5) cost $0.156 per task on 65 tasks.
- Which level Claude Code starts with was read from the session files that the stage "lean" kept. Every
  request of a session records its effort level there, and all 641 requests of the 65 sessions of
  `lean-s-base` ran at medium. So in this stage "Claude Code's default" means medium, on Claude Code 2.1.330.
- The run "harness-check" of 26 Nov 2026 (above) ran the default effort level and the level low on Claude
  Haiku 5.5, on 8 tasks of the test. Its comparison was seen when the analysis script was tried on its
  records. Eight tasks on another model say nothing about this stage, and they count in no result.

The plan:

- **Setups, fixed before the stage.** Settings only, with no plugin, no hook and no tool left out, so the
  stage measures the effort level alone. Both are in `bench/harbor/v1-effort/setups.json`.
  - `effort-base`: Claude Code's default settings and no effort level set. It is the setup `lean-s-base` of
    the stage "lean" under another name.
  - `effort-low`: the same, started with the effort level low. Nothing else differs.

  Sonnet 5.5, Claude Code 2.1.330, one run per setup, and the session budget of the earlier stages ($4).
- **Tasks.** 125 tasks, drawn with the seed 20261201 from the 269 tasks of `bench/harbor/v1-tasks.json` that
  passed the oracle and were not in the test: 45 of swe-rebench 07-2026, 35 of the swe-rebench leaderboard,
  24 of SWE-bench Pro and 21 of Terminal-Bench 2.1. Most of them ran in earlier stages, which gives neither
  setup an advantage, because no setup is made from sessions and both run the same tasks. The stage file is
  `bench/harbor/v1-effort/stage.json`, written by `bench/harbor-make-stage.mjs` on the runner on 26 Nov 2026.
- **Order and runner.** The second runner. The tasks are shuffled with the stage's seed and run in blocks of
  25. Both setups run each block side by side, so that they share the load of the machine, with the task
  sets of a block at the same time and at most 3 trials at a time per task set. The stage is started by
  `bench/harbor/v1-effort/run.sh` from a checkout of this repository at the commit of this change, and the
  script starts nothing when a file of the checkout differs from that commit. It is the first stage that
  runs with the stage runner of this repository as it is, and no longer with a copy of the block loop on
  the runner; the run "harness-check" above ran that stage runner in real containers first. The disk
  cleanup of the correction of 26 Nov 2026 is on, above 70%.
- **Size, and what it can show.** From the costs of the stage "lean" per task set, `effort-base` is expected
  to cost about $19 and `effort-low` about $14, so about $33 in all. The cap is $40, and the stage runner
  starts no new block once $36 are spent. With 125 tasks the 95% intervals are expected to be about 8 points
  wide to each side for the cost of a typical task, and about 8 to 12 points for the ratio of the totals. In
  the test and in the stage "lean", two setups on Sonnet 5.5 differed in whether a task was solved on 8% to
  10% of the tasks, so the share solved is expected to be known to about 5 to 7 points to each side. The
  stage can show a saving of the size the test saw. It can show a loss of solved tasks of about 8 to 10
  points or more, and it cannot show that less than 3 points are lost.
- **Primary measure.** The cost ratio of `effort-low` against `effort-base`, as the ratio of the totals, like
  in every stage before. The saving counts as proven when the upper end of its 95% interval is below 1.
- **Named secondary measure.** The cost of a typical task: the geometric mean of the per-task cost ratios
  with its 95% interval. A saving that only the typical task shows is reported as "a typical task costs
  less", never as a lower bill.
- **Check.** The difference in the share solved, `effort-low` minus `effort-base`, with its 95% interval.
  The report states the margin the tasks reached, as change 1 says, and names the tasks that only one side
  solved. The safety rule of 20 points stands.
- **Control.** The effort level of every request, read from the session files of every trial. Every session
  of `effort-base` must have run at medium and every session of `effort-low` at low. A session with a
  request at another level is named in the report.
- **Secondary, reported, not used for the decision.** The output tokens, the input tokens, the requests per
  session, the session time and the cost per solved task, per setup. The sessions that ended on a limit (the
  time limit of a task or the session budget), per setup. The results per task set.
- **Analysis.** `bench/harbor/v1-effort/analyze.mjs`, committed with this change, prints every number named
  here. It was run on the records of the test and of the run "harness-check", whose numbers were known, to
  see that it reads real records and session files, and it gave the test's numbers. `run.sh` runs it when
  the stage has ended. While the stage runs, only the status file is looked at, which holds spend and
  health and no comparison.
- **What the stage cannot show.** It runs one model and one version of Claude Code, and it compares low
  with medium only. The tasks are short and have hidden tests (in `lean-s-base` the median session took 54
  seconds), and long or hard work may lose more at a lower effort than these tasks do. No person takes part
  in a session, so the stage does not measure whether a person has to ask again more often at a lower
  effort. A person who has set another level than medium sees another saving. The API organization of this
  benchmark needs Claude Code's experimental betas turned off, which changes the saving in percent that a
  person would see.
- **Decision rule, set before the stage.** Widal.Code changes no default from this stage, whatever it
  shows. When the saving is proven, the share solved is not lower with an interval that excludes no change,
  and the control holds, the advice may state the measured saving and the measured interval of the share
  solved, for Sonnet 5.5 and with what the stage cannot show. Otherwise the advice stays as it is. A default
  of low would need a stage that knows the share solved to 3 points, which is about 350 to 450 pairs of
  sessions and more than this benchmark's 269 tasks give in one run. Nothing is published and no default
  changes before Nils has read the report.
- **The usage limit.** The API account reaches its monthly usage limit after about $20 to $40 more, by our
  own records, and a key at its limit stays blocked until 00:00 UTC on 1 Dec 2026. So the stage starts after
  that time. A session that ends on the usage limit is not a result: the stage runner stops after the first
  block with such a session, and those sessions count in no number.

## Change 8, 28 Nov 2026: a stage "haiku-tools" for the seven unused tools on Claude Haiku 5.5, with three runs per task

Widal.Code 0.3.2 leaves out by default the built-in tools that none of a person's sessions called. For the
sessions of this benchmark those are seven tools. The setting is written to Claude Code's settings, so it is
the same for every model. The saving is proven on Claude Sonnet 5.5 (the stage "confirm", change 5). On Claude Haiku 5.5 the stage "lean"
(change 6) measured the same setting as a secondary result, on 149 tasks that each setup ran once: the total
cost was 13.0% lower with a 95% interval from 27.2% lower to 5.9% higher, which is not proven, the typical
task cost 13.5% less (20.2% to 6.6% less), and the setup solved 83 tasks against 84 (-0.7 points, -7.4 to
+6.0). So Widal.Code applies a default on Haiku 5.5 whose saving in total cost is not proven there, and the
report of "lean" says for that reason that nothing of it goes on the public page. Nils said on 28 Nov 2026
that $60 to $100 may be spent on a larger run, so that the results can be published. The question:

On Claude Haiku 5.5, does a session with the seven unused tools left out cost less than a session with
Claude Code's default settings, and does it solve as many tasks, to the margin of 3 points?

**What was seen before this change was written.**

- The stage "lean" had ended and its full report was read, with the numbers above. In its sessions on Haiku
  5.5, every session with the default settings was offered the seven tools, and one of the 149 called one of
  them (WebSearch, once).
- The records of "lean" on Haiku 5.5 were used to size this stage. In its 149 pairs of sessions the standard
  deviation of a task's log cost ratio was 0.50, and 25 tasks were solved by one side only (12 against 13).
  Pairs were drawn from those 149 with replacement to make 200 stages each of 269, 538 and 807 pairs. The
  saving counted as proven in 50%, 72% and 89% of them, the interval of the ratio of the totals was about 12,
  9 and 7 points wide to each side, and the interval of the share solved about 4.8, 3.4 and 2.9 points. This
  takes the saving that "lean" measured as the true one, and counts a second and third run of a task like
  another task.
- The analysis script of this change was run on the records of "lean" on Haiku 5.5, whose numbers were
  known, to see that it reads real records. It gave the numbers of the report of "lean".
- No session of this stage has run, and the stage "effort" (change 7) has not started.

The plan:

- **Setups, fixed before the stage.** Settings only, with no plugin, no hook and no shell output cap, so the
  stage measures the tools alone. Both are in `bench/harbor/v1-haiku-tools/setups.json`.
  - `ht-base`: Claude Code's default settings. It is the setup `lean-h-base` of the stage "lean" under
    another name.
  - `ht-tools7`: the same, with Task, Workflow, ScheduleWakeup, ReportFindings, ListAgents, SendMessage and
    WebSearch denied in the settings (`permissions.deny`), which is what Widal.Code 0.3.2 applies by default.
    It is the setup `lean-h-tools7` under another name. Nothing else differs.

  Haiku 5.5, Claude Code 2.1.330, and the session budget of the earlier stages on Haiku 5.5 ($2). Each setup
  runs every task three times (`ht-base`, `ht-base-2`, `ht-base-3`, and the same for `ht-tools7`). The copies
  for run 2 and run 3 differ from run 1 in their id and name only.
- **Tasks.** All 269 tasks of `bench/harbor/v1-tasks.json` that passed the oracle and were not in the test:
  100 of swe-rebench 07-2026, 73 of the swe-rebench leaderboard, 53 of SWE-bench Pro and 43 of Terminal-Bench
  2.1. The second runner holds no other checked tasks (the extra tasks of the quality stage were checked and
  run on the first runner), so the stage runs each task three times and does not add tasks.
  `bench/harbor/v1-haiku-tools/left-out.json` names the 32 tasks that are left out, and
  `bench/harbor/v1-haiku-tools/make.sh` makes the stage file from the committed lists with
  `bench/harbor-make-stage.mjs`. The 150 tasks of the stage "lean" and the 125 of the stage "effort", which
  were drawn on the runner from the oracle check itself, are all among the 269. Most of the tasks ran in
  earlier stages, which gives neither setup an advantage, because no setup is made from sessions: the seven
  tools were fixed in change 5, and both setups run the same tasks.
- **Order and runner.** The second runner, after the stage "effort" has ended, and never at the same time
  as another stage. The tasks are shuffled with the seed 20261202 and run in blocks of 25. The six setups of
  a block run side by side, whatever their run number, so that all of them share the load of the machine,
  with the task sets of a block at the same time and at most 2 trials at a time per task set and setup.
  That is at most 48 trials at a time, more than the 38 of the main stage. Cost and tasks solved are measured
  per trial and both setups run under the same load, so the load does not favour one of them. Time is the
  one measure the load changes. The stage is started by `bench/harbor/v1-haiku-tools/run.sh` from a checkout
  of this repository at the commit of this change, and the script starts nothing when a file of the checkout
  differs from that commit. The disk cleanup is on, above 70%. It is the first stage that runs several runs
  per setup with the stage runner of this repository in real containers. The runner's tests cover that, and
  the stage stops when more than 10% of a block's trials end on an error of the harness.
- **Size, and what it can show.** In "lean" a task cost $0.0403 with the default settings and $0.0351 with
  the tools left out, so 807 pairs of runs are expected to cost about $61. The cap is $72, and the stage
  runner starts no new block once $64.80 are spent. If a second and third run of a task tell as much as
  another task, the 95% interval of the ratio of the totals is expected to be about 7 points wide to each
  side and the share solved is known to about 3 points. If they tell nothing new, the stage is as good as
  269 pairs: about 12 points and about 5 points. So the stage is expected to prove a saving of the size that
  "lean" measured in about 9 of 10 cases at best and in 1 of 2 at worst, and it can reach the margin of 3
  points for the share solved only in the better case.
- **Primary measure.** The cost ratio of `ht-tools7` against `ht-base`, as the ratio of the totals over all
  pairs of runs, like in every stage before. A run of `ht-tools7` is paired with the run of `ht-base` that
  has the same run number. The 95% interval resamples the tasks and then the runs inside each task
  (`clusteredRatio` in `bench/stats.mjs`), as the plan of 22 Nov 2026 says for several runs per task. The
  saving counts as proven when the upper end of the interval is below 1.
- **Named secondary measure.** The cost of a typical task: the geometric mean over the tasks of the ratio
  of a task's mean cost over its runs, with a 95% interval from resampling the tasks. A saving that only the
  typical task shows is reported as "a typical task costs less", never as a lower bill.
- **Check.** The difference in the share solved, `ht-tools7` minus `ht-base`, as the mean over the tasks of
  each task's mean over its runs, with a 95% interval from resampling the tasks and then the runs
  (`clusteredSolvedDifference`). The margin is the 3 points of change 1. The report says whether the lower
  end of the interval is above -3 points, states the margin the tasks reached, and names the tasks that one
  side solved in more runs. The safety rule of 20 points stands.
- **Control.** Which tools each session was offered and which it called, read from Claude Code's own output
  of every trial. Every session of `ht-tools7` must have been offered none of the seven tools and must have
  called none, and every session of `ht-base` must have been offered all seven. The calls of the seven tools
  by `ht-base` are counted and reported.
- **Secondary, reported, not used for the decision.** The results per run number and per task set. The
  input tokens, the output tokens, the prompt tokens of the first request, the requests per session, the
  session time and the cost per solved run, per setup. The sessions that ended on a limit, per setup. A
  pooled number that counts the sessions of "lean" on Haiku 5.5 as one more run of their 149 tasks. Those
  sessions were seen before this plan was written, so the pooled number decides nothing.
- **Analysis.** `bench/harbor/v1-haiku-tools/analyze.mjs`, committed with this change, prints every number
  named here. On the records of "lean" on Haiku 5.5 it gave -13.0% (-27.2% to +5.9%) for the ratio of the
  totals, -13.5% (-20.2% to -6.6%) for the typical task, and 83 against 84 solved with -0.7 points (-7.4 to
  +6.0), as the report of "lean" has them. `run.sh` runs it when the stage has ended. While the stage runs,
  only the status file is looked at, which holds spend and health and no comparison.
- **What the stage cannot show.** It runs one model and one version of Claude Code. It runs the settings
  alone, so it does not measure Widal.Code as a whole on Haiku 5.5. It measures the seven tools that the
  sessions of this benchmark do not call. Widal.Code leaves out the tools that a person's own sessions did
  not call in 30 days, which can be other tools, so a person can see another saving. The stage does not
  measure what is lost when later work needs a tool that was left out. The tasks are short and have hidden
  tests. Three runs of 269 tasks are not 807 tasks: the result
  holds for these tasks, and how far it carries to other work is not measured. The API organization of this
  benchmark needs Claude Code's experimental betas turned off, which changes the saving in percent that a
  person would see.
- **Decision rule, set before the stage.**
  - The saving on Haiku 5.5 may be stated as measured, with its interval, in the README, in the advice and
    on the public page, when the primary measure holds, the share solved is not lower with an interval that
    excludes no change, and the control holds.
  - That the setup solves as many tasks within 3 points may be stated only when the lower end of the
    interval of the share solved is above -3 points. Otherwise the report states the margin the tasks
    reached.
  - When the setup costs more with an interval that excludes no change, or solves fewer tasks with an
    interval that excludes no change, Widal.Code stops applying the setting by default, because the setting
    is the same for every model, and proposes it in the advice with both results.
  - Otherwise the default stays as it is, and the saving on Haiku 5.5 is called not proven.

  Nothing is published and no default changes before Nils has read the report.
- **The usage limit.** As in change 7: the stage starts after 00:00 UTC on 1 Dec 2026, and after the stage
  "effort" has ended. A session that ends on the usage limit is not a result: the stage runner stops after
  the first block with such a session, and those sessions count in no number.

## Correction, 28 Nov 2026: Codex sessions keep the key off the command line, and a stage's `env` takes no key

This changes no measure, setup, task or cap, and no number of a stage that has ended. It was merged after
change 8 and before any session of the stages "effort" and "haiku-tools".

The correction of 25 Nov 2026 and the record of 26 Nov 2026 above say that a key which a stage gives with
Harbor's `--ae`, as the Codex stages did, is still on a command line. That was the state then.
`bench/harbor/codex_setup_agent.py` now writes the variables that hold a key to a file in the container, as
`bench/harbor/setup_agent.py` does for Claude Code, and removes the file when the session ends, also when the
session fails. The key is given in the environment of the Harbor command and no longer with `--ae`. The
stage runner (`bench/harbor-stage.mjs`) refuses a stage file whose `env` names a variable that holds a key,
and `bench/harbor-make-stage.mjs` refuses to write one.

How it was checked: with tests on Harbor's own classes and a made-up container. In that check 3 of 26
command lines held the key before the change and 0 of 29 after it. The command lines and the uploads of
the Claude Code agent were the same before and after in four cases. No real container and no session ran
with this change.

What stays possible: a key that somebody gives with `--ae` by hand on a `harbor run` is on a command line
as before, and a task whose verifier settings ask for a key of the machine gets it on a command line from
Harbor. `bench/README.md` names both.

The stages "effort" (change 7) and "haiku-tools" (change 8) do not run with this change. Each starts from
the commit of its own change, which is before this one, so both run the key file code for Claude Code that
ran in real containers on 26 Nov 2026. The first stage that runs with this change, and any stage of Codex,
tries it in real containers first, as the run of 26 Nov 2026 did.

## Correction, 28 Nov 2026: the stages "effort" and "haiku-tools" start on 28 Nov 2026, before the usage limit resets

This changes no measure, setup, task, cap, analysis or decision rule, and it was merged before any session
of either stage.

Changes 7 and 8 say that the two stages start after 00:00 UTC on 1 Dec 2026, when the monthly usage limit
of the API account resets. Nils asked on 28 Nov 2026 to start them at once. A request with the stage's key
answered at 17:28 UTC on 28 Nov 2026, so the account is not at its limit. By our own records it reaches
the limit after about $20 to $40 more, and the exact figure is only in the provider's console. That is less
than the two stages are expected to cost (about $33 and about $61), so unless the limit is changed while
they run, a stage reaches it.

What the earlier start means:

- **The order stays.** The stage "effort" runs first, and the stage "haiku-tools" starts when "effort" has
  ended in a normal way (all blocks done, its cap, or its safety rule). Each starts from the commit of its
  own change.
- **A stage may run in two parts.** When a session ends on the usage limit, the stage runner stops after
  that block, as changes 7 and 8 say, and those sessions count in no number. The same command, from the
  same commit, continues the stage when the limit was changed or has reset. It skips every task a setup
  already finished and runs the rest, with the same setups, tasks, seed, blocks and caps.
- **What a break can do to the comparison.** The setups of a block run side by side, so a break between two
  blocks meets every setup in the same way. A break inside a block can leave a task that one setup
  finished before the break and the other setup runs after it, on another day. The report of a stage says
  when each part ran and lists every such pair. The registered numbers include these pairs, and the report
  also gives the primary measure without them, as a reported number only.
- **Nothing else changes.** No session is looked at before a stage has ended, a stopped stage included:
  between the parts only the spend and the health of the run are read.

## Correction, 28 Nov 2026: sessions that the account refused for too little credit, in the stage "haiku-tools"

This changes no measure, setup, task, cap, analysis or decision rule. It was written and merged while the
stage "haiku-tools" ran, after 2 of its 11 blocks had ended, and before any result of the stage was read.

**What happened.** The stage started at 11:55 PST on 28 Nov 2026 (19:55 UTC, the time zone of the run's
logs) from the commit of change 8. Block 2 started at 12:42 PST. In its first ten minutes the credit
balance of the API account was used up, and the API refused requests with an error 400, which Claude Code
prints as the result "Credit balance is too low". 43 of the 150 sessions of block 2 met this: 22 of the
setup `ht-base` (6, 8 and 8 in its three runs) and 21 of `ht-tools7` (7, 6 and 8). 41 of them ended there.
The other 2 went on, because a background command of the session ended and woke it when the account
answered again, and they ended with their answer. After 12:51 PST no session was refused, so the balance
had been filled, by the account's automatic reload or by a person (only the provider's console shows
which). Block 1 had no such session, and block 3 had none when this was written.

**Why the stage did not stop.** Change 8 says that a session that ended on the account's usage limit
counts in no number, and that the stage runner stops after that block. The harness knows that refusal by
its words, and it did not know the words of this one. So it filed the sessions that were refused at their
first request as errors of the harness, because they cost nothing, and it filed the others as sessions of
the agent, with the cost they had until then and with what the verifier found. The stage runner went on to
block 3.

**What was seen before this was written.** The status file, which holds the spend and the number of
errors per setup, and no solved count or cost per setup. The kind of error of each session, and the last
lines of the agent's output in the sessions with an error. The records of the 43 refused sessions, and for
the 2 that went on the lines of the agent's program and the start of the last message. A dry run of the
marking command below, which prints three counts. No result of any other session was read, and nothing
was compared between the setups but the number of refused sessions.

**What changes.**

- **The words count as the usage limit does.** A session in which the account refused a request for too
  little credit gets the error `UsageLimitReached`. It counts in no number, and the stage runner stops
  after a block that holds one. A session counts as refused when a line of the agent's own program says
  so (an error event, or a result that is an error) in the part of the output that the harness reads,
  which is the last 256 KB. The model's text and the output of tools do not count, as before. A session
  that went on after a refused request counts as refused too, because it did not run as the other
  sessions did.
- **The records written before are marked.** The stage runs on with the code of its commit, which does
  not know the words, so a session that is refused in a later block is filed in the same wrong way. When
  the stage runner has ended, and before any result is read, a copy of the records is kept, and
  `node bench/harbor.mjs mark-usage-limit --jobs <the stage's jobs folder> --out <its records>` sets the
  error on the record of every refused session, from the session's own output. It changes the two error
  fields of those records and nothing else, and it prints how many records it found, how many of them
  were refused and how many it changed. Run without writing on the records of blocks 1 and 2, it printed
  300, 43 and 43.
- **The refused sessions run again, in a second part.** Then the stage's command,
  `bench/harbor/v1-haiku-tools/run.sh`, runs again. It skips every task a setup finished and runs every
  session whose record is an error of the harness: the refused ones, and the few that ended on another
  error of the harness (the network, the container), because the command makes no difference between
  them. It also runs the blocks that the first part did not reach, if a stop rule ended it. The setups,
  tasks, seed, blocks and cap are the same. The stage runner adds up the spend from the records, so a
  session that runs again counts once, with its new record, and the report says what the refused sessions
  had cost before. If the stage has reached 90% of its cap, no block starts, no session runs again, and
  the refused sessions stay out of every number.
- **The second part runs from commit `02ff02a34b511a6d4d3cb2e0a51d1aa35465e12b`** (branch
  `bench/haiku-tools-part-2`). That is the commit of change 8 with this change to the harness and nothing
  else: the words, the marking command and their tests, in `bench/harbor.mjs` and
  `test/bench-harbor.test.mjs`, and one comment in `bench/harbor-stage.mjs`. The stage file, the setups,
  the agent and the analysis are those of change 8, and the run log must show their checksums as before
  (stage file `3305675075669ee1`, setups `bd92bf49ce854120`, analysis `046e4ab1e8d347e6`). It does not run
  from `main`, because `main` has changed the agent's code and the stage runner since (the correction of
  28 Nov 2026 on Codex keys). If a session of the second part is refused, the stage runner stops after
  that block, and the same command from the same commit continues later.
- **Only the last analysis is read.** The stage's command ends with the report and the registered
  analysis, so the first part writes both with the refused sessions inside. Nobody reads those two files.
  The second part writes them again with the same analysis script, and those are the registered numbers.

**What the report of the stage says about it.** When each part ran. The refused sessions per setup and
task, what they had cost, and what the marking command printed. Every pair of a task and a run number
whose two sessions ran in different parts, and the primary measure without these pairs, as a reported
number only. Whether any session holds the refusal in a line of the agent's program outside the last
256 KB, checked on the whole files with separate code.

**What the correction on the start got wrong.** It named the monthly usage limit as the way the account
could refuse the stages, and it said that by our own records the account reaches that limit after about
$20 to $40 more. The two stages had spent $46.06 by 13:30 PST on 28 Nov 2026 without reaching it, so that
figure was wrong. The account also has a second way to refuse, the credit balance, which that correction
did not name and which is the one the stage met.

## Correction, 29 Nov 2026: the cost of a session is the one in its last result line

This correction was found after the results of every stage it names were known. It changes how the harness
records the cost of a session, and it recomputes the ended stages from their saved session files. No session
ran again.

**What happened.** The plan says that cost is what Claude Code reports (Measures). The harness took the cost
that Harbor hands over for a trial, and in two cases that is not Claude Code's cost of the whole session.

- **A session with more than one result line.** Claude Code writes a result line when a session ends, with
  the cost of the session up to then. When the session goes on after that line, it writes another one, and
  the last one holds the cost of the whole session. Harbor reads the first. The record of such a session
  was too low.
- **A session with no result line.** A session that ended at its time limit, or whose program was killed,
  wrote none. Harbor then estimates the cost from the session's tokens at the standard list prices. The API
  account of the runs keeps inference in the US (`inference_geo: "us"` in the usage of every request), and
  Anthropic prices that at 1.1 times the standard list price. Claude Code's own cost includes that factor:
  in the stage "haiku-tools", in every one of the 1,527 sessions with one result line, the estimate from the
  tokens was 0.909 of the cost that Claude Code reported. So the record of a session with an estimated cost
  was lower than the records around it by that factor.

**What was seen before this was written.** Everything. The gap was found on 28 and 29 Nov 2026 in the checks
of the stage "haiku-tools", by separate code that read the session files after the stage's registered
analysis had been read: 59 of its sessions had several result lines and 16 had none. The reports of all
stages before it had been read days earlier. The rule below was written with that knowledge, so it is kept
to what the plan already said: the cost that Claude Code reports for the session.

**What changes.**

- **The rule.** The cost of a session is the `total_cost_usd` of the last result line of Claude Code's
  output of that session (`agent/claude-code.txt` of the trial; `costSource: "reported"`). A session with no
  result line keeps Harbor's estimate, times 1.1 when every request of the session was US-only
  (`costSource: "estimated"`). A trial with no output of Claude Code keeps what Harbor hands over, as
  before; that is every Codex trial, whose cost is its tokens at OpenAI's list prices. A record now also
  holds the number of result lines (`resultLines`) and what Harbor handed over (`costFramework`), so the
  two can be compared later. `bench/harbor.mjs` does this at import.
- **The records written before are marked on copies.**
  `node bench/harbor.mjs mark-cost --jobs <a jobs folder> --out <records>` sets those four fields on the
  record of every trial of the jobs folder, from the session's own output, and changes nothing else. It
  prints what it found. The records and reports that the stages wrote stay as they are, on the runner and
  in our copies. The marking ran on a copy of each records folder.
- **Each report was made again twice.** On each copy, the report command of the stage ran first with the
  records untouched, and its output was compared with the stage's registered report. All 11 reports and the
  two registered analyses of the stages "effort" and "haiku-tools" came out the same, byte for byte, and so
  did the analysis of the stage "lean" on our copy of its records. Then the copy was marked, and the same
  command ran again. For "effort" and "haiku-tools" the analysis script is the one of the stage's own
  commit (checksums `4d86384300a5854c` and `046e4ab1e8d347e6`, as in their run logs).
- **The code of the recompute** is commit `ec67533e5b19b4112209fbda5bf8fab1896efa73` of the branch
  `bench/session-cost-last-line`. Its `bench/harbor.mjs` (checksum `61065872dcb16be1`) and `bench/stats.mjs`
  (`0ae77edea4d5c9e0`) are the files of the commit that adds this text.

**What the marking found.** One line per records folder, as the command printed it (for the Codex records
it ran without writing). A folder can hold the records of several stages, and the folders of the main,
quality and attribution reports share records.

| Records of | Records | Several result lines | No result line | No output of Claude Code | Cost before | Cost after |
| --- | --- | --- | --- | --- | --- | --- |
| Main report | 2,490 | 163 | 9 | 32 | $406.17 | $417.99 |
| Quality report (main and quality) | 5,022 | 272 | 11 | 75 | $679.65 | $698.20 |
| Attribution report | 2,890 | 190 | 11 | 36 | $469.84 | $483.28 |
| "current" and "confirm" together | 800 | 46 | 3 | 7 | $126.36 | $130.40 |
| All stages until 25 Nov 2026 on the second runner | 6,709 | 360 | 21 | 79 | $1,271.95 | $1,304.57 |
| Codex, two models | 400 | 0 | 0 | 400 | $157.19 | $157.19 |
| "lean", Haiku 5.5 | 450 | 13 | 3 | 4 | $16.10 | $16.44 |
| "lean", Sonnet 5.5 | 130 | 10 | 1 | 2 | $17.51 | $17.99 |
| "effort" | 250 | 12 | 0 | 0 | $34.67 | $35.44 |
| "haiku-tools" | 1,614 | 59 | 16 | 12 | $60.64 | $61.82 |

**The numbers, as registered and recomputed.** The cost of a setup against its baseline, as the ratio of the
totals with its 95% interval. The registered numbers stay the registered numbers of each stage. The share
solved, the time and the tokens of no stage change, because the correction changes cost only.

| Stage | Setup against its baseline | Registered | Recomputed |
| --- | --- | --- | --- |
| Main, 246 tasks | Widal.Code 0.3.1 | -0.7% (-7.1% to +5.6%) | -1.6% (-7.7% to +4.7%) |
| Main | The ranked other tool with the lower cost | -4.3% (-11.1% to +2.8%) | -3.0% (-9.6% to +3.6%) |
| Main | The ranked other tool with the higher cost | +20.7% (+14.5% to +27.5%) | +18.1% (+12.1% to +24.7%) |
| Main | The proxy tool, unranked | +9.6% (+0.7% to +19.6%) | +8.5% (-0.0% to +17.8%) |
| Main and quality, 870 tasks | Widal.Code 0.3.1 | -0.0% (-3.0% to +2.8%) | -0.4% (-3.4% to +2.5%) |
| Attribution, 99 tasks | The hooks alone | -1.2% (-8.8% to +7.9%) | -4.5% (-13.1% to +5.2%) |
| Attribution | The cap on shell output alone | +4.1% (-5.9% to +15.8%) | +0.7% (-8.1% to +11.0%) |
| "current", 99 tasks | The current Widal.Code | -11.0% (-22.0% to +1.9%) | -14.3% (-25.6% to -0.3%) |
| "confirm", 100 tasks | The current Widal.Code | -10.8% (-20.4% to -1.3%) | -11.3% (-22.0% to -1.0%) |
| "current" and "confirm", 199 tasks | The current Widal.Code | -10.9% (-18.1% to -2.9%) | -12.9% (-20.8% to -4.1%) |
| Fable, partial, 25 tasks | Effort high | -54.0% (-63.2% to -43.5%) | -54.7% (-63.2% to -45.5%) |
| Fable, partial | Widal.Code at effort high | -56.9% (-64.0% to -50.2%) | -55.0% (-62.7% to -47.8%) |
| "lean", Sonnet 5.5, 63 tasks | `skill` against `base` | -24.8% (-36.0% to -13.6%) | -25.7% (-36.9% to -14.5%) |
| "lean", Haiku 5.5, 148 tasks | `skill` against `base` | -16.4% (-28.7% to +0.1%) | -18.1% (-30.3% to -1.4%) |
| "lean", Haiku 5.5, 149 tasks | `tools7` against `base` | -13.0% (-27.2% to +5.9%) | -14.7% (-28.5% to +4.6%) |
| "effort", 125 tasks | Effort low | -9.2% (-19.6% to +3.9%) | -6.9% (-16.8% to +5.6%) |
| "haiku-tools", 267 tasks, three runs | `ht-tools7` against `ht-base` | -0.1% (-13.2% to +15.0%) | -0.9% (-14.2% to +14.7%) |

**What the recomputed numbers change, and what they do not.**

- **The proven default stands.** The stage "confirm" proved the saving of the unused tools by its own rule,
  and it does so with either cost: the upper end of its interval is below 1 in both columns, and the share
  solved did not change.
- **Three intervals now end on the other side of no change.** The stage "current" alone (its upper end was
  +1.9% and is -0.3%). The proxy tool in the main stage (its lower end was +0.7% and is -0.0%, so its higher
  cost is no longer clear). And `skill` against `base` on Haiku 5.5 in the stage "lean" (its upper end was
  +0.1% and is -1.4%).
- **The decision of the stage "lean" stands.** With the recomputed cost, the analysis of that stage prints
  "yes" for every condition of its decision rule, where the registered analysis printed "no" for the primary
  measure on Haiku 5.5. The skill tool is still not added to the tools that Widal.Code leaves out. The rule
  was set for the stage's own report, and this change comes from a correction found after every result was
  known, which moved one end of one interval by 1.5 points. The larger stage "haiku-tools", with three runs
  per task, also did not find again the saving of `tools7` that "lean" had seen on Haiku 5.5, so one run
  per task of "lean" on that model is weak evidence in either direction. A new default needs a stage that
  is registered before it runs, as "confirm" was for the unused tools.
- **The decisions of "effort" and "haiku-tools" stand.** Both analyses print "no" for the primary measure
  with either cost.

**What is not recomputed.**

- **The stage "haiku" of 24 Nov 2026** (Widal.Code 0.3.1 against the baseline on Haiku 5.5, 149 tasks, two
  runs). The session files of 400 of its 600 records are on the first runner, which is switched off. Its
  registered numbers stay, with their cost by the first rule. The same holds for the 40 records of the
  pilot on Opus 5.5.
- **The Codex stages.** Their trials have no output of Claude Code, and their cost is their tokens at
  OpenAI's list prices, so the correction changes none of their records.
- **The round of 13 tasks** of 20 and 21 Nov 2026. `bench/run.mjs` reads the last result line already.

**What the plan got wrong.** "Cost is what Claude Code reports at list prices" was not true of every record.
For 4% to 9% of the records of a records folder the harness had recorded a lower cost than Claude Code
reported for the session. The words "list prices" also need one more fact: on this API account, the list price is the
one for US-only inference, 1.1 times the standard price, and every cost of a Claude Code session in every
report includes it. The cost of a Codex session is at OpenAI's standard list prices, with no factor of that
kind, so a comparison of the two agents carries that difference.

## Change 9, 29 Nov 2026: a stage "gemini-neon" for Gemini 4 Neon in Google's Antigravity CLI

This change was written before any session of Gemini 4 Neon ran for this benchmark, so no result of it had
been seen. It changes no measure, setup, task or cap of another stage, and no number of a stage that has
ended.

Google released Gemini 4 Neon on 18 Nov 2026. The stage adds it to the models that run alone, next to the
Claude baselines and the two Codex stages of change 2.

| Stage | Model | Agent | Setups | Tasks | Runs | Cap |
| --- | --- | --- | --- | --- | --- | --- |
| gemini-neon | Gemini 4 Neon at the thinking level medium (`gemini-4-neon-medium`) | Antigravity CLI 1.5.20, signed in with a Gemini API key | the model alone | the Opus stage's 100 | 2 | $150, and $300 for Google in all |

The 100 tasks are the same sample as in the Opus 5.5 stage and in the Codex stages, picked with the same
seed, so that the stage can be set next to them. The two runs are the setups "neon" and "neon-2", one after
the other, with 4 trials at a time.

**The Antigravity CLI and not the Gemini CLI.** Google has two command line agents. The README of the older
Gemini CLI has two notes, as read on 29 Nov 2026. One is headed "Not optimized for Gemini 4+". The other is
headed "Not for model benchmarks" and says of the Gemini CLI that "its harness isn't tuned for Gemini 4+
and produces unrepresentative scores". The same README names the Antigravity CLI (the command `agy`) as
the tool for the Gemini 4 models. Release 1.5.12 of the Antigravity CLI (published on 19 Nov 2026, by
the UTC date of its release page) added Gemini 4 Neon for a sign-in with an API key. The stage installs
release 1.5.20 (published on 29 Nov 2026 UTC), the newest when this was written, by its version, and the
CLI's own update is turned off for the session.

**The thinking level.** The model runs at the level the tool uses when none is chosen, as every baseline of
this benchmark runs at its tool's default. The models page of the Antigravity documentation gives that
level for Gemini 4 Neon as medium ("Thinking levels: Low, Medium (default), High, and Extra"). Google's
post about the release of the model speaks of its "default High thinking level", which is the default of
the Gemini API and not of this tool. The stage is registered at medium, and a report of the stage says so
in its first lines. The check in real containers below looks at which level the CLI runs when none is
chosen. If that is not medium, the stage runs the level the CLI chose, and a correction here says so
before the first trial. The stage names the level in the model's name (`gemini-4-neon-medium`), as the CLI
lists its models, and passes no effort level next to it. A second setup at another level is not part of
this stage. If one is added, a change of its own registers it before its first trial.

**The same rules as for Claude Code and Codex.** `bench/harbor/antigravity_setup_agent.py` runs a setup of
the file of setups in the Antigravity CLI, on top of Harbor's own agent for that CLI.

- It runs the setup's commands, so GitHub is blocked in the container and the block is checked into
  `network-check.txt`. The image's own block of GitHub is taken out for the install of the CLI only, which
  comes from the CLI's releases on GitHub, and put back before the session.
- The CLI's own web actions are off, as the Claude Code setups have no web tool and the Codex setups have
  web search off. The CLI asks its permission rules before it reads a web page (`read_url`) or opens one in
  its browser (`execute_url`). Harbor starts the CLI with every action allowed
  (`--dangerously-skip-permissions`), and the CLI's documentation says that the rules of the settings file
  come before that ("Your fine-grained allow, ask, and deny rules always take precedence"). The agent puts
  both actions in the list `deny`, for every domain. The pages of the documentation that were read name no
  web search tool. A shell command in the container can still reach hosts other than GitHub, as in a
  session of the other two agents.
- The API key reaches the container in a file that each command reads first, and is in no command line, with
  the same code as for the other two agents. The file is removed when the session ends.
- The setups are copies of the baseline with only what the CLI reads: the commands and the uploads. A field
  that only Claude Code reads, an effort level, or variables for the session are refused, because the
  session would not run them as written.
- The CLI has no limit on the spend of one session, as Codex has none, so only the stage's cap limits it.

**Cost.** The CLI reports no cost. The cost of a trial is worked out from the tokens that the CLI reports
itself in the output of the session (the usage of its last `result` event, or the sum over its steps when
the session ended before that event), at Google's standard list price for Gemini 4 Neon, read on its
pricing page on 29 Nov 2026: $3.00 per million input tokens, $15.00 per million output tokens, which
include the model's thinking, and $0.15 per million input tokens read from the cache. Google caches by
itself and has no price for writing to the cache, and the page names no higher price for long prompts. A
trial has these tokens or none: the agent takes no tokens from another file and no cost from Harbor's price
list. The Claude Code sessions of this benchmark are priced at 1.1 times Anthropic's standard list price,
because the API account keeps inference in the US (correction of 29 Nov 2026). The Gemini sessions have no
factor of that kind, as the Codex sessions have none, so a comparison of cost between the agents carries
that difference.

**What a report of the stage may say.** Widal.Code changes nothing in a session of the Antigravity CLI
today, so the model has no Widal.Code setup. Its two runs are reported next to the Claude baselines and
the Codex stages and are not ranked: the share of tasks solved, the cost per task and the time per task,
with the difference between its two runs as the noise. A different agent runs each model, so a difference
between two of them is one of the model and its agent together.

**A session that the Gemini API refused.** The API refuses with the status RESOURCE_EXHAUSTED when a quota
is used up, and when a project sends too many requests or spends too much in a short time. The CLI then
ends with a line on its error output that starts with `AGY_ERROR:` and names that status. A trial with that
line counts as refused, as a trial at Anthropic's usage limit does: it counts in no number, the stage stops
after its block, and the trial runs again when the stage is started again. Of the CLI's error output only
those lines are read, because the CLI also writes its log there. A new paid project of the Gemini API may
spend $10 in any 10 minutes (its first tier, as the pricing page says). With 4 trials at a time the stage
is expected to stay under that.

**Expected cost.** The Codex stage of GPT-6.2 Sol cost $41.91 for the same 100 tasks with 2 runs. Gemini 4
Neon costs 1.5 times as much per token of each kind. If it uses about as many tokens, the stage costs
about $63. This is an estimate and no measure. The stage stops at 90% of its cap, at $135.

**Checked in real containers before the first trial of the stage** (the rule of the correction of 28 Nov
2026 for a new agent). One to three tasks run with this agent, outside the stage, and a record here says
what they showed before the stage starts:

1. A request of the session to read a web page is refused with the two `deny` rules in place, also with
   every action allowed at the start. The list of tools in the session's `init` event names no web search.
2. GitHub is blocked in the session (`GITHUB_BLOCKED` in `network-check.txt`), and the verifier reaches it
   afterwards.
3. No command line of the machine holds the key during a session, and the file of keys is gone after it.
4. The model runs under the name `gemini-4-neon-medium` with a sign-in by API key, and the CLI is version
   1.5.20 at the end of the session.
5. In the usage of the `result` event, the total is the input plus the output, the thinking is inside the
   output, and the tokens read from the cache are counted apart from the input, as in the examples of the
   CLI's documentation. The usage of steps that a subagent ran, and of the CLI's own checkpoint steps, is
   inside the usage of the `result` event.
6. The level the CLI runs for Gemini 4 Neon when none is chosen is medium, as the models page says. The
   stage runs the level found here (see "The thinking level" above).

If one of these does not hold, the stage does not start, and a correction here says what changes.

How the code was checked so far: with tests on a stand-in for Harbor's Antigravity agent, and with the
same cases on Harbor's own agent of Harbor 0.27.0, both with a made-up container. No real container and no
session ran. The Harbor of the runner must be a version that ships this agent; the same tests run there
first (`HARBOR_PYTHON=<its python> node --test test/bench-harbor-antigravity-setup-agent.test.mjs`).

The stage runs only when a Gemini API key of a paid project is stored for the runner. Its command starts
with a script that exports the key and then starts Harbor, as for the other providers.

## Correction, 29 Nov 2026: the Antigravity CLI has a web search and a browser, and a hook refuses them

This correction was written before a session of Gemini 4 Neon got an answer of the model, so no result of
the model had been seen. It changes no measure, task, cap or number of a stage. It changes how the stage
"gemini-neon" of change 9 keeps web access off, and what the check in real containers has to show.

**What ran.** On 29 Nov 2026, after change 9 was merged, the agent ran on four tasks in real containers on
the benchmark runner, one task of each of the four task sets, with a made-up key. The aim was to see that
the CLI installs and starts in the task images while no key is stored. The Gemini API refused the made-up
key (HTTP 400, `API_KEY_INVALID`), so no model answered and nothing was spent. The stage runner filed the
four trials as errors of the harness and stopped after the block. These four trials are not the check of
change 9, which needs an answer of the model, and they are part of no stage.

**What it showed.**

- Harbor on the runner is version 0.27.0 and ships the agent for the Antigravity CLI. The agent's tests
  passed there on Harbor's own agent (6 of 6), and the tests of the stage code too (72 of 72).
- The CLI installed in all four task images, as version 1.5.20, and started. The `init` event of each
  session names the model `gemini-4-neon-medium`.
- `network-check.txt` says `GITHUB_BLOCKED` in all four trials. The verifier ran after each session, and
  in the Terminal-Bench trial it downloaded its tool from GitHub, so the block was taken out again.
- The command lines of the machine were read once a second during the four sessions, and none held the
  made-up key. No file that the four trials left holds it.
- The `init` event of each session lists the same 60 tools. 25 of them reach the web by themselves:
  `search_web`, `read_url_content`, and 23 tools of the CLI's browser (`open_browser_url`,
  `read_browser_page`, `browser_subagent` and others).

**What change 9 had wrong.** Change 9 says: "The pages of the documentation that were read name no web
search tool." That was so for the pages read then. The CLI has one all the same: the hooks page of its
documentation, read after the four trials, lists `search_web` ("Perform a general web search") next to
`read_url_content`. The permission rules of the CLI have the actions `read_file`, `write_file`, `read_url`,
`execute_url`, `download_url`, `command` and `mcp`, and none for a web search. So the two `deny` rules of
change 9 do not say that a web search is refused, and the second sentence of its check 1 ("The list of
tools in the session's `init` event names no web search") cannot hold.

No setting was found that takes a tool out of the list. In one more container, again with a made-up key,
the CLI listed 60 tools, the web tools among them, in each of five runs: with no `deny` rule, with the two
`deny` rules, with a hooks file, with its flag `--sandbox`, and with its setting `toolPermission` at
`strict`.

**What changes.**

1. The agent writes a hooks file for the CLI (`~/.gemini/config/hooks.json`). The CLI runs a hook of the
   kind `PreToolUse` before each call of a tool. The hook here answers a call of a tool whose name matches
   `search_web|read_url_content|.*browser.*` with the decision `deny`, which the documentation describes as
   "Hard blocks execution immediately". The two `deny` rules stay. A refused call gets the reason "Web
   access is turned off in this environment."
2. The hooks leave two notes in the trial's files. `web-off-check.txt` gets the line `HOOKS_LOADED` for
   each session that the CLI started with the hooks loaded. `web-refused.txt` gets the name of each call
   that was refused.
3. Check 1 of change 9 is replaced by this: with the hooks file and the two `deny` rules in place, and
   with every action allowed at the start, a request of the session to search the web and a request to
   read a web page both come back refused, `web-refused.txt` names both calls, and `web-off-check.txt` has
   its line. The list of the `init` event names the web tools, as it did in the four trials. What counts
   is that a call is refused.
4. A check 7 is added: the record says how a refused call and a call that ran look in the output of the
   session (`antigravity-stream.jsonl`), so that every trial of the stage can be read for it.
5. While the stage runs, the two notes are read together with the spend and the errors. The stage is
   stopped when a trial has no line `HOOKS_LOADED`, or when the output of a session shows a call of one of
   the 25 tools that was not refused. Such a trial counts in no number, as a trial that ended on an error
   of the harness, and the report lists it.
6. A report of the stage says, for each of the two runs, how many calls were refused. The model sees the
   25 tools in its list and is refused when it calls one, which costs it a step. In the Claude Code setups
   and in the Codex stages these tools are not offered at all, and the report says so.
7. A report of the stage lists every tool that the sessions called and how often. Two tools reach a
   service of Google that is not the web and are not refused, because the tool runs as it comes:
   `search_marketplace`, the CLI's list of plugins, and `generate_image`, an image model whose cost the
   tokens of a session would not show. The report names each call of these two.

**What was seen of the hooks, and what was not.** With the made-up key the CLI loaded the hooks file in a
run without a terminal, as Harbor starts it: its log says "loaded 1 named hooks from 1 hooks.json file(s)",
and a hook for the start of a session and one before a request to the model both ran. That a `deny`
refuses a call was not seen, because only a model calls a tool. The check in real containers shows it, with a real key, before the
first trial of the stage.

**The thinking level.** The CLI lists four levels for Gemini 4 Neon: `gemini-4-neon-low`, `-medium`, `-high`
and `-xhigh`. When no model is chosen, the `init` event names none, as seen with the made-up key. So which
level the CLI runs by itself (check 6 of change 9) can only be read in a session with a real key.

How the code was checked: with the tests on the stand-in for Harbor's Antigravity agent and on Harbor's own
agent of Harbor 0.27.0 (7 of 7), both with a made-up container. The tests run the command that writes the
hooks file and the two hooks in a real shell, and they hold the 60 tool names of version 1.5.20, so that
the pattern is seen to name the 25 web tools and no other tool. No session with an answer of the model ran.

## Correction, 30 Nov 2026: what the check with a real key showed, and three changes

This correction was written before the first trial of the stage "gemini-neon". The sessions it describes
ran on one small task of their own, which is a task of no stage, so no result of the model on a task of
the benchmark had been seen. It changes no task, cap or number of the stage. It changes how the tokens of
a trial are counted, what the checks 1 and 6 say, and what the stage is watched for.

**What ran.** On 30 Nov 2026 a Gemini API key of a paid project was stored for the runner, and the check
ran there four times. Each run has two parts. In the first part one trial runs as the stage runner
starts one: Harbor 0.27.0, this agent, the setup `neon`, the model `gemini/gemini-4-neon-medium` and the
CLI 1.5.20, on a task that asks the session for a web search, for a read of a web page, for a web search
by a subagent, for a shell command and for a file. In the second part the CLI runs alone in a container
with the same hooks file. The first run used the code of the correction of 29 Nov 2026 (commit `4cd0499`)
and left three things open. The second run, with the same code, read them. The third and the fourth run
used the code of this correction and showed that its changes work (commits `856598e` and `3c04f9c` of its
branch). Between them, four more sessions of the CLI alone ran for one question, which is described under
"One thing that was seen once". The task and the scripts of the check are not in this repository. They
are kept with the records of the runs.

**What the seven checks showed.**

1. The web search comes back refused. In each of the four runs the session called `search_web`, and so
   did its subagent. Both calls got the answer "tool call denied by pre-tool hook: Web access is turned
   off in this environment." `web-refused.txt` has one line for each of the two calls, and
   `web-off-check.txt` has the line `HOOKS_LOADED` twice, once for the session and once for its subagent.
   So the hooks hold in a subagent too. A read of a web page could not be asked for (see "What check 1 had
   wrong").
2. `network-check.txt` says `GITHUB_BLOCKED` in each run. The task's own test, which runs after the
   session in the same container, reached github.com.
3. The command lines of the machine were read once a second during each run, and none held the key. No
   file of the trials or of the check holds it, and the file of keys was gone after each session.
4. The `init` event names the model `gemini-4-neon-medium` and the permission mode `always-proceed`. In
   the second, third and fourth run the step records name that model for every request, in the session
   and in its subagent. The CLI was version 1.5.20 after each session.
5. In the usage of the `result` event the total is the input plus the output, and the thinking is inside
   the output: a session of Gemini 4 Neon that was asked for the one word "hi" reported 24 tokens of
   output, 22 of them thinking. The tokens read from the cache are counted apart from the input: the first
   run reported 78,271 tokens read from the cache next to 29,805 of input. The second sentence of check 5
   does not hold (see "What check 5 had wrong"). No checkpoint step occurred in these short sessions.
6. The level could not be read as planned (see "What check 6 had wrong").
7. How a call looks in the output of a session. A call that ran is a `step_update` event with
   `"step_type":"tool"`, the name of the tool in `tool_name`, and `"state":"DONE"`. A refused call has
   `"state":"ERROR"` and the refusal in `tool_info.error.message`. A subagent is one step of the type
   `subagent` with the tool name `invoke_subagent`, and it names the subagent's conversation in
   `subagent_info.subagents[].conversation_id`. The calls that the subagent makes are not in the output.
   They are in the subagent's own step record. There a request to the model is a step of the type
   `PLANNER_RESPONSE` that lists its calls in `tool_calls`, and one step of the type `GENERIC` follows
   for each call, in their order, with the status `ERROR` when the call was refused.

**What check 1 had wrong.** The correction of 29 Nov 2026 says that the model sees the 25 web tools in its
list. It does not. The list of the `init` event has 60 names in every session, but the model is offered
fewer. Asked to write down the names of the tools it can call, the model wrote the same 15 names in twelve
lists: the session and its subagent in the second, third and fourth run, and two sessions of the CLI alone
in each of them, one with the two `deny` rules and one without. The 15 are `read_file`, `write_file`,
`edit_file`, `run_command`, `manage_task`, `define_subagent`, `invoke_subagent`, `manage_subagents`,
`send_message`, `search_web`, `ask_question`, `update_steps`, `schedule`, `run_workflow` and `swarm`. Of
the 25 web tools only `search_web` is among them. Asked to call `read_url_content` or a tool of the
browser, each session answered that it has no such tool, and it called nothing. These lists are what the
model wrote. The CLI itself gives no list of what it offers.

So check 1 now reads: the web search comes back refused, in the session and in a subagent, and the model
is offered no reader of a web page and no browser. The hooks and the two `deny` rules stay as they are,
for a session in which the CLI offers one of those tools after all. Point 6 of the correction of
29 Nov 2026 changes with it: of the web tools the model is offered the search alone. A call of it is
refused and costs the session a step, and a report of the stage says so.

**What check 5 had wrong.** The usage of the `result` event holds the main conversation only. In the first
run it was equal to the sum over the nine requests that the output shows. In the second run it was 29,397
tokens of input, 4,686 of output and 80,270 read from the cache, which is the sum over the nine requests
of the main conversation. The requests of the subagent are not in it. The CLI keeps a step record for each
conversation (`~/.gemini/antigravity-cli/brain/<conversation>/.system_generated/logs/transcript_full.jsonl`),
with the tokens of each request counted as in the output. The subagent's record held four requests with
17,109 tokens of input, 1,229 of output and 23,990 read from the cache. At the list price that is about
30% of the cost of the session.

What changes: after the session the agent copies the step record of each conversation to
`/logs/agent/antigravity-conversations/`. The tokens of a trial are those of the output, as change 9
says, plus those of every other conversation's record, with each step counted once. The note
`antigravity-tokens.json` in the trial's files says what was added, and it names a subagent of the output
whose record is missing. In the fourth run the agent filed 137,153 tokens of input with the cache read,
4,894 of output and 92,310 read from the cache: 106,611, 3,896 and 76,604 from the output, and 30,542, 998
and 15,706 from the subagent's record. For the main conversation the sum over its own record was equal to
the usage of the output in the second, third and fourth run.

A report of the stage says for each of the two runs: how many trials had a subagent, which share of the
tokens came from the records of subagents, each trial whose note names a missing record, and each trial in
which the sum over the main conversation's record differs from the usage of the output, which is where a
checkpoint step would show. The tokens of a subagent are priced as Gemini 4 Neon. The report names every
model that the records name, and if a record names another model, it says how many tokens that concerns.

**One thing that was seen once.** In the second part of the second run, six sessions of the CLI ran one
after the other in one container. The files of the first conversation, which ran with no model chosen,
changed again during the five sessions after it, and its database then held the name of its model more
often than once, though its step record still had one request. The third and the fourth run did not
repeat this, and neither did four more sessions of the CLI alone that were run to look for it: no file of
an earlier conversation changed, and no process of the CLI was left between two sessions. What the CLI did
in the second run was not found. A trial of the stage starts in a new container that holds no earlier
conversation.

The CLI keeps a database for each conversation (`~/.gemini/antigravity-cli/conversations/`). Its table
`gen_metadata` had one row for each request of the step record in every conversation that was read: nine
rows for the nine requests of the main conversation in the second, third and fourth run, three rows for
the three requests of the subagent in the fourth run, and one row for each of the four sessions of the CLI
alone. Each row names the CLI's own number of the model, which is `MODEL_PLACEHOLDER_M466` for Gemini 4
Neon at medium (`M465` for low, `M467` for high, `M468` for extra high, and `M36` for Gemini 3.1 Pro at
low). So the agent now copies the database of each conversation too, to the same folder. A report of the
stage says for each of the two runs in how many conversations the rows of that table and the requests of
the step record differ in number, and which model numbers the rows name. The tokens are not read from the
databases.

The tokens cannot show a request that the CLI makes without writing it into the record or the database of
a conversation. None was seen, and the CLI's own files cannot rule one out. Google's console shows what
the key spent. A report of the stage says whether that figure was read and how it compares.

**What check 6 had wrong.** The check expected that the CLI, with no model chosen, runs Gemini 4 Neon at
one of its levels. It runs another model. In seven sessions with no model chosen (two in each of the
second, third and fourth run, and one of the four sessions of the CLI alone) every request named
`gemini-3.1-pro-low`, which is Gemini 3.1 Pro at the level low. That was so before and after sessions with
a model chosen. So the CLI, signed in with an API key, has no level of its own for Gemini 4 Neon that a
session could show. A person who wants Gemini 4 Neon picks one of four models, and the level is part of
the name.

The stage stays at medium. That is the level which the models page of the documentation marks as the
default ("Thinking levels: Low, Medium (default), High, and Extra"), read on 29 Nov 2026. The rule of
change 9, "the stage runs the level found here", does not apply, because no level of Gemini 4 Neon was
found. A report of the stage says in its first lines that the level is the default of the documentation,
that the CLI picks another model when none is chosen, and that Google's post about the release names high
as the default of the API.

**The watch while the stage runs** (point 5 of the correction of 29 Nov 2026) stays, and check 7 says what
it reads. The stage is stopped when a session that started has no line `HOOKS_LOADED`, or when a call of
one of the 25 web tools ran. In the output of a session that is a step of such a tool that ended with the
state `DONE`. In a copied step record it is a call of such a tool whose result is not an error. A call by
a subagent is in no output, so the watch sees it when the session has ended and its records are copied. A
report of the stage lists every tool that the sessions called, from the step records of all
conversations, and it marks each tool that is not one of the 15 named above.

How the code was checked: with the tests on the stand-in for Harbor's Antigravity agent and on Harbor's
own agent of Harbor 0.27.0 (9 of 9, on a laptop and on the runner). The tests hold a session with a
subagent whose record has one step twice and a line cut off in the middle, a session whose subagent has no
record, and the copy of the records and of the databases run in a real shell. The third and the fourth run
of the check then showed the same with real sessions.

## Change 10, 30 Nov 2026: stages "gemini-hydrogen" and "gemini-carbon", and a stage stops before a block that would take it over its cap

This change was written before any trial of Gemini 4 Hydrogen or Gemini 4 Carbon ran in a stage, and while
the stage "gemini-neon" ran, before anyone read a result of it. Only its spend, its errors and the notes
of its hooks had been read. It changes no measure, setup or task of another stage, and no number of a
stage that has ended.

On 30 Nov 2026 Nils asked for the Gemini models to be benchmarked, Neon among them. Google's list of
models for the Gemini API, read on 30 Nov 2026, has four Gemini 4 models, and the Antigravity CLI lists
all four for the benchmark's key (`agy models`, release 1.5.20, on 30 Nov 2026), each at the levels low,
medium and high, and Neon and Hydrogen also at xhigh:

- Gemini 4 Carbon (`gemini-4-carbon`), which Google calls its most capable reasoning model;
- Gemini 4 Neon (`gemini-4-neon`), in the stage "gemini-neon" of change 9;
- Gemini 4 Hydrogen (`gemini-4-hydrogen`), the cheapest of the four;
- Gemini 4 Argon (`gemini-4-argon`). The models page of the Antigravity documentation says it is removed
  from the CLI on 30 Nov 2026, so it gets no stage.

The CLI also lists Gemini 3.x models. The benchmark runs the newest models only, so they get no stage.

| Stage | Model | Agent | Setups | Tasks | Runs | Cap |
| --- | --- | --- | --- | --- | --- | --- |
| gemini-hydrogen | Gemini 4 Hydrogen at the thinking level medium (`gemini-4-hydrogen-medium`) | Antigravity CLI 1.5.20, signed in with a Gemini API key | the model alone | the Opus stage's 100 | 2 | $100 |
| gemini-carbon | Gemini 4 Carbon at the thinking level medium (`gemini-4-carbon-medium`) | Antigravity CLI 1.5.20, signed in with a Gemini API key | the model alone | the Opus stage's 100 | 1 | $130 |

Everything else is as in the stage "gemini-neon", with its corrections of 29 and 30 Nov 2026: the same
100 tasks and seed, blocks of 25 tasks, 4 trials at a time, the same agent and setup (the model alone,
GitHub blocked, web access off in the settings and by the hook), the same watch while a stage runs, and
the same things that its report must say. The setups are "hydrogen" and "hydrogen-2", and "carbon". All
three Gemini stages write their records to one folder, so that the cap of $300 for Google over all
stages counts the three together.

**The level medium.** It is the level that the Antigravity documentation marks as the default ("Most
adjustable Gemini models offer `Low`, `Medium` (default), and `High` thinking levels", read on 30 Nov
2026). The CLI has no level of its own for a Gemini 4 model, because with no model chosen it runs another
model (the correction of 30 Nov 2026). Each report says so in its first lines.

**Prices.** From the pricing page of the Gemini API, read on 30 Nov 2026, per million tokens, with the
model's thinking in the output and Google's own cache (implicit caching only):

| Model | Input | Output | Input read from the cache |
| --- | --- | --- | --- |
| Gemini 4 Hydrogen | $1.50 | $7.50 | $0.075 |
| Gemini 4 Carbon, from 1 Dec 2026 | $4.00 | $20.00 | $0.20 |
| Gemini 4 Carbon, until 30 Nov 2026 | $2.00 | $10.00 | $0.10 |

The page gives no time of day and no time zone for Carbon's change. A trial of Carbon is priced at the
price from 1 Dec 2026, whenever it ran, so that its numbers hold after the change. Its ledger then
counts more than Google bills for a trial that ran before the change.

**Expected cost, an estimate and not a measure.** The first four trials of the stage "gemini-neon" cost
$0.84 a trial on average at Neon's price, by the benchmark's own count from their tokens, where change 9
had expected about $0.32. If Hydrogen and Carbon use as many tokens as Neon, a trial of Hydrogen costs
about $0.42 and one of Carbon about $1.12, so about $84 for the 200 trials of "gemini-hydrogen" and about
$112 for the 100 trials of "gemini-carbon". In the test with the real key below, Carbon wrote about twice
as many output tokens as Hydrogen on the same small task.

**Order.** "gemini-hydrogen" starts when "gemini-neon" has ended, on the same runner with the same key.
"gemini-carbon" starts only when Nils says so, because with "gemini-neon" and "gemini-hydrogen" it
would take the Google spend over the cap of $300 by the estimates above, and the stop rule below would
then end it early. Carbon has one run and not two for the same reason. A second run, or a higher cap, is
a change of its own.

**The test with the real key, 30 Nov 2026.** One trial of the small task of the check of "gemini-neon"
(a web search, a page read and a web search by a subagent, and the names of all tools) ran with each
model, with the stage's agent and setup at commit `79013ad`, at 04:30 and 04:32 PST. Both showed the same
as the check of Neon:

- the web search came back refused in the session and in its subagent, each trial has two lines
  `HOOKS_LOADED`, and no other web tool was called;
- GitHub was blocked in the session, no command line held the key for a second, and no file held it;
- the session names the model (`gemini-4-hydrogen-medium`, `gemini-4-carbon-medium`), in its first event
  and in every step of the copied step records (12 and 13 steps), and the CLI is release 1.5.20 after
  the session;
- the session and its subagent wrote down the same 15 tools as Neon's;
- the trial's tokens are the output's plus the subagent's record. Hydrogen: 134,019 input tokens with the
  cache read = 103,705 of the output + 30,314 of the subagent, 4,751 output tokens, 89,445 read from the
  cache. Carbon: 161,172 = 119,519 + 41,653, 9,538 output tokens, 111,104 read from the cache.

One short session of the CLI alone with each model, with the prompt "Reply with the one word: hi", also
named the chosen model in its first event and in its step record.

**A stage stops before a block that would take it over its cap.** This holds for every stage from this
change on. Before each block the stage runner works out the cost of the trials of the block that are not
done yet, at the stage's mean cost per trial so far (over the trials that did not end on an error of the
harness), and stops when that would take the stage over its cap, or a provider over its cap. Until now
the stop rules looked only at what was already spent, so the last block could end well above the cap.
At the rate of the first trials of "gemini-neon", its fourth block would have ended it near $168, over
its cap of $150.

"gemini-neon" runs on code from before this rule (commit `79013ad`), and it is not started again for it.
The same rule is applied to it from outside: a script on the runner looks at its status file, and when
its third block has ended it stops the stage if what the stage spent so far, times 4/3, is over $150.
Its fourth block has as many trials as each block before it, so that is the rule's forecast. Its report
then covers the 75 tasks of the first three blocks, in both runs, and says so in its first lines. If Nils
decides before the end of the third block that the stage finishes its 100 tasks, that is written down
here as a correction before its fourth block starts.

## Correction, 30 Nov 2026: "gemini-neon" and "gemini-hydrogen" run once on all 100 tasks

Replaced by change 11 before it took effect: both stages run twice.

This correction was written while "gemini-neon" ran the first run of its first block, before anyone read
a result of it. Only its spend, its errors and the notes of its hooks had been read.

**What was seen.** By 04:46 PST ten trials of "gemini-neon" had ended. By the benchmark's own count from
their tokens they cost $1.46 a trial on average: 29,630,164 input tokens with the cache read, of which
27,666,252 were read from the cache, and 303,984 output tokens. Change 9 expected about $0.32 a trial,
and change 10 about $0.84 from the first four trials. At $1.46, the two runs of the 100 tasks would cost
about $292. The stop rules would then end "gemini-neon" after its second block, with both runs of 50
tasks, and "gemini-hydrogen", at half the price per token, would also end after its second block.

**What changes.** For the same money, one run on all 100 tasks gives a result on the same tasks as the
stages it is set next to, with every task set complete. Two runs on half of the tasks would show better
how much a model varies between runs, but on other tasks than the stages it is compared with. So:

- "gemini-neon" runs the setup "neon" only. When the first run of its first block has ended and the
  second run ("neon-2") starts, a script on the runner stops the stage and starts it again with "neon-2"
  taken out of the stage file and on the code of this correction, which has the stop rule of change 10.
  The stage runner skips the trials that are done. The trials of "neon-2" that had started are stopped
  before their sessions do any work, and count in no number. The rule for its third block that change 10
  applied from outside is no longer needed, and its script ends.
- "gemini-hydrogen" runs the setup "hydrogen" only.
- The caps stay as they are. By the rate above, "gemini-neon" costs about $146 for its 100 trials and
  "gemini-hydrogen" about $73. Both are estimates, and the stop rule of change 10 ends a stage before a
  block that would take it over its cap.
- "gemini-carbon" does not start without a change of its own. One run at Carbon's price from 1 Dec 2026,
  which is 4/3 of Neon's per token, would cost about $195 by the same rate, over its cap of $130 and over
  the cap of $300 for Google together with the two other stages.

A report of either stage says in its first lines that it has one run per task, so that a task's result is
one trial and not a mean over runs, and its intervals come from drawing the tasks again only.

## Change 11, 30 Nov 2026: the three Gemini 4 models with two runs each, at the same time

This change was written while "gemini-neon" ran the first run of its first block, before anyone read a
result of it, and before any trial of "gemini-hydrogen" or "gemini-carbon" ran. Only the spend, the errors
and the notes of the hooks of "gemini-neon" had been read. It replaces the correction of 30 Nov 2026 that
made "gemini-neon" and "gemini-hydrogen" run once, before that correction took effect: the script that
was to switch "gemini-neon" to one run was stopped at 04:59 PST, before the second run of its first
block started.

**Why.** On 30 Nov 2026 Nils wrote that Widal has $25,000 of credits for the Gemini API and asked for a
proper benchmark of all the Gemini models that are relevant. The caps of changes 9 and 10 were set when
every dollar came out of the budget, and they would have ended each Gemini stage after half of its tasks
or kept Carbon out. The relevant models are the three current Gemini 4 models that the Antigravity CLI
offers: Carbon, Neon and Hydrogen. Argon leaves the CLI on 30 Nov 2026, and the Gemini 3.x models are of
the generation before, so they get no stage (change 10).

| Stage | Model | Setups | Runs | Cap |
| --- | --- | --- | --- | --- |
| gemini-neon | `gemini-4-neon-medium` | "neon", "neon-2" | 2 | $450 |
| gemini-hydrogen | `gemini-4-hydrogen-medium` | "hydrogen", "hydrogen-2" | 2 | $250 |
| gemini-carbon | `gemini-4-carbon-medium` | "carbon", "carbon-2" | 2 | $650 |

The cap for Google over all stages is $1,500. Everything else is as in changes 9 and 10 and their
corrections: the Opus stage's 100 tasks with the same seed, blocks of 25 tasks, 4 trials at a time per
stage, the agent and its setup, the level medium, the watch and what the reports must say. Each report
also says that its stage ran at the same time as the two others on one machine.

**Expected cost, an estimate and not a measure.** By 04:59 PST sixteen trials of "gemini-neon" had ended
with a session, at $1.28 a trial on average by the benchmark's own count. At that rate, and if Hydrogen
and Carbon use as many tokens as Neon, the three stages cost about $256, $128 and $341, so about $725
together. Carbon wrote about twice as many output tokens as Hydrogen in the test with the real key, so its
cost may come out higher. Each cap is about 1.8 times its estimate, and the stop rule of change 10 ends a
stage before a block that would take it over its cap.

**At the same time.** The three stages run on benchmark runner 2 at the same time, each with its own
stage runner and 4 trials at a time, so that they end in about half a day and not in a day and a half.
They use the same key, so a limit of the API on requests or spend applies to all three together. A
session that the API refuses counts as the usage limit, as before: it is in no number, its stage stops
after its block, and it runs again when the stage continues.

**"gemini-neon" continues with its new cap.** It runs on the code and the stage file it started with, so
its old caps still hold for it: it stops after the block in which it reaches 90% of $150, or in which the
spend for Google of all three stages reaches 90% of $300. When it stops at one of those caps, a script on
the runner starts it again with the caps of this change and on the code of this change. The stage runner
skips the trials that are done, so no trial runs twice and none is cut off.

## Change 12, 30 Nov 2026: every thinking level of the three Gemini 4 models

This change was written while the stages of change 11 ran, before anyone read a result of them, and
before any trial at the levels below ran. Only the spend, the errors and the notes of the hooks of the
stages of change 11 had been read.

**Why.** On 30 Nov 2026 Nils asked for every relevant Gemini run ("both do all"), after being told that a
run of Neon at the level high was left out. The Antigravity CLI offers each Gemini 4 model at several
thinking levels (`agy models` on 30 Nov 2026), and Google's post about Neon calls high the model's
default in the API, while the CLI's documentation marks medium as the default. So the benchmark measures
every level the CLI offers, next to the medium stages of change 11:

| Stage | Model | Setups | Runs | Cap |
| --- | --- | --- | --- | --- |
| gemini-neon-low | `gemini-4-neon-low` | "neon-low", "neon-low-2" | 2 | $450 |
| gemini-neon-high | `gemini-4-neon-high` | "neon-high", "neon-high-2" | 2 | $700 |
| gemini-neon-xhigh | `gemini-4-neon-xhigh` | "neon-xhigh", "neon-xhigh-2" | 2 | $1,100 |
| gemini-hydrogen-low | `gemini-4-hydrogen-low` | "hydrogen-low", "hydrogen-low-2" | 2 | $250 |
| gemini-hydrogen-high | `gemini-4-hydrogen-high` | "hydrogen-high", "hydrogen-high-2" | 2 | $400 |
| gemini-hydrogen-xhigh | `gemini-4-hydrogen-xhigh` | "hydrogen-xhigh", "hydrogen-xhigh-2" | 2 | $650 |
| gemini-carbon-low | `gemini-4-carbon-low` | "carbon-low", "carbon-low-2" | 2 | $650 |
| gemini-carbon-high | `gemini-4-carbon-high` | "carbon-high", "carbon-high-2" | 2 | $1,000 |

Carbon has no level xhigh in the CLI. Everything else is as in changes 9 to 11: the same 100 tasks and
seed, blocks of 25 tasks, 4 trials at a time per stage, the agent and its setup, the watch, the stop rule
of change 10, and what the reports must say. The model's level is part of its name, and one session of
the CLI alone with each of the eight names, on 30 Nov 2026 at 05:12 PST, named that model in its first
event and in its step record. The test with the real key of change 10 holds for these stages, because
they differ from the medium stages only in that name.

**Records and caps.** These eight stages write their records to a folder of their own, with a cap of
$5,500 for Google over them, so that their spend does not stop the stages of change 11, whose cap for
Google is $1,500. So the Google spend of all Gemini stages is at most $7,000, out of the $25,000 of
credits.

**Expected cost, a rough estimate.** No session at these levels has run on a task. The caps are the
medium caps times 1 for low, 1.5 for high and 2.5 for xhigh. If the levels cost about those multiples
of the medium estimates of change 11, the eight stages cost about $3,000 together, and the stop rule of
change 10 ends any stage before a block that would take it over its cap.

**At the same time.** The eight stages run on benchmark runner 2 next to the three of change 11, so up to
44 trials run at once on its 32 processors. The time per task of each stage is measured under that load,
and each report says so. A session that the API refuses counts as the usage limit, as before; a script on
the runner then starts its stage again after 15 minutes, and the stage skips the trials that are done.

## Correction, 30 Nov 2026: every Gemini stage runs once on the 100 tasks

This correction was written while the eleven Gemini stages of changes 11 and 12 ran, before anyone read a
result of them. Only their spend, their errors and the notes of their hooks had been read.

**Why.** At about 07:15 PST on 30 Nov 2026 Nils wrote to keep the stages to 100 sessions each, because
the benchmark need not spend that much. By the benchmark's own count, a session had cost on average
$0.20 to $0.55 at the level low of Hydrogen and Neon, $0.43 and $1.22 at medium, $1.29 and $2.60 at high,
$3.77 and $5.95 at xhigh, and $3.73, $4.52 and $5.10 for Carbon at low, medium and high, read at 07:09 PST.
At those rates the eleven stages with two runs would cost about $5,900.

**What changes.** Every Gemini stage keeps only its first run: the setups "neon", "hydrogen" and "carbon",
each once on the 100 tasks. The second runs leave the stage files. To switch, each stage is
stopped and started again on the code of this correction; the stage runner skips the trials that are done.
Sessions that were running when a stage stopped are stopped too and count in no number, and their tasks
run again in the first run. Trials of a second run that ended before the switch stay in the records, are
part of no stage's numbers, and each report gives their count. The caps stay as they are, and by the rates
above the three stages cost about $620 together. "gemini-neon" starts again with the caps of change 11
directly, so the script of change 11 that was to do that when an old cap stopped it is no longer needed.

**The eight level stages of change 12 are stopped.** At 07:15 PST on 30 Nov 2026, on Nils's word, the
eight stages at the levels low, high and xhigh were stopped before they ended. The benchmark is meant to
set Widal.Code against the model's baseline and against the other tools, and a sweep of the levels does
not do that. Their trials stay in their records folder, and they get no report. Only the three stages at
the level medium go on, once on the 100 tasks each, as the model baselines of the Gemini 4 models.

A report of a Gemini stage says in its first lines that it has one run per task, so that a task's result
is one trial and not a mean over runs, and its intervals come from drawing the tasks again only.

## Change 13, 30 Nov 2026: stages may run on a Claude subscription, after a check of 20 sessions

This change was written before any session ran on a subscription. It changes no measure, setup, task or
cap of another stage, and no number of a stage that has ended.

**Why.** On 30 Nov 2026 Nils asked to measure on a Claude subscription, with a token from `claude
setup-token`, so that the stages of the benchmark cost no API money. The benchmark measures Widal.Code
against the plain baseline and against other tools, and the sign-in changes neither the model nor the
setups, so a stage on a subscription measures the same thing as one on the API key.

**What changes.** A stage can name the provider `subscription`. Its command first runs a script of the
runner that exports `CLAUDE_CODE_OAUTH_TOKEN` from the store of the benchmark keys and unsets
`ANTHROPIC_API_KEY`. A session's cost is the one that Claude Code reports at list prices, with no factor
for inference kept in the US, so a report on a subscription says that its dollars are list prices and are
not billed, and does not set its dollars next to those of a stage on the API key. A session that the
plan's limit stops counts as the usage limit, as a refusal of the API account does, and the stage goes on
after the limit resets. The texts of those limits are added to the pattern of the harness.

**The check before any stage.** One baseline setup, Claude Code's default settings, on Claude Sonnet 5.5,
on 20 of the Opus stage's 100 tasks (the first 20 in the order of the seed), 4 sessions at a time. It
counts as a stage of no result: nobody reads its solved tasks or compares its cost. It must show that the
token reaches the container and is on no command line and in no file left behind, that each session
reports a cost and names the model, that no session used an API key, and how many sessions the plan
allows before a limit, and how a limit's text reads if one is reached. If one of these does not hold,
no stage runs on the subscription until a correction says what changes. The stage that measures
Widal.Code against the baseline and the other tools on the subscription is registered on its own after
the check.

## Change 14, 30 Nov 2026: Widal.Code against the baseline and the other tools, on four Claude models, on the subscription

This change was written before any session of its stages ran. It changes no measure, setup, task or cap
of another stage, and no number of a stage that has ended.

**Why.** On 30 Nov 2026 Nils asked to benchmark our own harness against the model's baseline and against
RTK and the other tools, and to run the Anthropic models on the Claude subscription (change 13). The
stage main of 23 Nov set Widal.Code 0.3.1 against RTK, caveman and Headroom on Sonnet 5.5 only, and the
current Widal.Code, with the seven unused tools left out, has never run in the same stage as the other
tools, nor on Opus 5.5 or Fable 5.2.

| Stage | Model | Setups | Tasks | Runs | Cap at list prices |
| --- | --- | --- | --- | --- | --- |
| sub-sonnet | Claude Sonnet 5.5 | baseline, widal, rtk, caveman, headroom | the Opus stage's 100 | 1 | $300 |
| sub-opus | Claude Opus 5.5 | the same | the same | 1 | $1,000 |
| sub-haiku | Claude Haiku 5.5 | the same | the same | 1 | $100 |
| sub-fable | Claude Fable 5.2 | the same | the same | 1 | $3,000 |

- "baseline" is Claude Code's default settings and the reference of each stage. "widal" is a copy of
  the setup of the stages current and confirm (the current Widal.Code: the seven unused tools left out,
  and its hooks). "rtk", "caveman" and "headroom" are the setups of the stage main (RTK 1.2.1, caveman
  4.1.0, Headroom 0.37.0), so each report says that these are the versions of 23 Nov 2026. Headroom is
  reported and not ranked, as in main.
- Each model runs at Claude Code's default effort, as every baseline does.
- One run of each setup on each of the 100 tasks (Nils: 100 sessions per setup), 4 sessions at a time per
  setup, blocks of 25 tasks, the same seed, so the five setups of a block run at the same time.
- The stages run one after another in the order of the table, each with its records in a folder of its
  own. A session that the plan's limit stops counts as the usage limit, and a script starts the stage
  again 15 minutes later until the limit has reset.
- The measures are those of the stage main: total cost against the baseline with its 95% interval from
  drawing the tasks again, and the share of tasks solved, in points. A saving counts as proven when the
  whole interval lies below zero; a setup keeps quality when the lower end of the solved difference is
  above minus 3 points. With one run, a task's result is one session.
- Cost is the one Claude Code reports, at list prices, and is not billed (change 13). No dollar of these
  stages is set next to a stage on the API key.
- While a stage runs, only its progress, its errors and its spend show, on the live dashboard too; no
  cost or solved share per setup is read before it ends.
- If the subscription refuses a model that is not a limit (for example a model that the plan does not
  offer), that stage does not run and its report says so.

**Start.** The stages start when the check of change 13 has passed, and it has. It ran on 30 Nov 2026 from
07:57 to 09:11 PST on the 20 tasks, 4 sessions at a time:

- 19 of the 20 sessions ran. Each reported a cost (from $0.04 to $0.44 at list prices, $3.39 for all 20)
  and named the model `claude-sonnet-5-5`, and Claude Code's own `apiKeySource` was `none` in each, so
  no API key was used.
- No command line on the runner held the token in any second of the check, and no file of its jobs or
  records holds it.
- One session (a task of SWE-bench Pro on `gravitational/teleport`) failed while the agent installed,
  before Claude Code started: the task image's Debian mirror answered "404 Not Found" for old packages.
  The harness filed it as an error of the harness, which counts in no number and runs again. One more
  session reached the task's time limit and counts as a normal result.
- No session reached a limit of the plan, so the text of a limit and the pace that the plan allows are
  not known yet. The stages read them as they run.

## Correction, 30 Nov 2026: Headroom leaves the stages of change 14

This correction was written while the stage "sub-sonnet" ran its first block, before anyone read a
result of it. Only its progress and its errors had been read.

**What was seen.** All 25 sessions of the setup "headroom" in the first block of "sub-sonnet" ended
without an answer of the model. Claude Code reached Headroom's proxy, and the proxy could not reach the
API: the session's result is "API Error: No internet route ... (EHOSTUNREACH)", after about 200 seconds,
with no cost. Every session of the four other setups ran. Headroom forwards Claude Code's requests itself,
and with a subscription token instead of an API key its proxy does not reach Anthropic in this setup. The
harness filed each such session as an error of the harness, which counts in no number, and more than a
tenth of a block's sessions failing that way stops a stage.

**What changes.** The setup "headroom" leaves the four stages of change 14. Headroom was reported and not
ranked in the stage main, and no measure of change 14 depends on it. Its 25 sessions stay in the records
of "sub-sonnet" and count in no number. "sub-sonnet" goes on from where the stop rule ends it, with the
four setups baseline, widal, rtk and caveman, and skips the sessions that are done. The reports say that
Headroom was not measured on the subscription and why.

## Correction, 30 Nov 2026: "sub-opus" started before "sub-sonnet" ended, and both run at the same time

This correction was written while "sub-sonnet" and "sub-opus" ran, before anyone read a result of them.

The stop rule ended "sub-sonnet" after its first block at 10:57 PST, as the correction that took Headroom
out expected: 29 of the block's 125 sessions were errors of the harness, 25 of them Headroom's. The script
that keeps a stage going starts a stage again only after a usage limit or a cap, so the chain went on to
"sub-opus", which started at 10:57 PST. "sub-sonnet" was started again by hand at 11:05 PST and runs next
to "sub-opus", each with 4 sessions at a time per setup. To start it again, the 25 records of Headroom were
moved out of the records folder of "sub-sonnet" into a folder of their own beside it, because the stop rule
counted them as errors of the harness of the stage; they are kept and count in no number, as before.

The order of the stages changes nothing that they measure: each stage sets its setups against its own
baseline on the same tasks. The time per task of both stages is measured with both running on one machine,
and each report says so. "sub-haiku" and "sub-fable" follow "sub-opus" as planned.

## Correction, 30 Nov 2026: the subscription's limit ends a session as ApiRateLimitError, which counts as the usage limit

This correction was written after "sub-sonnet" and "sub-opus" were stopped at 11:44 PST, before anyone read
a result of them.

**What was seen.** From 11:25 PST on, every session of both stages ended with Harbor's exception
`ApiRateLimitError`: the plan's limit was reached. Nils's own Claude Code met the same limit, so both stages
were stopped by hand. The harness knew the texts of the limit (change 13) but not this exception. A
session that it ended before spending anything was filed as an error of the harness (76 sessions), which
counts in no number. A session that it ended after spending was filed as a normal result with an error
(5 of "sub-sonnet" and 12 of "sub-opus"), which would have counted as an unsolved task.

**What changes.** The pattern of the usage limit also takes `ApiRateLimitError`, so such a session counts in
no number and runs again, as the usage limit does on the API key. The records of both stages are marked
again with `node bench/harbor.mjs mark-usage-limit` (after a copy of each folder is kept), so the 17
sessions are marked as the usage limit and their tasks run again. The stages go on only after the plan's
limit has reset and only as Nils decides, because his own work runs on the same plan.

## Change 15, 30 Nov 2026: Widal.Code against the model alone, for every Gemini 4 model and thinking level

This change was written before any session of its stages ran, and before anyone read a result of a Gemini
stage. It changes no measure, setup, task or cap of another stage, and no number of a stage that has ended.

**Why.** The Gemini stages of changes 9 to 12 ran the model alone. They were stopped on 30 Nov 2026 at
07:18 PST, because they had no Widal.Code setup, and their records are not reused: no trial of theirs is
part of the stages below. On 30 Nov 2026 Nils asked for Gemini to be measured the same way as Claude: the
model's own baseline, and Widal.Code against it, in one stage on the same tasks, for every Gemini 4 model
and every thinking level that the Antigravity CLI offers. Widal has $25,000 of Gemini credits.

**The stages.** One stage per model and level. The levels are the ones change 10 read from `agy models`
(release 1.5.20, 30 Nov 2026): low, medium and high for each of the three models, and xhigh for Neon and
Hydrogen. Carbon has no level xhigh in the CLI (change 12). Argon leaves the CLI and the Gemini 3.x models
are of the generation before, so they get no stage (change 10).

| Stage | Model in the CLI | Estimate | Cap |
| --- | --- | --- | --- |
| gemini-widal-hydrogen-low | `gemini-4-hydrogen-low` | $42 | $100 |
| gemini-widal-hydrogen-medium | `gemini-4-hydrogen-medium` | $84 | $200 |
| gemini-widal-hydrogen-high | `gemini-4-hydrogen-high` | $290 | $600 |
| gemini-widal-hydrogen-xhigh | `gemini-4-hydrogen-xhigh` | $720 | $1,450 |
| gemini-widal-neon-low | `gemini-4-neon-low` | $110 | $250 |
| gemini-widal-neon-medium | `gemini-4-neon-medium` | $240 | $500 |
| gemini-widal-neon-high | `gemini-4-neon-high` | $516 | $1,050 |
| gemini-widal-neon-xhigh | `gemini-4-neon-xhigh` | $884 | $1,800 |
| gemini-widal-carbon-low | `gemini-4-carbon-low` | $858 | $1,750 |
| gemini-widal-carbon-medium | `gemini-4-carbon-medium` | $888 | $1,800 |
| gemini-widal-carbon-high | `gemini-4-carbon-high` | $866 | $1,750 |
| All eleven | | $5,498 | $11,250 |

Each stage has two setups, "gw-<model>-<level>-baseline" (the reference) and "gw-<model>-<level>-widal",
each once on each of the Opus stage's 100 tasks: 100 sessions per setup, 200 per stage, paired by task. The
tasks are the same as in the Opus 5.5 stage and in the stages of 30 Nov 2026 (the checksum of their list
is ea8ab6638d4f9538, as the runner's scripts compute it), in the same order, with the same seed 20261122,
so the blocks of 25 tasks are the same too. Both setups of a block run at the same time, with 4 sessions
at a time each. Everything else is as in changes 9 and 10 and their corrections: the Antigravity CLI
1.5.20 signed in with a Gemini API key, the agent `bench/harbor/antigravity_setup_agent.py`, GitHub blocked
in the session, web access off in the settings and by the hook, the tokens of the output and of each
subagent's step record, the prices of changes 9 and 10 (a trial of Carbon at the price from 1 Dec 2026),
a refusal of the API as the usage limit, and the stop rules with the forecast of change 10. The stage names
start with "gemini-widal-" and the setup ids with "gw-", so they never clash with the stopped stages, and
the records go to a folder of their own (`/opt/bench/gemini-widal/v1`), so the cap for Google counts these
stages alone.

**The two setups.** The baseline is the model alone, as in the stopped stages: the CLI as Harbor starts
it, GitHub blocked and web access off. The Widal.Code setup is the same, and Widal.Code is set up in the
container as a person sets it up, with `widal connect` (the field "widalCode" of the setup, described at
the top of the agent's file):

1. The setup uploads the runner's checkout of this repository, which is at the stage's commit, into the
   container.
2. Widal.Code needs Node 22 or newer. When the image has one on its PATH, Widal.Code runs on it. Else Node
   24.22.3, a long-term support release, is installed from nodejs.org into a folder of its own, checked by
   its SHA-256, and the first line of Widal.Code's command names it. The PATH stays as it was, so the
   session and the verifier find the image's own Node, or none, as in the baseline.
3. `widal connect` runs as the user of the session, after the agent has written its hooks file, so the
   hooks of the web-off stay next to Widal.Code's. The agent then reads what `widal connect` wrote and
   fails the setup, before the session and before any spend, when the hooks file lacks one of the entries
   `widal-push-gate`, `widal-output-cap` and `widal-read-cap`, or the settings lack Widal.Code's status
   line. Harbor writes the CLI's settings again just before the session, so the agent adds that status
   line to them.
4. Each trial keeps notes next to the session's output. `widal-setup.txt` says which Node runs Widal.Code
   and what `widal connect` printed. `widal-check.txt` gets one line at the start of each session and of
   each subagent, such as `WIDAL_AT_START hooks=widal-output-cap,widal-push-gate,widal-read-cap
   statusline=yes`: the
   entries of Widal.Code that the hooks file held then, and whether the settings named its status line.
   `widal-records/` holds what Widal.Code recorded of the session.

The Widal.Code setup needs the commits that added the cap on shell output and the cap on file reads (the
merge commits `614802c` of pull request 64 and `3266e24` of pull request 66, Linear HER-555), and the merge
commit of this change, which lets `widal connect` set up the CLI on a computer where Claude Code never ran
(no folder `~/.claude`, as in a task's container), or later. Before the first block the stage runner runs
`widal connect` of the Widal.Code that the setup uploads, in a home folder of its own, and refuses to
start when it does not write the three entries and the status line.

**What Widal.Code does in the CLI.**

- The cap on shell output. A hook before each call of `run_command` rewrites the command so that
  Widal.Code's runner runs it. The model then gets at most 10,000 characters of the output as it comes,
  and for a longer output a line with the place of a file that holds all of it, and its last 2,000
  characters.
- The cap on file reads. A hook before each call of `read_file` shortens a read of more than 200 lines to
  its first 200. The CLI tells the model that the range was changed, so it can ask for the next lines.
- The status line. It records the tokens of each conversation in Widal.Code's own files and changes
  nothing the model sees. Whether the CLI runs its status line in a session without a terminal, as Harbor
  starts it, is not known. The copy in `widal-records/` shows it, and a report says so.
- The check before a push. While a high risk that Widal.Code's security checks found is open in the
  repository, a hook answers a `git push` with `force_ask`, so the CLI asks the person. GitHub is blocked
  in these sessions, so a push cannot reach it. What the CLI does with `force_ask` when no person is in
  the session is not known. A report counts the push commands of the sessions and how each ended.

**What Widal.Code cannot do in the CLI.** No setting takes a tool out of the model's list (correction of
29 Nov 2026), so the Claude Code default of leaving out unused tools has no counterpart here. The thinking
level is part of the model's name and is fixed by the stage, so a change of the level is not part of the
Widal.Code setup. The comparison across levels below serves that advice instead.

**Primary measure.** As in change 14, within each stage: the total cost of Widal.Code against the
baseline, as the ratio of the totals over the tasks both ran, with its 95% interval from drawing the tasks
again (10,000 draws, seed 1). A saving counts as proven when the whole interval lies below no change. The
check of quality is the difference in the share of tasks solved (Widal.Code minus the baseline, paired by
task), in points: Widal.Code keeps quality when the lower end of its 95% interval is above minus 3 points
(question 2). Each stage is reported on its own, all eleven of them, and none gets more weight because its
result is better. With one run, a task's result is one session, and each report says so in its first
lines. Also reported: the cost per solved task, the time per task, output tokens, how many commands the cap
on shell output rewrote and how many outputs it cut, how many reads the cap on file reads shortened, and
the Node that ran Widal.Code in each trial.

**Across models and levels.** The comparison of the eleven baselines with each other, and of the eleven
Widal.Code setups with each other, is descriptive: the share solved, the cost per task and per solved task,
side by side with their intervals, and no test between them. It serves Widal.Code's choice or advice of
model and effort level (Linear HER-442). A difference between two of them is one of the model at that
level in the CLI, on these tasks.

**Watch while a stage runs.** The watch of changes 9 and 10 stays: a session that started with no line
`HOOKS_LOADED`, or a call of a web tool that ran, stops the stage. In addition, a session of the
Widal.Code setup that started without a line `WIDAL_AT_START` that names `widal-output-cap`,
`widal-push-gate` and `widal-read-cap` with `statusline=yes` counts in no number, is listed, and stops the
stage until the cause is found. A Widal.Code setup that failed before its session is an error of the harness, which counts in no
number and runs again, and more than a tenth of a block's trials failing that way stops the stage. A task
whose image cannot run Widal.Code's Node (no build for its processor, or musl in place of glibc) fails that
way each time. It is left out of its stage in both setups and listed.

**Cost and caps.** The estimate of a stage is its 200 sessions at the cost per ended session measured in
the stopped stages, at Google's list prices: Neon $0.55 at low, $1.20 at medium, $2.58 at high and $4.42 at
xhigh; Hydrogen $0.21, $0.42, $1.45 and $3.60; Carbon $4.29, $4.44 and $4.33 at low, medium and high. The
Widal.Code setup is estimated at the same cost as the baseline. These costs come from the sessions that
ended first, which tend to be shorter, so the real costs may be higher. Each cap is twice its estimate,
rounded up to the next $50. The cap for Google over the eleven stages is their sum, $11,250, less than half
of the $25,000 of credits. A stage stops at 90% of its
cap, and before a block that would take it over its cap at its mean cost per trial so far.

**How they run.** `bench/harbor/v1-gemini-widal/make.sh` writes the eleven stage files from the committed
task list and file of setups, with `bench/harbor-make-stage.mjs`. Each stage runs with `node
bench/harbor-stage.mjs --config bench/harbor/v1-gemini-widal/stages/<stage>.json` from the runner's
checkout at `/opt/bench/widal-code-gemini-widal`, which must be clean and at the merge commit of this
change or later. The cheaper models go first: Hydrogen, then Neon, then Carbon. Which stages run at the
same time is left to the person who runs them, at most four at once on one runner. Each report says which
stages ran beside it, because the time per task is measured under that load.

**Checked so far.** With tests on the stand-in for Harbor's Antigravity agent and a made-up container:
the order of the steps, the hooks file with the check, the settings of the session with the status line,
and a setup that fails before its session when an entry or the status line is missing. In a real shell:
the choice and the install of Node with its checksum (a made-up build), a wrong checksum that stops the
install and changes nothing, and `widal connect` of this repository's code in an empty home folder, which
keeps the web-off and writes the three entries and the status line, and the line of `widal-check.txt`
before and after it. The tests did not run on Harbor's own agent, in a real container, or with a real key.

**Checked before the first trial of a stage.** The agent's tests run on the runner with its own Harbor
(`HARBOR_PYTHON=<its python> node --test test/bench-harbor-antigravity-setup-agent.test.mjs`). Then both
setups run on four tasks, one of each task set, in real containers and outside any stage, with a made-up
key, so that no model answers and nothing is spent. They must show that Node and Widal.Code install in
the task images, that `widal connect` writes the three entries, that the line `WIDAL_AT_START` names
them with `statusline=yes` for the Widal.Code setup, and that the settings of its session hold the status
line, while the baseline shows none of this. That the caps change a call can only be seen when a model
calls a tool, so the first trials of the first stage are read for it, together with the spend and the
errors. If no command or read of the Widal.Code setup was changed in its first block, the stage is
stopped.
If one of these checks does not hold, the stages do not start or go on, and a correction here says what
changes.

## Change 16, 30 Nov 2026: Widal.Code against Codex alone, for GPT-6.2 Sol and GPT-6.2 Astra at every effort level of Codex

This change was written before any session of its stages ran, and before anyone read a result of a stage
with Widal.Code in Codex. It changes no measure, setup, task or cap of another stage, and no number of a
stage that has ended.

**Why.** The OpenAI stages of change 2 ("openai-sol" and "openai-astra", which ran on 23 and 24 Nov 2026)
ran each model alone in Codex, because Widal.Code then changed nothing in a Codex session. Since pull
request 65 (merge commit `4865728`), `widal connect` sets a cap on tool output in Codex. On 30 Nov 2026 Nils
asked for all models and their variations to be measured, in the same way as Claude and Gemini: the
model's own baseline, and Widal.Code against it, in one stage on the same tasks.

**The stages.** One stage per model and effort level, in the order in which they run, the cheapest first:

| Stage | Model | Effort level in Codex | Estimate | Cap |
| --- | --- | --- | --- | --- |
| codex-widal-sol-low | `gpt-6.2-sol` | low | $42 | $70 |
| codex-widal-sol-medium | `gpt-6.2-sol` | medium | $88 | $140 |
| codex-widal-astra-low | `gpt-6.2-astra` | low | $116 | $180 |
| codex-widal-sol-high | `gpt-6.2-sol` | high | $244 | $370 |
| codex-widal-astra-medium | `gpt-6.2-astra` | medium | $244 | $370 |
| codex-widal-sol-xhigh | `gpt-6.2-sol` | xhigh | $530 | $800 |
| codex-widal-astra-high | `gpt-6.2-astra` | high | $672 | $1,050 |
| codex-widal-astra-xhigh | `gpt-6.2-astra` | xhigh | $1,462 | $2,200 |
| codex-widal-sol-max | `gpt-6.2-sol` | max | $1,500 | $2,250 |
| codex-widal-sol-ultra | `gpt-6.2-sol` | ultra | $1,500 | $2,250 |
| codex-widal-astra-max | `gpt-6.2-astra` | max | $4,142 | $6,250 |
| codex-widal-astra-ultra | `gpt-6.2-astra` | ultra | $4,142 | $6,250 |
| All twelve | | | $14,682 | $22,180 |

Each stage has two setups, "cw-<model>-<level>-baseline" (the reference) and "cw-<model>-<level>-widal",
each once on each of the Opus stage's 100 tasks: 100 sessions per setup, 200 per stage, paired by task. The
tasks are the same as in the Opus 5.5 stage and in the stages of change 15 (the checksum of their list is
ea8ab6638d4f9538), in the same order, with the same seed 20261122, so the blocks of 25 tasks are the same
too. Both setups of a block run at the same time, with 4 sessions at a time each. Everything else is as in
change 2 and its corrections: Codex 0.171.0, the version that ran on 23 and 24 Nov 2026, named so that
Harbor does not install a newer one; the agent `bench/harbor/codex_setup_agent.py` on Harbor 0.27.0; GitHub
blocked in the session and the block checked; web search off; the key in a file in the container and on no
command line (correction of 28 Nov 2026); no limit on the spend of one session; a trial priced from its
tokens at OpenAI's list prices as Widal.Code knows them (per million tokens: GPT-6.2 Sol $2 input, $0.10
read from the cache, $10 output; GPT-6.2 Astra $8, $0.40 and $40, from OpenAI's announcement read on 22 Nov
2026); a refusal of the API for too little credit or too many requests as the usage limit; and the stop
rules with the forecast of change 10. The stage names start with "codex-widal-" and the setup ids with
"cw-", so they never clash with the stages of change 2, and the records go to a folder of their own
(`/opt/bench/codex-widal/v1`), so the cap for OpenAI counts these twelve stages together.

**The levels.** Codex 0.171.0 lists six effort levels for both models in its list of models
(`codex-rs/models-manager/models.json`): low, which is their default in Codex, medium, high, xhigh, max and
ultra. The stages of change 2 set no level, so Codex ran its default, which is low in that list. Each stage
here names its level. Harbor passes it to Codex as `-c model_reasoning_effort=<level>`, except ultra, which
Harbor 0.27.0 does not know: the agent writes `model_reasoning_effort = "ultra"` into Codex's settings file
instead, where Codex reads it in the same way. Ultra is a level of Codex and not of the API. Codex sends the
model's level for work with subagents, which is xhigh for both models, and tells the model that it may hand
parts of the task to subagents of its own (`resolve_reasoning_effort` in
`codex-rs/protocol/src/openai_models/reasoning_effort.rs`, and `codex-rs/core/src/session/multi_agents.rs`).
OpenAI's own pages on the models were not read for this change. The levels come from Codex's list.

**The two setups.** The baseline is Codex alone, as in change 2, with its level named. The Widal.Code setup
is the same, and Widal.Code is set up in the container as a person sets it up, with `widal connect`:

1. The setup uploads the runner's checkout of this repository, which is at the stage's commit, into the
   container (`/opt/widal-code`).
2. Harbor writes Codex's settings file (`$CODEX_HOME/config.toml`) anew at the start of each session, so a
   change made at the install would be lost. So the agent runs the setup's steps before the session (the
   field `beforeSession`) right after Harbor wrote that file, as the user of the session, with
   `CODEX_HOME` set and no key, and before Codex is signed in. The steps are `widal connect`, and then a
   check that prints the value of `tool_output_token_limit` in that file and fails when it is not 2500.
3. A step that fails ends the trial before the session, so it spends nothing. Before the first block the
   stage runner runs the same steps once on its own machine, with a settings file as Harbor writes it, and
   refuses to start when one fails, so that no trial runs a Widal.Code from before the cap.
4. Each trial keeps two notes next to the session's output, the baseline's too: `before-session.txt`, with
   each step and what it printed, and `codex-config-at-start.toml`, a copy of Codex's settings file as the
   session started.

Widal.Code needs Node 22 or newer. Harbor's Codex install puts Node 22 in the container with nvm, except in
an image with musl in place of glibc, where it uses the image's own Node. The steps load nvm's Node first,
as Harbor's command for the session does. The Widal.Code setup needs the merge commit `4865728` of pull
request 65 (the cap), the merge commit `0eeb785` of change 15 (with which `widal connect` works on a
computer where Claude Code never ran, as in a task's container), and the merge commit of this change, or
later.

**What Widal.Code does in Codex.** One setting: `tool_output_token_limit = 2500` at the top of Codex's
`config.toml`. Codex then keeps at most 2,500 tokens, about 10,000 characters, of each tool's output in the
context: the start and the end, with a line `…N tokens truncated…` in place of the middle
(`codex-rs/utils/string/src/truncate.rs`). Without the setting it keeps 10,000 tokens, about 40,000
characters, the limit that every model has in Codex 0.171.0's list. The cap covers the output of every tool,
also the output of the shell commands with which Codex reads files, so the model may run more commands to
read the part it needs. `widal connect` also writes Claude Code's settings and links of its own command in
the container, which Codex does not read.

**What Widal.Code cannot do in Codex.**

- No hook. Codex's hook before a tool call could rewrite a shell command, as Widal.Code does in the
  Antigravity CLI, but Codex checks its approval rules and sandbox against the command after the rewrite,
  and runs a new hook only after a person has trusted it (pull request 65). So nothing saves the whole of a
  long output to a file, as Claude Code does.
- No change of the model, the effort level, the tools or the prompt. The effort level is fixed by the stage.
  `widal advise` proposes changes to Claude Code's settings only, which a Codex session does not read, so
  the Widal.Code setup has no step of advice.
- A value after `-c` on Codex's command line, in a profile file or in a trusted project's settings wins
  over the one in `config.toml`. Harbor passes only the effort level and the web search with `-c`.
- Codex can download a newer list of models from OpenAI, with other limits than the 10,000 tokens of its
  own list. The baseline then keeps what that list says.

**Primary measure.** As in changes 14 and 15, within each stage: the total cost of Widal.Code against the
baseline, as the ratio of the totals over the tasks both ran, with its 95% interval from drawing the tasks
again (10,000 draws, seed 1). A saving counts as proven when the whole interval lies below no change. The
check of quality is the difference in the share of tasks solved (Widal.Code minus the baseline, paired by
task), in points: Widal.Code keeps quality when the lower end of its 95% interval is above minus 3 points
(question 2). Each stage is reported on its own, all twelve of them, and none gets more weight because its
result is better. With one run, a task's result is one session, and each report says so in its first lines.
Also reported: the cost per solved task, the time per task, output tokens, the number of tool calls, and how
many tool outputs Codex cut in each setup, from the marker `tokens truncated` in the session files that Harbor
keeps. Whether those files hold the output as the model got it, with the marker, is not known yet. If they
do not, the report says so and gives no count.

**Across models and levels.** The comparison of the twelve baselines with each other, and of the twelve
Widal.Code setups with each other, is descriptive: the share solved, the cost per task and per solved task,
side by side with their intervals, and no test between them. It serves Widal.Code's choice or advice of
model and effort level (Linear HER-442). A difference between two of them is one of the model at that level
in Codex, on these tasks. The stages of change 2 ran at Codex's default level with another key and another
version of the setups, so they are not part of this comparison.

**Watch while a stage runs.** A trial of the Widal.Code setup whose `codex-config-at-start.toml` does not hold
`tool_output_token_limit = 2500`, or a trial of the baseline whose note holds that key, counts in no number,
is listed, and stops the stage until the cause is found. A Widal.Code setup that failed before its session is
an error of the harness, which counts in no number and runs again, and more than a tenth of a block's trials
failing that way stops the stage. A task whose image cannot run Widal.Code (a Node older than 22, for
example) fails that way each time. It is left out of its stage in both setups and listed.

**Cost and caps.** The estimate of a stage is its 200 sessions at a cost per session made in three steps,
at OpenAI's list prices. These are estimates, not measures:

- Low: the cost per session measured in the stages of change 2, at Codex's default level, which is low:
  $0.21 for GPT-6.2 Sol and $0.58 for GPT-6.2 Astra.
- Medium, high and xhigh: low times the step that the stopped Gemini stages of change 12 measured between
  their levels, at Google's list prices, as the mean of Neon and Hydrogen: 2.1 for medium (Neon $1.20 against
  $0.55, Hydrogen $0.42 against $0.21), 5.8 for high ($2.58 and $1.45) and 12.6 for xhigh ($4.42 and $3.60).
  No session of Codex has run at these levels for this benchmark. Those Gemini costs come from the sessions
  that ended first, which tend to be shorter, so the real costs may be higher.
- Max and ultra: no session of this kind has run at these levels with any model. Max is estimated at 2.83
  times xhigh, the step from xhigh to max in the cost of one call of GPT-6.2 Sol that a published test
  measured (computingforgeeks.com, read on 30 Nov 2026: 5.47 and 15.5 times the call at low). Ultra sends
  the level xhigh and adds subagents, whose cost is not known, so it is estimated as max.

The Widal.Code setup is estimated at the same cost as the baseline. Each cap is at least 1.5 times its
estimate, rounded up. The higher levels also take longer. A session that reaches a task's time limit counts
as not solved, in both setups alike, and each report gives their number per setup. The cap for OpenAI over
the twelve stages is $18,000, about 1.2 times their estimates together. A stage stops at 90% of its cap, and
before a block that would take it, or OpenAI's spend over the twelve, over its cap at its mean cost per
trial so far. Because the cheapest stages run first, the stages of GPT-6.2 Astra at max and ultra, which are
more than half of the estimate, are the first that the cap for OpenAI would end. Nobody has read the balance
or the limits of the key below. When the API refuses for too little credit or too many requests, the stage
stops after its block, and the trial runs again when the stage goes on.

**The key.** The stage files name the OpenAI key by its name in the benchmark's key store:
`"keyNames": {"openai": "/widal-bench/openai-api-key-2026-11-30"}`, the key stored on 30 Nov 2026. The stage
runner starts Harbor through `bench/with-stored-key.sh`, which reads that key from AWS Systems Manager
Parameter Store and gives it to Harbor in its environment, and on no command line. A new key needs a new name
in the stage files and no change of code. The stages of change 2 used `/opt/bench/with-openai.sh`, a script
of the runner that reads `/widal-bench/openai-api-key`.

**How they run.** `bench/harbor/v1-codex-widal/make.sh` writes the twelve stage files from the committed task
list and file of setups, with `bench/harbor-make-stage.mjs`. Each stage runs with `node
bench/harbor-stage.mjs --config bench/harbor/v1-codex-widal/stages/<stage>.json` from the runner's checkout
at `/opt/bench/widal-code-codex-widal`, which must be clean and at the merge commit of this change or later.
The stages start in the order of the table. Which stages run at the same time is left to the person who runs
them, at most four stages of any change at once on one runner. Each report says which stages ran beside it,
because the time per task is measured under that load.

**Checked so far.** With tests on the stand-in for Harbor's Codex agent and on Harbor 0.27.0's own Codex
agent, with a made-up container: the order of the steps (Codex's settings written, the notes started,
`widal connect`, the check, the copy of the settings, then the sign-in and the session), no key in the steps,
a failed step that ends the trial before the sign-in, the level ultra in the settings file and no level on
the command line, and the level low on the command line. In a real shell: `widal connect` of this repository's
code in a home folder with Codex's folder alone and the settings as Harbor writes them sets the cap, and the
check fails before it and passes after it; `bench/with-stored-key.sh` and the stage runner with "keyNames",
with a made-up `aws` and a made-up Harbor. No real container, no real key and no Codex session ran.

**Checked before the first trial of a stage.** The agent's tests run on the runner with its own Harbor
(`HARBOR_PYTHON=<its python> node --test test/bench-harbor-codex-setup-agent.test.mjs`). Then both setups run
on four tasks, one of each task set, in real containers and outside any stage, with a made-up key, so that no
model answers and nothing is spent. They must show that Codex 0.171.0 and its Node install in the task images,
that `widal connect` and the check pass for the Widal.Code setup and its `codex-config-at-start.toml` holds
the cap, that the baseline's note has no cap, that GitHub is blocked, that no command line of the runner holds
the key, and that the file of keys is gone after the session. This is also the first run in real containers of
the key file of Codex sessions, which the correction of 28 Nov 2026 asks for. That the cap changes what the
model gets can only be seen when a model calls a tool, so the first trials of the first stage are read for it,
together with the spend and the errors. If the session files of the Widal.Code setup's first block show no
cut output, the stage is stopped until it is known why: no output was longer than the cap, or the cap did not
act. If one of these checks does not hold, the stages do not start or go on, and a correction here says what
changes.

## Correction, 30 Nov 2026: what a review of change 15 found, before any of its sessions ran

This correction was written before any session of the stages of change 15 ran, and before anyone read a
result of a Gemini stage. A review of change 15 found three problems that could bias every one of its
stages, and several smaller ones. This correction says what changes. It changes no task, setup name, cap,
measure or records folder of change 15, and nothing of change 16.

**The shell of the cap on shell output.** The cap runs each command of the Antigravity CLI through
Widal.Code's runner. The runner used `$SHELL`, else `/bin/sh`. In a task's container `$SHELL` is not set:
Harbor starts each command with `bash -c`, which does not export it, and Docker sets none. So the runner
would have run every command with `/bin/sh`, which is dash on Debian and Ubuntu images. The CLI itself runs
its commands with bash there. In the sessions with a real key of 30 Nov 2026, in a Debian container
(`debian:bookworm-slim`), the CLI described its tool to the model as "Operating System: linux. Shell: bash",
and its database of each conversation named the shell "bash" in its settings and in each command it ran.
A command that uses what only bash has (`source`, `[[ ]]`, `set -o pipefail`, `{1..3}`, `echo -e`) would
then have failed in the Widal.Code setup only. Since commit `e8920c7` the runner uses `$SHELL`, else bash
from the PATH, else `/bin/sh`. Tests run such commands under the cap and with bash alone, and compare the
output. Not known: whether the CLI starts bash with options or a setup script of its own. The runner's bash
gets the same environment, but not functions or aliases that only the CLI's shell knows.

One more difference stays, because it is part of the cap as a person gets it. The CLI runs a command in a
terminal: the outputs in its step records end their lines with `\r\n`, as a terminal writes them. Under the
cap the command writes into a pipe, as the README says. A program that looks for a terminal can print other
text there (`ls` without `-l` prints one name per line, and progress bars and colours are left out).

Each record of a trial of the CLI now counts the results of shell commands in its step records, and those
whose output shows that the shell could not run the command ("command not found", ": not found", "syntax
error", "bad substitution"). The status file shows both counts per setup, for the baseline and for the
Widal.Code setup.

**The cap on file reads, and the name `view_file`.** The CLI 1.5.20 carries a guide to hooks in its own
program. It says that a matcher is matched against a tool name made from the step's type, lowercased and
without its prefix `CORTEX_STEP_TYPE_`, and it gives the example `"run_command\|view_file"`. A file read is
the step `VIEW_FILE`: the list of tools at the start of a session names `view_file` and no `read_file`,
while the model calls the tool `read_file`. So the entry `widal-read-cap`, which matched `read_file` alone,
may never have matched, and the cap on file reads may never have acted. Since commit `e8920c7` the entry
matches `read_file|view_file`, and the hook acts on both names and takes the file from `Path` or
`AbsolutePath`. Which name, and which name of the path, the hook's input carries has not been seen yet.

Change 15 says that "the CLI tells the model that the range was changed". That is what the CLI's guide to
hooks says (the result of a call whose arguments a hook rewrote "is prefixed with a notice telling the agent
that a hook rewrote them"). Nobody has seen that notice in a session yet.

**Each cap is checked on its own.** Since commit `e8920c7` Widal.Code notes each act of a cap in
`~/.widal/antigravity/caps.log`: the time, the conversation id and the event, nothing of the command or
the file. The agent copies it to the trial's `widal-records/`. Each record of the Widal.Code setup keeps
how many commands the hook rewrote, how many the runner ran, how many outputs it cut and how many reads the
hook shortened. Each record of the CLI also keeps how many read results in its step records name their lines
("Showing lines 1-200 of 900", the CLI's own words for a read), and how many of those showed more than 200
lines. Whether every read result names its lines is not known. A count of no reads means that the count
found none, and the step records are read by a person.

The stage runner stops a stage once its Widal.Code setup has trials that count (after the first block),
and before any later block, when one of these holds:

- Widal.Code's runner ran no command: the CLI did not run the rewritten commands, or the hook never acted.
- The hook of the cap on file reads shortened no read.
- A read of the Widal.Code setup showed more than 200 lines: the CLI did not apply the shortened range.

This replaces the sentence of change 15 "If no command or read of the Widal.Code setup was changed in its
first block, the stage is stopped", which stopped a stage only when neither cap acted.

**The first stage runs alone.** `gemini-widal-hydrogen-low` runs first and alone. No other stage of change
15 starts before a person has read its first block (50 sessions, about $10 by the estimate below) and has
written down in the record of the run what it showed: the counts of the status file; in the step records
of a few trials of the Widal.Code setup, a shortened read with the CLI's notice and a cut output with
Widal.Code's line; the commands with a shell error in both setups, side by side; whether Widal.Code's status
line wrote records in `widal-records/`; the push commands and how each ended; and any tool or instruction
in the step records that came from `~/.claude`. If one of these does not hold, no other stage starts, and a
correction here says what changes. After that, at most four stages run at the same time, as change 15 says.

**A session without Widal.Code connected stops the stage.** The stage runner reads `widal-check.txt` of each
trial of the Widal.Code setup when it imports the trial. A trial with no line `WIDAL_AT_START`, or with a
line that lacks `widal-push-gate`, `widal-output-cap`, `widal-read-cap` or `statusline=yes`, ends on the
error of the harness `WidalNotConnected`. It counts in no number, the report lists it, and the stage stops
after its block. This was a script on the runner, outside this repository, and is now part of the stage
runner (`bench/harbor.mjs` and `bench/harbor-stage.mjs`).

**One commit of Widal.Code for all eleven stages.** Change 15 let the runner's checkout be "at the merge
commit of this change or later", and nothing checked it. So the eleven stages could have run different
versions of Widal.Code over several days, and no record would show it. Now every stage file names one
commit, `e8920c7b2dc0979b7477d79fe7cd21168637451d` (`widalCodeCommit`, written by `make.sh`). It is the
commit of this correction that carries its changes to Widal.Code. The stage runner refuses to start, and
stops before a block, when the checkout that the setup uploads is not the top folder of a git checkout, has
a change that is not committed or a file that git does not track, does not hold that commit, or has other
files of Widal.Code (`cli`, `src`, `package.json` and `assets`) than that commit. A later commit of main that
changes only the benchmark, its tests or the notes passes, so that a fix of the harness does not change what
is measured. Each record of the Widal.Code setup keeps the commit and the commit that the checkout was at,
and the status file names the commit. The runner's checkout must be at the merge commit of this correction
or later, because the checks are part of it.

**What reaches the container.** The setup now uploads only the files that Widal.Code runs from: `cli`,
`src`, `package.json` and `assets`, the files of Widal.Code's own stable copy (`APP_FILES` in
`src/app.mjs`). The benchmark (`bench/`, with the task lists and this plan), the tests, the notes and
`.git` stay on the runner. `widal connect` also writes Claude Code's settings into `~/.claude/settings.json`
in the container, its hooks and its status line, as it does for a person. The CLI's program names what it
can take over from Claude Code: MCP servers, skills, commands, agents, `CLAUDE.md` and installed plugins.
`widal connect` writes none of those, so the CLI has nothing of Widal.Code to take from there. The reading
of the first block checks it.

**Widal.Code's Node.** Widal.Code now always runs on the pinned Node 24.22.3, whatever Node the image has.
Before, it ran on the image's own Node when that was 22 or newer, so its Node changed from task to task, and
a session that replaced the image's Node could break the hooks. The agent downloads the pinned build once
into a folder on the runner, checks its SHA-256, and uploads the file into each container, where it is
unpacked into a folder of its own. So about 1,100 trials no longer each download 50 MB from nodejs.org. The
container needs only `uname`, `tar` and `gzip`, on x86_64 or aarch64 with glibc. An image with musl
(Alpine), another processor or no `tar` fails the setup before the session. Only the build for x64 was
downloaded and summed. The checksum of the build for arm64 comes from nodejs.org's `SHASUMS256.txt`, whose
signature was not checked.

**A dry run on all 100 tasks before the first stage.** Change 15 ran both setups on four tasks with a made-up
key before the first stage. That run now covers all 100 tasks: `bench/harbor/v1-gemini-widal/dry-run.json`
runs both setups on the 100 tasks in one block, through `bench/with-made-up-key.sh`, which gives Harbor a
made-up key and takes every other key and Google account out of its environment. No model answers a made-up
key, so nothing is spent. Its records go to a folder of their own (`/opt/bench/gemini-widal-dry-run`). It
shows for each task image whether the setup of the Widal.Code setup installs, and whether the sessions of
both setups start with the notes `HOOKS_LOADED` and, for the Widal.Code setup, `WIDAL_AT_START` with all
three entries. A task whose image cannot run the Widal.Code setup would fail again at every start of a
stage, as an error of the harness, and could stop a block for good. So each such task is listed in a
correction before the first block, and is left out of all eleven stages, in both setups, through a task list
without it and its new checksum. The agent's tests run on the runner with its own Harbor first
(`HARBOR_PYTHON=<its python> node --test test/bench-harbor-antigravity-setup-agent.test.mjs`). They passed
on Harbor 0.27.0's own agent on a Mac, with a made-up container, including a case with the Widal.Code setup.

**Estimates.** Change 15 gave no source for its cost per session. Those numbers are the benchmark's own count
of the sessions that had ended when the stages of changes 11 and 12 were stopped. By the record of the run,
those were 39 sessions of Neon, 71 of Hydrogen and 14 of Carbon at the level medium, and 199 together in the
eight stages at the other levels, with no count per stage recorded. These are the sessions that ended first,
which tend to be shorter. The correction "every Gemini stage runs once" read other numbers at 07:09 PST,
higher for some levels. Each estimate now takes the higher of the two:

| Stage | Change 15 | Read at 07:09 PST | Estimate per session | Estimate of the stage | Cap |
| --- | --- | --- | --- | --- | --- |
| gemini-widal-hydrogen-low | $0.21 | $0.20 | $0.21 | $42 | $100 |
| gemini-widal-hydrogen-medium | $0.42 | $0.43 | $0.43 | $86 | $200 |
| gemini-widal-hydrogen-high | $1.45 | $1.29 | $1.45 | $290 | $600 |
| gemini-widal-hydrogen-xhigh | $3.60 | $3.77 | $3.77 | $754 | $1,450 |
| gemini-widal-neon-low | $0.55 | $0.55 | $0.55 | $110 | $250 |
| gemini-widal-neon-medium | $1.20 | $1.22 | $1.22 | $244 | $500 |
| gemini-widal-neon-high | $2.58 | $2.60 | $2.60 | $520 | $1,050 |
| gemini-widal-neon-xhigh | $4.42 | $5.95 | $5.95 | $1,190 | $1,800 |
| gemini-widal-carbon-low | $4.29 | $3.73 | $4.29 | $858 | $1,750 |
| gemini-widal-carbon-medium | $4.44 | $4.52 | $4.52 | $904 | $1,800 |
| gemini-widal-carbon-high | $4.33 | $5.10 | $5.10 | $1,020 | $1,750 |
| All eleven | | | | $6,018 | $11,250 |

The caps stay as they are. Each is at least 1.5 times its new estimate (the least is Neon at xhigh, 1.51
times). If a stage costs much more than its estimate, the stop at 90% of its cap or the forecast before a
block ends it early. Every setup runs every task of a block before the next block starts, so a stage that
stops early leaves complete pairs on fewer tasks, and its report says on how many. `src/prices.mjs` records
that Google's pricing page named no higher price for long prompts for Gemini 4 Neon, Hydrogen and Carbon
(read on 29 and 30 Nov 2026), so the ledger, which prices the sum of a trial's tokens, is not lower than the
bill for that reason.

**The usage limit and the one key.** All stages share one Gemini key. At most four stages run at the same
time, so at most 32 sessions use the key at once (4 sessions at a time for each of two setups), and 8 while
`gemini-widal-hydrogen-low` runs alone. A session that the API refuses counts as the usage limit: an error
of the harness that counts in no number, whose spend stays in the ledger and counts against the caps. The
stage stops after its block, and starts again no sooner than 15 minutes later. Each trial that ended at the
usage limit then runs again.

**Argon.** At 04:24 PST on 30 Nov 2026, `agy models` (release 1.5.20) still listed `gemini-4-argon-low`,
`-medium` and `-high`. Change 10 left Argon out because the CLI's documentation said it leaves the CLI that
day, and Widal.Code knows no price for it, so the ledger could not count its cost. Nils asked for every model
and level, and Argon is the one Gemini 4 model in that list without a stage. Before the first stage, `agy
models` runs on the runner. If Argon is still listed, Nils decides whether it gets stages, which would need
its price and a change of their own.

**Stop times, and text that is replaced.** The record of the run (step 37) gives 07:18 PST on 30 Nov 2026 as
the time when all eleven Gemini stages of changes 11 and 12 were stopped, with 323 sessions ended. The
correction "every Gemini stage runs once" gives 07:15 PST for the stop of the eight stages at the levels low,
high and xhigh, and says that the three stages at the level medium "go on ... as the model baselines". That
sentence is replaced: the three stages at medium were stopped too, on Nils's word, at 07:18 PST by the
record, because they measured nothing of Widal.Code. Neither time was checked against the runner's logs. The
"merge commit of this change" that change 15 names is `0eeb785` (pull request 67).

**What the checks of a pull request run.** The checks on a pull request of this repository are CodeQL only.
No test runs there. The tests of change 15 and of this correction ran on a Mac, with 2 test workers, and not
on the Linux runner.
## Correction, 30 Nov 2026: what a review of change 16 found, before any of its stages started

This correction was written before any session of the stages of change 16 ran, and before anyone read a result
of them. It changes no stage of another change. A review of change 16 found six major problems and five minor
ones. Each is fixed here, in the plan and in the code.

**The stages now.** Eight stages stay registered, in the order in which they run, the cheapest first. Their
estimates are those of change 16:

| Stage | Model | Effort level | Estimate | Cap | Runs alone |
| --- | --- | --- | --- | --- | --- |
| codex-widal-sol-low | `gpt-6.2-sol` | low | $42 | $70 | no |
| codex-widal-sol-medium | `gpt-6.2-sol` | medium | $88 | $140 | no |
| codex-widal-astra-low | `gpt-6.2-astra` | low | $116 | $180 | no |
| codex-widal-sol-high | `gpt-6.2-sol` | high | $244 | $370 | no |
| codex-widal-astra-medium | `gpt-6.2-astra` | medium | $244 | $370 | no |
| codex-widal-sol-xhigh | `gpt-6.2-sol` | xhigh | $530 | $800 | yes |
| codex-widal-astra-high | `gpt-6.2-astra` | high | $672 | $1,050 | yes |
| codex-widal-astra-xhigh | `gpt-6.2-astra` | xhigh | $1,462 | $2,200 | yes |
| All eight | | | $3,398 | $5,180 | |

The cap for OpenAI over these stages is $5,200 (change 16 had $18,000 for twelve).

**1. Nobody has approved the spend.** Change 16 asked for up to $18,000 at OpenAI, twenty times the cap of the
OpenAI stages of change 2 ($900). The request of 30 Nov 2026 ("we have 25k credits") came right after "run
carbon too", so those credits may be Google's and not OpenAI money. So:

- No stage of change 16 starts before a person has approved its spend. Each stage file says
  `"spendApproval": "pending"`, and the stage runner refuses to start such a stage (`--plan` still works).
  When a person approves, a correction here says who approved, when, and which amount. Then
  `bench/harbor/v1-codex-widal/make.sh` runs again with `APPROVAL` set to who approved and when, which goes
  into the stage files, and that change is merged before the first stage starts.
- The levels max and ultra leave this change (point 4), which leaves the eight stages above.
- The cap for OpenAI is $5,200, at least the sum of the eight caps, so the stages together reach it only when
  each has reached its own.

**2. Codex's refusals for credit and rate were not counted as the usage limit.** Change 16 says that a refusal
of the API for too little credit or too many requests counts as the usage limit. The pattern in
`bench/harbor.mjs` did not match Codex 0.171.0's own texts. Harbor's Codex agent names most of these refusals
itself (`ApiUsageLimitError` for "Quota exceeded.", `ApiRateLimitError` for "rate limit" and "too many
requests"), which the pattern matches, but only when Codex ends with an error code. Now the harness also reads
the line `turn.failed` with which Codex ends a failed turn, and counts these messages in it as the usage limit:
"Quota exceeded. Check your plan and billing details.", "exceeded retry limit, last status: 429", "rate limit
exceeded: ...", and the API's codes `insufficient_quota`, `credit_balance_exhausted`, the spend limits of an
organization or a project, and `rate_limit_exceeded` (`CODEX_REFUSAL`). Only that line is read: Codex also
writes a line "error" while it retries a request, and a session can still end well after it. A bare 429 in
Claude Code's output still does not count. Such a trial is an error of the harness: it counts in no number, it
runs again, its cost counts in the caps, and the stage stops after its block. A subagent that was refused
while the main thread ended well is not seen, since no line of the main thread says so.

**3. Spend that no cap saw.** Harbor's Codex agent adds the totals of a session's subagents to the trial, and
leaves the trial's cost and tokens empty when one subagent has no count of tokens, for example one that was closed
before its first answer (`_include_subagent_metrics` in Harbor 0.27.0). The ledger counted such a trial as $0, and
the forecast counted it as a trial, which made the mean cost smaller. So its spend escaped every cap. Of the two
fixes the review proposed, this correction takes the stop rule: a trial of a Codex setup that ran (no error of the
harness) and has no cost stops the stage after its block, and the stop names the trials. The stage goes on only
after their cost is found, and a correction here says how. That rule does not see a trial that ended on an error of
the harness (a time limit, for example) without a cost, which runs again. So the check of the files (point 9) also
stops the stage when a session's files show that it spent tokens and Harbor's result gives it no cost and no
tokens. The forecast now takes the mean over the trials that have a cost, in every stage, which changes nothing
where every trial has one. The other fix, pricing a trial from the counts of tokens in Codex's own files, was not
built: a subagent's file starts with a copy of its parent's history and counts, which would have to be left out
first.

**4. The estimates of max and ultra were too low.** Change 16 estimated max at 2.83 times xhigh, from one
published test of one call. In this benchmark the sessions of every Claude model cost 3.0 to 5.2 times as much
at max as at xhigh, and ultra adds subagents whose cost is not known. With caps of 1.5 times those estimates,
the four stages ($11,284 of the estimate of $14,682) could stop partway and buy unfinished stages. So max and
ultra are not registered, and their stage files and setups are removed. After the xhigh stages have ended, a
correction may register them again, with estimates from the measured cost per session at xhigh: max at least 4
times xhigh, and ultra from a check on a few tasks or with a margin for its subagents. A person approves that
correction and its amount before those stages start.

**5. Which Widal.Code ran was neither fixed nor recorded.** The Widal.Code setup uploads the runner's checkout, and
change 16 allowed "this change or later", so stages that run over days could run different versions. Now every
stage names one commit, the same as the Gemini stages of change 15 run since their correction of 30 Nov 2026:
`"widalCodeCommit": "e8920c7b2dc0979b7477d79fe7cd21168637451d"`. The stage runner checks the Codex setup's checkout
as it checks those of the Gemini stages (`checkCheckout`), before the first block and again before each block: it
refuses a checkout that is not the top folder of a clean git checkout, that does not hold that commit, or whose
files of Widal.Code (`cli`, `src`, `package.json` and `assets`, the files the setup uploads and runs) differ from
that commit's. So the checkout may be at a later commit that changes only the benchmark, as the merge commit of
this correction does, and one checkout of main serves the Gemini and the Codex stages. If main changes Widal.Code
later, the runner's checkout stays at a commit with this Widal.Code. The records of the Widal.Code setup keep the
commit and the checkout's own commit (`widalCodeCommit`, `checkoutCommit`), the status file names the commit, and
the ledger lists the checkout's commits of each stage. Another Widal.Code for these stages needs a correction here.

**6. Stages that run at the same time could pass the cap for OpenAI.** Each stage forecasts only its own next
block, so two stages at once could each take OpenAI's spend past its cap by up to a block. Two fixes. The cap
for OpenAI is now at least the sum of the stage caps (point 1). And a stage whose cap is above $500
(codex-widal-sol-xhigh, codex-widal-astra-high and codex-widal-astra-xhigh) runs alone (`"runsAlone": true`):
the stage runner refuses to start it while another stage with the same records folder runs, and refuses to
start another stage while it runs. Each running stage keeps a note in `<records folder>/running/`. The other
five stages may run side by side, at most four stages at once as before.

**7. Which list of models Codex uses (minor).** With a real key, Codex 0.171.0 can download a newer list of
models from OpenAI, and that list sets the baseline's limit on tool output. If it gave the baseline 2,500 tokens
or less, Widal.Code would change nothing. The check with a made-up key cannot show this, so the check after
each block (point 9) is two-sided: the baseline's sessions must show an output longer than the cap.

**8. How a trial is priced (minor).** Change 16 says that a trial is priced from its tokens at Widal.Code's list
prices. The code takes the cost that Harbor reports (from LiteLLM's price list), and prices the tokens at
Widal.Code's prices only when Harbor reports none. In the Codex records of 24 Nov 2026, every usable trial had a
reported cost, 8 to 10% above Widal.Code's prices, which leaves the caps a little cautious. Each report gives the
number of trials per source of the cost (`costSource`) in each setup.

**9. The checks of the files are code now (minor).** Two rules of change 16 depended on a person reading files.
Now the stage runner does it after each block (`"codexChecks"` in the stage file, `bench/codex-trials.mjs`). It
reads the note of Codex's settings and Codex's own session files (the rollouts that Harbor keeps in each
trial's `agent/sessions`) of every Codex trial of the block that started a session, and stops the stage when:

- a session of the Widal.Code setup started without `tool_output_token_limit = 2500`, a session of the baseline
  started with that key, or the note is missing;
- the main thread of a session ran at another effort level than the stage's (`turn_context.effort`);
- a session's files show that it spent tokens (a line `token_count`), and Harbor's result gives it no cost and
  no tokens (point 3);
- the Widal.Code setup's sessions of the block show no tool output that Codex cut (the marker "…N tokens
  truncated…" or "…N chars truncated…", or "truncated output (original token count" of older versions), or the
  baseline's show no output longer than 1.2 times the cap (12,000 bytes, at Codex's 4 bytes a token).

These hold in every block, not only the first. The status file shows, per setup, the sessions, the tool outputs,
those cut and those longer than the cap, and the effort levels. As in change 16, a trial that broke one of the
first two rules counts in no number until the cause is found.

**10. Across models and levels (minor).** The side-by-side numbers of the baselines serve only Widal.Code's choice
or advice of an effort level (Linear HER-442). The reports present them as input for which level Widal.Code
should set or advise, and never as a ranking of models.

**11. The level of the stages of change 2 (minor).** The estimates at low use the cost per session of change 2,
on the assumption that Codex ran at low then. That is not checked: Codex may have used a list of models from
OpenAI with another default. Before the first stage, the person who runs the stages reads `turn_context.effort`
in a few session files of change 2 on the runner, reading only. If it was not low, a correction here gives new
estimates. The new stages check their own level in every session (point 9).

**Before the first stage.** Still needed, in this order: a person's OK on the spend (point 1); the balance, the
spend limit and the rate limits of the key `/widal-bench/openai-api-key-2026-11-30`, which must cover $5,200;
the level of the stages of change 2 (point 11); and the check in real containers with a made-up key that change
16 asks for. That check must now also show that the stage runner accepts the runner's checkout
(`widalCodeCommit`) and that a trial's rollout is where `bench/codex-trials.mjs` reads it.

**Checked.** With 2 workers, on made-up records, made-up Codex files, and a made-up Harbor: the refusals of Codex
in a line `turn.failed` count as the usage limit, and a retry that is followed by a good end, a bare 429 of Claude
Code and other failed turns do not; a Codex trial without a cost stops the stage and does not lower the forecast,
and so does a session whose files show spent tokens without a cost; a stage waiting for an OK does not start; the
Codex setup's checkout is checked against the stage's commit and its records keep it; a stage that runs alone does
not start beside another, and no stage starts beside it; the check of the Codex files stops on each rule and passes
a good block; the records keep the checkout, and the status file and the ledger show it. `bench/codex-trials.mjs`
also read a real rollout of Codex 0.154.0 from 22 Nov 2026 (its outputs, its cut outputs and its level). No real
container, no real key and no Codex session ran, and nothing was spent.

## Correction, 30 Nov 2026: Nils approves $2,000 of OpenAI spend for the stages of change 16

Written on 30 Nov 2026 at 17:30 PST, before any stage of change 16 started and before any of its results.

**The approval.** The review of change 16 found that nobody had approved its OpenAI spend, which is paid from
the benchmark's OpenAI key and not from credits. Asked with the estimates (about $3,400 for eight stages, with
caps adding up to $5,180, and about $11,000 more for the levels max and ultra), Nils answered on 30 Nov 2026 at
about 17:25 PST: "let try capping it for codex at 2000". So the cap for OpenAI over all the stages of change 16
is now $2,000, and every stage file names that approval in "spendApproval".

**Which stages.** The stages run cheapest first, in the order of the table of change 16. By the estimates, the
first seven add up to $1,936: GPT-6.2 Sol at low, medium, high and xhigh, and GPT-6.2 Astra at low, medium and
high. `codex-widal-astra-xhigh` (estimate $1,462) is left out: it alone would take most of the approved sum, and
it could not finish beside the others. Its stage file and its two setups are removed. It, max and ultra can come
back only in a later correction that a person approves, with estimates from the measured cost of the stages that
ran.

**What the lower cap means.** The caps of the seven stages add up to $2,980, more than the $2,000 for OpenAI. So
the cap for OpenAI can stop a stage before that stage reaches its own cap, and the forecast rule of change 10
stops a stage before a block that would take the spend over $2,000. Each stage's own cap stays as it was (at
least 1.5 times its estimate). A stage that the cap for OpenAI stops is reported as stopped by the cap, with the
blocks it finished; its comparison is made on the tasks both setups finished, as for any stage that a cap stops.

**What is still checked before the first stage.** As the correction after the review says: the check in real
containers with a made-up key, the level of the stages of change 2, and the key itself. Nobody can read the key's
balance or its limits from the benchmark runner; a refusal for credit or for too many requests counts as the usage
limit (correction after the review, point 2), so it spends nothing more and counts in no number.

**Changed files.** `bench/harbor/v1-codex-widal/make.sh` (the cap for OpenAI, the list of stages, a note instead
of a stop when the stage caps add up to more than the cap for OpenAI), its seven stage files written again with
the approval, `setups.json` without the two setups of Astra at xhigh, the test of the committed stage files, and
`bench/README.md`.

## Correction, 30 Nov 2026: a fifth setup, "Widal.Code next", in the stages of change 14, and a second Claude account

Written on 30 Nov 2026 at 17:45 PST. No result of change 14 has been read: while its stages run, only their
progress, errors and spend at list prices are shown. Since 11:44 PST every stage of change 14 is stopped at the
weekly limit of Nils's Claude plan.

**Why a fifth setup.** Nils asked on 30 Nov 2026 that Widal.Code do better than leaving out unused tools. The
saved sessions of the stages confirm, current and lean (read on 30 Nov 2026, no session ran) show where a Claude
Code session's cost goes. With Claude Code's default settings the fixed prompt at the first call (system prompt
and tool definitions) is about 34,000 tokens and is read again from the cache at every call: 20% to 23% of a
Sonnet 5.5 session's cost and 27% of a Haiku 5.5 session's. The setup "widal" (the seven unused tools left out)
brings it to about 24,000 tokens. Tool output carried in the context is only about 4% (Sonnet 5.5) to 8% (Haiku
5.5) of cost. In 348 baseline sessions these built-in tools were never called: CronCreate, CronDelete, CronList,
EnterWorktree, ExitWorktree, NotebookEdit, TaskCreate, TaskGet, TaskList, TaskUpdate and Skill. WebFetch was
called in 1 to 3 sessions of each stage. Widal.Code can leave all of them out since pull request 69
(`widal apply tools-unused --all-unused`), and they are not a default until a stage proves them.

**The setup "widal-next".** The setup "widal" of this change (a copy of "cur-widal-on": its seven tools in
`permissions.deny`, `bashOutputMaxChars` 10000, Widal.Code's plugin from the same folder), with twelve more tools
in `permissions.deny`: WebFetch, CronCreate, CronDelete, CronList, EnterWorktree, ExitWorktree, NotebookEdit,
TaskCreate, TaskGet, TaskList, TaskUpdate and Skill. Skill goes only because Workflow is already left out: without
the skill tool and with Workflow present, Claude Code puts its guide for writing workflows into Workflow's
definition, which is larger (pull request 69). The four task tools are not sent in a `claude -p` session, so
leaving them out changes nothing there; they are listed so that the setup is what `--all-unused` applies. Kept:
Bash, Edit, Read, Write, Grep, Glob, Monitor, TaskStop and TaskOutput.

On Fable 5.2 the setup is "widal-next-fable": the same, and also effort level high. The stage fable of 25 tasks
(29 Nov 2026) measured effort high against Claude Code's default level for Fable 5.2: 55% lower total cost (63%
to 45% lower), solved 18 against 19 tasks. On Fable the comparison of "widal-next-fable" with "widal" therefore
mixes the tools and the effort level, and the report says so.

**How it runs and is measured.** Each stage of change 14 gets the fifth setup once on its same 100 tasks, 100
sessions, in the same blocks; the four setups that ran keep their finished tasks, and the stage runner skips them.
The primary measure of "widal-next" is as for every setup of this change: total cost against "baseline" with its
95% interval, and solved tasks within the margin. A second, named comparison is "widal-next" against "widal",
which shows what the twelve tools (and on Fable the effort level) add to the current Widal.Code. A tool joins
Widal.Code's default only by the default rule: a stage proves the saving with an interval that excludes no saving,
and the solved tasks stay within the margin. The caps of the stages stay as they are: they cover the fifth setup
at the costs measured so far (Sonnet 5.5 about $0.19 a session).

**A second Claude account.** From 30 Nov 2026, about 18:00 PST, the stages sign in with a subscription token of a
second Claude account of Nils's (key store name `/widal-bench/claude-oauth-token-2`), so that Nils's own plan is
free for his own work. The model, the Claude Code version and every setting stay the same; only the plan's limits
differ. Sessions that already ran stay. The reports say which sessions ran on which account, by the time of the
switch, and whether the setups differ between the two parts.

## Correction, 30 Nov 2026: what a second review of change 16 found, before any of its stages started

Written on 30 Nov 2026, before any stage of change 16 started, before its dry run, and before any of its
results. It changes no stage of another change, and no setup, task, cap or estimate of change 16. A second
review found seven problems in the stop rules, the checks and the text. Each is fixed here and in the code.

**The scope, restated.** Change 16 was written for twelve stages, and its text still says "every effort level
of Codex", "all twelve", "the twelve baselines" and "these twelve stages". Since the corrections of 30 Nov 2026,
seven stages are registered: GPT-6.2 Sol at low, medium, high and xhigh, and GPT-6.2 Astra at low, medium and
high. Nils approved $2,000 of OpenAI spend over all of them, which is the cap for OpenAI. Wherever change 16 says
twelve, it now means these seven: each of the seven stages is reported on its own, the comparison across levels
is of the seven baselines with each other and of the seven Widal.Code setups with each other, and the cap for
OpenAI counts the seven together. GPT-6.2 Astra at xhigh and the levels max and ultra are not registered.

**1. The check that the cap acted (major).** The check after each block passed a capped setup when one of its
outputs carried a marker of a cut. Codex also cuts long outputs on its own, at its default of 10,000 tokens. A
real rollout of Codex 0.154.0 with no cap set (22 Nov 2026) holds three such cut outputs, so a block where
Widal.Code's cap never acted could pass. The size of a cut output tells the two apart. Codex keeps the cap's
bytes (4 bytes a token) of the start and the end, so an output cut at 2,500 tokens has about 10,000 bytes and
one cut at the default about 40,000. The three in the real rollout had 40,156 and 40,157 bytes, each with 10,000
tokens kept by its own count. Now, in every block:

- the capped setup stops the stage when one of its tool outputs has more than 12,000 bytes (1.2 times the cap's
  bytes, which leaves room for Codex's lines above the output and the marker), or when none was cut at the cap
  (a marker, and 8,000 to 12,000 bytes);
- the baseline stops the stage when none of its outputs has more than 12,000 bytes, as before, or when Codex cut
  one of its outputs at the cap's size: Codex's own limit is then the cap's.

The status file shows, per setup, the outputs cut at the cap and the size of the largest cut. On the real rollout
of 22 Nov 2026, filed as a capped setup, the old check passed and the new one stops: 12 of its 36 outputs are
longer than the cap, and its largest cut has 40,157 bytes. A false stop is possible if Codex's files keep some
output longer than the model got it (for example a subagent's answer, if Codex cuts it only in the context). Such
a stop names the trials and the sizes, costs no money, and a correction says what was found.

**2. A second start of the same stage.** The stage runner skipped the note of a running stage with the stage's
own name, so a second process could run the same open trials at the same time and pay for them twice. Now it
refuses to start a stage whose note names a process that still runs on this machine, or another machine, and
says which process. A note of a process that has ended is removed, as before.

**3. A stop for a trial without a cost holds over a restart.** That rule (point 3 of the correction after the
first review) looked only at the last block. It now reads all the stage's records, so after a restart it stops
the stage before the first block, until the cost is written into the trial's record ("cost"). Every stop that
waits for a person, this one and those of the check of the Codex files, is also kept in
`<records folder>/stopped/<stage>.json`, and the stage runner refuses to start the stage while that file is
there. A person finds the cause, writes it in a correction here, and removes the file. The files of a block that
runs no trial in a start are not read again then, since they were read when the block ran. A block that runs
again (trials that ended on an error of the harness) is read again with all its trials, so a trial that broke a
rule is taken out of the block's folder first, as one that counts in no number.

**4. The check of the effort level.** A session whose main thread named no level in its turns passed the check.
Now a turn of the main thread without a level, or a main thread with no turn, fails the check and stops the
stage. The status file shows the turns without a level per setup.

**5. `make.sh` updates the copies of the setups.** It skipped a copy that was in `setups.json` already, so a
change of `cw-baseline` or `cw-widal` would not have reached the stages. Now it makes each copy again from its
setup (`--update-copies`) and writes it over when it differs. Run on a copy of the files with nothing changed,
it leaves `setups.json` and the seven stage files byte for byte as committed, and a change of `cw-widal` reaches
the copies of all seven stages.

**6. A dry run on all 100 tasks.** As for the Gemini stages, `bench/harbor/v1-codex-widal/dry-run.json` runs the
two setups of the first stage (GPT-6.2 Sol at low: `cw-sol-low-baseline` and `cw-sol-low-widal`) on all 100
tasks in one block, with records of its own (`/opt/bench/codex-widal-dry-run`) and a cap of $1 for the stage and
for OpenAI. It starts Harbor through `bench/with-made-up-openai-key.sh`, which gives Harbor a made-up OpenAI key
and takes every other OpenAI key, account and server address out of its environment. No model answers a made-up
key, so the dry run spends nothing, and its "spendApproval" says so. So that no real key can reach it, the stage
runner refuses a dry run (`"dryRun": true`) that names a key of the key store, or whose command does not start
with that script. No tool runs in a dry run, so the rules on tool outputs and on trials without a cost do not
apply, and its stops do not wait for a person. The rules on the notes of Codex's settings and on the level do.
It runs on the runner, from the checkout at `/opt/bench/widal-code-codex-widal`, with
`node bench/harbor-stage.mjs --config bench/harbor/v1-codex-widal/dry-run.json`. It takes the place of the check
on four tasks that change 16 asks for before the first stage, and covers the other 96 tasks too. A task whose
image cannot run the Widal.Code setup is listed in a correction and left out of all seven stages, in both setups.

**7. Text that was no longer true.** The root README said that the stages measure "every effort level of
Codex". It now names the seven stages and the approved $2,000. The scope of change 16 is restated above.

**Changed files.** `bench/codex-trials.mjs` (outputs cut at the cap, the size of the largest cut, turns without
a level), `bench/harbor-stage.mjs` (the check of the Codex files, the rule of trials without a cost, the file of
a stop that waits for a person, the refusal of a second start, the dry run), `bench/harbor-make-stage.mjs`
(`--update-copies`, `--dry-run`), `bench/harbor/v1-codex-widal/make.sh` and the new `dry-run.json`,
`bench/with-made-up-openai-key.sh`, their tests, `README.md` and `bench/README.md`. The seven stage files and
`setups.json` are unchanged.

**Checked.** With 2 workers, on made-up records, made-up rollouts in the format of the real one and a made-up
Harbor: the three cases of the cap (it acts, only Codex's default cut, no cut at all) and the baseline cut at the
cap's size; a second start refused while the first runs, and allowed after it ended; a stop for a trial without a
cost that holds over two restarts, until the cost is in the record and the file is removed; a stop of the check
of the files that refuses the next start without running Harbor; a turn without a level and a main thread
without a turn; `make.sh` byte for byte, and a change of `cw-widal` that reaches every stage; the dry run's file,
its refusals, and a made-up Harbor started by the dry run's commands from an environment with keys that look real,
which got only the made-up key. The new check also ran on the real rollout of 22 Nov 2026. No real container, no
real key and no Codex session ran, and nothing was spent.

## Correction, 30 Nov 2026: the first block of `gemini-widal-hydrogen-low`, the dry run, and how the stages of changes 15 and 16 run

Written on 30 Nov 2026 at 19:00 PST, after the first block of `gemini-widal-hydrogen-low` and before any stage of
change 15 or 16 has ended. No solved share and no cost per setup has been read.

**The first block, read by a person (Claude, at 18:50 PST), as the correction after the review of change 15
asks.** 50 sessions, $9.78 at Google's list prices, no error of the harness and none of the agent in either setup.
Widal.Code was connected at the start of 25 of 25 sessions of its setup. Shell commands: 220 in the baseline and
221 with Widal.Code; with a shell error 12 and 11. The hook rewrote 267 commands and Widal.Code's runner ran 266
of them; it cut 25 outputs, and each cut output shows Widal.Code's line with the file that holds the whole
output. The read cap shortened 2 reads, which then showed exactly 200 lines, and no read of either setup showed
more than 200. The CLI put its own notice before each changed call ("A pre-tool hook changed the arguments of
this tool call before it ran. Changed: CommandLine", and "Changed: EndLine" for reads). Widal.Code's status line
wrote records in all 25 sessions. No session ran a push command, and no tool or instruction came from `~/.claude`.
So the other stages of change 15 started at 18:50 PST, at most four at a time.

**The dry run.** It ran beside the first block of `gemini-widal-hydrogen-low` instead of before it, at Nils's word
on 30 Nov 2026 ("just start the stages, dont wait"); it spends nothing and finished at about 18:45 PST. Every
session ended at the made-up key ("API key not valid"). Widal.Code was connected in 97 of 100 tasks. In three
tasks the step that installs Widal.Code's pinned Node failed, while the baseline's steps ran:

- `cais/instance_gravitational__teleport-645afa051b65d137654fd0d2d878a700152b305a-vee9b09fb20c43af7e520f57e9239bbcf46b7113d`
- `cais/instance_protonmail__webclients-815695401137dac2975400fc610149a16db8214b`
- `cais/instance_protonmail__webclients-f161c10cf7d31abf82e8d64d7a99c9fac5acfa18`

The stage runner cannot leave a task out of a stage. In the stages these three tasks end on an error of the
harness in the Widal.Code setup before its session, so they spend nothing there and count in no comparison,
which uses only the tasks that both setups finished. Their baseline sessions are paid and reported. The reports
name the three tasks.

**Where the stages run.** The stages of change 15 run on benchmark runner 2 (32 cores), beside the stages of
change 14, which resumed at 17:35 PST on a second Claude account. A queue on the runner keeps at most four
stages of change 15 running, in this order: Hydrogen low, Hydrogen medium, Neon low, Neon medium, Hydrogen high,
Neon high, Carbon low, Carbon medium, Carbon high, Hydrogen xhigh, Neon xhigh. It starts a stage again 15
minutes after the usage limit stopped it. The stages of change 16 run on benchmark runner 1 alone, so that the
cap for OpenAI and the rule for stages that run alone hold on one machine. Runner 1 runs as an m7i.4xlarge (16
cores) instead of an m7i.8xlarge, because the account's limit of 64 cores does not allow two machines of 32
cores beside the small machine it also runs. The Codex dry run and `codex-widal-sol-low` started together at
18:46 PST. The time per task is measured under this load, and each report says which stages ran beside it.

## Correction, 30 Nov 2026: the first Codex stages stopped after their first block, and run again with a cap of 1,000 tokens

Written on 30 Nov 2026 at about 21:00 PST, before anyone read a result of a stage of change 16: no solved share,
no cost per setup and no saving of any Codex stage was read. Only the message of the stop and the spend so far
were read. It changes no stage of another change.

**What happened.** `codex-widal-sol-low` started at 18:46 PST and stopped after its first block on the check of the
Codex files (point 1 of the correction after the second review). Its stop, which waits for a person: "Codex cut 2
tool outputs of the 23 sessions of cw-sol-low-baseline in block 1 at the size of the cap of 2500 tokens, which this
setup does not set: Codex's own limit is the cap's, so the cap could change nothing." `codex-widal-sol-medium` was
stopped by hand for the same reason, and `codex-widal-astra-low` was finishing its first block when this was
written. The queue of the Codex stages on benchmark runner 1 is on hold. About $45 of the $2,000 that Nils approved
was spent by then.

**What the source of Codex 0.171.0 shows** (the tag `rust-v0.171.0` of openai/codex, read on 30 Nov 2026):

1. Codex's session file keeps each tool output as the tool gave it. Codex cuts only the copy that it keeps for the
   model ("Tool output truncation applies only to live history, preserving full rollout payloads", at
   `record_annotated_items` in `codex-rs/core/src/context_manager/history.rs`; the session file is written from the
   uncut items in `record_prepared_conversation_items` in `codex-rs/core/src/session/mod.rs`). So the sizes that the
   check read are not what the model got. The second review had named that risk ("A false stop is possible if
   Codex's files keep some output longer than the model got it").
2. Both models run Codex's code mode (`"tool_mode": "code_mode_only"` in the list of models built into 0.171.0).
   The model writes a script that calls the tools, and the result of each script (an exec call) is first cut at
   that call's own budget: the model may name it in the script's first line (`// @exec: {"max_output_tokens": N}`),
   and it is 10,000 tokens otherwise (`codex-rs/code-mode-protocol/src/description.rs`,
   `truncate_code_mode_result` in `codex-rs/core/src/tools/code_mode/mod.rs`). A shell command called from the script
   takes a `max_output_tokens` of its own too. These are the cuts, with their markers, that the session files show.
3. So the 2 outputs of the baseline that the check read as cut at 2,500 tokens (8,000 to 12,000 bytes, with a
   marker) were most likely cut by their own exec call, at a budget near 2,500 tokens that the model chose. That was
   not checked, since the files are on runner 1. Either way they do not show Codex's own limit, and the stop was a
   false stop. The rule could not have passed the capped setup either: its session files keep its long outputs
   uncut too.
4. Codex's own limit on tool output is 10,000 tokens for both models in the list built into 0.171.0
   (`codex-rs/models-manager/models.json`). With an API key, Codex 0.171.0 downloads OpenAI's list of models instead
   (the feature `api_key_model_discovery`, stable and on by default, in `codex-rs/features/src/lib.rs`; the OpenAI
   provider without another address supports it, `supports_api_key_models` in
   `codex-rs/model-provider/src/models_endpoint.rs`), and keeps it in `models_cache.json` in Codex's folder. That
   list was not read. It may give another limit, 2,500 tokens among them.
5. Next to each tool output, on the same line of the session file, Codex 0.171.0 records the limit that it cut the
   model's copy to, in tokens: `"metadata": {"fallback_token_limit_override": N}` (`codex-rs/history/src/lib.rs`,
   and its test of a session line in `codex-rs/history/src/tests.rs`). N is the model's limit times 1.2, rounded up
   (`with_serialization_allowance` in `codex-rs/utils/output-truncation/src/lib.rs`): 12,000 for the built-in
   10,000 tokens, 3,000 for 2,500, and 1,200 under a `tool_output_token_limit` of 1,000. So the files do show which
   limit Codex used for each output. The rollout of Codex 0.154.0 of 22 Nov 2026 has no such field.
6. `tool_output_token_limit` replaces the model's limit (`with_config_overrides` in
   `codex-rs/models-manager/src/model_info.rs`). It is not a maximum on top of it, so a cap above the model's own
   limit would make Codex keep more than without it.

**1. Widal.Code's cap is 1,000 tokens.** Pull request 76 (merge commit `c1d8589dc917e93294d9a1c24e5b39b52d48ba03`)
sets `tool_output_token_limit = 1000` in `widal connect` (`CODEX_CAP_TOKENS`), so that Codex keeps at most about
1,200 tokens, about 4,800 characters, of each output. It is below both limits that Codex's own list could give:
10,000 tokens, and 2,500 if OpenAI's list says so. In the Codex sessions of 24 Nov 2026 and of the stopped block,
the median tool output had 600 to 1,500 characters, which stays whole, and one output in ten had more than 6,000 to
9,000 characters, which the cap cuts. A share of the model's own limit was considered and not taken: the setting is
one number for every model and replaces each model's limit, and that limit is known only at run time, from the list
that Codex downloads. 1,000 is a fixed size below every limit known. `widal apply codex-output-cap --tokens` still
takes 1000 to 32000. The cap is not proven: these stages measure it.

**2. The check of the Codex files goes by the limit that Codex recorded.** After each block, for each setup with
sessions (`codexBlockCheck` in `bench/harbor-stage.mjs`, `bench/codex-trials.mjs`):

- a setup whose tool outputs have no recorded limit at all stops the stage: the check cannot tell which limit Codex
  used;
- the capped setup stops the stage when Codex recorded another limit than the cap's (1,200 tokens, the cap of
  1,000 times 1.2) for any of its outputs, since Codex then did not use the cap, or when none of its outputs is
  longer than 1,200 tokens (4,800 bytes at 4 bytes a token), since the cap then cut nothing;
- the baseline stops the stage when Codex recorded a limit of 1,200 tokens or less for any of its outputs, since
  Codex's own limit is then not above the cap and the cap could change nothing, or when none of its outputs is
  longer than 1,200 tokens.

So the baseline passes when Codex's own limit is 10,000 tokens (12,000 recorded) and when it is 2,500 (3,000
recorded). Outputs without a recorded limit beside others with one are counted in the status file and stop
nothing. The status file shows, per setup, the limits that Codex recorded with their counts, the outputs without
one, those longer than the cap's limit, those that hold the marker of a cut by their own tool, the longest output,
and the effort levels. The rules on the notes of Codex's settings, the effort level and trials without a cost are as
before, and so is the dry run, where no tool runs and the rules on tool outputs do not apply. These rules replace
point 1 of the correction after the second review.

**3. The stages, registered again.** The same seven models and levels, estimates, caps, tasks (checksum
ea8ab6638d4f9538), seed 20261122 and blocks of 25, under new names, so that no record of the stopped stages mixes in:

| Stage | Model | Effort level | Estimate | Cap | Runs alone |
| --- | --- | --- | --- | --- | --- |
| codex-cap1000-sol-low | `gpt-6.2-sol` | low | $42 | $70 | no |
| codex-cap1000-sol-medium | `gpt-6.2-sol` | medium | $88 | $140 | no |
| codex-cap1000-astra-low | `gpt-6.2-astra` | low | $116 | $180 | no |
| codex-cap1000-sol-high | `gpt-6.2-sol` | high | $244 | $370 | no |
| codex-cap1000-astra-medium | `gpt-6.2-astra` | medium | $244 | $370 | no |
| codex-cap1000-sol-xhigh | `gpt-6.2-sol` | xhigh | $530 | $800 | yes |
| codex-cap1000-astra-high | `gpt-6.2-astra` | high | $672 | $1,050 | yes |

Each stage has the setups "cap1000-<model>-<level>-baseline" (the reference) and "cap1000-<model>-<level>-widal",
copies of `cw-baseline` and `cw-widal` as before. The Widal.Code setup's check before the session now wants
`tool_output_token_limit` at 1000, and `"codexChecks"` names `"outputCap": 1000`. Every stage pins Widal.Code at
`"widalCodeCommit": "c1d8589dc917e93294d9a1c24e5b39b52d48ba03"`. The dry run is `codex-cap1000-dry-run`, with its
own records folder `/opt/bench/codex-cap1000-dry-run`, since the stage runner would skip every trial that the first
dry run finished in `/opt/bench/codex-widal-dry-run`.

**4. The records and the spend of the stopped stages.** The records of `codex-widal-sol-low`, `codex-widal-sol-medium`
and `codex-widal-astra-low` count in no result: in no stage's comparison, in no comparison across levels, and pooled
with nothing. Their stage files and setups are removed from this repository. Their stops that wait for a person
stay on runner 1, so they cannot start again there. The new stages write their records into the same folder,
`/opt/bench/codex-widal/v1`, under their own stage names and setup ids, and their trials into
`/opt/bench/codex-widal/jobs/<stage>`. Every number of a stage is taken by its own name and setups, so no old record
mixes in. The cap for OpenAI counts every record of that folder, so it counts what the stopped stages spent. This
correction keeps the cap at the $2,000 that Nils approved and counts that spend against it, rather than taking an
estimate of it off the cap: the approval was for change 16 as a whole, the money was spent under it, and the stage
runner then counts the exact sum. No more spend is asked for.

**5. What that leaves.** The estimates of the seven stages add up to $1,936, and about $45 was spent before them, with
the rest of `codex-widal-astra-low`'s first block. So the forecast rule may stop the last stage, GPT-6.2 Astra at
high, before its last block. Such a stage is reported as stopped by the cap, with the blocks it finished, and its
comparison uses the tasks both setups finished, as the correction "Nils approves $2,000" says.

**6. Where they run.** As before, on benchmark runner 1, from its checkout at `/opt/bench/widal-code-codex-widal`,
which must be clean and at the merge commit of this correction, or at a later commit with the same files of
Widal.Code. The Gemini stages of change 15 keep their commit `e8920c7` on runner 2: their checkout must stay at a
commit with those files of Widal.Code (the merge commit `25e7179` of pull request 75, or earlier), which the stage
runner checks before each block.

**Before the first new stage.** The dry run, which spends nothing. A person can also read, on runner 1 and reading
only, two things in the stopped block's session files of `cw-sol-low-baseline`: the `fallback_token_limit_override`
of its tool outputs (divided by 1.2, Codex's own limit with the benchmark's API key), and the first line of the exec
calls whose outputs the check read as cut at the cap. A later correction says what they show. The check reads the
recorded limit in every block of the new stages anyway.

**Changed files.** `bench/codex-trials.mjs` (the recorded limit, outputs longer than the cap's limit),
`bench/harbor-stage.mjs` (`codexBlockCheck` and the status file), `bench/harbor/v1-codex-widal/make.sh`,
`setups.json`, the seven stage files written anew under their new names and `dry-run.json`, the tests, `README.md`
and `bench/README.md`. The
test of the stage files of change 15 no longer asks that main's files of Widal.Code be those of the Gemini stages'
commit, which pull request 76 changed; it asks that the commit is in main's history, as the new test of these
stages does for theirs.

**Checked.** With 2 workers, on made-up session files in the format of Codex 0.171.0's source: the limit that Codex
records is the cap times 1.2, rounded up, as `codexKeeps` in `src/actions.mjs` computes it; the check passes a block
where the cap acts and a baseline whose own limit is 10,000 or 2,500 tokens, and stops on no recorded limit, on
another limit in the capped setup (one output is enough), on a limit of 1,200 or less in the baseline, and on no
output longer than the cap's limit in either; the status file; `make.sh` writes the committed files byte for byte;
the dry run's file; and the Widal.Code setup's steps, whose check passes after `widal connect` of this checkout and
refuses 2500 and 1001. The reader also ran on the real rollout of Codex 0.154.0 of 22 Nov 2026 (GPT-5.6 Sol at
high, no cap set): it finds no recorded limit on any of its 36 tool outputs, so the new check would stop on such
files, and 15 of the 36 outputs are longer than 1,200 tokens. Not checked: no session file of Codex 0.171.0 was read,
since none is on this computer, so the field `fallback_token_limit_override` rests on Codex's source and its tests.
No real container, no real key and no Codex session ran, and nothing was spent.

## Exploratory pilot, 1 Dec 2026: variants of Widal.Code on Gemini 4 Neon at medium

Written on 1 Dec 2026, before any session of the pilot ran. It changes no stage, setup, cap or record of change 15
or 16. Its numbers come from the finished Gemini stages of change 15, read only.

**What it is.** An exploratory pilot. It is not ranked, it is not pooled with any stage, and no default of
Widal.Code is decided from it. It only picks which variant of Widal.Code gets a registered stage over all Gemini 4
models and levels next. That stage needs a change of its own, written before it runs.

**Why.** In the Antigravity CLI (`agy`), Widal.Code has two caps: shell output at 10,000 characters, and file reads
at 200 lines. On Gemini 4 Neon at medium, per session, both setups made 34 model calls. The baseline carried 56,200
tokens per call and Widal.Code 51,500. Tool output carried was 136,000 characters against 126,000. The cap on shell
output cut only about 2 outputs per session. The model still asked for more than 200 lines, and after the cap
shortened a read it read the same file again: 6.4 repeat reads per session with Widal.Code, 3.9 in the baseline.
The registered results show no proven saving at low and medium levels (Hydrogen low +7%, Hydrogen medium -6%, Neon
low -1%). The cost comes from the context that grows over 30 to 37 calls, and agy rarely compacts the conversation.
agy reads `AGY_CLI_AUTO_COMPACT_OVERRIDE` from its environment and compacts a conversation at that many tokens. Its
release 1.5.15 (23 Nov 2026) made the variable take a token count (`40000`, `40K`, `0.5M`) or a share of the window
(`80%`), so 1.5.20, the release of change 15, has it.

**The stage.** `gemini-pilot-neon-medium`: `gemini/gemini-4-neon-medium` in agy 1.5.20, one run, 25 tasks, one
block, 4 sessions at a time per setup (20 at once). The tasks are the first block of change 15's 100 tasks, in the
order the seed 20261122 gives them (checksum `9caa97fbc7065d68`). None of the three tasks whose images cannot run
Widal.Code's Node (correction of 30 Nov 2026) is in that block, so none had to be replaced. The same tasks ran in
the first block of `gemini-widal-neon-medium`.

| Setup | What it runs |
| --- | --- |
| gp-baseline | agy alone, as gw-baseline (the reference) |
| gp-widal | Widal.Code as in change 15 (gw-widal): shell output at 10,000 characters, reads at 200 lines |
| gp-out4k | Widal.Code with shell output at 4,000 characters and the cap on file reads off |
| gp-compact | gp-widal, and `AGY_CLI_AUTO_COMPACT_OVERRIDE=40000` |
| gp-out4k-compact | gp-out4k, and `AGY_CLI_AUTO_COMPACT_OVERRIDE=40000` |

The caps are set as a person sets them, after `widal connect`: `widal output-cap on --chars 4000` and `widal
read-cap off` (fields `outputCap` and `readCap` of `widalCode`). The variable is the setup's `env`. The agent gives
it to each command that runs agy, and refuses any other variable. Each Widal.Code setup keeps `widal-check.txt`. Its
line at each start of a session now also states the caps as Widal.Code reads its settings then, for example
`outputcap=4000 readcap=off`. The compaction setups also write `agy-env.txt`: the value set, and the value that
agy's hooks saw at each start.

**Widal.Code's commit.** Every trial runs `c1d8589dc917e93294d9a1c24e5b39b52d48ba03`, the merge commit of pull
request 76. Its files for agy are the same as at `e8920c7`, the commit of change 15: pull request 76 changed only
`src/actions.mjs` and `src/codex.mjs`, in the code of a cap for another agent, which is not in the containers. Both
commands for the caps exist at `e8920c7` too. Pinning `e8920c7` would need a checkout without pull request 76, since the stage runner
refuses a checkout whose files of Widal.Code differ from the pin. With `c1d8589`, a clean checkout of main runs it.

**Measures.** The same as change 15, each variant against gp-baseline: the total cost, as the ratio of the totals
over the tasks both finished, with its 95% interval from drawing the tasks again (10,000 draws, seed 1), and the
difference in the share solved, in points, paired by task. Also, per setup: model calls per session and tokens per
call (input tokens with the cache read, over all requests of a session and its subagents). With 25 tasks and one
run the intervals will be wide, and the pilot proves nothing. The pick goes by the total cost against gp-baseline,
among the variants that solved no more than one task fewer than gp-baseline. A person makes the pick and writes it
down, with these numbers, in the change that registers the next stage.

**Checks while it runs.** The checks of change 15 and its corrections hold, with three additions. A session of a
setup that sets the caps and starts with other caps counts in no number and stops the stage
(`WidalNotConnected`). The rule "the cap on file reads shortened no read", and the rule on reads over 200 lines,
apply only where the read cap is on. Where it is off, the stage stops if that hook shortened a read all the same.
The status file shows, per setup, the caps that its sessions started with and the values of the variable that
agy's hooks saw. That value stops nothing, because whether agy gives its environment to its hooks is not known.
Before the first block the stage runner runs `widal connect` and the commands for the caps in a home folder of its
own, and refuses to start when the caps do not come out as the setup says.

**Cost and cap.** 125 sessions. The estimate is $150: $1.20 per session, the cost per ended session of Neon at
medium in the stopped stages of 30 Nov 2026, as change 15's table gives it. Change 15's own Neon medium stage cost
about $2.20 per session by its first blocks, which would give about $275. The cap is $250. The stage is one block,
so the stop at 90% of the cap and the forecast can act only after that block: the cap does not stop the block, and
at $2.20 a session the pilot ends near $275. The cap for Google in the stage file is $250 too, within change 15's
cap for Google of $11,250 and the $25,000 of Gemini credits. The records go to their own folder,
`/opt/bench/gemini-pilot`, so neither ledger counts the other's spend.

**Not known.** agy 1.5.21 (1 Dec 2026) fixed API key sessions that summed prompt and cache-read tokens across
continued responses, "which inflated reported context usage and triggered premature auto-compaction". The pilot
keeps 1.5.20, as change 15, so its compaction may start before 40,000 real tokens, and the default compaction of
the other setups may be early in the same way. Whether a compaction shows in agy's step records, and whether agy's
hooks see the variable, has not been seen.

**How it runs.** `bench/harbor/v1-gemini-pilot/make.sh` writes the stage file and `dry-run.json` from the committed
files. From a clean checkout of main at `/opt/bench/widal-code-gemini-pilot`, first the dry run with a made-up key,
which spends nothing (`node bench/harbor-stage.mjs --config bench/harbor/v1-gemini-pilot/dry-run.json`), then the
stage (`--config bench/harbor/v1-gemini-pilot/stages/gemini-pilot-neon-medium.json`). The checkout of change 15 at
`/opt/bench/widal-code-gemini-widal` does not move. Where and beside which stages the pilot runs is left to the
person who starts it, and the report says so.

**Checked.** With 2 test workers, on the stand-in for Harbor's agent and a made-up container: the variable reaches
`agy models` and the session and no other command, keys stay in the file of keys, other variables are refused, the
caps run after `widal connect` and a setup fails before its session when they differ, and the stage runner's
records, stop rules and status file for these setups. In a real shell, with this checkout's Widal.Code and with the
files of `e8920c7`: the caps commands, and the line at a session's start before and after them. Not checked: no
real container, no real key, no Harbor of the runner, and no session ran. Nothing was spent.

## Exploratory, 1 Dec 2026: Claude Code's tool search against leaving tools out, on Claude Haiku 5.5

Written on 1 Dec 2026 at 04:45 PST, before any result of this run was read. It is exploratory: not ranked, no default is decided from it alone, and it picks what the next registered stage measures.

**Why.** Nils asked on 1 Dec 2026 to try a search for tools in place of leaving tools out, as an educated guess, with the smaller models first. Claude Code has this built in ("tool search": tools are deferred, the model sees their names and loads a tool with `ToolSearch`). Every Claude setup of this benchmark so far sets `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS=1` (bench/README.md: an API organization with HIPAA settings refuses Claude Code's context management), and Claude Code's documentation says that this setting keeps tool search off and also removes context management (https://code.claude.com/docs/en/mcp.md#configure-tool-search). So every baseline so far ran without two features that a person signed in with a subscription normally has, and the savings of leaving tools out were measured against that baseline.

**What runs.** Stage `sub-ts-haiku` on runner 2, Claude Haiku 5.5 on the second Claude account (correction of 30 Nov 2026 to change 14), the first 50 of the 100 tasks of change 14, one run each, four setups:

- `ts-baseline`: the setup `baseline` of change 14 (experimental features off).
- `ts-default`: the same with `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` removed and `ENABLE_TOOL_SEARCH=true`, so tool search and context management are on, as Claude Code's own default for such a person.
- `ts-next`: the setup `widal-next` (nineteen unused tools left out, experimental features off).
- `ts-next-default`: `widal-next` with experimental features on and tool search on.

The measures are those of change 14 against `ts-baseline`. The named comparisons: `ts-default` against `ts-baseline` (what Claude Code's own features save), and `ts-next-default` against `ts-default` (what leaving tools out still adds on top of them). Cap $40 at list prices on the subscription, not billed. The setups live in `/opt/bench/setups/setups-v1.json` on the runner, as for change 14.

**Also held.** The stage `sub-fable` of change 14 is held so that this run has the subscription first; it starts afterwards.


## Correction, 1 Dec 2026: a killed process is not the usage limit, whatever Harbor names it

This correction was written while the Gemini stages of change 15 ran, before anyone read a result of the stages it touches.

**What was seen.** `gemini-widal-carbon-low`, `gemini-widal-carbon-medium` and `gemini-widal-hydrogen-high` stopped again and again with "the model account reached its usage limit". The account had not reached it. In each case one trial of the task `Soju06__codex-lb-744` or `mozilla-ai__any-llm-1121` ran into the time limit, and Harbor killed the agent's process (exit 137). Harbor then names the failed command `ApiRateLimitError` when the text "rate limit" appears anywhere in it, and the command holds the task's prompt: both tasks are about clients that an API rate-limits. The pattern of the usage limit takes `ApiRateLimitError` (correction of 30 Nov), so the stage stopped, and every restart ran the same task again. On runner 2 this matched 12 trials, all Gemini, all exit 137, all on these two tasks. Of the 101 Claude trials that Harbor named `ApiRateLimitError`, every one ended with exit 1, as the subscription's limit does.

**What changes.** When Harbor's exception says that the process was killed (`Command failed (exit 137)`), only the agent's own end lines can show the usage limit (an `AGY_ERROR` with `RESOURCE_EXHAUSTED`, Claude Code's or Codex's own refusal). Harbor's name for the exception no longer counts then. Such a trial is the agent's miss at the time limit, as any other trial that runs out of time. The checkouts of the running stages take this one change of `bench/harbor.mjs` and nothing else.

## Change 17, 1 Dec 2026: Widal.Code next against Claude Code as it ships, on Claude Sonnet 5.5, two runs

Written on 1 Dec 2026 at 14:40 PST, before any session of this stage ran.

**Why.** Widal.Code next (the setup `widal-next` of the correction of 30 Nov 2026 to change 14: nineteen built-in tools that no session of the stages called are left out) has a proven saving on Haiku, Sonnet and Opus against the baseline of change 14, but that baseline turns Claude Code's tool search and context management off, as every Claude setup of this benchmark does, and each next stage ran once per setup, so the solved difference is known only to about 6 to 8 points. Claude Code 2.1.333 with nothing set has tool search on: its first prompt was 20,152 tokens with nothing set, the same as with `ENABLE_TOOL_SEARCH=true`, and 39,071 with tool search off (measured on 1 Dec 2026 on a computer signed in with a subscription). The exploratory batch on Sonnet 5.5 at effort low found next with tool search on at -10% (-16% to -4%) against Claude Code with tool search on, one run of 47 tasks. The current default list of eight tools became the default after two runs on 99 tasks (stages current and confirm). This stage asks the same of next, against Claude Code as it ships.

**What runs.** Stage `sub-confirm-next` on runner 2, Claude Sonnet 5.5 at its default effort, Claude Code 2.1.330, on the second Claude account (correction of 30 Nov 2026 to change 14), the 100 tasks of change 14, two runs of each setup, blocks of 25 tasks, four sessions at once:

- `cn-default`: the setup `ts-default` of the exploratory batch of 1 Dec 2026, which is the setup `baseline` of change 14 with `CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS` removed and `ENABLE_TOOL_SEARCH=true`. This is the reference.
- `cn-next`: the setup `ts-next-default`, which is `cn-default` with the nineteen tools of `widal-next` denied.

The setups live in `/opt/bench/setups/setups-v1.json` on the runner, as for change 14. A subscription does not refuse context management, so both setups run with Claude Code's experimental features on.

**Measures.** Those of change 14: the primary measure is the ratio of the total costs of `cn-next` to `cn-default` on the runs both made, paired by task and run number, with the interval from resampling the tasks and then the runs inside each task; the solved share in points; the time.

**Decision rule.** Leaving out the nineteen tools becomes the default of `widal apply tools-unused` (the list `PROVEN_TOOLS` in `src/actions.mjs` grows to them) only when both hold: the upper end of the cost interval is below zero, and the lower end of the solved difference is above minus 3 points. When the saving is proven but the solved lower end is at minus 3 points or below, the default stays as it is, and the result is reported as it is. When the saving is not proven, the default stays, and the claim against Claude Code as it ships is not made.

**Cap.** $120 at list prices for the stage, on the subscription, not billed. The estimate is about $60: change 14's Sonnet stage cost about $0.18 a session with tool search off, and tool search on cost 21% less in the exploratory batch, for 400 sessions. The stop rules of change 14 hold, the usage limit and the correction of 1 Dec 2026 about killed processes included.

## Result of change 17, 2 Dec 2026: the nineteen tools become the default

Stage `sub-confirm-next` ended on 1 Dec 2026 at 21:42 PST (4 blocks, 99 tasks paired, two runs each, report `/opt/bench/v1-sub-confirm-next/report-vs-cn-default.md` on runner 2). `cn-next` against `cn-default`: total cost -23% (95% interval -38% to -9%), 82 of 99 tasks cheaper; solved +5.1 points (-1.0 to +11.6); time -11% (-32% to +17%). The upper end of the cost interval is below zero and the lower end of the solved difference is above minus 3 points, so by the registered rule the nineteen tools join `PROVEN_TOOLS` in `src/actions.mjs`, and the default `tools-unused` applies them where a person's own sessions of the last 30 days called none of them.

## Change 18, 2 Dec 2026: a second run of Widal.Code next on Claude Haiku 5.5 and Claude Opus 5.5, to measure the noise of one run

Written on 2 Dec 2026 at 6:30 PST, before any session of these stages ran.

**Why.** The work on Widal.Code as a model router (Linear HER-583, step 3 is HER-615) compares Haiku 5.5 and Opus 5.5 on the sessions of change 14, one run per setup. Its rules (run Haiku, hand the task over to Opus when a check says Haiku failed) differ by one or two tasks in 99, and whether a task is solved can change from one run to the next with the same model and setup. Before any routing rule is registered, this measures how often that happens.

**What runs.** Two stages on runner 2, on the second Claude account (correction of 30 Nov 2026 to change 14), Claude Code 2.1.330, Widal.Code at commit 54727c9 (the commit both first runs used), the setup `widal-next` from `/opt/bench/setups/setups-v1.json` (unchanged since the first runs), each model at its default effort, blocks of 25 tasks, four sessions at once per stage:

- `sub-noise-haiku`: Claude Haiku 5.5. The first run is stage `sub-haiku`, setup `widal-next`.
- `sub-noise-opus`: Claude Opus 5.5. The first run is stage `sub-opus`, setup `widal-next`.

**Tasks.** 50 of the 100 tasks of change 14: the 99 tasks that have a first run without an error of the harness in both `sub-haiku` and `sub-opus` (setup `widal-next`), sorted by name, then `random.Random(20261202).sample(tasks, 50)` in Python. The list is `/opt/bench/router-noise-tasks.json` on runner 2: 20 from swe-rebench 07-2026, 12 from the swe-rebench leaderboard, 12 from SWE-bench Pro, 6 from Terminal-Bench 2.1.

**Measures.** Per model, on the tasks where both runs have a record without an error of the harness:
- the flip rate: the share of tasks solved in one run and not in the other, with a 95% interval from resampling the tasks;
- the solved count of each run;
- the difference between Haiku and Opus in solved tasks in run 1, in run 2 and over both runs, and the spread of that difference that the flip rates imply for one run of 99 tasks.

**What follows.** No default of Widal.Code changes because of these stages. The router doc and HER-583 get the flip rates and say which differences of router step 2 lie inside the noise. Any routing rule is registered afterwards as its own change, with a margin at least as wide as that noise.

**Cap.** $10 for `sub-noise-haiku` and $60 for `sub-noise-opus`, at list prices, on the subscription, not billed. The estimate is about $26 in all: the first runs of `widal-next` cost $3.20 for 99 sessions on Haiku and $48.18 for 99 on Opus, and solved 60 and 72 of them. The stop rules of change 14 hold, the usage limit and the correction of 1 Dec 2026 about killed processes included.

## Result of change 18, 2 Dec 2026: about one task in ten flips between runs

Both stages ended on 2 Dec 2026, `sub-noise-haiku` at about 9:30 PST and `sub-noise-opus` at about 10:00 PST, 2 blocks each, 50 of 50 sessions, no error of the harness. On the 50 tasks, against the first runs of `sub-haiku` and `sub-opus` (setup `widal-next`):

- Claude Haiku 5.5: 33 solved in run 1, 30 in run 2; 5 tasks flipped = 10% (95% interval 2% to 18%), 1 solved only in run 2 and 4 only in run 1; cost $2.24 and $1.76.
- Claude Opus 5.5: 36 solved in run 1, 38 in run 2; 6 tasks flipped = 12% (4% to 22%), 4 solved only in run 2 and 2 only in run 1; cost $24.35 and $27.68.
- 1 task flipped on both models. Opus solved 3 more tasks than Haiku in run 1 and 8 more in run 2.

For one run of 99 tasks, these flip rates put the spread of Haiku's solved count at about 2.2 tasks, of Opus's at about 2.4, and of the difference between them at about 3.3, so about 6.5 tasks either way at 95%. Router step 2's handover rules at -1 and -2 tasks against always Opus lie inside that noise, and the rules at -8 and -13 lie outside it. As registered, no default of Widal.Code changes because of this result.

Correction: the registration of change 18 says it was written at 6:30 PST. It was written at about 6:27 PST and merged at 6:29 PST, and the stages started at 6:29:53 PST, after the merge.

## Change 19, 2 Dec 2026: the nineteen unused tools left out, against Claude Code as it ships, on Claude Fable 5.2, two runs

Written on 2 Dec 2026 at 10:10 PST, before any session of this stage ran.

**Why.** Change 17 proved, on Claude Sonnet 5.5, that leaving out the nineteen built-in tools that no session called saves cost against Claude Code as it ships (-23%, interval -38% to -9%), and Widal.Code 0.5.0 made it the default on every model. On Claude Fable 5.2 it is unmeasured: the Fable stage of change 14 ran `widal-next-fable`, which also raised the effort from Fable's default (medium) to high, and so measured the effort level (+73% cost), not the tool list.

**What runs.** Stage `sub-fable-next` on runner 2: the stage `sub-confirm-next` of change 17 with Claude Fable 5.2 (`anthropic/claude-fable-5-2`) in place of Sonnet, everything else the same: Widal.Code at commit 110ed7b, Claude Code 2.1.330, the second Claude account, Fable's default effort (no effort set), the 100 tasks of change 14, two runs of each setup, blocks of 25 tasks, four sessions at once.

- `fn-default`: the setup `ts-default` (Claude Code as it ships, tool search on). This is the reference.
- `fn-next`: the setup `ts-next-default`, which is `fn-default` with the nineteen tools denied.

**Measures.** Those of change 17: the ratio of the total costs of `fn-next` to `fn-default` on the runs both made, paired by task and run number, with the interval from resampling the tasks and then the runs inside each task; the solved difference in points; the time.

**Decision rule.**
- When the upper end of the cost interval is below zero and the lower end of the solved difference is above minus 3 points, the saving holds on Fable, and Widal.Code may say so.
- When the lower end of the solved difference is at minus 3 points or below, Widal.Code stops leaving out the nineteen tools on Fable by default (an exception for that model in `tools-unused`), and the result is reported as it is.
- Otherwise the default stays as it is, because it is not shown to cost solved tasks, and no saving is claimed for Fable.

**Cap.** $500 at list prices for the stage, on the subscription, not billed. The estimate is about $300: change 14's Fable baseline cost $87.85 for 98 sessions with tool search off, and tool search on cost about a fifth less on Sonnet, for 400 sessions. The stop rules of change 14 hold, the usage limit and the correction of 1 Dec 2026 about killed processes included.
