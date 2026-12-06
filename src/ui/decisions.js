// What the sessions ask of the person, and which sessions need them. The tower puts these on its
// decision board, between the Library and the Needs you floor, and on the Needs you floor itself.
// Each thing a session asks is answered, not ticked: Decide writes down what the person decided (and can
// tell the session), Dismiss drops it with an optional reason, and a plain thing to do gets Done. Every
// answer goes in the decision log. Plain functions and markup, so the page and the tests use the same
// code. Everything a session wrote is escaped, never shown as markup.
import { ago, agoText, esc } from './dom.js'
import { ANSWERED, FLOOR, KIND, WRITE, stateWord } from './words.js'
import { PR_DONE } from './prs-view.js'
import { canType, whyNoTyping } from './reply.js'
import { permissionBlock, waitsInDialog } from './permission.js'

/** The states in which a session waits for its person: it asks a question, or it finished its turn. */
export const NEEDS = new Set(['asks', 'yourturn'])
/** How many decisions the board in the tower shows, in every look: the 3 most urgent. "Show all" opens the rest in a sheet. */
export const BOARD_SIZE = 3

export const label = (s) => s.name || s.project || String(s.id || '').slice(0, 8)
const cleanTitle = (t) => String(t || '').replace(/^[^\p{L}\p{N}]+/u, '')

/** The things a session asks of the person that are not answered yet. */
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
// session idle for hours, then one waiting on its own work, then one that has ended.
const RANK = { asks: 0, yourturn: 1, parked: 2, background: 3, ended: 4 }
const urgency = (s) => RANK[s.state] ?? 9
const longestWait = (a, b) => (a.since || 0) - (b.since || 0)

/** A prompt cache that ends within this many minutes moves its session up, and shows on its note and plate. */
export const CACHE_SOON = 60
/** Minutes until the prompt cache of a session ends (at least 1 while it lasts), or null when it ended or is not known. */
export function cacheEnds(s, now = Date.now()) {
  return s?.cacheUntil && s.cacheUntil > now ? Math.ceil((s.cacheUntil - now) / 60e3) : null
}
const warmUntil = (s, now) => (cacheEnds(s, now) != null && cacheEnds(s, now) <= CACHE_SOON ? s.cacheUntil : Infinity)
/**
 * The one order of the things that wait for the person, used by the decision board, the Needs you floor and the
 * keys: a question first; then the session whose prompt cache ends soonest, when it ends within an hour, since an
 * answer after that makes it read its whole context again at the full price; then a finished turn before a
 * session idle for hours; then the longest wait.
 */
export function answerOrder(a, b, now = Date.now()) {
  return (a.state === 'asks' ? 0 : 1) - (b.state === 'asks' ? 0 : 1) || warmUntil(a, now) - warmUntil(b, now) || urgency(a) - urgency(b) || longestWait(a, b)
}
/**
 * How long the prompt cache of a session that needs the person still lasts, as a short line for its note and its
 * plate: only within the hour, and marked soon under 10 minutes. '' otherwise.
 */
export function cacheNote(s, now = Date.now()) {
  const m = cacheEnds(s, now)
  if (m == null || m > CACHE_SOON || !needsYou(s)) return ''
  return `<span class="cache${m < 10 ? ' soon' : ''}" title="Answer before the prompt cache ends, so the session does not read its whole context again at the full price">cache ends in ${m} min</span>`
}
const newest = (a, b) => (b.lastAt || 0) - (a.lastAt || 0)

/** The sessions on each floor of the tower, in the order the floor shows them. */
export function floorsOf(sessions) {
  const rest = sessions.filter((s) => !needsYou(s))
  return {
    needs: sessions.filter(needsYou).sort((a, b) => answerOrder(a, b)),
    working: rest.filter((s) => s.state === 'working').sort(longestWait),
    brewing: rest.filter((s) => s.state === 'background').sort(longestWait),
    parked: rest.filter((s) => s.state === 'parked').sort(newest),
    ended: rest.filter((s) => s.state === 'ended').sort(newest),
  }
}

