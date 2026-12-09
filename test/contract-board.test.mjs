// Contract tests against the real team board of code.widal.com, started on this computer from a checkout of
// Widal-Inc/kestrel-board (scripts/contract/board-server.mjs) on a database in memory, not against a stand-in written
// here: when the board changes what it takes or answers, these fail. The person's approval in the browser is done
// with the board's own test sign-in, which it allows only on this computer.
// They run when ARETUZA_CONTRACT_BOARD names the checkout, with Node 24 or newer, as the Contract workflow does
// (.github/workflows/contract.yml); elsewhere they are skipped with that reason. Run:
//   ARETUZA_CONTRACT_BOARD=<checkout> node --test test/contract-board.test.mjs
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const BOARD_DIR = process.env.ARETUZA_CONTRACT_BOARD
const NODE_MAJOR = Number(process.versions.node.split('.')[0])
const skip = !BOARD_DIR ? 'contract test: set ARETUZA_CONTRACT_BOARD to a checkout of Widal-Inc/kestrel-board to run it'
  : NODE_MAJOR < 24 ? 'contract test: the board needs Node 24 or newer' : false

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const dir = mkdtempSync(join(tmpdir(), 'aretuza-contract-board-test-'))
// Git reads no config of the person who runs the tests.
writeFileSync(join(dir, 'gitconfig'), '')
process.env.GIT_CONFIG_GLOBAL = join(dir, 'gitconfig')
process.env.GIT_CONFIG_NOSYSTEM = '1'
process.env.HOME = join(dir, 'home-folder')
process.env.USERPROFILE = process.env.HOME
process.env.ARETUZA_HOME = join(dir, 'aretuza')
process.env.CLAUDE_CONFIG_DIR = join(process.env.HOME, '.claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.ARETUZA_COWORK_DIR = join(dir, 'cowork')
process.env.ARETUZA_NO_BROWSER = '1'
process.env.ARETUZA_KEY_FILE_STORE = '1'
for (const name of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'GIT_DIR', 'GIT_WORK_TREE']) delete process.env[name]
mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true })

// The server's own output, when it fails to start. Not in CI: this repository's logs are public, and the server's
// code is not.
const shown = (err) => (process.env.CI ? ': its output is not shown in CI (the server is private code); run the test locally to see it' : `:\n${err}`)
let boardProcess
let URL_ // the board's address
before(async () => {
  if (skip) return
  boardProcess = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', join(ROOT, 'scripts/contract/board-server.mjs'), BOARD_DIR], { stdio: ['ignore', 'pipe', 'pipe'] })
  let err = ''
  boardProcess.stderr.on('data', (d) => { err += d })
  URL_ = await new Promise((ok, fail) => {
    let out = ''
    const timer = setTimeout(() => fail(new Error(`the board did not start in 60 seconds${shown(err)}`)), 60e3)
    boardProcess.stdout.on('data', (d) => {
      out += d
      const nl = out.indexOf('\n')
      if (nl >= 0) { clearTimeout(timer); ok(JSON.parse(out.slice(0, nl)).url) }
    })
    boardProcess.on('exit', (code) => { clearTimeout(timer); fail(new Error(`the board stopped (${code})${shown(err)}`)) })
  })
})
after(() => { boardProcess?.kill(); rmSync(dir, { recursive: true, force: true }) })

/** A browser that keeps the board's cookies: the person who approves the link. */
function browser(base) {
  const cookies = new Map()
  const request = async (path, { method = 'GET', form } = {}) => {
    const headers = {}
    if (cookies.size) headers.cookie = [...cookies].map(([k, v]) => `${k}=${v}`).join('; ')
    let body
    if (form) { headers['content-type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString() }
    const res = await fetch(path.startsWith('http') ? path : base + path, { method, headers, body, redirect: 'manual' })
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';')
      const at = pair.indexOf('=')
      cookies.set(pair.slice(0, at).trim(), pair.slice(at + 1).trim())
    }
    return { status: res.status, text: await res.text() }
  }
  return { get: (p) => request(p), post: (p, form) => request(p, { method: 'POST', form }) }
}

