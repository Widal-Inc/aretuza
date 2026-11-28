// The analysis of the stage "haiku-tools" (bench/PREREGISTRATION.md, change 8), written and committed
// before the stage has a result. It prints every number the registered plan names, in the plan's order,
// as Markdown.
//
//   node bench/harbor/v1-haiku-tools/analyze.mjs --records <the stage's "out" folder> --jobs <the stage's "jobs" folder> [--json <file>]
//     [--more-records <folder> --more-stage <name> --more-base <setup> --more-arm <setup>]
//
// Each setup runs every task three times. The records are harbor/<setup>/<task>-r<run>.json in the
// "out" folder (bench/harbor.mjs writes them). A run with the tools left out is paired with the run of
// the default settings that has the same run number, on the tasks and runs that both have without an
// error of the harness. The runs of one task share the task, so every interval resamples the tasks and
// then the runs inside each task (clusteredRatio and clusteredSolvedDifference in bench/stats.mjs), as
// the plan of 22 Nov 2026 says for several runs per task.
//
// The jobs folder holds Harbor's trial folders, <jobs>/<stage>/<setup id>/block-<n>/<job>/<trial>, with
// Claude Code's own output of each trial (agent/claude-code.txt, one JSON object per line). From it the
// analysis reads the tools that the session was offered (its first line lists them), the tools that the
// model called, the prompt tokens of the first request and the number of requests.
//
// --more-records adds the records of an earlier stage as one more run of their tasks, for the pooled
// number that the plan names as reported only (the stage "lean" ran both setups once on Haiku 5.5).
// For a dry run on the records of another stage, name the stage and its two setups:
//   --stage lean-haiku --base lean-h-base --arm lean-h-tools7
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { clusteredRatio, clusteredSolvedDifference, taskSignTest, typicalRatio } from '../../stats.mjs'

export const STAGE = 'haiku-tools'
export const BASE = 'ht-base'
export const ARM = 'ht-tools7'
/** The seven tools that the setup leaves out, as Widal.Code 0.3.2 does by default. */
export const LEFT_OUT = ['Task', 'Workflow', 'ScheduleWakeup', 'ReportFindings', 'ListAgents', 'SendMessage', 'WebSearch']
/** The margin of the plan for the share solved, in points. */
export const MARGIN = 3

const sum = (list) => list.reduce((n, x) => n + x, 0)
const mean = (list) => sum(list) / list.length
const median = (list) => {
  const s = [...list].sort((a, b) => a - b)
  return s.length ? (s[Math.floor((s.length - 1) / 2)] + s[Math.ceil((s.length - 1) / 2)]) / 2 : null
}
const pct = (ratio) => `${ratio < 1 ? '-' : '+'}${Math.abs((ratio - 1) * 100).toFixed(1)}%`
const interval = (x) => (x ? `${pct(x.ratio)} (${pct(x.low)} to ${pct(x.high)})` : 'n/a')
const points = (x) => (x ? `${(x.difference * 100).toFixed(1)} (${(x.low * 100).toFixed(1)} to ${(x.high * 100).toFixed(1)})` : 'n/a')
const money = (n) => `$${n.toFixed(2)}`
const count = (o) => (Object.keys(o).length ? Object.entries(o).sort().map(([k, v]) => `${k} ${v}`).join(', ') : '0')
const solved = (r) => r.reward === 1
const yes = (x) => (x === null ? 'not checked' : x ? 'yes' : 'no')

/**
 * The records of one setup, by task and by run number. A record that ended on an error of the harness,
 * or that has no cost, counts in no number and is listed by the kind of its error.
 */
