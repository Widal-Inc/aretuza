// Move to hub: the dialog that moves one session, or several at once, to the person's Widal.Factory hub (src/move.mjs on
// the server). The conversation stays on this computer; the work moves, as its branch on GitHub and a hand-off ticket
// in Linear that the hub's coder takes. For each session the dialog shows the checks (is the work on GitHub, is the hub
// connected, is Linear), offers to ask a session whose work is not on GitHub to commit and push (typed only after the
// page's own confirm, which shows the exact text), and makes a ticket only after a confirm that shows the ticket
// itself: its title and text for one session, the titles for several. The board never commits, pushes or closes a
// session by itself. Everything a session wrote is shown as text, never as markup.
import { agoText, esc } from './dom.js'
import { askToConfirm } from './confirm.js'

const M = { hooks: {}, one: null, data: null, picked: new Set(), allow: new Set(), asked: new Map(), busy: false, loading: false, error: null, result: null, opener: null }
const dialog = () => document.getElementById('move')
const inner = () => document.getElementById('move-in')

/** A session Move to hub can take: one that runs on this computer, not moved already. */
export const canMove = (s) => !!s && !s.hub && s.state !== 'ended' && !!s.pid && !s.moved

/** What a moved session's card says on its second line. */
export function movedWords(s) {
  const m = s?.moved
  if (!m) return ''
  return m.pickedUp ? `Picked up on the hub as ${m.identifier || 'its ticket'}` : m.started ? `Moved to your hub as ${m.identifier || 'a ticket'}, a coder started` : `Moved to your hub as ${m.identifier || 'a ticket'}`
}
const ticketLink = (m) => (m.url ? `<a href="${esc(m.url)}" target="_blank" rel="noopener noreferrer">${esc(m.identifier || 'the ticket')}</a>` : esc(m.identifier || 'a ticket'))

/**
 * The part of a session's details about its move: the ticket it went to, with its link; once the hub picked it up,
 * a link to that hub session and Close for this one, which asks first as Close always does. `canClose` says whether
 * the board can close it now (it waits for the person and runs nothing of its own).
 */
export function movedBlock(s, { canClose = false } = {}) {
  const m = s?.moved
  if (!m) return ''
  if (m.pickedUp) {
    return `<section class="mv-done picked" aria-label="Moved to your hub">
      <p><b>Picked up on the hub</b> ${esc(agoText(m.pickedUp.at))}: your coder there goes on with ${ticketLink(m)}${m.branch ? ` on ${esc(m.branch)}` : ''}.${m.pickedUp.hubUrl ? ` <a href="${esc(m.pickedUp.hubUrl)}" target="_blank" rel="noopener noreferrer">Open on the hub</a>` : ''}</p>
      <p class="mv-note">${canClose ? `The work goes on there, so this session can end. <button type="button" data-act="end" data-id="${esc(s.id)}">Close this session</button>` : 'The work goes on there. Close this session once it waits for you: the board never closes it by itself.'}</p>
    </section>`
  }
  // The hub started a coder session since the move (for this ticket or for another one that waits), and no session has
  // taken this ticket yet: after 10 minutes, say the usual cause.
  const st = m.started
  const late = st?.at && Date.now() - st.at >= 10 * 60e3
  const open = st?.url ? ` <a href="${esc(st.url)}" target="_blank" rel="noopener noreferrer">Open it on the hub</a>` : ''
  return `<section class="mv-done" aria-label="Moved to your hub">
    <p><b>Moved to your hub as ${ticketLink(m)}</b>, ${esc(agoText(m.at))}.</p>
    ${st ? `<p class="mv-note">Your hub started a coder session ${esc(agoText(st.at))}, after the move, and it has not taken ${esc(m.identifier || 'the ticket')} yet.${open}</p>
    ${late ? '<p class="mv-note">When it stays like this, the Claude account it runs on is often at its usage limit: the session on the hub says so, and it goes on by itself when the limit resets. The Claude sign-in it uses is on your hub\'s Set up page.</p>' : ''}`
    : '<p class="mv-note">Your hub\'s automatic pickup gives the ticket to your coder within a few minutes. The board says Picked up on the hub when it sees that session, and then offers to close this one.</p>'}
  </section>`
}

