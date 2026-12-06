// Tests for picking a Linear ticket in Summon, and handing a picked ticket to the hub (5 Dec 2026); for the Ask bar's
// answers that name sessions; for the Activity list; and for the Judge that posts its report on the pull request.
// A stand-in for Linear's API and one for the hub answer on free ports of this computer; no real service is asked.
// Run: node --test
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aretuza-code-pick-test-')))
process.env.HOME = join(dir, 'home-folder')
process.env.ARETUZA_HOME = join(dir, 'home')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.ARETUZA_UI_SUMMARIES_PER_HOUR = '0'
process.env.ARETUZA_UI_CI = '0'
process.env.ARETUZA_UI_COURSES = '0'
process.env.ARETUZA_NO_BROWSER = '1'
process.env.ARETUZA_BOARD_ADDRESS = 'http://127.0.0.1:9'
process.env.ARETUZA_KEY_FILE_STORE = '1'
process.env.ARETUZA_HUB_FILE_STORE = '1'
process.env.ARETUZA_AGENT_PATH = join(dir, 'no-agents')
process.env.ARETUZA_TMUX_PATH = join(dir, 'no-tmux')
const page = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')
const HUB_TOKEN = 'whub_' + 'c'.repeat(43)
const LINEAR_KEY = 'lin_api_' + 'p'.repeat(40)

const ISSUES = [
  { id: 'i-1', identifier: 'FT-12', title: 'Add an editorconfig', description: 'Two spaces, LF line ends.', url: 'https://linear.app/example/issue/FT-12', priority: 3, updatedAt: '2026-12-05T20:00:00Z', state: { name: 'Backlog', type: 'backlog' }, team: { id: 't-ft', key: 'FT', name: 'Factory Test' }, assignee: null },
  { id: 'i-2', identifier: 'FT-13', title: 'Fix the README typo', description: '', url: 'https://linear.app/example/issue/FT-13', priority: 4, updatedAt: '2026-12-05T19:00:00Z', state: { name: 'In Progress', type: 'started' }, team: { id: 't-ft', key: 'FT', name: 'Factory Test' }, assignee: { id: 'u-1', name: 'Sam Tester' } },
]
/** A stand-in for Linear's API: the viewer, the person's tickets, a search, one ticket, the states, and the changes. */
function fakeLinear() {
  const calls = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      const b = JSON.parse(raw || '{}')
      calls.push({ query: b.query, variables: b.variables })
      const reply = (o) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
      if (req.headers.authorization !== LINEAR_KEY) { res.writeHead(400); return res.end('{"errors":[{"message":"no","extensions":{"code":"AUTHENTICATION_ERROR"}}]}') }
      if (/assignedIssues/.test(b.query)) return reply({ data: { viewer: { assignedIssues: { nodes: ISSUES.filter((i) => i.assignee) } } } })
      if (/viewer/.test(b.query)) return reply({ data: { viewer: { id: 'u-1', name: 'Sam Tester', email: 'sam@example.com', teams: { nodes: [{ id: 't-ft', key: 'FT', name: 'Factory Test' }] } } } })
      if (/comments\(first/.test(b.query)) return reply({ data: { issue: { comments: { nodes: [{ body: 'A comment of a person', updatedAt: '2026-12-05T23:00:00Z' }, { body: 'Progress of the work on this ticket. The sync keeps this comment up to date.\n\nOpen:\n- wi-x.1 FT-12: Add an editorconfig: waits on sam\\_coder-factory-test\n- wi-x.2 FT-12: Pick the indent: deferred\n\nPull requests:\n- https://github.com/acme/factory-test/pull/4 (wi-x.0), merged as https://github.com/acme/factory-test/commit/abc\n- https://github.com/acme/factory-test/pull/5 (wi-x.1)', updatedAt: '2026-12-06T00:19:38Z' }] } } } })
      if (/issue\(id: \$id\)/.test(b.query)) return reply({ data: { issue: ISSUES.find((i) => i.id === b.variables.id || i.identifier === b.variables.id) || null } })
      if (/issues\(first/.test(b.query)) return reply({ data: { issues: { nodes: ISSUES.filter((i) => i.title.toLowerCase().includes(String(b.variables.q).toLowerCase())) } } })
      if (/states/.test(b.query)) return reply({ data: { team: { states: { nodes: [{ id: 's-back', name: 'Backlog', type: 'backlog', position: 0 }, { id: 's-todo', name: 'Todo', type: 'unstarted', position: 1 }] } } } })
      if (/issueUpdate/.test(b.query)) return reply({ data: { issueUpdate: { success: true } } })
      if (/commentCreate/.test(b.query)) return reply({ data: { commentCreate: { success: true } } })
      if (/issueCreate/.test(b.query)) return reply({ data: { issueCreate: { success: true, issue: { id: 'i-9', identifier: 'FT-99', url: 'https://linear.app/example/issue/FT-99', title: b.variables.input.title } } } })
      reply({ errors: [{ message: 'unknown' }] })
    })
  })
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, calls, url: `http://127.0.0.1:${server.address().port}/graphql` })))
}
function fakeHub() {
  const server = createServer((req, res) => { res.writeHead(req.headers.authorization === `Bearer ${HUB_TOKEN}` ? 200 : 401, { 'content-type': 'application/json' }); res.end(JSON.stringify({ sessions: [] })) })
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, url: `http://127.0.0.1:${server.address().port}` })))
}