export function loadSetup(records, setup, stage = STAGE) {
  const dir = join(records, 'harbor', setup)
  const byTask = new Map()
  const errors = {}
  let all = 0
  for (const file of existsSync(dir) ? readdirSync(dir).sort() : []) {
    if (!file.endsWith('.json')) continue
    const r = JSON.parse(readFileSync(join(dir, file), 'utf8'))
    if (r.stage !== stage) continue
    all++
    if (r.harnessError) {
      errors[r.harnessError] = (errors[r.harnessError] ?? 0) + 1
      continue
    }
    if (!(r.cost > 0)) {
      errors['no cost'] = (errors['no cost'] ?? 0) + 1
      continue
    }
    const runs = byTask.get(r.task) ?? new Map()
    const run = String(r.rep ?? 1)
    if (runs.has(run)) throw new Error(`Two records of run ${run} of ${r.task} in ${setup}.`)
    runs.set(run, r)
    byTask.set(r.task, runs)
  }
  return { setup, byTask, errors, all }
}

/** A setup with the records of another stage added, as more runs of their tasks: run "<name>-<run>". */
export function withMore(s, more, name) {
  const byTask = new Map([...s.byTask].map(([task, runs]) => [task, new Map(runs)]))
  for (const [task, runs] of more.byTask) {
    const into = byTask.get(task) ?? new Map()
    for (const [run, r] of runs) into.set(`${name}-${run}`, r)
    byTask.set(task, into)
  }
  return { ...s, byTask }
}

/** The tasks that both setups ran, each with the runs that both have. A run is paired by its run number. */
export function paired(a, b, { only = null, run = null } = {}) {
  const out = []
  for (const task of [...a.byTask.keys()].sort()) {
    const ra = a.byTask.get(task)
    const rb = b.byTask.get(task)
    if (!rb) continue
    const runs = [...ra.keys()]
      .filter((n) => rb.has(n) && (run === null || n === run))
      .sort()
      .map((n) => ({ run: n, a: ra.get(n), b: rb.get(n) }))
    if (runs.length && (!only || only(runs[0].a))) out.push({ task, runs })
  }
  return out
}

/** The trial folders of one setup id, by the name of the trial. */
function trialFolders(jobs, setup, stage) {
  const found = new Map()
  const root = join(jobs, stage, setup)
  const folders = (dir) => (existsSync(dir) ? readdirSync(dir).map((name) => join(dir, name)).filter((p) => statSync(p).isDirectory()) : [])
  for (const block of folders(root)) for (const job of folders(block)) for (const trial of folders(job)) found.set(trial.split('/').pop(), trial)
  return found
}

/**
 * What happened inside one trial, from Claude Code's own output (one JSON object per line): the tools
 * the session was offered (the first line, "init", lists them), the calls of each tool, the prompt
 * tokens of the first request and the number of requests of the main session. null without the file.
 */
export function sessionOf(trial) {
  const output = join(trial, 'agent', 'claude-code.txt')
  if (!existsSync(output)) return null
  let tools = null
  let first = null
  const requests = new Set()
  const calls = {}
  for (const line of readFileSync(output, 'utf8').split('\n')) {
    if (!line.startsWith('{')) continue
    let o
    try {
      o = JSON.parse(line)
    } catch {
      continue
    }
    if (o.type === 'system' && o.subtype === 'init' && tools === null && Array.isArray(o.tools)) tools = o.tools
    if (o.type !== 'assistant') continue
    for (const c of Array.isArray(o.message?.content) ? o.message.content : []) if (c?.type === 'tool_use') calls[c.name] = (calls[c.name] ?? 0) + 1
    if (o.parent_tool_use_id) continue
    const id = o.message?.id
    if (!id || requests.has(id)) continue
    requests.add(id)
    const u = o.message.usage ?? {}
    first ??= (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0)
  }
  return { tools, first, requests: requests.size, calls }
}

/**
 * Two setups on the tasks and runs both have: every measure of the plan. `only` keeps the tasks of one
 * task set, `run` keeps one run number.
 */
