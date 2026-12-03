// The stage files of version 1 (bench/harbor-make-stage.mjs): which tasks a stage gets, its setups, and
// the stages it refuses to write.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { AGY_ENV, CODEX_EFFORTS, addCopies, checkStage, pickTasks, providerCommand, referenceOf, setupOf, tasksSum } from '../bench/harbor-make-stage.mjs'
import { CODEX_CAP_TOKENS } from '../src/actions.mjs'
import { blocksOf, commandsOf, MADE_UP_KEY, stageOf } from '../bench/harbor-stage.mjs'

const ROOT_DIR = resolve(fileURLToPath(new URL('..', import.meta.url)))
const list = (n, dataset = 'd') => ({ tasks: Array.from({ length: n }, (_, i) => ({ dataset, task: `${dataset}/t${i}` })) })

test('tasks: only those that passed the oracle, never an excluded one, no duplicates', () => {
  const passed = new Set(['d/t0', 'd/t1', 'd/t2', 'd/t3'])
  const tasks = pickTasks({ lists: [list(6), list(2)], passed, excluded: ['d/t1'] })
  assert.deepEqual(tasks.map((t) => t.task), ['d/t0', 'd/t2', 'd/t3'])
})

test('tasks: per set and a sample are picked the same way every time', () => {
  const lists = [list(10, 'a'), list(10, 'b')]
  const one = pickTasks({ lists, perSet: 3 })
  assert.equal(one.length, 6)
  assert.deepEqual(pickTasks({ lists, perSet: 3 }), one)
  assert.equal(pickTasks({ lists, sample: 5 }).length, 5)
})

test('a setup id ending in -2 is run 2 of its arm, and id=spec copies a spec', () => {
  assert.deepEqual(setupOf('widal-on-2', { model: 'm', provider: 'api' }), { id: 'widal-on-2', arm: 'widal-on', rep: 2, model: 'm', provider: 'api' })
  assert.deepEqual(setupOf('baseline', { model: 'm', provider: 'api' }), { id: 'baseline', arm: 'baseline', rep: 1, model: 'm', provider: 'api' })
  assert.equal(setupOf('opus-baseline=baseline', { model: 'm', provider: 'api' }).spec, 'baseline')
  assert.equal(setupOf('codex', { model: 'm', provider: 'openai', agent: 'codex' }).agent, 'codex')
})

test('copies of setups are written once, and a missing spec is an error', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'widal-make-stage-')), 'setups.json')
  writeFileSync(file, JSON.stringify({ setups: [{ id: 'baseline', name: 'B', budget: 4 }] }))
  const setups = ['baseline', 'baseline-2', 'opus-baseline=baseline', 'opus-baseline-2=baseline'].map((e) => setupOf(e, { model: 'm', provider: 'api' }))
  assert.deepEqual(addCopies(file, setups), ['baseline-2', 'opus-baseline', 'opus-baseline-2'])
  assert.deepEqual(addCopies(file, setups), [])
  const doc = JSON.parse(readFileSync(file, 'utf8'))
  assert.equal(doc.setups.find((s) => s.id === 'baseline-2').budget, 4)
  assert.throws(() => addCopies(file, [setupOf('x-2', { model: 'm', provider: 'api' })]), /no setup "x"/)
})

test('with --update-copies a copy that is there is made again from its spec, and a file whose copies match stays byte for byte', () => {
  const codex = (entry) => setupOf(entry, { model: 'openai/gpt-6.2-sol', provider: 'openai', agent: 'codex' })
  const file = join(mkdtempSync(join(tmpdir(), 'widal-make-stage-')), 'setups.json')
  writeFileSync(file, JSON.stringify({ setups: [{ id: 'cw-baseline', name: 'B', rootInstall: ['block'] }, { id: 'cw-widal', name: 'W', rootInstall: ['block'], beforeSession: ['connect'] }] }))
  const setups = [codex('cw-x-baseline=cw-baseline'), codex('cw-x-widal=cw-widal'), codex('cw-widal')]
  assert.deepEqual(addCopies(file, setups, { effort: 'low' }), ['cw-x-baseline', 'cw-x-widal'])
  const written = readFileSync(file, 'utf8')
  // Nothing changed: nothing is written, with or without the option.
  assert.deepEqual(addCopies(file, setups, { effort: 'low', update: true }), [])
  assert.equal(readFileSync(file, 'utf8'), written)
  // A change of the spec does not reach a copy that is there without the option, and does with it.
  const doc = JSON.parse(written)
  doc.setups[1].beforeSession = ['connect', 'check']
  writeFileSync(file, `${JSON.stringify(doc, null, 1)}\n`)
  assert.deepEqual(addCopies(file, setups, { effort: 'low' }), [])
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).setups.find((x) => x.id === 'cw-x-widal').beforeSession, ['connect'])
  assert.deepEqual(addCopies(file, setups, { effort: 'low', update: true }), ['cw-x-widal'])
  const after = JSON.parse(readFileSync(file, 'utf8')).setups
  assert.deepEqual(after.map((x) => x.id), ['cw-baseline', 'cw-widal', 'cw-x-baseline', 'cw-x-widal'], 'the copy keeps its place in the file')
  assert.deepEqual(after.find((x) => x.id === 'cw-x-widal'), { id: 'cw-x-widal', name: 'W, run by Codex', rootInstall: ['block'], beforeSession: ['connect', 'check'], effort: 'low' })
  assert.deepEqual(after.find((x) => x.id === 'cw-widal').beforeSession, ['connect', 'check'], 'an id that is its own spec is never made again')
  // A run 2 follows its arm too.
  writeFileSync(file, JSON.stringify({ setups: [{ id: 'baseline', name: 'B', budget: 4 }, { id: 'baseline-2', name: 'B (run 2)', budget: 3 }] }))
  assert.deepEqual(addCopies(file, [setupOf('baseline-2', { model: 'm', provider: 'api' })], { update: true }), ['baseline-2'])
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).setups[1].budget, 4)
})

test('copies can get their own budget and settings', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'widal-make-stage-')), 'setups.json')
  writeFileSync(file, JSON.stringify({ setups: [{ id: 'baseline', name: 'B', budget: 4, settings: { env: { A: '1' } } }] }))
  addCopies(file, [setupOf('fable-baseline=baseline', { model: 'm', provider: 'api' })], { budget: 15, settings: { effortLevel: 'xhigh', env: { B: '2' } } })
  const copy = JSON.parse(readFileSync(file, 'utf8')).setups.find((s) => s.id === 'fable-baseline')
  assert.equal(copy.budget, 15)
  assert.equal(copy.settings.effortLevel, 'xhigh')
  assert.deepEqual(copy.settings.env, { A: '1', B: '2' })
})

test('a copy can run in fast mode, and a copy for Codex keeps only what Codex reads', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'widal-make-stage-')), 'setups.json')
  const block = ['echo 0.0.0.0 github.com >> /etc/hosts']
  writeFileSync(file, JSON.stringify({ setups: [{ id: 'baseline', name: 'B', budget: 4, settings: { env: { A: '1' } }, rootInstall: block }] }))
  addCopies(file, [setupOf('opus-fast=baseline', { model: 'm', provider: 'api' })], { fast: true, budget: 8 })
  addCopies(file, [setupOf('openai-sol=baseline', { model: 'openai/gpt-6.2-sol', provider: 'openai', agent: 'codex' })], { budget: 8, fast: true })
  const doc = JSON.parse(readFileSync(file, 'utf8')).setups
  const fast = doc.find((s) => s.id === 'opus-fast')
  assert.equal(fast.fastMode, true)
  assert.equal(fast.budget, 8)
  const codex = doc.find((s) => s.id === 'openai-sol')
  assert.deepEqual(codex.rootInstall, block)
  for (const key of ['settings', 'budget', 'fastMode']) assert.ok(!(key in codex), key)
})

// The stages that are refused. A stage is compared with its own baseline, the reference setup.

const SONNET = 'anthropic/claude-sonnet-5-5'
const OPUS = 'anthropic/claude-opus-5-5'
const setupsOf = (ids, model = SONNET) => ids.map((id) => setupOf(id, { model, provider: 'api' }))

test('the reference is the setup named, or else the stage\'s baseline by its id', () => {
  assert.equal(referenceOf(setupsOf(['baseline', 'baseline-2', 'tool', 'tool-2'])), 'baseline')
  assert.equal(referenceOf(setupsOf(['tool', 'opus-baseline=baseline', 'opus-baseline-2=baseline'])), 'opus-baseline', 'not the first setup, and not run 2')
  assert.equal(referenceOf(setupsOf(['opus-fast=baseline'])), null, 'a copy of the baseline under another id is not the baseline')
  assert.equal(referenceOf(setupsOf(['baselines', 'tool'])), null)
  assert.equal(referenceOf(setupsOf(['opus-fast=baseline']), 'opus-fast'), 'opus-fast', 'the one named wins')
})

test('a stage is refused when its reference setup is not among its setups', () => {
  const setups = setupsOf(['opus-fast=baseline'])
  assert.throws(() => checkStage({ name: 'opus-fast', reference: referenceOf(setups), setups }), /^Error: The stage "opus-fast" has no baseline among its setups \(opus-fast\): .* Add the missing setup "baseline" to --setups, or name the baseline of this stage with --reference\.$/)
  // A reference that is named and not there is named in the error.
  const two = setupsOf(['tool', 'tool-2'])
  assert.throws(() => checkStage({ name: 'main', reference: 'opus-baseline', setups: two }), /The stage "main" has no setup "opus-baseline" \(its setups: tool, tool-2\)\. .* Add the missing setup "opus-baseline" to --setups/)
  // The same setups pass once the person says that this setup is the stage's own reference.
  checkStage({ name: 'opus-fast', reference: 'opus-fast', setups })
})

