// Contract tests without a hub and without a network: the board, Summon on This Mac, the spend reports, the Library's
// Basics and the detection of Loobster work with every connection that leaves this computer refused
// (scripts/contract/no-network.mjs, loaded first, in this process and in each command it runs). Each test ends by
// checking that nothing tried to reach the network. Made-up home folders only; no agent starts and no tab opens.
// Run: node --test test/contract-offline.test.mjs
import { tries } from '../scripts/contract/no-network.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const GUARD = join(ROOT, 'scripts/contract/no-network.mjs')
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aretuza-contract-offline-test-')))
const netLog = join(dir, 'network-tries.log')
writeFileSync(join(dir, 'gitconfig'), '')
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: join(dir, 'gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
  HOME: join(dir, 'home-folder'),
  USERPROFILE: join(dir, 'home-folder'),
  ARETUZA_HOME: join(dir, 'aretuza'),
  CLAUDE_CONFIG_DIR: join(dir, 'claude'),
  CODEX_HOME: join(dir, 'codex'),
  ARETUZA_COWORK_DIR: join(dir, 'cowork'),
  ARETUZA_AGENT_PATH: join(dir, 'agents'),
  ARETUZA_KEY_FILE_STORE: '1',
  ARETUZA_HUB_FILE_STORE: '1',
  ARETUZA_NO_BROWSER: '1',
  ARETUZA_UI_DRY_LAUNCH: '1',
  ARETUZA_UI_SUMMARIES_PER_HOUR: '0',
  ARETUZA_UI_CI: '0',
  ARETUZA_UI_PRS: '0',
  ARETUZA_TMUX_PATH: join(dir, 'no-tmux'),
  ARETUZA_CONTRACT_NET_LOG: netLog,
  NO_COLOR: '1',
})
// The courses list and the board address stay as a person has them: with no network, the tool must fall back on
// its own copy and say nothing went wrong, not reach out.
for (const prefix of ['ARETUZA_', 'WIDAL_', 'KESTREL_']) for (const name of ['UI_COURSES', 'BOARD_ADDRESS', 'HUB_TOKEN']) delete process.env[prefix + name]
for (const name of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'GIT_DIR', 'GIT_WORK_TREE']) delete process.env[name]
// Every Node process the tool starts from here (a sync in the background, say) refuses the network too.
process.env.NODE_OPTIONS = `${process.env.NODE_OPTIONS || ''} --import=${pathToFileURL(GUARD).href}`.trim()
mkdirSync(process.env.HOME, { recursive: true })
// A made-up claude that is signed in, for the board's check before Summon.
mkdirSync(process.env.ARETUZA_AGENT_PATH, { recursive: true })
writeFileSync(join(process.env.ARETUZA_AGENT_PATH, 'claude'), '#!/bin/sh\nif [ "$1" = auth ] && [ "$2" = status ]; then echo \'{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty"}\'; exit 0; fi\nexit 1\n', { mode: 0o755 })

