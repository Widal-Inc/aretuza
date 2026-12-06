// Classes: sessions with a fixed role that the sessions board starts in a new terminal tab, such as a
// Judge that reviews a change and reads only, or an Enricher that turns a request into a spec. Each
// class is a JSON file with its own system prompt, first prompt, permission rules, model and look.
//
// Classes come from three places, and a later one changes an earlier one:
//   1. built in: src/classes/<id>.json, shipped with this tool;
//   2. the person's own: <tool folder>/classes/<id>.json;
//   3. the team's: <repo>/.aretuza/classes/<id>.json, committed to the project. A team file comes from a
//      repository, so it counts only once the person has trusted that file (kept by repo and file hash in
//      <tool folder>/classes-trust.json); any change to the file asks again.
// A file with an id that is already there changes only the fields it sets: its allow and deny lists are
// added to the earlier lists, so a deny list never gets shorter. The person's own file always keeps its
// deny rules, its cheaper model and its "disabled", even where the team file otherwise wins.
//
// How a class reaches Claude Code: --setting-sources "" (an empty value) starts it without the person's
// settings files (user, project and local), --append-system-prompt-file adds the class's prompt to Claude
// Code's own (nothing is replaced), --permission-mode sets how it asks, and --allowedTools and
// --disallowedTools set what it may do. Because no settings file loads, the only allow rules are the class's
// own, so in dontAsk mode an allow rule for some paths is the whole edit fence. This is on purpose: the
// person's hooks, allow rules and other settings do not apply inside a class session. Deny rules still win
// over every allow rule. The board adds the ALWAYS rules to every class after the files are merged, and no
// file removes them.
//
// A class can also run on Codex (agents.codex: model, effort, sandbox, approval, search) and, when it edits
// files, on Antigravity CLI (agents.gemini: model, effort, mode). Neither has rules per path, so on those agents
// the class's instructions name the files it may change, and the card says so. Antigravity CLI has no read-only
// mode the board can set, so a class that reads only never runs on it. On Codex a class that reads only always
// runs in the read-only sandbox.
//
// No rule may hold "!" at the start of its pattern. Claude Code does not read "Edit(!docs/**)" after
// "Edit(**)" in a deny list as an exception: tried on 3 Dec 2026 (Claude Code 2.1.335), that pair refused the
// edits inside docs/ too.
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { CODEX_MODEL, GEMINI_LEVELS, GEMINI_MODEL, LEVELS } from './agents.mjs'
import { ROOT } from './app.mjs'
import { isTier } from './model-tiers.mjs'
import { home } from './paths.mjs'

/** No class may push, merge, release, use cloud tools, delete in bulk, or read keys and secrets. */
export const ALWAYS = [
  'Bash(git push *)', 'Bash(git reset --hard *)', 'Bash(git clean *)', 'Bash(rm -rf *)', 'Bash(rm -fr *)',
  'Bash(gh pr merge *)', 'Bash(gh pr checkout *)', 'Bash(gh release *)', 'Bash(gh secret *)',
  'Bash(gh workflow run *)', 'Bash(gh repo delete *)', 'Bash(npm publish *)',
  'Bash(aws *)', 'Bash(gcloud *)', 'Bash(az *)', 'Bash(kubectl *)', 'Bash(terraform *)', 'Bash(tofu *)', 'Bash(vercel *)',
  'Read(**/.env)', 'Read(**/.env.*)', 'Read(**/*.pem)', 'Read(**/*.key)',
  'Read(**/id_rsa*)', 'Read(**/id_ed25519*)', 'Read(~/.aws/**)', 'Read(~/.ssh/**)', 'Read(~/.config/gh/**)',
  'Read(~/.netrc)', 'Read(~/.npmrc)', 'Read(~/.aretuza/**)', 'Read(~/.widal/**)',
]
export const CLASS_ID = /^[a-z][a-z0-9-]{0,30}$/
// A model in a class file: a tier (strongest, everyday or fast), which always means the newest model of that tier
// the agent can use (model-tiers.mjs), or a fixed model name, which stays as it is.
const MODEL_NAME = /^(strongest|everyday|fast|haiku|sonnet|opus|fable|claude-[a-z0-9][a-z0-9.-]{0,60})$/
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
/** Codex's sandboxes and approvals a class may use: never danger-full-access, never a bypass. */
export const CODEX_SANDBOXES = ['read-only', 'workspace-write']
export const CODEX_APPROVALS = ['on-request', 'never']
/** Antigravity CLI's modes a class may use: never auto, which runs commands without asking, and never a bypass. */
export const GEMINI_MODES = ['accept-edits', 'plan']
/** The permission modes a class may use. Never bypassPermissions: a class always has a fence. */
export const MODES = ['default', 'acceptEdits', 'plan', 'dontAsk', 'auto']
// A permission rule as Claude Code writes it: a tool name (with * in an MCP name), and a pattern in brackets.
// It never starts with "-", so that no rule can be read as one more flag on the command line.
const RULE = /^[A-Za-z_*][\w*.-]{0,120}(\([^()\n\r\u0000]{1,280}\))?$/
// The first word of a Bash rule's pattern: the name of a program or a path to one, such as npm, node or
// ./scripts/check.sh. Letters, digits, ".", "_", "-" and "/" only, at least one letter or digit, not starting
// with "-". It may end with ":*", Claude Code's older way to write "and any words after it" (git:*).
const COMMAND_WORD = /^(?!-)(?=[^:]*[A-Za-z0-9])[A-Za-z0-9._/-]+(:\*)?$/
/**
 * Whether an allow rule would let a class run any command at all, so that no class may carry it: a bare Bash,
 * a tool name with * in it (other than an MCP tool's, such as mcp__github__*), or a Bash rule whose pattern
 * does not start with the name of a program, such as Bash(*), Bash(* *), Bash(:*) or Bash( foo), or one that
 * starts with ** and a slash.
 */
export function openRule(rule) {
  const m = String(rule).match(/^([^(]*)(?:\((.*)\))?$/s)
  if (!m) return true
  const [, tool, pattern] = m
  if (tool.includes('*') && !tool.startsWith('mcp__')) return true
  if (!/^bash$/i.test(tool)) return false
  // No pattern, or one that starts with a space (Bash( foo)), names no program.
  if (pattern == null || /^\s/.test(pattern)) return true
  const words = pattern.trim().split(/\s+/)
  if (!COMMAND_WORD.test(words[0])) return true
  const program = words[0].replace(/:\*$/, '').split('/').pop().toLowerCase()
  // A shell or a wrapper runs whatever comes after it, so it never goes in an allow rule, with any words.
  if (WRAPPERS.has(program)) return true
  // An interpreter followed straight by "*" runs any code (python -c, node -e); one with a fixed first word,
  // such as node --test * or python -m pytest *, stays allowed.
  if (INTERPRETERS.has(program.replace(/[\d.]+$/, '')) && (words.length === 1 ? /:\*$/.test(words[0]) : words[1] === '*')) return true
  return false
}
// Programs that run another command given to them, so an allow rule naming one allows any command.
const WRAPPERS = new Set(['bash', 'sh', 'zsh', 'fish', 'dash', 'ksh', 'csh', 'tcsh', 'env', 'sudo', 'su', 'doas', 'xargs', 'eval', 'exec', 'command', 'builtin', 'nohup', 'nice', 'timeout', 'time', 'watch', 'script', 'osascript', 'open', 'find', 'parallel', 'ssh'])
// Programs that run code given as an argument (python -c, node -e, perl -e, ruby -e).
const INTERPRETERS = new Set(['python', 'node', 'ruby', 'perl', 'php', 'deno', 'bun', 'lua', 'tclsh', 'npx', 'pnpx', 'bunx', 'uvx'])
/** A command the person or a team lets a class run without asking, such as Bash(npm run check *). */
export const isCheckRule = (r) => typeof r === 'string' && /^Bash\([^()\n\r\u0000]{1,200}\)$/.test(r) && !openRule(r)
// A rule whose pattern starts with "!": Claude Code does not read it as an exception (see the top of the file).
const NOT_RULE = /\(!/
const PLACEHOLDER = /\{([a-z_]+)\}/g
const COLOR = /^#[0-9a-fA-F]{6}$/

const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return null } }
const has = (v) => (Array.isArray(v) ? v.length > 0 : v != null && String(v).trim() !== '')
const union = (...lists) => [...new Set(lists.flat().filter((x) => typeof x === 'string'))]
const clone = (o) => JSON.parse(JSON.stringify(o))
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1)
/** A class's model in words: a tier is "the strongest model", any other model its own name. */
export const modelWords = (m) => (isTier(m) ? `the ${String(m).toLowerCase()} model` : cap(m))

