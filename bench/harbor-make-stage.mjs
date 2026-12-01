// Makes a stage file for bench/harbor-stage.mjs from the committed task lists, the oracle check and
// the stage files that came before, so that every stage of version 1 is made by code in this repository.
//
//   node bench/harbor-make-stage.mjs --name main --tasks bench/harbor/v1-tasks.json \
//     --oracle /opt/bench/oracle-summary.jsonl --exclude-from /opt/bench/stages/pilot.json \
//     --setups baseline,baseline-2,widal-on,widal-on-2 --model anthropic/claude-sonnet-5-5 --provider api \
//     --cap 500 --out /opt/bench/stages/main.json [--setups-file /opt/bench/setups/setups-v1.json]
//
// A stage is refused, and nothing is written, when it cannot be compared with its own baseline: when its
// reference setup is not among its setups, when the reference has fewer runs than another setup, or when
// a setup runs another model than the reference (see referenceOf and checkStage).
//
// Options:
//   --tasks         one or more task lists (comma), each {"tasks": [{"dataset", "task"}]}
//   --oracle        the oracle summary (one JSON line per trial): only tasks whose reference solution
//                   reached reward 1 are kept
//   --exclude-from  stage files (comma) whose tasks are left out, for example the pilot's, on which
//                   Widal.Code's setup is made
//   --per-set N     at most N tasks per task set, picked with the seed
//   --sample N      at most N tasks in all, picked with the seed (after --per-set)
//   --setups        setup ids (comma). An id ending in "-2" (or -3 ...) is the second (third) run of the
//                   setup without that ending: same arm, run number 2. "id=spec" makes the setup "id"
//                   a copy of the setup "spec" in --setups-file, written there if it is missing.
//   --update-copies   a copy that is in --setups-file already is made again from its spec and written over
//                   when it differs, so that a change of the spec reaches the stages. Without this option a
//                   copy that is there stays as it is. A file whose copies match their specs stays byte for
//                   byte as it was.
//   --reference     the id of the stage's own baseline among --setups. The report sets every other setup
//                   against it, and the safety rule compares with it. Without this option it is the
//                   first setup called "baseline" or with an id that ends in "-baseline", such as
//                   "opus-baseline". A stage that has neither is refused.
//   --compare-models   the stage is meant to compare models, so a setup may run another model than the
//                   reference. (--model gives every setup of a stage the same model, so today this
//                   check can only refuse a stage that other code passes to checkStage.)
//   --model, --provider, --agent   for every setup of the stage (one provider per stage)
//   --cap, --concurrency, --block-size, --seed
//   --task-sets-together   within a setup, the task sets of a block run at the same time instead of one
//                   after the other ("taskSetsTogether" in the stage file), so that a block waits for its
//                   slowest task once
//   --disk-cleanup N   while the stage runs, Docker's build cache and the images that no container uses
//                   are removed whenever the disk is more than N percent full ("diskCleanup" in the
//                   stage file). For a machine that only runs the benchmark.
//   --budget        the most one session may spend, in dollars, for the copies this stage writes
//   --effort        the effort level of those copies (low, medium, high, xhigh, max; for a copy that Codex
//                   runs also ultra, a level of Codex that hands parts of the task to subagents)
//   --fast          those copies run in fast mode (Claude Opus 5.5 and Claude Fable 5.2, at twice the price)
//   --settings      a JSON object merged into the Claude Code settings of those copies, for example {"effortLevel": "xhigh"}
//   --env           a JSON object of variables for the agent (Harbor's --ae), for example
//                   {"CLAUDE_CODE_USE_BEDROCK": "1"}. They are on Harbor's command line, so they are never
//                   for a key: a variable that holds a key by its name is refused, and nothing is written.
//   --command       the command that starts Harbor for this provider (comma). The default by provider is
//                   a script that exports the provider's API key, then the script that starts Harbor. The
//                   key reaches Harbor in the environment of this command only.
//   --codex         the version of Codex to install for setups with --agent codex
//   --key-name      the name of the provider's key in the benchmark's key store, for example
//                   /widal-bench/openai-api-key-2026-11-30 ("keyNames" in the stage file). The stage runner
//                   then starts the provider's command through bench/with-stored-key.sh, which reads that key
//                   into the provider's variable, so a new key needs a new name here and no change of code.
//                   The command is then Harbor's script alone: <base>/harbor.sh, or what --command names.
//                   For the providers api, openai and google.
//   --antigravity   the version of the Antigravity CLI to install for setups with --agent antigravity
//                   (Google's CLI for the Gemini 4 models). Such a stage needs it. The thinking level
//                   is part of the model's name (gemini/gemini-4-neon-medium), so --effort is refused.
//   --openai-cap, --google-cap   the most the provider may spend over all stages (defaults 500 and 300)
//   --subscription-cap   the same for --provider subscription (default 3000). A subscription bills no
//                   tokens: its "spend" is what Claude Code reports at list prices, and its plan's
//                   limits stop sessions first, which the stage runner counts as the usage limit
//   --base          the folder of records, jobs and setups on the runner (default /opt/bench)
//   --setups-at     the path of the file of setups that the stage file names, when the runner reads it at
//                   another path than --setups-file, for example in the runner's checkout of this
//                   repository. The copies of setups are still written to --setups-file.
//   --widal-code-commit   the full id of the commit of Widal.Code that every trial of a setup with
//                   "widalCode", or of a Codex setup with "beforeSession", runs ("widalCodeCommit" in the stage file). The stage runner refuses a checkout
//                   that does not run it (checkCheckout in bench/harbor-stage.mjs)
//   --tasks-sum     the checksum that the stage's tasks must have (tasksSum: the first 16 signs of the
//                   SHA-256 of the sorted lines "<dataset> <task>"), so that a stage that is meant to run
//                   the same tasks as another is refused, and nothing is written, when its tasks differ
//   --spend-approval   "pending" while nobody has approved the stage's spend, so that the stage runner
//                   refuses to start it; later, who approved it and when ("spendApproval")
//   --runs-alone    the stage runs while no other stage with the same records folder runs ("runsAlone")
//   --output-cap N --capped <ids>   after each block the runner reads the files of the Codex trials: the
//                   setups named by --capped (comma) set Codex's cap on tool output to N tokens, the other
//                   Codex setups do not, and every session runs at the level of --effort ("codexChecks")
//   --dry-run       the stage is a dry run with a made-up key ("dryRun"): the stage runner refuses it when it
//                   names a key of the key store, or when --command does not start with the made-up key's
//                   script of the provider (MADE_UP_KEY in bench/harbor-stage.mjs)
//
// A setup with "widalCode" (Widal.Code set up with `widal connect` in a session of the Antigravity CLI,
// see bench/harbor/antigravity_setup_agent.py) is copied for the Antigravity CLI only. The stage runner
// checks, before the first block, that the Widal.Code it uploads writes the entries that the setup names.
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { KEY_VARIABLE, checkEnv, runsSetup, shuffled, stageOf } from './harbor-stage.mjs'