const write = (file, lines) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${lines.join('\n')}\n`)
}
const usage = (input, output) => ({ input_tokens: input, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: output, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } })
/** A call of Claude Code on Claude Opus 5.5 ($4 and $20 per million tokens in and out): 100,000 in and 1,000 out cost $0.42. */
const call = (id, ts) => JSON.stringify({ type: 'assistant', timestamp: new Date(ts).toISOString(), cwd: '/work/app', sessionId: 's-offline', message: { id, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage: usage(100000, 1000) } })
const cli = (args) => spawnSync(process.execPath, [join(ROOT, 'cli/aretuza.mjs'), ...args], { encoding: 'utf8', env: process.env })
const noNetwork = () => {
  const logged = existsSync(netLog) ? readFileSync(netLog, 'utf8').trim() : ''
  assert.deepEqual([...tries, ...(logged ? logged.split('\n') : [])], [], 'nothing tried to reach the network')
}

const { startUi } = await import('../src/ui.mjs')
const ui = await startUi({ port: 0, open: false, log: false })
after(() => { ui.server.close(); rmSync(dir, { recursive: true, force: true }) })
const get = async (path) => { const r = await fetch(ui.url + path); return { status: r.status, body: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text() } }
const post = async (path, b) => { const r = await fetch(ui.url + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: ui.url.slice(0, -1) }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() } }

test('the board answers with no network: the page, the board and the Settings, with no hub and no team board', async () => {
  const page = await get('')
  assert.equal(page.status, 200)
  const b = await get('api/board')
  assert.equal(b.status, 200)
  assert.ok(Array.isArray(b.body.sessions))
  assert.ok(!b.body.sessions.some((s) => String(s.id).startsWith('hub:')), 'no hub sessions without a hub')
  const where = await get('api/summon/where')
  assert.equal(where.status, 200)
  assert.notEqual(where.body.hub?.connected, true, 'no hub is connected')
  const settings = await get('api/settings')
  assert.equal(settings.status, 200)
  noNetwork()
})

test('Summon on This Mac builds the Coder\'s command with no network, and finds Loobster in a repository', async () => {
  const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  const repo = (name, files) => {
    const d = join(dir, 'code', name)
    for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), text) }
    git(d, 'init', '-q', '-b', 'main')
    git(d, '-c', 'user.email=t@example.com', '-c', 'user.name=T', 'commit', '-q', '--allow-empty', '-m', 'start')
    return d
  }
  const loob = repo('clinic', { '.claude/loobster-frameworks.json': '{"frameworks":["hipaa"]}', 'README.md': '# Clinic\n' })
  const plain = repo('shop', { 'README.md': '# Shop\n' })
  const a = await post('api/summon', { class: 'coder', dir: loob, inputs: { task: 'Show the visit date' }, dry: true })
  assert.equal(a.status, 200, JSON.stringify(a.body))
  assert.match(a.body.firstPrompt, /\nMethod: This repository uses Loobster, the RePPITS method/)
  const b = await post('api/summon', { class: 'coder', dir: plain, inputs: { task: 'Show the tax column' }, dry: true })
  assert.equal(b.status, 200, JSON.stringify(b.body))
  assert.doesNotMatch(b.body.firstPrompt, /Loobster/)
  // Started for real, with the dry launch: the command is built and no tab opens.
  const c = await post('api/summon', { class: 'coder', dir: plain, inputs: { task: 'Show the tax column' } })
  assert.equal(c.status, 200, JSON.stringify(c.body))
  noNetwork()
})

test('the spend reports run with no network', () => {
  const now = Date.now()
  write(join(process.env.CLAUDE_CONFIG_DIR, 'projects', '-work-app', 's-offline.jsonl'), [call('m1', now - 120e3), call('m2', now - 60e3)])
  const summary = cli(['summary'])
  assert.equal(summary.status, 0, summary.stderr)
  assert.match(summary.stdout, /\$0\.84/, 'two calls of $0.42')
  for (const args of [['summary', '--json'], ['findings'], ['branches'], ['tickets']]) {
    const r = cli(args)
    assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`)
  }
  noNetwork()
})

test('the Library\'s Basics open with no network, and the courses fall back on the copy that ships', async () => {
  const page = await get('library')
  assert.equal(page.status, 200)
  const lib = await get('api/library')
  assert.equal(lib.status, 200)
  const basics = lib.body.tracks?.find((t) => t.id === 'basics') ?? lib.body.curriculum?.tracks?.find((t) => t.id === 'basics')
  assert.ok(basics && basics.lessons.length > 0, 'the Basics track is there')
  const lesson = await get(`library/${basics.lessons[0].id}`)
  assert.equal(lesson.status, 200)
  const courses = await get('api/library/courses')
  assert.equal(courses.status, 200)
  assert.ok(courses.body.courses.length > 0)
  // The board may try code.widal.com for the courses; that try is refused, and the copy that ships stays.
  await new Promise((r) => setTimeout(r, 200))
  const again = await get('api/library/courses')
  assert.equal(again.body.from, 'shipped')
  const reached = tries.filter((t) => !/code\.widal\.com/.test(t))
  assert.deepEqual(reached, [], 'nothing but the courses list tried the network')
  tries.length = 0
  if (existsSync(netLog)) writeFileSync(netLog, '')
})
