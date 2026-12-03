// The board's notices in this browser: a notice when a session starts to need the person, shown by the browser
// while a page of the board is open in a tab. A click brings the board to the front and opens that session
// (#s=<id>, link.js). They are on when Browser notices is on, a choice kept in this browser (localStorage
// "notify"); the tower, the Library's page, the /prs page and the Settings page share it.
//
// The board's server sends no notice of its own. The native notices, which also come while the board is closed,
// come from the Aretuza.Code menu bar app (macos/), which keeps its own settings.
import { sessionHash } from './link.js'

/** Whether Browser notices is on in this browser. */
export function browserNoticesOn() {
  try { return localStorage.getItem('notify') === '1' } catch { return false }
}

/**
 * Turns Browser notices on or off. Turning them on asks the browser for its permission first, and stays off
 * when the browser has none or refuses. Gives { on, error }.
 */
export async function setBrowserNotices(on) {
  if (on) {
    if (typeof Notification === 'undefined') return { on: false, error: 'This browser shows no notifications.' }
    if (Notification.permission === 'default') { try { await Notification.requestPermission() } catch {} }
    if (Notification.permission !== 'granted') return { on: false, error: 'This browser blocks notifications from the board: allow them in the site settings first.' }
  }
  try { localStorage.setItem('notify', on ? '1' : '0') } catch {}
  return { on: !!on, error: null }
}

/** The address that opens the board at one session, new each time, from the tower's page or from another page. */
export function sessionLink(id, { onTower = false, at = Date.now() } = {}) {
  const hash = sessionHash(id, { at })
  return onTower ? hash : `/${hash}`
}

/**
 * Shows one notice about a session, when Browser notices is on and the browser allows it. A click brings the
 * board's tab to the front and opens that session: on the tower by changing the part after #, elsewhere by going
 * to the tower at that session. Gives the notice, or null when none is shown.
 */
export function sessionNotice(id, { title, body = '' }, { onTower = false } = {}) {
  if (!browserNoticesOn() || typeof Notification === 'undefined' || Notification.permission !== 'granted') return null
  const n = new Notification(title, { body: String(body).slice(0, 180), tag: String(id) })
  n.onclick = () => {
    window.focus()
    const link = sessionLink(id, { onTower })
    if (onTower) location.hash = link
    else location.href = link
    n.close()
  }
  return n
}

/** The browser's own test notice: 'shown', 'sent' (no word back within 3 seconds), 'blocked' or 'none'. */
export async function testNotice() {
  if (typeof Notification === 'undefined') return 'none'
  let p = Notification.permission
  if (p === 'default') { try { p = await Notification.requestPermission() } catch { p = 'denied' } }
  if (p !== 'granted') return 'blocked'
  return new Promise((ok) => {
    try {
      const n = new Notification('Aretuza.Code: a test notification', { body: 'This is how this browser tells you when a session needs you.', tag: 'aretuza-test' })
      const t = setTimeout(() => ok('sent'), 3000)
      n.onshow = () => { clearTimeout(t); ok('shown') }
      n.onerror = () => { clearTimeout(t); ok('blocked') }
    } catch { ok('none') }
  })
}
