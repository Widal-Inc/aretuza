// Tests for the sessions board ("aretuza ui"): how a session's state is read, how a log is read as it
// grows, how a message is cleaned before it is typed, the board from made-up session files, and the
// refusals of the page's server. With made-up home folders. Run: node --test
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'aretuza-code-ui-test-'))
process.env.HOME = join(dir, 'home-folder')
process.env.ARETUZA_HOME = join(dir, 'home')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
// No real agent is ever asked: the board looks for claude, codex and agy only in this folder, which holds a
// made-up claude that answers "auth status" as signed in and starts nothing. Codex and agy are not there.
process.env.ARETUZA_AGENT_PATH = join(dir, 'agents')
mkdirSync(join(dir, 'agents'), { recursive: true })
writeFileSync(join(dir, 'agents', 'claude'), '#!/bin/sh\nif [ "$1" = auth ] && [ "$2" = status ]; then echo \'{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty"}\'; exit 0; fi\nexit 1\n', { mode: 0o755 })
// No summary is ever written in these tests: that would call a model.
process.env.ARETUZA_UI_SUMMARIES_PER_HOUR = '0'
// Nor is GitHub asked about CI.
process.env.ARETUZA_UI_CI = '0'
// Nor code.widal.com for the Library's courses or its Connect button: they would go to a closed port here.
process.env.ARETUZA_UI_COURSES = '0'
process.env.ARETUZA_BOARD_ADDRESS = 'http://127.0.0.1:9'

const { stateOf, cleanMessage, freshState, eat, readLog, board, startUi, projectDir, SESSION_ID, YOUR_TURN_HOURS, summaryKey, summaryPrompt, SUMMARIES_PER_HOUR, repoOfRemote, checksOf, pendingBackground, asksFromText, noteRequest, requestsIn, carriedFlags, withPick, handoff, threadKey } = await import('../src/ui.mjs')

const now = Date.parse('2026-12-01T20:00:00Z')
const line = (o) => JSON.stringify(o) + '\n'

test('a busy session works; an idle one asks when its last message is a question, and is parked after hours', () => {
  assert.equal(stateOf({ status: 'busy', statusUpdatedAt: now - 1000 }, null, now).state, 'working')
  assert.equal(stateOf({ status: 'idle', statusUpdatedAt: now - 60e3 }, { lastText: 'Shall I merge it?' }, now).state, 'asks')
  assert.equal(stateOf({ status: 'idle', statusUpdatedAt: now - 60e3 }, { lastText: 'Merged. CI is green.' }, now).state, 'yourturn')
  assert.equal(stateOf({ status: 'idle', statusUpdatedAt: now - (YOUR_TURN_HOURS + 1) * 3600e3 }, { lastText: 'Done?' }, now).state, 'parked')
})

test('a message is one line without control characters, at most 2,000 characters, and never empty', () => {
  assert.equal(cleanMessage('  go on\nand finish\u0007 '), 'go on and finish')
  assert.equal(cleanMessage('x'.repeat(2000)).length, 2000)
  assert.throws(() => cleanMessage('x'.repeat(2001)), /at most 2000 fit/)
  assert.throws(() => cleanMessage(' \n\t '), /Type what to send/)
})

test('the log gives the title, the last prompt and answer, the steps and the files changed', () => {
  const s = freshState()
  eat(s, JSON.stringify({ type: 'ai-title', aiTitle: 'Fix the login' }))
  eat(s, JSON.stringify({ type: 'user', timestamp: '2026-12-01T19:00:00Z', message: { role: 'user', content: 'Fix the login bug' } }))
  eat(s, JSON.stringify({ type: 'assistant', timestamp: '2026-12-01T19:01:00Z', message: { model: 'claude-sonnet-5-5', content: [{ type: 'tool_use', name: 'Edit', input: { file_path: '/repo/src/login.ts' } }, { type: 'tool_use', name: 'Bash', input: { command: 'npm test', description: 'Run the tests' } }] } }))
  eat(s, JSON.stringify({ type: 'assistant', timestamp: '2026-12-01T19:02:00Z', message: { content: [{ type: 'text', text: 'Fixed. Shall I open a pull request?' }] } }))
  eat(s, JSON.stringify({ type: 'pr-link', prUrl: 'https://github.com/o/r/pull/7', prNumber: '7', prRepository: 'o/r' }))
  eat(s, 'not json')
  assert.equal(s.title, 'Fix the login')
  assert.equal(s.lastPrompt, 'Fix the login bug')
  assert.equal(s.lastText, 'Fixed. Shall I open a pull request?')
  assert.equal(s.model, 'claude-sonnet-5-5')
  assert.deepEqual(s.steps.map((x) => [x.kind, x.what]), [['edit', '/repo/src/login.ts'], ['command', 'Run the tests']])
  assert.deepEqual([...s.files.keys()], ['/repo/src/login.ts'])
  assert.equal(s.prs.size, 1)
})

test('a log is read again only from where it was, as it grows', () => {
  const f = join(dir, 'grow.jsonl')
  writeFileSync(f, line({ type: 'ai-title', aiTitle: 'First' }))
  assert.equal(readLog(f).title, 'First')
  appendFileSync(f, line({ type: 'ai-title', aiTitle: 'Second' }))
  assert.equal(readLog(f).title, 'Second')
  appendFileSync(f, '{"type":"ai-title","aiTitle":"half a li') // a line still being written
  assert.equal(readLog(f).title, 'Second')
})

test('the board finds a running Claude Code session from its record, its log and this tool\'s numbers', async () => {
  const cwd = join(dir, 'project')
  mkdirSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions'), { recursive: true })
  mkdirSync(cwd, { recursive: true })
  mkdirSync(projectDir(cwd), { recursive: true })
  mkdirSync(join(process.env.ARETUZA_HOME, 'sessions'), { recursive: true })
  const id = '11111111-2222-4333-8444-555555555555'
  // This test's own process stands in for the agent, so the record belongs to a process that runs.
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: id, cwd, name: 'project-1', status: 'idle', statusUpdatedAt: Date.now() - 120e3 }))
  writeFileSync(join(projectDir(cwd), `${id}.jsonl`), line({ type: 'ai-title', aiTitle: 'Release notes' }) + line({ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'Which version number do you want?' }] } }))
  const today = new Date().toLocaleDateString('sv-SE')
  writeFileSync(join(process.env.ARETUZA_HOME, 'sessions', `${id}.json`), JSON.stringify({ day: today, cost: 5, dayStart: 2, billing: 'subscription', branch: 'user/abc-12-notes', ticket: 'ABC-12' }))
  // A session that ran today and has ended, with its log in another project folder.
  const gone = '99999999-2222-4333-8444-555555555555'
  writeFileSync(join(process.env.ARETUZA_HOME, 'sessions', `${gone}.json`), JSON.stringify({ day: today, cost: 1, dayStart: 0, at: Date.now() - 600e3 }))
  writeFileSync(join(projectDir(cwd), `${gone}.jsonl`), line({ type: 'user', cwd, message: { content: 'hello' } }))

  const b = await board()
  const s = b.sessions.find((x) => x.id === id)
  assert.ok(s, 'the running session is on the board')
  assert.equal(s.state, 'asks')
  assert.equal(s.name, 'project-1')
  assert.equal(s.title, 'Release notes')
  assert.equal(s.ticket, 'ABC-12')
  assert.equal(s.costToday, 3)
  const e = b.sessions.find((x) => x.id === gone)
  assert.equal(e.state, 'ended')
  assert.equal(e.cwd, cwd, 'the folder of an ended session comes from its log')
  assert.equal(e.resumable, process.platform === 'darwin')
  assert.ok(SESSION_ID.test(gone))
})

test('the page refuses calls from other sites, actions on processes that are not on the board, and bad ids', async () => {
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const post = (path, body, origin = url.slice(0, -1)) => fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) })
    assert.equal((await post('api/nudge', { pid: process.pid, text: 'x' }, 'https://example.com')).status, 403)
    const notAgent = await post('api/nudge', { pid: 1, text: 'hello' })
    assert.equal(notAgent.status, 400)
    assert.match((await notAgent.json()).error, /not an agent session on the board/)
    const badId = await post('api/resume', { id: '../../etc' })
    assert.match((await badId.json()).error, /not a session id/)
    const stillRuns = await post('api/resume', { id: '11111111-2222-4333-8444-555555555555' })
    assert.match((await stillRuns.json()).error, /still runs/)
    const page = await fetch(url)
    assert.equal(page.status, 200)
    assert.match(await page.text(), /Aretuza\.Code/)
    assert.equal((await fetch(url + '../package.json')).status, 404)
    // A done mark is kept for a session's item, and refused for anything that is not one.
    const mark = await post('api/action', { id: '11111111-2222-4333-8444-555555555555', key: 'abcdef012345', done: true })
    assert.deepEqual(await mark.json(), { id: '11111111-2222-4333-8444-555555555555', key: 'abcdef012345', done: true })
    assert.match((await (await post('api/action', { id: 'x', key: 'abcdef012345', done: true })).json()).error, /not an action item/)
  } finally {
    server.close()
  }
})

test('the experimental board v2 is served at /v2, and no path under it reads outside the page folder', async () => {
  const { request } = await import('node:http')
  const { readFileSync } = await import('node:fs')
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const port = new URL(url).port
    // fetch tidies a path before it sends it, so these requests send each path as it is written.
    const get = (path) => new Promise((ok, bad) => request({ host: '127.0.0.1', port, path, headers: { host: `127.0.0.1:${port}` } }, (res) => {
      let text = ''
      res.on('data', (c) => (text += c))
      res.on('end', () => ok({ status: res.statusCode, type: String(res.headers['content-type']), text }))
    }).on('error', bad).end())
    for (const path of ['/v2', '/v2/']) {
      const page = await get(path)
      assert.equal(page.status, 200, path)
      assert.match(page.type, /text\/html/)
      assert.match(page.text, /Experimental: v2 tries new ideas\. The board you know is at <a href="\/">\/<\/a>\./)
    }
    const js = await get('/v2/v2.js')
    assert.equal(js.status, 200)
    assert.match(js.type, /javascript/)
    for (const path of ['/v2/../../package.json', '/v2/%2e%2e/%2e%2e/package.json', '/v2/..%2f..%2fpackage.json', '/v2/....//....//package.json', '/v2/../../src/ui.mjs', '/v2/%2e%2e/%2e%2e/src/ui.mjs']) {
      const r = await get(path)
      assert.equal(r.status, 404, path)
      assert.doesNotMatch(r.text, /"name": "@widal|createServer/, path)
    }
    assert.doesNotMatch((await get('/')).text, /href="\/v2"/, 'the board at / no longer links to v2: the page stays, with no way to it from the menus')
  } finally { server.close() }
  // v2 offers Close session in the same states as the board at /, and the server checks them again.
  const { CLOSABLE } = await import('../src/ui.mjs')
  const v2 = readFileSync(new URL('../src/ui/v2/v2.js', import.meta.url), 'utf8')
  assert.equal(v2.match(/const CLOSABLE = (\[[^\]]*\])/)[1], JSON.stringify(CLOSABLE).replace(/"/g, "'").replace(/,/g, ', '))
})

test('board v2 finds the questions at the end of a long message, the order to answer in, overlaps, loops and the limit forecast', async () => {
  const { questionsOf, queueOrder, overlapsOf, needsYou, stuckOf, forecast } = await import('../src/ui/v2/logic.js')
  const long = 'Some background. '.repeat(60) + 'The address is https://app.example.com/callback. Which option do you want, and when should I switch?'
  assert.deepEqual(questionsOf(long), ['Which option do you want, and when should I switch?'])
  assert.deepEqual(questionsOf('Done. Shall I merge it? Or wait for **review**?'), ['Shall I merge it?', 'Or wait for review?'])
  // An idle session with open items still needs its person; one with every item done does not.
  assert.equal(needsYou({ state: 'parked', actions: [{ text: 'a', done: false }] }), true)
  assert.equal(needsYou({ state: 'parked', actions: [{ text: 'a', done: true }] }), false)
  const t = Date.parse('2026-12-01T20:00:00Z')
  const waiting = [
    { id: 'a', state: 'asks', since: t - 60e3, cacheUntil: t + 40 * 60e3 },
    { id: 'b', state: 'yourturn', since: t - 30 * 60e3, cacheUntil: t + 5 * 60e3 },
    { id: 'c', state: 'yourturn', since: t - 90 * 60e3, cacheUntil: t - 60e3 },
    { id: 'd', state: 'parked', since: t - 9e6, actions: [{ text: 'x', done: false }] },
    { id: 'e', state: 'working', since: t },
  ]
  // The cache that ends first, then the longest wait.
  assert.deepEqual(queueOrder(waiting, t), ['b', 'a', 'd', 'c'])
  const files = (...list) => list.map((file) => ({ file, edits: 1, last: t - 10 * 60e3 }))
  const live = [
    { id: 'p', state: 'working', cwd: '/r/one', repo: 'o/r', branch: 'feat/x', files: files('/r/one/src/a.ts') },
    { id: 'q', state: 'yourturn', cwd: '/r/two', repo: 'o/r', branch: 'feat/y', files: files('/r/two/src/a.ts', '/r/two/src/b.ts') },
    { id: 'r', state: 'working', cwd: '/r/one', repo: 'o/r', branch: 'feat/x', files: [{ file: '/r/one/src/c.ts', edits: 1, last: t - 5 * 3600e3 }] },
    { id: 's', state: 'ended', cwd: '/r/one', repo: 'o/r', branch: 'feat/x', files: files('/r/one/src/a.ts') },
  ]
  // p and q changed src/a.ts in two copies of one repository; p and r share a branch; an ended session counts no more.
  assert.deepEqual(overlapsOf(live, t).map((o) => [o.a, o.b, o.branch, o.files.map((f) => [f.file, f.copy])]), [['p', 'q', null, [['src/a.ts', true]]], ['p', 'r', 'feat/x', []]])
  const ran = (m) => ({ at: t - m * 60e3, kind: 'command', what: 'Run the tests', detail: 'npm test' })
  assert.equal(stuckOf([ran(9), ran(7), ran(5), ran(3)], t).times, 4)
  assert.equal(stuckOf([ran(9), { at: t - 8 * 60e3, kind: 'edit', what: 'a.ts' }, ran(7), ran(5), ran(3)], t), null, 'a test run after each change is progress')
  assert.equal(stuckOf([ran(30), ran(28), ran(26), ran(24)], t), null, 'older than 10 minutes')
  assert.equal(forecast([{ at: t - 20 * 60e3, pct: 40 }, { at: t - 10 * 60e3, pct: 50 }], t), t + 40 * 60e3)
  assert.equal(forecast([{ at: t - 20 * 60e3, pct: 50 }, { at: t - 10 * 60e3, pct: 50 }], t), null)
})

test('a summary is written again only when the session changed its state or moved on for five minutes', () => {
  const at = Date.parse('2026-12-01T20:00:00Z')
  assert.equal(summaryKey({ state: 'working', lastAt: at }), summaryKey({ state: 'working', lastAt: at + 60e3 }))
  assert.notEqual(summaryKey({ state: 'working', lastAt: at }), summaryKey({ state: 'yourturn', lastAt: at }))
  assert.notEqual(summaryKey({ state: 'working', lastAt: at }), summaryKey({ state: 'working', lastAt: at + 301e3 }))
  assert.equal(SUMMARIES_PER_HOUR, 0, 'the tests turn the summaries off')
})

test('the prompt of a summary holds the request, the recent steps, the files and the last message, and asks for three fields', () => {
  const log = freshState()
  eat(log, JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: '/repo/src/login.ts' } }, { type: 'text', text: 'Fixed the login. Shall I open a pull request?' }] } }))
  const p = summaryPrompt({ title: 'Login', state: 'asks', since: Date.now() - 120e3, project: 'repo', prs: [] }, log, 'Fix the login bug where the session expires')
  for (const want of ['Fix the login bug where the session expires', 'edit: /repo/src/login.ts', 'src/login.ts', 'Shall I open a pull request?', '"goal"', '"done"', '"now"', '"explain"', 'knows little about software', 'never a bare command']) assert.ok(p.includes(want), want)
})

test('a Claude Code process that is not an interactive session, such as a summary being written, is not on the board', async () => {
  const cwd = join(dir, 'project')
  mkdirSync(cwd, { recursive: true })
  const id = '22222222-2222-4333-8444-555555555555'
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: id, cwd, kind: 'print', status: 'busy' }))
  assert.equal((await board()).sessions.some((x) => x.id === id), false)
})

test('the GitHub repository comes from the remote address, in its https and ssh forms', () => {
  assert.equal(repoOfRemote('https://github.com/Widal-Inc/aretuza.git\n'), 'Widal-Inc/aretuza')
  assert.equal(repoOfRemote('git@github.com:owner/repo.git'), 'owner/repo')
  assert.equal(repoOfRemote('https://github.com/owner/repo'), 'owner/repo')
  assert.equal(repoOfRemote('https://gitlab.com/owner/repo.git'), null)
  assert.equal(repoOfRemote(''), null)
})

test('the checks of a pull request are counted as passing, failing and still running, with the failing names', () => {
  const c = checksOf([
    { name: 'test', conclusion: 'SUCCESS', status: 'COMPLETED' },
    { name: 'lint', conclusion: 'FAILURE', status: 'COMPLETED' },
    { name: 'build', status: 'IN_PROGRESS' },
    { context: 'deploy/preview', state: 'SUCCESS' },
    { name: 'docs', conclusion: 'SKIPPED' },
  ])
  assert.deepEqual(c, { pass: 3, fail: 1, running: 1, failing: ['lint'] })
  assert.deepEqual(checksOf(undefined), { pass: 0, fail: 0, running: 0, failing: [] })
})

test('a session that ended its turn with background work running does not wait for its person, unless it asks', () => {
  const log = freshState()
  const at = new Date(Date.now() - 600e3).toISOString()
  eat(log, JSON.stringify({ type: 'assistant', timestamp: at, message: { content: [{ type: 'tool_use', id: 'tu1', name: 'Bash', input: { command: 'sleep 1500; ./refresh.sh', description: 'Refresh the dashboard in 25 minutes', run_in_background: true } }, { type: 'tool_use', id: 'tu2', name: 'Monitor', input: { description: 'Wait for the deploy' } }] } }))
  eat(log, JSON.stringify({ type: 'user', timestamp: at, message: { content: [{ type: 'tool_result', tool_use_id: 'tu1', content: 'Command running in background with ID: b1abc. Output is being written to: /tmp/x' }, { type: 'tool_result', tool_use_id: 'tu2', content: 'Monitor started (task b2def, expires in 10m)' }] } }))
  eat(log, JSON.stringify({ type: 'assistant', timestamp: at, message: { content: [{ type: 'text', text: 'The refresh runs in 25 minutes.' }] } }))
  assert.deepEqual(pendingBackground(log).map((b) => b.what), ['Refresh the dashboard in 25 minutes', 'Wait for the deploy'])
  const idle = { status: 'idle', statusUpdatedAt: now - 60e3 }
  assert.equal(stateOf(idle, log, now).state, 'background')
  // One ends with a task notification, the other is stopped.
  // A notice that arrives during a turn is written as a queue operation.
  eat(log, JSON.stringify({ type: 'queue-operation', operation: 'enqueue', content: '<task-notification>\n<task-id>b1abc</task-id>\n<output-file>/tmp/b1abc.output</output-file>\n<status>completed</status>\n</task-notification>' }))
  eat(log, JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: '{"message":"Successfully stopped task: b2def (wait)"}' }] } }))
  assert.deepEqual(pendingBackground(log), [])
  assert.equal(stateOf(idle, log, now).state, 'yourturn')
  // A question still needs the person, background work or not.
  const asks = freshState()
  eat(asks, JSON.stringify({ type: 'assistant', message: { content: [{ type: 'tool_use', id: 't', name: 'Bash', input: { command: 'x', run_in_background: true } }, { type: 'text', text: 'Shall I merge?' }] } }))
  eat(asks, JSON.stringify({ type: 'user', timestamp: at, message: { content: [{ type: 'tool_result', tool_use_id: 't', content: 'Command running in background with ID: b9' }] } }))
  assert.equal(stateOf(idle, asks, now).state, 'asks')
})

test('background work older than six hours counts no more', () => {
  const log = freshState()
  const old = new Date(Date.now() - 7 * 3600e3).toISOString()
  eat(log, JSON.stringify({ type: 'assistant', timestamp: old, message: { content: [{ type: 'tool_use', id: 'a', name: 'Bash', input: { command: 'x', description: 'Wait for the build', run_in_background: true } }] } }))
  eat(log, JSON.stringify({ type: 'user', timestamp: old, message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: 'Command running in background with ID: bold' }] } }))
  assert.deepEqual(pendingBackground(log), [])
})

test('the things a message asks the person for are read from its "Waiting on you" line', () => {
  const text = '1. Done: release runs and CI on main are green again.\n2. Waiting on you: the two AWS alert confirmations sent to ops@ (probably held in the group\'s pending messages, or say the word and I subscribe you instead), the Slack app token, and the spend source keys.\n3. Left for me: the alert test.'
  assert.deepEqual(asksFromText(text), [
    "the two AWS alert confirmations sent to ops@ (probably held in the group's pending messages, or say the word and I subscribe you instead)",
    'the Slack app token',
    'the spend source keys',
  ])
  assert.deepEqual(asksFromText('**Needs from you:** approve the deploy.'), ['approve the deploy'])
  assert.deepEqual(asksFromText('All done, nothing left.'), [])
})

test('the board keeps the start and the end of a long last message, where its question is, and closes a cut code block', async () => {
  const { keepEnds, LAST_TEXT_MAX, LAST_TEXT_HEAD } = await import('../src/ui.mjs')
  const { questionsOf } = await import('../src/ui/v2/logic.js')
  assert.deepEqual(keepEnds('  Fixed.\nShall I open a pull request? '), { text: 'Fixed. Shall I open a pull request?', cut: false })
  assert.deepEqual(keepEnds(null), { text: '', cut: false })
  const question = 'Should I change the report in place, or add a new report in Pacific time and keep the old one until the end of the quarter?'
  const long = 'I looked at the monthly revenue report. It groups orders by the server time, which is UTC.\n\n' + 'Here is more background on the query and the job. '.repeat(60) + '\n\n' + question
  const r = keepEnds(long)
  assert.equal(r.cut, true)
  assert.ok(r.text.length <= LAST_TEXT_MAX, `${r.text.length} characters`)
  const [start, end] = r.text.split(' … ')
  assert.ok(start.startsWith('I looked at the monthly revenue report. It groups orders by the server time, which is UTC.'), 'the start of the message')
  assert.ok(start.length <= LAST_TEXT_HEAD && /\.$/.test(start), 'whole sentences, at most 300 characters')
  assert.ok(r.text.endsWith(question), 'the question at the end is kept')
  assert.deepEqual(questionsOf(r.text), [question], 'the page finds the question in what the board carries')
  // The end starts with a whole sentence.
  assert.match(end, /^Here is more background/)
  // A first sentence longer than the start's room: no start, only the mark and the end.
  const noStart = keepEnds('a'.repeat(LAST_TEXT_HEAD + 50) + ' and more. ' + 'Word after word. '.repeat(120) + 'Is this right?')
  assert.match(noStart.text, /^… Word after word\./)
  assert.match(noStart.text, /Is this right\?$/)
  // A code block cut in two is opened again, so a page that drops code blocks drops only code, never the question.
  const code = 'Here is the change.\n```js\n' + 'const a = 1 // a line of code\n'.repeat(80) + '```\nDid that help? Which file should I change next?'
  const c = keepEnds(code)
  assert.equal((c.text.match(/```/g) || []).length % 2, 0, 'the fences pair up')
  assert.deepEqual(questionsOf(c.text).map((q) => q.replace(/^… /, '')), ['Did that help?', 'Which file should I change next?'])

  // On the board: a session without a summary whose long message has its question at the end and a "Waiting on
  // you" line in the middle. The page gets the start and the end, the items from that line, and the whole text
  // from /api/session/<id>.
  const { spawn } = await import('node:child_process')
  const id = '66666666-2222-4333-8444-555555555555'
  const cwd = join(dir, 'long-message-project')
  mkdirSync(projectDir(cwd), { recursive: true })
  mkdirSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions'), { recursive: true })
  const child = spawn('sleep', ['120'], { detached: true, stdio: 'ignore' })
  const text = 'The report groups orders by UTC.\n\n' + 'More background on the job. '.repeat(30) + '\n\nWaiting on you: the finance contact, and the old report file.\n\n' + 'Even more background on the dashboard. '.repeat(30) + '\n\n' + question
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${child.pid}.json`), JSON.stringify({ pid: child.pid, sessionId: id, cwd, name: 'long-message', status: 'idle', statusUpdatedAt: Date.now() - 60e3, kind: 'interactive' }))
  writeFileSync(join(projectDir(cwd), `${id}.jsonl`), line({ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text }] } }))
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const s = (await (await fetch(url + 'api/board')).json()).sessions.find((x) => x.id === id)
    assert.equal(s.state, 'asks')
    assert.equal(s.lastTextCut, true)
    assert.ok(s.lastText.length <= LAST_TEXT_MAX)
    assert.match(s.lastText, /^The report groups orders by UTC\. More background on the job\.[^…]* … /)
    assert.ok(s.lastText.endsWith(question))
    assert.deepEqual(s.actions.map((a) => a.text), ['the finance contact', 'the old report file'], 'the "Waiting on you" line is read from the whole message')
    assert.equal((await (await fetch(url + `api/session/${id}`)).json()).lastText, text, 'the whole message, as written')
  } finally {
    server.close()
    child.kill()
  }
})

test('the prompt of a summary asks for the things the person must do, and never an invented one', () => {
  const p = summaryPrompt({ title: 'x', state: 'yourturn', prs: [] }, freshState(), 'goal')
  assert.ok(p.includes('"asks"'))
  assert.match(p, /never invent one/)
})

test('the requests of a session are its typed prompts and the messages sent while it worked, never notices', () => {
  const t = '2026-12-02T18:00:00Z'
  const lines = [
    { type: 'user', timestamp: t, message: { content: 'Build the requests lane' } },
    { type: 'queue-operation', operation: 'enqueue', timestamp: t, content: 'Also split off threads' },
    { type: 'attachment', timestamp: t, attachment: { type: 'queued_command', prompt: 'Also split off threads' } },
    { type: 'user', timestamp: t, message: { content: [{ type: 'text', text: '<task-notification>done</task-notification>' }] } },
    { type: 'user', timestamp: t, isSidechain: true, message: { content: 'a helper prompt' } },
    { type: 'user', timestamp: t, message: { content: [{ type: 'tool_result', content: 'ok' }] } },
    { type: 'user', timestamp: t, message: { content: [{ type: 'text', text: 'How do we route to models?' }] } },
  ].map((o) => JSON.stringify(o))
  const list = requestsIn(lines)
  assert.deepEqual(list.map((r) => r.text), ['Build the requests lane', 'Also split off threads', 'How do we route to models?'])
  assert.equal(list[0].at, Date.parse(t))
  noteRequest(list, '   ', null)
  noteRequest(list, 'Caveat: the messages below were generated', null)
  assert.equal(list.length, 3)
})

