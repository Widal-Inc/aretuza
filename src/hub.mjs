// A person's agent sessions on a Widal.Factory hub, for the sessions board (`aretuza ui`). The person makes a
// personal token on the hub's Set up page (the Aretuza.Code card) and gives it to `aretuza hub connect <hub address>`. On macOS
// the token is kept in the login keychain (service "widal-code-hub"), elsewhere in <tool folder>/hub.json, readable by the
// person only; hub.json always holds the hub's address. The token is sent to that hub and nowhere else. The
// hub answers only for the person's own sessions (GET /api/app/my/sessions), so the board never sees anyone
// else's. After a Move to hub (src/move.mjs) the board also reads the start of a new coder session's conversation,
// to find the one that took the moved ticket. Nothing here writes to the hub.
import { chmodSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { keychainDelete, keychainRead, keychainWrite, useKeychain } from './keychain.mjs'
import { home } from './paths.mjs'

/** How often the board reads the hub, in seconds, while its page is open. */
export const HUB_SECONDS = 30
/** A personal token of the hub: its prefix and at least 32 characters of base64url. */
export const HUB_TOKEN = /^whub_[A-Za-z0-9_-]{32,}$/

const file = () => join(home(), 'hub.json')

/** The hub's origin from what the person typed; https only, except on this computer. */
export function hubAddress(raw) {
  let u
  try { u = new URL(String(raw ?? '').trim()) } catch { throw new Error('That is not an address. Give the hub\'s address, for example https://factory.example.com') }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Error('The hub\'s address must start with https://, so that the token never travels in the clear.')
  return u.origin
}

// The keychain on macOS (keychain.mjs), under the service below, with the hub's address as the account.
// ARETUZA_HUB_FILE_STORE=1 (or WIDAL_HUB_FILE_STORE=1, for one release) keeps it in the file instead (the tests use it).
const SERVICE = 'widal-code-hub'

// The connection, read again only when hub.json changes, so that the board asks the keychain once.
let cached = null
/** The saved connection, or null. */
export function readHub() {
  let st
  try { st = statSync(file()) } catch { cached = null; return null }
  if (cached && cached.mtime === st.mtimeMs) return cached.hub
  let h
  try { h = JSON.parse(readFileSync(file(), 'utf8')) } catch { return null }
  if (!h || typeof h.url !== 'string') return null
  const token = typeof h.token === 'string' ? h.token : h.store === 'keychain' ? keychainRead(SERVICE, h.url) : null
  const hub = token ? { url: h.url, token, savedAt: h.savedAt } : null
  cached = { mtime: st.mtimeMs, hub }
  return hub
}
export function saveHub(url, token) {
  mkdirSync(home(), { recursive: true })
  let record = { url, token, savedAt: Date.now() }
  if (useKeychain()) { keychainWrite(SERVICE, url, token); record = { url, store: 'keychain', savedAt: record.savedAt } }
  writeFileSync(file(), `${JSON.stringify(record)}\n`, { mode: 0o600 })
  chmodSync(file(), 0o600)
  cached = null
}
export function forgetHub() {
  const h = (() => { try { return JSON.parse(readFileSync(file(), 'utf8')) } catch { return null } })()
  if (h?.store === 'keychain' && typeof h.url === 'string') keychainDelete(SERVICE, h.url)
  rmSync(file(), { force: true })
  cached = null
}
/** Where the token is kept, in words for the person. */
export const tokenPlace = () => (useKeychain() ? 'your login keychain (Aretuza.Code hub)' : `${file()}, readable by you only`)
export const hubFile = file

/**
 * The person's sessions as the hub lists them. Throws with a sentence a person can act on. The board reads it in the
 * background, so it waits up to 30 seconds: a hub on 4 Dec 2026 took about 11 seconds to answer this list.
 */
export async function fetchHubSessions({ url, token }, { fetchImpl = fetch, timeoutMs = 30000 } = {}) {
  let res
  try {
    res = await fetchImpl(`${url}/api/app/my/sessions`, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) })
  } catch (e) {
    throw new Error(`The hub at ${url} did not answer: ${e.cause?.code || e.name || e.message}.`)
  }
  if (res.status === 401 || res.status === 403) throw new Error('The hub refused the token: it may be revoked or expired. Make a new one on the hub\'s Set up page (the Aretuza.Code card) and run aretuza hub connect again.')
  if (res.status === 404) throw new Error('This hub has no personal tokens yet: it needs an update.')
  if (!res.ok) throw new Error(`The hub answered ${res.status}: it could not list your sessions just now.`)
  let body
  try { body = await res.json() } catch { throw new Error('The hub answered with something that is not a list of sessions.') }
  return Array.isArray(body?.sessions) ? body.sessions : []
}

