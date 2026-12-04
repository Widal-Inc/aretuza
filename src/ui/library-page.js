// The Library's own page (/library, library.html). The Library itself is drawn by library.js; this script
// wires the top bar, which is the same as the tower's: the logo, the views Tower, Library and Pull requests (with
// how many need the person), Summon an agent (a link to the tower, which opens the Summon dialog), the counts of
// what waits for the person, the limit, and Settings (Summaries, Browser notices, Look, Motion, All settings).
// It reads the board every 5 seconds for the counts, for Go to tab on a practice card, and for the browser's own
// notice when a session starts to need the person while they read (notices.js; a click opens the session on the
// tower). The notices that also come while the board is closed are the menu bar app's.
import { paintBoardMark } from './logo.js'
import { markPrCount } from './dom.js'
import { browserNoticesOn, sessionNotice, setBrowserNotices } from './notices.js'
import { counts, floorsOf, label, limitLine, needsYou, openItems } from './decisions.js'
import { headerCounts } from './words.js'
import { initLibraryPage, redrawLibrary } from './library.js'
import { chooseLook, cleanMotion, motionOptions, pageLook, showLook, watchLook } from './look.js'

const $ = (s) => document.querySelector(s)
function localGet(k) { try { return localStorage.getItem(k) } catch { return null } }
function localSet(k, v) { try { localStorage.setItem(k, v) } catch {} }
const page = { board: null, prev: new Map(), motion: cleanMotion(localGet('motion')) }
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
  markPrCount(page.board?.prs?.counts?.needs)
  markNotices()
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
      if (page.prev.get(s.id) === false && now) {
        const open = openItems(s)
        sessionNotice(s.id, { title: `${label(s)} ${s.state === 'asks' ? 'asks you' : s.state === 'yourturn' ? 'finished a turn' : 'waits for you'}`, body: open[0]?.text || s.lastText || '' })
      }
      page.prev.set(s.id, now)
    }
    // The Library says whether summaries are on, and offers Open the session for a field note of a session on
    // the board: it is drawn again when either changes.
    const seen = `${!!b.summaries?.on}|${(b.sessions || []).map((s) => s.id).join(',')}`
    page.board = b
    // A look chosen on another page or in another browser shows here at the next read.
    if (b.look && !page.choosingLook && showLook(b.look)) relook()
    header()
    if (seen !== page.seen) { page.seen = seen; redrawLibrary() }
  } catch { /* the server restarts; try again on the next tick */ }
}

async function focusTab(id) {
  const s = byId(id)
  if (!s?.pid || s.state === 'ended') return toast('That session has no open tab. Open it on the tower to resume it.', true)
  try { const r = await post('/api/focus', { pid: s.pid }); toast(`Opened in ${r.app}: ${label(s)}${r.note ? `. ${r.note}` : ''}`) } catch (e) { toast(e.message, true) }
}

const mark = $('.brand .mark')
if (mark) paintBoardMark(mark)
document.body.dataset.motion = page.motion
$('#motion').innerHTML = motionOptions(page.motion)
$('#motion').value = page.motion
$('#motion').addEventListener('change', (e) => { page.motion = cleanMotion(e.target.value); localSet('motion', page.motion); document.body.dataset.motion = page.motion })
// The look, one of those in look.js (the Quiet pixel tower by default), kept by the board's server for every browser. The Library is drawn again.
function relook() { $('#look').value = pageLook(); redrawLibrary() }
$('#look').value = pageLook()
$('#look').addEventListener('change', async (e) => {
  page.choosingLook = true
  try { await chooseLook(e.target.value); relook() } catch (err) { toast(err.message, true); $('#look').value = pageLook() } finally { page.choosingLook = false }
})
watchLook(relook)
$('#summaries').addEventListener('click', async () => {
  const on = !(page.board?.summaries?.on)
  try { await post('/api/summaries', { on }); toast(on ? 'Summaries on: each session gets three lines from Claude Haiku, at most 60 an hour' : 'Summaries off'); refresh() } catch (e) { toast(e.message, true) }
})
// Browser notices: the same switch as on the tower, kept in this browser (notices.js).
function markNotices() {
  const on = browserNoticesOn()
  $('#notify').setAttribute('aria-pressed', String(on))
  $('#notify b').textContent = on ? 'On' : 'Off'
}
markNotices()
$('#notify').addEventListener('click', async () => {
  const r = await setBrowserNotices(!browserNoticesOn())
  markNotices()
  if (r.error) return toast(r.error, true)
  toast(r.on ? 'Browser notices on: this browser tells you when a session needs you, while the board is open. With the board closed, the menu bar app does (All settings)' : 'Browser notices off')
})
window.addEventListener('storage', (e) => { if (e.key === 'notify') markNotices() })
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
  else if (e.key === 'p') { e.preventDefault(); location.href = '/prs' }
  else if (e.key === 'a') { e.preventDefault(); $('#lib-ask-input')?.focus() }
})

initLibraryPage({
  toast,
  focusTab,
  hasSession: (id) => !!byId(id),
  summariesOn: () => !!page.board?.summaries?.on,
})
refresh()
setInterval(() => { if (document.visibilityState !== 'hidden' || browserNoticesOn()) refresh() }, 5000)
