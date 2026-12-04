// Tests for the sessions board on Windows: it shows Claude Code sessions from their own files without the process
// list that `ps` gives on macOS and Linux, says plainly what it cannot do there yet, and refuses to start a session
// or type into one. The board's own server is started and asked for the board, as a browser asks. These tests run
// on macOS and Linux with Windows stood in for, and on Windows itself in the check "Windows" of the repository. Only
// made-up home folders, and the session's process is this test's own. Run: node --test test/windows.test.mjs
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'aretuza-code-windows-test-'))
process.env.HOME = join(dir, 'home-folder')
process.env.USERPROFILE = join(dir, 'home-folder')
process.env.ARETUZA_HOME = join(dir, 'home')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.ARETUZA_AGENT_PATH = join(dir, 'agents')
process.env.ARETUZA_UI_SUMMARIES_PER_HOUR = '0'
process.env.ARETUZA_UI_CI = '0'
process.env.ARETUZA_UI_COURSES = '0'
process.env.ARETUZA_UI_HUB = '0'
process.env.ARETUZA_UI_PRS = '0'
process.env.ARETUZA_BOARD_ADDRESS = 'http://127.0.0.1:9'
process.env.ARETUZA_TMUX_PATH = join(dir, 'no-tmux')
process.env.ARETUZA_KEY_FILE_STORE = '1'
process.env.ARETUZA_HUB_FILE_STORE = '1'

const { WINDOWS_NOTE, board, launch, projectDir, startRefusal, startUi } = await import('../src/ui.mjs')

// A made-up Claude Code session whose process is this test's own, so it counts as running.
const id = '77777777-2222-4333-8444-555555555555'
const cwd = join(dir, 'shop')
mkdirSync(projectDir(cwd), { recursive: true })
mkdirSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions'), { recursive: true })
writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: id, cwd, name: 'invoice-export', status: 'idle', statusUpdatedAt: Date.now() - 60e3, kind: 'interactive' }))
writeFileSync(join(projectDir(cwd), `${id}.jsonl`), JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'The CSV export is done. Shall I open a pull request?' }] } }) + '\n')

// On Windows itself nothing is stood in for; elsewhere process.platform says win32 for the length of a test.
async function asWindows(fn) {
  if (process.platform === 'win32') return fn()
  const real = Object.getOwnPropertyDescriptor(process, 'platform')
  const path = process.env.PATH
  Object.defineProperty(process, 'platform', { value: 'win32', configurable: true })
  // No ps on this PATH: the board must not need it.
  process.env.PATH = join(dir, 'empty-path')
  try { return await fn() } finally { Object.defineProperty(process, 'platform', real); process.env.PATH = path }
}

test('on Windows the board shows a Claude Code session from its own files, with no terminal, and says what it cannot do yet', async () => {
  await asWindows(async () => {
    const b = await board()
    const s = b.sessions.find((x) => x.id === id)
    assert.ok(s, 'the session is on the board')
    assert.equal(s.name, 'invoice-export')
    assert.equal(s.terminal, null)
    assert.equal(b.note, WINDOWS_NOTE)
    assert.match(b.note, /not built for Windows yet/)
    assert.match(b.note, /WSL inside tmux/)
  })
})

test('on Windows the board does not start a session and says why', async () => {
  assert.equal(startRefusal('win32'), WINDOWS_NOTE)
  assert.equal(startRefusal('darwin'), null)
  await asWindows(async () => {
    await assert.rejects(launch({ cwd, program: 'claude' }), (e) => e.message === WINDOWS_NOTE)
  })
})

test("the board's own server answers on Windows: the page, the board with the session, and a refusal to type into it", async () => {
  await asWindows(async () => {
    const { server, url } = await startUi({ port: 0, open: false, log: false })
    try {
      const page = await fetch(url)
      assert.equal(page.status, 200)
      const b = await (await fetch(url + 'api/board')).json()
      assert.ok(b.sessions.some((x) => x.id === id), 'the session is on the board')
      assert.equal(b.note, WINDOWS_NOTE)
      const r = await fetch(url + 'api/nudge', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pid: process.pid, text: 'Yes, go ahead.' }) })
      assert.notEqual(r.status, 200)
      assert.match((await r.json()).error, /not built for Windows yet/)
    } finally {
      server.close()
    }
  })
})