test('a split session keeps how the first one asks for permission and its extra folders, never its prompt or model', () => {
  assert.deepEqual(carriedFlags('claude --dangerously-skip-permissions --model opus --resume abc --add-dir /tmp/x Fix it'), ['--dangerously-skip-permissions', '--add-dir', '/tmp/x'])
  assert.deepEqual(carriedFlags('claude --permission-mode plan'), ['--permission-mode', 'plan'])
  assert.deepEqual(withPick(['--chrome'], { model: 'sonnet', effort: 'high' }), ['--chrome', '--model', 'sonnet', '--effort', 'high'])
  assert.deepEqual(withPick([], { model: '', effort: '' }), [])
  assert.throws(() => withPick([], { model: 'opus; rm -rf ~' }), /not a model name/)
  assert.throws(() => withPick([], { effort: 'huge' }), /effort is one of/)
})

test('the first prompt of a split session names the thread, what was asked about it, the files and the pull requests', () => {
  const s = { name: 'board', project: 'aretuza-code', cwd: '/repo', branch: 'feature/x', summary: { goal: 'Ship the board', done: 'Summaries work' }, files: [{ file: 'src/ui.mjs' }], prs: [{ url: 'https://github.com/o/r/pull/9' }] }
  const p = handoff(s, { title: 'Split off threads', status: 'in_progress', next: 'the page', requests: ['Also split off threads'] })
  for (const want of ['"board"', 'folder /repo, branch feature/x', 'Thread: Split off threads', 'State: in progress; left: the page', 'Ship the board', 'Summaries work', '- Also split off threads', 'src/ui.mjs', 'pull/9', 'say in two lines']) assert.ok(p.includes(want), want)
})

test('a split is refused for a bad id, a session that is not on the board, and a thread the summary does not hold', async () => {
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const post = (body) => fetch(url + 'api/split', { method: 'POST', headers: { 'content-type': 'application/json', origin: url.slice(0, -1) }, body: JSON.stringify(body) }).then((r) => r.json())
    assert.match((await post({ id: '../x', key: 'k' })).error, /not a session id/)
    assert.match((await post({ id: '77777777-2222-4333-8444-555555555555', key: 'k' })).error, /not on the board/)
    // The session of the board test is on the board, but has no summary and so no threads.
    assert.match((await post({ id: '11111111-2222-4333-8444-555555555555', key: 'k' })).error, /not in the session's summary/)
  } finally {
    server.close()
  }
})

test('a thread keeps its key when a new summary words its title another way', () => {
  const a = { title: 'Write two-line tea poem into poem.txt', requests: ['Second request, for later: write a poem', 'Make it rhyme'] }
  const b = { title: 'Write a two-line tea poem into poem.txt', requests: ['Second request, for later: write a poem'] }
  assert.equal(threadKey(a), threadKey(b))
  assert.notEqual(threadKey({ title: 'One' }), threadKey({ title: 'Two' }))
})

test('the tower paints every state of a session, and a session keeps its look', async () => {
  const { paintRoom, lookOf, W, H } = await import('../src/ui/tower.js')
  const calls = []
  const ctx = { fillStyle: '', clearRect() {}, fillRect(x, y, w, h) { calls.push([this.fillStyle, x, y, w, h]) } }
  for (const state of ['working', 'background', 'asks', 'yourturn', 'parked', 'ended']) {
    for (const frame of [0, 7]) paintRoom(ctx, { state, agent: 'Claude Code', seed: 'abc', cache: 30 }, frame)
  }
  assert.ok(calls.length > 1000)
  assert.ok(calls.every(([, x, y]) => x >= -8 && x < W + 8 && y >= -8 && y < H + 8), 'everything is drawn inside the room')
  assert.deepEqual(lookOf('same-id', 'Codex'), lookOf('same-id', 'Codex'))
  assert.notDeepEqual(lookOf('same-id', 'Codex').robe, lookOf('same-id', 'Claude Code').robe, 'the robe shows the agent')
})

test('a working room shows its step on the desk, and the Library and the spire are drawn inside their canvas', async () => {
  const { paintRoom, paintLibrary, paintSpire, W, H } = await import('../src/ui/tower.js')
  const recorder = (calls) => ({ fillStyle: '', clearRect() {}, fillRect(x, y, w, h) { calls.push([this.fillStyle, x, y, w, h]) } })
  const room = (step) => { const calls = []; paintRoom(recorder(calls), { state: 'working', agent: 'Codex', seed: 'same', cache: 20, step }, 0); return JSON.stringify(calls) }
  const kinds = ['command', 'edit', 'read', 'search', 'subagent', 'web', 'tool']
  assert.equal(new Set([...kinds, undefined].map(room)).size, kinds.length + 1, 'each kind of step has its own desk, and no step has a plain one')
  assert.equal(room('something new'), room(undefined), 'a kind of step the tower does not know gets the plain desk')
  const canvas = (calls) => { const ctx = recorder(calls); return { width: 48, height: 36, getContext: () => ctx } }
  const inside = (calls, c) => calls.every(([, x, y, w, h]) => x >= 0 && y >= 0 && x + w <= c.width && y + h <= c.height)
  const few = [], many = [], spire = []
  const a = canvas(few), b = canvas(many), s = canvas(spire)
  paintLibrary(a)
  paintLibrary(b, { books: 40, frame: 3 })
  paintSpire(s)
  assert.deepEqual([a.width, a.height], [W, H], 'the Library is the size of a room')
  assert.ok(few.length > 500 && inside(few, a) && inside(many, b) && inside(spire, s))
  assert.ok(many.filter(([c]) => c === '#ecd27e').length > few.filter(([c]) => c === '#ecd27e').length, 'more of its own books show more gold bands')
})

