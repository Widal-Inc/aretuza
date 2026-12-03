// Tests for the removal of the experimental board v2 (December 2026): /v2 and its files are gone, and so is POST
// /api/action, which ticked items with nothing in the decision log. The main board answers with /api/decision. An
// item ticked before (in ui-actions.json) stays handled. With made-up home folders and a made-up session.
// Run: node --test test/board-no-v2.test.mjs
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'aretuza-code-no-v2-test-'))
process.env.HOME = join(dir, 'home-folder')
process.env.ARETUZA_HOME = join(dir, 'home')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.ARETUZA_UI_SUMMARIES_PER_HOUR = '0'
process.env.ARETUZA_UI_CI = '0'
process.env.ARETUZA_UI_COURSES = '0'
process.env.ARETUZA_BOARD_ADDRESS = 'http://127.0.0.1:9'
process.env.ARETUZA_AGENT_PATH = join(dir, 'no-agents')
assert.ok(!process.env.ARETUZA_HOME.startsWith(join(homedir(), '.aretuza')) && !process.env.ARETUZA_HOME.startsWith(join(homedir(), '.widal')), 'never the real tool folder')

const src = (f) => readFileSync(new URL(`../src/${f}`, import.meta.url), 'utf8')

test('the files of board v2 are gone, and the server has no /v2 page and no /api/action', () => {
  assert.equal(existsSync(new URL('../src/ui/v2', import.meta.url)), false)
  const server = src('ui.mjs')
  assert.doesNotMatch(server, /markAction|'\/api\/action'|v2\/index\.html|url\.pathname === '\/v2'/)
  for (const f of ['ui/index.html', 'ui/library.html', 'ui/prs.html', 'ui/settings.html', 'ui/app.js', 'ui/settings.js', 'ui/library-page.js']) assert.doesNotMatch(src(f), /\/v2\b|Board v2/, f)
  for (const f of ['../README.md', '../AGENTS.md']) assert.doesNotMatch(src(f), /\/v2\b|board v2|Board v2/i, f)
})

test('/v2 answers 404, POST /api/action answers 404, and no path reads outside the page folder', async () => {
  const { request } = await import('node:http')
  const { startUi } = await import('../src/ui.mjs')
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const port = new URL(url).port
    // fetch tidies a path before it sends it, so these requests send each path as it is written.
    const call = (path, method = 'GET', body = null) => new Promise((ok, bad) => {
      const r = request({ host: '127.0.0.1', port, path, method, headers: { host: `127.0.0.1:${port}`, origin: `http://127.0.0.1:${port}`, 'content-type': 'application/json' } }, (res) => {
        let text = ''
        res.on('data', (c) => (text += c))
        res.on('end', () => ok({ status: res.statusCode, text }))
      })
      r.on('error', bad)
      r.end(body)
    })
    for (const path of ['/v2', '/v2/', '/v2/v2.js', '/v2/logic.js', '/v2/v2.css']) assert.equal((await call(path)).status, 404, path)
    const tick = await call('/api/action', 'POST', JSON.stringify({ id: '11111111-2222-4333-8444-555555555555', key: 'abcdef012345', done: true }))
    assert.equal(tick.status, 404, 'nothing ticks an item any more')
    assert.equal(existsSync(join(process.env.ARETUZA_HOME, 'ui-actions.json')), false, 'and nothing was written')
    for (const path of ['/../package.json', '/%2e%2e/package.json', '/..%2fpackage.json', '/....//....//package.json', '/../src/ui.mjs', '/%2e%2e/%2e%2e/src/ui.mjs', '/v2/../../package.json']) {
      const r = await call(path)
      assert.equal(r.status, 404, path)
      assert.doesNotMatch(r.text, /"name": "@widal|createServer/, path)
    }
    assert.equal((await call('/')).status, 200, 'the board itself is there')
  } finally { server.close() }
})

test('an item ticked before, in ui-actions.json, stays handled on the board', async () => {
  const { spawn } = await import('node:child_process')
  const { createHash } = await import('node:crypto')
  const { board, projectDir } = await import('../src/ui.mjs')
  const id = '77777777-2222-4333-8444-555555555555'
  const cwd = join(dir, 'ticked-project')
  mkdirSync(projectDir(cwd), { recursive: true })
  mkdirSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions'), { recursive: true })
  mkdirSync(process.env.ARETUZA_HOME, { recursive: true })
  const child = spawn('sleep', ['120'], { detached: true, stdio: 'ignore' })
  try {
    writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${child.pid}.json`), JSON.stringify({ pid: child.pid, sessionId: id, cwd, name: 'ticked-test', status: 'idle', statusUpdatedAt: Date.now() - 60e3, kind: 'interactive' }))
    writeFileSync(join(projectDir(cwd), `${id}.jsonl`), JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'Waiting on you: give the signing key, and confirm Saturday at 06:00.' }] } }) + '\n')
    const keyOf = (t) => createHash('sha1').update(t.toLowerCase().replace(/\W+/g, ' ').trim()).digest('hex').slice(0, 12)
    // A tick from board v2 had this form: { done: true, at }, with no action.
    writeFileSync(join(process.env.ARETUZA_HOME, 'ui-actions.json'), JSON.stringify({ [id]: { [keyOf('give the signing key')]: { done: true, at: Date.now() - 864e5 } } }))
    const s = (await board()).sessions.find((x) => x.id === id)
    assert.deepEqual(s.actions.map((a) => [a.text, a.done]), [['give the signing key', true], ['confirm Saturday at 06:00', false]])
  } finally { child.kill() }
})