// ---- where the files are
export const builtInDir = () => join(ROOT, 'src', 'classes')
export const personDir = () => join(home(), 'classes')
export const teamDir = (repo) => join(repo, '.aretuza', 'classes')
const trustFile = () => join(home(), 'classes-trust.json')
export const recordsFile = () => join(home(), 'ui-classes.json')
export const runDir = () => join(home(), 'classes', 'run')

/** The class files of one folder: id -> { file, data, hash }, and the files that could not be used, with why. */
export function readClassDir(dir) {
  const out = new Map(), errors = []
  let names = []
  try { names = readdirSync(dir).filter((f) => f.endsWith('.json')).sort() } catch { return { classes: out, errors } }
  for (const name of names) {
    const file = join(dir, name)
    try {
      if (statSync(file).size > 200_000) throw new Error('the file is larger than 200 KB')
      const text = readFileSync(file, 'utf8')
      const data = JSON.parse(text)
      if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('it is not a JSON object')
      if (!CLASS_ID.test(String(data.id))) throw new Error('its id is not a short name in small letters')
      if (`${data.id}.json` !== name) throw new Error(`its id "${data.id}" is not its file name`)
      out.set(data.id, { file, name, data, hash: createHash('sha256').update(text).digest('hex') })
    } catch (e) { errors.push({ file, error: e.message }) }
  }
  return { classes: out, errors }
}

// ---- merging
function mergeInputs(lower = [], upper = []) {
  const out = lower.map((i) => ({ ...i }))
  for (const u of Array.isArray(upper) ? upper : []) {
    if (!u || typeof u.name !== 'string') continue
    const at = out.findIndex((i) => i.name === u.name)
    if (at >= 0) out[at] = { ...out[at], ...u }
    else out.push({ ...u })
  }
  return out
}
function mergeClaude(lower = {}, upper = {}) {
  const out = { ...lower, ...upper }
  for (const k of ['allow', 'deny', 'allowWhenWeb']) out[k] = union(lower[k] || [], upper[k] || [])
  if (lower.modelRule || upper.modelRule) out.modelRule = { ...(lower.modelRule || {}), ...(upper.modelRule || {}) }
  return out
}
/** A class with the fields of a later file on top: lists of rules are added to, never replaced. */
export function mergeClass(lower, upper) {
  if (!lower) return clone(upper)
  const out = clone(lower)
  for (const [k, v] of Object.entries(upper)) {
    if (k === 'id' || k === 'schema') continue
    if (k === 'agents') {
      out.agents = { ...(out.agents || {}) }
      if (v?.claude) out.agents.claude = mergeClaude(out.agents.claude, v.claude)
      if (v?.codex) out.agents.codex = { ...(out.agents.codex || {}), ...v.codex }
      if (v?.gemini) out.agents.gemini = { ...(out.agents.gemini || {}), ...v.gemini }
    } else if (k === 'inputs') out.inputs = mergeInputs(out.inputs, v)
    else if (k === 'look') out.look = { ...(out.look || {}), ...v }
    else if (k === 'hub' && v && typeof v === 'object' && out.hub && typeof out.hub === 'object') out.hub = { ...out.hub, ...clone(v) }
    else out[k] = clone(v)
  }
  return out
}
// The models from the cheapest to the dearest, by their list prices in prices.mjs.
const PRICE_ORDER = ['haiku', 'sonnet', 'opus', 'fable']
// The Claude family a tier means on Claude Code.
const TIER_FAMILY = { strongest: 'opus', everyday: 'sonnet', fast: 'haiku' }
/** The family of a model name: haiku, sonnet, opus, fable, openai for a Codex model, or null. A tier counts as its Claude family. */
export function familyOf(model) {
  const m = String(model || '').toLowerCase()
  if (TIER_FAMILY[m]) return TIER_FAMILY[m]
  for (const f of PRICE_ORDER) if (m.includes(f)) return f
  if (/(^|[^a-z])(gpt|codex|o\d)/.test(m)) return 'openai'
  if (/gemini/.test(m)) return 'gemini'
  return null
}
const dearer = (a, b) => PRICE_ORDER.indexOf(familyOf(a)) > PRICE_ORDER.indexOf(familyOf(b))

// ---- trust in a repo's own classes
const trustAll = () => readJson(trustFile()) || {}
/** Whether the person trusts this file of this repo, as it is now. */
export const trusted = (repo, entry) => trustAll()[repo]?.[entry.name] === entry.hash
/** Trusts the given files of a repo, each by the hash the person was shown: a file that changed since then stays untrusted. */
export function trustTeam(repo, entries) {
  const t = trustAll()
  t[repo] = { ...(t[repo] || {}) }
  for (const e of entries) t[repo][e.name] = e.hash
  mkdirSync(home(), { recursive: true })
  writeFileSync(trustFile(), JSON.stringify(t, null, 2))
}