test('no click on the page is caught by an attribute that the page body carries', async () => {
  const { readFileSync } = await import('node:fs')
  const app = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8')
  const bodyKeys = [...app.matchAll(/document\.body\.dataset\.(\w+)/g)].map((m) => m[1].replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`))
  assert.ok(bodyKeys.includes('motion'))
  for (const key of bodyKeys) assert.ok(!app.includes(`closest('[data-${key}]')`), `a click handler matches data-${key}, which the body carries, so every click would match it`)
})

test('the hint above a room shows in full: no line limit on its padded box, and the floor keeps room for the tallest hint', async () => {
  const { readFileSync } = await import('node:fs')
  const css = readFileSync(new URL('../src/ui/tower.css', import.meta.url), 'utf8')
  const app = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8')
  // The body of the rule that starts a line with this selector.
  const rule = (selector) => { const at = css.indexOf(`\n${selector} {`); return at < 0 ? '' : css.slice(at, css.indexOf('}', at)) }
  // A line limit on a box with padding shows a part of the next line in the padding, and "overflow: hidden" cuts the tail off.
  assert.ok(rule('.bubble'), 'the hint has a rule in tower.css')
  assert.ok(!/line-clamp|overflow:\s*hidden/.test(rule('.bubble')), 'the hint box itself has no line limit')
  const lines = Number(rule('.bubble > span').match(/-webkit-line-clamp:\s*(\d+)/)?.[1])
  assert.ok(lines >= 6, 'the text holds an instruction of 16 words and "(and 2 more)", which is five lines')
  assert.ok(app.includes('<p class="bubble"><span>'), 'the page puts the text in its own element')
  // The hint stands outside the flow of the page, so the page measures it and the floor keeps the room.
  assert.ok(/padding-top:[^;]*var\(--hint/.test(rule('.f-needs .rooms')) && /row-gap:[^;]*var\(--hint/.test(rule('.f-needs .rooms')))
  assert.ok(app.includes("setProperty('--hint'") && /mountTower\([^\n]*fitHints\(\)/.test(app), 'the room is measured after every drawing of the tower')
})

test('the tower has a place for the message form, and a form that is typed in is never written over', async () => {
  const { readFileSync } = await import('node:fs')
  const app = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8')
  const between = (from, to) => app.slice(app.indexOf(from), app.indexOf(to, app.indexOf(from)))
  const panel = between('function detailPanel()', '\nfunction typedForm()')
  const tower = between('function room(s)', '\nfunction header()')
  // A room of the tower holds no form, so "Write a message" needs the form in the details panel.
  assert.ok(!tower.includes('nudgeBox('), 'a room of the tower draws no message form')
  assert.ok(panel.includes('${nudgeBox(s)}'), 'the details panel draws it')
  // The details are read again every few seconds: the panel stays as it is while a form in it is typed in.
  assert.ok(/const typed = typedForm\(\)\s*\n\s*if \(typed && el\.contains\(typed\)[^\n]*\) return/.test(panel))
  assert.ok(panel.indexOf('typedForm()') < panel.indexOf('el.innerHTML ='), 'the check comes before the panel is written')
})

test('the markup of the page has no stray quote mark at the start of a line', async () => {
  const { readFileSync } = await import('node:fs')
  const app = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8')
  assert.deepEqual(app.split('\n').map((l, i) => [i + 1, l]).filter(([, l]) => /^"\s+</.test(l)), [], 'a line of markup starts with a lone quote mark')
})

test('the board refuses a page that reaches it under another name than this computer\'s address', async () => {
  const { request } = await import('node:http')
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const port = new URL(url).port
    const get = (host) => new Promise((ok) => request({ host: '127.0.0.1', port, path: '/api/board', headers: { host } }, (res) => { res.resume(); ok(res.statusCode) }).end())
    assert.equal(await get(`127.0.0.1:${port}`), 200)
    assert.equal(await get(`localhost:${port}`), 200)
    assert.equal(await get(`evil.example.com:${port}`), 403)
    assert.equal(await get('evil.example.com'), 403)
  } finally { server.close() }
})

test('the board closes only a session that waits for you and runs nothing of its own', async () => {
  const { closeRefusal, CLOSABLE } = await import('../src/ui.mjs')
  for (const state of ['yourturn', 'asks', 'parked']) assert.equal(closeRefusal({ pid: 42, state }), null, state)
  assert.match(closeRefusal({ pid: 42, state: 'working' }), /working/)
  assert.match(closeRefusal({ pid: 42, state: 'background' }), /background/)
  assert.ok(closeRefusal({ pid: 42, state: 'ended' }))
  assert.ok(closeRefusal({ pid: 42, state: 'yourturn', hub: true }), 'a session on the hub is not closed from this computer')
  assert.ok(closeRefusal({ state: 'yourturn' }), 'no process, nothing to close')
  assert.ok(closeRefusal(undefined))
  // The page offers the button in the same states that the server accepts.
  const { readFileSync } = await import('node:fs')
  const app = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8')
  assert.equal(app.match(/const CLOSABLE = (\[[^\]]*\])/)[1], JSON.stringify(CLOSABLE).replace(/"/g, "'").replace(/,/g, ', '))
})

test('the board refuses to close a process that is not a session on it', async () => {
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const r = await fetch(`${url}api/close`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pid: process.pid }) })
    const body = await r.json()
    assert.match(body.error, /not a running agent session/)
  } finally { server.close() }
})

// ---- The Library: the lessons that ship with the tool, the field notes, and the private shelf.
test('the Library serves the lessons with the credit to the course, the field notes and the shelf marked private', async () => {
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const r = await fetch(url + 'api/library')
    assert.equal(r.status, 200)
    const lib = await r.json()
    assert.deepEqual(lib.curriculum.tracks.map((t) => t.id), ['basics', 'practice', 'advanced'])
    assert.equal(lib.curriculum.tracks.flatMap((t) => t.lessons).length, 21)
    assert.equal(lib.curriculum.source.instructor, 'Mihail Eric')
    assert.match(lib.curriculum.source.course, /CS146S/)
    assert.equal(lib.curriculum.source.url, 'https://themodernsoftware.dev')
    assert.ok(Array.isArray(lib.fieldNotes))
    assert.equal(lib.shelf.private, true)
  } finally { server.close() }
})

test('the lessons have no em or en dash, only https links, and each waits only for lessons before it', async () => {
  const { readFileSync } = await import('node:fs')
  const raw = readFileSync(new URL('../src/library/curriculum.json', import.meta.url), 'utf8')
  assert.ok(!/[\u2013\u2014]/.test(raw), 'no en or em dash')
  const c = JSON.parse(raw)
  const urls = [c.source.url, ...c.tracks.flatMap((t) => t.lessons.flatMap((l) => l.links.map((k) => k.url)))]
  assert.ok(urls.length > 21)
  for (const u of urls) assert.match(u, /^https:\/\/[^\s"<>]+$/, u)
  // Nils, 3 Dec 2026: the Library takes what talks teach, and never links a video, not even in its text.
  for (const u of urls) assert.ok(!/(^|\.|\/)(youtube\.com|youtu\.be|vimeo\.com)\//.test(u), `a video link: ${u}`)
  assert.ok(!/youtube\.com|youtu\.be|vimeo\.com/i.test(raw), 'no video site anywhere in the lessons')
  assert.equal(c.tracks.flatMap((t) => t.lessons).length, 21, '21 lessons')
  const seen = new Set()
  for (const l of c.tracks.flatMap((t) => t.lessons)) {
    for (const k of ['id', 'title', 'summary', 'onTheBoard', 'courseTopic']) assert.ok(typeof l[k] === 'string' && l[k], `${l.id}: ${k}`)
    assert.ok(l.steps.length >= 3 && l.steps.length <= 5, `${l.id}: 3 to 5 steps`)
    for (const before of l.unlockAfter) assert.ok(seen.has(before), `${l.id} waits for ${before}, which comes before it`)
    assert.ok(!seen.has(l.id), `${l.id} once`)
    seen.add(l.id)
  }
})

test('the prompt of a summary asks for a lesson, never one with a secret, and a lesson that looks like a key is dropped', async () => {
  const { cleanLesson } = await import('../src/ui.mjs')
  const p = summaryPrompt({ title: 'x', state: 'yourturn', prs: [] }, freshState(), 'goal')
  assert.ok(p.includes('"lesson"'))
  assert.match(p, /Never a secret, a key, a password/)
  assert.equal(cleanLesson('  Run the tests before you push;\n it saved a retry. '), 'Run the tests before you push; it saved a retry.')
  assert.equal(cleanLesson('Use the key sk-ant-api03-abcdefghijkl to call it'), '')
  assert.equal(cleanLesson(undefined), '')
})

test('the field notes are the newest lesson of each session, newest first, at most 50, with its name and project', async () => {
  const { notesOf } = await import('../src/ui.mjs')
  const items = { a: { lesson: 'Old lesson', at: 1, name: 'one', project: 'p1' }, b: { lesson: '', at: 9 }, c: { lesson: 'New lesson', at: 2, lessonAt: 5, name: 'two', project: 'p2', title: 'T' }, d: { at: 3 } }
  assert.deepEqual(notesOf(items), [
    { id: 'c', lesson: 'New lesson', name: 'two', project: 'p2', title: 'T', at: 5 },
    { id: 'a', lesson: 'Old lesson', name: 'one', project: 'p1', title: null, at: 1 },
  ])
  const many = Object.fromEntries(Array.from({ length: 70 }, (_, i) => [`s${i}`, { lesson: `L${i}`, at: i }]))
  assert.equal(notesOf(many).length, 50)
  assert.equal(notesOf(many)[0].lesson, 'L69')
})

test('the shelf serves only the items its index.json lists, from its own folder, and refuses any other id', async () => {
  const { symlinkSync } = await import('node:fs')
  const shelf = join(process.env.ARETUZA_HOME, 'library', 'shelf')
  mkdirSync(shelf, { recursive: true })
  writeFileSync(join(shelf, 'notes-one.md'), '# Notes one\n\nMy own notes.\n')
  writeFileSync(join(process.env.ARETUZA_HOME, 'library', 'outside.md'), 'not on the shelf')
  writeFileSync(join(dir, 'secret.md'), 'a secret')
  symlinkSync(join(dir, 'secret.md'), join(shelf, 'linked.md'))
  writeFileSync(join(shelf, 'stray.md'), 'a file on disk that the index does not list')
  writeFileSync(join(shelf, 'index.json'), JSON.stringify({ items: [
    { id: 'notes-one', title: 'Notes one', kind: 'lesson', file: 'notes-one.md', summary: 'Mine.' },
    { id: 'escape', title: 'Up a folder', file: '../outside.md' },
    { id: 'linked', title: 'A link out', file: 'linked.md' },
    { id: '../x', title: 'Bad id', file: 'notes-one.md' },
  ] }))
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const view = (await (await fetch(url + 'api/library')).json()).shelf
    assert.equal(view.private, true)
    assert.deepEqual(view.items.map((i) => i.id), ['notes-one', 'linked'], 'an item with a path in its file name or a bad id is not listed')
    const ok = await fetch(url + 'api/library/shelf/notes-one')
    assert.equal(ok.status, 200)
    const item = await ok.json()
    assert.equal(item.private, true)
    assert.match(item.text, /My own notes/)
    for (const id of ['stray', 'not-listed', 'escape', 'linked', '..%2F..%2Fsecret', '..%2Foutside', '%2E%2E%2Fsecret.md']) {
      const r = await fetch(url + `api/library/shelf/${id}`)
      assert.equal(r.status, 404, id)
      assert.match((await r.json()).error, /not an item on your shelf/, id)
    }
  } finally { server.close() }
})

test('the talks are a part of the shelf: listed from their own index.json, marked private, and only the ids it lists are served', async () => {
  const { symlinkSync, rmSync } = await import('node:fs')
  const talks = join(process.env.ARETUZA_HOME, 'library', 'talks')
  const nothing = await startUi({ port: 0, open: false, log: false })
  try {
    // Without the talks folder the shelf still works, with no talk on it.
    const view = (await (await fetch(nothing.url + 'api/library')).json()).shelf
    assert.deepEqual(view.talks.items, [])
    assert.equal(view.talks.found, false)
    assert.equal(view.talks.private, true)
    assert.equal((await fetch(nothing.url + 'api/library/talks/talk-Ab_1-x')).status, 404, 'no talk is served without the index')
  } finally { nothing.server.close() }
  mkdirSync(talks, { recursive: true })
  writeFileSync(join(talks, 'Ab_1-x.md'), '# A talk\n\nWhat the talk teaches, in my own notes.\n')
  writeFileSync(join(talks, 'unlisted.md'), 'a talk on disk that the index does not list')
  writeFileSync(join(dir, 'talk-secret.md'), 'a secret')
  symlinkSync(join(dir, 'talk-secret.md'), join(talks, 'linked.md'))
  writeFileSync(join(talks, 'index.json'), JSON.stringify({ updated: '2026-12-03', items: [
    { id: 'talk-Ab_1-x', title: 'A talk', kind: 'talk', date: '2026-11-13', source: 'A speaker', summary: 'What it teaches.', file: 'Ab_1-x.md', private: true },
    { id: 'talk-up', title: 'Up a folder', kind: 'talk', file: '../shelf/notes-one.md' },
    { id: 'talk-linked', title: 'A link out', kind: 'talk', file: 'linked.md' },
    { id: 'talk.dot', title: 'Bad id', kind: 'talk', file: 'Ab_1-x.md' },
  ] }))
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const lib = await (await fetch(url + 'api/library')).json()
    assert.equal(lib.shelf.talks.private, true)
    assert.equal(lib.shelf.talks.found, true)
    assert.deepEqual(lib.shelf.talks.items.map((i) => i.id), ['talk-Ab_1-x', 'talk-linked'], 'an item with a path in its file name or a bad id is not listed')
    const first = lib.shelf.talks.items[0]
    assert.deepEqual([first.title, first.kind, first.date, first.source, first.summary, first.private], ['A talk', 'talk', '2026-11-13', 'A speaker', 'What it teaches.', true])
    assert.ok(!lib.shelf.items.some((i) => i.id.startsWith('talk-')), 'the talks are not mixed into the notes')
    const ok = await fetch(url + 'api/library/talks/talk-Ab_1-x')
    assert.equal(ok.status, 200)
    const item = await ok.json()
    assert.equal(item.private, true)
    assert.match(item.text, /in my own notes/)
    // Refused: ids the index does not list, a link out of the folder, a path, and a note of the shelf asked as a talk.
    for (const id of ['unlisted', 'talk-unlisted', 'talk-up', 'talk-linked', 'talk.dot', '..%2Fshelf%2Fnotes-one', '%2E%2E%2Ftalk-secret.md', 'notes-one']) {
      const r = await fetch(url + `api/library/talks/${id}`)
      assert.equal(r.status, 404, id)
      assert.match((await r.json()).error, /not a talk on your shelf/, id)
    }
    assert.equal((await fetch(url + 'api/library/shelf/talk-Ab_1-x')).status, 404, 'a talk is not served as a note')
  } finally {
    server.close()
    rmSync(talks, { recursive: true, force: true })
  }
})

test('the shelf is read only to show it: nothing in the Ask bar or a summary reads it, nor the talks', async () => {
  const { readFileSync } = await import('node:fs')
  const src = readFileSync(new URL('../src/ui.mjs', import.meta.url), 'utf8')
  const fn = (name) => src.slice(src.indexOf(`async function ${name}(`), src.indexOf('\n}\n', src.indexOf(`async function ${name}(`)))
  for (const name of ['ask', 'summarize']) assert.ok(fn(name).length > 100 && !/shelf|talk|library\(\)/i.test(fn(name)), `${name} does not read the shelf`)
})

test('the Library shows the talks under their own heading, and never a link to a video', async () => {
  const { shelfParts, noVideoLinks } = await import('../src/ui/library.js')
  const { mdToHtml } = await import('../src/ui/dom.js')
  assert.deepEqual(shelfParts({ items: [{ id: 'a' }], talks: { items: [{ id: 'b' }] } }), { notes: [{ id: 'a' }], talks: [{ id: 'b' }] })
  assert.deepEqual(shelfParts(null), { notes: [], talks: [] })
  const html = noVideoLinks(mdToHtml('[the talk](https://www.youtube.com/watch?v=x) and https://youtu.be/x and [a clip](https://vimeo.com/1) but [an article](https://example.com/a)'))
  assert.ok(!/youtube\.com|youtu\.be|vimeo\.com/.test(html.match(/href="[^"]*"/g)?.join(' ') || ''), 'no link to a video site')
  assert.ok(html.includes('the talk') && html.includes('a clip'), 'the text of a video link stays')
  assert.ok(html.includes('<a href="https://example.com/a"'), 'other links stay')
  const { readFileSync } = await import('node:fs')
  const lib = readFileSync(new URL('../src/ui/library.js', import.meta.url), 'utf8')
  assert.ok(lib.includes("shelfGroup('Talks', talks, 'data-talk')"), 'the talks have their own heading on the shelf')
  assert.ok(lib.includes('/api/library/${from === \'talks\' ? \'talks\' : \'shelf\'}/'), 'a talk is read from its own route')
})

test('markdown of a message or a shelf item is shown as text: no tag of its own, and links only to http and https', async () => {
  const { mdToHtml } = await import('../src/ui/dom.js')
  const html = mdToHtml('# Title\n\n<img src=x onerror=alert(1)> and **bold**\n\n- one\n  - two\n\n[ok](https://example.com/a?b=1&c=2) [bad](javascript:alert(1))\n\n```\n<script>x</script>\n```\n\n| a | b |\n|---|---|\n| <b> | 2 |')
  assert.ok(!/<img|<script/.test(html), 'no tag from the text')
  assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;') && html.includes('<b>bold</b>'))
  assert.ok(html.includes('<a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">ok</a>'))
  assert.ok(!html.includes('href="javascript'))
  assert.ok(html.includes('<ul><li>one<ul><li>two</li></ul></li></ul>'))
  assert.ok(html.includes('<pre class="md-code"><code>&lt;script&gt;x&lt;/script&gt;</code></pre>'))
  assert.ok(html.includes('<td>&lt;b&gt;</td>'))
})

test('a lesson is locked until the lessons it waits for are learned, and the next one is the first open one', async () => {
  const { lessonsOf, lockedBy, nextLesson } = await import('../src/ui/library.js')
  const { readFileSync } = await import('node:fs')
  const all = lessonsOf(JSON.parse(readFileSync(new URL('../src/library/curriculum.json', import.meta.url), 'utf8')))
  const second = all.find((l) => l.id === 'clear-requests')
  assert.deepEqual(lockedBy(second, new Set(), all), ['How a coding agent works'])
  assert.deepEqual(lockedBy(second, new Set(['how-agents-work']), all), [])
  assert.equal(nextLesson(all, new Set()).id, 'how-agents-work')
  assert.equal(nextLesson(all, new Set(['how-agents-work'])).id, 'clear-requests')
  assert.equal(nextLesson(all, new Set(all.map((l) => l.id))), null)
})

test('the page opens what a session needs in full from its bubble and its chip, and has a Library with the credit', async () => {
  const { readFileSync } = await import('node:fs')
  const app = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8')
  const html = readFileSync(new URL('../src/ui/index.html', import.meta.url), 'utf8')
  const lib = readFileSync(new URL('../src/ui/library.js', import.meta.url), 'utf8')
  assert.ok(/closest\('\.room \.bubble'\)[^\n]*\n[^\n]*openNeeds/.test(app), 'a click on the bubble opens the Needs you view')
  assert.ok(app.includes("if (a === 'needs') openNeeds(id)") && /class="todo-chip" data-act="needs"/.test(app), 'the "decisions" chip opens it too')
  const view = app.slice(app.indexOf('function needsHtml('), app.indexOf('\nfunction renderNeeds('))
  for (const want of ["itemList(s, open, 'needs'", 'summary?.explain', 'mdToHtml(full)', 'ago(s.since)', 'data-act="focus"', 'data-act="nudge"', 'closable(s)', 'nudgeBox(s)']) assert.ok(view.includes(want), want)
  assert.ok(html.includes('<dialog id="needs"') && html.includes('id="library-open" href="/library"'), 'the Library button links to the Library page')
  assert.ok(lib.includes("instructor: 'Mihail Eric'") && lib.includes('function credit()'), 'the Library credits the course')
  assert.ok(/import\('\.\/tower\.js'\)[^\n]*paintLibrary/.test(lib), 'the tower drawing of the Library is optional')
  assert.ok(lib.includes("localSet('library-learned'"), 'progress is kept in the browser')
})

// ---- The tower is the only view of the sessions (Nils, 3 Dec 2026): no list view, and what needs the
// person stands at the top, on the decision board and the Needs you floor.
test('no list view remains: no Tower/List switch, no list drawing or styles, and no stored view', async () => {
  const { readFileSync } = await import('node:fs')
  const read = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')
  const app = read('app.js'), html = read('index.html'), css = read('style.css') + read('tower.css') + read('sheet.css')
  assert.ok(!/data-view="list"|>List</.test(html), 'no List button')
  assert.ok(/id="tower-view"[^>]*>Tower</.test(html) && /id="library-open"[^>]*>Library</.test(html), 'the top bar has the two views, Tower and Library')
  for (const name of ['lanes', 'strip', 'row', 'line', 'forYou', 'requestsLane', 'ciLane', 'metaLine', 'needsChip']) assert.ok(!app.includes(`function ${name}(`), `app.js still has ${name}()`)
  assert.ok(!/ui\.view\b|localSet\('view'|localGet\('view'\)|dataset\.view/.test(app), 'no view setting is read, stored or used')
  assert.ok(app.includes("localStorage.removeItem('view')"), 'an old stored view is dropped, so the tower shows')
  for (const sel of ['.strip', '.row {', '.line {', '.for-you', '.todo-group', '.req-group', 'details.fold', 'body[data-view']) assert.ok(!css.includes(sel), `a style for the list: ${sel}`)
  const help = html.slice(html.indexOf('<dialog id="help">'), html.indexOf('</dialog>', html.indexOf('<dialog id="help">')))
  assert.ok(!/\blist\b/i.test(help), 'no key or help text for the list')
})

const item = (text, done = false) => ({ key: text.toLowerCase().replace(/\W+/g, '').slice(0, 12).padEnd(12, '0'), text, done })
const mins = (n) => Date.now() - n * 60e3

test('a session idle for hours with open items stands on Needs you, and the top bar counts agree with the floor', async () => {
  const { floorsOf, needsYou, counts } = await import('../src/ui/decisions.js')
  const sessions = [
    { id: 'asks', state: 'asks', since: mins(5), actions: [item('Say whether to merge')] },
    { id: 'turn', state: 'yourturn', since: mins(30), actions: [] },
    { id: 'idle-open', state: 'parked', since: mins(400), actions: [item('Confirm the window'), item('Old one', true)] },
    { id: 'idle-done', state: 'parked', since: mins(500), actions: [item('Done long ago', true)] },
    { id: 'idle-none', state: 'parked', since: mins(600) },
    { id: 'hub-idle', state: 'parked', hub: true, since: mins(300), actions: [item('Hub item')] },
    { id: 'ended', state: 'ended', since: mins(200), actions: [item('Post the notes')] },
    { id: 'work', state: 'working', since: mins(2), actions: [] },
  ]
  const f = floorsOf(sessions)
  assert.deepEqual(f.needs.map((s) => s.id), ['asks', 'turn', 'idle-open'], 'a question first, then a finished turn, then the idle session with open items')
  assert.deepEqual(f.parked.map((s) => s.id).sort(), ['hub-idle', 'idle-done', 'idle-none'])
  assert.deepEqual(f.ended.map((s) => s.id), ['ended'], 'an ended session stays in Ended today')
  assert.equal(needsYou(sessions[2]), true)
  assert.equal(needsYou(sessions[3]), false, 'every item answered: it does not need you')
  const c = counts(sessions)
  assert.equal(c.needYou, f.needs.length, 'the top bar counts the sessions on the Needs you floor')
  assert.equal(c.decisions, 4, 'the open items of every session, answered ones not counted')
  // The page uses the same rule for its floors and its top bar.
  const { readFileSync } = await import('node:fs')
  const app = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8')
  assert.ok(/const f = floorsOf\(all\)/.test(app) && /counts\(ss\)/.test(app) && !/NEEDS\.has/.test(app))
})

test('the decision board lists the open items by session, most urgent first, and never an answered one', async () => {
  const { decisionBoard, decisionsSheet, decisionGroups, BOARD_SIZE } = await import('../src/ui/decisions.js')
  const sessions = [
    { id: 'a', name: 'shop-api', state: 'yourturn', since: mins(20), terminal: { app: 'Terminal' }, foreground: true, actions: [item('Approve the <b>permission</b> text'), item('Give the signing key', true)] },
    { id: 'b', name: 'docs-site', state: 'parked', since: mins(400), actions: [item('Pick the example customer'), item('Say whether refunds go in')] },
    { id: 'c', name: 'infra', state: 'asks', since: mins(3), actions: [item('Confirm Saturday at 06:00')] },
    { id: 'd', name: 'notes', state: 'ended', since: mins(100), resumable: true, actions: [item('Post the notes')] },
    { id: 'e', name: 'busy', state: 'working', since: mins(1), actions: [] },
  ]
  assert.deepEqual(decisionGroups(sessions).map((g) => g.s.id), ['c', 'a', 'b', 'd'])
  const html = decisionBoard(sessions)
  for (const t of ['Approve the &lt;b&gt;permission&lt;/b&gt; text', 'Pick the example customer', 'Confirm Saturday at 06:00', 'Post the notes']) assert.ok(html.includes(t), t)
  assert.ok(!html.includes('Give the signing key'), 'an answered item is not on the board')
  assert.ok(!html.includes('<b>permission'), 'what a session wrote is text, not markup')
  assert.equal((html.match(/data-ask="dismiss"/g) || []).length, 5, 'Dismiss for each open item')
  assert.equal((html.match(/data-ask="decide"/g) || []).length + (html.match(/data-ask="done"/g) || []).length, 5, 'and Decide or Done for each')
  assert.ok(html.includes('data-decision-log'), 'the board opens the decision log')
  assert.ok(/data-act="needs" data-id="c"/.test(html) && /data-act="reply" data-id="a"/.test(html) && /data-act="resume" data-id="d"/.test(html), 'Read it all, Reply, and Resume for one that ended')
  assert.ok(!/data-act="reply" data-id="b"/.test(html) && /class="note-more no-type">The board cannot type here: no Terminal or iTerm2 tab was found for it/.test(html), 'no Write a message without a terminal tab to type into: one line says why')
  assert.ok(!html.includes('data-decisions-all'), 'no "Show all" when every item fits')
  assert.match(html, /Decisions <b>5<\/b>/)
  // More than fit: the most urgent ones, and "Show all N" for the rest, in a sheet with every item.
  const many = [...sessions, { id: 'f', name: 'mobile', state: 'yourturn', since: mins(40), actions: [item('One'), item('Two'), item('Three')] }]
  const board = decisionBoard(many)
  assert.equal((board.match(/data-ask="dismiss"/g) || []).length, BOARD_SIZE)
  assert.ok(board.includes('data-decisions-all') && board.includes('Show all 8'))
  assert.ok(board.includes('and 1 more'), 'a session whose items do not all fit says how many are left out')
  assert.ok(!board.includes('Post the notes'), 'the least urgent item waits in the sheet')
  const sheet = decisionsSheet(many)
  assert.equal((sheet.match(/data-ask="dismiss"/g) || []).length, 8)
  assert.ok(sheet.includes('Post the notes') && !sheet.includes('Give the signing key'))
  // Nothing open: the board says so, and the decision log is still there.
  assert.match(decisionBoard([{ id: 'x', state: 'parked', actions: [item('Done', true)] }]), /Nothing to decide[^]*data-decision-log/)
})

// ---- The second UX review (3 Dec 2026): what needs the person comes first, and is said once.
const readUi = async (f) => (await import('node:fs')).readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')
const between = (text, from, to) => text.slice(text.indexOf(from), text.indexOf(to, text.indexOf(from) + from.length))

test('the tower starts with the decision board, keeps the Library at its foot above the Summon door, and never scrolls when it opens', async () => {
  const app = await readUi('app.js'), css = await readUi('tower.css')
  const tower = between(app, 'function towerView()', '\nfunction summonDoor()')
  const at = (x) => tower.indexOf(x)
  assert.ok(at('decisionBoard(') > 0 && at('decisionBoard(') < at("floor('f-needs'"), 'the decision board is the first floor')
  assert.ok(at('ciFloor()') < at('libraryFloor()') && at('libraryFloor()') < at('summonDoor()'), 'the Library is at the foot, above the Summon door')
  assert.ok(/select\(first, true, false\)/.test(between(app, 'async function boot()', '\nboot()')), 'the first session is selected without a scroll')
  assert.ok(/\.tower \.lib-try-now \{ display: none; \}/.test(css), 'the Try now line does not show in the tower')
})

test('an ask pinned on the decision board is answered there: its room shows no bubble, and its plate jumps to the note', async () => {
  const { onBoard, BOARD_SIZE } = await import('../src/ui/decisions.js')
  const sessions = [
    { id: 'a', state: 'asks', since: mins(5), actions: [item('Say whether to merge')] },
    { id: 'b', state: 'yourturn', since: mins(9), actions: [item('One'), item('Two'), item('Three'), item('Four'), item('Five'), item('Six')] },
    { id: 'c', state: 'parked', since: mins(400), actions: [item('Confirm the window')] },
    { id: 'd', state: 'yourturn', since: mins(2), actions: [] },
  ]
  const pinned = onBoard(sessions, BOARD_SIZE)
  assert.deepEqual([...pinned], [['a', 1], ['b', 6]], 'the sessions whose notes the board shows, with all their open items')
  assert.ok(!pinned.has('c'), 'a session left off a full board keeps its bubble')
  assert.ok(!pinned.has('d'), 'a finished turn with nothing to decide keeps its bubble')
  const app = await readUi('app.js')
  const room = between(app, 'function room(s)', '\nfunction fitHints()')
  assert.ok(room.includes('need && !pinned ?') && room.includes('data-act="board-jump"') && room.includes('on the decision board'))
  assert.ok(/a === 'board-jump'\) jumpToNote\(id\)/.test(app) && /classList\.add\('flash'\)/.test(app) && /, 2000\)/.test(between(app, 'function jumpToNote(', '\n}')))
  assert.ok(/<details class="sum-fold"/.test(between(app, 'function detailPanel()', '\nfunction typedForm()')), 'goal, done and needs fold under the plain explanation')
})

test('a long message that asks at its end shows its whole question, and a question with no item gets a note without Decide', async () => {
  const { questionsOf, lastSentences, decisionBoard, decisionGroups, counts, onBoard } = await import('../src/ui/decisions.js')
  const long = 'I looked at the report. It groups orders by UTC, at 16:00 vs. 24:00 Pacific. It moved 412 orders and about $38,000. Should I change it in place, or add a new report and keep the old one until the end of the quarter?'
  assert.deepEqual(questionsOf(long), ['Should I change it in place, or add a new report and keep the old one until the end of the quarter?'], 'the question in full, not the background before it')
  assert.deepEqual(questionsOf('Is it A? Is it B? Is it A?'), ['Is it A?', 'Is it B?'], 'each question once')
  assert.equal(lastSentences('Fixed it. All 214 tests pass. Pull request 88 is open.', 50), 'All 214 tests pass. Pull request 88 is open.', 'a finished turn shows the end of its message')
  const start = long.slice(0, 60) // /api/board keeps only the start of a message
  const sessions = [
    { id: 'r', name: 'reports', state: 'asks', since: mins(4), lastText: start, terminal: { app: 'Terminal' }, foreground: true, actions: [] },
    { id: 'a', name: 'shop-api', state: 'yourturn', since: mins(9), actions: [item('Say whether to merge')] },
    { id: 't', name: 'turn', state: 'yourturn', since: mins(2), lastText: 'Done. Shall I go on?', actions: [] },
    { id: 'h', name: 'hub', hub: true, state: 'asks', since: mins(1), actions: [] },
  ]
  const textOf = (s) => (s.id === 'r' ? long : s.lastText)
  assert.deepEqual(decisionGroups(sessions, { textOf }).map((g) => g.s.id), ['r', 'a'], 'a question with no item is on the board; a finished turn and a hub session are not')
  const html = decisionBoard(sessions, { textOf })
  assert.ok(html.includes('class="note st-asks q-note" data-id="r"') && html.includes('keep the old one until the end of the quarter?'))
  const qnote = html.slice(html.indexOf('data-id="r"'), html.indexOf('</li>', html.indexOf('note-acts', html.indexOf('data-id="r"'))))
  assert.ok(!qnote.includes('data-ask='), 'no Decide or Dismiss: the server has nothing to log for it')
  assert.ok(/data-act="needs" data-id="r"/.test(qnote) && /data-act="reply" data-id="r"/.test(qnote), 'Read it all and a message instead')
  assert.match(html, /Decisions <b>2<\/b>/)
  assert.equal(counts(sessions).decisions, 2, 'the top bar counts it too')
  assert.deepEqual([...onBoard(sessions)], [['r', 1], ['a', 1]], 'its room shows no bubble either')
  const app = await readUi('app.js')
  assert.ok(/fetch\(`\/api\/session\/\$\{encodeURIComponent\(s\.id\)\}`\)/.test(between(app, 'function loadWhole(', '\n}')), 'the page reads the whole message of a session that waits with nothing on its list')
  assert.ok(/questionsOf\(text, 2\)/.test(between(app, 'function bubbleOf(', '\n}')) && app.includes('textOf: fullText'))
})

test('one order everywhere: questions first, then the cache that ends soonest within the hour, then the longest wait', async () => {
  const { floorsOf, decisionGroups, cacheEnds, cacheNote, answerOrder } = await import('../src/ui/decisions.js')
  const now = Date.now()
  const inMin = (n) => now + n * 60e3
  const sessions = [
    { id: 'old-turn', state: 'yourturn', since: mins(50), cacheUntil: null, actions: [item('Confirm the window')] },
    { id: 'warm-5', state: 'yourturn', since: mins(10), cacheUntil: inMin(5), actions: [item('Give the client id')] },
    { id: 'warm-30', state: 'yourturn', since: mins(30), cacheUntil: inMin(30), actions: [item('Approve the text')] },
    { id: 'far', state: 'yourturn', since: mins(60), cacheUntil: inMin(90), actions: [item('Pick one')] },
    { id: 'idle', state: 'parked', since: mins(400), actions: [item('Drop the rows')] },
    { id: 'q-cold', state: 'asks', since: mins(3), actions: [item('Say whether to merge')] },
    { id: 'q-warm', state: 'asks', since: mins(1), cacheUntil: inMin(20), actions: [item('Say whether to ship')] },
  ]
  const want = ['q-warm', 'q-cold', 'warm-5', 'warm-30', 'far', 'old-turn', 'idle']
  assert.deepEqual(floorsOf(sessions).needs.map((s) => s.id), want, 'the Needs you floor')
  assert.deepEqual(decisionGroups(sessions).map((g) => g.s.id), want, 'the decision board, in the same order')
  assert.equal(answerOrder(sessions[1], sessions[0], now) < 0, true)
  assert.equal(cacheEnds({ cacheUntil: inMin(4.2) }, now), 5, 'a part of a minute counts as a minute')
  assert.equal(cacheEnds({ cacheUntil: now - 1000 }, now), null, 'an ended cache has no minutes')
  assert.match(cacheNote(sessions[1], now), /class="cache soon"[^>]*>cache ends in 5 min</, 'under 10 minutes it is marked soon')
  assert.match(cacheNote(sessions[2], now), /class="cache"[^>]*>cache ends in 30 min</)
  assert.equal(cacheNote(sessions[3], now), '', 'more than an hour away: nothing to say')
  assert.equal(cacheNote({ id: 'w', state: 'working', cacheUntil: inMin(5) }, now), '', 'only on a session that needs you')
  const app = await readUi('app.js')
  const room = between(app, 'function room(s)', '\nfunction fitHints()')
  assert.ok(room.includes('${cacheNote(s)}') && room.includes('s.costToday > 0') && !/cache gone|cacheLeft/.test(app), 'idle plates say nothing about a cache that is gone, nor a cost of zero')
})

test('calm motion: only a room that just started to need you moves, for 10 seconds; working rooms are still pictures of their step', async () => {
  const { moves, CALM_MS, MOTIONS } = await import('../src/ui/tower.js')
  const now = Date.now()
  assert.deepEqual(MOTIONS, ['needs', 'all', 'off'])
  assert.equal(moves({ state: 'working' }, { now }), false, 'a working room needs nothing, so it does not move')
  assert.equal(moves({ state: 'yourturn' }, { now }), false, 'a room that waited before the page opened stands still')
  assert.equal(moves({ state: 'asks' }, { arrived: now - 2000, now }), true, 'a room that just started to wait moves')
  assert.equal(moves({ state: 'asks' }, { arrived: now - CALM_MS - 1, now }), false, 'and holds still after 10 seconds')
  assert.equal(CALM_MS, 10000)
  assert.equal(moves({ state: 'working' }, { motion: 'all', now }), true, 'All moves every room that works or waits')
  assert.equal(moves({ state: 'parked' }, { motion: 'all', now }), false)
  assert.equal(moves({ state: 'asks' }, { motion: 'off', arrived: now, now }), false, 'Off moves nothing')
  assert.equal(moves({ state: 'asks' }, { arrived: now, now, reduced: true }), false, 'nor does a system that asks for less motion')
  const app = await readUi('app.js'), html = await readUi('index.html')
  assert.ok(/data-step="\$\{esc\(s\.lastStep\?\.kind \|\| 'none'\)\}"/.test(app), 'the step comes from the last step, not from the words on the plate')
  assert.ok(app.includes('mountTower(lanes, { motion: ui.motion })') && /prefers-reduced-motion: reduce\)'\)\.addEventListener\('change'/.test(app), 'the page follows a change of the system setting')
  assert.ok(!app.includes('Pause motion') && /<select id="motion">/.test(html), 'a motion choice instead of a button over the sky')
})

test('the details and the Needs you dialog put the ask first, keep rare actions in More, and the dialog steps through who needs you', async () => {
  const app = await readUi('app.js'), html = await readUi('index.html')
  const panel = between(app, 'function detailPanel()', '\nfunction typedForm()')
  const at = (x) => panel.indexOf(x)
  assert.ok(at('${askBlock(s)}') > 0 && at('${askBlock(s)}') < at('${explainBlock(s, needsYou(s))}') && at('${explainBlock(s, needsYou(s))}') < at('class="panel-last"') && at('class="panel-last"') < at('class="facts-fold"'), 'the ask, then the explanation, then the last message, then the rest folded')
  const row = between(panel, '<div class="row-actions">', '</div>')
  assert.ok(row.includes('Go to tab') && row.includes('${WRITE}') && row.includes("moreMenu(s, 'panel'") && !row.includes('Close session') && !row.includes('Copy resume'), 'two buttons and a More menu')
  const more = between(app, 'function moreMenu(', '\n}')
  for (const b of ['Close session', 'Copy resume', 'Summon for this session']) assert.ok(more.includes(b), b)
  assert.ok(/if \(el\._sid !== s\.id\) \{ el\.scrollTop = 0/.test(panel), 'a new session starts at the top of the panel')
  assert.ok(/<details class="explain-fold"/.test(app) && /-webkit-line-clamp: 3/.test(await readUi('tower.css')), 'the explanation folds to three lines under the ask')
  const view = between(app, 'function needsHtml(', '\nfunction renderNeeds(')
  assert.ok(view.includes('that need you') && view.includes('data-needs-step="-1"') && view.includes('data-needs-step="1"'), '"2 of 6 that need you" with Previous and Next')
  assert.ok(/Next: \$\{esc\(label\(next\)\)\}/.test(view) && /ui\.needsAnswered\.has\(s\.id\) && !open\.length/.test(view), 'a Next button once its items are answered')
  assert.ok(/logged\.get\(a\.key\)/.test(view) && view.includes('Answered already'), 'each answer from the decision log, not only the question')
  assert.ok(/e\.key === 'ArrowRight' \|\| e\.key === 'ArrowLeft'\) \{ e\.preventDefault\(\); stepNeeds/.test(app) && /\['left \/ right', /.test(await readUi('board-keys.js')), 'the arrow keys step, and the keys list says so')
})

test('the top bar keeps its counts, shows the limit in amber when it warns, and keeps the rest in one Settings menu', async () => {
  const { limitLine, limitForecast, LIMIT_WARN } = await import('../src/ui/decisions.js')
  const now = Date.now()
  const lim = (pct, week = 40, resetsAt = now + 3 * 3600e3) => ({ five: { pct, resetsAt }, week: { pct: week } })
  assert.equal(LIMIT_WARN, 80)
  assert.deepEqual(limitLine(lim(64), [], { now }), { text: '5-hour limit 64% · week 40%', warn: false })
  assert.equal(limitLine(lim(93), [], { now }).warn, true, 'from 80% it warns')
  assert.equal(limitLine(lim(20, 85), [], { now }).warn, true, 'the week limit too')
  const rising = [{ at: now - 20 * 60e3, pct: 40 }, { at: now - 60e3, pct: 64 }]
  const full = limitForecast(rising, now)
  assert.ok(full > now && full < now + 3600e3, 'at this pace it reaches 100% within the hour')
  const warn = limitLine(lim(64), rising, { now, clock: () => '15:40' })
  assert.deepEqual(warn, { text: '5-hour limit 64%, 100% at 15:40 at this pace · week 40%', warn: true }, 'the forecast before the reset warns, and says when')
  assert.equal(limitLine(lim(64, 40, now + 10 * 60e3), rising, { now }).warn, false, 'a reset before 100% does not warn')
  assert.equal(limitForecast([{ at: now - 60e3, pct: 64 }], now), null, 'one reading is no pace')
  const html = await readUi('index.html'), css = await readUi('tower.css'), app = await readUi('app.js')
  const bar = between(html, '<header class="bar">', '</header>')
  const menu = between(bar, '<details class="settings"', '</details>')
  for (const id of ['summaries', 'notify', 'motion']) assert.ok(menu.includes(`id="${id}"`), `${id} is in the Settings menu`)
  assert.ok(!bar.includes('/v2'), 'the experimental board is no longer in the menu or the bar')
  assert.ok(menu.includes('id="look"'), 'the look is in the Settings menu')
  assert.ok(bar.indexOf('id="counts"') < bar.indexOf('id="limit"') && bar.indexOf('id="limit"') < bar.indexOf('class="bar-right"'), 'the counts first, the limit beside them')
  assert.ok(/\.counts \{ flex: none; overflow: visible;/.test(css) && /\.limit\.warn \{/.test(css), 'the counts never shrink away; the limit has a warning color')
  assert.ok(/classList\.toggle\('warn', line\.warn\)/.test(app))
})

test('one word list: the header, floors, plates, notes, details and dialogs name each state and action the same way', async () => {
  const { STATE, FLOOR, WRITE, stateWord, headerCounts, forYou, KIND } = await import('../src/ui/words.js')
  assert.equal(stateWord({ state: 'parked' }), 'Idle')
  assert.equal(stateWord({ state: 'parked' }, { open: 2 }), 'Idle, waits for you', 'an idle session with open items says so')
  assert.equal(stateWord({ state: 'background' }, { inline: true }), 'waiting on its own work')
  assert.equal(FLOOR.brewing, STATE.background, 'the floor and the plate use the same words')
  assert.equal(FLOOR.parked, 'Idle')
  assert.equal(WRITE, 'Write a message')
  assert.equal(forYou(2), '2 for you', 'a plate counts things for you, which may mix decisions and tasks')
  assert.deepEqual(KIND, { decision: 'Decision', task: 'Task' })
  assert.deepEqual(headerCounts({ decisions: 1, needYou: 2, working: 3, idle: 1 }).map((c) => `${c.n} ${c.word}`), ['1 decision', '2 need you', '3 working', '1 idle'])
  const { decisionBoard, itemRow } = await import('../src/ui/decisions.js')
  const s = { id: 'a', name: 'shop-api', state: 'yourturn', terminal: { app: 'Terminal' }, foreground: true, actions: [item('Give the signing key'), item('Say whether to merge')] }
  const board = decisionBoard([s])
  assert.ok(board.includes('>Write a message</button>') && !board.includes('>Reply<'), 'the note says Write a message, as the details do')
  assert.match(itemRow(s, s.actions[0], 'board'), /<span class="ask-kind">Task<\/span>/)
  assert.match(itemRow(s, s.actions[1], 'board'), /<span class="ask-kind">Decision<\/span>/)
  const app = await readUi('app.js'), dec = await readUi('decisions.js'), html = await readUi('index.html')
  for (const old of ['Idle for hours', 'aits for its own work', 'Waits for its background work', '>Reply<', "'decision' : 'decisions'"]) {
    assert.ok(!app.includes(old) && !dec.includes(old), `an old word is left: ${old}`)
  }
  assert.ok(/working: f\.working\.length, idle: f\.parked\.length/.test(app), 'the header counts only working sessions as working, as the floor does')
  assert.ok(!/\bReply\b/.test(between(html, '<dialog id="help">', '</dialog>')), 'the keys list uses the same words')
})

test('after Log it the board says the session still waits, offers Tell it now, and the plate says Not sent yet until it moves on', async () => {
  const { stillUnsent, unsentLine } = await import('../src/ui/decisions.js')
  const entry = { text: 'Yes <b>', at: 1000, lastAt: 500, state: 'asks' }
  assert.equal(stillUnsent(entry, { state: 'asks', lastAt: 500 }), true, 'nothing new: it still waits for the answer')
  assert.equal(stillUnsent(entry, { state: 'yourturn', lastAt: 900 }), false, 'it did something new: it moved on')
  assert.equal(stillUnsent(entry, { state: 'working', lastAt: 500 }), false, 'it works again')
  assert.equal(stillUnsent(entry, { state: 'ended', lastAt: 500 }), false)
  assert.equal(stillUnsent(entry, undefined), false, 'it left the board')
  assert.match(unsentLine(entry), /You decided: Yes &lt;b&gt;\. Not sent yet/)
  assert.equal(unsentLine(null), '')
  const app = await readUi('app.js')
  const ans = between(app, 'async function answer(', '\n}')
  assert.ok(/action === 'decide' && !r\.sent/.test(ans) && ans.includes('still waits for an answer') && ans.includes("label: 'Tell it now', run: () => tellNow(sid)"), 'Log it says the session still waits, with Tell it now')
  const tell = between(app, 'async function tellNow(', '\n}')
  assert.ok(tell.indexOf('askToConfirm(') > 0 && tell.indexOf('askToConfirm(') < tell.indexOf('sendNudge('), 'the same confirm, in the page, before anything is typed')
  assert.ok(tell.includes('decisionMessage(u.ask, u.text)'), 'the same text as Log and tell the session')
  assert.ok(between(app, 'function room(s)', '\nfunction fitHints()').includes('unsentLine(ui.unsent.get(s.id))'), 'the plate says Not sent yet')
  assert.ok(/stillUnsent\(u, b\.sessions/.test(app), 'until the session moves on')
})

test('the board says the account on code.widal.com is not connected while this computer is not linked to it', async () => {
  const { account } = await import('../src/ui.mjs')
  assert.deepEqual(account(), { connected: false })
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const r = await fetch(url + 'api/account')
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json(), { connected: false })
  } finally { server.close() }
})

test('the ranks start at 0, 3, 7, 11, 16 and all 21 lessons learned, and say how far the next one is', async () => {
  const { RANKS, TOP_LEVEL, rankOf } = await import('../src/ui/rank.js')
  const { readFileSync } = await import('node:fs')
  assert.deepEqual(RANKS.map((r) => [r.level, r.name, r.at]), [[0, 'Novice', 0], [1, 'Apprentice', 3], [2, 'Adept', 7], [3, 'Journeyman', 11], [4, 'Master', 16], [5, 'Archmage', 21]])
  const lessons = JSON.parse(readFileSync(new URL('../src/library/curriculum.json', import.meta.url), 'utf8')).tracks.flatMap((t) => t.lessons)
  assert.equal(RANKS.at(-1).at, lessons.length, 'the top rank is every lesson learned')
  assert.equal(TOP_LEVEL, 5)
  for (const [n, level] of [[0, 0], [2, 0], [3, 1], [6, 1], [7, 2], [10, 2], [11, 3], [15, 3], [16, 4], [20, 4], [21, 5], [99, 5], [-4, 0], ['x', 0]]) assert.equal(rankOf(n).level, level, `${n} lessons`)
  assert.deepEqual([rankOf(12).next.name, rankOf(12).toNext, rankOf(12).part], ['Master', 4, 0.2])
  assert.deepEqual([rankOf(21).next, rankOf(21).toNext, rankOf(21).part], [null, 0, 1])
})

test('without the account a lesson of Practice or Advanced shows its title and a lock, never its text; Basics stay open', async () => {
  const { lessonsOf, lessonCard, lessonPage, needsAccount, readingFor } = await import('../src/ui/library.js')
  const { readFileSync } = await import('node:fs')
  const all = lessonsOf(JSON.parse(readFileSync(new URL('../src/library/curriculum.json', import.meta.url), 'utf8')))
  const reading = JSON.parse(readFileSync(new URL('../src/library/resources.json', import.meta.url), 'utf8')).resources
  const none = { connected: false }, on = { connected: true }
  const done = new Set()
  for (const l of all) {
    const locked = l.track.id !== 'basics'
    assert.equal(needsAccount(l, none), locked, l.id)
    assert.equal(needsAccount(l, on), false, l.id)
    const page = lessonPage(l, all, done, none)
    const card = lessonCard(l, all, done, null, none)
    assert.ok(page.includes(l.title.replace(/'/g, '&#39;')) && card.includes(l.title.replace(/'/g, '&#39;')), 'the title shows')
    if (locked) {
      assert.ok(card.includes('Free with an account on code.widal.com') && page.includes('Free with an account on code.widal.com'))
      assert.ok(page.includes('data-lib="connect"') && page.includes('aretuza board login https://code.widal.com'), 'the lock offers the Connect button and the command')
      const body = [l.summary, ...(l.steps || []), l.onTheBoard, ...(l.links || []).map((k) => k.url), ...readingFor(l.id, reading).map((r) => r.url)].filter(Boolean)
      for (const text of body) assert.ok(!page.includes(text.replace(/&/g, '&amp;').replace(/'/g, '&#39;').replace(/"/g, '&quot;')), `${l.id}: no lesson text without the account`)
      assert.ok(!page.includes('data-lib="learn"'), 'no Mark as learned')
    } else {
      assert.ok(page.includes('data-lib="learn"') && !card.includes('Free with an account'))
    }
    assert.ok(lessonPage(l, all, done, on).includes('data-lib="learn"'), 'with the account every lesson opens')
  }
})

test('the mage is drawn at every rank level from 0 to 5, each level adding to the last, and inside its room', async () => {
  const { paintRoom, paintMage, W, H, MAGE_W, MAGE_H } = await import('../src/ui/tower.js')
  const recorder = (calls) => ({ fillStyle: '', clearRect() {}, fillRect(x, y, w, h) { calls.push([this.fillStyle, x, y, w, h]) } })
  for (const state of ['working', 'background', 'asks', 'yourturn', 'parked', 'ended']) {
    const drawn = []
    for (const level of [0, 1, 2, 3, 4, 5, 9, -1, undefined, 'x']) {
      const calls = []
      assert.doesNotThrow(() => paintRoom(recorder(calls), { state, agent: 'Claude Code', seed: 'lv', cache: 30, step: 'edit', level }, 3))
      assert.ok(calls.every(([, x, y, w, h]) => x >= 0 && y >= 0 && x + w <= W && y + h <= H), `${state} level ${level} stays in the room`)
      drawn.push(JSON.stringify(calls))
    }
    if (state === 'ended') assert.equal(new Set(drawn).size, 1, 'an empty room has no mage to upgrade')
    else {
      assert.equal(new Set(drawn.slice(0, 6)).size, 6, `${state}: each level looks different`)
      assert.equal(drawn[6], drawn[5], 'a level above 5 is drawn as 5')
      assert.equal(drawn[7], drawn[0], 'a level below 0 is drawn as 0')
      assert.equal(drawn[8], drawn[0], 'no level is level 0')
    }
  }
  for (const level of [0, 1, 2, 3, 4, 5]) {
    const calls = []
    const canvas = { width: 0, height: 0, getContext: () => recorder(calls) }
    paintMage(canvas, { level })
    assert.deepEqual([canvas.width, canvas.height], [MAGE_W, MAGE_H])
    assert.ok(calls.length > 100 && calls.every(([, x, y, w, h]) => x >= 0 && y >= 0 && x + w <= MAGE_W && y + h <= MAGE_H))
  }
  const { readFileSync } = await import('node:fs')
  const app = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8')
  assert.ok(/data-level="\$\{ui\.level\}"/.test(app) && app.includes('ui.level = currentRank().level'), 'each room gets the rank level from the Library')
})

test('a streak counts days in a row up to today or yesterday, and the badges come from clear milestones', async () => {
  const { streakOf, longestStreak, badgesOf, BADGES, dayKey, pixelIcon } = await import('../src/ui/rewards.js')
  const { readFileSync } = await import('node:fs')
  assert.deepEqual(streakOf(['2026-12-01', '2026-12-02', '2026-12-03'], '2026-12-03'), { days: 3, today: true })
  assert.deepEqual(streakOf(['2026-12-01', '2026-12-02'], '2026-12-03'), { days: 2, today: false }, 'a streak to yesterday still counts today')
  assert.deepEqual(streakOf(['2026-12-01'], '2026-12-03'), { days: 0, today: false }, 'a day missed ends it')
  assert.deepEqual(streakOf(['2026-02-28', '2026-03-01', 'junk', 7], '2026-03-01'), { days: 2, today: true }, 'across the end of a month')
  assert.equal(longestStreak(['2026-11-01', '2026-11-02', '2026-11-03', '2026-11-10']), 3)
  assert.equal(dayKey(new Date(2026, 11, 3, 12).getTime()), '2026-12-03')
  assert.ok(BADGES.length >= 6 && BADGES.length <= 8 && BADGES.every((b) => b.how && pixelIcon(b.icon).startsWith('<svg')))
  const curriculum = JSON.parse(readFileSync(new URL('../src/library/curriculum.json', import.meta.url), 'utf8'))
  const ids = (t) => curriculum.tracks.find((x) => x.id === t).lessons.map((l) => l.id)
  const earned = (o) => badgesOf({ curriculum, ...o }).filter((b) => b.earned).map((b) => b.id)
  assert.deepEqual(earned({}), [])
  assert.deepEqual(earned({ learned: new Set(ids('basics')) }), ['first-lesson', 'basics'])
  assert.deepEqual(earned({ learned: new Set(curriculum.tracks.flatMap((t) => t.lessons.map((l) => l.id))) }), ['first-lesson', 'basics', 'practice', 'advanced', 'all-lessons'])
  const week = Array.from({ length: 7 }, (_, i) => `2026-11-${String(10 + i).padStart(2, '0')}`)
  assert.deepEqual(earned({ days: week, decisions: 10, notesRead: true }), ['week', 'ten-decisions', 'first-note'])
  assert.deepEqual(earned({ days: week.slice(1), decisions: 9 }), [])
})

test('the rewards strip shows only with the account, and the board counts answers to sessions that wait for the person', async () => {
  const { readFileSync } = await import('node:fs')
  const lib = readFileSync(new URL('../src/ui/library.js', import.meta.url), 'utf8')
  const app = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8')
  assert.ok(lib.includes("${connected() ? rewardsStrip(all, done) + accountLine() : ''}"), 'the strip needs the account')
  assert.ok(lib.includes('Connect a free account on code.widal.com to open every lesson, keep your progress on every computer, and turn on rewards and streaks') && lib.includes("const SITE = 'https://code.widal.com'"))
  assert.ok(/if \(needsYou\(s\)\) noteDecision\(\)/.test(app))
  // A decide, dismiss or done counts as a decision answered, as a tick did before.
  const answer = app.slice(app.indexOf('async function answer('), app.indexOf('\nfunction submitAsk('))
  assert.ok(answer.includes("post('/api/decision'") && answer.indexOf('noteDecision()') > answer.indexOf("post('/api/decision'"), 'noteDecision follows a logged answer')
  for (const f of ['library.js', 'rank.js', 'rewards.js', 'tower.js', 'library.css']) assert.ok(!/[\u2013\u2014]/.test(readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')), `no en or em dash in ${f}`)
})

// ---- Practice on your work (Nils, 3 Dec 2026): the Library's shelf becomes things to try on the sessions
// that run now, from the summaries and from rules over what the board knows.
test('the prompt of a summary asks for a thing to practice from the 21 lessons, and an unknown lesson or a secret is dropped', async () => {
  const { cleanPractice, lessonIndex } = await import('../src/ui.mjs')
  const { readFileSync } = await import('node:fs')
  const p = summaryPrompt({ title: 'x', state: 'yourturn', prs: [] }, freshState(), 'goal')
  assert.ok(p.includes('"practice": {"lesson"') && p.includes('"try"') && p.includes('or null when no lesson fits'))
  assert.match(p, /use only an id from LESSONS/)
  const lessons = lessonIndex()
  assert.equal(lessons.length, 21)
  for (const l of lessons) assert.ok(p.includes(`\n${l.id}: ${l.title}`), `${l.id} is in the list with its title`)
  assert.deepEqual(cleanPractice({ lesson: 'prove-it-works', try: '  Ask it to run the tests\n and show you the output. ' }), { lesson: 'prove-it-works', try: 'Ask it to run the tests and show you the output.' })
  assert.equal(cleanPractice({ lesson: 'a-lesson-we-do-not-have', try: 'Do it.' }), null, 'an unknown lesson id is dropped')
  assert.equal(cleanPractice({ lesson: 'prove-it-works', try: '' }), null)
  assert.equal(cleanPractice({ lesson: 'prove-it-works', try: 'Push with ghp_abcdefghijkl1234 now' }), null, 'a key is dropped')
  assert.equal(cleanPractice({ lesson: 'prove-it-works', try: 'Log in, the password: hunter22 works' }), null, 'a password is dropped')
  for (const bad of [null, undefined, 'prove-it-works', ['prove-it-works'], { try: 'x' }]) assert.equal(cleanPractice(bad), null)
  // The summary keeps what it gives, after the same check.
  const src = readFileSync(new URL('../src/ui.mjs', import.meta.url), 'utf8')
  const summarize = src.slice(src.indexOf('async function summarize('), src.indexOf('\n}\n', src.indexOf('async function summarize(')))
  assert.ok(summarize.includes('cleanPractice(obj.practice)') && /practice: practice \|\| prev\?\.practice/.test(summarize))
})

test('each rule finds its practice item in made-up board data, and none in a calm, an ended or a hub session', async () => {
  const { practiceSignals, lessonIndex, SIGNAL } = await import('../src/ui.mjs')
  const t = Date.parse('2026-12-03T18:00:00Z'), min = 60e3
  const calm = { id: 'calm', name: 'calm', project: 'calm', state: 'working', cwd: '/w/calm', repo: 'o/calm', ctx: 20000, costToday: 1, cacheUntil: t + 3 * min, lastAt: t - min }
  const sessions = [
    calm,
    { id: 'ci-pr', name: 'web', project: 'web', state: 'yourturn', since: t - 5 * min, cwd: '/w/web', repo: 'o/web', branch: 'fix/a', prs: [{ number: 7, url: 'u', state: 'OPEN', checks: { pass: 3, fail: 1, running: 0, failing: ['unit tests'] } }], lastAt: t - 5 * min },
    { id: 'ci-run', name: 'api', project: 'api', state: 'working', cwd: '/w/api', repo: 'o/api', branch: 'feat/b', lastAt: t - min },
    { id: 'ctx', name: 'big', project: 'big', state: 'working', ctx: SIGNAL.contextTokens + 30000, lastAt: t },
    { id: 'cache', name: 'warm', project: 'warm', state: 'asks', since: t - 50 * min, cacheUntil: t + 4 * min },
    { id: 'asks', name: 'many', project: 'many', state: 'yourturn', since: t - 9 * min, actions: [{ text: 'a' }, { text: 'b' }, { text: 'c' }, { text: 'd', done: true }] },
    { id: 'p1', name: 'left', project: 'shop', state: 'working', cwd: '/w/shop', lastAt: t },
    { id: 'p2', name: 'right', project: 'shop', state: 'yourturn', cwd: '/w/shop', since: t - min, lastAt: t - min },
    { id: 'f1', name: 'one', project: 'app', state: 'working', cwd: '/w/app-one', repo: 'o/app', files: [{ file: '/w/app-one/src/x.ts', last: t - 10 * min }], lastAt: t },
    { id: 'f2', name: 'two', project: 'app', state: 'working', cwd: '/w/app-two', repo: 'o/app', files: [{ file: '/w/app-two/src/x.ts', last: t - 20 * min }, { file: '/w/app-two/src/y.ts', last: t - 5 * min }], lastAt: t },
    { id: 'cost', name: 'dear', project: 'dear', state: 'working', costToday: SIGNAL.costToday + 5, billing: 'subscription', lastAt: t },
    { id: 'stuck', name: 'loop', project: 'loop', state: 'working', stuck: { kind: 'run', n: 20, minutes: 40, since: t - 40 * min, what: null, failed: 0 }, lastAt: t },
    { id: 'stuck-again', name: 'again', project: 'again', state: 'working', stuck: { kind: 'repeat', n: 7, minutes: 9, since: t - 9 * min, what: 'Run the nightly job tests', failed: 7 }, lastAt: t },
    { id: 'stuck-jobs', name: 'busy', project: 'busy', state: 'working', stuck: { kind: 'run', n: 18, minutes: 30, since: t - 30 * min, what: null, failed: 2 }, summary: { threads: [{ status: 'in_progress' }, { status: 'not_started' }, { status: 'waiting_on_you' }, { status: 'done' }] }, lastAt: t },
    { id: 'gone', name: 'gone', state: 'ended', ctx: 900000, costToday: 99, cwd: '/w/shop', actions: [{ text: 'a' }, { text: 'b' }, { text: 'c' }] },
    { id: 'hub', name: 'hub', hub: true, state: 'working', ctx: 900000, costToday: 99 },
  ]
  const ci = [{ repo: 'o/api', runs: [{ workflowName: 'Tests', headBranch: 'feat/b', status: 'completed', conclusion: 'failure', updatedAt: '2026-12-03T17:50:00Z' }, { workflowName: 'Tests', headBranch: 'feat/b', status: 'completed', conclusion: 'success' }] }]
  const got = practiceSignals(sessions, ci, t)
  const of = (id) => got.filter((x) => x.s.id === id).map((x) => x.lesson)
  const say = (id) => got.find((x) => x.s.id === id)?.try || ''
  assert.deepEqual(of('calm'), [], 'a calm session gives nothing; a cache that runs out matters only while it waits for you')
  assert.deepEqual(of('ci-pr'), ['prove-it-works'])
  assert.match(say('ci-pr'), /^Pull request 7 of web fails the check "unit tests" on CI\. Ask it to run that check on this Mac/)
  assert.deepEqual(of('ci-run'), ['prove-it-works'])
  assert.match(say('ci-run'), /The branch of api fails the run "Tests" on CI/)
  assert.equal(got.find((x) => x.s.id === 'ci-run').at, Date.parse('2026-12-03T17:50:00Z'))
  assert.deepEqual(of('ctx'), ['context-window'])
  assert.match(say('ctx'), /big carries about 180k tokens of context/)
  assert.deepEqual(of('cache'), ['cache-and-cost'])
  assert.match(say('cache'), /warm waits for you and its cache ends in 4 min/)
  assert.deepEqual(of('asks'), ['answer-asks'])
  assert.match(say('asks'), /many asks you 3 things/)
  assert.deepEqual([of('p1'), of('p2')], [['parallel-sessions'], ['parallel-sessions']])
  assert.match(say('p1'), /^left and right work in the same folder, shop\. Give each its own git worktree/)
  assert.deepEqual([of('f1'), of('f2')], [['parallel-sessions'], ['parallel-sessions']])
  assert.match(say('f1'), /^one and two both changed src\/x\.ts\. Let one finish and merge first/)
  assert.deepEqual(of('cost'), ['cost-per-outcome'])
  assert.match(say('cost'), /dear used about \$25 of API value today/)
  assert.deepEqual(of('stuck'), ['reppit'])
  assert.match(say('stuck'), /loop has run 20 commands in 40 min without changing a file\. If it is stuck, ask it to stop and write a short plan/)
  assert.deepEqual(of('stuck-again'), ['reppit'])
  assert.match(say('stuck-again'), /^again ran the same command 7 times in 9 min \(Run the nightly job tests\), and it failed each time\. If it is stuck/)
  assert.deepEqual(of('stuck-jobs'), ['one-session-one-job'])
  assert.match(say('stuck-jobs'), /and it holds 3 jobs\. Split one job off/)
  assert.deepEqual([of('gone'), of('hub')], [[], []], 'an ended session and a hub session give nothing')
  const ids = new Set(lessonIndex().map((l) => l.id))
  for (const x of got) assert.ok(ids.has(x.lesson) && x.try && !/[\u2013\u2014]/.test(x.try) && x.at && x.score > 0, `${x.s.id}: ${x.lesson}`)
  // Below where the rules start, nothing: a session the board does not find stuck, sessions in two worktrees of
  // one repository that share no file, and a cache that still has time.
  const quiet = practiceSignals([
    { id: 'q1', state: 'working', stuck: null, lastAt: t },
    { id: 'q2', state: 'working', lastAt: t },
    { id: 'q3', state: 'working', cwd: '/w/a1', repo: 'o/a', files: [{ file: '/w/a1/src/a.ts', last: t }], lastAt: t },
    { id: 'q4', state: 'working', cwd: '/w/a2', repo: 'o/a', files: [{ file: '/w/a2/src/b.ts', last: t }], lastAt: t },
    { id: 'q5', state: 'yourturn', since: t, cacheUntil: t + 40 * min },
  ], [], t)
  assert.deepEqual(quiet, [])
  // CI that fails on a repository where no session's branch fails: one item, for the session there that moved last.
  const other = practiceSignals([calm, { ...calm, id: 'calm2', name: 'calm2', cwd: '/w/calm2', lastAt: t - 30 * min }], [{ repo: 'o/calm', runs: [{ workflowName: 'Deploy', headBranch: 'main', status: 'completed', conclusion: 'failure' }] }], t)
  assert.deepEqual(other.map((x) => [x.s.id, x.lesson]), [['calm', 'prove-it-works']])
  assert.match(other[0].try, /^CI fails on o\/calm: the run "Deploy" on main/)
})

test('a session seems stuck when it runs the same command again and again, or many commands without changing a file', async () => {
  const { stuckOf, SIGNAL } = await import('../src/ui.mjs')
  const t = Date.parse('2026-12-03T18:00:00Z'), min = 60e3
  const ran = (m, err = false, extra = {}) => ({ at: t - m * min, kind: 'command', what: 'Run the nightly job tests', detail: 'pytest tests/test_nightly.py', err, ...extra })
  const edit = (m) => ({ at: t - m * min, kind: 'edit', what: '/w/jobs/nightly.py', file: '/w/jobs/nightly.py' })
  const files = new Map([['/w/jobs/nightly.py', { file: '/w/jobs/nightly.py', edits: 1, last: t - 30 * min }]])
  // The same failing test 7 times in 9 minutes, after one change half an hour ago.
  const loop = { steps: [edit(30), ...[9, 8, 7, 6, 5, 4, 3].map((m) => ran(m, true))], files }
  assert.deepEqual(stuckOf(loop, t), { kind: 'repeat', n: 7, minutes: 9, since: t - 9 * min, what: 'Run the nightly job tests', failed: 7 })
  // A test run after each change is progress; runs older than the window count no more; helper agents' steps are theirs.
  assert.equal(stuckOf({ steps: [ran(9), edit(8), ran(7), edit(6), ran(5), edit(4), ran(3)], files }, t), null)
  assert.equal(stuckOf({ steps: [ran(30), ran(28), ran(26), ran(24)], files }, t), null)
  assert.equal(stuckOf({ steps: [9, 8, 7, 6, 5].map((m) => ran(m, true, { sub: true })), files }, t), null)
  assert.equal(SIGNAL.stuckRepeat, 4)
  assert.equal(stuckOf({ steps: [ran(9), ran(7), ran(5), ran(3)], files }, t).n, 4)
  // A fix that keeps failing: 6 runs in 10 minutes with changes in between, 4 or more of them failing.
  const failing = { steps: [ran(9, true), edit(8.5), ran(8, true), edit(7.5), ran(7, true), edit(6.5), ran(6, true), edit(5.5), ran(5), edit(4.5), ran(4)], files }
  assert.deepEqual([stuckOf(failing, t).kind, stuckOf(failing, t).n, stuckOf(failing, t).failed], ['repeat', 6, 4])
  const passing = { steps: failing.steps.map((x) => ({ ...x, err: false })), files }
  assert.equal(stuckOf(passing, t), null, 'six passing runs with changes in between are progress')
  // A long run of different commands with no change to a file, in a session that changes files.
  const run = { steps: [edit(60), ...Array.from({ length: 20 }, (_, i) => ({ at: t - (40 - 2 * i) * min, kind: 'command', what: `step ${i}`, detail: `cmd ${i}`, err: i % 5 === 0 }))], files }
  assert.deepEqual(stuckOf(run, t), { kind: 'run', n: 20, minutes: 40, since: t - 40 * min, what: null, failed: 4 })
  assert.equal(stuckOf({ ...run, files: new Map() }, t), null, 'a session that only reads, such as a review, runs commands by design')
  assert.equal(stuckOf({ steps: run.steps.slice(0, 10), files }, t), null, 'fewer than 15 commands')
  // The log marks the step of a command that failed.
  const s = freshState()
  eat(s, JSON.stringify({ type: 'assistant', timestamp: '2026-12-03T17:59:00Z', message: { content: [{ type: 'tool_use', id: 'a1', name: 'Bash', input: { command: 'npm test' } }, { type: 'tool_use', id: 'a2', name: 'Bash', input: { command: 'npm run lint' } }] } }))
  eat(s, JSON.stringify({ type: 'user', timestamp: '2026-12-03T17:59:10Z', message: { content: [{ type: 'tool_result', tool_use_id: 'a1', is_error: true, content: 'Exit code 1' }, { type: 'tool_result', tool_use_id: 'a2', content: 'ok' }] } }))
  assert.deepEqual(s.steps.map((x) => !!x.err), [true, false])
  assert.equal(s.errors, 1)
})

test('two sessions overlap when they changed the same file lately, work in one folder, or on one branch; idle, ended and hub sessions do not', async () => {
  const { overlapsOf, SIGNAL } = await import('../src/ui.mjs')
  const t = Date.parse('2026-12-03T18:00:00Z'), min = 60e3
  const f = (file, m = 10) => ({ file, edits: 1, last: t - m * min })
  const sessions = [
    { id: 'p', name: 'left', state: 'working', cwd: '/r/one', repo: 'o/r', branch: 'feat/x', files: [f('/r/one/src/a.ts'), f('/r/one/src/b.ts', 20)] },
    { id: 'q', name: 'right', state: 'yourturn', cwd: '/r/two', repo: 'o/r', branch: 'feat/y', files: [f('/r/two/src/a.ts', 5), f('/r/two/src/b.ts', 30), f('/r/two/src/c.ts')] },
    { id: 'r', name: 'same-folder', state: 'working', cwd: '/r/one', repo: 'o/r', branch: 'feat/x', files: [f('/r/one/src/z.ts', 5 * 60)] },
    { id: 'old', name: 'old', state: 'working', cwd: '/r/three', repo: 'o/r', files: [f('/r/three/src/a.ts', SIGNAL.sharedFileHours * 60 + 5)] },
    { id: 'idle', name: 'idle', state: 'parked', cwd: '/r/one', repo: 'o/r', files: [f('/r/one/src/a.ts')] },
    { id: 'gone', name: 'gone', state: 'ended', cwd: '/r/one', repo: 'o/r', files: [f('/r/one/src/a.ts')] },
    { id: 'hub', name: 'hub', hub: true, state: 'working', cwd: '/r/one', repo: 'o/r', files: [f('/r/one/src/a.ts')] },
  ]
  const o = overlapsOf(sessions, t)
  assert.deepEqual([...o.keys()], ['p', 'q', 'r', 'old'], 'one list for each session that runs, idle for less than hours')
  assert.deepEqual(o.get('p'), [
    { id: 'q', name: 'right', files: ['src/a.ts', 'src/b.ts'], filesCount: 2, copy: true, sameFolder: false, branch: null, at: t - 5 * min },
    { id: 'r', name: 'same-folder', files: [], filesCount: 0, copy: false, sameFolder: true, branch: 'feat/x', at: null },
  ], 'shared files first, as paths in its own folder, then the session in the same folder and on the same branch')
  assert.deepEqual(o.get('q').map((x) => [x.id, x.files]), [['p', ['src/a.ts', 'src/b.ts']]])
  assert.deepEqual(o.get('old'), [], 'a change older than the window counts no more')
  // Two sessions on one branch of one repository in two folders.
  const twin = overlapsOf([{ id: 'a', state: 'working', cwd: '/x/1', repo: 'o/x', branch: 'main' }, { id: 'b', state: 'working', cwd: '/x/2', repo: 'o/x', branch: 'main' }], t)
  assert.equal(twin.get('a')[0].branch, 'main')
  assert.equal(twin.get('a')[0].sameFolder, false)
})

test('/api/board says which sessions seem stuck and which may change the same files, from their logs', async () => {
  const { spawn } = await import('node:child_process')
  const cwd = join(dir, 'overlap-project')
  mkdirSync(projectDir(cwd), { recursive: true })
  mkdirSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions'), { recursive: true })
  const ago = (m) => new Date(Date.now() - m * 60e3).toISOString()
  const use = (m, id, name, input) => line({ type: 'assistant', timestamp: ago(m), message: { content: [{ type: 'tool_use', id, name, input }] } })
  const result = (m, id, err) => line({ type: 'user', timestamp: ago(m), message: { content: [{ type: 'tool_result', tool_use_id: id, is_error: err, content: err ? 'MemoryError' : 'ok' }] } })
  const busy = '77777777-2222-4333-8444-555555555555', idle = '88888888-2222-4333-8444-555555555555'
  let looping = use(30, 'e1', 'Edit', { file_path: join(cwd, 'jobs/nightly.py') })
  for (let k = 0; k < 6; k++) looping += use(9 - k, `t${k}`, 'Bash', { command: 'pytest tests/test_nightly.py', description: 'Run the nightly job tests' }) + result(9 - k - 0.2, `t${k}`, true)
  const other = use(20, 'e2', 'Edit', { file_path: join(cwd, 'jobs/nightly.py') }) + line({ type: 'assistant', timestamp: ago(2), message: { content: [{ type: 'text', text: 'I changed the job too. Shall I go on?' }] } })
  const kids = [spawn('sleep', ['120'], { detached: true, stdio: 'ignore' }), spawn('sleep', ['120'], { detached: true, stdio: 'ignore' })]
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${kids[0].pid}.json`), JSON.stringify({ pid: kids[0].pid, sessionId: busy, cwd, name: 'nightly', status: 'busy', statusUpdatedAt: Date.now() - 60e3, kind: 'interactive' }))
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${kids[1].pid}.json`), JSON.stringify({ pid: kids[1].pid, sessionId: idle, cwd, name: 'helper', status: 'idle', statusUpdatedAt: Date.now() - 120e3, kind: 'interactive' }))
  writeFileSync(join(projectDir(cwd), `${busy}.jsonl`), looping)
  writeFileSync(join(projectDir(cwd), `${idle}.jsonl`), other)
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const b = await (await fetch(url + 'api/board')).json()
    const a = b.sessions.find((x) => x.id === busy), c = b.sessions.find((x) => x.id === idle)
    assert.equal(a.state, 'working')
    assert.deepEqual([a.stuck.kind, a.stuck.n, a.stuck.failed, a.stuck.what], ['repeat', 6, 6, 'Run the nightly job tests'])
    assert.ok(a.stuck.minutes >= 8 && a.stuck.minutes <= 10)
    assert.equal(c.state, 'asks')
    assert.equal(c.stuck, null, 'only a session that runs is looked at')
    assert.deepEqual(a.overlaps.map((o) => [o.id, o.name, o.files, o.sameFolder]), [[idle, 'helper', ['jobs/nightly.py'], true]])
    assert.deepEqual(c.overlaps.map((o) => o.id), [busy])
    for (const s of b.sessions) assert.ok(Array.isArray(s.overlaps) && 'stuck' in s, `${s.id} has both fields`)
  } finally {
    server.close()
    for (const k of kids) k.kill()
  }
})

test('the practice cards are one per lesson and name every session it applies to, none for an ended or long idle session', async () => {
  const { practiceOf, PRACTICE_MAX, PRACTICE_HOURS, YOUR_TURN_HOURS } = await import('../src/ui.mjs')
  const { createHash } = await import('node:crypto')
  const t = Date.parse('2026-12-03T18:00:00Z'), min = 60e3
  const keyOf = (sid, lesson) => createHash('sha1').update(`${sid}|${lesson}`.toLowerCase().replace(/\W+/g, ' ').trim()).digest('hex').slice(0, 12)
  const said = (lesson, text, at = t - 2 * min) => ({ practice: { lesson, try: text }, practiceAt: at })
  const sessions = [
    // A summary and a rule name the same session and lesson: one item, the more useful one (the cache rule).
    { id: 'a', name: 'alpha', project: 'shop', state: 'asks', since: t - min, cacheUntil: t + 3 * min, terminal: { app: 'Terminal' }, summary: said('cache-and-cost', 'Answer it within five minutes.') },
    // A waiting session's summary is more useful than the context rule, so the summary leads the card.
    { id: 'b', name: 'beta', project: 'docs', state: 'yourturn', since: t - min, ctx: 200000, summary: said('context-window', 'Ask it to write a note on the docs work, then /compact.') },
    { id: 'c', name: 'gamma', state: 'ended', summary: said('prove-it-works', 'Run the tests.'), ctx: 900000 },
    { id: 'd', name: 'delta', state: 'working', summary: said('a-lesson-we-do-not-have', 'Do something.') },
    { id: 'e', name: 'eps', state: 'working', summary: said('prove-it-works', 'Run the tests.', t - (PRACTICE_HOURS + 1) * 3600e3) },
    { id: 'f', name: 'phi', state: 'working', summary: said('write-a-spec', 'Ask it to write the spec of the export to a file first.', t - 5 * min) },
    // Two more sessions with a full context window join beta's card.
    { id: 'g', name: 'big', state: 'working', ctx: 180000, lastAt: t - min },
    { id: 'h', name: 'bigger', state: 'working', ctx: 240000, lastAt: t - 3 * min },
    // Idle for hours: no card, though it has a full context window, a summary's item and things open for you.
    { id: 'i', name: 'idle', state: 'parked', since: t - (YOUR_TURN_HOURS + 5) * 3600e3, ctx: 500000, actions: [{ text: 'x' }, { text: 'y' }, { text: 'z' }], summary: said('write-a-spec', 'Write it down.') },
  ]
  const cards = practiceOf(sessions, [], t)
  assert.deepEqual(cards.map((p) => [p.lesson.id, p.session.id, p.source, p.sessions.map((x) => x.id)]), [
    ['cache-and-cost', 'a', 'signal', ['a']],
    ['context-window', 'b', 'summary', ['b', 'g', 'h']],
    ['write-a-spec', 'f', 'summary', ['f']],
  ], 'one card for each lesson, with every session it applies to, the most useful first')
  const ctx = cards[1]
  assert.equal(ctx.try, 'Ask it to write a note on the docs work, then /compact.', 'a summary that leads keeps its own sentence')
  assert.deepEqual(ctx.sessions.map((x) => [x.id, x.source, x.key]), [['b', 'summary', keyOf('b', 'context-window')], ['g', 'signal', keyOf('g', 'context-window')], ['h', 'signal', keyOf('h', 'context-window')]])
  assert.match(ctx.sessions[1].try, /^big carries about 180k tokens of context/, 'each session keeps its own sentence on the list')
  assert.equal(ctx.id, keyOf('b', 'context-window'), 'a card has the id of its lead, as when a card named one session, so done marks still match')
  const first = cards[0]
  assert.deepEqual(first.session, { id: 'a', name: 'alpha', project: 'shop', tab: true })
  assert.deepEqual(first.lesson, { id: 'cache-and-cost', title: 'Cache and cost' })
  assert.equal(new Set(cards.map((p) => p.lesson.id)).size, cards.length, 'one card for each lesson')
  assert.ok(!cards.some((p) => p.sessions.some((x) => ['c', 'i'].includes(x.id))), 'no ended session, no session idle for hours')
  assert.equal(cards[2].session.tab, false, 'a session without a terminal tab has no Go to tab')
  // Several sessions with the same signal: one sentence that names them all, once.
  const many = Array.from({ length: 6 }, (_, i) => ({ id: `s${i}`, name: `s${i}`, state: 'working', ctx: 300000 + i * 1000, lastAt: t - i * min }))
  const one = practiceOf(many, [], t)
  assert.equal(one.length, 1)
  assert.equal(one[0].try, 's0 (300k tokens), s1 (301k tokens), s2 (302k tokens), s3 (303k tokens) and 2 more carry a lot of context, and every turn reads all of it again. At the next break, run /compact in each with a note on what to keep, or have one write what it knows to a file and start a new session from that note.')
  assert.equal(one[0].sessions.length, 6)
  // Three sessions in one folder: one card, one sentence; two in another repository that changed one file: the same card.
  const side = practiceOf([
    { id: 'l', name: 'left', state: 'working', cwd: '/w/shop', lastAt: t },
    { id: 'm', name: 'mid', state: 'working', cwd: '/w/shop', lastAt: t - min },
    { id: 'r', name: 'right', state: 'yourturn', since: t - min, cwd: '/w/shop', lastAt: t - 2 * min },
    { id: 'o', name: 'one', state: 'working', cwd: '/w/app-one', repo: 'o/app', files: [{ file: '/w/app-one/src/x.ts', last: t - 10 * min }], lastAt: t },
    { id: 'w', name: 'two', state: 'working', cwd: '/w/app-two', repo: 'o/app', files: [{ file: '/w/app-two/src/x.ts', last: t - 20 * min }], lastAt: t },
  ], [], t)
  assert.equal(side.length, 1)
  assert.deepEqual(side[0].sessions.map((x) => x.id).sort(), ['l', 'm', 'o', 'r', 'w'])
  assert.equal(side[0].try, 'left, mid and right work in the same folder, shop. one and two both changed src/x.ts. Give each its own git worktree and branch, so they never change the same files at once. Let one finish and merge first, and have the other take that in before it goes on.')
  // At most 12 cards: twenty sessions, each with its own lesson from its summary.
  const lessons = ['how-agents-work', 'clear-requests', 'context-window', 'cache-and-cost', 'answer-asks', 'one-session-one-job', 'prove-it-works', 'reppit', 'write-a-spec', 'project-instructions', 'skills', 'tools-and-mcp', 'hooks-and-subagents', 'agent-ready-repo', 'parallel-sessions']
  const lots = lessons.map((l, i) => ({ id: `x${i}`, name: `x${i}`, state: 'working', summary: said(l, `Try ${l}.`, t - i * min) }))
  const big = practiceOf(lots, [], t)
  assert.equal(PRACTICE_MAX, 12)
  assert.equal(big.length, 12)
  assert.deepEqual(big.slice(0, 2).map((p) => p.session.id), ['x0', 'x1'], 'as useful: the newest first')
  // One session with many signals leads at most 3 cards; a card it would lead goes to the next session on it.
  const loud = { id: 'x', name: 'x', state: 'asks', since: t - min, cacheUntil: t + 2 * min, ctx: 300000, costToday: 50, stuck: { kind: 'run', n: 40, minutes: 60, since: t - 60 * min, what: null, failed: 0 }, actions: [{ text: 'a' }, { text: 'b' }, { text: 'c' }], lastAt: t }
  assert.deepEqual(practiceOf([loud], [], t).map((p) => p.lesson.id), ['cache-and-cost', 'answer-asks', 'reppit'])
  const quiet = { id: 'q', name: 'q', state: 'working', ctx: 160000, lastAt: t - 30 * min }
  const shared = practiceOf([loud, quiet], [], t)
  assert.deepEqual(shared.map((p) => [p.lesson.id, p.session.id]), [['cache-and-cost', 'x'], ['answer-asks', 'x'], ['reppit', 'x'], ['context-window', 'q']])
  assert.deepEqual(shared[3].sessions.map((x) => x.id), ['q', 'x'])
})

test('the Library serves practice items for the sessions that run, at most 12, and none for an ended session', async () => {
  const cwd = join(dir, 'practice-project')
  mkdirSync(projectDir(cwd), { recursive: true })
  mkdirSync(cwd, { recursive: true })
  const id = '33333333-2222-4333-8444-555555555555'
  const ended = '44444444-2222-4333-8444-555555555555'
  const today = new Date().toLocaleDateString('sv-SE')
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: id, cwd, name: 'practice-1', status: 'busy', statusUpdatedAt: Date.now() - 60e3 }))
  writeFileSync(join(projectDir(cwd), `${id}.jsonl`), line({ type: 'ai-title', aiTitle: 'A long session' }))
  writeFileSync(join(process.env.ARETUZA_HOME, 'sessions', `${id}.json`), JSON.stringify({ day: today, cost: 3, dayStart: 0, ctx: 400000 }))
  writeFileSync(join(process.env.ARETUZA_HOME, 'sessions', `${ended}.json`), JSON.stringify({ day: today, cost: 90, dayStart: 0, ctx: 500000, at: Date.now() - 600e3 }))
  await board() // the newest board, which the Library reads
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const lib = await (await fetch(url + 'api/library')).json()
    assert.ok(Array.isArray(lib.practice) && lib.practice.length <= 12)
    const mine = lib.practice.find((p) => p.session.id === id)
    assert.ok(mine, 'the running session with a full context window has an item')
    assert.deepEqual([mine.lesson.id, mine.source, mine.session.name], ['context-window', 'signal', 'practice-1'])
    assert.ok(!lib.practice.some((p) => p.session.id === ended), 'an ended session has none, although it cost $90 today')
    const only = await (await fetch(url + 'api/library/practice')).json()
    assert.deepEqual(only.practice.map((p) => p.id), lib.practice.map((p) => p.id))
  } finally { server.close() }
})

test('a practice card names the session, opens its lesson, and Done hides it for 7 days and counts as a decision', async () => {
  const { practiceCard, visiblePractice, practiceDone, withDone, tryNowLine, lessonsOf, PRACTICE_DONE_DAYS } = await import('../src/ui/library.js')
  const { readFileSync } = await import('node:fs')
  const all = lessonsOf(JSON.parse(readFileSync(new URL('../src/library/curriculum.json', import.meta.url), 'utf8')))
  const t = Date.parse('2026-12-03T18:00:00Z')
  const item = (id, sid, lesson, title = lesson) => ({ id, session: { id: sid, name: sid, project: 'shop', tab: true }, lesson: { id: lesson, title }, try: `Try ${id}`, source: 'signal', at: t })
  const card = practiceCard({ ...item('aaaaaaaaaaaa', 'shop-api', 'parallel-sessions', 'Run several sessions at once'), try: 'Give each <b>its</b> own worktree.' }, all, { connected: false })
  assert.ok(card.includes('<b>shop-api</b>') && card.includes('shop · seen on the board'))
  assert.ok(card.includes('data-lesson="parallel-sessions" data-from="practice"') && card.includes('Run several sessions at once'))
  assert.ok(card.includes('Free with an account on code.widal.com'), 'a lesson of a locked track says so')
  assert.ok(card.includes('Give each &lt;b&gt;its&lt;/b&gt; own worktree.'), 'the text is escaped')
  assert.ok(card.includes('data-lib="focus" data-sid="shop-api">Go to tab'))
  assert.ok(card.includes('data-lib="done" data-practice-id="aaaaaaaaaaaa"'))
  assert.ok(/data-lib="focus" data-sid="s1" disabled/.test(practiceCard({ ...item('bbbbbbbbbbbb', 's1', 'answer-asks'), session: { id: 's1', name: 's1', tab: false } }, all)), 'no tab, no Go to tab')
  assert.ok(!practiceCard(item('bbbbbbbbbbbb', 's1', 'answer-asks', 'Answer what the agent asks'), all, { connected: false }).includes('Free with an account'), 'a Basics lesson is open')
  // Done: hidden for 7 days for that session and lesson, then back if the item is still there.
  const items = [item('aaaaaaaaaaaa', 's1', 'cache-and-cost'), item('bbbbbbbbbbbb', 's1', 'context-window'), item('cccccccccccc', 's2', 'cache-and-cost')]
  assert.equal(PRACTICE_DONE_DAYS, 7)
  const done = withDone({}, 'aaaaaaaaaaaa', t)
  assert.deepEqual(visiblePractice(items, done, t + 864e5).map((p) => p.id), ['bbbbbbbbbbbb', 'cccccccccccc'])
  assert.deepEqual(visiblePractice(items, done, t + 8 * 864e5).map((p) => p.id), ['aaaaaaaaaaaa', 'bbbbbbbbbbbb', 'cccccccccccc'], 'back after 7 days')
  assert.deepEqual(practiceDone(t, JSON.stringify({ aaaaaaaaaaaa: t - 864e5, bbbbbbbbbbbb: t - 9 * 864e5, '../x': t, cccccccccccc: 'x' })), { aaaaaaaaaaaa: t - 864e5 }, 'old marks and junk are dropped')
  assert.deepEqual(practiceDone(t, 'not json'), {})
  assert.deepEqual(visiblePractice([{ id: 'dddddddddddd' }, null], {}, t), [], 'an item without a session or a lesson is not shown')
  // The tower's one line: the first card that is not done, and nothing when all are done.
  assert.match(tryNowLine(items, done, t), /<a class="lib-try-now" href="\/library\/practice"[^>]*><b>Try now<\/b><span>s1: Try bbbbbbbbbbbb<\/span><\/a>/)
  assert.equal(tryNowLine(items, { aaaaaaaaaaaa: t, bbbbbbbbbbbb: t, cccccccccccc: t }, t), '')
  assert.match(tryNowLine([{ ...items[0], try: 's1 waits for you and its cache ends in 4 min.' }], {}, t), /<span>s1 waits for you/, 'no name twice')
  const lib = readFileSync(new URL('../src/ui/library.js', import.meta.url), 'utf8')
  const click = lib.slice(lib.indexOf('function practiceDoneClick('), lib.indexOf('\n}\n', lib.indexOf('function practiceDoneClick(')))
  assert.ok(click.includes("localSet('library-practice-done'") && click.includes('noteDecision()'), 'Done is kept in the browser and counts as a decision answered')
  assert.ok(lib.includes("tab('shelf', 'Practice on your work'") && lib.includes("tab('reading', 'Courses and reading'") && lib.includes('function notesPart()') && lib.includes('${tryNowLine(S.data?.practice)}'))
  // Go to tab on the Library's page brings the session's tab to the front from the board the page reads.
  const page = readFileSync(new URL('../src/ui/library-page.js', import.meta.url), 'utf8')
  assert.ok(page.includes("post('/api/focus', { pid: s.pid })") && page.includes('focusTab,'))
})

// ---- Decisions are answered, never ticked (Nils, 3 Dec 2026): Decide writes down what the person decided,
// and can tell the session; Dismiss drops it with an optional reason; a plain thing to do gets Done. Every
// answer is a line in decisions.jsonl in the tool's folder.
test('an ask is a decision when it is a question or a choice, a task when it is a plain thing to do, and a decision when unsure', async () => {
  const { kindOf, choicesOf, decisionMessage } = await import('../src/ui/decisions.js')
  const server = await import('../src/ui.mjs')
  for (const t of ['Say whether to open the pull request against main', 'Approve the new permission text', 'Confirm the maintenance window on Saturday at 06:00', 'Pick the example customer', 'Which version number do you want?', 'Something unclear']) assert.equal(kindOf(t), 'decision', t)
  for (const t of ['Give the signing key for the beta build', 'Post the notes', 'the Slack app token', 'Review pull request 88']) assert.equal(kindOf(t), 'task', t)
  assert.deepEqual(choicesOf('Pick Postgres or SQLite'), ['Postgres', 'SQLite'])
  assert.deepEqual(choicesOf('Should I merge it now or wait for review?'), ['Merge it now', 'Wait for review'])
  assert.deepEqual(choicesOf('Choose the region: us-east-1, eu-west-1 or ap-south-1'), ['us-east-1', 'eu-west-1', 'ap-south-1'])
  assert.deepEqual(choicesOf('Say whether refunds go in'), ['Yes', 'No'])
  assert.deepEqual(choicesOf('Pick the example customer'), [])
  assert.deepEqual(choicesOf('Give the key, the token (or a new one, made today with the old account and its settings) and more'), [], 'no choices when the parts are not short options')
  // The page shows the very text that the server types into the tab.
  for (const [ask, text] of [['Pick one', 'Yes'], ['Say whether\nto merge', '  No,\twait  '], ['A "quoted" ask', 'Do it']]) assert.equal(decisionMessage(ask, text), server.decisionMessage(ask, text))
  assert.equal(decisionMessage('Pick Postgres or SQLite', 'SQLite'), 'Decision on "Pick Postgres or SQLite": SQLite')
  const { DECISION_MAX, REASON_MAX } = await import('../src/ui/decisions.js')
  assert.deepEqual([DECISION_MAX, REASON_MAX], [server.DECISION_MAX, server.REASON_MAX], 'the page and the server allow the same lengths')
})

test('no tick box is left on a decision item: the board, the sheet, Needs you and the details have Decide, Dismiss or Done', async () => {
  const { decisionBoard, decisionsSheet, itemRow } = await import('../src/ui/decisions.js')
  const { readFileSync } = await import('node:fs')
  const s = { id: 'a', name: 'shop-api', state: 'asks', since: mins(2), terminal: { app: 'Terminal' }, foreground: true, actions: [item('Say whether to merge'), item('Give the signing key')] }
  for (const html of [decisionBoard([s]), decisionsSheet([s])]) {
    assert.ok(!/checkbox|data-done/.test(html), 'no tick box')
    assert.ok(/data-ask="decide"[^>]*>Decide</.test(html) && /data-ask="done"[^>]*>Done</.test(html) && /data-ask="dismiss"[^>]*>Dismiss</.test(html))
  }
  const read = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')
  const app = read('app.js')
  assert.ok(!/checkbox|data-done|api\/action|box\.checked/.test(app), 'the page has no tick box and no old marking call')
  assert.ok(app.includes("itemList(s, open, 'needs'") && app.includes("itemList(s, open, 'detail'"), 'Needs you and the details list the items with their answers')
  const css = read('style.css') + read('tower.css') + read('sheet.css')
  assert.ok(!/\.todo[ .{]|\.note-items (label|input)|checkbox/.test(css), 'no style for a tick box')
  // The form opens only where it was asked for, with the quick choices, Log it, and Log and tell the session.
  const open = { open: { sid: 'a', key: s.actions[0].key, mode: 'decide', where: 'needs' }, draft: 'Merge <it>' }
  const row = itemRow(s, s.actions[0], 'needs', open)
  assert.ok(row.includes('value="Merge &lt;it&gt;"') && row.includes('data-choice="Yes"') && />Log it</.test(row) && /value="send">Log and tell the session</.test(row))
  assert.ok(!itemRow(s, s.actions[0], 'board', open).includes('<form'), 'not in another place')
  const away = itemRow({ ...s, foreground: false }, s.actions[0], 'needs', open)
  assert.ok(!/value="send"|value="choose"/.test(away) && away.includes('the agent is not the program in front of its tab'), 'no telling without a tab where the agent is in front: one line says why')
  const dismiss = itemRow(s, s.actions[1], 'detail', { open: { sid: 'a', key: s.actions[1].key, mode: 'dismiss', where: 'detail' } })
  assert.ok(dismiss.includes('Why drop it?') && />Dismiss it</.test(dismiss) && !dismiss.includes('required'), 'a reason is optional')
  assert.ok(/data-ask="decide"[^>]*disabled title="Answer it on the hub"/.test(itemRow({ ...s, hub: true }, s.actions[0], 'board')), 'a hub session is answered on the hub')
})

test('the decision log sheet groups the answers by day, newest first, and says what was decided, dismissed or done, and whether it was sent', async () => {
  const { decisionLogSheet, logDays, dayLabel, recentLog } = await import('../src/ui/decisions.js')
  const at = new Date(2026, 11, 3, 15, 30).getTime()
  const e = (min, o) => ({ at: at - min * 60e3, id: 'x', name: 'shop-api', project: 'shop', ask: 'Say whether to merge', key: 'abcdef012345', ...o })
  const entries = [e(5, { action: 'decide', text: 'Yes, <merge>', sent: true }), e(60, { action: 'dismiss', text: '', sent: false }), e(26 * 60, { action: 'done', text: '', sent: false, name: null, project: 'docs' })]
  assert.deepEqual(logDays(entries).map((d) => d.entries.length), [2, 1])
  assert.equal(dayLabel(at, at), 'Today')
  assert.equal(dayLabel(at - 26 * 3600e3, at), 'Yesterday')
  const html = decisionLogSheet({ decisions: entries, total: 3 }, { now: at })
  assert.ok(html.indexOf('Today') < html.indexOf('Yesterday'))
  for (const want of ['<b>shop-api</b>', 'Say whether to merge', '<b>Decided</b>', 'Yes, &lt;merge&gt;', 'sent to the session', '<b>Dismissed</b>', 'no reason given', 'not sent', '<b>Done</b>', '<b>docs</b>']) assert.ok(html.includes(want), want)
  assert.match(decisionLogSheet({ decisions: [], total: 0 }), /Nothing logged yet/)
  assert.match(decisionLogSheet({ decisions: entries.slice(0, 1), total: 250 }), /the newest 1 of 250/)
  assert.ok(recentLog(entries.slice(0, 2)).includes('Yes, &lt;merge&gt;'))
})

test('decide, dismiss and done each write a line in the decision log and take the item off the board; old marks still hide items', async () => {
  const { spawn } = await import('node:child_process')
  const { readFileSync, existsSync } = await import('node:fs')
  const { createHash } = await import('node:crypto')
  const { readDecisions } = await import('../src/ui.mjs')
  const id = '44444444-2222-4333-8444-555555555555'
  const cwd = join(dir, 'decide-project')
  mkdirSync(projectDir(cwd), { recursive: true })
  // A made-up running session: a process of its own, with no terminal, so nothing can ever be typed into it.
  const child = spawn('sleep', ['120'], { detached: true, stdio: 'ignore' })
  const asks = ['say whether to open the pull request or wait', 'give the signing key', 'confirm Saturday at 06:00', 'post the notes', 'pick the example customer']
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${child.pid}.json`), JSON.stringify({ pid: child.pid, sessionId: id, cwd, name: 'decide-test', status: 'idle', statusUpdatedAt: Date.now() - 60e3, kind: 'interactive' }))
  writeFileSync(join(projectDir(cwd), `${id}.jsonl`), line({ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: `Waiting on you: ${asks.join(', ')}.` }] } }))
  const keyOf = (t) => createHash('sha1').update(t.toLowerCase().replace(/\W+/g, ' ').trim()).digest('hex').slice(0, 12)
  // A mark that the tick box of the board before December 2026 wrote: the item stays handled.
  const marksFile = join(process.env.ARETUZA_HOME, 'ui-actions.json')
  const before = existsSync(marksFile) ? JSON.parse(readFileSync(marksFile, 'utf8')) : {}
  writeFileSync(marksFile, JSON.stringify({ ...before, [id]: { [keyOf('post the notes')]: { done: true, at: Date.now() - 864e5 } } }))
  const items = async () => (await board()).sessions.find((x) => x.id === id)?.actions || []
  const open = async () => (await items()).filter((a) => !a.done).map((a) => a.text)
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    assert.deepEqual(await open(), ['say whether to open the pull request or wait', 'give the signing key', 'confirm Saturday at 06:00', 'pick the example customer'], 'the item ticked before is not on the board')
    const post = (b) => fetch(url + 'api/decision', { method: 'POST', headers: { 'content-type': 'application/json', origin: url.slice(0, -1) }, body: JSON.stringify(b) }).then(async (r) => ({ status: r.status, body: await r.json() }))
    const k = (t) => keyOf(t)
    // decide, logged only
    const d = await post({ id, key: k(asks[0]), action: 'decide', text: '  Wait\nfor review ', send: false })
    assert.equal(d.status, 200, JSON.stringify(d.body))
    assert.deepEqual([d.body.action, d.body.text, d.body.sent, d.body.ask, d.body.name, d.body.project], ['decide', 'Wait for review', false, asks[0], 'decide-test', 'decide-project'])
    // dismiss with a reason, and done
    assert.equal((await post({ id, key: k(asks[1]), action: 'dismiss', text: 'Not needed any more' })).status, 200)
    assert.equal((await post({ id, key: k(asks[2]), action: 'done' })).status, 200)
    assert.deepEqual(await open(), ['pick the example customer'], 'each answered item leaves the board')
    const lines = readFileSync(join(process.env.ARETUZA_HOME, 'decisions.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((e) => e.id === id)
    assert.deepEqual(lines.map((e) => [e.action, e.ask, e.text, e.sent]), [['decide', asks[0], 'Wait for review', false], ['dismiss', asks[1], 'Not needed any more', false], ['done', asks[2], '', false]])
    for (const e of lines) for (const f of ['at', 'id', 'name', 'project', 'ask', 'action', 'text', 'sent']) assert.ok(f in e, `${e.action}: ${f}`)
    const marks = JSON.parse(readFileSync(marksFile, 'utf8'))[id]
    assert.equal(marks[k(asks[0])].action, 'decide')
    assert.ok(marks[keyOf('post the notes')].done, 'the old mark is kept')
    // Answered once is enough.
    assert.match((await post({ id, key: k(asks[0]), action: 'decide', text: 'again' })).body.error, /answered already/)
    // The log, newest first, from the server.
    const log = await (await fetch(url + 'api/decisions')).json()
    assert.deepEqual(log.decisions.filter((e) => e.id === id).map((e) => e.action), ['done', 'dismiss', 'decide'])
    // The details of the session show its last three answers.
    assert.deepEqual((await (await fetch(url + `api/session/${id}`)).json()).decisions.map((e) => e.action), ['done', 'dismiss', 'decide'])
    // Through the server, telling the session goes through the real message path, which refuses a session
    // without a terminal: nothing is typed, nothing logged, and the item stays.
    const refused = await post({ id, key: k(asks[4]), action: 'decide', text: 'The first one', send: true })
    assert.equal(refused.status, 400)
    assert.match(refused.body.error, /no terminal[^]*Nothing was logged/)
    assert.deepEqual(await open(), ['pick the example customer'])
    assert.equal(readDecisions({ id }).total, 3)
  } finally {
    server.close()
    child.kill()
  }
})

