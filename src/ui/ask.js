// Ask about your sessions: the bar at the foot of the tower. The answer opens in a panel above the bar, which floats
// over the page and leaves the tower where it is, instead of growing the bar. The panel shows the question, the answer
// in Markdown with its links, each session it names as a link that opens that session's details, those sessions as
// chips with their state, and the earlier questions of this page (kept in the page only, gone on reload). With the bar
// empty and in focus, the panel offers a few questions to start with. Esc or the close button closes it.
// The answer comes from the board's server (POST /api/ask): the person's own claude -p with Claude Haiku and no tools.
// Everything the model wrote is escaped first (mdToHtml), never shown as markup.
import { esc, mdToHtml } from './dom.js'

/** Questions to start with, when the bar is empty. */
export const SUGGESTED = [
  'What waits for me, most urgent first?',
  'Which session costs the most today, and why?',
  'Which sessions change the same files?',
  'What did my sessions finish in the last hour?',
]
const A = { list: [], busy: false, hooks: {}, open: false }
const $ = (s) => document.querySelector(s)
const sheet = () => $('#ask-sheet')
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })

/** The chips of the sessions an answer names: each opens its details. `state` words come from the page (hooks). */
function chips(sessions) {
  if (!sessions?.length) return ''
  const word = A.hooks.stateWord || ((s) => s.state)
  return `<p class="ask-in"><span>In this answer:</span>${sessions.map((s) => `<button type="button" class="chip ask-chip" data-act="open" data-id="${esc(s.id)}" title="Open its details">${esc(s.name)}<small>${esc(word(s))}</small></button>`).join('')}</p>`
}
function item(x) {
  const body = x.error ? `<p class="ask-err">No answer: ${esc(x.error)}</p>` : x.answer == null ? '<p class="ask-wait">Asking your Claude Code…</p>' : `<div class="md ask-a" data-ask-answer="${esc(String(x.at))}">${mdToHtml(x.answer)}</div>${chips(x.sessions)}`
  return `<article class="ask-qa"><p class="ask-q">${esc(x.question)}</p>${body}${x.answer != null ? `<p class="ask-meta">${esc(clock(x.at))}${x.cost != null ? `, $${Number(x.cost).toFixed(3)}` : ''}</p>` : ''}</article>`
}
function render() {
  const el = sheet()
  if (!el) return
  el.hidden = !A.open
  if (!A.open) return
  const empty = !A.list.length
  el.innerHTML = `<header class="ask-head"><h2>Ask about your sessions</h2><button type="button" class="ghost ask-close" data-ask-close aria-label="Close" title="Close (Esc)">×</button></header>
    <div class="ask-items">${A.list.map(item).join('')}${empty ? '<p class="ask-hint">Ask in plain words. The answer names your sessions; a click on one opens it.</p>' : ''}</div>
    <div class="ask-suggest" aria-label="Questions to start with">${SUGGESTED.map((q) => `<button type="button" class="chip" data-ask-suggest="${esc(q)}">${esc(q)}</button>`).join('')}</div>
    <p class="ask-note">Answered by your own Claude Code with Claude Haiku, about a cent per question. Only a summary of your sessions goes to it, and nothing else leaves this Mac. The answers stay on this page until you reload it.</p>`
  linkNames(el)
  const items = el.querySelector('.ask-items')
  if (items) items.scrollTop = items.scrollHeight
}
// Each session an answer names becomes a link that opens it: in the text, not inside a link or code.
function linkNames(el) {
  for (const x of A.list) {
    if (!x.sessions?.length) continue
    const box = el.querySelector(`[data-ask-answer="${CSS.escape(String(x.at))}"]`)
    if (!box) continue
    const names = [...x.sessions].sort((a, b) => b.name.length - a.name.length)
    const re = new RegExp(`(^|[^\\w-])(${names.map((s) => s.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\w-])`, 'g')
    const walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement.closest('a, code, pre, button') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) })
    const texts = []
    while (walk.nextNode()) texts.push(walk.currentNode)
    for (const t of texts) {
      const v = t.nodeValue
      if (!re.test(v)) continue
      re.lastIndex = 0
      const frag = document.createDocumentFragment()
      let last = 0
      for (const m of v.matchAll(re)) {
        const start = m.index + m[1].length
        frag.append(v.slice(last, start))
        const s = names.find((n) => n.name === m[2])
        const b = document.createElement('button')
        b.type = 'button'; b.className = 'link ask-sess'; b.dataset.act = 'open'; b.dataset.id = s.id; b.textContent = m[2]; b.title = 'Open its details'
        frag.append(b)
        last = start + m[2].length
      }
      frag.append(v.slice(last))
      t.replaceWith(frag)
    }
  }
}
export function openAsk() { A.open = true; render() }
export function closeAsk() { A.open = false; render() }
export const askOpen = () => A.open
async function askNow(question) {
  const q = String(question || '').trim()
  if (!q || A.busy) return
  A.busy = true
  const x = { question: q, at: Date.now(), answer: null }
  A.list.push(x)
  if (A.list.length > 8) A.list.shift()
  A.open = true
  render()
  try {
    const r = await A.hooks.post('/api/ask', { question: q })
    Object.assign(x, { answer: r.answer || '', cost: r.cost ?? null, sessions: r.sessions || [] })
  } catch (e) { x.error = e.message }
  A.busy = false
  render()
}
/** Wires the bar and its panel. `hooks`: post(path, body), stateWord(session). */
export function initAsk(hooks = {}) {
  A.hooks = hooks
  const form = $('#ask'), input = $('#ask-input')
  if (!form || !input) return
  form.addEventListener('submit', (e) => { e.preventDefault(); const q = input.value; input.value = ''; askNow(q) })
  input.addEventListener('focus', () => { if (!A.open) openAsk() })
  sheet()?.addEventListener('click', (e) => {
    const s = e.target.closest('[data-ask-suggest]')
    if (s) { askNow(s.dataset.askSuggest); return }
    if (e.target.closest('[data-ask-close]')) { closeAsk(); input.blur() }
  })
}
