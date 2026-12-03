// One stage of the benchmark on public task sets: every setup on every task, in blocks, with a ledger
// of the spend and rules that stop the stage.
//
//   node bench/harbor-stage.mjs --config <stage.json> [--plan]
//
// The tasks are shuffled with a fixed seed and cut into blocks. Every setup runs every task of a block
// before the next block starts, so a stop at any point leaves complete pairs. Inside a block the run
// numbers go one after another: the setups of run 1 run at the same time, then the setups of run 2, and
// so on. A setup is compared with the reference setup of the same run number, so the two still run at
// the same time under the same load. Starting every setup of a block at once (four setups in the runs
// of Nov 2026) put too many trials on the runner, and trials ran out of time while they started.
//
// Before the first block the runner waits until Docker answers `docker info`. After each block it reads
// Harbor's results into records (bench/harbor.mjs), adds up the spend per provider and per stage from
// the cost that Claude Code reports, writes status.md, and stops when:
//
// - a trial of the block ended because the model account reached its usage limit or had too little
//   credit left;
// - the stage reached `stopAt` (90%) of its cap, or a provider reached it of its cap;
// - before a block: the trials of the block that are not done yet, at the stage's mean cost per trial
//   so far, would take the stage over its cap, or a provider over its cap. The other rules look only
//   at what was spent, so without this one the last block could end well above the cap;
// - more than `maxHarnessErrors` (10%) of a block's trials ended on an error of the harness;
// - a setup solved `safetyGap` (20 points) fewer tasks than the reference setup after two blocks;
// - for a setup with Widal.Code in the Antigravity CLI ("widalCode"): a trial of the block whose session
//   started without every entry of Widal.Code and its status line (WIDAL_NOT_CONNECTED in bench/harbor.mjs);
//   and, once the setup has trials that count, each of its two caps on its own: its runner ran no command
//   (the cap on shell output did not act), its hook shortened no read, or a read showed more lines than the
//   cap on file reads lets through (capStop). A setup that turns the cap on file reads off ("readCap": false
//   in "widalCode", the pilot of 1 Dec 2026) is not held to the last two, and stops when that hook shortened
//   a read all the same. A setup that sets the caps ("outputCap", "readCap") also stops the stage when a
//   session started with other caps than those (WIDAL_NOT_CONNECTED);
// - before a block: the checkout of Widal.Code that the setup uploads is no longer clean, or no longer runs
//   the commit that the stage names ("widalCodeCommit", checkCheckout), also for a Codex setup with
//   "beforeSession";
// - a trial of a Codex setup of the stage, in any block, ran and has no cost: its spend is in no cap and
//   no forecast (Harbor leaves the cost of a Codex session empty when one of its subagents has no count of
//   tokens). The rule reads all the stage's records, so it holds after a restart, until the cost is
//   written into the trial's record;
// - with "codexChecks", the files of the block's Codex trials break a rule (see codexBlockCheck).
//
// The forecast takes the mean over the trials that have a cost, so a trial without one does not make
// the mean smaller.
//
// The last two stops wait for a person: the runner writes <out>/stopped/<stage>.json with the reason, and
// refuses to start the stage while that file is there (checkHeld). A person finds the cause, writes it in
// a correction of the plan, and removes the file. A second start of a stage that still runs is refused
// too (claimRun), so that no open trial runs twice.
//
// While the stage runs it can keep the disk of the machine from filling up with Docker images
// (`diskCleanup`, off by default).
//
// status.md shows the spend and the health of the run, never the comparison between the setups, so
// that nobody reads the result before the stage ends. A stage that is run again skips every task a
// setup already finished. --plan prints the blocks, the order of the run numbers and the commands, and
// runs nothing.
//
// The stage file:
//   name          the stage, for example "pilot"
//   out           the folder of the records, ledger.json and status.md (shared by all stages)
//   jobs          the folder of Harbor's job folders
//   commands      per provider, the command that starts Harbor, for example
//                 {"api": ["/opt/bench/with-key.sh", "/opt/bench/harbor.sh"], "bedrock": ["/opt/bench/harbor.sh"]}.
//                 The provider's API key belongs in the environment of this command: its first program can
//                 be a script that exports the key and then runs the rest. The agents read the key there.
//   keyNames      per provider, the name of its key in the benchmark's key store (AWS Systems Manager
//                 Parameter Store), for example {"openai": "/widal-bench/openai-api-key-2026-11-30"}. The
//                 runner then starts the provider's command through bench/with-stored-key.sh of this
//                 checkout, which reads that key into the provider's variable (KEY_VARIABLE), so a new key
//                 needs a new name here and no change of code. The key is on no command line.
//   env           per provider, variables for the agent (Harbor's --ae), for example {"bedrock": {"CLAUDE_CODE_USE_BEDROCK": "1"}}.
//                 They are on Harbor's command line, where the process list of the machine shows them, so
//                 they are for settings and never for a key: a stage is refused when a variable here holds
//                 a key by its name (see checkEnv). A value "${env:NAME}" is read from the runner's
//                 environment when the command is made, and every such value is masked in the logs.
//   setupsFile    the file of setups for bench/harbor/setup_agent.py. A setup there with "widalCode" (Widal.Code
//                 in a session of the Antigravity CLI) names the entries of the CLI's hooks file that
//                 `widal connect` must write. Before the first block the runner runs `widal connect` of the
//                 Widal.Code that the setup uploads, in a home folder of its own, and refuses to start when
//                 an entry or the status line is missing (checkWidalCode), so that no trial runs a
//                 Widal.Code from before the change that the stage measures. Such a stage also needs
//                 "widalCodeCommit".
//   widalCodeCommit   the full id of the commit of Widal.Code that every trial of a setup with "widalCode",
//                 or of a Codex setup with "beforeSession" (codexWidalSetups), runs. The runner refuses to
//                 start, and stops before a block, when the checkout that the setup uploads is not a clean
//                 git checkout, does not hold that commit, or has other files of Widal.Code (APP_FILES in
//                 src/app.mjs) than that commit. A later commit that changes only the benchmark is allowed.
//                 Each record of such a setup keeps the commit and the checkout's own commit, the status file
//                 names the commit, and the ledger lists the checkout's commits per stage ("checkouts").
//                 A Codex setup there with "beforeSession" (Widal.Code in a Codex session, run just before
//                 the session) has its steps run once on this machine before the first block, as the
//                 container would run them, and the runner refuses to start when one fails
//                 (checkBeforeSession).
//   claudeCode    the version of Claude Code to install
//   setups        [{"id", "model", "provider", "arm" (default: id), "rep" (default: 1), "agent"}]. "agent" is
//                 another Harbor agent. "codex" runs the setup "id" of the file of setups with
//                 bench/harbor/codex_setup_agent.py, and "antigravity" (Google's Antigravity CLI, for the
//                 Gemini 4 models) with bench/harbor/antigravity_setup_agent.py; any other agent gets no
//                 setup.
//   codex         the version of Codex to install (default: Harbor's)
//   antigravity   the version of the Antigravity CLI to install. A stage with an "antigravity" setup
//                 needs it: without a named version the newest release is installed, and it updates
//                 itself while the stage runs.
//   reference     the setup the safety rule compares with (default: the first)
//   tasks         [{"dataset", "task"}]
//   blockSize     tasks per block (default 25)
//   seed          the seed of the shuffle
//   concurrency   trials at a time per setup (default 2)
//   runNumbersTogether   true: every setup of a block starts at the same time, whatever its run number,
//                 as the runner did until 25 Nov 2026 (default false: the run numbers one after another)
//   taskSetsTogether   true: within a setup, the task sets of a block (one Harbor command each) run at the
//                 same time instead of one after the other, each with at most `concurrency` trials at a time
//                 and at most half its tasks at once, so that a block waits for its slowest task once and not
//                 once per task set (default false)
//   setupTimeoutMultiplier   Harbor's --agent-setup-timeout-multiplier (default 5, which is 30 minutes):
//                 installing Claude Code in many containers at once can take longer than Harbor's 360
//                 seconds, and the setup ends before the agent starts, so a longer limit changes no measure
//   dockerWait    the seconds to wait for Docker to answer `docker info` before the first block (default
//                 300; 0 does not check, for a stage that does not run its tasks in Docker)
//   downloadRetries   how often a Harbor command starts again when the download of its tasks failed
//                 (default 2)
//   diskCleanup   {"above": 70, "path": "/", "every": 120}: while the stage runs, the runner looks every
//                 `every` seconds at how full the disk that holds `path` is. Above `above` percent it
//                 removes Docker's build cache and the images that no container uses, and nothing else:
//                 no network, no container and no volume (see DISK_CLEANUP). Each cleanup is written to
//                 disk-cleanup-<stage>.log in `out`, with the time it started and ended. Off by default,
//                 because on a person's own computer it would remove their images too. Meant for a
//                 machine that only runs the benchmark, where a few hundred task images fill the disk.
//   cap           the most the stage may spend, in dollars
//   providerCaps  the most each provider may spend over all stages, for example {"api": 1500, "bedrock": 1500}
//   stopAt, maxHarnessErrors, safetyGap   the stop rules (defaults 0.9, 0.1, 0.2)
//   spendApproval "pending" while nobody has approved the stage's spend: the runner then refuses to start
//                 it (--plan still works). Once a person has approved it, a correction of the plan says so,
//                 and this names who approved and when. Without the field, nothing is checked.
//   runsAlone     true: the stage starts only when no other stage runs with the same "out", and no other
//                 stage starts while it runs (see claimRun). For the stages whose blocks cost the most, so
//                 that two blocks that run at the same time cannot take a provider over its cap.
//   codexChecks   {"outputCap": 1000, "capped": ["<setup id>"], "effort": "low"}: after each block the runner
//                 reads the files of the block's Codex trials (bench/codex-trials.mjs) and stops when the note
//                 of Codex's settings of a capped setup's session does not hold `tool_output_token_limit =
//                 outputCap`, or another Codex setup's note holds that key; when Codex recorded no limit on
//                 tool output for a setup's sessions; when it recorded another limit than the cap's for a
//                 capped setup, or none of that setup's outputs was longer than the cap's limit; when it
//                 recorded a limit no larger than the cap's for another Codex setup, or none of that setup's
//                 outputs was longer than the cap's limit; or when a turn of a session's main thread ran at
//                 another effort level than "effort", or names no level (see codexBlockCheck).
//   dryRun        true: a dry run with a made-up key, which no model takes, so it spends nothing. The runner
//                 refuses such a stage when it names a key of the key store ("keyNames"), or when its command
//                 does not start with the script of this checkout that gives Harbor the made-up key of its
//                 provider (MADE_UP_KEY), so that no real key can reach Harbor. No tool runs without a model,
//                 so the rules of "codexChecks" on tool outputs and the rule of Codex trials without a cost
//                 do not apply (a session that spent tokens without a cost still stops it), and its stops do
//                 not wait for a person.
import { spawn, spawnSync } from 'node:child_process'
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statfsSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { APP_FILES } from '../src/app.mjs'
import { BYTES_PER_TOKEN, codexTrial, limitOf } from './codex-trials.mjs'
import { capsWanted, importJobs, READ_CAP_LINES, readRecords, taskFile, trialFolders, trialsOf, USAGE_LIMIT_ERROR, WIDAL_NOT_CONNECTED } from './harbor.mjs'
import { seeded } from './stats.mjs'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const ROOT = join(HERE, '..')
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** The tasks in an order fixed by the seed. */
export function shuffled(list, seed) {
  const random = seeded(seed)
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

export const blocksOf = (tasks, size, seed) => {
  const order = shuffled(tasks, seed)
  const blocks = []
  for (let i = 0; i < order.length; i += size) blocks.push(order.slice(i, i + size))
  return blocks
}

/** The names that say a variable holds a key: the same as KEY_NAME in bench/harbor/setup_agent.py. */
export const KEY_NAME = /KEY|TOKEN|SECRET|PASSWORD|CREDENTIAL/i

/**
 * The variable in which each provider's agent finds its key, for "keyNames". A Claude subscription is not
 * here: its script also unsets the API key and sets CLAUDE_FORCE_OAUTH, and Bedrock signs in with AWS.
 */
export const KEY_VARIABLE = { api: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY', google: 'GEMINI_API_KEY' }

/** The script that reads a key of the key store by its name and runs a command with it (see "keyNames"). */
export const WITH_STORED_KEY = join(ROOT, 'bench', 'with-stored-key.sh')

/**
 * Refuses the "env" of a stage when it would put a key on a command line. Its variables are given to
 * Harbor with --ae. They are then on Harbor's own command line, and Harbor adds them to the command line
 * of every command in the container after the agent has seen the command, so the agent's file of keys
 * cannot hold them. A variable is refused when its name says key, or when its value "${env:NAME}" reads
 * a variable whose name says key. The check goes by the name alone, so a setting whose name only looks
 * like a key (a limit of tokens, for example) is refused too.
 * @param {Record<string, Record<string, string>>} env Per provider, the variables.
 */
export function checkEnv(env) {
  for (const [provider, variables] of Object.entries(env ?? {})) {
    for (const [name, value] of Object.entries(variables ?? {})) {
      const read = /^\$\{env:([A-Z0-9_]+)\}$/.exec(String(value))?.[1]
      const named = KEY_NAME.test(name)
      if (!named && !(read && KEY_NAME.test(read))) continue
      const what = named ? `the variable ${name}, which holds a key by its name` : `the variable ${name} with the value of ${read}, which holds a key by its name`
      throw new Error(
        `The stage's "env" for the provider "${provider}" has ${what}. The variables of "env" are put on Harbor's command line (--ae), where the process list of the machine shows them. ` +
          `Give the key in the environment of the command instead: the first program of "commands" for this provider can be a script that exports the key and then starts Harbor, as /opt/bench/with-key.sh does for the Anthropic key. ` +
          'The agent reads the key from that environment and gives it to the container in a file.',
      )
    }
  }
}

/**
 * The script of this checkout that gives Harbor a made-up key of each provider, for a dry run ("dryRun"). Each
 * takes every other way to a key of its provider out of the environment first.
 */
export const MADE_UP_KEY = { openai: 'with-made-up-openai-key.sh', google: 'with-made-up-key.sh' }

/**
 * Refuses a dry run that a real key could reach: one that names a key of the key store (the runner would start
 * Harbor through bench/with-stored-key.sh), or one whose command does not start with the made-up key's script of
 * its provider. That script is the last program before Harbor, so it replaces any key of the runner's
 * environment.
 */
function checkDryRun(c) {
  if (Object.keys(c.keyNames ?? {}).length) throw new Error(`The stage "${c.name}" is a dry run ("dryRun"), which runs with a made-up key, and it names a key of the key store ("keyNames"). Leave out "keyNames".`)
  for (const provider of new Set(c.setups.map((s) => s.provider))) {
    const first = c.commands[provider][0]
    const script = MADE_UP_KEY[provider]
    if (!script || typeof first !== 'string' || first.split('/').pop() !== script) {
      throw new Error(`The stage "${c.name}" is a dry run ("dryRun"), so its command for the provider "${provider}" starts with the script that gives Harbor a made-up key${script ? `, bench/${script}` : ' (there is none for this provider)'}. It starts with ${JSON.stringify(first ?? null)}.`)
    }
  }
}

/** The defaults of a stage file, filled in and checked. */
export function stageOf(config) {
  const c = { blockSize: 25, concurrency: 2, setupTimeoutMultiplier: 5, dockerWait: 300, downloadRetries: 2, stopAt: 0.9, maxHarnessErrors: 0.1, safetyGap: 0.2, env: {}, ...config }
  for (const key of ['name', 'out', 'jobs', 'setupsFile', 'claudeCode']) if (typeof c[key] !== 'string' || !c[key]) throw new Error(`The stage needs "${key}".`)
  if (!(c.cap > 0)) throw new Error('The stage needs a "cap" in dollars.')
  if (!Array.isArray(c.setups) || !c.setups.length) throw new Error('The stage needs "setups".')
  if (!Array.isArray(c.tasks) || !c.tasks.length) throw new Error('The stage needs "tasks".')
  checkEnv(c.env)
  for (const [provider, name] of Object.entries(c.keyNames ?? {})) {
    if (!KEY_VARIABLE[provider]) throw new Error(`The stage's "keyNames" names a key for the provider "${provider}". It is for the providers ${Object.keys(KEY_VARIABLE).join(', ')}.`)
    if (typeof name !== 'string' || !/^\/[A-Za-z0-9_.\/-]+$/.test(name)) throw new Error(`The stage's "keyNames" for the provider "${provider}" is ${JSON.stringify(name)}, which is not the name of a key in the store. Such a name starts with /, for example /widal-bench/openai-api-key-2026-11-30.`)
  }
  c.setups = c.setups.map((s) => {
    if (!s.id || !s.model || !s.provider) throw new Error('Each setup of the stage needs "id", "model" and "provider".')
    if (!Array.isArray(c.commands?.[s.provider])) throw new Error(`The stage needs a command for the provider "${s.provider}".`)
    return { arm: s.id, rep: 1, ...s }
  })
  // One provider per stage: every setup then runs under the same conditions, and the spend per
  // provider in the status file does not give away the cost of one setup.
  if (new Set(c.setups.map((s) => s.provider)).size > 1) throw new Error('All setups of a stage use the same provider.')
  const byAntigravity = c.setups.filter((s) => s.agent === 'antigravity')
  if (byAntigravity.length && (typeof c.antigravity !== 'string' || !c.antigravity)) {
    throw new Error('A stage with a setup that the Antigravity CLI runs needs "antigravity": the version of the CLI to install. Without one the newest release is installed, and it updates itself while the stage runs.')
  }
  // Harbor takes the part after "gemini/" as the CLI's model. With another start it gives the CLI the
  // whole text and registers it as a model of the user's own, which takes another request path.
  for (const s of byAntigravity) {
    if (!/^gemini\/[^/]+$/.test(s.model)) throw new Error(`The setup "${s.id}" is run by the Antigravity CLI, so its model is written "gemini/" and then the name the CLI lists, for example gemini/gemini-4-neon-medium. It has "${s.model}".`)
  }
  if (c.widalCodeCommit !== undefined && !/^[0-9a-f]{40}$/.test(String(c.widalCodeCommit))) throw new Error(`The stage's "widalCodeCommit" is ${JSON.stringify(c.widalCodeCommit)}, which is not the full id of a commit (40 signs of 0 to 9 and a to f).`)
  if (c.spendApproval !== undefined && (typeof c.spendApproval !== 'string' || !c.spendApproval.trim())) throw new Error('The stage option "spendApproval" is "pending", or the name of the person who approved the stage\'s spend and when.')
  if (c.runsAlone !== undefined && typeof c.runsAlone !== 'boolean') throw new Error('The stage option "runsAlone" is true or false.')
  if (c.dryRun !== undefined && typeof c.dryRun !== 'boolean') throw new Error('The stage option "dryRun" is true or false.')
  if (c.dryRun) checkDryRun(c)
  if (c.codexChecks != null) {
    const k = c.codexChecks
    const codex = new Set(c.setups.filter((s) => s.agent === 'codex').map((s) => s.id))
    if (!(Number.isInteger(k.outputCap) && k.outputCap > 0)) throw new Error('The stage option "codexChecks" needs "outputCap": the cap on tool output in tokens that the capped setups set.')
    if (!Array.isArray(k.capped) || !k.capped.length || k.capped.some((id) => !codex.has(id))) throw new Error(`The stage option "codexChecks" needs "capped": the ids of its Codex setups that set the cap (its Codex setups: ${[...codex].join(', ') || 'none'}).`)
    if (k.effort !== undefined && (typeof k.effort !== 'string' || !k.effort)) throw new Error('The stage option "codexChecks" has an "effort" that is not the name of a level.')
  }
  c.reference ??= c.setups[0].id
  c.providerCaps ??= {}
  if (c.diskCleanup != null) {
    const d = c.diskCleanup
    if (typeof d !== 'object' || !(d.above >= 1 && d.above <= 99)) throw new Error('The stage option "diskCleanup" needs "above": the percent of the disk in use (1 to 99) above which Docker images are removed.')
    c.diskCleanup = { path: '/', every: 120, ...d }
    if (!(c.diskCleanup.every > 0)) throw new Error('The stage option "diskCleanup" needs "every" as a number of seconds above 0.')
  }
  return c
}

/** Spend per provider, per stage, and per stage and provider, from the records' reported cost. */
export function ledgerOf(records) {
  const ledger = { total: 0, providers: {}, stages: {}, checkouts: {} }
  for (const r of records) {
    const cost = r.cost ?? 0
    ledger.total += cost
    if (r.provider) ledger.providers[r.provider] = (ledger.providers[r.provider] ?? 0) + cost
    if (r.stage) ledger.stages[r.stage] = (ledger.stages[r.stage] ?? 0) + cost
    // Which commits of the checkout ran the trials of the stage's setups with Widal.Code (checkCheckout).
    if (r.stage && r.checkoutCommit) {
      const seen = (ledger.checkouts[r.stage] ??= [])
      if (!seen.includes(r.checkoutCommit)) seen.push(r.checkoutCommit)
    }
  }
  return ledger
}

/** The records of one stage, by setup: the trials, errors of the harness and solved tasks. */
function healthOf(records, stage) {
  const of = {}
  for (const r of records.filter((x) => x.stage === stage.name)) {
    const h = (of[r.setup ?? r.arm] ??= { trials: 0, harnessErrors: 0, agentErrors: 0, solved: 0, usable: 0 })
    h.trials++
    if (r.harnessError) h.harnessErrors++
    else {
      h.usable++
      if (r.closed) h.solved++
      if (r.error) h.agentErrors++
    }
  }
  return of
}

/**
 * Whether the stage must stop before its next block, and why.
 * @param {object[]} records Every record of the folder.
 * @param {object} stage The stage, from stageOf.
 * @param {{blocksDone: number, lastBlock?: object[], nextTrials?: number}} progress The blocks done, the
 *   records of the last one, and before a block the number of its trials that are not done yet.
 */
export function stopRule(records, stage, { blocksDone, lastBlock = [], nextTrials = 0 }) {
  // The usage limit comes first: every later session would end on the same error, whatever the caps say.
  const limited = lastBlock.filter((r) => r.harnessError === USAGE_LIMIT_ERROR).length
  if (limited) return { stop: true, why: `the model account reached its usage limit: ${limited} of ${lastBlock.length} trials of the last block ended on that error and count in no number` }
  // A session that ran without Widal.Code connected: every later one may too, until the cause is found.
  const unconnected = lastBlock.filter((r) => r.harnessError === WIDAL_NOT_CONNECTED)
  const capsToo = unconnected.some((r) => r.widal?.wanted) ? ', or with other caps than the setup sets' : ''
  if (unconnected.length) return { stop: true, why: `${unconnected.length} trials of the last block (${[...new Set(unconnected.map((r) => r.setup ?? r.arm))].join(', ')}) started a session without every entry of Widal.Code and its status line${capsToo} (no complete line WIDAL_AT_START), and count in no number` }
  // A Codex trial that ran and has no cost spent money that no cap and no forecast sees. All the stage's
  // records count, not only the last block's, so the stop holds after a restart until the cost is in the
  // trial's record. A dry run spends nothing, and its trials have no cost.
  const codex = new Set(stage.setups.filter((s) => s.agent === 'codex').map((s) => s.id))
  const unpriced = stage.dryRun ? [] : records.filter((r) => r.stage === stage.name && !r.harnessError && typeof r.cost !== 'number' && codex.has(r.setup ?? r.arm))
  if (unpriced.length) return { stop: true, hold: true, why: `${unpriced.length} trials of the stage ran Codex and have no cost, so their spend is in no cap (${unpriced.slice(0, 3).map((r) => `${r.setup ?? r.arm} on ${r.task}`).join(', ')}${unpriced.length > 3 ? ', ...' : ''}). Find their cost and write it into their records ("cost") before the stage goes on` }
  const ledger = ledgerOf(records)
  const spent = ledger.stages[stage.name] ?? 0
  if (spent >= stage.stopAt * stage.cap) return { stop: true, why: `the stage spent $${spent.toFixed(2)}, ${Math.round((100 * spent) / stage.cap)}% of its cap of $${stage.cap}` }
  for (const [provider, cap] of Object.entries(stage.providerCaps)) {
    const used = ledger.providers[provider] ?? 0
    if (used >= stage.stopAt * cap) return { stop: true, why: `the provider "${provider}" spent $${used.toFixed(2)}, ${Math.round((100 * used) / cap)}% of its cap of $${cap}` }
  }
  // The forecast of the next block, from the trials of this stage that did not end on an error of the
  // harness (such a trial is run again, and its cost is in what was spent) and that have a cost (one
  // without a cost would make the mean smaller than what was spent per trial).
  const counted = records.filter((r) => r.stage === stage.name && !r.harnessError && typeof r.cost === 'number').length
  if (nextTrials > 0 && counted > 0) {
    const ahead = (nextTrials * spent) / counted
    const per = `${nextTrials} trials of the next block, at $${(spent / counted).toFixed(2)} a trial so far,`
    if (spent + ahead > stage.cap) return { stop: true, why: `the ${per} would take the stage to about $${(spent + ahead).toFixed(2)}, over its cap of $${stage.cap}` }
    for (const provider of new Set(stage.setups.map((s) => s.provider))) {
      const cap = stage.providerCaps[provider]
      const used = ledger.providers[provider] ?? 0
      if (cap !== undefined && used + ahead > cap) return { stop: true, why: `the ${per} would take the provider "${provider}" to about $${(used + ahead).toFixed(2)}, over its cap of $${cap}` }
    }
  }
  if (lastBlock.length) {
    const errors = lastBlock.filter((r) => r.harnessError).length
    if (errors / lastBlock.length > stage.maxHarnessErrors) return { stop: true, why: `${errors} of ${lastBlock.length} trials of the last block ended on an error of the harness` }
  }
  const caps = capStop(records, stage)
  if (caps) return { stop: true, why: caps }
  if (blocksDone >= 2) {
    const health = healthOf(records, stage)
    const ref = health[stage.reference]
    if (ref?.usable) {
      for (const [setup, h] of Object.entries(health)) {
        if (setup === stage.reference || !h.usable) continue
        if (ref.solved / ref.usable - h.solved / h.usable > stage.safetyGap) return { stop: true, why: `the safety rule: the setup "${setup}" solved far fewer tasks than "${stage.reference}"` }
      }
    }
  }
  return { stop: false }
}

/** The trials of a stage's setup with Widal.Code that count (no error of the harness), by setup. */
function widalTrials(records, stage) {
  const of = new Map()
  for (const r of records) if (r.stage === stage.name && r.widal && !r.harnessError) of.set(r.setup ?? r.arm, [...(of.get(r.setup ?? r.arm) ?? []), r])
  return of
}

/** The sum of a number over records, read with `pick`. */
const total = (records, pick) => records.reduce((n, r) => n + (pick(r) ?? 0), 0)

/**
 * Why a setup with Widal.Code must stop, from what its trials that count show of each of its caps, or null.
 * Once the setup has such trials (after its first block), each cap is checked on its own: the runner of the
 * cap on shell output ran no command (agy did not run the rewritten commands, or the hook never acted), the
 * hook of the cap on file reads shortened no read, or a read showed more lines than that cap lets through
 * (agy did not apply the shortened range). The cap on file reads is checked only where it is on: in a
 * setup that turns it off ("readCap": false in "widalCode", so its records' `widal.wanted.readcap` is
 * "off"), reads of any length are what the setup measures, and its hook must shorten none.
 */
export function capStop(records, stage) {
  for (const [setup, trials] of widalTrials(records, stage)) {
    const n = `${trials.length} trials of the setup "${setup}"`
    if (total(trials, (r) => r.widal.caps?.run) === 0) return `the cap on shell output acted in none of the ${n}: Widal.Code's runner ran no command (it rewrote ${total(trials, (r) => r.widal.caps?.outputCap)})`
    if (trials.every((r) => r.widal.wanted?.readcap === 'off')) {
      const shortened = total(trials, (r) => r.widal.caps?.readCap)
      if (shortened > 0) return `the cap on file reads is off in the setup "${setup}", and its hook shortened ${shortened} reads in the ${n}`
      continue
    }
    if (total(trials, (r) => r.widal.caps?.readCap) === 0) return `the cap on file reads shortened no read in the ${n}`
    const long = total(trials, (r) => r.agySteps?.longReads)
    if (long > 0) return `${long} reads in the ${n} showed more than ${READ_CAP_LINES} lines, so the cap on file reads did not hold for them`
  }
  return null
}

/** The status file: spend against the caps and the health of the run, without the comparison. */
export function statusOf(records, stage, { blocksDone, blocks, stopped, codex = null }) {
  const ledger = ledgerOf(records)
  const health = healthOf(records, stage)
  const money = (x) => `$${(x ?? 0).toFixed(2)}`
  const lines = [
    `# Stage "${stage.name}"`,
    '',
    `Updated ${new Date().toISOString()}. Blocks done: ${blocksDone} of ${blocks}.${stopped ? ` Stopped: ${stopped}.` : ''}`,
    '',
    '| spend | so far | cap | share |',
    '| --- | --- | --- | --- |',
    `| this stage | ${money(ledger.stages[stage.name])} | ${money(stage.cap)} | ${Math.round((100 * (ledger.stages[stage.name] ?? 0)) / stage.cap)}% |`,
    ...Object.entries(stage.providerCaps).map(([p, cap]) => `| provider ${p}, all stages | ${money(ledger.providers[p])} | ${money(cap)} | ${Math.round((100 * (ledger.providers[p] ?? 0)) / cap)}% |`),
    '',
    'The health of the run per setup. Solved tasks and cost per setup are left out on purpose, until the stage has ended.',
    '',
    '| setup | trials | errors of the harness | errors of the agent (time or budget limit, API) |',
    '| --- | --- | --- | --- |',
    ...stage.setups.map((s) => {
      const h = health[s.id] ?? { trials: 0, harnessErrors: 0, agentErrors: 0 }
      return `| ${s.id} | ${h.trials} | ${h.harnessErrors} | ${h.agentErrors} |`
    }),
    '',
  ]
  // The Antigravity CLI: what the step records and Widal.Code's notes show, per setup. These are counts of
  // the harness and of the caps, not a result.
  const mine = records.filter((r) => r.stage === stage.name && (r.agySteps || r.widal))
  if (mine.length) {
    lines.push(
      '## Antigravity CLI',
      '',
      ...(stage.widalCodeCommit ? [`The setups with Widal.Code run its commit ${stage.widalCodeCommit}.`, ''] : []),
      `Per setup, over its trials that count: shell commands, those whose output shows that the shell could not run them, reads that name their lines, and those that showed more than ${READ_CAP_LINES} lines. For a setup with Widal.Code also the trials whose sessions all started with Widal.Code connected, what its caps noted, and the caps its sessions started with. For a setup with variables for the CLI ("env"), the values that the CLI's hooks saw at the start of its sessions.`,
      '',
      '| setup | trials | commands | with a shell error | reads | over the cap | Widal.Code connected | rewritten | run by the cap | cut | reads shortened | caps at start | variables at start |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      ...stage.setups.map((s) => {
        const trials = mine.filter((r) => (r.setup ?? r.arm) === s.id && !r.harnessError)
        const w = trials.filter((r) => r.widal)
        const steps = (k) => total(trials, (r) => r.agySteps?.[k])
        const cap = (k) => (w.length ? String(total(w, (r) => r.widal.caps?.[k])) : '')
        const atStart = [...new Set(w.flatMap((r) => r.widal.capsAtStart ?? []))].join('; ')
        const variables = [...new Set(trials.flatMap((r) => r.agyEnv?.atStart ?? []))].join('; ')
        return `| ${s.id} | ${trials.length} | ${steps('commands')} | ${steps('shellErrors')} | ${steps('reads')} | ${steps('longReads')} | ${w.length ? `${w.filter((r) => r.widal.connected).length} of ${w.length}` : ''} | ${cap('outputCap')} | ${cap('run')} | ${cap('cut')} | ${cap('readCap')} | ${atStart} | ${variables} |`
      }),
      '',
    )
  }
  if (codex) {
    const ran = ledger.checkouts[stage.name] ?? []
    lines.push('## Codex', '')
    if (stage.widalCodeCommit) lines.push(`The setups with Widal.Code run its commit ${stage.widalCodeCommit}${ran.length ? `, from a checkout at ${ran.join(', ')}` : ''}.`, '')
    const cap = stage.codexChecks?.outputCap
    const capLimit = cap ? limitOf(cap) : null
    lines.push(`The tool outputs of the Codex sessions of block ${codex.block}, in Codex's own files, which keep each output as the tool gave it. Limits: the limit that Codex cut the model's copy of the outputs to, in tokens, as it recorded it, with the number of outputs; the cap of ${cap ?? '?'} tokens gives ${capLimit ?? '?'}, and the 10,000 tokens of Codex's own list of models give 12000. Long: longer than ${capLimit ? `${capLimit} tokens (${capLimit * BYTES_PER_TOKEN} bytes)` : 'the cap\'s limit'}, so the cap cuts it. Cut by the tool: the output holds a marker of a cut that its own tool made. Turns without a level: turns of a main thread that name no effort level.`, '')
    lines.push('| setup | sessions | tool outputs | limits | without a limit | long | cut by the tool | longest, bytes | effort levels | turns without a level |', '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |')
    for (const [id, c] of Object.entries(codex.setups)) lines.push(`| ${id} | ${c.sessions} | ${c.outputs} | ${limitsText(c.limits) || 'none'} | ${c.noLimit} | ${c.long} | ${c.cut} | ${c.longest} | ${c.efforts.join(', ') || 'none'} | ${c.noEffort} |`)
    lines.push('')
  }
  return lines.join('\n')
}