/** A rule in plain words, for the card and the trust notice. */
export function ruleWords(r) {
  const m = String(r).match(/^(\w+)\((.*)\)$/)
  if (!m) return r === 'WebSearch' || r === 'WebFetch' ? 'search and read web pages' : r === 'Edit' || r === 'Write' ? 'edit or write any file' : `use ${r}`
  const [, tool, arg] = m
  if (tool === 'Bash') return `run ${arg.replace(/( \*|:\*)$/, '')}`
  if (tool === 'Edit') return `edit ${arg}`
  if (tool === 'Write') return `create or write ${arg}`
  if (tool === 'Read') return `read ${arg}`
  return `use ${r}`
}
const MODE_WORDS = {
  default: 'it asks you before edits and before commands outside its rules',
  acceptEdits: 'it edits files without asking, and asks before other commands',
  plan: 'it only plans, and changes nothing until you agree',
  dontAsk: 'anything outside its rules is refused without asking you',
  auto: 'Claude Code decides by itself which steps to ask you about',
}
// Fields that say what a class is for and how it looks, not what it may do: the notice names them together.
const ABOUT = {
  purpose: 'what the class is for', useWhen: 'when to use it', notFor: 'what it is not for', target: 'what it works on',
  lesson: 'the lesson it links to', alsoLessons: 'the other lessons it links to', unlock: 'the lessons after which the board suggests it',
  handsBack: 'what it hands back', ends: 'how it ends its turn', look: 'how it looks in the tower', version: 'its version number',
}
const TYPE_WORDS = { list: 'a list of commands it may run without asking', boolean: 'a tick box' }
// Two values are the same when they hold the same: the order of the fields does not count, and an empty list
// or object counts as none, because merging adds empty lists.
function plain(v) {
  if (Array.isArray(v)) return v.length ? v.map(plain) : null
  if (v && typeof v === 'object') {
    const o = {}
    for (const k of Object.keys(v).sort()) { const p = plain(v[k]); if (p !== null) o[k] = p }
    return Object.keys(o).length ? o : null
  }
  return v ?? null
}
const same = (a, b) => JSON.stringify(plain(a)) === JSON.stringify(plain(b))
const brief = (v) => { const t = typeof v === 'string' ? v : JSON.stringify(v); return t.length > 120 ? `${t.slice(0, 117)}...` : t }
const andList = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)
/** The rules a default value of an input brings in, where a rule of the class holds that input's placeholder. */
function rulesFromDefault(cl, input) {
  const v = input.default
  const tag = `{${input.name}}`
  const fill = (rules) => (rules || []).flatMap((r) => {
    if (r === tag) return (Array.isArray(v) ? v : [v]).filter((x) => x != null && x !== '').map(String)
    if (!String(r).includes(tag) || v == null || typeof v === 'boolean') return []
    return [String(r).split(tag).join(Array.isArray(v) ? v.join(', ') : String(v))]
  })
  return [...fill(cl.allow), ...(input.name === 'web' ? (v === true ? cl.allowWhenWeb || [] : []) : fill(cl.allowWhenWeb))]
}
/**
 * What a repo's file changes in a class, in plain words, for the person to read before they trust it. `before`
 * is the class the file builds on (the built-in and the person's own, merged), or nothing for a class of the
 * repo's own; `mine` is the person's own file, whose cheaper model and "disabled" stay. Every field whose value
 * differs once the file is merged on top is named: the allow, deny and web rules, the model, the effort, the
 * permission mode, the prompts, the inputs and their defaults, and any field the board does not know. The
 * notice says that nothing changes only when the merged class is the same as before.
 */
export function teamChanges(before, file, { mine = null } = {}) {
  const fresh = !before
  const was = before || { agents: { claude: {} }, inputs: [] }
  const after = mergeClass(before, file)
  const name = after.name || file.id
  const also = fresh ? '' : ' also'
  const out = fresh ? [`This repo adds a class of its own: ${name}.`] : []
  const unknown = []

  // What it may do: the rules, the model and how it asks.
  const c = after.agents?.claude || {}, w = was.agents?.claude || {}
  const inputLabel = (n) => (after.inputs || []).find((i) => i?.name === n)?.label || n
  const words = (rules) => union(rules.map((r) => { const p = String(r).match(/^\{([a-z_]+)\}$/); return p ? `run the commands given in "${inputLabel(p[1])}"` : ruleWords(r) })).join(', ')
  const added = (k) => (Array.isArray(c[k]) ? c[k] : []).filter((r) => !(w[k] || []).includes(r))
  // The web rules count whenever web access is on, which is always for a class without a "web" input.
  const hasWeb = (after.inputs || []).some((i) => i?.name === 'web')
  const allow = [...added('allow'), ...(hasWeb ? [] : added('allowWhenWeb'))]
  if (allow.length) out.push(`${fresh ? 'It' : `This repo changes the ${name}: it`} may${also} ${words(allow)} without asking.`)
  const web = hasWeb ? added('allowWhenWeb') : []
  if (web.length) out.push(`When web access is on, it may${also} ${words(web)} without asking.`)
  const deny = added('deny').filter((r) => !(fresh && ALWAYS.includes(r)))
  if (deny.length) out.push(`It may not ${words(deny)}.`)
  if (!same(w.model, c.model)) {
    const keep = mine?.agents?.claude?.model
    out.push(keep && c.model && dearer(c.model, keep)
      ? `It asks for ${modelWords(c.model)}, but your own file picks ${modelWords(keep)}, which costs less, so ${modelWords(keep)} stays.`
      : `It runs on ${modelWords(c.model)}${w.model ? ` instead of ${modelWords(w.model)}` : ''}.`)
  }
  if (!same(w.effort, c.effort)) out.push(`Its effort is ${c.effort ?? 'the model\'s default'}${w.effort ? ` instead of ${w.effort}` : ''}.`)
  if (!same(w.permissionMode, c.permissionMode)) out.push(`Its permission mode is ${c.permissionMode}${w.permissionMode ? ` instead of ${w.permissionMode}` : ''}${MODE_WORDS[c.permissionMode] ? `: ${MODE_WORDS[c.permissionMode]}` : ''}.`)
  if (!same(w.modelRule, c.modelRule)) {
    const r = c.modelRule || {}
    out.push(`It changes how the ${name} picks its model: ${r.differentFromTarget ? 'another model than the one that wrote the change' : 'not by the model that wrote the change'}${Array.isArray(r.order) && r.order.length ? `, from ${r.order.join(', ')} in this order` : ''}.`)
  }
  for (const k of Object.keys({ ...w, ...c })) {
    if (['allow', 'allowWhenWeb', 'deny', 'model', 'effort', 'permissionMode', 'modelRule'].includes(k) || same(w[k], c[k])) continue
    unknown.push(`"${k}" for Claude Code (now ${brief(c[k])})`)
  }
  for (const [k, label] of [['codex', 'Codex'], ['gemini', 'Antigravity CLI (Gemini)']]) {
    const x = after.agents?.[k] || {}, wx = was.agents?.[k] || {}
    const changed = Object.keys({ ...wx, ...x }).filter((f) => !same(wx[f], x[f]))
    if (changed.length) out.push(`It changes the settings for ${label} (${changed.map((f) => `${f}: ${brief(x[f])}`).join(', ')}).`)
  }
  for (const k of Object.keys({ ...(was.agents || {}), ...(after.agents || {}) })) if (!['claude', 'codex', 'gemini'].includes(k) && !same(was.agents?.[k], after.agents?.[k])) unknown.push(`"agents.${k}"`)

  // The inputs: a default value goes into the rules that hold its placeholder.
  const wasInputs = new Map((Array.isArray(was.inputs) ? was.inputs : []).map((i) => [i?.name, i]))
  for (const i of Array.isArray(after.inputs) ? after.inputs : []) {
    if (!i || typeof i.name !== 'string') continue
    const o = wasInputs.get(i.name)
    if (same(o, i)) continue
    const label = `"${i.label || i.name}"`
    if (!o && !fresh) out.push(`It adds the input ${label}.`)
    for (const k of Object.keys({ ...(o || {}), ...i })) {
      if (k === 'name' || same(o?.[k], i[k])) continue
      if (k === 'default') {
        const v = i.default
        out.push(v == null ? `The input ${label} has no default now.` : `The input ${label} now defaults to ${typeof v === 'boolean' ? (v ? 'on' : 'off') : `"${brief(Array.isArray(v) ? v.join(', ') : v)}"`}.`)
        const opened = rulesFromDefault(c, i)
        if (opened.length) out.push(`With that default, it may${also} ${words(opened)} without asking.`)
      } else if (k === 'type') out.push(`The input ${label} is ${TYPE_WORDS[i.type] || `of the kind "${brief(i.type)}"`} now.`)
      else if (!o) continue // the label, hint and "required" of a new input are part of the form only
      else if (k === 'required') out.push(`The input ${label} is ${i.required ? 'needed' : 'optional'} now.`)
      else if (k === 'label' || k === 'hint') out.push(`It changes the ${k} of the input "${o.label || i.name}".`)
      else unknown.push(`"${k}" of the input ${label} (now ${brief(i[k])})`)
    }
  }

  // The other fields.
  const about = []
  for (const k of Object.keys({ ...was, ...after })) {
    if (['id', 'schema', 'agents', 'inputs'].includes(k) || same(was[k], after[k])) continue
    if (k === 'name') { if (!fresh) out.push(`It renames the ${was.name} to ${after.name}.`) }
    else if (k === 'disabled') {
      if (after.disabled) out.push(`This repo hides the ${name}.`)
      else if (was.disabled) out.push(`This repo shows the ${name} again${mine?.disabled ? ', but your own file keeps it hidden' : ''}.`)
    } else if (k === 'agent') out.push(`It starts on ${AGENT_NAMES[after.agent] || brief(after.agent)}${was.agent ? ` instead of ${AGENT_NAMES[was.agent] || brief(was.agent)}` : ' instead of Claude Code'} unless you pick another agent.`)
    else if (k === 'maxRounds') out.push(`It allows ${brief(after.maxRounds)} rounds${was.maxRounds ? ` instead of ${was.maxRounds}` : ''}.`)
    else if (k === 'systemPrompt') out.push(fresh ? 'It has its own instructions, shown below.' : `It replaces the ${name}'s instructions with its own, shown below.`)
    else if (k === 'firstPrompt') out.push(fresh ? 'It has its own first prompt, shown below.' : `It replaces the ${name}'s first prompt with its own, shown below.`)
    else if (ABOUT[k]) about.push(ABOUT[k])
    else unknown.push(`"${k}" (now ${brief(after[k])})`)
  }
  if (about.length) out.push(`It${fresh ? ' sets' : ' also changes'} ${andList(about)}.`)
  if (unknown.length) out.push(`It changes ${andList(unknown)}, which the board cannot describe.`)
  if (out.length === (fresh ? 1 : 0)) out.push(same(after, was) ? `This repo's file changes nothing in the ${name}.` : `This repo changes the ${name} in a way the board cannot describe.`)
  return out
}
/** The prompts a repo's file brings, in full, for the trust notice: [{ label, text }]. */
export function teamTexts(before, file) {
  const after = mergeClass(before, file)
  return [['systemPrompt', 'Its instructions'], ['firstPrompt', 'Its first prompt']]
    .filter(([k]) => typeof after[k] === 'string' && after[k] !== before?.[k])
    .map(([k, label]) => ({ label, text: after[k].slice(0, 20000) }))
}