const SEED = 20261122

/** The effort levels of Claude Code, and of Codex, which has the level "ultra" too (bench/harbor/codex_setup_agent.py). */
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
export const CODEX_EFFORTS = [...EFFORTS, 'ultra']

/** The fields of a setup that only Claude Code reads (bench/harbor/codex_setup_agent.py refuses them). */
const CLAUDE_ONLY = ['settings', 'allowedTools', 'appendSystemPrompt', 'pluginDirs', 'budget', 'fastMode']

/**
 * The fields of a setup that a session of the Antigravity CLI does not read
 * (bench/harbor/antigravity_setup_agent.py refuses them): Claude Code's, the effort level, which is part
 * of the model's name there, and the variables, which Harbor's agent does not pass on, except those of
 * AGY_ENV.
 */
const NOT_READ_BY_ANTIGRAVITY = [...CLAUDE_ONLY, 'effort', 'env', 'beforeSession']

/**
 * The variables that the agent of the Antigravity CLI gives each command of the CLI (AGY_ENV in
 * bench/harbor/antigravity_setup_agent.py). A copy for the CLI keeps these of "env", and no other.
 */
export const AGY_ENV = ['AGY_CLI_AUTO_COMPACT_OVERRIDE']

/** The tasks of the task lists that passed the oracle and are in no excluded stage. */
export function pickTasks({ lists, passed = null, excluded = [], perSet = null, sample = null, seed = SEED }) {
  const seen = new Set()
  let tasks = []
  for (const list of lists) {
    for (const t of list.tasks) {
      if (seen.has(t.task)) continue
      seen.add(t.task)
      tasks.push({ dataset: t.dataset, task: t.task })
    }
  }
  const skip = new Set(excluded)
  tasks = tasks.filter((t) => !skip.has(t.task) && (!passed || passed.has(t.task)))
  if (perSet) tasks = [...new Set(tasks.map((t) => t.dataset))].flatMap((d) => shuffled(tasks.filter((t) => t.dataset === d), seed).slice(0, perSet))
  if (sample && tasks.length > sample) tasks = shuffled(tasks, seed).slice(0, sample)
  return tasks
}

