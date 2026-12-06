// Tests for the way of working a repository follows (6 Dec 2026): Loobster, the RePPITS method (Research, Propose,
// Plan, Implement, Test, Secure). The board finds it from a few files of the folder and says so in the first prompt
// of the Coder, the Builder and the Warden, whose instructions tell them how to work inside it. With made-up folders
// and a made-up home folder; no agent starts and no tab opens. Run: node --test
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aretuza-code-method-test-')))
process.env.HOME = join(dir, 'home-folder')
process.env.ARETUZA_HOME = join(dir, 'home')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.ARETUZA_AGENT_PATH = join(dir, 'agents')
mkdirSync(join(dir, 'agents'), { recursive: true })
writeFileSync(join(dir, 'agents', 'claude'), '#!/bin/sh\nif [ "$1" = auth ] && [ "$2" = status ]; then echo \'{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty"}\'; exit 0; fi\nexit 1\n', { mode: 0o755 })
process.env.ARETUZA_UI_SUMMARIES_PER_HOUR = '0'
process.env.ARETUZA_UI_CI = '0'
process.env.ARETUZA_UI_COURSES = '0'
process.env.ARETUZA_BOARD_ADDRESS = 'http://127.0.0.1:9'
process.env.ARETUZA_TMUX_PATH = join(dir, 'no-tmux')
process.env.ARETUZA_UI_DRY_LAUNCH = '1'

const { methodOf, methodWords } = await import('../src/method.mjs')
const { fillTemplate } = await import('../src/classes.mjs')
const cls = (id) => JSON.parse(readFileSync(new URL(`../src/classes/${id}.json`, import.meta.url), 'utf8'))
const folder = (name, files = {}) => {
  const d = join(dir, name)
  mkdirSync(d, { recursive: true })
  for (const [f, text] of Object.entries(files)) {
    if (f.endsWith('/')) { mkdirSync(join(d, f), { recursive: true }); continue }
    mkdirSync(join(d, f, '..'), { recursive: true })
    writeFileSync(join(d, f), text)
  }
  return d
}