// ---- checking a class against the base rules
const textOk = (v, n) => typeof v === 'string' && v.length > 0 && v.length <= n
function checkLook(look) {
  if (!look || typeof look !== 'object') return null
  const rowsOk = (rows, w) => Array.isArray(rows) && rows.length > 0 && rows.length <= 24 && rows.every((r) => typeof r === 'string' && r.length === (w ?? rows[0].length) && r.length <= 24 && /^[A-Za-z.]+$/.test(r))
  const colorsOk = (c) => c && typeof c === 'object' && Object.entries(c).every(([k, v]) => /^[A-Za-z]$/.test(k) && COLOR.test(v))
  if (!Array.isArray(look.robe) || look.robe.length !== 3 || !look.robe.every((c) => COLOR.test(c))) return null
  const out = { robe: look.robe }
  if (look.hat && rowsOk(look.hat.rows, 18) && look.hat.rows.length === 10 && colorsOk(look.hat.colors) && COLOR.test(look.hat.colors.H || '')) out.hat = { rows: look.hat.rows, colors: look.hat.colors }
  if (COLOR.test(look.hair || '')) out.hair = look.hair
  const it = look.item
  if (it && rowsOk(it.rows) && colorsOk(it.colors) && Array.isArray(it.grip) && it.grip.length === 2 && it.grip.every((n) => Number.isInteger(n) && n >= 0 && n < 24)) out.item = { rows: it.rows, colors: it.colors, grip: it.grip, front: !!it.front, name: String(it.name || '').slice(0, 80) }
  if (look.emblem && rowsOk(look.emblem.rows, 6) && look.emblem.rows.length === 7) out.emblem = { rows: look.emblem.rows }
  if (look.deskProp) out.deskProp = { name: String(look.deskProp.name || '').slice(0, 80) }
  return out
}
/**
 * The class if it keeps the base rules, else an error that says which one it breaks: no bypass of the
 * permissions, no rule that allows any command (in its allow lists and in the default commands of its inputs),
 * no rule with "!" at the start of its pattern, only rules Claude Code can read, a known model and effort.
 */