// ---- the dialog
function head(title, sub) {
  return `<header class="sheet-head mv-head">
    <p class="sheet-kicker">Move to your hub</p>
    <h2 id="move-title" tabindex="-1">${esc(title)}</h2>
    <p class="sheet-sub">${esc(sub)}</p>
    <button type="button" class="ghost sheet-close" data-move-close aria-label="Close" title="Close (Esc)">×</button>
  </header>`
}
/** The checks of one session, failing ones first; `all` shows the ones that pass too. */
function checksHtml(item, all) {
  const list = [...item.checks.filter((c) => !c.ok), ...(all ? item.checks.filter((c) => c.ok) : [])]
  if (!list.length) return ''
  return `<ul class="mv-checks">${list.map((c) => `<li class="${c.ok ? 'ok' : 'no'}"><span class="sr">${c.ok ? 'Done: ' : 'Not yet: '}</span>${esc(c.text)}</li>`).join('')}</ul>`
}
/** What the board offers when the work is not on GitHub yet: to ask the session, or to ask it by hand. */
function askHtml(item) {
  if (!item.ask) return ''
  const asked = M.asked.get(item.id)
  if (item.canType) {
    return `<div class="mv-ask"><p>The board can ask it for you, with this one message: <q>${esc(item.ask)}</q></p>
      <p><button type="button" data-move-ask="${esc(item.id)}">Ask it to commit and push</button>${asked ? ` <span class="mv-asked">Asked ${esc(agoText(asked))}. Check again once it says it pushed.</span>` : ''}</p></div>`
  }
  return `<div class="mv-ask"><p>The board cannot type into this session. Ask it yourself, in its own window: <q>${esc(item.ask)}</q> Then check again.</p></div>`
}
/** One session in the dialog: its name, where its work is, its checks, and what can be done about them. */
export function moveRowHtml(item, { one = false, picked = false, allowed = false } = {}) {
  const state = item.moved ? 'moved' : item.ready ? 'ready' : 'not'
  const word = item.moved ? 'Moved' : item.ready ? 'Ready' : 'Not ready'
  const where = [item.title && item.title !== item.name ? item.title : null, item.branch ? `branch ${item.branch}` : null, item.repo].filter(Boolean).join(' · ')
  const name = esc(item.name || item.title || item.id)
  return `<li class="mv-row mv-${state}" data-move-row="${esc(item.id)}">
    <div class="mv-top">
      ${one ? `<b class="mv-name">${name}</b>` : `<label class="mv-pick"><input type="checkbox" data-move-pick="${esc(item.id)}" ${picked && item.ready ? 'checked' : ''} ${item.ready ? '' : 'disabled'}> <b class="mv-name">${name}</b></label>`}
      <span class="mv-state">${word}</span>
    </div>
    ${where ? `<p class="mv-where">${esc(where)}</p>` : ''}
    ${item.moved ? `<p class="mv-moved">Moved to your hub already, as ${ticketLink(item.moved)}.</p>` : checksHtml(item, one)}
    ${!item.moved && item.ready && !one ? `<p class="mv-fine">Its work is on GitHub, on ${esc(item.branch)}.</p>` : ''}
    ${item.onDefault ? `<label class="mv-allow"><input type="checkbox" data-move-allow="${esc(item.id)}" ${allowed ? 'checked' : ''}> Move from ${esc(item.defaultBranch)}: I mean it. The hub's coder then starts its own branch.</label>` : ''}
    ${(item.notes || []).map((n) => `<p class="mv-note">${esc(n)}</p>`).join('')}
    ${item.moved ? '' : askHtml(item)}
    ${item.ticket ? `<details class="mv-ticket" ${one ? 'open' : ''}><summary>The ticket it makes</summary><p class="mv-t-title">${esc(item.ticket.title)}</p><pre class="mv-t-text" tabindex="0">${esc(item.ticket.description)}</pre></details>` : ''}
  </li>`
}
/** The place the tickets go: the hub and Linear, with a line pointing to Settings for what is missing. */
function placeHtml(d) {
  const out = []
  if (!d.hub?.connected) out.push('<p class="sum-warn">Connect your hub first: <a href="/settings#hub">Settings, Hub</a>.</p>')
  if (!d.linear?.connected) out.push('<p class="sum-warn">Connect Linear first, with your own key, and pick a team: <a href="/settings#linear">Settings, Linear</a>. The hub takes its work as Linear tickets.</p>')
  else if (!d.linear.team) out.push('<p class="sum-warn">Pick the Linear team for your hub tickets first: <a href="/settings#linear">Settings, Linear</a>.</p>')
  return out.join('')
}
const WHAT_MOVES = 'What moves: the work, as its branch on GitHub, and a ticket in Linear that hands it over, with the goal, what is done, what is next and the open requests. What stays: the conversation, and anything not pushed. Your hub\'s coder takes the ticket and goes on on that branch. The session here keeps running until you close it.'
function resultHtml(r) {
  return `${head(r.moved.length ? `Moved ${r.moved.length === 1 ? 'one session' : `${r.moved.length} sessions`} to your hub` : 'Nothing was moved', 'Each ticket is in Linear, assigned to you in Todo.')}
    <div class="sheet-body">
      ${r.moved.length ? `<ul class="mv-list">${r.moved.map((m) => `<li class="mv-row mv-moved"><b class="mv-name">${esc(m.name)}</b>: ${ticketLink({ identifier: m.issue?.identifier, url: m.issue?.url })}, ${esc(m.issue?.title || '')}</li>`).join('')}</ul>` : ''}
      ${r.refused.length ? `<h3>Not moved</h3><ul class="mv-list">${r.refused.map((m) => `<li class="mv-row mv-not"><b class="mv-name">${esc(m.name)}</b>: ${esc(m.why)}</li>`).join('')}</ul>` : ''}
      <p class="sheet-note">Your hub's automatic pickup gives each ticket to your coder within a few minutes, and its session then shows in the tower. When the board sees it, the moved session says Picked up on the hub and offers Close. The board never closes a session by itself.</p>
    </div>
    <footer class="sheet-foot"><div class="sheet-acts"><button type="button" class="primary" data-move-close>Done</button></div></footer>`
}
/** The whole dialog, from what the page knows: one session or all, while it loads, with an error, or after a move. */
export function moveDialogHtml(state = M) {
  if (state.result) return resultHtml(state.result)
  const one = !!state.one
  const d = state.data
  const items = d?.sessions || []
  const title = one ? `Move ${items[0]?.name || 'this session'} to your hub` : 'Move sessions to your hub'
  const body = !d
    ? `<p class="sheet-note">${state.loading ? 'Checking each session\'s folder with git…' : ''}</p>`
    : !items.length ? '<p class="sheet-note">No agent session runs on this computer now.</p>'
    : `<ul class="mv-list">${items.map((i) => moveRowHtml(i, { one, picked: state.picked.has(i.id), allowed: state.allow.has(i.id) })).join('')}</ul>`
  const n = items.filter((i) => i.ready && state.picked.has(i.id)).length
  const go = one ? (items[0]?.ready ? 'Move to hub' : 'Not ready') : n ? `Move ${n === 1 ? '1 session' : `${n} sessions`}` : 'Pick a ready session'
  const can = !state.busy && !state.loading && (one ? !!items[0]?.ready : n > 0)
  return `${head(title, 'The conversation stays here. The work goes on as a session of your coder on the hub.')}
    <div class="sheet-body" data-scroll="move">
      ${state.error ? `<p class="sum-error" role="alert">${esc(state.error)}</p>` : ''}
      ${d ? placeHtml(d) : ''}
      ${body}
      <p class="sheet-note">${esc(WHAT_MOVES)}</p>
    </div>
    <footer class="sheet-foot"><div class="sheet-acts">
      <button type="button" class="ghost" data-move-recheck ${state.loading ? 'disabled' : ''}>${state.loading ? 'Checking…' : 'Check again'}</button>
      <button type="button" class="primary" data-move-go ${can ? '' : 'disabled'}>${state.busy ? 'Making the tickets…' : esc(go)}</button>
    </div></footer>`
}

function render(focus = null) {
  const el = inner()
  if (!el) return
  const box = el.querySelector('[data-scroll="move"]')
  const top = box ? box.scrollTop : 0
  el.innerHTML = moveDialogHtml(M)
  const again = el.querySelector('[data-scroll="move"]')
  if (again) again.scrollTop = top
  if (focus) el.querySelector(focus)?.focus({ preventScroll: true })
}
async function post(path, body) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json()
  if (!r.ok) throw new Error(j.error || 'failed')
  return j
}
/** Reads the checks again: of the sessions named, merged into the list, or of all. */
async function load(ids = null) {
  M.loading = true; render()
  try {
    const want = ids || (M.one ? [M.one] : null)
    const d = await post('/api/move/check', { ...(want ? { ids: want } : {}), allowDefault: [...M.allow] })
    if (ids && M.data) {
      const by = new Map(d.sessions.map((x) => [x.id, x]))
      M.data = { ...d, sessions: M.data.sessions.map((x) => by.get(x.id) || x) }
    } else M.data = d
    // A session that is ready is picked at first; one that is not is never picked.
    for (const x of M.data.sessions) { if (!x.ready) M.picked.delete(x.id); else if (!M.seen?.has(x.id)) M.picked.add(x.id) }
    M.seen = new Set(M.data.sessions.map((x) => x.id))
    M.error = null
  } catch (e) { M.error = e.message }
  M.loading = false
  render()
}
/** Opens the dialog: for one session (`id`, from its details), or for every session that runs here. */
export async function openMove({ id = null } = {}) {
  const d = dialog()
  if (!d) return
  Object.assign(M, { one: id || null, data: null, picked: new Set(), allow: new Set(), busy: false, error: null, result: null, seen: null })
  if (!d.open) { M.opener = document.activeElement; d.showModal() }
  render('#move-title')
  await load()
}

async function askSession(id) {
  const item = M.data?.sessions.find((x) => x.id === id)
  if (!item?.ask) return
  // The page's own path to type: the confirm with the exact text first, then the message (app.js, confirmSend).
  const sent = await M.hooks.confirmSend?.(id, item.ask)
  if (sent) { M.asked.set(id, Date.now()); render() }
}
async function go() {
  const items = (M.data?.sessions || []).filter((x) => x.ready && x.ticket && (M.one ? x.id === M.one : M.picked.has(x.id)))
  if (!items.length || M.busy) return
  const team = M.data.linear?.team ? `${M.data.linear.team.name || M.data.linear.team.key}` : 'your team'
  const ok = items.length === 1
    ? await askToConfirm({
      wide: true, title: `Move ${items[0].name || 'this session'} to your hub?`,
      lead: `This makes one Linear ticket in the team ${team}, assigned to you in Todo. Your hub's coder takes it and goes on with the work on ${items[0].branch} of ${items[0].repo}. The session here keeps running until you close it, and its conversation does not move.`,
      texts: [{ label: 'The ticket\'s title', text: items[0].ticket.title }, { label: 'The ticket\'s text', text: items[0].ticket.description }],
      yes: 'Make the ticket', no: 'Not now',
    })
    : await askToConfirm({
      wide: true, title: `Move ${items.length} sessions to your hub?`,
      lead: `This makes ${items.length} Linear tickets in the team ${team}, one for each session, assigned to you in Todo. Your hub's coder takes each and goes on with its branch. The sessions here keep running until you close them.`,
      text: items.map((x) => `${x.ticket.title}\n  (${x.name}, ${x.repo}, ${x.branch})`).join('\n'), textLabel: 'The tickets\' titles',
      note: 'The text of each ticket is under "The ticket it makes" with each session.',
      yes: `Make ${items.length} tickets`, no: 'Not now',
    })
  if (!ok) return
  M.busy = true; render()
  try {
    M.result = await post('/api/move', { items: items.map((x) => ({ id: x.id, title: x.ticket.title, description: x.ticket.description, allowDefault: M.allow.has(x.id) })) })
    const n = M.result.moved.length
    M.hooks.toast?.(n ? `Moved ${n === 1 ? `${M.result.moved[0].name} to your hub as ${M.result.moved[0].issue?.identifier || 'a ticket'}` : `${n} sessions to your hub`}` : 'Nothing was moved', !n)
    M.hooks.refresh?.()
  } catch (e) { M.error = e.message }
  M.busy = false
  render('#move-title')
}