test('Summon lists your open tickets and finds others by words or by key; the Coder hands a picked ticket itself to the hub', async () => {
  const lin = await fakeLinear()
  const hub = await fakeHub()
  process.env.ARETUZA_LINEAR_API = lin.url
  const { startUi } = await import('../src/ui.mjs')
  const proj = join(dir, 'factory-test')
  mkdirSync(proj, { recursive: true })
  execFileSync('git', ['-C', proj, 'init', '-q', '-b', 'main'])
  execFileSync('git', ['-C', proj, 'remote', 'add', 'origin', 'https://github.com/acme/factory-test.git'])
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  const get = async (p) => (await fetch(url + p)).json()
  const post = async (p, b = {}) => (await fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).json()
  try {
    assert.match((await get('api/linear/issues')).error, /Connect Linear in Settings first/)
    await post('api/linear/connect', { key: LINEAR_KEY })
    await post('api/hub/connect', { url: hub.url, token: HUB_TOKEN })
    const mine = await get('api/linear/issues')
    assert.equal(mine.mine, true)
    assert.deepEqual(mine.issues.map((i) => i.identifier), ['FT-13'], 'your own open tickets first')
    assert.deepEqual((await get('api/linear/issues?q=editorconfig')).issues.map((i) => [i.identifier, i.state, i.team.key, i.assignee]), [['FT-12', 'Backlog', 'FT', null]])
    assert.deepEqual((await get('api/linear/issues?q=ft-12')).issues.map((i) => i.identifier), ['FT-12'], 'a key finds its ticket')
    assert.ok(lin.calls.every((c) => !/issueUpdate|issueCreate|commentCreate/.test(c.query)), 'finding changes nothing')
    // The Coder on the hub with a picked ticket: the check says what changes, then the ticket itself goes to the hub.
    const body = { class: 'coder', dir: proj, where: 'hub', ticket: 'i-1', inputs: { task: 'FT-12: Add an editorconfig' } }
    const plan = await post('api/summon', { ...body, dry: true })
    assert.equal(plan.handOff.identifier, 'FT-12')
    assert.equal(lin.calls.filter((c) => /issueUpdate/.test(c.query)).length, 0, 'the check sends nothing')
    const r = await post('api/summon', body)
    assert.equal(r.handed, true)
    assert.deepEqual(r.issue.changed, ['assigned to Sam Tester', 'moved from Backlog to Todo'])
    const upd = lin.calls.find((c) => /issueUpdate/.test(c.query))
    assert.deepEqual(upd.variables, { id: 'i-1', input: { assigneeId: 'u-1', stateId: 's-todo' } })
    assert.match(lin.calls.find((c) => /commentCreate/.test(c.query)).variables.input.body, /^Handed to my hub agents from the Aretuza\.Code board, as a Coder: assigned to Sam Tester, moved from Backlog to Todo\.$/)
    assert.equal(lin.calls.filter((c) => /issueCreate/.test(c.query)).length, 0, 'no new ticket')
    assert.equal(JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'ui-hub-summons.json'), 'utf8'))['FT-12'].handed, true, 'the board follows it')
    // What the hub's tracker sync wrote on the ticket: which agent the work waits on, a step parked on a question to
    // the person (deferred), and the steps' pull requests.
    const { hubNoteOf } = await import('../src/linear.mjs')
    assert.deepEqual(await hubNoteOf('FT-12'), { waitsOn: ['sam_coder-factory-test'], asks: 1, prs: [{ url: 'https://github.com/acme/factory-test/pull/4', merged: true }, { url: 'https://github.com/acme/factory-test/pull/5', merged: false }], at: Date.parse('2026-12-06T00:19:38Z') })
    assert.match(page('summon.js'), /Your hub's coder asks you a question about \$\{id\} and waits for your answer\. Answer it on your hub, under My agents, Work/)
    assert.match(page('summon.js'), /Your hub's coder opened a pull request for \$\{id\}\./)
    assert.match(page('summon.js'), /Your hub has \$\{id\} and routed it to \$\{routed\}, but no coder has started in \$\{st\.minutes\} minutes\. That is a problem on the hub/)
    // A ticket that is started already is refused: the hub takes a ticket when it enters Todo.
    assert.match((await post('api/summon', { ...body, ticket: 'i-2' })).error, /FT-13 is In Progress already/)
    // Another class makes a ticket of its own that names the picked one, in its team.
    const scout = await post('api/summon', { class: 'scout', dir: proj, where: 'hub', ticket: 'i-1', inputs: { task: 'How is the code formatted today?' }, dry: true })
    assert.match(scout.ticket.description, /\nFrom the ticket: FT-12 https:\/\/linear\.app\/example\/issue\/FT-12\n/)
    assert.equal(scout.team.key, 'FT')
  } finally { server.close(); lin.server.close(); hub.server.close() }
  const js = page('summon.js')
  assert.match(js, /Start from a Linear ticket <span class="opt">\(optional\)<\/span>/)
  assert.match(js, /placeholder="Search by words, or a key such as HER-123"/)
  assert.match(js, /'Hand it to my hub'/)
  assert.match(js, /It makes no new ticket\./)
})

