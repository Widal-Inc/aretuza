// The Library of the sessions board, in its own dialog:
//   - Lessons: how to build software with AI coding agents, from the basics to running many at once, in
//     three tracks. Our own short text on the topics and order of Mihail Eric's Stanford course CS146S, The
//     Modern Software Developer (src/library/curriculum.json). "Mark as learned" is kept in this browser.
//   - Field notes: the lessons that the summaries draw from what the sessions on this Mac did.
//   - Your shelf: the person's own notes in the tool's folder, and their notes on talks under a Talks
//     heading, private to this Mac. The page only shows them.
// A room at the top of the tower opens it, and so do the Library button and the key l.
import { esc, keep, mdToHtml } from './dom.js'

const COURSE = { course: 'CS146S: The Modern Software Developer', school: 'Stanford University', instructor: 'Mihail Eric', edition: 'Fall 2026', url: 'https://themodernsoftware.dev' }
const KINDS = { workshop: 'Workshops', resource: 'Resources', newsletter: 'Newsletters', method: 'Methods', prompt: 'Prompts', lesson: 'Lessons', talk: 'Talks' }
// shelf: the id of the item that is open; from: 'shelf' for a note, 'talks' for a talk.
const S = { data: null, failed: null, view: 'lessons', lesson: null, shelf: null, from: 'shelf', doc: null, html: null, listScroll: 0, painter: null, hooks: {}, opener: null }