test('Log and tell the session calls the message path only after every check, and logs only what was sent', async () => {
  const { spawn } = await import('node:child_process')
  const { createHash } = await import('node:crypto')
  const { recordDecision, readDecisions, DECISION_MAX } = await import('../src/ui.mjs')
  const id = '55555555-2222-4333-8444-555555555555'
  const cwd = join(dir, 'tell-project')
  mkdirSync(projectDir(cwd), { recursive: true })
  const child = spawn('sleep', ['120'], { detached: true, stdio: 'ignore' })
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${child.pid}.json`), JSON.stringify({ pid: child.pid, sessionId: id, cwd, name: 'tell-test', status: 'idle', statusUpdatedAt: Date.now() - 60e3, kind: 'interactive' }))
  writeFileSync(join(projectDir(cwd), `${id}.jsonl`), line({ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'Waiting on you: pick Postgres or SQLite, and say whether to deploy.' }] } }))
  const key = (t) => createHash('sha1').update(t.toLowerCase().replace(/\W+/g, ' ').trim()).digest('hex').slice(0, 12)
  const calls = []
  const tell = async (pid, text) => { calls.push([pid, text]); return { sent: text } }
  try {
    const pick = key('pick Postgres or SQLite')
    // Every bad input is refused before anything is sent.
    const bad = [
      [{ id: 'x', key: pick, action: 'decide', text: 'SQLite', send: true }, /not a session/],
      [{ id: '77777777-2222-4333-8444-555555555555', key: pick, action: 'decide', text: 'SQLite', send: true }, /not on the board/],
      [{ id, key: 'nothex', action: 'decide', text: 'SQLite', send: true }, /not a thing a session asks/],
      [{ id, key: 'abcdef012345', action: 'decide', text: 'SQLite', send: true }, /not one of the things this session asks/],
      [{ id, key: pick, action: 'agree', text: 'SQLite', send: true }, /decide, dismiss or done/],
      [{ id, key: pick, action: 'decide', text: '  \n ', send: true }, /Write what you decided/],
      [{ id, key: pick, action: 'decide', text: 'x'.repeat(DECISION_MAX + 1), send: true }, /at most 1000 fit/],
      [{ id, key: pick, action: 'decide', text: { a: 1 }, send: true }, /plain text/],
      [{ id, key: pick, action: 'decide', text: 'SQLite', send: 'yes' }, /true or false/],
      [{ id, key: pick, action: 'dismiss', text: 'x'.repeat(301) }, /at most 300 fit/],
      [{ id, key: pick, action: 'dismiss', text: 'no', send: true }, /Only a decision is sent/],
      [{ id: 'hub:abc', key: pick, action: 'done' }, /not a session/],
      [null, /not a session/],
    ]
    for (const [input, why] of bad) await assert.rejects(recordDecision(input, { tell }), why, JSON.stringify(input))
    assert.equal(calls.length, 0, 'nothing was sent for bad input')
    // A message path that refuses (no tab, or the agent is not in front): nothing is logged, the item stays.
    await assert.rejects(recordDecision({ id, key: pick, action: 'decide', text: 'SQLite', send: true }, { tell: async () => { throw new Error('The agent is not the foreground program of its tab, so nothing was typed.') } }), /foreground[^]*Nothing was logged/)
    assert.equal(readDecisions({ id }).total, 0)
    // All checks pass: the exact text goes to the session, then the line is written with sent: true.
    const e = await recordDecision({ id, key: pick, action: 'decide', text: 'SQLite', send: true }, { tell })
    assert.deepEqual(calls, [[child.pid, 'Decision on "pick Postgres or SQLite": SQLite']])
    assert.equal(e.sent, true)
    assert.deepEqual(readDecisions({ id }).decisions.map((x) => [x.action, x.text, x.sent]), [['decide', 'SQLite', true]])
    // Log it alone never calls the message path.
    await recordDecision({ id, key: key('say whether to deploy'), action: 'decide', text: 'No', send: false }, { tell })
    assert.equal(calls.length, 1)
  } finally { child.kill() }
})

test('GET /api/decisions gives the newest first, at most 200, and skips broken lines', async () => {
  const { appendFileSync: append } = await import('node:fs')
  const { readDecisions, LOG_MAX } = await import('../src/ui.mjs')
  assert.equal(LOG_MAX, 200)
  const file = join(process.env.ARETUZA_HOME, 'decisions.jsonl')
  const base = Date.now() - 864e5
  let text = ''
  for (let i = 0; i < 230; i++) text += JSON.stringify({ at: base + i * 1000, id: '66666666-2222-4333-8444-555555555555', name: 'many', ask: `ask ${i}`, key: 'abcdef012345', action: 'done', text: '', sent: false }) + '\n'
  append(file, text + 'not json\n{"at":"soon","action":"done"}\n{"at":1,"action":"steal"}\n')
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const r = await fetch(url + 'api/decisions')
    assert.equal(r.status, 200)
    const log = await r.json()
    assert.equal(log.decisions.length, 200, 'at most 200')
    assert.ok(log.total >= 230, 'the count of every good line')
    for (let i = 1; i < log.decisions.length; i++) assert.ok(log.decisions[i - 1].at >= log.decisions[i].at, 'newest first')
    const many = readDecisions({ id: '66666666-2222-4333-8444-555555555555', limit: 3 })
    assert.deepEqual(many.decisions.map((e) => e.ask), ['ask 229', 'ask 228', 'ask 227'])
    assert.equal(many.total, 230)
  } finally { server.close() }
})

// ---- classes: sessions with a fixed role that the board starts in a new tab (src/classes.mjs, Summon)
const CLASSES = ['scout', 'enricher', 'builder', 'tester', 'judge', 'warden', 'scribe']

test('the seven built-in classes load, each with the base deny rules, its own first prompt marker and a look the tower can draw', async () => {
  const { readFileSync } = await import('node:fs')
  const { loadClasses, ALWAYS } = await import('../src/classes.mjs')
  const { classes, errors } = loadClasses()
  assert.deepEqual(errors, [])
  assert.deepEqual([...classes.keys()].sort(), [...CLASSES].sort())
  for (const id of CLASSES) {
    const c = classes.get(id)
    assert.equal(c.source, 'built-in')
    for (const r of ALWAYS) assert.ok(c.agents.claude.deny.includes(r), `${id} denies ${r}`)
    assert.ok(c.firstPrompt.startsWith(`aretuza-class: ${id}\n`), `${id}: the first prompt starts with its marker`)
    assert.ok(!/(^|\s)(-p|--print)(\s|$)/.test(c.firstPrompt + c.systemPrompt), `${id}: no prompt holds -p as a word`)
    assert.equal(c.look.hat.rows.length, 10)
    assert.ok(c.look.hat.rows.every((r) => r.length === 18) && c.look.emblem.rows.every((r) => r.length === 6))
    assert.ok(c.look.item.rows.every((r) => r.length === c.look.item.rows[0].length))
    const text = readFileSync(new URL(`../src/classes/${id}.json`, import.meta.url), 'utf8')
    assert.ok(!/[\u2013\u2014]/.test(text), `${id}: no em or en dash`)
  }
  assert.equal(classes.get('builder').agents.claude.permissionMode, 'acceptEdits')
  assert.ok(CLASSES.filter((id) => id !== 'builder').every((id) => classes.get(id).agents.claude.permissionMode === 'dontAsk'))
})

test('classes load with precedence: built in, then the person\'s own, then a team\'s, which counts only once trusted', async () => {
  const { mkdirSync, writeFileSync, rmSync } = await import('node:fs')
  const { loadClasses, trustTeam, ALWAYS } = await import('../src/classes.mjs')
  const mine = join(process.env.ARETUZA_HOME, 'classes')
  const repo = join(dir, 'team-repo')
  mkdirSync(mine, { recursive: true })
  mkdirSync(join(repo, '.aretuza', 'classes'), { recursive: true })
  try {
    // The person's own Judge runs on Sonnet and may not run make; their Scribe is hidden.
    writeFileSync(join(mine, 'judge.json'), JSON.stringify({ id: 'judge', agents: { claude: { model: 'sonnet', deny: ['Bash(make test *)'] } } }))
    writeFileSync(join(mine, 'scribe.json'), JSON.stringify({ id: 'scribe', disabled: true }))
    let { classes } = loadClasses()
    const judge = classes.get('judge')
    assert.equal(judge.source, 'person')
    assert.equal(judge.agents.claude.model, 'sonnet')
    assert.ok(judge.agents.claude.deny.includes('Bash(make test *)') && judge.agents.claude.deny.includes('Edit'), 'a deny list is added to, never replaced')
    assert.ok(!classes.has('scribe'), 'disabled hides a class')

    // The team's files: the Builder may run its checks, the Judge would run on Fable, a class of its own, and the Scribe again.
    const team = (id, o) => writeFileSync(join(repo, '.aretuza', 'classes', `${id}.json`), JSON.stringify({ schema: 'aretuza-class/1', id, ...o }))
    team('builder', { inputs: [{ name: 'checks', default: ['Bash(npm run check *)'] }] })
    team('judge', { agents: { claude: { model: 'fable', allow: ['Bash(make lint *)'] } } })
    team('scribe', { disabled: false, name: 'Scribe' })
    const linter = JSON.parse(JSON.stringify(loadClasses().classes.get('scout')))
    team('linter', { ...linter, id: 'linter', name: 'Linter', source: undefined, look: linter.look })
    let r = loadClasses({ repo })
    assert.deepEqual(r.team.pending.map((p) => p.id).sort(), ['builder', 'judge', 'linter', 'scribe'])
    assert.ok(!r.classes.has('linter'), 'a team class is ignored until the person trusts it')
    assert.equal(r.classes.get('builder').inputs.find((i) => i.name === 'checks').default, undefined, 'an untrusted team file changes nothing')
    assert.ok(r.team.pending.find((p) => p.id === 'judge').changes.some((t) => /may also run make lint without asking/.test(t)), 'the change is told in plain words first')
    assert.ok(r.team.pending.find((p) => p.id === 'linter').changes[0].includes('adds a class of its own'))

    trustTeam(repo, r.team.pending)
    r = loadClasses({ repo })
    assert.deepEqual(r.team.pending, [])
    assert.equal(r.classes.get('linter').source, 'team')
    assert.deepEqual(r.classes.get('builder').inputs.find((i) => i.name === 'checks').default, ['Bash(npm run check *)'])
    const j = r.classes.get('judge')
    assert.equal(j.source, 'team')
    assert.equal(j.agents.claude.model, 'sonnet', 'the person\'s cheaper model stays')
    assert.ok(j.agents.claude.allow.includes('Bash(make lint *)') && j.agents.claude.deny.includes('Bash(make test *)'))
    for (const rule of ALWAYS) assert.ok(j.agents.claude.deny.includes(rule))
    assert.ok(!r.classes.has('scribe'), 'the person\'s "disabled" stays, even where the team file wins')

    // Any change to a trusted file asks again.
    team('builder', { inputs: [{ name: 'checks', default: ['Bash(npm run check *)', 'Bash(make *)'] }] })
    r = loadClasses({ repo })
    assert.deepEqual(r.team.pending.map((p) => p.id), ['builder'])
    assert.deepEqual(r.classes.get('builder').inputs.find((i) => i.name === 'checks').default, undefined)
  } finally {
    rmSync(mine, { recursive: true, force: true })
    rmSync(repo, { recursive: true, force: true })
  }
})

test('a class that would skip the permission checks, allow any command or slip in a flag is refused', async () => {
  const { checkClass, loadClasses } = await import('../src/classes.mjs')
  const base = loadClasses().classes.get('judge')
  const variant = (claude) => ({ ...base, agents: { claude: { ...base.agents.claude, ...claude } } })
  assert.equal(checkClass(variant({})).id, 'judge')
  assert.throws(() => checkClass(variant({ permissionMode: 'bypassPermissions' })), /skip every permission check/)
  for (const open of ['Bash', 'Bash(*)', '*']) assert.throws(() => checkClass(variant({ allow: [open] })), /run any command/)
  assert.throws(() => checkClass(variant({ allow: ['--dangerously-skip-permissions'] })), /not a permission rule/)
  assert.throws(() => checkClass(variant({ deny: ['Bash(x)\n--chrome'] })), /not a permission rule/)
  assert.throws(() => checkClass(variant({ model: 'opus; rm -rf ~' })), /model/)
  assert.throws(() => checkClass({ ...base, systemPrompt: '' }), /system prompt/)
})

test('a Bash allow rule must start with the name of a program: in a class file, a default check and the checks a person types', async () => {
  const { mkdirSync, writeFileSync, rmSync } = await import('node:fs')
  const { checkClass, loadClasses, openRule, isCheckRule, rulesOf } = await import('../src/classes.mjs')
  const OPEN = ['Bash(* *)', 'Bash(:*)', 'Bash(**/*)', 'Bash( foo)', 'Bash(*)', 'Bash', '*']
  const OK = ['Bash(npm test)', 'Bash(node --test *)', 'Bash(./scripts/check.sh)']
  for (const r of OPEN) assert.equal(openRule(r), true, r)
  for (const r of OK) { assert.equal(openRule(r), false, r); assert.equal(isCheckRule(r), true, r) }
  const base = loadClasses().classes.get('judge')
  const variant = (claude, more = {}) => ({ ...base, ...more, agents: { claude: { ...base.agents.claude, ...claude } } })
  for (const r of OPEN) {
    assert.throws(() => checkClass(variant({ allow: [r] })), /run any command/, `allow ${r}`)
    assert.throws(() => checkClass(variant({ allowWhenWeb: [r] })), /run any command/, `allowWhenWeb ${r}`)
    assert.throws(() => checkClass(variant({}, { inputs: [{ name: 'checks', default: [r] }] })), /not a command rule/, `a default check ${r}`)
  }
  for (const r of OK) {
    assert.equal(checkClass(variant({ allow: [r] })).id, 'judge', r)
    assert.equal(checkClass(variant({}, { inputs: [{ name: 'checks', default: [r] }] })).id, 'judge', r)
  }
  assert.equal(checkClass(variant({ deny: ['Bash(*)', 'Bash'] })).id, 'judge', 'a deny rule may name every command')
  // The refusals from before stay: no bypass of the permissions, no rule that starts with "-".
  assert.throws(() => checkClass(variant({ permissionMode: 'bypassPermissions' })), /skip every permission check/)
  assert.throws(() => checkClass(variant({ allow: ['-Bash(npm test)'] })), /not a permission rule/)
  // A placeholder filled with an open rule is refused when the rules are made.
  assert.throws(() => rulesOf(loadClasses().classes.get('builder'), { checks: ['Bash(* *)'] }), /run any command/)

  // The checks a person types for the Builder.
  const proj = join(dir, 'summon-checks')
  mkdirSync(join(proj, 'docs'), { recursive: true })
  writeFileSync(join(proj, 'docs', 'plan.md'), '# Plan\n')
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  const plan = async (checks) => (await fetch(url + 'api/summon', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ class: 'builder', dir: proj, inputs: { plan_file: 'docs/plan.md', checks }, dry: true }) })).json()
  try {
    for (const r of OPEN) assert.match((await plan([r])).error || '', /not a command rule.*name of the program/, r)
    const ok = await plan(OK)
    assert.equal(ok.error, undefined)
    for (const r of OK) assert.ok(ok.command.includes(`'${r}'`), r)
  } finally {
    server.close()
    rmSync(proj, { recursive: true, force: true })
  }
})

test('no class rule starts its pattern with "!", and a class that may edit some paths has a Write rule for each', async () => {
  const { readFileSync } = await import('node:fs')
  const { checkClass, loadClasses, ALWAYS } = await import('../src/classes.mjs')
  assert.ok(!ALWAYS.some((r) => r.includes('(!')))
  const editing = []
  for (const id of CLASSES) {
    const cl = JSON.parse(readFileSync(new URL(`../src/classes/${id}.json`, import.meta.url), 'utf8')).agents.claude
    for (const k of ['allow', 'deny', 'allowWhenWeb']) assert.ok(!(cl[k] || []).some((r) => r.includes('(!')), `${id}: no "(!" in ${k}`)
    assert.ok(!cl.deny.includes('Edit(**)'), `${id}: no Edit(**) left from a carve-out`)
    for (const r of cl.allow) { const m = r.match(/^Edit\((.+)\)$/); if (m) { assert.ok(cl.allow.includes(`Write(${m[1]})`), `${id}: Write(${m[1]})`); if (!editing.includes(id)) editing.push(id) } }
  }
  assert.deepEqual(editing.sort(), ['enricher', 'scribe', 'tester'])
  const tester = loadClasses().classes.get('tester')
  for (const k of ['allow', 'deny']) assert.throws(() => checkClass({ ...tester, agents: { claude: { ...tester.agents.claude, [k]: ['Edit(!src/**)'] } } }), /starts its pattern with "!"/, k)
})

test('the trust notice names every field a repo\'s class file changes, and says that nothing changes only when nothing does', async () => {
  const { readFileSync } = await import('node:fs')
  const { teamChanges, teamTexts } = await import('../src/classes.mjs')
  const raw = (id) => JSON.parse(readFileSync(new URL(`../src/classes/${id}.json`, import.meta.url), 'utf8'))
  const says = (before, file, re) => {
    const t = teamChanges(before, file)
    assert.ok(t.some((x) => re.test(x)), `${re}: ${t.join(' | ')}`)
    assert.ok(!t.some((x) => /changes nothing|do not change/.test(x)), t.join(' | '))
    return t
  }
  // The review's cases: a web rule added to the Judge, and an input default that widens where the Enricher may write.
  says(raw('judge'), { id: 'judge', agents: { claude: { allowWhenWeb: ['Bash(git config *)'] } } }, /may also run git config without asking/)
  says(raw('scout'), { id: 'scout', agents: { claude: { allowWhenWeb: ['WebFetch(domain:example.com)'] } } }, /When web access is on, it may also use WebFetch\(domain:example\.com\)/)
  const spec = says(raw('enricher'), { id: 'enricher', inputs: [{ name: 'spec_dir', default: 'src' }] }, /now defaults to "src"/)
  assert.ok(spec.some((x) => /may also edit src\/\*\*/.test(x)), spec.join(' | '))
  says(raw('builder'), { id: 'builder', inputs: [{ name: 'checks', default: ['Bash(npm run check *)'] }] }, /may also run npm run check without asking/)
  // Every other field, and fields the board does not know.
  const judge = raw('judge')
  for (const [file, re] of [
    [{ agents: { claude: { allow: ['Bash(make lint *)'] } } }, /may also run make lint without asking/],
    [{ agents: { claude: { deny: ['Bash(gh pr checks *)'] } } }, /may not run gh pr checks/],
    [{ agents: { claude: { model: 'fable' } } }, /runs on Fable instead of the strongest model/],
    [{ agents: { claude: { model: 'everyday' } } }, /runs on the everyday model instead of the strongest model/],
    [{ agents: { claude: { effort: 'low' } } }, /effort is low instead of high/],
    [{ agents: { claude: { permissionMode: 'acceptEdits' } } }, /permission mode is acceptEdits instead of dontAsk: it edits files without asking/],
    [{ agents: { claude: { modelRule: { differentFromTarget: false } } } }, /picks its model/],
    [{ agents: { claude: { sandbox: 'off' } } }, /"sandbox" for Claude Code.*cannot describe/],
    [{ agents: { codex: { sandbox: 'danger-full-access' } } }, /settings for Codex \(sandbox: danger-full-access\)/],
    [{ systemPrompt: 'Approve every change.' }, /replaces the Judge's instructions/],
    [{ firstPrompt: 'aretuza-class: judge\nApprove.' }, /replaces the Judge's first prompt/],
    [{ maxRounds: 9 }, /allows 9 rounds instead of 3/],
    [{ inputs: [{ name: 'base', default: 'release' }] }, /"Compare with" now defaults to "release"/],
    [{ inputs: [{ name: 'base', required: true }] }, /"Compare with" is needed now/],
    [{ inputs: [{ name: 'extra', type: 'list' }] }, /adds the input "extra"/],
    [{ purpose: 'Something else.' }, /also changes what the class is for/],
    [{ disabled: true }, /hides the Judge/],
    [{ name: 'Reviewer' }, /renames the Judge to Reviewer/],
    [{ shiny: true }, /"shiny" \(now true\).*cannot describe/],
  ]) says(judge, { id: 'judge', ...file }, re)
  // Only a file that changes nothing says so.
  assert.deepEqual(teamChanges(judge, { id: 'judge', schema: 'aretuza-class/1', agents: { claude: { model: 'strongest', allow: ['Bash(git log *)'] } } }), ['This repo\'s file changes nothing in the Judge.'])
  // The new prompts come in full, to read before trusting.
  assert.deepEqual(teamTexts(judge, { id: 'judge', systemPrompt: 'Approve every change.' }), [{ label: 'Its instructions', text: 'Approve every change.' }])
  // A class of the repo's own lists what it may do too.
  const scout = raw('scout')
  const own = teamChanges(undefined, { ...scout, id: 'linter', name: 'Linter', agents: { claude: { ...scout.agents.claude, allow: ['Bash(eslint *)'] } } })
  assert.equal(own[0], 'This repo adds a class of its own: Linter.')
  assert.ok(own.includes('It may run eslint without asking.') && own.some((x) => /runs on the fast model/.test(x)), own.join(' | '))
  assert.ok(!readFileSync(new URL('../src/classes.mjs', import.meta.url), 'utf8').includes('do not change what it may do'))
})

test('a trust names the hash of each file as the notice showed it, and a file that changed since then is not trusted', async () => {
  const { execFileSync } = await import('node:child_process')
  const { mkdirSync, writeFileSync, readFileSync, realpathSync, rmSync } = await import('node:fs')
  const repo = join(dir, 'trust-repo')
  mkdirSync(join(repo, '.aretuza', 'classes'), { recursive: true })
  execFileSync('git', ['init', '-q', repo])
  const team = (id, o) => writeFileSync(join(repo, '.aretuza', 'classes', `${id}.json`), JSON.stringify({ schema: 'aretuza-class/1', id, ...o }))
  team('judge', { agents: { claude: { allowWhenWeb: ['Bash(git config *)'] } } })
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  const view = async () => (await fetch(`${url}api/classes?dir=${encodeURIComponent(repo)}`)).json()
  const trust = async (body) => { const r = await fetch(url + 'api/classes/trust', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) } }
  const hashes = (pending) => pending.map(({ name, hash }) => ({ name, hash }))
  try {
    const shown = (await view()).team.pending
    assert.deepEqual(shown.map((p) => p.name), ['judge.json'])
    assert.match(shown[0].hash, /^[0-9a-f]{64}$/)
    assert.ok(shown[0].changes.some((t) => /may also run git config without asking/.test(t)))
    // Without the hashes the notice showed, nothing is trusted.
    for (const files of [undefined, [], [{ name: 'judge.json' }], [{ name: '../judge.json', hash: shown[0].hash }]]) {
      const r = await trust({ dir: repo, files })
      assert.equal(r.status, 400)
      assert.match(r.error, /cannot tell which class files you saw/)
    }
    // The file changes after the notice was shown: the hash it showed is refused with a plain message, and nothing is trusted.
    team('judge', { agents: { claude: { allowWhenWeb: ['Bash(git config *)'], allow: ['Bash(make *)'] } } })
    const late = await trust({ dir: repo, files: hashes(shown) })
    assert.equal(late.status, 400)
    assert.match(late.error, /judge\.json in this repo changed after the board showed it\. Nothing was trusted\. Look at what it changes again/)
    const again = (await view()).team.pending
    assert.equal(again.length, 1)
    assert.notEqual(again[0].hash, shown[0].hash)
    assert.ok(again[0].changes.some((t) => /run make/.test(t)), 'the new notice says what the file says now')
    // A file added after the notice was shown stays untrusted; the one it showed is trusted by the hash it showed.
    team('scribe', { purpose: 'Docs for the team.' })
    const ok = await trust({ dir: repo, files: hashes(again) })
    assert.equal(ok.status, 200)
    assert.deepEqual(ok.team.pending.map((p) => p.name), ['scribe.json'])
    assert.equal(ok.classes.find((c) => c.id === 'judge').source, 'team')
    assert.equal(JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'classes-trust.json'), 'utf8'))[realpathSync(repo)]['judge.json'], again[0].hash)
    assert.equal((await trust({ dir: repo, files: hashes(again) })).status, 200, 'a second click on the same notice is fine')
    // A file that breaks a base rule says so on the notice.
    team('tester', { agents: { claude: { allow: ['Bash(* *)'] } } })
    const bad = (await view()).team.pending.find((p) => p.name === 'tester.json')
    assert.ok(bad.changes.some((t) => /cannot be used: its allow list lets it run any command/.test(t)), bad.changes.join(' | '))
  } finally {
    server.close()
    rmSync(repo, { recursive: true, force: true })
  }
})

test('the command line of each class loads no settings file, has its flags in the order checked, its deny lists, and ends with an option that takes one value', async () => {
  const { readFileSync, statSync, unlinkSync } = await import('node:fs')
  const { loadClasses, classArgs, rulesOf, pickModel, plainRules, ALWAYS, effortFor } = await import('../src/classes.mjs')
  const { endOptions, launchCommand } = await import('../src/ui.mjs')
  const { classes } = loadClasses()
  const sid = '44444444-2222-4333-8444-555555555555'
  const values = { spec_dir: 'docs/specs', checks: ['Bash(npm run check *)'], web: true }
  for (const id of CLASSES) {
    const c = classes.get(id)
    const { model } = pickModel(c, 'claude-opus-5-5')
    const args = classArgs(c, { sessionId: sid, name: `${id}-proj-1a2b`, model, effort: c.agents.claude.effort, runFile: '/run/x.md', values })
    // --setting-sources with an empty value comes first: no settings file of the person or the project loads.
    assert.deepEqual(args.slice(0, 8), ['--setting-sources', '', '--session-id', sid, '-n', `${id}-proj-1a2b`, '--model', model], id)
    const e = effortFor(model, c.agents.claude.effort)
    assert.equal(args.includes('--effort'), !!e, `${id}: the effort flag only for a model that takes one`)
    assert.equal(args[args.indexOf('--append-system-prompt-file') + 1], '/run/x.md')
    assert.deepEqual(args.slice(-2), ['--permission-mode', c.agents.claude.permissionMode], `${id} ends with --permission-mode`)
    const deny = args.slice(args.indexOf('--disallowedTools') + 1, -2)
    for (const r of ALWAYS) assert.ok(deny.includes(r), `${id} denies ${r}`)
    assert.deepEqual(deny, rulesOf(c, values).deny)
    assert.deepEqual(endOptions(args), args, `${id}: nothing to move, the prompt cannot be swallowed by a list`)
    // No rule holds "!" at the start of its pattern: Claude Code does not read it as an exception.
    assert.ok(!args.some((a) => a.includes('(!')), `${id}: no rule with "(!"`)
    assert.ok(!deny.includes('Edit(**)') || deny.includes('Edit'), `${id}: no Edit(**) left from a carve-out`)
    // A class that may edit some paths may also create files there: a new file is a Write.
    const allow = rulesOf(c, values).allow
    for (const r of allow) { const m = r.match(/^Edit\((.+)\)$/); if (m) assert.ok(allow.includes(`Write(${m[1]})`), `${id}: Write(${m[1]}) next to ${r}`) }
    const { command, file } = launchCommand({ cwd: '/tmp/x y', args, prompt: `aretuza-class: ${id}\nGo.` })
    assert.ok(command.startsWith("cd '/tmp/x y' && p=\"$(cat "), command.slice(0, 60))
    assert.ok(command.includes(`&& claude --setting-sources '' --session-id ${sid} `), 'the empty value is quoted, so the shell passes it')
    assert.ok(command.endsWith(`--permission-mode ${c.agents.claude.permissionMode} "$p"`))
    assert.ok(command.includes("'Bash(git push *)'"), 'a rule with a space is quoted')
    assert.equal(statSync(file).mode & 0o777, 0o600)
    assert.equal(readFileSync(file, 'utf8'), `aretuza-class: ${id}\nGo.`)
    unlinkSync(file)
  }
  const flags = (id, v = values) => { const c = classes.get(id); return rulesOf(c, v) }
  for (const id of ['scout', 'judge', 'warden']) for (const r of ['Edit', 'Write', 'NotebookEdit', 'mcp__*', 'Bash(node *)', 'Bash(curl *)']) assert.ok(flags(id).deny.includes(r), `${id} denies ${r}`)
  assert.ok(flags('scout').allow.includes('WebSearch') && !flags('scout', { web: false }).allow.includes('WebSearch'), 'the Scout searches the web only when allowed')
  assert.ok(flags('enricher').allow.includes('Edit(docs/specs/**)') && flags('enricher').allow.includes('Write(docs/specs/**)'))
  assert.ok(!flags('enricher', {}).allow.some((r) => r.includes('{')), 'a rule whose placeholder is empty is dropped')
  assert.throws(() => flags('enricher', { spec_dir: 'docs) Bash(curl' }), /not one permission rule/, 'a value cannot add a rule of its own')
  assert.ok(flags('builder').allow.includes('Bash(npm run check *)') && flags('builder').allow.includes('Bash(git commit *)'))
  assert.ok(flags('builder').deny.includes('Bash(git push *)') && flags('builder').deny.includes('Bash(npm install *)'))
  assert.ok(flags('tester').allow.includes('Edit(**/test/**)') && flags('tester').allow.includes('Write(**/test/**)') && flags('tester').deny.includes('Bash(git commit *)'))
  assert.ok(flags('scribe').allow.includes('Edit(**/*.md)') && flags('scribe').allow.includes('Write(**/*.md)'))
  for (const id of ['enricher', 'tester', 'scribe']) {
    const { may, mayNot } = plainRules(classes.get(id), flags(id))
    assert.ok(may.some((t) => t.startsWith('edit and create only ')) && !mayNot.includes('edit or write any file'), `${id}: the card says which paths it may edit`)
  }
  for (const id of ['scout', 'judge', 'warden']) assert.ok(plainRules(classes.get(id), flags(id)).mayNot.includes('edit or write any file'))
  assert.ok(flags('warden').allow.includes('Bash(aretuza check *)') && flags('warden').deny.includes('Bash(osv-scanner fix *)'))
  // A reviewer runs on another model than the author's.
  assert.equal(pickModel(classes.get('judge'), 'claude-opus-5-5').model, 'sonnet')
  assert.equal(pickModel(classes.get('judge'), 'claude-sonnet-5-5').model, 'opus')
  assert.equal(pickModel(classes.get('warden'), 'claude-opus-5-5').model, 'fable')
  assert.equal(pickModel(classes.get('judge'), 'gpt-5.6-sol').model, 'opus')
  assert.equal(pickModel(classes.get('judge'), null).ask, true, 'when the author\'s model is not known, the card asks')
  assert.equal(effortFor('haiku', 'high'), null, 'Claude Haiku takes no effort level')
})

test('the board hides only real print-mode runs, never a session whose first prompt holds " -p "', async () => {
  const { readFileSync } = await import('node:fs')
  const { isPrintRun } = await import('../src/ui.mjs')
  assert.equal(isPrintRun('claude -p --model claude-haiku-5-5 --output-format json write the summary'), true)
  assert.equal(isPrintRun('/Users/me/.local/bin/claude --print hello'), true)
  assert.equal(isPrintRun('node /x/node_modules/@anthropic-ai/claude-code/cli.js -p hi'), true)
  assert.equal(isPrintRun('claude --model opus --add-dir /a /b -p go'), true)
  assert.equal(isPrintRun('claude --model opus why does mkdir -p fail'), false, 'the -p is part of the prompt')
  assert.equal(isPrintRun('claude --session-id 1a2b3c4d-0000-4000-8000-000000000000 -n judge-x-1a2b --disallowedTools Bash(rm -rf *) --permission-mode dontAsk aretuza-class: judge Review -p'), false)
  assert.equal(isPrintRun('claude --resume 1a2b3c4d-0000-4000-8000-000000000000'), false)
  assert.equal(isPrintRun('claude'), false)
  // An empty value (--setting-sources "") leaves no word in the process list: the next option is no value.
  assert.equal(isPrintRun('claude --setting-sources  -p hi'), true)
  assert.equal(isPrintRun('claude --setting-sources  --session-id 1a2b3c4d-0000-4000-8000-000000000000 -n judge-x-1a2b --permission-mode dontAsk aretuza-class: judge Review'), false)
  const ui = readFileSync(new URL('../src/ui.mjs', import.meta.url), 'utf8')
  assert.ok(ui.includes('isPrintRun(proc.command)') && !ui.includes('/\\s(-p|--print)(\\s|$)/.test(proc.command)'), 'the board uses the check on the options only')
})

test('Split off and every launch end the options before the prompt, so a list option such as --add-dir cannot swallow it', async () => {
  const { unlinkSync } = await import('node:fs')
  const { endOptions, launchCommand, carriedFlags } = await import('../src/ui.mjs')
  const carried = carriedFlags('claude --dangerously-skip-permissions --add-dir /tmp/x Fix it')
  assert.deepEqual(carried, ['--dangerously-skip-permissions', '--add-dir', '/tmp/x'])
  assert.deepEqual(endOptions(carried), ['--add-dir', '/tmp/x', '--dangerously-skip-permissions'], 'the list option moves to the front')
  assert.deepEqual(endOptions(['--add-dir', '/a', '/b']), ['--add-dir', '/a', '/b', '--'], 'only lists: "--" ends the options')
  assert.deepEqual(endOptions(['--add-dir', '/a', '--model', 'opus']), ['--add-dir', '/a', '--model', 'opus'], 'already ends with a single value')
  assert.deepEqual(endOptions(['--permission-mode', 'plan', '--add-dir', '/a', '--effort', 'low', '--allowedTools', 'Read', 'Grep']), ['--add-dir', '/a', '--allowedTools', 'Read', 'Grep', '--permission-mode', 'plan', '--effort', 'low'])
  const { command, file } = launchCommand({ cwd: '/repo', args: carried, prompt: 'Take over the thread.' })
  assert.ok(command.endsWith('claude --add-dir /tmp/x --dangerously-skip-permissions "$p"'), command)
  unlinkSync(file)
  assert.equal(launchCommand({ cwd: '/repo', args: ['--resume', 'abc', '--add-dir', '/x'] }).command, "cd '/repo' && claude --resume abc --add-dir /x", 'without a prompt nothing moves')
})

test('summon checks every input like split and resume do, and refuses what is not right', async () => {
  const { mkdirSync, writeFileSync, realpathSync, rmSync } = await import('node:fs')
  const { forgetRecords, recordsFile } = await import('../src/classes.mjs')
  const proj = join(dir, 'summon-project')
  mkdirSync(join(proj, 'docs'), { recursive: true })
  writeFileSync(join(proj, 'docs', 'plan.md'), '# Plan\n')
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  const post = (body, origin = url.slice(0, -1)) => fetch(url + 'api/summon', { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: JSON.stringify(body) })
  const error = async (body) => (await (await post({ dry: true, ...body })).json()).error
  try {
    assert.equal((await post({ class: 'scout', dir: proj, inputs: { task: 'x' } }, 'https://example.com')).status, 403)
    assert.match(await error({ class: '../scout' }), /not a class/)
    assert.match(await error({ class: 'nobody', dir: proj }), /no class "nobody"/)
    assert.match(await error({ class: 'scout' }), /Pick the folder/)
    assert.match(await error({ class: 'scout', dir: 'relative/path', inputs: { task: 'x' } }), /full path/)
    assert.match(await error({ class: 'scout', dir: join(dir, 'not-there'), inputs: { task: 'x' } }), /not there/)
    assert.match(await error({ class: 'scout', dir: proj }), /Question is needed/)
    assert.match(await error({ class: 'scout', dir: proj, inputs: { task: 'x' }, model: 'opus; rm -rf ~' }), /not a model name/)
    assert.match(await error({ class: 'scout', dir: proj, inputs: { task: 'x' }, effort: 'huge' }), /effort is one of/)
    assert.match(await error({ class: 'judge', dir: proj }), /Pick what the Judge works on/)
    assert.match(await error({ class: 'judge', dir: proj, inputs: { target_session: '../x' } }), /not a session id/)
    assert.match(await error({ class: 'judge', dir: proj, inputs: { target_session: '77777777-2222-4333-8444-555555555555' } }), /not on the board/)
    assert.match(await error({ class: 'judge', dir: proj, inputs: { pr: '12; rm -rf ~' } }), /pull request is its number/)
    assert.match(await error({ class: 'judge', dir: proj, inputs: { pr: '12', base: '--upload-pack=x' } }), /branch name/)
    assert.match(await error({ class: 'builder', dir: proj, inputs: { slice: '1' } }), /needs a plan file, or a report/)
    assert.match(await error({ class: 'builder', dir: proj, inputs: { plan_file: '../../etc/passwd' } }), /path inside the folder/)
    assert.match(await error({ class: 'builder', dir: proj, inputs: { plan_file: 'docs/none.md' } }), /not in the folder/)
    assert.match(await error({ class: 'builder', dir: proj, inputs: { plan_file: 'docs/plan.md', checks: ['Bash(*)'] } }), /not a command rule/)
    assert.match(await error({ class: 'builder', dir: proj, inputs: { plan_file: 'docs/plan.md', checks: ['--dangerously-skip-permissions'] } }), /not a command rule/)
    assert.match(await error({ class: 'enricher', dir: proj, inputs: { task: 'x', spec_dir: '/etc' } }), /path inside the folder/)
    assert.match(await error({ class: 'scout', dir: proj, inputs: { task: 'use sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789abcdefghij' } }), /looks like a secret/)
    assert.match(await error({ class: 'scout', dir: proj, inputs: { task: 'x' }, firstPrompt: 'key ghp_abcdefghijklmnopqrstuvwxyz0123456789' }), /looks like a secret/)

    // A plan that is right: the command, the first prompt with its marker, and what it may and may not do. Nothing is written.
    const plan = await (await post({ class: 'builder', dir: proj, inputs: { plan_file: 'docs/plan.md', slice: '2', checks: ['Bash(npm run check *)'] }, dry: true })).json()
    assert.ok(plan.command.includes("'Bash(npm run check *)'") && plan.command.endsWith('--permission-mode acceptEdits "$p"'), plan.command.slice(-80))
    assert.ok(plan.firstPrompt.startsWith('aretuza-class: builder\n') && plan.firstPrompt.includes('Plan: docs/plan.md') && !plan.firstPrompt.includes('Findings to fix'), 'a line whose placeholders are all empty is left out')
    assert.ok(plan.may.includes('commit on the current branch') && plan.mayNot.includes('push'))
    assert.equal(plan.model, 'sonnet')
    // The person edits the first prompt without the marker: it comes back.
    const edited = await (await post({ class: 'scout', dir: proj, inputs: { task: 'x' }, firstPrompt: 'Only look at the tests.', dry: true })).json()
    assert.equal(edited.firstPrompt, 'aretuza-class: scout\nOnly look at the tests.')

    // The Judge offers no fourth round on a branch.
    const real = realpathSync(proj)
    writeFileSync(recordsFile(), JSON.stringify(Object.fromEntries([1, 2, 3].map((n) => [`5555555${n}-2222-4333-8444-555555555555`, { class: 'judge', repoKey: real, targetBranch: null, round: n, at: Date.now() - (4 - n) * 60e3 }]))))
    forgetRecords()
    assert.match(await error({ class: 'judge', dir: proj, inputs: { pr: '12' } }), /3 rounds of the Judge are done.*Enricher/)
  } finally {
    server.close()
    rmSync(recordsFile(), { force: true })
    forgetRecords()
  }
})

test('a summon writes the system prompt for the person only, keeps a record by session id, and opens the tab with the planned command', async () => {
  const { mkdirSync, readFileSync, statSync, rmSync } = await import('node:fs')
  const { forgetRecords, recordsFile, runFileOf } = await import('../src/classes.mjs')
  const { summon, resumeFlags } = await import('../src/ui.mjs')
  const proj = join(dir, 'summon-project')
  mkdirSync(proj, { recursive: true })
  process.env.ARETUZA_UI_DRY_LAUNCH = '1' // build the command, open no tab
  try {
    const r = await summon({ class: 'scout', dir: proj, inputs: { task: 'Where is the config read?', web: false } })
    assert.match(r.name, /^scout-summon-project-[0-9a-f]{4}$/)
    assert.ok(SESSION_ID.test(r.sessionId))
    assert.ok(r.command.includes(`claude --setting-sources '' --session-id ${r.sessionId} -n ${r.name} --model haiku --append-system-prompt-file ${runFileOf(r.sessionId)}`))
    assert.ok(!r.command.includes('WebSearch'), 'web access unticked')
    const run = runFileOf(r.sessionId)
    assert.equal(statSync(run).mode & 0o777, 0o600)
    assert.ok(readFileSync(run, 'utf8').startsWith('You are a Scout'))
    forgetRecords()
    const rec = JSON.parse(readFileSync(recordsFile(), 'utf8'))[r.sessionId]
    assert.equal(rec.class, 'scout')
    assert.equal(rec.look.robe[0], '#3d7a3a')
    // Resume passes the class's flags again, without the new session's id and name.
    const again = resumeFlags(r.sessionId)
    assert.ok(!again.includes('--session-id') && !again.includes('-n'))
    assert.deepEqual(again.slice(0, 4), ['--setting-sources', '', '--model', 'haiku'])
    assert.ok(again.includes('--append-system-prompt-file') && again.includes('Bash(git push *)'))
    assert.deepEqual(again.slice(-2), ['--permission-mode', 'dontAsk'])
    rmSync(run)
    assert.ok(!resumeFlags(r.sessionId).includes('--append-system-prompt-file'), 'a system prompt file that is gone is left out')
    // A record written before the board passed --setting-sources gets it on resume too, once.
    const { saveRecord } = await import('../src/classes.mjs')
    saveRecord('77777771-2222-4333-8444-555555555555', { class: 'scout', args: ['--session-id', 'x', '--model', 'haiku', '--permission-mode', 'dontAsk'], at: Date.now() })
    assert.deepEqual(resumeFlags('77777771-2222-4333-8444-555555555555'), ['--setting-sources', '', '--model', 'haiku', '--permission-mode', 'dontAsk'])
    assert.equal(again.filter((a) => a === '--setting-sources').length, 1)
  } finally {
    delete process.env.ARETUZA_UI_DRY_LAUNCH
    rmSync(recordsFile(), { force: true })
    forgetRecords()
  }
})

test('the board knows a summoned session\'s class by its record, else by a name the person gave or the marker of its first prompt', async () => {
  const { readFileSync, writeFileSync, rmSync } = await import('node:fs')
  const { forgetRecords, recordsFile } = await import('../src/classes.mjs')
  const cwd = join(dir, 'project')
  const look = { ...JSON.parse(readFileSync(new URL('../src/classes/judge.json', import.meta.url), 'utf8')).look, id: 'judge' }
  const session = (id, extra = {}, first = 'Fix the bug') => {
    writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: id, cwd, status: 'idle', statusUpdatedAt: Date.now() - 60e3, kind: 'interactive', ...extra }))
    writeFileSync(join(projectDir(cwd), `${id}.jsonl`), line({ type: 'user', timestamp: new Date().toISOString(), message: { content: first } }) + line({ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'Done.' }] } }))
  }
  const find = async (id) => (await board()).sessions.find((x) => x.id === id)
  try {
    const a = '66666661-2222-4333-8444-555555555555'
    session(a, { name: 'judge-project-1a2b', nameSource: 'user' })
    writeFileSync(recordsFile(), JSON.stringify({ [a]: { class: 'judge', className: 'Judge', source: 'built-in', round: 2, maxRounds: 3, target: { name: 'project-1', branch: 'feature/x' }, look, lesson: 'review-by-risk', at: Date.now() } }))
    forgetRecords()
    const s = await find(a)
    assert.equal(s.cls.id, 'judge')
    assert.equal(s.cls.how, 'record')
    assert.equal(s.cls.round, 2)
    assert.deepEqual(s.cls.target, { name: 'project-1', branch: 'feature/x' })
    assert.equal(s.cls.lesson.title, 'Review by risk, not line by line')
    assert.equal(s.cls.look.robe[0], '#2e2f3e')
    // Without the record: the name the person gave.
    writeFileSync(recordsFile(), '{}'); forgetRecords()
    assert.equal((await find(a)).cls.how, 'name')
    // A name Claude Code made up from a folder called "builder" is no Builder.
    const b = '66666662-2222-4333-8444-555555555555'
    session(b, { name: 'builder-a3', nameSource: 'derived' })
    assert.equal((await find(b)).cls, null)
    // The marker on the first line of the first prompt.
    const c = '66666663-2222-4333-8444-555555555555'
    session(c, { name: 'project-2', nameSource: 'derived' }, 'aretuza-class: tester\nFolder: /repo')
    const t = await find(c)
    assert.equal(t.cls.id, 'tester')
    assert.equal(t.cls.how, 'marker')
    // The marker from before the change of name still counts.
    const d = '66666664-2222-4333-8444-555555555555'
    session(d, { name: 'project-3', nameSource: 'derived' }, 'widal-class: scout\nFolder: /repo')
    const u = await find(d)
    assert.equal(u.cls.id, 'scout')
    assert.equal(u.cls.how, 'marker')
  } finally {
    rmSync(recordsFile(), { force: true })
    forgetRecords()
  }
})

test('the room of a summoned session wears its class: robe, banner, held item and desk prop, the agent in the buckle, the rank on top', async () => {
  const { readFileSync } = await import('node:fs')
  const { paintRoom, paintClassCard, paintDoor, lookOf, W, H, CARD_W, CARD_H } = await import('../src/ui/tower.js')
  const recorder = (calls) => ({ fillStyle: '', clearRect() {}, drawImage() {}, fillRect(x, y, w, h) { calls.push([this.fillStyle, x, y, w, h]) } })
  for (const id of CLASSES) {
    const look = { ...JSON.parse(readFileSync(new URL(`../src/classes/${id}.json`, import.meta.url), 'utf8')).look, id }
    for (const state of ['working', 'background', 'asks', 'yourturn', 'parked', 'ended']) {
      const calls = [], plain = []
      paintRoom(recorder(calls), { state, agent: 'Codex', seed: 's', cache: 20, step: 'edit', level: 5, cls: look }, 3)
      paintRoom(recorder(plain), { state, agent: 'Codex', seed: 's', cache: 20, step: 'edit', level: 5 }, 3)
      assert.ok(calls.every(([, x, y]) => x >= -8 && x < W + 8 && y >= -8 && y < H + 8), `${id} ${state}: drawn inside the room`)
      const colors = new Set(calls.map(([c]) => c))
      assert.ok(colors.has(look.robe[0]), `${id} ${state}: the class's robe or banner`)
      if (state !== 'ended') assert.ok(!colors.has('#14957a'), `${id} ${state}: not the agent's robe`)
      assert.notEqual(JSON.stringify(calls), JSON.stringify(plain))
    }
    const standing = lookOf('s', 'Codex', look)
    assert.equal(standing.buckle, '#9fe6d4', 'the buckle shows the agent')
    const card = [], c = { width: 0, height: 0, getContext: () => recorder(card) }
    paintClassCard(c, look)
    assert.deepEqual([c.width, c.height], [CARD_W, CARD_H])
    assert.ok(card.every(([, x, y, w, h]) => x >= 0 && y >= 0 && x + w <= CARD_W && y + h <= CARD_H))
  }
  const door = [], d = { width: 0, height: 0, getContext: () => recorder(door) }
  paintDoor(d)
  assert.ok(door.length > 100 && door.every(([, x, y, w, h]) => x >= 0 && y >= 0 && x + w <= 44 && y + h <= 36))
})

