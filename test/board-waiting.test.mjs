// Tests for three parts of the sessions board (5 Dec 2026): a session that waits in a dialog of its own, above all a
// permission prompt for a command, and Allow once; the conversation in the details panel and its Wider width; and the
// folder of Summon, chosen from your projects, with a new git worktree that the board makes for a class that changes
// files. With made-up home folders, made-up sessions (each a sleep with a session file and a log) and made-up git
// repositories; no tab is typed into and no agent starts. Run: node --test
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

// The real path: on macOS the temp folder is a link to /private/var, and the board works with real paths.
const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aretuza-code-waiting-test-')))
process.env.HOME = join(dir, 'home-folder')
process.env.ARETUZA_HOME = join(dir, 'home')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.ARETUZA_AGENT_PATH = join(dir, 'agents')
mkdirSync(join(dir, 'agents'), { recursive: true })
writeFileSync(join(dir, 'agents', 'claude'), '#!/bin/sh\nif [ "$1" = auth ] && [ "$2" = status ]; then echo \'{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty"}\'; exit 0; fi\nexit 1\n', { mode: 0o755 })
process.env.ARETUZA_UI_SUMMARIES_PER_HOUR = '0'
process.env.ARETUZA_UI_CI = '0'
process.env.ARETUZA_UI_COURSES = '0'
process.env.ARETUZA_BOARD_ADDRESS = 'http://127.0.0.1:9'
process.env.ARETUZA_TMUX_PATH = join(dir, 'no-tmux')
// Summon builds its command and opens no tab.
process.env.ARETUZA_UI_DRY_LAUNCH = '1'

const ui = await import('../src/ui.mjs')
const { stateOf, freshState, eat, projectDir, waitingCall, PERMISSION_WAIT, allowOnce, startUi } = ui
const line = (o) => JSON.stringify(o) + '\n'
const at = (s) => new Date(Date.parse('2026-12-05T19:35:00Z') + s * 1000).toISOString()
const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
const page = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')

