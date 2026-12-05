// Tests for the board's Settings page and what it needs (December 2026): no browser window asks anything
// (confirm, alert or prompt), the limits in the top bar after a reset, the top bar that every page shares, the
// Settings page and its server calls (the hub token, the Linear key, the pull requests), the notifications (the
// board's server sends none: the menu bar app and the browser do), and Summon on the hub through a Linear ticket.
// A stand-in for the hub and one for Linear's API answer on free ports of this computer; no notification is ever
// shown, and no test reaches a real server. Every folder is a made-up one. Run: node --test
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'aretuza-code-settings-test-'))
process.env.HOME = join(dir, 'home-folder')
process.env.ARETUZA_HOME = join(dir, 'home')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.ARETUZA_UI_SUMMARIES_PER_HOUR = '0'
process.env.ARETUZA_UI_CI = '0'
process.env.ARETUZA_UI_COURSES = '0'
process.env.ARETUZA_NO_BROWSER = '1'
process.env.ARETUZA_BOARD_ADDRESS = 'http://127.0.0.1:9'
// Keys and tokens go to a file in the made-up tool folder, never to the person's keychain.
process.env.ARETUZA_KEY_FILE_STORE = '1'
process.env.ARETUZA_HUB_FILE_STORE = '1'
// No real agent is ever asked: the board looks for claude, codex and agy only in this empty folder.
process.env.ARETUZA_AGENT_PATH = join(dir, 'no-agents')
assert.ok(!process.env.ARETUZA_HOME.startsWith(join(homedir(), '.aretuza')) && !process.env.ARETUZA_HOME.startsWith(join(homedir(), '.widal')), 'never the real tool folder')

const ui = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')
const HUB_TOKEN = 'whub_' + 'b'.repeat(43)
const LINEAR_KEY = 'lin_api_' + 'k'.repeat(40)

/** A stand-in for a Widal.Factory hub: lists the person's sessions to the right token. */
function fakeHub(sessions = []) {
  const seen = []
  const server = createServer((req, res) => {
    seen.push({ url: req.url, auth: req.headers.authorization })
    if (req.headers.authorization !== `Bearer ${HUB_TOKEN}`) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"error":"no"}') }
    res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ sessions }))
  })
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, seen, url: `http://127.0.0.1:${server.address().port}` })))
}
/** A stand-in for Linear's GraphQL API: knows one key, its viewer, teams and states, and records each call. */
function fakeLinear({ teams = [{ id: 't-1', key: 'ENG', name: 'Engineering' }] } = {}) {
  const calls = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      const b = JSON.parse(raw || '{}')
      calls.push({ auth: req.headers.authorization, query: b.query, variables: b.variables })
      const reply = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
      if (req.headers.authorization !== LINEAR_KEY) return reply({ errors: [{ message: 'Authentication required', extensions: { code: 'AUTHENTICATION_ERROR' } }] }, 400)
      if (/viewer/.test(b.query)) return reply({ data: { viewer: { id: 'u-1', name: 'Sam Tester', email: 'sam@example.com', teams: { nodes: teams } } } })
      if (/states/.test(b.query)) return reply({ data: { team: { states: { nodes: [{ id: 's-back', name: 'Backlog', type: 'backlog', position: 0 }, { id: 's-todo', name: 'Todo', type: 'unstarted', position: 1 }, { id: 's-prog', name: 'In Progress', type: 'started', position: 2 }] } } } })
      if (/issueCreate/.test(b.query)) return reply({ data: { issueCreate: { success: true, issue: { id: 'i-1', identifier: 'ENG-42', url: 'https://linear.app/example/issue/ENG-42', title: b.variables.input.title } } } })
      reply({ errors: [{ message: 'unknown' }] }, 400)
    })
  })
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, calls, url: `http://127.0.0.1:${server.address().port}/graphql` })))
}

