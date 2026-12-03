// Keys for the agents' model providers: a Claude setup-token (from `claude setup-token`, which signs in with one
// Claude subscription) or an Anthropic API key, an OpenAI API key for Codex, and a Gemini API key for Antigravity
// CLI. A provider can have several keys, each with a name of its own, such as three Claude subscriptions named
// work, personal and team. One key of each provider is its default. The person saves one with `aretuza keys add
// <provider> --name <name>` or on the board's Settings page (Settings, Keys).
//
// On macOS each key is kept in the login keychain: service "aretuza-keys", account "<provider>:<name>". A key saved
// before keys had names was kept under the account "<provider>" and is now the key named Default: it stays where
// it is, so no key is ever moved or read for that. Elsewhere, and in the tests (ARETUZA_KEY_FILE_STORE=1), each
// key is kept in a file of its own in <tool folder>/keys/, readable by the person only. keys.json in the tool's
// folder holds only what may be shown: each key's name, kind, last 4 characters and the day it was saved, and
// which key is the default.
//
// A key is never printed, never sent back to the page, and never written anywhere else. A session the person
// starts with an agent gets one key in its environment only: the command of the new terminal tab reads the key
// from the keychain (or its file) in front of the agent's program, as `NAME="$(security ...)" codex ...`, so the
// key is on no command line, in no shell history, and in no other file. The board's own server reads a key in
// one case only: an OpenAI key, to ask OpenAI which models that key may use (readKey, model-tiers.mjs).
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { keychainDelete, keychainRead, keychainWrite, useKeychain } from './keychain.mjs'
import { home } from './paths.mjs'

const SERVICE = 'aretuza-keys'
/** The name of a key: letters, digits, "-", "_" and ".", at most 32 characters, such as work or team-2. */
export const KEY_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,31}$/
/** The name a key gets when none is given, and the name of a key saved before keys had names. */
export const DEFAULT_NAME = 'Default'
/** The account choice that means: no saved key, the agent signs in its own way. */
export const OWN = 'own'

/**
 * The providers a key can be saved for: which agent uses it, what it is, how to tell it by its form, and the
 * variable the agent reads it from. A Claude setup-token (sk-ant-oat...) goes to CLAUDE_CODE_OAUTH_TOKEN, an
 * Anthropic API key (sk-ant-api...) to ANTHROPIC_API_KEY.
 */
export const PROVIDERS = {
  claude: {
    id: 'claude', name: 'Claude', agent: 'claude', agentName: 'Claude Code',
    what: 'a Claude setup-token (made with: claude setup-token) or an Anthropic API key',
    form: /^sk-ant-[A-Za-z0-9_-]{20,400}$/,
    formWords: 'It starts with sk-ant-.',
    kindOf: (k) => (/^sk-ant-oat/.test(k) ? 'setup-token' : 'API key'),
    envOf: (k) => (/^sk-ant-oat/.test(k) ? 'CLAUDE_CODE_OAUTH_TOKEN' : 'ANTHROPIC_API_KEY'),
  },
  openai: {
    id: 'openai', name: 'OpenAI', agent: 'codex', agentName: 'Codex',
    what: 'an OpenAI API key',
    form: /^sk-[A-Za-z0-9_-]{20,400}$/,
    formWords: 'It starts with sk-.',
    kindOf: () => 'API key',
    envOf: () => 'OPENAI_API_KEY',
  },
  gemini: {
    id: 'gemini', name: 'Gemini', agent: 'gemini', agentName: 'Antigravity CLI',
    what: 'a Gemini API key',
    form: /^[A-Za-z0-9_-]{30,200}$/,
    formWords: 'It is letters, digits, "-" and "_", such as AIza followed by 35 more.',
    kindOf: () => 'API key',
    envOf: () => 'GEMINI_API_KEY',
  },
}
export const PROVIDER_IDS = Object.keys(PROVIDERS)
/** The provider of an agent's key: claude for Claude Code, openai for Codex, gemini for Antigravity CLI. */
export const providerOf = (agent) => PROVIDER_IDS.find((p) => PROVIDERS[p].agent === agent) || null
/** A key's kind in words: a Claude setup-token signs in with a subscription. */
export const kindWords = (kind) => (kind === 'setup-token' ? 'subscription (setup-token)' : String(kind || 'key'))

const metaFile = () => join(home(), 'keys.json')
const keyDir = () => join(home(), 'keys')
// Where one key is kept: its keychain account, and the name of its file in the file store.
const itemOf = (provider, name) => `${provider}:${name}`
const keyFile = (item) => join(keyDir(), item)
const ITEM = /^[a-z]+(:[A-Za-z0-9][A-Za-z0-9_.-]{0,31})?$/