function localGet(k) { try { return localStorage.getItem(k) } catch { return null } }
function localSet(k, v) { try { localStorage.setItem(k, v) } catch {} }
const dialog = () => document.getElementById('library')
function since(ms) {
  if (!ms) return ''
  const m = Math.max(0, Math.round((Date.now() - ms) / 60e3))
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min ago`
  const h = Math.floor(m / 60)
  return h < 24 ? `${h} h ago` : `${Math.floor(h / 24)} d ago`
}
const host = (url) => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return '' } }
const safeUrl = (url) => (/^https:\/\//.test(String(url || '')) ? String(url) : null)
/** The notes and the talks on the shelf, the two parts of "Your shelf". */
export function shelfParts(shelf) {
  return { notes: Array.isArray(shelf?.items) ? shelf.items : [], talks: Array.isArray(shelf?.talks?.items) ? shelf.talks.items : [] }
}
const shelfCount = () => { const p = shelfParts(S.data?.shelf); return p.notes.length + p.talks.length }
// The Library never links a video (Nils, 3 Dec 2026): in a note or a talk, a link to a video site shows as its text.
const VIDEO_LINK = /<a href="https?:\/\/(?:[\w-]+\.)*(?:youtube\.com|youtube-nocookie\.com|youtu\.be|vimeo\.com)[/"?#][^"]*"[^>]*>([\s\S]*?)<\/a>/gi
/** HTML without any link to a video site; the text of such a link stays. */
export function noVideoLinks(html) { return String(html ?? '').replace(VIDEO_LINK, '$1') }

// ---- progress, kept in this browser only
/** The ids of the lessons marked as learned in this browser. */
export function learned() {
  try { const a = JSON.parse(localGet('library-learned') || '[]'); return new Set(Array.isArray(a) ? a.filter((x) => typeof x === 'string') : []) } catch { return new Set() }
}
function setLearned(id, on) {
  const done = learned()
  if (on) done.add(id)
  else done.delete(id)
  localSet('library-learned', JSON.stringify([...done]))
}
/** Every lesson in order, with its track and its place in the track. */
export function lessonsOf(curriculum) {
  return (curriculum?.tracks || []).flatMap((t) => (t.lessons || []).map((l, i) => ({ ...l, track: t, n: i + 1, of: t.lessons.length })))
}
/** The titles of the lessons that a lesson waits for and that are not learned yet; [] when it is open. */
export function lockedBy(lesson, done, all) {
  return (lesson.unlockAfter || []).filter((id) => !done.has(id)).map((id) => all.find((l) => l.id === id)?.title || id)
}
/** The lesson to take next: the first one that is open and not learned, else the first one not learned. */
export function nextLesson(all, done) {
  return all.find((l) => !done.has(l.id) && !lockedBy(l, done, all).length) || all.find((l) => !done.has(l.id)) || null
}
const words = (list) => list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`

// ---- data
/** Reads the Library from the board's server; the tower's room shows its numbers once it is there. */
export async function loadLibrary() {
  try {
    const r = await fetch('/api/library')
    if (!r.ok) throw new Error((await r.json()).error || 'failed')
    S.data = await r.json()
    S.failed = null
  } catch (e) { S.failed = e.message }
  S.hooks.changed?.()
  render()
}

// ---- the room at the top of the tower
/** The Library's floor at the top of the tower. */
export function libraryFloor() {
  const all = lessonsOf(S.data?.curriculum)
  const done = learned()
  const n = all.filter((l) => done.has(l.id)).length
  const next = nextLesson(all, done)
  const notes = S.data?.fieldNotes?.length || 0
  const shelf = shelfCount()
  const pct = all.length ? Math.round((n / all.length) * 100) : 0
  const meta = all.length ? [`${n} of ${all.length} learned`, `${notes} field ${notes === 1 ? 'note' : 'notes'}`, shelf ? `${shelf} on your shelf` : ''].filter(Boolean).join(' · ') : 'Lessons, field notes and your shelf'
  const art = S.painter ? '<canvas class="lib-art" data-library width="96" height="36" aria-hidden="true"></canvas>' : '<span class="lib-shelves" aria-hidden="true"><i></i><i></i><i></i></span>'
  return `<section class="floor f-library">
    <h2 class="sign">Library${all.length ? ` <b>${n} of ${all.length}</b>` : ''}</h2>
    <button type="button" class="lib-room" data-library-open aria-label="${esc(`Open the Library. ${meta}.${next ? ` Next lesson: ${next.title}.` : ''}`)}">
      ${art}
      <span class="lib-plate">
        <b class="lib-plate-title">Learn to work with coding agents</b>
        <span class="lib-plate-what">${next ? `Next: ${esc(next.title)}` : all.length ? 'Every lesson learned' : 'From the basics to many agents at once'}</span>
        ${all.length ? `<span class="lib-bar" aria-hidden="true"><i style="width:${pct}%"></i></span>` : ''}
        <span class="lib-plate-meta">${esc(meta)}</span>
      </span>
    </button>
  </section>`
}
/** Paints the Library's room with the tower's drawing of it, when tower.js has one. */
export function paintLibraryRooms(root, options = {}) {
  if (!S.painter) return
  for (const canvas of root.querySelectorAll('canvas[data-library]')) {
    try {
      S.painter(canvas, { ...options, learned: learned().size, total: lessonsOf(S.data?.curriculum).length })
      canvas.style.setProperty('--w', String(canvas.width))
      canvas.style.setProperty('--h', String(canvas.height))
    } catch {
      S.painter = null
      S.hooks.changed?.()
      return
    }
  }
}

// ---- the dialog
function credit() {
  const c = { ...COURSE, ...(S.data?.curriculum?.source || {}) }
  const url = safeUrl(c.url) || COURSE.url
  return `Built on <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(c.course)}</a>, ${esc(c.instructor)}'s course at ${esc(c.school)} (${esc(c.edition)}), with thanks to him. The lessons follow its topics and order in our own short words; they are not course material. His lectures and readings are on <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">the course site</a>.`
}
function head() {
  const all = lessonsOf(S.data?.curriculum)
  const done = learned()
  const n = all.filter((l) => done.has(l.id)).length
  const tab = (key, text, count, extra = '') => `<button type="button" role="tab" id="lib-tab-${key}" data-lib-view="${key}" aria-controls="lib-body" aria-selected="${S.view === key}" tabindex="${S.view === key ? 0 : -1}">${text}${count == null ? '' : ` <b>${count}</b>`}${extra}</button>`
  return `<header class="lib-head">
    <div class="lib-top">
      <div><h2 id="library-title" tabindex="-1">Library</h2><p class="lib-tag">Learn to build software with AI coding agents, from the basics to running many at once.</p></div>
      <button type="button" class="lib-close" data-lib="close" aria-label="Close the Library" title="Close (Esc)">×</button>
    </div>
    <p class="lib-credit">${credit()}</p>
    <div class="lib-nav" role="tablist" aria-label="Parts of the Library">
      ${tab('lessons', 'Lessons', all.length ? `${n} of ${all.length}` : null)}${tab('notes', 'Field notes', S.data ? S.data.fieldNotes?.length || 0 : null)}${tab('shelf', 'Your shelf', S.data ? shelfCount() : null, ' <span class="lib-private">private</span>')}
    </div>
  </header>`
}

function lessonCard(l, all, done, next) {
  const lock = lockedBy(l, done, all)
  const state = done.has(l.id) ? 'learned' : lock.length ? 'locked' : 'open'
  const note = state === 'learned' ? 'Learned' : state === 'locked' ? `Locked until you learn ${words(lock)}` : next?.id === l.id ? 'Take this one next' : 'Open'
  return `<li><button type="button" class="lib-card is-${state}${next?.id === l.id ? ' is-next' : ''}" data-lesson="${esc(l.id)}">
    <span class="lib-num" aria-hidden="true">${state === 'learned' ? '' : l.n}</span>
    <span class="lib-card-title">${esc(l.title)}</span>
    <span class="lib-card-meta">${esc(`${l.minutes ? `${l.minutes} min · ` : ''}${note}`)}</span>
  </button></li>`
}
function lessonsList() {
  const all = lessonsOf(S.data?.curriculum)
  if (!all.length) return `<p class="lib-empty">${S.failed ? `The lessons could not be read: ${esc(S.failed)}` : 'Reading the lessons…'}</p>`
  const done = learned()
  const n = all.filter((l) => done.has(l.id)).length
  const next = nextLesson(all, done)
  return `<div class="lib-progress">
      <span class="lib-bar big" aria-hidden="true"><i style="width:${Math.round((n / all.length) * 100)}%"></i></span>
      <span>${n} of ${all.length} lessons learned. Your progress is kept in this browser only.</span>
      ${next ? `<button type="button" class="primary" data-lesson="${esc(next.id)}">${n ? 'Go on with' : 'Start with'}: ${esc(next.title)}</button>` : ''}
    </div>
    ${(S.data.curriculum.tracks || []).map((t) => `<section class="lib-track">
      <h3>${esc(t.title)} <span>${t.lessons.length} lessons, about ${t.lessons.reduce((a, l) => a + (l.minutes || 0), 0)} min</span></h3>
      <p class="lib-intro">${esc(t.intro)}</p>
      <ol class="lib-cards">${all.filter((l) => l.track === t || l.track.id === t.id).map((l) => lessonCard(l, all, done, next)).join('')}</ol>
    </section>`).join('')}`
}
function lessonView(id) {
  const all = lessonsOf(S.data?.curriculum)
  const at = all.findIndex((l) => l.id === id)
  const l = all[at]
  if (!l) { S.lesson = null; return lessonsList() }
  const done = learned()
  const lock = lockedBy(l, done, all)
  const prev = all[at - 1], next = all[at + 1]
  const links = (l.links || []).filter((k) => safeUrl(k.url))
  // The reading on the left; on the right what goes with it: the mark, the board, the course topic and the links.
  return `<article class="lib-lesson">
    <div class="lib-main">
      <button type="button" class="ghost lib-back" data-lib="back">Back to all lessons</button>
      <p class="lib-crumb">${esc(l.track.title)} · lesson ${l.n} of ${l.of}${l.minutes ? ` · about ${l.minutes} min` : ''}${done.has(l.id) ? ' · <b class="lib-ok">learned</b>' : ''}</p>
      <h3 class="lib-lesson-title" tabindex="-1">${esc(l.title)}</h3>
      ${lock.length ? `<p class="lib-locked"><b>Locked</b> until you learn ${esc(words(lock))}. You can still read it now; it makes more sense after those.</p>` : ''}
      <p class="lib-summary">${esc(l.summary)}</p>
      ${(l.steps || []).length ? `<h4>Try it</h4><ol class="lib-steps">${l.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
    </div>
    <div class="lib-side">
      <button type="button" class="lib-learn ${done.has(l.id) ? 'is-done' : 'primary'}" data-lib="learn" data-lesson-id="${esc(l.id)}" aria-pressed="${done.has(l.id)}">${done.has(l.id) ? 'Learned. Mark as not learned' : 'Mark as learned'}</button>
      ${l.onTheBoard ? `<aside class="lib-board"><h4>On your board</h4><p>${esc(l.onTheBoard)}</p></aside>` : ''}
      ${l.courseTopic ? `<p class="lib-topic"><b>Course topic</b> ${esc(l.courseTopic)}</p>` : ''}
      ${links.length ? `<h4>Read more</h4><ul class="lib-links">${links.map((k) => `<li><a href="${esc(k.url)}" target="_blank" rel="noopener noreferrer">${esc(k.title || k.url)}</a> <span>${esc(host(k.url))}</span></li>`).join('')}</ul>` : ''}
    </div>
    <nav class="lib-lesson-foot" aria-label="Other lessons">
      ${prev ? `<button type="button" class="ghost" data-lesson="${esc(prev.id)}">Before: ${esc(prev.title)}</button>` : '<span></span>'}
      ${next ? `<button type="button" class="ghost" data-lesson="${esc(next.id)}">Next: ${esc(next.title)}</button>` : ''}
    </nav>
  </article>`
}
function notesView() {
  const notes = S.data?.fieldNotes || []
  const on = S.hooks.summariesOn?.()
  const intro = `<p class="lib-lead">Lessons drawn from what your own sessions did. Claude Haiku writes one with a session's summary when its work so far teaches something you can reuse, such as a mistake to avoid or a step that saved time. The newest lesson of each session is kept, at most 50. They stay on this Mac.</p>`
  if (!S.data) return `${intro}<p class="lib-empty">Reading the field notes…</p>`
  if (!notes.length) return `${intro}<p class="lib-empty">No field notes yet. ${on ? 'They come with the next summaries of your sessions.' : 'Summaries are off, so none are written: turn them on with the Summaries button in the top bar.'}</p>`
  return `${intro}<ul class="lib-notes">${notes.map((n) => `<li class="lib-note">
    <p class="lib-note-text">${esc(n.lesson)}</p>
    <p class="lib-note-meta"><b>${esc(n.name || n.project || 'A session')}</b>${n.title ? ` · ${esc(n.title)}` : ''}${n.project && n.name && n.project !== n.name ? ` · ${esc(n.project)}` : ''}${n.at ? ` · ${esc(since(n.at))}` : ''}
      ${S.hooks.hasSession?.(n.id) ? `<button type="button" class="ghost link" data-lib="session" data-sid="${esc(n.id)}">Open the session</button>` : ''}</p>
  </li>`).join('')}</ul>`
}
function shelfCard(i, attr) {
  return `<li><button type="button" class="lib-shelf-item" ${attr}="${esc(i.id)}">
        <span class="lib-shelf-title">${esc(i.title)}</span>${i.date ? `<span class="lib-shelf-date">${esc(i.date)}</span>` : ''}
        ${i.summary ? `<span class="lib-shelf-sum">${esc(i.summary)}</span>` : ''}
      </button></li>`
}
const shelfGroup = (title, items, attr) => `<section class="lib-shelf-group"><h3>${esc(title)} <span>${items.length}</span></h3>
      <ul class="lib-shelf">${items.map((i) => shelfCard(i, attr)).join('')}</ul></section>`
function shelfView() {
  const shelf = S.data?.shelf
  const { notes, talks } = shelfParts(shelf)
  const where = [shelf?.dir || '~/.widal/library/shelf', shelf?.talks?.dir || '~/.widal/library/talks']
  const banner = `<p class="lib-private-box"><b>Private to this Mac.</b> These are your own notes, in ${esc(where[0])}, and your notes on talks, in ${esc(where[1])}. The board reads them only to show them here, and never sends them anywhere: not to a model, not to the Ask bar, not to a Widal.Code board.</p>`
  if (!S.data) return `${banner}<p class="lib-empty">Reading your shelf…</p>`
  if (!notes.length && !talks.length) return `${banner}<p class="lib-empty">Your shelf is empty. Put your own notes there as markdown files, with an index.json that lists them, and they show here. Notes on talks go in the talks folder the same way.</p>`
  const kinds = [...new Set(notes.map((i) => i.kind || 'other'))].sort((a, b) => (Object.keys(KINDS).indexOf(a) + 99) % 99 - (Object.keys(KINDS).indexOf(b) + 99) % 99)
  // The notes by kind, then the talks under their own heading.
  return `${banner}${kinds.map((k) => shelfGroup(KINDS[k] || (k === 'other' ? 'Other' : k[0].toUpperCase() + k.slice(1)), notes.filter((i) => (i.kind || 'other') === k), 'data-shelf')).join('')}${talks.length ? shelfGroup('Talks', talks, 'data-talk') : ''}`
}
function docView() {
  const d = S.doc
  const talk = S.from === 'talks'
  const { notes, talks } = shelfParts(S.data?.shelf)
  const item = (talk ? talks : notes).find((i) => i.id === S.shelf) || {}
  const kind = talk ? 'talk' : item.kind
  const title = d?.title || item.title || S.shelf
  const source = d?.source || item.source
  // The file's own first heading is the title, which stands above it already.
  const text = d?.text ? d.text.replace(/^\s*#\s+[^\n]*\n/, '') : ''
  return `<article class="lib-doc">
    <button type="button" class="ghost lib-back" data-lib="back-shelf">Back to your shelf</button>
    <p class="lib-crumb">${esc([KINDS[kind]?.replace(/s$/, '') || kind, item.date].filter(Boolean).join(' · '))}${kind || item.date ? ' · ' : ''}<b class="lib-private">private to this Mac</b></p>
    <h3 class="lib-lesson-title" tabindex="-1">${esc(title)}</h3>
    ${talk && source ? `<p class="lib-doc-source">${esc(source)}</p>` : ''}
    ${d?.error ? `<p class="lib-empty">${esc(d.error)}</p>` : d ? `<div class="md lib-md">${noVideoLinks(mdToHtml(text))}</div>` : '<p class="lib-empty">Reading…</p>'}
  </article>`
}
function body() {
  if (S.view === 'notes') return notesView()
  if (S.view === 'shelf') return S.shelf ? docView() : shelfView()
  return S.lesson ? lessonView(S.lesson) : lessonsList()
}
function render() {
  const dlg = dialog()
  if (!dlg?.open) return
  const where = S.view === 'lessons' ? `lessons-${S.lesson || 'all'}` : S.view === 'shelf' ? `shelf-${S.shelf ? `${S.from}-${S.shelf}` : 'all'}` : 'notes'
  const html = `${head()}<div class="lib-body" id="lib-body" role="tabpanel" aria-labelledby="lib-tab-${S.view}" data-scroll="lib-${esc(where)}" tabindex="-1">${body()}</div>`
  if (html === S.html) return
  S.html = html
  // The dialog keeps its own children (a notice can show in it); only the part inside is written again.
  const inner = document.getElementById('library-in') || dlg
  keep(inner, () => { inner.innerHTML = html })
}
// The part that scrolls: the body, or on a phone the whole dialog (library.css).
function bodyEl() {
  const b = dialog()?.querySelector('.lib-body')
  return b && getComputedStyle(b).overflowY === 'visible' ? document.getElementById('library-in') : b
}
function go(change, focus) {
  Object.assign(S, change)
  localSet('library-view', S.view)
  render()
  if (focus) dialog()?.querySelector(focus)?.focus({ preventScroll: true })
}
function openLesson(id) {
  if (!S.lesson && S.view === 'lessons') S.listScroll = bodyEl()?.scrollTop || 0
  go({ view: 'lessons', lesson: id }, '.lib-lesson-title')
  const b = bodyEl()
  if (b) b.scrollTop = 0
}
function backToLessons() {
  const was = S.lesson
  go({ lesson: null })
  const b = bodyEl()
  if (b) b.scrollTop = S.listScroll
  dialog()?.querySelector(`.lib-card[data-lesson="${CSS.escape(was || '')}"]`)?.focus({ preventScroll: true })
}
async function openDoc(id, from = 'shelf') {
  S.listScroll = bodyEl()?.scrollTop || 0
  go({ shelf: id, from, doc: null }, '.lib-lesson-title')
  try {
    const r = await fetch(`/api/library/${from === 'talks' ? 'talks' : 'shelf'}/${encodeURIComponent(id)}`)
    const j = await r.json()
    if (S.shelf !== id || S.from !== from) return
    S.doc = r.ok ? j : { error: j.error || 'This item could not be read.' }
  } catch { S.doc = { error: 'This item could not be read.' } }
  render()
}

/** Opens the Library, at the part it was left on, or at `view`. */
export function openLibrary(view) {
  const dlg = dialog()
  if (!dlg) return
  if (view) { S.view = view; S.lesson = null; S.shelf = null }
  if (!dlg.open) { S.opener = document.activeElement; S.html = null; dlg.showModal() }
  render()
  dlg.querySelector('#library-title')?.focus({ preventScroll: true })
  loadLibrary()
}

/** Wires the Library to the page. `hooks`: changed() redraws the tower, openSession(id), hasSession(id), summariesOn(). */
export function initLibrary(hooks = {}) {
  S.hooks = hooks
  const v = localGet('library-view')
  if (['lessons', 'notes', 'shelf'].includes(v)) S.view = v
  // The tower's drawing of the Library, when tower.js has one: an optional export, so the page works without it.
  import('./tower.js').then((m) => { if (typeof m.paintLibrary === 'function') { S.painter = m.paintLibrary; hooks.changed?.() } }).catch(() => {})
  const dlg = dialog()
  if (!dlg) return
  dlg.addEventListener('click', (e) => {
    const t = e.target
    if (t === dlg) { dlg.close(); return } // a click on the backdrop
    const tab = t.closest('[data-lib-view]')
    if (tab) { go({ view: tab.dataset.libView, lesson: null, shelf: null }, `[data-lib-view="${tab.dataset.libView}"]`); return }
    const lesson = t.closest('[data-lesson]')
    if (lesson) { openLesson(lesson.dataset.lesson); return }
    const shelf = t.closest('[data-shelf]')
    if (shelf) { openDoc(shelf.dataset.shelf, 'shelf'); return }
    const talk = t.closest('[data-talk]')
    if (talk) { openDoc(talk.dataset.talk, 'talks'); return }
    const act = t.closest('[data-lib]')?.dataset.lib
    if (act === 'close') dlg.close()
    else if (act === 'back') backToLessons()
    else if (act === 'back-shelf') { go({ shelf: null, doc: null }); const b = bodyEl(); if (b) b.scrollTop = S.listScroll }
    else if (act === 'learn') {
      const id = t.closest('[data-lib]').dataset.lessonId
      setLearned(id, !learned().has(id))
      render()
      hooks.changed?.()
      hooks.toast?.(learned().has(id) ? 'Marked as learned' : 'Marked as not learned')
    } else if (act === 'session') { const id = t.closest('[data-lib]').dataset.sid; dlg.close(); hooks.openSession?.(id) }
  })
  // The tabs move with the arrow keys, as tabs do.
  dlg.addEventListener('keydown', (e) => {
    const tab = e.target.closest?.('[role="tab"]')
    if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const tabs = [...dlg.querySelectorAll('[role="tab"]')]
    const i = tabs.indexOf(tab)
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
    go({ view: tabs[to].dataset.libView, lesson: null, shelf: null }, `[data-lib-view="${tabs[to].dataset.libView}"]`)
  })
  dlg.addEventListener('close', () => {
    S.html = null
    const back = S.opener?.isConnected ? S.opener : document.getElementById('library-open')
    back?.focus?.({ preventScroll: true })
    hooks.changed?.()
  })
  loadLibrary()
}
