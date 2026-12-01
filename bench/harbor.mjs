// The benchmark on public task sets, run through Harbor (bench/harbor/setup_agent.py): its results
// as records of the benchmark, and a report with 95% intervals.
//
//   node bench/harbor.mjs import --jobs <Harbor's jobs folder> --out <folder> [--arm <id>] [--rep 1]
//   node bench/harbor.mjs report --out <folder> [--baseline baseline] [--stage <name> | --stages a,b] [--unranked a,b] [--margin 0.03] [--exclude <stage file>]
//   node bench/harbor.mjs mark-verifier --jobs <Harbor's jobs folder> --out <folder>
//   node bench/harbor.mjs mark-usage-limit --jobs <Harbor's jobs folder> --out <folder> [--dry-run]
//   node bench/harbor.mjs mark-cost --jobs <Harbor's jobs folder> --out <folder> [--dry-run]
//
// "import" reads every trial of Harbor's jobs folder (each one is a folder with a result.json) and
// writes one record per trial to <folder>/harbor/<arm>/<task>-r<rep>.json. The arm is the setup
// that the trial ran (Harbor's agent option "setup"), or --arm. A trial that ended on an error of
// the harness, not of the agent, is kept with that error and counts in no total. A trial that ended
// because the model account reached its usage limit, or had too little credit left, or refused too many
// requests (Codex, see CODEX_REFUSAL), is such an error, with the name "UsageLimitReached".
//
// "report" sets each arm against the baseline on the tasks that both finished without such an
// error: the share of tasks solved, the cost and the time, each with a 95% interval, and a sign
// test. It prints Markdown and writes <folder>/harbor-results.json.
//
// "mark-verifier" sets `verifierBlocked` on the records of the trials of a jobs folder, from each trial's
// verifier/test-stdout.txt, for records written before import did it (correction of 24 Nov 2026).
//
// "mark-usage-limit" sets the error "UsageLimitReached" on the records of the trials of a jobs folder
// that the model account refused, from each trial's own output, for records written before import knew
// the words of that refusal (correction of 28 Nov 2026: a credit balance that is too low). With --dry-run
// it only counts.
//
// "mark-cost" sets the cost on the records of the trials of a jobs folder from each session's own output,
// as import does since the correction of 29 Nov 2026 (the last result line of Claude Code, see
// sessionCost), for records written before. With --dry-run it only counts.
import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { cost as callCost } from '../src/prices.mjs'
import { closedShare, clusteredRatio, clusteredSolvedDifference, holm, repeatNoise, taskSignTest } from './stats.mjs'

/** Every folder under `root` that holds a result.json of a trial, at any depth. */
export function trialFolders(root) {
  const out = []
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      if (!statSync(path).isDirectory()) continue
      const result = join(path, 'result.json')
      if (existsSync(result) && isTrial(result)) out.push(path)
      else walk(path)
    }
  }
  walk(root)
  return out.sort()
}

function isTrial(file) {
  try {
    const r = JSON.parse(readFileSync(file, 'utf8'))
    return typeof r.task_name === 'string' && typeof r.trial_name === 'string'
  } catch {
    return false
  }
}

/**
 * Whether a trial's verifier failed to reach GitHub. Until 23 Nov 2026 the setups' block of GitHub was
 * still in place when Harbor's verifier ran, and some verifiers (Terminal-Bench's tests/test.sh, which
 * installs uv from GitHub) then failed whatever the agent did. Such a trial says nothing about solving.
 */
export function verifierBlocked(log) {
  return /Failed to connect to ([a-z.]+\.)?github(usercontent)?\.com/.test(log ?? '')
}

function verifierLog(folder) {
  const file = join(folder, 'verifier', 'test-stdout.txt')
  return existsSync(file) ? readFileSync(file, 'utf8') : ''
}

/**
 * How a trial shows that the model account reached its usage limit, in any case of letters. The API then
 * refuses every call with an error 400 ("You have reached your specified API usage limits"), which Claude
 * Code prints as "API Error: 400". A subscription says "usage limit reached" or "You've hit your usage
 * limit". Harbor versions that know the error name it ApiUsageLimitError.
 *
 * An account that pays from a credit balance refuses in the same way when the balance is used up: an
 * error 400, which Claude Code prints as the result "Credit balance is too low". The stage "haiku-tools"
 * met this on 28 Nov 2026, for about ten minutes until the account had new credit (correction of that
 * day).
 *
 * The Gemini API refuses with the status RESOURCE_EXHAUSTED, for a quota that is used up and for too
 * many requests or too much spend in a short time. The Antigravity CLI then ends with one line on its
 * error output that starts with "AGY_ERROR:" and names that status (change 9).
 *
 * A Claude subscription (a token from `claude setup-token`) has a 5-hour limit and a weekly limit, and
 * Claude Code says which one was reached ("5-hour limit reached", "weekly limit reached", "You've hit
 * your limit"). When the plan's limit is reached in the middle of a session, Harbor's agent ends the
 * session with its exception ApiRateLimitError: on 30 Nov 2026 every session of the stages "sub-sonnet"
 * and "sub-opus" from 11:25 PST on ended that way, some after they had spent (correction of that day).
 */
export const USAGE_LIMIT = /specified API usage limits|usage limits? (is |are |was |were )?reached|hit your (usage )?limit|(5-hour|five-hour|weekly|session|opus|sonnet) limit (is |was )?reached|ApiUsageLimitError|ApiRateLimitError|credit balance is too low|AGY_ERROR:.*RESOURCE_EXHAUSTED/i

/**
 * How Codex says that the OpenAI account refused a turn for too little credit or too many requests
 * (correction of 30 Nov 2026 to change 16). Codex 0.171.0 ends such a turn with a line "turn.failed"
 * whose message is "Quota exceeded. Check your plan and billing details." (the API's codes
 * insufficient_quota, credit_balance_exhausted and the spend limits of an organization or a project),
 * "exceeded retry limit, last status: 429 Too Many Requests" (after its own retries), or "rate limit
 * exceeded: ..." (a refusal inside the stream, after its retries). The API's own codes are matched too.
 *
 * This is read in the lines "turn.failed" only, and so in Codex's output only: no other agent writes
 * them. Codex also writes a line "error" when it retries a request, and a session can still end well
 * after it, so a line "error" alone is no refusal. A bare 429 in Claude Code's output is not matched
 * either (see USAGE_LIMIT). Harbor's Codex agent names most of these refusals itself
 * (ApiUsageLimitError, ApiRateLimitError), which USAGE_LIMIT matches, but only when Codex ends with an
 * error code.
 */