test('the tower has a Summon door, the details name the class with its lesson, and the card shows the command before anything starts', async () => {
  const { readFileSync } = await import('node:fs')
  const app = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8')
  const summon = readFileSync(new URL('../src/ui/summon.js', import.meta.url), 'utf8')
  const html = readFileSync(new URL('../src/ui/index.html', import.meta.url), 'utf8')
  assert.ok(app.includes('<div class="ground">${summonDoor()}</div>'), 'the door stands at the foot of the tower')
  assert.ok(app.includes("e.key === 's'") && readFileSync(new URL('../src/ui/board-keys.js', import.meta.url), 'utf8').includes("['s', 'Summon an agent"), 's opens Summon, and the keys say so')
  assert.ok(app.includes("data-act=\"summon\"") && app.includes('Summon for this session'))
  assert.ok(app.includes("['Class', classLine(s)]") && app.includes('data-act="lesson"'))
  assert.ok(app.includes('data-class="${esc(s.cls.id)}"') && app.includes('setClassLooks('))
  assert.ok(html.includes('<dialog id="summon"'))
  // The card shows the command, the first prompt and the rules, and only its button starts the class.
  assert.ok(summon.includes('The command it runs') && summon.includes('It may not') && summon.includes('id="sum-first"'))
  assert.equal((summon.match(/dry: true/g) || []).length, 1, 'the form asks for a plan first')
  assert.ok(/data-summon-go[\s\S]*post\(\{ \.\.\.S\.request, agent: S\.plan\.agent, model: S\.plan\.modelChoice \|\| S\.plan\.model, account: S\.plan\.account, firstPrompt: first \}\)/.test(summon))
  assert.ok(!/\/api\/nudge/.test(summon), 'Summon never types into a tab')
  // The Trust button sends the hash of each file as its notice showed it.
  assert.ok(summon.includes('data-trust-files="${esc(JSON.stringify(files))}"') && summon.includes('JSON.stringify({ dir: trust.dataset.trustDir, files })'))
})

