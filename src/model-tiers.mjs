// Always the newest models. A class and a plain start name a tier instead of a fixed model: strongest, everyday or
// fast. When a session starts, the tier becomes the newest model the agent can use with how it signs in:
//   - Claude Code by its own names (opus, sonnet, haiku), which always mean its newest model of that family;
//   - Codex, with its own sign-in (ChatGPT), from its own list of models (~/.codex/models_cache.json): the models it
//     shows ("list"), the newest generation first by the version in the name, then Codex's own order;
//   - Codex with a saved OpenAI key, from OpenAI's model list for that key (GET /v1/models, read only, kept a day);
//   - Antigravity CLI from `agy models` (kept a day).
// The built-in table below, updated with each release, is used when a list cannot be read. A model that the
// sign-in refuses is never offered: with a ChatGPT sign-in, GPT-6.2 shows as "needs an OpenAI key".
//
// The person can pin the models instead (Settings, Default agents, or `aretuza models tiers pinned`): each tier
// then keeps the model it meant when it was first used after the pin. The board says in one quiet line when a newer
// model came since the last start. All of this is kept in <tool folder>/models.json; the lists read from OpenAI
// and agy are kept in <tool folder>/model-lists.json. Neither holds a key.
import { execFile } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { LEVELS, findProgram } from './agents.mjs'
import { OWN, chooseAccount, keyEntry, readKey } from './keys.mjs'
import { codexDir, envSetting, home } from './paths.mjs'

const run = promisify(execFile)
const DAY = 864e5
// A list that could not be read is asked for again after 10 minutes, not at every start.
const RETRY = 10 * 60e3

export const TIERS = ['strongest', 'everyday', 'fast']
export const TIER_NAMES = { strongest: 'Strongest', everyday: 'Everyday', fast: 'Fast' }
export const isTier = (v) => TIERS.includes(String(v ?? '').toLowerCase())
const AGENT_NAMES = { claude: 'Claude Code', codex: 'Codex', gemini: 'Antigravity CLI' }

/**
 * The built-in table, for when a list cannot be read. Updated with each release; this one is from 3 Dec 2026
 * (Claude Code 2.1.335, Codex 0.154.0, Antigravity CLI 1.5.20). For Codex, `chatgpt` says what a ChatGPT sign-in
 * gets: "list" (offered), "hide" (older, not offered) or "refused" (only with an OpenAI key).
 */
export const TABLE_DATE = '3 Dec 2026'
export const TABLE = {
  claude: {
    strongest: { model: 'opus', full: 'claude-opus-5-5' },
    everyday: { model: 'sonnet', full: 'claude-sonnet-5-5' },
    fast: { model: 'haiku', full: 'claude-haiku-5-5' },
  },
  codex: [
    { slug: 'gpt-6.2-sol', chatgpt: 'refused' },
    { slug: 'gpt-6.2-astra', chatgpt: 'refused' },
    { slug: 'gpt-6-astra', chatgpt: 'list' },
    { slug: 'gpt-5.6-sol', chatgpt: 'hide' },
    { slug: 'gpt-5.6-terra', chatgpt: 'hide' },
    { slug: 'gpt-5.6-luna', chatgpt: 'list' },
  ],
  gemini: [
    { base: 'gemini-4-carbon', levels: ['low', 'medium', 'high'] },
    { base: 'gemini-4-neon', levels: ['low', 'medium', 'high', 'xhigh'] },
    { base: 'gemini-4-hydrogen', levels: ['low', 'medium', 'high', 'xhigh'] },
  ],
}
/**
 * Which kinds of model fit each tier, by the last word of the name (gpt-6.2-sol is a "sol"), the best fit first.
 * A tier takes the newest generation that has a model of a kind it fits; a kind the table does not know yet counts
 * for strongest and everyday, so a new kind of model is used at once.
 */
const FITS = {
  codex: { strongest: ['sol', 'astra'], everyday: ['terra', 'astra', 'sol'], fast: ['luna', 'mini', 'nano'] },
  gemini: { strongest: ['carbon', 'neon', 'hydrogen'], everyday: ['neon', 'hydrogen', 'carbon'], fast: ['hydrogen', 'neon'] },
}
// Model names in OpenAI's list that are no model for Codex.
const NOT_CODING = new Set(['audio', 'realtime', 'search', 'transcribe', 'tts', 'image', 'embedding', 'moderation'])