/** A (setup, task) pair is done when its record is there and did not end on an error of the harness. */
function done(stage, setup, task) {
  const file = join(stage.out, 'harbor', setup.arm, `${taskFile(task.task)}-r${setup.rep}.json`)
  if (!existsSync(file)) return false
  return !JSON.parse(readFileSync(file, 'utf8')).harnessError
}

/** The trials of a block that its setups have not done yet. */
export function openTrials(stage, block) {
  let n = 0
  for (const setup of stage.setups) for (const t of block) if (!done(stage, setup, t)) n++
  return n
}

/**
 * The commands of Widal.Code that set the caps a setup names (capsWanted in bench/harbor.mjs), as
 * bench/harbor/antigravity_setup_agent.py runs them after `widal connect`: `widal output-cap on --chars
 * <n>` or `widal output-cap off`, and `widal read-cap on --lines <n>` or `widal read-cap off`.
 * @param {Record<string, string> | null | undefined} caps
 * @returns {string[][]}
 */
export function capSteps(caps) {
  const steps = []
  if (caps?.outputcap !== undefined) steps.push(caps.outputcap === 'off' ? ['output-cap', 'off'] : ['output-cap', 'on', '--chars', caps.outputcap])
  if (caps?.readcap !== undefined) steps.push(caps.readcap === 'off' ? ['read-cap', 'off'] : ['read-cap', 'on', '--lines', caps.readcap])
  return steps
}