/**
 * keys.json as it is now: { version: 2, providers: { <provider>: { default, keys: { <name>: { savedAt, last4,
 * kind, env, item } } } } }. A file from before keys had names ({ <provider>: { savedAt, last4, kind, env } })
 * is read as one key named Default, kept where it was.
 */
function readMeta() {
  let m = null
  try { m = JSON.parse(readFileSync(metaFile(), 'utf8')) } catch {}
  if (!m || typeof m !== 'object' || Array.isArray(m)) return { version: 2, providers: {} }
  if (m.version === 2 && m.providers && typeof m.providers === 'object') return m
  const providers = {}
  for (const p of PROVIDER_IDS) {
    const e = m[p]
    if (e && typeof e === 'object' && e.savedAt) providers[p] = { default: DEFAULT_NAME, keys: { [DEFAULT_NAME]: { savedAt: e.savedAt, last4: e.last4, kind: e.kind, env: e.env, item: p } } }
  }
  return { version: 2, providers }
}
function writeMeta(m) {
  mkdirSync(home(), { recursive: true })
  writeFileSync(metaFile(), `${JSON.stringify(m, null, 2)}\n`, { mode: 0o600 })
  chmodSync(metaFile(), 0o600)
}
function known(p) {
  if (!PROVIDER_IDS.includes(String(p))) throw new Error(`Name a provider: ${PROVIDER_IDS.join(', ')}.`)
  return PROVIDERS[p]
}
function goodName(name) {
  const n = String(name ?? '').trim()
  if (!KEY_NAME.test(n)) throw new Error('A key\'s name is letters, digits, "-", "_" or ".", at most 32 characters, such as work or team-2.')
  if (n.toLowerCase() === OWN) throw new Error(`"${OWN}" means the agent's own sign-in, so no key can have that name.`)
  return n
}

/** Where the keys are kept, in words for the person. */
export const keysPlace = () => (useKeychain() ? `your login keychain (${SERVICE})` : `${keyDir()}, readable by you only`)

/** One key as the person may see it: never the key itself. */
function shown(provider, name, e, def) {
  return {
    provider, providerName: PROVIDERS[provider].name, name, savedAt: e.savedAt || null,
    last4: /^[A-Za-z0-9_-]{4}$/.test(String(e.last4)) ? e.last4 : null, kind: String(e.kind || 'key'),
    env: /^[A-Z_]{1,40}$/.test(String(e.env)) ? e.env : null, default: name === def, saved: true,
    item: typeof e.item === 'string' && ITEM.test(e.item) ? e.item : itemOf(provider, name),
  }
}
/** A provider's keys, the default first, then by the day they were saved. */
function keysOf(m, provider) {
  const p = m.providers?.[provider]
  if (!p || typeof p.keys !== 'object') return []
  const names = Object.keys(p.keys).filter((n) => KEY_NAME.test(n) && p.keys[n]?.savedAt)
  const def = names.includes(p.default) ? p.default : names[0] || null
  return names.map((n) => shown(provider, n, p.keys[n], def)).sort((a, b) => (b.default - a.default) || (a.savedAt - b.savedAt))
}

/** The keys that are saved, per provider, as the person may see them: never a key. */
export function listKeys() {
  const m = readMeta()
  return PROVIDER_IDS.map((id) => {
    const p = PROVIDERS[id]
    const keys = keysOf(m, id).map(({ item, ...k }) => k)
    return { provider: id, name: p.name, agent: p.agent, agentName: p.agentName, what: p.what, saved: keys.length > 0, default: keys.find((k) => k.default)?.name || null, keys }
  })
}
/** One key of a provider: the one with that name, or the default when no name is given. Null when there is none. */
export function keyEntry(provider, name = null) {
  if (!PROVIDER_IDS.includes(String(provider))) return null
  const list = keysOf(readMeta(), provider)
  return (name == null || name === '' ? list.find((k) => k.default) : list.find((k) => k.name === name)) || null
}
/** The names of a provider's keys, the default first. */
export const keyNames = (provider) => keysOf(readMeta(), provider).map((k) => k.name)

/**
 * The account a session of a provider's agent runs on: { key, account, own }. `choice` is the name of a saved key,
 * OWN for the agent's own sign-in, or nothing for the default key (the agent's own sign-in when no key is
 * saved). `account` is the key's name, or OWN. Throws a plain sentence for a name that is not saved.
 */
export function chooseAccount(provider, choice = null) {
  const c = choice == null ? '' : String(choice).trim()
  if (c.toLowerCase() === OWN) return { key: null, account: OWN, own: true }
  if (!c) { const key = keyEntry(provider); return key ? { key, account: key.name, own: false } : { key: null, account: OWN, own: true } }
  const key = keyEntry(provider, c)
  if (!key) {
    const names = keyNames(provider)
    const p = PROVIDERS[provider]
    throw new Error(`There is no ${p?.name || provider} key named "${c.slice(0, 40)}".${names.length ? ` The saved ones: ${names.join(', ')}.` : ` Save one with: aretuza keys add ${provider} --name ${KEY_NAME.test(c) ? c : 'work'}`} Or use "${OWN}" for ${p?.agentName || 'the agent'}'s own sign-in.`)
  }
  return { key, account: key.name, own: false }
}