const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1)
const and = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)
/** A model's name as people say it: gpt-6.2-sol is GPT-6.2 Sol, gemini-4-hydrogen-high is Gemini 4 Hydrogen, opus is Opus. */
export function modelName(m) {
  const s = String(m ?? '')
  let x = s.match(/^gpt-(\d+(?:\.\d+)*)-([a-z]+)$/)
  if (x) return `GPT-${x[1]} ${cap(x[2])}`
  x = s.match(/^gemini-(\d+(?:\.\d+)*)-([a-z]+)(?:-(?:low|medium|high|xhigh|max))?$/)
  if (x) return `Gemini ${x[1]} ${cap(x[2])}`
  x = s.match(/^claude-([a-z]+)-(\d+)-(\d+)$/)
  if (x) return `Claude ${cap(x[1])} ${x[2]}.${x[3]}`
  if (/^(haiku|sonnet|opus|fable)$/.test(s)) return cap(s)
  if (isTier(s)) return TIER_NAMES[s.toLowerCase()]
  return s
}
/** The generation and kind of a Codex or Gemini model's name: { value, version: [6, 2], kind: 'sol' }, or null. */
export function parseModel(agent, slug) {
  const re = agent === 'gemini' ? /^gemini-(\d+(?:\.\d+)*)-([a-z]+)$/ : /^gpt-(\d+(?:\.\d+)*)-([a-z]+)$/
  const m = String(slug ?? '').match(re)
  if (!m || NOT_CODING.has(m[2])) return null
  return { value: m[0], version: m[1].split('.').map(Number), kind: m[2] }
}
/** The numbers in a model's name, to tell which of two is newer: claude-opus-5-5 is [5, 5], gpt-6.2-sol [6, 2]. */
const numbersOf = (m) => (String(m ?? '').match(/\d+/g) || []).map(Number)
function compareVersions(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? -1) - (b[i] ?? -1)
    if (d) return d
  }
  return 0
}
/** Whether model a is of a newer generation than model b. */
export const isNewer = (a, b) => compareVersions(numbersOf(a), numbersOf(b)) > 0
/** The effort levels a list gives for a model, in the order of LEVELS, or null when it names none. */
function levelsIn(list) {
  if (!Array.isArray(list)) return null
  const names = list.map((l) => (typeof l === 'string' ? l : l?.effort || l?.level)).filter((l) => typeof l === 'string')
  const out = LEVELS.filter((l) => names.includes(l))
  return out.length ? out : null
}
/** The effort to use on a model that offers only some levels: the one asked for, else the next lower one it offers. */
export function fitEffort(effort, levels) {
  if (!effort || !levels?.length || levels.includes(effort)) return effort || null
  for (let i = LEVELS.indexOf(effort); i >= 0; i--) if (levels.includes(LEVELS[i])) return LEVELS[i]
  return levels[0]
}

// ---- the lists
/**
 * Codex's own list of models (~/.codex/models_cache.json), as it fetched it for its sign-in: { models: [{ value,
 * version, kind, priority, levels }] for the models it shows (visibility "list"), slugs: every model it names,
 * fetchedAt }. Null when there is no list. Read only.
 */