// ---- 1. No browser windows
test('no window.confirm, alert or prompt is left anywhere in the board\'s pages', () => {
  const files = []
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(js|html)$/.test(f)) files.push(p) } }
  walk(new URL('../src/ui', import.meta.url).pathname)
  assert.ok(files.length > 10)
  for (const f of files) {
    const text = readFileSync(f, 'utf8').replace(/^\s*\/\/.*$/gm, '')
    assert.doesNotMatch(text, /(^|[^\w.$])(window\.)?(confirm|alert|prompt)\s*\(/m, `${f} calls a window of the browser`)
  }
  // Each question that used one asks in the page now.
  const app = ui('app.js')
  for (const [name, text] of [['Close session', app], ['Log and send', app], ['Send it', app]]) assert.match(text, new RegExp(`askToConfirm\\(\\{[^\\n]*yes: '${name}'`), `${name} asks in the page`)
  for (const page of ['index.html', 'settings.html', 'prs.html']) {
    assert.match(ui(page), /href="\/confirm\.css"/, `${page} has the dialog's styles`)
    assert.equal(ui(page).match(/href="\/confirm\.css"/g).length, 1, `${page} links them once`)
  }
})

test('the page\'s own confirm shows the exact text as text, traps the focus, and Esc cancels while Enter confirms', async () => {
  const { confirmHtml } = await import('../src/ui/confirm.js')
  const html = confirmHtml({ title: 'Send this to shop-api?', lead: 'It is typed into its tab.', text: 'Decision on "<b>x</b>": yes\nsecond line', yes: 'Send it', danger: false })
  assert.match(html, /role|confirm-title/)
  assert.match(html, /<pre class="confirm-text" tabindex="0">Decision on &quot;&lt;b&gt;x&lt;\/b&gt;&quot;: yes\nsecond line<\/pre>/, 'the exact text, escaped, with its line breaks')
  assert.match(html, /data-confirm="no">Cancel<\/button>/)
  assert.match(html, /class="primary" data-confirm="yes">Send it<\/button>/)
  assert.match(confirmHtml({ title: 'Close?', danger: true, yes: 'Close session' }), /class="danger" data-confirm="yes"/)
  const code = ui('confirm.js')
  for (const key of ["'Escape'", "'Enter'", "'Tab'"]) assert.ok(code.includes(`e.key === ${key}`), `${key} is handled`)
  assert.match(code, /showModal\(\)/)
  assert.match(code, /setAttribute\('role', 'alertdialog'\)/)
  assert.match(code, /e\.stopPropagation\(\)/, 'the page\'s own keys never see the keys typed in it')
  assert.match(code, /from\.focus/, 'the focus goes back where it was')
})

// ---- 5. The limits after a reset
test('a limit read before its reset time shows as reset, and a reading after it stays as it is', async () => {
  const { limitLine, limitsNow } = await import('../src/ui/decisions.js')
  const now = Date.parse('2026-12-03T14:00:00Z')
  const clock = (ms) => new Date(ms).toISOString().slice(11, 16)
  const old = { five: { pct: 100, resetsAt: now - 3 * 3600e3, at: now - 4 * 3600e3 }, week: { pct: 97, resetsAt: now + 86400e3, at: now - 4 * 3600e3 } }
  assert.deepEqual(limitLine(old, [{ at: now - 20 * 60e3, pct: 90 }, { at: now - 60e3, pct: 100 }], { now, clock }), { text: '5-hour limit 0%, reset at 11:00 · week 97%', warn: true }, 'reset, no forecast from before it; the week still warns')
  assert.equal(limitLine({ five: old.five, week: { pct: 20 } }, [], { now, clock }).warn, false, 'a reset limit does not warn')
  assert.deepEqual(limitsNow({ five: { pct: 12, resetsAt: now - 60e3, at: now - 30e3 } }, now).five, { pct: 12, resetsAt: now - 60e3, at: now - 30e3 }, 'a reading taken after its reset time is kept')
  assert.equal(limitLine({ five: { pct: 30, resetsAt: now + 3600e3, at: now }, week: { pct: 50, resetsAt: now - 1, at: now - 5e3 } }, [], { now }).text, '5-hour limit 30% · week 0%, reset')
  assert.match(ui('app.js'), /limitsNow\(lim\)\.five/, 'the board keeps no reading from before a reset for the pace')
})

