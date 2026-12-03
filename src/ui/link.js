// The address of one session on the board, and how the page reads it. The board opens at one session with
// http://127.0.0.1:4777/#s=<id>: the page chooses that session, opens its details and scrolls to its room,
// both when a tab loads with that address and when only the part after # changes in a tab that is open.
// The menu bar app for macOS (macos/) opens this address from a notification and from its menu.
//
//   s=<id>     the session, as encodeURIComponent writes it
//   at=<time>  any number that makes the address new, so that a tab that already shows it chooses the
//              session again (the page does not read it)
//   tab=<name> the tab of the details to show, such as requests or files
//   m=1        opens the form that writes a message to the session

/** The part after # that opens the board at one session. `at` makes it new each time it is opened. */
export const sessionHash = (id, { at = null } = {}) => `#s=${encodeURIComponent(String(id))}${at != null ? `&at=${encodeURIComponent(String(at))}` : ''}`

/** What the part after # asks for: the session's id (null when it names none), the tab of its details, and whether to open the message form. */
export function readHash(hash) {
  let p
  try { p = new URLSearchParams(String(hash || '').replace(/^#/, '')) } catch { return { id: null, tab: null, message: false } }
  const id = p.get('s') || null
  const tab = p.get('tab')
  return { id, tab: tab && /^\w+$/.test(tab) ? tab : null, message: !!id && p.get('m') === '1' }
}
