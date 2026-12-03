// The Library's own page (/library, library.html). The Library itself is drawn by library.js; this script
// wires the top bar, which is the same as the tower's: the logo, the two views Tower and Library, Summon an
// agent (a link to the tower, which opens the Summon dialog), the counts of what waits for the person, the limit,
// and Settings (Summaries, Notifications, Motion, All settings, Board v2). It reads the board every 5 seconds for
// the counts, for Go to tab on a practice card, and for the browser's own notice when a session starts to need
// the person while they read (on when "Also in this browser" is on in Settings; the macOS notices come from the
// board's server).
import { paintBoardMark } from './logo.js'
import { counts, floorsOf, label, limitLine, needsYou, openItems } from './decisions.js'
import { headerCounts } from './words.js'
import { initLibraryPage, redrawLibrary } from './library.js'

const $ = (s) => document.querySelector(s)
function localGet(k) { try { return localStorage.getItem(k) } catch { return null } }
function localSet(k, v) { try { localStorage.setItem(k, v) } catch {} }
const MOTIONS = ['needs', 'all', 'off']
const page = { board: null, prev: new Map(), notify: localGet('notify') === '1', motion: MOTIONS.includes(localGet('motion')) ? localGet('motion') : 'needs' }
const byId = (id) => (page.board?.sessions || []).find((s) => s.id === id)
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })

function toast(text, bad = false) {
  const t = $('#toast')
  if (!t) return
  t.textContent = text
  t.className = `toast${bad ? ' bad' : ''}`
  t.hidden = false
  clearTimeout(toast.t)
  toast.t = setTimeout(() => (t.hidden = true), 3600)
}
async function post(path, data) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'The sessions board did not answer.')
  return j
}

// ---- the top bar
function header() {
  const ss = page.board?.sessions || []
  const { decisions, needYou } = counts(ss)
  const f = floorsOf(ss)
  $('#counts').innerHTML = headerCounts({ decisions, needYou, working: f.working.length, idle: f.parked.length }).map((c) => `<span${c.needs ? ' class="needs"' : ''}><b>${c.n}</b> ${c.word}</span>`).join('')
  const lim = Object.values(page.board?.limits || {}).filter((l) => l?.five).sort((a, b) => (b.five.at || 0) - (a.five.at || 0))[0]
  let readings = []
  try { readings = JSON.parse(localGet('limit-readings') || '[]') } catch {}
  const line = limitLine(lim, readings, { clock })
  $('#limit').textContent = line.text
  $('#limit').title = line.text
  $('#limit').classList.toggle('warn', line.warn)
  // Notifications in the Settings menu: the board's own macOS notices, kept by the board's server.
  const nt = page.board?.notify
  if (nt) { const b = $('#notify'); b.setAttribute('aria-pressed', String(!!nt.on)); b.querySelector('b').textContent = nt.on ? 'On' : 'Off' }
  const sm = page.board?.summaries
  if (sm) { const b = $('#summaries'); b.setAttribute('aria-pressed', String(sm.on)); b.querySelector('b').textContent = sm.on ? `On${sm.costToday ? `, $${sm.costToday.toFixed(2)} today` : ''}` : 'Off' }
  // The tab shows how many sessions need the person, as the tower's tab does.
  const t = document.title.replace(/^\(\d+\) /, '')
  document.title = needYou ? `(${needYou}) ${t}` : t
}
async function refresh() {
  try {
    const b = await (await fetch('/api/board')).json()
    for (const s of b.sessions || []) {
      const now = needsYou(s)
      if (page.prev.get(s.id) === false && now && page.notify && 'Notification' in window && Notification.permission === 'granted') {
        const open = openItems(s)
        new Notification(`${label(s)} ${s.state === 'asks' ? 'asks you' : s.state === 'yourturn' ? 'finished a turn' : 'waits for you'}`, { body: (open[0]?.text || s.lastText || '').slice(0, 180), tag: s.id })
      }
      page.prev.set(s.id, now)
    }
    // The Library says whether summaries are on, and offers Open the session for a field note of a session on
    // the board: it is drawn again when either changes.
    const seen = `${!!b.summaries?.on}|${(b.sessions || []).map((s) => s.id).join(',')}`
    page.board = b
    header()
    if (seen !== page.seen) { page.seen = seen; redrawLibrary() }
  } catch { /* the server restarts; try again on the next tick */ }
}

async function focusTab(id) {
  const s = byId(id)
  if (!s?.pid || s.state === 'ended') return toast('That session has no open tab. Open it on the tower to resume it.', true)
  try { const r = await post('/api/focus', { pid: s.pid }); toast(`Opened in ${r.app}: ${label(s)}`) } catch (e) { toast(e.message, true) }
}

const mark = $('.brand .mark')
if (mark) paintBoardMark(mark)
document.body.dataset.motion = page.motion
$('#motion').value = page.motion
$('#motion').addEventListener('change', (e) => { page.motion = MOTIONS.includes(e.target.value) ? e.target.value : 'needs'; localSet('motion', page.motion); document.body.dataset.motion = page.motion })
$('#summaries').addEventListener('click', async () => {
  const on = !(page.board?.summaries?.on)
  try { await post('/api/summaries', { on }); toast(on ? 'Summaries on: each session gets three lines from Claude Haiku, at most 60 an hour' : 'Summaries off'); refresh() } catch (e) { toast(e.message, true) }
})
// Notifications: the same switch as on the tower, for the board's macOS notices. The browser's own notices
// (page.notify) are switched on the Settings page.
$('#notify').addEventListener('click', async () => {
  const on = !(page.board?.notify?.on)
  try { await post('/api/notify', { on }); toast(on ? 'Notifications on: macOS tells you when a session needs you. Which kinds, and a test, are in All settings' : 'Notifications off'); refresh() } catch (e) { toast(e.message, true) }
})
window.addEventListener('storage', (e) => { if (e.key === 'notify') page.notify = e.newValue === '1' })
// A menu closes on a click outside it, and with Esc.
document.addEventListener('click', (e) => { for (const m of document.querySelectorAll('details.settings[open]')) if (!m.contains(e.target)) m.open = false })
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const menu = document.querySelector('details.settings[open]')
    if (menu) { e.preventDefault(); menu.open = false; menu.querySelector('summary')?.focus() }
    return
  }
  if (e.target.closest('input, textarea, select') || e.metaKey || e.ctrlKey || e.altKey) return
  if (e.key === 't') { e.preventDefault(); location.href = '/' }
  else if (e.key === 'a') { e.preventDefault(); $('#lib-ask-input')?.focus() }
})

initLibraryPage({
  toast,
  focusTab,
  hasSession: (id) => !!byId(id),
  summariesOn: () => !!page.board?.summaries?.on,
})
refresh()
setInterval(() => { if (document.visibilityState !== 'hidden' || page.notify) refresh() }, 5000)
