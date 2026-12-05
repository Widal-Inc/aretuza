// Tests for Move to hub (src/move.mjs, the board's /api/move, and the dialog in src/ui/move.js): what git says about a
// session's folder, read only, in made-up repositories whose GitHub address is rewritten to a bare repository on this
// computer; the checks before a move; the hand-off ticket; one move per session; and the hub session that took the
// ticket. A stand-in for the hub and one for Linear's API answer on free ports of this computer. No real hub, Linear,
// GitHub or terminal tab is reached, and every folder is a made-up one. Run: node --test
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'aretuza-code-move-test-'))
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
// git reads no settings of the person's own: a made-up home with a name for the commits, and no system settings.
process.env.GIT_CONFIG_NOSYSTEM = '1'
mkdirSync(process.env.HOME, { recursive: true })
writeFileSync(join(process.env.HOME, '.gitconfig'), '[user]\n\tname = Sam Tester\n\temail = sam@example.com\n[init]\n\tdefaultBranch = main\n')
assert.ok(!process.env.ARETUZA_HOME.startsWith(join(homedir(), '.aretuza')), 'never the real tool folder')

const { askText, checkTicket, findPickups, forgetLooks, gitFacts, markerLine, moveTicket, readiness, startedFor, BODY_MAX } = await import('../src/move.mjs')

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
/**
 * A made-up repository: a bare one as origin, and a clone whose origin is https://github.com/acme/<name>.git, which
 * git rewrites to the bare one (url.<bare>.insteadOf), so nothing goes to GitHub.
 */
function makeRepo(name) {
  const bare = join(dir, 'origins', `${name}.git`)
  const work = join(dir, 'work', name)
  mkdirSync(bare, { recursive: true })
  mkdirSync(work, { recursive: true })
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
  execFileSync('git', ['init', '-q', '-b', 'main', work])
  git(work, 'config', `url.${bare}.insteadOf`, `https://github.com/acme/${name}.git`)
  git(work, 'remote', 'add', 'origin', `https://github.com/acme/${name}.git`)
  writeFileSync(join(work, 'README.md'), '# shop\n')
  git(work, 'add', '.')
  git(work, 'commit', '-q', '-m', 'first')
  git(work, 'push', '-q', '-u', 'origin', 'main')
  return { bare, work }
}
const ready = (s, f, more = {}) => readiness(s, f, { hub: true, linear: { connected: true, team: { id: 't-1', key: 'ENG', name: 'Engineering' } }, ...more })
const failing = (r) => r.checks.filter((c) => !c.ok).map((c) => c.key)
const local = { id: '11111111-2222-4333-8444-555555555555', agent: 'Claude Code', state: 'yourturn', pid: 1, cwd: '/x', name: 'shop-api' }

test('git says where the work is: committed, pushed and on GitHub, read only; each step that is missing is one plain line', async () => {
  const { work } = makeRepo('shop-api')
  const s = { ...local, cwd: work }
  let f = await gitFacts(work)
  assert.equal(f.git, true)
  assert.equal(f.repo, 'acme/shop-api')
  assert.equal(f.branch, 'main')
  assert.equal(f.defaultBranch, 'main')
  assert.equal(f.checked, 'origin')
  assert.deepEqual([f.changed, f.unpushed, f.onOrigin], [0, 0, true])
  // On the default branch: refused unless the person ticks that they mean it.
  let r = ready(s, f)
  assert.deepEqual(failing(r), ['branch'])
  assert.match(r.checks.find((c) => c.key === 'branch').text, /It is on main, the default branch\. Tick "Move from main" if you mean it/)
  assert.equal(r.ask, null, 'nothing to commit or push')
  assert.equal(ready(s, f, { allowDefault: true }).ready, true)

  // A branch of its own with a change that is not committed.
  git(work, 'checkout', '-q', '-b', 'fix-login')
  writeFileSync(join(work, 'README.md'), '# shop\nlogin\n')
  f = await gitFacts(work)
  r = ready(s, f)
  assert.deepEqual(failing(r), ['committed', 'origin'])
  assert.match(r.checks.find((c) => c.key === 'committed').text, /^1 file has changes that are not committed\.$/)
  assert.match(r.checks.find((c) => c.key === 'origin').text, /The branch fix-login is not on GitHub yet/)
  assert.equal(r.ask, 'Commit your work on branch fix-login and push it to origin, then say so.')
  // Committed, not pushed.
  git(work, 'commit', '-q', '-am', 'login')
  f = await gitFacts(work)
  assert.deepEqual([f.changed, f.unpushed, f.onOrigin], [0, 1, false])
  assert.match(ready(s, f).checks.find((c) => c.key === 'pushed').text, /^1 commit is not pushed to GitHub\.$/)
  // Pushed: ready.
  git(work, 'push', '-q', '-u', 'origin', 'fix-login')
  f = await gitFacts(work)
  r = ready(s, f)
  assert.equal(r.ready, true, JSON.stringify(r.checks))
  assert.equal(r.ask, null)
  assert.equal(f.originHead, f.head)
  // Two more commits, not pushed; a new file that is not in git is a note only.
  for (const n of ['a', 'b']) { writeFileSync(join(work, `${n}.txt`), n); git(work, 'add', `${n}.txt`); git(work, 'commit', '-q', '-m', n) }
  writeFileSync(join(work, 'notes.tmp'), 'mine')
  f = await gitFacts(work)
  r = ready(s, f)
  assert.deepEqual(failing(r), ['pushed'])
  assert.match(r.checks.find((c) => c.key === 'pushed').text, /^2 commits are not pushed to GitHub\.$/)
  assert.deepEqual(r.notes, ['1 new file is not in git: it stays on this computer.'])
  git(work, 'push', '-q')
  assert.equal(ready(s, await gitFacts(work)).ready, true)
  // The board's reads changed nothing: the folder's index and branches are as they were.
  assert.equal(git(work, 'status', '--porcelain'), '?? notes.tmp')
  assert.equal(git(work, 'rev-parse', 'HEAD'), git(work, 'rev-parse', 'origin/fix-login'))
})

