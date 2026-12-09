// Contract tests against the real Widal.Factory hub, started on this computer from a checkout of Widal-Inc/factory
// (scripts/contract/hub-server.mjs), not against a stand-in written here: when the hub changes what it takes or
// answers, these fail. Linear stays a stand-in (its API is not ours), and so does Gas City behind the hub.
// They run when ARETUZA_CONTRACT_FACTORY names the checkout, with Node 24 or newer, as the Contract workflow does
// (.github/workflows/contract.yml); elsewhere they are skipped with that reason. Run:
//   ARETUZA_CONTRACT_FACTORY=<checkout> node --test test/contract-hub.test.mjs
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const FACTORY = process.env.ARETUZA_CONTRACT_FACTORY
const NODE_MAJOR = Number(process.versions.node.split('.')[0])
const skip = !FACTORY ? 'contract test: set ARETUZA_CONTRACT_FACTORY to a checkout of Widal-Inc/factory to run it'
  : NODE_MAJOR < 24 ? 'contract test: the hub needs Node 24 or newer' : false

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const BIN = join(ROOT, 'cli/aretuza.mjs')
const dir = mkdtempSync(join(tmpdir(), 'aretuza-contract-hub-test-'))
process.env.HOME = join(dir, 'home-folder')
process.env.ARETUZA_HOME = join(dir, 'aretuza')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.ARETUZA_HUB_FILE_STORE = '1'
process.env.ARETUZA_KEY_FILE_STORE = '1'
process.env.ARETUZA_NO_BROWSER = '1'
process.env.ARETUZA_UI_SUMMARIES_PER_HOUR = '0'
process.env.ARETUZA_UI_CI = '0'
process.env.ARETUZA_UI_COURSES = '0'
process.env.ARETUZA_UI_DRY_LAUNCH = '1'
process.env.ARETUZA_BOARD_ADDRESS = 'http://127.0.0.1:9'
process.env.ARETUZA_TMUX_PATH = join(dir, 'no-tmux')
for (const name of ['ARETUZA_HUB_TOKEN', 'WIDAL_HUB_TOKEN', 'KESTREL_HUB_TOKEN']) delete process.env[name]
mkdirSync(process.env.HOME, { recursive: true })

// What the stand-in Gas City behind the hub holds: the sessions of the city and their conversations.
const stateFile = join(dir, 'gc-state.json')
const iso = (ms) => new Date(ms).toISOString()
const row = (id, template, at, more = {}) => ({ id, template, session_name: `${template}-${id.slice(-4)}`, state: 'active', created_at: iso(at), last_active: iso(at), ...more })
const setCity = (sessions, transcripts = {}) => writeFileSync(stateFile, JSON.stringify({ sessions, transcripts }))

// The server's own output, when it fails to start. Not in CI: this repository's logs are public, and the server's
// code is not.
const shown = (err) => (process.env.CI ? ': its output is not shown in CI (the server is private code); run the test locally to see it' : `:\n${err}`)
let hubProcess
let HUB // { url, token, person }
before(async () => {
  if (skip) return
  setCity([])
  hubProcess = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'scripts/contract/hub-server.mjs'), FACTORY, stateFile], { stdio: ['ignore', 'pipe', 'pipe'] })
  let err = ''
  hubProcess.stderr.on('data', (d) => { err += d })
  HUB = await new Promise((ok, fail) => {
    let out = ''
    const timer = setTimeout(() => fail(new Error(`the hub did not start in 60 seconds${shown(err)}`)), 60e3)
    hubProcess.stdout.on('data', (d) => {
      out += d
      const nl = out.indexOf('\n')
      if (nl >= 0) { clearTimeout(timer); ok(JSON.parse(out.slice(0, nl))) }
    })
    hubProcess.on('exit', (code) => { clearTimeout(timer); fail(new Error(`the hub stopped (${code})${shown(err)}`)) })
  })
})
after(() => { hubProcess?.kill(); rmSync(dir, { recursive: true, force: true }) })

const cli = (args, env = {}) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: { ...process.env, ...env } })

test('aretuza hub connect, status and disconnect, with a personal token the real hub made', { skip }, () => {
  const home = join(dir, 'cli-home')
  const now = Date.now()
  setCity([row('wc-wisp-c1a1', `${HUB.person}_coder`, now)])
  const env = { ARETUZA_HOME: home, ARETUZA_HUB_TOKEN: HUB.token }
  const connected = cli(['hub', 'connect', HUB.url], env)
  assert.equal(connected.status, 0, connected.stderr)
  assert.match(connected.stdout, /Connected to http:\/\/127\.0\.0\.1:\d+: 1 session/)
  for (const out of [connected.stdout, connected.stderr]) assert.ok(!out.includes(HUB.token), 'the token is never printed')

  const status = cli(['hub'], { ARETUZA_HOME: home })
  assert.equal(status.status, 0, status.stderr)
  assert.ok(status.stdout.includes(HUB.url), status.stdout)
  assert.ok(!status.stdout.includes(HUB.token))

  // A token the hub never made is refused by the hub, and nothing is kept.
  const bad = cli(['hub', 'connect', HUB.url], { ARETUZA_HOME: join(dir, 'cli-bad'), ARETUZA_HUB_TOKEN: 'whub_' + 'b'.repeat(43) })
  assert.notEqual(bad.status, 0)
  assert.match(bad.stderr, /refused the token/)
  assert.ok(!existsSync(join(dir, 'cli-bad', 'hub.json')))

  const gone = cli(['hub', 'disconnect'], { ARETUZA_HOME: home })
  assert.match(gone.stdout, /Forgot the token/)
  assert.ok(!existsSync(join(home, 'hub.json')))
})

