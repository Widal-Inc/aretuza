// "Since you looked": after the person was away from the board for 30 minutes or more, one plain line at the top of
// the tower says what changed meanwhile: the sessions that came to need them, the ones that finished a turn, the
// ones that ended, and how many new decisions wait. The line goes after the first answer, or with Hide. It never
// shows on a page that stayed in front.
//
// The page keeps a small look of the board in this browser's storage (snapshotOf): every minute while the page is
// in front, and at the moment it is hidden or closed. When the page comes back to the front, the look kept then is
// compared with the board now (sinceOf). The look holds each session's state and the keys of its open items, never
// any text of a session. Plain functions and markup, so the page and the tests use the same code. Every name a
// session has is escaped.
import { esc } from './dom.js'
import { label, needsYou, openItems } from './decisions.js'
import { cleanIcon } from './icons.js'

/** Minutes away from the page before the line shows. */
export const AWAY_MIN = 30
/** How often a page in front keeps a new look, in milliseconds. */
export const SAVE_EVERY = 60e3
/** How many names each part of the line shows; the rest are counted. */
export const NAMES_SHOWN = 3

/** What the page keeps of one look at the board: when, and per session its state, whether it needed the person, and the keys of its open items. */
export function snapshotOf(sessions, at = Date.now()) {
  const s = {}
  for (const x of sessions || []) if (x?.id) s[x.id] = { state: x.state, needs: needsYou(x), open: openItems(x).map((a) => a.key) }
  return { at, s }
}

/** Whether a kept look is old enough for the line: the person was away AWAY_MIN minutes or more. */
export const awayLongEnough = (before, now = Date.now()) => !!(before?.at && before.s && now - before.at >= AWAY_MIN * 60e3)

/**
 * What changed between a kept look and the board now. `needs` are the sessions that came to need the person (they ask
 * a question, or wait with open items), `finished` the ones that finished a turn and wait, `ended` the ones whose
 * program ended, and `decisions` the number of open items that were not open in the kept look.
 */
export function changesSince(before, sessions) {
  const out = { needs: [], finished: [], ended: [], decisions: 0 }
  if (!before?.s) return out
  for (const x of sessions || []) {
    const b = before.s[x.id]
    if (x.state === 'yourturn' && b?.state !== 'yourturn') out.finished.push(x)
    else if (needsYou(x) && !b?.needs) out.needs.push(x)
    if (x.state === 'ended' && b && b.state !== 'ended') out.ended.push(x)
    const had = new Set(b?.open || [])
    out.decisions += openItems(x).filter((a) => !had.has(a.key)).length
  }
  return out
}

/**
 * The line's content after the person was away, or null: null when the look is too recent (or missing), or when
 * nothing changed. { at, changes, empty } with `at` the time of the kept look.
 */
export function sinceOf(before, sessions, now = Date.now()) {
  if (!awayLongEnough(before, now)) return null
  const changes = changesSince(before, sessions)
  if (!changes.needs.length && !changes.finished.length && !changes.ended.length && !changes.decisions) return null
  return { at: before.at, changes }
}

/**
 * The parts of the line in plain words, each { text, sessions }: "2 came to need you", "1 finished a turn",
 * "1 ended", "3 new decisions". `sessions` are the sessions the part names.
 */
export function sinceParts(changes) {
  const c = changes || {}
  const n = (k) => (c[k] || []).length
  return [
    n('needs') && { text: `${n('needs')} came to need you`, sessions: c.needs },
    n('finished') && { text: `${n('finished')} finished a turn`, sessions: c.finished },
    n('ended') && { text: `${n('ended')} ended`, sessions: [] },
    c.decisions && { text: `${c.decisions} new ${c.decisions === 1 ? 'decision' : 'decisions'}`, sessions: [] },
  ].filter(Boolean)
}

/** The same line as plain text, for a screen reader's label and the tests: "Since you last looked, at 14:10: 2 came to need you (shop-api, reports), 1 ended." */
export function sinceText(since, { clock = (ms) => new Date(ms).toISOString().slice(11, 16), name = label } = {}) {
  if (!since) return ''
  const parts = sinceParts(since.changes).map((p) => p.text + (p.sessions.length ? ` (${namesOf(p.sessions, name).join(', ')})` : ''))
  return `Since you last looked, at ${clock(since.at)}: ${parts.join(', ')}.`
}
function namesOf(list, name) {
  const shown = list.slice(0, NAMES_SHOWN).map(name)
  return list.length > NAMES_SHOWN ? [...shown, `and ${list.length - NAMES_SHOWN} more`] : shown
}

/**
 * The line at the top of the tower, or '' when there is nothing to say. Each name is a button that shows that session,
 * and Hide takes the line away. `clock(ms)` writes a time of day and `name(s)` a session's name.
 */
export function sinceLine(since, { clock = (ms) => new Date(ms).toISOString().slice(11, 16), name = label } = {}) {
  if (!since) return ''
  const who = (s) => `<button type="button" class="ghost link" data-act="open" data-id="${esc(s.id)}">${esc(name(s))}</button>`
  const names = (list) => {
    const shown = list.slice(0, NAMES_SHOWN).map(who)
    return ` (${[...shown, ...(list.length > NAMES_SHOWN ? [esc(`and ${list.length - NAMES_SHOWN} more`)] : [])].join(', ')})`
  }
  const parts = sinceParts(since.changes).map((p) => esc(p.text) + (p.sessions.length ? names(p.sessions) : ''))
  return `<p class="since-line" role="status">${cleanIcon('clock', { hidden: true })}<span class="since-text"><b>Since you last looked, at ${esc(clock(since.at))}:</b> ${parts.join(', ')}.</span><button type="button" class="ghost since-hide" data-since-hide title="Hide this line">Hide</button></p>`
}
