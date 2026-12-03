// Board v2, an experiment next to the board at /. It reads the same JSON as the board (/api/board,
// /api/session/<id>) and sends the same actions, and tries new ideas:
//   - the Ask scroll: a click on a room opens a window with the whole ask, its items, the plain
//     explanation and the whole last message (the board's own copy of a message keeps only its start);
//   - the answer queue: the sessions that need you, one at a time, the one whose cache ends first on top;
//   - the same-file warning: a red thread joins two sessions that changed the same file or share a branch;
//   - and smaller ones: idle sessions with open items stay on Needs you, a cache countdown, "since you
//     looked", a stuck alarm, a limit forecast, a requests board, and motion only where a session needs you.
// Everything a session wrote is treated as text, never as markup. Nothing is typed into a terminal and no
// session ends without a second click that asks first.
import { W, H, paintRoom, paintSpire } from '/tower.js'
import { paintBoardMark } from '/logo.js'
import { askToConfirm } from '/confirm.js'
import { limitsNow } from '/decisions.js'
import { NEEDS, STATE_WORD, openItems, needsYou, questionsOf, lastSentences, queueOrder, overlapsOf, stuckOf, forecast, changesSince, snapshotOf } from '/v2/logic.js'

const $ = (s) => document.querySelector(s)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
function localGet(k) { try { return localStorage.getItem(k) } catch { return null } }
function localSet(k, v) { try { localStorage.setItem(k, v) } catch {} }
function localJson(k) { try { return JSON.parse(localStorage.getItem(k) || 'null') } catch { return null } }

const ui = {
  board: null, view: ['tower', 'requests'].includes(localGet('v2-view')) ? localGet('v2-view') : 'tower', search: '',
  motion: ['needs', 'all', 'off'].includes(localGet('v2-motion')) ? localGet('v2-motion') : 'needs',
  open: null, selected: null, order: [], needsOrder: [], details: new Map(), full: new Map(),
  prev: new Map(), arrived: new Map(), reply: { id: null, confirm: false }, drafts: new Map(), sent: new Map(),
  queue: null, overlaps: [], stuck: new Map(), errHist: new Map(), readings: localJson('v2-limit-readings') || [],
  seenBefore: localJson('v2-seen'), towerHtml: null, ticks: 0,
}