/**
 * The checksum of a list of tasks, whatever their order: the first 16 signs of the SHA-256 of the lines
 * "<dataset> <task>", sorted, each with its line end. The runner's scripts compute the same with
 * `jq -r '.tasks[] | .dataset + " " + .task' <stage file> | sort | sha256sum | cut -c1-16`.
 */
export function tasksSum(tasks) {
  const lines = tasks.map((t) => `${t.dataset} ${t.task}`).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  return createHash('sha256').update(lines.map((l) => `${l}\n`).join('')).digest('hex').slice(0, 16)
}

/** A setup id of the stage: "widal-on-2" is run 2 of the arm "widal-on"; "x=baseline" copies a spec. */
export function setupOf(entry, { model, provider, agent }) {
  const [id, spec] = entry.split('=')
  const m = /^(.*)-(\d+)$/.exec(id)
  const arm = m && Number(m[2]) >= 2 ? m[1] : id
  const rep = m && Number(m[2]) >= 2 ? Number(m[2]) : 1
  return { id, arm, rep, model, provider, ...(agent ? { agent } : {}), ...(spec ? { spec } : {}) }
}

/** What a copy for another agent adds to the name of a setup. A run 2 copies run 1 and so has it already. */
const RUN_BY = { codex: ', run by Codex', antigravity: ', run by the Antigravity CLI' }
const bareName = (name) => Object.values(RUN_BY).reduce((n, end) => (n.endsWith(end) ? n.slice(0, -end.length) : n), String(name ?? ''))

/**
 * Makes sure every setup id of the stage has an entry in the file of setups: a run 2 copies its arm's
 * entry, and "id=spec" copies the entry "spec". A copy for Codex keeps only what Codex reads, and a copy
 * for the Antigravity CLI only what that CLI reads. With `update`, a copy that is there already is made
 * again from its spec and replaced when it differs, so that a change of a spec reaches its copies; without
 * it, a copy that is there stays. Returns the ids it added or replaced. Nothing is written when a copy
 * cannot be made, or when every copy is as it was.
 */