test('the board finds Loobster from its files, and only from its files', () => {
  assert.equal(methodOf(folder('plain', { 'README.md': '# A shop\n', 'plans/refunds.md': '# Plan\n' })), null, 'a plans folder alone is not Loobster')
  assert.equal(methodOf(null), null)
  const m = methodOf(folder('loob', {
    '.claude/loobster-frameworks.json': JSON.stringify({ frameworks: ['soc2', 'ISO27001', 'made-up', 'soc2'] }),
    'plans/loop/': true,
    'signals/README.md': '# Signals hub\n\nOne signal per file.\n',
    'AGENTS.md': 'We work with the RePPITS method.\n',
  }))
  assert.deepEqual(m, { id: 'loobster', found: ['.claude/loobster-frameworks.json', 'plans/loop/', 'signals/', 'AGENTS.md'], frameworks: ['SOC 2', 'ISO 27001'] })
  // The plugin turned on for the project, or its subagent settings, show it too; frameworks not chosen means all four.
  assert.deepEqual(methodOf(folder('plugin', { '.claude/settings.json': JSON.stringify({ enabledPlugins: { 'loobster@nilswidal-loobster': true, 'other@x': true } }) })), { id: 'loobster', found: ['the loobster plugin in .claude/settings.json'], frameworks: null })
  assert.equal(methodOf(folder('plugin-off', { '.claude/settings.json': JSON.stringify({ enabledPlugins: { 'loobster@nilswidal-loobster': false } }) })), null)
  assert.deepEqual(methodOf(folder('sub', { '.claude/loobster.json': '{"subagents":{}}' })).found, ['.claude/loobster.json'])
  // A link is not followed: a repository cannot point the board at a file elsewhere.
  const outside = folder('outside', { 'notes.md': 'Loobster everywhere\n' })
  const linked = folder('linked')
  symlinkSync(join(outside, 'notes.md'), join(linked, 'AGENTS.md'))
  assert.equal(methodOf(linked), null)
  // The words name what was found and the rules that matter, and nothing the repository wrote.
  const w = methodWords(m)
  assert.match(w, /^This repository uses Loobster, the RePPITS method: Research, Propose, Plan, Implement, Test, Secure \(found: \.claude\/loobster-frameworks\.json, plans\/loop\/, signals\/ and AGENTS\.md\)\./)
  assert.match(w, /Build from its plan: the task's file under plans\/ or the Linear sub-issue, with its parent plan/)
  assert.match(w, /Leave plans\/loop\/ alone/)
  assert.match(w, /Do not review your own change: the review and the Secure step, which checks the frameworks that \.claude\/loobster-frameworks\.json turns on \(SOC 2 and ISO 27001\), belong to separate agents\./)
  assert.match(methodWords({ id: 'loobster', found: ['x'], frameworks: null }), /all four frameworks Loobster knows \(HIPAA, HITRUST, ISO 27001 and SOC 2\)/)
  assert.equal(methodWords(null), null)
  assert.doesNotMatch(w, /[\u2013\u2014]/, 'no dashes')
})

test('the Coder, the Builder and the Warden know how to work inside Loobster, and say nothing of it elsewhere', () => {
  const coder = cls('coder')
  assert.equal(coder.version, 2)
  assert.match(coder.systemPrompt, /If the repository uses Loobster, the RePPITS method \(Research, Propose, Plan, Implement, Test, Secure\), you do its Implement and Test steps\./)
  assert.match(coder.systemPrompt, /trivial \(a small local change\), standard \(a normal feature or fix\) or sensitive/)
  assert.match(coder.systemPrompt, /For a sensitive task, do not edit anything: say why, and suggest an Enricher/)
  assert.match(coder.systemPrompt, /Leave plans\/loop\/ alone/)
  assert.match(coder.systemPrompt, /Do not grade your own work\. Running the tests is your part, the review is a Judge's, and the Secure step is a Warden's\./)
  assert.ok(coder.alsoLessons.includes('reppit'), 'the Coder points to the RePPIT lesson')
  assert.match(cls('builder').systemPrompt, /your slice is one of its tasks: a task file under plans\/ with a parent plan, or a Linear sub-issue with its parent/)
  assert.match(cls('warden').systemPrompt, /you are its Secure step\. Then also check the change against the compliance frameworks that file turns on/)
  for (const id of ['coder', 'builder', 'warden']) {
    const c = cls(id)
    assert.match(c.firstPrompt, /\nMethod: \{method\}\n/, `${id}: the first prompt has the method's line`)
    assert.doesNotMatch(c.systemPrompt + c.firstPrompt, /[\u2013\u2014]/, `${id}: no dashes`)
    // Without a method the line is left out, so a repository without Loobster sees no word of it.
    const filled = fillTemplate(c.firstPrompt, { folder: '/x', branch: 'b', task: 't', plan_file: 'p.md', target_branch: 'b', base: 'main' })
    assert.doesNotMatch(filled, /Method:/)
    assert.match(fillTemplate(c.firstPrompt, { folder: '/x', branch: 'b', task: 't', plan_file: 'p.md', target_branch: 'b', base: 'main', method: 'This repository uses Loobster.' }), /\nMethod: This repository uses Loobster\.\n/)
  }
})

test('Summon fills the method into the Coder\'s first prompt for a Loobster repository, and into nothing else', async () => {
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  const loob = folder('code/clinic', { '.claude/loobster-frameworks.json': '{"frameworks":["hipaa"]}', 'README.md': '# Clinic\n' })
  const plain = folder('code/shop', { 'README.md': '# Shop\n' })
  for (const d of [loob, plain]) { git(d, 'init', '-q', '-b', 'main'); git(d, '-c', 'user.email=t@example.com', '-c', 'user.name=T', 'commit', '-q', '--allow-empty', '-m', 'start') }
  const { startUi } = await import('../src/ui.mjs')
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  const post = async (b) => (await fetch(url + 'api/summon', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json()
  try {
    const a = await post({ class: 'coder', dir: loob, inputs: { task: 'Show the visit date on the summary' }, dry: true })
    assert.equal(a.error, undefined)
    assert.match(a.firstPrompt, /\nThe task: Show the visit date on the summary\nMethod: This repository uses Loobster, the RePPITS method: Research, Propose, Plan, Implement, Test, Secure \(found: \.claude\/loobster-frameworks\.json\)\..*\(HIPAA\), belong to separate agents\.\nRead the code it touches/)
    const b = await post({ class: 'coder', dir: plain, inputs: { task: 'Show the tax column' }, dry: true })
    assert.doesNotMatch(b.firstPrompt, /Method:|Loobster/)
  } finally { server.close() }
})
