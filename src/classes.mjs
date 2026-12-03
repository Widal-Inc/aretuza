// Classes: sessions with a fixed role that the sessions board starts in a new terminal tab, such as a
// Judge that reviews a change and reads only, or an Enricher that turns a request into a spec. Each
// class is a JSON file with its own system prompt, first prompt, permission rules, model and look.
//
// Classes come from three places, and a later one changes an earlier one:
//   1. built in: src/classes/<id>.json, shipped with this tool;
//   2. the person's own: <tool folder>/classes/<id>.json;
//   3. the team's: <repo>/.widal/classes/<id>.json, committed to the project. A team file comes from a
//      repository, so it counts only once the person has trusted that file (kept by repo and file hash in
//      <tool folder>/classes-trust.json); any change to the file asks again.
// A file with an id that is already there changes only the fields it sets: its allow and deny lists are
// added to the earlier lists, so a deny list never gets shorter. The person's own file always keeps its
// deny rules, its cheaper model and its "disabled", even where the team file otherwise wins.
//
// How a class reaches Claude Code: --append-system-prompt-file adds the class's prompt to Claude Code's own
// (nothing is replaced), --permission-mode sets how it asks, and --allowedTools and --disallowedTools set
// what it may do. Deny rules win over every allow rule from any settings file, so they fence the class.
// The board adds the ALWAYS rules to every class after the files are merged, and no file removes them.
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ROOT } from './app.mjs'
import { home } from './paths.mjs'

/** No class may push, merge, release, use cloud tools, delete in bulk, or read keys and secrets. */
export const ALWAYS = [
  'Bash(git push *)', 'Bash(git reset --hard *)', 'Bash(git clean *)', 'Bash(rm -rf *)', 'Bash(rm -fr *)',
  'Bash(gh pr merge *)', 'Bash(gh pr checkout *)', 'Bash(gh release *)', 'Bash(gh secret *)',
  'Bash(gh workflow run *)', 'Bash(gh repo delete *)', 'Bash(npm publish *)',
  'Bash(aws *)', 'Bash(gcloud *)', 'Bash(az *)', 'Bash(kubectl *)', 'Bash(terraform *)', 'Bash(tofu *)', 'Bash(vercel *)',
  'Read(**/.env)', 'Read(**/.env.*)', 'Read(!**/.env.example)', 'Read(**/*.pem)', 'Read(**/*.key)',
  'Read(**/id_rsa*)', 'Read(**/id_ed25519*)', 'Read(~/.aws/**)', 'Read(~/.ssh/**)', 'Read(~/.config/gh/**)',
  'Read(~/.netrc)', 'Read(~/.npmrc)', 'Read(~/.widal/**)',
]
export const CLASS_ID = /^[a-z][a-z0-9-]{0,30}$/
const MODEL_NAME = /^(haiku|sonnet|opus|fable|claude-[a-z0-9][a-z0-9.-]{0,60})$/
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max']
/** The permission modes a class may use. Never bypassPermissions: a class always has a fence. */
export const MODES = ['default', 'acceptEdits', 'plan', 'dontAsk', 'auto']
// A permission rule as Claude Code writes it: a tool name (with * in an MCP name), and a pattern in brackets.
// It never starts with "-", so that no rule can be read as one more flag on the command line.
const RULE = /^[A-Za-z_*][\w*.-]{0,120}(\([^()\n\r\u0000]{1,280}\))?$/
// Rules that would let a class run any command at all: no class file may allow them.
const OPEN_RULES = new Set(['*', 'Bash', 'Bash(*)', 'Bash(**)', 'Bash( *)'])
const PLACEHOLDER = /\{([a-z_]+)\}/g
const COLOR = /^#[0-9a-fA-F]{6}$/

const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return null } }
const has = (v) => (Array.isArray(v) ? v.length > 0 : v != null && String(v).trim() !== '')
const union = (...lists) => [...new Set(lists.flat().filter((x) => typeof x === 'string'))]
const clone = (o) => JSON.parse(JSON.stringify(o))
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1)

// ---- where the files are
export const builtInDir = () => join(ROOT, 'src', 'classes')
export const personDir = () => join(home(), 'classes')
export const teamDir = (repo) => join(repo, '.widal', 'classes')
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
    } else if (k === 'inputs') out.inputs = mergeInputs(out.inputs, v)
    else if (k === 'look') out.look = { ...(out.look || {}), ...v }
    else out[k] = clone(v)
  }
  return out
}
// The models from the cheapest to the dearest, by their list prices in prices.mjs.
const PRICE_ORDER = ['haiku', 'sonnet', 'opus', 'fable']
/** The family of a model name: haiku, sonnet, opus, fable, openai for a Codex model, or null. */
export function familyOf(model) {
  const m = String(model || '').toLowerCase()
  for (const f of PRICE_ORDER) if (m.includes(f)) return f
  if (/(^|[^a-z])(gpt|codex|o\d)/.test(m)) return 'openai'
  return null
}
const dearer = (a, b) => PRICE_ORDER.indexOf(familyOf(a)) > PRICE_ORDER.indexOf(familyOf(b))

