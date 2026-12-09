// Browser tests of the board's main flows (HER-731): a real Chrome, headless, driven by Playwright, clicks through
// the board's own pages as a person does, and each test fails when its button or its result breaks. The board runs
// in this process (startUi on a free port) with made-up folders only. Stand-ins answer for everything outside:
// a `claude` program first on the PATH (signed in; it answers the Ask bar, the summaries and the Library's grading),
// a hub and Linear's API on free ports of this computer, and a tmux server of the test's own for Allow once.
// No agent starts (dry launch), no real service is called, and the person's own board, folders and tabs are never
// touched. Needs Google Chrome (or ARETUZA_TEST_CHROME naming a Chrome or Chromium) and `npm ci` for Playwright.
// Run: node --test test/browser.test.mjs
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aretuza-code-browser-test-')))
// Every process, server and browser the file starts is stopped at the end, and its folder removed, also when a later
// step of the setup throws.
const cleanups = []
after(async () => {
  for (const stop of cleanups.reverse()) { try { await stop() } catch {} }
  rmSync(dir, { recursive: true, force: true })
})
const bin = join(dir, 'bin')
mkdirSync(bin, { recursive: true })
writeFileSync(join(dir, 'gitconfig'), '[user]\n\temail = t@example.com\n\tname = T\n')
Object.assign(process.env, {
  GIT_CONFIG_GLOBAL: join(dir, 'gitconfig'),
  GIT_CONFIG_NOSYSTEM: '1',
  HOME: join(dir, 'home-folder'),
  USERPROFILE: join(dir, 'home-folder'),
  ARETUZA_HOME: join(dir, 'aretuza'),
  CLAUDE_CONFIG_DIR: join(dir, 'claude'),
  CODEX_HOME: join(dir, 'codex'),
  ARETUZA_COWORK_DIR: join(dir, 'cowork'),
  ARETUZA_AGENT_PATH: bin,
  PATH: `${bin}:${process.env.PATH}`,
  ARETUZA_KEY_FILE_STORE: '1',
  ARETUZA_HUB_FILE_STORE: '1',
  ARETUZA_NO_BROWSER: '1',
  ARETUZA_UI_DRY_LAUNCH: '1',
  ARETUZA_UI_CI: '0',
  ARETUZA_UI_PRS: '0',
  ARETUZA_UI_COURSES: '0',
  // Summaries on, written by the stand-in claude.
  ARETUZA_UI_SUMMARIES_PER_HOUR: '30',
  ARETUZA_BOARD_ADDRESS: 'http://127.0.0.1:9',
  ARETUZA_TMUX_PATH: join(dir, 'no-tmux'),
  // No tab of Terminal or iTerm2 is read: the person's own tabs stay out of the test.
  ARETUZA_UI_TERMINALS: '0',
})
for (const name of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'GIT_DIR', 'GIT_WORK_TREE', 'TMUX', 'ARETUZA_HUB_TOKEN', 'WIDAL_HUB_TOKEN']) delete process.env[name]
mkdirSync(process.env.HOME, { recursive: true })
assert.ok(!process.env.ARETUZA_HOME.startsWith(join(homedir(), '.aretuza')), 'never the real tool folder')

// ---- The stand-in claude: signed in; `claude -p` answers by what its prompt asks. Each prompt is kept in a file.
const prompts = join(dir, 'prompts.log')
writeFileSync(join(bin, 'claude'), `#!/usr/bin/env node
const fs = require('node:fs')
const args = process.argv.slice(2)
if (args[0] === 'auth' && args[1] === 'status') { console.log(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', apiProvider: 'firstParty' })); process.exit(0) }
if (args[0] === '--version') { console.log('2.1.400 (Claude Code)'); process.exit(0) }
if (!args.includes('-p')) process.exit(1)
let prompt = args.at(-1) || ''
if (!prompt || prompt.startsWith('-')) prompt = ''
try { if (!process.stdin.isTTY) prompt += fs.readFileSync(0, 'utf8') } catch {}
fs.appendFileSync(${JSON.stringify(prompts)}, prompt.slice(0, 200).replace(/\\n/g, ' ') + '\\n')
const out = (result) => { console.log(JSON.stringify({ type: 'result', result: typeof result === 'string' ? result : JSON.stringify(result), total_cost_usd: 0.001 })); process.exit(0) }
if (prompt.includes('You grade one answer')) out({ score: 3, right: ['names the check that proves it'], missing: [], hint: '', next: 'Go on to the next lesson.' })
if (prompt.includes('You answer questions about the AI coding agent sessions')) out('The session **invoice-export** waits for you: it asks whether to open a pull request.')
if (prompt.includes('You write the status of one AI coding agent session')) out({ explain: 'It adds a CSV export to the invoices page.', goal: 'Export invoices as CSV', done: 'Wrote the export and its test', now: 'Waits for you to say if it may open a pull request', asks: ['Say whether it may open a pull request'], lesson: '', practice: null, threads: [] })
out('')
`, { mode: 0o755 })