// ---- The whole question: a long message often gives its background first and asks at its end.
/** A message as plain text: no code blocks, no markdown marks, one space between words. */
export function plainText(t) {
  return String(t || '').replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]*)`/g, '$1').replace(/\*\*([^*]*)\*\*/g, '$1')
    .replace(/^\s*([-*]|\d+[.)])\s+/gm, '').replace(/^#+\s*/gm, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim()
}
/** The sentences of a text. A full stop inside an address or a number does not end a sentence. */
export function sentences(text) {
  return plainText(text).split(/(?<=[.!?])\s+(?=[^a-z])/).map((x) => x.trim()).filter(Boolean)
}
/** The questions a message asks, each in full and once, in order: the last `max` of them. */
export function questionsOf(text, max = 4) {
  return [...new Set(sentences(text).filter((x) => /\?["')\]]*$/.test(x) && x.length > 3))].slice(-max)
}
/** The last sentences of a message, at most `n` characters: for a session that finished without a question. */
export function lastSentences(text, n = 220) {
  const all = sentences(text)
  const out = []
  for (let i = all.length - 1; i >= 0; i--) {
    if (out.length && [all[i], ...out].join(' ').length > n) break
    out.unshift(all[i])
  }
  const t = out.join(' ')
  return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : t
}
/**
 * A session that asks a question in its last message but has no item to answer (no summary named one yet).
 * It gets a note on the decision board too, with its questions, and no Decide: the server has nothing to log.
 */
const asksWithoutItems = (s) => !s.hub && s.state === 'asks' && !openItems(s).length && !waitsInDialog(s)

/**
 * Every session with something to answer, the most urgent first: its open items, or, for a session that asks
 * without items, the questions of its last message. `textOf(s)` gives the whole last message when the page
 * has it, since /api/board keeps only its start.
 */
export function decisionGroups(sessions, { textOf = (s) => s.lastText } = {}) {
  return sessions.map((s) => {
    const items = openItems(s)
    // A session that waits in a dialog of its own (a permission prompt) is stuck until someone answers: first.
    if (waitsInDialog(s)) return { s, items, dialog: true }
    return asksWithoutItems(s) ? { s, items, questions: questionsOf(textOf(s) || '') } : { s, items }
  }).filter((g) => g.dialog || g.items.length || g.questions)
    .sort((a, b) => (b.dialog ? 1 : 0) - (a.dialog ? 1 : 0) || answerOrder(a.s, b.s))
}
/** How many things a group counts for: one for a dialog, each open item, or one for a question with no items. */
const sizeOf = (g) => (g.dialog ? 1 : 0) + (g.items.length || (g.questions ? 1 : 0))

/** The first `n` things of the groups, still grouped by session; `hidden` counts what a group leaves out. */
export function firstItems(groups, n) {
  const out = []
  let left = n
  for (const g of groups) {
    if (left <= 0) break
    if (!g.items.length) { out.push({ ...g, hidden: 0 }); left -= 1; continue }
    if (g.dialog) left -= 1
    const items = g.items.slice(0, Math.max(0, left))
    left -= items.length
    out.push({ ...g, items, hidden: g.items.length - items.length })
  }
  return out
}

/**
 * The sessions whose open items the decision board shows, by id, with how many of their items it shows.
 * The decision board is the one place to answer: a room of one of these sessions shows no speech bubble,
 * and its plate points to its note instead.
 */
export function onBoard(sessions, limit = BOARD_SIZE) {
  return new Map(firstItems(decisionGroups(sessions), limit).map((g) => [g.s.id, g.items.length + g.hidden || 1]))
}

// ---- The plan limit in the top bar
/** The share of a plan limit from which the top bar shows it in amber. */
export const LIMIT_WARN = 80
/**
 * When a plan limit reaches 100% at the pace of the readings of the last 30 minutes, or null when it does not
 * rise or there are too few readings. Readings are { at, pct }, oldest first.
 */
export function limitForecast(readings, now = Date.now()) {
  const recent = (readings || []).filter((r) => Number.isFinite(r.pct) && now - r.at <= 30 * 60e3)
  if (recent.length < 2) return null
  const first = recent[0], last = recent.at(-1)
  const dt = last.at - first.at, dp = last.pct - first.pct
  if (dt < 5 * 60e3 || dp <= 0 || last.pct >= 100) return null
  return last.at + (100 - last.pct) / (dp / dt)
}
/**
 * The plan limits as they stand now. A reading is kept until a session gives a new one, so a reading taken
 * before its window reset can still say 100% hours after the reset. Such a window counts as reset: 0%, with
 * `reset: true`. A reading taken after its reset time stays as it is.
 */
export function limitsNow(lim, now = Date.now()) {
  if (!lim) return lim
  const fix = (w) => (w && Number.isFinite(w.resetsAt) && w.resetsAt <= now && !(Number.isFinite(w.at) && w.at >= w.resetsAt) ? { ...w, pct: 0, reset: true } : w)
  return { ...lim, five: fix(lim.five), week: fix(lim.week) }
}
/**
 * The plan limit for the top bar: its words, and whether it warns (in amber): from 80%, or when the forecast
 * reaches 100% before the limit resets. A window that reset since its reading says so. `clock(ms)` writes a
 * time of day.
 */
export function limitLine(raw, readings = [], { now = Date.now(), clock = (ms) => new Date(ms).toISOString().slice(11, 16) } = {}) {
  if (!raw?.five) return { text: '', warn: false }
  const lim = limitsNow(raw, now)
  const pct = lim.five.pct, week = lim.week?.pct
  // The readings from before a reset say nothing about the pace of the new window.
  const fresh = lim.five.reset ? [] : readings
  const full = limitForecast(fresh, now)
  const soon = full != null && (!lim.five.resetsAt || full < lim.five.resetsAt)
  const five = lim.five.reset ? `5-hour limit 0%, reset at ${clock(lim.five.resetsAt)}` : `5-hour limit ${pct}%${soon ? `, 100% at ${clock(full)} at this pace` : ''}`
  const text = `${five} · week ${week ?? '?'}%${lim.week?.reset ? ', reset' : ''}`
  return { text, warn: pct >= LIMIT_WARN || (week ?? 0) >= LIMIT_WARN || soon }
}

/**
 * The two numbers in the top bar: the things to answer (open items, a question with no items counts as one, and
 * so does a dialog such as a permission prompt), and sessions that need you (the Needs you floor).
 */
export function counts(sessions) {
  return { decisions: sessions.reduce((n, s) => n + (waitsInDialog(s) ? 1 : 0) + (openItems(s).length || (asksWithoutItems(s) ? 1 : 0)), 0), needYou: sessions.filter(needsYou).length }
}

const when = (s) => `${stateWord(s, { inline: true })}${s.since ? `, ${ago(s.since)}` : ''}`

// ---- What kind of thing an ask is, and the choices it offers
/** The longest decision the board writes down and sends, and the longest reason for a dismissal. The server has the same numbers. */
export const DECISION_MAX = 1000
export const REASON_MAX = 300
const CHOICE = /\?\s*$|\b(decide|choose|pick|select|approve|confirm|agree|prefer|whether|sign off|go ahead)\b|\sor\s/i
const TASK = /^(?:please\s+)?(?:give|provide|send|paste|share|upload|add|set|install|run|sign|log|grant|invite|create|make|enable|turn|restart|renew|rotate|top|fund|pay|buy|register|subscribe|connect|fix|merge|review|test|try|check|verify|open|click|accept|forward|email|call|move|delete|remove|update|upgrade|download|copy|put|post|publish|deploy|release|push|commit|book|schedule|start|stop|close|rerun|clear|free|unblock|link|fill|get|rename|restore|reset)\b/i
const THING = /^(?:the|a|an|your)\s/i
/**
 * "decision" for a question or a choice, "task" for a plain thing to do or to give, such as "Give the signing
 * key". Read from the wording of the ask. When the wording does not say, it is a decision.
 */
export function kindOf(text) {
  const t = String(text ?? '').trim()
  if (CHOICE.test(t)) return 'decision'
  return TASK.test(t) || THING.test(t) ? 'task' : 'decision'
}
// A choice starts with a capital letter, unless its first word looks like a name in code, such as us-east-1.
const cap = (t) => /^[^\s]*[\d._/-]/.test(t) ? t : t.charAt(0).toUpperCase() + t.slice(1)
// The words before the choices: "Say whether to", "Pick", "Should I".
const LEAD = /^(?:please\s+)?(?:(?:say|tell me|tell it|let me know|decide|choose|pick|select)\s+)?(?:whether\s+(?:to\s+)?|which\s+|if\s+|between\s+)?(?:(?:should|shall|do|can|would|will|may)\s+(?:i|we|it)\s+)?/i
const YES_NO = /\b(whether|approve|confirm|agree|sign off|go ahead)\b|^(?:should|shall|do|does|can|may|is|are|will|would)\b[^?]*\?\s*$/i
/**
 * The quick choices of an ask that offers clear ones: "Postgres or SQLite" gives both, a list after a colon
 * gives each, and a yes or no question ("Say whether ...", "Approve ...") gives Yes and No. [] when it offers none.
 */
export function choicesOf(text) {
  const t = String(text ?? '').trim()
  const tail = (t.includes(':') ? t.slice(t.lastIndexOf(':') + 1) : t).replace(/[?.!]+\s*$/, '').trim()
  if (/\sor\s/i.test(tail)) {
    const parts = tail.replace(LEAD, '').split(/\s*,\s*(?:or\s+)?|\s+or\s+/i).map((p) => p.trim()).filter(Boolean)
    if (parts.length >= 2 && parts.length <= 4 && parts.every((p) => p.split(/\s+/).length <= 6)) return parts.map(cap)
  }
  return YES_NO.test(t) ? ['Yes', 'No'] : []
}
const oneLine = (t) => String(t ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
/** The message that tells a session what the person decided. The server builds the same text (decisionMessage in ui.mjs). */
export function decisionMessage(ask, text) {
  return `Decision on "${oneLine(ask)}": ${oneLine(text)}`
}

/**
 * A decision logged with Log it is not sent: the session still waits for it. The board says so until the
 * session moves on: it does something new (its last activity is newer), starts to work, ends or leaves the board.
 * `entry` is what the page kept when it logged: { at, lastAt, state }.
 */
export function stillUnsent(entry, s) {
  if (!entry || !s || s.state === 'working' || s.state === 'ended') return false
  return (s.lastAt || 0) <= (entry.lastAt || 0)
}

// ---- One thing a session asks, with its answers
const sameAsk = (open, s, a, where) => !!open && open.sid === s.id && open.key === a.key && open.where === where
/** The answer Let it choose logs and, after the confirm, tells the session. */
export const LET_IT_CHOOSE = 'Left to you: go on with your best choice and write down what you chose.'
// Log it always works. Log and tell the session and Let it choose type into the session's tab, so they show only
// where the board can type there, and each asks first with the exact text. Elsewhere one line says why.
function decideForm(s, a, where, draft) {
  const choices = choicesOf(a.text)
  const why = canType(s) ? '' : s.state === 'ended' ? 'The session has ended: Log it writes your answer down, and Resume starts the session again.' : whyNoTyping(s)
  const tell = canType(s) ? '<button type="submit" value="send">Log and tell the session</button><button type="submit" class="ghost" value="choose" formnovalidate title="Logs that you left it to the session, and tells it to go on with its best choice and write down what it chose, after you confirm">Let it choose</button>' : ''
  return `<form class="ask-form decide" data-sid="${esc(s.id)}" data-key="${esc(a.key)}" data-where="${esc(where)}" data-mode="decide">
      <label class="ask-label" for="ask-form-text">What did you decide?</label>
      <input id="ask-form-text" name="text" value="${esc(draft)}" maxlength="${DECISION_MAX}" placeholder="What you decided" autocomplete="off" required>
      ${choices.length ? `<span class="ask-choices">${choices.map((c) => `<button type="button" class="chip" data-choice="${esc(c)}">${esc(c)}</button>`).join('')}</span>` : ''}
      <span class="ask-buttons"><button type="submit" class="primary" value="log">Log it</button>${tell}<button type="button" class="ghost" data-ask-cancel>Cancel</button></span>
      ${why ? `<p class="no-type">${esc(why)}</p>` : ''}
    </form>`
}
function dismissForm(s, a, where, draft) {
  return `<form class="ask-form dismiss" data-sid="${esc(s.id)}" data-key="${esc(a.key)}" data-where="${esc(where)}" data-mode="dismiss">
      <label class="ask-label" for="ask-form-text">Why drop it? You can leave this empty.</label>
      <input id="ask-form-text" name="text" value="${esc(draft)}" maxlength="${REASON_MAX}" placeholder="A short reason" autocomplete="off">
      <span class="ask-buttons"><button type="submit" class="primary" value="dismiss">Dismiss it</button><button type="button" class="ghost" data-ask-cancel>Cancel</button></span>
    </form>`
}
/**
 * One thing a session asks: its text, and Decide and Dismiss, or Done and Dismiss for a plain thing to do.
 * `where` names the place on the page (board, sheet, needs, detail), so the form opens only where it was asked
 * for; `ask` is { open: { sid, key, mode, where }, draft, picked: { sid, key } } for the form that is open and the
 * item that the keys 1 to 4 picked (board-keys.js), which is outlined.
 */
export function itemRow(s, a, where, ask = {}) {
  const open = sameAsk(ask.open, s, a, where) ? ask.open.mode : null
  const picked = !!ask.picked && ask.picked.sid === s.id && ask.picked.key === a.key
  const kind = kindOf(a.text)
  const off = s.hub ? ' disabled title="Answer it on the hub"' : ''
  const button = (act, text) => `<button type="button" data-ask="${act}" data-sid="${esc(s.id)}" data-key="${esc(a.key)}" data-where="${esc(where)}"${act === 'done' ? '' : ` aria-expanded="${open === act}"`}${off}>${text}</button>`
  const acts = kind === 'decision' ? button('decide', 'Decide') + button('dismiss', 'Dismiss') : button('done', 'Done') + button('dismiss', 'Dismiss')
  return `<li class="ask-item k-${kind}${open ? ' open' : ''}${picked ? ' picked' : ''}"><span class="ask-text">${esc(a.text)}</span><span class="ask-acts"><span class="ask-kind">${KIND[kind]}</span>${acts}</span>${open === 'decide' ? decideForm(s, a, where, ask.draft || '') : open === 'dismiss' ? dismissForm(s, a, where, ask.draft || '') : ''}</li>`
}
/** The open things of a session as a list, each with its answers. */
export function itemList(s, items, where, ask = {}, cls = 'ask-list') {
  return `<ul class="${cls}">${items.map((a) => itemRow(s, a, where, ask)).join('')}</ul>`
}

/** One pinned note: a session's open items with their answers, Read it all, and Write a message (Resume when it ended). */
function note(g, where, ask, form) {
  const s = g.s
  const id = esc(s.id)
  // Write a message where the board can type into its tab; else one line under the buttons says why.
  const second = s.state === 'ended'
    ? `<button type="button" data-act="resume" data-id="${id}" ${s.resumable ? '' : 'disabled title="The folder it ran in is not there any more"'}>Resume</button>`
    : canType(s) ? `<button type="button" data-act="reply" data-id="${id}">${WRITE}</button>` : ''
  const why = whyNoTyping(s)
  // A question with no item to answer shows the questions of its last message in full, without Decide.
  const qs = g.questions?.length ? g.questions : ['It asks a question at the end of its last message.']
  const body = g.dialog ? `${permissionBlock(s, where)}${g.items.length ? itemList(s, g.items, where, ask, 'ask-list note-items') : ''}`
    : g.items.length ? itemList(s, g.items, where, ask, 'ask-list note-items')
    : `<ul class="ask-list note-items note-qs">${qs.map((q) => `<li class="ask-item k-question"><span class="ask-text">${esc(q)}</span></li>`).join('')}</ul><p class="note-more">From its last message. Answer it in a message.</p>`
  return `<li class="note st-${esc(s.state)}${g.items.length ? '' : ' q-note'}" data-id="${id}">
    <div class="note-head"><button type="button" class="note-name" data-act="open" data-id="${id}" title="${esc(cleanTitle(s.title) || label(s))}">${esc(label(s))}</button><span class="note-when">${esc(when(s))}</span></div>
    ${cacheNote(s) ? `<p class="note-cache">${cacheNote(s)}</p>` : ''}
    ${body}
    ${g.hidden ? `<p class="note-more">and ${g.hidden} more</p>` : ''}
    <div class="note-acts"><button type="button" data-act="needs" data-id="${id}">Read it all</button>${second}</div>
    ${why ? `<p class="note-more no-type">${esc(why)}</p>` : ''}
    ${form ? form(s) : ''}
  </li>`
}

/** The button that opens the decision log. */
export const logButton = (cls = 'board-all') => `<button type="button" class="${cls}" data-decision-log>Decision log</button>`

/** The decision board of the tower: the most urgent open items, grouped by session, "Show all N" and the decision log. */
export function decisionBoard(sessions, { limit = BOARD_SIZE, searching = false, ask = {}, textOf } = {}) {
  const groups = decisionGroups(sessions, { textOf })
  const total = groups.reduce((n, g) => n + sizeOf(g), 0)
  const more = total > limit
  const body = total
    ? `<div class="board">
        <ol class="notes">${firstItems(groups, limit).map((g) => note(g, 'board', ask)).join('')}</ol>
        <div class="board-foot"><span>${more ? `${limit} of ${total}, the most urgent first. ` : ''}Every answer goes in the decision log.</span><span class="board-buttons">${more ? `<button type="button" class="board-all" data-decisions-all>Show all ${total}</button>` : ''}${logButton()}</span></div>
      </div>`
    : `<p class="floor-empty">${searching ? 'No decision matches the search.' : 'Nothing to decide. When a session asks you for something, it is pinned here.'} ${logButton('board-all small')}</p>`
  return `<section class="floor f-decide" aria-labelledby="decide-sign">
    <h2 class="sign" id="decide-sign">${FLOOR.decide} <b>${total}</b></h2>
    ${body}
  </section>`
}

/** All open items in a sheet that scrolls. `form(s)` gives the message form of a session, when it is open. */
export function decisionsSheet(sessions, { form, ask = {}, textOf } = {}) {
  const groups = decisionGroups(sessions, { textOf })
  const total = groups.reduce((n, g) => n + sizeOf(g), 0)
  return `<header class="sheet-head st-asks">
      <p class="sheet-kicker">What your sessions ask of you</p>
      <h2 id="decisions-title" tabindex="-1">Decisions <span class="n">${total}</span></h2>
      <p class="sheet-sub">${total} ${total === 1 ? 'thing' : 'things'} from ${groups.length} ${groups.length === 1 ? 'session' : 'sessions'}, the most urgent first: questions, then the session whose cache ends soonest, then the longest wait.</p>
      <button type="button" class="ghost sheet-close" data-close="decisions" aria-label="Close" title="Close (Esc)">×</button>
    </header>
    <div class="sheet-body board-sheet" data-scroll="decisions">
      ${total ? `<ol class="notes">${groups.map((g) => note(g, 'sheet', ask, form)).join('')}</ol>` : '<p class="floor-empty">Nothing to decide.</p>'}
    </div>
    <footer class="sheet-foot"><p class="sheet-note">Decide, dismiss or mark done each thing. Every answer goes in the decision log. A thing also goes away on its own when the session's newest summary no longer names it.</p><div class="sheet-acts">${logButton('')}</div></footer>`
}

