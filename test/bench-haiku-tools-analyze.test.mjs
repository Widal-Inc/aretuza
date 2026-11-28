// The analysis of the stage "haiku-tools" (bench/harbor/v1-haiku-tools/analyze.mjs) and its registered files.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { analysis, ARM, BASE, compare, LEFT_OUT, loadSetup, paired, sessionOf, STAGE, withMore } from '../bench/harbor/v1-haiku-tools/analyze.mjs'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const SCRIPT = join(ROOT, 'bench', 'harbor', 'v1-haiku-tools', 'analyze.mjs')
const folder = () => mkdtempSync(join(tmpdir(), 'haiku-tools-'))
const idOf = (arm, run) => (run === 1 ? arm : `${arm}-${run}`)

/** Writes one record as bench/harbor.mjs does: harbor/<arm>/<task>-r<run>.json. */
function record(out, arm, task, run, cost, reward, more = {}) {
  const dir = join(out, 'harbor', arm)
  mkdirSync(dir, { recursive: true })
  const r = { v: 1, source: 'harbor', taskSet: 'sets/one', task, arm, rep: run, trial: `${task}-${idOf(arm, run)}`, model: 'claude-haiku-5-5', reward, cost, tokens: { input: Math.round(cost * 100000), output: 100 }, seconds: 30, error: null, harnessError: null, stage: STAGE, setup: idOf(arm, run), ...more }
  writeFileSync(join(dir, `${task}-r${run}.json`), JSON.stringify(r))
  return r
}

/** Writes Claude Code's output of one trial: the first line with the tools, then one request with one tool call. */
function session(jobs, r, tools, call = 'Bash', stage = STAGE) {
  const dir = join(jobs, stage, r.setup, 'block-1', 'job', r.trial, 'agent')
  mkdirSync(dir, { recursive: true })
  const lines = [
    { type: 'system', subtype: 'init', tools },
    { type: 'assistant', message: { id: 'm1', usage: { input_tokens: 100, cache_creation_input_tokens: 200, cache_read_input_tokens: tools.length * 1000 }, content: [{ type: 'tool_use', name: call, id: 't1' }] } },
    { type: 'assistant', message: { id: 'm1', usage: { input_tokens: 100 }, content: [{ type: 'text', text: 'x' }] } },
    { type: 'assistant', message: { id: 'm2', usage: { input_tokens: 5 }, content: [{ type: 'text', text: 'done' }] } },
  ]
  writeFileSync(join(dir, 'claude-code.txt'), `not json\n${lines.map((l) => JSON.stringify(l)).join('\n')}\n`)
}

const OTHER = ['Bash', 'Read', 'Edit']
/** A stage of `tasks` tasks and three runs: the arm costs `ratio` times the baseline, and solves as `solves` says. */
function stage({ tasks = 12, ratio = 0.8, solves = () => 1, tools = OTHER, call = 'Bash' } = {}) {
  const out = folder()
  const jobs = folder()
  for (let t = 0; t < tasks; t++) {
    for (const run of [1, 2, 3]) {
      const cost = 0.02 + 0.002 * t + 0.001 * run
      session(jobs, record(out, BASE, `task-${t}`, run, cost, 1), [...OTHER, ...LEFT_OUT])
      session(jobs, record(out, ARM, `task-${t}`, run, cost * ratio, solves(t, run)), tools, call)
    }
  }
  return { out, jobs }
}

test('a record counts once per task and run, and never with an error of the harness or without a cost', () => {
  const out = folder()
  record(out, BASE, 'a', 1, 0.1, 1)
  record(out, BASE, 'a', 2, 0.2, 0)
  record(out, BASE, 'b', 1, 0.1, 1, { harnessError: 'RuntimeError' })
  record(out, BASE, 'c', 1, 0, 1)
  record(out, BASE, 'd', 1, 0.1, 1, { stage: 'another' })
  const s = loadSetup(out, BASE)
  assert.equal(s.all, 4)
  assert.deepEqual([...s.byTask.keys()], ['a'])
  assert.deepEqual([...s.byTask.get('a').keys()], ['1', '2'])
  assert.deepEqual(s.errors, { RuntimeError: 1, 'no cost': 1 })
})

test('a run is paired with the run of the other setup that has the same run number', () => {
  const out = folder()
  for (const run of [1, 2, 3]) record(out, BASE, 'a', run, 0.1, 1)
  record(out, ARM, 'a', 1, 0.05, 1)
  record(out, ARM, 'a', 3, 0.05, 0)
  record(out, ARM, 'only-arm', 1, 0.05, 1)
  const pairs = paired(loadSetup(out, ARM), loadSetup(out, BASE))
  assert.deepEqual(pairs.map((p) => [p.task, p.runs.map((r) => r.run)]), [['a', ['1', '3']]])
  assert.deepEqual(paired(loadSetup(out, ARM), loadSetup(out, BASE), { run: '3' })[0].runs.map((r) => r.run), ['3'])
})