test('no branch, no GitHub origin, no git, and an origin that cannot be reached each say so', async () => {
  const { work } = makeRepo('billing')
  git(work, 'checkout', '-q', '--detach')
  let r = ready({ ...local, cwd: work }, await gitFacts(work))
  assert.deepEqual(failing(r), ['branch'])
  assert.match(r.checks[r.checks.length - 3].text, /no branch \(a detached HEAD\)/)
  assert.equal(r.ask, askText({ branch: null }))
  assert.match(r.ask, /^Put your work on a new branch, commit it there and push that branch to origin/)
  // An origin that is not on GitHub.
  const other = join(dir, 'work', 'elsewhere')
  mkdirSync(other, { recursive: true })
  execFileSync('git', ['init', '-q', '-b', 'main', other])
  git(other, 'remote', 'add', 'origin', 'https://git.example.com/acme/elsewhere.git')
  r = ready({ ...local, cwd: other }, await gitFacts(other))
  assert.deepEqual(failing(r), ['github'])
  assert.match(r.checks.at(-1).text, /not on GitHub, and the hub takes its work from GitHub/)
  // No origin at all.
  git(other, 'remote', 'remove', 'origin')
  assert.match(ready({ ...local, cwd: other }, await gitFacts(other)).checks.at(-1).text, /no remote named origin/)
  // No git.
  const plain = join(dir, 'work', 'plain')
  mkdirSync(plain, { recursive: true })
  r = ready({ ...local, cwd: plain }, await gitFacts(plain))
  assert.deepEqual(failing(r), ['git'])
  // An origin that cannot be reached: the board goes by what the folder last fetched, and says so.
  const { work: w2 } = makeRepo('reports')
  git(w2, 'checkout', '-q', '-b', 'export')
  git(w2, 'push', '-q', '-u', 'origin', 'export')
  git(w2, 'config', '--remove-section', `url.${join(dir, 'origins', 'reports.git')}`)
  git(w2, 'config', `url.${join(dir, 'nowhere.git')}.insteadOf`, 'https://github.com/acme/reports.git')
  const f = await gitFacts(w2)
  assert.equal(f.checked, 'local')
  r = ready({ ...local, cwd: w2 }, f)
  assert.equal(r.ready, true)
  assert.match(r.notes.join(' '), /GitHub could not be reached just now/)
})

test('the session, the hub, Linear and an earlier move are checked first, each with a pointer to what to do', () => {
  const f = { git: true, repo: 'acme/shop-api', branch: 'fix', defaultBranch: 'main', changed: 0, unpushed: 0, onOrigin: true }
  assert.deepEqual(failing(readiness(local, f, { hub: false, linear: { connected: false } })), ['hub', 'linear'])
  const none = readiness(local, f, { hub: false, linear: { connected: false } })
  assert.match(none.checks.find((c) => c.key === 'hub').text, /Connect your hub first: Settings, Hub/)
  assert.match(none.checks.find((c) => c.key === 'linear').text, /Connect Linear first, with your own key, and pick a team: Settings, Linear/)
  assert.match(readiness(local, f, { hub: true, linear: { connected: true, team: null } }).checks.find((c) => c.key === 'linear').text, /Pick the Linear team/)
  assert.deepEqual(failing(ready({ ...local, state: 'ended' }, f)), ['session'])
  assert.match(ready({ ...local, state: 'ended' }, f).checks[0].text, /It has ended\. Resume it first/)
  assert.match(ready({ ...local, hub: true }, f).checks[0].text, /runs on the hub already/)
  const moved = ready(local, f, { moved: { identifier: 'ENG-7' } })
  assert.equal(moved.ready, false)
  assert.deepEqual(moved.checks.map((c) => c.text), ['Moved to your hub already, as ENG-7.'])
  assert.equal(ready(local, f).ready, true)
})