export const CODEX_REFUSAL = /quota exceeded|insufficient_quota|credit_balance_exhausted|spend_limit_exceeded|exceeded retry limit, last status: 429|too many requests|rate[ _]limit[ _]exceeded|usage_limit_reached/i

/** Whether a line "turn.failed" of Codex, among the lines `endOf` kept, says that the account refused the turn. */
export function codexRefused(ends) {
  for (const line of String(ends ?? '').split('\n')) {
    if (!line.startsWith('{')) continue
    let event
    try {
      event = JSON.parse(line)
    } catch {
      continue
    }
    if (event.type === 'turn.failed' && CODEX_REFUSAL.test(String(event.error?.message ?? ''))) return true
  }
  return false
}

/** The name of the error of the harness for a trial that ended at the usage limit of the model account. */
export const USAGE_LIMIT_ERROR = 'UsageLimitReached'

/**
 * The files in a trial's folder "agent" that hold the agent's output: Claude Code's, Codex's, and the
 * error output of the Antigravity CLI. The CLI writes its own log there, many lines per session, so of
 * that file only the lines are read in which the CLI says that it ended on an error ("AGY_ERROR:").
 */
const AGENT_OUTPUT = [{ name: 'claude-code.txt' }, { name: 'codex.txt' }, { name: 'antigravity-cli.err', keep: (line) => line.startsWith('AGY_ERROR:') }]

/** The lines of an agent's output file that are read: all of them, or those the file's entry keeps. */
export function linesRead(text, keep = null) {
  return keep ? String(text ?? '').split('\n').filter((line) => keep(line.trim())).join('\n') : text
}

/**
 * The lines of an agent's output in which the agent's program itself says how it ended: of the JSON
 * lines, the events "error" and "turn.failed" and a "result" that is an error, and every line that is
 * not JSON (a crash). The model's text and the output of tools are left out, because the files of a
 * task can hold the words of any error.
 */
export function endOf(output) {
  const kept = []
  for (const line of String(output ?? '').split('\n')) {
    const text = line.trim()
    if (!text) continue
    if (!text.startsWith('{')) {
      kept.push(text)
      continue
    }
    let event
    try {
      event = JSON.parse(text)
    } catch {
      continue
    }
    const failed = event.type === 'error' || event.type === 'turn.failed' || (event.type === 'result' && (event.is_error === true || String(event.subtype ?? '').startsWith('error')))
    if (failed) kept.push(text)
  }
  return kept.join('\n')
}

/**
 * Whether the model account refused a trial because it reached its usage limit or had too little credit:
 * Harbor's exception says so, or the agent's own lines do, in the part of the output that is read. Such a
 * trial is cut off wherever it is, whatever the task is, so it is an error of the harness and not a task
 * the agent failed. A session that went on after a refused request (a background command of its own
 * ended and woke it, and the account answered again) counts as refused too: it did not run as the
 * others did.
 * @param {object} r The trial's result.json.
 * @param {string} [output] The agent's output, or its last part.
 */
export function usageLimitReached(r, output = '') {
  const e = r.exception_info
  const ends = endOf(output)
  if (USAGE_LIMIT.test(ends) || codexRefused(ends)) return true
  // A process that was killed (exit 137, the time limit of the trial) did not stop at a usage limit, whatever
  // Harbor names the exception: Harbor matches "rate limit" anywhere in the failed command, and the command
  // holds the task's prompt (correction of 1 Dec 2026: two Gemini stages stopped on a task about a client
  // that GitHub rate-limited). Only the agent's own lines, read above, count then.
  if (KILLED.test(e?.exception_message ?? '')) return false
  return USAGE_LIMIT.test(`${e?.exception_type ?? ''}\n${e?.exception_message ?? ''}`)
}

/** How Harbor's exception says that the agent's process was killed from outside (signal 9). */
export const KILLED = /^Command failed \(exit 137\)/

/** The last part of a file, from the start of a line: a session's output can be many megabytes. */
function tailOf(file, bytes = 256 * 1024) {
  const fd = openSync(file, 'r')
  try {
    const size = fstatSync(fd).size
    const from = Math.max(0, size - bytes)
    const buffer = Buffer.alloc(size - from)
    readSync(fd, buffer, 0, buffer.length, from)
    const text = buffer.toString('utf8')
    return from > 0 ? text.slice(text.indexOf('\n') + 1) : text
  } finally {
    closeSync(fd)
  }
}

/** The last part of the agent's output in a trial's folder, where the agent says how it ended. */
function agentOutput(folder) {
  return AGENT_OUTPUT.map((o) => ({ ...o, file: join(folder, 'agent', o.name) })).filter((o) => existsSync(o.file)).map((o) => linesRead(tailOf(o.file), o.keep)).join('\n')
}

const seconds = (timing) => (timing?.started_at && timing?.finished_at ? (Date.parse(timing.finished_at) - Date.parse(timing.started_at)) / 1000 : null)

/** A file name for a task: Harbor's task names hold slashes and other signs. */
export const taskFile = (task) => task.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 120)

/**
 * The record of one trial of Harbor.
 * @param {object} r The trial's result.json.
 * @param {{arm?: string, rep?: number, extra?: object, log?: string, output?: string, session?: object|null}} [options]
 *   `log` is the verifier's output, `output` the agent's output or its last part, and `session` what
 *   sessionCost read from the whole output of a Claude Code session.
 */
