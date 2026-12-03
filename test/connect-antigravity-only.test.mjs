// "aretuza connect" on a computer that has the Antigravity CLI and where Claude Code has never run: no
// folder ~/.claude. The command makes the folder for Claude Code's settings, and sets up the CLI: its
// status line, and its hooks next to the entries that the hooks file held before. The benchmark's
// Gemini stages run Aretuza.Code this way in a container (bench/harbor/antigravity_setup_agent.py).
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const WIDAL = fileURLToPath(new URL('../cli/aretuza.mjs', import.meta.url))

test('aretuza connect sets up the Antigravity CLI where Claude Code has never run, and keeps the entries of its hooks file', () => {
  const home = mkdtempSync(join(tmpdir(), 'aretuza-connect-agy-only-'))
  mkdirSync(join(home, '.gemini', 'antigravity-cli'), { recursive: true })
  mkdirSync(join(home, '.gemini', 'config'), { recursive: true })
  const before = { 'web-off': { SessionStart: [{ type: 'command', command: 'echo HOOKS_LOADED', timeout: 10 }] } }
  writeFileSync(join(home, '.gemini', 'config', 'hooks.json'), JSON.stringify(before, null, 2))
  assert.ok(!existsSync(join(home, '.claude')))

  // Only the PATH and the made-up home folder: no variable of the person's own folders reaches the command.
  const r = spawnSync(process.execPath, [WIDAL, 'connect'], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home } })
  assert.equal(r.status, 0, r.stderr || r.stdout)
  assert.match(r.stdout, /Antigravity CLI: set its status line command/)
  assert.match(r.stdout, /Antigravity CLI: added the gate before a push, the cap on shell output and the cap on file reads to its hooks\./)

  const own = join(home, '.aretuza', 'bin', 'aretuza')
  const hooks = JSON.parse(readFileSync(join(home, '.gemini', 'config', 'hooks.json'), 'utf8'))
  assert.deepEqual(hooks['web-off'], before['web-off'], 'the entry that was there stays as it was')
  assert.equal(hooks['widal-push-gate'].PreToolUse[0].hooks[0].command, `${own} hook antigravity-push-gate`)
  assert.equal(hooks['widal-output-cap'].PreToolUse[0].hooks[0].command, `${own} hook antigravity-output-cap`)
  assert.equal(hooks['widal-read-cap'].PreToolUse[0].hooks[0].command, `${own} hook antigravity-read-cap`)
  const settings = JSON.parse(readFileSync(join(home, '.gemini', 'antigravity-cli', 'settings.json'), 'utf8'))
  assert.equal(settings.statusLine.command, `${own} antigravity-statusline`)
  // Claude Code's settings got their folder, so the steps for Claude Code ran too.
  assert.ok(existsSync(join(home, '.claude', 'settings.json')))
})
