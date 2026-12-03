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
  const shelf = join(process.env.WIDAL_HOME, 'library', 'shelf')
  mkdirSync(shelf, { recursive: true })
  writeFileSync(join(shelf, 'notes-one.md'), '# Notes one\n\nMy own notes.\n')
  writeFileSync(join(process.env.WIDAL_HOME, 'library', 'outside.md'), 'not on the shelf')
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
  const talks = join(process.env.WIDAL_HOME, 'library', 'talks')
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
  for (const want of ['open.map(', 'summary?.explain', 'mdToHtml(full)', 'ago(s.since)', 'data-act="focus"', 'data-act="nudge"', 'closable(s)', 'nudgeBox(s)']) assert.ok(view.includes(want), want)
  assert.ok(html.includes('<dialog id="needs"') && html.includes('<dialog id="library"') && html.includes('id="library-open"'))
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
  assert.equal(needsYou(sessions[3]), false, 'every item ticked: it does not need you')
  const c = counts(sessions)
  assert.equal(c.needYou, f.needs.length, 'the top bar counts the sessions on the Needs you floor')
  assert.equal(c.decisions, 4, 'the open items of every session, ticked ones not counted')
  // The page uses the same rule for its floors and its top bar.
  const { readFileSync } = await import('node:fs')
  const app = readFileSync(new URL('../src/ui/app.js', import.meta.url), 'utf8')
  assert.ok(/const f = floorsOf\(all\)/.test(app) && /counts\(ss\)/.test(app) && !/NEEDS\.has/.test(app))
})

test('the decision board lists the open items by session, most urgent first, and never a ticked one', async () => {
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
  assert.ok(!html.includes('Give the signing key'), 'a ticked item is not on the board')
  assert.ok(!html.includes('<b>permission'), 'what a session wrote is text, not markup')
  assert.equal((html.match(/type="checkbox" data-done=/g) || []).length, 5, 'a tick box for each open item')
  assert.ok(/data-act="needs" data-id="c"/.test(html) && /data-act="reply" data-id="a"/.test(html) && /data-act="resume" data-id="d"/.test(html), 'Read it all, Reply, and Resume for one that ended')
  assert.ok(/data-act="reply" data-id="b" disabled/.test(html), 'Reply is off without a terminal tab to type into')
  assert.ok(!html.includes('data-decisions-all'), 'no "Show all" when every item fits')
  assert.match(html, /Decisions <b>5<\/b>/)
  // More than fit: the most urgent ones, and "Show all N" for the rest, in a sheet with every item.
  const many = [...sessions, { id: 'f', name: 'mobile', state: 'yourturn', since: mins(40), actions: [item('One'), item('Two'), item('Three')] }]
  const board = decisionBoard(many)
  assert.equal((board.match(/type="checkbox"/g) || []).length, BOARD_SIZE)
  assert.ok(board.includes('data-decisions-all') && board.includes('Show all 8'))
  assert.ok(board.includes('and 1 more'), 'a session whose items do not all fit says how many are left out')
  assert.ok(!board.includes('Post the notes'), 'the least urgent item waits in the sheet')
  const sheet = decisionsSheet(many)
  assert.equal((sheet.match(/type="checkbox"/g) || []).length, 8)
  assert.ok(sheet.includes('Post the notes') && !sheet.includes('Give the signing key'))
  // Nothing open: the board says so.
  assert.match(decisionBoard([{ id: 'x', state: 'parked', actions: [item('Done', true)] }]), /Nothing to decide/)
})