export function recordOf(r, { arm, rep = 1, extra = {}, log = '', output = '', session = null, agySteps = null, widal = null, agyEnv = null } = {}) {
  const agent = r.agent_result ?? {}
  const rewards = r.verifier_result?.rewards ?? null
  const reward = rewards ? (rewards.reward ?? Object.values(rewards)[0] ?? null) : null
  const setup = r.config?.agent?.kwargs?.setup
  const model = r.agent_info?.model_info?.name ?? r.config?.agent?.model_name ?? null
  const spend = costOf(agent, model, session)
  // An error before the agent ran, or one of the harness, is not the agent's miss. A trial that spent
  // money ran the agent, also when the cost comes from its tokens (Codex reports none). A trial that
  // ended at the usage limit of the model account is an error of the harness whatever it spent.
  const limited = usageLimitReached(r, output)
  // A session of a setup with Widal.Code that started without Widal.Code connected did not run the setup.
  const harnessError = limited ? USAGE_LIMIT_ERROR : r.exception_info && !(spend.cost > 0) ? r.exception_info.exception_type : widal && !widal.connected ? WIDAL_NOT_CONNECTED : null
  return {
    v: 1,
    source: 'harbor',
    taskSet: r.config?.task?.source ?? r.source ?? null,
    task: r.task_name,
    arm: arm ?? setup ?? r.agent_info?.name ?? 'agent',
    rep,
    trial: r.trial_name,
    model,
    agentVersion: r.agent_info?.version ?? null,
    started: r.started_at ?? null,
    seconds: seconds(r.agent_execution),
    reward,
    closed: reward !== null && reward >= 1,
    ...spend,
    ...costTrail(agent, session),
    tokens: { input: agent.n_input_tokens ?? null, cache: agent.n_cache_tokens ?? null, output: agent.n_output_tokens ?? null },
    error: limited ? USAGE_LIMIT_ERROR : (r.exception_info?.exception_type ?? null),
    harnessError,
    verifierBlocked: verifierBlocked(log),
    ...(agySteps ? { agySteps } : {}),
    ...(widal ? { widal } : {}),
    ...(agyEnv ? { agyEnv } : {}),
    ...extra,
  }
}

/**
 * The price of a request that had to run in the United States, as a multiple of the list price. The API
 * prices such a request (`inference_geo: "us"` in its usage) at 1.1 times the list price, and Claude Code
 * counts that in the cost it reports. Harbor's own estimate of a session is at list prices.
 */
export const US_ONLY_FACTOR = 1.1

/**
 * Calls `each` with every line of a file. A session's output can be many megabytes, so it is read in
 * parts. Each byte becomes one character (latin1), so that a part never ends inside a character: a line
 * is still the same JSON, and only text outside ASCII inside its strings reads differently, which nothing
 * here looks at.
 */
function eachLine(file, each) {
  const fd = openSync(file, 'r')
  try {
    const buffer = Buffer.alloc(1024 * 1024)
    let rest = ''
    let read
    while ((read = readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      const lines = (rest + buffer.toString('latin1', 0, read)).split('\n')
      rest = lines.pop()
      for (const line of lines) each(line)
    }
    if (rest) each(rest)
  } finally {
    closeSync(fd)
  }
}

/**
 * The error of the harness for a trial of a setup with Widal.Code whose session started without every
 * entry of Widal.Code that the setup names, or without its status line: a line WIDAL_AT_START of the
 * trial's agent/widal-check.txt that misses one, or no such line at all (change 15 and its correction of
 * 30 Nov 2026). For a setup that sets Widal.Code's caps ("outputCap", "readCap" of "widalCode", the pilot
 * of 1 Dec 2026), also a line whose caps are not the ones the setup sets. Such a trial did not run
 * Widal.Code as the setup says, so it counts in no number, and the stage stops after its block.
 */
export const WIDAL_NOT_CONNECTED = 'WidalNotConnected'

/** How a command's output in the Antigravity CLI shows that its shell could not run it: a program or a builtin it did not know, or a syntax it did not read. */
export const SHELL_ERROR = /command not found|: not found|syntax error|bad substitution/i

/**
 * The lines of a read that the cap on file reads lets through (DEFAULT_LINES in src/antigravity.mjs). A read
 * that showed more did not go through the cap.
 */
export const READ_CAP_LINES = 200

/** Every line of the files in a folder whose names end in `ending`, as JSON, to `each`. A line that is not JSON is passed over. */
function eachRecord(dir, ending, each) {
  if (!existsSync(dir)) return false
  for (const name of readdirSync(dir).sort()) {
    if (!name.endsWith(ending)) continue
    eachLine(join(dir, name), (line) => {
      if (!line.startsWith('{')) return
      try {
        each(JSON.parse(line))
      } catch {
        // A line cut off at the end of the session.
      }
    })
  }
  return true
}

/**
 * What the step records of a trial of the Antigravity CLI show (agent/antigravity-conversations/*.jsonl,
 * the main conversation and each subagent): the results of shell commands, how many of them show that the
 * shell could not run the command (SHELL_ERROR), the results of file reads that name their lines ("Showing
 * lines 1-200 of 900"), and how many of those showed more than READ_CAP_LINES lines. Null when the trial
 * has no step records (another agent, or a session that never started).
 * @param {string} folder The trial's folder.
 */
export function agyStepsOf(folder) {
  const count = { commands: 0, shellErrors: 0, reads: 0, longReads: 0 }
  const found = eachRecord(join(folder, 'agent', 'antigravity-conversations'), '.jsonl', (step) => {
    if (step?.type !== 'GENERIC' || typeof step.content !== 'string') return
    const text = step.content
    const at = text.indexOf('Command output:')
    if (at >= 0 || /Command exited with code/.test(text)) {
      count.commands++
      if (SHELL_ERROR.test(at >= 0 ? text.slice(at) : text)) count.shellErrors++
    }
    const read = /Showing lines (\d+)-(\d+) of (\d+)/.exec(text)
    if (read) {
      count.reads++
      if (Number(read[2]) - Number(read[1]) + 1 > READ_CAP_LINES) count.longReads++
    }
  })
  return found ? count : null
}

/**
 * A line WIDAL_AT_START: the entries of Widal.Code in the hooks file, whether the settings name its status
 * line, and, since the pilot of 1 Dec 2026, the two caps as Widal.Code read its settings at that start (the
 * size of each, "off", or "unknown"). A line without the caps comes from an earlier agent.
 */
const AT_START = /^WIDAL_AT_START hooks=(\S+) statusline=(yes|no)(?: outputcap=(\S+) readcap=(\S+))?$/

/**
 * The caps that a setup sets ("outputCap" and "readCap" of "widalCode"), as a line WIDAL_AT_START states
 * them, for example {outputcap: '4000', readcap: 'off'}, or null when it sets neither.
 * @param {{outputCap?: number | false, readCap?: number | false} | null | undefined} widalCode
 */
export function capsWanted(widalCode) {
  const out = {}
  for (const [field, word] of [['outputCap', 'outputcap'], ['readCap', 'readcap']]) if (widalCode && field in widalCode) out[word] = widalCode[field] === false ? 'off' : String(widalCode[field])
  return Object.keys(out).length ? out : null
}

/**
 * What a trial of a setup with Widal.Code shows of Widal.Code (bench/harbor/antigravity_setup_agent.py):
 * the lines WIDAL_AT_START of agent/widal-check.txt, one per start of a session or subagent, and whether
 * each named every entry of `hooks` with the status line, and the caps that `wanted` names (capsWanted);
 * the acts of the caps that Widal.Code noted in caps.log (copied to agent/widal-records/); and the Node that
 * ran Widal.Code (agent/widal-setup.txt). A trial whose lines state the caps also gets `capsAtStart`, each
 * state of the caps that its lines name once, and a setup that sets caps gets `wanted`.
 * @param {string} folder The trial's folder.
 * @param {string[]} hooks The entries that the setup names.
 * @param {Record<string, string> | null} [wanted] The caps that the setup sets.
 */
export function widalOf(folder, hooks, wanted = null) {
  const read = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : '')
  const starts = read(join(folder, 'agent', 'widal-check.txt')).split('\n').filter((l) => l.startsWith('WIDAL_AT_START'))
  const stated = new Set()
  const complete = (line) => {
    const m = AT_START.exec(line.trim())
    if (m?.[3] !== undefined) stated.add(`outputcap=${m[3]} readcap=${m[4]}`)
    const caps = { outputcap: m?.[3], readcap: m?.[4] }
    return Boolean(m) && m[2] === 'yes' && hooks.every((h) => m[1].split(',').includes(h)) && Object.entries(wanted ?? {}).every(([word, want]) => caps[word] === want)
  }
  const caps = { outputCap: 0, run: 0, cut: 0, readCap: 0 }
  const names = { 'output-cap': 'outputCap', run: 'run', cut: 'cut', 'read-cap': 'readCap' }
  for (const file of ['caps.log.1', 'caps.log']) {
    for (const line of read(join(folder, 'agent', 'widal-records', file)).split('\n')) {
      const key = names[line.trim().split(' ')[2]]
      if (key) caps[key]++
    }
  }
  const node = read(join(folder, 'agent', 'widal-setup.txt')).split('\n').find((l) => l.startsWith('NODE ')) ?? null
  const connected = starts.length > 0 && starts.map(complete).every(Boolean)
  return { starts: starts.length, connected, caps, node, ...(stated.size ? { capsAtStart: [...stated] } : {}), ...(wanted ? { wanted } : {}) }
}