export function addCopies(file, setups, { budget = null, settings = null, effort = null, fast = false, update = false } = {}) {
  const doc = JSON.parse(readFileSync(file, 'utf8'))
  const byId = new Map(doc.setups.map((s) => [s.id, s]))
  const added = []
  for (const s of setups) {
    // An id that is its own spec is the spec itself, and is never made again.
    if (!runsSetup(s.agent) || (byId.has(s.id) && (!update || (s.spec ?? s.arm) === s.id))) continue
    const from = byId.get(s.spec ?? s.arm)
    if (!from) throw new Error(`The file of setups has no setup "${s.spec ?? s.arm}" to copy for "${s.id}".`)
    if (from.widalCode && s.agent !== 'antigravity') throw new Error(`The setup "${s.spec ?? s.arm}" sets up Widal.Code with "widalCode", which only the Antigravity CLI runs, so it cannot be copied for "${s.id}"${s.agent ? `, run by ${s.agent}` : ', run by Claude Code'}.`)
    const copy = { ...structuredClone(from), id: s.id, name: `${bareName(from.name)}${s.rep > 1 ? ` (run ${s.rep})` : ''}${RUN_BY[s.agent] ?? ''}` }
    if (effort !== null) {
      const levels = s.agent === 'codex' ? CODEX_EFFORTS : EFFORTS
      if (!levels.includes(effort)) throw new Error(`The setup "${s.id}" is run by ${s.agent === 'codex' ? 'Codex' : 'Claude Code'}, whose effort levels are ${levels.join(', ')}. --effort is "${effort}".`)
      copy.effort = effort
    }
    if (s.agent === 'codex') {
      // Codex reads only the commands, uploads, variables, effort and steps before the session of a
      // setup: the block of GitHub comes with the commands, and a field that only Claude Code reads is
      // left out.
      for (const key of CLAUDE_ONLY) delete copy[key]
    } else if (s.agent === 'antigravity') {
      // The Antigravity CLI reads only the commands, uploads and AGY_ENV variables of a setup: the block of GitHub comes
      // with the commands. Its thinking level is part of the model's name, so an effort level that was
      // asked for here would not be the one that runs.
      if (effort !== null) throw new Error(`The setup "${s.id}" is run by the Antigravity CLI, where the thinking level is part of the model's name (gemini/gemini-4-neon-medium, for example). Leave out --effort and name the level with --model.`)
      for (const key of NOT_READ_BY_ANTIGRAVITY) delete copy[key]
      const env = Object.fromEntries(Object.entries(from.env ?? {}).filter(([name]) => AGY_ENV.includes(name)))
      if (Object.keys(env).length) copy.env = env
    } else {
      if (budget !== null) copy.budget = budget
      if (fast) copy.fastMode = true
      if (settings) copy.settings = { ...(copy.settings ?? {}), ...settings, env: { ...(copy.settings?.env ?? {}), ...(settings.env ?? {}) } }
    }
    const there = byId.get(s.id)
    if (there) {
      if (JSON.stringify(there) === JSON.stringify(copy)) continue
      doc.setups[doc.setups.indexOf(there)] = copy
    } else doc.setups.push(copy)
    byId.set(s.id, copy)
    added.push(s.id)
  }
  if (added.length) writeFileSync(file, `${JSON.stringify(doc, null, 1)}\n`)
  return added
}

/**
 * The id of the reference setup of a stage, which is the stage's own baseline: the one named with
 * --reference, or else the first setup called "baseline" or with an id that ends in "-baseline".
 * @returns {string | null} null when no setup is named and none has such an id.
 */
export function referenceOf(setups, named = null) {
  return named ?? setups.find((s) => /(^|-)baseline$/.test(s.id))?.id ?? null
}

/**
 * Refuses a stage that cannot be compared with its own baseline. The reference setup is that baseline:
 * the report sets every other setup against it, a run against the same run number. So the reference
 * must be among the setups, it must have every run number that another setup has, and every setup must
 * run the reference's model, unless the stage is meant to compare models. Each error names the setup
 * that is missing or differs.
 * @param {{name: string, reference: string | null, setups: {id: string, arm: string, rep: number, model: string}[]}} stage
 * @param {{compareModels?: boolean}} [options]
 */