export function compare(a, b, { session = () => null, only = null, run = null } = {}) {
  const tasks = paired(a, b, { only, run })
  const all = tasks.flatMap((t) => t.runs)
  const groups = (f) => tasks.map((t) => t.runs.map((p) => ({ a: f(p.a), b: f(p.b) })))
  const cost = groups((r) => r.cost)
  const some = tasks.length > 0
  const solvedRuns = (t, side) => t.runs.filter((p) => solved(p[side])).length
  const out = {
    setup: a.setup,
    against: b.setup,
    tasks: tasks.length,
    runs: all.length,
    tasksByRuns: {},
    costA: sum(all.map((p) => p.a.cost)),
    costB: sum(all.map((p) => p.b.cost)),
    totals: some ? clusteredRatio(cost) : null,
    typical: some ? typicalRatio(cost.map((g) => ({ a: mean(g.map((p) => p.a)), b: mean(g.map((p) => p.b)) }))) : null,
    sign: taskSignTest(cost),
    solvedA: all.filter((p) => solved(p.a)).length,
    solvedB: all.filter((p) => solved(p.b)).length,
    solved: some ? clusteredSolvedDifference(groups(solved)) : null,
    onlyA: all.filter((p) => solved(p.a) && !solved(p.b)).length,
    onlyB: all.filter((p) => !solved(p.a) && solved(p.b)).length,
    moreA: tasks.filter((t) => solvedRuns(t, 'a') > solvedRuns(t, 'b')).map((t) => t.task),
    moreB: tasks.filter((t) => solvedRuns(t, 'a') < solvedRuns(t, 'b')).map((t) => t.task),
    input: some ? clusteredRatio(groups((r) => r.tokens?.input)) : null,
    output: some ? clusteredRatio(groups((r) => r.tokens?.output)) : null,
    seconds: some ? clusteredRatio(groups((r) => r.seconds)) : null,
    endedA: {},
    endedB: {},
  }
  for (const t of tasks) out.tasksByRuns[t.runs.length] = (out.tasksByRuns[t.runs.length] ?? 0) + 1
  out.perSolvedA = out.solvedA ? out.costA / out.solvedA : null
  out.perSolvedB = out.solvedB ? out.costB / out.solvedB : null
  for (const p of all) {
    if (p.a.error) out.endedA[p.a.error] = (out.endedA[p.a.error] ?? 0) + 1
    if (p.b.error) out.endedB[p.b.error] = (out.endedB[p.b.error] ?? 0) + 1
  }
  const have = all.map((p) => ({ a: session(p.a), b: session(p.b) })).filter((x) => x.a?.requests && x.b?.requests)
  if (have.length) {
    out.first = { sessions: have.length, a: median(have.map((x) => x.a.first)), b: median(have.map((x) => x.b.first)), smaller: median(have.map((x) => x.b.first - x.a.first)) }
    out.requests = { a: mean(have.map((x) => x.a.requests)), b: mean(have.map((x) => x.b.requests)) }
  }
  return out
}

function table(c) {
  const chance = c.sign.chance === null ? 'n/a' : c.sign.chance < 0.0001 ? 'below 0.0001' : c.sign.chance.toFixed(4)
  const rows = [
    '| Measure | Result |',
    '| --- | --- |',
    `| Tasks both ran, and pairs of runs | ${c.tasks} tasks, ${c.runs} pairs of runs (tasks by their number of pairs: ${count(c.tasksByRuns)}) |`,
    `| Cost of these runs | ${money(c.costA)} against ${money(c.costB)} |`,
    `| Cost, ratio of the totals (95% interval) | ${interval(c.totals)} |`,
    `| Cost of a typical task, geometric mean of the per-task ratios of the mean cost (95% interval) | ${interval(c.typical)} |`,
    `| Tasks that cost less in the mean of their runs | ${c.sign.less} of ${c.sign.n} (sign test, chance ${chance}) |`,
    `| Runs solved | ${c.solvedA} of ${c.runs} against ${c.solvedB} of ${c.runs} |`,
    `| Solved, difference in points (95% interval) | ${points(c.solved)} |`,
    `| Pairs of runs that one side solved only | ${c.onlyA} by ${c.setup}, ${c.onlyB} by ${c.against} |`,
    `| Tasks that one side solved in more runs | ${c.moreA.length} by ${c.setup}, ${c.moreB.length} by ${c.against} |`,
    `| Cost per solved run | ${c.perSolvedA === null ? 'n/a' : money(c.perSolvedA)} against ${c.perSolvedB === null ? 'n/a' : money(c.perSolvedB)} |`,
    `| Input tokens, ratio of the totals (95% interval) | ${interval(c.input)} |`,
    `| Output tokens, ratio of the totals (95% interval) | ${interval(c.output)} |`,
    `| Session time, ratio of the totals (95% interval) | ${interval(c.seconds)} |`,
    `| Sessions that ended on a limit or an error of the agent | ${count(c.endedA)} against ${count(c.endedB)} |`,
  ]
  if (c.first) {
    rows.push(`| Prompt tokens of the first request, median | ${Math.round(c.first.a)} against ${Math.round(c.first.b)}; smaller by ${Math.round(c.first.smaller)} in the median pair (${c.first.sessions} pairs of sessions) |`)
    rows.push(`| Requests per session, mean | ${c.requests.a.toFixed(1)} against ${c.requests.b.toFixed(1)} |`)
  }
  return rows.join('\n')
}

