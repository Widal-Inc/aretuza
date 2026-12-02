// The board: polls /api/board every 3 seconds and draws the lanes. Everything a session wrote is
// treated as text, never as markup.
const $ = (s) => document.querySelector(s)
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))
const NEEDS = new Set(['asks', 'yourturn'])

const ui = {
  board: null, selected: null, nudgeOpen: null, search: '', tab: 'timeline', detail: null,
  notify: localGet('notify') === '1', prev: new Map(), arrived: new Set(), order: [], sent: new Map(),
}
function localGet(k) { try { return localStorage.getItem(k) } catch { return null } }
function localSet(k, v) { try { localStorage.setItem(k, v) } catch {} }

function ago(ms) {
  if (!ms) return ''
  const m = Math.max(0, Math.round((Date.now() - ms) / 60e3))
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} h ${m % 60} min`
  return `${Math.floor(h / 24)} d ${h % 24} h`
}
const money = (s) => (s.costToday == null ? '' : `$${s.costToday < 10 ? s.costToday.toFixed(2) : Math.round(s.costToday)}`)
const unit = (s) => (s.billing === 'subscription' ? 'API value' : s.billing ? 'billed' : '')
const label = (s) => s.name || s.project || s.id.slice(0, 8)
const plain = (t) => String(t || '').replace(/```[\s\S]*?```/g, ' ').replace(/`([^`]*)`/g, '$1').replace(/\*\*([^*]*)\*\*/g, '$1').replace(/^\s*([-*]|\d+\.)\s+/gm, '').replace(/^#+\s*/gm, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim()
function lastWords(text, n = 240, asks = false) {
  const t = plain(text)
  if (!t) return ''
  if (asks) {
    const qs = t.match(/[^.!?]*\?/g) || []
    const q = qs.slice(-2).join(' ').trim()
    if (q) return q.length > n ? '…' + q.slice(-n) : q
  }
  return t.length > n ? t.slice(0, n).replace(/\s+\S*$/, '') + '…' : t
}
const shortPath = (f) => { const p = String(f || '').replace(/^\/Users\/[^/]+/, '~').split('/').filter((x) => !/^-Users-/.test(x)); return p.length > 2 ? { name: p.at(-1), dir: p.slice(-3, -1).join('/') } : { name: p.join('/'), dir: '' } }
const cleanTitle = (t) => String(t || '').replace(/^[^\p{L}\p{N}]+/u, '')
const toolName = (w) => String(w || '').replace(/^mcp__/, '').replace(/^claude_ai_/, '').replace(/__/g, ': ').replace(/[_-]/g, ' ')
function cacheLeft(s) {
  if (!s.cacheUntil) return ''
  const m = Math.round((s.cacheUntil - Date.now()) / 60e3)
  return m > 0 ? `cache ${m} min left` : 'cache gone'
}
const KIND = { command: 'Running', edit: 'Editing', read: 'Reading', search: 'Searching', subagent: 'Subagent', web: 'Web', tool: 'Tool' }

function matches(s) {
  if (!ui.search) return true
  const q = ui.search.toLowerCase()
  return [s.name, s.title, s.project, s.branch, s.ticket, s.lastText, s.lastPrompt, s.terminal?.title, ...(s.files || []).map((f) => f.file)].some((x) => String(x || '').toLowerCase().includes(q))
}

// ---- drawing
function metaLine(s) {
  const bits = []
  bits.push(`<span>${esc(s.project || '')}${s.branch ? ` · ${esc(s.branch)}` : ''}</span>`)
  if (s.filesCount) bits.push(`<span>${s.filesCount} ${s.filesCount === 1 ? 'file' : 'files'} changed${s.partial ? '+' : ''}</span>`)
  if (money(s)) bits.push(`<span><span class="cost">${money(s)}</span> <span class="unit">today, ${esc(unit(s))}</span></span>`)
  if (cacheLeft(s)) bits.push(`<span>${esc(cacheLeft(s))}</span>`)
  for (const p of s.prs || []) bits.push(`<a href="${esc(p.url)}" target="_blank" rel="noopener">PR ${esc(p.number)}</a>`)
  if (s.terminal) { const tt = s.terminal.title.replace(/^[^\p{L}\p{N}]+/u, ''); bits.push(`<span class="term" title="${esc(s.terminal.title)} (${esc(s.tty)})">in ${esc(s.terminal.app)}${tt && tt !== s.title ? `: ${esc(tt)}` : ''}</span>`) }
  else if (s.tty) bits.push(`<span class="warn">${esc(s.tty)}, no Terminal or iTerm2 tab found</span>`)
  return `<div class="meta">${bits.join('')}</div>`
}
function nudgeBox(s) {
  if (ui.nudgeOpen !== s.id) return ''
  const working = s.state === 'working'
  return `<form class="nudge" data-nudge="${esc(s.id)}">
    <input name="text" placeholder="Message to ${esc(label(s))}" aria-label="Message to ${esc(label(s))}" autocomplete="off">
    <button class="primary" type="submit">Send</button>
    <button type="button" class="chip" data-chip="Continue.">Continue</button>
    <button type="button" class="chip" data-chip="Where are you, and what is left? Answer in three lines.">Status?</button>
    <button type="button" class="chip" data-chip="Yes, go ahead.">Yes, go ahead</button>
    <p class="nudge-note">Typed into its ${esc(s.terminal?.app || 'terminal')} tab and sent with Return${working ? '. It works now, so the message waits in its queue.' : '.'}</p>
  </form>`
}
function strip(s) {
  const need = NEEDS.has(s.state)
  const said = s.lastText ? `<p class="said"><span class="who">${s.state === 'asks' ? 'asks' : 'said last'}</span>${esc(lastWords(s.lastText, 240, s.state === 'asks'))}</p>` : ''
  return `<article class="strip ${need ? 'need' : ''} ${ui.selected === s.id ? 'selected' : ''} ${ui.arrived.has(s.id) ? 'arrived' : ''}" data-id="${esc(s.id)}" data-agent="${esc(s.agent)}" tabindex="-1">
    <div class="strip-top"><span class="name">${esc(label(s))}</span><span class="title">${esc(s.title || '')}</span><span class="wait">waiting ${esc(ago(s.since))}</span></div>
    ${said}
    ${metaLine(s)}
    ${ui.sent.get(s.id) ? `<p class="sent">Sent “${esc(ui.sent.get(s.id).text)}” ${esc(ago(ui.sent.get(s.id).at))} ago</p>` : ''}
    <div class="actions">
      <button data-act="focus" ${s.terminal ? '' : 'disabled'}>Go to tab<span class="key">g</span></button>
      <button data-act="nudge" ${s.terminal && s.foreground ? '' : 'disabled'}>Write a message<span class="key">m</span></button>
      <button data-act="open" class="ghost">Details<span class="key">Enter</span></button>
    </div>
    ${nudgeBox(s)}
  </article>`
}
function row(s) {
  const st = s.lastStep
  const what = st ? (st.kind === 'tool' ? toolName(st.what) : String(st.what).replace(/^\/Users\/[^/]+/, '~')) : ''
  const now = s.task ? `<span class="kind">Task</span>${esc(s.task)}` : st ? `<span class="kind">${esc(KIND[st.kind] || 'Step')}</span>${esc(what)}` : ''
  return `<article class="strip row ${ui.selected === s.id ? 'selected' : ''}" data-id="${esc(s.id)}" data-agent="${esc(s.agent)}" tabindex="-1">
    <span class="who-col"><span class="name">${esc(label(s))}</span><span class="title">${esc(s.title || s.project || '')}</span></span>
    <span class="now">${now}</span>
    <span class="num hide-narrow">${s.filesCount ? `${s.filesCount} files` : ''}</span>
    <span class="num cost">${money(s)}</span>
    <span class="num hide-narrow">working ${esc(ago(s.since))}</span>
    ${ui.nudgeOpen === s.id ? `<div style="grid-column:1/-1">${nudgeBox(s)}</div>` : ''}
  </article>`
}
function line(s, word) {
  const acts = s.state === 'ended'
    ? `<button data-act="resume" ${s.resumable ? '' : 'disabled title="The folder it ran in is not there any more"'}>Resume in a new tab</button>`
    : `<button data-act="focus" ${s.terminal ? '' : 'disabled'}>Go to tab</button><button data-act="nudge" ${s.terminal && s.foreground ? '' : 'disabled'}>Write a message</button>`
  return `<article class="strip line ${ui.selected === s.id ? 'selected' : ''}" data-id="${esc(s.id)}" data-agent="${esc(s.agent)}" tabindex="-1">
    <span class="name">${esc(label(s))}</span><span class="title">${esc(s.title || s.branch || '')}</span>
    <span class="num hide-narrow">${esc(word)} ${esc(ago(s.since || s.lastAt))}</span><span class="num cost">${money(s)}</span>
    <span class="line-acts">${acts}</span>
    ${ui.nudgeOpen === s.id ? `<div style="grid-column:1/-1">${nudgeBox(s)}</div>` : ''}
  </article>`
}

function lanes() {
  const all = (ui.board?.sessions || []).filter(matches)
  const needs = all.filter((s) => NEEDS.has(s.state)).sort((a, b) => (a.state === 'asks') - (b.state === 'asks') || (a.since || 0) - (b.since || 0)).sort((a, b) => (b.state === 'asks') - (a.state === 'asks'))
  const working = all.filter((s) => s.state === 'working').sort((a, b) => (a.since || 0) - (b.since || 0))
  const parked = all.filter((s) => s.state === 'parked').sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0))
  const ended = all.filter((s) => s.state === 'ended').sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0))
  ui.order = [...needs, ...working, ...parked, ...ended].map((s) => s.id)
  const parkedOpen = localGet('fold-parked') === '1', endedOpen = localGet('fold-ended') === '1'
  if (!(ui.board?.sessions || []).length) return '<p class="lane-empty">No agent session runs on this Mac. Start Claude Code or Codex in a terminal and it appears here within a few seconds.</p>'
  return `
    <section class="lane"><div class="lane-head"><h2>Needs you</h2><span class="n">${needs.length}</span><span class="hint">longest wait first</span></div>
      ${needs.length ? needs.map(strip).join('') : `<p class="lane-empty">${ui.search ? 'No session that needs you matches the search.' : 'Nothing waits for you. Sessions that finish a turn or ask a question come here.'}</p>`}</section>
    <section class="lane"><div class="lane-head"><h2>Working</h2><span class="n">${working.length}</span></div>
      ${working.length ? working.map(row).join('') : '<p class="lane-empty">No session works right now.</p>'}</section>
    <details class="lane fold" data-fold="parked" ${parkedOpen ? 'open' : ''}><summary class="lane-head"><h2>Parked</h2><span class="n">${parked.length}</span><span class="hint">idle for more than 3 hours</span></summary>
      ${parked.map((s) => line(s, 'idle')).join('')}</details>
    ${ended.length ? `<details class="lane fold" data-fold="ended" ${endedOpen ? 'open' : ''}><summary class="lane-head"><h2>Ended today</h2><span class="n">${ended.length}</span></summary>
      ${ended.map((s) => line(s, 'ended')).join('')}</details>` : ''}`
}