// ---- 6. Summon in the top bar, the way to Settings, and the same top bar on every page
test('the top bar has Summon an agent next to Tower, Library and Pull requests, and the Settings menu links the Settings page', () => {
  const html = ui('index.html')
  const bar = html.slice(html.indexOf('<header class="bar">'), html.indexOf('</header>'))
  const views = bar.indexOf('id="prs-open"'), summon = bar.indexOf('id="summon-open"'), search = bar.indexOf('class="search"')
  assert.ok(views > 0 && summon > views && summon < search, 'right after the three views')
  assert.match(bar, /id="summon-open" data-summon/, 'it opens the same dialog as the door')
  assert.match(bar, /<span class="summon-long">Summon an agent<\/span><span class="summon-short">Summon<\/span>/)
  assert.match(bar, /<a class="set-row" href="\/settings"/)
  assert.match(bar, /id="notify"[^>]*><span>Browser notices<\/span>/, 'the menu turns this browser\'s notices on and off')
  assert.match(ui('style.css'), /\.summon-short \{ display: none; \}/)
})

test('the tower, the Library, the pull requests and Settings share one top bar: Tower, Library, Pull requests with its count, and Summon an agent', () => {
  const pages = { 'index.html': 'tower-view', 'library.html': 'library-open', 'prs.html': 'prs-open', 'settings.html': null }
  for (const [page, current] of Object.entries(pages)) {
    const html = ui(page)
    const bar = html.slice(html.indexOf('<header class="bar'), html.indexOf('</header>'))
    const nav = bar.slice(bar.indexOf('<nav class="views"'), bar.indexOf('</nav>'))
    assert.deepEqual([...nav.matchAll(/<a [^>]*href="([^"]+)"[^>]*>([^<]+)/g)].map((m) => [m[1], m[2].trim()]), [['/', 'Tower'], ['/library', 'Library'], ['/prs', 'Pull requests']], `${page}: the three views, in order`)
    assert.match(nav, /id="prs-open" href="\/prs"[^>]*>Pull requests <b hidden><\/b><\/a>/, `${page}: the count of the pull requests that need you`)
    assert.ok(bar.indexOf('id="summon-open"') > bar.indexOf('</nav>'), `${page}: Summon an agent after the views`)
    assert.match(bar, /<span class="summon-long">Summon an agent<\/span>/, page)
    assert.match(bar, /<canvas class="mark"/, `${page}: the logo`)
    const marked = [...nav.matchAll(/<a [^>]*id="([\w-]+)"[^>]*aria-current="page"/g)].map((m) => m[1])
    assert.deepEqual(marked, current ? [current] : [], `${page}: marks its own view only`)
    assert.ok(!html.includes('/#library'), `${page}: the Library is linked at /library`)
  }
  // Every page that has the bar writes the count; the styles of the bar are shared.
  for (const f of ['app.js', 'library-page.js', 'prs.js', 'settings.js']) assert.match(ui(f), /markPrCount\(/, f)
  for (const f of ['index.html', 'library.html', 'prs.html', 'settings.html']) assert.match(ui(f), /href="\/style\.css"/, f)
  assert.match(ui('style.css'), /\.views a \+ a \{ margin-left: -1px; \}/)
  assert.match(ui('prs.html'), /<a class="bar-link" href="\/settings"/, 'the /prs page links the Settings page')
  assert.match(ui('prs.html'), /href="\/settings#prs">Settings, Pull requests<\/a>/, 'and the settings of the pull requests')
  assert.match(ui('prs.js'), /closest\('\[data-summon\]'\)\) \{ openSummon\(\)/, 'Summon an agent opens the dialog on the /prs page')
})

// ---- 2. The Settings page
test('the Settings page is served at /settings with its eight parts, and its keys and tokens are never shown', async () => {
  const { startUi } = await import('../src/ui.mjs')
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const page = await (await fetch(url + 'settings')).text()
    for (const id of ['team', 'hub', 'linear', 'agents', 'notifications', 'prs', 'board', 'library']) assert.match(page, new RegExp(`<section class="set-card" id="${id}"`), id)
    assert.match(page, /src="\/settings\.js"/)
    const s = await (await fetch(url + 'api/settings')).json()
    assert.equal(s.hub.connected, false)
    assert.equal(s.linear.connected, false)
    assert.deepEqual(s.notify, { nudge: false }, 'the board keeps no notification settings of its own')
    assert.deepEqual(s.prs.settings, { autoTell: { checks: false, review: false }, staleDays: 14 }, 'the board\'s own tells are off until turned on')
    assert.equal(s.contact, 'https://www.widal.com/contact')
    assert.equal(s.team.connect.board, '127.0.0.1:9')
  } finally { server.close() }
  const js = ui('settings.js')
  assert.match(js, /'Team dashboard', host\)/, 'the Team dashboard with code.widal.com under its name')
  assert.match(js, /Talk to us/)
  assert.match(js, /name="token" type="password"/)
  assert.match(js, /name="key" type="password"/)
  assert.doesNotMatch(js, /name="(token|key)"[^>]*value=/, 'a token or key field is never filled in')
  assert.doesNotMatch(js, /S\.(token|key|hubToken|linearKey)\s*=/, 'the page keeps no token or key')
  assert.match(js, /href="\/#summon=\$\{encodeURIComponent\(c\.id\)\}"/, 'each default agent has its Summon link')
  assert.match(ui('app.js'), /function openFromHash\(\)/, 'the board opens Summon or the Library from such a link')
})