/** A process of the test's own, with no terminal (a new session of its own), that a made-up session runs as. */
function holder() {
  const p = spawn('sleep', ['600'], { stdio: 'ignore', detached: true })
  cleanups.push(() => p.kill())
  return p.pid
}

// ---- A made-up Claude Code session whose process is a sleep of the test's own, so it counts as running.
const { projectDir } = await import('../src/ui.mjs')
const SESSION = '77777777-2222-4333-8444-555555555555'
const shop = join(dir, 'code', 'shop')
mkdirSync(shop, { recursive: true })
const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim()
git(shop, 'init', '-q', '-b', 'main')
git(shop, 'remote', 'add', 'origin', 'https://github.com/example/shop.git')
git(shop, 'commit', '-q', '--allow-empty', '-m', 'start')
mkdirSync(projectDir(shop), { recursive: true })
mkdirSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions'), { recursive: true })
const shopPid = holder()
writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${shopPid}.json`), JSON.stringify({ pid: shopPid, sessionId: SESSION, cwd: shop, name: 'invoice-export', status: 'idle', statusUpdatedAt: Date.now() - 60e3, kind: 'interactive' }))
const ts = (ago) => new Date(Date.now() - ago).toISOString()
writeFileSync(join(projectDir(shop), `${SESSION}.jsonl`), [
  { type: 'user', timestamp: ts(300e3), cwd: shop, sessionId: SESSION, message: { role: 'user', content: 'Add a CSV export to the invoices page.' } },
  { type: 'assistant', timestamp: ts(120e3), cwd: shop, sessionId: SESSION, message: { id: 'm1', model: 'claude-sonnet-5-5', role: 'assistant', content: [{ type: 'text', text: 'The CSV export is done. Shall I open a pull request?' }], usage: { input_tokens: 1000, output_tokens: 50, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
].map((l) => JSON.stringify(l)).join('\n') + '\n')

// ---- A second session, for Move to hub: its repository's GitHub address is rewritten by git to a bare repository
// in the test's folder, so its branch is "on GitHub" and nothing goes out. Its process is a sleep of the test's own.
const MOVE_SESSION = '99999999-2222-4333-8444-555555555555'
const api = join(dir, 'code', 'api')
const bare = join(dir, 'origins', 'api.git')
mkdirSync(api, { recursive: true })
mkdirSync(bare, { recursive: true })
execFileSync('git', ['init', '-q', '--bare', '-b', 'main', bare])
git(api, 'init', '-q', '-b', 'main')
git(api, 'config', `url.${bare}.insteadOf`, 'https://github.com/example/api.git')
git(api, 'remote', 'add', 'origin', 'https://github.com/example/api.git')
writeFileSync(join(api, 'README.md'), '# API\n')
git(api, 'add', '.')
git(api, 'commit', '-q', '-m', 'start')
git(api, 'push', '-q', '-u', 'origin', 'main')
git(api, 'switch', '-q', '-c', 'receipts')
writeFileSync(join(api, 'receipts.js'), 'export const receipt = () => "ok"\n')
git(api, 'add', '.')
git(api, 'commit', '-q', '-m', 'Add receipts')
git(api, 'push', '-q', '-u', 'origin', 'receipts')
const sleeper = { pid: holder() }
mkdirSync(projectDir(api), { recursive: true })
writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${sleeper.pid}.json`), JSON.stringify({ pid: sleeper.pid, sessionId: MOVE_SESSION, cwd: api, name: 'receipts', status: 'idle', statusUpdatedAt: Date.now() - 60e3, kind: 'interactive' }))
writeFileSync(join(projectDir(api), `${MOVE_SESSION}.jsonl`), [
  { type: 'user', timestamp: ts(300e3), cwd: api, sessionId: MOVE_SESSION, message: { role: 'user', content: 'Add receipts to the API.' } },
  { type: 'assistant', timestamp: ts(120e3), cwd: api, sessionId: MOVE_SESSION, message: { id: 'm2', model: 'claude-sonnet-5-5', role: 'assistant', content: [{ type: 'text', text: 'Receipts are done and pushed on the branch receipts.' }], usage: { input_tokens: 1000, output_tokens: 50, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } },
].map((l) => JSON.stringify(l)).join('\n') + '\n')

// ---- The stand-ins for a hub and for Linear's API.
const HUB_TOKEN = 'whub_' + 'b'.repeat(43)
const LINEAR_KEY = 'lin_api_' + 'k'.repeat(40)
const hubSessions = []
const listen = (server) => new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(`http://127.0.0.1:${server.address().port}`)))
const hubServer = createServer((req, res) => {
  if (req.headers.authorization !== `Bearer ${HUB_TOKEN}`) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end('{"error":"no"}') }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ sessions: hubSessions }))
})
const linearCalls = []
const linearServer = createServer((req, res) => {
  let raw = ''
  req.on('data', (c) => (raw += c))
  req.on('end', () => {
    const b = JSON.parse(raw || '{}')
    linearCalls.push({ query: b.query, variables: b.variables })
    const reply = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)) }
    if (req.headers.authorization !== LINEAR_KEY) return reply({ errors: [{ message: 'Authentication required', extensions: { code: 'AUTHENTICATION_ERROR' } }] }, 400)
    if (/viewer/.test(b.query) && !/issues/.test(b.query)) return reply({ data: { viewer: { id: 'u-1', name: 'Sam Tester', email: 'sam@example.com', teams: { nodes: [{ id: 't-1', key: 'ENG', name: 'Engineering' }] } } } })
    if (/states/.test(b.query)) return reply({ data: { team: { states: { nodes: [{ id: 's-back', name: 'Backlog', type: 'backlog', position: 0 }, { id: 's-todo', name: 'Todo', type: 'unstarted', position: 1 }, { id: 's-prog', name: 'In Progress', type: 'started', position: 2 }] } } } })
    if (/issueCreate/.test(b.query)) return reply({ data: { issueCreate: { success: true, issue: { id: 'i-1', identifier: 'ENG-42', url: 'https://linear.app/example/issue/ENG-42', title: b.variables.input.title } } } })
    if (/issueUpdate/.test(b.query)) return reply({ data: { issueUpdate: { success: true, issue: { id: b.variables.id, identifier: 'ENG-42', url: 'https://linear.app/example/issue/ENG-42' } } } })
    if (/issues/.test(b.query)) return reply({ data: { viewer: { assignedIssues: { nodes: [] } }, issues: { nodes: [] } } })
    reply({ errors: [{ message: 'unknown' }] }, 400)
  })
})
const HUB = await listen(hubServer)
cleanups.push(() => hubServer.close())
process.env.ARETUZA_LINEAR_API = `${await listen(linearServer)}/graphql`
cleanups.push(() => linearServer.close())