test('a stage is refused when its reference has fewer runs than another setup, and the missing run is named', () => {
  const setups = setupsOf(['baseline', 'tool', 'tool-2'])
  assert.throws(() => checkStage({ name: 'main', reference: 'baseline', setups }), /The stage "main" has no setup "baseline-2": the reference "baseline" has fewer runs than "tool"\. .* Add "baseline-2" to --setups\./)
  const three = setupsOf(['opus-baseline=baseline', 'a', 'a-2', 'a-3', 'b', 'b-2'])
  assert.throws(() => checkStage({ name: 'main', reference: 'opus-baseline', setups: three }), /has no setup "opus-baseline-2", "opus-baseline-3": the reference "opus-baseline" has fewer runs than "a", "b"\./)
  // Run 2 without run 1 is a missing run as well.
  assert.throws(() => checkStage({ name: 'main', reference: 'baseline-2', setups: setupsOf(['baseline-2', 'tool', 'tool-2']) }), /has no setup "baseline":/)
  // As many runs, or more runs of the reference, are fine.
  checkStage({ name: 'main', reference: 'baseline', setups: setupsOf(['baseline', 'baseline-2', 'tool', 'tool-2']) })
  checkStage({ name: 'main', reference: 'baseline', setups: setupsOf(['baseline', 'baseline-2', 'tool']) })
  checkStage({ name: 'noise', reference: 'baseline', setups: setupsOf(['baseline', 'baseline-2']) })
})

test('a stage is refused when a setup runs another model than the reference, unless it compares models', () => {
  const setups = [...setupsOf(['baseline', 'tool']), ...setupsOf(['tool-on-opus'], OPUS)]
  const stage = { name: 'main', reference: 'baseline', setups }
  assert.throws(() => checkStage(stage), /The stage "main" has setups that run another model than the reference "baseline" \(anthropic\/claude-sonnet-5-5\): "tool-on-opus" \(anthropic\/claude-opus-5-5\)\. .* Pass --compare-models if the stage is meant to compare models\./)
  checkStage(stage, { compareModels: true })
  // The other refusals hold for a stage that compares models too.
  assert.throws(() => checkStage({ ...stage, reference: 'opus-baseline' }, { compareModels: true }), /has no setup "opus-baseline"/)
})

test('the command writes no stage file and no copy of a setup for a stage it refuses', () => {
  const folder = mkdtempSync(join(tmpdir(), 'widal-make-stage-'))
  const tasks = join(folder, 'tasks.json')
  const setupsFile = join(folder, 'setups.json')
  const out = join(folder, 'stage.json')
  writeFileSync(tasks, JSON.stringify(list(4)))
  writeFileSync(setupsFile, JSON.stringify({ setups: [{ id: 'baseline', name: 'B', budget: 4 }] }))
  const before = readFileSync(setupsFile, 'utf8')
  const make = (...more) =>
    spawnSync(process.execPath, [fileURLToPath(new URL('../bench/harbor-make-stage.mjs', import.meta.url)), '--name', 'opus-fast', '--tasks', tasks, '--model', OPUS, '--provider', 'api', '--cap', '50', '--out', out, '--setups-file', setupsFile, '--base', folder, ...more], { encoding: 'utf8' })

  const noBaseline = make('--setups', 'opus-fast=baseline', '--fast')
  assert.notEqual(noBaseline.status, 0)
  assert.match(noBaseline.stderr, /The stage "opus-fast" has no baseline among its setups \(opus-fast\)/)
  const fewerRuns = make('--setups', 'opus-baseline=baseline,opus-fast=baseline,opus-fast-2=baseline')
  assert.notEqual(fewerRuns.status, 0)
  assert.match(fewerRuns.stderr, /has no setup "opus-baseline-2"/)
  assert.ok(!existsSync(out), 'no stage file')
  assert.equal(readFileSync(setupsFile, 'utf8'), before, 'no copy of a setup')

  // With its own baseline the stage is written, and the baseline is its reference wherever it stands.
  const fine = make('--setups', 'opus-fast=baseline,opus-baseline=baseline')
  assert.equal(fine.status, 0, fine.stderr)
  const stage = JSON.parse(readFileSync(out, 'utf8'))
  assert.equal(stage.reference, 'opus-baseline')
  assert.deepEqual(stage.setups.map((x) => x.id), ['opus-fast', 'opus-baseline'])
  // A person can say that a setup is the stage's own reference.
  const named = make('--setups', 'opus-fast=baseline', '--reference', 'opus-fast')
  assert.equal(named.status, 0, named.stderr)
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).reference, 'opus-fast')
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).diskCleanup, undefined, 'no disk cleanup unless it is asked for')

  // The disk cleanup is written into the stage file, and a value the stage runner would refuse writes no file.
  const cleanup = make('--setups', 'opus-fast=baseline,opus-baseline=baseline', '--disk-cleanup', '70')
  assert.equal(cleanup.status, 0, cleanup.stderr)
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).diskCleanup, { above: 70 })
  assert.equal('taskSetsTogether' in JSON.parse(readFileSync(out, 'utf8')), false, 'one task set after the other unless the option says otherwise')
  const together = make('--setups', 'opus-fast=baseline,opus-baseline=baseline', '--disk-cleanup', '70', '--task-sets-together')
  assert.equal(together.status, 0, together.stderr)
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).taskSetsTogether, true)
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).diskCleanup, { above: 70 })
  const kept = readFileSync(out, 'utf8')
  const bad = make('--setups', 'opus-fast=baseline,opus-baseline=baseline', '--disk-cleanup', '100')
  assert.notEqual(bad.status, 0)
  assert.match(bad.stderr, /"diskCleanup" needs "above"/)
  assert.equal(readFileSync(out, 'utf8'), kept, 'the stage file of before stays')
})

test('the command refuses --env with a key and writes nothing, and without one the key comes from the command', () => {
  const folder = mkdtempSync(join(tmpdir(), 'widal-make-stage-'))
  const tasks = join(folder, 'tasks.json')
  const setupsFile = join(folder, 'setups.json')
  const out = join(folder, 'stage.json')
  writeFileSync(tasks, JSON.stringify(list(4)))
  writeFileSync(setupsFile, JSON.stringify({ setups: [{ id: 'openai-baseline', name: 'B', rootInstall: ['echo 0.0.0.0 github.com >> /etc/hosts'] }] }))
  const before = readFileSync(setupsFile, 'utf8')
  const make = (...more) =>
    spawnSync(process.execPath, [fileURLToPath(new URL('../bench/harbor-make-stage.mjs', import.meta.url)), '--name', 'codex', '--tasks', tasks, '--model', 'openai/gpt-6.2-sol', '--provider', 'openai', '--agent', 'codex', '--cap', '50', '--out', out, '--setups-file', setupsFile, '--base', folder, '--setups', 'openai-baseline,openai-sol=openai-baseline', ...more], { encoding: 'utf8' })

  // A key among the variables would be on Harbor's command line: no stage file and no copy of a setup.
  const withKey = make('--env', '{"OPENAI_API_KEY": "${env:OPENAI_API_KEY}"}')
  assert.notEqual(withKey.status, 0)
  assert.match(withKey.stderr, /The stage's "env" for the provider "openai" has the variable OPENAI_API_KEY, which holds a key by its name\./)
  assert.match(withKey.stderr, /Give the key in the environment of the command instead/)
  assert.ok(!existsSync(out), 'no stage file')
  assert.equal(readFileSync(setupsFile, 'utf8'), before, 'no copy of a setup')

  // Without --env the stage has no variables, and its command starts with the script that exports the key.
  const fine = make()
  assert.equal(fine.status, 0, fine.stderr)
  const stage = JSON.parse(readFileSync(out, 'utf8'))
  assert.deepEqual(stage.env, {})
  assert.deepEqual(stage.commands, { openai: [join(folder, 'with-openai.sh'), join(folder, 'harbor.sh')] })
  assert.deepEqual(stage.setups.map((x) => [x.id, x.agent]), [['openai-baseline', 'codex'], ['openai-sol', 'codex']])

  // Variables that hold no key are written into the stage file as before.
  const setting = make('--env', '{"BENCH_SETTING": "1"}')
  assert.equal(setting.status, 0, setting.stderr)
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')).env, { openai: { BENCH_SETTING: '1' } })
})

// The Antigravity CLI (Google's CLI for the Gemini 4 models).

test('a copy for the Antigravity CLI keeps only what the CLI reads, and an effort level is refused', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'widal-make-stage-')), 'setups.json')
  const block = ['echo 0.0.0.0 github.com >> /etc/hosts']
  const check = ['echo GITHUB_BLOCKED > /logs/agent/network-check.txt']
  writeFileSync(file, JSON.stringify({ setups: [{ id: 'baseline', name: 'B', budget: 4, effort: 'high', env: { A: '1' }, settings: { env: { A: '1' } }, allowedTools: ['Read'], rootInstall: block, agentInstall: check, uploads: [{ from: '/a', to: '/b' }] }] }))
  const neon = () => [setupOf('neon=baseline', { model: 'gemini/gemini-4-neon-medium', provider: 'google', agent: 'antigravity' }), setupOf('neon-2', { model: 'gemini/gemini-4-neon-medium', provider: 'google', agent: 'antigravity' })]
  // The thinking level is part of the model's name there: an effort level would not be the one that runs.
  assert.throws(() => addCopies(file, neon(), { effort: 'high' }), /The setup "neon" is run by the Antigravity CLI, where the thinking level is part of the model's name.*Leave out --effort and name the level with --model\./)
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).setups.length, 1, 'nothing was written')

  assert.deepEqual(addCopies(file, neon(), { budget: 8, fast: true, settings: { effortLevel: 'xhigh' } }), ['neon', 'neon-2'])
  const doc = JSON.parse(readFileSync(file, 'utf8')).setups
  for (const [id, name] of [['neon', 'B, run by the Antigravity CLI'], ['neon-2', 'B (run 2), run by the Antigravity CLI']]) {
    const copy = doc.find((s) => s.id === id)
    assert.deepEqual(Object.keys(copy).sort(), ['agentInstall', 'id', 'name', 'rootInstall', 'uploads'], id)
    assert.deepEqual([copy.rootInstall, copy.agentInstall], [block, check], 'the block of GitHub and its check stay')
    assert.equal(copy.name, name)
  }
})

