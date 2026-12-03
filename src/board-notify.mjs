// The board's own notifications: the board's server (aretuza ui) tells the person, with a macOS notification,
// when something needs them, also while the board's page is closed or in a tab behind others. Three kinds,
// each on or off in Settings:
//   - needs: a session on this Mac starts to need the person (it asks a question, finished its turn, or has
//     been idle for hours with things still open for them);
//   - cache: a session that waits for the person has 5 minutes left of its prompt cache, so an answer now
//     keeps it;
//   - hub: a session on the person's Widal.Factory hub starts to ask something of them.
// macOS shows them under Script Editor, the program that sends them (osascript), in System Settings >
// Notifications. The browser's own notifications on the board's page stay as a second way.
//
// Each notice is sent once: a key names the event (the session and when its wait began, or when its cache
// ends), and a key that was sent is never sent again. The first look after the server starts only learns what
// waits already, so a restart never repeats old notices. At most one notice goes out every 20 seconds and at
// most 6 in 10 minutes; what comes faster is put together into the next one. The settings are kept in ui.json
// in the tool's folder, under "notify".
import { execFile } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { envSetting, home } from './paths.mjs'

/** The kinds of notice, in the order Settings lists them. */
export const KINDS = ['needs', 'cache', 'hub']
/** The settings when none are saved: all on. */
export const NOTIFY_DEFAULTS = Object.freeze({ on: true, needs: true, cache: true, hub: true })
/** Minutes before a cache ends that its notice comes. */
export const CACHE_LEAD_MIN = 5
/** At least this many seconds between two notices, and at most MAX_IN_WINDOW in WINDOW_MIN minutes. */
export const GAP_SECONDS = 20
export const MAX_IN_WINDOW = 6
export const WINDOW_MIN = 10
// A notice that waited this long for its turn is dropped: it would come too late to help.
const STALE_MIN = 10
const SENT_KEEP_MS = 24 * 3600e3

const uiFile = () => join(home(), 'ui.json')
const readUi = () => { try { return JSON.parse(readFileSync(uiFile(), 'utf8')) || {} } catch { return {} } }

/** The notification settings: { on, needs, cache, hub }. */
export function notifySettings() {
  const n = readUi().notify
  const out = { ...NOTIFY_DEFAULTS }
  if (n && typeof n === 'object') for (const k of ['on', ...KINDS]) if (typeof n[k] === 'boolean') out[k] = n[k]
  return out
}
/** Changes some of the settings; any field that is not true or false is left as it was. Gives all of them. */
export function saveNotifySettings(change = {}) {
  const next = notifySettings()
  for (const k of ['on', ...KINDS]) if (typeof change?.[k] === 'boolean') next[k] = change[k]
  mkdirSync(home(), { recursive: true })
  writeFileSync(uiFile(), JSON.stringify({ ...readUi(), notify: next }))
  return next
}

