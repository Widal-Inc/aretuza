// Tests for the board's Settings page and what it needs (December 2026): no browser window asks anything
// (confirm, alert or prompt), the limits in the top bar after a reset, the Summon button in the top bar, the
// Settings page and its server calls (the hub token, the Linear key, the notifications), the macOS
// notifications of the board's server, and Summon on the hub through a Linear ticket. A stand-in for the hub
// and one for Linear's API answer on free ports of this computer; the notifier is a stand-in, so no real
// notification is ever shown, and no test reaches a real server. Every folder is a made-up one. Run: node --test
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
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
// The board's own look for notifications never runs in these tests; the notifier is tested on its own.
process.env.ARETUZA_UI_NOTIFY = '0'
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
test('no window.confirm, alert or prompt is left anywhere in the board\'s pages, v2 included', () => {
  const files = []
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(js|html)$/.test(f)) files.push(p) } }
  walk(new URL('../src/ui', import.meta.url).pathname)
  assert.ok(files.length > 10)
  for (const f of files) {
    const text = readFileSync(f, 'utf8').replace(/^\s*\/\/.*$/gm, '')
    assert.doesNotMatch(text, /(^|[^\w.$])(window\.)?(confirm|alert|prompt)\s*\(/m, `${f} calls a window of the browser`)
  }
  // Each question that used one asks in the page now.
  const app = ui('app.js'), v2 = ui('v2/v2.js')
  for (const [name, text] of [['Close session', app], ['Log and send', app], ['Send it', app], ['Close session', v2], ['Resume', v2]]) assert.match(text, new RegExp(`askToConfirm\\(\\{[^\\n]*yes: '${name}'`), `${name} asks in the page`)
  for (const page of ['index.html', 'v2/index.html', 'settings.html']) assert.match(ui(page), /href="\/confirm\.css"/, `${page} has the dialog's styles`)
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
  assert.match(ui('v2/v2.js'), /limitsNow\(newest\)/, 'v2 shows the reset too')
})

// ---- 6. Summon in the top bar, and the way to Settings
test('the top bar has Summon an agent next to Tower and Library, and the Settings menu links the Settings page', () => {
  const html = ui('index.html')
  const bar = html.slice(html.indexOf('<header class="bar">'), html.indexOf('</header>'))
  const views = bar.indexOf('id="library-open"'), summon = bar.indexOf('id="summon-open"'), search = bar.indexOf('class="search"')
  assert.ok(views > 0 && summon > views && summon < search, 'right after the two views')
  assert.match(bar, /id="summon-open" data-summon/, 'it opens the same dialog as the door')
  assert.match(bar, /<span class="summon-long">Summon an agent<\/span><span class="summon-short">Summon<\/span>/)
  assert.match(bar, /<a class="set-row" href="\/settings"/)
  assert.match(bar, /id="notify"[^>]*><span>Notifications<\/span>/, 'the menu turns the board\'s own notifications on and off')
  assert.match(ui('tower.css'), /\.summon-short \{ display: none; \}/)
})

