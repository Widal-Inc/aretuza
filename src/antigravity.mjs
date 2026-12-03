// Antigravity CLI (agy), Google's coding agent that replaced Gemini CLI on 18 Jun 2026: what
// Aretuza.Code records of its sessions, the gate before a push, and the caps on shell output and on
// file reads.
//
// Where the numbers come from. Google documents three places that hold a session's tokens
// (antigravity.google/docs, read on 30 Nov 2026):
//   - the JSON that agy gives a status line command on every change of the session (the page
//     "Status line customization"): the conversation id, the model and its effort level, the
//     tokens in and out of the whole conversation so far, the tokens of the latest answer, an
//     estimate of the cost, the plan tier of the account, and more;
//   - the JSON that "agy -p --output-format json" prints at the end of a run (the page "Headless
//     mode"), which is printed only, not kept;
//   - the transcript, brain/<conversation id>/.system_generated/logs/transcript.jsonl, one JSON
//     step per line. Google does not document its fields, and nothing seen of it holds tokens.
// So Aretuza.Code reads the first one. "aretuza connect" makes this tool agy's status line command
// (keeping a command the person had, and agy's own status line). On every run it writes one line
// to ~/.aretuza/antigravity/<conversation id>.jsonl when the tokens of the conversation grew. The
// reader in parse-antigravity.mjs turns those lines into model calls.
//
// What is kept (HER-370: only numbers and ids leave the laptop, and here not even text is kept).
// A line holds only these fields, each checked: the time, the conversation id (a plain id), the
// model as a plain slug, the effort level, the plan tier as a plain word, whether agy runs on a
// Gemini API key, the token counts, the cost that agy estimates, the folder and its git branch.
// The status line JSON also holds the title of the conversation, the email of the account, and
// more. None of that is written anywhere.
//
// The gate before a push. agy runs hooks from ~/.gemini/config/hooks.json (the page "Hooks"): a
// PreToolUse hook gets the tool call as JSON, and answers with a decision. For the tool
// "run_command", while a high risk is open in the repository (pushQuestion in security.mjs),
// the answer is "force_ask": agy asks the person, also when a rule allows the command. It never
// refuses.
//
// The cap on shell output. A second PreToolUse hook on "run_command" ("antigravity-output-cap")
// rewrites the command, through agy's "overwrite", so that Aretuza.Code's runner (run-capped.mjs) runs
// it: agy's model then gets at most 10,000 characters of its output as it comes, and for a longer
// output one line with the place of a file that holds all of it, and its last 2,000 characters.
// agy has no setting for the size of a tool result, and a PostToolUse hook cannot change what the
// model sees (the page "Hooks"), so the command itself is wrapped.
//
// The cap on file reads. A PreToolUse hook on a file read ("antigravity-read-cap") shortens a read
// of more than 200 lines to its first 200, through "overwrite" of EndLine (and StartLine). agy's guide
// to hooks says that agy then puts a notice that names the changed keys before the result, so the
// model knows that it got fewer lines, and can ask for the next ones. That notice has not been seen in
// a session yet. In the benchmark's saved Gemini sessions of 30 Nov 2026, read_file brought 68% to 77%
// of the tool output that the context carried, and run_command 23% to 28%.
//
// The name of a file read. The model calls the tool "read_file", with Path, StartLine and EndLine. The
// guide to hooks that agy 1.5.20 carries in its program says that a matcher is matched against a tool
// name made from the step's type, lowercased and without its prefix CORTEX_STEP_TYPE_, and a file read
// is the step VIEW_FILE: the list of tools at the start of a session names "view_file" and no
// "read_file". So a matcher "read_file" alone may never match. Which name, and which name of the path
// (Path, or AbsolutePath as agy's own display of a call also reads it), the hook's input carries has
// not been seen. So the entry matches both names, and the hook takes both, with either name of the path.
//
// Each change that a cap makes is noted in ~/.aretuza/antigravity/caps.log (noteCap in run-capped.mjs):
// the time, the conversation id and the event, nothing of the command or the file.
import { spawnSync } from 'node:child_process'
import { appendFileSync, chmodSync, closeSync, existsSync, fstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { config, readJson, saveConfig } from './config.mjs'
import { isReset } from './parse-antigravity.mjs'
import { agyConfigDir, agyDir, home } from './paths.mjs'
import { capChars, decodeCommand, encodeCommand, noteCap } from './run-capped.mjs'

export { noteCap }

// agy stops a run of the status line command after 5 seconds, and turns the command off after 30
// failed runs in a row. So git gets at most 0.8 seconds and the person's own command 3 seconds.
const GIT_TIME = 800
const THEIR_TIME = 3000
// A line with lower totals than the last one, written within this time, is from an older run that
// finished late: it is not written.
const STALE_WITHIN = 30e3

/** The folder where Aretuza.Code writes what it records of agy's sessions. */
export const recordDir = () => join(home(), 'antigravity')

/** The effort levels of agy's models, as its model slugs and its documentation name them. */
export const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']

const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/
const SLUG = /^[a-z0-9][a-z0-9._-]{0,79}$/
const TIER = /^[A-Za-z0-9 _-]{1,40}$/

const count = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : undefined)