test('a stage on a Claude subscription starts Harbor through the script with the token, with a cap of its own', () => {
  const folder = mkdtempSync(join(tmpdir(), 'widal-make-stage-'))
  const tasks = join(folder, 'tasks.json')
  const out = join(folder, 'stage.json')
  writeFileSync(tasks, JSON.stringify(list(4)))
  const make = (...more) =>
    spawnSync(process.execPath, [fileURLToPath(new URL('../bench/harbor-make-stage.mjs', import.meta.url)), '--name', 'sub-check', '--tasks', tasks, '--model', 'anthropic/claude-sonnet-5-5', '--provider', 'subscription', '--cap', '100', '--out', out, '--base', folder, '--setups', 'baseline', ...more], { encoding: 'utf8' })
  const plain = make()
  assert.equal(plain.status, 0, plain.stderr)
  const stage = JSON.parse(readFileSync(out, 'utf8'))
  assert.deepEqual(stage.commands, { subscription: [join(folder, 'with-subscription.sh'), join(folder, 'harbor.sh')] })
  assert.equal(stage.setups[0].provider, 'subscription')
  assert.equal(stage.providerCaps.subscription, 3000)
  assert.equal(stage.providerCaps.api, 1500, 'the other caps are as before')
  assert.equal(make('--subscription-cap', '800').status, 0)
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).providerCaps.subscription, 800)
})

test('the stage file of a stage for the Antigravity CLI names the version of the CLI and the command with the Google key', () => {
  const folder = mkdtempSync(join(tmpdir(), 'widal-make-stage-'))
  const tasks = join(folder, 'tasks.json')
  const setupsFile = join(folder, 'setups.json')
  const out = join(folder, 'stage.json')
  writeFileSync(tasks, JSON.stringify(list(4)))
  writeFileSync(setupsFile, JSON.stringify({ setups: [{ id: 'baseline', name: 'B', budget: 4, settings: {}, rootInstall: ['echo 0.0.0.0 github.com >> /etc/hosts'] }] }))
  const make = (model, ...more) =>
    spawnSync(process.execPath, [fileURLToPath(new URL('../bench/harbor-make-stage.mjs', import.meta.url)), '--name', 'gemini-neon', '--tasks', tasks, '--model', model, '--provider', 'google', '--agent', 'antigravity', '--cap', '150', '--out', out, '--setups-file', setupsFile, '--base', folder, '--setups', 'neon=baseline,neon-2', '--reference', 'neon', ...more], { encoding: 'utf8' })

  // Without the version of the CLI no stage file is written.
  const unpinned = make('gemini/gemini-4-neon-medium')
  assert.notEqual(unpinned.status, 0)
  assert.match(unpinned.stderr, /needs "antigravity": the version of the CLI to install/)
  assert.ok(!existsSync(out), 'no stage file')
  // Nor with a model that Harbor would give the CLI under a wrong name.
  const misnamed = make('google/gemini-4-neon-medium', '--antigravity', '1.5.20')
  assert.notEqual(misnamed.status, 0)
  assert.match(misnamed.stderr, /its model is written "gemini\/" and then the name the CLI lists/)
  assert.ok(!existsSync(out), 'no stage file')

  const fine = make('gemini/gemini-4-neon-medium', '--antigravity', '1.5.20')
  assert.equal(fine.status, 0, fine.stderr)
  const stage = JSON.parse(readFileSync(out, 'utf8'))
  assert.equal(stage.antigravity, '1.5.20')
  assert.deepEqual(stage.commands, { google: [join(folder, 'with-google.sh'), join(folder, 'harbor.sh')] })
  assert.deepEqual(stage.env, {})
  assert.deepEqual(stage.setups, [
    { id: 'neon', arm: 'neon', rep: 1, model: 'gemini/gemini-4-neon-medium', provider: 'google', agent: 'antigravity' },
    { id: 'neon-2', arm: 'neon', rep: 2, model: 'gemini/gemini-4-neon-medium', provider: 'google', agent: 'antigravity' },
  ])
  assert.equal(stage.reference, 'neon')
  assert.equal(stage.cap, 150)
  assert.equal(stage.providerCaps.google, 300)
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).providerCaps.openai, 500, 'the other caps are as before')
  const copies = JSON.parse(readFileSync(setupsFile, 'utf8')).setups.filter((s) => s.id.startsWith('neon'))
  assert.deepEqual(copies.map((s) => Object.keys(s).sort()), [['id', 'name', 'rootInstall'], ['id', 'name', 'rootInstall']])
  // The cap of the provider can be set.
  assert.equal(make('gemini/gemini-4-neon-medium', '--antigravity', '1.5.20', '--google-cap', '150').status, 0)
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).providerCaps.google, 150)
})

// The Gemini stages with Widal.Code (bench/harbor/v1-gemini-widal, change 15 of bench/PREREGISTRATION.md).

test('the checksum of a task list is the one the runner computes, whatever the order', () => {
  const tasks = [{ dataset: 'b', task: 'b/t1' }, { dataset: 'a', task: 'a/t2' }, { dataset: 'a', task: 'a/t1' }]
  // printf 'a a/t1\na a/t2\nb b/t1\n' | sha256sum | cut -c1-16
  const lines = 'a a/t1\na a/t2\nb b/t1\n'
  const expected = spawnSync('sh', ['-c', 'sha256sum | cut -c1-16'], { input: lines, encoding: 'utf8' }).stdout.trim()
  assert.match(expected, /^[0-9a-f]{16}$/)
  assert.equal(tasksSum(tasks), expected)
  assert.equal(tasksSum([...tasks].reverse()), expected)
  // The committed list of the stages is the Opus stage's 100 tasks.
  const committed = JSON.parse(readFileSync(fileURLToPath(new URL('../bench/harbor/v1-gemini-widal/tasks.json', import.meta.url)), 'utf8')).tasks
  assert.equal(committed.length, 100)
  assert.equal(tasksSum(committed), 'ea8ab6638d4f9538')
})

test('a setup with Widal.Code is copied for the Antigravity CLI with its upload and "widalCode", and for no other agent', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'widal-make-stage-')), 'setups.json')
  const widal = { id: 'gw-widal', name: 'the model with Widal.Code', rootInstall: ['block'], uploads: [{ from: '${setups}/../../..', to: '/opt/widal-code' }], widalCode: { folder: '/opt/widal-code', hooks: ['widal-push-gate', 'widal-output-cap'] } }
  writeFileSync(file, JSON.stringify({ setups: [{ id: 'gw-baseline', name: 'the model alone', rootInstall: ['block'] }, widal] }))
  const gemini = { model: 'gemini/gemini-4-neon-low', provider: 'google', agent: 'antigravity' }
  assert.deepEqual(addCopies(file, [setupOf('gw-neon-low-baseline=gw-baseline', gemini), setupOf('gw-neon-low-widal=gw-widal', gemini)]), ['gw-neon-low-baseline', 'gw-neon-low-widal'])
  const copy = JSON.parse(readFileSync(file, 'utf8')).setups.find((s) => s.id === 'gw-neon-low-widal')
  assert.deepEqual(copy, { ...widal, id: 'gw-neon-low-widal', name: 'the model with Widal.Code, run by the Antigravity CLI' })
  const before = readFileSync(file, 'utf8')
  assert.throws(() => addCopies(file, [setupOf('sonnet-widal=gw-widal', { model: SONNET, provider: 'api' })]), /The setup "gw-widal" sets up Widal.Code with "widalCode", which only the Antigravity CLI runs, so it cannot be copied for "sonnet-widal", run by Claude Code\./)
  assert.throws(() => addCopies(file, [setupOf('sol-widal=gw-widal', { model: 'openai/gpt-6.2-sol', provider: 'openai', agent: 'codex' })]), /cannot be copied for "sol-widal", run by codex\./)
  assert.equal(readFileSync(file, 'utf8'), before, 'nothing was written')
})