test('the hub is connected from Settings as the command does: the token is checked, kept for the person only, never sent back', async () => {
  const { startUi } = await import('../src/ui.mjs')
  const hub = await fakeHub([{ id: 'hq-1', role: 'coder', agent: 'sam_coder', state: 'running' }, { id: 'hq-2', role: 'partner', agent: 'sam_partner', state: 'paused' }])
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  const post = (p, b, origin) => fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json', ...(origin ? { origin } : {}) }, body: JSON.stringify(b) })
  try {
    assert.equal((await post('api/hub/connect', { url: hub.url, token: HUB_TOKEN }, 'https://evil.example')).status, 403, 'another site cannot send a token')
    assert.match((await (await post('api/hub/connect', { url: 'http://factory.example.com', token: HUB_TOKEN })).json()).error, /https/)
    assert.match((await (await post('api/hub/connect', { url: hub.url, token: 'not-a-token' })).json()).error, /starts with whub_/)
    assert.match((await (await post('api/hub/connect', { url: hub.url, token: 'whub_' + 'x'.repeat(43) })).json()).error, /refused the token/)
    const r = await post('api/hub/connect', { url: hub.url, token: HUB_TOKEN })
    const body = await r.text()
    assert.equal(r.status, 200, body)
    assert.ok(!body.includes(HUB_TOKEN), 'the answer never holds the token')
    assert.equal(JSON.parse(body).sessions, 2)
    const file = join(process.env.ARETUZA_HOME, 'hub.json')
    assert.equal(statSync(file).mode & 0o777, 0o600, 'readable by the person only')
    const s = await (await fetch(url + 'api/settings')).text()
    assert.ok(!s.includes(HUB_TOKEN))
    assert.equal(JSON.parse(s).hub.url, hub.url)
    assert.equal(JSON.parse(s).hub.sessions, 2)
    assert.deepEqual(await (await fetch(url + 'api/summon/where')).json().then((w) => w.hub), { connected: true, url: hub.url })
    const off = await (await post('api/hub/disconnect', {})).json()
    assert.equal(off.connected, false)
    assert.equal(existsSync(file), false, 'the token is forgotten')
  } finally { server.close(); hub.server.close() }
})

