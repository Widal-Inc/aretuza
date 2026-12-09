// Tests for the board's link to a Widal.Factory hub (src/hub.mjs and `aretuza hub`): the address check, how
// the hub's sessions become board sessions, the token kept for the person only and never printed, and the
// board reading a fake hub on this computer. Run: node --test
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtempSync, statSync, existsSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'widal-code-hub-test-'))
process.env.ARETUZA_HOME = join(dir, 'home')
// The tests keep the token in the file, never in the person's keychain.
process.env.ARETUZA_HUB_FILE_STORE = '1'
const hub = await import('../src/hub.mjs')
const run = promisify(execFile)
const TOKEN = 'whub_' + 'a'.repeat(43)

function fakeHub(sessions) {
  const seen = []
  const server = createServer((req, res) => {
    seen.push({ url: req.url, auth: req.headers.authorization })
    if (req.headers.authorization !== `Bearer ${TOKEN}`) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"error":"sign in first"}') }
    if (req.url !== '/api/app/my/sessions') { res.writeHead(404); return res.end() }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ sessions }))
  })
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, seen, url: `http://127.0.0.1:${server.address().port}` })))
}

test('the hub address must use https, except on this computer', () => {
  assert.equal(hub.hubAddress('https://factory.example.com/my-agents'), 'https://factory.example.com')
  assert.equal(hub.hubAddress('http://127.0.0.1:8080'), 'http://127.0.0.1:8080')
  assert.throws(() => hub.hubAddress('http://factory.example.com'), /https/)
  assert.throws(() => hub.hubAddress('factory'), /not an address/)
})

test('the hub\'s sessions become board sessions with their state, task and a link to their page', () => {
  const list = hub.boardSessions([
    { id: 'hq-1', role: 'coder', agent: 'alex_coder', state: 'running', changedAt: 1000, work: 'HER-12' },
    { id: 'hq-2', role: 'partner', agent: 'alex_partner', state: 'paused', standing: true, held: true },
    { id: 'hq-3', role: 'coder', agent: 'alex_coder', state: 'running', needsSignin: true },
    { id: 'hq-4', role: 'coder', agent: 'alex_coder', state: 'paused', gone: true },
    { id: '../evil', role: 'x', state: 'running' },
  ], 'https://factory.example.com')
  assert.deepEqual(list.map((s) => [s.id, s.state]), [['hub:hq-1', 'working'], ['hub:hq-2', 'parked'], ['hub:hq-3', 'asks'], ['hub:hq-4', 'ended']])
  assert.equal(list[0].title, 'Coder on HER-12')
  assert.equal(list[0].agent, 'Widal.Factory')
  assert.equal(list[0].hubUrl, 'https://factory.example.com/sessions/hq-1')
  assert.equal(list[1].title, 'Partner, standing')
  assert.match(list[2].asks[0], /sign in to Claude/i)
  assert.deepEqual(list[0].asks, [])
})

test('the token is checked, kept readable by the person only, never printed, and forgotten on disconnect', async () => {
  const { server, seen, url } = await fakeHub([{ id: 'hq-1', role: 'coder', agent: 'alex_coder', state: 'running' }])
  try {
    const env = { ...process.env, ARETUZA_HOME: join(dir, 'cli-home'), ARETUZA_HUB_TOKEN: TOKEN }
    const out = await run(process.execPath, ['cli/aretuza.mjs', 'hub', 'connect', url], { env })
    assert.match(out.stdout, /Connected to http:\/\/127\.0\.0\.1:\d+: 1 session/)
    assert.ok(!out.stdout.includes(TOKEN) && !out.stderr.includes(TOKEN), 'the token is never printed')
    const file = join(dir, 'cli-home', 'hub.json')
    assert.equal(statSync(file).mode & 0o777, 0o600)
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).token, TOKEN)
    assert.ok(seen.every((r) => r.auth === `Bearer ${TOKEN}`))
    // A wrong token is refused with a sentence the person can act on, and nothing is saved.
    const bad = await run(process.execPath, ['cli/aretuza.mjs', 'hub', 'connect', url], { env: { ...env, ARETUZA_HOME: join(dir, 'cli-bad'), ARETUZA_HUB_TOKEN: 'whub_' + 'b'.repeat(43) } }).catch((e) => e)
    assert.match(bad.stderr, /refused the token/)
    assert.ok(!existsSync(join(dir, 'cli-bad', 'hub.json')))
    // aretuza hub (and aretuza hub status): where it is connected, and how many sessions the hub lists now.
    for (const args of [['hub'], ['hub', 'status']]) {
      const said = await run(process.execPath, ['cli/aretuza.mjs', ...args], { env: { ...env, ARETUZA_HUB_TOKEN: '' } })
      assert.match(said.stdout, /^Connected to http:\/\/127\.0\.0\.1:\d+ since .+: 1 session of yours there now\.\n$/, args.join(' '))
      assert.ok(!said.stdout.includes(TOKEN))
    }
    // A token the hub refuses now (revoked on the hub): the status says so, in words the person can act on.
    const keep = process.env.ARETUZA_HOME
    process.env.ARETUZA_HOME = join(dir, 'cli-refused')
    try { hub.saveHub(url, 'whub_' + 'r'.repeat(43)) } finally { process.env.ARETUZA_HOME = keep }
    const refused = await run(process.execPath, ['cli/aretuza.mjs', 'hub'], { env: { ...env, ARETUZA_HOME: join(dir, 'cli-refused'), ARETUZA_HUB_TOKEN: '' } })
    assert.match(refused.stdout, /^Connected to http:\/\/127\.0\.0\.1:\d+, but: The hub refused the token/)
    const gone = await run(process.execPath, ['cli/aretuza.mjs', 'hub', 'disconnect'], { env })
    assert.match(gone.stdout, /Forgot the token/)
    assert.ok(!existsSync(file))
    assert.match((await run(process.execPath, ['cli/aretuza.mjs', 'hub'], { env })).stdout, /not connected to a Widal\.Factory hub/, 'after disconnect')
  } finally { server.close() }
})

test('the board reads the hub in the background and shows its sessions with the rest', async () => {
  const { server, url } = await fakeHub([{ id: 'hq-9', role: 'coder', agent: 'alex_coder', state: 'running', work: 'HER-99' }])
  try {
    hub.saveHub(url, TOKEN)
    hub.resetHubView()
    const first = hub.hubView()
    assert.equal(first.connected, true)
    for (let i = 0; i < 50 && !hub.hubView().sessions.length; i++) await new Promise((r) => setTimeout(r, 20))
    const later = hub.hubView()
    assert.deepEqual(later.sessions.map((s) => s.id), ['hub:hq-9'])
    assert.equal(later.error, null)
  } finally { server.close(); hub.forgetHub() }
})
