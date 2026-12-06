// The keys of the tower, in one list: the help (? on the tower) shows all of them, the Settings page's Board tab
// shows the keys that answer decisions, and the page's key handler (app.js) acts on them.
//
// The keys that answer only open the right form or put the focus on the right button. Nothing is answered, logged
// or typed by a key alone: Enter on Done marks a thing to do done, Enter in the Decide form logs the decision, and
// Shift Enter in that form logs it and tells the session only after the board's own confirm, which shows the exact
// text. After an answer, the next session to answer is selected. Plain functions and markup, so the pages and the
// tests use the same code.
import { esc } from './dom.js'
import { answerOrder, kindOf, label, needsYou, openItems } from './decisions.js'

/** The keys that answer decisions, on the selected session (or the one in the Needs you view): [the key, what it does]. */
export const ANSWER_KEYS = Object.freeze([
  ['e', 'Decide its open thing: opens the Decide form. On a thing to do, goes to its Done button'],
  ['x', 'Dismiss its open thing: opens the Dismiss form'],
  ['1 to 4', 'Pick its first, second, third or fourth open thing, for e, x and c'],
  ['c', 'Done, on a thing to do: goes to its Done button, and Enter marks it done'],
  ['Enter', 'In the Decide form: log it'],
  ['Shift Enter', 'In the Decide form: log it and tell the session, after the board shows you the exact text'],
])

/** Every key of the tower, in groups for the help: [the heading, [[the key, what it does], ...]]. */
export const KEY_GROUPS = Object.freeze([
  ['Move and read', [
    ['j / k, arrows', 'Move between sessions'],
    ['n', 'Next session that needs you'],
    ['Enter', 'Open the selected session\'s details'],
    ['o', 'Read in full what a session that needs you asks'],
    ['left / right', 'In that view: the previous or next session that needs you'],
  ]],
  ['Answer decisions', ANSWER_KEYS],
  ['Act', [
    ['g', 'Go to its terminal tab, or resume an ended session in a new tab (it asks first)'],
    ['m', 'Write a message to it (Send shows the exact text first)'],
    ['w', 'Make the details panel wider, with the conversation, or back to its usual width'],
    ['s', 'Summon an agent with a fixed role, such as a Judge'],
  ]],
  ['Go to', [
    ['d', 'Show all decisions'],
    ['l', 'Go to the Library'],
    ['p', 'Open your pull requests'],
    ['a', 'Ask about your sessions'],
    ['/', 'Search'],
    ['?', 'These keys'],
    ['Esc', 'Close'],
  ]],
])

/** The keys of one group as a definition list. */
export const keysList = (keys) => `<dl class="keys-list">${keys.map(([k, what]) => `<dt><kbd>${esc(k)}</kbd></dt><dd>${esc(what)}</dd>`).join('')}</dl>`

/** The help of the tower: every key, in its groups. */
export function keysHelp(groups = KEY_GROUPS) {
  return groups.map(([head, keys]) => `<h3 class="keys-head">${esc(head)}</h3>${keysList(keys)}`).join('')
}

/** The single keys the answer handler takes. */
export const ANSWER_KEY_SET = Object.freeze(['e', 'x', 'c', '1', '2', '3', '4'])

/**
 * What an answer key does on a session, as one step for the page to take. Never an answer:
 * { open: 'decide' | 'dismiss', item } opens that form on the item, { focus: 'done', item } puts the focus on its Done
 * button, { pick, item } picks the item that e, x and c act on (its index), and { say } is a short line for a notice.
 * `picked` is the key of the item the keys 1 to 4 picked on this session, if any; else the keys act on the first.
 */
export function answerKey(key, s, { picked = null } = {}) {
  if (!ANSWER_KEY_SET.includes(key)) return null
  if (!s) return { say: 'Select a session first: j and k move between them, and n goes to the next one that needs you.' }
  if (s.hub) return { say: `${label(s)} runs on the hub: answer it there.` }
  const open = openItems(s)
  if (!open.length) return { say: needsYou(s) ? `${label(s)} has nothing to decide on the board. Press m to write it a message.` : `${label(s)} has nothing open for you.` }
  if (/^[1-4]$/.test(key)) {
    const i = Number(key) - 1
    return i < open.length ? { pick: i, item: open[i] } : { say: `${label(s)} has ${open.length === 1 ? 'one open thing' : `${open.length} open things`}.` }
  }
  const item = open.find((a) => a.key === picked) || open[0]
  const task = kindOf(item.text) === 'task'
  if (key === 'e') return task ? { focus: 'done', item } : { open: 'decide', item }
  if (key === 'x') return { open: 'dismiss', item }
  return task ? { focus: 'done', item } : { say: 'This one is a decision: press e to decide it, or x to dismiss it.' }
}

/**
 * The session to select after an answer to `id`: the same one while it still has open things, else the most urgent
 * other session that has open things or waits for the person, in the one order of the board (answerOrder). null when
 * none is left.
 */
export function nextToAnswer(sessions, id, now = Date.now()) {
  const list = sessions || []
  const s = list.find((x) => x.id === id)
  if (s && openItems(s).length) return id
  return list.filter((x) => x.id !== id && (openItems(x).length || needsYou(x))).sort((a, b) => answerOrder(a, b, now))[0]?.id || null
}
