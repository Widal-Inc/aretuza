// A person's agent sessions on a Widal.Factory hub, for the sessions board (`widal ui`). The person makes a
// personal token on the hub's Set up page (the Widal.Code card) and gives it to `widal hub connect <hub address>`; the token is
// kept in <tool folder>/hub.json, readable by the person only, and is sent to that hub and nowhere else. The
// hub answers only for the person's own sessions (GET /api/app/my/sessions), so the board never sees anyone
// else's. Nothing here writes to the hub.
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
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

/** The saved connection, or null. */
export function readHub() {
  try {
    const h = JSON.parse(readFileSync(file(), 'utf8'))
    return h && typeof h.url === 'string' && typeof h.token === 'string' ? h : null
  } catch { return null }
}
export function saveHub(url, token) {
  mkdirSync(home(), { recursive: true })
  writeFileSync(file(), `${JSON.stringify({ url, token, savedAt: Date.now() })}\n`, { mode: 0o600 })
  chmodSync(file(), 0o600)
}
export function forgetHub() { rmSync(file(), { force: true }) }
export const hubFile = file

/** The person's sessions as the hub lists them. Throws with a sentence a person can act on. */
export async function fetchHubSessions({ url, token }, { fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  let res
  try {
    res = await fetchImpl(`${url}/api/app/my/sessions`, { headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) })
  } catch (e) {
    throw new Error(`The hub at ${url} did not answer: ${e.cause?.code || e.name || e.message}.`)
  }
  if (res.status === 401 || res.status === 403) throw new Error('The hub refused the token: it may be revoked or expired. Make a new one on the hub\'s Set up page (the Widal.Code card) and run widal hub connect again.')
  if (res.status === 404) throw new Error('This hub has no personal tokens yet: it needs an update.')
  if (!res.ok) throw new Error(`The hub answered ${res.status}: it could not list your sessions just now.`)
  let body
  try { body = await res.json() } catch { throw new Error('The hub answered with something that is not a list of sessions.') }
  return Array.isArray(body?.sessions) ? body.sessions : []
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
export function hubView() {
  const h = readHub()
  if (!h) return { connected: false, sessions: [] }
  if (!state.busy && Date.now() - state.at > HUB_SECONDS * 1000) {
    state.busy = true
    fetchHubSessions(h).then((list) => { state.sessions = list; state.error = null }).catch((e) => { state.error = e.message }).finally(() => { state.at = Date.now(); state.busy = false })
  }
  return { connected: true, url: h.url, at: state.at || null, error: state.error, sessions: boardSessions(state.sessions, h.url) }
}
/** For tests: forget what was read. */
export function resetHubView() { Object.assign(state, { at: 0, sessions: [], error: null, busy: false }) }