test('Linear: the key is checked with one read of the viewer, changes nothing, is kept for the person only and never sent back; the team is picked', async () => {
  const lin = await fakeLinear({ teams: [{ id: 't-1', key: 'ENG', name: 'Engineering' }, { id: 't-2', key: 'OPS', name: 'Operations' }] })
  process.env.ARETUZA_LINEAR_API = lin.url
  const { startUi } = await import('../src/ui.mjs')
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  const post = (p, b = {}) => fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
  try {
    assert.match((await (await post('api/linear/connect', { key: 'sk-not-linear' })).json()).error, /starts with lin_api_/)
    assert.equal(lin.calls.length, 0, 'a key of the wrong form is never sent')
    assert.match((await (await post('api/linear/connect', { key: 'lin_api_' + 'z'.repeat(40) })).json()).error, /refused the key/)
    const r = await post('api/linear/connect', { key: LINEAR_KEY })
    const text = await r.text()
    assert.equal(r.status, 200, text)
    assert.ok(!text.includes(LINEAR_KEY), 'the answer never holds the key')
    const v = JSON.parse(text)
    assert.equal(v.name, 'Sam Tester')
    assert.equal(v.team, null, 'two teams: the person picks one')
    assert.ok(lin.calls.every((c) => /^query Viewer/.test(c.query) && !/mutation/.test(c.query)), 'only the viewer is read')
    assert.match((await (await post('api/linear/team', { id: 't-9' })).json()).error, /not one of your teams/)
    assert.equal((await (await post('api/linear/team', { id: 't-2' })).json()).team.key, 'OPS')
    const file = join(process.env.ARETUZA_HOME, 'linear.json')
    assert.equal(statSync(file).mode & 0o777, 0o600)
    const s = await (await fetch(url + 'api/settings')).text()
    assert.ok(!s.includes(LINEAR_KEY))
    assert.equal(JSON.parse(s).linear.team.name, 'Operations')
    assert.equal((await (await post('api/linear/check')).json()).team.key, 'OPS', 'Check again keeps the team')
    assert.equal((await (await post('api/linear/disconnect')).json()).connected, false)
    assert.equal(existsSync(file), false)
  } finally { server.close(); lin.server.close() }
})