test('the stage file can name the file of setups where the runner reads it, and a stage with other tasks than the checksum says is refused', () => {
  const folder = mkdtempSync(join(tmpdir(), 'widal-make-stage-'))
  const tasks = join(folder, 'tasks.json')
  const setupsFile = join(folder, 'setups.json')
  const out = join(folder, 'stage.json')
  writeFileSync(tasks, JSON.stringify(list(4)))
  writeFileSync(setupsFile, JSON.stringify({ setups: [{ id: 'gw-baseline', name: 'B', rootInstall: ['block'] }] }))
  const before = readFileSync(setupsFile, 'utf8')
  const make = (...more) =>
    spawnSync(process.execPath, [fileURLToPath(new URL('../bench/harbor-make-stage.mjs', import.meta.url)), '--name', 'gemini-widal-neon-low', '--tasks', tasks, '--model', 'gemini/gemini-4-neon-low', '--provider', 'google', '--agent', 'antigravity', '--antigravity', '1.5.20', '--cap', '250', '--out', out, '--setups-file', setupsFile, '--base', folder, '--setups', 'gw-neon-low-baseline=gw-baseline', ...more], { encoding: 'utf8' })

  const other = make('--tasks-sum', 'ea8ab6638d4f9538')
  assert.notEqual(other.status, 0)
  assert.match(other.stderr, new RegExp(`The 4 tasks of the stage "gemini-widal-neon-low" have the checksum ${tasksSum(list(4).tasks)}, and --tasks-sum asks for ea8ab6638d4f9538`))
  assert.ok(!existsSync(out), 'no stage file')
  assert.equal(readFileSync(setupsFile, 'utf8'), before, 'no copy of a setup')

  const fine = make('--tasks-sum', tasksSum(list(4).tasks), '--setups-at', '/opt/bench/widal-code-gemini-widal/bench/harbor/v1-gemini-widal/setups.json')
  assert.equal(fine.status, 0, fine.stderr)
  const stage = JSON.parse(readFileSync(out, 'utf8'))
  assert.equal(stage.setupsFile, '/opt/bench/widal-code-gemini-widal/bench/harbor/v1-gemini-widal/setups.json')
  assert.ok(JSON.parse(readFileSync(setupsFile, 'utf8')).setups.some((s) => s.id === 'gw-neon-low-baseline'), 'the copy is written to --setups-file')
  assert.equal(make().status, 0)
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).setupsFile, setupsFile, 'without --setups-at the stage file names --setups-file')
  assert.ok(!('widalCodeCommit' in JSON.parse(readFileSync(out, 'utf8'))))

  // --widal-code-commit names the commit of Widal.Code that every trial runs; one that is not a full id is refused.
  assert.equal(make('--widal-code-commit', 'e'.repeat(40)).status, 0)
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).widalCodeCommit, 'e'.repeat(40))
  const short = make('--widal-code-commit', 'eeee')
  assert.notEqual(short.status, 0)
  assert.match(short.stderr, /"widalCodeCommit" is "eeee", which is not the full id of a commit/)
})

/**
 * When this checkout has its history: the pinned commit of Widal.Code is a commit of main's history (an ancestor of
 * HEAD). Main may change Widal.Code after a stage was pinned (pull request 76 did, for the Codex stages); the runner's
 * checkout of the stage then stays at a commit with the pinned files, which the stage runner checks before each block
 * (checkCheckout in bench/harbor-stage.mjs). So the files of HEAD are not compared with the pin here.
 */
function pinnedInHistory(folder, commit) {
  const known = spawnSync('git', ['-C', folder, 'cat-file', '-t', commit], { encoding: 'utf8' })
  if (spawnSync('git', ['-C', folder, 'rev-parse', '--git-dir']).status !== 0 || known.status !== 0) return
  assert.equal(known.stdout.trim(), 'commit')
  assert.equal(spawnSync('git', ['-C', folder, 'merge-base', '--is-ancestor', commit, 'HEAD']).status, 0, `${commit} is in the history of HEAD`)
}

test('the committed stage files of change 15: eleven stages, each a model and level with its baseline and Widal.Code on the 100 tasks', () => {
  const folder = fileURLToPath(new URL('../bench/harbor/v1-gemini-widal/', import.meta.url))
  const setups = JSON.parse(readFileSync(join(folder, 'setups.json'), 'utf8')).setups
  const files = readdirSync(join(folder, 'stages')).sort()
  const levels = { hydrogen: ['low', 'medium', 'high', 'xhigh'], neon: ['low', 'medium', 'high', 'xhigh'], carbon: ['low', 'medium', 'high'] }
  const expected = Object.entries(levels).flatMap(([model, list]) => list.map((level) => `gemini-widal-${model}-${level}.json`)).sort()
  assert.deepEqual(files, expected)
  let caps = 0
  const commits = new Set()
  for (const file of files) {
    const stage = stageOf(JSON.parse(readFileSync(join(folder, 'stages', file), 'utf8')))
    const [, model, level] = /^gemini-widal-(\w+)-(\w+)\.json$/.exec(file)
    assert.equal(stage.name, file.replace(/\.json$/, ''))
    assert.equal(tasksSum(stage.tasks), 'ea8ab6638d4f9538', file)
    assert.equal(stage.antigravity, '1.5.20')
    assert.equal(stage.seed, 20261122)
    assert.equal(stage.out, '/opt/bench/gemini-widal/v1')
    assert.equal(stage.setupsFile, '/opt/bench/widal-code-gemini-widal/bench/harbor/v1-gemini-widal/setups.json')
    assert.deepEqual(stage.commands, { google: ['/opt/bench/with-google.sh', '/opt/bench/harbor.sh'] })
    assert.deepEqual(stage.setups.map((x) => [x.id, x.model, x.agent, x.rep]), [
      [`gw-${model}-${level}-baseline`, `gemini/gemini-4-${model}-${level}`, 'antigravity', 1],
      [`gw-${model}-${level}-widal`, `gemini/gemini-4-${model}-${level}`, 'antigravity', 1],
    ])
    assert.equal(stage.reference, `gw-${model}-${level}-baseline`)
    assert.equal(stage.providerCaps.google, 11250)
    const [baseline, widal] = stage.setups.map((x) => setups.find((y) => y.id === x.id))
    assert.ok(!('widalCode' in baseline) && !('uploads' in baseline), 'the baseline has no Widal.Code')
    assert.deepEqual(widal.widalCode, { folder: '/opt/widal-code', hooks: ['widal-push-gate', 'widal-output-cap', 'widal-read-cap'] })
    assert.deepEqual(widal.uploads, [{ from: '${setups}/../../..', to: '/opt/widal-code' }])
    assert.deepEqual(baseline.rootInstall, widal.rootInstall, 'the same block of GitHub')
    // One commit of Widal.Code for all eleven stages (correction of 30 Nov 2026 to change 15).
    assert.match(stage.widalCodeCommit, /^[0-9a-f]{40}$/, file)
    commits.add(stage.widalCodeCommit)
    caps += stage.cap
  }
  assert.equal(caps, 11250, 'the cap for Google is the sum of the stage caps')
  assert.equal(commits.size, 1, 'every stage runs the same commit of Widal.Code')
  // make.sh names that commit, and it is a commit of this repository's history when the history is here.
  const [commit] = commits
  assert.match(readFileSync(join(folder, 'make.sh'), 'utf8'), new RegExp(`\nWIDAL_CODE_COMMIT=${commit}\n`))
  pinnedInHistory(folder, commit)

  // The dry run: the same setups and tasks in one block, with a made-up key and records of its own.
  const dry = stageOf(JSON.parse(readFileSync(join(folder, 'dry-run.json'), 'utf8')))
  assert.equal(dry.name, 'gemini-widal-dry-run')
  assert.equal(tasksSum(dry.tasks), 'ea8ab6638d4f9538')
  assert.equal(dry.blockSize, 100)
  assert.equal(dry.out, '/opt/bench/gemini-widal-dry-run/v1')
  assert.equal(dry.widalCodeCommit, commit)
  assert.deepEqual(dry.commands, { google: ['/opt/bench/widal-code-gemini-widal/bench/with-made-up-key.sh', '/opt/bench/harbor.sh'] })
  assert.deepEqual([dry.cap, dry.providerCaps.google], [1, 1])
  const [dryBaseline, dryWidal] = dry.setups.map((x) => setups.find((y) => y.id === x.id))
  assert.ok(!('widalCode' in dryBaseline))
  assert.deepEqual(dryWidal.widalCode, { folder: '/opt/widal-code', hooks: ['widal-push-gate', 'widal-output-cap', 'widal-read-cap'] })
})

// The exploratory pilot of 1 Dec 2026 (bench/harbor/v1-gemini-pilot): Widal.Code's variants on Gemini 4 Neon at medium.

/** The three tasks whose images cannot run Widal.Code's Node (correction of 30 Nov 2026, "the first block of gemini-widal-hydrogen-low"). */
const NO_NODE = [
  'cais/instance_gravitational__teleport-645afa051b65d137654fd0d2d878a700152b305a-vee9b09fb20c43af7e520f57e9239bbcf46b7113d',
  'cais/instance_protonmail__webclients-815695401137dac2975400fc610149a16db8214b',
  'cais/instance_protonmail__webclients-f161c10cf7d31abf82e8d64d7a99c9fac5acfa18',
]