// ---- The board, and a headless Chrome.
const { startUi } = await import('../src/ui.mjs')
let chromium = null
try { ({ chromium } = await import('playwright-core')) } catch {}
const chrome = process.env.ARETUZA_TEST_CHROME || null
let browser = null
let why = !chromium ? 'browser test: Playwright is not installed, run npm ci' : null
if (!why) {
  try { browser = await chromium.launch(chrome ? { executablePath: chrome, headless: true } : { channel: 'chrome', headless: true }) } catch (e) { why = `browser test: no Chrome to start (${String(e.message).split('\n')[0]}); install Google Chrome or set ARETUZA_TEST_CHROME` }
}
cleanups.push(() => browser?.close())
const skip = why || false
const ui = await startUi({ port: 0, open: false, log: false })
cleanups.push(() => ui.server.close())
const errors = []

/** A new page of the board, with every error of the page and every failed request of the board kept in `errors`. */
async function open(path = '') {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } })
  page.on('pageerror', (e) => errors.push(`${path}: ${e.message}`))
  page.on('dialog', (d) => { errors.push(`${path}: a window of the browser asked: ${d.message()}`); d.dismiss() })
  // A request of the page to the board that fails is an error too, also when the test does not wait for it.
  page.on('response', (r) => { if (r.url().startsWith(ui.url) && r.status() >= 400) errors.push(`${path}: ${r.request().method()} ${new URL(r.url()).pathname} answered ${r.status()}`) })
  page.on('requestfailed', (r) => { if (r.url().startsWith(ui.url) && !/ERR_ABORTED/.test(r.failure()?.errorText || '')) errors.push(`${path}: ${r.method()} ${new URL(r.url()).pathname} failed: ${r.failure()?.errorText}`) })
  await page.goto(ui.url + path)
  return page
}
const noErrors = () => assert.deepEqual(errors.splice(0), [], 'no error in the page')