/** Text as an AppleScript string: in quotes, with a backslash before each backslash and each quote. */
export const appleText = (t) => `"${String(t).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
/** The AppleScript line that shows one notice, with a sound. */
export const noticeScript = ({ title, body, sound = 'Glass' }) => `display notification ${appleText(String(body).slice(0, 240))} with title ${appleText(String(title).slice(0, 120))} sound name ${appleText(sound)}`

/**
 * Sends one macOS notification with osascript, as a list of arguments and never through a shell. Gives
 * { sent: true } when osascript ran, else { sent: false, error }. osascript cannot tell whether macOS showed it:
 * notifications of Script Editor may be off. Never sends under `node --test`, so no test shows a real notice.
 */
export function macNotify(notice, { run = execFile, platform = process.platform } = {}) {
  if (process.env.NODE_TEST_CONTEXT) return Promise.resolve({ sent: false, error: 'not sent in a test' })
  if (platform !== 'darwin') return Promise.resolve({ sent: false, error: 'macOS notifications need a Mac' })
  return new Promise((ok) => {
    try {
      run('osascript', ['-e', noticeScript(notice)], { timeout: 5000 }, (err) => ok(err ? { sent: false, error: String(err.message || err).split('\n')[0].slice(0, 200) } : { sent: true }))
    } catch (e) { ok({ sent: false, error: String(e.message || e).slice(0, 200) }) }
  })
}

const NEEDS = new Set(['asks', 'yourturn'])
const openOf = (s) => (s?.actions || []).filter((a) => !a.done)
/** Whether a session on the board needs its person: the same rule as the board's page (needsYou in decisions.js). */
export function needsPerson(s) {
  if (!s) return false
  if (NEEDS.has(s.state)) return true
  return !s.hub && s.state === 'parked' && openOf(s).length > 0
}
const nameOf = (s) => s.name || s.project || String(s.id || '').slice(0, 8)
const short = (t, n) => { t = String(t || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t }
const clockOf = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
// The sentences of a message as plain text, without code blocks and markdown marks. The page has a fuller
// version (decisions.js); this one is enough for one line of a notice, and keeps the server free of the page's files.
const sentencesOf = (t) => String(t || '').replace(/```[\s\S]*?```/g, ' ').replace(/[`*#>|]/g, '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s+(?=[^a-z])/).filter(Boolean)
/** What a session waits for, in one line: its first open item, else the last question of its last message, else its end. */
export function whatItNeeds(s) {
  const open = openOf(s)
  if (open.length) return open[0].text + (open.length > 1 ? ` (and ${open.length - 1} more)` : '')
  const all = sentencesOf(s.lastText)
  return [...all].reverse().find((x) => /\?["')\]]*$/.test(x)) || all.at(-1) || (s.state === 'asks' ? 'It asks you something.' : 'It finished its turn.')
}

/** The events of one look at the board, before the checks of what was sent: [{ kind, key, title, body, id }]. */
export function eventsOf(sessions = [], { now = Date.now(), cacheCovered = () => false } = {}) {
  const out = []
  for (const s of sessions) {
    if (!s?.id) continue
    if (needsPerson(s)) {
      const since = s.since || s.lastAt || 0
      if (s.hub) out.push({ kind: 'hub', id: s.id, key: `hub:${s.id}:${since}`, title: `${nameOf(s)} on the hub asks you`, body: short(whatItNeeds(s), 180) })
      else {
        const verb = s.state === 'asks' ? 'asks you' : s.state === 'yourturn' ? 'finished its turn' : 'waits for you'
        out.push({ kind: 'needs', id: s.id, key: `needs:${s.id}:${since}`, title: `${nameOf(s)} ${verb}`, body: short(whatItNeeds(s), 180) })
        const left = s.cacheUntil ? s.cacheUntil - now : 0
        if (left > 0 && left <= CACHE_LEAD_MIN * 60e3 && !cacheCovered(s)) {
          out.push({ kind: 'cache', id: s.id, key: `cache:${s.id}:${s.cacheUntil}`, title: `${nameOf(s)}: cache ends at ${clockOf(s.cacheUntil)}`, body: `Answer before ${clockOf(s.cacheUntil)} to keep its prompt cache${s.ctx ? ` (${Math.round(s.ctx / 1000)}k tokens)` : ''}. After that the next answer reads it all again at the full price.`, until: s.cacheUntil })
        }
      }
    }
  }
  return out
}

/** Several notices that came at once, as one: the first in full, and how many more. */
export function combine(list) {
  if (list.length === 1) return { title: `Aretuza.Code: ${list[0].title}`, body: list[0].body }
  const names = [...new Set(list.map((e) => e.title))]
  return { title: `Aretuza.Code: ${list.length} things need you`, body: short(`${names[0]}; ${names.slice(1, 3).join('; ')}${names.length > 3 ? ` and ${names.length - 3} more` : ''}. Open the board to see them.`, 240) }
}

/**
 * Watches the board and sends the notices. `send(notice)` shows one (macNotify by default; a test gives a
 * stand-in), `settings()` gives the settings, `now()` the clock, `cacheCovered(s)` whether another notice of
 * the tool (aretuza nudge) already warns before this session's cache ends.
 */
export class BoardNotifier {
  constructor({ send = macNotify, settings = notifySettings, now = () => Date.now(), cacheCovered = () => false } = {}) {
    Object.assign(this, { send, settings, now, cacheCovered })
    this.sent = new Map() // key -> when it was sent, or learned at the first look
    this.pending = []
    this.history = [] // when each notice went out
    this.first = true
    this.log = [] // the last notices, for the Settings page
  }

  /** One look at the board's sessions: learns the new events and sends what is due. Gives the notices sent now. */
  async check(sessions) {
    const now = this.now()
    const cfg = this.settings()
    for (const [k, at] of this.sent) if (now - at > SENT_KEEP_MS) this.sent.delete(k)
    const events = eventsOf(sessions, { now, cacheCovered: this.cacheCovered })
    if (this.first) {
      // What waits already when the board starts is not news.
      for (const e of events) this.sent.set(e.key, now)
      this.first = false
      return []
    }
    for (const e of events) {
      if (this.sent.has(e.key)) continue
      this.sent.set(e.key, now)
      if (cfg.on && cfg[e.kind]) this.pending.push({ ...e, at: now })
    }
    return this.flush(now)
  }

  /** Sends what waits, put together, when the rate allows. */
  async flush(now = this.now()) {
    const cfg = this.settings()
    this.pending = this.pending.filter((e) => cfg.on && cfg[e.kind] && now - e.at <= STALE_MIN * 60e3 && !(e.until && e.until <= now))
    if (!this.pending.length) return []
    this.history = this.history.filter((t) => now - t <= WINDOW_MIN * 60e3)
    if (this.history.length && now - this.history.at(-1) < GAP_SECONDS * 1000) return []
    if (this.history.length >= MAX_IN_WINDOW) return []
    const batch = this.pending
    this.pending = []
    this.history.push(now)
    const notice = combine(batch)
    const r = await this.send(notice)
    this.log = [{ at: now, ...notice, kinds: [...new Set(batch.map((e) => e.kind))], sent: !!r?.sent, error: r?.error || null }, ...this.log].slice(0, 5)
    return [notice]
  }

  /** The test notice of the Settings page: sent at once, outside the rate limit. */
  async test() {
    return this.send({ title: 'Aretuza.Code: a test notification', body: 'This is how the board tells you when a session needs you.' })
  }
}

/** Whether the board's notices run at all: ARETUZA_UI_NOTIFY=0 turns them off for this run. */
export const notifyEnabled = () => envSetting('UI_NOTIFY') !== '0'