/**
 * What `widal connect` of the Widal.Code in a folder writes for the Antigravity CLI: the entries of the
 * CLI's hooks file, and whether it sets the CLI's status line. It runs on a copy of the files that the setup
 * uploads (APP_FILES), as in the container, with the Node of this process, in a home folder of its own that
 * holds the CLI's folder and nothing else. Both are removed after. With `caps` (capsWanted), the commands
 * that set them run after it (capSteps), and `capsNow` is what Widal.Code's own code then reads of its two
 * caps, in the words of a line WIDAL_AT_START ("outputcap=4000 readcap=off"), with `capsSaid` the last line
 * of a command that failed.
 * @returns {{status: number | null, hooks: string[], statusLine: boolean, said: string, capsNow?: string | null, capsSaid?: string}}
 */
export function widalConnects(folder, { node = process.execPath, caps = null } = {}) {
  const home = mkdtempSync(join(tmpdir(), 'widal-code-connect-'))
  try {
    const app = join(home, 'widal-code')
    mkdirSync(app)
    for (const name of APP_FILES) if (existsSync(join(folder, name))) cpSync(join(folder, name), join(app, name), { recursive: true })
    mkdirSync(join(home, '.gemini', 'antigravity-cli'), { recursive: true })
    const env = { PATH: process.env.PATH ?? '', HOME: home }
    const r = spawnSync(node, [join(app, 'cli', 'aretuza.mjs'), 'connect'], { encoding: 'utf8', env, timeout: 60_000 })
    const read = (file) => {
      try {
        return JSON.parse(readFileSync(join(home, '.gemini', file), 'utf8'))
      } catch {
        return {}
      }
    }
    const hooks = read('config/hooks.json')
    const line = read('antigravity-cli/settings.json')?.statusLine?.command
    const found = { status: r.status, hooks: Object.keys(hooks ?? {}), statusLine: typeof line === 'string' && line.endsWith(' antigravity-statusline'), said: `${r.stderr || r.stdout || r.error?.message || ''}`.trim().split('\n').at(-1) ?? '' }
    if (!caps) return found
    let capsSaid = ''
    for (const step of capSteps(caps)) {
      const c = spawnSync(node, [join(app, 'cli', 'aretuza.mjs'), ...step], { encoding: 'utf8', env, timeout: 60_000 })
      if (c.status !== 0) {
        capsSaid = `widal ${step.join(' ')} ended with ${c.status ?? 'no status'}: ${`${c.stderr || c.stdout || c.error?.message || ''}`.trim().split('\n').at(-1) ?? ''}`
        break
      }
    }
    // The same reading of Widal.Code's settings as the line WIDAL_AT_START (caps_now in the agent).
    const module = JSON.stringify(pathToFileURL(join(app, 'src', 'antigravity.mjs')).href)
    const script = `import { outputCapConfig, readCapConfig } from ${module}; const o = outputCapConfig(); const r = readCapConfig(); process.stdout.write('outputcap=' + (o.on ? o.chars : 'off') + ' readcap=' + (r.on ? r.lines : 'off'))`
    const now = spawnSync(node, ['--input-type=module', '-e', script], { encoding: 'utf8', env, timeout: 60_000 })
    return { ...found, capsNow: now.status === 0 ? now.stdout.trim() : null, capsSaid }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

/** Runs git in a folder and gives its exit code and what it printed. */
function git(folder, args) {
  const r = spawnSync('git', ['-C', folder, ...args], { encoding: 'utf8', timeout: 60_000 })
  return { code: r.status, out: (r.stdout ?? '').trim(), err: `${r.stderr ?? ''}${r.error?.message ?? ''}`.trim() }
}

/** A path with its links resolved, or the path as it is when it is not there. */
const realOf = (path) => {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

/**
 * Checks that the checkout in `folder` runs the Widal.Code of `commit`: it is the top folder of a git
 * checkout, nothing in it is changed or added since its last commit, it holds `commit` (it is at that commit
 * or after it), and the files that Widal.Code runs from (APP_FILES, the files the setup uploads) are the same
 * as at `commit`. A later commit that changes only the benchmark, its tests or the notes passes. Throws an
 * error that says what differs. Gives the checkout's own commit.
 * @param {{run?: Function}} [options] `run` stands in for git in a test.
 */
export function checkCheckout(folder, commit, { run = git } = {}) {
  if (!/^[0-9a-f]{40}$/.test(String(commit ?? ''))) throw new Error(`A stage with a setup that runs Widal.Code needs "widalCodeCommit": the full id of the commit of Widal.Code that all its trials run. It has ${JSON.stringify(commit ?? null)}.`)
  const top = run(folder, ['rev-parse', '--show-toplevel'])
  if (top.code !== 0 || realOf(top.out) !== realOf(folder)) throw new Error(`The setup uploads Widal.Code from ${folder}, which is not the top folder of a git checkout (${top.err || top.out}). Start the stage from a clean checkout of this repository.`)
  const changed = run(folder, ['status', '--porcelain', '--untracked-files=all'])
  if (changed.code !== 0 || changed.out) throw new Error(`The checkout ${folder} has changes that are not committed (${(changed.out || changed.err).split('\n')[0]}). The setup uploads its files as they are, so start the stage from a clean checkout.`)
  const head = run(folder, ['rev-parse', 'HEAD']).out
  if (run(folder, ['merge-base', '--is-ancestor', commit, 'HEAD']).code !== 0) throw new Error(`The checkout ${folder} is at ${head}, which does not hold the commit ${commit} of Widal.Code that the stage names. Fetch it, and check out that commit or a later commit of main.`)
  const diff = run(folder, ['diff', '--name-only', commit, 'HEAD', '--', ...APP_FILES])
  if (diff.code !== 0 || diff.out) throw new Error(`The checkout ${folder} at ${head} runs another Widal.Code than the commit ${commit} that the stage names: ${(diff.out || diff.err).split('\n').slice(0, 5).join(', ')} changed since. Every trial of the stage runs the same Widal.Code, so check out that commit, or a later one that leaves those files as they are.`)
  return head
}

/**
 * The setups of a stage that run Widal.Code in the Antigravity CLI ("widalCode"), each with the folder of
 * the checkout that it uploads (with "${setups}" filled in as bench/harbor/setup_agent.py fills it), the
 * entries that `widal connect` must write, and for a setup that sets Widal.Code's caps ("outputCap",
 * "readCap") those caps as a line WIDAL_AT_START states them (capsWanted in bench/harbor.mjs).
 * @returns {{id: string, folder: string, hooks: string[], caps?: Record<string, string>}[]}
 */
export function widalSetups(stage) {
  const setups = stage.setups.filter((s) => s.agent === 'antigravity')
  if (!setups.length) return []
  const doc = JSON.parse(readFileSync(stage.setupsFile, 'utf8'))
  const base = dirname(resolve(stage.setupsFile))
  const out = []
  for (const s of setups) {
    const spec = doc.setups.find((x) => x.id === s.id)
    if (!spec?.widalCode) continue
    const upload = (spec.uploads ?? []).find((u) => u.to === spec.widalCode.folder)
    if (!upload) throw new Error(`The setup "${s.id}" sets up Widal.Code from ${spec.widalCode.folder}, and none of its uploads goes there.`)
    const caps = capsWanted(spec.widalCode)
    out.push({ id: s.id, folder: resolve(String(upload.from).replaceAll('${setups}', base)), hooks: spec.widalCode.hooks, ...(caps ? { caps } : {}) })
  }
  return out
}

/**
 * The Codex setups of a stage that set up Widal.Code before the session ("beforeSession"), each with the folder
 * of the checkout that it uploads to the place that its steps name (with "${setups}" filled in as
 * bench/harbor/setup_agent.py fills it). `hooks` is null: a Codex session writes no line WIDAL_AT_START, and
 * the check of its files is codexBlockCheck. The stage runner checks these checkouts as those of widalSetups
 * (checkCheckout), and their records keep the commit (correction of 30 Nov 2026 to change 16).
 * @returns {{id: string, folder: string, hooks: null}[]}
 */
export function codexWidalSetups(stage) {
  const setups = stage.setups.filter((s) => s.agent === 'codex')
  if (!setups.length) return []
  const doc = JSON.parse(readFileSync(stage.setupsFile, 'utf8'))
  const base = dirname(resolve(stage.setupsFile))
  const out = []
  for (const s of setups) {
    const spec = doc.setups.find((x) => x.id === s.id)
    if (!spec?.beforeSession?.length) continue
    const upload = (spec.uploads ?? []).find((u) => spec.beforeSession.some((step) => step.includes(String(u.to))))
    if (upload) out.push({ id: s.id, folder: resolve(String(upload.from).replaceAll('${setups}', base)), hooks: null })
  }
  return out
}

/**
 * Refuses a stage, before its first block, when a Codex setup that sets up Widal.Code uploads a checkout that
 * does not run the commit the stage names ("widalCodeCommit", checkCheckout). Such a stage needs the field.
 * Each folder is checked once.
 * @param {object} stage The stage, from stageOf.
 * @param {{checks?: Function}} [options] `checks` stands in for checkCheckout in a test.
 * @returns {string[]} One line per folder that was checked, for the log.
 */
export function checkCodexWidalCode(stage, { checks = checkCheckout } = {}) {
  const seen = new Map()
  for (const { folder } of codexWidalSetups(stage)) if (!seen.has(folder)) seen.set(folder, checks(folder, stage.widalCodeCommit))
  return [...seen].map(([folder, head]) => `Widal.Code of ${folder}, for Codex: at ${head}, with the files of the stage's commit ${stage.widalCodeCommit}.`)
}

/**
 * Runs the steps of a Codex setup's "beforeSession" in order, on this machine, as the container runs them
 * just before a session: in a home folder of its own, with a Codex folder that holds the settings file as
 * Harbor writes it (web search off), in CODEX_HOME. The folder is removed after.
 * @param {string[]} steps The commands, with each folder of the setup's uploads in the place of its target.
 * @returns {{failed: string | null, said: string}} The first step that failed, and the last line printed.
 */
export function runBeforeSession(steps) {
  const home = mkdtempSync(join(tmpdir(), 'widal-code-before-session-'))
  try {
    const codexHome = join(home, 'codex-home')
    mkdirSync(codexHome)
    writeFileSync(join(codexHome, 'config.toml'), 'web_search = "disabled"\n')
    let said = ''
    for (const step of steps) {
      const r = spawnSync('sh', ['-c', step], { encoding: 'utf8', env: { PATH: process.env.PATH ?? '', HOME: home, CODEX_HOME: codexHome }, timeout: 60_000 })
      said = `${r.stdout || ''}${r.stderr || ''}${r.error?.message || ''}`.trim().split('\n').at(-1) ?? ''
      if (r.status !== 0) return { failed: step, said }
    }
    return { failed: null, said }
  } finally {
    rmSync(home, { recursive: true, force: true })
  }
}

/**
 * Refuses a stage, before its first block, when a Codex setup's "beforeSession" fails on this machine: for
 * the Widal.Code setup, when the Widal.Code it uploads does not set its cap on tool output in Codex's
 * settings. Each step runs with the setup's uploads in the place of their targets in the container, with
 * "${setups}" filled in as bench/harbor/setup_agent.py fills it. The same steps are run once.
 * @param {object} stage The stage, from stageOf.
 * @param {{runs?: Function}} [options] `runs` stands in for runBeforeSession in a test.
 * @returns {string[]} One line per setup that was checked, for the log.
 */
export function checkBeforeSession(stage, { runs = runBeforeSession } = {}) {
  const setups = stage.setups.filter((s) => s.agent === 'codex')
  if (!setups.length) return []
  const doc = JSON.parse(readFileSync(stage.setupsFile, 'utf8'))
  const base = dirname(resolve(stage.setupsFile))
  const seen = new Map()
  const lines = []
  for (const s of setups) {
    const spec = doc.setups.find((x) => x.id === s.id)
    if (!spec?.beforeSession?.length) continue
    const uploads = (spec.uploads ?? []).map((u) => ({ from: resolve(String(u.from).replaceAll('${setups}', base)), to: String(u.to) }))
    const steps = spec.beforeSession.map((step) => uploads.reduce((text, u) => text.replaceAll(u.to, u.from), step))
    const key = JSON.stringify(steps)
    if (!seen.has(key)) seen.set(key, runs(steps))
    const found = seen.get(key)
    if (found.failed) throw new Error(`The setup "${s.id}" runs "${found.failed}" before its session, and it failed on this machine (${found.said}). Start the stage from a checkout whose Widal.Code passes it.`)
    lines.push(`The setup "${s.id}": its steps before the session ran here (${found.said}).`)
  }
  return lines
}

/**
 * Refuses a stage, before its first block, when a setup with Widal.Code ("widalCode") uploads a Widal.Code
 * other than the commit that the stage names ("widalCodeCommit", see checkCheckout), or one whose `widal
 * connect` does not write each entry that the setup names, or no status line of the CLI. For a setup that
 * sets the caps ("outputCap", "readCap"), also when the commands that set them do not leave them as the
 * setup says, and when it sets the cap on file reads to another size than the READ_CAP_LINES that the
 * counts of long reads go by. Each folder is checked once, and `widal connect` runs once per folder and caps.
 * @param {object} stage The stage, from stageOf.
 * @param {{connects?: Function, checks?: Function}} [options] `connects` stands in for widalConnects and
 *   `checks` for checkCheckout in a test.
 * @returns {string[]} One line per folder and caps that were checked, for the log.
 */
export function checkWidalCode(stage, { connects = widalConnects, checks = checkCheckout } = {}) {
  const heads = new Map()
  const seen = new Map()
  for (const { id, folder, hooks, caps } of widalSetups(stage)) {
    if (caps?.readcap !== undefined && caps.readcap !== 'off' && Number(caps.readcap) !== READ_CAP_LINES) {
      throw new Error(`The setup "${id}" sets the cap on file reads to ${caps.readcap} lines. The stage runner counts the reads that showed more than ${READ_CAP_LINES} lines (READ_CAP_LINES in bench/harbor.mjs), so it would stop such a stage for reads the cap lets through. Use ${READ_CAP_LINES} lines or false.`)
    }
    if (!heads.has(folder)) heads.set(folder, checks(folder, stage.widalCodeCommit))
    const key = JSON.stringify([folder, caps ?? null])
    if (!seen.has(key)) seen.set(key, { folder, caps, head: heads.get(folder), ...(caps ? connects(folder, { caps }) : connects(folder)) })
    const found = seen.get(key)
    const missing = hooks.filter((name) => !found.hooks.includes(name))
    if (found.status !== 0 || missing.length || !found.statusLine) {
      const what = found.status !== 0 ? `ended with ${found.status ?? 'no status'} (${found.said})` : [missing.length ? `wrote no entry ${missing.join(', ')}` : '', found.statusLine ? '' : 'set no status line'].filter(Boolean).join(' and ')
      throw new Error(`The setup "${id}" runs the Widal.Code of ${folder}, whose \`widal connect\` ${what} for the Antigravity CLI (its entries: ${found.hooks.join(', ') || 'none'}). Start the stage from a checkout that has them.`)
    }
    if (caps) {
      const now = Object.fromEntries(String(found.capsNow ?? '').split(' ').map((part) => part.split('=')))
      if (Object.entries(caps).some(([word, value]) => now[word] !== value)) {
        const steps = capSteps(caps).map((step) => `\`widal ${step.join(' ')}\``).join(' and ')
        throw new Error(`The setup "${id}" runs the Widal.Code of ${folder}, whose caps after ${steps} are ${found.capsNow ?? 'not known'}${found.capsSaid ? ` (${found.capsSaid})` : ''}, not ${Object.entries(caps).map(([word, value]) => `${word}=${value}`).join(' ')}. Start the stage from a checkout whose Widal.Code has these commands.`)
      }
    }
  }
  return [...seen.values()].map((found) => `Widal.Code of ${found.folder}, at ${found.head} with the files of the stage's commit ${stage.widalCodeCommit}: \`widal connect\` writes ${found.hooks.join(', ')} and the status line${found.caps ? `, and ${capSteps(found.caps).map((step) => `\`widal ${step.join(' ')}\``).join(' and ')} leave ${found.capsNow}` : ''}.`)
}

/** The runner refused to start a stage before anything ran. The stage command prints the message of this error alone. */
export class StageRefused extends Error {}

/**
 * Refuses a stage whose spend nobody has approved yet ("spendApproval": "pending").
 * @param {object} stage The stage, from stageOf.
 * @returns {string[]} One line for the log when the stage names an approval.
 */
export function checkApproval(stage) {
  if (stage.spendApproval === undefined) return []
  if (stage.spendApproval.trim().toLowerCase() === 'pending') {
    const provider = stage.setups[0].provider
    const over = stage.providerCaps[provider] === undefined ? '' : `, and $${stage.providerCaps[provider]} for the provider "${provider}" over all stages`
    throw new StageRefused(`The stage "${stage.name}" waits for a person's OK on its spend (its cap is $${stage.cap}${over}). Record the OK in a correction of bench/PREREGISTRATION.md, write who approved and when into the stage file's "spendApproval", and commit it. Nothing was started.`)
  }
  return [`The stage's spend was approved: ${stage.spendApproval}.`]
}

/** Whether a process of this machine runs: a signal 0 checks it and does nothing else. */
function running(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

/**
 * Notes that a stage runs, in <out>/running/<stage>.json, and refuses to start when the same stage runs
 * already (a second process would run the same open trials at the same time and pay for them twice), or when
 * that would break "runsAlone": when this stage runs alone and another stage with the same "out" runs, or
 * when another stage that runs alone runs. A note of a process that has ended, on this machine, is removed.
 * A note of another machine counts as running.
 * @param {object} stage The stage, from stageOf.
 * @param {{pid?: number, host?: string, alive?: Function, now?: Function}} [options] For a test.
 * @returns {Function} The function that removes the note.
 */
export function claimRun(stage, { pid = process.pid, host = hostname(), alive = running, now = Date.now } = {}) {
  const dir = join(stage.out, 'running')
  mkdirSync(dir, { recursive: true })
  const others = []
  for (const name of readdirSync(dir)) {
    if (!name.endsWith('.json')) continue
    const file = join(dir, name)
    let note
    try {
      note = JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      continue
    }
    if (note.host === host && !alive(note.pid)) {
      rmSync(file, { force: true })
      continue
    }
    if (name === `${stage.name}.json` || note.stage === stage.name) {
      throw new StageRefused(`The stage "${stage.name}" runs already (process ${note.pid} on ${note.host}, since ${note.started}). A second start would run the same open trials at the same time and pay for them twice, so nothing was started. If that process has ended and its note is still there, remove ${file}.`)
    }
    others.push(note)
  }
  const blocking = others.filter((o) => stage.runsAlone || o.alone)
  if (blocking.length) {
    const o = blocking[0]
    const why = stage.runsAlone ? `"${stage.name}" runs alone` : `"${o.stage}" runs alone`
    throw new StageRefused(`The stage ${why}, and "${o.stage}" runs now (process ${o.pid} on ${o.host}, since ${o.started}). Start this stage when it has ended. If it has ended and its note is still there, remove ${join(dir, `${o.stage}.json`)}.`)
  }
  const file = join(dir, `${stage.name}.json`)
  writeFileSync(file, `${JSON.stringify({ stage: stage.name, pid, host, alone: stage.runsAlone === true, started: new Date(now()).toISOString() })}\n`)
  return () => rmSync(file, { force: true })
}

/** The file that holds a stop which waits for a person: <out>/stopped/<stage>.json. */
export const heldFile = (stage) => join(stage.out, 'stopped', `${stage.name}.json`)

/**
 * Keeps a stop that waits for a person (a Codex trial without a cost, or a rule of "codexChecks"), so that a
 * restart does not run the stage on (see checkHeld). A dry run's stops do not wait.
 * @param {object} stage The stage, from stageOf.
 * @param {string} why The reason of the stop.
 * @param {number} blocksDone The blocks done when it stopped.
 */
export function holdStop(stage, why, blocksDone, { now = Date.now } = {}) {
  if (stage.dryRun) return
  mkdirSync(dirname(heldFile(stage)), { recursive: true })
  writeFileSync(heldFile(stage), `${JSON.stringify({ stage: stage.name, why, blocksDone, at: new Date(now()).toISOString() }, null, 2)}\n`)
}

/**
 * Refuses to start a stage whose last stop waits for a person (holdStop). The stop holds until a person has
 * found its cause, written it in a correction of bench/PREREGISTRATION.md, and removed the file.
 * @param {object} stage The stage, from stageOf.
 */
export function checkHeld(stage) {
  const file = heldFile(stage)
  if (!existsSync(file)) return
  let held = {}
  try {
    held = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    // A file that cannot be read still holds the stop.
  }
  throw new StageRefused(`The stage "${stage.name}" stopped${held.at ? ` at ${held.at}` : ''}${typeof held.blocksDone === 'number' ? ` after ${held.blocksDone} blocks` : ''}, and that stop waits for a person: ${held.why ?? 'the file that holds it cannot be read'}. Find the cause, write what was found and done in a correction of bench/PREREGISTRATION.md, and then remove ${file}. Nothing was started.`)
}

/** The limits that Codex recorded, with the number of outputs of each, in words: "1200 (31), 12000 (2)". */
const limitsText = (limits) =>
  Object.entries(limits)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([limit, count]) => `${limit} (${count})`)
    .join(', ')

/**
 * Reads the files of a block's Codex trials (bench/codex-trials.mjs) and says whether a rule of
 * "codexChecks" fails. Only trials that ran a session count. The rules:
 * - the note of Codex's settings of each session of a capped setup holds `tool_output_token_limit` at the
 *   cap, and that of each session of another Codex setup does not hold the key;
 * - every turn of the main thread of each session names the stage's effort level. A turn that names no
 *   level fails too, and so does a session whose main thread has no turn: its level is not known;
 * - a session whose files show that it spent tokens has a cost or tokens in Harbor's result, also when it
 *   ended on an error of the harness (which the stop rule of trials without a cost does not see);
 * - Codex recorded the limit of the model's copy of the tool outputs (bench/codex-trials.mjs): a setup whose
 *   sessions have tool outputs and no recorded limit stops the stage, since the check cannot tell what limit
 *   Codex used;
 * - the cap acted in each capped setup: every limit that Codex recorded is the cap's (limitOf: the cap times
 *   1.2, rounded up), and at least one output was longer than that limit, so the cap cut it. Codex's files
 *   keep each output as the tool gave it, so the size of an output there does not show what the model got,
 *   and its cut markers are the tool's own; the recorded limit does show it;
 * - each other Codex setup shows Codex's own limit above the cap's: every limit that Codex recorded is
 *   larger than the cap's, and at least one output was longer than the cap's limit. If Codex recorded a limit
 *   no larger than the cap's (from a list of models that it downloaded, for example), or no output was that
 *   long, the cap could change nothing.
 * In a dry run ("dryRun") no model answers and no tool runs, so the last three rules do not apply.
 * Every stop waits for a person (holdStop).
 * @param {object} stage The stage, from stageOf, with "codexChecks".
 * @param {number} n The block's number, from 1.
 * @param {{read?: Function}} [options] `read` stands in for codexTrial in a test.
 * @returns {null | {stop: boolean, hold?: boolean, why?: string, block: number, setups: Record<string, object>}} null without "codexChecks".
 */
export function codexBlockCheck(stage, n, { read = codexTrial } = {}) {
  const k = stage.codexChecks
  if (!k) return null
  const capped = new Set(k.capped)
  const setups = {}
  const wrong = []
  for (const setup of stage.setups.filter((s) => s.agent === 'codex')) {
    const folder = join(stage.jobs, stage.name, setup.id, `block-${n}`)
    const c = (setups[setup.id] = { sessions: 0, outputs: 0, cut: 0, long: 0, longest: 0, largestCut: 0, limits: {}, noLimit: 0, efforts: [], noEffort: 0 })
    const efforts = new Set()
    for (const trial of existsSync(folder) ? trialFolders(folder) : []) {
      const t = read(trial, { capTokens: k.outputCap })
      if (!t.ranSession) continue
      const name = trial.split('/').pop()
      c.sessions++
      c.outputs += t.outputs
      c.cut += t.cut
      c.long += t.long
      c.noLimit += t.noLimit ?? 0
      c.noEffort += t.noEffort ?? 0
      c.longest = Math.max(c.longest, t.longest ?? 0)
      c.largestCut = Math.max(c.largestCut, t.largestCut ?? 0)
      for (const [limit, count] of Object.entries(t.limits ?? {})) c.limits[limit] = (c.limits[limit] ?? 0) + count
      for (const e of t.efforts) efforts.add(e)
      if (!t.config) wrong.push(`${setup.id}: the trial ${name} has no note of Codex's settings`)
      else if (capped.has(setup.id) && t.config.cap !== k.outputCap) wrong.push(`${setup.id}: the trial ${name} started with tool_output_token_limit ${t.config.text ?? 'not set'}, not ${k.outputCap}`)
      else if (!capped.has(setup.id) && t.config.text !== null) wrong.push(`${setup.id}: the trial ${name} started with tool_output_token_limit ${t.config.text}, which this setup does not set`)
      if (k.effort) {
        if (!t.turns) wrong.push(`${setup.id}: the main thread of the trial ${name} has no turn, so its effort level is not known`)
        else if (t.noEffort) wrong.push(`${setup.id}: ${t.noEffort} of the ${t.turns} turns of the main thread of the trial ${name} name no effort level, so its level is not known`)
        if (t.efforts.some((e) => e !== k.effort)) wrong.push(`${setup.id}: the trial ${name} ran at the effort level ${t.efforts.join(', ')}, not ${k.effort}`)
      }
      // Also a trial that ended on an error of the harness: its spend would be in no cap either.
      if (t.spent && !t.priced) wrong.push(`${setup.id}: the trial ${name} spent tokens and Harbor gave it no cost and no tokens, so its spend is in no cap`)
    }
    c.efforts = [...efforts].sort()
  }
  const found = { block: n, setups }
  const stop = (why) => ({ ...found, stop: true, hold: !stage.dryRun, why })
  if (wrong.length) return stop(`the Codex files of block ${n} break a rule of the stage: ${wrong.slice(0, 3).join('; ')}${wrong.length > 3 ? `; and ${wrong.length - 3} more` : ''}`)
  if (stage.dryRun) return { ...found, stop: false }
  const capLimit = limitOf(k.outputCap)
  const ofCap = `${capLimit} tokens, the limit that the cap of ${k.outputCap} tokens gives (the cap and a fifth more)`
  for (const [id, c] of Object.entries(setups)) {
    if (!c.sessions) continue
    const limits = Object.keys(c.limits).map(Number)
    const count = (keep) => Object.entries(c.limits).filter(([limit]) => keep(Number(limit))).reduce((sum, [, x]) => sum + x, 0)
    if (!limits.length) return stop(`the ${c.sessions} sessions of "${id}" in block ${n} have ${c.outputs} tool outputs, and Codex's files record the limit of none of them ("fallback_token_limit_override"), so the check cannot tell what limit Codex used: find out why before the stage goes on`)
    if (capped.has(id)) {
      const other = limits.filter((x) => x !== capLimit)
      if (other.length) return stop(`Codex recorded another limit than ${ofCap} for ${count((x) => x !== capLimit)} tool outputs of the ${c.sessions} sessions of "${id}" in block ${n}: ${limitsText(Object.fromEntries(other.map((x) => [x, c.limits[x]])))} (tokens, with the number of outputs). Codex did not use the cap`)
      if (!c.long) return stop(`the ${c.sessions} sessions of "${id}" in block ${n} show no tool output longer than ${ofCap}, so the cap cut nothing: no output was that long, or Codex's files do not hold the outputs as the tools gave them`)
    } else {
      const low = limits.filter((x) => x <= capLimit)
      if (low.length) return stop(`Codex recorded a limit no larger than ${ofCap} for ${count((x) => x <= capLimit)} tool outputs of the ${c.sessions} sessions of "${id}" in block ${n}, which sets no cap: ${limitsText(Object.fromEntries(low.map((x) => [x, c.limits[x]])))} (tokens, with the number of outputs). Codex's own limit is not above the cap, so the cap could change nothing`)
      if (!c.long) return stop(`the ${c.sessions} sessions of "${id}" in block ${n} show no tool output longer than ${ofCap}, so the cap could change nothing in them: find out why before the stage goes on`)
    }
  }
  return { ...found, stop: false }
}

/** The agents that run a setup of the file of setups: Claude Code (no "agent"), Codex and the Antigravity CLI. */
export const runsSetup = (agent) => !agent || agent === 'codex' || agent === 'antigravity'

/**
 * Harbor's agent options for one setup. Claude Code runs the setup with bench/harbor/setup_agent.py,
 * Codex ("agent": "codex") with bench/harbor/codex_setup_agent.py, and the Antigravity CLI ("agent":
 * "antigravity") with bench/harbor/antigravity_setup_agent.py, all from the file of setups. Any other
 * agent runs as Harbor ships it, with no setup.
 */
export function agentOf(stage, setup) {
  const of = ['--ak', `setups=${stage.setupsFile}`, '--ak', `setup=${setup.id}`]
  if (!setup.agent) return ['-a', 'bench.harbor.setup_agent:SetupAgent', ...of, '--ak', `version=${stage.claudeCode}`]
  if (setup.agent === 'codex') return ['-a', 'bench.harbor.codex_setup_agent:CodexSetupAgent', ...of, ...(stage.codex ? ['--ak', `version=${stage.codex}`] : [])]
  if (setup.agent === 'antigravity') return ['-a', 'bench.harbor.antigravity_setup_agent:AntigravitySetupAgent', ...of, '--ak', `version=${stage.antigravity}`]
  return ['-a', setup.agent]
}

/**
 * The setups of a block in the groups that run one after another. Each run number is a group, in rising
 * order, and the setups of a group run at the same time. With `runNumbersTogether` all setups are one
 * group, with no run number.
 */
export function groupsOf(stage) {
  if (stage.runNumbersTogether) return [{ rep: null, setups: stage.setups }]
  const reps = [...new Set(stage.setups.map((s) => s.rep))].sort((a, b) => a - b)
  return reps.map((rep) => ({ rep, setups: stage.setups.filter((s) => s.rep === rep) }))
}

/** The Harbor commands of one setup for one block: one per task set. */
export function commandsOf(stage, setup, block, n) {
  const byDataset = new Map()
  for (const t of block) if (!done(stage, setup, t)) byDataset.set(t.dataset, [...(byDataset.get(t.dataset) ?? []), t])
  return [...byDataset.entries()].map(([dataset, list]) => {
    const env = Object.entries(stage.env[setup.provider] ?? {}).flatMap(([k, v]) => ['--ae', `${k}=${expand(v)}`])
    const agent = agentOf(stage, setup)
    // One folder per setup, not per arm: two runs of one arm that start a task set in the same second
    // would otherwise get the same job folder from Harbor, and one would overwrite the other's trials.
    const folder = join(stage.jobs, stage.name, setup.id, `block-${n}`)
    // With a name of the provider's key, the command starts through the script that reads the key.
    const name = stage.keyNames?.[setup.provider]
    const command = name ? [WITH_STORED_KEY, KEY_VARIABLE[setup.provider], name, ...stage.commands[setup.provider]] : stage.commands[setup.provider]
    const args = [
      ...command.slice(1),
      'run', '-d', dataset,
      ...list.flatMap((t) => ['-i', `*${t.task.split('/').pop()}`]),
      '-m', setup.model,
      ...agent,
      ...env,
      '-o', folder, '-n', String(stage.concurrency), '--delete',
      ...(stage.setupTimeoutMultiplier ? ['--agent-setup-timeout-multiplier', String(stage.setupTimeoutMultiplier)] : []),
    ]
    return { program: command[0], args, folder, tasks: list.map((t) => t.task) }
  })
}

/** The trials at a time of one task set that runs beside the others: at most `concurrency`, at most half its tasks. */
export const perSet = (tasks, concurrency) => Math.max(1, Math.min(concurrency, Math.ceil(tasks / 2)))

/**
 * The commands of one setup and block, made to run at the same time: each gets its trials at a time, its own
 * log, and a start 2.5 seconds after the one before, because Harbor names a job folder by the second it
 * starts and the task sets of a setup share the block's folder.
 */
export function togetherOf(commands, concurrency) {
  return commands.map((c, i) => {
    const args = [...c.args]
    args[args.indexOf('-n') + 1] = String(perSet(c.tasks.length, concurrency))
    const dataset = args[args.indexOf('-d') + 1].split('/').pop()
    return { ...c, args, log: join(c.folder, `harbor-${dataset}.log`), delay: i * 2500 }
  })
}

/** A value of the stage's env: "${env:NAME}" is read from the runner's environment, and remembered for masking. */
const secrets = new Set()
export function expand(value) {
  const m = /^\$\{env:([A-Z0-9_]+)\}$/.exec(String(value))
  if (!m) return String(value)
  const found = process.env[m[1]]
  if (!found) throw new Error(`The stage needs the variable ${m[1]} in the runner's environment.`)
  secrets.add(found)
  return found
}

/** Masks keys in a log: Anthropic, OpenAI and Google keys by their shape, and every value read with ${env:...}. */
export function mask(text) {
  let out = text.replace(/sk-(ant-|proj-)?[A-Za-z0-9_-]{16,}|AIza[A-Za-z0-9_-]{30,}/g, '[key]')
  for (const s of secrets) if (s.length >= 8) out = out.split(s).join('[key]')
  return out
}

/**
 * Runs a program and gives its exit code and its output. A program that cannot start ends with code 127,
 * and one that is ended at the time limit of `options.timeout` has no exit code.
 */
function runProgram(program, args, options = {}) {
  return new Promise((resolve) => {
    const child = spawn(program, args, { stdio: ['ignore', 'pipe', 'pipe'], ...options })
    const out = []
    child.stdout.on('data', (d) => out.push(d))
    child.stderr.on('data', (d) => out.push(d))
    child.on('error', (error) => resolve({ code: 127, output: error.message }))
    child.on('close', (code) => resolve({ code, output: Buffer.concat(out).toString('utf8') }))
  })
}

/** Starts one Harbor command of a stage and gives its exit code and its output. */
function runHarbor({ program, args }) {
  // bench/harbor/bin comes first in PATH: its "docker" locks the build of a task's image across the
  // Harbor processes of the setups, which Harbor itself does only inside one process.
  const PATH = `${join(ROOT, 'bench', 'harbor', 'bin')}:${process.env.PATH ?? ''}`
  return runProgram(program, args, { cwd: ROOT, env: { ...process.env, PATH, PYTHONPATH: ROOT, HARBOR_TELEMETRY: 'off' } })
}

/** Docker did not answer in time. The stage command prints the message of this error alone. */
export class DockerNotReady extends Error {}

/**
 * Waits until Docker answers `docker info`. On a machine that has just started, Docker can come up after
 * the stage, and a block that starts before it loses every trial.
 * @param {{run?: Function, wait?: Function, now?: Function, seconds?: number, every?: number}} [options]
 *   `run` starts a program and gives {code, output}, `wait` sleeps and `now` is the clock, so that a test
 *   can pass made-up ones in. `seconds` is the time limit, and `every` the seconds between two tries.
 */
export async function dockerReady({ run = runProgram, wait = sleep, now = Date.now, seconds = 300, every = 5 } = {}) {
  const end = now() + seconds * 1000
  for (;;) {
    // Each try has its own limit of 30 seconds, so a Docker that hangs does not hold the stage.
    const r = await run('docker', ['info'], { timeout: 30_000 })
    if (r.code === 0) return
    if (now() >= end) {
      const last = String(r.output ?? '').trim().split('\n').pop()
      throw new DockerNotReady(`Docker did not answer "docker info" within ${seconds} seconds${last ? ` (${last})` : ''}. Start Docker and run the stage again. A stage that does not run its tasks in Docker sets "dockerWait" to 0.`)
    }
    await wait(every * 1000)
  }
}

/**
 * How full the disk that holds `path` is, in percent, counted as `df` counts it: what is in use, of what
 * is in use plus what a program may still write, rounded up.
 */
export function diskUsed(path, statfs = statfsSync) {
  const s = statfs(path)
  const used = s.blocks - s.bfree
  return used + s.bavail > 0 ? Math.ceil((100 * used) / (used + s.bavail)) : 0
}

/**
 * What the disk cleanup runs: it removes Docker's build cache and the images that no container uses.
 * It removes nothing else, on purpose. A prune of everything (`docker system prune`) also removes the
 * networks that no container uses yet, and Harbor makes the network of a task a moment before its
 * container. On 25 Nov 2026 such a prune, run by a script on the runner, ended four trials of the stage
 * "lean" with "network not found" while they started. Docker does not remove an image that a container
 * uses. A trial that starts in the same seconds may have to build or pull its image again.
 */
export const DISK_CLEANUP = [
  ['docker', ['builder', 'prune', '-a', '-f']],
  ['docker', ['image', 'prune', '-a', '-f']],
]

/**
 * Looks at the disk once, and cleans it when it is fuller than the stage's `diskCleanup.above`.
 * @param {object} stage The stage, from stageOf, with `diskCleanup`.
 * @param {{run?: Function, used?: Function, log?: Function}} [options] `run` starts a program and gives
 *   {code, output}, `used` gives the percent of the disk in use, and `log` takes one line per event, so
 *   that a test can pass made-up ones in.
 * @returns {Promise<null | {before: number, after: number, errors: string[]}>} null when the disk was
 *   not full enough.
 */
export async function cleanDisk(stage, { run = runProgram, used = diskUsed, log = () => {} } = {}) {
  const { path, above } = stage.diskCleanup
  const before = used(path)
  if (!(before > above)) return null
  log(`disk ${before}%, above ${above}%: removing Docker's build cache and the images that no container uses`)
  const errors = []
  for (const [program, args] of DISK_CLEANUP) {
    const r = await run(program, args)
    if (r.code !== 0) errors.push(`${[program, ...args].join(' ')} ended with code ${r.code}: ${String(r.output ?? '').trim().split('\n').pop()}`)
  }
  const after = used(path)
  log(`cleanup ended, disk ${after}%${errors.length ? `. ${errors.join('. ')}` : ''}`)
  return { before, after, errors }
}

/** Starts a function every `ms` milliseconds and gives the function that stops it. */
function every(fn, ms) {
  const timer = setInterval(fn, ms)
  return () => clearInterval(timer)
}

/**
 * Keeps the disk clean while a stage runs: one look now, and one every `diskCleanup.every` seconds. A
 * look that comes while a cleanup still runs does nothing, and a cleanup that fails is written to the
 * log and does not end the stage.
 * @returns {Promise<Function>} The function that stops the looks.
 */
async function diskGuard(stage, { program, now, timer, used }) {
  if (!stage.diskCleanup) return () => {}
  const file = join(stage.out, `disk-cleanup-${stage.name}.log`)
  const log = (line) => appendFileSync(file, `${new Date(now()).toISOString()} ${line}\n`)
  let busy = false
  const look = async () => {
    if (busy) return
    busy = true
    try {
      await cleanDisk(stage, { run: program, used, log })
    } catch (error) {
      log(`the cleanup failed: ${error.message}`)
    } finally {
      busy = false
    }
  }
  await look()
  return timer(look, stage.diskCleanup.every * 1000)
}

/** How Harbor's output shows that a download of the tasks did not reach its server. */
export const DOWNLOAD_FAILED = /ApiConnectionError/

/**
 * Runs one Harbor command, and again when the download of its tasks failed. The command is started again
 * only when it ended with an error, its output shows the failed download, and it made no trial of its
 * tasks, so that no session runs twice.
 * @param {{program: string, args: string[], folder: string, tasks: string[]}} command
 * @param {{run: Function, trials: Function, wait?: Function, retries?: number, pause?: number}} options
 *   `run` starts the command and gives {code, output}, and `trials` counts the trials the command has made
 *   so far. `retries` is how often it starts again, and `pause` the seconds before each new start.
 * @returns {Promise<{code: number, output: string, attempts: number}>} The last exit code, the output of
 *   every attempt, and the number of attempts.
 */
export async function runWithRetry(command, { run, trials, wait = sleep, retries = 2, pause = 30 }) {
  let output = ''
  for (let attempt = 1; ; attempt++) {
    const before = trials(command)
    const r = await run(command)
    output += r.output
    const again = attempt <= retries && r.code !== 0 && DOWNLOAD_FAILED.test(r.output) && trials(command) === before
    if (!again) return { code: r.code, output, attempts: attempt }
    output += `\n[harbor-stage] The download of the tasks failed (attempt ${attempt} of ${retries + 1}). The command starts again in ${pause} seconds.\n`
    await wait(pause * 1000)
  }
}

/**
 * Runs one setup on one block: its Harbor commands, then the import of their trials.
 * @returns {Promise<number>} The number of Harbor commands it ran: 0 when the setup had done the block before.
 */
async function runSetup(stage, setup, block, n, { run, wait, widal }) {
  // A setup with Widal.Code: its records keep the commit of Widal.Code and the checkout's own commit, and
  // what each trial shows of Widal.Code.
  const w = widal.find((x) => x.id === setup.id)
  const extra = { stage: stage.name, provider: setup.provider, setup: setup.id, ...(w ? { widalCodeCommit: stage.widalCodeCommit, checkoutCommit: w.head ?? null } : {}) }
  const into = { arm: setup.arm, rep: setup.rep, setup: runsSetup(setup.agent) ? setup.id : null, extra, widal: w ? w.hooks : null, widalCaps: w?.caps ?? null }
  const start = async (c, log) => {
    mkdirSync(c.folder, { recursive: true })
    const r = await runWithRetry(c, { run, wait, trials: (x) => trialsOf(x.folder, x.tasks), retries: stage.downloadRetries })
    // A key never reaches the log: Harbor does not print it, and this masks it all the same.
    writeFileSync(log, mask(r.output))
  }
  if (!stage.taskSetsTogether) {
    const commands = commandsOf(stage, setup, block, n)
    for (const c of commands) {
      await start(c, join(c.folder, 'harbor.log'))
      importJobs(c.folder, stage.out, into)
    }
    return commands.length
  }
  const commands = togetherOf(commandsOf(stage, setup, block, n), stage.concurrency)
  if (!commands.length) return 0
  await Promise.all(
    commands.map(async (c) => {
      await wait(c.delay)
      await start(c, c.log)
    }),
  )
  // Read once all task sets of the setup have ended, so that no trial that still runs is read.
  importJobs(commands[0].folder, stage.out, into)
  return commands.length
}

/** What --plan prints: each block, its groups of setups in the order they run, and each Harbor command. */
export function planOf(stage) {
  const lines = []
  blocksOf(stage.tasks, stage.blockSize, stage.seed).forEach((block, n) => {
    lines.push(`block ${n + 1}: ${block.length} tasks`)
    groupsOf(stage).forEach((group, i) => {
      const setups = `${group.setups.length} ${group.setups.length === 1 ? 'setup' : 'setups at the same time'}`
      lines.push(`  ${i ? 'then ' : ''}${group.rep === null ? 'all run numbers' : `run ${group.rep}`}, ${setups}:`)
      for (const setup of group.setups) {
        const commands = commandsOf(stage, setup, block, n + 1)
        for (const c of stage.taskSetsTogether ? togetherOf(commands, stage.concurrency) : commands) lines.push(`    ${setup.id}: ${c.tasks.length} tasks of ${c.args[c.args.indexOf('-d') + 1]}, ${c.args[c.args.indexOf('-n') + 1]} at a time`)
      }
    })
  })
  return lines
}

/**
 * Runs the blocks of a stage until they are done or a stop rule holds, and writes the status file and the
 * ledger after each block. A stage whose last stop waits for a person does not start (checkHeld), and
 * neither does a stage that runs already (claimRun).
 * @param {object} stage The stage, from stageOf.
 * @param {{run?: Function, program?: Function, wait?: Function, now?: Function, timer?: Function, used?: Function, checkout?: object, claim?: Function, read?: Function}} [options]
 *   `run` starts one Harbor command and gives {code, output}, `program` starts `docker info` and the
 *   commands of the disk cleanup, `wait` sleeps, `now` is the clock, `timer` starts a function every so
 *   many milliseconds and gives the function that stops it, and `used` gives the percent of the disk in
 *   use. `checkout` is what checkoutOf found for the checkout of the setups, which every record keeps,
 *   `claim` notes that the stage runs (claimRun) and gives the function that removes the note, and `read`
 *   reads a Codex trial's files (codexTrial). A test passes made-up ones in, so that nothing here needs
 *   Harbor or Docker.
 * @returns {Promise<{blocks: number, blocksDone: number, stopped: string | null}>}
 */
export async function runStage(stage, { run = runHarbor, program = runProgram, wait = sleep, now = Date.now, timer = every, used = diskUsed, widal = [], checks = checkCheckout, claim = claimRun, read = codexTrial } = {}) {
  const blocks = blocksOf(stage.tasks, stage.blockSize, stage.seed)
  checkHeld(stage)
  mkdirSync(stage.out, { recursive: true })
  const release = claim(stage)
  try {
    if (stage.dockerWait) await dockerReady({ run: program, wait, now, seconds: stage.dockerWait })
    const stopGuard = await diskGuard(stage, { program, now, timer, used })
    try {
      return await runBlocks(stage, blocks, { run, wait, widal, checks, read })
    } finally {
      stopGuard()
    }
  } finally {
    release()
  }
}

/**
 * Why the checkouts of the setups with Widal.Code no longer pass checkCheckout, or null. Each setup gets the
 * checkout's own commit (`head`), for its records.
 */
function checkoutStop(stage, widal, checks) {
  for (const w of widal) {
    try {
      w.head = checks(w.folder, stage.widalCodeCommit)
    } catch (error) {
      return `the checkout of Widal.Code changed: ${error.message}`
    }
  }
  return null
}

/** The blocks of a stage, one after another, with the stop rules before and after each. */
async function runBlocks(stage, blocks, { run, wait, widal = [], checks = checkCheckout, read = codexTrial }) {
  let stopped = null
  let blocksDone = 0
  let codex = null
  const status = (records, more = {}) => {
    writeFileSync(join(stage.out, `status-${stage.name}.md`), statusOf(records, stage, { blocksDone, blocks: blocks.length, codex, ...more }))
    writeFileSync(join(stage.out, 'ledger.json'), `${JSON.stringify(ledgerOf(records), null, 2)}\n`)
  }
  for (const [n, block] of blocks.entries()) {
    const rule = stopRule(readRecords(stage.out), stage, { blocksDone, nextTrials: openTrials(stage, block) })
    if (rule.stop) {
      if (rule.hold) holdStop(stage, rule.why, blocksDone)
      stopped = rule.why
      break
    }
    // Before each block, so that a checkout that changed while the stage ran (a pull after a restart, for
    // example) never runs a block.
    const moved = checkoutStop(stage, widal, checks)
    if (moved) {
      stopped = moved
      break
    }
    // The groups run one after another. The setups of a group run the block at the same time, each with
    // its own trials at a time.
    let ran = 0
    for (const group of groupsOf(stage)) for (const count of await Promise.all(group.setups.map((setup) => runSetup(stage, setup, block, n + 1, { run, wait, widal })))) ran += count
    blocksDone = n + 1
    const records = readRecords(stage.out)
    const names = new Set(block.map((t) => t.task))
    const lastBlock = records.filter((r) => r.stage === stage.name && names.has(r.task))
    codex = codexBlockCheck(stage, n + 1, { read })
    status(records)
    const after = stopRule(records, stage, { blocksDone, lastBlock })
    // The files of a block that ran no trial in this start were checked when the block ran, and a stop then
    // was held until a person removed it (checkHeld), so the same files do not stop the stage again. The
    // status file still shows them.
    const stops = [after, ran ? codex : null].filter((x) => x?.stop)
    if (stops.length) {
      // A stop that waits for a person is kept even when another rule stopped the stage too.
      const held = stops.filter((x) => x.hold)
      if (held.length) holdStop(stage, held.map((x) => x.why).join('; '), blocksDone)
      stopped = stops[0].why
      break
    }
  }
  status(readRecords(stage.out), { stopped })
  return { blocks: blocks.length, blocksDone, stopped }
}

async function main() {
  const f = {}
  const argv = process.argv.slice(2)
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) f[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true
  if (typeof f.config !== 'string') {
    console.error('usage: node bench/harbor-stage.mjs --config <stage.json> [--plan]')
    process.exit(1)
  }
  const stage = stageOf(JSON.parse(readFileSync(f.config, 'utf8')))
  if (f.plan) {
    console.log(planOf(stage).join('\n'))
    return
  }
  // A refusal before the start, or Docker that is not up, is the state of the machine or of the stage file,
  // so its message is printed without a stack.
  const refused = (error) => {
    if (!(error instanceof DockerNotReady || error instanceof StageRefused)) throw error
    console.error(error.message)
    process.exit(1)
  }
  try {
    for (const line of checkApproval(stage)) console.log(line)
  } catch (error) {
    refused(error)
  }
  for (const line of checkWidalCode(stage)) console.log(line)
  for (const line of checkCodexWidalCode(stage)) console.log(line)
  for (const line of checkBeforeSession(stage)) console.log(line)
  const { blocks, blocksDone, stopped } = await runStage(stage, { widal: [...widalSetups(stage), ...codexWidalSetups(stage)] }).catch(refused)
  console.log(stopped ? `Stopped after ${blocksDone} of ${blocks} blocks: ${stopped}.` : `Done: ${blocks} blocks.`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main()