function header() {
  const ss = ui.board?.sessions || []
  const n = (f) => ss.filter(f).length
  const needs = n((s) => NEEDS.has(s.state))
  const cost = ss.reduce((a, s) => a + (s.costToday || 0), 0)
  $('#counts').innerHTML = `<span class="needs"><b>${needs}</b> ${needs === 1 ? 'needs' : 'need'} you</span><span><b>${n((s) => s.state === 'working')}</b> working</span><span><b>${n((s) => s.state === 'parked')}</b> parked</span><span><b>$${Math.round(cost)}</b> today, API value</span>`
  const lim = Object.values(ui.board?.limits || {}).filter((l) => l?.five).sort((a, b) => (b.five.at || 0) - (a.five.at || 0))[0]
  $('#limit').textContent = lim ? `5-hour limit ${lim.five.pct}% · week ${lim.week?.pct ?? '?'}%` : ''
  document.title = needs ? `(${needs}) Sessions · Widal.Code` : 'Sessions · Widal.Code'
}

function detailPanel() {
  const s = (ui.board?.sessions || []).find((x) => x.id === ui.selected)
  const el = $('#detail')
  if (!s) { el.hidden = true; $('.desk').classList.remove('with-detail'); return }
  el.hidden = false
  $('.desk').classList.add('with-detail')
  const d = ui.detail?.id === s.id ? ui.detail : null
  const facts = [
    ['Agent', `${s.agent}${s.model ? `, ${s.model.replace('claude-', '')}` : ''}`],
    ['State', { asks: 'Asks you', yourturn: 'Your turn', working: 'Working', parked: 'Parked', ended: 'Ended' }[s.state] + (s.since ? `, ${ago(s.since)}` : '')],
    ['Folder', (s.cwd || '').replace(/^\/Users\/[^/]+/, '~')],
    ['Branch', [s.branch, s.ticket].filter(Boolean).join(' · ')],
    ['Terminal', s.terminal ? `${s.terminal.app}, ${cleanTitle(s.terminal.title)} (${s.tty})` : s.tty || 'none'],
    ['Cost today', money(s) ? `${money(s)} ${unit(s)}` : ''],
    ['Context', s.ctx ? `${Math.round(s.ctx / 1000)}k tokens` : ''],
    ['Tasks', s.tasksTotal ? `${s.tasksDone} of ${s.tasksTotal} done${s.task ? `; now: ${s.task}` : ''}` : ''],
  ].filter(([, v]) => v)
  let body = ''
  if (ui.tab === 'timeline') {
    const steps = (d?.steps || []).slice().reverse()
    body = steps.length ? steps.map((st) => { const isFile = st.kind === 'edit' || st.kind === 'read'; const sp = isFile ? shortPath(st.what) : null; const what = isFile ? `${esc(sp.name)}<span class="dir">${esc(sp.dir)}</span>` : esc(st.kind === 'tool' ? toolName(st.what) : st.what); return `<div class="step ${st.sub ? 'sub' : ''} ${esc(st.kind)}"><span class="t">${st.at ? new Date(st.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }) : ''}</span><span class="k">${esc(KIND[st.kind] || st.kind)}${st.sub ? ' (sub)' : ''}</span><span class="w" title="${esc(st.detail || st.what || '')}">${what}</span></div>` }).join('') : '<p class="partial">No steps in the part of the log read so far.</p>'
  } else if (ui.tab === 'files') {
    const files = d?.files || s.files || []
    body = files.length ? files.map((f) => { const sp = shortPath(f.file); return `<div class="file" title="${esc(f.file)}"><span class="p">${esc(sp.name)}<span class="dir">${esc(sp.dir)}</span></span><span class="c">${f.edits} ${f.edits === 1 ? 'edit' : 'edits'}, ${esc(ago(f.last))} ago</span></div>` }).join('') : '<p class="partial">No file changed in the part of the log read so far.</p>'
  } else {
    body = `<p class="msg-label">You asked last</p><div class="msg">${esc(d?.lastPrompt || s.lastPrompt || '')}</div><p class="msg-label">It said last</p><div class="msg">${esc(d?.lastText || s.lastText || '')}</div>`
  }
  el.innerHTML = `
    <button data-act="close" class="ghost close" aria-label="Close details" title="Close (Esc)">×</button>
    <h3>${esc(label(s))}</h3><p class="sub">${esc(s.title || '')}</p>
    <div class="row-actions">
      ${s.state === 'ended'
        ? `<button data-act="resume" data-id="${esc(s.id)}" ${s.resumable ? '' : 'disabled'}>Resume in a new tab</button>`
        : `<button data-act="focus" data-id="${esc(s.id)}" ${s.terminal ? '' : 'disabled'}>Go to tab</button>
      <button data-act="nudge" data-id="${esc(s.id)}" ${s.terminal && s.foreground ? '' : 'disabled'}>Write a message</button>`}
      <button data-act="copy" data-id="${esc(s.id)}" class="ghost" title="${esc(s.resume || '')}">Copy resume</button>
    </div>
    ${ui.sent.get(s.id) ? `<p class="sent">Sent “${esc(ui.sent.get(s.id).text)}” ${esc(ago(ui.sent.get(s.id).at))} ago</p>` : ''}
    <dl class="facts">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
    <div class="tabs" role="tablist">${[['timeline', 'Steps'], ['files', 'Files'], ['messages', 'Messages']].map(([k, v]) => `<button role="tab" data-tab="${k}" aria-selected="${ui.tab === k}">${v}</button>`).join('')}</div>
    ${d?.partial || s.partial ? '<p class="partial">Long log: only its newest part is read, so older steps and files are not shown.</p>' : ''}
    ${body}`
}

