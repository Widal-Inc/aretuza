// The /prs page: every pull request the board reads, grouped by your job, with a filter by repository and a search.
// It reads /api/prs every 10 seconds; the board's server reads GitHub in the background, so the page never waits
// for GitHub. The buttons are the same as on the tower's floor (prs-actions.js).
import { paintBoardMark } from './logo.js'
import { esc, keep } from './dom.js'
import { countsLine, prsList, reposOf, settingsBlock, statusWords } from './prs-view.js'
import { notifyPrEvents, post, prAction } from './prs-actions.js'
import { initSummon, openSummon } from './summon.js'
import { confirmOpen } from './confirm.js'

const $ = (s) => document.querySelector(s)
function localGet(k) { try { return localStorage.getItem(k) } catch { return null } }
function localSet(k, v) { try { localStorage.setItem(k, v) } catch {} }
const S = { view: null, repo: localGet('prs-repo') || '', q: '', listHtml: null, settingsHtml: null, jumped: false, picks: new Map() }

function toast(text, bad = false) {
  const t = $('#toast')
  const host = document.querySelector('dialog[open]') || document.body
  if (t.parentElement !== host) host.append(t)
  t.textContent = text
  t.className = `toast${bad ? ' bad' : ''}`
  t.hidden = false
  clearTimeout(toast.t)
  toast.t = setTimeout(() => (t.hidden = true), 4000)
}

function draw() {
  const v = S.view
  $('#pr-status').textContent = statusWords(v)
  $('#pr-counts').innerHTML = countsLine(v) ? `<span class="needs">${esc(countsLine(v))}</span>` : ''
  document.title = v?.counts?.needs ? `(${v.counts.needs}) Pull requests · Aretuza.Code` : 'Pull requests · Aretuza.Code'
  // The repositories in the list; one picked before stays picked while it has pull requests.
  const repos = reposOf(v?.prs)
  if (S.repo && !repos.some((r) => r.repo === S.repo) && v?.state === 'ok') S.repo = ''
  const sel = $('#pr-repo')
  const opts = `<option value="">All repositories</option>${repos.map((r) => `<option value="${esc(r.repo)}" ${r.repo === S.repo ? 'selected' : ''}>${esc(r.repo)} (${r.n})</option>`).join('')}`
  if (sel._html !== opts) { sel.innerHTML = opts; sel._html = opts }
  sel.value = S.repo
  // The list is written again only when it changed, and keeps open menus, the focus, and the picks in its selects.
  const html = prsList(v, { repo: S.repo, q: S.q })
  const list = $('#pr-list')
  if (html !== S.listHtml && !confirmOpen()) {
    S.listHtml = html
    keep(list, () => { list.innerHTML = html })
    for (const [k, val] of S.picks) { const el = list.querySelector(`[${k}]`); if (el) el.value = val }
  }
  const set = settingsBlock(v?.settings || {})
  if (set !== S.settingsHtml && !document.activeElement?.closest?.('#pr-settings')) { S.settingsHtml = set; $('#pr-settings-host').innerHTML = set }
  // A link to one pull request (#pr-...) scrolls to it once, the first time it is on the page.
  if (!S.jumped && location.hash.startsWith('#pr-')) {
    const row = document.getElementById(decodeURIComponent(location.hash.slice(1)))
    if (row) { S.jumped = true; row.scrollIntoView({ block: 'center' }); row.classList.add('flash'); setTimeout(() => row.classList.remove('flash'), 2000) }
  }
}

async function load() {
  try {
    const r = await fetch('/api/prs')
    const j = await r.json()
    if (!r.ok) throw new Error(j.error || 'failed')
    S.view = j
    draw()
    notifyPrEvents(j.events, { enabled: localGet('notify') === '1' })
  } catch { /* the server restarts; the next tick tries again */ }
}

const ctx = {
  find: (key) => (S.view?.prs || []).find((p) => p.key === key),
  sessions: () => S.view?.sessions || [],
  toast,
  refresh: () => { load(); setTimeout(load, 4000) },
  summon: (o) => openSummon(o),
}

document.addEventListener('click', (e) => {
  for (const m of document.querySelectorAll('details.more[open]')) if (!m.contains(e.target) || e.target.closest('.more-menu button')) m.open = false
  const a = e.target.closest('[data-pr-act]')
  if (a) { e.preventDefault(); prAction(a, ctx); return }
  if (e.target.closest('[data-pr-clear]')) { S.repo = ''; S.q = ''; $('#pr-q').value = ''; localSet('prs-repo', ''); draw() }
})
document.addEventListener('change', async (e) => {
  const t = e.target
  if (t.matches('[data-pr-method], [data-pr-reviewer]')) { const k = t.matches('[data-pr-method]') ? `data-pr-method="${t.dataset.prMethod}"` : `data-pr-reviewer="${t.dataset.prReviewer}"`; S.picks.set(k, t.value); return }
  if (t.matches('#pr-repo')) { S.repo = t.value; localSet('prs-repo', S.repo); draw(); return }
  if (t.matches('[data-pr-setting]')) {
    const k = t.dataset.prSetting
    const body = k === 'staleDays' ? { staleDays: Number(t.value) } : { autoTell: { [k]: t.checked } }
    try {
      const r = await post('/api/prs/settings', body)
      if (S.view) S.view.settings = r.settings
      toast(k === 'staleDays' ? `Stale after ${r.settings.staleDays} days with no activity` : t.checked ? 'On. The board tells the session once for each new one, only while it waits for you.' : 'Off')
      S.settingsHtml = null
      draw()
    } catch (err) { toast(err.message, true); t.checked = !t.checked }
  }
})
$('#pr-q').addEventListener('input', (e) => { S.q = e.target.value; draw() })
$('#pr-filters').addEventListener('submit', (e) => e.preventDefault())
$('#pr-refresh').addEventListener('click', async () => {
  try { await post('/api/prs/refresh', {}); toast('Reading GitHub again. The list updates in a few seconds.'); setTimeout(load, 3000); setTimeout(load, 10000) } catch (e) { toast(e.message, true) }
})
document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, textarea, select, dialog')) { if (e.key === 'Escape' && e.target.matches('#pr-q')) e.target.blur(); return }
  if (e.key === '/') { e.preventDefault(); $('#pr-q').focus() }
  else if (e.key === 't') location.href = '/'
})
window.addEventListener('hashchange', () => { S.jumped = false; draw() })

const mark = $('.brand .mark')
if (mark) paintBoardMark(mark)
initSummon({ sessions: () => S.view?.sessions || [], toast, refresh: () => load() })
load()
setInterval(load, 10000)