test('the hand-off ticket: "Continue: <task>", the repository and branch, the summary, the open requests, how to go on, and the marker last', () => {
  const s = {
    ...local, cwd: '/Users/sam/code/shop-api', title: 'Fix the login token refresh',
    summary: { goal: 'Make the login refresh its token before it ends', done: 'Found the bug in /Users/sam/code/shop-api/src/auth.ts and fixed it', now: 'Waits for a review of the fix' },
    threads: [{ title: 'Fix the refresh', status: 'in_progress', next: 'add a test' }, { title: 'Old idea', status: 'done', next: '' }],
  }
  const f = { repo: 'acme/shop-api', top: '/Users/sam/code/shop-api', branch: 'fix-login', defaultBranch: 'main', head: 'a1b2c3d4e5f6a7b8' }
  const t = moveTicket(s, f, { pr: 'https://github.com/acme/shop-api/pull/7', lastText: 'Long work. '.repeat(200) + 'The fix is pushed. Shall I add the test now?', asks: ['Review the fix'], when: new Date('2026-12-04T10:00:00Z') })
  assert.equal(t.title, 'Continue: Fix the login token refresh')
  const d = t.description
  assert.match(d, /^Moved from a Claude Code session on my computer to my hub agents, with the Aretuza\.Code board, on 2026-12-04\. Its conversation stays on my computer; its work is on GitHub/)
  assert.match(d, /\nRepository: acme\/shop-api\nBranch: fix-login\nPull request: https:\/\/github\.com\/acme\/shop-api\/pull\/7\nLast commit: a1b2c3d4e5f6\n/)
  assert.match(d, /## The goal\n\nMake the login refresh its token before it ends/)
  assert.match(d, /## What is done\n\nFound the bug in acme\/shop-api\/src\/auth\.ts and fixed it/)
  assert.match(d, /## What is next\n\nWaits for a review of the fix\n\nThreads that are not done:\n- Fix the refresh \(in progress\): add a test\n\n/)
  assert.doesNotMatch(d, /Old idea/, 'a thread that is done is left out')
  assert.match(d, /## Open requests\n\nThe session waited for these from me:\n- Review the fix/)
  assert.match(d, /## The end of its last message\n\n[^\n]*The fix is pushed\. Shall I add the test now\?/)
  assert.ok(d.split('## The end of its last message')[1].split('##')[0].length < 800, 'only the end of a long message')
  // The hub's coder works on a branch its step names: it starts that branch from the moved one, so its commits come along.
  assert.match(d, /- Fetch the branch fix-login of acme\/shop-api\. It holds all the work so far\.\n- Make the branch your hub's step names from it, not from main, so its commits come along, and go on from there\. Do not start over\. Its pull request https:\/\/github\.com\/acme\/shop-api\/pull\/7 stays open: name it in yours\./)
  assert.match(d, /- When something here is not clear, ask me the way your hub's rules say \(a question on the step\)\./)
  assert.ok(!d.includes('/Users/sam'), 'no folder of this computer')
  assert.equal(d.split('\n').at(-1), markerLine(s.id))
  assert.equal(markerLine(s.id), `aretuza-move: ${s.id}`)
  assert.doesNotMatch(t.title + d, /[\u2013\u2014]/, 'no em or en dashes')
  // From the default branch: the coder starts a branch of its own.
  const main = moveTicket({ ...s, summary: null, threads: [] }, { ...f, branch: 'main' })
  assert.match(main.description, /Branch: main \(the default branch\)/)
  assert.match(main.description, /- Start from main in acme\/shop-api, on the branch your hub's step names, and open a pull request from it\./)
  // A class session carries its class's instructions and what it does on the hub, as Summon on the hub does. The
  // rules of this Mac (no commit, no push) do not go along: the hub's coder hands its work back as a pull request.
  const judged = moveTicket({ ...s, cls: { id: 'scribe' } }, f, { cls: { name: 'Scribe', systemPrompt: 'Update the docs in /Users/sam/code/shop-api. Do not commit.', hub: { delivers: 'a pull request with the docs change', writes: ['docs/**'] } } })
  assert.match(judged.description, /## How to work: the Scribe's instructions\n\nUpdate the docs in acme\/shop-api\. Do not commit\./)
  assert.match(judged.description, /## On the hub\n\nYou run this as my hub's coder, with my hub's own rules and steps\. Where they differ from the instructions above, the hub's win:\n- Start from the branch fix-login on GitHub, as this ticket says\.\n- Hand back a pull request with the docs change: commit on the branch your hub's step names, push it and open the pull request as the step says, even where the instructions above say not to commit, push or open one\.\n- Keep to the Scribe's job: change only docs\/\*\*\./)
  assert.doesNotMatch(judged.description, /It may not:/, 'no rules of this Mac in a ticket for the hub')
  assert.equal(judged.description.split('\n').at(-1), markerLine(s.id), 'the marker stays last')
  // A text that is too long keeps its marker.
  const long = moveTicket({ ...s, summary: { goal: 'x'.repeat(10), done: 'y '.repeat(40000) } }, f)
  assert.ok(long.description.length <= BODY_MAX)
  assert.equal(long.description.split('\n').at(-1), markerLine(s.id))
})

test('a ticket sent back from the page must end with its session\'s marker and fit', () => {
  const id = local.id
  assert.deepEqual(checkTicket(id, { title: ' Continue: x ', description: `text\n\n${markerLine(id)}\n` }), { title: 'Continue: x', description: `text\n\n${markerLine(id)}\n` })
  assert.throws(() => checkTicket(id, { title: '', description: markerLine(id) }), /needs a title/)
  assert.throws(() => checkTicket(id, { title: 'x', description: 'no marker' }), /does not end with the line that names this session/)
  assert.throws(() => checkTicket(id, { title: 'x', description: `${markerLine('other')}` }), /does not end with the line/)
  assert.throws(() => checkTicket(id, { title: 'x'.repeat(201), description: markerLine(id) }), /at most 200 fit/)
  assert.throws(() => checkTicket(id, { title: 'x', description: 'y'.repeat(BODY_MAX) + markerLine(id) }), /at most 60000 fit/)
})

test('until a hub session takes the ticket, the board names the coder the hub started since the move, and says the usual cause after 10 minutes', async () => {
  const at = Date.parse('2026-12-05T13:56:00Z')
  const list = [
    { id: 'old', role: 'coder-shop', createdAt: at - 30 * 60e3 },
    { id: 'partner', role: 'partner', createdAt: at + 60e3 },
    { id: 'wi-2', role: 'coder-shop', createdAt: at + 150e3 },
    { id: 'wi-1', role: 'coder-shop', createdAt: at + 90e3 },
  ]
  assert.deepEqual(startedFor({ at }, list, 'https://hub.example.com'), { id: 'wi-1', at: at + 90e3, url: 'https://hub.example.com/sessions/wi-1' })
  assert.equal(startedFor({ at, pickedUp: { hubId: 'wi-1' } }, list, 'https://hub.example.com'), null, 'once taken, the taker counts')
  assert.equal(startedFor({ at }, list.slice(0, 2), 'https://hub.example.com'), null, 'an older coder or a partner does not count')
  const { movedBlock, movedWords } = await import('../src/ui/move.js')
  const s = { id: 'x', moved: { identifier: 'ENG-7', at, started: { id: 'wi-1', at: Date.now() - 2 * 60e3, url: 'https://hub.example.com/sessions/wi-1' } } }
  assert.equal(movedWords(s), 'Moved to your hub as ENG-7, a coder started')
  assert.match(movedBlock(s), /Your hub started a coder session [^,]*, after the move, and it has not taken ENG-7 yet\. <a href="https:\/\/hub\.example\.com\/sessions\/wi-1"/)
  assert.doesNotMatch(movedBlock(s), /usage limit/)
  s.moved.started.at = Date.now() - 12 * 60e3
  assert.match(movedBlock(s), /the Claude account it runs on is often at its usage limit/)
})

test('after a move: the coder\'s hub session that names the ticket, or whose conversation holds the marker, took it', async () => {
  forgetLooks()
  const at = Date.parse('2026-12-04T10:00:00Z')
  const moves = {
    a: { identifier: 'ENG-42', at, branch: 'fix-login', defaultBranch: 'main' },
    b: { identifier: 'ENG-43', at, branch: 'export', defaultBranch: 'main' },
    c: { identifier: 'ENG-44', at, branch: 'main', defaultBranch: 'main' },
    d: { identifier: 'ENG-1', at: at - 10 * 864e5 },
    e: { identifier: 'ENG-50', at, pickedUp: { hubId: 'hq-old' } },
  }
  const sessions = [
    { id: 'hq-old', role: 'coder', createdAt: at + 60e3, work: 'ENG-44' },
    { id: 'hq-before', role: 'coder', createdAt: at - 3600e3, changedAt: at - 3600e3, work: 'ENG-42' },
    { id: 'hq-partner', role: 'partner', createdAt: at + 60e3, title: 'ENG-42' },
    { id: 'hq-1', role: 'coder', createdAt: at + 90e3, work: 'wf-abc12', hostSession: 'sam_coder_1' },
    { id: 'hq-2', role: 'coder-shop', createdAt: at - 3600e3, changedAt: at + 120e3, work: 'wf-x', title: 'ENG-43: Continue: the export' },
    { id: 'hq-3', role: 'coder', createdAt: at + 100e3, work: 'wf-y', hostSession: 'sam_coder_3', branch: 'main' },
  ]
  const read = []
  const transcript = async (h) => { read.push(h.hostSession); return h.id === 'hq-1' ? `{"type":"user","message":"...Continue: the login\\n\\n${markerLine('a')}"}` : 'nothing here' }
  const found = await findPickups(moves, sessions, { transcript, now: at + 5 * 60e3 })
  assert.deepEqual(found, [{ id: 'a', hubId: 'hq-1', how: 'conversation' }, { id: 'b', hubId: 'hq-2', how: 'field' }])
  // The move from main is not matched by its branch, and an old move or one picked up already is not looked for.
  assert.deepEqual(read.sort(), ['sam_coder_1', 'sam_coder_3'])
  // A conversation is read again only after a minute.
  const again = await findPickups({ c: moves.c, e: moves.e }, sessions, { transcript, now: at + 5 * 60e3 + 1000 })
  assert.deepEqual(again, [])
  assert.equal(read.length, 2)
  // The ticket's identifier in the conversation counts too, as a word only.
  forgetLooks()
  const byId = await findPickups({ c: moves.c }, [{ id: 'hq-9', role: 'coder', createdAt: at + 1, hostSession: 'sam_coder_9' }], { transcript: async () => 'ticket ENG-440 and ENG-44: Continue', now: at + 60e3 })
  assert.deepEqual(byId, [{ id: 'c', hubId: 'hq-9', how: 'conversation' }])
  forgetLooks()
  assert.deepEqual(await findPickups({ c: moves.c }, [{ id: 'hq-9', role: 'coder', createdAt: at + 1, hostSession: 'sam_coder_9' }], { transcript: async () => 'ticket ENG-440 only', now: at + 60e3 }), [])
})

// ---- the board: the checks, the move, one move per session, and the pickup
const HUB_TOKEN = 'whub_' + 'c'.repeat(43)
const LINEAR_KEY = 'lin_api_' + 'm'.repeat(40)
function fakeHub() {
  const hub = { sessions: [], transcripts: {}, seen: [] }
  const server = createServer((req, res) => {
    hub.seen.push(req.url)
    if (req.headers.authorization !== `Bearer ${HUB_TOKEN}`) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"error":"no"}') }
    if (req.method !== 'GET') { res.writeHead(401); return res.end('{}') }
    const t = req.url.match(/^\/api\/app\/my\/sessions\/([^/]+)\/chat\/transcript\?max=\d+$/)
    res.writeHead(200, { 'content-type': 'application/json' })
    if (t) return res.end(JSON.stringify({ version: 1, file: 'w/x.jsonl', latest: 'w/x.jsonl', size: 10, offset: 0, next: 10, text: hub.transcripts[decodeURIComponent(t[1])] || '', restarted: false }))
    res.end(JSON.stringify({ sessions: hub.sessions }))
  })
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(Object.assign(hub, { server, url: `http://127.0.0.1:${server.address().port}` }))))
}
function fakeLinear() {
  const calls = []
  const server = createServer((req, res) => {
    let raw = ''
    req.on('data', (c) => (raw += c))
    req.on('end', () => {
      const b = JSON.parse(raw || '{}')
      calls.push({ auth: req.headers.authorization, query: b.query, variables: b.variables })
      const reply = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
      if (req.headers.authorization !== LINEAR_KEY) return reply({ errors: [{ message: 'Authentication required', extensions: { code: 'AUTHENTICATION_ERROR' } }] }, 400)
      if (/viewer/.test(b.query)) return reply({ data: { viewer: { id: 'u-1', name: 'Sam Tester', email: 'sam@example.com', teams: { nodes: [{ id: 't-1', key: 'ENG', name: 'Engineering' }] } } } })
      if (/states/.test(b.query)) return reply({ data: { team: { states: { nodes: [{ id: 's-todo', name: 'Todo', type: 'unstarted', position: 1 }, { id: 's-prog', name: 'In Progress', type: 'started', position: 2 }] } } } })
      if (/issueCreate/.test(b.query)) return reply({ data: { issueCreate: { success: true, issue: { id: 'i-1', identifier: 'ENG-42', url: 'https://linear.app/example/issue/ENG-42', title: b.variables.input.title } } } })
      reply({ errors: [{ message: 'unknown' }] }, 400)
    })
  })
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok({ server, calls, url: `http://127.0.0.1:${server.address().port}/graphql` })))
}
/** A made-up running Claude Code session: a process that sleeps, its session file and its log. */
function fakeSession(id, cwd, { name, title, last }) {
  const { projectDir } = ui
  mkdirSync(projectDir(cwd), { recursive: true })
  mkdirSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions'), { recursive: true })
  const child = spawn('sleep', ['300'], { detached: true, stdio: 'ignore' })
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${child.pid}.json`), JSON.stringify({ pid: child.pid, sessionId: id, cwd, name, status: 'idle', statusUpdatedAt: Date.now() - 60e3, kind: 'interactive' }))
  const at = new Date().toISOString()
  writeFileSync(join(projectDir(cwd), `${id}.jsonl`), [
    { type: 'ai-title', aiTitle: title },
    { type: 'user', timestamp: at, message: { role: 'user', content: 'Fix the login token refresh' } },
    { type: 'assistant', timestamp: at, message: { content: [{ type: 'text', text: last }] } },
  ].map((o) => JSON.stringify(o)).join('\n') + '\n')
  return child
}
const ui = await import('../src/ui.mjs')

test('the board: checks, a ticket the person saw, one move per session, the move on the card, and Picked up on the hub without closing anything', async () => {
  const hub = await fakeHub()
  const lin = await fakeLinear()
  process.env.ARETUZA_LINEAR_API = lin.url
  const { work } = makeRepo('web-shop')
  git(work, 'checkout', '-q', '-b', 'fix-token')
  writeFileSync(join(work, 'auth.js'), 'refresh()\n')
  git(work, 'add', '.')
  git(work, 'commit', '-q', '-m', 'refresh the token')
  const { work: onMain } = makeRepo('docs-site')
  const id = '77777777-2222-4333-8444-555555555555'
  const other = '88888888-2222-4333-8444-555555555555'
  // The summary another board wrote: the hand-off reads it from its file.
  mkdirSync(process.env.ARETUZA_HOME, { recursive: true })
  writeFileSync(join(process.env.ARETUZA_HOME, 'ui-summaries.json'), JSON.stringify({ items: { [id]: { goal: 'Refresh the login token before it ends', done: 'Wrote the refresh and its commit', now: 'Waits for you to say go on', asks: ['Say whether to add a test'], threads: [{ title: 'Token refresh', status: 'in_progress', next: 'add a test', requests: ['Fix the login token refresh'] }], explain: 'x', at: Date.now(), key: 'k', state: 'yourturn' } } }))
  const kids = [fakeSession(id, work, { name: 'web-shop', title: 'Fix the login token refresh', last: 'The refresh is committed. Shall I add a test?' }), fakeSession(other, onMain, { name: 'docs-site', title: 'Update the docs', last: 'Done.' })]
  const { server, url } = await ui.startUi({ port: 0, open: false, log: false })
  const post = async (p, b = {}) => { const r = await fetch(url + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() } }
  const check = async (ids, more = {}) => (await post('api/move/check', { ids, ...more })).body
  const boardOf = async () => (await (await fetch(url + 'api/board')).json())
  try {
    // Nothing connected: the checks say what is missing, and Move refuses.
    let c = await check([id])
    assert.deepEqual(c.hub, { connected: false })
    const one = c.sessions[0]
    assert.equal(one.ready, false)
    assert.deepEqual(failing(one), ['hub', 'linear', 'pushed', 'origin'])
    assert.equal(one.ask, 'Commit your work on branch fix-token and push it to origin, then say so.')
    assert.equal(one.canType, false, 'no tab: the page says to ask it by hand')
    assert.match((await post('api/move', { items: [{ id, ...one.ticket }] })).body.error, /Connect your hub in Settings first/)
    // Connected; the branch pushed by hand (the board never pushes).
    await post('api/hub/connect', { url: hub.url, token: HUB_TOKEN })
    await post('api/linear/connect', { key: LINEAR_KEY })
    git(work, 'push', '-q', '-u', 'origin', 'fix-token')
    c = await check([id, other])
    const [a, b] = c.sessions
    assert.equal(a.ready, true, JSON.stringify(a.checks))
    assert.equal(a.repo, 'acme/web-shop')
    assert.equal(a.branch, 'fix-token')
    assert.equal(a.ticket.title, 'Continue: Fix the login token refresh')
    assert.match(a.ticket.description, /## The goal\n\nRefresh the login token before it ends/)
    assert.match(a.ticket.description, /## Open requests\n\nThe session waited for these from me:\n- Say whether to add a test/)
    assert.match(a.ticket.description, /## The end of its last message\n\nThe refresh is committed\. Shall I add a test\?/)
    assert.ok(!a.ticket.description.includes(work), 'no folder of this computer in the ticket')
    assert.equal(a.ticket.description.split('\n').at(-1), `aretuza-move: ${id}`)
    // The other works on main: not ready until the person ticks it.
    assert.deepEqual(failing(b), ['branch'])
    assert.equal(b.onDefault, true)
    assert.equal((await check([other], { allowDefault: [other] })).sessions[0].ready, true)
    // Every session that runs here, for the dialog of several.
    assert.deepEqual((await check()).sessions.map((x) => x.id).sort(), [id, other].sort())

    // The page sends back the ticket it showed. A changed marker, or a text with what looks like a key, is refused
    // and nothing goes to Linear.
    const creates = () => lin.calls.filter((x) => /issueCreate/.test(x.query)).length
    let r = (await post('api/move', { items: [{ id, title: a.ticket.title, description: a.ticket.description.replace(id, other) }] })).body
    assert.match(r.refused[0].why, /does not end with the line that names this session/)
    r = (await post('api/move', { items: [{ id, title: a.ticket.title, description: `token ghp_${'a'.repeat(36)}\n\n${a.ticket.description}` }] })).body
    assert.match(r.refused[0].why, /looks like a secret/)
    // From main without the tick: refused on the server too.
    r = (await post('api/move', { items: [{ id: other, ...b.ticket }] })).body
    assert.match(r.refused[0].why, /It is on main, the default branch/)
    assert.equal(creates(), 0)

    // The move: one ticket, exactly as shown, assigned to the person in Todo, kept in ui-moves.json.
    r = (await post('api/move', { items: [{ id, title: a.ticket.title, description: a.ticket.description }] })).body
    assert.deepEqual(r.refused, [])
    assert.equal(r.moved[0].issue.identifier, 'ENG-42')
    const made = lin.calls.find((x) => /issueCreate/.test(x.query))
    assert.deepEqual({ ...made.variables.input, description: '…' }, { teamId: 't-1', title: a.ticket.title, description: '…', assigneeId: 'u-1', stateId: 's-todo' })
    assert.equal(made.variables.input.description, a.ticket.description)
    const kept = JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'ui-moves.json'), 'utf8'))[id]
    assert.deepEqual({ identifier: kept.identifier, url: kept.url, repo: kept.repo, branch: kept.branch }, { identifier: 'ENG-42', url: 'https://linear.app/example/issue/ENG-42', repo: 'acme/web-shop', branch: 'fix-token' })
    assert.equal(typeof kept.at, 'number')
    // Never twice: the second move shows the first ticket, and Linear is not asked again.
    r = (await post('api/move', { items: [{ id, title: a.ticket.title, description: a.ticket.description }] })).body
    assert.match(r.refused[0].why, /moved already, as ENG-42/)
    assert.equal(creates(), 1)
    c = await check([id])
    assert.deepEqual(c.sessions[0].checks.map((x) => x.text), ['Moved to your hub already, as ENG-42.'])
    assert.equal(c.sessions[0].ticket, null)
    assert.equal(c.sessions[0].moved.identifier, 'ENG-42')
    // The board carries the move on the session.
    let s = (await boardOf()).sessions.find((x) => x.id === id)
    assert.deepEqual(s.moved, { identifier: 'ENG-42', url: 'https://linear.app/example/issue/ENG-42', title: a.ticket.title, repo: 'acme/web-shop', branch: 'fix-token', at: kept.at, pickedUp: null })

    // The hub's coder takes the ticket: its conversation holds the marker. The board says so, and closes nothing.
    hub.sessions = [{ id: 'hq-1', role: 'coder', agent: 'sam_coder', state: 'running', createdAt: Date.now(), changedAt: Date.now(), work: 'wf-abc12', hostSession: 'sam_coder_1a2b' }]
    hub.transcripts.sam_coder_1a2b = `{"type":"user","message":{"content":"ENG-42: Continue: Fix the login token refresh ... aretuza-move: ${id}"}}`
    const { resetHubView, hubSessionsRead } = await import('../src/hub.mjs')
    resetHubView()
    forgetLooks()
    for (let i = 0; i < 100 && !hubSessionsRead().length; i++) { await boardOf(); await new Promise((ok) => setTimeout(ok, 20)) }
    for (let i = 0; i < 100 && !s.moved.pickedUp; i++) { await ui.pickupPass(); s = (await boardOf()).sessions.find((x) => x.id === id); if (!s.moved.pickedUp) await new Promise((ok) => setTimeout(ok, 30)) }
    assert.equal(s.moved.pickedUp.how, 'conversation')
    assert.equal(s.moved.pickedUp.hubUrl, `${hub.url}/sessions/hq-1`)
    assert.ok(hub.seen.some((u) => u.startsWith('/api/app/my/sessions/sam_coder_1a2b/chat/transcript?max=')), 'read by its id on the hub\'s host')
    assert.ok(hub.seen.every((u) => !/wake/.test(u)), 'never wakes a session')
    assert.equal(s.state, 'asks', 'it still waits on this computer')
    process.kill(kids[0].pid, 0) // still runs: the board never closes it by itself
  } finally {
    server.close(); hub.server.close(); lin.server.close()
    for (const k of kids) k.kill()
    delete process.env.ARETUZA_LINEAR_API
  }
})

// ---- the page
const page = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')
test('the dialog: each session\'s checks, Ask it to commit and push through the confirm, the default branch tick, and the ticket shown before it goes', async () => {
  const { moveRowHtml, moveDialogHtml, movedBlock, movedWords, canMove } = await import('../src/ui/move.js')
  const base = { id: 's1', name: 'web-shop', title: 'Fix the login', repo: 'acme/web-shop', branch: 'fix', defaultBranch: 'main', notes: [], moved: null }
  const notReady = { ...base, ready: false, checks: [{ key: 'hub', ok: true, text: 'Your hub is connected.' }, { key: 'committed', ok: false, text: '2 files have changes that are not committed.' }], ask: 'Commit your work on branch fix and push it to origin, then say so.', canType: true, ticket: { title: 'Continue: Fix <b>', description: 'text <script>\n\naretuza-move: s1' } }
  let html = moveRowHtml(notReady, { one: true })
  assert.match(html, /<li class="no"><span class="sr">Not yet: <\/span>2 files have changes that are not committed\.<\/li><li class="ok">/, 'the failing checks first, then the ones that pass')
  assert.match(html, /<button type="button" data-move-ask="s1">Ask it to commit and push<\/button>/)
  assert.match(html, /<q>Commit your work on branch fix and push it to origin, then say so\.<\/q>/)
  assert.match(html, /Continue: Fix &lt;b&gt;/)
  assert.match(html, /text &lt;script&gt;/)
  assert.equal(html.toLowerCase().indexOf('<script'), -1, 'what a session wrote is text, never markup')
  // No tab to type into: the person asks it by hand.
  html = moveRowHtml({ ...notReady, canType: false }, { one: true })
  assert.doesNotMatch(html, /data-move-ask/)
  assert.match(html, /The board cannot type into this session\. Ask it yourself, in its own window/)
  // Several: a ready session is picked, one that is not cannot be; the default branch has its tick.
  html = moveRowHtml({ ...base, ready: true, checks: [], ask: null, ticket: { title: 't', description: 'd' } }, { picked: true })
  assert.match(html, /<input type="checkbox" data-move-pick="s1" checked >/)
  assert.match(html, /Its work is on GitHub, on fix\./)
  html = moveRowHtml({ ...notReady, branch: 'main', onDefault: true }, {})
  assert.match(html, /data-move-pick="s1"  disabled/)
  assert.match(html, /<input type="checkbox" data-move-allow="s1" > Move from main: I mean it\./)
  const d = moveDialogHtml({ one: null, data: { hub: { connected: true }, linear: { connected: false }, sessions: [{ ...base, ready: true, checks: [], ask: null, ticket: { title: 't', description: 'd' } }] }, picked: new Set(['s1']), allow: new Set(), busy: false, loading: false, error: null, result: null })
  assert.match(d, /Move sessions to your hub/)
  assert.match(d, /<button type="button" class="primary" data-move-go >Move 1 session<\/button>/)
  assert.match(d, /Connect Linear first, with your own key, and pick a team: <a href="\/settings#linear">Settings, Linear<\/a>/)
  assert.match(d, /What moves: the work, as its branch on GitHub, and a ticket in Linear that hands it over/)
  assert.match(d, /What stays: the conversation, and anything not pushed/)
  // A moved session: its card, its details, and Close once the hub picked it up.
  const moved = { id: 's1', moved: { identifier: 'ENG-42', url: 'https://linear.app/example/issue/ENG-42', branch: 'fix', at: Date.now() - 60e3, pickedUp: null } }
  assert.equal(movedWords(moved), 'Moved to your hub as ENG-42')
  assert.match(movedBlock(moved), /<b>Moved to your hub as <a href="https:\/\/linear\.app\/example\/issue\/ENG-42" target="_blank" rel="noopener noreferrer">ENG-42<\/a><\/b>/)
  const picked = { ...moved, moved: { ...moved.moved, pickedUp: { at: Date.now(), hubUrl: 'https://hub.example.com/sessions/hq-1' } } }
  assert.equal(movedWords(picked), 'Picked up on the hub as ENG-42')
  assert.match(movedBlock(picked, { canClose: true }), /<button type="button" data-act="end" data-id="s1">Close this session<\/button>/)
  assert.match(movedBlock(picked, { canClose: true }), /<a href="https:\/\/hub\.example\.com\/sessions\/hq-1"[^>]*>Open on the hub<\/a>/)
  assert.doesNotMatch(movedBlock(picked, { canClose: false }), /data-act="end"/)
  assert.match(movedBlock(picked, { canClose: false }), /the board never closes it by itself/)
  assert.equal(canMove({ id: 'x', pid: 1, state: 'yourturn' }), true)
  assert.equal(canMove({ id: 'x', pid: 1, state: 'yourturn', moved: {} }), false)
  assert.equal(canMove({ id: 'x', pid: 1, state: 'ended' }), false)
  assert.equal(canMove({ id: 'hub:x', hub: true, state: 'working' }), false)

  // Where it is wired: the session's More menu, the Settings menu and the Hub card, only with a hub; the confirms.
  const app = page('app.js')
  assert.match(app, /ui\.board\?\.hub\?\.connected && canMove\(s\) && `<button type="button" data-act="move"[^`]*>Move to hub<\/button>`/)
  assert.match(app, /if \(a === 'move'\) openMove\(\{ id \}\)/)
  assert.match(app, /\$\('#move-open'\)\.hidden = !hub\?\.connected/)
  assert.match(app, /initMove\(\{ toast, refresh: \(\) => refresh\(\), confirmSend \}\)/)
  assert.match(app, /if \(h === 'move'\) \{ history\.replaceState\(null, '', location\.pathname\); openMove\(\); return true \}/)
  assert.match(app, /line: s\.moved \? movedWords\(s\)/)
  assert.match(app, /\$\{movedBlock\(s, \{ canClose: closable\(s\) \}\)\}/)
  const index = page('index.html')
  assert.match(index, /<button type="button" class="set-row" id="move-open" hidden [^>]*><span>Move sessions to your hub<\/span>/)
  assert.match(index, /<dialog id="move" class="sheet move-sheet" aria-labelledby="move-title"><div class="sheet-in" id="move-in"><\/div><\/dialog>/)
  assert.match(index, /<link rel="stylesheet" href="\/move\.css">/)
  assert.match(page('settings.js'), /<a class="button-link" href="\/#move">Move sessions to your hub<\/a>/)
  const js = page('move.js')
  assert.match(js, /const sent = await M\.hooks\.confirmSend\?\.\(id, item\.ask\)/, 'asking to commit and push types only through the page\'s confirm')
  assert.match(js, /texts: \[\{ label: 'The ticket\\'s title', text: items\[0\]\.ticket\.title \}, \{ label: 'The ticket\\'s text', text: items\[0\]\.ticket\.description \}\]/, 'one move shows the exact title and text')
  assert.match(js, /textLabel: 'The tickets\\' titles'/, 'several show the titles')
  assert.doesNotMatch(js, /git (commit|push)|\/api\/close|\/api\/nudge/, 'the dialog itself never commits, pushes, closes or types')
  const confirm = page('confirm.js')
  assert.match(confirm, /blocks\.map\(\(b\) => `<p class="confirm-label">\$\{esc\(b\.label\)\}<\/p><pre class="confirm-text" tabindex="0">\$\{esc\(b\.text\)\}<\/pre>`\)/)
  for (const f of ['move.js', 'move.css']) assert.doesNotMatch(page(f), /[\u2013\u2014]/, `${f} has no em or en dash`)
  assert.doesNotMatch(readFileSync(new URL('../src/move.mjs', import.meta.url), 'utf8'), /[\u2013\u2014]/)
  assert.ok(existsSync(new URL('../src/ui/move.css', import.meta.url)))
})