test('a session: the tools it was offered, the calls, the first prompt and the requests of the main session', () => {
  const out = folder()
  const jobs = folder()
  const r = record(out, ARM, 'a', 2, 0.1, 1)
  session(jobs, r, ['Bash', 'Read'], 'Read')
  const s = sessionOf(join(jobs, STAGE, 'ht-tools7-2', 'block-1', 'job', r.trial))
  assert.deepEqual(s, { tools: ['Bash', 'Read'], first: 2300, requests: 2, calls: { Read: 1 } })
  assert.equal(sessionOf(join(jobs, 'no-such-trial')), null)
})

test('the pair is compared on the runs both have, with every measure of the plan', () => {
  const { out } = stage({ tasks: 4, ratio: 0.5, solves: (t, run) => (t === 0 && run === 1 ? 0 : 1) })
  const c = compare(loadSetup(out, ARM), loadSetup(out, BASE))
  assert.equal(c.tasks, 4)
  assert.equal(c.runs, 12)
  assert.deepEqual(c.tasksByRuns, { 3: 4 })
  assert.ok(Math.abs(c.totals.ratio - 0.5) < 1e-9)
  assert.ok(Math.abs(c.typical.ratio - 0.5) < 1e-9)
  assert.deepEqual([c.sign.less, c.sign.n], [4, 4])
  assert.deepEqual([c.solvedA, c.solvedB, c.onlyA, c.onlyB], [11, 12, 0, 1])
  assert.deepEqual([c.moreA, c.moreB], [[], ['task-0']])
  assert.ok(Math.abs(c.solved.difference + 1 / 12) < 1e-9)
})

test('the analysis: a proven saving with the tools left out and no loss may be stated, and the default stays', () => {
  const { out, jobs } = stage()
  const { text, data } = analysis({ records: out, jobs })
  assert.equal(data.primary.runs, 36)
  assert.ok(data.primary.totals.high < 1)
  assert.deepEqual(data.rule, { savingProven: true, costsMore: false, solvedLower: false, solvedWithinMargin: true, toolsHeld: true, mayStateTheSaving: true, mayStateTheSameShareSolved: true, defaultIsTakenBack: false })
  assert.equal(data.setups[ARM].offeredOne, 0)
  assert.equal(data.setups[BASE].offeredAll, 36)
  assert.equal(data.primary.first.smaller, 7000)
  assert.equal(data.runs.length, 3)
  assert.match(text, /The saving on this model may be stated as measured: yes\./)
  assert.match(text, /The default is taken back: no\./)
})

test('the analysis: a session of the setup that was offered one of the seven tools fails the control', () => {
  const { out, jobs } = stage({ tools: [...OTHER, 'WebSearch'] })
  const { data } = analysis({ records: out, jobs })
  assert.equal(data.rule.toolsHeld, false)
  assert.equal(data.rule.mayStateTheSaving, false)
  assert.equal(data.rule.mayStateTheSameShareSolved, false)
})

test('the analysis: a call of one of the seven tools by the setup fails the control', () => {
  const { out, jobs } = stage({ call: 'Task' })
  const { data } = analysis({ records: out, jobs })
  assert.deepEqual(data.setups[ARM].calls, { Task: 36 })
  assert.equal(data.rule.toolsHeld, false)
})

test('the analysis: without the jobs folder the control is not done, and nothing may be stated', () => {
  const { out } = stage()
  const { text, data } = analysis({ records: out })
  assert.equal(data.rule.toolsHeld, null)
  assert.equal(data.rule.mayStateTheSaving, false)
  assert.match(text, /not checked, no jobs folder was given/)
})

test('the analysis: a lower share solved with an interval that excludes no change takes the default back', () => {
  const { out, jobs } = stage({ solves: () => 0 })
  const { text, data } = analysis({ records: out, jobs })
  assert.equal(data.rule.solvedLower, true)
  assert.equal(data.rule.mayStateTheSaving, false)
  assert.equal(data.rule.defaultIsTakenBack, true)
  assert.match(text, /The default is taken back: yes\./)
})

test('the analysis: a setup that costs more with an interval that excludes no change takes the default back', () => {
  const { out, jobs } = stage({ ratio: 1.3 })
  const { data } = analysis({ records: out, jobs })
  assert.deepEqual([data.rule.savingProven, data.rule.costsMore, data.rule.defaultIsTakenBack], [false, true, true])
})