export function codexCatalog(file = join(codexDir(), 'models_cache.json')) {
  let j = null
  try { j = JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
  if (!j || !Array.isArray(j.models)) return null
  const models = [], slugs = new Set()
  for (const m of j.models) {
    if (!m || typeof m.slug !== 'string') continue
    slugs.add(m.slug)
    const p = m.visibility === 'list' ? parseModel('codex', m.slug) : null
    if (p) models.push({ ...p, priority: Number.isFinite(m.priority) ? m.priority : 999, levels: levelsIn(m.supported_reasoning_levels) })
  }
  return models.length ? { models, slugs, fetchedAt: typeof j.fetched_at === 'string' ? j.fetched_at : null } : null
}
/** The Gemini models in what `agy models` printed, each with the levels it lists: [{ value, version, kind, levels }]. */
export function parseAgyModels(text) {
  const bases = new Map()
  for (const w of String(text ?? '').split(/[\s,;|()[\]"'`]+/)) {
    const m = w.match(/^(gemini-\d+(?:\.\d+)*-[a-z]+)(?:-(low|medium|high|xhigh|max))?$/)
    if (!m || !parseModel('gemini', m[1])) continue
    const levels = bases.get(m[1]) || []
    if (m[2] && !levels.includes(m[2])) levels.push(m[2])
    bases.set(m[1], levels)
  }
  return [...bases].map(([base, levels]) => ({ ...parseModel('gemini', base), levels: levels.length ? LEVELS.filter((l) => levels.includes(l)) : null }))
}

const listsFile = () => join(home(), 'model-lists.json')
function readLists() { try { const j = JSON.parse(readFileSync(listsFile(), 'utf8')); return j && typeof j === 'object' ? j : {} } catch { return {} } }
function writeLists(j) { try { mkdirSync(home(), { recursive: true }); writeFileSync(listsFile(), `${JSON.stringify(j)}\n`, { mode: 0o600 }) } catch {} }
const stillGood = (c) => c && Number.isFinite(c.at) && Date.now() - c.at < (c.error ? RETRY : DAY)
/** Where OpenAI's model list is asked: its API, or a stand-in on this computer (ARETUZA_OPENAI_URL, for the tests). */
function openaiBase() {
  const set = envSetting('OPENAI_URL')
  if (set && /^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$))/.test(set)) return set.replace(/\/+$/, '')
  return set ? null : 'https://api.openai.com/v1'
}
/**
 * The models OpenAI lets one saved key use: { at, ids } or { at, error }. Asks GET /v1/models with the key, which
 * reads only, and keeps the answer a day (an error 10 minutes). A dry launch (the tests) never asks OpenAI itself:
 * only a stand-in named by ARETUZA_OPENAI_URL.
 */
export async function openaiModels(name, { fresh = false } = {}) {
  const lists = readLists()
  const had = lists.openai?.[name]
  if (!fresh && stillGood(had)) return had
  const at = Date.now()
  let out
  const base = openaiBase()
  const dry = envSetting('UI_DRY_LAUNCH') === '1' && !envSetting('OPENAI_URL')
  const key = base && !dry ? readKey('openai', name) : null
  if (!base) out = { at, error: 'ARETUZA_OPENAI_URL is not an https address' }
  else if (dry) out = { at, error: 'a dry run asks no one' }
  else if (!key) out = { at, error: 'the key could not be read' }
  else {
    try {
      const r = await fetch(`${base}/models`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(6000) })
      if (!r.ok) out = { at, error: r.status === 401 ? 'OpenAI refused the key' : `OpenAI answered ${r.status}` }
      else {
        const j = await r.json().catch(() => null)
        const ids = (Array.isArray(j?.data) ? j.data : []).map((d) => String(d?.id ?? '')).filter((id) => /^[a-z0-9][a-z0-9.-]{0,60}$/.test(id))
        out = ids.length ? { at, ids } : { at, error: 'OpenAI listed no model' }
      }
    } catch (e) { out = { at, error: e?.name === 'TimeoutError' ? 'OpenAI did not answer in time' : 'OpenAI could not be reached' } }
  }
  const now = readLists()
  now.openai = { ...(now.openai || {}), [name]: out }
  writeLists(now)
  return out
}
/** The Gemini models `agy models` lists for this account: { at, models } or { at, error }. Kept a day (an error 10 minutes). */
export async function agyModels({ fresh = false, exec = run } = {}) {
  const path = findProgram('agy')
  if (!path) return { at: Date.now(), error: 'Antigravity CLI is not on this computer' }
  const lists = readLists()
  if (!fresh && stillGood(lists.gemini)) return lists.gemini
  const at = Date.now()
  let out
  try {
    const { stdout } = await exec(path, ['models'], { timeout: 10000, maxBuffer: 1e6 })
    const models = parseAgyModels(stdout)
    out = models.length ? { at, models } : { at, error: 'agy models listed no Gemini model' }
  } catch { out = { at, error: 'agy models did not answer' } }
  const now = readLists()
  now.gemini = out
  writeLists(now)
  return out
}
/** Forgets the lists read from OpenAI and agy, so the next start asks again. */
export function forgetLists() { writeLists({}) }