/**
 * What a trial of a setup with variables for the Antigravity CLI ("env", bench/harbor/antigravity_setup_agent.py)
 * shows in agent/agy-env.txt: the variables that the setup set ("SET" lines), and, per start of a session or
 * subagent, the values that the CLI's hooks saw ("AT_START" lines). Null when the trial has no such note.
 * @param {string} folder The trial's folder.
 * @returns {{set: string[], atStart: string[], starts: number} | null} `atStart` names each line's values once.
 */
export function agyEnvOf(folder) {
  const file = join(folder, 'agent', 'agy-env.txt')
  if (!existsSync(file)) return null
  const lines = readFileSync(file, 'utf8').split('\n').map((l) => l.trim())
  const starts = lines.filter((l) => l.startsWith('AT_START ')).map((l) => l.slice('AT_START '.length))
  return { set: lines.filter((l) => l.startsWith('SET ')).map((l) => l.slice('SET '.length)), atStart: [...new Set(starts)], starts: starts.length }
}

/**
 * What Claude Code's own output says a session cost. Claude Code writes a result line when the session
 * ends its work, with the cost of the whole session until then (`total_cost_usd`). A session that is
 * woken again afterwards, for example by a background command of its own that ends, works on and writes
 * another result line. So the cost of the session is in the last result line. Harbor hands over the
 * first one, which leaves out the work after it (correction of 29 Nov 2026).
 *
 * Returns the number of result lines, the cost in the last one that names a cost, and whether the
 * session's requests had to run in the United States (every request that names its `inference_geo` says
 * "us"). Returns null when the file is not there: the agent is not Claude Code, or its output is gone.
 * @param {string} file The session's output, <trial folder>/agent/claude-code.txt.
 */
export function sessionCost(file) {
  if (!existsSync(file)) return null
  let lines = 0
  let cost = null
  let us = 0
  let elsewhere = 0
  eachLine(file, (line) => {
    // Only the lines of Claude Code's own program are read, and of those only the two kinds that are
    // needed. The model's text and the output of tools sit inside JSON strings, where a quote is written
    // with a backslash, so they cannot match these two patterns.
    const result = /"type"\s*:\s*"result"/.test(line)
    const geo = /"inference_geo"\s*:\s*"/.test(line)
    if (!line.startsWith('{') || (!result && !geo)) return
    let event
    try {
      event = JSON.parse(line)
    } catch {
      return
    }
    if (event.type === 'result') {
      lines++
      if (typeof event.total_cost_usd === 'number') cost = event.total_cost_usd
    } else if (event.type === 'assistant') {
      const where = event.message?.usage?.inference_geo
      if (where === 'us') us++
      else if (typeof where === 'string') elsewhere++
    }
  })
  return { lines, cost, usOnly: us > 0 && elsewhere === 0 }
}

/**
 * The cost of a trial, and where it comes from (`costSource`):
 *
 * - "reported": what the agent reported. For Claude Code that is the cost in the last result line of the
 *   session's own output (`session`, see sessionCost). Without that output it is the cost that Harbor
 *   hands over.
 * - "estimated": Claude Code wrote no result line, because the session was cut off (the time limit of the
 *   task, a crash). The cost is then Harbor's estimate from the tokens of the session's requests at list
 *   prices, times 1.1 when the requests had to run in the United States, which puts it on the scale of
 *   the reported costs.
 * - "tokens": the agent reported no cost but counted its tokens (Harbor's Codex agent leaves the cost
 *   empty for a model its price list does not know, and the benchmark's agent for the Antigravity CLI
 *   always leaves it empty). The cost is worked out from the tokens at Widal.Code's list prices. Input
 *   that is not read from the cache is priced as uncached input, because Harbor does not count cache
 *   writes apart, and at the price of prompts under the long-prompt limit, because the sizes of single
 *   calls are not known.
 * @param {object} agent The trial's agent_result.
 * @param {string|null} model
 * @param {{lines: number, cost: number|null, usOnly: boolean}|null} [session] What sessionCost read.
 */
