// Tests for tmux (src/tmux.mjs): how the board reads tmux's panes, shows a pane, types into it and starts a new
// session in a tmux window, and that a new tab on Linux goes to tmux. A stand-in tmux records what it is asked and
// answers with made-up panes. The last test uses the real tmux, when it is installed, on a tmux server of its own
// in a temporary folder: never the person's tmux, and never a terminal tab. Run: node --test
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'aretuza-code-tmux-test-'))
process.env.HOME = join(dir, 'home-folder')
process.env.ARETUZA_HOME = join(dir, 'home')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.ARETUZA_AGENT_PATH = join(dir, 'agents')
mkdirSync(join(dir, 'agents'), { recursive: true })
process.env.ARETUZA_UI_SUMMARIES_PER_HOUR = '0'
process.env.ARETUZA_UI_CI = '0'
process.env.ARETUZA_UI_COURSES = '0'
process.env.ARETUZA_BOARD_ADDRESS = 'http://127.0.0.1:9'

// The stand-in tmux: each call is one line of its arguments, separated by the unit separator.
const fake = join(dir, 'tmux')
const log = join(dir, 'tmux.log')
const sessions = join(dir, 'sessions.txt')
const panes = join(dir, 'panes.txt')
writeFileSync(fake, `#!/bin/sh
for a in "$@"; do printf '%s\\037' "$a"; done >> '${log}'
printf '\\n' >> '${log}'
case "$1" in
  list-sessions) if [ -f '${sessions}' ]; then cat '${sessions}'; else echo 'no server running' >&2; exit 1; fi ;;
  new-session) printf '%%7:::0:::0:::aretuza\\n' ;;
  new-window) printf '%%8:::2:::1:::work\\n' ;;
  list-panes) cat '${panes}' ;;
esac
`, { mode: 0o755 })
const calls = () => { try { return readFileSync(log, 'utf8').split('\n').filter(Boolean).map((l) => l.split('\x1f').slice(0, -1)) } catch { return [] } }
const fresh = () => { rmSync(log, { force: true }); rmSync(sessions, { force: true }) }
process.env.ARETUZA_TMUX_PATH = fake

const { TMUX_SESSION, attachCommand, parsePanes, tmuxPanes, tmuxProgram, tmuxRuns, tmuxShow, tmuxStart, tmuxType } = await import('../src/tmux.mjs')

test('the panes of tmux are read by their tty, with the session and window as the title', async () => {
  const map = parsePanes('/dev/pts/3:::%3:::2:::1:::work:::claude\n/dev/ttys012:::%11:::0:::0:::night jobs:::codex: a:::b\nnot a pane line\n')
  assert.deepEqual(map.get('pts/3'), { app: 'tmux', pane: '%3', session: 'work', window: 2, tab: 2, title: 'work:2 claude', attached: true })
  assert.equal(map.get('ttys012').attached, false)
  assert.equal(map.get('ttys012').title, 'night jobs:0 codex: a:::b', 'a window name may hold the separator')
  assert.equal(map.size, 2)
  writeFileSync(panes, '/dev/pts/5:::%5:::1:::1:::work:::bash\n')
  assert.equal((await tmuxPanes()).get('pts/5').pane, '%5')
  assert.deepEqual(calls().at(-1).slice(0, 2), ['list-panes', '-a'])
})

test('the tmux program is the one the setting names, else tmux on the PATH; a tmux server shows in the process list', () => {
  assert.equal(tmuxProgram(), fake)
  assert.equal(tmuxProgram({ ARETUZA_TMUX_PATH: join(dir, 'missing') }), null)
  assert.equal(tmuxProgram({ PATH: dir }), fake)
  assert.equal(tmuxProgram({ PATH: join(dir, 'home') }), null)
  const procs = (cmds) => new Map(cmds.map((command, i) => [i, { command }]))
  assert.ok(tmuxRuns(procs(['/usr/bin/tmux new -s work'])))
  assert.ok(tmuxRuns(procs(['tmux: server (/tmp/tmux-1000/default)'])))
  assert.ok(!tmuxRuns(procs(['claude --resume x', 'vim tmux.conf', '/bin/zsh'])))
})

test('showing a pane selects its window and the pane, and says how to see it when nobody has the session open', async () => {
  fresh()
  const r = await tmuxShow({ pane: '%3', session: 'work', title: 'work:2 claude', attached: false })
  assert.deepEqual(calls(), [['select-window', '-t', '%3'], ['select-pane', '-t', '%3']])
  assert.equal(r.app, 'tmux')
  assert.equal(r.note, 'Nobody has its tmux session open: run tmux attach -t work to see it.')
  assert.equal((await tmuxShow({ pane: '%3', session: 'work', title: 'x', attached: true })).note, null)
  assert.equal(attachCommand("it's mine"), `tmux attach -t 'it'\\''s mine'`)
})