/** The person approves the link on the board's page that `aretuza board login` opened, signed in with the test sign-in. */
async function approve(page, { login, org }) {
  const b = browser(URL_)
  const signedIn = await b.get(`/auth/test?login=${encodeURIComponent(login)}&org=${encodeURIComponent(org)}&role=admin`)
  assert.equal(signedIn.status, 303, `the test sign-in: ${signedIn.status}`)
  const shown = await b.get(page)
  assert.equal(shown.status, 200, `the approval page ${page}: ${shown.status}`)
  const code = new URL(page).searchParams.get('code')
  const csrf = /name="csrf" value="([^"]+)"/.exec(shown.text)?.[1]
  assert.ok(csrf, 'the approval page has its CSRF field')
  const team = /name="team" value="([^"]+)"/.exec(shown.text)?.[1] ?? /<option value="([^"]+)" selected/.exec(shown.text)?.[1]
  const done = await b.post('/device', { csrf, code, decision: 'approve', ...(team ? { team } : {}) })
  assert.equal(done.status, 200, `the approval: ${done.status}`)
}

const write = (file, lines) => {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${lines.join('\n')}\n`)
}
const usage = (input, output) => ({ input_tokens: input, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: output, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } })
const call = (id, ts) => JSON.stringify({ type: 'assistant', timestamp: new Date(ts).toISOString(), cwd: '/work/app', sessionId: 's-contract', message: { id, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage: usage(100000, 1000) } })

test('board login through the device flow, a sync, the status, and logout, with a team account on the real board', { skip }, async () => {
  const board = await import('../src/board.mjs')
  const now = Date.now()
  write(join(process.env.CLAUDE_CONFIG_DIR, 'projects', '-work-app', 's-contract.jsonl'), [call('m1', now - 120e3), call('m2', now - 60e3)])
  const lines = []
  const approvals = []
  const first = await board.login(URL_, {
    out: (l) => lines.push(l),
    open: (page) => { approvals.push(approve(page, { login: 'octo', org: 'Acme' })) },
    sleep: async () => { await Promise.all(approvals); await new Promise((r) => setTimeout(r, 50)) },
    name: 'contract-mac',
  })
  assert.match(lines[0], /open http:\/\/127\.0\.0\.1:\d+\/device and enter the code /)
  const saved = board.readBoard()
  assert.equal(saved.url, URL_)
  assert.match(saved.token, /^kbm_/)
  assert.equal(saved.team, 'Acme')
  assert.equal(saved.user, 'octo')
  assert.equal(saved.machine.name, 'contract-mac')
  assert.ok(first, 'the first sync ran')

  // A sync the real board takes: the ingest answers ok, and the board then knows when it last got data.
  const r = await board.sync({ days: 7 })
  assert.ok(r && !r.error, JSON.stringify(r))
  const said = await board.status()
  assert.match(said, /the board knows this computer, last data at /)

  const out = await board.logout()
  assert.ok(!existsSync(board.boardFile()), 'board.json is gone')
  assert.doesNotMatch(out, /could not|did not/i, out)
  // The board forgot the token too: it is refused now.
  const me = await fetch(`${URL_}/api/v1/me`, { headers: { authorization: `Bearer ${saved.token}` } })
  assert.equal(me.status, 401)
})

test('a free account: Library progress goes up and comes back, and the courses come from the real board', { skip }, async () => {
  const board = await import('../src/board.mjs')
  const { LibrarySync, readProgress } = await import('../src/library-sync.mjs')
  const { LibraryCourses } = await import('../src/library-courses.mjs')
  const curriculum = JSON.parse(readFileSync(new URL('../src/library/curriculum.json', import.meta.url), 'utf8'))
  const basics = curriculum.tracks.find((t) => t.id === 'basics').lessons.map((l) => l.id)

  const approvals = []
  await board.login(URL_, {
    out: () => {},
    open: (page) => { approvals.push(approve(page, { login: 'fiona', org: '' })) },
    sleep: async () => { await Promise.all(approvals); await new Promise((r) => setTimeout(r, 50)) },
    name: 'contract-laptop',
  })
  const saved = board.readBoard()
  assert.equal(saved.free, true, 'linked to the free account')

  let t = Date.now()
  const now = () => t
  const sync = new LibrarySync({ now, auto: false })
  const sent = sync.learned({ learned: [basics[0], basics[1]] })
  assert.deepEqual(sent.learned.sort(), [basics[0], basics[1]].sort())
  t += 2500
  assert.equal((await sync.tick()).did, 'write')
  const account = sync.account()
  assert.equal(account.connected, true)
  assert.equal(account.name, 'fiona')
  assert.ok(account.rank && account.rank.lessons === 2, JSON.stringify(account.rank))
  // The board keeps them: a read from the board brings them back.
  const back = await fetch(`${URL_}/api/library/progress`, { headers: { authorization: `Bearer ${saved.token}` } })
  assert.equal(back.status, 200)
  assert.deepEqual((await back.json()).learned.map((l) => l.id).sort(), [basics[0], basics[1]].sort())
  assert.deepEqual(Object.keys(readProgress().learned).sort(), [basics[0], basics[1]].sort())

  // The courses: read from the board this computer is linked to, kept, and shown as from there.
  const courses = new LibraryCourses()
  const read = await courses.refresh()
  assert.equal(read.did, 'read', JSON.stringify(read))
  const view = courses.view({ refresh: false })
  assert.equal(view.from, new URL(URL_).host)
  assert.ok(view.courses.length > 0, 'the board sent courses')
  assert.ok(view.courses.every((c) => typeof c.title === 'string' && /^https:\/\//.test(c.url)))

  await board.logout()
  sync.stop()
})