/**
 * Saves a key for a provider under a name, in place of a key saved before under that name. The first key of a
 * provider becomes its default. Checks only its form, never with the provider. Returns the key as listKeys()
 * shows it. Throws a plain sentence, never with the key in it.
 */
export function saveKey(provider, key, { name = DEFAULT_NAME, makeDefault = false } = {}) {
  const p = known(provider)
  const n = goodName(name)
  const k = String(key ?? '').trim()
  if (!k) throw new Error(`Paste ${p.what}.`)
  if (!p.form.test(k)) throw new Error(`That is not ${p.what}. ${p.formWords}`)
  const m = readMeta()
  const entry = m.providers[provider] || { default: null, keys: {} }
  // A key saved again under its name stays where it was kept (a key from before names keeps its old place).
  const was = entry.keys[n]?.item
  const item = typeof was === 'string' && ITEM.test(was) ? was : itemOf(provider, n)
  if (useKeychain()) keychainWrite(SERVICE, item, k)
  else {
    mkdirSync(keyDir(), { recursive: true, mode: 0o700 })
    chmodSync(keyDir(), 0o700)
    writeFileSync(keyFile(item), k, { mode: 0o600 })
    chmodSync(keyFile(item), 0o600)
  }
  entry.keys[n] = { savedAt: Date.now(), last4: k.slice(-4), kind: p.kindOf(k), env: p.envOf(k), item }
  if (makeDefault || !entry.default || !entry.keys[entry.default]) entry.default = n
  m.providers[provider] = entry
  writeMeta(m)
  return keyEntry(provider, n)
}

/**
 * Deletes one key of a provider. With no name, the provider's only key; a provider with several keys needs the
 * name. When the default goes, the oldest key left becomes the default. Returns whether a key was deleted.
 */
export function removeKey(provider, name = null) {
  const p = known(provider)
  const m = readMeta()
  const entry = m.providers[provider]
  const names = entry ? keysOf(m, provider).map((k) => k.name) : []
  if (!names.length) return false
  let n = name == null || name === '' ? null : String(name).trim()
  if (n == null) {
    if (names.length > 1) throw new Error(`${p.name} has ${names.length} keys: ${names.join(', ')}. Name the one to remove.`)
    n = names[0]
  }
  if (!names.includes(n)) return false
  const item = keysOf(m, provider).find((k) => k.name === n).item
  if (useKeychain()) keychainDelete(SERVICE, item)
  rmSync(keyFile(item), { force: true })
  delete entry.keys[n]
  if (entry.default === n) entry.default = keysOf(m, provider).filter((k) => k.name !== n).sort((a, b) => a.savedAt - b.savedAt)[0]?.name || null
  if (!Object.keys(entry.keys).length) delete m.providers[provider]
  writeMeta(m)
  return true
}

/** Makes one saved key the provider's default. Returns the provider's keys as listKeys() shows them. */
export function setDefaultKey(provider, name) {
  const p = known(provider)
  const n = String(name ?? '').trim()
  const m = readMeta()
  if (!keysOf(m, provider).some((k) => k.name === n)) throw new Error(`There is no ${p.name} key named "${n.slice(0, 40)}".`)
  m.providers[provider].default = n
  writeMeta(m)
  return listKeys().find((x) => x.provider === provider)
}

/**
 * A saved key itself, read from the keychain or its file, or null. Only for asking the provider which models the
 * key may use (model-tiers.mjs): it goes to that provider only, and is never printed or kept anywhere else.
 */
export function readKey(provider, name = null) {
  const e = keyEntry(provider, name)
  if (!e) return null
  if (useKeychain()) return keychainRead(SERVICE, e.item)
  try { return readFileSync(keyFile(e.item), 'utf8').trim() || null } catch { return null }
}

const sh = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`
/**
 * What a new tab sets in front of an agent's program for one saved key: { NAME: shell expression }, such as
 * { OPENAI_API_KEY: '$(security find-generic-password -s aretuza-keys -a openai:work -w)' }. The expression reads
 * the key where the agent starts, so the key itself is in no command. `name` is the key's name, or nothing for
 * the default. Empty when there is no such key.
 */
export function keyEnv(provider, name = null) {
  if (!PROVIDER_IDS.includes(String(provider))) return {}
  const e = keyEntry(provider, name)
  if (!e?.env) return {}
  const read = useKeychain()
    ? `$(security find-generic-password -s ${SERVICE} -a ${e.item} -w 2>/dev/null)`
    : `$(cat ${sh(keyFile(e.item))} 2>/dev/null)`
  return { [e.env]: read }
}