/**
 * A model as a plain slug, such as "gemini-4-neon-high". agy names a model by its slug in a hook
 * ("modelName") and after --model, and by its display name in the status line ("Gemini 4 Neon
 * (High)"). Both give the same slug. Undefined for anything else.
 */
export function modelSlug(name) {
  if (typeof name !== 'string') return undefined
  let s = name.trim().toLowerCase()
  const level = /^(.*?)\s*\((low|medium|high|xhigh|extra high|max)\)$/.exec(s)
  if (level) s = `${level[1]} ${level[2] === 'extra high' ? 'xhigh' : level[2]}`
  s = s.replace(/\s+/g, '-')
  return SLUG.test(s) ? s : undefined
}

/** The effort level in a slug ("gemini-4-neon-high" gives "high"), or undefined. */
export const effortOf = (slug) => EFFORTS.find((e) => typeof slug === 'string' && slug.endsWith(`-${e}`))

/** The last line of a file, read from its end only. Undefined when there is none. */
function lastLine(file) {
  let fd
  try {
    fd = openSync(file, 'r')
    const size = fstatSync(fd).size
    const n = Math.min(size, 8192)
    const buf = Buffer.alloc(n)
    readSync(fd, buf, 0, n, size - n)
    return buf.toString('utf8').trimEnd().split('\n').at(-1) || undefined
  } catch {
    return undefined
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/** The branch checked out in a folder, or undefined. It runs git only when a line is written. */
function branchOf(cwd) {
  try {
    const r = spawnSync('git', ['-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: GIT_TIME, killSignal: 'SIGKILL' })
    const b = r.status === 0 ? r.stdout.trim() : ''
    return b && b !== 'HEAD' && b.length <= 250 && !/[\s\x00-\x1f]/.test(b) ? b : undefined
  } catch {
    return undefined
  }
}

/**
 * Whether agy pays by the token: on a Gemini API key, or through a Google Cloud project. Google's
 * documentation (the pages "Installation and auth" and "Settings", read on 30 Nov 2026) names these
 * signs: "modelProvider": "gemini" in settings.json (agy then reads the key from GEMINI_API_KEY
 * only, and does not start without it, so the key is never in a file), AGY_ADC_AUTH=true for
 * Application Default Credentials, and an "auth.type" of "gemini-api-key" or "agent-platform".
 */
export function paysByToken(env = process.env) {
  const s = readJson(join(agyDir(env), 'settings.json'), {})
  return s?.modelProvider === 'gemini' || env.AGY_ADC_AUTH === 'true' || ['gemini-api-key', 'agent-platform'].includes(s?.auth?.type)
}

/**
 * The line that Aretuza.Code keeps of one status line JSON, or undefined when there is nothing to
 * keep. Only the fields named at the top of this file, each checked, are in it.
 */
export function lineOf(input, { now = Date.now(), env = process.env, branch = branchOf } = {}) {
  if (!input || typeof input !== 'object') return undefined
  const conv = typeof input.conversation_id === 'string' && ID.test(input.conversation_id) ? input.conversation_id : undefined
  const cw = input.context_window
  const tin = count(cw?.total_input_tokens)
  const tout = count(cw?.total_output_tokens)
  if (!conv || tin === undefined || tout === undefined) return undefined
  const m = modelSlug(input.model?.id) ?? modelSlug(input.model?.display_name)
  const ef = EFFORTS.includes(input.model?.effort) ? input.model.effort : effortOf(m)
  const cur = cw?.current_usage && typeof cw.current_usage === 'object' ? cw.current_usage : undefined
  const cwd = [input.workspace?.project_dir, input.workspace?.current_dir, input.cwd].find((p) => typeof p === 'string' && isAbsolute(p) && p.length < 4096 && !/[\x00-\x1f]/.test(p))
  const tier = typeof input.plan_tier === 'string' && TIER.test(input.plan_tier) ? input.plan_tier.toLowerCase().replace(/\s+/g, '-') : undefined
  const usd = typeof input.cost?.total_usd === 'number' && Number.isFinite(input.cost.total_usd) && input.cost.total_usd >= 0 ? input.cost.total_usd : undefined
  const line = { ts: now, conv, m, ef, tier, api: paysByToken(env) ? 1 : 0, tin, tout }
  if (cur) Object.assign(line, { cin: count(cur.input_tokens), cout: count(cur.output_tokens), ccr: count(cur.cache_read_input_tokens), ccw: count(cur.cache_creation_input_tokens) })
  if (usd !== undefined) line.usd = usd
  if (cwd) {
    line.cwd = cwd
    line.br = branch(cwd)
  }
  // No field without a value: undefined is not written.
  return JSON.parse(JSON.stringify(line))
}

/**
 * Records one status line JSON: appends its line to the conversation's file when the tokens of
 * the conversation changed since the file's last line. Returns the line written, or undefined.
 */
export function record(input, opts = {}) {
  const line = lineOf(input, opts)
  if (!line) return undefined
  const dir = recordDir()
  const file = join(dir, `${line.conv}.jsonl`)
  let last
  try {
    last = JSON.parse(lastLine(file) ?? 'null')
  } catch {
    // A torn last line: the next line is written.
  }
  if (last && last.tin === line.tin && last.tout === line.tout) return undefined
  // Runs of the status line are separate programs. One that started earlier can finish later and
  // bring older totals: that line is left out. Totals that fall to near nothing are a new start,
  // once the last line is 30 seconds old (a late run of the very first looks falls to near nothing too).
  if (last && (line.tin < last.tin || line.tout < last.tout) && (!isReset(last, line) || line.ts - last.ts < STALE_WITHIN)) return undefined
  mkdirSync(dir, { recursive: true })
  appendFileSync(file, `${JSON.stringify(line)}\n`)
  return line
}

/**
 * The command that agy runs for its status line ("aretuza antigravity-statusline"). It records the
 * JSON, then runs the status line command the person had before "aretuza connect", with the same
 * JSON, and returns what that command printed. Without one it returns nothing, and agy's own
 * status line shows (stack_with_default).
 */
export function statusLineCommand(raw, { cfg = config(), now = Date.now(), env = process.env } = {}) {
  let input
  try {
    input = JSON.parse(raw)
  } catch {
    return ''
  }
  try {
    record(input, { now, env })
  } catch {
    // A status line never fails: what it could not record is left out.
  }
  const before = cfg.antigravity?.statusLineBefore
  if (typeof before?.command !== 'string' || !before.command || before.enabled === false) return ''
  return runTheirs(before.command.replace(/^~(?=\/)/, env.HOME ?? ''), raw)
}

/**
 * Runs the person's own status line command with the JSON on its input, for at most 3 seconds, and
 * returns what it printed. Its output goes to a file, not a pipe: a program that it started in the
 * background and that keeps running cannot make this wait.
 */
function runTheirs(command, raw) {
  const dir = mkdtempSync(join(tmpdir(), 'aretuza-agy-'))
  const file = join(dir, 'out')
  const fd = openSync(file, 'w')
  try {
    spawnSync('sh', ['-c', command], { input: raw, stdio: ['pipe', fd, 'ignore'], timeout: THEIR_TIME, killSignal: 'SIGKILL' })
    return readFileSync(file, 'utf8')
  } catch {
    return ''
  } finally {
    closeSync(fd)
    rmSync(dir, { recursive: true, force: true })
  }
}

/**
 * The gate before a tool call of agy (the hook "antigravity-push-gate"). Returns the JSON to print,
 * or undefined to say nothing. Only for "run_command": its CommandLine and its Cwd (else the first
 * folder of the workspace).
 */
export async function agyGateHook(input, { cfg = config() } = {}) {
  const call = input?.toolCall
  if (call?.name !== 'run_command') return undefined
  const command = call.args?.CommandLine
  const cwd = [call.args?.Cwd, Array.isArray(input.workspacePaths) ? input.workspacePaths[0] : undefined].find((p) => typeof p === 'string' && isAbsolute(p))
  const { pushQuestion } = await import('./security.mjs')
  // agy does not say whether a hook sees the command as written or as the cap on shell output
  // rewrote it. So the gate looks at both.
  const inner = unwrapCommand(command)
  const reason = pushQuestion(command, cwd, { cfg }) ?? (inner !== undefined ? pushQuestion(inner, cwd, { cfg }) : undefined)
  return reason ? { decision: 'force_ask', reason } : undefined
}

// ---------------------------------------------------------------------------------------------
// The cap on shell output: the hook "antigravity-output-cap".

/**
 * The cap on shell output in agy, from Aretuza.Code's settings ("agyOutputCap" in config.json):
 * `{ on, chars }`. It is on, at 10,000 characters, until the person changes it with
 * "aretuza output-cap" or "aretuza settings".
 */
export function outputCapConfig(cfg = config()) {
  const c = cfg?.agyOutputCap && typeof cfg.agyOutputCap === 'object' ? cfg.agyOutputCap : {}
  return { on: c.on !== false, chars: capChars(c.chars) }
}

// A command that the hook wrote: two words (node and aretuza, each bare or in single quotes), then
// run-capped, the size and the command in base64url. Nothing else may be around it.
const WRAPPED = /^(?:'[^']*'|[^\s']+) (?:'[^']*'|[^\s']+) run-capped --chars \d+ -- ([A-Za-z0-9_-]+)$/
// A command longer than this, in base64url, is left as it is: one word on a command line has a
// limit (128 KB on Linux).
const MAX_WORD = 100000