// ---- words
function ago(ms) {
  if (!ms) return ''
  const m = Math.max(0, Math.round((Date.now() - ms) / 60e3))
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} h ${m % 60} min`
  return `${Math.floor(h / 24)} d ${h % 24} h`
}
const since = (ms) => { const a = ago(ms); return a === 'just now' ? a : `${a} ago` }
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
const money = (n) => (n == null ? '' : `$${n < 10 ? n.toFixed(2) : Math.round(n)}`)
const label = (s) => s.name || s.project || s.id.slice(0, 8)
const cleanTitle = (t) => String(t || '').replace(/^[^\p{L}\p{N}]+/u, '')
const home = (p) => String(p || '').replace(/^\/Users\/[^/]+/, '~')
const baseName = (f) => String(f || '').split('/').filter(Boolean).at(-1) || String(f || '')
const toolName = (w) => String(w || '').replace(/^mcp__/, '').replace(/^claude_ai_/, '').replace(/__/g, ': ').replace(/[_-]/g, ' ')
/** Only a web address becomes a link: a log could hold any text in a link's place. */
const web = (u) => (/^https?:\/\//i.test(String(u || '')) ? String(u) : '#')
const things = (n) => `${n} ${n === 1 ? 'thing' : 'things'} for you`
const cacheLeft = (s) => (s.cacheUntil ? Math.round((s.cacheUntil - Date.now()) / 60e3) : null)
const byId = (id) => (ui.board?.sessions || []).find((s) => s.id === id)
const STEP_WORDS = { command: 'running a command', edit: 'changing a file', read: 'reading a file', search: 'searching the code', subagent: 'handing work to a helper agent', web: 'looking something up on the web', tool: 'using a tool' }
function stepWords(st) {
  if (!st) return ''
  const what = st.kind === 'edit' || st.kind === 'read' ? baseName(st.what) : st.kind === 'tool' ? toolName(st.what) : home(st.what)
  return `${STEP_WORDS[st.kind] || 'working'}${what ? `: ${what.length > 80 ? what.slice(0, 80) + '…' : what}` : ''}`
}
/** The board keeps only the start of a long message; the whole text comes from /api/session/<id>. */
const fullText = (s) => { const f = ui.full.get(s.id); return f && f.at === s.lastTextAt ? f.text : s.lastText || '' }
function waitWord(s) {
  if (s.state === 'parked' && needsYou(s)) return `Idle ${ago(s.since || s.lastAt)}, ${things(openItems(s).length)}`
  return `${STATE_WORD[s.state] || s.state} ${ago(s.since || s.lastAt)}`
}

// ---- what a room and the scroll say
function askText(s) {
  if (s.state === 'asks') { const q = questionsOf(fullText(s)); if (q.length) return q.join(' ') }
  const open = openItems(s)
  if (s.state === 'parked' && open.length) return open[0].text
  return s.summary?.now || lastSentences(fullText(s), 160) || (s.state === 'asks' ? 'Asks you something' : 'Finished a turn')
}
function nowLine(s) {
  if (s.state === 'working') {
    if (s.task) return `Now: ${s.task}`
    if (s.lastStep) return `Now: ${stepWords(s.lastStep)}${s.lastStep.at ? ` (${since(s.lastStep.at)})` : ''}`
    return `Now: ${s.summary?.now || 'working'}`
  }
  if (s.state === 'background') return `Waits for: ${(s.background || []).join('; ') || 'its own work'}`
  if (needsYou(s)) return s.summary?.now || ''
  return s.summary?.done || s.title || ''
}
function cacheNote(s, long = false) {
  const m = cacheLeft(s)
  if (m == null || s.state === 'ended' || !needsYou(s)) return ''
  const ctx = s.ctx ? `${Math.round(s.ctx / 1000)}k tokens` : 'its context'
  if (m <= 0) return long ? `<p class="cache gone">The prompt cache has ended. The next answer reads ${esc(ctx)} again at the full price.</p>` : '<span class="cache gone">cache ended</span>'
  if (m > 60) return ''
  return long ? `<p class="cache ${m < 10 ? 'soon' : ''}">Answer within ${m} min to keep the prompt cache (${esc(ctx)}). After that, the next answer reads it all again at the full price.</p>`
    : `<span class="cache ${m < 10 ? 'soon' : ''}" title="Answer before the prompt cache ends, so the session does not read its whole context again">cache ends in ${m} min</span>`
}
function overlapLines(s) {
  const out = []
  for (const o of ui.overlaps) {
    if (o.a !== s.id && o.b !== s.id) continue
    const other = byId(o.a === s.id ? o.b : o.a)
    if (!other) continue
    if (o.files.length) {
      const f = o.files[0]
      out.push(`Also changed by ${label(other)}: ${baseName(f.file)}${o.files.length > 1 ? ` and ${o.files.length - 1} more` : ''} (${since(f.last)})${f.copy ? ', in another copy of the repository' : ''}`)
    }
    if (o.branch) out.push(`Same branch as ${label(other)}: ${o.branch}`)
  }
  return out
}
function stuckLine(s) {
  const k = ui.stuck.get(s.id)
  if (!k || s.state !== 'working') return ''
  return `Maybe stuck: the same command ran ${k.times} times in 10 min${k.errors ? ', with errors' : ''} (${k.what})`
}
function prChip(p) {
  const c = p.checks
  let note = '', cls = ''
  if (p.state === 'MERGED') note = 'merged'
  else if (p.state === 'CLOSED') note = 'closed'
  else if (c?.fail) { note = `${c.fail} failing`; cls = 'bad' } else if (c?.running) note = 'checks running'
  else if (c?.pass) { note = 'checks pass'; cls = 'good' }
  return `<a class="pr ${cls}" href="${esc(web(p.url))}" target="_blank" rel="noopener" title="${esc(c?.failing?.length ? `Failing: ${c.failing.join(', ')}` : '')}">PR ${esc(p.number)}${note ? ` ${esc(note)}` : ''}</a>`
}

// ---- the tower
function matches(s) {
  if (!ui.search) return true
  const q = ui.search.toLowerCase()
  return [s.name, s.title, s.project, s.branch, s.ticket, s.lastText, s.lastPrompt, s.terminal?.title, ...(s.files || []).map((f) => f.file)].some((x) => String(x || '').toLowerCase().includes(q))
}
const KIND_RANK = { asks: 0, yourturn: 1, parked: 2 }
function groups() {
  const all = (ui.board?.sessions || []).filter(matches)
  const needs = all.filter(needsYou).sort((a, b) => (KIND_RANK[a.state] ?? 3) - (KIND_RANK[b.state] ?? 3) || (a.since || 0) - (b.since || 0))
  const rest = all.filter((s) => !needsYou(s))
  const by = (st, newest) => rest.filter((s) => s.state === st).sort((a, b) => newest ? (b.lastAt || 0) - (a.lastAt || 0) : (a.since || 0) - (b.since || 0))
  const g = { needs, working: by('working'), background: by('background'), parked: by('parked', true), ended: by('ended', true) }
  ui.order = [...g.needs, ...g.working, ...g.background, ...g.parked, ...g.ended].map((s) => s.id)
  ui.needsOrder = g.needs.map((s) => s.id)
  return g
}
function room(s) {
  const need = needsYou(s)
  const open = openItems(s).length
  const overlap = overlapLines(s)
  const stuck = stuckLine(s)
  const meta = [s.title ? label(s) : '', s.costToday ? `${money(s.costToday)} today` : ''].filter(Boolean).join(' · ')
  return `<article class="room st-${esc(s.state)}${need ? ' needs' : ''}${ui.selected === s.id ? ' sel' : ''}${Date.now() - (ui.arrived.get(s.id) || 0) < 6000 ? ' arrived' : ''}${overlap.length ? ' overlap' : ''}" data-id="${esc(s.id)}" data-agent="${esc(s.agent)}" tabindex="0" aria-label="${esc(`${label(s)}: ${waitWord(s)}. ${need ? askText(s) : nowLine(s)}`)}">
    ${need ? `<button class="bubble" data-act="open" data-id="${esc(s.id)}" title="Read the whole ask"><span class="q">${esc(askText(s))}</span><span class="more">${open ? esc(things(open)) : 'Read it all'}</span></button>` : ''}
    <canvas data-room data-id="${esc(s.id)}" width="${W}" height="${H}" aria-hidden="true"></canvas>
    <div class="plate">
      <b class="plate-title">${esc(cleanTitle(s.title) || label(s))}</b>
      <span class="state">${esc(waitWord(s))}</span>
      ${!need && nowLine(s) ? `<span class="now">${esc(nowLine(s))}</span>` : ''}
      ${meta ? `<span class="meta">${esc(meta)}</span>` : ''}
      ${cacheNote(s)}
      ${overlap.map((l) => `<span class="warn-line">${esc(l)}</span>`).join('')}
      ${stuck ? `<span class="warn-line stuck">${esc(stuck)}</span>` : ''}
      ${(s.prs || []).length ? `<span class="prs">${s.prs.map(prChip).join('')}</span>` : ''}
    </div>
  </article>`
}
function part(title, list) {
  if (!list.length) return ''
  return `<div class="part" style="--n:${Math.min(list.length, 3)}"><h2 class="sign">${esc(title)} <b>${list.length}</b></h2><div class="rooms">${list.map(room).join('')}</div></div>`
}
function towerView() {
  if (!(ui.board?.sessions || []).length) return '<div class="scene"><p class="empty">No agent session runs on this Mac. Start Claude Code or Codex in a terminal and it appears here within a few seconds.</p></div>'
  const g = groups()
  return `<div class="scene">
    <canvas class="spire" width="120" height="44" aria-hidden="true"></canvas>
    <div class="tower" id="tower">
      <div class="parapet" aria-hidden="true"></div>
      <section class="floor f-needs">
        <h2 class="sign">Needs you <b>${g.needs.length}</b></h2>
        <p class="legend">Asks you: it asked a question. Your turn: it finished and waits for what you want next. Idle with things for you: it went quiet with your part still open. Click a bubble to read the whole ask.</p>
        ${g.needs.length ? `<div class="rooms">${g.needs.map(room).join('')}</div>` : `<p class="floor-empty">${ui.search ? 'No session that needs you matches the search.' : 'Nothing waits for you.'}</p>`}
      </section>
      <section class="floor f-working">
        <h2 class="sign">Working <b>${g.working.length}</b></h2>
        ${g.working.length ? `<div class="rooms">${g.working.map(room).join('')}</div>` : `<p class="floor-empty">${ui.search ? 'No working session matches the search.' : 'No session works right now.'}</p>`}
      </section>
      ${g.background.length || g.parked.length || g.ended.length ? `<section class="floor f-lower"><div class="wing">${part(STATE_WORD.background, g.background)}${part(STATE_WORD.parked, g.parked)}${part('Ended today', g.ended)}</div></section>` : ''}
      <div class="ground" aria-hidden="true"></div>
      <svg class="threads" id="threads" aria-hidden="true"></svg>
    </div>
  </div>`
}

// ---- painting the rooms. Calm by default: only a room that just started to need you moves, for 10 seconds.
let canvases = [], frame = 0, timer = null
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
function moving(p) {
  if (reduced() || ui.motion === 'off') return false
  if (ui.motion === 'all') return true
  return NEEDS.has(p.room.state) && Date.now() - (ui.arrived.get(p.id) || 0) < 10000
}
function paintRooms() {
  canvases = [...document.querySelectorAll('canvas[data-room]')].map((c) => {
    const s = byId(c.dataset.id)
    if (c.width !== W) c.width = W
    if (c.height !== H) c.height = H
    const m = cacheLeft(s)
    return { id: s.id, ctx: c.getContext('2d'), room: { state: s.state, agent: s.agent, seed: s.id, cache: m && m > 0 ? m : 0, step: s.lastStep?.kind || 'none' } }
  }).filter((p) => p.ctx)
  for (const p of canvases) { p.room.still = !moving(p); paintRoom(p.ctx, p.room, p.room.still ? 0 : frame) }
  if (!timer && canvases.some(moving)) timer = setInterval(tick, 1000 / 6)
}
function tick() {
  if (document.hidden) return
  frame++
  let any = false
  for (const p of canvases) {
    if (!p.ctx.canvas.isConnected) continue
    if (moving(p)) { any = true; p.room.still = false; paintRoom(p.ctx, p.room, frame) } else if (!p.room.still) { p.room.still = true; paintRoom(p.ctx, p.room, 0) }
  }
  if (!any) { clearInterval(timer); timer = null }
}
// The red threads between rooms that may overwrite each other, drawn over the tower.
function layoutThreads() {
  const svg = $('#threads'), tower = $('#tower')
  if (!svg || !tower) return
  const box = tower.getBoundingClientRect()
  svg.setAttribute('width', String(Math.round(box.width)))
  svg.setAttribute('height', String(Math.round(box.height)))
  // A thread runs only through the gaps, so it never covers a room's text: from a pin at the top right
  // corner of one room's picture, up the gap beside it, along the gap above its row, down a lane at the
  // right edge of the tower, and back the same way to the other room. Two rooms in one row skip the lane.
  const floor = tower.querySelector('.floor')
  const cs = floor ? getComputedStyle(floor) : null
  const edge = box.width - (cs ? parseFloat(cs.borderRightWidth) + parseFloat(cs.paddingRight) / 2 : 20)
  const rightmost = Math.max(0, ...[...tower.querySelectorAll('.room')].map((r) => r.getBoundingClientRect().right - box.left))
  const lane = Math.round(Math.min(edge, rightmost + 18))
  const at = (id) => {
    const room = tower.querySelector(`.room[data-id="${CSS.escape(id)}"]`)
    const c = room?.querySelector('canvas')
    if (!c) return null
    const r = room.getBoundingClientRect(), cr = c.getBoundingClientRect()
    return { x: Math.round(r.right - box.left - 4), y: Math.round(cr.top - box.top + 4), gap: Math.round(r.right - box.left + 8), top: Math.round(r.top - box.top - 9) }
  }
  svg.innerHTML = ui.overlaps.map((o, i) => {
    const a = at(o.a), b = at(o.b)
    if (!a || !b) return ''
    const k = i * 5 // threads side by side, not on top of each other
    const d = Math.abs(a.top - b.top) < 4
      ? `M${a.x},${a.y} H${a.gap + k} V${a.top - k} H${b.gap + k} V${b.y} H${b.x}`
      : `M${a.x},${a.y} H${a.gap + k} V${a.top - k} H${lane - k} V${b.top - k} H${b.gap + k} V${b.y} H${b.x}`
    return `<path d="${d}" class="thread-under"/><path d="${d}" class="thread"/><circle cx="${a.x}" cy="${a.y}" r="5" class="knot"/><circle cx="${b.x}" cy="${b.y}" r="5" class="knot"/>`
  }).join('')
}

// ---- the scroll and the queue share one sheet: the ask first, then the reply box, then the rest.
function setIfChanged(el, html) {
  if (!el || el._html === html) return
  // Keep what the person opened and how far they scrolled in a box.
  const open = new Set([...el.querySelectorAll('details[data-k][open]')].map((d) => d.dataset.k))
  const scrolled = new Map([...el.querySelectorAll('[data-k].msgbox')].map((b) => [b.dataset.k, b.scrollTop]))
  el.innerHTML = html
  el._html = html
  for (const d of el.querySelectorAll('details[data-k]')) if (open.has(d.dataset.k)) d.open = true
  for (const b of el.querySelectorAll('[data-k].msgbox')) if (scrolled.has(b.dataset.k)) b.scrollTop = scrolled.get(b.dataset.k)
}
/** The whole text of a message, with its questions marked. */
function marked(text) {
  return String(text || '').split('\n').map((ln) => ln.split(/(?<=[.!?])(\s+)/).map((p) => /\?["')\]*_]*\s*$/.test(p) && p.trim() ? `<mark>${esc(p)}</mark>` : esc(p)).join('')).join('\n')
}
function itemsList(s) {
  const all = s.actions || []
  if (!all.length) return ''
  const open = openItems(s).length
  return `<h4>${open ? esc(things(open)) : 'Everything for you is marked done'}</h4>
    <ul class="todo">${all.map((a) => `<li class="${a.done ? 'done' : ''}"><label><input type="checkbox" data-done="${esc(a.key)}" data-sid="${esc(s.id)}" ${a.done ? 'checked' : ''}><span>${esc(a.text)}</span></label></li>`).join('')}</ul>`
}
function warnings(s) {
  const lines = [...overlapLines(s), stuckLine(s)].filter(Boolean)
  return lines.length ? `<div class="warn-box">${lines.map((l) => `<p>${esc(l)}</p>`).join('')}</div>` : ''
}
function sheetTop(s) {
  if (needsYou(s)) {
    const text = fullText(s)
    const qs = s.state === 'asks' ? questionsOf(text, 6) : []
    const head = s.state === 'asks' ? 'It asks' : s.state === 'yourturn' ? 'It finished a turn' : 'It went idle with things for you'
    const said = qs.length ? `<blockquote class="q">${qs.map((q) => `<p>${esc(q)}</p>`).join('')}</blockquote>`
      : `<p class="said">${esc(s.summary?.now || lastSentences(text, 260) || 'It waits for you.')}</p>`
    return `<section class="sec-ask"><h3>${esc(head)} <span class="when">${esc(ago(s.since || s.lastAt))}</span></h3>${said}${cacheNote(s, true)}${itemsList(s)}${warnings(s)}</section>`
  }
  const now = s.state === 'working' ? [s.task && `Task: ${s.task}`, s.lastStep && `Step: ${stepWords(s.lastStep)} (${since(s.lastStep.at)})`, s.summary?.now].filter(Boolean)
    : s.state === 'background' ? [`It waits for work it started itself: ${(s.background || []).join('; ') || 'background work'}. It goes on when that ends.`]
    : s.state === 'ended' ? [s.summary?.done || 'The session ended today. Its history is kept.']
    : [s.summary?.now || s.summary?.done || 'It is idle.']
  return `<section class="sec-now"><h3>${esc(STATE_WORD[s.state] || s.state)} <span class="when">${esc(ago(s.since || s.lastAt))}</span></h3>${now.map((x) => `<p>${esc(x)}</p>`).join('')}${itemsList(s)}${warnings(s)}</section>`
}
function sheetRest(s, d) {
  const m = s.summary
  const text = d?.lastText || fullText(s)
  const prompt = d?.lastPrompt || s.lastPrompt
  const steps = (d?.steps || []).slice(-5).reverse()
  const files = d?.files || s.files || []
  const facts = [
    ['Agent', `${s.agent}${s.model ? `, ${s.model.replace('claude-', '')}` : ''}`],
    ['Folder', home(s.cwd)], ['Branch', [s.branch, s.ticket].filter(Boolean).join(' · ')],
    ['Terminal', s.terminal ? `${s.terminal.app}, ${cleanTitle(s.terminal.title)} (${s.tty})` : s.tty ? `${s.tty}, no tab found` : 'none found'],
    ['Cost today', s.costToday ? `${money(s.costToday)}${s.billing === 'subscription' ? ' (API value)' : ''}` : ''],
    ['Context', s.ctx ? `${Math.round(s.ctx / 1000)}k tokens` : ''], ['Tasks', s.tasksTotal ? `${s.tasksDone} of ${s.tasksTotal} done` : ''],
  ].filter(([, v]) => v)
  return `
    ${m?.explain ? `<section><h3>In plain words</h3><p>${esc(m.explain)}</p>${m.goal || m.done ? `<details data-k="sum"><summary>Goal and what is done</summary><dl class="sum"><dt>Goal</dt><dd>${esc(m.goal)}</dd><dt>Done</dt><dd>${esc(m.done)}</dd></dl></details>` : ''}</section>`
      : m ? `<section><h3>In plain words</h3><dl class="sum"><dt>Goal</dt><dd>${esc(m.goal)}</dd><dt>Done</dt><dd>${esc(m.done)}</dd><dt>Now</dt><dd>${esc(m.now)}</dd></dl></section>` : ''}
    ${text ? `<section><h3>Its last message ${s.lastTextAt ? `<span class="when">${esc(since(s.lastTextAt))}</span>` : ''}</h3><div class="msgbox" data-k="msg" tabindex="0">${marked(text)}</div></section>` : ''}
    ${prompt ? `<details data-k="asked"><summary>You asked last</summary><div class="msgbox small" data-k="prompt">${esc(prompt)}</div></details>` : ''}
    ${steps.length ? `<details data-k="steps"><summary>Last ${steps.length} steps</summary><ol class="steps">${steps.map((x) => `<li><span class="t">${x.at ? clock(x.at) : ''}</span>${x.sub ? '<span class="sub">helper</span>' : ''}${esc(stepWords(x))}</li>`).join('')}</ol></details>` : ''}
    ${files.length ? `<details data-k="files"><summary>Files changed (${files.length}${s.partial ? '+' : ''})</summary><ul class="files">${files.slice(0, 30).map((f) => `<li title="${esc(f.file)}"><b>${esc(baseName(f.file))}</b> <span>${esc(home(f.file).split('/').slice(-3, -1).join('/'))}</span> <span class="hint">${f.edits} ${f.edits === 1 ? 'edit' : 'edits'}, ${esc(since(f.last))}</span></li>`).join('')}</ul></details>` : ''}
    ${(s.prs || []).length ? `<section><h3>Pull requests</h3><p class="prs">${s.prs.map(prChip).join('')}</p></section>` : ''}
    <details data-k="about"><summary>About this session</summary><dl class="facts">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl></details>`
}
// The board types only into a tab whose program in front is this agent, as the board at / does.
const canType = (s) => !s.hub && s.state !== 'ended' && !!s.terminal && !!s.foreground
function whyNoTyping(s) {
  if (s.hub || s.state === 'ended') return ''
  if (!s.terminal) return 'The board cannot write to it: no Terminal or iTerm2 tab was found for it. Go to its window and type there.'
  return 'The board cannot write to it: the agent is not the program in front of its tab.'
}
function replyPart(s) {
  if (!canType(s)) { const why = whyNoTyping(s); return why ? `<p class="note">${esc(why)}</p>` : '' }
  const confirming = ui.reply.id === s.id && ui.reply.confirm
  const sent = ui.sent.get(s.id)
  return `<form class="reply" data-reply="${esc(s.id)}">
    <label class="sr" for="reply-${esc(s.id)}">Message to ${esc(label(s))}</label>
    <textarea id="reply-${esc(s.id)}" name="text" rows="2" maxlength="2000" placeholder="${esc(needsYou(s) ? `Answer ${label(s)}` : `Message to ${label(s)}`)}" ${confirming ? 'readonly' : ''}></textarea>
    ${confirming ? `<div class="confirm" role="group" aria-label="Confirm"><p>Type this into the ${esc(s.terminal.app)} tab of ${esc(label(s))} and press Return?</p><button type="button" class="primary" data-act="send-yes" data-id="${esc(s.id)}">Yes, send</button><button type="button" data-act="send-no">Not yet</button></div>`
      : `<div class="reply-row"><span class="chips"><button type="button" data-fill="Yes, go ahead.">Yes, go ahead</button><button type="button" data-fill="Continue.">Continue</button><button type="button" data-fill="Where are you, and what is left? Answer in three lines.">Status?</button></span><button type="submit" class="primary">Send…</button></div>`}
    <p class="note">${s.state === 'working' ? 'It works now, so the message waits in its queue. ' : ''}A quick reply only fills the box. Send asks once more before anything is typed.</p>
    ${sent ? `<p class="sent">Sent “${esc(sent.text)}” ${esc(since(sent.at))}</p>` : ''}
  </form>`
}
function mountSheet(root, s, d) {
  if (root.dataset.sid !== s.id) {
    root.dataset.sid = s.id
    root.innerHTML = '<div class="sheet-top"></div><div class="sheet-reply"></div><div class="sheet-rest"></div>'
    root.scrollTop = 0
  }
  setIfChanged(root.querySelector('.sheet-top'), sheetTop(s))
  const r = root.querySelector('.sheet-reply')
  const key = JSON.stringify([s.id, canType(s), ui.reply.id === s.id && ui.reply.confirm, ui.sent.get(s.id)?.at || 0, s.state === 'working', whyNoTyping(s)])
  if (r.dataset.key !== key) {
    r.innerHTML = replyPart(s)
    r.dataset.key = key
    const box = r.querySelector('textarea')
    if (box) box.value = ui.drafts.get(s.id) || ''
  }
  setIfChanged(root.querySelector('.sheet-rest'), sheetRest(s, d))
}
// A session the board can close: it runs on this computer and waits for you, with nothing of its own running.
const CLOSABLE = ['yourturn', 'asks', 'parked']
const closable = (s) => !s.hub && !!s.pid && CLOSABLE.includes(s.state)
function mainActions(s) {
  if (s.hub) return s.hubUrl ? `<a class="button" href="${esc(web(s.hubUrl))}" target="_blank" rel="noopener noreferrer">Open on the hub</a>` : ''
  if (s.state === 'ended') return `<button data-act="resume" data-id="${esc(s.id)}" ${s.resumable ? '' : 'disabled title="The folder it ran in is not there any more"'}>Resume in a new tab…</button>`
  return `<button class="primary" data-act="focus" data-id="${esc(s.id)}" ${s.terminal ? '' : 'disabled title="No Terminal or iTerm2 tab found"'}>Go to tab</button>`
}
function moreMenu(s) {
  if (s.hub) return ''
  return `<details class="more" data-k="more"><summary>More</summary><div class="more-list">
    ${closable(s) ? `<button data-act="end" data-id="${esc(s.id)}" class="danger">Close session…</button>` : ''}
    <button data-act="copy" data-id="${esc(s.id)}" title="${esc(s.resume || '')}">Copy the resume command</button>
  </div></details>`
}

// ---- the scroll (a dialog): one session's whole story, and arrows to the next one.
function scrollList(s) { return needsYou(s) && ui.needsOrder.includes(s.id) ? ui.needsOrder : ui.order }
function scrollUpdate() {
  const s = byId(ui.open)
  if (!s) { $('#scroll-sub').textContent = 'This session is not on the board any more.'; return }
  $('#scroll-title').textContent = label(s)
  $('#scroll-sub').textContent = [cleanTitle(s.title), waitWord(s), s.agent].filter(Boolean).join(' · ')
  $('#scroll').dataset.state = s.state
  mountSheet($('#scroll-body'), s, ui.details.get(s.id))
  const list = scrollList(s), i = list.indexOf(s.id)
  setIfChanged($('#scroll-foot'), `<span class="foot-main">${mainActions(s)}${moreMenu(s)}</span>
    ${i >= 0 && list.length > 1 ? `<span class="foot-nav"><button data-act="step" data-to="${esc(list[(i - 1 + list.length) % list.length])}" aria-label="Previous session">‹</button><span>${i + 1} of ${list.length}${list === ui.needsOrder ? ' that need you' : ''}</span><button data-act="step" data-to="${esc(list[(i + 1) % list.length])}" aria-label="Next session">›</button></span>` : ''}`)
}
function openScroll(id) {
  if (!byId(id)) return
  if (ui.reply.id && ui.reply.id !== id) ui.reply = { id: null, confirm: false }
  ui.open = id
  ui.selected = id
  const dlg = $('#scroll')
  if (!dlg.open) dlg.showModal()
  scrollUpdate()
  loadDetail(id)
  for (const r of document.querySelectorAll('.room.sel')) r.classList.remove('sel')
  document.querySelector(`.room[data-id="${CSS.escape(id)}"]`)?.classList.add('sel')
}

// ---- the answer queue
function queueView() {
  const ss = ui.board?.sessions || []
  if (!ui.queue) ui.queue = { ids: queueOrder(ss), i: 0, answered: new Set(), skipped: new Set(), moved: new Set() }
  const q = ui.queue
  for (const id of queueOrder(ss)) if (!q.ids.includes(id)) q.ids.push(id) // a session that starts to need you joins at the end
  for (const id of q.ids) { const s = byId(id); if ((!s || !needsYou(s)) && !q.answered.has(id) && !q.skipped.has(id)) q.moved.add(id) }
  const done = q.answered.size + q.moved.size
  const view = $('#view')
  if (!view.querySelector('.queue')) { view.innerHTML = '<div class="scene q-scene"><div class="queue"><div class="q-head"></div><article class="q-card"><header class="q-who"></header><div class="q-sheet"></div><footer class="q-foot"></footer></article><div class="q-next"></div></div></div>'; view._html = null }
  const head = `<h2>Answer them one by one</h2>
    <p class="q-progress"><b>${done}</b> of ${q.ids.length} done${q.skipped.size ? `, ${q.skipped.size} skipped` : ''}. The session whose cache ends soonest comes first, then the longest wait.</p>
    <div class="bar-track" role="progressbar" aria-valuemin="0" aria-valuemax="${q.ids.length}" aria-valuenow="${done}"><span style="width:${q.ids.length ? Math.round(done / q.ids.length * 100) : 0}%"></span></div>
    <button data-act="view" data-view="tower" class="ghost">Back to the tower</button>`
  setIfChanged(view.querySelector('.q-head'), head)
  const card = view.querySelector('.q-card')
  const id = q.ids[q.i]
  const s = id && byId(id)
  if (!id || q.i >= q.ids.length) {
    card.hidden = true
    setIfChanged(view.querySelector('.q-next'), q.ids.length ? `<p class="q-done">All ${q.ids.length} are done: ${q.answered.size} answered here, ${q.moved.size} moved on by themselves, ${q.skipped.size} skipped.</p><button data-act="q-restart">Start again</button>` : '<p class="q-done">Nothing waits for you.</p>')
    return
  }
  card.hidden = false
  const answered = q.answered.has(id) || q.moved.has(id)
  setIfChanged(card.querySelector('.q-who'), s ? `<span class="q-n">${q.i + 1} of ${q.ids.length}</span><h3>${esc(label(s))}</h3><p>${esc([cleanTitle(s.title), waitWord(s)].filter(Boolean).join(' · '))}</p>${q.moved.has(id) ? `<p class="moved">It moved on: it is ${esc((STATE_WORD[s.state] || s.state).toLowerCase())} now.</p>` : ''}` : '<h3>This session is not on the board any more.</h3>')
  if (s) { mountSheet(card.querySelector('.q-sheet'), s, ui.details.get(id)); if (!ui.details.has(id)) loadDetail(id) }
  setIfChanged(card.querySelector('.q-foot'), `${s ? `<span class="foot-main">${mainActions(s)}${openItems(s).length ? '<button data-act="q-done-all">Mark all items done</button>' : ''}${moreMenu(s)}</span>` : ''}
    <span class="foot-nav">${q.i > 0 ? '<button data-act="q-prev">‹ Back</button>' : ''}<button class="${answered ? 'primary' : ''}" data-act="q-next">${answered ? 'Next ›' : 'Skip ›'}</button></span>`)
  const rest = q.ids.slice(q.i + 1).map(byId).filter(Boolean)
  setIfChanged(view.querySelector('.q-next'), rest.length ? `<p class="hint">Up next: ${rest.map((x) => `<button class="link" data-act="q-go" data-id="${esc(x.id)}">${esc(label(x))}</button>`).join(', ')}</p>` : '')
}
function queueStep(by) {
  const q = ui.queue
  if (!q) return
  const id = q.ids[q.i]
  if (by > 0 && id && !q.answered.has(id) && !q.moved.has(id)) q.skipped.add(id)
  q.i = Math.max(0, Math.min(q.ids.length, q.i + by))
  ui.reply = { id: null, confirm: false }
  draw()
  // Show the next one from its top, under the bar that stays at the top of the window.
  const top = $('.queue')
  if (top) window.scrollTo({ top: Math.max(0, top.getBoundingClientRect().top + window.scrollY - ($('.bar')?.offsetHeight || 0) - 8) })
}

// ---- the requests board: what you asked each session, by state
const TSTATE = [['waiting_on_you', 'Waits for you'], ['in_progress', 'In progress'], ['not_started', 'Not started'], ['dropped', 'Dropped'], ['done', 'Done']]
function requestsView() {
  const cards = (ui.board?.sessions || []).filter(matches).flatMap((s) => (s.threads || []).map((t) => ({ s, t })))
  if (!cards.length) return '<div class="scene"><p class="empty">No requests yet. They come with the sessions\' summaries, which group what you asked each session.</p></div>'
  return `<div class="scene"><div class="req-board">${TSTATE.map(([k, word]) => {
    const list = cards.filter((c) => c.t.status === k)
    return `<section class="req-col ${k}"><h2 class="sign">${esc(word)} <b>${list.length}</b></h2>${list.map(({ s, t }) => `<article class="req-card"><b>${esc(t.title)}</b>${t.next ? `<p>${esc(t.next)}</p>` : ''}<button class="link" data-act="open" data-id="${esc(s.id)}">${esc(label(s))}</button>${t.split ? `<span class="hint"> split off ${esc(since(t.split.at))}</span>` : ''}</article>`).join('') || '<p class="hint">None</p>'}</section>`
  }).join('')}</div></div>`
}

// ---- the header, "since you looked", and the overlaps
function header() {
  const ss = ui.board?.sessions || []
  const n = (f) => ss.filter(f).length
  const needs = n(needsYou)
  const todo = ss.reduce((a, s) => a + openItems(s).length, 0)
  $('#counts').innerHTML = `<span class="needs"><b>${needs}</b> ${needs === 1 ? 'needs' : 'need'} you</span>${todo ? `<span class="needs"><b>${todo}</b> ${todo === 1 ? 'thing' : 'things'} for you</span>` : ''}<span><b>${n((s) => s.state === 'working')}</b> working</span>${n((s) => s.state === 'background') ? `<span><b>${n((s) => s.state === 'background')}</b> waiting on own work</span>` : ''}<span><b>${n((s) => s.state === 'parked' && !needsYou(s))}</b> idle</span>${n((s) => s.state === 'ended') ? `<span><b>${n((s) => s.state === 'ended')}</b> ended</span>` : ''}`
  const newest = Object.values(ui.board?.limits || {}).filter((l) => l?.five).sort((a, b) => (b.five.at || 0) - (a.five.at || 0))[0]
  // A reading from before its reset time is shown as reset, as on the board.
  const lim = newest ? limitsNow(newest) : null
  document.title = needs ? `(${needs}) Sessions v2 · Aretuza.Code` : 'Sessions v2 · Aretuza.Code'
  const el = $('#limit')
  if (!lim) { el.textContent = ''; return }
  const r = ui.readings
  if (r.length && lim.five.pct < r.at(-1).pct) r.length = 0 // a new 5-hour window began
  if (!r.length || r.at(-1).pct !== lim.five.pct) { r.push({ at: Date.now(), pct: lim.five.pct }); while (r.length && Date.now() - r[0].at > 30 * 60e3) r.shift(); localSet('v2-limit-readings', JSON.stringify(r)) }
  const full = forecast(r)
  const reset = lim.five.resetsAt
  const late = full && reset && full < reset
  el.innerHTML = `<span class="lim-bar" title="5-hour limit"><span style="width:${Math.min(100, lim.five.pct)}%" class="${late ? 'late' : ''}"></span></span> 5-hour ${esc(lim.five.pct)}%${full ? ` <span class="${late ? 'late' : ''}">· 100% at ${esc(clock(full))} at this pace</span>` : ''}${reset ? ` · ${lim.five.reset ? 'reset at' : 'resets'} ${esc(clock(reset))}` : ''} · week ${esc(lim.week?.pct ?? '?')}%${lim.week?.reset ? ', reset' : ''}`
}
function sinceStrip() {
  const el = $('#since')
  const before = ui.seenBefore
  const ss = ui.board?.sessions || []
  if (!before?.at || Date.now() - before.at < 2 * 60e3) { el.hidden = true; return }
  const c = changesSince(before, ss)
  const names = (ids) => [...new Set(ids)].map((id) => byId(id)).filter(Boolean).map((s) => `<button class="link" data-act="open" data-id="${esc(s.id)}">${esc(label(s))}</button>`).join(', ')
  const bits = [
    c.asks.length && `<span><b>${c.asks.length}</b> ${c.asks.length === 1 ? 'asks' : 'ask'} you: ${names(c.asks)}</span>`,
    c.yourturn.length && `<span><b>${c.yourturn.length}</b> finished a turn: ${names(c.yourturn)}</span>`,
    c.merged.length && `<span><b>${c.merged.length}</b> pull ${c.merged.length === 1 ? 'request' : 'requests'} merged: ${names(c.merged)}</span>`,
    c.failing.length && `<span class="bad"><b>${c.failing.length}</b> with failing checks: ${names(c.failing)}</span>`,
    c.ended.length && `<span><b>${c.ended.length}</b> ended: ${names(c.ended)}</span>`,
    c.spent >= 0.01 && `<span><b>${money(c.spent)}</b> spent</span>`,
  ].filter(Boolean)
  if (!bits.length) { el.hidden = true; return }
  el.hidden = false
  setIfChanged(el, `<h2>Since you looked, ${esc(clock(before.at))} (${esc(since(before.at))})</h2>${bits.join('')}<button class="ghost" data-act="seen">Seen</button>`)
}
function overlapsStrip() {
  const el = $('#overlaps')
  if (!ui.overlaps.length) { el.hidden = true; return }
  el.hidden = false
  const name = (id) => { const s = byId(id); return s ? `<button class="link" data-act="open" data-id="${esc(id)}">${esc(label(s))}</button>` : '' }
  setIfChanged(el, `<h2>May overwrite each other</h2><ul>${ui.overlaps.map((o) => `<li>${name(o.a)} and ${name(o.b)} ${[
    o.files.length && `both changed ${o.files.slice(0, 3).map((f) => `<code title="${esc(f.file)}">${esc(f.file)}</code>`).join(', ')}${o.files.length > 3 ? ` and ${o.files.length - 3} more` : ''} (newest ${esc(since(o.files[0].last))})${o.files.some((f) => f.copy) ? ' in two copies of one repository' : ''}`,
    o.branch && `work on the same branch, <code>${esc(o.branch)}</code>`,
  ].filter(Boolean).join(', and ')}.</li>`).join('')}</ul><p class="hint">Changes from both may clash. Tell one of them to wait, or to work on another branch.</p>`)
}

// ---- drawing
function draw() {
  header()
  sinceStrip()
  overlapsStrip()
  document.body.dataset.view = ui.view
  for (const b of document.querySelectorAll('[data-view]')) if (b.closest('.views')) b.setAttribute('aria-pressed', String(b.dataset.view === ui.view))
  const view = $('#view')
  if (ui.view === 'tower') {
    const html = towerView()
    if (html !== ui.towerHtml) {
      const hadFocus = view.contains(document.activeElement) && document.activeElement.closest('.room')?.dataset.id
      view.innerHTML = html
      view._html = null
      ui.towerHtml = html
      paintRooms()
      const sp = $('.spire')
      if (sp) paintSpire(sp)
      layoutThreads()
      if (hadFocus) document.querySelector(`.room[data-id="${CSS.escape(hadFocus)}"]`)?.focus({ preventScroll: true })
    }
  } else {
    ui.towerHtml = null
    if (ui.view === 'queue') queueView()
    else { if (view.querySelector('.queue')) view.innerHTML = ''; setIfChanged(view, requestsView()) }
  }
  if (ui.open) scrollUpdate()
}
function setView(v) {
  if (v === 'queue' && ui.view !== 'queue') ui.queue = null
  ui.view = v
  if (v !== 'queue') localSet('v2-view', v)
  $('#view')._html = null
  $('#view').innerHTML = ''
  ui.towerHtml = null
  draw()
  window.scrollTo(0, 0)
}

// ---- data
async function refresh() {
  try {
    const b = await (await fetch('/api/board')).json()
    const now = Date.now()
    for (const s of b.sessions) {
      const was = ui.prev.get(s.id)
      if (was === false && NEEDS.has(s.state)) ui.arrived.set(s.id, now)
      ui.prev.set(s.id, NEEDS.has(s.state))
      const h = ui.errHist.get(s.id) || []
      if (!h.length || h.at(-1).n !== s.errors) h.push({ at: now, n: s.errors || 0 })
      while (h.length > 1 && now - h[0].at > 10 * 60e3) h.shift()
      ui.errHist.set(s.id, h)
    }
    ui.board = b
    ui.overlaps = overlapsOf(b.sessions, now)
    draw()
    fetchFullTexts(b.sessions)
    if (ui.open) loadDetail(ui.open)
    if (ui.view === 'queue') { const id = ui.queue?.ids[ui.queue.i]; if (id) loadDetail(id) }
    if (ui.ticks++ % 5 === 0) checkStuck(b.sessions)
  } catch { /* the server restarts; try again on the next tick */ }
}
async function detailOf(id) { return (await fetch(`/api/session/${encodeURIComponent(id)}`)).json() }
async function loadDetail(id) {
  try {
    const d = await detailOf(id)
    ui.details.set(id, d)
    if (ui.open === id) scrollUpdate()
    if (ui.view === 'queue' && ui.queue?.ids[ui.queue.i] === id) queueView()
  } catch {}
}
// A long message is cut to its start on /api/board, so its question at the end would be lost: read the
// whole text of the sessions that need you, once for each new message.
async function fetchFullTexts(sessions) {
  let changed = false
  for (const s of sessions.filter((x) => needsYou(x) && /…$/.test(x.lastText || ''))) {
    if (ui.full.get(s.id)?.at === s.lastTextAt) continue
    try { const d = await detailOf(s.id); if (d.lastText) { ui.full.set(s.id, { at: s.lastTextAt, text: d.lastText }); changed = true } } catch {}
  }
  if (changed) draw()
}
async function checkStuck(sessions) {
  const now = Date.now()
  for (const id of [...ui.stuck.keys()]) if (byId(id)?.state !== 'working') ui.stuck.delete(id)
  for (const s of sessions.filter((x) => x.state === 'working' && x.agent === 'Claude Code').slice(0, 8)) {
    try {
      const d = await detailOf(s.id)
      const h = ui.errHist.get(s.id) || []
      const k = stuckOf(d.steps, now, h.length ? h.at(-1).n - h[0].n : 0)
      if (k) ui.stuck.set(s.id, k); else ui.stuck.delete(s.id)
    } catch {}
  }
  draw()
}
async function post(path, data) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
  const j = await r.json()
  if (!r.ok) throw new Error(j.error || 'failed')
  return j
}
function toast(text, bad = false) {
  const t = $('#toast')
  t.textContent = text
  t.className = `toast${bad ? ' bad' : ''}`
  t.hidden = false
  clearTimeout(toast.t)
  toast.t = setTimeout(() => (t.hidden = true), 3600)
}

// ---- actions, each one as the board at / does it, and each one that types or ends asks first
async function focusTab(id) {
  const s = byId(id)
  if (!s?.pid || s.state === 'ended') return
  try { const r = await post('/api/focus', { pid: s.pid }); toast(`Opened in ${r.app}: ${label(s)}`) } catch (e) { toast(e.message, true) }
}
async function resumeSession(id) {
  const s = byId(id)
  if (!s || s.state !== 'ended' || !s.resumable) return
  if (!(await askToConfirm({ title: `Resume ${label(s)}?`, lead: 'This opens a new terminal tab in its folder and starts the session again with claude --resume.', yes: 'Resume' }))) return
  try { const r = await post('/api/resume', { id }); toast(`Resumed ${label(s)} in a new ${r.app} tab`) } catch (e) { toast(e.message, true) }
}
async function closeSession(id) {
  const s = byId(id)
  if (!s || !closable(s)) return
  const again = s.agent === 'Codex' ? 'and codex resume in its folder starts it again' : 'and Resume on the board starts it again'
  if (!(await askToConfirm({ title: `Close ${label(s)}?`, lead: `This ends the ${s.agent} session, as /exit does. Its tab stays open at the shell, its history is kept, ${again}.`, yes: 'Close session', no: 'Keep it running', danger: true }))) return
  try { await post('/api/close', { pid: s.pid }); toast(`Closed ${label(s)}`); refresh() } catch (e) { toast(e.message, true) }
}
async function sendReply(id) {
  const s = byId(id)
  const text = (ui.drafts.get(id) || '').trim()
  if (!s || !canType(s) || !text) { ui.reply = { id: null, confirm: false }; draw(); return }
  try {
    const r = await post('/api/nudge', { pid: s.pid, text })
    ui.sent.set(id, { text: r.sent, at: Date.now() })
    ui.drafts.delete(id)
    ui.reply = { id: null, confirm: false }
    toast(`Sent to ${label(s)} in ${r.app}`)
    if (ui.view === 'queue' && ui.queue?.ids[ui.queue.i] === id) { ui.queue.answered.add(id); setTimeout(() => { if (ui.queue?.ids[ui.queue.i] === id) queueStep(1) }, 900) }
  } catch (e) { ui.reply = { id: null, confirm: false }; toast(e.message, true) }
  draw()
}
async function markAllDone(id) {
  const s = byId(id)
  if (!s) return
  try {
    for (const a of openItems(s)) await post('/api/action', { id, key: a.key, done: true })
    ui.queue?.answered.add(id)
    toast('Marked done')
    refresh()
  } catch (e) { toast(e.message, true) }
}

document.addEventListener('click', (e) => {
  const fill = e.target.closest('[data-fill]')
  if (fill) {
    const f = fill.closest('form.reply'), box = f?.querySelector('textarea')
    if (box) { box.value = fill.dataset.fill; ui.drafts.set(f.dataset.reply, box.value); box.focus() }
    return
  }
  const act = e.target.closest('[data-act]')
  if (act) {
    const a = act.dataset.act, id = act.dataset.id
    if (a === 'open') { e.stopPropagation(); openScroll(id) }
    else if (a === 'close-scroll') $('#scroll').close()
    else if (a === 'step') openScroll(act.dataset.to)
    else if (a === 'focus') focusTab(id)
    else if (a === 'resume') resumeSession(id)
    else if (a === 'end') { act.closest('details')?.removeAttribute('open'); closeSession(id) }
    else if (a === 'copy') { navigator.clipboard?.writeText(byId(id)?.resume || ''); act.closest('details')?.removeAttribute('open'); toast('Resume command copied') }
    else if (a === 'send-yes') sendReply(id)
    else if (a === 'send-no') { ui.reply = { id: null, confirm: false }; draw(); document.querySelector('form.reply textarea')?.focus() }
    else if (a === 'view') setView(act.dataset.view)
    else if (a === 'q-next') queueStep(1)
    else if (a === 'q-prev') queueStep(-1)
    else if (a === 'q-go') { const q = ui.queue; const i = q?.ids.indexOf(id); if (i >= 0) { q.i = i; ui.reply = { id: null, confirm: false }; draw() } }
    else if (a === 'q-restart') { ui.queue = null; draw() }
    else if (a === 'q-done-all') markAllDone(ui.queue?.ids[ui.queue.i])
    else if (a === 'seen') { ui.seenBefore = snapshotOf(ui.board?.sessions || []); localSet('v2-seen', JSON.stringify(ui.seenBefore)); draw() }
    return
  }
  const v = e.target.closest('.views [data-view]')
  if (v) { setView(v.dataset.view); return }
  const r = e.target.closest('.room')
  if (r && !e.target.closest('a, button, input, label')) openScroll(r.dataset.id)
})
// A click on the dark backdrop around the scroll closes it.
$('#scroll').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close() })
$('#scroll').addEventListener('close', () => {
  const id = ui.open
  ui.open = null
  if (ui.reply.id === id) ui.reply = { id: null, confirm: false }
  $('#scroll-body').dataset.sid = ''
  document.querySelector(`.room[data-id="${CSS.escape(id || '')}"]`)?.focus({ preventScroll: true })
})
document.addEventListener('input', (e) => {
  const f = e.target.closest('form.reply')
  if (f && e.target.name === 'text') ui.drafts.set(f.dataset.reply, e.target.value)
})
document.addEventListener('submit', (e) => {
  const f = e.target.closest('form.reply')
  if (!f) return
  e.preventDefault()
  const text = (ui.drafts.get(f.dataset.reply) || '').trim()
  if (!text) { toast('Type what to send first.', true); return }
  ui.reply = { id: f.dataset.reply, confirm: true }
  draw()
  document.querySelector(`form.reply[data-reply="${CSS.escape(f.dataset.reply)}"] [data-act="send-yes"]`)?.focus()
})
document.addEventListener('change', async (e) => {
  const box = e.target.closest('[data-done]')
  if (!box) return
  try { await post('/api/action', { id: box.dataset.sid, key: box.dataset.done, done: box.checked }); toast(box.checked ? 'Marked done' : 'Marked open again'); refresh() } catch (err) { toast(err.message, true); box.checked = !box.checked }
})
document.addEventListener('keydown', (e) => {
  const inField = e.target.closest?.('input, textarea, select')
  // Enter sends the reply box to its "ask first" step; Shift-Enter keeps a new line (it becomes a space).
  if (e.key === 'Enter' && !e.shiftKey && e.target.matches?.('form.reply textarea')) { e.preventDefault(); e.target.form.requestSubmit(); return }
  if (inField) { if (e.key === 'Escape' && !$('#scroll').open) e.target.blur(); return }
  if ($('#scroll').open) {
    const s = byId(ui.open), list = s ? scrollList(s) : [], i = list.indexOf(ui.open)
    if ((e.key === 'ArrowRight' || e.key === ']' || e.key === 'n') && list.length > 1) { e.preventDefault(); openScroll(list[(i + 1) % list.length]) }
    else if ((e.key === 'ArrowLeft' || e.key === '[') && list.length > 1) { e.preventDefault(); openScroll(list[(i - 1 + list.length) % list.length]) }
    return
  }
  if ($('#help').open) return
  const i = ui.order.indexOf(ui.selected)
  const move = (to) => { if (!to) return; ui.selected = to; for (const r of document.querySelectorAll('.room.sel')) r.classList.remove('sel'); const el = document.querySelector(`.room[data-id="${CSS.escape(to)}"]`); el?.classList.add('sel'); el?.focus() }
  if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); move(ui.order[Math.min(ui.order.length - 1, i + 1)] ?? ui.order[0]) }
  else if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); move(ui.order[Math.max(0, i - 1)] ?? ui.order[0]) }
  // Enter on a button or a link keeps its own meaning; only a room, or the page itself, opens a scroll.
  else if (e.key === 'Enter' && (e.target.closest?.('.room') || (e.target === document.body && ui.selected))) { e.preventDefault(); openScroll(e.target.closest?.('.room')?.dataset.id || ui.selected) }
  else if (e.key === 'n') { if (ui.needsOrder.length) openScroll(ui.needsOrder[(ui.needsOrder.indexOf(ui.selected) + 1) % ui.needsOrder.length]); else toast('Nothing waits for you') }
  else if (e.key === 'q') setView('queue')
  else if (e.key === 't') setView('tower')
  else if (e.key === '/') { e.preventDefault(); $('#search').focus() }
  else if (e.key === '?') $('#help').showModal()
})
$('#search').addEventListener('input', (e) => { ui.search = e.target.value; draw() })
$('#motion').value = ui.motion
$('#motion').addEventListener('change', (e) => { ui.motion = e.target.value; localSet('v2-motion', ui.motion); ui.towerHtml = null; draw() })
$('#help-open').addEventListener('click', () => $('#help').showModal())
try { matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => { ui.towerHtml = null; draw() }) } catch {}
let resizing = 0
window.addEventListener('resize', () => { cancelAnimationFrame(resizing); resizing = requestAnimationFrame(layoutThreads) })
// "Since you looked": the board keeps what it showed when the page was last hidden, in this browser only.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && ui.board) localSet('v2-seen', JSON.stringify(snapshotOf(ui.board.sessions)))
  else if (!document.hidden) { ui.seenBefore = localJson('v2-seen'); draw() }
})
window.addEventListener('pagehide', () => { if (ui.board) localSet('v2-seen', JSON.stringify(snapshotOf(ui.board.sessions))) })

// A link can open a view or a session's scroll: /v2#view=queue, /v2#view=requests, /v2#s=<session id>.
function fromHash() {
  const v = location.hash.match(/view=(tower|queue|requests)/)?.[1]
  const m = location.hash.match(/s=([^&]+)/)
  return { v, id: m ? decodeURIComponent(m[1]) : null }
}
window.addEventListener('hashchange', () => { const h = fromHash(); if (h.v && h.v !== ui.view) setView(h.v); if (h.id) openScroll(h.id) })
// The logo before the product's name, in the board's colours.
const brandMark = $('.brand .mark')
if (brandMark) paintBoardMark(brandMark)
async function boot() {
  const h = fromHash()
  if (h.v) ui.view = h.v
  await refresh()
  if (h.id) openScroll(h.id)
}
boot()
setInterval(refresh, 3000)
