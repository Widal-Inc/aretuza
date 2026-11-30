// Antigravity CLI (agy), Google's coding agent that replaced Gemini CLI on 18 Jun 2026: what
// Widal.Code records of its sessions, and the gate before a push.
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
// So Widal.Code reads the first one. "widal connect" makes this tool agy's status line command
// (keeping a command the person had, and agy's own status line). On every run it writes one line
// to ~/.widal/antigravity/<conversation id>.jsonl when the tokens of the conversation grew. The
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
import { spawnSync } from 'node:child_process'
import { appendFileSync, closeSync, existsSync, fstatSync, mkdirSync, openSync, readFileSync, readSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { config, readJson, saveConfig, writeJson } from './config.mjs'
import { agyConfigDir, agyDir, home } from './paths.mjs'

/** The folder where Widal.Code writes what it records of agy's sessions. */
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
    const r = spawnSync('git', ['-C', cwd, 'rev-parse', '--abbrev-ref', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 1500 })
    const b = r.status === 0 ? r.stdout.trim() : ''
    return b && b !== 'HEAD' && b.length <= 250 && !/[\s\x00-\x1f]/.test(b) ? b : undefined
  } catch {
    return undefined
  }
}

/** Whether agy sends its requests to the Gemini API with a key: settings.json says "modelProvider": "gemini". */
function onApiKey(env) {
  const s = readJson(join(agyDir(env), 'settings.json'), {})
  return s?.modelProvider === 'gemini' && !!env.GEMINI_API_KEY
}

/**
 * The line that Widal.Code keeps of one status line JSON, or undefined when there is nothing to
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
  const line = { ts: now, conv, m, ef, tier, api: onApiKey(env) ? 1 : 0, tin, tout }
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
  mkdirSync(dir, { recursive: true })
  appendFileSync(file, `${JSON.stringify(line)}\n`)
  return line
}

/**
 * The command that agy runs for its status line ("widal antigravity-statusline"). It records the
 * JSON, then runs the status line command the person had before "widal connect", with the same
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
  const before = cfg.antigravity?.statusLineBefore?.command
  if (typeof before !== 'string' || !before) return ''
  const r = spawnSync('sh', ['-c', before.replace(/^~(?=\/)/, env.HOME ?? '')], { input: raw, encoding: 'utf8', timeout: 4000, stdio: ['pipe', 'pipe', 'ignore'] })
  return typeof r.stdout === 'string' ? r.stdout : ''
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
  const reason = pushQuestion(command, cwd, { cfg })
  return reason ? { decision: 'force_ask', reason } : undefined
}

// ---------------------------------------------------------------------------------------------
// The setup in agy: "widal connect" and "widal disconnect".

/** The name of this tool's entry in agy's hooks.json. */
export const HOOK_NAME = 'widal-push-gate'

const settingsFile = (env) => join(agyDir(env), 'settings.json')
const hooksFile = (env) => join(agyConfigDir(env), 'hooks.json')
const quoted = (bin) => (/^[A-Za-z0-9_./~-]+$/.test(bin) ? bin : `"${bin.replace(/(["\\$`])/g, '\\$1')}"`)
const ours = (command) => typeof command === 'string' && / antigravity-statusline$/.test(command)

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
 * Sets this tool up in agy: its status line command and the gate before a push. Returns the
 * sentences to print. Nothing is done when agy's folder is not there, and a file that is not plain
 * JSON is left as it is.
 */
export function connectAgy(bin, { env = process.env } = {}) {
  if (!agyThere(env)) return []
  const out = []
  const s = objectFile(settingsFile(env))
  if (!s) out.push(`Antigravity CLI: ${settingsFile(env)} is not plain JSON, so its status line was not set. Its sessions are not counted until it is.`)
  else if (!ours(s.statusLine?.command)) {
    const before = s.statusLine && typeof s.statusLine === 'object' && typeof s.statusLine.command === 'string' ? s.statusLine : undefined
    if (before) {
      const c = config()
      saveConfig({ ...c, antigravity: { ...c.antigravity, statusLineBefore: before } })
    }
    s.statusLine = { type: 'command', command: `${quoted(bin)} antigravity-statusline`, stack_with_default: before ? !!before.stack_with_default : true }
    mkdirSync(agyDir(env), { recursive: true })
    writeJson(settingsFile(env), s)
    out.push(`Antigravity CLI: set its status line command, which records the tokens of each session${before ? `, and runs your own command (${before.command}) as before` : ''}.`)
  } else out.push('Antigravity CLI: its status line command was already set.')
  const h = objectFile(hooksFile(env))
  if (!h) out.push(`Antigravity CLI: ${hooksFile(env)} is not plain JSON, so the gate before a push was not added: agy does not ask before a push.`)
  else {
    const want = { PreToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: `${quoted(bin)} hook antigravity-push-gate`, timeout: 5 }] }] }
    if (JSON.stringify(h[HOOK_NAME]) !== JSON.stringify(want)) {
      h[HOOK_NAME] = want
      mkdirSync(agyConfigDir(env), { recursive: true })
      writeJson(hooksFile(env), h)
      out.push('Antigravity CLI: added the gate before a push to its hooks.')
    }
  }
  return out
}

/** Takes this tool out of agy again, and puts back the status line command the person had. Returns whether anything changed. */
export function disconnectAgy({ env = process.env } = {}) {
  let changed = false
  const s = objectFile(settingsFile(env))
  if (s && ours(s.statusLine?.command)) {
    const c = config()
    const before = c.antigravity?.statusLineBefore
    if (before) s.statusLine = before
    else delete s.statusLine
    writeJson(settingsFile(env), s)
    if (c.antigravity) {
      delete c.antigravity.statusLineBefore
      saveConfig(c)
    }
    changed = true
  }
  const h = objectFile(hooksFile(env))
  if (h && Object.hasOwn(h, HOOK_NAME)) {
    delete h[HOOK_NAME]
    writeJson(hooksFile(env), h)
    changed = true
  }
  return changed
}
