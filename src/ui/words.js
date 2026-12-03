// One word list for the board: the header, the floors, the plates, the notes, the details panel and the
// dialogs all name a state, a count and an action with the same words. Plain functions, so the page and
// the tests use the same text.

/** Each state of a session in one word or two, as a heading or at the start of a line. */
export const STATE = {
  asks: 'Asks you',
  yourturn: 'Your turn',
  working: 'Working',
  background: 'Waiting on its own work',
  parked: 'Idle',
  ended: 'Ended',
}
/** The same words inside a sentence or after a name, such as "shop-api · your turn 5 min". */
export const lower = (t) => String(t).charAt(0).toLowerCase() + String(t).slice(1)

/**
 * The state of a session, in the board's words. An idle session with things still open for the person says
 * so: "Idle, waits for you". `open` is how many things are open, `inline` gives the form inside a line.
 */
export function stateWord(s, { open = 0, inline = false } = {}) {
  const word = s?.state === 'parked' && open > 0 && !s.hub ? 'Idle, waits for you' : STATE[s?.state] || String(s?.state || '')
  return inline ? lower(word) : word
}

/** The signs of the floors of the tower, and of the decision board. */
export const FLOOR = {
  decide: 'Decisions',
  needs: 'Needs you',
  working: 'Working',
  brewing: STATE.background,
  parked: STATE.parked,
  ended: 'Ended today',
}

/** The button that types a message into a session's tab, wherever it shows. */
export const WRITE = 'Write a message'

/** A number and a word, with the word in its plural form when the number is not one. */
export const count = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** The counts in the top bar, in the order they show. Working counts only sessions that work now. */
export function headerCounts({ decisions = 0, needYou = 0, working = 0, idle = 0 } = {}) {
  return [
    { n: decisions, word: decisions === 1 ? 'decision' : 'decisions', needs: true },
    { n: needYou, word: needYou === 1 ? 'needs you' : 'need you', needs: true },
    { n: working, word: 'working' },
    { n: idle, word: 'idle' },
  ]
}

/** The chip on a plate for things open for the person, which may mix decisions and tasks. */
export const forYou = (n) => `${n} for you`

/** What kind of thing an ask is, on its row: a question or choice, or a plain thing to do. */
export const KIND = { decision: 'Decision', task: 'Task' }

/** The answers in the decision log. */
export const ANSWERED = { decide: 'Decided', dismiss: 'Dismissed', done: 'Done' }