const tableCodex = (only) => TABLE.codex.filter((r) => !only || only.includes(r.chatgpt)).map((r) => ({ ...parseModel('codex', r.slug), priority: 999, levels: null }))
const tableGemini = () => TABLE.gemini.map((r) => ({ ...parseModel('gemini', r.base), levels: r.levels }))
const ago = (t) => { const h = Math.round((Date.now() - t) / 3600e3); return h < 1 ? 'within the hour' : `${h} ${h === 1 ? 'hour' : 'hours'} ago` }

/**
 * The models an agent can use now, with how it signs in: { agent, lane, account, signIn, source, words, models:
 * [{ value, name, version, kind, levels }], refused: [{ value, name, why }] }. `account` is a saved key's name,
 * OWN, or nothing for the default (keys.mjs). `how` is how the agent signs in by itself, in words, when known
 * (agents.mjs agentStatus), such as "ChatGPT". The lane says which pins and last starts belong together: claude,
 * codex (its own sign-in), openai-key (a saved OpenAI key) and gemini.
 */
export async function available(agent, { account = null, fresh = false, how = null } = {}) {
  const named = (list) => list.map((m) => ({ ...m, name: modelName(m.value) }))
  if (agent === 'claude') {
    const models = ['opus', 'sonnet', 'haiku', 'fable'].map((value) => ({ value, name: modelName(value), version: [], kind: value, levels: value === 'haiku' ? [] : LEVELS }))
    return { agent, lane: 'claude', account: null, signIn: null, source: 'aliases', words: 'Claude Code\'s own names, which always mean its newest model', models, refused: [] }
  }
  if (agent === 'codex') {
    const acct = chooseAccount('openai', account)
    if (acct.key) {
      const l = await openaiModels(acct.key.name, { fresh })
      const models = (l.ids || []).map((id) => parseModel('codex', id)).filter(Boolean)
      if (models.length) return { agent, lane: 'openai-key', account: acct.account, signIn: `your OpenAI key ${acct.account}`, source: 'openai', words: `from OpenAI's model list for your key ${acct.account}, read ${ago(l.at)}`, models: named(models), refused: [] }
      return { agent, lane: 'openai-key', account: acct.account, signIn: `your OpenAI key ${acct.account}`, source: 'table', words: `from the built-in list of ${TABLE_DATE}, because OpenAI's model list could not be read (${l.error})`, models: named(tableCodex()), refused: [] }
    }
    const signIn = /chatgpt/i.test(String(how)) ? 'your ChatGPT sign-in' : how && !/not signed in/i.test(how) ? `Codex's own sign-in (${how})` : 'Codex\'s own sign-in'
    const cat = codexCatalog()
    const refusedOf = (has) => TABLE.codex.filter((r) => r.chatgpt === 'refused' && !has(r.slug)).map((r) => ({ value: r.slug, name: modelName(r.slug), why: 'needs an OpenAI key' }))
    if (cat) return { agent, lane: 'codex', account: OWN, signIn, source: 'catalog', words: `from Codex's own list for ${signIn}`, models: named(cat.models), refused: refusedOf((s) => cat.models.some((m) => m.value === s)) }
    return { agent, lane: 'codex', account: OWN, signIn, source: 'table', words: `from the built-in list of ${TABLE_DATE}, because Codex's own list (models_cache.json) could not be read`, models: named(tableCodex(['list'])), refused: refusedOf(() => false) }
  }
  if (agent === 'gemini') {
    const l = await agyModels({ fresh })
    if (l.models?.length) return { agent, lane: 'gemini', account: null, signIn: null, source: 'agy', words: 'from agy models', models: named(l.models), refused: [] }
    return { agent, lane: 'gemini', account: null, signIn: null, source: 'table', words: `from the built-in list of ${TABLE_DATE}, because agy models could not be read (${l.error})`, models: named(tableGemini()), refused: [] }
  }
  throw new Error('That is not an agent.')
}

/** Whether a model of a kind fits a tier: a kind the tier names, or (for strongest and everyday) a kind no tier names yet. */
function fits(agent, tier, kind) {
  const f = FITS[agent]
  if (f[tier].includes(kind)) return true
  return tier !== 'fast' && !Object.values(f).flat().includes(kind)
}
/**
 * The newest model of a tier among the models an agent can use: the newest generation that has a model fitting the
 * tier, then the best fit, then the list's own order. Null when the list is empty.
 */