// ---- The decision log: every answer, newest first, grouped by day
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
const dayOf = (ms) => new Date(ms).toLocaleDateString('sv-SE')
const whoOf = (e) => e.name || e.project || String(e.id || '').slice(0, 8)
// A line about a pull request says what was done to it: Merged (squash), Asked for a review (alice), Told the session.
const isPr = (e) => e.kind === 'pr'
const what = (e) => isPr(e)
  ? `<b>${esc(PR_DONE[e.action] || e.action)}</b>${e.text ? `<span class="log-text">${esc(e.text)}</span>` : ''}`
  : `<b>${ANSWERED[e.action] || esc(e.action)}</b>${e.text ? `<span class="log-text">${esc(e.text)}</span>` : e.action === 'dismiss' ? '<span class="log-text quiet">no reason given</span>' : ''}`
const sentTag = (e) => isPr(e) ? (['tell', 'auto-tell'].includes(e.action) ? '<span class="log-sent yes">sent to the session</span>' : e.action === 'summon' ? '<span class="log-sent">new tab</span>' : '<span class="log-sent yes">on GitHub</span>')
  : e.sent ? '<span class="log-sent yes">sent to the session</span>' : '<span class="log-sent">not sent</span>'
/** What a line of the log is about: what the session asked, or the pull request. */
const askOf = (e) => isPr(e)
  ? `<b>${esc(e.repo)} #${esc(e.number)}</b> <a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer">${esc(e.title)}</a>${e.name ? ` <span>${esc(e.name)}</span>` : ''}`
  : `<b>${esc(whoOf(e))}</b>${e.project && e.project !== whoOf(e) ? ` <span>${esc(e.project)}</span>` : ''} asked: ${esc(e.ask)}`