test('a copy for the Antigravity CLI keeps the variable that the CLI takes from "env", and no other', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'widal-make-stage-')), 'setups.json')
  writeFileSync(file, JSON.stringify({ setups: [{ id: 'gp-compact', name: 'C', rootInstall: ['block'], env: { AGY_CLI_AUTO_COMPACT_OVERRIDE: '40000', OTHER: '1' } }, { id: 'plain', name: 'P', env: { OTHER: '1' } }] }))
  const gemini = { model: 'gemini/gemini-4-neon-low', provider: 'google', agent: 'antigravity' }
  assert.deepEqual(addCopies(file, [setupOf('gp2-compact=gp-compact', gemini), setupOf('gp2-plain=plain', gemini)]), ['gp2-compact', 'gp2-plain'])
  const doc = JSON.parse(readFileSync(file, 'utf8')).setups
  assert.deepEqual(doc.find((x) => x.id === 'gp2-compact').env, { AGY_CLI_AUTO_COMPACT_OVERRIDE: '40000' })
  assert.ok(!('env' in doc.find((x) => x.id === 'gp2-plain')), 'no variable the CLI takes, so no "env"')
  assert.deepEqual(AGY_ENV, ['AGY_CLI_AUTO_COMPACT_OVERRIDE'])
})

test('the committed files of the pilot: the first block of the 100 tasks, five setups made from those of change 15, one stage on Neon at medium, and its dry run', () => {
  const folder = fileURLToPath(new URL('../bench/harbor/v1-gemini-pilot/', import.meta.url))
  const gw = JSON.parse(readFileSync(fileURLToPath(new URL('../bench/harbor/v1-gemini-widal/setups.json', import.meta.url)), 'utf8')).setups
  const all = JSON.parse(readFileSync(fileURLToPath(new URL('../bench/harbor/v1-gemini-widal/tasks.json', import.meta.url)), 'utf8')).tasks
  const tasks = JSON.parse(readFileSync(join(folder, 'tasks.json'), 'utf8')).tasks
  // The first block of change 15's stages (seed 20261122, 25 a block), without the tasks that cannot run Widal.Code's Node.
  const first = blocksOf(all, 25, 20261122)[0]
  assert.equal(first.filter((t) => NO_NODE.includes(t.task)).length, 0, 'none of the three is in the first block')
  assert.deepEqual(tasks, first)
  assert.equal(tasksSum(tasks), '9caa97fbc7065d68')

  // The setups: gw-baseline and gw-widal of change 15 under new ids, and the variants of gw-widal.
  const setups = JSON.parse(readFileSync(join(folder, 'setups.json'), 'utf8')).setups
  const by = Object.fromEntries(setups.map((x) => [x.id, x]))
  assert.deepEqual(Object.keys(by), ['gp-baseline', 'gp-widal', 'gp-out4k', 'gp-compact', 'gp-out4k-compact'])
  const bare = ({ id, name, ...rest }) => rest
  const [baseline, widal] = ['gw-baseline', 'gw-widal'].map((id) => bare(gw.find((x) => x.id === id)))
  assert.deepEqual(bare(by['gp-baseline']), baseline)
  assert.deepEqual(bare(by['gp-widal']), widal)
  const out4k = { ...widal.widalCode, outputCap: 4000, readCap: false }
  const compact = { AGY_CLI_AUTO_COMPACT_OVERRIDE: '40000' }
  assert.deepEqual(bare(by['gp-out4k']), { ...widal, widalCode: out4k })
  assert.deepEqual(bare(by['gp-compact']), { ...widal, env: compact })
  assert.deepEqual(bare(by['gp-out4k-compact']), { ...widal, widalCode: out4k, env: compact })
  assert.deepEqual(widal.widalCode, { folder: '/opt/widal-code', hooks: ['widal-push-gate', 'widal-output-cap', 'widal-read-cap'] })

  // The stage.
  assert.deepEqual(readdirSync(join(folder, 'stages')), ['gemini-pilot-neon-medium.json'])
  const stage = stageOf(JSON.parse(readFileSync(join(folder, 'stages', 'gemini-pilot-neon-medium.json'), 'utf8')))
  assert.equal(stage.name, 'gemini-pilot-neon-medium')
  assert.deepEqual(stage.tasks, tasks)
  assert.deepEqual([stage.seed, stage.blockSize, stage.concurrency], [20261122, 25, 4])
  assert.equal(blocksOf(stage.tasks, stage.blockSize, stage.seed).length, 1, 'one block')
  assert.equal(stage.antigravity, '1.5.20')
  assert.equal(stage.out, '/opt/bench/gemini-pilot/v1', 'records of its own, apart from those of change 15')
  assert.equal(stage.jobs, '/opt/bench/gemini-pilot/jobs')
  assert.equal(stage.setupsFile, '/opt/bench/widal-code-gemini-pilot/bench/harbor/v1-gemini-pilot/setups.json', 'a checkout of its own, so that the checkout of change 15 stays where it is')
  assert.deepEqual(stage.commands, { google: ['/opt/bench/with-google.sh', '/opt/bench/harbor.sh'] })
  assert.deepEqual(stage.env, {})
  assert.deepEqual(stage.setups.map((x) => [x.id, x.model, x.agent, x.rep]), Object.keys(by).map((id) => [id, 'gemini/gemini-4-neon-medium', 'antigravity', 1]))
  assert.equal(stage.reference, 'gp-baseline')
  assert.deepEqual([stage.cap, stage.providerCaps.google], [250, 250])
  assert.ok(stage.providerCaps.google <= 11250, 'within the cap for Google of change 15')
  // The pinned Widal.Code: the merge commit of pull request 76, which a clean checkout of main runs.
  assert.equal(stage.widalCodeCommit, 'c1d8589dc917e93294d9a1c24e5b39b52d48ba03')
  assert.match(readFileSync(join(folder, 'make.sh'), 'utf8'), /\nWIDAL_CODE_COMMIT=c1d8589dc917e93294d9a1c24e5b39b52d48ba03\n/)
  pinnedInHistory(folder, stage.widalCodeCommit)
  for (const key of ['spendApproval', 'runsAlone', 'dryRun', 'codexChecks', 'keyNames']) assert.ok(!(key in stage), key)

  // The dry run: the same setups and tasks, a made-up key, records of its own and a cap of $1.
  const dry = stageOf(JSON.parse(readFileSync(join(folder, 'dry-run.json'), 'utf8')))
  assert.equal(dry.name, 'gemini-pilot-dry-run')
  assert.deepEqual(dry.tasks, tasks)
  assert.deepEqual(dry.setups, stage.setups)
  assert.equal(dry.dryRun, true)
  assert.equal(dry.out, '/opt/bench/gemini-pilot-dry-run/v1')
  assert.deepEqual(dry.commands, { google: ['/opt/bench/widal-code-gemini-pilot/bench/with-made-up-key.sh', '/opt/bench/harbor.sh'] })
  assert.deepEqual([dry.cap, dry.providerCaps.google], [1, 1])
  assert.equal(dry.widalCodeCommit, stage.widalCodeCommit)
  assert.equal(dry.setupsFile, stage.setupsFile)
})

test('make.sh of the pilot writes the committed files byte for byte and leaves the file of setups as it is', () => {
  const copy = mkdtempSync(join(tmpdir(), 'widal-make-pilot-'))
  for (const name of ['bench', 'src', 'package.json']) cpSync(join(ROOT_DIR, name), join(copy, name), { recursive: true })
  const D = join('bench', 'harbor', 'v1-gemini-pilot')
  const names = ['setups.json', 'tasks.json', 'dry-run.json', join('stages', 'gemini-pilot-neon-medium.json')]
  const r = spawnSync('bash', [join(copy, D, 'make.sh')], { encoding: 'utf8', env: { PATH: process.env.PATH } })
  assert.equal(r.status, 0, r.stderr)
  for (const name of names) assert.equal(readFileSync(join(copy, D, name), 'utf8'), readFileSync(join(ROOT_DIR, D, name), 'utf8'), `${name} is as committed`)
  // Other tasks than the checksum names: nothing is written.
  const tasks = join(copy, D, 'tasks.json')
  const doc = JSON.parse(readFileSync(tasks, 'utf8'))
  writeFileSync(tasks, `${JSON.stringify({ tasks: doc.tasks.slice(1) }, null, 1)}\n`)
  const stage = join(copy, D, 'stages', 'gemini-pilot-neon-medium.json')
  writeFileSync(stage, 'before')
  const refused = spawnSync('bash', [join(copy, D, 'make.sh')], { encoding: 'utf8', env: { PATH: process.env.PATH } })
  assert.notEqual(refused.status, 0)
  assert.match(refused.stderr, /The 24 tasks of the stage "gemini-pilot-neon-medium" have the checksum [0-9a-f]{16}, and --tasks-sum asks for 9caa97fbc7065d68/)
  assert.equal(readFileSync(stage, 'utf8'), 'before')
})

test('bench/with-made-up-key.sh gives the command a made-up Gemini key and takes every other way to a key or an account away', () => {
  const script = fileURLToPath(new URL('../bench/with-made-up-key.sh', import.meta.url))
  const r = spawnSync(script, ['sh', '-c', 'printf "%s|%s|%s|%s" "$GEMINI_API_KEY" "${GOOGLE_API_KEY-unset}" "${AGY_ADC_AUTH-unset}" "${GOOGLE_APPLICATION_CREDENTIALS-unset}"'], { encoding: 'utf8', env: { PATH: process.env.PATH, GEMINI_API_KEY: 'AIzaTheRealKeyMustNotReachTheCommand000', GOOGLE_API_KEY: 'AIzaAnotherRealKey', AGY_ADC_AUTH: 'true', GOOGLE_APPLICATION_CREDENTIALS: '/x/creds.json' } })
  assert.equal(r.status, 0, r.stderr)
  const [key, ...rest] = r.stdout.split('|')
  assert.match(key, /^AIzaMadeUpKey/)
  assert.deepEqual(rest, ['unset', 'unset', 'unset'])
})

