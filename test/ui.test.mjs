// Tests for the sessions board ("widal ui"): how a session's state is read, how a log is read as it
// grows, how a message is cleaned before it is typed, the board from made-up session files, and the
// refusals of the page's server. With made-up home folders. Run: node --test
import assert from 'node:assert/strict'
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'widal-code-ui-test-'))
process.env.HOME = join(dir, 'home-folder')
process.env.WIDAL_HOME = join(dir, 'home')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
// No summary is ever written in these tests: that would call a model.
process.env.WIDAL_UI_SUMMARIES_PER_HOUR = '0'
// Nor is GitHub asked about CI.
process.env.WIDAL_UI_CI = '0'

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
  mkdirSync(join(process.env.WIDAL_HOME, 'sessions'), { recursive: true })
  const id = '11111111-2222-4333-8444-555555555555'
  // This test's own process stands in for the agent, so the record belongs to a process that runs.
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: id, cwd, name: 'project-1', status: 'idle', statusUpdatedAt: Date.now() - 120e3 }))
  writeFileSync(join(projectDir(cwd), `${id}.jsonl`), line({ type: 'ai-title', aiTitle: 'Release notes' }) + line({ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'Which version number do you want?' }] } }))
  const today = new Date().toLocaleDateString('sv-SE')
  writeFileSync(join(process.env.WIDAL_HOME, 'sessions', `${id}.json`), JSON.stringify({ day: today, cost: 5, dayStart: 2, billing: 'subscription', branch: 'user/abc-12-notes', ticket: 'ABC-12' }))
  // A session that ran today and has ended, with its log in another project folder.
  const gone = '99999999-2222-4333-8444-555555555555'
  writeFileSync(join(process.env.WIDAL_HOME, 'sessions', `${gone}.json`), JSON.stringify({ day: today, cost: 1, dayStart: 0, at: Date.now() - 600e3 }))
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
    assert.match(await page.text(), /Widal\.Code/)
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
    assert.match((await get('/')).text, /href="\/v2"/, 'the board at / links to v2')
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
  assert.equal(repoOfRemote('https://github.com/Widal-Inc/widal-code.git\n'), 'Widal-Inc/widal-code')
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
  const s = { name: 'board', project: 'widal-code', cwd: '/repo', branch: 'feature/x', summary: { goal: 'Ship the board', done: 'Summaries work' }, files: [{ file: 'src/ui.mjs' }], prs: [{ url: 'https://github.com/o/r/pull/9' }] }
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

test('no click on the page is caught by an attribute that the page body carries', async () => {
  const { readFileSync } = await import('node:fs')
  const app = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8')
  const bodyKeys = [...app.matchAll(/document\.body\.dataset\.(\w+)/g)].map((m) => m[1].replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`))
  assert.ok(bodyKeys.includes('motion') && bodyKeys.includes('view'))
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

test('the tower view has a place for the message form, and a form that is typed in is never written over', async () => {
  const { readFileSync } = await import('node:fs')
  const app = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8')
  const between = (from, to) => app.slice(app.indexOf(from), app.indexOf(to, app.indexOf(from)))
  const panel = between('function detailPanel()', '\nfunction typedForm()')
  const tower = between('function room(s)', '\nfunction header()')
  // A room of the tower holds no form, so "Write a message" needs the form in the details panel.
  assert.ok(!tower.includes('nudgeBox('), 'a room of the tower draws no message form')
  assert.ok(panel.includes("ui.view === 'tower' ? nudgeBox(s) : ''"), 'the details panel draws it in the tower view')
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