/** The heading of a day of the log: Today, Yesterday, or the date. */
export function dayLabel(ms, now = Date.now()) {
  if (dayOf(ms) === dayOf(now)) return 'Today'
  if (dayOf(ms) === dayOf(now - 864e5)) return 'Yesterday'
  return new Date(ms).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long', year: new Date(ms).getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' })
}
/** The days of the log, newest first, each with its lines in the order given (newest first). */
export function logDays(entries) {
  const days = []
  for (const e of entries || []) {
    const key = dayOf(e.at)
    if (days.at(-1)?.key !== key) days.push({ key, at: e.at, entries: [] })
    days.at(-1).entries.push(e)
  }
  return days
}
/** The sheet of the decision log. `log` is what GET /api/decisions returns, or null while it loads. */
export function decisionLogSheet(log, { now = Date.now() } = {}) {
  const entries = log?.decisions || []
  const total = log?.total ?? entries.length
  const body = !log ? '<p class="sheet-note">Reading the log…</p>'
    : !entries.length ? '<p class="log-empty">Nothing logged yet. When you decide, dismiss or finish a thing a session asks of you, it is written here.</p>'
    : logDays(entries).map((d) => `<section class="log-day"><h3>${esc(dayLabel(d.at, now))} <span class="n">${d.entries.length}</span></h3><ol class="log-list">${d.entries.map((e) => `<li class="log-line a-${esc(e.action)}">
        <span class="log-time">${esc(clock(e.at))}</span>
        <div class="log-body"><p class="log-ask">${askOf(e)}</p><p class="log-what">${what(e)}</p></div>
        ${sentTag(e)}
      </li>`).join('')}</ol></section>`).join('')
  return `<header class="sheet-head">
      <p class="sheet-kicker">What you answered</p>
      <h2 id="log-title" tabindex="-1">Decision log <span class="n">${total}</span></h2>
      <p class="sheet-sub">Every thing you decided, dismissed or marked done on this board, and what you did to a pull request from it, newest first${total > entries.length ? `: the newest ${entries.length} of ${total}` : ''}. Kept in decisions.jsonl in the tool's folder, on this computer only.</p>
      <button type="button" class="ghost sheet-close" data-close="decision-log" aria-label="Close" title="Close (Esc)">×</button>
    </header>
    <div class="sheet-body" data-scroll="decision-log">${body}</div>`
}
/** The last answers of one session, short, for its details. */
export function recentLog(entries) {
  return `<ul class="log-mini">${(entries || []).map((e) => `<li class="a-${esc(e.action)}"><p class="log-what">${what(e)}</p><p class="log-ask">${isPr(e) ? `Pull request ${esc(e.number)}, ${esc(e.title)}` : esc(e.ask)} <span class="log-meta">${esc(agoText(e.at))}${isPr(e) ? '' : `, ${e.sent ? 'sent to the session' : 'not sent'}`}</span></p></li>`).join('')}</ul>`
}