export function checkClass(c) {
  const no = (why) => { throw new Error(`The class "${c?.id}" cannot be used: ${why}.`) }
  if (!c || typeof c !== 'object') no('it is empty')
  if (!CLASS_ID.test(String(c.id))) no('its id is not a short name in small letters')
  if (!textOk(c.name, 40)) no('it has no name of at most 40 characters')
  const cl = c.agents?.claude
  if (!cl || typeof cl !== 'object') no('it has no settings for Claude Code')
  if (cl.permissionMode === 'bypassPermissions' || cl.dangerouslySkipPermissions) no('it would skip every permission check')
  if (!MODES.includes(cl.permissionMode)) no(`its permission mode is not one of ${MODES.join(', ')}`)
  if (!MODEL_NAME.test(String(cl.model))) no('its model is not a tier (strongest, everyday or fast) or a model name such as sonnet or opus')
  if (cl.effort != null && !EFFORTS.includes(cl.effort)) no(`its effort is not one of ${EFFORTS.join(', ')}`)
  for (const k of ['allow', 'deny', 'allowWhenWeb']) {
    if (cl[k] == null) continue
    if (!Array.isArray(cl[k]) || cl[k].length > 400) no(`its ${k} list is not a list`)
    for (const r of cl[k]) {
      const filled = String(r).replace(PLACEHOLDER, 'x')
      if (typeof r !== 'string' || !(RULE.test(filled) || /^\{[a-z_]+\}$/.test(r))) no(`"${String(r).slice(0, 60)}" is not a permission rule`)
      if (NOT_RULE.test(r)) no(`the rule "${r.slice(0, 60)}" starts its pattern with "!", which Claude Code does not read as an exception`)
      if (k !== 'deny' && openRule(filled)) no(`its allow list lets it run any command ("${r.slice(0, 60)}"): a Bash rule must start with the name of a program`)
    }
  }
  // The commands an input lets it run without asking, such as the Builder's checks, follow the same rule.
  for (const i of Array.isArray(c.inputs) ? c.inputs : []) {
    if (!i || !(i.name === 'checks' || i.type === 'list') || i.default == null) continue
    const list = (Array.isArray(i.default) ? i.default : String(i.default).split('\n')).map((x) => String(x).trim()).filter(Boolean)
    const bad = list.find((r) => !isCheckRule(r))
    if (bad !== undefined) no(`the default of its input "${i.name}" holds "${bad.slice(0, 60)}", which is not a command rule that starts with the name of a program`)
  }
  if (cl.modelRule?.order && !(Array.isArray(cl.modelRule.order) && cl.modelRule.order.every((m) => MODEL_NAME.test(String(m))))) no('its model order names something that is not a model')
  if (c.agent != null && !['claude', 'codex', 'gemini'].includes(c.agent)) no('its agent is not one of claude, codex, gemini')
  if (c.agent && c.agent !== 'claude' && !c.agents?.[c.agent]) no(`it starts on ${c.agent} but has no settings for it`)
  // Codex and Antigravity CLI: known values only, never a mode that skips the person's approval or the sandbox.
  const x = c.agents?.codex
  if (x != null) {
    if (typeof x !== 'object' || Array.isArray(x)) no('its settings for Codex are not an object')
    if (!CODEX_MODEL.test(String(x.model)) && !isTier(x.model)) no('its Codex model is not a tier (strongest, everyday or fast) or an OpenAI model name such as gpt-6-astra')
    if (x.effort != null && !LEVELS.includes(x.effort)) no(`its Codex effort is not one of ${LEVELS.join(', ')}`)
    if (!CODEX_SANDBOXES.includes(x.sandbox)) no(`its Codex sandbox is not one of ${CODEX_SANDBOXES.join(', ')}`)
    if (!CODEX_APPROVALS.includes(x.approval)) no(`its Codex approval is not one of ${CODEX_APPROVALS.join(', ')}`)
    if (readsOnly(c) && x.sandbox !== 'read-only') no('it reads only, so on Codex its sandbox must be read-only')
  }
  const g = c.agents?.gemini
  if (g != null) {
    if (typeof g !== 'object' || Array.isArray(g)) no('its settings for Antigravity CLI are not an object')
    if (readsOnly(c)) no('it reads only, and Antigravity CLI has no read-only mode the board can set')
    if (!GEMINI_MODEL.test(String(g.model)) && !isTier(g.model)) no('its Gemini model is not a tier (strongest, everyday or fast) or a model name such as gemini-4-hydrogen')
    const levels = GEMINI_LEVELS[g.model] || LEVELS
    if (g.effort != null && !levels.includes(g.effort)) no(`its Gemini effort is not one of ${levels.join(', ')}`)
    if (!GEMINI_MODES.includes(g.mode)) no(`its Antigravity CLI mode is not one of ${GEMINI_MODES.join(', ')}`)
  }
  if (!textOk(c.systemPrompt, 12000)) no('it has no system prompt of at most 12,000 characters')
  if (!textOk(c.firstPrompt, 8000)) no('it has no first prompt of at most 8,000 characters')
  if (c.maxRounds != null && !(Number.isInteger(c.maxRounds) && c.maxRounds >= 1 && c.maxRounds <= 9)) no('its rounds are not a number from 1 to 9')
  // What it does on a hub: whether the hub can run it, why not, what it hands back there and the files it may change.
  const hb = c.hub
  if (hb != null) {
    if (typeof hb !== 'object' || Array.isArray(hb)) no('its settings for the hub are not an object')
    if (typeof hb.offered !== 'boolean') no('its settings for the hub do not say whether the hub runs it ("offered": true or false)')
    for (const k of ['why', 'delivers', 'needs']) if (hb[k] != null && !textOk(hb[k], 400)) no(`its hub "${k}" is not a text of at most 400 characters`)
    if (hb.writes != null && !(Array.isArray(hb.writes) && hb.writes.length <= 20 && hb.writes.every((p) => typeof p === 'string' && /^[\w*{}./-]{1,120}$/.test(p) && !p.startsWith('/') && !p.includes('..')))) no('its hub "writes" is not a list of paths inside the repository')
  }
  return c
}

/**
 * What a class does on the person's hub, where the hub's coder runs it from a Linear ticket: { offered, why,
 * delivers, needs, writes }. The hub starts each ticket from the default branch on GitHub and ends it with one pull
 * request, so a class that works on a change that is not merged yet is not offered there. A class file with no hub
 * settings (a person's or a team's own) is offered, with no limit on the files it may change.
 */
export function hubOf(c) {
  const hb = c?.hub
  if (!hb || typeof hb !== 'object') return { offered: true, why: null, delivers: 'a pull request with the change', needs: null, writes: [] }
  return { offered: hb.offered !== false, why: hb.offered === false ? String(hb.why || 'Your hub does not run this class.') : null, delivers: String(hb.delivers || 'a pull request with the change'), needs: hb.needs ? String(hb.needs) : null, writes: Array.isArray(hb.writes) ? hb.writes.map(String) : [] }
}

/** A class as the board uses it: the base rules added, its look checked, its source and version named. */
function finish(c, source) {
  const out = clone(c)
  out.source = source
  out.version = Number.isInteger(c.version) ? c.version : 1
  out.agents.claude.deny = union(ALWAYS, out.agents.claude.deny || [])
  out.agents.claude.allow = (out.agents.claude.allow || []).filter((r) => !openRule(String(r).replace(PLACEHOLDER, 'x')))
  out.look = checkLook(c.look)
  out.inputs = Array.isArray(out.inputs) ? out.inputs.filter((i) => i && /^[a-z_]{1,30}$/.test(String(i.name))) : []
  return out
}

/**
 * Every class for a folder: the built-in ones, the person's own on top, and the team's on top of those when
 * `repo` is given and the person trusts the team's file. Returns { classes: Map id -> class, team: { repo,
 * pending: [{ id, name, hash, changes, texts }] }, errors }. A pending file's hash is the one its notice
 * describes, and the one a trust must name. A class that breaks the base rules is left out, with why.
 */
export function loadClasses({ repo = null } = {}) {
  const errors = []
  const built = readClassDir(builtInDir())
  const person = readClassDir(personDir())
  errors.push(...built.errors, ...person.errors)
  const merged = new Map()
  const source = new Map()
  for (const [id, e] of built.classes) { merged.set(id, e.data); source.set(id, 'built-in') }
  for (const [id, e] of person.classes) { merged.set(id, mergeClass(merged.get(id), e.data)); source.set(id, 'person') }
  const team = { repo, pending: [] }
  if (repo) {
    const t = readClassDir(teamDir(repo))
    errors.push(...t.errors)
    for (const [id, e] of t.classes) {
      const mine = person.classes.get(id)?.data
      if (!trusted(repo, e)) {
        const before = merged.get(id)
        const changes = teamChanges(before, e.data, { mine })
        // A file that breaks a base rule says so on the notice: once trusted, the class would be left out.
        const next = mergeClass(before, e.data)
        if (!next.disabled) try { checkClass({ ...next, id }) } catch (err) { changes.push(err.message) }
        team.pending.push({ id, name: e.name, hash: e.hash, changes, texts: teamTexts(before, e.data) })
        continue
      }
      let c = mergeClass(merged.get(id), e.data)
      // The person's own file keeps its "disabled", its deny rules (added already) and its cheaper model.
      if (mine?.disabled) c.disabled = true
      const myModel = mine?.agents?.claude?.model
      if (myModel && c.agents?.claude?.model && dearer(c.agents.claude.model, myModel)) c.agents.claude.model = myModel
      merged.set(id, c)
      source.set(id, 'team')
    }
  }
  const classes = new Map()
  for (const [id, c] of merged) {
    if (c.disabled) continue
    try { classes.set(id, finish(checkClass({ ...c, id }), source.get(id))) } catch (e) { errors.push({ id, error: e.message }) }
  }
  return { classes, team, errors }
}