/**
 * The whole analysis: the Markdown text and the numbers behind it.
 * @param {{records: string, jobs?: string | null, stage?: string, base?: string, arm?: string, more?: {records: string, stage: string, base: string, arm: string} | null}} options
 *   The stage's "out" folder and its "jobs" folder. `stage`, `base` and `arm` are for a dry run on another
 *   stage. `more` names an earlier stage whose runs are added for the pooled number.
 */
export function analysis({ records, jobs = null, stage = STAGE, base = BASE, arm = ARM, more = null }) {
  const S = { [base]: loadSetup(records, base, stage), [arm]: loadSetup(records, arm, stage) }
  const folders = new Map()
  const sessions = new Map()
  const session = (r) => {
    if (!jobs || r.stage !== stage) return null
    const id = r.setup ?? r.arm
    const key = `${id} ${r.trial}`
    if (!sessions.has(key)) {
      if (!folders.has(id)) folders.set(id, trialFolders(jobs, id, stage))
      const folder = folders.get(id).get(r.trial)
      sessions.set(key, folder ? sessionOf(folder) : null)
    }
    return sessions.get(key)
  }
  const out = []
  const data = { setups: {} }

  // 0. What ran.
  out.push('## What ran', '', '| Setup | Records | Errors of the harness | Run | Counted | Cost of the counted | Solved |', '| --- | --- | --- | --- | --- | --- | --- |')
  for (const s of Object.values(S)) {
    const list = [...s.byTask.values()].flatMap((runs) => [...runs].map(([run, r]) => ({ run, r })))
    const runs = [...new Set(list.map((x) => x.run))].sort()
    data.setups[s.setup] = { records: s.all, errors: s.errors, counted: list.length, cost: sum(list.map((x) => x.r.cost)), solved: list.filter((x) => solved(x.r)).length, runs: {} }
    for (const run of runs) {
      const of = list.filter((x) => x.run === run).map((x) => x.r)
      data.setups[s.setup].runs[run] = { counted: of.length, cost: sum(of.map((r) => r.cost)), solved: of.filter(solved).length }
      out.push(`| ${s.setup} | ${s.all} | ${count(s.errors)} | ${run} | ${of.length} | ${money(sum(of.map((r) => r.cost)))} | ${of.filter(solved).length} of ${of.length} |`)
    }
    if (!runs.length) out.push(`| ${s.setup} | ${s.all} | ${count(s.errors)} | none | 0 | ${money(0)} | 0 of 0 |`)
  }
  out.push('')

  // 1. The control: which tools each session was offered, and which it called.
  out.push('## The control: the seven tools', '', '| Setup | Sessions read | Sessions that list their tools | Offered one of the seven tools | Offered all seven | Calls of the seven tools |', '| --- | --- | --- | --- | --- | --- |')
  for (const s of Object.values(S)) {
    const read = [...s.byTask.values()].flatMap((runs) => [...runs.values()]).map(session).filter(Boolean)
    const listed = read.filter((x) => x.tools)
    const calls = {}
    for (const x of read) for (const [name, n] of Object.entries(x.calls)) if (LEFT_OUT.includes(name)) calls[name] = (calls[name] ?? 0) + n
    const x = { sessionsRead: read.length, listTools: listed.length, offeredOne: listed.filter((y) => LEFT_OUT.some((t) => y.tools.includes(t))).length, offeredAll: listed.filter((y) => LEFT_OUT.every((t) => y.tools.includes(t))).length, calls }
    Object.assign(data.setups[s.setup], x)
    out.push(`| ${s.setup} | ${x.sessionsRead} | ${x.listTools} | ${x.offeredOne} | ${x.offeredAll} | ${count(calls)} |`)
  }
  const A = data.setups[arm]
  const B = data.setups[base]
  const toolsHeld = jobs ? A.listTools > 0 && A.offeredOne === 0 && Object.keys(A.calls).length === 0 && B.listTools > 0 && B.offeredAll === B.listTools : null
  out.push('', `Every session of \`${arm}\` was offered none of the seven tools and called none, and every session of \`${base}\` was offered all seven: ${jobs ? yes(toolsHeld) : 'not checked, no jobs folder was given'}.`, '')

  // 2 to 4. The primary measure, the named secondary measure and the check.
  const primary = compare(S[arm], S[base], { session })
  const models = [...new Set(Object.values(S).flatMap((s) => [...s.byTask.values()].flatMap((runs) => [...runs.values()].map((r) => r.model))))].sort()
  out.push(`## Primary: ${arm} against ${base} (${models.join(', ') || 'no records'})`, '', table(primary), '')
  const proven = Boolean(primary.totals && primary.totals.high < 1)
  const costsMore = Boolean(primary.totals && primary.totals.low > 1)
  out.push(`Primary measure (ratio of the totals): ${proven ? 'the upper end of the interval is below 1, so the saving counts as proven' : costsMore ? 'the lower end of the interval is above 1, so the setup costs more' : 'the interval includes no change, so the saving is not shown'}.`, '')
  const lower = Boolean(primary.solved && primary.solved.high < 0)
  const within = Boolean(primary.solved && primary.solved.low * 100 > -MARGIN)
  const margin = primary.solved ? Math.max(Math.abs(primary.solved.difference - primary.solved.low), Math.abs(primary.solved.high - primary.solved.difference)) * 100 : null
  out.push(`The check (share solved, \`${arm}\` minus \`${base}\`): ${points(primary.solved)} points. The margin the tasks reached is ${margin === null ? 'n/a' : margin.toFixed(1)} points to each side, against the plan's ${MARGIN} points. The lower end of the interval is above -${MARGIN} points: ${yes(within)}. The share solved is lower with an interval that excludes no change: ${yes(lower)}.`, '')
  if (primary.moreA.length || primary.moreB.length) out.push(`Solved in more runs by \`${arm}\`: ${primary.moreA.join(', ') || 'none'}.`, '', `Solved in more runs by \`${base}\`: ${primary.moreB.join(', ') || 'none'}.`, '')

  // 5. Per run number.
  out.push('## Per run number (reported, not used for the decision)', '', '| Run | Tasks | Cost, ratio of the totals (95% interval) | Typical task (95% interval) | Solved | Solved, difference in points (95% interval) |', '| --- | --- | --- | --- | --- | --- |')
  data.runs = []
  for (const run of [...new Set(Object.values(data.setups).flatMap((x) => Object.keys(x.runs)))].sort()) {
    const c = compare(S[arm], S[base], { run })
    if (!c.tasks) continue
    data.runs.push({ run, tasks: c.tasks, totals: c.totals, typical: c.typical, solvedA: c.solvedA, solvedB: c.solvedB, solved: c.solved })
    out.push(`| ${run} | ${c.tasks} | ${interval(c.totals)} | ${interval(c.typical)} | ${c.solvedA} against ${c.solvedB} | ${points(c.solved)} |`)
  }
  out.push('')

  // 6. Per task set.
  out.push('## Per task set (reported, not used for the decision)', '', '| Task set | Tasks | Pairs of runs | Cost, ratio of the totals (95% interval) | Typical task (95% interval) | Runs solved |', '| --- | --- | --- | --- | --- | --- |')
  data.sets = []
  const setOf = (r) => String(r.taskSet ?? '').split('/').pop()
  for (const set of [...new Set([...S[base].byTask.values()].map((runs) => setOf([...runs.values()][0])))].sort()) {
    const c = compare(S[arm], S[base], { only: (r) => setOf(r) === set })
    if (!c.tasks) continue
    data.sets.push({ set, tasks: c.tasks, runs: c.runs, totals: c.totals, typical: c.typical, solvedA: c.solvedA, solvedB: c.solvedB })
    out.push(`| ${set} | ${c.tasks} | ${c.runs} | ${interval(c.totals)} | ${interval(c.typical)} | ${c.solvedA} against ${c.solvedB} |`)
  }
  out.push('')

  // 7. With the runs of an earlier stage (reported only).
  if (more) {
    const pooled = compare(withMore(S[arm], loadSetup(more.records, more.arm, more.stage), more.stage), withMore(S[base], loadSetup(more.records, more.base, more.stage), more.stage))
    data.pooled = { stage: more.stage, ...pooled }
    out.push(`## With the runs of the stage "${more.stage}" as one more run of their tasks (reported, not used for the decision)`, '', table(pooled), '')
  }

  // 8. The decision rule, as registered.
  const rule = { savingProven: proven, costsMore, solvedLower: lower, solvedWithinMargin: within, toolsHeld }
  rule.mayStateTheSaving = rule.savingProven && !rule.solvedLower && rule.toolsHeld === true
  rule.mayStateTheSameShareSolved = rule.solvedWithinMargin && !rule.solvedLower && rule.toolsHeld === true
  rule.defaultIsTakenBack = rule.costsMore || rule.solvedLower
  out.push('## The decision rule', '', '| Condition | Holds |', '| --- | --- |')
  out.push(`| The saving is proven (the primary measure) | ${yes(rule.savingProven)} |`)
  out.push(`| The setup costs more, with an interval that excludes no change | ${yes(rule.costsMore)} |`)
  out.push(`| The share solved is lower with an interval that excludes no change | ${yes(rule.solvedLower)} |`)
  out.push(`| The lower end of the interval of the share solved is above -${MARGIN} points | ${yes(rule.solvedWithinMargin)} |`)
  out.push(`| The tools were left out in every session of \`${arm}\` and offered in every session of \`${base}\` | ${yes(rule.toolsHeld)} |`)
  out.push('', `The saving on this model may be stated as measured: ${yes(rule.mayStateTheSaving)}. The share solved may be stated as the same within ${MARGIN} points: ${yes(rule.mayStateTheSameShareSolved)}. The default is taken back: ${yes(rule.defaultIsTakenBack)}. Nothing is published and no default changes before the report has been read.`, '')

  return { text: out.join('\n'), data: { stage, models, ...data, primary, rule } }
}