/** The command inside a command that the hook wrote, or undefined for any other command. */
export function unwrapCommand(command) {
  const m = typeof command === 'string' ? WRAPPED.exec(command) : null
  return m ? decodeCommand(m[1]) : undefined
}

/**
 * A path as one word that every shell reads the same way: bare when it has only plain signs, else
 * in single quotes. Undefined for a path that is not absolute, or that has a quote, a backslash or
 * a control sign in it.
 */
function shellWord(path) {
  if (typeof path !== 'string' || !isAbsolute(path)) return undefined
  if (/^\/[A-Za-z0-9_./+@%:,-]*$/.test(path)) return path
  if (/['\\\x00-\x1f\x7f]/.test(path)) return undefined
  return `'${path}'`
}

/**
 * The cap before a tool call of agy (the hook "antigravity-output-cap"). Returns the JSON to print,
 * or undefined to leave the call as it is ("allow" with no change). It rewrites only a plain
 * "run_command": not one that runs on in a terminal (RunPersistent), not one sent to a terminal
 * (RequestedTerminalID), not an empty command and not one it wrote already. It never refuses, and
 * any error leaves the call as it is.
 *
 * `node` and `bin` are the programs that run the command: the Node that runs this hook, and the
 * command agy called it by (the link ~/.aretuza/bin/aretuza), so that the rewritten command needs no
 * PATH.
 */
export function agyOutputCapHook(input, { cfg = config(), node = process.execPath, bin = process.argv[1], platform = process.platform } = {}) {
  try {
    const cap = outputCapConfig(cfg)
    if (!cap.on || platform === 'win32') return undefined
    const call = input?.toolCall
    if (call?.name !== 'run_command') return undefined
    const args = call.args
    if (!args || typeof args !== 'object' || Array.isArray(args)) return undefined
    if (args.RunPersistent !== undefined && args.RunPersistent !== null && args.RunPersistent !== false) return undefined
    if (args.RequestedTerminalID !== undefined && args.RequestedTerminalID !== null && args.RequestedTerminalID !== '') return undefined
    const command = args.CommandLine
    if (typeof command !== 'string' || !command.trim() || WRAPPED.test(command)) return undefined
    const n = shellWord(node)
    const b = shellWord(bin)
    if (!n || !b || !existsSync(node) || !existsSync(bin)) return undefined
    const word = encodeCommand(command)
    if (word.length > MAX_WORD) return undefined
    return { decision: 'allow', overwrite: { CommandLine: `${n} ${b} run-capped --chars ${cap.chars} -- ${word}` } }
  } catch {
    return undefined
  }
}

// ---------------------------------------------------------------------------------------------
// The cap on file reads: the hook "antigravity-read-cap".

/** The size of the cap on file reads, in lines: the default, and the smallest and largest a person may pick. */
export const DEFAULT_LINES = 200
export const MIN_LINES = 100
export const MAX_LINES = 2000
// How much of a file the hook reads at most to count its lines (32 MB).
const COUNT_BYTES = 32 * 1024 * 1024

/**
 * The cap on file reads in agy, from Aretuza.Code's settings ("agyReadCap" in config.json):
 * `{ on, lines }`. It is on, at 200 lines, until the person changes it with "aretuza read-cap" or
 * "aretuza settings".
 */
export function readCapConfig(cfg = config()) {
  const c = cfg?.agyReadCap && typeof cfg.agyReadCap === 'object' ? cfg.agyReadCap : {}
  const lines = Number.isInteger(c.lines) && c.lines >= MIN_LINES && c.lines <= MAX_LINES ? c.lines : DEFAULT_LINES
  return { on: c.on !== false, lines }
}

/** A line number as agy's model may write it: a whole number from 1, also in digits as text. Undefined for anything else. */
function lineNumber(v) {
  const n = typeof v === 'string' && /^\d{1,9}$/.test(v) ? Number(v) : v
  return Number.isInteger(n) && n >= 1 ? n : undefined
}

/**
 * How a file stands to `n` lines: "more" when it has more than `n` lines, "within" when it has `n`
 * or fewer, "binary" when its first 8 KB hold a zero byte (an image, a PDF). Undefined when it
 * cannot be read, is not a plain file, or is so long that 32 MB of it hold fewer than `n` lines.
 * Only as much of the file is read as the answer needs.
 */
export function linesOf(file, n) {
  let fd
  try {
    fd = openSync(file, 'r')
    if (!fstatSync(fd).isFile()) return undefined
    const buf = Buffer.alloc(65536)
    let lines = 0
    let read = 0
    for (;;) {
      const got = readSync(fd, buf, 0, buf.length, null)
      if (!got) return 'within'
      const part = buf.subarray(0, got)
      if (read === 0 && part.subarray(0, 8192).includes(0)) return 'binary'
      read += got
      for (let at = part.indexOf(10); at !== -1; at = part.indexOf(10, at + 1)) {
        if (++lines < n) continue
        // The n-th line ends here: there is more when any byte comes after it.
        return at + 1 < got || readSync(fd, Buffer.alloc(1), 0, 1, null) > 0 ? 'more' : 'within'
      }
      if (read >= COUNT_BYTES) return undefined
    }
  } catch {
    return undefined
  } finally {
    if (fd !== undefined) closeSync(fd)
  }
}

/** The file that a read names, as an absolute path: Path as it is, or from the folder of the session. Undefined when there is none. */
function fileOf(input, path) {
  if (typeof path !== 'string' || !path) return undefined
  let p = path
  if (p.startsWith('file://')) {
    try {
      p = fileURLToPath(p)
    } catch {
      return undefined
    }
  }
  if (isAbsolute(p)) return p
  const base = [input.cwd, Array.isArray(input.workspacePaths) ? input.workspacePaths[0] : undefined].find((d) => typeof d === 'string' && isAbsolute(d))
  return base ? resolve(base, p) : undefined
}

/** The names of a file read in agy: the tool that the model calls, and the step that runs it (see the top of this file). */
export const READ_TOOLS = ['read_file', 'view_file']

/**
 * The cap before a file read of agy (the hook "antigravity-read-cap"). Returns the JSON to print,
 * or undefined to leave the read as it is ("allow" with no change). A read (READ_TOOLS, with the file
 * in Path or in AbsolutePath) that asks
 * for more lines than the cap, or gives no EndLine, gets EndLine set to StartLine plus the cap less
 * one (and StartLine 1 when it gave none). A read that the file itself keeps within the cap (the
 * file ends before), a binary file, and input it cannot read are left as they are. A file that the
 * hook cannot read is judged by the range alone. It never refuses.
 */
export function agyReadCapHook(input, { cfg = config() } = {}) {
  try {
    const cap = readCapConfig(cfg)
    if (!cap.on) return undefined
    const call = input?.toolCall
    if (!READ_TOOLS.includes(call?.name)) return undefined
    const args = call.args
    if (!args || typeof args !== 'object' || Array.isArray(args)) return undefined
    const path = [args.Path, args.AbsolutePath].find((p) => typeof p === 'string' && p)
    if (!path) return undefined
    const hasStart = args.StartLine !== undefined && args.StartLine !== null
    const hasEnd = args.EndLine !== undefined && args.EndLine !== null
    const start = hasStart ? lineNumber(args.StartLine) : 1
    const end = hasEnd ? lineNumber(args.EndLine) : undefined
    // A StartLine or EndLine that is not a line number, or a range that ends before it starts: agy decides.
    if (start === undefined || (hasEnd && (end === undefined || end < start))) return undefined
    if (end !== undefined && end - start + 1 <= cap.lines) return undefined
    const last = start + cap.lines - 1
    // When the file ends within the cap, the read brings no more lines than the cap anyway. An
    // image or another binary file is agy's to show as it does.
    const file = fileOf(input, path)
    const seen = file ? linesOf(file, last) : undefined
    if (seen === 'within' || seen === 'binary') return undefined
    return { decision: 'allow', overwrite: { StartLine: start, EndLine: last } }
  } catch {
    return undefined
  }
}

// ---------------------------------------------------------------------------------------------
// The setup in agy: "aretuza connect" and "aretuza disconnect".

/** The names of this tool's entries in agy's hooks.json: the gate before a push, the cap on shell output, and the cap on file reads. */
export const HOOK_NAME = 'widal-push-gate'
export const CAP_HOOK_NAME = 'widal-output-cap'
export const READ_HOOK_NAME = 'widal-read-cap'
/** Each entry: its name, the hook it runs, the tool it acts on, and what it is in words. */
const ENTRIES = [
  [HOOK_NAME, 'antigravity-push-gate', 'run_command', 'the gate before a push'],
  [CAP_HOOK_NAME, 'antigravity-output-cap', 'run_command', 'the cap on shell output'],
  [READ_HOOK_NAME, 'antigravity-read-cap', READ_TOOLS.join('|'), 'the cap on file reads'],
]
/** A list of names in words: "a", "a and b", "a, b and c". */
const inWords = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0])

