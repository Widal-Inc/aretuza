// What the sessions ask of the person, and which sessions need them. The tower puts these on its
// decision board, between the Library and the Needs you floor, and on the Needs you floor itself.
// Plain functions and markup, so the page and the tests use the same code. Everything a session wrote
// is escaped, never shown as markup.
import { ago, esc } from './dom.js'

/** The states in which a session waits for its person: it asks a question, or it finished its turn. */
export const NEEDS = new Set(['asks', 'yourturn'])
/** How many decisions the board in the tower shows. "Show all" opens the rest in a sheet. */
export const BOARD_SIZE = 6

export const label = (s) => s.name || s.project || String(s.id || '').slice(0, 8)
const cleanTitle = (t) => String(t || '').replace(/^[^\p{L}\p{N}]+/u, '')

/** The things a session asks of the person that are not ticked yet. */
export const openItems = (s) => (s?.actions || []).filter((a) => !a.done)

/**
 * A session needs its person when it asks a question or finished its turn, and also when it has been
 * idle for hours with things still open for them: a question does not go away because nobody answered
 * it. A session on a Widal.Factory hub counts only by its state.
 */
export function needsYou(s) {
  if (!s) return false
  if (NEEDS.has(s.state)) return true
  return !s.hub && s.state === 'parked' && openItems(s).length > 0
}

// The most urgent first: a question, then a finished turn (its cache is often still warm), then a
// session idle for hours, then one that waits for its own work, then one that has ended.
const RANK = { asks: 0, yourturn: 1, parked: 2, background: 3, ended: 4 }
const urgency = (s) => RANK[s.state] ?? 9
const longestWait = (a, b) => (a.since || 0) - (b.since || 0)
const newest = (a, b) => (b.lastAt || 0) - (a.lastAt || 0)

/** The sessions on each floor of the tower, in the order the floor shows them. */
export function floorsOf(sessions) {
  const rest = sessions.filter((s) => !needsYou(s))
  return {
    needs: sessions.filter(needsYou).sort((a, b) => urgency(a) - urgency(b) || longestWait(a, b)),
    working: rest.filter((s) => s.state === 'working').sort(longestWait),
    brewing: rest.filter((s) => s.state === 'background').sort(longestWait),
    parked: rest.filter((s) => s.state === 'parked').sort(newest),
    ended: rest.filter((s) => s.state === 'ended').sort(newest),
  }
}

/** Every session with open items, the most urgent first, each with its open items. */
export function decisionGroups(sessions) {
  return sessions.map((s) => ({ s, items: openItems(s) })).filter((g) => g.items.length)
    .sort((a, b) => urgency(a.s) - urgency(b.s) || longestWait(a.s, b.s))
}

/** The first `n` items of the groups, still grouped by session; `hidden` counts what a group leaves out. */
export function firstItems(groups, n) {
  const out = []
  let left = n
  for (const g of groups) {
    if (left <= 0) break
    const items = g.items.slice(0, left)
    left -= items.length
    out.push({ ...g, items, hidden: g.items.length - items.length })
  }
  return out
}

/** The two numbers in the top bar: open decisions, and sessions that need you (the Needs you floor). */
export function counts(sessions) {
  return { decisions: sessions.reduce((n, s) => n + openItems(s).length, 0), needYou: sessions.filter(needsYou).length }
}

const WHEN = { asks: 'asks you', yourturn: 'your turn', parked: 'idle', background: 'waits for its own work', ended: 'ended', working: 'working' }
const when = (s) => `${WHEN[s.state] || s.state}${s.since ? `, ${ago(s.since)}` : ''}`

/** One pinned note: a session's open items with a tick box each, Read it all, and Reply (Resume when it ended). */
function note(g, form) {
  const s = g.s
  const id = esc(s.id)
  const second = s.state === 'ended'
    ? `<button type="button" data-act="resume" data-id="${id}" ${s.resumable ? '' : 'disabled title="The folder it ran in is not there any more"'}>Resume</button>`
    : `<button type="button" data-act="reply" data-id="${id}" ${s.terminal && s.foreground ? '' : 'disabled title="The board types only into a tab where the agent is the program in front"'}>Reply</button>`
  return `<li class="note st-${esc(s.state)}" data-id="${id}">
    <div class="note-head"><button type="button" class="note-name" data-act="open" data-id="${id}" title="${esc(cleanTitle(s.title) || label(s))}">${esc(label(s))}</button><span class="note-when">${esc(when(s))}</span></div>
    <ul class="note-items">${g.items.map((a) => `<li><label><input type="checkbox" data-done="${esc(a.key)}" data-sid="${id}"${s.hub ? ' disabled title="Mark it on the hub"' : ''}> <span class="note-text">${esc(a.text)}</span></label></li>`).join('')}</ul>
    ${g.hidden ? `<p class="note-more">and ${g.hidden} more</p>` : ''}
    <div class="note-acts"><button type="button" data-act="needs" data-id="${id}">Read it all</button>${second}</div>
    ${form ? form(s) : ''}
  </li>`
}

/** The decision board of the tower: the most urgent open items, grouped by session, and "Show all N". */
export function decisionBoard(sessions, { limit = BOARD_SIZE, searching = false } = {}) {
  const groups = decisionGroups(sessions)
  const total = groups.reduce((n, g) => n + g.items.length, 0)
  const more = total > limit
  const body = total
    ? `<div class="board">
        <ol class="notes">${firstItems(groups, limit).map((g) => note(g)).join('')}</ol>
        <div class="board-foot"><span>${more ? `The ${limit} most urgent of ${total}. ` : ''}Tick a thing when you have done it.</span>${more ? `<button type="button" class="board-all" data-decisions-all>Show all ${total}</button>` : ''}</div>
      </div>`
    : `<p class="floor-empty">${searching ? 'No decision matches the search.' : 'Nothing to decide. When a session asks you for something, it is pinned here.'}</p>`
  return `<section class="floor f-decide" aria-labelledby="decide-sign">
    <h2 class="sign" id="decide-sign">Decisions <b>${total}</b></h2>
    ${body}
  </section>`
}

/** All open items in a sheet that scrolls. `form(s)` gives the message form of a session, when it is open. */
export function decisionsSheet(sessions, { form } = {}) {
  const groups = decisionGroups(sessions)
  const total = groups.reduce((n, g) => n + g.items.length, 0)
  return `<header class="sheet-head st-asks">
      <p class="sheet-kicker">What your sessions ask of you</p>
      <h2 id="decisions-title" tabindex="-1">Decisions <span class="n">${total}</span></h2>
      <p class="sheet-sub">${total} ${total === 1 ? 'thing' : 'things'} from ${groups.length} ${groups.length === 1 ? 'session' : 'sessions'}, the most urgent first: questions, then finished turns, then sessions idle for hours.</p>
      <button type="button" class="ghost sheet-close" data-close="decisions" aria-label="Close" title="Close (Esc)">×</button>
    </header>
    <div class="sheet-body board-sheet" data-scroll="decisions">
      ${total ? `<ol class="notes">${groups.map((g) => note(g, form)).join('')}</ol>` : '<p class="floor-empty">Nothing to decide.</p>'}
    </div>
    <footer class="sheet-foot"><p class="sheet-note">Tick a thing when you have done it. It also goes away on its own when the session's newest summary no longer names it.</p></footer>`
}