// ---- 4. Summon on the hub
/** A made-up repository whose remote origin is on GitHub, so the hub has a repository to work in. */
function githubRepo(name) {
  const proj = join(dir, name)
  mkdirSync(proj, { recursive: true })
  const git = (...a) => execFileSync('git', ['-C', proj, ...a], { stdio: 'ignore' })
  git('init', '-q', '-b', 'main')
  git('remote', 'add', 'origin', `https://github.com/acme/${name}.git`)
  return proj
}
test('Summon on the hub makes one Linear ticket with the class\'s instructions and what it does on the hub, assigned to the person in Todo, after the card', async () => {
  const lin = await fakeLinear({ teams: [{ id: 't-1', key: 'ENG', name: 'Engineering' }, { id: 't-2', key: 'OPS', name: 'Operations' }] })
  const hub = await fakeHub([])
  process.env.ARETUZA_LINEAR_API = lin.url
  const { startUi } = await import('../src/ui.mjs')
  const proj = githubRepo('hub-project')
  const plain = join(dir, 'no-repo')
  mkdirSync(plain, { recursive: true })
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  const post = (p, b = {}) => fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
  const summon = (b) => post('api/summon', { class: 'enricher', dir: proj, inputs: { task: 'How should the login refresh its token?' }, where: 'hub', ...b })
  try {
    assert.match((await (await summon({ dry: true })).json()).error, /Connect your hub in Settings first/)
    await post('api/hub/connect', { url: hub.url, token: HUB_TOKEN })
    const plan = await (await summon({ dry: true })).json()
    assert.equal(plan.where, 'hub')
    assert.equal(plan.repo, 'acme/hub-project')
    assert.equal(plan.defaultBranch, 'main')
    assert.equal(plan.onHub.delivers, 'a pull request with the spec file')
    assert.deepEqual(plan.onHub.writes, ['docs/specs/**'], 'the spec folder is filled in')
    const d = plan.ticket.description
    assert.equal(plan.ticket.title, 'Enricher: How should the login refresh its token?')
    assert.match(d, /\nRepository: acme\/hub-project\n/)
    assert.doesNotMatch(d, /^Branch: /m, 'the hub starts from the default branch, so the ticket names no branch of this Mac')
    assert.match(d, /## The task\n\n[\s\S]*How should the login refresh its token\?/)
    assert.match(d, /## How to work: the Enricher's instructions/)
    // The rules of this Mac (no commit, no push, no pull request) would stop the hub's coder: the ticket has the hub's.
    assert.doesNotMatch(d, /It may not:/)
    assert.match(d, /## On the hub\n\nYou run this as my hub's coder, with my hub's own rules and steps\. Where they differ from the instructions above, the hub's win:\n- Start from the default branch on GitHub, as this ticket says\.\n- Hand back a pull request with the spec file: commit on the branch your hub's step names, push it and open the pull request as the step says, even where the instructions above say not to commit, push or open one\.\n- Keep to the Enricher's job: change only docs\/specs\/\*\*\.\n- When the instructions above say to stop and ask me, ask me the way your hub's rules say \(a question on the step\), and park the step until I answer\.\n- Never merge, release or publish\.\n\naretuza-class: enricher$/)
    assert.ok(!d.includes(proj), 'the folder on this Mac is not in the ticket')
    // The Coder's ticket has no instructions of its own: the hub's coder works its own way.
    const coder = await (await summon({ class: 'coder', inputs: { task: 'Show an error when the password is wrong' }, dry: true })).json()
    assert.doesNotMatch(coder.ticket.description, /## How to work/)
    assert.match(coder.ticket.description, /## On the hub\n\nYou run this as my hub's coder, with my hub's own rules and steps:\n- Start from the default branch on GitHub[\s\S]*- When something is not clear, ask me/)
    // What the hub cannot run, and a folder with no repository on GitHub, are refused before anything is sent.
    assert.match((await (await summon({ class: 'judge', inputs: { pr: '7' }, dry: true })).json()).error, /Your hub does not run the Judge yet\. It works on a change that is not merged yet/)
    assert.match((await (await summon({ dir: plain, dry: true })).json()).error, /Your hub works in a repository on GitHub, and this folder belongs to none/)
    assert.equal(plan.linear.connected, false)
    assert.equal(lin.calls.length, 0, 'the card itself sends nothing')
    assert.match((await (await summon({})).json()).error, /Connect Linear in Settings first/)
    await post('api/linear/connect', { key: LINEAR_KEY })
    await post('api/linear/team', { id: 't-1' })
    const before = lin.calls.length
    assert.match((await (await summon({ description: 'use ghp_' + 'a'.repeat(36) })).json()).error, /looks like a secret/)
    assert.equal(lin.calls.length, before, 'a text with a secret is never sent')
    // The card picks another team for this repository: the ticket goes there, and the board remembers it.
    const r = await (await summon({ title: 'Enricher: the token refresh', description: d, team: 't-2' })).json()
    assert.equal(r.issue.identifier, 'ENG-42')
    assert.equal(r.issue.state, 'Todo')
    const made = lin.calls.find((c) => /issueCreate/.test(c.query))
    assert.deepEqual({ ...made.variables.input, description: '…' }, { teamId: 't-2', title: 'Enricher: the token refresh', description: '…', assigneeId: 'u-1', stateId: 's-todo' })
    assert.equal(made.variables.input.description, d)
    assert.equal(lin.calls.filter((c) => /issueCreate/.test(c.query)).length, 1)
    assert.equal((await (await summon({ dry: true })).json()).team.id, 't-2', 'the next card for this repository starts with that team')
    assert.match((await (await summon({ team: 't-9' })).json()).error, /not one of your teams/)
    assert.equal(JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'ui-hub-summons.json'), 'utf8'))['ENG-42'].class, 'enricher', 'the board keeps the ticket to follow it')
  } finally { server.close(); lin.server.close(); hub.server.close() }
  const js = ui('summon.js')
  assert.match(js, /<legend>Where it runs<\/legend>/)
  assert.match(js, /<span>This Mac<\/span>/)
  assert.match(js, /<span>Your hub<\/span>/)
  assert.match(js, /'Start on my hub'/)
  assert.match(js, /href="\/settings#linear"/)
  assert.match(js, /Your hub picks the repository by the team, not by this folder/)
})

test('after Summon on the hub, the board follows the ticket: no session yet, a coder that started and has not taken it, then the session that took it', async () => {
  const { startUi } = await import('../src/ui.mjs')
  const { writeFileSync } = await import('node:fs')
  const now = Date.now()
  const list = []
  const hub = await fakeHub(list)
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  const post = (p, b = {}) => fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
  const status = async () => (await fetch(url + 'api/summon/hub?ticket=ENG-77')).json()
  try {
    await post('api/hub/connect', { url: hub.url, token: HUB_TOKEN })
    writeFileSync(join(process.env.ARETUZA_HOME, 'ui-hub-summons.json'), JSON.stringify({ 'ENG-77': { identifier: 'ENG-77', url: 'https://linear.app/example/issue/ENG-77', title: 'Coder: the error message', class: 'coder', className: 'Coder', repo: 'acme/shop', at: now - 12 * 60e3 } }))
    assert.match((await (await fetch(url + 'api/summon/hub?ticket=ENG-1')).json()).error, /did not make that ticket/)
    let st = await status()
    assert.equal(st.state, 'waiting')
    assert.equal(st.minutes, 12)
    // A coder of the person started after the ticket, and its fields do not name it yet.
    const { resetHubView } = await import('../src/hub.mjs')
    list.push({ id: 'wi-1', role: 'coder-shop', agent: 'sam_coder-shop', state: 'running', createdAt: now - 11 * 60e3, changedAt: now - 11 * 60e3, hostSession: 'h-1' })
    resetHubView()
    st = await status()
    assert.equal(st.state, 'started')
    assert.equal(st.session.id, 'wi-1')
    assert.equal(st.session.url, `${hub.url}/sessions/wi-1`)
    // Its work names the ticket: it took it, and the tower shows it as the Coder with the ticket in its title.
    list[0].work = 'ENG-77'
    resetHubView()
    st = await status()
    assert.equal(st.state, 'working')
    const b = await (await fetch(url + 'api/board')).json()
    const s = b.sessions.find((x) => x.id === 'hub:wi-1')
    assert.equal(s.cls.id, 'coder')
    assert.equal(s.cls.how, 'hub')
    assert.match(s.title, /^Coder on ENG-77: the error message$/)
  } finally { server.close(); hub.server.close() }
  const js = ui('summon.js')
  assert.match(js, /\/api\/summon\/hub\?ticket=/)
  assert.match(js, /often the Claude account it runs on is at its usage limit/)
  assert.match(js, /Check that Automatic pickup is on/)
})

// ---- 3. Notifications: the menu bar app and the browser, never a script notice from the board's server
test('the board\'s server sends no notification: no osascript notice, no background loop, no notification route', async () => {
  const server = readFileSync(new URL('../src/ui.mjs', import.meta.url), 'utf8')
  assert.equal(existsSync(new URL('../src/board-notify.mjs', import.meta.url)), false, 'the server\'s notifier is gone')
  assert.doesNotMatch(server, /display notification|board-notify|BoardNotifier|notify-send/, 'no script notice from the board\'s server')
  assert.doesNotMatch(server, /board\(\{ watch/, 'no look at the sessions for notices while the page is closed')
  const { startUi } = await import('../src/ui.mjs')
  const { server: http, url } = await startUi({ port: 0, open: false, log: false })
  const post = (p, b = {}) => fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
  try {
    for (const p of ['api/notify', 'api/notify/test']) assert.equal((await post(p, { on: true })).status, 404, `${p} is gone`)
    assert.equal((await (await fetch(url + 'api/board')).json()).notify, undefined, 'the board says nothing about notices of its own')
  } finally { http.close() }
})

test('Settings points to the menu bar app for notifications, keeps the browser\'s switch and test, and says the app keeps its own kinds', async () => {
  const js = ui('settings.js')
  assert.match(js, /scripts\/build-macos-app\.sh<\/code>/, 'how to build the app')
  assert.match(js, /open dist\/Aretuza\.Code\.app<\/code>/, 'and how to start it')
  assert.match(js, /They show as Aretuza\.Code, and a click opens the board at that session/)
  assert.match(js, /Which notifications come is set in the app, not on this page/)
  assert.doesNotMatch(js, /data-kind|api\/notify|System Settings, Notifications, Script Editor/, 'no kinds the board would not use, and no script notices to allow')
  assert.match(js, /onOff\('notify-browser', browserNoticesOn\(\), 'Browser notices'\)/, 'the switch of this browser\'s notices')
  assert.match(js, /Send a test notification<\/button><span class="set-note">It tests this browser's notices only\./)
  assert.match(js, /S\.test\.browser = await testNotice\(\)/, 'the test notice goes through the browser only')
  // The app really keeps its own settings, so the page does not pretend to set them.
  const swift = readFileSync(new URL('../macos/Sources/AretuzaCode/Settings.swift', import.meta.url), 'utf8')
  assert.match(swift, /UserDefaults\.standard/)
  assert.match(swift, /"notify\.\\\(kind\.rawValue\)"/)
  assert.doesNotMatch(swift, /ui\.json/, 'the app does not read the board\'s ui.json')
})

test('a browser notice opens the board at its session: the tower changes #s=<id>, another page goes to the tower', async () => {
  const { sessionLink } = await import('../src/ui/notices.js')
  assert.equal(sessionLink('abc 1', { onTower: true, at: 5 }), '#s=abc%201&at=5')
  assert.equal(sessionLink('abc 1', { at: 5 }), '/#s=abc%201&at=5')
  const code = ui('notices.js')
  assert.match(code, /n\.onclick = \(\) => \{\n\s+window\.focus\(\)/, 'a click brings the board to the front')
  assert.match(code, /if \(onTower\) location\.hash = link\n\s+else location\.href = link/)
  assert.match(ui('app.js'), /sessionNotice\(s\.id, \{[^\n]*\{ onTower: true \}\)/, 'the tower opens it in place')
  assert.match(ui('library-page.js'), /sessionNotice\(s\.id, /, 'the Library page notifies too')
  assert.doesNotMatch(ui('app.js') + ui('library-page.js'), /new Notification\(/, 'every session notice goes through notices.js')
})

test('the settings of the pull requests are on the Settings page, kept by the board\'s server', async () => {
  const js = ui('settings.js')
  assert.match(js, /onOff\('pr-checks', !!a\.checks/)
  assert.match(js, /onOff\('pr-review', !!a\.review/)
  assert.match(js, /<select id="pr-stale">/)
  assert.match(js, /post\('\/api\/prs\/settings', change\)/)
  assert.doesNotMatch(ui('prs.js') + ui('prs-view.js'), /data-pr-setting|settingsBlock/, 'the /prs page no longer holds them')
  const { startUi } = await import('../src/ui.mjs')
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const set = await (await fetch(url + 'api/prs/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ autoTell: { review: true }, staleDays: 21 }) })).json()
    assert.deepEqual(set.settings, { autoTell: { checks: false, review: true }, staleDays: 21 })
    assert.deepEqual((await (await fetch(url + 'api/settings')).json()).prs.settings, set.settings, 'the Settings page reads them back')
    await fetch(url + 'api/prs/settings', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ autoTell: { review: false }, staleDays: 14 }) })
  } finally { server.close() }
})