function draw() {
  const active = document.activeElement
  const typing = active && active.closest && active.closest('form.nudge')
  // Never redraw the lanes under a message being typed; the header and the details still update.
  if (typing) { header(); detailPanel(); return }
  $('#lanes').innerHTML = lanes()
  header()
  detailPanel()
  if (ui.nudgeOpen) document.querySelector(`form[data-nudge="${CSS.escape(ui.nudgeOpen)}"] input`)?.focus()
}

// ---- data
async function refresh() {
  try {
    const r = await fetch('/api/board')
    const b = await r.json()
    for (const s of b.sessions) {
      const before = ui.prev.get(s.id)
      if (before && !NEEDS.has(before) && NEEDS.has(s.state)) {
        ui.arrived.add(s.id)
        setTimeout(() => ui.arrived.delete(s.id), 1500)
        if (ui.notify && 'Notification' in window && Notification.permission === 'granted') {
          new Notification(`${label(s)} ${s.state === 'asks' ? 'asks you' : 'finished a turn'}`, { body: lastWords(s.lastText, 140), tag: s.id })
        }
      }
      ui.prev.set(s.id, s.state)
    }
    ui.board = b
    if (ui.selected) loadDetail()
    draw()
  } catch { /* the server restarts; try again on the next tick */ }
}
async function loadDetail() {
  const id = ui.selected
  try {
    const d = await (await fetch(`/api/session/${encodeURIComponent(id)}`)).json()
    if (ui.selected === id) { ui.detail = d; detailPanel() }
  } catch {}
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
  toast.t = setTimeout(() => (t.hidden = true), 3200)
}