test('a message is typed as it is, even when it starts with a dash, and only into a pane id', async () => {
  fresh()
  await tmuxType('%3', '-n is the flag; yes, go on')
  assert.deepEqual(calls(), [['send-keys', '-t', '%3', '-l', '--', '-n is the flag; yes, go on']])
  await assert.rejects(tmuxType('work:2', 'hi'), /not a tmux pane/)
})

test('a new session starts in a new window of the tmux session used last, or in a new session named aretuza', async () => {
  fresh()
  const first = await tmuxStart({ cwd: '/srv/shop', command: "cd '/srv/shop' && claude --model haiku" })
  assert.deepEqual(calls(), [
    ['list-sessions', '-F', '#{session_name}'],
    ['new-session', '-d', '-s', TMUX_SESSION, '-P', '-F', '#{pane_id}:::#{window_index}:::#{session_attached}:::#{session_name}', '-c', '/srv/shop'],
    ['send-keys', '-t', '%7', '-l', '--', "cd '/srv/shop' && claude --model haiku"],
    ['send-keys', '-t', '%7', 'Enter'],
  ])
  assert.deepEqual(first, { app: 'tmux', pane: '%7', session: 'aretuza', window: 0, note: 'Nobody has its tmux session open: run tmux attach -t aretuza to see it.' })
  fresh()
  writeFileSync(sessions, 'work\n')
  const next = await tmuxStart({ cwd: '/srv/shop', command: 'claude' })
  assert.equal(calls()[1][0], 'new-window')
  assert.ok(!calls()[1].includes('-t'), 'the window goes into the session tmux picks: the one used last')
  assert.deepEqual(next, { app: 'tmux', pane: '%8', session: 'work', window: 2, note: null })
})

test('on Linux a new tab is a tmux window, and without tmux the board says to install it', async () => {
  const { launch, startRefusal } = await import('../src/ui.mjs')
  const real = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: 'linux', configurable: true })
  const proj = join(dir, 'project')
  mkdirSync(proj, { recursive: true })
  try {
    fresh()
    const r = await launch({ cwd: proj, program: 'claude', args: ['--model', 'haiku'] })
    assert.equal(r.app, 'tmux')
    assert.deepEqual(calls().find((c) => c[0] === 'send-keys' && c.includes('-l')).at(-1), `cd '${proj}' && claude --model haiku`)
    assert.equal(startRefusal('darwin'), null)
    process.env.ARETUZA_TMUX_PATH = join(dir, 'missing')
    assert.match(startRefusal(), /needs tmux on this computer/)
    await assert.rejects(launch({ cwd: proj, program: 'claude' }), /Install tmux/)
  } finally {
    Object.defineProperty(process, 'platform', real)
    process.env.ARETUZA_TMUX_PATH = fake
  }
})

// The real tmux, on a server of its own: TMUX_TMPDIR puts its socket in this test's folder, and TMUX is cleared
// so that a test run inside tmux does not reach the person's server.
let realTmux = null
try { realTmux = execFileSync('sh', ['-c', 'command -v tmux'], { encoding: 'utf8' }).trim() || null } catch {}
test('with the real tmux: a session starts at a shell, gets the typed text, and its pane is found by its tty', { skip: !realTmux && 'tmux is not installed' }, async () => {
  const keep = { TMUX: process.env.TMUX, TMUX_TMPDIR: process.env.TMUX_TMPDIR, SHELL: process.env.SHELL, ARETUZA_TMUX_PATH: process.env.ARETUZA_TMUX_PATH }
  const sock = mkdtempSync(join(tmpdir(), 'aretuza-tmux-'))
  delete process.env.TMUX
  process.env.TMUX_TMPDIR = sock
  process.env.SHELL = '/bin/sh'
  process.env.ARETUZA_TMUX_PATH = realTmux
  const tm = (...args) => execFileSync(realTmux, args, { encoding: 'utf8' })
  try {
    const r = await tmuxStart({ cwd: dir, command: 'cat' })
    assert.equal(r.session, TMUX_SESSION)
    assert.match(r.pane, /^%\d+$/)
    await new Promise((ok) => setTimeout(ok, 400))
    await tmuxType(r.pane, '-x hello from the board')
    const { tmuxEnter } = await import('../src/tmux.mjs')
    await tmuxEnter(r.pane)
    let screen = ''
    for (let i = 0; i < 20 && (screen.match(/-x hello from the board/g) || []).length < 2; i++) {
      await new Promise((ok) => setTimeout(ok, 100))
      screen = tm('capture-pane', '-p', '-t', r.pane)
    }
    assert.equal((screen.match(/-x hello from the board/g) || []).length, 2, `the text was typed once and cat printed it once:\n${screen}`)
    const tty = tm('display-message', '-p', '-t', r.pane, '#{pane_tty}').trim().replace('/dev/', '')
    assert.equal((await tmuxPanes()).get(tty)?.pane, r.pane)
  } finally {
    try { tm('kill-server') } catch {}
    for (const [k, v] of Object.entries(keep)) if (v === undefined) delete process.env[k]; else process.env[k] = v
    rmSync(sock, { recursive: true, force: true })
  }
})