const settingsFile = (env) => join(agyDir(env), 'settings.json')
const hooksFile = (env) => join(agyConfigDir(env), 'hooks.json')
const backupFile = (env) => join(agyDir(env), 'settings.widal-backup.json')
const quoted = (bin) => (/^[A-Za-z0-9_./~-]+$/.test(bin) ? bin : `"${bin.replace(/(["\\$`])/g, '\\$1')}"`)
/** Is a status line command this tool's? Also from an install that has moved since. */
const ours = (command) => typeof command === 'string' && /(^|\/)(aretuza|widal|kestrel|aretuza\.mjs|widal\.mjs)"? antigravity-statusline$/.test(command)

/**
 * Writes a JSON file of agy's in place of the one there: through a link to the file it points at,
 * with the mode the file had, through a temp file and a rename.
 */
function writeKeep(file, value) {
  let real = file
  let mode
  try {
    real = realpathSync(file)
    mode = statSync(real).mode & 0o777
  } catch {
    // A new file.
  }
  mkdirSync(dirname(real), { recursive: true })
  const tmp = `${real}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`)
  if (mode !== undefined) chmodSync(tmp, mode)
  renameSync(tmp, real)
}

/** A JSON file as an object: `{}` when it is missing, undefined when it is there but not plain JSON. */
function objectFile(file) {
  if (!existsSync(file)) return {}
  try {
    const v = JSON.parse(readFileSync(file, 'utf8'))
    return v && typeof v === 'object' && !Array.isArray(v) ? v : undefined
  } catch {
    return undefined
  }
}