export function newestOf(agent, models, tier) {
  if (agent === 'claude') return { value: TABLE.claude[tier].model, full: TABLE.claude[tier].full, name: modelName(TABLE.claude[tier].model), levels: tier === 'fast' ? [] : LEVELS }
  const list = models.filter((m) => fits(agent, tier, m.kind))
  const pool = list.length ? list : models
  const rank = (m) => { const i = FITS[agent][tier].indexOf(m.kind); return i < 0 ? 99 : i }
  const best = [...pool].sort((a, b) => compareVersions(b.version, a.version) || rank(a) - rank(b) || (a.priority ?? 999) - (b.priority ?? 999) || a.value.localeCompare(b.value))[0]
  return best ? { value: best.value, name: modelName(best.value), levels: best.levels || null } : null
}

// ---- the setting: always the newest, or pinned
const settingsFile = () => join(home(), 'models.json')
export function modelSettings() {
  let s = null
  try { s = JSON.parse(readFileSync(settingsFile(), 'utf8')) } catch {}
  if (!s || typeof s !== 'object') s = {}
  return { mode: s.mode === 'pinned' ? 'pinned' : 'newest', pinned: s.pinned && typeof s.pinned === 'object' ? s.pinned : {}, lastStart: s.lastStart && typeof s.lastStart === 'object' ? s.lastStart : {} }
}
function writeSettings(s) {
  mkdirSync(home(), { recursive: true })
  writeFileSync(settingsFile(), `${JSON.stringify(s, null, 2)}\n`)
}
/** Sets the models to "newest" (the default) or "pinned". A new pin starts empty: each tier keeps what it means at its next use. */
export function setModelMode(mode) {
  if (!['newest', 'pinned'].includes(mode)) throw new Error('The models are "newest" or "pinned".')
  const s = modelSettings()
  writeSettings({ ...s, mode, pinned: {} })
  return modelSettings()
}
/** Notes the model a tier started on, so that the board can say when a newer one comes. */
export function markStarted(r) {
  if (!r?.tier || !r.lane || !r.model) return
  const s = modelSettings()
  s.lastStart[r.lane] = { ...(s.lastStart[r.lane] || {}), [r.tier]: r.model }
  writeSettings(s)
}

/**
 * The model to start an agent on: { model, tier, name, lane, source, words, levels, note, newest }. `value` is a
 * tier, a fixed model, or nothing (the agent's own default: no model flag for Claude Code and Codex, the everyday
 * tier for Antigravity CLI, which has no default of its own the board can rely on). A tier becomes the newest
 * model the agent can use with how it signs in, or in Pinned mode the model it meant when first used after the
 * pin. `note` names newer models the sign-in refuses, such as "GPT-6.2 Sol needs an OpenAI key".
 */
export async function resolveModel(agent, value = null, { account = null, fresh = false, how = null, list = null } = {}) {
  const v = value == null ? '' : String(value).trim()
  if (v && !isTier(v)) return { model: v, tier: null, name: modelName(v), lane: null, source: 'fixed', words: 'the model you or the class named', levels: null, note: null, newest: null }
  const tier = v ? v.toLowerCase() : agent === 'gemini' ? 'everyday' : null
  if (!tier) return { model: null, tier: null, name: null, lane: null, source: 'agent', words: `${AGENT_NAMES[agent]}'s own default`, levels: null, note: null, newest: null }
  const av = list || await available(agent, { account, fresh, how })
  const newest = newestOf(agent, av.models, tier) || newestOf(agent, agent === 'gemini' ? tableGemini() : tableCodex(), tier)
  const s = modelSettings()
  let pick = newest
  let words = av.words
  if (s.mode === 'pinned') {
    const pinned = s.pinned[av.lane]?.[tier]
    if (pinned) {
      const m = av.models.find((x) => x.value === pinned)
      pick = { value: pinned, name: modelName(pinned), levels: m?.levels ?? (agent === 'claude' ? newest.levels : null) }
      words = 'pinned'
    } else {
      const keep = agent === 'claude' ? newest.full : newest.value
      s.pinned[av.lane] = { ...(s.pinned[av.lane] || {}), [tier]: keep }
      writeSettings(s)
      pick = { value: keep, name: modelName(keep), levels: newest.levels }
      words = `pinned now, ${av.words}`
    }
  }
  const later = (av.refused || []).filter((r) => { const p = parseModel(agent, r.value); return p && fits(agent, tier, p.kind) && isNewer(r.value, pick.value) })
  const note = later.length ? `${and(later.map((r) => r.name))} ${later.length === 1 ? 'needs' : 'need'} an OpenAI key` : null
  // The newest model of the tier, to compare with a pin (Claude Code's full name) or with the last start (its own name).
  const full = newest.full || newest.value
  return { model: pick.value, tier, name: pick.name, lane: av.lane, account: av.account, source: s.mode === 'pinned' ? 'pinned' : av.source, words, levels: pick.levels, note, newest: { model: newest.value, full, name: modelName(s.mode === 'pinned' ? full : newest.value) } }
}