// ---- trust in a repo's own classes
const trustAll = () => readJson(trustFile()) || {}
/** Whether the person trusts this file of this repo, as it is now. */
export const trusted = (repo, entry) => trustAll()[repo]?.[entry.name] === entry.hash
/** Trusts the given files of a repo, each as it is now. */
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
  if (!m) return r === 'WebSearch' || r === 'WebFetch' ? 'search and read web pages' : `use ${r}`
  const [, tool, arg] = m
  if (tool === 'Bash') return `run ${arg.replace(/ \*$/, '')}`
  if (tool === 'Edit') return arg.startsWith('!') ? `edit ${arg.slice(1)}` : `edit ${arg}`
  if (tool === 'Read') return `read ${arg}`
  return `use ${r}`
}
/** What a repo's file changes in a class, in plain words, for the person to read before they trust it. */
export function teamChanges(before, file) {
  const name = file.name || before?.name || file.id
  if (!before) return [`This repo adds a class of its own: ${name}.`]
  const out = []
  if (file.disabled) out.push(`This repo hides the ${name}.`)
  const c = file.agents?.claude || {}
  const was = before.agents?.claude || {}
  const added = (k) => (c[k] || []).filter((r) => !(was[k] || []).includes(r))
  const allow = added('allow')
  if (allow.length) out.push(`This repo changes the ${name}: it may also ${allow.map(ruleWords).join(', ')} without asking.`)
  const carve = added('deny').filter((r) => /^\w+\(!/.test(r))
  if (carve.length) out.push(`It lets the ${name} ${carve.map(ruleWords).join(', ')}.`)
  const deny = added('deny').filter((r) => !/^\w+\(!/.test(r))
  if (deny.length) out.push(`It may not ${deny.map(ruleWords).join(', ')}.`)
  if (c.model && c.model !== was.model) out.push(`It runs on ${cap(c.model)}.`)
  if (c.permissionMode && c.permissionMode !== was.permissionMode) out.push(`Its permission mode is ${c.permissionMode}.`)
  if (typeof file.systemPrompt === 'string' && file.systemPrompt !== before.systemPrompt) out.push('It has its own instructions for the class.')
  if (typeof file.firstPrompt === 'string' && file.firstPrompt !== before.firstPrompt) out.push('It has its own first prompt.')
  const checks = (file.inputs || []).find((i) => i?.name === 'checks')
  if (Array.isArray(checks?.default) && checks.default.length) out.push(`It may run ${checks.default.map((r) => ruleWords(r).replace(/^run /, '')).join(', ')} without asking.`)
  if (file.maxRounds && file.maxRounds !== before.maxRounds) out.push(`It allows ${file.maxRounds} rounds.`)
  return out.length ? out : [`This repo changes the ${name} in ways that do not change what it may do.`]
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
 * permissions, no rule that allows any command, only rules Claude Code can read, a known model and effort.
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
  if (!MODEL_NAME.test(String(cl.model))) no('its model is not a model name such as sonnet or opus')
  if (cl.effort != null && !EFFORTS.includes(cl.effort)) no(`its effort is not one of ${EFFORTS.join(', ')}`)
  for (const k of ['allow', 'deny', 'allowWhenWeb']) {
    if (cl[k] == null) continue
    if (!Array.isArray(cl[k]) || cl[k].length > 400) no(`its ${k} list is not a list`)
    for (const r of cl[k]) {
      const filled = String(r).replace(PLACEHOLDER, 'x')
      if (typeof r !== 'string' || !(RULE.test(filled) || /^\{[a-z_]+\}$/.test(r))) no(`"${String(r).slice(0, 60)}" is not a permission rule`)
      if (k !== 'deny' && OPEN_RULES.has(r)) no(`its allow list lets it run any command ("${r}")`)
    }
  }
  if (cl.modelRule?.order && !(Array.isArray(cl.modelRule.order) && cl.modelRule.order.every((m) => MODEL_NAME.test(String(m))))) no('its model order names something that is not a model')
  if (!textOk(c.systemPrompt, 12000)) no('it has no system prompt of at most 12,000 characters')
  if (!textOk(c.firstPrompt, 8000)) no('it has no first prompt of at most 8,000 characters')
  if (c.maxRounds != null && !(Number.isInteger(c.maxRounds) && c.maxRounds >= 1 && c.maxRounds <= 9)) no('its rounds are not a number from 1 to 9')
  return c
}

/** A class as the board uses it: the base rules added, its look checked, its source and version named. */
function finish(c, source) {
  const out = clone(c)
  out.source = source
  out.version = Number.isInteger(c.version) ? c.version : 1
  out.agents.claude.deny = union(ALWAYS, out.agents.claude.deny || [])
  out.agents.claude.allow = (out.agents.claude.allow || []).filter((r) => !OPEN_RULES.has(r))
  out.look = checkLook(c.look)
  out.inputs = Array.isArray(out.inputs) ? out.inputs.filter((i) => i && /^[a-z_]{1,30}$/.test(String(i.name))) : []
  return out
}

/**
 * Every class for a folder: the built-in ones, the person's own on top, and the team's on top of those when
 * `repo` is given and the person trusts the team's file. Returns { classes: Map id -> class, team: { repo,
 * pending: [{ id, name, hash, changes }] }, errors }. A class that breaks the base rules is left out, with why.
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
      if (!trusted(repo, e)) { team.pending.push({ id, name: e.name, hash: e.hash, changes: teamChanges(merged.get(id), e.data) }); continue }
      let c = mergeClass(merged.get(id), e.data)
      // The person's own file keeps its "disabled", its deny rules (added already) and its cheaper model.
      const mine = person.classes.get(id)?.data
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
  return { model: cl.model, reason: `The ${c.name} runs on ${cap(cl.model)} unless you pick another model.`, ask: false }
}
/** The effort for a model: Claude Haiku takes no effort level, so the flag is left out for it. */
export const effortFor = (model, effort) => (effort && familyOf(model) !== 'haiku' ? effort : null)

// ---- the command line
/** The session's display name: <class>-<project, at most 20 characters>-<4 hex characters>. */
export function sessionName(id, project, tail = randomBytes(2).toString('hex')) {
  const p = String(project || 'here').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 20).replace(/-+$/, '') || 'here'
  return `${id}-${p}-${tail}`
}
/** The rules of a class with its placeholders filled: { allow, deny }. Deny always starts with the ALWAYS rules. */
export function rulesOf(c, values = {}, { web = values.web !== false } = {}) {
  const cl = c.agents.claude
  const allow = union(fillRules(cl.allow, values), web ? fillRules(cl.allowWhenWeb, values) : []).filter((r) => !OPEN_RULES.has(r))
  const deny = union(ALWAYS, fillRules(cl.deny, values))
  // A filled rule is still one rule: a value can never close the brackets and add a rule of its own.
  const bad = [...allow, ...deny].find((r) => !RULE.test(r))
  if (bad) throw new Error(`The rule "${bad.slice(0, 80)}" is not one permission rule once it is filled in.`)
  return { allow, deny }
}
/**
 * The flags that start a class in Claude Code, in the order the design checked. They always end with
 * --permission-mode <mode>, an option that takes one value, so the first prompt that follows can never be
 * read as one more item of --allowedTools or --disallowedTools, which take a list.
 */
export function classArgs(c, { sessionId, name, model, effort, runFile, values = {}, web = values.web !== false }) {
  const { allow, deny } = rulesOf(c, values, { web })
  const args = ['--session-id', sessionId, '-n', name, '--model', model]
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
  [/^(WebSearch|WebFetch)$/, 'search and read web pages'],
  [/^Bash\((widal check|gitleaks|osv-scanner)/, 'run the security checks that are installed'],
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
  const editsAll = !rules.deny.includes('Edit') && !rules.deny.includes('Edit(**)')
  const carve = rules.deny.filter((r) => /^Edit\(!/.test(r)).map((r) => r.slice(6, -1))
  if (editsAll) add(may, cl.permissionMode === 'acceptEdits' ? 'edit any file in the folder without asking' : 'edit files when you allow it')
  else if (carve.length) add(may, `edit only ${carve.join(', ')}`)
  for (const r of rules.allow) {
    const hit = SETS.find(([re]) => re.test(r))
    if (hit) add(may, hit[1])
    else if (/^Bash\(/.test(r)) add(may, ruleWords(r))
  }
  for (const r of rules.deny) { const hit = NOT.find(([re]) => re.test(r)); if (hit) add(mayNot, hit[1]) }
  if (!editsAll && !carve.length) add(mayNot, 'edit or write any file')
  if (cl.permissionMode === 'dontAsk') add(may, 'read the files in the folder; anything outside its rules is refused without asking you')
  if (cl.permissionMode === 'acceptEdits') add(may, 'ask you before a command outside its rules')
  return { may, mayNot }
}
/** One short line for the class picker, such as "Reads only" or "Edits test files only". */
export function shortMay(c) {
  const deny = c.agents.claude.deny || []
  const carve = deny.filter((r) => /^Edit\(!/.test(r)).map((r) => r.slice(6, -1))
  if (deny.includes('Edit') || deny.includes('Write')) return 'Reads only'
  if (carve.some((p) => /test/.test(p))) return 'Edits test files only'
  if (carve.some((p) => /\.md|docs/.test(p))) return 'Edits Markdown and docs only'
  if (carve.some((p) => /spec/.test(p))) return 'Edits the spec only'
  if (c.agents.claude.permissionMode === 'acceptEdits') return 'Edits files in the folder, commits, never pushes'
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
    const id = name.replace(/\.md$/, '')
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
