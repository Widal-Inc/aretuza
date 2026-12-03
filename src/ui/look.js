// The board's looks: the Quiet pixel tower (quiet-a), the default since 0.7.0, the pixel tower kept still with each
// mage as a small portrait; the Drawn tower (quiet-b), a flat drawing of a tower with each session as a card set in
// it like a window; Clean, with calm sections, session cards and small line icons; Pixel art, the tower of mages in
// rooms; and the Tower of cards (quiet-c), a column of cards shaped as a tower. Nothing on the three quiet towers
// moves on its own. Every look has the same features. The choice is kept by the board's server in ui.json in the
// tool's folder, so it holds across browsers and restarts, and the server writes it on the html element of every
// page it serves (data-look="quiet-a", "quiet-b", "clean" and so on), so a page never shows another look first. An
// install that never chose a look shows the default. Plain functions, so the pages and the tests use the same code.

/** The looks, in the order the menus show them (the default first), with their names. */
export const LOOKS = Object.freeze(['quiet-a', 'quiet-b', 'clean', 'pixel', 'quiet-c'])
export const LOOK_NAMES = Object.freeze({ clean: 'Clean', pixel: 'Pixel art', 'quiet-a': 'Quiet pixel tower', 'quiet-b': 'Drawn tower', 'quiet-c': 'Tower of cards' })
/**
 * The family of each look: the pages away from the tower (the Library, the pull requests, Settings, the dialogs)
 * look like the family's. A look of the clean family has line icons and no pixel art; one of the pixel family has
 * pixel art and no line icons.
 */
export const LOOK_FAMILY = Object.freeze({ clean: 'clean', pixel: 'pixel', 'quiet-a': 'pixel', 'quiet-b': 'clean', 'quiet-c': 'clean' })
/** The look of a new install, and of an install that never chose one. A look the person chose stays. */
export const DEFAULT_LOOK = 'quiet-a'
/** A look as the board keeps it: one of LOOKS, else the default. */
export const cleanLook = (v) => (LOOKS.includes(v) ? v : DEFAULT_LOOK)

/** The look of this page, as the server wrote it on the html element. Outside a page, the pixel look. */
export function pageLook() {
  if (typeof document === 'undefined') return 'pixel'
  return cleanLook(document.documentElement.dataset.look)
}
/** Whether this page shows a look of the clean family: line icons, and no pixel art. */
export const isClean = () => LOOK_FAMILY[pageLook()] === 'clean'
/** Whether this page shows one of the quiet towers: nothing on the tower moves on its own. */
export const isQuiet = () => pageLook().startsWith('quiet-')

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