// Codex with Widal.Code (pre-registration, change 16).

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
const codex = (entry, model = 'openai/gpt-6.2-sol') => setupOf(entry, { model, provider: 'openai', agent: 'codex' })

test('a copy for Codex keeps "beforeSession" and the upload of Widal.Code, and takes the effort level "ultra"; Claude Code does not', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'widal-make-stage-')), 'setups.json')
  const widal = { id: 'cw-widal', name: 'The model with Widal.Code', rootInstall: ['block'], uploads: [{ from: '${setups}/../../..', to: '/opt/widal-code' }], beforeSession: ['node /opt/widal-code/cli/widal.mjs connect'] }
  writeFileSync(file, JSON.stringify({ setups: [{ id: 'cw-baseline', name: 'The model alone', rootInstall: ['block'] }, widal] }))
  assert.deepEqual(addCopies(file, [codex('cw-sol-ultra-baseline=cw-baseline'), codex('cw-sol-ultra-widal=cw-widal')], { effort: 'ultra' }), ['cw-sol-ultra-baseline', 'cw-sol-ultra-widal'])
  const doc = JSON.parse(readFileSync(file, 'utf8')).setups
  assert.deepEqual(doc.find((s) => s.id === 'cw-sol-ultra-widal'), { ...widal, id: 'cw-sol-ultra-widal', name: 'The model with Widal.Code, run by Codex', effort: 'ultra' })
  assert.deepEqual(doc.find((s) => s.id === 'cw-sol-ultra-baseline'), { id: 'cw-sol-ultra-baseline', name: 'The model alone, run by Codex', rootInstall: ['block'], effort: 'ultra' })
  const before = readFileSync(file, 'utf8')
  assert.throws(() => addCopies(file, [codex('x=cw-baseline')], { effort: 'turbo' }), /The setup "x" is run by Codex, whose effort levels are low, medium, high, xhigh, max, ultra\. --effort is "turbo"\./)
  assert.throws(() => addCopies(file, [setupOf('y=cw-baseline', { model: SONNET, provider: 'api' })], { effort: 'ultra' }), /The setup "y" is run by Claude Code, whose effort levels are low, medium, high, xhigh, max\. --effort is "ultra"\./)
  assert.equal(readFileSync(file, 'utf8'), before, 'nothing was written')
  assert.deepEqual(CODEX_EFFORTS, ['low', 'medium', 'high', 'xhigh', 'max', 'ultra'])
})

test('--key-name puts the name of the provider\'s key into the stage file, and the command is then Harbor\'s script alone', () => {
  assert.deepEqual(providerCommand('openai', { base: '/b', keyName: '/widal-bench/openai-api-key-2026-11-30' }), { command: ['/b/harbor.sh'], keyNames: { openai: '/widal-bench/openai-api-key-2026-11-30' } })
  assert.deepEqual(providerCommand('openai', { base: '/b', command: '/opt/bench/harbor.sh', keyName: '/k' }), { command: ['/opt/bench/harbor.sh'], keyNames: { openai: '/k' } })
  // Without it, the runner's own script for the provider, as before.
  assert.deepEqual(providerCommand('openai', { base: '/b' }), { command: ['/b/with-openai.sh', '/b/harbor.sh'], keyNames: {} })
  assert.deepEqual(providerCommand('google', { base: '/b', command: '/x.sh,/y.sh' }), { command: ['/x.sh', '/y.sh'], keyNames: {} })
  assert.throws(() => providerCommand('subscription', { base: '/b', keyName: '/k' }), /--key-name is for the providers api, openai, google\. The provider "subscription" starts Harbor with a script of its own\./)

  const folder = mkdtempSync(join(tmpdir(), 'widal-make-stage-'))
  const tasks = join(folder, 'tasks.json')
  const out = join(folder, 'stage.json')
  writeFileSync(tasks, JSON.stringify(list(4)))
  const make = (name) => spawnSync(process.execPath, [fileURLToPath(new URL('../bench/harbor-make-stage.mjs', import.meta.url)), '--name', 'codex-x', '--tasks', tasks, '--model', 'openai/gpt-6.2-sol', '--provider', 'openai', '--agent', 'codex', '--cap', '10', '--out', out, '--base', folder, '--setups', 'baseline', '--key-name', name], { encoding: 'utf8' })
  // A name that is not one of the key store: the stage runner would refuse it, so nothing is written.
  const wrong = make('sk-made-up')
  assert.notEqual(wrong.status, 0)
  assert.match(wrong.stderr, /is not the name of a key in the store/)
  assert.ok(!existsSync(out))
  assert.equal(make('/widal-bench/openai-api-key-2026-11-30').status, 0)
  const stage = JSON.parse(readFileSync(out, 'utf8'))
  assert.deepEqual(stage.commands, { openai: [join(folder, 'harbor.sh')] })
  assert.deepEqual(stage.keyNames, { openai: '/widal-bench/openai-api-key-2026-11-30' })
})

test('bench/with-stored-key.sh gives the command the stored key in its environment, never on a command line', () => {
  const folder = mkdtempSync(join(tmpdir(), 'widal-stored-key-'))
  const bin = join(folder, 'bin')
  mkdirSync(bin)
  const KEY = 'sk-made-up key with a space and $HOME'
  // A made-up "aws" that notes its arguments and answers for two names only, as Parameter Store would.
  writeFileSync(join(bin, 'aws'), `#!/bin/sh\nprintf '%s\\n' "$*" >> "${join(folder, 'aws-args')}"\ncase "$*" in *"--name /widal-bench/openai-api-key-2026-11-30 "*) printf '%s\\n' '${KEY}' ;; *"--name /widal-bench/empty "*) echo None ;; *) echo 'An error occurred (ParameterNotFound)' >&2; exit 254 ;; esac\n`)
  chmodSync(join(bin, 'aws'), 0o755)
  const script = join(ROOT, 'bench', 'with-stored-key.sh')
  const env = { PATH: `${bin}:${process.env.PATH}`, HOME: folder }
  const run = (...args) => spawnSync(script, args, { encoding: 'utf8', env })
  const ok = run('OPENAI_API_KEY', '/widal-bench/openai-api-key-2026-11-30', 'sh', '-c', 'printf %s "$OPENAI_API_KEY"')
  assert.equal(ok.status, 0, ok.stderr)
  assert.equal(ok.stdout, KEY)
  const args = readFileSync(join(folder, 'aws-args'), 'utf8')
  assert.equal(args, 'ssm get-parameter --region us-east-1 --name /widal-bench/openai-api-key-2026-11-30 --with-decryption --query Parameter.Value --output text\n')
  assert.ok(!args.includes('made-up'), 'the AWS command gets the name, not the key')
  // The region can be set.
  assert.equal(spawnSync(script, ['OPENAI_API_KEY', '/widal-bench/openai-api-key-2026-11-30', 'true'], { env: { ...env, AWS_REGION: 'us-west-2' } }).status, 0)
  assert.match(readFileSync(join(folder, 'aws-args'), 'utf8'), /--region us-west-2 /)
  // A key that is not there, or is empty, stops before the command runs, and says which name.
  const missing = run('OPENAI_API_KEY', '/widal-bench/other', 'sh', '-c', 'echo ran')
  assert.equal(missing.status, 1)
  assert.equal(missing.stdout, '')
  assert.match(missing.stderr, /no key could be read from \/widal-bench\/other in us-east-1/)
  const empty = run('OPENAI_API_KEY', '/widal-bench/empty', 'sh', '-c', 'echo ran')
  assert.equal(empty.status, 1)
  assert.match(empty.stderr, /the key stored in \/widal-bench\/empty is empty/)
  // A wrong variable or name, or no command, is refused at once.
  assert.equal(run('openai key', '/k', 'true').status, 2)
  assert.equal(run('OPENAI_API_KEY', 'k', 'true').status, 2)
  assert.equal(run('OPENAI_API_KEY', '/k').status, 2)
})

