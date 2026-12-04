// Writing to a session from the board: the message form, its quick replies, and the questions the board asks
// before it types anything into a terminal tab. Nothing is typed by one click: a quick reply only fills the
// message box, and Send, Let it choose and Resume each ask first in the board's own dialog (confirm.js), which
// shows the exact text. Plain functions and markup, so the page and the tests use the same code. Everything a
// session wrote is escaped, never shown as markup.
import { esc } from './dom.js'

/** The board can type into a session's tab: it runs here, in a Terminal or iTerm2 tab or a tmux pane, with the agent as the program in front. */
export const canType = (s) => !!s && !s.hub && s.state !== 'ended' && !!(s.terminal && s.foreground)

/**
 * Why the board cannot type into a session's tab, as one plain line, or '' when it can. A session on a hub is
 * answered on the hub, and an ended one is resumed first, so those get no line either.
 */
export function whyNoTyping(s) {
  if (!s || s.hub || s.state === 'ended' || canType(s)) return ''
  if (!s.terminal) return 'The board cannot type here: it types into Terminal and iTerm2 tabs and tmux panes, and this session runs in none of them. Answer it in its own window, or start your agents inside tmux (on Windows, inside WSL).'
  return 'The board cannot type here: the agent is not the program in front of its tab. Go to the tab and answer there.'
}

/** The quick replies: each only fills the message box. [the button's words, the text it puts in the box] */
export const QUICK = [
  ['Continue', 'Continue.'],
  ['Status?', 'Where are you, and what is left? Answer in three lines.'],
  ['Yes, go ahead', 'Yes, go ahead.'],
]
/** The quick reply for a session that recommends something: it goes on with its own pick and writes it down. */
export const BEST_CHOICE = ['Your best choice', 'Go on with your best choice and write down what you chose.']

// "I recommend", "my suggestion", "I would go with", "the safer option is": words that mean the session picked one.
const RECOMMENDS = /\b(?:I(?:'d|’d| would)? recommend|recommended|my recommendation|recommendation:|I(?:'d|’d| would)? suggest|my suggestion|I(?:'d|’d| would) (?:go with|pick|choose|lean)|my (?:pick|vote) is|the (?:best|better|safer|simpler) (?:option|choice|path) is)\b/i
/** Whether a session recommends one way: its summary or its last message says it would pick one. */
export function recommends(texts) {
  return (texts || []).some((t) => RECOMMENDS.test(String(t || '')))
}

/** The text as the server types it: one line, no control characters, trimmed (cleanMessage in ui.mjs). */
export const typedText = (text) => String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim()

/**
 * The message form of a session: the box, Send, the quick replies and a line that says what happens. `name` is
 * the session's name, `draft` what is in the box, and `recommend` adds the Your best choice reply. Where the
 * board cannot type into the session's tab, one line says why instead.
 */
export function messageForm(s, { name = '', draft = '', recommend = false } = {}) {
  if (!canType(s)) { const why = whyNoTyping(s); return why ? `<p class="no-type">${esc(why)}</p>` : '' }
  const quick = recommend ? [...QUICK, BEST_CHOICE] : QUICK
  return `<form class="nudge" data-nudge="${esc(s.id)}">
    <input name="text" value="${esc(draft)}" maxlength="2000" placeholder="Message to ${esc(name)}" aria-label="Message to ${esc(name)}" autocomplete="off">
    <button class="primary" type="submit">Send</button>
    <span class="nudge-quick">${quick.map(([word, text]) => `<button type="button" class="chip" data-fill="${esc(text)}">${esc(word)}</button>`).join('')}</span>
    <p class="nudge-note">A quick reply only fills the box. Send shows you the exact text first, then types it into its ${esc(s.terminal?.app || 'terminal')} tab and presses Return${s.state === 'working' ? '. It works now, so the message waits in its queue.' : '.'}</p>
  </form>`
}

/** The question before a message is typed into a session's tab, with the exact text. */
export function sendQuestion(s, name, text) {
  return {
    title: `Send this to ${name}?`,
    lead: `It is typed into its ${s.terminal?.app || 'terminal'} tab and sent with Return.${s.state === 'working' ? ' It works now, so the message waits in its queue.' : ''}`,
    text: typedText(text),
    textLabel: 'The exact text it gets',
    yes: 'Send it',
  }
}

/** The question before Resume (the button, or g on an ended session): it opens a new tab and starts the session again. */
export function resumeQuestion(s, name) {
  const where = String(s.cwd || '').replace(/^\/Users\/[^/]+/, '~')
  return {
    title: `Resume ${name}?`,
    lead: `This opens a new terminal tab${where ? ` in ${where}` : ' in its folder'} and starts the ${s.agent || 'Claude Code'} session again. Its first turn reads its whole history again.`,
    yes: 'Resume',
    no: 'Not now',
  }
}