test('the runs of an earlier stage count as one more run of their tasks, in the pooled number only', () => {
  const { out, jobs } = stage({ tasks: 3 })
  const earlier = folder()
  record(earlier, 'old-base', 'task-0', 1, 0.1, 1, { stage: 'old', setup: 'old-base' })
  record(earlier, 'old-arm', 'task-0', 1, 0.05, 1, { stage: 'old', setup: 'old-arm' })
  const more = withMore(loadSetup(out, ARM), loadSetup(earlier, 'old-arm', 'old'), 'old')
  assert.deepEqual([...more.byTask.get('task-0').keys()], ['1', '2', '3', 'old-1'])
  const { text, data } = analysis({ records: out, jobs, more: { records: earlier, stage: 'old', base: 'old-base', arm: 'old-arm' } })
  assert.equal(data.primary.runs, 9)
  assert.equal(data.pooled.runs, 10)
  assert.match(text, /With the runs of the stage "old" as one more run of their tasks/)
})

test('the command prints the analysis, and refuses records in which no task was run by both setups', () => {
  const { out, jobs } = stage({ tasks: 3 })
  const json = join(folder(), 'analysis.json')
  const ok = spawnSync(process.execPath, [SCRIPT, '--records', out, '--jobs', jobs, '--json', json])
  assert.equal(ok.status, 0, String(ok.stderr))
  assert.match(String(ok.stdout), /## Primary: ht-tools7 against ht-base \(claude-haiku-5-5\)/)
  assert.equal(JSON.parse(readFileSync(json, 'utf8')).primary.runs, 9)
  const none = spawnSync(process.execPath, [SCRIPT, '--records', folder()])
  assert.equal(none.status, 1)
  assert.match(String(none.stderr), /No task of the stage "haiku-tools" was run by both setups/)
})

test('the registered files of the stage: two setups that differ in the seven tools only, three runs each, on every checked task', () => {
  const dir = join(ROOT, 'bench', 'harbor', 'v1-haiku-tools')
  const read = (file) => JSON.parse(readFileSync(file, 'utf8'))
  const stageFile = read(join(dir, 'stage.json'))
  const leftOut = read(join(dir, 'left-out.json')).tasks.map((t) => t.task)
  const all = read(join(ROOT, 'bench', 'harbor', 'v1-tasks.json')).tasks.map((t) => t.task)
  assert.equal(leftOut.length, 32)
  assert.deepEqual(stageFile.tasks.map((t) => t.task), all.filter((t) => !leftOut.includes(t)))
  assert.equal(stageFile.tasks.length, 269)
  const dropped = read(join(ROOT, 'bench', 'harbor', 'v1-pilot', 'oracle-dropped.json')).dropped.map((t) => t.task)
  assert.equal(dropped.length, 12)
  for (const t of dropped) assert.ok(leftOut.includes(t), t)
  for (const t of read(join(ROOT, 'bench', 'harbor', 'v1-effort', 'stage.json')).tasks) assert.ok(stageFile.tasks.some((x) => x.task === t.task), t.task)
  assert.equal(stageFile.name, STAGE)
  assert.equal(stageFile.reference, BASE)
  assert.deepEqual(stageFile.setups.map((s) => [s.id, s.arm, s.rep]), [[BASE, BASE, 1], ['ht-base-2', BASE, 2], ['ht-base-3', BASE, 3], [ARM, ARM, 1], ['ht-tools7-2', ARM, 2], ['ht-tools7-3', ARM, 3]])
  for (const s of stageFile.setups) assert.deepEqual([s.model, s.provider], ['anthropic/claude-haiku-5-5', 'api'])
  assert.deepEqual([stageFile.cap, stageFile.blockSize, stageFile.concurrency, stageFile.seed, stageFile.claudeCode], [72, 25, 2, 20261202, '2.1.330'])
  assert.deepEqual([stageFile.runNumbersTogether, stageFile.taskSetsTogether, stageFile.diskCleanup], [true, true, { above: 70 }])
  assert.deepEqual(stageFile.env, {})
  const setups = new Map(read(join(dir, 'setups.json')).setups.map((s) => [s.id, s]))
  assert.deepEqual([...setups.keys()].sort(), stageFile.setups.map((s) => s.id).sort())
  const strip = ({ id, name, ...rest }) => rest
  for (const s of stageFile.setups) assert.deepEqual(strip(setups.get(s.id)), strip(setups.get(s.arm)), s.id)
  const { permissions, ...sameSettings } = setups.get(ARM).settings
  assert.deepEqual(permissions, { deny: LEFT_OUT })
  assert.deepEqual({ ...strip(setups.get(ARM)), settings: sameSettings }, strip(setups.get(BASE)))
  assert.equal(setups.get(BASE).budget, 2)
  assert.equal(setups.get(BASE).effort, undefined)
})
