// Keys for the agents' model providers: a Claude setup-token (from `claude setup-token`) or an Anthropic API key,
// an OpenAI API key for Codex, and a Gemini API key for Antigravity CLI. The person saves one with `aretuza keys
// add <provider>` or on the board's Settings page (Settings, Keys). On macOS each key is kept in the login
// keychain (service "aretuza-keys", the provider as the account). Elsewhere, and in the tests
// (ARETUZA_KEY_FILE_STORE=1), each is kept in a file of its own in <tool folder>/keys/, readable by the person
// only. keys.json in the tool's folder holds only what may be shown: when each key was saved, its kind and its
// last 4 characters.
//
// A key is never printed, never sent back to the page, and never written anywhere else. A session the person
// starts with an agent gets that agent's key in its environment only: the command of the new terminal tab
// reads the key from the keychain (or its file) in front of the agent's program, as `NAME="$(security ...)"
// codex ...`, so the key is on no command line, in no shell history, and in no other file. The board's own
// server never reads a key back.
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { keychainDelete, keychainWrite, useKeychain } from './keychain.mjs'
import { home } from './paths.mjs'

const SERVICE = 'aretuza-keys'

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

const metaFile = () => join(home(), 'keys.json')
const keyDir = () => join(home(), 'keys')
const keyFile = (p) => join(keyDir(), p)
const readMeta = () => { try { const m = JSON.parse(readFileSync(metaFile(), 'utf8')); return m && typeof m === 'object' && !Array.isArray(m) ? m : {} } catch { return {} } }
function writeMeta(m) {
  mkdirSync(home(), { recursive: true })
  writeFileSync(metaFile(), `${JSON.stringify(m, null, 2)}\n`, { mode: 0o600 })
  chmodSync(metaFile(), 0o600)
}
function known(p) {
  if (!PROVIDER_IDS.includes(String(p))) throw new Error(`Name a provider: ${PROVIDER_IDS.join(', ')}.`)
  return PROVIDERS[p]
}

/** Where the keys are kept, in words for the person. */
export const keysPlace = () => (useKeychain() ? `your login keychain (${SERVICE})` : `${keyDir()}, readable by you only`)

/** The keys that are saved, as the person may see them: never the key itself. */
export function listKeys() {
  const m = readMeta()
  return PROVIDER_IDS.map((id) => {
    const p = PROVIDERS[id], e = m[id]
    const saved = !!(e && typeof e === 'object' && e.savedAt)
    return {
      provider: id, name: p.name, agent: p.agent, agentName: p.agentName, what: p.what, saved,
      savedAt: saved ? e.savedAt : null, last4: saved && /^[A-Za-z0-9_-]{4}$/.test(String(e.last4)) ? e.last4 : null,
      kind: saved ? String(e.kind || 'key') : null, env: saved && /^[A-Z_]{1,40}$/.test(String(e.env)) ? e.env : null,
    }
  })
}
/** One provider's entry from listKeys(). */
export const keyEntry = (provider) => listKeys().find((k) => k.provider === provider) || null

/**
 * Saves a key for a provider, in place of one saved before. Checks only its form, never with the provider.
 * Returns the entry as listKeys() shows it. Throws a plain sentence, never with the key in it.
 */
export function saveKey(provider, key) {
  const p = known(provider)
  const k = String(key ?? '').trim()
  if (!k) throw new Error(`Paste ${p.what}.`)
  if (!p.form.test(k)) throw new Error(`That is not ${p.what}. ${p.formWords}`)
  if (useKeychain()) keychainWrite(SERVICE, provider, k)
  else {
    mkdirSync(keyDir(), { recursive: true, mode: 0o700 })
    chmodSync(keyDir(), 0o700)
    writeFileSync(keyFile(provider), k, { mode: 0o600 })
    chmodSync(keyFile(provider), 0o600)
  }
  const m = readMeta()
  m[provider] = { savedAt: Date.now(), last4: k.slice(-4), kind: p.kindOf(k), env: p.envOf(k) }
  writeMeta(m)
  return keyEntry(provider)
}

/** Deletes a provider's key. Returns whether one was saved. */
export function removeKey(provider) {
  known(provider)
  const m = readMeta()
  const had = !!m[provider]
  if (useKeychain()) keychainDelete(SERVICE, provider)
  rmSync(keyFile(provider), { force: true })
  delete m[provider]
  writeMeta(m)
  return had
}

const sh = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`
/**
 * What a new tab sets in front of an agent's program when a key is saved for its provider: { NAME: shell
 * expression }, such as { OPENAI_API_KEY: '$(security find-generic-password -s aretuza-keys -a openai -w)' }.
 * The expression reads the key where the agent starts, so the key itself is in no command. Empty when no key
 * is saved.
 */
export function keyEnv(provider) {
  if (!PROVIDER_IDS.includes(String(provider))) return {}
  const e = keyEntry(provider)
  if (!e?.saved || !e.env) return {}
  const read = useKeychain()
    ? `$(security find-generic-password -s ${SERVICE} -a ${provider} -w 2>/dev/null)`
    : `$(cat ${sh(keyFile(provider))} 2>/dev/null)`
  return { [e.env]: read }
}