test('Settings: connect the hub and Linear in the page, and both say connected', { skip }, async () => {
  const page = await open('settings')
  const hub = page.locator('#hub')
  await hub.locator('#hub-url').fill(HUB)
  await hub.locator('#hub-token').fill(HUB_TOKEN)
  await hub.getByRole('button', { name: 'Connect the hub' }).click()
  await hub.getByText(/Connected/).first().waitFor()
  assert.ok(!(await page.content()).includes(HUB_TOKEN), 'the token is never shown')
  const linear = page.locator('#linear')
  await linear.locator('#linear-key').fill(LINEAR_KEY)
  await linear.getByRole('button', { name: 'Check and save' }).click()
  await linear.getByText(/Sam Tester|sam@example\.com/).first().waitFor()
  assert.ok(!(await page.content()).includes(LINEAR_KEY), 'the key is never shown')
  await page.close()
  noErrors()
})

/** Waits until the board's toast says this (it may already be fading out). */
const toastSays = (page, re) => page.waitForFunction((src) => new RegExp(src).test(document.querySelector('#toast')?.textContent || ''), re.source)

/** Opens Summon in the top bar and picks a class. */
async function summon(page, cls) {
  await page.locator('#summon-open').click()
  await page.locator(`#summon [data-summon-class="${cls}"]`).click()
  await page.locator('#summon [data-summon-form]').waitFor()
}

test('Summon on This Mac: pick the Coder, give the task and the project, check it, and start it (dry launch)', { skip }, async () => {
  const page = await open('')
  await summon(page, 'coder')
  const form = page.locator('#summon [data-summon-form]')
  if (await form.locator('input[name="where"][value="mac"]').count()) await form.locator('input[name="where"][value="mac"]').check()
  await form.locator('#sum-task').fill('Show the invoice date in the CSV export')
  const project = form.locator('#sum-project')
  const options = await project.locator('option').evaluateAll((os) => os.map((o) => o.value))
  if (options.includes(shop)) await project.selectOption(shop)
  else { await project.selectOption('__other'); await form.locator('#sum-dir').fill(shop) }
  await form.locator('input[name="place"][value="here"]').check()
  await form.getByRole('button', { name: 'Next: check it' }).click()
  const sheet = page.locator('#summon-in')
  await sheet.getByText(/Show the invoice date in the CSV export/).first().waitFor()
  const started = page.waitForResponse((r) => r.url().endsWith('/api/summon') && r.request().method() === 'POST')
  await sheet.getByRole('button', { name: 'Start the Coder' }).click()
  const answer = await (await started).json()
  assert.equal(answer.app, 'none (dry run)', JSON.stringify(answer))
  assert.match(answer.command, /claude .*--model sonnet/)
  await toastSays(page, /Started a Coder/)
  await page.waitForFunction(() => !document.querySelector('#summon').open)
  await page.close()
  noErrors()
})

test('Summon on the hub: the Coder on your hub makes a Linear ticket for it, and the dialog says where it stands', { skip }, async () => {
  const page = await open('')
  await summon(page, 'coder')
  const form = page.locator('#summon [data-summon-form]')
  await form.locator('input[name="where"][value="hub"]').check()
  await form.locator('#sum-task').fill('Show the invoice date in the CSV export')
  const project = form.locator('#sum-project')
  const options = await project.locator('option').evaluateAll((os) => os.map((o) => o.value))
  if (options.includes(shop)) await project.selectOption(shop)
  else { await project.selectOption('__other'); await form.locator('#sum-dir').fill(shop) }
  const before = linearCalls.length
  await form.getByRole('button', { name: 'Next: check the ticket' }).click()
  const sheet = page.locator('#summon-in')
  await sheet.getByRole('button', { name: 'Start on my hub' }).waitFor()
  await sheet.getByRole('button', { name: 'Start on my hub' }).click()
  await sheet.getByText(/ENG-42 is in Todo/).waitFor()
  await sheet.getByRole('link', { name: 'Open ENG-42 in Linear' }).waitFor()
  const made = linearCalls.slice(before).filter((c) => /issueCreate/.test(c.query))
  assert.equal(made.length, 1, 'one ticket')
  assert.match(JSON.stringify(made[0].variables), /Show the invoice date in the CSV export/)
  await page.close()
  noErrors()
})