// ---- filling the templates
/** A short name for a file from a request: its first words in small letters, joined by hyphens. */
export function slugOf(text) {
  const s = String(text || '').toLowerCase().replace(/https?:\/\/\S+/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(Boolean).slice(0, 6).join('-').slice(0, 40).replace(/-+$/, '')
  return s || 'spec'
}
const asText = (v) => (Array.isArray(v) ? v.join(', ') : String(v))
/**
 * A template with its placeholders filled in. A line whose placeholders are all empty is left out; an empty
 * placeholder in a line that has others becomes `empty`. A value is put in once and never read again as a
 * template, so a value that holds "{task}" stays as it is.
 */
export function fillTemplate(text, values, empty = 'not given') {
  const out = []
  for (const line of String(text).split('\n')) {
    const names = [...line.matchAll(PLACEHOLDER)].map((m) => m[1])
    if (names.length && names.every((n) => !has(values[n]))) continue
    out.push(line.replace(PLACEHOLDER, (m, n) => (has(values[n]) ? asText(values[n]) : empty)))
  }
  return out.join('\n')
}
/** A list of rules with its placeholders filled in: a rule that is one placeholder for a list adds the list; a rule with an empty placeholder is dropped. */
export function fillRules(list, values) {
  const out = []
  for (const r of list || []) {
    const whole = String(r).match(/^\{([a-z_]+)\}$/)
    if (whole) { const v = values[whole[1]]; if (has(v)) out.push(...(Array.isArray(v) ? v : [v]).map(String)); continue }
    const names = [...String(r).matchAll(PLACEHOLDER)].map((m) => m[1])
    if (names.some((n) => !has(values[n]))) continue
    out.push(String(r).replace(PLACEHOLDER, (m, n) => asText(values[n])))
  }
  return union(out)
}

// ---- the model
/**
 * The model for a class. A reviewer (modelRule.differentFromTarget) runs on the first model of its order whose
 * family differs from the model that wrote the change; when that model is not known, the card asks.
 */
export function pickModel(c, targetModel, chosen = null) {
  const cl = c.agents.claude
  if (chosen) return { model: chosen, reason: 'You picked this model.', ask: false }
  const rule = cl.modelRule
  if (rule?.differentFromTarget) {
    const order = rule.order?.length ? rule.order : [cl.model]
    const fam = familyOf(targetModel)
    if (!fam) return { model: order[0], reason: `The board does not know which model wrote the change, so check that the ${c.name} runs on another one.`, ask: true }
    const m = order.find((x) => familyOf(x) !== fam) || cl.model
    const author = fam === 'openai' ? 'Codex' : cap(fam)
    return { model: m, reason: `The author ran on ${author}, so the ${c.name} runs on ${cap(m)}.`, ask: false }
  }
  return { model: cl.model, reason: isTier(cl.model) ? `The ${c.name} runs on the newest ${String(cl.model).toLowerCase()} model unless you pick another one.` : `The ${c.name} runs on ${cap(cl.model)} unless you pick another model.`, ask: false }
}
/** The effort for a model: Claude Haiku takes no effort level, so the flag is left out for it. */
export const effortFor = (model, effort) => (effort && familyOf(model) !== 'haiku' ? effort : null)

// ---- the command line
/** The session's display name: <class>-<project, at most 20 characters>-<4 hex characters>. */
export function sessionName(id, project, tail = randomBytes(2).toString('hex')) {
  const p = String(project || 'here').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20).replace(/-+$/, '') || 'here'
  return `${id}-${p}-${tail}`
}
/**
 * The rules of a class with its placeholders filled: { allow, deny }. Deny always starts with the ALWAYS rules.
 * Throws when a filled rule is not one rule, would allow any command, or starts its pattern with "!".
 */
export function rulesOf(c, values = {}, { web = values.web !== false } = {}) {
  const cl = c.agents.claude
  const allow = union(fillRules(cl.allow, values), web ? fillRules(cl.allowWhenWeb, values) : [])
  const deny = union(ALWAYS, fillRules(cl.deny, values))
  // A filled rule is still one rule: a value can never close the brackets and add a rule of its own.
  const bad = [...allow, ...deny].find((r) => !RULE.test(r))
  if (bad) throw new Error(`The rule "${bad.slice(0, 80)}" is not one permission rule once it is filled in.`)
  const open = allow.find(openRule)
  if (open) throw new Error(`The rule "${open.slice(0, 80)}" would let the class run any command: a Bash rule must start with the name of a program, such as Bash(npm test *).`)
  const not = [...allow, ...deny].find((r) => NOT_RULE.test(r))
  if (not) throw new Error(`The rule "${not.slice(0, 80)}" starts its pattern with "!", which Claude Code does not read as an exception.`)
  return { allow, deny }
}
/**
 * The flags that start a class in Claude Code, in the order the design checked. They start with
 * --setting-sources "" (an empty value), so that no settings file of the person or the project loads: the
 * class's own rules are the only allow rules, and the person's hooks and settings do not apply inside a class
 * session, on purpose; only the sign-in values of the person's own settings come back, with --settings and a
 * file of their own (settingsFile). They always end with --permission-mode <mode>, an option that takes one value, so the
 * first prompt that follows can never be read as one more item of --allowedTools or --disallowedTools, which
 * take a list.
 */
export function classArgs(c, { sessionId, name, model, effort, runFile, settingsFile = null, values = {}, web = values.web !== false }) {
  const { allow, deny } = rulesOf(c, values, { web })
  const args = ['--setting-sources', '']
  // The sign-in values of the person's own settings, and nothing else (signInSettings in agents.mjs).
  if (settingsFile) args.push('--settings', settingsFile)
  args.push('--session-id', sessionId, '-n', name, '--model', model)
  const e = effortFor(model, effort)
  if (e) args.push('--effort', e)
  args.push('--append-system-prompt-file', runFile)
  if (allow.length) args.push('--allowedTools', ...allow)
  args.push('--disallowedTools', ...deny)
  args.push('--permission-mode', c.agents.claude.permissionMode)
  return args
}

