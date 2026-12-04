// tmux, the terminal program most people use on a server. The board finds the tmux pane that each agent session
// runs in by the process's terminal (its tty), the same way it finds a Terminal or iTerm2 tab on macOS. It can
// then show that pane, type a message into it, and start a new session in a new tmux window. This is how Write a
// message, Decide, Summon and Resume work on Linux, and on a Mac for sessions that run inside tmux.
//
// The board only types into a pane whose program in front is the agent (ui.mjs checks that first), and only
// after the person confirmed the exact text on the board.
import { execFile } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import { envSetting } from './paths.mjs'

const exec = promisify(execFile)
/** The tmux session the board makes for a new agent session when no tmux server runs yet. */
export const TMUX_SESSION = 'aretuza'
// The fields of tmux's answers are joined by ':::'. Not by a tab: tmux 3.3 writes a tab in its output as \011. A session's
// name never holds a ':' (tmux makes it a '_'), so only the window's name, the last field, can hold one.
const SEP = ':::'
const PANE_FIELDS = ['#{pane_tty}', '#{pane_id}', '#{window_index}', '#{session_attached}', '#{session_name}', '#{window_name}']
const NEW_FIELDS = ['#{pane_id}', '#{window_index}', '#{session_attached}', '#{session_name}']
const fields = (line, n) => { const f = String(line).split(SEP); return [...f.slice(0, n - 1), f.slice(n - 1).join(SEP)] }
const PANE_ID = /^%\d+$/

function isProgram(file) {
  try { accessSync(file, constants.X_OK); return true } catch { return false }
}
/** The tmux program: ARETUZA_TMUX_PATH when it is set (tests use a stand-in), else `tmux` on the PATH, else null. */
export function tmuxProgram(env = process.env) {
  const set = envSetting('TMUX_PATH', env)
  const key = `${set}\n${env.PATH}`
  if (found.key === key && Date.now() - found.at < 10_000) return found.program
  let program = null
  if (set) program = isProgram(set) ? set : null
  else for (const dir of String(env.PATH || '').split(delimiter)) if (dir && isProgram(join(dir, 'tmux'))) { program = join(dir, 'tmux'); break }
  found = { key, at: Date.now(), program }
  return program
}
// The board asks for every ended session whether it can resume it; the answer is kept for 10 seconds.
let found = { key: null, at: 0, program: null }
/** Whether a tmux server runs, from the process list: the server's command starts with `tmux`. */
export function tmuxRuns(procs) {
  for (const p of procs.values()) if (/^(\S*\/)?tmux(:|$)/.test(String(p.command).split(' ')[0])) return true
  return false
}

async function tmux(args, { program = tmuxProgram(), timeout = 4000 } = {}) {
  if (!program) throw new Error('tmux is not installed on this computer.')
  const { stdout } = await exec(program, args, { timeout })
  return stdout
}

/** Each pane of `tmux list-panes -a`, by its tty without /dev/: { app: 'tmux', pane, session, window, title, attached }. */
export function parsePanes(stdout) {
  const map = new Map()
  for (const line of String(stdout).split('\n')) {
    const [tty, pane, window, attached, session, name] = fields(line, PANE_FIELDS.length)
    if (!tty || !PANE_ID.test(pane || '')) continue
    map.set(tty.replace(/^\/dev\//, ''), { app: 'tmux', pane, session, window: Number(window), tab: Number(window), title: `${session}:${window} ${name || ''}`.trim(), attached: Number(attached) > 0 })
  }
  return map
}
/** Every tmux pane on this computer, by tty. Empty when tmux is not installed or no server runs. */
export async function tmuxPanes(opts = {}) {
  try { return parsePanes(await tmux(['list-panes', '-a', '-F', PANE_FIELDS.join(SEP)], opts)) } catch { return new Map() }
}

/** The command a person runs to see a tmux session. */
export const attachCommand = (session) => `tmux attach -t ${/^[\w.-]+$/.test(session) ? session : `'${String(session).replace(/'/g, `'\\''`)}'`}`
const seeIt = (t) => t.attached ? null : `Nobody has its tmux session open: run ${attachCommand(t.session)} to see it.`

/** Shows a session's pane: its window becomes the current one in its tmux session, and the pane the active one. */
export async function tmuxShow(t, opts = {}) {
  await tmux(['select-window', '-t', t.pane], opts)
  await tmux(['select-pane', '-t', t.pane], opts)
  return { app: 'tmux', title: t.title, note: seeIt(t) }
}
/** Types a text into a pane as it is, with no Return. */
export async function tmuxType(pane, text, opts = {}) {
  if (!PANE_ID.test(pane)) throw new Error('That is not a tmux pane.')
  await tmux(['send-keys', '-t', pane, '-l', '--', String(text)], opts)
}
/** Presses Return in a pane. */
export async function tmuxEnter(pane, opts = {}) {
  if (!PANE_ID.test(pane)) throw new Error('That is not a tmux pane.')
  await tmux(['send-keys', '-t', pane, 'Enter'], opts)
}

/**
 * Starts a command in a new tmux window, in the folder `cwd`: the window opens at the person's shell and the board
 * types the command into it, as it does in a new Terminal tab, so the shell stays when the agent ends. The window
 * goes into the tmux session the person used last; when no tmux server runs, into a new session named aretuza.
 * Returns { app: 'tmux', pane, session, note }, where the note says how to see it when nobody has the session open.
 */
export async function tmuxStart({ cwd, command }, opts = {}) {
  let sessions = []
  try { sessions = (await tmux(['list-sessions', '-F', '#{session_name}'], opts)).split('\n').filter(Boolean) } catch { /* no server runs */ }
  const format = NEW_FIELDS.join(SEP)
  const out = sessions.length
    ? await tmux(['new-window', '-P', '-F', format, '-c', cwd], opts)
    : await tmux(['new-session', '-d', '-s', TMUX_SESSION, '-P', '-F', format, '-c', cwd], opts)
  const [pane, window, attached, session] = fields(out.trim(), NEW_FIELDS.length)
  if (!PANE_ID.test(pane || '')) throw new Error('tmux did not open a window.')
  await tmuxType(pane, command, opts)
  await tmuxEnter(pane, opts)
  return { app: 'tmux', pane, session, window: Number(window), note: seeIt({ session, attached: Number(attached) > 0 }) }
}