test('Library: a lesson opens, an answer to its question is graded by Claude Code (the stand-in), and the grade shows', { skip }, async () => {
  const curriculum = JSON.parse(readFileSync(new URL('../src/library/curriculum.json', import.meta.url), 'utf8'))
  const lesson = curriculum.tracks.find((t) => t.id === 'basics').lessons[0]
  const page = await open(`library/${lesson.id}`)
  await page.getByRole('heading', { name: lesson.title }).first().waitFor()
  const form = page.locator(`form[data-answer-lesson="${lesson.id}"]`).first()
  await form.locator('textarea').fill('The agent runs a loop: the model asks for a tool, the harness runs it, and the result goes back.')
  const graded = page.waitForResponse((r) => r.url().endsWith('/api/library/answer'))
  await form.getByRole('button', { name: 'Check my answer' }).click()
  assert.equal((await graded).status(), 200)
  const grade = page.locator('.lib-grade').first()
  await grade.waitFor()
  assert.match(await grade.locator('.lib-dots').getAttribute('aria-label'), /Score 3 of 3/)
  assert.match(await grade.innerText(), /names the check that proves it/)
  assert.match(readFileSync(prompts, 'utf8'), /You grade one answer/, 'the grade came from claude -p')
  await page.close()
  noErrors()
})

test('The Ask bar: a question about the sessions gets Claude Code\'s answer (the stand-in), with a link to the session it names', { skip }, async () => {
  const page = await open('')
  await page.locator('#ask-input').fill('What waits for me?')
  const asked = page.waitForResponse((r) => r.url().endsWith('/api/ask'))
  await page.locator('#ask-input').press('Enter')
  assert.equal((await asked).status(), 200)
  const sheet = page.locator('#ask-sheet')
  await sheet.getByText(/waits for you: it asks whether to open a pull request/).waitFor()
  await sheet.locator(`.ask-chip[data-id="${SESSION}"]`).waitFor()
  await page.close()
  noErrors()
})

test('Summaries: Write it now asks Claude Code (the stand-in) for the session\'s summary, and the details show it', { skip }, async () => {
  const page = await open('')
  await page.locator(`[data-act="open"][data-id="${SESSION}"]`).first().click()
  const write = page.locator(`[data-act="summarize"][data-id="${SESSION}"]`).first()
  await write.waitFor()
  const done = page.waitForResponse((r) => r.url().endsWith('/api/summarize'))
  await write.click()
  assert.equal((await done).status(), 200)
  await page.getByText('It adds a CSV export to the invoices page.').first().waitFor()
  assert.ok(await page.locator('.sum-now', { hasText: 'Waits for you to say if it may open a pull request' }).count(), 'with what it needs, folded under it')
  await page.close()
  noErrors()
})

