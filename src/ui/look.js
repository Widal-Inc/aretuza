// The board's two looks. The Quiet pixel tower (quiet-a) is the default: the pixel tower, with each session as a
// window with its mage and a plaque of two lines beside it. The Drawn tower (quiet-b) is a tower drawn with one thin
// line, with each session as a card set in its wall like a window. Both show the same floors in the same order, have
// the same features, and share one style for the details panel, the dialogs, the Library, the pull requests and
// Settings (pages.css).
//
// What moves, with the Motion setting at its default: in the Quiet pixel tower the window of a session that works
// (its mage writes, the sign of its step glows) or waits on its own work (an hourglass); in the Drawn tower a small
// dot on the card of a session that works; in both, a card that starts to need the person fades once. "Only new
// needs" keeps the fade alone, and Off stops all of it, as does the system's reduced motion setting and a hidden page.
//
// The choice is kept by the board's server in ui.json in the tool's folder, so it holds across browsers and restarts,
// and the server writes it on the html element of every page it serves (data-look="quiet-a" or "quiet-b"), so a page
// never shows the other look first. An install that never chose a look shows the default. The value names stay
// quiet-a and quiet-b, the names a 0.7.0 board saved before the other looks left, so a saved choice keeps working; a
// choice of a look that is gone shows the look that came from it (OLD_LOOKS). Plain functions, so the pages and the
// tests use the same code.

/** The looks, in the order the menus show them (the default first), with their names. */
export const LOOKS = Object.freeze(['quiet-a', 'quiet-b'])
export const LOOK_NAMES = Object.freeze({ 'quiet-a': 'Quiet pixel tower', 'quiet-b': 'Drawn tower' })
/** The look of a new install, and of an install that never chose one. A look the person chose stays. */
export const DEFAULT_LOOK = 'quiet-a'
/**
 * The looks the board had before 0.7.0's two, and the look each one shows now: Pixel art becomes the Quiet pixel
 * tower, and Clean and the Tower of cards, both calm cards with line icons, become the Drawn tower.
 */
export const OLD_LOOKS = Object.freeze({ pixel: 'quiet-a', clean: 'quiet-b', 'quiet-c': 'quiet-b' })
/** A look as the board keeps it: one of LOOKS, a look that is gone as the one it became, else the default. */
export const cleanLook = (v) => (LOOKS.includes(v) ? v : typeof v === 'string' && Object.hasOwn(OLD_LOOKS, v) ? OLD_LOOKS[v] : DEFAULT_LOOK)

/** The look of this page, as the server wrote it on the html element. Outside a page, the default. */
export function pageLook() {
  if (typeof document === 'undefined') return DEFAULT_LOOK
  return cleanLook(document.documentElement.dataset.look)
}
/** Whether this page shows the Drawn tower: line icons and no pixel art. The Quiet pixel tower has pixel art only. */
export const isDrawn = () => pageLook() === 'quiet-b'

/** The name of a look in a Look menu: the default says so. */
export const lookLabel = (v) => `${LOOK_NAMES[v]}${v === DEFAULT_LOOK ? ' (default)' : ''}`
/** The options of a Look menu, the default first, with the page's own look chosen. */
export function lookOptions(look = pageLook()) {
  return LOOKS.map((v) => `<option value="${v}"${v === look ? ' selected' : ''}>${lookLabel(v)}</option>`).join('')
}

/**
 * Shows a look on this page at once, and tells the board's server to keep it. Other tabs of the board in this
 * browser follow through the storage event (watchLook). Gives the look the server kept, or throws its error.
 */
export async function chooseLook(look) {
  const want = cleanLook(look)
  const r = await fetch('/api/look', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ look: want }) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'The board did not answer.')
  showLook(j.look)
  try { localStorage.setItem('look', `${j.look}|${Date.now()}`) } catch {}
  return j.look
}
/** Puts a look on this page's html element. Gives true when it changed. */
export function showLook(look) {
  if (typeof document === 'undefined') return false
  const v = cleanLook(look)
  if (document.documentElement.dataset.look === v) return false
  document.documentElement.dataset.look = v
  return true
}
/** Calls `changed(look)` when another tab of the board in this browser chose a look. */
export function watchLook(changed) {
  if (typeof window === 'undefined') return
  window.addEventListener('storage', (e) => {
    if (e.key !== 'look' || !e.newValue) return
    const v = e.newValue.split('|')[0]
    if (showLook(v)) changed(cleanLook(v))
  })
}

// ---- Motion: the person's choice, kept in this browser (localStorage "motion"), and the page's hidden mark.
/**
 * The Motion choices, the default first: 'all', working sessions and a card that starts to need the person; 'needs',
 * only that card's one fade; 'off', nothing. The values are those the board kept before 0.7.0, so a saved choice
 * stays: "Needs you only" was already the fade alone on a calm tower.
 */
export const MOTIONS = Object.freeze(['all', 'needs', 'off'])
export const MOTION_NAMES = Object.freeze({ all: 'Working sessions and new needs', needs: 'Only new needs', off: 'Off' })
export const DEFAULT_MOTION = 'all'
/** A Motion choice as the board keeps it: one of MOTIONS, else the default. */
export const cleanMotion = (v) => (MOTIONS.includes(v) ? v : DEFAULT_MOTION)
/** The options of a Motion menu, the default first, with `motion` chosen. */
export function motionOptions(motion = DEFAULT_MOTION) {
  return MOTIONS.map((v) => `<option value="${v}"${v === motion ? ' selected' : ''}>${MOTION_NAMES[v]}${v === DEFAULT_MOTION ? ' (default)' : ''}</option>`).join('')
}
/** Whether working sessions move with this Motion choice: the windows of the Quiet pixel tower, the Drawn tower's dot. */
export const workMoves = (motion) => cleanMotion(motion) === 'all'

const hiddenWatchers = new Set()
let markedOn = null
/**
 * Marks the page with data-hidden on its html element while it is hidden (another tab in front, a closed window),
 * and takes the mark away when it shows again. It is the one sign both looks read: the Drawn tower's dot stops in
 * CSS (drawn.css), and the Quiet pixel tower's timer stops and starts again (tower.js, onHiddenChange). The tower's
 * page calls it once, when it starts; it starts no timer. Gives false where there is no page.
 */
export function markHidden(doc = globalThis.document) {
  if (!doc?.documentElement || typeof doc.addEventListener !== 'function') return false
  if (markedOn === doc) return true
  markedOn = doc
  const mark = () => {
    doc.documentElement.toggleAttribute('data-hidden', doc.hidden === true)
    for (const fn of hiddenWatchers) fn()
  }
  doc.addEventListener('visibilitychange', mark)
  mark()
  return true
}
/** Whether the page is marked hidden now (markHidden). A page that never marked itself counts as shown. */
export function pageHidden(doc = globalThis.document) {
  return !!doc?.documentElement?.hasAttribute?.('data-hidden')
}
/** Calls `fn` each time the page is hidden or shows again. */
export function onHiddenChange(fn) { hiddenWatchers.add(fn) }