/** Wires the dialog to the page. `hooks`: toast(text, bad), refresh(), confirmSend(id, text), which gives true when it sent. */
export function initMove(hooks = {}) {
  M.hooks = hooks
  const d = dialog()
  if (!d) return
  d.addEventListener('click', (e) => {
    const t = e.target
    if (t === d || t.closest('[data-move-close]')) { d.close(); return }
    if (t.closest('[data-move-recheck]')) { load(); return }
    if (t.closest('[data-move-go]')) { go(); return }
    const ask = t.closest('[data-move-ask]')
    if (ask) askSession(ask.dataset.moveAsk)
  })
  d.addEventListener('change', (e) => {
    const pick = e.target.closest('[data-move-pick]')
    if (pick) { if (pick.checked) M.picked.add(pick.dataset.movePick); else M.picked.delete(pick.dataset.movePick); render(); return }
    // A tick for the default branch changes that session's checks: they are read again.
    const allow = e.target.closest('[data-move-allow]')
    if (allow) { if (allow.checked) M.allow.add(allow.dataset.moveAllow); else M.allow.delete(allow.dataset.moveAllow); load([allow.dataset.moveAllow]) }
  })
  d.addEventListener('close', () => {
    M.busy = false
    const back = M.opener?.isConnected ? M.opener : null
    back?.focus?.({ preventScroll: true })
  })
}
