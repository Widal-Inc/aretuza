// Activity: what happened on your sessions while the board was open, in a list under the top bar's Activity button,
// newest first, with how many are new since you last looked. An item is added when a session starts to need you (it
// asks, finished a turn, or waits for your OK to run a command), when your hub's coder takes a ticket that Summon on
// the hub made, and when a moved session is picked up on the hub. A click on an item opens that session. The same
// moments give a browser notice when Browser notices is on (notices.js); the list needs no permission.
// The list is kept in this browser only (localStorage), at most 40 items, with short words: the session's name and
// what happened, never its messages.
import { ago, esc } from './dom.js'

const KEY = 'activity'
const SEEN = 'activity-seen'
const MAX = 40
const get = (k) => { try { return localStorage.getItem(k) } catch { return null } }
const set = (k, v) => { try { localStorage.setItem(k, v) } catch {} }
let items = null
/** The items, newest first. */
export function activity() {
  if (!items) { try { items = JSON.parse(get(KEY) || '[]') } catch { items = [] } if (!Array.isArray(items)) items = [] }
  return items
}
/** Adds one item: { id (a session), kind, title, body, url }. The same session and kind within a minute counts once. */
export function noteActivity(e, now = Date.now()) {
  const list = activity()
  if (list.some((x) => x.id === e.id && x.kind === e.kind && x.title === e.title && now - x.at < 60e3)) return
  list.unshift({ at: now, id: String(e.id || ''), kind: String(e.kind || 'note'), title: String(e.title || '').slice(0, 160), body: String(e.body || '').slice(0, 200), url: /^https:\/\//.test(e.url || '') ? e.url : null })
  if (list.length > MAX) list.length = MAX
  set(KEY, JSON.stringify(list))
}
/** How many items came since the list was last opened. */
export function unseen() { const t = Number(get(SEEN) || 0); return activity().filter((x) => x.at > t).length }
export function markSeen(now = Date.now()) { set(SEEN, String(now)) }
export function clearActivity() { items = []; set(KEY, '[]') }

const KIND_WORD = { permission: 'Waits for your OK', asks: 'Asks you', yourturn: 'Finished a turn', hub: 'On your hub', moved: 'Picked up on the hub' }
/** The list as markup. `notices` says whether this browser shows notices too. */
export function activityHtml({ notices = false } = {}) {
  const list = activity()
  const t = Number(get(SEEN) || 0)
  const rows = list.length
    ? `<ol class="act-list">${list.map((x) => `<li class="act-item k-${esc(x.kind)}${x.at > t ? ' new' : ''}"><button type="button" class="act-open" ${x.url ? `data-act-url="${esc(x.url)}"` : `data-act="open" data-id="${esc(x.id)}"`}><span class="act-kind">${esc(KIND_WORD[x.kind] || 'Note')}</span><b class="act-title">${esc(x.title)}</b>${x.body ? `<span class="act-body">${esc(x.body)}</span>` : ''}<span class="act-when">${esc(ago(x.at))}</span></button></li>`).join('')}</ol>`
    : '<p class="act-empty">Nothing yet. When a session starts to need you, or your hub takes a ticket, it shows here.</p>'
  return `<header class="act-head"><h2>Activity</h2>${list.length ? '<button type="button" class="ghost act-clear" data-act-clear>Clear</button>' : ''}</header>
    ${rows}
    <p class="act-note">${notices ? 'This browser also shows a notice for each one.' : 'Want a notice even in another tab? <button type="button" class="ghost link" data-act-notices>Turn on browser notices</button>'} Kept in this browser only.</p>`
}
