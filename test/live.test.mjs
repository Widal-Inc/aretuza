// Tests for `aretuza live`: it prints one line per model call of a running Claude Code session as the calls happen,
// and only the calls that come after it started. A made-up session's log in a made-up home folder is written to while
// the command runs. Run: node --test test/live.test.mjs
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const BIN = fileURLToPath(new URL('../cli/aretuza.mjs', import.meta.url))
const usage = (input, output) => ({ input_tokens: input, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: output, cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 0 } })
const call = (id, input) => JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), cwd: '/work/app', sessionId: 's-live', message: { id, model: 'claude-opus-5-5', role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage: usage(input, 1000) } }) + '\n'

test('aretuza live prints the calls that come after it started, one line each, and not the ones before', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aretuza-code-live-test-'))
  const home = join(dir, 'home')
  const claude = join(home, '.claude')
  const log = join(claude, 'projects', '-work-app', 's-live.jsonl')
  mkdirSync(join(claude, 'projects', '-work-app'), { recursive: true })
  writeFileSync(log, call('before-1', 100000))
  const env = { PATH: process.env.PATH, HOME: home, USERPROFILE: home, ARETUZA_HOME: join(dir, 'aretuza'), CLAUDE_CONFIG_DIR: claude, CODEX_HOME: join(dir, 'codex'), ARETUZA_COWORK_DIR: join(dir, 'cowork'), NO_COLOR: '1' }
  const child = spawn(process.execPath, [BIN, 'live'], { env, stdio: ['ignore', 'pipe', 'pipe'] })
  let out = ''
  child.stdout.on('data', (d) => { out += d })
  const until = async (re, ms = 15000) => { const end = Date.now() + ms; while (!re.test(out) && Date.now() < end) await new Promise((r) => setTimeout(r, 100)); return re.test(out) }
  try {
    assert.ok(await until(/Waiting for model calls/), out)
    // Let it read the session once (it reads every second), then two calls come; the second closes the first, and
    // time settles both.
    await new Promise((r) => setTimeout(r, 2500))
    appendFileSync(log, call('after-1', 250000))
    appendFileSync(log, call('after-2', 400000))
    assert.ok(await until(/\b400k\b/), `the new calls are printed:\n${out}`)
    // Long enough for a second print of the same call, which must not come.
    await new Promise((r) => setTimeout(r, 2500))
    assert.match(out, /\b250k\b/)
    assert.equal(out.split('\n').filter((l) => /opus-5-5/.test(l)).length, 2, `one line per new call:\n${out}`)
    assert.doesNotMatch(out, /\b100k\b/, 'a call from before it started is not printed')
    assert.match(out, /opus-5-5/)
  } finally {
    child.kill()
    rmSync(dir, { recursive: true, force: true })
  }
})