// The real tmux, on a server of its own: TMUX_TMPDIR puts its socket in this test's folder.
let realTmux = null
try { realTmux = execFileSync('sh', ['-c', 'command -v tmux'], { encoding: 'utf8' }).trim() || null } catch {}
test('Allow once: a session that waits for a permission shows the command, and Allow once (after the board\'s confirm) presses 1 in its tmux pane', { skip: skip || (!realTmux && 'tmux is not installed') }, async () => {
  const sock = mkdtempSync(join(tmpdir(), 'aretuza-tmux-'))
  const keep = { TMUX_TMPDIR: process.env.TMUX_TMPDIR, ARETUZA_TMUX_PATH: process.env.ARETUZA_TMUX_PATH }
  process.env.TMUX_TMPDIR = sock
  process.env.ARETUZA_TMUX_PATH = realTmux
  const tm = (...args) => execFileSync(realTmux, args, { encoding: 'utf8' })
  // A stand-in for Claude Code at its permission prompt: it keeps the first key it gets.
  const got = join(dir, 'pressed.txt')
  const waiter = join(dir, 'waiter.cjs')
  writeFileSync(waiter, `const fs = require('node:fs'); process.stdin.setRawMode?.(true); process.stdin.resume(); process.stdin.once('data', (d) => fs.writeFileSync(${JSON.stringify(got)}, String(d))); setInterval(() => {}, 1e5)\n`)
  try {
    tm('new-session', '-d', '-s', 'allow-test', '-x', '120', '-y', '30', `exec ${JSON.stringify(process.execPath)} ${JSON.stringify(waiter)}`)
    const pid = Number(tm('list-panes', '-t', 'allow-test', '-F', '#{pane_pid}').trim())
    assert.ok(pid > 0)
    const id = '88888888-2222-4333-8444-555555555555'
    const cwd = join(dir, 'code', 'perm-project')
    mkdirSync(projectDir(cwd), { recursive: true })
    writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${pid}.json`), JSON.stringify({ pid, sessionId: id, cwd, name: 'perm-test', status: 'waiting', waitingFor: 'permission prompt', statusUpdatedAt: Date.now() - 30e3, kind: 'interactive' }))
    writeFileSync(join(projectDir(cwd), `${id}.jsonl`), [
      { type: 'user', timestamp: ts(60e3), cwd, sessionId: id, message: { role: 'user', content: 'Run the tests' } },
      { type: 'assistant', timestamp: ts(30e3), cwd, sessionId: id, message: { id: 'm9', role: 'assistant', model: 'claude-sonnet-5-5', content: [{ type: 'tool_use', id: 'toolu_9', name: 'Bash', input: { command: 'npm test', description: 'Run the tests' } }] } },
    ].map((l) => JSON.stringify(l)).join('\n') + '\n')
    const page = await open('')
    await page.locator(`[data-act="open"][data-id="${id}"]`).first().click()
    const block = page.locator('.perm').first()
    await block.getByText('It waits for your OK to run a command').waitFor()
    assert.equal((await block.locator('.perm-cmd').innerText()).trim(), 'npm test')
    await block.getByRole('button', { name: 'Allow once' }).click()
    // The board's own confirm, never a window of the browser.
    const confirm = page.getByRole('alertdialog')
    await confirm.getByText('npm test').waitFor()
    const allowed = page.waitForResponse((r) => r.url().endsWith('/api/allow'))
    await confirm.getByRole('button', { name: 'Allow once' }).click()
    const answer = await allowed
    assert.equal(answer.status(), 200, await answer.text())
    for (let i = 0; i < 50 && !existsSync(got); i++) await new Promise((r) => setTimeout(r, 100))
    assert.equal(readFileSync(got, 'utf8'), '1', 'the key 1, "Yes", reached the session\'s pane, and nothing else')
    await toastSays(page, /Allowed once/)
    const logged = readFileSync(join(process.env.ARETUZA_HOME, 'decisions.jsonl'), 'utf8').trim().split('\n').map((x) => JSON.parse(x)).at(-1)
    assert.deepEqual([logged.kind, logged.action, logged.ask], ['permission', 'allow', 'Run: npm test'])
    await page.close()
    noErrors()
  } finally {
    try { tm('kill-server') } catch {}
    for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; else process.env[k] = v
    rmSync(sock, { recursive: true, force: true })
  }
})

test('Move to hub: the session\'s work is on GitHub, the checks pass, and Move makes the hand-off ticket in Linear after the board\'s confirm', { skip }, async () => {
  const page = await open('')
  await page.locator(`[data-act="open"][data-id="${MOVE_SESSION}"]`).first().click()
  await page.locator('details.more:visible > summary').first().click()
  await page.locator(`button[data-act="move"][data-id="${MOVE_SESSION}"]:visible`).first().click()
  const dlg = page.locator('#move')
  const go = dlg.locator('[data-move-go]')
  await page.waitForFunction(() => { const b = document.querySelector('#move [data-move-go]'); return b && !b.disabled }, null, { timeout: 15000 }).catch(async () => { throw new Error(`Move is not ready:\n${await dlg.innerText()}`) })
  const before = linearCalls.length
  await go.click()
  const confirm = page.getByRole('alertdialog')
  await confirm.waitFor()
  const moved = page.waitForResponse((r) => r.url().endsWith('/api/move'))
  await confirm.locator('[data-confirm="yes"]').click()
  const answer = await moved
  assert.equal(answer.status(), 200, await answer.text())
  await dlg.getByText(/ENG-42/).first().waitFor()
  const made = linearCalls.slice(before).filter((c) => /issueCreate/.test(c.query))
  assert.equal(made.length, 1, 'one hand-off ticket')
  assert.match(JSON.stringify(made[0].variables), /receipts/, 'the ticket names the branch')
  await page.close()
  noErrors()
})