test('the Ask bar answers in a panel above it, links the sessions it names, and offers questions to start with', () => {
  const ask = page('ask.js')
  assert.match(ask, /export const SUGGESTED = \[/)
  assert.match(ask, /b\.dataset\.act = 'open'; b\.dataset\.id = s\.id/, 'a session it names opens its details')
  assert.match(ask, /acceptNode: \(n\) => \(n\.parentElement\.closest\('a, code, pre, button'\)/, 'never inside a link or code')
  assert.match(ask, /mdToHtml\(x\.answer\)/, 'the answer is escaped Markdown, never markup')
  assert.match(page('index.html'), /<section class="ask-sheet" id="ask-sheet" aria-label="Answers about your sessions" hidden><\/section>/)
  assert.doesNotMatch(page('index.html'), /id="ask-answer"/, 'the answer no longer grows the bar')
  const server = readFileSync(new URL('../src/ui.mjs', import.meta.url), 'utf8')
  assert.match(server, /return \{ answer, cost: r\.total_cost_usd, sessions: named\.slice\(0, 12\)\.map/)
  assert.match(server, /Name each session exactly as its "name" field, so the board can link it\./)
})

test('the Activity list keeps short words of what happened, newest first, counts what is new, and dedupes the same moment', async () => {
  const store = new Map()
  globalThis.localStorage = { getItem: (k) => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)) }
  const { noteActivity, activity, unseen, markSeen, activityHtml, clearActivity } = await import('../src/ui/activity.js')
  noteActivity({ id: 's1', kind: 'permission', title: 'infra waits for your OK', body: 'terraform apply' }, 1000)
  noteActivity({ id: 's1', kind: 'permission', title: 'infra waits for your OK', body: 'terraform apply' }, 20000)
  noteActivity({ id: 'h1', kind: 'hub', title: "Your hub's coder took FT-6", url: 'https://hub.example.com/sessions/h1' }, 30000)
  noteActivity({ id: 'x', kind: 'hub', title: 'evil', url: 'javascript:alert(1)' }, 40000)
  assert.deepEqual(activity().map((x) => x.title), ['evil', "Your hub's coder took FT-6", 'infra waits for your OK'])
  assert.equal(activity()[0].url, null, 'only https links')
  assert.equal(unseen(), 3)
  markSeen(50000)
  assert.equal(unseen(), 0)
  const html = activityHtml()
  assert.match(html, /<span class="act-kind">Waits for your OK<\/span><b class="act-title">infra waits for your OK<\/b>/)
  assert.match(html, /data-act-url="https:\/\/hub\.example\.com\/sessions\/h1"/)
  assert.match(html, /Turn on browser notices/)
  clearActivity()
  assert.match(activityHtml(), /Nothing yet/)
  delete globalThis.localStorage
  assert.match(page('app.js'), /noteActivity\(\{ id: s\.id, kind: s\.permission \? 'permission'/)
})

test('the Judge posts its report as one comment on the pull request and answers with its address; the Warden keeps its report here', async () => {
  const { loadClasses, plainRules, rulesOf } = await import('../src/classes.mjs')
  const { classes } = loadClasses()
  const judge = classes.get('judge')
  assert.ok(judge.agents.claude.allow.includes('Bash(gh pr comment *)') && !judge.agents.claude.deny.includes('Bash(gh pr comment *)'))
  assert.ok(judge.agents.claude.deny.includes('Bash(gh pr review *)') && judge.agents.claude.deny.includes('Bash(gh pr edit *)'), 'it changes nothing else on the pull request')
  assert.match(judge.systemPrompt, /post the whole report as one comment on it, with gh pr comment/)
  assert.match(judge.systemPrompt, /Then answer here in one line only: the address of the comment\. Do not repeat the report here\. When there is no pull request, or the comment is refused, write the report here instead\./)
  const w = plainRules(judge, rulesOf(judge, {}))
  assert.ok(w.may.includes('post its report as one comment on the pull request'))
  assert.ok(w.mayNot.includes('open or change pull requests and issues, or comment other than its one report'))
  // A security finding on a public pull request would be open to anyone: the Warden writes its report here.
  assert.ok(classes.get('warden').agents.claude.deny.includes('Bash(gh pr comment *)'))
})