// ---- what a class may do, in plain words, read from its rules
const SETS = [
  [/^Bash\(git (log|show|diff|blame|merge-base|rev-parse|grep) /, 'read the git history and diffs'],
  [/^Bash\(git status /, 'see which files changed'],
  [/^Bash\(gh (pr|issue) (view|list|diff|checks) /, 'read pull requests and issues with gh'],
  [/^Bash\((npm test|npm run test|node --test|npx vitest|npx jest|npx playwright test|pytest|python -m pytest|go test|cargo test) /, 'run the tests'],
  [/^Bash\(git (add|commit) /, 'commit on the current branch'],
  [/^Bash\(git (switch -c|checkout -b) /, 'make a new branch'],
  [/^Bash\(gh pr comment /, 'post its report as one comment on the pull request'],
  [/^Bash\((npm run (check|lint|build|typecheck)|npx (tsc|eslint)) /, 'run the project\'s checks, linter and build'],
  [/^(WebSearch|WebFetch)$/, 'search and read web pages'],
  [/^Bash\((aretuza check|gitleaks|osv-scanner)/, 'run the security checks that are installed'],
]
const NOT = [
  [/^Bash\(git push \*\)$/, 'push'],
  [/^Bash\(gh pr merge \*\)$/, 'merge, release or publish'],
  [/^Bash\((aws|gcloud|az|kubectl|terraform|tofu|vercel) \*\)$/, 'use cloud command line tools (AWS, Google Cloud, Azure, Kubernetes, Terraform, Vercel)'],
  [/^Read\(.*(\.env|\.pem|\.key|id_rsa|id_ed25519|\.aws|\.ssh|\.netrc|\.npmrc|gh\/)/, 'read .env files, keys or your credential folders'],
  [/^Bash\((git reset --hard|git clean|rm -rf|rm -fr) \*\)$/, 'delete in bulk (git reset --hard, git clean, rm -rf)'],
  [/^(Edit|Write)$/, 'edit or write any file'],
  [/^Bash\(git (commit|checkout|switch) \*\)$/, 'commit or switch branches'],
  [/^Bash\(git (rebase|merge|cherry-pick|revert) \*\)$/, 'rebase, merge or rewrite history'],
  [/^Bash\((rm|mv|cp|mkdir|touch|tee|chmod|ln|sed -i) \*\)$/, 'change files from the shell'],
  [/^Bash\((node|npm|npx|python3?|ruby|perl|sh|bash|zsh|make|docker) \*\)$/, 'run programs such as node, npm, python or make'],
  [/^Bash\((npm install|npm i|npm ci|pnpm add|yarn add|pip install|uv add) \*\)$/, 'install packages'],
  [/^Bash\(gh (pr (create|comment|review|edit|close)|issue (create|comment|edit|close)|api) \*\)$/, 'open, comment on or change pull requests and issues'],
  [/^Bash\((curl|wget|nc|ssh|scp|rsync) \*\)$/, 'use curl, ssh or other network tools'],
  [/^mcp__\*$/, 'use any MCP tool'],
  [/^mcp__\*__(save|create|update|delete|send|post|merge|write)_\*$/, 'use MCP tools that write or send'],
]
/** What a class may and may not do, read from its rules and its permission mode. */
export function plainRules(c, rules) {
  const cl = c.agents.claude
  const may = [], mayNot = []
  const add = (list, text) => { if (!list.includes(text)) list.push(text) }
  // The class loads no settings file, so its own Edit and Write rules are all the paths it may change.
  const noEdits = rules.deny.includes('Edit') || rules.deny.includes('Edit(**)')
  const paths = editPaths(rules.allow)
  if (!noEdits) {
    if (cl.permissionMode === 'acceptEdits') add(may, 'edit any file in the folder without asking')
    else if (paths.length && cl.permissionMode === 'dontAsk') add(may, `edit and create only ${paths.join(', ')}`)
    else if (paths.length) add(may, `edit and create ${paths.join(', ')} without asking, and other files when you allow it`)
    else if (cl.permissionMode !== 'dontAsk') add(may, 'edit files when you allow it')
  }
  for (const r of rules.allow) {
    const hit = SETS.find(([re]) => re.test(r))
    if (hit) add(may, hit[1])
    else if (!/^(Edit|Write)\(/.test(r)) add(may, ruleWords(r))
  }
  for (const r of rules.deny) { const hit = NOT.find(([re]) => re.test(r)); if (hit) add(mayNot, hit[1]) }
  if (noEdits || (cl.permissionMode === 'dontAsk' && !paths.length)) add(mayNot, 'edit or write any file')
  if (cl.permissionMode === 'dontAsk') add(may, 'read the files in the folder; anything outside its rules is refused without asking you')
  if (cl.permissionMode === 'acceptEdits') add(may, 'ask you before a command outside its rules')
  // A class that may post its report as a comment (the Judge) still opens and changes no pull request or issue.
  if (rules.allow.some((r) => /^Bash\(gh pr comment /.test(r))) {
    const i = mayNot.indexOf('open, comment on or change pull requests and issues')
    if (i >= 0) mayNot[i] = 'open or change pull requests and issues, or comment other than its one report'
  }
  return { may, mayNot }
}
/** The paths of the Edit and Write rules of an allow list, such as docs/** for Edit(docs/**). */
const editPaths = (allow) => union((allow || []).map((r) => String(r).match(/^(?:Edit|Write)\((.+)\)$/)?.[1]))
/** Whether a class reads only: it may not edit, or it never asks and has no paths it may edit. */
export function readsOnly(c) {
  const cl = c?.agents?.claude || {}
  const deny = cl.deny || []
  return deny.includes('Edit') || deny.includes('Write') || (cl.permissionMode === 'dontAsk' && !editPaths(cl.allow).length)
}
/** One short line for the class picker, such as "Reads only" or "Edits test files only". */
export function shortMay(c) {
  const cl = c.agents.claude
  const deny = cl.deny || []
  const paths = editPaths(cl.allow)
  if (deny.includes('Edit') || deny.includes('Write') || (cl.permissionMode === 'dontAsk' && !paths.length)) return 'Reads only'
  if (cl.permissionMode === 'acceptEdits') return 'Edits files in the folder, commits, never pushes'
  if (paths.some((p) => /test/.test(p))) return 'Edits test files only'
  if (paths.some((p) => /\.md|docs/.test(p))) return 'Edits Markdown and docs only'
  if (paths.some((p) => /spec/.test(p))) return 'Edits the spec only'
  return 'Edits files when you allow it'
}

// ---- the records: which session runs which class, kept by session id
let records = null
/** The board's records of the sessions it started as a class: session id -> record. */
export function classRecords() {
  return (records ??= readJson(recordsFile()) || {})
}
/** Forgets the records read from disk, so the next read sees the file again (for tests and a new folder). */
export const forgetRecords = () => { records = null }
/** Keeps the record of one session; records older than 30 days go. */
export function saveRecord(id, record) {
  const r = classRecords()
  r[id] = record
  const old = Date.now() - 30 * 864e5
  for (const [k, v] of Object.entries(r)) if (!v?.at || v.at < old) delete r[k]
  mkdirSync(home(), { recursive: true })
  writeFileSync(recordsFile(), JSON.stringify(r))
}
/** The file that holds a session's system prompt, readable by the person only. */
export const runFileOf = (id) => join(runDir(), `${id}.md`)
export function writeRunFile(id, text) {
  mkdirSync(runDir(), { recursive: true, mode: 0o700 })
  const f = runFileOf(id)
  writeFileSync(f, text, { mode: 0o600 })
  return f
}
/** Deletes the system prompt files of sessions that are not running and are older than 7 days. */
export function cleanRunFiles(liveIds = new Set()) {
  let names = []
  try { names = readdirSync(runDir()) } catch { return 0 }
  let n = 0
  const old = Date.now() - 7 * 864e5
  for (const name of names) {
    const id = name.replace(/\.(md|settings\.json)$/, '')
    if (liveIds.has(id)) continue
    const f = join(runDir(), name)
    try { if (statSync(f).mtimeMs < old) { unlinkSync(f); n++ } } catch {}
  }
  return n
}
/** The real path of a folder, or null. */
export function realDir(dir) {
  try { const r = realpathSync(dir); return statSync(r).isDirectory() ? r : null } catch { return null }
}
export const isFile = (f) => { try { return statSync(f).isFile() } catch { return false } }

/** The record of a session the board started under a name it gave, for a Codex or Antigravity CLI session whose own id the board does not choose. */
export function recordByName(name) {
  if (!/^[a-z][a-z0-9-]{0,60}$/.test(String(name || ''))) return null
  for (const [id, r] of Object.entries(classRecords())) if (r?.sessionName === name) return { id, ...r }
  return null
}
/** The file that holds the sign-in settings of a class session of Claude Code, readable by the person only. */
export const settingsFileOf = (id) => join(runDir(), `${id}.settings.json`)
export function writeSettingsFile(id, settings) {
  mkdirSync(runDir(), { recursive: true, mode: 0o700 })
  const f = settingsFileOf(id)
  writeFileSync(f, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 })
  return f
}

// ---- the other agents
const AGENT_NAMES = { claude: 'Claude Code', codex: 'Codex', gemini: 'Antigravity CLI' }
/**
 * Whether a class can run on an agent: { ok, why }. Claude Code runs every class. Codex runs a class with
 * settings for it. Antigravity CLI runs a class with settings for it that edits files, never one that reads only.
 */
export function canRun(c, agent) {
  if (agent === 'claude') return { ok: true, why: null }
  if (agent === 'gemini' && readsOnly(c)) return { ok: false, why: `Antigravity CLI has no read-only mode the board can set, and the ${c.name} reads only, so it does not run on Gemini.` }
  if (!c.agents?.[agent]) return { ok: false, why: `The ${c.name} has no settings for ${AGENT_NAMES[agent]}.` }
  return { ok: true, why: null }
}
/** The family of the agent of a session on the board: claude, openai or gemini, from its agent or its model. */
export function vendorOf(target) {
  if (!target) return null
  if (target.agent === 'Codex') return 'openai'
  if (target.agent === 'Antigravity CLI') return 'gemini'
  const f = familyOf(target.model)
  if (f === 'openai' || f === 'gemini') return f
  return target.agent === 'Claude Code' || f ? 'claude' : null
}
/**
 * The agent a class starts on: { agent, reason }. The person's pick wins. A reviewer (modelRule.differentFromTarget,
 * with offerCodex) of a change that Claude wrote runs on Codex when Codex is installed and not signed out, so a
 * model of another family reviews; of a change that Codex or Gemini wrote, it runs on Claude Code. Every other
 * class starts on its own default agent (`agent` in its file), which is Claude Code unless the file says otherwise.
 * `ready(agent)` says whether an agent can start (installed and not signed out).
 */
export function pickAgent(c, target, chosen = null, ready = () => true) {
  if (chosen) return { agent: chosen, reason: 'You picked this agent.' }
  const own = ['claude', 'codex', 'gemini'].includes(c.agent) && canRun(c, c.agent).ok ? c.agent : 'claude'
  const rule = c.agents?.claude?.modelRule
  if (rule?.differentFromTarget) {
    const v = vendorOf(target)
    if (v === 'claude' && rule.offerCodex && canRun(c, 'codex').ok && ready('codex')) return { agent: 'codex', reason: `The author ran on Claude, so the ${c.name} runs on Codex, a model of another family.` }
    if (v === 'openai' || v === 'gemini') return { agent: 'claude', reason: `The author ran on ${v === 'openai' ? 'Codex' : 'Gemini'}, so the ${c.name} runs on Claude Code.` }
  }
  return { agent: own, reason: own === 'claude' ? null : `The ${c.name} starts on ${AGENT_NAMES[own]} unless you pick another agent.` }
}

/**
 * The flags that start a class in Codex, before the first prompt: the folder, the model, the effort, the class's
 * instructions added to Codex's own (developer_instructions, read from the shell variable `di`, which holds them
 * as a TOML string), the sandbox and when it asks. The Scout adds Codex's web search when web access is on. A
 * flag given as { var, pre } is "<pre>$<var>" in the shell.
 */
export function codexClassArgs(c, { dir, model, effort, web = true }) {
  const x = c.agents.codex
  const args = ['-C', dir, '-m', model]
  if (effort) args.push('-c', `model_reasoning_effort="${effort}"`)
  args.push('-c', { var: 'di', pre: 'developer_instructions=' })
  args.push('-s', x.sandbox, '-a', x.approval)
  if (x.search && web) args.push('--search')
  return args
}
/**
 * The commands no class may run on Antigravity CLI, as its permission rules (command(<start of the command>)):
 * the same as ALWAYS in Claude Code for pushes, merges, releases, cloud tools and deletes in bulk. agy reads them
 * from --settings for this session only, and its documentation says that deny rules apply in every mode.
 */
export const GEMINI_DENY = [
  'git push', 'git reset --hard', 'git clean', 'rm -rf', 'rm -fr', 'gh pr merge', 'gh pr checkout', 'gh release', 'gh secret',
  'gh workflow run', 'gh repo delete', 'npm publish', 'aws', 'gcloud', 'az', 'kubectl', 'terraform', 'tofu', 'vercel',
].map((cmd) => `command(${cmd})`)
/**
 * The settings of a class session of Antigravity CLI, for --settings: the person's own permission rules (from
 * agy's settings.json, `mine`) with GEMINI_DENY added to their deny rules, and modelProvider "gemini" when a
 * Gemini key is saved.
 */
export function geminiSettings(mine = {}, { keyed = false } = {}) {
  const p = mine?.permissions && typeof mine.permissions === 'object' && !Array.isArray(mine.permissions) ? mine.permissions : {}
  const list = (v) => (Array.isArray(v) ? v.filter((r) => typeof r === 'string' && r.length <= 300) : [])
  const permissions = { ...(list(p.allow).length ? { allow: list(p.allow) } : {}), ...(list(p.ask).length ? { ask: list(p.ask) } : {}), deny: union(list(p.deny), GEMINI_DENY) }
  return { permissions, ...(keyed ? { modelProvider: 'gemini' } : {}) }
}
/** The flags that start a class in Antigravity CLI, before the first prompt: the model with its level, the mode and the settings. */
export function geminiClassArgs(c, { model, settings }) {
  return ['--model', model, '--mode', c.agents.gemini.mode, '--settings', JSON.stringify(settings)]
}
/**
 * The first prompt of a class on Antigravity CLI, which takes no added instructions: the marker line, then the
 * class's instructions, then the first prompt without its marker line.
 */
export function geminiFirstPrompt(marker, systemPrompt, first) {
  const rest = String(first).startsWith(`${marker}\n`) ? String(first).slice(marker.length + 1) : String(first) === marker ? '' : String(first)
  return `${marker}\nYour role for this session, and its rules (Antigravity CLI takes no added instructions, so they come with this first message):\n\n${systemPrompt}\n\n---\n\n${rest}`.trimEnd()
}
/** What a class may and may not do on Codex or Antigravity CLI, in plain words. */
export function plainRulesOn(c, agent, { web = true } = {}) {
  const may = [], mayNot = []
  const paths = editPaths(c.agents.claude.allow)
  const only = paths.length ? ` Codex and Antigravity CLI have no rules per path: its instructions tell it to change only ${paths.join(', ')}.` : ''
  if (agent === 'codex') {
    const x = c.agents.codex
    if (x.sandbox === 'read-only') {
      may.push('read the files in the folder and run commands that change nothing')
      mayNot.push('edit or write any file', 'use the network, so it cannot push')
    } else {
      may.push(`edit any file in the folder, and run commands there.${only}`.replace(/\.\s*$/, ''))
      mayNot.push('write outside the folder', 'use the network, so it cannot push, unless you approve a command that asks to leave the sandbox')
    }
    if (x.search && web) may.push('search the web with Codex\'s own web search')
    may.push(x.approval === 'never' ? 'anything the sandbox blocks fails without asking you' : 'it asks you before a command that needs more than the sandbox gives')
  } else {
    may.push(`edit files in the folder without asking (mode ${c.agents.gemini.mode}).${only}`.replace(/\.\s*$/, ''))
    may.push('run commands when your Antigravity CLI settings allow them or you approve them')
    mayNot.push('push, merge, release or publish', 'use cloud command line tools (AWS, Google Cloud, Azure, Kubernetes, Terraform, Vercel)', 'delete in bulk (git reset --hard, git clean, rm -rf)')
  }
  return { may, mayNot }
}