export function checkStage({ name, reference, setups }, { compareModels = false } = {}) {
  const ids = setups.map((s) => s.id).join(', ')
  const why = "The reference setup is the stage's own baseline: every other setup of the stage is set against it."
  if (!reference) throw new Error(`The stage "${name}" has no baseline among its setups (${ids}): no setup is called "baseline" or has an id that ends in "-baseline". ${why} Add the missing setup "baseline" to --setups, or name the baseline of this stage with --reference.`)
  const ref = setups.find((s) => s.id === reference)
  if (!ref) throw new Error(`The stage "${name}" has no setup "${reference}" (its setups: ${ids}). ${why} Add the missing setup "${reference}" to --setups, or name another setup with --reference.`)
  const runs = new Set(setups.filter((s) => s.arm === ref.arm).map((s) => s.rep))
  const more = setups.filter((s) => s.arm !== ref.arm && !runs.has(s.rep))
  if (more.length) {
    const missing = [...new Set(more.map((s) => s.rep))].sort((a, b) => a - b).map((n) => (n === 1 ? ref.arm : `${ref.arm}-${n}`))
    throw new Error(`The stage "${name}" has no setup ${missing.map((id) => `"${id}"`).join(', ')}: the reference "${ref.arm}" has fewer runs than ${[...new Set(more.map((s) => `"${s.arm}"`))].join(', ')}. A run is compared with the reference's run of the same number. Add ${missing.map((id) => `"${id}"`).join(', ')} to --setups.`)
  }
  const other = setups.filter((s) => s.model !== ref.model)
  if (other.length && !compareModels) throw new Error(`The stage "${name}" has setups that run another model than the reference "${ref.id}" (${ref.model}): ${other.map((s) => `"${s.id}" (${s.model})`).join(', ')}. A setup is compared with a baseline on the same model. Pass --compare-models if the stage is meant to compare models.`)
}

/**
 * The command that starts Harbor for a provider, and the name of its key in the key store when one is
 * given. Without a name, the command is --command, or else the runner's own script for the provider in
 * `base`, which reads a key of a fixed name and then starts Harbor. With a name, the stage runner reads the
 * key itself (bench/with-stored-key.sh, see "keyNames" in bench/harbor-stage.mjs), so the command is
 * Harbor's script alone: --command, or else <base>/harbor.sh.
 * @returns {{command: string[], keyNames: Record<string, string>}}
 */
export function providerCommand(provider, { base, command = null, keyName = null }) {
  if (keyName) {
    if (!KEY_VARIABLE[provider]) throw new Error(`--key-name is for the providers ${Object.keys(KEY_VARIABLE).join(', ')}. The provider "${provider}" starts Harbor with a script of its own.`)
    return { command: command ? command.split(',') : [join(base, 'harbor.sh')], keyNames: { [provider]: keyName } }
  }
  if (command) return { command: command.split(','), keyNames: {} }
  const commands = {
    api: [join(base, 'with-key.sh'), join(base, 'harbor.sh')],
    bedrock: [join(base, 'with-bedrock.sh'), join(base, 'harbor.sh')],
    openai: [join(base, 'with-openai.sh'), join(base, 'harbor.sh')],
    google: [join(base, 'with-google.sh'), join(base, 'harbor.sh')],
    // A Claude subscription: the script exports CLAUDE_CODE_OAUTH_TOKEN (from `claude setup-token`) and
    // makes sure no API key is set beside it, since Claude Code would then use the key.
    subscription: [join(base, 'with-subscription.sh'), join(base, 'harbor.sh')],
  }
  return { command: commands[provider], keyNames: {} }
}

function flags(argv) {
  const f = {}
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith('--')) f[argv[i].slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true
  return f
}

