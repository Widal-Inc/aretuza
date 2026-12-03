// Where the agents keep their session logs, and where this tool keeps its own files.
import { existsSync, readdirSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'

/** The name of this tool's command. */
export const NAME = 'aretuza'

/**
 * The names this tool had before it was called Aretuza.Code: agent-spend until 13 Nov 2026, Kestrel
 * until 17 Nov 2026, then Widal.Code until 3 Dec 2026. Its command and its folder had those names.
 * The command "widal" keeps working for one release, and so do "kestrel" and "agent-spend".
 */
export const OLD_NAME = 'agent-spend'
export const KESTREL_NAME = 'kestrel'
export const WIDAL_NAME = 'widal'

/** The names before this one, the newest first. */
export const OLD_NAMES = [WIDAL_NAME, KESTREL_NAME, OLD_NAME]

/** This tool's folder in a person's home folder, and the folders it had under its old names. */
export const newHome = () => join(homedir(), `.${NAME}`)
export const widalHome = () => join(homedir(), `.${WIDAL_NAME}`)
export const kestrelHome = () => join(homedir(), `.${KESTREL_NAME}`)
export const oldHome = () => join(homedir(), `.${OLD_NAME}`)

/** The folders of the old names, the newest first: ~/.widal, ~/.kestrel, ~/.agent-spend. */
export const oldHomes = () => [widalHome(), kestrelHome(), oldHome()]

/** The prefixes of the settings in the environment: the new one first, then those of the old names. */
export const ENV_PREFIXES = ['ARETUZA_', 'WIDAL_', 'KESTREL_']

/**
 * A setting from the environment: ARETUZA_<name>, else WIDAL_<name>, else KESTREL_<name>. The names
 * with WIDAL_ and KESTREL_ are read for one release after the change of name, so that a setting made
 * before it keeps working. An empty value counts as not set.
 */
export const envSetting = (name, env = process.env) => {
  for (const prefix of ENV_PREFIXES) if (env[`${prefix}${name}`]) return env[`${prefix}${name}`]
  return undefined
}

/** The name of the variable that set a setting, such as "WIDAL_HOME", or undefined when none did. */
export const envSettingName = (name, env = process.env) => ENV_PREFIXES.map((prefix) => `${prefix}${name}`).find((key) => env[key])

// Whether this process has seen the folder ~/.aretuza. Once it is there it stays, so the disk is
// asked for it only until then.
let seen = false

/**
 * This tool's own folder: its settings, its cache of parsed logs and its backups. It is
 * ~/.aretuza, or the folder that ARETUZA_HOME names (or WIDAL_HOME or KESTREL_HOME, for one release).
 *
 * An install from before the change of name has its files in ~/.widal, ~/.kestrel or
 * ~/.agent-spend, until the move has brought them to ~/.aretuza (see migrate.mjs). Until then the
 * old folder has to keep working. So while ~/.aretuza is not there, the folder is the first of
 * ~/.widal, ~/.kestrel and ~/.agent-spend that is there.
 *
 * The status line asks for this folder many times in one run. With ARETUZA_HOME the disk is not
 * asked at all. Without it, one look finds ~/.aretuza, and the calls after that ask nothing.
 * Only an install that has not been moved yet takes more looks per call.
 */
export function home() {
  const named = envSetting('HOME')
  if (named) return named
  const now = newHome()
  if (seen || (seen = existsSync(now))) return now
  for (const old of oldHomes()) if (existsSync(old)) return old
  return now
}

/** A path for a person to read: with "~" for the home folder, else as it is. */
export function shortPath(path, home = homedir()) {
  if (typeof path !== 'string') return ''
  return path === home ? '~' : path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path
}

/** Claude Code's folder. Its session logs are in projects/<folder>/<session>.jsonl below it. */
export const claudeDir = () => process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude')

/** The real path of a folder, through any link. The path as it is when the folder is not there. */
export function realPath(path) {
  try {
    return realpathSync(path)
  } catch {
    return resolve(path)
  }
}

/**
 * Every config folder of Claude Code that Aretuza.Code knows, each once. A person can run Claude Code
 * with another folder (CLAUDE_CONFIG_DIR=~/.claude-work claude), for example for a second account.
 * Its logs are then in that folder's projects/. The folders are, in this order: the one that
 * CLAUDE_CONFIG_DIR names, ~/.claude, every folder in the home folder whose name starts with
 * ".claude" and that has a folder projects, and the folders in `more` (the setting claudeDirs,
 * where "~/" stands for the home folder). The same folder twice, also once through a link, is
 * given once.
 *
 * `env` and `home` stand in for the environment and the person's home folder in a test.
 */
export function claudeDirs({ env = process.env, home = homedir(), more = [] } = {}) {
  const list = []
  if (env.CLAUDE_CONFIG_DIR) list.push(env.CLAUDE_CONFIG_DIR)
  list.push(join(home, '.claude'))
  let entries = []
  try {
    entries = readdirSync(home, { withFileTypes: true })
  } catch {
    // No home folder: only the folders named elsewhere.
  }
  for (const e of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (e.name.startsWith('.claude') && (e.isDirectory() || e.isSymbolicLink()) && existsSync(join(home, e.name, 'projects'))) list.push(join(home, e.name))
  }
  for (const dir of Array.isArray(more) ? more : []) {
    if (typeof dir !== 'string' || !dir) continue
    list.push(dir === '~' ? home : dir.startsWith('~/') ? join(home, dir.slice(2)) : resolve(dir))
  }
  const seen = new Set()
  return list.filter((dir) => {
    const real = realPath(dir)
    if (seen.has(real)) return false
    seen.add(real)
    return true
  })
}

/**
 * The file where Claude Code keeps the account that is signed in for a config folder. For
 * ~/.claude it is ~/.claude.json, next to the folder. For any other folder it is .claude.json in
 * that folder (Claude Code's documentation: "The same applies to .claude.json").
 */
export const claudeJsonOf = (dir, home = homedir()) => (realPath(dir) === realPath(join(home, '.claude')) ? join(home, '.claude.json') : join(dir, '.claude.json'))

/** Codex's folder. Its session logs are in sessions/<year>/<month>/<day>/rollout-*.jsonl below it. */
export const codexDir = () => process.env.CODEX_HOME || join(homedir(), '.codex')

/**
 * The folder where the Claude desktop app keeps the Cowork sessions that ran on this computer.
 * Their logs are in <id>/<id>/local_<id>/*.jsonl below it. Only the macOS path is confirmed. The
 * Windows and Linux paths are the app's data folder on those systems, and nobody has checked them.
 *
 * `platform`, `home` and `env` stand in for the system, the person's home folder and the
 * environment, so that a test can ask for the folder of each system.
 */
export function coworkDir({ platform = process.platform, home = homedir(), env = process.env } = {}) {
  const named = envSetting('COWORK_DIR', env)
  if (named) return named
  const app =
    platform === 'darwin' ? join(home, 'Library', 'Application Support', 'Claude')
    : platform === 'win32' ? join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'Claude')
    : join(home, '.config', 'Claude')
  return join(app, 'local-agent-mode-sessions')
}

/**
 * The folders of Antigravity CLI (agy), Google's coding agent that replaced Gemini CLI on 18 Jun
 * 2026. From Google's documentation (antigravity.google/docs, read on 30 Nov 2026) and from a look
 * at the folders that agy 1.5.20 makes on its first start, with no account signed in:
 *   - ~/.gemini/antigravity-cli: its settings.json, its logs, and brain/<conversation id>/ with the
 *     transcript of each conversation. ARETUZA_AGY_DIR names another folder, for a test.
 *   - ~/.gemini/config: hooks.json, the hooks of the App, the IDE and the CLI. ARETUZA_AGY_CONFIG_DIR
 *     names another folder, for a test.
 */
export const agyDir = (env = process.env) => envSetting('AGY_DIR', env) || join(homedir(), '.gemini', 'antigravity-cli')
export const agyConfigDir = (env = process.env) => envSetting('AGY_CONFIG_DIR', env) || join(homedir(), '.gemini', 'config')