/**
 * The start of the newest conversation of one of the person's hub sessions: its chat transcript, read with the token
 * (GET .../chat/transcript, which never wakes a session), by the session's id on the hub's host (`hostSession`).
 * For Move to hub only: the board looks in it for the ticket a moved session went to, and keeps nothing of it.
 * Gives the text, or '' when the hub has none to give.
 */
export async function fetchHubTranscript({ url, token }, hostSession, { fetchImpl = fetch, timeoutMs = 30000, max = 1048576 } = {}) {
  if (!/^[A-Za-z0-9_.-]{1,160}$/.test(String(hostSession || ''))) return ''
  const res = await fetchImpl(`${url}/api/app/my/sessions/${encodeURIComponent(hostSession)}/chat/transcript?max=${max}`, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) })
  if (!res.ok) return ''
  let body = null
  try { body = await res.json() } catch { return '' }
  return typeof body?.text === 'string' ? body.text : ''
}

const word = (s) => String(s || '').replace(/[-_]+/g, ' ').trim()
const capital = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s)
/** Where a hub session stands, in the board's words. */
export function hubState(s) {
  if (s.needsSignin) return 'asks'
  if (s.gone) return 'ended'
  if (s.state === 'paused') return 'parked'
  return 'working'
}
/** The hub's sessions as the board shows them: the same fields as a session on this computer, and a link to its page. */
export function boardSessions(list, url) {
  return (Array.isArray(list) ? list : []).filter((s) => s && typeof s.id === 'string' && /^[\w.:-]{1,120}$/.test(s.id)).map((s) => {
    const state = hubState(s)
    const what = s.needsSignin ? 'Waits for you to sign in to Claude: open it on the hub and type /login in its terminal.'
      : s.gone ? 'Its machine is gone: Start fresh on the hub ends it.'
      : s.state === 'starting' ? 'Starts on the Factory.'
      : s.state === 'paused' ? (s.held ? 'Asleep, and held asleep.' : 'Asleep on the Factory.')
      : 'Runs on the Factory.'
    const at = Number(s.changedAt) || Number(s.createdAt) || null
    return {
      id: `hub:${s.id}`, agent: 'Widal.Factory', hub: true, state, since: at, lastAt: at,
      name: word(s.agent) || word(s.role) || s.id, project: 'Widal.Factory',
      title: `${capital(word(s.role)) || 'Session'}${s.standing ? ', standing' : ''}${s.work ? ` on ${s.work}` : ''}`,
      lastText: what, hubUrl: `${url}/sessions/${encodeURIComponent(s.id)}`, work: s.work || null,
      asks: s.needsSignin ? ['Sign in to Claude in this Factory session: open it on the hub and type /login'] : [],
      files: [], filesCount: 0, prs: [], terminal: null, tty: null, cwd: null,
    }
  })
}

// The board's copy of the hub's list: read at most every HUB_SECONDS, in the background, only while the
// page asks for the board.
const state = { at: 0, sessions: [], error: null, busy: false }
let reading = null
/** Reads the hub's list into the board's copy, one read at a time: a second call waits for the read under way. */
function readAgain(h) {
  if (!reading) {
    state.busy = true
    reading = fetchHubSessions(h).then((list) => { state.sessions = list; state.error = null }).catch((e) => { state.error = e.message }).finally(() => { state.at = Date.now(); state.busy = false; reading = null })
  }
  return reading
}
/**
 * The hub's list as the hub gives it, read again first when the board's copy is older than `maxAge` milliseconds:
 * Summon on the hub follows its ticket with it. Gives [] without a hub.
 */
export async function freshHubSessions(maxAge = HUB_SECONDS * 1000) {
  const h = readHub()
  if (!h) return []
  if (Date.now() - state.at > maxAge) await readAgain(h)
  return state.sessions
}
export function hubView() {
  const h = readHub()
  if (!h) return { connected: false, sessions: [] }
  if (!state.busy && Date.now() - state.at > HUB_SECONDS * 1000) readAgain(h)
  return { connected: true, url: h.url, at: state.at || null, error: state.error, sessions: boardSessions(state.sessions, h.url) }
}
/** The hub's list as it was read last, as the hub gives it: Move to hub looks in it for the session that took a ticket. */
export const hubSessionsRead = () => state.sessions
/** For tests: forget what was read. */
/** Starts the board's copy again: empty, or with the list just read (as connecting does), so it is not read twice. */
export function resetHubView(list = null) { reading = null; Object.assign(state, { at: list ? Date.now() : 0, sessions: list || [], error: null, busy: false }) }