function main() {
  const f = flags(process.argv.slice(2))
  for (const key of ['name', 'tasks', 'setups', 'model', 'provider', 'cap', 'out']) if (typeof f[key] !== 'string') throw new Error(`--${key} is needed.`)
  const base = f.base ?? '/opt/bench'
  const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
  const passed = f.oracle
    ? new Set(readFileSync(f.oracle, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((r) => r.reward === 1).map((r) => r.task))
    : null
  const excluded = (f['exclude-from'] ?? '').split(',').filter(Boolean).flatMap((file) => read(file).tasks.map((t) => t.task))
  const tasks = pickTasks({
    lists: f.tasks.split(',').map(read),
    passed,
    excluded,
    perSet: f['per-set'] ? Number(f['per-set']) : null,
    sample: f.sample ? Number(f.sample) : null,
    seed: Number(f.seed ?? SEED),
  })
  if (typeof f['tasks-sum'] === 'string' && tasksSum(tasks) !== f['tasks-sum']) {
    throw new Error(`The ${tasks.length} tasks of the stage "${f.name}" have the checksum ${tasksSum(tasks)}, and --tasks-sum asks for ${f['tasks-sum']}: they are not the tasks the stage is meant to run.`)
  }
  const setups = f.setups.split(',').map((e) => setupOf(e, { model: f.model, provider: f.provider, agent: f.agent }))
  const reference = referenceOf(setups, typeof f.reference === 'string' ? f.reference : null)
  // Checked before anything is written, so a refused stage leaves no stage file and no copy of a setup.
  checkStage({ name: f.name, reference, setups }, { compareModels: f['compare-models'] === true })
  const env = f.env ? { [f.provider]: JSON.parse(f.env) } : {}
  checkEnv(env)
  const { command, keyNames } = providerCommand(f.provider, { base, command: typeof f.command === 'string' ? f.command : null, keyName: typeof f['key-name'] === 'string' ? f['key-name'] : null })
  const setupsFile = f['setups-file'] ?? join(base, 'setups', 'setups-v1.json')
  if (existsSync(setupsFile)) {
    const added = addCopies(setupsFile, setups, { budget: f.budget ? Number(f.budget) : null, settings: f.settings ? JSON.parse(f.settings) : null, effort: typeof f.effort === 'string' ? f.effort : null, fast: f.fast === true, update: f['update-copies'] === true })
    if (added.length) console.log(`${f['update-copies'] === true ? 'added to or made again in' : 'added to'} ${setupsFile}: ${added.join(', ')}`)
  }
  const stage = {
    name: f.name,
    out: join(base, 'v1'),
    jobs: join(base, 'jobs'),
    setupsFile: typeof f['setups-at'] === 'string' ? f['setups-at'] : setupsFile,
    claudeCode: f['claude-code'] ?? '2.1.330',
    ...(f.codex ? { codex: f.codex } : {}),
    ...(typeof f.antigravity === 'string' ? { antigravity: f.antigravity } : {}),
    ...(typeof f['widal-code-commit'] === 'string' ? { widalCodeCommit: f['widal-code-commit'] } : {}),
    commands: { [f.provider]: command },
    ...(Object.keys(keyNames).length ? { keyNames } : {}),
    env,
    setups: setups.map(({ spec, ...s }) => s),
    reference,
    tasks,
    blockSize: Number(f['block-size'] ?? 25),
    seed: Number(f.seed ?? SEED),
    concurrency: Number(f.concurrency ?? 4),
    cap: Number(f.cap),
    providerCaps: { api: 1500, bedrock: 1500, openai: Number(f['openai-cap'] ?? 500), google: Number(f['google-cap'] ?? 300), subscription: Number(f['subscription-cap'] ?? 3000) },
    ...(f['task-sets-together'] === true ? { taskSetsTogether: true } : {}),
    ...(f['disk-cleanup'] ? { diskCleanup: { above: Number(f['disk-cleanup']) } } : {}),
    ...(typeof f['spend-approval'] === 'string' ? { spendApproval: f['spend-approval'] } : {}),
    ...(f['runs-alone'] === true ? { runsAlone: true } : {}),
    ...(f['dry-run'] === true ? { dryRun: true } : {}),
    ...(typeof f['output-cap'] === 'string' ? { codexChecks: { outputCap: Number(f['output-cap']), capped: String(f.capped ?? '').split(',').filter(Boolean), ...(typeof f.effort === 'string' ? { effort: f.effort } : {}) } } : {}),
  }
  // The stage runner would refuse the file for the same reasons when the stage starts.
  stageOf(stage)
  writeFileSync(f.out, `${JSON.stringify(stage, null, 1)}\n`)
  console.log(`${f.name}: ${tasks.length} tasks${passed ? ' that passed the oracle' : ''}${excluded.length ? `, ${excluded.length} excluded` : ''}; setups ${setups.map((s) => s.id).join(', ')}; cap $${f.cap}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