// ---- actions
const byId = (id) => (ui.board?.sessions || []).find((s) => s.id === id)
async function resumeSession(id) {
  const s = byId(id)
  try { const r = await post('/api/resume', { id }); toast(`Resumed ${label(s)} in a new ${r.app} tab`) } catch (e) { toast(e.message, true) }
}
async function focusTab(id) {
  const s = byId(id)
  if (s?.state === 'ended') return resumeSession(id)
  if (!s?.pid) return
  try { const r = await post('/api/focus', { pid: s.pid }); toast(`Opened in ${r.app}: ${label(s)}`) } catch (e) { toast(e.message, true) }
}
function select(id, open = false) {
  ui.selected = id
  if (open) { ui.tab = ui.tab || 'timeline'; loadDetail() }
  draw()
  document.querySelector(`[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'nearest' })
}
async function sendNudge(id, text) {
  const s = byId(id)
  try { const r = await post('/api/nudge', { pid: s.pid, text }); ui.sent.set(id, { text: r.sent, at: Date.now() }); ui.nudgeOpen = null; toast(`Sent to ${label(s)} in ${r.app}`); draw() } catch (e) { toast(e.message, true) }
}

document.addEventListener('click', (e) => {
  const chip = e.target.closest('[data-chip]')
  if (chip) { const f = chip.closest('form'); sendNudge(f.dataset.nudge, chip.dataset.chip); return }
  const tab = e.target.closest('[data-tab]')
  if (tab) { ui.tab = tab.dataset.tab; detailPanel(); return }
  const act = e.target.closest('[data-act]')
  const card = e.target.closest('[data-id]')
  const id = act?.dataset.id || card?.dataset.id
  if (act) {
    e.stopPropagation()
    const a = act.dataset.act
    if (a === 'focus') focusTab(id)
    if (a === 'resume') resumeSession(id)
    if (a === 'nudge') { ui.selected = id; ui.nudgeOpen = ui.nudgeOpen === id ? null : id; draw() }
    if (a === 'open') select(id, true)
    if (a === 'close') { ui.selected = null; draw() }
    if (a === 'copy') { navigator.clipboard?.writeText(byId(id)?.resume || ''); toast('Resume command copied') }
    return
  }
  if (card && !e.target.closest('form, a, summary')) select(card.dataset.id, true)
})
document.addEventListener('submit', (e) => {
  const f = e.target
  if (f.matches('form.nudge')) { e.preventDefault(); const t = f.elements.text.value; if (t.trim()) sendNudge(f.dataset.nudge, t) }
})
document.addEventListener('toggle', (e) => { const d = e.target; if (d.dataset?.fold) localSet(`fold-${d.dataset.fold}`, d.open ? '1' : '0') }, true)

$('#search').addEventListener('input', (e) => { ui.search = e.target.value; draw() })
$('#notify').setAttribute('aria-pressed', String(ui.notify))
$('#notify').addEventListener('click', async () => {
  if (!ui.notify && 'Notification' in window && Notification.permission !== 'granted') await Notification.requestPermission()
  ui.notify = !ui.notify
  localSet('notify', ui.notify ? '1' : '0')
  $('#notify').setAttribute('aria-pressed', String(ui.notify))
  toast(ui.notify ? 'You get a desktop notice when a session needs you' : 'Desktop notices off')
})

$('#ask').addEventListener('submit', async (e) => {
  e.preventDefault()
  const q = $('#ask-input').value.trim()
  if (!q) return
  const out = $('#ask-answer')
  out.hidden = false
  out.textContent = 'Asking…'
  try { const r = await post('/api/ask', { question: q }); out.innerHTML = esc(r.answer).replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '$1') + `<span class="ask-cost">Answered for $${(r.cost ?? 0).toFixed(3)}</span>` } catch (err) { out.textContent = `No answer: ${err.message}` }
})

document.addEventListener('keydown', (e) => {
  const inField = e.target.closest('input, textarea, dialog')
  if (e.key === 'Escape') {
    if (ui.nudgeOpen) { ui.nudgeOpen = null; draw(); return }
    if (inField) { e.target.blur(); return }
    ui.selected = null; draw(); return
  }
  if (inField) return
  const i = ui.order.indexOf(ui.selected)
  if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); select(ui.order[Math.min(ui.order.length - 1, i + 1)] ?? ui.order[0], !!ui.selected) }
  else if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); select(ui.order[Math.max(0, i - 1)] ?? ui.order[0], !!ui.selected) }
  else if (e.key === 'n') {
    const needs = ui.order.filter((id) => NEEDS.has(byId(id)?.state))
    if (needs.length) select(needs[(needs.indexOf(ui.selected) + 1) % needs.length], true)
    else toast('Nothing waits for you')
  }
  else if (e.key === 'Enter' && ui.selected) select(ui.selected, true)
  else if (e.key === 'g' && ui.selected) focusTab(ui.selected)
  else if (e.key === 'm' && ui.selected) { e.preventDefault(); ui.nudgeOpen = ui.selected; draw() }
  else if (e.key === '/') { e.preventDefault(); $('#search').focus() }
  else if (e.key === 'a') { e.preventDefault(); $('#ask-input').focus() }
  else if (e.key === '?') $('#help').showModal()
})

const fromHash = () => { const m = location.hash.match(/s=([^&]+)/); const t = location.hash.match(/tab=(\w+)/); if (t) ui.tab = t[1]; const id = m ? decodeURIComponent(m[1]) : null; if (id && /(^|&)m=1/.test(location.hash.slice(1))) ui.nudgeOpen = id; return id }
ui.selected = fromHash()
window.addEventListener('hashchange', () => { const id = fromHash(); if (id) select(id, true) })
let firstDraw = true
const _refresh = refresh
async function boot() {
  await _refresh()
  if (firstDraw && !ui.selected && window.innerWidth >= 1280) {
    const first = ui.order.find((id) => NEEDS.has(byId(id)?.state)) || ui.order[0]
    if (first) select(first, true)
  }
  if (ui.selected) loadDetail()
  firstDraw = false
}
boot()
setInterval(refresh, 3000)