/** Is agy on this computer? Its folder is made on its first start. */
export const agyThere = (env = process.env) => existsSync(agyDir(env))

/**
 * Sets this tool up in agy: its status line command, the gate before a push, and the caps on shell
 * output and on file reads. Returns the sentences to print. Nothing is done when agy's folder is not there, and a
 * file that is not plain JSON is left as it is.
 */
export function connectAgy(bin, { env = process.env } = {}) {
  if (!agyThere(env)) return []
  const out = []
  const s = objectFile(settingsFile(env))
  if (!s) out.push(`Antigravity CLI: ${settingsFile(env)} is not plain JSON, so its status line was not set. Its sessions are not counted until it is.`)
  else {
    const want = `${quoted(bin)} antigravity-statusline`
    if (!ours(s.statusLine?.command)) {
      const before = s.statusLine && typeof s.statusLine === 'object' && typeof s.statusLine.command === 'string' ? s.statusLine : undefined
      // The status line as it was, in Aretuza.Code's settings and in a copy next to agy's settings.
      const c = config()
      saveConfig({ ...c, antigravity: { ...c.antigravity, statusLineBefore: s.statusLine ?? null } })
      writeKeep(backupFile(env), { statusLine: s.statusLine ?? null })
      // The person's padding stays. A command they had turned off stays off, and agy's own line shows.
      const stack = !before || before.enabled === false ? true : !!before.stack_with_default
      s.statusLine = { type: 'command', command: want, stack_with_default: stack, ...(typeof before?.padding === 'number' && { padding: before.padding }) }
      writeKeep(settingsFile(env), s)
      out.push(`Antigravity CLI: set its status line command, which records the tokens of each session${before && before.enabled !== false ? `, and runs your own command (${before.command}) as before` : ''}.`)
    } else if (s.statusLine.command !== want) {
      // The tool moved since: the command follows it.
      s.statusLine = { ...s.statusLine, command: want }
      writeKeep(settingsFile(env), s)
      out.push('Antigravity CLI: its status line command now calls the tool where it is now.')
    } else out.push('Antigravity CLI: its status line command was already set.')
  }
  const h = objectFile(hooksFile(env))
  if (!h) out.push(`Antigravity CLI: ${hooksFile(env)} is not plain JSON, so ${inWords(ENTRIES.map(([, , , what]) => what))} were not added: agy does not ask before a push, and its model gets a command's whole output and every line of a file it reads.`)
  else {
    // Each is an entry of its own, next to the person's hooks, with a short time limit (seconds).
    const entry = (hook, tool) => ({ PreToolUse: [{ matcher: tool, hooks: [{ type: 'command', command: `${quoted(bin)} hook ${hook}`, timeout: 5 }] }] })
    const added = []
    for (const [name, hook, tool, what] of ENTRIES) {
      if (JSON.stringify(h[name]) === JSON.stringify(entry(hook, tool))) continue
      h[name] = entry(hook, tool)
      added.push(what)
    }
    if (added.length) {
      writeKeep(hooksFile(env), h)
      out.push(`Antigravity CLI: added ${inWords(added)} to its hooks.`)
    }
  }
  return out
}