test('the committed stage files of change 16 and its corrections of 30 Nov 2026: seven stages with the cap of 1,000 tokens, each an OpenAI model and effort level in Codex with its baseline and Widal.Code on the 100 tasks, with the $2,000 that Nils approved', () => {
  const folder = fileURLToPath(new URL('../bench/harbor/v1-codex-widal/', import.meta.url))
  const setups = JSON.parse(readFileSync(join(folder, 'setups.json'), 'utf8')).setups
  const tasks = JSON.parse(readFileSync(join(folder, 'tasks.json'), 'utf8')).tasks
  assert.equal(tasks.length, 100)
  assert.equal(tasksSum(tasks), 'ea8ab6638d4f9538')
  // max and ultra are not registered until their estimates are made from the measured xhigh stages.
  const levels = ['low', 'medium', 'high', 'xhigh']
  const caps = { sol: [70, 140, 370, 800], astra: [180, 370, 1050] }
  const files = readdirSync(join(folder, 'stages')).sort()
  // Astra at xhigh is left out by the approval of $2,000 (correction of 30 Nov 2026, "Nils approves $2,000").
  assert.deepEqual(files, ['sol', 'astra'].flatMap((model) => levels.slice(0, caps[model].length).map((level) => `codex-cap1000-${model}-${level}.json`)).sort())
  assert.deepEqual(setups.map((s) => s.id).filter((id) => id.includes('-astra-xhigh-')), [], 'no setup of Astra at xhigh is left in the file of setups')
  assert.deepEqual(setups.map((s) => s.id).filter((id) => /-(max|ultra)-/.test(id)), [], 'no setup of max or ultra is left in the file of setups')
  // The stopped stages of the cap of 2,500 tokens (correction of 30 Nov 2026, "a cap of 1,000 tokens") are gone,
  // with their setups, so that they cannot start again: only the two setups and the copies of the new stages.
  assert.deepEqual(setups.map((s) => s.id).filter((id) => !/^cap1000-(sol|astra)-(low|medium|high|xhigh)-(baseline|widal)$/.test(id)), ['cw-baseline', 'cw-widal'])
  assert.equal(setups.length, 2 + 2 * files.length)
  let total = 0
  for (const file of files) {
    const stage = stageOf(JSON.parse(readFileSync(join(folder, 'stages', file), 'utf8')))
    const [, model, level] = /^codex-cap1000-(\w+)-(\w+)\.json$/.exec(file)
    const id = `cap1000-${model}-${level}`
    assert.equal(stage.name, file.replace(/\.json$/, ''))
    assert.deepEqual(stage.tasks, tasks, 'the same tasks in the same order, so the same blocks')
    assert.deepEqual([stage.seed, stage.blockSize, stage.concurrency], [20261122, 25, 4])
    assert.equal(stage.codex, '0.171.0')
    assert.equal(stage.out, '/opt/bench/codex-widal/v1', 'the records folder of the stopped stages too, so that the cap for OpenAI counts what they spent')
    assert.equal(stage.setupsFile, '/opt/bench/widal-code-codex-widal/bench/harbor/v1-codex-widal/setups.json')
    assert.deepEqual(stage.commands, { openai: ['/opt/bench/harbor.sh'] })
    assert.deepEqual(stage.keyNames, { openai: '/widal-bench/openai-api-key-2026-11-30' })
    assert.deepEqual(stage.env, {})
    assert.deepEqual(stage.setups.map((x) => [x.id, x.model, x.agent, x.rep]), [
      [`${id}-baseline`, `openai/gpt-6.2-${model}`, 'codex', 1],
      [`${id}-widal`, `openai/gpt-6.2-${model}`, 'codex', 1],
    ])
    assert.equal(stage.reference, `${id}-baseline`)
    assert.equal(stage.cap, caps[model][levels.indexOf(level)], file)
    assert.equal(stage.providerCaps.openai, 2000, 'the $2,000 that Nils approved, over all the stages')
    // The corrections of 30 Nov 2026: Nils approved $2,000, one Widal.Code for all, the costliest stages run
    // alone, and the runner reads the Codex files of each block.
    assert.match(stage.spendApproval, /^Nils, 30 Nov 2026 at 17:25 PST: \$2,000 of OpenAI spend over all the stages/)
    assert.equal(stage.widalCodeCommit, 'c1d8589dc917e93294d9a1c24e5b39b52d48ba03', 'the merge commit of pull request 76, whose cap is 1,000 tokens')
    assert.equal(stage.runsAlone === true, stage.cap > 500, file)
    assert.deepEqual(stage.codexChecks, { outputCap: CODEX_CAP_TOKENS, capped: [`${id}-widal`], effort: level })
    assert.equal(CODEX_CAP_TOKENS, 1000)
    const [baseline, widal] = stage.setups.map((x) => setups.find((y) => y.id === x.id))
    assert.deepEqual(Object.keys(baseline).sort(), ['agentInstall', 'effort', 'id', 'name', 'rootInstall'], 'the baseline is Codex alone, as on 24 Nov 2026, with its level named')
    assert.equal(baseline.effort, level)
    assert.equal(widal.effort, level)
    assert.deepEqual(widal.uploads, [{ from: '${setups}/../../..', to: '/opt/widal-code' }])
    assert.deepEqual(widal.beforeSession, setups.find((s) => s.id === 'cw-widal').beforeSession)
    assert.deepEqual([baseline.rootInstall, baseline.agentInstall], [widal.rootInstall, widal.agentInstall], 'the same block of GitHub and its check')
    total += stage.cap
  }
  assert.equal(total, 2980)
  assert.ok(total > 2000, 'the approved cap for OpenAI is lower than the sum of the stage caps, so it stops the stages first')
  pinnedInHistory(folder, 'c1d8589dc917e93294d9a1c24e5b39b52d48ba03')
  assert.match(readFileSync(join(folder, 'make.sh'), 'utf8'), /\nWIDAL_CODE_COMMIT=c1d8589dc917e93294d9a1c24e5b39b52d48ba03\n/)
})

test('make.sh of the Codex stages writes the committed files byte for byte, and a change of cw-widal reaches every stage and the dry run', () => {
  // A copy of the files that make.sh reads and runs, in a folder of its own, so that the checkout is not touched.
  const copy = mkdtempSync(join(tmpdir(), 'widal-make-codex-'))
  for (const name of ['bench', 'src', 'package.json']) cpSync(join(ROOT, name), join(copy, name), { recursive: true })
  const D = join('bench', 'harbor', 'v1-codex-widal')
  const committed = (name) => readFileSync(join(ROOT, D, name), 'utf8')
  const names = ['setups.json', 'dry-run.json', ...readdirSync(join(ROOT, D, 'stages')).map((f) => join('stages', f))]
  const approval = JSON.parse(committed(join('stages', 'codex-cap1000-sol-low.json'))).spendApproval
  const make = () => spawnSync('bash', [join(copy, D, 'make.sh')], { encoding: 'utf8', env: { PATH: process.env.PATH, APPROVAL: approval } })
  const r = make()
  assert.equal(r.status, 0, r.stderr)
  for (const name of names) assert.equal(readFileSync(join(copy, D, name), 'utf8'), committed(name), `${name} is as committed`)
  // A change of the Widal.Code setup reaches the copy of every stage, which the dry run runs too.
  const file = join(copy, D, 'setups.json')
  const doc = JSON.parse(readFileSync(file, 'utf8'))
  doc.setups.find((x) => x.id === 'cw-widal').beforeSession.push('true')
  writeFileSync(file, `${JSON.stringify(doc, null, 1)}\n`)
  assert.equal(make().status, 0)
  const after = JSON.parse(readFileSync(file, 'utf8')).setups
  const widal = after.filter((x) => /^cap1000-.*-widal$/.test(x.id))
  assert.equal(widal.length, 7)
  for (const x of widal) assert.equal(x.beforeSession.at(-1), 'true', x.id)
  for (const x of after.filter((y) => /-baseline$/.test(y.id))) assert.ok(!('beforeSession' in x), x.id)
  assert.deepEqual(JSON.parse(readFileSync(join(copy, D, 'dry-run.json'), 'utf8')).setups.map((x) => x.id), ['cap1000-sol-low-baseline', 'cap1000-sol-low-widal'])
})

test('the dry run of the Codex stages: both setups of Sol at low on the 100 tasks in one block, a made-up key, records of its own, a cap of $1', () => {
  const folder = fileURLToPath(new URL('../bench/harbor/v1-codex-widal/', import.meta.url))
  const first = stageOf(JSON.parse(readFileSync(join(folder, 'stages', 'codex-cap1000-sol-low.json'), 'utf8')))
  const dry = stageOf(JSON.parse(readFileSync(join(folder, 'dry-run.json'), 'utf8')))
  assert.equal(dry.name, 'codex-cap1000-dry-run')
  assert.equal(dry.dryRun, true)
  assert.deepEqual(dry.tasks, first.tasks)
  assert.equal(dry.blockSize, 100)
  assert.deepEqual(dry.setups, first.setups, 'the two setups of the first stage, as they are')
  assert.deepEqual([dry.codex, dry.widalCodeCommit, dry.setupsFile, dry.codexChecks], [first.codex, first.widalCodeCommit, first.setupsFile, first.codexChecks])
  assert.deepEqual([dry.out, dry.jobs], ['/opt/bench/codex-cap1000-dry-run/v1', '/opt/bench/codex-cap1000-dry-run/jobs'], 'records of its own, apart from the stages\' /opt/bench/codex-widal and the first dry run\'s /opt/bench/codex-widal-dry-run, whose finished trials it would skip')
  assert.deepEqual([dry.cap, dry.providerCaps.openai], [1, 1])
  assert.equal(dry.keyNames, undefined, 'no key of the key store')
  assert.deepEqual(dry.commands, { openai: ['/opt/bench/widal-code-codex-widal/bench/with-made-up-openai-key.sh', '/opt/bench/harbor.sh'] })
  assert.match(dry.spendApproval, /^no spend to approve: a dry run with a made-up OpenAI key/)
  assert.notEqual(dry.spendApproval.trim().toLowerCase(), 'pending', 'the runner accepts it')
  assert.equal(MADE_UP_KEY.openai, 'with-made-up-openai-key.sh')

  // The commands of the dry run, run with this checkout's script and a made-up Harbor that notes its
  // environment, from an environment that holds keys that look real: Harbor gets the made-up key only.
  const bin = mkdtempSync(join(tmpdir(), 'widal-dry-run-key-'))
  const harbor = join(bin, 'harbor.sh')
  writeFileSync(harbor, `#!/bin/sh\nprintf '%s|%s|%s|%s' "$OPENAI_API_KEY" "\${CODEX_API_KEY-unset}" "\${OPENAI_BASE_URL-unset}" "\${CODEX_HOME-unset}" > "${join(bin, 'seen')}"\n`)
  chmodSync(harbor, 0o755)
  const REAL = 'sk-proj-ThisStandsForTheRealKeyAndMustNeverReachHarbor0000'
  for (const setup of dry.setups) {
    const [c] = commandsOf(dry, setup, dry.tasks.slice(0, 1), 1)
    assert.equal(c.program, '/opt/bench/widal-code-codex-widal/bench/with-made-up-openai-key.sh')
    assert.ok(!c.args.join(' ').includes('sk-'), 'no key on the command line')
    const local = c.program.replace('/opt/bench/widal-code-codex-widal', ROOT)
    const r = spawnSync(local, [harbor, ...c.args.slice(1)], { encoding: 'utf8', env: { PATH: process.env.PATH, OPENAI_API_KEY: REAL, CODEX_API_KEY: REAL, OPENAI_BASE_URL: 'https://a-server-that-adds-a-key.example', CODEX_HOME: '/root/.codex' } })
    assert.equal(r.status, 0, r.stderr)
    const [key, ...rest] = readFileSync(join(bin, 'seen'), 'utf8').split('|')
    assert.match(key, /^sk-made-up-key-of-a-dry-run/)
    assert.deepEqual(rest, ['unset', 'unset', 'unset'])
  }
})