test('the board shows the person\'s sessions as the real hub lists them, and no one else\'s', { skip }, async () => {
  const now = Date.now()
  setCity([
    row('wc-wisp-b0a1', `${HUB.person}_coder`, now, { active_bead: 'wf-12' }),
    row('wc-wisp-b0a2', `${HUB.person}_partner`, now - 60e3, { state: 'asleep', reason: 'user-hold', configured_named_session: true }),
    row('wc-wisp-b0a3', 'someoneelse_coder', now),
  ])
  const { startUi } = await import('../src/ui.mjs')
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  const post = async (path, b) => { const r = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: url.slice(0, -1) }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() } }
  try {
    const c = await post('api/hub/connect', { url: HUB.url, token: HUB.token })
    assert.equal(c.status, 200, JSON.stringify(c.body))
    let hubSessions = []
    for (let i = 0; i < 100 && hubSessions.length < 2; i++) {
      const b = await (await fetch(url + 'api/board')).json()
      hubSessions = (b.sessions || []).filter((s) => String(s.id).startsWith('hub:'))
      if (hubSessions.length < 2) await new Promise((r) => setTimeout(r, 100))
    }
    assert.deepEqual(hubSessions.map((s) => [s.id, s.state]).sort(), [['hub:wc-wisp-b0a1', 'working'], ['hub:wc-wisp-b0a2', 'parked']])
    const coder = hubSessions.find((s) => s.id === 'hub:wc-wisp-b0a1')
    assert.equal(coder.hubUrl, `${HUB.url}/sessions/wc-wisp-b0a1`)
    assert.match(coder.title, /wf-12/)
    const d = await post('api/hub/disconnect', {})
    assert.equal(d.status, 200, JSON.stringify(d.body))
  } finally { server.close() }
})

test('after Summon on the hub or Move to hub: the coder the real hub started is found, by the ticket its conversation names', { skip }, async () => {
  // Summon on the hub and Move to hub never call the hub: they make a Linear ticket (a stand-in in their own tests).
  // What they read from the hub is the pickup: the person's sessions, and the start of a new coder's conversation.
  const { fetchHubSessions, fetchHubTranscript } = await import('../src/hub.mjs')
  const { findPickups, startedFor, forgetLooks } = await import('../src/move.mjs')
  const now = Date.now()
  const moved = { identifier: 'HER-4242', at: now - 30e3, branch: 'nils/receipts', defaultBranch: 'main' }
  setCity([
    row('wc-wisp-d0a1', `${HUB.person}_coder`, now - 10e3, { active_bead: 'wf-77' }),
    row('wc-wisp-d0a2', `${HUB.person}_coder`, now - 5e3),
    row('wc-wisp-d0a3', 'someoneelse_coder', now - 5e3),
  ], {
    'wc-wisp-d0a1': [{ type: 'user', uuid: 'u-1', timestamp: iso(now - 9e3), message: { role: 'user', content: 'Work on the ticket HER-4242: show receipts.' } }],
    'wc-wisp-d0a2': [{ type: 'user', uuid: 'u-2', timestamp: iso(now - 4e3), message: { role: 'user', content: 'Work on HER-1.' } }],
    'wc-wisp-d0a3': [{ type: 'user', uuid: 'u-3', timestamp: iso(now - 4e3), message: { role: 'user', content: 'Someone else works on HER-4242.' } }],
  })
  const link = { url: HUB.url, token: HUB.token }
  const sessions = await fetchHubSessions(link)
  assert.deepEqual(sessions.map((s) => s.id).sort(), ['wc-wisp-d0a1', 'wc-wisp-d0a2'])
  for (const s of sessions) {
    assert.equal(s.role, 'coder')
    assert.ok(Number.isFinite(s.createdAt) && Number.isFinite(s.changedAt), 'the times are numbers')
    assert.match(String(s.hostSession), /^[A-Za-z0-9_.-]{1,160}$/, 'each has its id on the host, for its transcript')
  }
  const started = startedFor(moved, sessions, HUB.url)
  assert.equal(started.id, 'wc-wisp-d0a1', 'the first coder started since the ticket')
  assert.equal(started.url, `${HUB.url}/sessions/wc-wisp-d0a1`)

  const text = await fetchHubTranscript(link, sessions.find((s) => s.id === 'wc-wisp-d0a1').hostSession)
  assert.match(text, /HER-4242/, 'the real hub gives the conversation by the session\'s id on the host')
  forgetLooks()
  const found = await findPickups({ 'local-1': moved }, sessions, { transcript: (h) => fetchHubTranscript(link, h.hostSession), now })
  assert.deepEqual(found, [{ id: 'local-1', hubId: 'wc-wisp-d0a1', how: 'conversation' }])
  // Someone else's session is in the city, with a conversation, but not the person's: the hub gives no transcript of it.
  const { sessionIdForName } = await import(pathToFileURL(join(FACTORY, 'src/host-service/session-id.ts')).href)
  const theirs = sessionIdForName('someoneelse_coder-d0a3')
  assert.ok(theirs, 'their session has an id on the host')
  assert.equal(await fetchHubTranscript(link, theirs), '')
})

test('a revoked or made-up token gets the answer Aretuza.Code turns into "refused the token"', { skip }, async () => {
  const { fetchHubSessions } = await import('../src/hub.mjs')
  await assert.rejects(fetchHubSessions({ url: HUB.url, token: 'whub_' + 'c'.repeat(43) }), /refused the token/)
})