export function costOf(agent, model, session = null) {
  if (session && session.lines > 0 && typeof session.cost === 'number') return { cost: session.cost, costSource: 'reported' }
  if (session && session.lines === 0 && agent.cost_usd > 0) return { cost: agent.cost_usd * (session.usOnly ? US_ONLY_FACTOR : 1), costSource: 'estimated' }
  if (typeof agent.cost_usd === 'number') return { cost: agent.cost_usd, costSource: 'reported' }
  const input = agent.n_input_tokens
  const cache = agent.n_cache_tokens ?? 0
  const output = agent.n_output_tokens
  if (typeof input !== 'number' || typeof output !== 'number' || !model) return { cost: null, costSource: null }
  // The tokens are the sum of the trial's calls, so the price of long prompts (which depends on each
  // call's prompt) is not applied: `sum` says so.
  const c = callCost({ m: model.replace(/^[a-z-]+\//, ''), in: Math.max(0, input - cache), w5: 0, w1: 0, cr: cache, out: output, sum: true })
  return c.known ? { cost: c.total, costSource: 'tokens' } : { cost: null, costSource: null }
}

/**
 * What a record keeps next to its cost, so that the cost can be checked: the number of result lines of
 * the Claude Code session (null for another agent), and the cost that Harbor handed over (the first
 * result line, or its estimate).
 */
const costTrail = (agent, session) => ({ resultLines: session ? session.lines : null, costFramework: typeof agent.cost_usd === 'number' ? agent.cost_usd : null })

/** The whole output of a Claude Code session in a trial's folder. */
const sessionFile = (folder) => join(folder, 'agent', 'claude-code.txt')

/**
 * Reads every trial of a jobs folder and writes its record. Returns the records it wrote.
 *
 * A trial of the Antigravity CLI gets what its step records show (agyStepsOf), and the note of its setup's
 * variables when it has one (agyEnvOf). With `widal`, the entries of Widal.Code that the trial's setup
 * names, each trial gets what it shows of Widal.Code (widalOf), and one whose session started without them
 * ends on the error WIDAL_NOT_CONNECTED. `widalCaps` are the caps that the setup sets (capsWanted), which
 * each start must state too.
 *
 * With `setup`, a trial whose own setup (Harbor's agent option "setup") is another one is skipped: two
 * runs of one arm must never be filed as each other. A record of a trial that finished is never replaced
 * by one that ended on an error of the harness, so running a block again after a failure keeps what was done.
 */
export function importJobs(jobs, out, { arm, rep = 1, setup = null, extra = {}, widal = null, widalCaps = null } = {}) {
  const records = []
  for (const folder of trialFolders(jobs)) {
    const result = JSON.parse(readFileSync(join(folder, 'result.json'), 'utf8'))
    const own = result.config?.agent?.kwargs?.setup
    if (setup && own && own !== setup) continue
    const record = recordOf(result, { arm, rep, extra, log: verifierLog(folder), output: agentOutput(folder), session: sessionCost(sessionFile(folder)), agySteps: agyStepsOf(folder), widal: widal ? widalOf(folder, widal, widalCaps) : null, agyEnv: agyEnvOf(folder) })
    const dir = join(out, 'harbor', record.arm)
    const file = join(dir, `${taskFile(record.task)}-r${rep}.json`)
    if (record.harnessError && existsSync(file) && !JSON.parse(readFileSync(file, 'utf8')).harnessError) continue
    mkdirSync(dir, { recursive: true })
    writeFileSync(file, `${JSON.stringify(record, null, 2)}\n`)
    records.push(record)
  }
  return records
}

/** How many trials of the given tasks a jobs folder holds. */
export function trialsOf(jobs, tasks) {
  if (!existsSync(jobs)) return 0
  const names = new Set(tasks)
  let found = 0
  for (const folder of trialFolders(jobs)) {
    try {
      if (names.has(JSON.parse(readFileSync(join(folder, 'result.json'), 'utf8')).task_name)) found++
    } catch {
      // Harbor is writing this result right now, for another task set that shares the folder.
    }
  }
  return found
}

/**
 * Sets `verifierBlocked` on the records under <out>/harbor of the trials in a jobs folder, found by
 * the trial's name. Returns how many records it read and how many it marked.
 */
export function markVerifier(jobs, out) {
  const root = join(out, 'harbor')
  const files = new Map()
  for (const arm of existsSync(root) ? readdirSync(root) : []) {
    const dir = join(root, arm)
    if (!statSync(dir).isDirectory()) continue
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json')) continue
      const file = join(dir, name)
      files.set(JSON.parse(readFileSync(file, 'utf8')).trial, file)
    }
  }
  let seen = 0
  let marked = 0
  for (const folder of trialFolders(jobs)) {
    const trial = JSON.parse(readFileSync(join(folder, 'result.json'), 'utf8')).trial_name
    const file = files.get(trial)
    if (!file) continue
    seen++
    const record = JSON.parse(readFileSync(file, 'utf8'))
    const blocked = verifierBlocked(verifierLog(folder))
    if (blocked) marked++
    if (record.verifierBlocked === blocked) continue
    // Written to a temporary file and renamed over the record, so that a stage reading the records at the
    // same time never reads half a file.
    writeFileSync(`${file}.tmp`, `${JSON.stringify({ ...record, verifierBlocked: blocked }, null, 2)}\n`)
    renameSync(`${file}.tmp`, file)
  }
  return { seen, marked }
}

/**
 * Sets the error "UsageLimitReached" on the records under <out>/harbor of the trials in a jobs folder that
 * the model account refused, found by the trial's name. It reads each trial as import does (Harbor's
 * exception and the agent's own last lines), so a record written before import knew the words of a
 * refusal gets what import would write today. A record is touched only when it is the record of that
 * very trial, and no other field changes. With `write` false nothing is written.
 * Returns how many records it found for the trials, how many of them the account refused, and how many
 * of those were changed (or would be).
 */
export function markUsageLimit(jobs, out, { write = true } = {}) {
  const root = join(out, 'harbor')
  const files = new Map()
  for (const arm of existsSync(root) ? readdirSync(root) : []) {
    const dir = join(root, arm)
    if (!statSync(dir).isDirectory()) continue
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json')) continue
      const file = join(dir, name)
      files.set(JSON.parse(readFileSync(file, 'utf8')).trial, file)
    }
  }
  let seen = 0
  let refused = 0
  let changed = 0
  for (const folder of trialFolders(jobs)) {
    const result = JSON.parse(readFileSync(join(folder, 'result.json'), 'utf8'))
    const file = files.get(result.trial_name)
    if (!file) continue
    seen++
    if (!usageLimitReached(result, agentOutput(folder))) continue
    refused++
    const record = JSON.parse(readFileSync(file, 'utf8'))
    if (record.harnessError === USAGE_LIMIT_ERROR && record.error === USAGE_LIMIT_ERROR) continue
    changed++
    if (!write) continue
    // Written to a temporary file and renamed over the record, as in markVerifier.
    writeFileSync(`${file}.tmp`, `${JSON.stringify({ ...record, error: USAGE_LIMIT_ERROR, harnessError: USAGE_LIMIT_ERROR }, null, 2)}\n`)
    renameSync(`${file}.tmp`, file)
  }
  return { seen, refused, changed }
}

/**
 * Sets the cost on the records under <out>/harbor of the trials in a jobs folder, found by the trial's
 * name, from each session's own output, as import does since the correction of 29 Nov 2026. A record is
 * touched only when it is the record of that very trial and its cost fields differ from what import
 * would write today. Only `cost`, `costSource`, `resultLines` and `costFramework` change. A trial without
 * a Claude Code output (another agent, or a file that is gone) keeps its record. With `write` false
 * nothing is written.
 * Returns how many records it found for the trials, how many of them have several result lines, how many
 * have none and so an estimated cost, how many have no session output, how many were changed (or would
 * be), and the sum of the cost of the found records before and after.
 */
export function markCost(jobs, out, { write = true } = {}) {
  const root = join(out, 'harbor')
  const files = new Map()
  for (const arm of existsSync(root) ? readdirSync(root) : []) {
    const dir = join(root, arm)
    if (!statSync(dir).isDirectory()) continue
    for (const name of readdirSync(dir)) {
      if (!name.endsWith('.json')) continue
      const file = join(dir, name)
      files.set(JSON.parse(readFileSync(file, 'utf8')).trial, file)
    }
  }
  const count = { seen: 0, several: 0, estimated: 0, noOutput: 0, changed: 0, before: 0, after: 0 }
  for (const folder of trialFolders(jobs)) {
    const result = JSON.parse(readFileSync(join(folder, 'result.json'), 'utf8'))
    const file = files.get(result.trial_name)
    if (!file) continue
    count.seen++
    const record = JSON.parse(readFileSync(file, 'utf8'))
    count.before += record.cost ?? 0
    const session = sessionCost(sessionFile(folder))
    if (!session) {
      count.noOutput++
      count.after += record.cost ?? 0
      continue
    }
    const agent = result.agent_result ?? {}
    const next = { ...costOf(agent, record.model, session), ...costTrail(agent, session) }
    if (session.lines > 1) count.several++
    if (next.costSource === 'estimated') count.estimated++
    count.after += next.cost ?? 0
    if (Object.keys(next).every((key) => record[key] === next[key])) continue
    count.changed++
    if (!write) continue
    // Written to a temporary file and renamed over the record, as in markVerifier.
    writeFileSync(`${file}.tmp`, `${JSON.stringify({ ...record, ...next }, null, 2)}\n`)
    renameSync(`${file}.tmp`, file)
  }
  return count
}

/** Every record under <out>/harbor. */
export function readRecords(out) {
  const root = join(out, 'harbor')
  if (!existsSync(root)) return []
  const records = []
  for (const arm of readdirSync(root).sort()) {
    const dir = join(root, arm)
    if (!statSync(dir).isDirectory()) continue
    for (const name of readdirSync(dir).sort()) if (name.endsWith('.json')) records.push(JSON.parse(readFileSync(join(dir, name), 'utf8')))
  }
  return records
}

const pct = (x) => `${Math.round(100 * x)}%`
const points = (x) => `${x > 0 ? '+' : ''}${(100 * x).toFixed(1)}`
const asChange = (ratio) => `${ratio < 1 ? '-' : '+'}${pct(Math.abs(ratio - 1))}`
const interval = (x) => (x ? `${asChange(x.ratio)} (${asChange(x.low)} to ${asChange(x.high)})` : 'n/a')
const chance = (t) => (t.chance === null ? 'n/a' : t.chance < 0.001 ? 'under 0.1%' : `${(100 * t.chance).toFixed(1)}%`)
const money = (x) => `$${x.toFixed(2)}`
const table = (head, rows) => [`| ${head.join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...rows.map((row) => `| ${row.join(' | ')} |`)].join('\n')

/**
 * The report: each arm against the baseline, overall and per task set.
 *
 * Runs are paired by task and run number (an arm's run 2 of a task with the baseline's run 2), and
 * every interval resamples tasks first and then the runs inside each task, so a task counts once
 * however many runs it has. Options (pre-registration, changes of 22 Nov 2026):
 * - stages: the stages whose records count, for example ["main", "quality"]; `stage` is one stage.
 * - unranked: arms reported in a table of their own, without a rank or a test against the others,
 *   for example a tool that ran with one of its features turned off.
 * - margin: the quality margin in points (0.03 for 3 points); an arm keeps quality when the lower end
 *   of the interval of its solved difference lies above minus the margin.
 * - exclude: task names that count in no number (the tasks Widal.Code was tuned on).
 * A task of a stage with a trial whose verifier could not reach GitHub (`verifierBlocked`) is left out
 * of every solved number of that stage, in every arm; its cost and time still count (correction of
 * 24 Nov 2026).
 * The chance of the cost test is corrected with Holm's method over the ranked arms.
 */
export function report(records, { baseline = 'baseline', stage, stages, unranked = [], margin = null, exclude = [] } = {}) {
  const want = stages ?? (stage ? [stage] : null)
  const skip = new Set(exclude)
  const usable = records.filter((r) => !r.harnessError && (!want || want.includes(r.stage)) && !skip.has(r.task))
  const unscored = new Set(usable.filter((r) => r.verifierBlocked).map((r) => `${r.stage}\u0000${r.task}`))
  const scored = (r) => !unscored.has(`${r.stage}\u0000${r.task}`)
  const key = (r) => `${r.task}\u0000${r.rep}`
  const base = new Map(usable.filter((r) => r.arm === baseline).map((r) => [key(r), r]))
  const arms = [...new Set(usable.map((r) => r.arm))].sort((a, b) => (a === baseline ? -1 : b === baseline ? 1 : a.localeCompare(b)))
  const sets = [...new Set(usable.map((r) => r.taskSet ?? 'unknown'))].sort()
  const grouped = (pairs, pick) => {
    const byTask = new Map()
    for (const p of pairs) byTask.set(p.r.task, [...(byTask.get(p.r.task) ?? []), pick(p)])
    return [...byTask.values()]
  }
  const rowOf = (arm, filter = () => true) => {
    const mine = usable.filter((r) => r.arm === arm && filter(r))
    const pairs = mine.map((r) => ({ r, b: base.get(key(r)) })).filter((p) => p.b && filter(p.b))
    const priced = pairs.filter((p) => p.r.cost !== null && p.b.cost !== null)
    const timed = pairs.filter((p) => p.r.seconds !== null && p.b.seconds !== null)
    const judged = mine.filter(scored)
    const judgedPairs = pairs.filter((p) => scored(p.r) && scored(p.b))
    const solved = judged.filter((r) => r.closed).length
    const cost = mine.reduce((n, r) => n + (r.cost ?? 0), 0)
    const other = arm !== baseline
    return {
      arm,
      tasks: new Set(mine.map((r) => r.task)).size,
      runs: mine.length,
      solved,
      scoredRuns: judged.length,
      solvedShare: closedShare(solved, judged.length),
      cost,
      costPerSolved: solved ? cost / solved : null,
      paired: pairs.length,
      costRatio: other ? clusteredRatio(grouped(priced, (p) => ({ a: p.r.cost, b: p.b.cost }))) : null,
      costSign: other ? taskSignTest(grouped(priced, (p) => ({ a: p.r.cost, b: p.b.cost }))) : null,
      timeRatio: other ? clusteredRatio(grouped(timed, (p) => ({ a: p.r.seconds, b: p.b.seconds }))) : null,
      solvedDiff: other ? clusteredSolvedDifference(grouped(judgedPairs, (p) => ({ a: p.r.closed, b: p.b.closed }))) : null,
      solvedBoth: judgedPairs.filter((p) => p.r.closed && p.b.closed).length,
      solvedOnlyArm: judgedPairs.filter((p) => p.r.closed && !p.b.closed).length,
      solvedOnlyBaseline: judgedPairs.filter((p) => !p.r.closed && p.b.closed).length,
    }
  }
  const withVerdicts = (rows) => {
    const ranked = rows.filter((x) => x.arm !== baseline && !unranked.includes(x.arm))
    const adjusted = holm(ranked.map((x) => x.costSign?.chance ?? null))
    ranked.forEach((x, i) => (x.costChanceHolm = adjusted[i]))
    for (const x of rows) {
      if (x.arm === baseline || !x.solvedDiff || margin === null) continue
      x.keepsQuality = x.solvedDiff.low > -margin
    }
    return rows
  }
  const all = withVerdicts(arms.map((arm) => rowOf(arm)))
  const overall = all.filter((x) => !unranked.includes(x.arm))
  const notRanked = all.filter((x) => unranked.includes(x.arm))
  const bySet = sets.map((set) => ({ set, rows: arms.filter((a) => !unranked.includes(a)).map((arm) => rowOf(arm, (r) => (r.taskSet ?? 'unknown') === set)) }))
  const failed = records.filter((r) => r.harnessError && (!want || want.includes(r.stage))).map((r) => ({ arm: r.arm, task: r.task, rep: r.rep, error: r.harnessError }))
  const baseRuns = usable.filter((r) => r.arm === baseline)
  const costNoise = repeatNoise(baseRuns)
  const noise = { ...repeatNoise(baseRuns.filter(scored)), costSpread: costNoise.costSpread, costTasks: costNoise.tasks }
  const unscoredTasks = [...unscored].map((k) => k.split('\u0000')[1]).sort()
  return { baseline, stages: want, margin, excluded: skip.size, unscored: unscoredTasks, arms: overall, unranked: notRanked, bySet, failed, noise }
}

/** The report as Markdown. */
export function markdown(result) {
  const lines = ['# Benchmark on public task sets', '']
  const head = ['arm', 'tasks', 'runs', 'solved (95% interval)', 'solved against the baseline, points (95% interval)', 'cost', 'cost per solved task', 'cost against the baseline (95% interval)', 'tasks cheaper', 'chance', 'chance, Holm', 'time against the baseline (95% interval)', 'solved only here / only by the baseline']
  if (result.margin !== null && result.margin !== undefined) head.push(`keeps quality (margin ${(100 * result.margin).toFixed(0)} points)`)
  const rows = (list) =>
    list.map((x) => {
      const row = [
        x.arm,
        String(x.tasks),
        String(x.runs),
        x.scoredRuns === 0 ? 'n/a' : `${x.solved} = ${pct(x.solvedShare.share)} (${pct(x.solvedShare.low)} to ${pct(x.solvedShare.high)})`,
        x.solvedDiff ? `${points(x.solvedDiff.difference)} (${points(x.solvedDiff.low)} to ${points(x.solvedDiff.high)})` : '',
        money(x.cost),
        x.costPerSolved === null ? 'n/a' : money(x.costPerSolved),
        x.costRatio ? interval(x.costRatio) : '',
        x.costSign ? `${x.costSign.less} of ${x.costSign.n}` : '',
        x.costSign ? chance(x.costSign) : '',
        x.costChanceHolm === undefined || x.costChanceHolm === null ? '' : chance({ chance: x.costChanceHolm }),
        x.timeRatio ? interval(x.timeRatio) : '',
        x.arm === result.baseline ? '' : `${x.solvedOnlyArm} / ${x.solvedOnlyBaseline}`,
      ]
      if (result.margin !== null && result.margin !== undefined) row.push(x.keepsQuality === undefined ? '' : x.keepsQuality ? 'yes' : 'not shown')
      return row
    })
  lines.push(`Each arm is set against "${result.baseline}" on the runs that both made, paired by task and run number. The intervals resample the tasks, then the runs inside each task. The chance is a sign test on each task's mean cost; "chance, Holm" corrects it for the number of ranked arms.${result.stages ? ` Stages: ${result.stages.join(', ')}.` : ''}${result.excluded ? ` ${result.excluded} tasks are left out because a setup was tuned on them.` : ''}${result.unscored?.length ? ` ${result.unscored.length} tasks count in cost and time but in no solved number, because their tests could not reach GitHub (listed at the end).` : ''}`, '')
  lines.push(table(head, rows(result.arms)), '')
  if (result.unranked?.length) {
    lines.push('## Reported, not ranked', '', 'These arms ran under a condition that makes a fair rank impossible, so they get no Holm chance and no place in the ranking.', '')
    lines.push(table(head, rows(result.unranked)), '')
  }
  if (result.noise?.tasks) {
    const n = result.noise
    lines.push('## Noise between two runs of the baseline', '')
    const costTasks = n.costTasks !== undefined && n.costTasks !== n.tasks ? `. On ${n.costTasks} tasks with both runs, the` : ', and the'
    lines.push(`On ${n.tasks} tasks run twice by the baseline, ${n.discordance === null ? 'n/a' : pct(n.discordance)} were solved in one run only${costTasks} log cost ratio between the two runs has a standard deviation of ${n.costSpread === null ? 'n/a' : n.costSpread.toFixed(2)}.`, '')
  }
  for (const s of result.bySet) {
    lines.push(`## ${s.set}`, '')
    lines.push(table(head, rows(s.rows)), '')
  }
  if (result.unscored?.length) {
    lines.push('## Tasks whose tests could not reach GitHub', '', 'The setups\' block of GitHub was still in place when these tasks\' tests ran, and the tests download a tool from GitHub, so they failed whatever the agent did. They count in cost and time, in no solved number, in every arm.', '')
    lines.push(result.unscored.map((t) => `- ${t}`).join('\n'), '')
  }
  if (result.failed.length) {
    lines.push('## Trials that ended on an error of the harness', '', 'They count in no number above.', '')
    lines.push(table(['arm', 'task', 'rep', 'error'], result.failed.map((f) => [f.arm, f.task, String(f.rep), f.error])), '')
  }
  return lines.join('\n')
}

function flags(argv) {
  const f = {}
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue
    const name = argv[i].slice(2)
    f[name] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true
  }
  return f
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const [command, ...rest] = process.argv.slice(2)
  const f = flags(rest)
  if (command === 'import' && typeof f.jobs === 'string' && typeof f.out === 'string') {
    const records = importJobs(f.jobs, f.out, { arm: typeof f.arm === 'string' ? f.arm : undefined, rep: Number(f.rep ?? 1) })
    console.log(`${records.length} trials read, ${records.filter((r) => r.harnessError).length} of them ended on an error of the harness.`)
  } else if (command === 'mark-verifier' && typeof f.jobs === 'string' && typeof f.out === 'string') {
    const { seen, marked } = markVerifier(f.jobs, f.out)
    console.log(`${seen} records found for the trials, ${marked} of them with a verifier that could not reach GitHub.`)
  } else if (command === 'mark-usage-limit' && typeof f.jobs === 'string' && typeof f.out === 'string') {
    const dry = f['dry-run'] === true
    const { seen, refused, changed } = markUsageLimit(f.jobs, f.out, { write: !dry })
    console.log(`${seen} records found for the trials, ${refused} of them of a trial that the model account refused, ${changed} of those ${dry ? 'would be changed (nothing was written)' : 'changed'}.`)
  } else if (command === 'mark-cost' && typeof f.jobs === 'string' && typeof f.out === 'string') {
    const dry = f['dry-run'] === true
    const c = markCost(f.jobs, f.out, { write: !dry })
    console.log(`${c.seen} records found for the trials: ${c.several} of a session with several result lines, ${c.estimated} of a session with none (cost estimated), ${c.noOutput} without a session output. ${c.changed} ${dry ? 'would be changed (nothing was written)' : 'changed'}. Cost of the found records: $${c.before.toFixed(2)} before, $${c.after.toFixed(2)} after.`)
  } else if (command === 'report' && typeof f.out === 'string') {
    const list = (x) => (typeof x === 'string' ? x.split(',').filter(Boolean) : undefined)
    const exclude = typeof f.exclude === 'string' ? JSON.parse(readFileSync(f.exclude, 'utf8')).tasks.map((t) => t.task ?? t) : []
    const result = report(readRecords(f.out), {
      baseline: typeof f.baseline === 'string' ? f.baseline : 'baseline',
      stage: typeof f.stage === 'string' ? f.stage : undefined,
      stages: list(f.stages),
      unranked: list(f.unranked) ?? [],
      margin: typeof f.margin === 'string' ? Number(f.margin) : null,
      exclude,
    })
    writeFileSync(join(f.out, 'harbor-results.json'), `${JSON.stringify(result, null, 2)}\n`)
    console.log(markdown(result))
  } else {
    console.error('usage:\n  node bench/harbor.mjs import --jobs <folder> --out <folder> [--arm <id>] [--rep 1]\n  node bench/harbor.mjs report --out <folder> [--baseline baseline] [--stage <name> | --stages a,b] [--unranked a,b] [--margin 0.03] [--exclude <stage file>]\n  node bench/harbor.mjs mark-verifier --jobs <folder> --out <folder>\n  node bench/harbor.mjs mark-usage-limit --jobs <folder> --out <folder> [--dry-run]\n  node bench/harbor.mjs mark-cost --jobs <folder> --out <folder> [--dry-run]')
    process.exit(1)
  }
}