test('the board says the free account on code.widal.com is not connected, until a later step connects it', async () => {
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
  const { lessonsOf, lessonCard, lessonPage, needsAccount } = await import('../src/ui/library.js')
  const { readFileSync } = await import('node:fs')
  const all = lessonsOf(JSON.parse(readFileSync(new URL('../src/library/curriculum.json', import.meta.url), 'utf8')))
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
      assert.ok(page.includes('href="https://code.widal.com"'), 'the lock links to code.widal.com')
      const body = [l.summary, ...(l.steps || []), l.onTheBoard, ...(l.links || []).map((k) => k.url)].filter(Boolean)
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
  assert.ok(lib.includes("${connected() ? rewardsStrip(all, done) : ''}"), 'the strip needs the account')
  assert.ok(lib.includes('Register free on code.widal.com to keep your progress on every computer and turn on rewards and streaks') && lib.includes("const SITE = 'https://code.widal.com'"))
  assert.ok(/if \(needsYou\(s\)\) noteDecision\(\)/.test(app) && /if \(box\.checked\) noteDecision\(\)/.test(app))
  for (const f of ['library.js', 'rank.js', 'rewards.js', 'tower.js', 'library.css']) assert.ok(!/[\u2013\u2014]/.test(readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')), `no en or em dash in ${f}`)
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
    assert.ok(c.firstPrompt.startsWith(`widal-class: ${id}\n`), `${id}: the first prompt starts with its marker`)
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
  const mine = join(process.env.WIDAL_HOME, 'classes')
  const repo = join(dir, 'team-repo')
  mkdirSync(mine, { recursive: true })
  mkdirSync(join(repo, '.widal', 'classes'), { recursive: true })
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
    const team = (id, o) => writeFileSync(join(repo, '.widal', 'classes', `${id}.json`), JSON.stringify({ schema: 'widal-class/1', id, ...o }))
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

test('the command line of each class has its flags in the order checked, its deny lists, and ends with an option that takes one value', async () => {
  const { readFileSync, statSync, unlinkSync } = await import('node:fs')
  const { loadClasses, classArgs, rulesOf, pickModel, ALWAYS, effortFor } = await import('../src/classes.mjs')
  const { endOptions, launchCommand } = await import('../src/ui.mjs')
  const { classes } = loadClasses()
  const sid = '44444444-2222-4333-8444-555555555555'
  const values = { spec_dir: 'docs/specs', checks: ['Bash(npm run check *)'], web: true }
  for (const id of CLASSES) {
    const c = classes.get(id)
    const { model } = pickModel(c, 'claude-opus-5-5')
    const args = classArgs(c, { sessionId: sid, name: `${id}-proj-1a2b`, model, effort: c.agents.claude.effort, runFile: '/run/x.md', values })
    assert.deepEqual(args.slice(0, 6), ['--session-id', sid, '-n', `${id}-proj-1a2b`, '--model', model], id)
    const e = effortFor(model, c.agents.claude.effort)
    assert.equal(args.includes('--effort'), !!e, `${id}: the effort flag only for a model that takes one`)
    assert.equal(args[args.indexOf('--append-system-prompt-file') + 1], '/run/x.md')
    assert.deepEqual(args.slice(-2), ['--permission-mode', c.agents.claude.permissionMode], `${id} ends with --permission-mode`)
    const deny = args.slice(args.indexOf('--disallowedTools') + 1, -2)
    for (const r of ALWAYS) assert.ok(deny.includes(r), `${id} denies ${r}`)
    assert.deepEqual(deny, rulesOf(c, values).deny)
    assert.deepEqual(endOptions(args), args, `${id}: nothing to move, the prompt cannot be swallowed by a list`)
    // A carve-out with ! comes after the rule it carves from.
    for (const [i, r] of deny.entries()) if (/^Edit\(!/.test(r)) assert.ok(deny.indexOf('Edit(**)') < i, `${id}: ${r} after Edit(**)`)
    const { command, file } = launchCommand({ cwd: '/tmp/x y', args, prompt: `widal-class: ${id}\nGo.` })
    assert.ok(command.startsWith("cd '/tmp/x y' && p=\"$(cat "), command.slice(0, 60))
    assert.ok(command.endsWith(`--permission-mode ${c.agents.claude.permissionMode} "$p"`))
    assert.ok(command.includes("'Bash(git push *)'"), 'a rule with a space is quoted')
    assert.equal(statSync(file).mode & 0o777, 0o600)
    assert.equal(readFileSync(file, 'utf8'), `widal-class: ${id}\nGo.`)
    unlinkSync(file)
  }
  const flags = (id, v = values) => { const c = classes.get(id); return rulesOf(c, v) }
  for (const id of ['scout', 'judge', 'warden']) for (const r of ['Edit', 'Write', 'NotebookEdit', 'mcp__*', 'Bash(node *)', 'Bash(curl *)']) assert.ok(flags(id).deny.includes(r), `${id} denies ${r}`)
  assert.ok(flags('scout').allow.includes('WebSearch') && !flags('scout', { web: false }).allow.includes('WebSearch'), 'the Scout searches the web only when allowed')
  assert.ok(flags('enricher').allow.includes('Edit(docs/specs/**)') && flags('enricher').deny.includes('Edit(!docs/specs/**)'))
  assert.ok(!flags('enricher', {}).allow.some((r) => r.includes('{')), 'a rule whose placeholder is empty is dropped')
  assert.throws(() => flags('enricher', { spec_dir: 'docs) Bash(curl' }), /not one permission rule/, 'a value cannot add a rule of its own')
  assert.ok(flags('builder').allow.includes('Bash(npm run check *)') && flags('builder').allow.includes('Bash(git commit *)'))
  assert.ok(flags('builder').deny.includes('Bash(git push *)') && flags('builder').deny.includes('Bash(npm install *)'))
  assert.ok(flags('tester').deny.includes('Edit(!**/test/**)') && flags('tester').deny.includes('Bash(git commit *)'))
  assert.ok(flags('scribe').allow.includes('Edit(**/*.md)') && flags('scribe').deny.includes('Edit(!**/*.md)'))
  assert.ok(flags('warden').allow.includes('Bash(widal check *)') && flags('warden').deny.includes('Bash(osv-scanner fix *)'))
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
  assert.equal(isPrintRun('claude --session-id 1a2b3c4d-0000-4000-8000-000000000000 -n judge-x-1a2b --disallowedTools Bash(rm -rf *) --permission-mode dontAsk widal-class: judge Review -p'), false)
  assert.equal(isPrintRun('claude --resume 1a2b3c4d-0000-4000-8000-000000000000'), false)
  assert.equal(isPrintRun('claude'), false)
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
    assert.ok(plan.firstPrompt.startsWith('widal-class: builder\n') && plan.firstPrompt.includes('Plan: docs/plan.md') && !plan.firstPrompt.includes('Findings to fix'), 'a line whose placeholders are all empty is left out')
    assert.ok(plan.may.includes('commit on the current branch') && plan.mayNot.includes('push'))
    assert.equal(plan.model, 'sonnet')
    // The person edits the first prompt without the marker: it comes back.
    const edited = await (await post({ class: 'scout', dir: proj, inputs: { task: 'x' }, firstPrompt: 'Only look at the tests.', dry: true })).json()
    assert.equal(edited.firstPrompt, 'widal-class: scout\nOnly look at the tests.')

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
  process.env.WIDAL_UI_DRY_LAUNCH = '1' // build the command, open no tab
  try {
    const r = await summon({ class: 'scout', dir: proj, inputs: { task: 'Where is the config read?', web: false } })
    assert.match(r.name, /^scout-summon-project-[0-9a-f]{4}$/)
    assert.ok(SESSION_ID.test(r.sessionId))
    assert.ok(r.command.includes(`--session-id ${r.sessionId} -n ${r.name} --model haiku --append-system-prompt-file ${runFileOf(r.sessionId)}`))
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
    assert.deepEqual(again.slice(0, 2), ['--model', 'haiku'])
    assert.ok(again.includes('--append-system-prompt-file') && again.includes('Bash(git push *)'))
    assert.deepEqual(again.slice(-2), ['--permission-mode', 'dontAsk'])
    rmSync(run)
    assert.ok(!resumeFlags(r.sessionId).includes('--append-system-prompt-file'), 'a system prompt file that is gone is left out')
  } finally {
    delete process.env.WIDAL_UI_DRY_LAUNCH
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
    session(c, { name: 'project-2', nameSource: 'derived' }, 'widal-class: tester\nFolder: /repo')
    const t = await find(c)
    assert.equal(t.cls.id, 'tester')
    assert.equal(t.cls.how, 'marker')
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
  assert.ok(app.includes("e.key === 's'") && html.includes('<dt>s</dt>'), 's opens Summon, and the keys say so')
  assert.ok(app.includes("data-act=\"summon\"") && app.includes('Summon for this session'))
  assert.ok(app.includes("['Class', classLine(s)]") && app.includes('data-act="lesson"'))
  assert.ok(app.includes('data-class="${esc(s.cls.id)}"') && app.includes('setClassLooks('))
  assert.ok(html.includes('<dialog id="summon"'))
  // The card shows the command, the first prompt and the rules, and only its button starts the class.
  assert.ok(summon.includes('The command it runs') && summon.includes('It may not') && summon.includes('id="sum-first"'))
  assert.equal((summon.match(/dry: true/g) || []).length, 1, 'the form asks for a plan first')
  assert.ok(/data-summon-go[\s\S]*post\(\{ \.\.\.S\.request, model: S\.plan\.model, firstPrompt: first \}\)/.test(summon))
  assert.ok(!/\/api\/nudge/.test(summon), 'Summon never types into a tab')
})