// ---- 2. The Settings page
test('the Settings page is served at /settings with its seven parts, and its keys and tokens are never shown', async () => {
  const { startUi } = await import('../src/ui.mjs')
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const page = await (await fetch(url + 'settings')).text()
    for (const id of ['team', 'hub', 'linear', 'agents', 'notifications', 'board', 'library']) assert.match(page, new RegExp(`<section class="set-card" id="${id}"`), id)
    assert.match(page, /src="\/settings\.js"/)
    const s = await (await fetch(url + 'api/settings')).json()
    assert.equal(s.hub.connected, false)
    assert.equal(s.linear.connected, false)
    assert.deepEqual([s.notify.on, s.notify.needs, s.notify.cache, s.notify.hub], [true, true, true, true], 'notifications are on by default')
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
test('Summon on the hub makes one Linear ticket with the class\'s instructions, assigned to the person in Todo, after the card', async () => {
  const lin = await fakeLinear()
  const hub = await fakeHub([])
  process.env.ARETUZA_LINEAR_API = lin.url
  const { startUi } = await import('../src/ui.mjs')
  const proj = join(dir, 'hub-project')
  mkdirSync(proj, { recursive: true })
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  const post = (p, b = {}) => fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
  const summon = (b) => post('api/summon', { class: 'scout', dir: proj, inputs: { task: 'How does the login refresh its token?' }, where: 'hub', ...b })
  try {
    assert.match((await (await summon({ dry: true })).json()).error, /Connect your hub in Settings first/)
    await post('api/hub/connect', { url: hub.url, token: HUB_TOKEN })
    const plan = await (await summon({ dry: true })).json()
    assert.equal(plan.where, 'hub')
    assert.equal(plan.ticket.title, 'Scout: How does the login refresh its token?')
    assert.match(plan.ticket.description, /## The task\n\n[\s\S]*How does the login refresh its token\?/)
    assert.match(plan.ticket.description, /## How to work: the Scout's instructions/)
    assert.match(plan.ticket.description, /It may not:\n- /)
    assert.match(plan.ticket.description, /aretuza-class: scout$/)
    assert.ok(!plan.ticket.description.includes(proj) && !/^Folder: /m.test(plan.ticket.description), 'the folder on this Mac is not in the ticket')
    assert.equal(plan.linear.connected, false)
    assert.equal(lin.calls.length, 0, 'the card itself sends nothing')
    assert.match((await (await summon({})).json()).error, /Connect Linear in Settings first/)
    await post('api/linear/connect', { key: LINEAR_KEY })
    const before = lin.calls.length
    assert.match((await (await summon({ description: 'use ghp_' + 'a'.repeat(36) })).json()).error, /looks like a secret/)
    assert.equal(lin.calls.length, before, 'a text with a secret is never sent')
    const r = await (await summon({ title: 'Scout: the token refresh', description: plan.ticket.description })).json()
    assert.equal(r.issue.identifier, 'ENG-42')
    assert.equal(r.issue.state, 'Todo')
    const made = lin.calls.find((c) => /issueCreate/.test(c.query))
    assert.deepEqual({ ...made.variables.input, description: '…' }, { teamId: 't-1', title: 'Scout: the token refresh', description: '…', assigneeId: 'u-1', stateId: 's-todo' })
    assert.equal(made.variables.input.description, plan.ticket.description)
    assert.equal(lin.calls.filter((c) => /issueCreate/.test(c.query)).length, 1)
  } finally { server.close(); lin.server.close(); hub.server.close() }
  const js = ui('summon.js')
  assert.match(js, /<legend>Run on<\/legend>/)
  assert.match(js, /<b>This Mac<\/b>/)
  assert.match(js, /<b>Hub<\/b>/)
  assert.match(js, /A direct start of a session on the hub comes later/)
  assert.match(js, /href="\/settings#linear"/)
})

// ---- 3. Notifications that arrive
test('the board\'s notices: each once, the first look only learns, a cache 5 minutes from its end, a hub ask, and the rate limit', async () => {
  const { BoardNotifier, eventsOf, combine, noticeScript, macNotify, GAP_SECONDS } = await import('../src/board-notify.mjs')
  let now = Date.parse('2026-12-03T10:00:00Z')
  const sent = []
  const cfg = { on: true, needs: true, cache: true, hub: true }
  const n = new BoardNotifier({ send: async (x) => { sent.push(x); return { sent: true } }, settings: () => cfg, now: () => now })
  const work = (id, extra = {}) => ({ id, name: id, state: 'working', since: now - 60e3, ...extra })
  const T0 = now
  const asks = (id, extra = {}) => ({ id, name: id, state: 'asks', since: T0, lastText: 'I changed the retry. Shall I open the pull request?', ...extra })
  assert.deepEqual(await n.check([asks('old-one')]), [], 'what waits when the board starts is not news')
  now += 3000
  assert.deepEqual(await n.check([asks('old-one'), work('shop')]), [])
  now += 3000
  const one = await n.check([asks('old-one'), asks('shop')])
  assert.equal(one.length, 1)
  assert.equal(sent.at(-1).title, 'Aretuza.Code: shop asks you')
  assert.equal(sent.at(-1).body, 'Shall I open the pull request?')
  now += 30e3
  assert.deepEqual(await n.check([asks('old-one'), asks('shop')]), [], 'never the same notice twice')
  // Two at once come together; one too soon waits for its turn.
  now += 30e3
  const both = await n.check([asks('a', { since: now }), { id: 'b', name: 'b', state: 'yourturn', since: now, actions: [{ text: 'Give the signing key', done: false }] }])
  assert.equal(both.length, 1)
  assert.match(sent.at(-1).title, /2 things need you/)
  now += 5e3
  assert.deepEqual(await n.check([asks('c', { since: now })]), [], 'held: less than 20 seconds since the last')
  now += GAP_SECONDS * 1000
  assert.equal((await n.check([asks('c', { since: now - GAP_SECONDS * 1000 })]))[0].title, 'Aretuza.Code: c asks you', 'sent at its turn')
  // The cache: a session that waits, 4 minutes before its end; none when aretuza nudge covers it, or after the end.
  const warm = { id: 'w', name: 'warm', state: 'yourturn', since: now - 600e3, cacheUntil: now + 4 * 60e3, ctx: 120000, lastText: 'Done.' }
  assert.deepEqual(eventsOf([warm], { now }).map((e) => e.kind), ['needs', 'cache'])
  assert.deepEqual(eventsOf([warm], { now, cacheCovered: () => true }).map((e) => e.kind), ['needs'])
  assert.deepEqual(eventsOf([{ ...warm, cacheUntil: now + 9 * 60e3 }], { now }).map((e) => e.kind), ['needs'])
  assert.match(eventsOf([warm], { now })[1].body, /Answer before .* \(120k tokens\)/)
  // A hub session that asks.
  assert.deepEqual(eventsOf([{ id: 'hub:hq-1', hub: true, name: 'sam coder', state: 'asks', since: now, lastText: 'Waits for you to sign in to Claude.' }], { now }).map((e) => [e.kind, e.title]), [['hub', 'sam coder on the hub asks you']])
  // A kind that is off, or all off: nothing.
  cfg.needs = false
  now += 60e3
  assert.deepEqual(await n.check([asks('d', { since: now })]), [])
  cfg.needs = true; cfg.on = false
  now += 60e3
  assert.deepEqual(await n.check([asks('e', { since: now })]), [])
  cfg.on = true
  // At most 6 in 10 minutes.
  const r = new BoardNotifier({ send: async () => ({ sent: true }), settings: () => cfg, now: () => now })
  await r.check([])
  let out = 0
  for (let i = 0; i < 9; i++) { now += 21e3; out += (await r.check([asks(`s${i}`, { since: now })])).length }
  assert.equal(out, 6)
  assert.match(combine([{ title: 'x asks you', body: 'b' }]).title, /^Aretuza\.Code: x asks you$/)
  assert.equal(noticeScript({ title: 'a "quoted" \\ title', body: 'line\nbreak' }), 'display notification "line break" with title "a \\"quoted\\" \\\\ title" sound name "Glass"')
  assert.deepEqual(await macNotify({ title: 't', body: 'b' }), { sent: false, error: 'not sent in a test' }, 'no real notice in a test')
})

test('the notification settings are kept in the tool folder, and the test notice goes through the board\'s notifier', async () => {
  const { BoardNotifier, notifySettings } = await import('../src/board-notify.mjs')
  const { startUi, useBoardNotifier } = await import('../src/ui.mjs')
  const sent = []
  useBoardNotifier(new BoardNotifier({ send: async (x) => { sent.push(x); return { sent: true } } }))
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  const post = (p, b = {}) => fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
  try {
    assert.deepEqual((await (await post('api/notify', { cache: false, hub: 'yes' })).json()).notify, { on: true, needs: true, cache: false, hub: true }, 'only true or false changes a kind')
    assert.equal(JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'ui.json'), 'utf8')).notify.cache, false)
    assert.equal((await (await post('api/notify', { on: false })).json()).notify.on, false)
    assert.equal(notifySettings().on, false)
    const t = await (await post('api/notify/test')).json()
    assert.deepEqual(t.mac, { sent: true })
    assert.equal(sent.length, 1)
    assert.match(sent[0].title, /a test notification/)
    await post('api/notify', { on: true, cache: true })
  } finally { server.close(); useBoardNotifier(null) }
  assert.match(ui('settings.js'), /System Settings, Notifications, Script Editor/, 'Settings says where macOS lists them')
  assert.match(ui('settings.js'), /Send a test notification/)
})