/** Takes this tool out of agy again (its status line command and its three hooks), and puts back the status line command the person had. Returns whether anything changed. */
export function disconnectAgy({ env = process.env } = {}) {
  let changed = false
  const s = objectFile(settingsFile(env))
  if (s && ours(s.statusLine?.command)) {
    // What was there before: from Aretuza.Code's settings, else from the copy next to agy's settings.
    // With neither, nothing says what to put back, and the line is this tool's own: it goes, so
    // that agy does not keep running a command that is gone.
    const c = config()
    const saved = c.antigravity && Object.hasOwn(c.antigravity, 'statusLineBefore') ? { statusLine: c.antigravity.statusLineBefore } : objectFile(backupFile(env))
    const before = saved && Object.hasOwn(saved, 'statusLine') ? saved.statusLine : null
    if (before) s.statusLine = before
    else delete s.statusLine
    writeKeep(settingsFile(env), s)
    if (c.antigravity) {
      delete c.antigravity.statusLineBefore
      saveConfig(c)
    }
    rmSync(backupFile(env), { force: true })
    changed = true
  }
  const h = objectFile(hooksFile(env))
  if (h && ENTRIES.some(([name]) => Object.hasOwn(h, name))) {
    for (const [name] of ENTRIES) delete h[name]
    writeKeep(hooksFile(env), h)
    changed = true
  }
  return changed
}