/**
 * The options of a model picker for an agent: the three tiers first (each with the model it means now), then the
 * models the sign-in may use, then the models it refuses, which cannot be picked: [{ value, label, disabled }].
 */
export async function pickerOptions(agent, { account = null, how = null, list = null } = {}) {
  const av = list || await available(agent, { account, how })
  const out = []
  for (const tier of TIERS) {
    const r = await resolveModel(agent, tier, { list: av })
    out.push({ value: tier, label: `${TIER_NAMES[tier]}: ${r.name}${r.source === 'pinned' ? ', pinned' : ''}`, tier: true })
  }
  for (const m of av.models) out.push({ value: m.value, label: m.name })
  for (const r of av.refused || []) out.push({ value: r.value, label: `${r.name}: ${r.why}`, disabled: true })
  return out
}
/** Throws a plain sentence when a fixed model is one the sign-in refuses, such as GPT-6.2 with a ChatGPT sign-in. */
export function refuseRefused(agent, model, av) {
  const r = (av?.refused || []).find((x) => x.value === model)
  if (r) throw new Error(`${r.name} ${r.why}: ${AGENT_NAMES[agent]} with ${av.signIn || 'its own sign-in'} refuses it. Pick a tier, such as strongest, or save an OpenAI key with: aretuza keys add openai --name <name>.`)
}

/**
 * What each tier means now, for Settings and `aretuza models tiers`: { mode, date, lanes: [{ agent, agentName,
 * lane, signIn, words, tiers: [{ tier, model, name, note }] }], newer: [lines] }. `how` is { codex: words } from
 * the agents' status. With a saved OpenAI key, Codex shows a second lane for the default key.
 */
export async function tiersView({ fresh = false, how = {} } = {}) {
  const lanes = []
  const add = async (agent, account = null) => {
    try {
      const av = await available(agent, { account, fresh, how: how[agent] || null })
      const tiers = []
      for (const tier of TIERS) {
        const r = await resolveModel(agent, tier, { list: av })
        tiers.push({ tier, model: r.model, name: r.name, note: r.note, newest: r.newest })
      }
      lanes.push({ agent, agentName: AGENT_NAMES[agent], lane: av.lane, account: av.account, signIn: av.signIn, source: av.source, words: av.words, tiers, refused: av.refused || [] })
    } catch (e) { lanes.push({ agent, agentName: AGENT_NAMES[agent], error: e.message, tiers: [] }) }
  }
  await add('claude')
  await add('codex', OWN)
  if (keyEntry('openai')) await add('codex')
  await add('gemini')
  const s = modelSettings()
  const newer = []
  for (const l of lanes) {
    for (const t of l.tiers) {
      const now = s.mode === 'pinned' ? t.newest?.full : t.newest?.model
      const was = s.mode === 'pinned' ? s.pinned[l.lane]?.[t.tier] : s.lastStart[l.lane]?.[t.tier]
      if (!now || !was || now === was || !isNewer(now, was)) continue
      newer.push(s.mode === 'pinned'
        ? `A newer model came for ${TIER_NAMES[t.tier].toLowerCase()} on ${l.agentName}: ${t.newest.name}. You pinned ${modelName(was)}.`
        : `${TIER_NAMES[t.tier]} on ${l.agentName} is ${t.newest.name} now; the last start used ${modelName(was)}.`)
    }
  }
  return { mode: s.mode, date: TABLE_DATE, lanes, newer }
}