test('the stage runner refuses a dry run that a real key could reach', () => {
  const folder = fileURLToPath(new URL('../bench/harbor/v1-codex-widal/', import.meta.url))
  const dry = JSON.parse(readFileSync(join(folder, 'dry-run.json'), 'utf8'))
  assert.throws(() => stageOf({ ...dry, keyNames: { openai: '/widal-bench/openai-api-key-2026-11-30' } }), /The stage "codex-cap1000-dry-run" is a dry run \("dryRun"\), which runs with a made-up key, and it names a key of the key store \("keyNames"\)\. Leave out "keyNames"\./)
  assert.throws(() => stageOf({ ...dry, commands: { openai: ['/opt/bench/harbor.sh'] } }), /The stage "codex-cap1000-dry-run" is a dry run \("dryRun"\), so its command for the provider "openai" starts with the script that gives Harbor a made-up key, bench\/with-made-up-openai-key\.sh\. It starts with "\/opt\/bench\/harbor\.sh"\./)
  // The script for the Gemini key leaves an OpenAI key in the environment, so it does not do for OpenAI.
  assert.throws(() => stageOf({ ...dry, commands: { openai: ['/opt/bench/widal-code-codex-widal/bench/with-made-up-key.sh', '/opt/bench/harbor.sh'] } }), /starts with "\/opt\/bench\/widal-code-codex-widal\/bench\/with-made-up-key\.sh"/)
  assert.throws(() => stageOf({ ...dry, dryRun: 'yes' }), /"dryRun" is true or false/)
  // A stage that is no dry run is not checked for it, as before.
  assert.equal(stageOf({ ...dry, dryRun: undefined, commands: { openai: ['/opt/bench/harbor.sh'] } }).dryRun, undefined)
})

test('bench/with-made-up-openai-key.sh gives the command a made-up OpenAI key and takes every other way to a key, an account or a server away', () => {
  const script = join(ROOT, 'bench', 'with-made-up-openai-key.sh')
  const REAL = 'sk-proj-ThisStandsForTheRealKeyAndMustNeverReachTheCommand00'
  const names = ['CODEX_API_KEY', 'OPENAI_BASE_URL', 'OPENAI_API_BASE', 'OPENAI_ORG_ID', 'OPENAI_ORGANIZATION', 'OPENAI_PROJECT', 'OPENAI_PROJECT_ID', 'AZURE_OPENAI_API_KEY', 'AZURE_OPENAI_ENDPOINT', 'CODEX_HOME']
  const r = spawnSync(script, ['sh', '-c', `printf '%s' "$OPENAI_API_KEY"; ${names.map((n) => `printf '|%s' "\${${n}-unset}"`).join('; ')}`], { encoding: 'utf8', env: { PATH: process.env.PATH, OPENAI_API_KEY: REAL, ...Object.fromEntries(names.map((n) => [n, REAL])) } })
  assert.equal(r.status, 0, r.stderr)
  const [key, ...rest] = r.stdout.split('|')
  assert.equal(key, 'sk-made-up-key-of-a-dry-run-that-no-model-takes-0000')
  assert.deepEqual(rest, names.map(() => 'unset'))
  assert.ok(!r.stdout.includes(REAL))
})

test('the options of the correction of 30 Nov 2026 go into the stage file, and the runner checks them', () => {
  const folder = mkdtempSync(join(tmpdir(), 'widal-make-codex-checks-'))
  const tasks = join(folder, 'tasks.json')
  writeFileSync(tasks, JSON.stringify(list(3)))
  const setupsFile = join(folder, 'setups.json')
  writeFileSync(setupsFile, JSON.stringify({ setups: [{ id: 'cw-baseline', name: 'B' }, { id: 'cw-widal', name: 'W', beforeSession: ['true'] }] }))
  const out = join(folder, 'stage.json')
  const make = (...more) =>
    spawnSync(process.execPath, [fileURLToPath(new URL('../bench/harbor-make-stage.mjs', import.meta.url)), '--name', 'cw-x', '--tasks', tasks, '--model', 'openai/gpt-6.2-sol', '--provider', 'openai', '--agent', 'codex', '--effort', 'high', '--cap', '10', '--out', out, '--setups-file', setupsFile, '--base', folder, '--setups', 'cw-x-baseline=cw-baseline,cw-x-widal=cw-widal', ...more], { encoding: 'utf8' })
  const pin = 'e8920c7b2dc0979b7477d79fe7cd21168637451d'
  const r = make('--spend-approval', 'pending', '--widal-code-commit', pin, '--runs-alone', '--output-cap', '2500', '--capped', 'cw-x-widal')
  assert.equal(r.status, 0, r.stderr)
  const stage = JSON.parse(readFileSync(out, 'utf8'))
  assert.equal(stage.spendApproval, 'pending')
  assert.equal(stage.widalCodeCommit, pin)
  assert.equal(stage.runsAlone, true)
  assert.deepEqual(stage.codexChecks, { outputCap: 2500, capped: ['cw-x-widal'], effort: 'high' })
  // Without the options, none of the fields.
  assert.equal(make().status, 0)
  const plain = JSON.parse(readFileSync(out, 'utf8'))
  assert.deepEqual(['spendApproval', 'widalCodeCommit', 'runsAlone', 'codexChecks'].filter((key) => key in plain), [])
  // A short commit, or a capped setup that is not one of the stage's, is refused, and nothing is written.
  const short = make('--widal-code-commit', 'e8920c7')
  assert.notEqual(short.status, 0)
  assert.match(short.stderr, /"widalCodeCommit" is "e8920c7", which is not the full id of a commit/)
  const other = make('--output-cap', '2500', '--capped', 'cw-y-widal')
  assert.notEqual(other.status, 0)
  assert.match(other.stderr, /"codexChecks" needs "capped": the ids of its Codex setups that set the cap \(its Codex setups: cw-x-baseline, cw-x-widal\)/)
})

test('the steps of the Widal.Code setup before a Codex session: the check fails on Harbor\'s settings, and passes after widal connect', () => {
  const steps = JSON.parse(readFileSync(fileURLToPath(new URL('../bench/harbor/v1-codex-widal/setups.json', import.meta.url)), 'utf8')).setups.find((s) => s.id === 'cw-widal').beforeSession
  assert.equal(steps.length, 2)
  assert.equal(steps[0], 'node /opt/widal-code/cli/widal.mjs connect')
  // The steps as the container runs them, with this checkout in the place of /opt/widal-code, in a home
  // folder with Codex's folder and no folder of Claude Code, and Harbor's settings file for Codex.
  const home = mkdtempSync(join(tmpdir(), 'widal-codex-steps-'))
  const codexHome = join(home, 'codex-home')
  mkdirSync(codexHome)
  writeFileSync(join(codexHome, 'config.toml'), 'web_search = "disabled"\n')
  const step = (text) => spawnSync('sh', ['-c', text.replaceAll('/opt/widal-code', ROOT)], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home, CODEX_HOME: codexHome } })
  const before = step(steps[1])
  assert.equal(before.status, 1, 'the check fails without the cap')
  assert.equal(before.stdout, 'tool_output_token_limit: not set\n')
  const connect = step(steps[0])
  assert.equal(connect.status, 0, connect.stderr || connect.stdout)
  assert.match(connect.stdout, /^Codex: set tool_output_token_limit to 1000 in /m)
  const after = step(steps[1])
  assert.equal(after.status, 0, after.stderr)
  assert.equal(after.stdout, `tool_output_token_limit: ${CODEX_CAP_TOKENS}\n`, 'the check looks for the cap that widal connect sets')
  assert.match(readFileSync(join(codexHome, 'config.toml'), 'utf8'), /^web_search = "disabled"\ntool_output_token_limit = 1000 {2}# Set by Aretuza\.Code/)
  // Another value fails the check, the old cap of 2500 too.
  for (const other of ['2500', '1001']) {
    writeFileSync(join(codexHome, 'config.toml'), `web_search = "disabled"\ntool_output_token_limit = ${other}\n`)
    const wrong = step(steps[1])
    assert.deepEqual([wrong.status, wrong.stdout], [1, `tool_output_token_limit: ${other}\n`], other)
  }
})