function main() {
  const arg = (name) => {
    const i = process.argv.indexOf(`--${name}`)
    return i > 0 ? process.argv[i + 1] : null
  }
  if (!arg('records')) {
    console.error('usage: node bench/harbor/v1-haiku-tools/analyze.mjs --records <out folder> --jobs <jobs folder> [--json <file>] [--stage <name> --base <setup> --arm <setup>] [--more-records <folder> --more-stage <name> --more-base <setup> --more-arm <setup>]')
    process.exit(1)
  }
  const base = arg('base') ?? BASE
  const arm = arg('arm') ?? ARM
  const more = arg('more-records') ? { records: arg('more-records'), stage: arg('more-stage') ?? 'lean-haiku', base: arg('more-base') ?? 'lean-h-base', arm: arg('more-arm') ?? 'lean-h-tools7' } : null
  const { text, data } = analysis({ records: arg('records'), jobs: arg('jobs'), stage: arg('stage') ?? STAGE, base, arm, more })
  if (!data.primary.tasks) {
    console.error(`No task of the stage "${data.stage}" was run by both setups (${arm}: ${data.setups[arm].counted} counted records, ${base}: ${data.setups[base].counted}). Check --records, and --stage, --base and --arm for a dry run.`)
    process.exit(1)
  }
  console.log(text)
  if (arg('json')) writeFileSync(arg('json'), `${JSON.stringify(data, null, 1)}\n`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