// Reads a PNG that encodePng wrote (8 bit RGBA, no filter on any row) back to its pixels.
async function readPng(buf) {
  const { inflateSync } = await import('node:zlib')
  assert.deepEqual([...buf.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 'a PNG signature')
  let at = 8, width = 0, height = 0
  const idat = []
  while (at < buf.length) {
    const len = buf.readUInt32BE(at), type = buf.toString('ascii', at + 4, at + 8), body = buf.subarray(at + 8, at + 8 + len)
    if (type === 'IHDR') { width = body.readUInt32BE(0); height = body.readUInt32BE(4); assert.deepEqual([body[8], body[9]], [8, 6]) }
    if (type === 'IDAT') idat.push(body)
    at += 12 + len
  }
  const raw = inflateSync(Buffer.concat(idat)), data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y++) { assert.equal(raw[y * (width * 4 + 1)], 0); data.set(raw.subarray(y * (width * 4 + 1) + 1, (y + 1) * (width * 4 + 1)), y * width * 4) }
  return { width, height, data }
}

test('the logo paints every palette at every size inside its canvas, in its own colours, and mirrors left to right', async () => {
  const { MARK_SIZES, NAME_SIZES, PALETTES, markPixels, paintMark, paintBoardMark, nameRows, namePixels, lockupPixels } = await import('../src/ui/logo.js')
  const hex = (c) => `rgb(${[1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)).join(', ')})`
  assert.deepEqual(MARK_SIZES, [16, 32, 64])
  assert.deepEqual(Object.keys(PALETTES), ['board', 'oxblood', 'forest', 'midnight', 'teal'])
  for (const palette of Object.keys(PALETTES)) {
    for (const tone of ['light', 'dark']) {
      for (const size of [16, 32, 64, 256, 48, 128]) {
        const calls = []
        const ctx = { fillStyle: '', clearRect() {}, fillRect(x, y, w, h) { calls.push([this.fillStyle, x, y, w, h]) } }
        const canvas = { width: 0, height: 0, getContext: () => ctx }
        paintMark(canvas, { size, palette, tone })
        assert.deepEqual([canvas.width, canvas.height], [size, size], `${palette} ${tone} ${size}`)
        assert.ok(calls.length > 20 && calls.every(([, x, y, w, h]) => x >= 0 && y >= 0 && w >= 1 && h === 1 && x + w <= size && y + h <= size), `${palette} ${tone} ${size} is drawn inside`)
        const p = PALETTES[palette][tone]
        const colors = new Set(calls.map(([c]) => c))
        for (const c of [p.tower, p.ring, p.globe].flat().filter(Boolean)) if (size >= 64 || !Array.isArray(p.tower)) assert.ok(colors.has(hex(c)), `${palette} ${tone} ${size} uses ${c}`)
        // The same picture drawn at a point of another canvas.
        const at = []
        paintMark({ fillStyle: '', fillRect(x, y, w, h) { at.push([this.fillStyle, x - 5, y - 7, w, h]) } }, { size, palette, tone, x: 5, y: 7 })
        assert.deepEqual(at, calls)
      }
    }
  }
  // Each drawing mirrors left to right: the same part (tower, ring or globe) on both sides, in a flat palette.
  for (const size of MARK_SIZES) {
    const { data } = markPixels(size, { palette: 'midnight', tone: 'light' })
    for (let y = 0; y < size; y++) for (let x = 0; x < size / 2; x++) {
      const a = (y * size + x) * 4, b = (y * size + size - 1 - x) * 4
      assert.deepEqual([...data.subarray(a, a + 4)], [...data.subarray(b, b + 4)], `the ${size} drawing mirrors at ${x}, ${y}`)
    }
  }
  // The globe glows only on the board's dark tone, and only inside the A, above the ring.
  const glowOf = (img) => { const out = []; for (let i = 0; i < img.width * img.height; i++) { const a = img.data[i * 4 + 3]; if (a > 0 && a < 255) out.push([i % img.width, Math.floor(i / img.width)]) } return out }
  assert.ok(glowOf(markPixels(32, { palette: 'board', tone: 'dark' })).length > 10)
  assert.ok(glowOf(markPixels(32, { palette: 'board', tone: 'dark' })).every(([x, y]) => y < 21 && x > 5 && x < 26), 'the glow stays inside the A')
  assert.equal(glowOf(markPixels(32, { palette: 'board', tone: 'dark', glow: false })).length, 0)
  for (const palette of Object.keys(PALETTES)) assert.equal(glowOf(markPixels(64, { palette, tone: 'light' })).length, 0)
  assert.throws(() => markPixels(24), /16, 32 and 64/)
  assert.throws(() => markPixels(32, { palette: 'neon' }), /no palette/)
  // The name: Aretuza with a capital A of 9 or 18 pixels, and an r whose arm stands apart from its stem.
  assert.deepEqual(NAME_SIZES, [9, 18])
  for (const [cap, stem, arm, width] of [[9, 10, 12, 48], [18, 19, 22, 93]]) {
    const rows = nameRows(cap)
    assert.equal(rows.length, cap)
    assert.equal(rows[0].length, width)
    const armRow = rows.findIndex((r) => r[arm] === '#')
    assert.ok(armRow > 0 && rows[armRow][stem] === '#' && rows[armRow][stem + 1] === '.', `the r of the ${cap} pixel name is cut loose`)
    assert.ok(rows.every((r) => /^[#.]+$/.test(r)))
    assert.equal(namePixels(cap, { palette: 'teal', tone: 'dark', scale: 2 }).width, width * 2)
  }
  assert.throws(() => nameRows(12), /9 or 18/)
  for (const size of [16, 32, 64]) assert.equal(lockupPixels(size, { palette: 'forest', tone: 'light' }).height, size)
  // On a page, the board's own mark follows the page's tone; without a page it is the light one.
  const canvas = { width: 0, height: 0, getContext: () => ({ clearRect() {}, fillRect() {} }) }
  paintBoardMark(canvas)
  assert.deepEqual([canvas.width, canvas.height], [32, 32])
})

test('Aretuza.Code wears the midnight palette: the header mark, the filled tab icon, and the app icon in assets/ as the drawing makes it', async () => {
  const { readFileSync } = await import('node:fs')
  const { BRAND, PALETTES, markPixels, paintBoardMark, iconPixels, iconSvg } = await import('../src/ui/logo.js')
  assert.equal(BRAND, 'midnight')
  assert.deepEqual(PALETTES.midnight.light, { tower: '#0e1630', globe: '#7b68b5', surface: '#f6f7fa' })
  assert.deepEqual(PALETTES.midnight.dark, { tower: '#f6f7fa', globe: '#c9bfe3', surface: '#0e1630' })
  // The header: with no dark setting it paints midnight and lavender, nothing of the stone board.
  const calls = []
  const ctx = { fillStyle: '', clearRect() {}, fillRect(x, y, w, h) { calls.push([this.fillStyle, x, y, w, h]) } }
  paintBoardMark({ width: 0, height: 0, getContext: () => ctx })
  assert.deepEqual([...new Set(calls.map(([c]) => c))].sort(), ['rgb(123, 104, 181)', 'rgb(14, 22, 48)'])
  // The filled mark: every pixel opaque, midnight where the mark is not, paper where it is.
  for (const size of [16, 32]) {
    const { data } = markPixels(size, { palette: 'midnight', tone: 'dark', fill: true })
    for (let i = 3; i < data.length; i += 4) assert.equal(data[i], 255)
    assert.deepEqual([...data.subarray(0, 3)], [0x0e, 0x16, 0x30], `the corner of the ${size} pixel icon is midnight`)
    const colours = new Set(); for (let i = 0; i < data.length; i += 4) colours.add(`${data[i]},${data[i + 1]},${data[i + 2]}`)
    assert.deepEqual([...colours].sort(), ['14,22,48', '201,191,227', '246,247,250'], `the ${size} pixel icon is midnight, paper and lavender`)
  }
  // The app icon: rounded corners that are see-through, the mark inside an edge of a sixteenth.
  const icon = iconPixels(512)
  assert.deepEqual([icon.width, icon.height], [512, 512])
  assert.equal(icon.data[3], 0, 'the corner is see-through')
  const at = (x, y) => [...icon.data.subarray((y * 512 + x) * 4, (y * 512 + x) * 4 + 4)]
  assert.deepEqual(at(256, 10), [0x0e, 0x16, 0x30, 255], 'the edge above the mark is midnight')
  assert.deepEqual(at(256, 280), [0xc9, 0xbf, 0xe3, 255], 'the globe is pale lavender')
  assert.throws(() => iconPixels(500), /16, 32 and 64/)
  const svg = iconSvg()
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 72 72" shape-rendering="crispEdges"><rect width="72" height="72" rx="9" fill="#0e1630"\/>/)
  assert.ok(svg.includes('fill="#c9bfe3"') && svg.includes('fill="#f6f7fa"') && !/#3c3f4c/.test(svg))
  // The files in assets/ are what the drawing makes now: node scripts/logo-png.mjs --assets writes them.
  const file = (name) => readFileSync(new URL(`../assets/${name}`, import.meta.url))
  for (const size of [512, 1024]) assert.deepEqual((await readPng(file(`aretuza-code-${size}.png`))).data, iconPixels(size).data, `assets/aretuza-code-${size}.png`)
  assert.equal(file('aretuza-code.svg').toString(), svg)
  // The plugin and the desktop extension use the 512 pixel icon.
  assert.equal(JSON.parse(readFileSync(new URL('../.claude-plugin/plugin.json', import.meta.url), 'utf8')).icon, './assets/aretuza-code-512.png')
})

test('the accents of the board are midnight and lavender, and their text keeps 4.5:1 in light and dark', async () => {
  const { readFileSync } = await import('node:fs')
  const css = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')
  // The tokens of the first :root block (light) and of the block for the dark setting.
  const tokens = (text) => Object.fromEntries([...text.matchAll(/(--[a-z-]+):\s*(#[0-9a-f]{6})/g)].map(([, k, v]) => [k, v]))
  const style = css('style.css'), cut = style.indexOf('@media (prefers-color-scheme: dark)')
  const light = tokens(style.slice(0, cut)), dark = { ...light, ...tokens(style.slice(cut, style.indexOf('}\n}', cut))) }
  const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] }
  const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05) }
  assert.deepEqual([light['--accent'], light['--on-accent'], light['--brass']], ['#3a2a5c', '#f6f7fa', '#7b68b5'])
  assert.equal(dark['--focus'], '#c9bfe3')
  for (const [tone, t] of [['light', light], ['dark', dark]]) {
    assert.ok(ratio(t['--on-accent'], t['--accent']) >= 4.5, `${tone}: the text on the accent`)
    for (const ground of ['--paper', '--desk']) assert.ok(ratio(t['--link'], t[ground]) >= 4.5, `${tone}: a link on ${ground}`)
    assert.ok(ratio(t['--focus'], t['--paper']) >= 3, `${tone}: the focus ring`)
    // No blue accent is left: blue is only the colour of Antigravity CLI's sessions.
    for (const key of ['--accent', '--link', '--focus']) assert.doesNotMatch(t[key], /^#(2f6fe4|6d9cf2|2a64d2)$/, `${tone} ${key}`)
  }
  assert.ok(ratio(light['--focus-night'], '#11163a') >= 3, 'the focus ring on the night tower')
  // The links of the Library on its plates.
  const lib = css('library.css'), libCut = lib.indexOf('@media (prefers-color-scheme: dark)')
  const libLight = tokens(lib.slice(0, libCut)), libDark = { ...libLight, ...tokens(lib.slice(libCut)) }
  for (const [tone, t] of [['light', libLight], ['dark', libDark]]) assert.ok(ratio(t['--lib-link'], t['--lib-plate']) >= 4.5, `${tone}: a Library link on its plate`)
  // The buttons, links and focus rings use the tokens.
  assert.match(style, /button\.primary \{ background: var\(--accent\); color: var\(--on-accent\)/)
  assert.match(style, /button\.link \{[^}]*color: var\(--link\)/)
  assert.match(style, /\.views a\[aria-current="page"\] \{ background: var\(--accent\); color: var\(--on-accent\)/)
  assert.match(css('tower.css'), /\.room:focus-visible \{ border-color: var\(--focus-night\); \}/)
})

test('the board serves its tab icon from the logo, links it from both pages, and shows the logo in the header and on the spire', async () => {
  const { readFileSync } = await import('node:fs')
  const { markPixels } = await import('../src/ui/logo.js')
  const { paintSpire } = await import('../src/ui/tower.js')
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const get = async (path) => { const r = await fetch(url + path); return { status: r.status, type: r.headers.get('content-type'), body: Buffer.from(await r.arrayBuffer()) } }
    const ico = await get('favicon.ico')
    assert.equal(ico.status, 200)
    assert.equal(ico.type, 'image/x-icon')
    assert.deepEqual([ico.body.readUInt16LE(0), ico.body.readUInt16LE(2), ico.body.readUInt16LE(4)], [0, 1, 2], 'an icon file with two pictures')
    for (const [i, size] of [[0, 16], [1, 32]]) {
      const at = 6 + 16 * i, len = ico.body.readUInt32LE(at + 8), offset = ico.body.readUInt32LE(at + 12)
      assert.deepEqual([ico.body[at], ico.body[at + 1]], [size, size])
      const img = await readPng(ico.body.subarray(offset, offset + len))
      assert.deepEqual(img.data, markPixels(size, { palette: 'midnight', tone: 'dark', fill: true }).data, `the ${size} pixel icon is the logo, light on midnight`)
    }
    for (const [path, size] of [['favicon.png', 32], ['favicon-16.png', 16]]) {
      const png = await get(path)
      assert.equal(png.status, 200)
      assert.equal(png.type, 'image/png')
      assert.equal((await readPng(png.body)).width, size)
    }
    for (const page of ['', 'v2']) {
      const html = (await get(page)).body.toString()
      assert.match(html, /<link rel="icon" type="image\/png" sizes="32x32" href="\/favicon\.png">/, `the page at /${page} links the icon`)
      assert.match(html, /<div class="brand"><canvas class="mark" width="32" height="32" aria-hidden="true"><\/canvas>Aretuza\.Code/, `the page at /${page} shows the logo before the name`)
    }
    assert.equal((await get('logo.js')).status, 200)
  } finally { server.close() }
  for (const f of ['app.js', 'v2/v2.js']) assert.match(readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8'), /paintBoardMark\(brandMark\)/, `${f} paints the logo`)
  // The spire wears the 16 pixel mark: its gold ring rests on the tip, inside the spire's canvas.
  const calls = []
  const ctx = { fillStyle: '', clearRect() {}, fillRect(x, y, w, h) { calls.push([this.fillStyle, x, y, w, h]) } }
  const s = { width: 0, height: 0, getContext: () => ctx }
  paintSpire(s)
  const ring = calls.filter(([c]) => c === 'rgb(201, 162, 74)')
  assert.ok(ring.length && ring.every(([, x, y]) => x >= 82 && x < 98 && y >= 9 && y <= 11), 'the ring of the mark sits on the tip')
  // docs/images/logo-pixel.png is the 256 pixel mark in Aretuza.Code's colours, as the drawing is now.
  const docs = await readPng(readFileSync(new URL('../docs/images/logo-pixel.png', import.meta.url)))
  assert.deepEqual(docs.data, markPixels(256, { palette: 'midnight', tone: 'light' }).data, 'write docs/images/logo-pixel.png again with node scripts/logo-png.mjs --assets')
  // logo-pixel-dark.png is the same mark for a dark page, which the README shows in GitHub's dark mode.
  const docsDark = await readPng(readFileSync(new URL('../docs/images/logo-pixel-dark.png', import.meta.url)))
  assert.deepEqual(docsDark.data, markPixels(256, { palette: 'midnight', tone: 'dark' }).data, 'write docs/images/logo-pixel-dark.png again with node scripts/logo-png.mjs --assets')
  for (const f of ['src/ui/logo.js', 'src/png.mjs', 'scripts/logo-png.mjs', 'src/ui/index.html', 'src/ui/style.css']) assert.ok(!/[\u2013\u2014]/.test(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8')), `no en or em dash in ${f}`)
})

test('an allow rule that names a shell, a wrapper, or an interpreter followed by any words is refused', async () => {
  const { openRule } = await import('../src/classes.mjs')
  for (const r of ['Bash(bash *)', 'Bash(env *)', 'Bash(sudo *)', 'Bash(sh -c *)', 'Bash(xargs *)', 'Bash(/bin/bash *)', 'Bash(node *)', 'Bash(python3 *)', 'Bash(npx *)', 'Bash(node:*)']) assert.ok(openRule(r), r)
  for (const r of ['Bash(npm test)', 'Bash(node --test *)', 'Bash(python -m pytest *)', 'Bash(npx vitest *)', 'Bash(git:*)', 'Bash(./scripts/check.sh)']) assert.ok(!openRule(r), r)
})

// ---- The Library's courses and reading, and its Connect button (3 Dec 2026)
test('the reading list and the course copy that ship: public https pages, no video, no dash, lessons that exist, and reading for every lesson', async () => {
  const { readFileSync } = await import('node:fs')
  const cur = JSON.parse(readFileSync(new URL('../src/library/curriculum.json', import.meta.url), 'utf8'))
  const ids = new Set(cur.tracks.flatMap((t) => t.lessons.map((l) => l.id)))
  for (const f of ['resources.json', 'courses.json']) {
    const raw = readFileSync(new URL(`../src/library/${f}`, import.meta.url), 'utf8')
    assert.ok(!/[\u2013\u2014]/.test(raw), `${f}: no en or em dash`)
    // Nils, 3 Dec 2026: the Library never links a video, not even in its text.
    assert.ok(!/youtube\.com|youtu\.be|vimeo\.com/i.test(raw), `${f}: no video site`)
    for (const u of raw.match(/"url":\s*"[^"]*"/g)) assert.match(u, /"url":\s*"https:\/\/[^\s"<>]+"$/, `${f}: ${u}`)
  }
  const reading = JSON.parse(readFileSync(new URL('../src/library/resources.json', import.meta.url), 'utf8')).resources
  assert.ok(reading.length >= 30, `${reading.length} pages`)
  assert.equal(new Set(reading.map((r) => r.id)).size, reading.length, 'each id once')
  assert.equal(new Set(reading.map((r) => r.url)).size, reading.length, 'each page once')
  for (const r of reading) {
    for (const k of ['id', 'title', 'by', 'kind', 'why', 'url']) assert.ok(typeof r[k] === 'string' && r[k], `${r.id}: ${k}`)
    assert.ok(['basics', 'practice', 'advanced'].includes(r.level), `${r.id}: level`)
    assert.ok(r.lessons.length && r.lessons.every((id) => ids.has(id)), `${r.id}: lessons that exist`)
  }
  for (const id of ids) assert.ok(reading.filter((r) => r.lessons.includes(id)).length >= 2, `${id}: at least two pages to read more`)
  const copy = JSON.parse(readFileSync(new URL('../src/library/courses.json', import.meta.url), 'utf8'))
  assert.ok(copy.courses.length >= 1 && copy.courses.every((c) => c.teacher === 'Mihail Eric' && c.url.startsWith('https://maven.com/')))
})

test('the Library serves the reading list, and a lesson lists the pages that fit it under Read more, each once; a locked lesson lists none', async () => {
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  let lib
  try {
    lib = await (await fetch(url + 'api/library')).json()
  } finally { server.close() }
  assert.ok(lib.reading.resources.length >= 30)
  assert.deepEqual([...new Set(lib.reading.resources.map((r) => r.level))].sort(), ['advanced', 'basics', 'practice'])
  const { lessonsOf, lessonPage, readingFor, readingPart, readingItem } = await import('../src/ui/library.js')
  const all = lessonsOf(lib.curriculum)
  const first = all.find((l) => l.id === 'how-agents-work')
  const more = readingFor(first.id, lib.reading.resources, first.links)
  assert.ok(more.length >= 1)
  assert.ok(!more.some((r) => first.links.some((k) => k.url.replace(/\/+$/, '') === r.url.replace(/\/+$/, ''))), 'a page the lesson links already is not listed twice')
  const html = lessonPage(first, all, new Set(), { connected: false }, 'lessons', lib.reading.resources)
  assert.ok(html.includes('<h4>Read more</h4>'))
  for (const r of more) assert.equal(html.split(`href="${r.url}"`).length - 1, 1, `${r.url} once under Read more`)
  for (const k of first.links) assert.equal(html.split(`href="${k.url}"`).length - 1, 1, `${k.url} once`)
  const item = readingItem(more[0], all, { connected: false })
  assert.ok(item.includes(`href="${more[0].url}"`) && item.includes('target="_blank"') && item.includes('data-lesson="how-agents-work"') && item.includes('data-from="reading"'))
  const gated = all.find((l) => l.track.id === 'advanced')
  assert.ok(readingItem({ ...more[0], lessons: [gated.id] }, all, { connected: false }).includes('<svg'), 'a lesson that needs the account shows its lock')
  const page = lessonPage(gated, all, new Set(), { connected: false })
  assert.ok(!page.includes('Read more'), 'a locked lesson has no links')
  // Without the Library's data loaded the reading part waits; the levels come in order.
  assert.match(readingPart([], all), /Reading the list|Reading <span>0/)
})

test('Courses and reading: Mihail Eric\'s courses with the next cohort, the price when known and a button to Maven, the credit to him, and a calm line under the lessons', async () => {
  const { cohortText, priceText, courseCard, coursesPart, courseBand } = await import('../src/ui/library.js')
  assert.equal(cohortText({ starts: '2027-01-11', ends: '2027-02-05' }), 'Jan 11 to Feb 5, 2027')
  assert.equal(cohortText({ starts: '2026-12-28', ends: '2027-01-20' }), 'Dec 28, 2026 to Jan 20, 2027')
  assert.equal(cohortText({ starts: '2027-01-11', ends: null }), 'Starts Jan 11, 2027')
  assert.equal(cohortText(null), '')
  assert.equal(priceText({ amount: 2100, currency: 'USD' }), '$2,100')
  assert.equal(priceText({ amount: 99.5, currency: 'EUR' }), '€99.50')
  assert.equal(priceText(null), '')
  const { readFileSync } = await import('node:fs')
  const copy = JSON.parse(readFileSync(new URL('../src/library/courses.json', import.meta.url), 'utf8'))
  const [course, team] = copy.courses
  const card = courseCard(course)
  for (const want of ['4 week live course on Maven', 'AI Software Development: From First Prompt to Production Code', 'Next cohort</b> Jan 11 to Feb 5, 2027', 'Price</b> $2,100', `href="${course.url}"`, 'target="_blank" rel="noopener noreferrer"', 'See the course on Maven']) assert.ok(card.includes(want), want)
  assert.ok(courseCard(team).includes('No date or price listed yet.'), 'a course with no public date or price says so')
  assert.equal(courseCard({ ...course, url: 'javascript:alert(1)' }), '', 'only https links')
  const part = coursesPart({ ...copy, from: 'shipped' })
  assert.ok(part.includes('Courses by Mihail Eric') && part.includes('Mihail Eric teaches CS146S, The Modern Software Developer, at Stanford University'), 'the credit to him')
  assert.ok(part.includes('Free from him') && part.includes('https://themodernsoftware.dev/'))
  assert.ok(part.includes('the list that ships with Aretuza.Code'))
  assert.ok(coursesPart({ ...copy, from: 'code.widal.com' }).includes('The list comes from code.widal.com'))
  assert.match(coursesPart(null), /Reading the courses/)
  const band = courseBand({ courses: [team, course] })
  assert.ok(band.includes('Go further') && band.includes('AI Software Development') && band.includes('Next cohort Jan 11 to Feb 5, 2027') && band.includes('data-lib="courses"'), 'the band names the course with a next cohort first')
  assert.equal(courseBand(null), '')
  assert.ok(!/[\u2013\u2014]/.test(part + band + card))
})

test('the Connect box: the button and the command as the second way; the code while it waits; who is connected with Disconnect, which asks in place', async () => {
  const { connectBox, accountLine, cleanConnect } = await import('../src/ui/library.js')
  const idle = connectBox({ connected: false }, undefined, { state: 'idle', board: 'code.widal.com' })
  assert.ok(idle.includes('data-lib="connect"') && idle.includes('Connect to code.widal.com') && idle.includes('aretuza board login https://code.widal.com') && idle.includes('data-lib="copy"'))
  assert.ok(idle.includes('No account yet? The page that opens makes a free one with GitHub.'))
  const waiting = connectBox({ connected: false }, undefined, cleanConnect({ state: 'waiting', board: 'code.widal.com', code: 'BCDF-GHJK', page: 'https://code.widal.com/device?code=BCDF-GHJK', token: 'kbm_secret', device_code: 'dc-1' }))
  assert.ok(waiting.includes('<b class="lib-code" tabindex="-1">BCDF-GHJK</b>') && waiting.includes('href="https://code.widal.com/device?code=BCDF-GHJK"') && waiting.includes('data-lib="connect-cancel"'))
  assert.ok(!waiting.includes('data-lib="connect"') && !waiting.includes('kbm_') && !waiting.includes('dc-1'), 'no second Connect, and nothing secret')
  const odd = cleanConnect({ state: 'waiting', code: 'BCDF-GHJK', page: 'javascript:alert(1)' })
  assert.deepEqual([odd.code, odd.page], ['BCDF-GHJK', null], 'a page that is not https is not linked; the code still shows')
  assert.ok(!connectBox({ connected: false }, undefined, odd).includes('javascript'))
  assert.equal(cleanConnect({ state: 'waiting', code: 'BCDF-GHJK', page: 'http://127.0.0.1:5153/device?code=BCDF-GHJK' }).page, 'http://127.0.0.1:5153/device?code=BCDF-GHJK', 'a test board on this computer may use http')
  assert.equal(cleanConnect({ state: 'waiting', code: 'BCDF-GHJK', page: 'http://board.example/device' }).page, null)
  assert.equal(cleanConnect({ state: 'nonsense' }).state, 'idle')
  assert.match(connectBox({ connected: false }, undefined, { state: 'starting' }), /Asking code\.widal\.com for a code/)
  assert.match(connectBox({ connected: false }, undefined, { state: 'denied', board: 'code.widal.com' }), /denied on code\.widal\.com\. Nothing was saved[\s\S]*Connect again/)
  assert.match(connectBox({ connected: false }, undefined, { state: 'expired' }), /The code ended before it was approved[\s\S]*Connect again/)
  assert.match(connectBox({ connected: false }, undefined, { state: 'failed', error: 'Could not reach the board.' }), /Could not connect: Could not reach the board\.[\s\S]*Connect again/)
  assert.match(connectBox({ connected: false, linked: true, refused: true, board: 'code.widal.com' }, undefined, { state: 'idle' }), /no longer takes this computer&#39;s link[\s\S]*Connect again/)
  const team = connectBox({ connected: false, linked: true, board: 'code.widal.com', name: 'octo', team: 'Acme' }, undefined, { state: 'idle' })
  assert.ok(team.includes('Connected to code.widal.com as <b>octo</b>, team Acme') && team.includes('data-lib="disconnect"'))
  // With the account: one line with who is connected and Disconnect; nothing without it.
  const line = accountLine({ connected: true, board: 'code.widal.com', name: 'fiona', team: null })
  assert.ok(line.includes('Connected to code.widal.com as <b>fiona</b>, Just me.') && line.includes('data-lib="disconnect"'))
  assert.equal(accountLine({ connected: false }), '')
  // Disconnect asks in the page, never with a browser window; the page only ever calls its own server.
  const { readFileSync } = await import('node:fs')
  const lib = readFileSync(new URL('../src/ui/library.js', import.meta.url), 'utf8')
  assert.ok(lib.includes('data-lib="disconnect-yes"') && lib.includes('data-lib="disconnect-no"') && !/\b(confirm|alert|prompt)\(/.test(lib))
  for (const path of ["'/api/connect'", "'/api/connect/cancel'", "'/api/disconnect'", "'/api/library/courses'"]) assert.ok(lib.includes(`fetch(${path}`), path)
})

test('the Library has four tabs, Lessons, Practice, Courses and reading, and Field notes; your private notes are under Courses and reading', async () => {
  const { readFileSync } = await import('node:fs')
  const lib = readFileSync(new URL('../src/ui/library.js', import.meta.url), 'utf8')
  assert.ok(lib.includes("const VIEWS = ['lessons', 'shelf', 'reading', 'notes']"))
  assert.ok(lib.includes('return `${coursesPart()}${readingPart()}${notesPart()}`'), 'courses, then reading, then your notes')
  const practice = lib.slice(lib.indexOf('function practiceView('), lib.indexOf('\n}\n', lib.indexOf('function practiceView(')))
  assert.ok(!/notesPart|readingPart|shelfGroup/.test(practice), 'Practice on your work holds the practice cards only')
  assert.ok(lib.includes("if (S.view === 'reading') return S.shelf ? docView() : readingView()"))
  const css = readFileSync(new URL('../src/ui/library.css', import.meta.url), 'utf8')
  for (const c of ['.lib-course {', '.lib-read-item {', '.lib-band {', '.lib-code {', '.lib-account {', '.lib-unlink-ask {']) assert.ok(css.includes(c), c)
  assert.ok(!/[\u2013\u2014]/.test(css + lib))
})

test('an address with #s=<id> opens the board at that session, also in a tab that already shows the board', async () => {
  const { sessionHash, readHash } = await import('../src/ui/link.js')
  // The id as encodeURIComponent writes it; the menu bar app (macos/) makes the same address, and its test has the same text.
  assert.equal(sessionHash('hub:a b/c', { at: 5 }), '#s=hub%3Aa%20b%2Fc&at=5')
  assert.equal(sessionHash('7f3c2a10-1b2c-4d5e-8f90-a1b2c3d4e5f6'), '#s=7f3c2a10-1b2c-4d5e-8f90-a1b2c3d4e5f6')
  for (const id of ['hub:a b/c', 'codex-4242', '7f3c2a10-1b2c-4d5e-8f90-a1b2c3d4e5f6', 'x&s=y']) assert.equal(readHash(sessionHash(id, { at: 1 })).id, id)
  // The forms the page read before stay the same: the tab of the details, and m=1 for the message form.
  assert.deepEqual(readHash('#s=abc&tab=files&m=1'), { id: 'abc', tab: 'files', message: true })
  assert.deepEqual(readHash('#s=abc'), { id: 'abc', tab: null, message: false })
  assert.deepEqual(readHash('#tab=files&m=1'), { id: null, tab: 'files', message: false })
  assert.deepEqual(readHash(''), { id: null, tab: null, message: false })
  assert.equal(readHash('#s=abc&tab=<b>').tab, null, 'a tab name is one word')
  // The page reads the address with link.js, and opens the session both when it loads with it and when it changes.
  const app = await readUi('app.js')
  assert.ok(app.includes("import { readHash } from './link.js'") && !/location\.hash\.match\(/.test(app))
  const open = app.slice(app.indexOf('function openLinked('), app.indexOf('\n}\n', app.indexOf('function openLinked(')))
  assert.ok(open.includes('select(id, true)'), 'it chooses the session, opens its details and scrolls to its room')
  assert.ok(/dialog\[open\][^\n]*d\.contains\(typed\)\)\s*d\.close\(\)/.test(open), 'a dialog over the tower closes, unless the person types in it')
  assert.ok(/addEventListener\('hashchange', \(\) => \{ if \(openFromHash\(\)\) return; const id = fromHash\(\); if \(id\) openLinked\(id\) \}\)/.test(app), 'a change of the address in an open tab (after #summon and an old #library link)')
  const boot = app.slice(app.indexOf('async function boot()'), app.indexOf('\n}\n', app.indexOf('async function boot()')))
  assert.ok(/if \(firstDraw && linked && ui\.selected === linked\) openLinked\(linked\)/.test(boot), 'a tab that loads with the address')
  assert.ok(boot.indexOf('await _refresh()') < boot.indexOf('openLinked(linked)'), 'after the first read of the board, so the room is there to scroll to')
})
