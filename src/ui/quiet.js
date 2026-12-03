// The three quiet towers (look.js), between the clean look and the pixel art: quiet-a, the pixel tower kept still,
// with each mage as a small portrait; quiet-b, a flat drawing of a tower with each session as a card set in it like
// a window; quiet-c, a column of cards shaped as a tower, with a roof above and a base below. All three keep the
// floors of the tower in the same order and every feature; their styles are in quiet.css.
//
// They share this markup. A session is a card of two lines: its task, with one short flag only when something is
// wrong, and the first thing it needs from the person (or what it does now) with how long it has waited or worked.
// Everything else is in the details panel, a click away. Nothing here starts a timer or an animation: a quiet tower
// is drawn again only when something on it changed. In quiet-a each session is a window with its mage, painted by
// paintPortraits in tower.js, where the windows of working sessions move a little on one timer. The Drawn tower's one
// sign of life, a dot on the card of a session that works, is a CSS animation in drawn.css; this file only marks the
// page while it is hidden, so the dot stops then (markHidden). Plain functions, so the page and the tests use the same
// code; every word a session wrote is escaped.
import { esc } from './dom.js'
import { cacheEnds, needsYou } from './decisions.js'
import { classIcon, icon, sessionIcon } from './icons.js'
import { pageLook } from './look.js'
import { overlapWords, sharedWith, stuckWords } from './signals.js'

/** A prompt cache that ends within this many minutes is worth a flag on the card; a later end shows on the decision board. */
export const CACHE_FLAG = 10

/**
 * The one short flag of a card, or null: a decision logged but not sent, a session that may be stuck, a prompt
 * cache that ends within 10 minutes while the session waits for the person, or files another session changed
 * too. Its whole text is its tip and is in the details panel.
 */
export function quietFlag(s, unsent = null, now = Date.now()) {
  if (unsent) return { kind: 'warn', icon: 'note', text: 'Not sent yet', tip: `You decided: ${unsent.text}. It is in the decision log, but not typed into the session, so it still waits for an answer` }
  const stuck = stuckWords(s?.stuck)
  if (stuck) return { kind: 'warn', icon: 'stuck', text: 'May be stuck', tip: stuck }
  const m = cacheEnds(s, now)
  if (m != null && m < CACHE_FLAG && needsYou(s)) return { kind: 'soon', icon: 'clock', text: `Cache ${m} min`, tip: `The prompt cache ends in ${m} min. Answer before then, so the session does not read its whole context again at the full price` }
  const shared = sharedWith(s)
  if (shared.length) return { kind: 'shared', icon: 'shared', text: 'Shared files', tip: shared.map(overlapWords).join('. ') }
  return null
}

/**
 * The emblem of a card: in the quiet pixel tower the session's window, 36 by 28 pixels, which tower.js paints with its
 * mage (a working session names the kind of its last step, for the small sign in its window); else the icon of its
 * class or state.
 */
export function quietEmblem(s, need, { level = 0, look = pageLook() } = {}) {
  if (look === 'quiet-a') {
    const step = s.state === 'working' ? ` data-step="${esc(s.lastStep?.kind || 'none')}"` : ''
    return `<canvas class="q-portrait" data-portrait data-state="${esc(s.state)}" data-agent="${esc(s.agent)}" data-seed="${esc(s.id)}" data-level="${esc(String(level))}"${step}${s.cls?.look ? ` data-class="${esc(s.cls.id)}"` : ''} width="36" height="28" aria-hidden="true"></canvas>`
  }
  return icon(s.cls?.id ? classIcon(s.cls.id) : sessionIcon(s, need), { size: 16, hidden: true })
}

/**
 * One session as a card of two lines. `o` holds what the page knows: the card's title, its second line (`line`,
 * with `more` things it needs after the first), how long ago (`when`), its state in words for a screen reader
 * (`word`), whether it needs the person (`need`), its flag (quietFlag), and whether it is chosen (`sel`) or just
 * started to need the person (`arrived`, which fades once in quiet.css).
 */
export function quietCard(s, o = {}) {
  const look = o.look || pageLook()
  const f = o.flag
  const cls = ['room', 'q-card', `st-${s.state}`, o.need ? 'wants' : '', s.cls ? `cls-${s.cls.id}` : '', o.sel ? 'sel' : '', o.arrived ? 'arrived' : ''].filter(Boolean).map(esc).join(' ')
  const aria = `${o.title}: ${o.word}${o.when ? ` ${o.when}` : ''}. ${o.line}${o.more ? `, and ${o.more} more` : ''}${f ? `. ${f.text}` : ''}`
  const flagIcon = f && look !== 'quiet-a' ? icon(f.icon, { size: 14, hidden: true }) : ''
  return `<article class="${cls}" data-id="${esc(s.id)}" data-agent="${esc(s.agent)}" tabindex="-1" aria-label="${esc(aria)}" title="${esc(o.title)}">
    <span class="q-emblem" aria-hidden="true">${quietEmblem(s, o.need, { level: o.level, look })}</span>
    <b class="q-name">${esc(o.title)}</b>
    ${f ? `<span class="q-flag f-${esc(f.kind)}" title="${esc(f.tip)}">${flagIcon}${esc(f.text)}</span>` : ''}
    <span class="q-line"><span class="q-text">${esc(o.line)}</span>${o.more ? `<span class="q-more">+${o.more}</span>` : ''}</span>
    <span class="q-when">${esc(o.when || '')}</span>
  </article>`
}

/**
 * How many merlons stand on the walls of the drawn tower and the tower of cards. The Drawn tower shows twelve of
 * them (drawn.css); the tower of cards shows every other one on a phone.
 */
export const MERLONS = 16
/**
 * The top of the drawn tower (quiet-b) and of the tower of cards (quiet-c): a spire rising behind a row of
 * battlements. drawn.css draws it with the tower's one line, a slender spire without its round window; quiet.css
 * draws it as one solid shape in quiet-c. The cone is open at its foot, so in the drawing its foot is the wall's
 * own line. Nothing in it moves.
 */
export function quietRoof() {
  return `<div class="q-roof" aria-hidden="true">
    <svg class="q-spire" viewBox="0 0 120 120" width="120" height="120" preserveAspectRatio="none" focusable="false"><path class="q-spire-cone" d="M16 120 L60 14 L104 120"/><path class="q-spire-pole" d="M60 2v12"/><circle class="q-spire-window" cx="60" cy="78" r="9"/></svg>
    <div class="q-merlons">${'<span></span>'.repeat(MERLONS)}</div>
  </div>`
}

/**
 * Marks the page with data-hidden on its html element while it is hidden (another tab in front, a closed window),
 * and takes the mark away when it shows again, so the Drawn tower's sign of life stops while nobody can see it
 * (drawn.css). Called once when a page loads this file; it starts no timer. Gives false where there is no page.
 */
export function markHidden(doc = globalThis.document) {
  if (!doc?.documentElement || typeof doc.addEventListener !== 'function') return false
  const mark = () => doc.documentElement.toggleAttribute('data-hidden', doc.hidden === true)
  doc.addEventListener('visibilitychange', mark)
  mark()
  return true
}
markHidden()