// ---- 1. A permission prompt
test('a session that waits in a dialog asks you: a permission prompt names the call that waits, read from its log', () => {
  const now = Date.parse('2026-12-05T19:40:00Z')
  // As Claude Code 2.1.337 wrote it on 5 Dec 2026 while a Bash command waited for a yes.
  const st = stateOf({ status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: now - 30e3 }, { lastText: 'Running it now.' }, now)
  assert.deepEqual(st, { state: 'asks', since: now - 30e3, waiting: 'permission prompt' })
  assert.equal(stateOf({ status: 'waiting', statusUpdatedAt: now }, null, now).waiting, 'your answer')
  assert.ok(PERMISSION_WAIT.test('permission prompt') && PERMISSION_WAIT.test('approve Bash: npm test'))
  assert.ok(!PERMISSION_WAIT.test('approve plan') && !PERMISSION_WAIT.test('input needed') && !PERMISSION_WAIT.test('dialog open'))
  // The log: the call without a result is the one that waits; a result or a new request of the person ends it.
  const s = freshState()
  eat(s, JSON.stringify({ type: 'user', timestamp: at(0), message: { content: 'Multiply 6 by 7 in python' } }))
  eat(s, JSON.stringify({ type: 'assistant', timestamp: at(2), message: { content: [{ type: 'text', text: 'I will run it.' }, { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: "python3 -c 'print(6*7)'", description: 'Run python3 one-liner' } }] } }))
  assert.deepEqual(waitingCall(s), { id: 'toolu_1', tool: 'Bash', command: "python3 -c 'print(6*7)'", description: 'Run python3 one-liner', path: null, url: null, at: Date.parse(at(2)) })
  eat(s, JSON.stringify({ type: 'assistant', isSidechain: true, timestamp: at(3), message: { content: [{ type: 'tool_use', id: 'toolu_sub', name: 'Read', input: { file_path: '/x' } }] } }))
  assert.equal(waitingCall(s).id, 'toolu_1', 'a helper agent\'s call is not the session\'s own')
  eat(s, JSON.stringify({ type: 'user', timestamp: at(4), message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_1', content: '42' }] } }))
  assert.equal(waitingCall(s), null)
  eat(s, JSON.stringify({ type: 'assistant', timestamp: at(5), message: { content: [{ type: 'tool_use', id: 'toolu_2', name: 'Edit', input: { file_path: '/repo/a.js', old_string: 'a', new_string: 'b' } }] } }))
  assert.equal(waitingCall(s).path, '/repo/a.js')
  // Two calls in one message (one line each, the same message id): the first one that waits is asked about first.
  eat(s, JSON.stringify({ type: 'assistant', timestamp: at(5.5), message: { id: 'msg_3', content: [{ type: 'tool_use', id: 'toolu_3', name: 'Bash', input: { command: 'npm test' } }] } }))
  eat(s, JSON.stringify({ type: 'assistant', timestamp: at(5.6), message: { id: 'msg_3', content: [{ type: 'tool_use', id: 'toolu_4', name: 'Bash', input: { command: 'npm run lint' } }] } }))
  assert.equal(waitingCall(s).id, 'toolu_3', 'a call of an older message that never got a result counts not')
  eat(s, JSON.stringify({ type: 'user', timestamp: at(5.7), message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_3', content: 'ok' }] } }))
  assert.equal(waitingCall(s).id, 'toolu_4')
  eat(s, JSON.stringify({ type: 'user', timestamp: at(6), message: { content: 'Stop, do something else' } }))
  assert.equal(waitingCall(s), null, 'a new request of the person ends what waited')
})

test('the page shows the exact command first on the decision board, in the details and in Needs you, with Allow once and Go to tab', async () => {
  const { permissionBlock, permissionLine, allowQuestion, waitsInDialog } = await import('../src/ui/permission.js')
  const { decisionGroups, counts } = await import('../src/ui/decisions.js')
  const p = { id: 'toolu_1', tool: 'Bash', command: 'npm install left-pad && rm -rf <dist>', description: 'Install the package', path: null, url: null, at: 1 }
  const s = { id: 'a', name: 'shop', state: 'asks', waiting: 'permission prompt', permission: p, since: Date.now() - 120e3, terminal: { app: 'Terminal' }, foreground: true }
  assert.equal(waitsInDialog(s), true)
  assert.equal(permissionLine(s), 'Waits for your OK to run: Install the package')
  const html = permissionBlock(s, 'board')
  assert.match(html, /It waits for your OK to run a command/)
  assert.match(html, /<pre class="perm-cmd"[^>]*>npm install left-pad &amp;&amp; rm -rf &lt;dist&gt;<\/pre>/, 'the command is escaped, never markup')
  assert.match(html, /data-act="allow" data-id="a" data-call="toolu_1"/)
  assert.match(html, /data-act="focus" data-id="a">Go to tab/)
  assert.match(html, /Allow once answers "1\. Yes" in its tab, for this call only/)
  // Where the board cannot type, no Allow once: the line says why.
  assert.doesNotMatch(permissionBlock({ ...s, foreground: false }), /data-act="allow"/)
  assert.match(permissionBlock({ ...s, terminal: null }), /The board cannot type here/)
  // Another dialog: its words and Go to tab only.
  const plan = permissionBlock({ ...s, permission: null, waiting: 'approve plan' })
  assert.match(plan, /It waits in its tab:<\/b> approve plan/)
  assert.doesNotMatch(plan, /data-act="allow"/)
  // The confirm shows the command it runs.
  const q = allowQuestion(s, 'shop')
  assert.equal(q.title, 'Allow shop to run a command?')
  assert.equal(q.text, p.command)
  assert.equal(q.yes, 'Allow once')
  // First on the decision board, before a question that waited longer; and it counts.
  const older = { id: 'b', state: 'asks', since: 1, lastText: 'Shall I merge?' }
  assert.deepEqual(decisionGroups([older, s]).map((g) => g.s.id), ['a', 'b'])
  assert.equal(counts([older, s]).decisions, 2)
  // The details, the Needs you dialog and the card use it.
  const app = page('app.js')
  assert.match(app, /if \(waitsInDialog\(s\)\) return `\$\{permissionBlock\(s, 'panel'\)\}/)
  assert.match(app, /\$\{permissionBlock\(s, 'needs'\)\}/)
  assert.match(app, /waitsInDialog\(s\) \? permissionLine\(s\)/)
  assert.match(app, /if \(!\(await askToConfirm\(allowQuestion\(s, label\(s\)\)\)\)\) return/, 'Allow once asks first, in the board\'s own dialog')
})

test('Allow once presses 1 only while the session still waits for exactly that call, and logs it', async () => {
  const id = '77777777-2222-4333-8444-555555555555'
  const cwd = join(dir, 'perm-project')
  mkdirSync(projectDir(cwd), { recursive: true })
  mkdirSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions'), { recursive: true })
  const child = spawn('sleep', ['120'], { detached: true, stdio: 'ignore' })
  const file = join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${child.pid}.json`)
  const sessionFile = (o) => writeFileSync(file, JSON.stringify({ pid: child.pid, sessionId: id, cwd, name: 'perm', statusUpdatedAt: Date.now() - 30e3, kind: 'interactive', ...o }))
  sessionFile({ status: 'waiting', waitingFor: 'permission prompt' })
  const log = join(projectDir(cwd), `${id}.jsonl`)
  writeFileSync(log, line({ type: 'user', timestamp: at(0), message: { content: 'Run it' } }) + line({ type: 'assistant', timestamp: at(1), message: { content: [{ type: 'tool_use', id: 'toolu_9', name: 'Bash', input: { command: 'npm test', description: 'Run the tests' } }] } }))
  const typed = []
  const type = async (pid, key) => { typed.push([pid, key]); return 'Terminal' }
  try {
    const b = await ui.board({ fresh: true })
    const s = b.sessions.find((x) => x.id === id)
    assert.equal(s.state, 'asks')
    assert.equal(s.permission.command, 'npm test')
    await assert.rejects(allowOnce(id, 'toolu_other', { type }), /It waits for another call now, so nothing was typed/)
    assert.deepEqual(typed, [])
    const r = await allowOnce(id, 'toolu_9', { type })
    assert.deepEqual(typed, [[child.pid, '1']], 'only the key 1, "Yes"')
    assert.equal(r.allowed, true)
    const logged = readFileSync(join(process.env.ARETUZA_HOME, 'decisions.jsonl'), 'utf8').trim().split('\n').map((x) => JSON.parse(x)).at(-1)
    assert.deepEqual({ kind: logged.kind, action: logged.action, ask: logged.ask, text: logged.text }, { kind: 'permission', action: 'allow', ask: 'Run: npm test', text: 'Allowed once' })
    assert.equal(ui.readDecisions({ id }).decisions[0].action, 'allow', 'the decision log reads it back')
    // Once it does not wait any more, nothing is typed.
    sessionFile({ status: 'busy' })
    await assert.rejects(allowOnce(id, 'toolu_9', { type }), /does not wait for a permission any more/)
    assert.equal(typed.length, 1)
  } finally { child.kill() }
})

// ---- 2. The conversation and Wider
test('the details panel gets the last turns of the conversation, an answer in several blocks as one, and Wider makes room for it', () => {
  const s = freshState()
  eat(s, JSON.stringify({ type: 'user', timestamp: at(0), message: { content: 'Fix the login' } }))
  eat(s, JSON.stringify({ type: 'assistant', timestamp: at(1), message: { content: [{ type: 'text', text: 'Looking at it.' }] } }))
  eat(s, JSON.stringify({ type: 'assistant', timestamp: at(1.5), message: { content: [{ type: 'text', text: 'Found it.' }] } }))
  eat(s, JSON.stringify({ type: 'user', timestamp: at(30), message: { content: [{ type: 'text', text: '<task-notification>x</task-notification>' }] } }))
  eat(s, JSON.stringify({ type: 'user', isSidechain: true, timestamp: at(31), message: { content: 'a helper prompt' } }))
  eat(s, JSON.stringify({ type: 'user', timestamp: at(40), message: { content: [{ type: 'text', text: 'Now add a test' }] } }))
  assert.deepEqual(s.turns.map((t) => [t.who, t.text]), [['you', 'Fix the login'], ['it', 'Looking at it.\n\nFound it.'], ['you', 'Now add a test']])
  for (let i = 0; i < 60; i++) eat(s, JSON.stringify({ type: 'user', timestamp: at(100 + i * 10), message: { content: `request ${i}` } }))
  assert.equal(s.turns.length, 40, 'only the last turns are kept, in memory')
  const app = page('app.js')
  assert.match(app, /ui\.wide = localGet\('detail-wide'\) === '1'/)
  assert.match(app, /data-act="wide"/)
  assert.match(app, /else if \(e\.key === 'w' && ui\.selected\) \{ e\.preventDefault\(\); setWide\(!ui\.wide\) \}/)
  assert.match(app, /\['messages', 'Conversation'\]/)
  assert.match(page('board-keys.js'), /\['w', 'Make the details panel wider/)
  assert.match(page('style.css'), /\.desk\.with-detail\.wide-detail \{ grid-template-columns: minmax\(0, 1fr\) min\(960px, 62vw\); \}/)
})

// ---- 3. Summon's folder: your projects, and a new worktree
test('Summon offers your projects, and starts a Coder in a new worktree on a new branch from the default branch', async () => {
  // A made-up repository with a remote origin of its own, and a session that works in it.
  const origin = join(dir, 'origin.git')
  const repo = join(dir, 'code', 'shop')
  mkdirSync(repo, { recursive: true })
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', origin])
  git(repo, 'init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'README.md'), '# shop\n')
  git(repo, 'add', 'README.md')
  git(repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'First')
  git(repo, 'remote', 'add', 'origin', origin)
  git(repo, 'push', '-q', 'origin', 'main')
  git(repo, 'remote', 'set-head', 'origin', 'main')
  git(repo, 'checkout', '-q', '-b', 'feat/other-work')
  const id = '88888888-2222-4333-8444-555555555555'
  mkdirSync(projectDir(repo), { recursive: true })
  const child = spawn('sleep', ['120'], { detached: true, stdio: 'ignore' })
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${child.pid}.json`), JSON.stringify({ pid: child.pid, sessionId: id, cwd: repo, name: 'shop-work', status: 'busy', statusUpdatedAt: Date.now(), kind: 'interactive' }))
  writeFileSync(join(projectDir(repo), `${id}.jsonl`), line({ type: 'user', timestamp: at(0), message: { content: 'Work' } }))
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  const post = async (b) => { const r = await fetch(url + 'api/summon', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return r.json() }
  try {
    const { projects } = await (await fetch(url + 'api/projects')).json()
    const shop = projects.find((p) => p.main === repo)
    assert.ok(shop, 'the session\'s repository is a project')
    assert.equal(shop.defaultBranch, 'main')
    assert.deepEqual(shop.folders.map((f) => [f.dir, f.branch, f.sessions]), [[repo, 'feat/other-work', ['shop-work']]])
    // The card says where it will work; nothing is made yet.
    const task = 'Show the tax column in the invoice export'
    const plan = await post({ class: 'coder', dir: repo, place: 'worktree', inputs: { task }, dry: true })
    assert.match(plan.worktree.branch, /^coder\/show-the-tax-column[a-z-]*-[0-9a-f]{4}$/)
    assert.equal(plan.worktree.from, 'main')
    assert.match(plan.dir, /code\/shop-worktrees\/coder-show-the-tax-column/)
    assert.equal(existsSync(plan.dir), false, 'a dry plan makes nothing')
    assert.match(plan.firstPrompt, new RegExp(`Folder: ${plan.dir.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\nBranch: ${plan.worktree.branch.replace('/', '\\/')}`))
    assert.match(plan.command, /^cd '.*shop-worktrees\/coder-show-the-tax-column/)
    // A class that reads only, or works on a session, gets no worktree.
    assert.match((await post({ class: 'scout', dir: repo, place: 'worktree', inputs: { task: 'x' }, dry: true })).error, /changes no file, so it needs no new worktree/)
    const plain = join(dir, 'not-a-repo')
    mkdirSync(plain, { recursive: true })
    assert.match((await post({ class: 'coder', dir: plain, place: 'worktree', inputs: { task: 'x' }, dry: true })).error, /A new worktree needs a git repository/)
    // Start: the board makes the worktree on its new branch from origin's main; the session's folder is not touched.
    const r = await post({ class: 'coder', dir: repo, place: 'worktree', inputs: { task } })
    assert.ok(!r.error, r.error)
    const made = JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'ui-classes.json'), 'utf8'))[r.sessionId]
    assert.ok(existsSync(join(made.folder, 'README.md')), 'the worktree holds the project')
    assert.match(git(made.folder, 'rev-parse', '--abbrev-ref', 'HEAD'), /^coder\/show-the-tax-column/)
    assert.equal(git(made.folder, 'rev-parse', 'HEAD'), git(repo, 'rev-parse', 'origin/main'))
    assert.equal(git(repo, 'rev-parse', '--abbrev-ref', 'HEAD'), 'feat/other-work', 'the session\'s folder stays on its branch')
    // The hub never gets a worktree: only the repository counts there.
    const js = page('summon.js')
    assert.match(js, /<label for="sum-project">\$\{onHub\(\) \? 'Repository' : 'Project'\}<\/label>/)
    assert.match(js, /A new worktree, on a new branch/)
    assert.match(js, /const w = \(S\.request\?\.place \?\? \(c\.id === 'coder' \? 'worktree' : 'here'\)\) === 'worktree'/, 'the Coder starts in a new worktree')
  } finally { server.close(); child.kill() }
})

// ---- 4. After an update, a page never runs old code
test('the board sends its scripts with no-cache, and gives its build so an open page reloads after an update', async () => {
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const r = await fetch(url + 'app.js')
    assert.equal(r.headers.get('cache-control'), 'no-cache')
    const b = await (await fetch(url + 'api/board')).json()
    assert.match(b.build, /^\d+\.\d+\.\d+-[0-9a-z]+$/)
  } finally { server.close() }
  assert.match(page('app.js'), /if \(b\.build && ui\.build && b\.build !== ui\.build\) \{\n\s+if \(!document\.activeElement\?\.closest\?\.\('form, dialog\[open\]'\)\) \{ location\.reload\(\); return \}/)
})
