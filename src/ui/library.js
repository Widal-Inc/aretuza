// The Library of the sessions board, on its own page at /library (library.html, library-page.js):
//   - Lessons: how to build software with AI coding agents, from the basics to running many at once, in
//     three tracks. Our own short text on the topics and order of Mihail Eric's Stanford course CS146S, The
//     Modern Software Developer (src/library/curriculum.json). Each lesson has 2 to 4 questions: the person
//     answers in their own words, and their own Claude Code grades the answer with Claude Haiku against the
//     question's key points, which the page never gets before the answer (POST /api/library/answer). When
//     every question of a lesson passes, the lesson counts as learned. "Explain it back" grades the person's
//     own telling of the whole lesson the same way. "Mark as learned" by hand stays. What is learned is kept
//     in this browser and sent to the board's own server, which keeps it in the tool's folder and, on a
//     computer linked to code.widal.com, on the person's account. The page never calls code.widal.com itself.
//   - Practice on your work: cards that each name a session that runs now, a lesson it can practice and one
//     thing to try in it, from the summaries and from what the board sees (GET /api/library, "practice").
//     "Did I do it?" asks the board's server, which looks at the session's steps since the card came
//     (POST /api/library/check). Done hides a card for 7 days and counts as a decision answered.
//   - Courses and reading: Mihail Eric's live courses on Maven and his free resources, as code.widal.com lists
//     them (GET /api/library/courses, which the board's server reads once a day, or the copy that ships);
//     public pages to read more, by level, each with the lessons it fits (src/library/resources.json), which
//     the lessons list under Read more; and the person's own notes and notes on talks in the tool's folder,
//     private to this Mac. The page only shows them.
//   - Field notes: the lessons that the summaries draw from what the sessions on this Mac did.
//   - Ask the Library: a question in plain words, answered from the lessons and the reading list, with the
//     lessons and pages it used (POST /api/library/ask).
// Each part has an address: /library (the lessons), /library/practice, /library/courses, /library/reading,
// /library/notes, and /library/<lesson id> (or /library#<lesson id>) for one lesson. The tower's Library room,
// its Try now line and the Library button in the top bar link there. Under the room, one line names the most
// useful thing to try now.
//
// The Basics track is open to everyone. Practice and Advanced need a free account on code.widal.com: without
// one their lessons show only the title and a lock. With the account (GET /api/account says connected) the
// Library also shows the person's rank, a streak of days and badges. The account is connected when this
// computer is linked and code.widal.com answered. The Connect button links it: the board's own server runs the
// link (POST /api/connect), the page shows the code to approve and asks the server how it goes
// (GET /api/connect), and never sees the token. "aretuza board login" in a terminal is the second way.
import { esc, keep, mdToHtml } from './dom.js'
import { rankOf, TOP_LEVEL } from './rank.js'
import { badgesOf, dayKey, pixelIcon as pixelArt, streakOf } from './rewards.js'
import { cleanIcon, icon } from './icons.js'
import { isClean } from './look.js'

// The Library's small pictures: pixel art in the pixel look (rewards.js), the board's line icons in the clean look.
const LINE_ICON = { book: 'lesson', lock: 'lock', star: 'passed', flame: 'streak', hat: 'library', medal1: 'rank', medal2: 'rank', medal3: 'rank', lantern: 'decision', quill: 'note' }
const pixelIcon = (name, scale = 2) => (isClean() ? icon(LINE_ICON[name], { size: scale >= 2 ? 20 : 16, hidden: true }) : pixelArt(name, scale))

const COURSE = { course: 'CS146S: The Modern Software Developer', school: 'Stanford University', instructor: 'Mihail Eric', edition: 'Fall 2026', url: 'https://themodernsoftware.dev' }
const KINDS = { workshop: 'Workshops', resource: 'Resources', newsletter: 'Newsletters', method: 'Methods', prompt: 'Prompts', lesson: 'Lessons', talk: 'Talks' }
// shelf: the id of the item that is open; from: 'shelf' for a note, 'talks' for a talk.
// lessonBack: 'shelf' when the open lesson was opened from a practice card, 'reading' from the reading list,
// so Back goes there.
// courses: the list of GET /api/library/courses. connect: the state of the Connect button on the board's
// server. unlink: true while the person confirms Disconnect.
// page: true on the Library's own page; part: 'courses' or 'reading' when the address named that part.
// answers: the last result of each question (GET /api/library/answers), with today's calls and cost.
// drafts: what is typed in each answer box, by lesson and question, in this page only. grading: the box whose
// answer is being graded. checks and checking: the answers of Did I do it?, by card. ask: Ask the Library.
// cheer: the lesson just learned by its questions, shown with a short celebration, and the rank before it.
// scrollTo: the heading an address named, scrolled to once it is drawn.
const S = { data: null, failed: null, view: 'lessons', lesson: null, lessonBack: null, shelf: null, from: 'shelf', doc: null, html: null, listScroll: 0, practiceScroll: 0, painter: null, portrait: null, hooks: {}, account: { connected: false }, badge: null, courses: null, connect: { state: 'idle' }, unlink: false,
  page: false, part: null, scrollTo: null, answers: null, drafts: {}, grading: null, checks: {}, checking: null, ask: { busy: false, r: null, error: null }, cheer: null, cheerRank: null, cheerTimer: null }
/** The views of the Library, in the order of its tabs. */
const VIEWS = ['lessons', 'shelf', 'reading', 'notes']
/** The parts of the Library with an address of their own, /library/<part>, and the view each one opens. */
export const PARTS = Object.freeze({ lessons: 'lessons', practice: 'shelf', courses: 'reading', reading: 'reading', notes: 'notes' })
/**
 * Where an address of the Library leads: { view, lesson, part }. /library is the lessons, /library/<part> a
 * part, and /library/<lesson id> or /library#<lesson id> one lesson. A lesson id that is not in the curriculum
 * shows the list of lessons.
 */
export function routeOf(path, hash = '') {
  const seg = String(path || '').replace(/^\/library\/?/, '').replace(/\/+$/, '')
  const id = seg || String(hash || '').replace(/^#/, '')
  if (!id || id === 'lessons') return { view: 'lessons', lesson: null, part: 'lessons' }
  if (PARTS[id]) return { view: PARTS[id], lesson: null, part: id }
  if (id.length <= 64 && LESSON_ID.test(id)) return { view: 'lessons', lesson: id, part: 'lessons' }
  return { view: 'lessons', lesson: null, part: 'lessons' }
}
/** The address of a place in the Library: the inverse of routeOf. */
export function pathOf({ view, lesson, part } = {}) {
  if (view === 'lessons' && lesson) return `/library/${lesson}`
  if (view === 'reading') return part === 'reading' ? '/library/reading' : '/library/courses'
  if (view === 'shelf') return '/library/practice'
  if (view === 'notes') return '/library/notes'
  return '/library'
}
/** A score of this much, of 3, passes a question (the server's PASS_SCORE). */
const PASS = 2
const SITE = 'https://code.widal.com'
/** The command that links this computer to the account, after registering. */
export const LINK_COMMAND = `aretuza board login ${SITE}`
// The tracks anyone can read without an account.
const FREE_TRACKS = new Set(['basics'])

function localGet(k) { try { return localStorage.getItem(k) } catch { return null } }
function localSet(k, v) { try { localStorage.setItem(k, v) } catch {} }
// The Library's own page: its <main id="library">. On the tower's page there is none, and nothing is drawn.
const root = () => (typeof document === 'undefined' ? null : document.getElementById('library'))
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
  if (on) noteActiveDay()
}
const LESSON_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
/** Adds lessons learned elsewhere (another browser, another computer) to this browser's list. Never takes one away. */
export function addLearned(ids) {
  const done = learned()
  const more = (Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string' && id.length <= 64 && LESSON_ID.test(id) && !done.has(id))
  if (!more.length) return false
  localSet('library-learned', JSON.stringify([...done, ...more]))
  return true
}
const textOr = (v, n) => (typeof v === 'string' && v ? v.slice(0, n) : null)
/** The account as the page keeps it: connected only on a plain yes from the board's server. */
export const cleanAccount = (j) => (j?.connected === true ? j : { connected: false, linked: j?.linked === true, refused: j?.refused === true, board: textOr(j?.board, 200), name: textOr(j?.name, 100), team: textOr(j?.team, 100), free: j?.free === true })
const CONNECT_STATES = ['idle', 'starting', 'waiting', 'connected', 'denied', 'expired', 'failed']
// The board's page to approve a code on: https, or plain http for a test board on this computer only, as the
// command allows.
const boardPage = (url) => (/^(https:\/\/|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/)[^\s"<>]*$/.test(String(url || '')) ? String(url) : null)
/** The Connect button's state as the page keeps it: the code and the page to approve it on only while it waits. */
export function cleanConnect(j) {
  const state = CONNECT_STATES.includes(j?.state) ? j.state : 'idle'
  const c = { state, board: textOr(j?.board, 200), error: textOr(j?.error, 300) }
  if (state === 'waiting' && typeof j.code === 'string' && /^[A-Za-z0-9-]{4,20}$/.test(j.code)) Object.assign(c, { code: j.code, page: boardPage(j.page) })
  if (state === 'connected') Object.assign(c, { name: textOr(j.name, 100), team: textOr(j.team, 100) })
  return c
}
// The board's server sends a write to code.widal.com a little after a change, at most once a minute. While
// one waits, the page asks its own server again now and then, so the account shows the result.
let again = null, tries = 0
function askAgain(account) {
  clearTimeout(again)
  const linked = account?.connected === true || account?.linked === true
  if (!linked || !(account.pending || account.syncing) || tries >= 20) { tries = 0; return }
  tries++
  again = setTimeout(() => loadAccount(true), 5000)
}
function tookAccount(j, retry = false) {
  if (!retry) tries = 0
  S.account = cleanAccount(j)
  askAgain(j)
}
/**
 * Sends the lessons learned in this browser to the board's own server (never to code.widal.com), and takes
 * back every lesson learned on this computer and on the account. `unlearned` is a lesson just marked as not
 * learned. Gives whether that lesson stays learned, because the account keeps it.
 */
export async function sendLearned(unlearned) {
  try {
    const r = await fetch('/api/library/learned', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ learned: [...learned()], ...(unlearned ? { unlearned: [unlearned] } : {}) }) })
    const j = r.ok ? await r.json() : null
    if (!j) return false
    const kept = !!unlearned && Array.isArray(j.learned) && j.learned.includes(unlearned)
    addLearned(j.learned)
    tookAccount(j.account)
    S.hooks.changed?.()
    render()
    return kept
  } catch { return false }
}
/** Whether the account on code.widal.com keeps a lesson: then it cannot be marked as not learned. */
export function keptOnAccount(id, account = S.account) {
  return account?.connected === true && Array.isArray(account.learned) && account.learned.includes(id)
}
// The days with a lesson learned or a decision answered, for the streak; the number of decisions answered;
// and whether a field note was read. All kept in this browser, and shown once the account is connected.
function activeDays() {
  try { const a = JSON.parse(localGet('library-days') || '[]'); return Array.isArray(a) ? a.filter((d) => typeof d === 'string') : [] } catch { return [] }
}
function noteActiveDay() {
  const days = activeDays(), today = dayKey()
  if (!days.includes(today)) localSet('library-days', JSON.stringify([...days, today].slice(-400)))
}
function decisions() { const n = Math.floor(Number(localGet('library-decisions'))); return n > 0 ? n : 0 }
/** Counts a decision the person answered on the board, for the streak and the decisions badge. */
export function noteDecision() {
  localSet('library-decisions', String(decisions() + 1))
  noteActiveDay()
  render()
}

// ---- practice on the person's own work. Which cards are done is kept in this browser.
/** A practice card marked done stays hidden this many days, for its session and lesson. */
export const PRACTICE_DONE_DAYS = 7
const DAY_MS = 864e5
/** How often the page reads the practice items again, for the tower's Library floor. */
const PRACTICE_POLL_MS = 60e3
/** The done marks, card id to when it was marked, without the ones older than PRACTICE_DONE_DAYS. */
export function practiceDone(now = Date.now(), raw = localGet('library-practice-done')) {
  let m = null
  try { m = JSON.parse(raw || '{}') } catch {}
  const out = {}
  if (m && typeof m === 'object' && !Array.isArray(m)) {
    for (const [k, v] of Object.entries(m)) if (/^[0-9a-f]{12}$/.test(k) && Number.isFinite(v) && now - v < PRACTICE_DONE_DAYS * DAY_MS) out[k] = v
  }
  return out
}
/** The practice items that are not marked done in the last PRACTICE_DONE_DAYS days, in the server's order. */
export function visiblePractice(items, done = practiceDone(), now = Date.now()) {
  return (Array.isArray(items) ? items : []).filter((p) => p?.id && p.session?.id && p.lesson?.id && !(done[p.id] && now - done[p.id] < PRACTICE_DONE_DAYS * DAY_MS))
}
/** The done marks with one more card in them. */
export function withDone(done, id, now = Date.now()) {
  return { ...done, [id]: now }
}
const practiceItems = () => visiblePractice(S.data?.practice)
const SOURCE = { summary: 'from its summary', signal: 'seen on the board' }
const whoOf = (p) => p.session?.name || p.session?.project || 'A session'
/**
 * One practice card: the session, the lesson (a button that opens it, with a lock when it needs the account),
 * the thing to try, Go to tab and Done. `lessons` is every lesson with its track.
 */
export function practiceCard(p, lessons = [], account = S.account, check = S.checks[p.id], checking = S.checking === p.id) {
  const l = lessons.find((x) => x.id === p.lesson.id)
  const gated = !!l && needsAccount(l, account)
  const who = whoOf(p)
  const where = p.session.project && p.session.project !== who ? p.session.project : ''
  return `<li class="lib-try${check?.done === true ? ' is-did' : ''}">
    <p class="lib-try-who"><b>${esc(who)}</b>${esc([where, SOURCE[p.source] || '', p.at ? since(p.at) : ''].filter(Boolean).map((x) => ` · ${x}`).join(''))}</p>
    <button type="button" class="lib-try-lesson" data-lesson="${esc(p.lesson.id)}" data-from="practice" title="${esc(gated ? `${FREE_NOTE}. Open the lesson` : 'Open the lesson')}">${pixelIcon(gated ? 'lock' : 'book')}<span>${esc(p.lesson.title)}</span></button>
    <p class="lib-try-text">${esc(p.try)}</p>
    ${checkLine(check, checking)}
    <div class="lib-try-acts">
      <button type="button" data-lib="focus" data-sid="${esc(p.session.id)}"${p.session.tab ? '' : ' disabled title="This session has no Terminal or iTerm2 tab"'}>Go to tab</button>
      <button type="button" class="ghost" data-lib="check" data-practice-id="${esc(p.id)}"${checking ? ' disabled' : ''} title="Looks at what the session did since this card came">${checking ? 'Checking…' : check ? 'Check again' : 'Did I do it?'}</button>
      <button type="button" class="primary" data-lib="done" data-practice-id="${esc(p.id)}" title="Hides this card for ${PRACTICE_DONE_DAYS} days">Done</button>
    </div>
  </li>`
}
/**
 * The answer of Did I do it? under a practice card: yes, not yet, or that the board cannot tell, with how the
 * board knows (a rule over the session's steps, or Claude Haiku when no rule fits).
 */
export function checkLine(check, checking = false) {
  if (checking) return '<p class="lib-try-check is-wait" role="status">Looking at what the session did since this card came…</p>'
  if (!check) return ''
  const kind = check.error ? 'is-err' : check.done === true ? 'is-yes' : check.done === false ? 'is-no' : 'is-unsure'
  const how = check.error ? '' : check.by === 'ai' ? 'Checked by Claude Haiku from the session\'s steps.' : 'Checked from the session\'s steps, with no AI call.'
  return `<p class="lib-try-check ${kind}" role="status">${check.done === true ? pixelIcon('star', 1.5) : ''}<span>${esc(check.error || check.say)}</span>${how ? ` <span class="lib-try-how">${esc(how)}</span>` : ''}</p>`
}
/** The one line under the Library's room in the tower: the most useful thing to try now, or nothing. */
export function tryNowLine(items, done = practiceDone(), now = Date.now()) {
  const p = visiblePractice(items, done, now)[0]
  if (!p) return ''
  // A line that starts with the session's name, as the board's own lines do, needs no name in front.
  const who = whoOf(p)
  const text = p.try.startsWith(`${who} `) ? p.try : `${who}: ${p.try}`
  return `<a class="lib-try-now" href="/library/practice" title="${esc(`${text} Lesson: ${p.lesson.title}`)}"><b>Try now</b><span>${esc(text)}</span></a>`
}

/** True when a lesson needs the free account and `account` is not connected: then only its title shows. */
export function needsAccount(lesson, account) {
  return account?.connected !== true && !FREE_TRACKS.has(lesson?.track?.id)
}
const connected = () => S.account?.connected === true
// The lessons the person can open now: all of them with the account, else the free tracks.
const openLessons = (all) => all.filter((l) => !needsAccount(l, S.account))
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

/**
 * The rank: from the lessons learned in this browser, or the rank code.widal.com gives when the account is
 * connected and that one is higher (it counts the lessons of every computer). The tower draws its mages by it.
 */
export function rankWith(account, n) {
  const here = rankOf(n)
  const r = account?.connected === true ? account.rank : null
  if (!r || !Number.isInteger(r.level) || r.level > TOP_LEVEL || r.level <= here.level || !Number.isFinite(r.lessons)) return here
  return { ...rankOf(r.lessons), level: r.level, name: r.name || rankOf(r.lessons).name }
}
export function currentRank() {
  const all = lessonsOf(S.data?.curriculum)
  const done = learned()
  return rankWith(S.account, all.length ? all.filter((l) => done.has(l.id)).length : done.size)
}

// ---- data
/**
 * Reads from the board's own server whether the account on code.widal.com is connected, and adds the
 * lessons the account holds to this browser's list. The server answers from what it knows at once.
 */
export async function loadAccount(retry = false) {
  try {
    const r = await fetch('/api/account')
    const j = r.ok ? await r.json() : null
    if (j?.connected === true) addLearned(j.learned)
    tookAccount(j, retry)
  } catch { S.account = { connected: false } }
  S.hooks.changed?.()
  render()
}
/** Reads the Library from the board's server; the tower's room shows its numbers once it is there. */
export async function loadLibrary() {
  try {
    const r = await fetch('/api/library')
    if (!r.ok) throw new Error((await r.json()).error || 'failed')
    S.data = await r.json()
    if (S.data?.answers) S.answers = S.data.answers
    S.failed = null
  } catch (e) { S.failed = e.message }
  S.hooks.changed?.()
  render()
}
/** Reads the practice items again: they change with the sessions, so the page asks every minute. */
export async function loadPractice() {
  if (!S.data) return loadLibrary()
  try {
    const r = await fetch('/api/library/practice')
    const j = r.ok ? await r.json() : null
    if (!Array.isArray(j?.practice)) return
    S.data = { ...S.data, practice: j.practice }
  } catch { return }
  S.hooks.changed?.()
  render()
}

/** Reads the courses from the board's server, which answers at once from its copy and reads code.widal.com once a day. */
export async function loadCourses() {
  try {
    const r = await fetch('/api/library/courses')
    const j = r.ok ? await r.json() : null
    if (Array.isArray(j?.courses)) S.courses = j
  } catch {}
  render()
}

// ---- connect to code.widal.com from the board. The board's server runs every step and keeps the token.
const JSON_POST = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }
let connectTimer = null
/** How often the page asks its server how the link goes while a code waits. */
const CONNECT_POLL_MS = 2000
function tookConnect(j) {
  const was = S.connect.state
  S.connect = cleanConnect(j)
  clearTimeout(connectTimer)
  const waits = S.connect.state === 'waiting' || S.connect.state === 'starting'
  if (waits && root()) connectTimer = setTimeout(loadConnect, CONNECT_POLL_MS)
  // Linked now: the account follows, once code.widal.com answered the first sync.
  if (S.connect.state === 'connected' && was !== 'connected') { S.hooks.toast?.(`Connected to ${S.connect.board || 'code.widal.com'}`); loadAccount() }
  render()
}
/** Reads how the Connect button's link goes. */
export async function loadConnect() {
  try {
    const r = await fetch('/api/connect')
    if (r.ok) tookConnect(await r.json())
  } catch {}
}
async function connectNow() {
  S.connect = { ...S.connect, state: 'starting', error: null }
  render()
  try {
    const r = await fetch('/api/connect', JSON_POST)
    tookConnect(await r.json())
  } catch { tookConnect({ state: 'failed', error: 'The sessions board did not answer. Is aretuza ui still running?' }) }
  root()?.querySelector('.lib-code, [data-lib="connect"]')?.focus?.({ preventScroll: true })
}
async function cancelConnect() {
  try { tookConnect(await (await fetch('/api/connect/cancel', JSON_POST)).json()) } catch {}
  root()?.querySelector('[data-lib="connect"]')?.focus?.({ preventScroll: true })
}
async function disconnectNow() {
  S.unlink = false
  try {
    const j = await (await fetch('/api/disconnect', JSON_POST)).json()
    S.connect = cleanConnect(j)
    tookAccount(j.account)
    S.hooks.toast?.(j.said || 'Disconnected')
  } catch { S.hooks.toast?.('The sessions board did not answer. Nothing changed.') }
  S.hooks.changed?.()
  render()
  root()?.querySelector('[data-lib="connect"], #library-title')?.focus?.({ preventScroll: true })
}

// ---- the room at the top of the tower
/** The Library's floor at the top of the tower. */
export function libraryFloor() {
  const all = lessonsOf(S.data?.curriculum)
  const done = learned()
  const n = all.filter((l) => done.has(l.id)).length
  const next = nextLesson(openLessons(all), done)
  const notes = S.data?.fieldNotes?.length || 0
  const tries = practiceItems().length
  const pct = all.length ? Math.round((n / all.length) * 100) : 0
  const meta = all.length ? [connected() ? currentRank().name : '', `${n} of ${all.length} learned`, tries ? `${tries} to practice` : '', `${notes} field ${notes === 1 ? 'note' : 'notes'}`].filter(Boolean).join(' · ') : 'Lessons, practice on your work and field notes'
  const art = isClean() ? `<span class="lib-room-icon">${icon('lesson', { size: 22, hidden: true })}</span>` : S.painter ? '<canvas class="lib-art" data-library width="96" height="36" aria-hidden="true"></canvas>' : '<span class="lib-shelves" aria-hidden="true"><i></i><i></i><i></i></span>'
  return `<section class="floor f-library">
    <h2 class="sign">${cleanIcon('library', { hidden: true })}Library${all.length ? ` <b>${n} of ${all.length}</b>` : ''}</h2>
    <a class="lib-room" href="/library" aria-label="${esc(`Open the Library. ${meta}.${next ? ` Next lesson: ${next.title}.` : ''}`)}">
      ${art}
      <span class="lib-plate">
        <b class="lib-plate-title">Learn to work with coding agents</b>
        <span class="lib-plate-what">${next ? `Next: ${esc(next.title)}` : all.length ? (n === all.length ? 'Every lesson learned' : 'Basics learned. More lessons with a free account') : 'From the basics to many agents at once'}</span>
        ${all.length ? `<span class="lib-bar" aria-hidden="true"><i style="width:${pct}%"></i></span>` : ''}
        <span class="lib-plate-meta">${esc(meta)}</span>
      </span>
    </a>
    ${tryNowLine(S.data?.practice)}
  </section>`
}
/**
 * The Library at the foot of a quiet tower (look.js): one line with the person's rank, the lessons learned and the
 * next lesson, as a link to the Library. Its small picture is the pixel book in the quiet pixel tower, else the
 * Library's line icon.
 */
export function libraryLine() {
  const all = lessonsOf(S.data?.curriculum)
  const done = learned()
  const n = all.filter((l) => done.has(l.id)).length
  const next = nextLesson(openLessons(all), done)
  const rank = currentRank().name
  const what = all.length ? `${n} of ${all.length} lessons learned` : 'Lessons, practice on your work and field notes'
  const then = next ? `Next: ${next.title}` : all.length ? (n === all.length ? 'Every lesson learned' : 'More lessons with a free account') : ''
  const art = isClean() ? icon('library', { size: 16, hidden: true }) : pixelArt('book', 1.5)
  return `<section class="floor f-library q-library">
    <h2 class="sign">${cleanIcon('library', { hidden: true })}Library${all.length ? ` <b>${n} of ${all.length}</b>` : ''}</h2>
    <a class="q-lib" href="/library" aria-label="${esc(`Open the Library. ${rank}. ${what}.${then ? ` ${then}.` : ''}`)}">
      <span class="q-lib-art" aria-hidden="true">${art}</span>
      <span class="q-lib-line"><b>${esc(rank)}</b><span>${esc(what)}</span>${then ? `<span class="q-lib-next">${esc(then)}</span>` : ''}</span>
    </a>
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

// ---- the page
// The credit for the course the lessons follow: one line at the foot of the lessons, with a link to the course site.
function credit() {
  const c = { ...COURSE, ...(S.data?.curriculum?.source || {}) }
  const url = safeUrl(c.url) || COURSE.url
  return `The lessons follow <a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(c.course)}</a>, ${esc(c.instructor)}'s course at ${esc(c.school)} (${esc(c.edition)}), in our own words, with thanks to him.`
}
function head() {
  const all = lessonsOf(S.data?.curriculum)
  const done = learned()
  const n = all.filter((l) => done.has(l.id)).length
  // `short` is the name on a phone, where the four tabs share one row.
  const tab = (key, text, count, short = '') => `<button type="button" role="tab" id="lib-tab-${key}" data-lib-view="${key}" aria-controls="lib-body" aria-selected="${S.view === key}" tabindex="${S.view === key ? 0 : -1}">${short ? `<span class="lib-tab-long">${text}</span><span class="lib-tab-short">${short}</span>` : text}${count == null ? '' : ` <b>${count}</b>`}</button>`
  return `<header class="lib-head">
    <div class="lib-top">
      <div><h1 id="library-title" tabindex="-1">Library</h1><p class="lib-tag">Learn to build software with AI coding agents, from the basics to running many at once.</p></div>
      ${standing(all, done)}
    </div>
    <div class="lib-nav" role="tablist" aria-label="Parts of the Library">
      ${tab('lessons', 'Lessons', all.length ? `${n} of ${all.length}` : null)}${tab('shelf', 'Practice on your work', S.data ? practiceItems().length : null, 'Practice')}${tab('reading', 'Courses and reading', null, 'Reading')}${tab('notes', 'Field notes', S.data ? S.data.fieldNotes?.length || 0 : null, 'Notes')}
    </div>
  </header>`
}

/**
 * The person's standing at the top of every part of the Library: with the account, the rank, the lessons
 * learned and the streak; without it, the lessons learned. One quiet line, never a strip of zeros.
 */
export function standing(all, done, account = S.account, days = activeDays()) {
  if (!all.length) return ''
  const n = all.filter((l) => done.has(l.id)).length
  const learnedText = `<span class="lib-stand-n"><b>${n}</b> of ${all.length} learned</span>`
  if (account?.connected !== true) return `<p class="lib-standing" aria-label="${esc(`${n} of ${all.length} lessons learned`)}">${pixelIcon('book', 1.5)}${learnedText}</p>`
  const rank = rankWith(account, n)
  const streak = streakOf(days)
  return `<p class="lib-standing" aria-label="${esc(`Rank ${rank.name}, ${n} of ${all.length} lessons learned, ${streak.days} ${streak.days === 1 ? 'day' : 'days'} in a row`)}">${pixelIcon('hat', 1.5)}<span class="lib-stand-rank"><b>${esc(rank.name)}</b></span>${learnedText}<span class="lib-stand-streak${streak.days ? ' is-on' : ''}" title="${esc(streak.days ? `${streak.days} ${streak.days === 1 ? 'day' : 'days'} in a row with a lesson learned or a decision answered${streak.today ? '' : '. Keep it today'}` : 'Learn a lesson or answer a decision to start a streak')}">${pixelIcon('flame', 1.5)}<b>${streak.days}</b> ${streak.days === 1 ? 'day' : 'days'}</span></p>`
}
/** How many questions of a lesson are passed, from their last results. */
export function passedOf(lesson, results = {}) {
  return (lesson?.questions || []).filter((q) => (results?.[q.id]?.score ?? -1) >= PASS).length
}
/** Whether every question of a lesson is passed: then the lesson counts as learned. */
export function passedAll(lesson, results = {}) {
  const n = (lesson?.questions || []).length
  return n > 0 && passedOf(lesson, results) === n
}
const FREE_NOTE = 'Free with an account on code.widal.com'
/** One lesson's card in the list. A lesson that needs the account shows its title and a lock line only. */
export function lessonCard(l, all, done, next, account = S.account, results = S.answers?.results?.[l.id]) {
  if (needsAccount(l, account)) {
    return `<li><button type="button" class="lib-card is-gated" data-lesson="${esc(l.id)}">
    <span class="lib-num" aria-hidden="true">${pixelIcon('lock')}</span>
    <span class="lib-card-title">${esc(l.title)}</span>
    <span class="lib-card-meta">${FREE_NOTE}</span>
  </button></li>`
  }
  const lock = lockedBy(l, done, all)
  const state = done.has(l.id) ? 'learned' : lock.length ? 'locked' : 'open'
  // A lesson that waits for others can be read anyway, so its line is a suggestion, not a lock.
  const qs = (l.questions || []).length
  const got = passedOf(l, results)
  const note = state === 'learned' ? 'Learned' : got ? `${got} of ${qs} questions passed` : state === 'locked' ? `Best after ${words(lock)}` : next?.id === l.id ? 'Take this one next' : 'Open'
  return `<li><button type="button" class="lib-card is-${state}${next?.id === l.id ? ' is-next' : ''}" data-lesson="${esc(l.id)}">
    <span class="lib-num" aria-hidden="true">${state === 'learned' ? '' : l.n}</span>
    <span class="lib-card-title">${esc(l.title)}</span>
    <span class="lib-card-meta">${esc(`${l.minutes ? `${l.minutes} min · ` : ''}${note}`)}</span>
  </button></li>`
}
const linkCommand = () => `<code class="lib-cmd">${esc(LINK_COMMAND)}</code> <button type="button" class="ghost lib-copy" data-lib="copy" aria-label="Copy the command">Copy</button>`
const terminalWay = () => `<p class="lib-connect-alt"><span>Or in a terminal:</span> <span class="lib-register-cmd">${linkCommand()}</span></p>`
const connectButton = (text) => `<button type="button" class="primary lib-connect-go" data-lib="connect">${esc(text)}</button>`
const whereOf = (team) => (team ? `team ${team}` : 'Just me')
const CONNECT_LEAD = 'Connect a free account on code.widal.com to open every lesson, keep your progress on every computer, and turn on rewards and streaks.'
/** Disconnect, and the question that confirms it in place (no browser window). */
function unlinkPart(account, host) {
  if (!S.unlink) return `<button type="button" class="ghost lib-unlink" data-lib="disconnect">Disconnect</button>`
  return `<span class="lib-unlink-ask" role="group" aria-label="Disconnect this computer">
      <span>Disconnect this computer from ${esc(host)}? Your lessons stay learned, here and on your account, and Practice and Advanced lock again until you connect.${account?.team ? ` It also stops sending usage data to the team ${esc(account.team)}.` : ''}</span>
      <button type="button" class="primary" data-lib="disconnect-yes">Disconnect</button>
      <button type="button" class="ghost" data-lib="disconnect-no">Keep it connected</button>
    </span>`
}
/**
 * The way to the free account, where the register line was: the Connect button, which links this computer
 * from the board's own server, and the terminal command as the second way. While a code waits it shows the
 * code and the page to approve it on; once linked, who is connected and Disconnect. `connect` is the state
 * of the Connect button on the board's server.
 */
export function connectBox(account = S.account, lead = CONNECT_LEAD, connect = S.connect) {
  const host = connect?.board || account?.board || 'code.widal.com'
  const box = (inner) => `<div class="lib-register lib-connect">${inner}</div>`
  const c = connect?.state
  if (c === 'starting' || (c === 'waiting' && !connect.code)) return box(`<p class="lib-register-lead" aria-live="polite">Asking ${esc(host)} for a code…</p>`)
  if (c === 'waiting') {
    return box(`<p class="lib-register-lead">Your code is <b class="lib-code" tabindex="-1">${esc(connect.code)}</b></p>
      <p class="lib-connect-say">A page on ${esc(host)} opened in your browser. Check that it shows this code, sign in with GitHub (that makes your free account the first time), pick "Just me" or your team, and approve.</p>
      <p class="lib-connect-acts">${connect.page ? `<a class="button-link" href="${esc(connect.page)}" target="_blank" rel="noopener noreferrer">Open the page again</a> ` : ''}<button type="button" class="ghost" data-lib="connect-cancel">Cancel</button> <span class="lib-connect-wait" aria-live="polite">Waiting for you to approve. The code ends after 15 minutes.</span></p>`)
  }
  if (account?.linked && !account.refused) {
    const who = account.name || connect?.name
    return box(`<p class="lib-register-lead">Connected to ${esc(host)}${who ? ` as <b>${esc(who)}</b>` : ''}, ${esc(whereOf(account.team ?? connect?.team))}. Your lessons go to your account once ${esc(host)} answers.</p><p class="lib-connect-acts">${unlinkPart(account, host)}</p>`)
  }
  if (c === 'connected') return box(`<p class="lib-register-lead" aria-live="polite">Connected to ${esc(host)}${connect.name ? ` as <b>${esc(connect.name)}</b>` : ''}, ${esc(whereOf(connect.team))}. Your lessons go to your account now.</p>`)
  const note = c === 'denied' ? `The link was denied on ${host}. Nothing was saved.`
    : c === 'expired' ? 'The code ended before it was approved. Nothing was saved.'
      : c === 'failed' ? `Could not connect: ${connect.error || 'no answer'}`
        : account?.linked && account.refused ? `This computer was linked to ${host}, but it no longer takes this computer's link. Connect it again.` : ''
  const again = c === 'denied' || c === 'expired' || c === 'failed' || account?.refused
  return box(`${note ? `<p class="lib-connect-note" role="status">${esc(note)}</p>` : ''}<p class="lib-register-lead">${esc(lead)}</p>
      <p class="lib-connect-acts">${connectButton(again ? 'Connect again' : `Connect to ${host}`)} <span class="lib-connect-hint">No account yet? The page that opens makes a free one with GitHub.</span></p>
      ${terminalWay()}`)
}
/** With the account: one quiet line under the rewards that says who is connected, with Disconnect. */
export function accountLine(account = S.account) {
  if (account?.connected !== true) return ''
  const host = account.board || 'code.widal.com'
  return `<div class="lib-account"><i class="lib-dot" aria-hidden="true"></i><span>Connected to ${esc(host)}${account.name ? ` as <b>${esc(account.name)}</b>` : ''}, ${esc(whereOf(account.team))}.</span> ${unlinkPart(account, host)}</div>`
}

/** The button to the next lesson, or nothing when every open lesson is learned. */
function nextButton(next, n) {
  return next ? `<button type="button" class="primary lib-go" data-lesson="${esc(next.id)}">${n ? 'Go on with' : 'Start with'}: ${esc(next.title)}</button>` : ''
}
// The rewards strip at the top of the lessons, for a person with the account: the rank and how far to the
// next one with the button to the next lesson, the streak, and the badges. A click on a badge says how it is
// earned, in the line below them. Until the first thing is earned it is one quiet line, not a strip of zeros.
// It is the one progress line of the lessons: the line below it shows only without the account.
function rewardsStrip(all, done) {
  const n = all.filter((l) => done.has(l.id)).length
  const rank = currentRank()
  const days = activeDays()
  const streak = streakOf(days)
  const badges = badgesOf({ curriculum: S.data?.curriculum, learned: done, days, decisions: decisions(), notesRead: localGet('library-notes-read') === '1' })
  const got = badges.filter((b) => b.earned).length
  const go = nextButton(nextLesson(openLessons(all), done), n)
  if (!n && !streak.days && !got && !rank.level) {
    return `<section class="lib-progress lib-rewards-quiet" aria-label="Your streak">${pixelIcon('flame')}<span>Learn a lesson or answer a decision to start a streak. Kept on your account on ${esc(S.account.board || 'code.widal.com')}.</span>${go}</section>`
  }
  const shown = badges.find((b) => b.id === S.badge)
  const goal = badges.find((b) => !b.earned)
  const say = shown ? `<b>${esc(shown.title)}.</b> ${shown.earned ? 'Earned.' : esc(shown.how)}` : goal ? `${got} of ${badges.length} badges. Next: <b>${esc(goal.title)}.</b> ${esc(goal.how)}` : `All ${badges.length} badges earned.`
  const pct = Math.round(rank.part * 100)
  const streakSay = streak.days ? `${streak.days === 1 ? 'day' : 'days'} in a row${streak.today ? '' : '. Learn a lesson or answer a decision today to keep it'}` : 'days in a row. Learn a lesson or answer a decision to start one'
  return `<section class="lib-rewards" aria-label="Your rank, streak and badges">
    ${isClean() ? '' : S.portrait ? `<canvas class="lib-mage" data-mage width="38" height="42" aria-hidden="true"></canvas>` : `<span class="lib-mage">${pixelIcon('hat', 4)}</span>`}
    <div class="lib-rank">
      <p class="lib-rank-name">${cleanIcon('rank', { hidden: true })}<b>${esc(rank.name)}</b> <span>rank ${rank.level} of ${TOP_LEVEL}</span></p>
      <span class="lib-bar" role="progressbar" aria-label="${esc(rank.next ? `Lessons to ${rank.next.name}` : 'Top rank')}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct}"><i style="width:${pct}%"></i></span>
      <p class="lib-rank-next">${rank.next ? `${rank.toNext} more ${rank.toNext === 1 ? 'lesson' : 'lessons'} to ${esc(rank.next.name)}.${isClean() ? '' : ' Your mages in the tower grow with your rank.'}` : 'The top rank: every lesson learned.'}</p>
      ${go}
    </div>
    <p class="lib-streak${streak.days ? ' is-on' : ''}" title="${esc(`${streak.days} ${streakSay}`)}">${pixelIcon('flame')}<b>${streak.days}</b><span>${esc(streakSay)}</span></p>
    <div class="lib-badges-box">
      <ul class="lib-badges" aria-label="${esc(`Badges, ${got} of ${badges.length} earned`)}">${badges.map((b) => `<li><button type="button" id="lib-badge-${b.id}" class="lib-badge${b.earned ? ' is-earned' : ''}${S.badge === b.id ? ' is-shown' : ''}" data-lib="badge" data-badge="${b.id}" title="${esc(`${b.title}: ${b.earned ? 'earned' : b.how}`)}" aria-label="${esc(`${b.title}, ${b.earned ? 'earned' : `not earned yet. ${b.how}`}`)}">${pixelIcon(b.icon)}</button></li>`).join('')}</ul>
      <p class="lib-badge-say" aria-live="polite">${say}</p>
    </div>
  </section>`
}
function lessonsList() {
  const all = lessonsOf(S.data?.curriculum)
  if (!all.length) return `<p class="lib-empty">${S.failed ? `The lessons could not be read: ${esc(S.failed)}` : 'Reading the lessons…'}</p>`
  const done = learned()
  const n = all.filter((l) => done.has(l.id)).length
  const next = nextLesson(openLessons(all), done)
  // One progress line: with the account the rewards strip is that line; without it, this box with the two
  // steps to the account.
  return `${connected() ? rewardsStrip(all, done) + accountLine() : ''}${connected() ? '' : `<div class="lib-progress">
      ${n ? `<span class="lib-bar big" aria-hidden="true"><i style="width:${Math.round((n / all.length) * 100)}%"></i></span>` : ''}
      <span>${n} of ${all.length} lessons learned.${S.account?.linked ? ' Kept on this computer until the board answers.' : ' Your progress is kept on this computer only.'}</span>
      ${nextButton(next, n)}
      ${connectBox()}
    </div>`}
    ${(S.data.curriculum.tracks || []).map((t) => `<section class="lib-track">
      <h3>${esc(t.title)} <span>${t.lessons.length} lessons, about ${t.lessons.reduce((a, l) => a + (l.minutes || 0), 0)} min</span></h3>
      ${trackBar(t, all, done)}
      <p class="lib-intro">${esc(t.intro)}</p>
      <ol class="lib-cards">${all.filter((l) => l.track === t || l.track.id === t.id).map((l) => lessonCard(l, all, done, next)).join('')}</ol>
    </section>`).join('')}${courseBand()}`
}
/** How far the person is in one track: a bar and "3 of 7 learned", or the lock of a track that needs the account. */
export function trackBar(t, all, done, account = S.account) {
  const mine = all.filter((l) => l.track === t || l.track?.id === t.id)
  if (!mine.length) return ''
  if (needsAccount(mine[0], account)) return `<p class="lib-track-bar is-gated">${pixelIcon('lock', 1.5)}<span>${FREE_NOTE}</span></p>`
  const n = mine.filter((l) => done.has(l.id)).length
  const pct = Math.round((n / mine.length) * 100)
  return `<p class="lib-track-bar${n === mine.length ? ' is-done' : ''}"><span class="lib-bar" role="progressbar" aria-label="${esc(`${t.title}: ${n} of ${mine.length} lessons learned`)}" aria-valuemin="0" aria-valuemax="${mine.length}" aria-valuenow="${n}"><i style="width:${pct}%"></i></span><span>${n === mine.length ? `${pixelIcon('star', 1.5)} All ${mine.length} learned` : `${n} of ${mine.length} learned`}</span></p>`
}
/**
 * One calm line under the lessons: Mihail Eric's next live course, with a button to his courses in Courses
 * and reading. Nothing until the courses are read.
 */
export function courseBand(feed = S.courses) {
  const list = Array.isArray(feed?.courses) ? feed.courses.filter((x) => safeUrl(x?.url) && x.title) : []
  const c = list.find((x) => x.nextCohort) || list[0]
  if (!c) return ''
  const when = c.nextCohort ? cohortText(c.nextCohort) : ''
  return `<aside class="lib-band" aria-label="Courses by Mihail Eric">
      <p class="lib-band-text"><span class="lib-band-kind">Go further</span> <b>${esc(c.title)}</b>, ${esc(c.format ? `a ${c.format}` : 'a live course')} by ${esc(c.teacher || 'Mihail Eric')} on ${esc(c.where || 'Maven')}${when ? `. Next cohort ${esc(when)}` : ''}.</p>
      <button type="button" class="ghost" data-lib="courses">See his courses</button>
    </aside>`
}
function lessonView(id) {
  const all = lessonsOf(S.data?.curriculum)
  // Until the lessons are read, a lesson's address waits for them; an id that is not a lesson shows the list.
  if (!all.length) return `<p class="lib-empty">${S.failed ? `The lessons could not be read: ${esc(S.failed)}` : 'Reading the lesson…'}</p>`
  const l = all.find((x) => x.id === id)
  if (!l) { S.lesson = null; syncUrl(false); return lessonsList() }
  return lessonPage(l, all, learned(), S.account, S.lessonBack === 'shelf' ? 'practice' : S.lessonBack === 'reading' ? 'reading' : 'lessons')
}
const backButton = (back) => `<button type="button" class="ghost lib-back" data-lib="back">${back === 'practice' ? 'Back to practice on your work' : back === 'reading' ? 'Back to courses and reading' : 'Back to all lessons'}</button>`
const lessonFoot = (prev, next) => `<nav class="lib-lesson-foot" aria-label="Other lessons">
      ${prev ? `<button type="button" class="ghost" data-lesson="${esc(prev.id)}">Before: ${esc(prev.title)}</button>` : '<span></span>'}
      ${next ? `<button type="button" class="ghost" data-lesson="${esc(next.id)}">Next: ${esc(next.title)}</button>` : ''}
    </nav>`
/**
 * One lesson. A lesson that needs the account shows its title, what its track teaches and the lock, and
 * none of its text: no summary, no steps, no links and no Mark as learned. `back` is 'practice' when the
 * lesson was opened from a practice card, or 'reading' from the reading list, so its Back button goes there.
 * `reading` is the reading list, whose pages that fit the lesson go under Read more.
 */
export function lessonPage(l, all, done, account = S.account, back = 'lessons', reading = readingOf(), answers = S.answers) {
  const at = all.findIndex((x) => x.id === l.id)
  const prev = all[at - 1], next = all[at + 1]
  if (needsAccount(l, account)) {
    return `<article class="lib-lesson is-gated">
    <div class="lib-main">
      ${backButton(back)}
      <p class="lib-crumb">${esc(l.track.title)} · lesson ${l.n} of ${l.of}${l.minutes ? ` · about ${l.minutes} min` : ''}</p>
      <h2 class="lib-lesson-title" tabindex="-1">${esc(l.title)}</h2>
      <div class="lib-gate">
        <p>${pixelIcon('lock')} <b>${FREE_NOTE}.</b> Only the Basics track is open without an account. The account is free and opens every lesson.</p>
        ${connectBox(account, 'Connect this computer to your free account:')}
      </div>
      ${l.track.intro ? `<h4>What the ${esc(l.track.title)} track teaches</h4><p class="lib-intro">${esc(l.track.intro)}</p>` : ''}
      ${l.courseTopic ? `<p class="lib-topic"><b>Course topic</b> ${esc(l.courseTopic)}</p>` : ''}
    </div>
    ${lessonFoot(prev, next)}
  </article>`
  }
  const lock = lockedBy(l, done, all)
  const links = (l.links || []).filter((k) => safeUrl(k.url))
  // The lesson's own links, then the pages of the reading list that fit it.
  const more = readingFor(l.id, reading, links)
  // The reading on the left; on the right what goes with it: the mark, the board, the course topic and the links.
  return `<article class="lib-lesson">
    <div class="lib-main">
      ${backButton(back)}
      <p class="lib-crumb">${esc(l.track.title)} · lesson ${l.n} of ${l.of}${l.minutes ? ` · about ${l.minutes} min` : ''}${done.has(l.id) ? ' · <b class="lib-ok">learned</b>' : ''}</p>
      <h2 class="lib-lesson-title" tabindex="-1">${esc(l.title)}</h2>
      ${lock.length ? `<p class="lib-locked"><b>Best after</b> ${esc(words(lock))}. You can read it now; it makes more sense after ${lock.length === 1 ? 'that one' : 'those'}.</p>` : ''}
      <p class="lib-summary">${esc(l.summary)}</p>
      ${(l.steps || []).length ? `<h4>Try it</h4><ol class="lib-steps">${l.steps.map((x) => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
      ${S.cheer === l.id ? cheer(l, all, done) : ''}
      ${quizPart(l, answers)}
    </div>
    <div class="lib-side">
      ${learnBox(l, done, account, answers)}
      ${l.onTheBoard ? `<aside class="lib-board"><h4>On your board</h4><p>${esc(l.onTheBoard)}</p></aside>` : ''}
      ${l.courseTopic ? `<p class="lib-topic"><b>Course topic</b> ${esc(l.courseTopic)}</p>` : ''}
      ${links.length || more.length ? `<h4>Read more</h4><ul class="lib-links">${links.map((k) => `<li><a href="${esc(k.url)}" target="_blank" rel="noopener noreferrer">${esc(k.title || k.url)}</a> <span>${esc(host(k.url))}</span></li>`).join('')}${more.map((r) => `<li><a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a> <span>${esc(r.by || host(r.url))}</span></li>`).join('')}</ul>` : ''}
    </div>
    ${lessonFoot(prev, next)}
  </article>`
}
// ---- the questions of a lesson, Explain it back, and the celebration when a lesson is learned
/**
 * What the side of a lesson says about learning it: learned (kept on the account, or with Mark as not
 * learned), or how many questions pass, a button to them, and Mark as learned by hand, which says that the
 * questions are the real way.
 */
export function learnBox(l, done, account = S.account, answers = S.answers) {
  if (done.has(l.id) && keptOnAccount(l.id, account)) return `<p class="lib-learn is-done is-kept"><b>Learned.</b> Your account keeps it on every computer.</p>`
  if (done.has(l.id)) return `<button type="button" class="lib-learn is-done" data-lib="learn" data-lesson-id="${esc(l.id)}" aria-pressed="true">Learned. Mark as not learned</button>`
  const qs = (l.questions || []).length
  if (!qs) return `<button type="button" class="lib-learn primary" data-lib="learn" data-lesson-id="${esc(l.id)}" aria-pressed="false">Mark as learned</button>`
  const got = passedOf(l, answers?.results?.[l.id])
  return `<div class="lib-learn-box">
      <p class="lib-learn-count"><b>${got} of ${qs}</b> questions passed</p>
      <span class="lib-bar" aria-hidden="true"><i style="width:${Math.round((got / qs) * 100)}%"></i></span>
      <button type="button" class="primary lib-learn-go" data-lib="to-quiz">${got ? 'Go on with the questions' : 'Answer the questions'}</button>
      <p class="lib-learn-note">The questions are the real way to learn it: when each one passes, the lesson counts as learned on its own.</p>
      <button type="button" class="ghost lib-learn-hand" data-lib="learn" data-lesson-id="${esc(l.id)}" aria-pressed="false">Mark as learned without the questions</button>
    </div>`
}
// The words over a grade, by its score, kind at every score.
const GRADE_SAYS = ['Not yet. Read the lesson again, then try once more.', 'On the way. Some of it is there.', 'Passed. Most of it is there.', 'Full marks. You have it.']
/** One grade: the score as three marks, what was right, what is missing, the hint, what next, and the key points. */
export function gradeView(r, key = '') {
  if (!r) return ''
  const score = Math.max(0, Math.min(3, Number(r.score) || 0))
  const kind = score >= 3 ? 'is-full' : score >= PASS ? 'is-pass' : score >= 1 ? 'is-near' : 'is-miss'
  const list = (items, cls) => `<ul class="${cls}">${items.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>`
  return `<div class="lib-grade ${kind}" role="status">
      <p class="lib-grade-head"><span class="lib-dots" role="img" aria-label="${esc(`Score ${score} of 3`)}">${[1, 2, 3].map((i) => `<i${i <= score ? ' class="on"' : ''}></i>`).join('')}</span><b>${esc(GRADE_SAYS[score])}</b>${r.at ? ` <span class="lib-grade-when">${esc(since(r.at))}</span>` : ''}</p>
      ${r.right?.length ? `<p class="lib-grade-k">What you got</p>${list(r.right, 'lib-grade-right')}` : ''}
      ${r.missing?.length ? `<p class="lib-grade-k">What is missing</p>${list(r.missing, 'lib-grade-missing')}` : ''}
      ${r.hint ? `<p class="lib-grade-hint"><b>Hint</b> ${esc(r.hint)}</p>` : ''}
      ${r.next ? `<p class="lib-grade-next">${esc(r.next)}</p>` : ''}
      ${r.points?.length ? `<details class="lib-grade-points"${key ? ` data-open-key="pts-${esc(key)}"` : ''}><summary>What a full answer covers</summary>${list(r.points, '')}</details>` : ''}
    </div>`
}
const draftKey = (lessonId, q) => `${lessonId}|${q}`
/** One answer box: the text typed so far, and the button that sends it to be graded. */
function answerForm(l, q, last, { rows = 3, label = 'Your answer', place = 'Your answer, in your own words' } = {}) {
  const key = draftKey(l.id, q.id)
  const busy = S.grading === key
  const id = `lib-ans-${l.id}-${q.id}`
  return `<form class="lib-answer" data-answer-lesson="${esc(l.id)}" data-answer-q="${esc(q.id)}">
      <label class="sr" for="${esc(id)}">${esc(label)}</label>
      <textarea id="${esc(id)}" name="answer" rows="${rows}" maxlength="2000" placeholder="${esc(place)}"${busy ? ' readonly' : ''}>${esc(S.drafts[key] || '')}</textarea>
      <p class="lib-answer-row"><button type="submit" class="${last && last.score >= PASS ? 'ghost' : 'primary'}"${busy || (S.grading && !busy) ? ' disabled' : ''}>${busy ? 'Checking…' : last ? 'Check again' : 'Check my answer'}</button>${busy ? '<span class="lib-answer-wait" aria-live="polite">Your Claude Code reads it with Claude Haiku. This takes a few seconds.</span>' : ''}</p>
    </form>`
}
/** The line on what the grading costs and where the answer goes, with today's calls and cost. */
export function aiNote(answers = S.answers) {
  const t = answers?.today || { calls: 0, cost: 0 }
  const left = Number.isFinite(answers?.left) ? answers.left : null
  const off = answers && answers.perHour === 0
  if (off) return 'Grading is turned off on this computer (ARETUZA_UI_LIBRARY_PER_HOUR is 0). You can still mark a lesson as learned by hand.'
  return `Your own Claude Code grades each answer with Claude Haiku, about a tenth of a cent per answer. Only the question, its key points and your answer go to it, nowhere else. The board keeps the last result of each question, not your answer. Today: ${t.calls} ${t.calls === 1 ? 'call' : 'calls'}, $${(t.cost || 0).toFixed(3)}${left != null ? `; ${left} of ${answers.perHour} left this hour` : ''}.`
}
/**
 * The questions of a lesson, each with its last grade and a box to answer, then Explain it back. A lesson
 * without questions shows nothing here.
 */
export function quizPart(l, answers = S.answers) {
  const qs = l.questions || []
  if (!qs.length) return ''
  const res = answers?.results?.[l.id] || {}
  const got = passedOf(l, res)
  return `<section class="lib-quiz" id="lib-quiz" aria-labelledby="lib-quiz-title">
      <h4 id="lib-quiz-title" tabindex="-1">Check what you learned <span>${got} of ${qs.length} passed</span></h4>
      <p class="lib-quiz-lead">Answer in your own words; there is no need to match the text. A score of ${PASS} of 3 passes, and when every question passes, the lesson counts as learned.</p>
      <ol class="lib-qs">${qs.map((q, i) => {
        const last = res[q.id]
        const state = last ? (last.score >= PASS ? 'is-passed' : 'is-tried') : 'is-new'
        return `<li class="lib-q ${state}" id="${esc(`q-${q.id}`)}">
        <p class="lib-q-ask"><span class="lib-q-n" aria-hidden="true">${last && last.score >= PASS ? pixelIcon('star', 1.25) : i + 1}</span><span>${esc(q.ask)}</span></p>
        ${gradeView(last, draftKey(l.id, q.id))}
        ${last && last.score >= PASS && S.grading !== draftKey(l.id, q.id) ? `<details class="lib-again" data-open-key="${esc(`again-${draftKey(l.id, q.id)}`)}"><summary>Answer again</summary>${answerForm(l, q, last)}</details>` : answerForm(l, q, last)}
      </li>`
      }).join('')}</ol>
      ${l.explain ? `<section class="lib-explain" aria-labelledby="lib-explain-title">
        <h4 id="lib-explain-title">Explain it back</h4>
        <p class="lib-quiz-lead">Tell the whole lesson in your own words, as you would to a colleague. It is graded the same way, against the lesson's key points. It does not count for learned; it shows what stuck.</p>
        ${gradeView(res.explain, draftKey(l.id, 'explain'))}
        ${answerForm(l, { id: 'explain' }, res.explain, { rows: 5, label: 'Your explanation', place: 'This lesson is about…' })}
      </section>` : ''}
      <p class="lib-ai-note">${esc(aiNote(answers))}</p>
    </section>`
}
/**
 * The short celebration when the questions made a lesson learned: a line with a few stars, the new rank when
 * it went up, and the next lesson. The stars move once, briefly, and not at all with reduced motion.
 */
export function cheer(l, all, done, account = S.account, rankBefore = S.cheerRank) {
  const n = all.filter((x) => done.has(x.id)).length
  const rank = rankWith(account, n)
  const up = account?.connected === true && rankBefore != null && rank.level > rankBefore
  const next = nextLesson(openLessons(all), done)
  return `<div class="lib-cheer" role="status">
      <span class="lib-cheer-stars" aria-hidden="true">${isClean() ? icon('passed', { size: 22, hidden: true }) : `${pixelIcon('star', 2)}${pixelIcon('star', 1.5)}${pixelIcon('star', 2)}`}</span>
      <p><b>Lesson learned.</b> Every question passed. ${n} of ${all.length} lessons learned${up ? `, and you are now ${esc(rank.name)}` : ''}.</p>
      ${next ? `<button type="button" class="primary" data-lesson="${esc(next.id)}">Next: ${esc(next.title)}</button>` : ''}
    </div>`
}
function notesView() {
  const notes = S.data?.fieldNotes || []
  const on = S.hooks.summariesOn?.()
  const intro = `<p class="lib-lead">Lessons drawn from what your own sessions did. Claude Haiku writes one with a session's summary when its work so far teaches something you can reuse, such as a mistake to avoid or a step that saved time. The newest lesson of each session is kept, at most 50. They stay on this Mac.</p>`
  if (!S.data) return `${intro}<p class="lib-empty">Reading the field notes…</p>`
  if (notes.length) localSet('library-notes-read', '1') // for the badge of the first field note read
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
// Practice on your work: a card for each thing to try on a session that runs now, then the Reading part.
function practiceView() {
  const on = S.hooks.summariesOn?.()
  const title = `<h2 class="lib-part-title" id="lib-practice-title" tabindex="-1">Practice on your work${S.data ? ` <span>${practiceItems().length}</span>` : ''}</h2>`
  const lead = `<p class="lib-lead">Things to try on the sessions that run now, each with the lesson it practices. They come from your sessions' summaries, where Claude Haiku picks a lesson and one thing to try, and from what the board sees, such as a failing check, a full context window or a cache about to run out. Done hides a card for ${PRACTICE_DONE_DAYS} days${connected() ? ' and counts for your streak' : ''}.</p>`
  if (!S.data) return `<section class="lib-practice" aria-labelledby="lib-practice-title">${title}${lead}<p class="lib-empty">Reading what to practice…</p></section>`
  const items = practiceItems()
  const all = lessonsOf(S.data.curriculum)
  const cards = items.length
    ? `<ul class="lib-tries">${items.map((p) => practiceCard(p, all)).join('')}</ul>`
    : `<p class="lib-empty">Nothing to practice right now. ${on ? 'A card comes when a session gives a chance to practice a lesson: with its next summary, or when the board sees something such as a failing check.' : 'Summaries are off, so only what the board sees gives cards. Turn them on with the Summaries button in the top bar for more.'}</p>`
  return `<section class="lib-practice" aria-labelledby="lib-practice-title">${title}${lead}${cards}</section>`
}

// ---- Courses and reading
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
const dayParts = (v) => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || '')); return m ? { y: +m[1], m: +m[2], d: +m[3] } : null }
/** A cohort's dates in words: "Jan 11 to Feb 5, 2027", or "Starts Jan 11, 2027" without an end. Empty without a start. */
export function cohortText(c) {
  const a = dayParts(c?.starts), b = dayParts(c?.ends)
  if (!a || a.m < 1 || a.m > 12) return ''
  if (!b || b.m < 1 || b.m > 12) return `Starts ${MONTHS[a.m - 1]} ${a.d}, ${a.y}`
  return `${MONTHS[a.m - 1]} ${a.d}${a.y === b.y ? '' : `, ${a.y}`} to ${MONTHS[b.m - 1]} ${b.d}, ${b.y}`
}
/** A price in words: "$2,100". Empty without one. */
export function priceText(p) {
  const n = Number(p?.amount)
  if (!Number.isFinite(n) || typeof p?.currency !== 'string') return ''
  try { return new Intl.NumberFormat('en-US', { style: 'currency', currency: p.currency, maximumFractionDigits: n % 1 ? 2 : 0 }).format(n) } catch { return `${n} ${p.currency}` }
}
/** A line that ends as a sentence does. */
const sentence = (t) => (t && !/[.!?]$/.test(t) ? `${t}.` : t || '')
/** The courses: from the board's server, or nothing until it answered. */
const coursesOf = () => (Array.isArray(S.courses?.courses) ? S.courses.courses : [])
/** One course of Mihail Eric's: what it is, when, the price when known, and a button to its page. */
export function courseCard(c) {
  const url = safeUrl(c?.url)
  if (!url || !c.title) return ''
  const when = c.nextCohort ? cohortText(c.nextCohort) : ''
  const price = priceText(c.price)
  const facts = [when ? `<span><b>Next cohort</b> ${esc(when)}</span>` : '', price ? `<span><b>Price</b> ${esc(price)}</span>` : ''].filter(Boolean)
  return `<li class="lib-course">
      <p class="lib-course-kind">${esc([c.format, c.where ? `on ${c.where}` : ''].filter(Boolean).join(' '))}</p>
      <h4 class="lib-course-title">${esc(c.title)}</h4>
      ${c.summary ? `<p class="lib-course-sum">${esc(sentence(c.summary))}</p>` : ''}
      <p class="lib-course-when">${facts.length ? facts.join('') : '<span>No date or price listed yet.</span>'}</p>
      <a class="lib-course-go" href="${esc(url)}" target="_blank" rel="noopener noreferrer">See the course on ${esc(c.where || host(url))}</a>
    </li>`
}
/** Mihail Eric's courses on Maven and his free resources, with the credit to him. */
export function coursesPart(feed = S.courses) {
  const courses = Array.isArray(feed?.courses) ? feed.courses : []
  const free = (Array.isArray(feed?.resources) ? feed.resources : []).filter((r) => safeUrl(r?.url) && r.title)
  const title = '<h2 class="lib-part-title" id="lib-courses-title" tabindex="-1">Courses by Mihail Eric</h2>'
  const lead = `<p class="lib-lead">Mihail Eric teaches CS146S, The Modern Software Developer, at Stanford University. The lessons in this Library follow its topics and order. He also teaches live courses on Maven, for one person and for whole teams.</p>`
  if (!feed) return `<section class="lib-courses" aria-labelledby="lib-courses-title">${title}${lead}<p class="lib-empty">Reading the courses…</p></section>`
  const from = feed.from && feed.from !== 'shipped' ? `The list comes from ${esc(feed.from)}, which reads his public pages on Maven every day.` : 'This is the list that ships with Aretuza.Code. The newest one comes from code.widal.com once it can be reached.'
  return `<section class="lib-courses" aria-labelledby="lib-courses-title">${title}${lead}
    ${courses.length ? `<ul class="lib-course-list">${courses.map(courseCard).join('')}</ul>` : ''}
    ${free.length ? `<h4 class="lib-free-title">Free from him</h4><ul class="lib-links lib-free">${free.map((r) => `<li><a href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a> <span>${esc(host(r.url))}</span>${r.summary ? `<p>${esc(r.summary)}</p>` : ''}</li>`).join('')}</ul>` : ''}
    <p class="lib-source">${from}</p>
  </section>`
}
const LEVELS = [['basics', 'Basics'], ['practice', 'Practice'], ['advanced', 'Advanced']]
/** The public reading that ships with the tool. */
const readingOf = (data = S.data) => (Array.isArray(data?.reading?.resources) ? data.reading.resources : [])
/** The pages of the reading list that fit a lesson, without the ones the lesson links already. */
export function readingFor(id, resources = readingOf(), links = []) {
  const have = new Set(links.map((k) => String(k.url).replace(/\/+$/, '')))
  return resources.filter((r) => Array.isArray(r.lessons) && r.lessons.includes(id) && safeUrl(r.url) && !have.has(r.url.replace(/\/+$/, '')))
}
/** One page of the reading list: its link, who wrote it, why to read it, and the lessons it fits. */
export function readingItem(r, all = [], account = S.account) {
  const fits = (r.lessons || []).map((id) => all.find((l) => l.id === id)).filter(Boolean)
  const meta = [r.by, r.kind, r.published, host(r.url)].filter(Boolean).join(' · ')
  return `<li class="lib-read-item">
      <a class="lib-read-link" href="${esc(r.url)}" target="_blank" rel="noopener noreferrer">${esc(r.title)}</a>
      <p class="lib-read-meta">${esc(meta)}</p>
      ${r.why ? `<p class="lib-read-why">${esc(r.why)}</p>` : ''}
      ${fits.length ? `<p class="lib-read-fits"><span>Fits</span>${fits.map((l) => `<button type="button" class="lib-chip" data-lesson="${esc(l.id)}" data-from="reading">${needsAccount(l, account) ? pixelIcon('lock', 1.5) : ''}${esc(l.title)}</button>`).join('')}</p>` : ''}
    </li>`
}
/** The reading list by level. */
export function readingPart(resources = readingOf(), all = lessonsOf(S.data?.curriculum)) {
  const title = `<h2 class="lib-part-title" id="lib-read-title">Reading <span>${resources.length}</span></h2>`
  const lead = '<p class="lib-lead">Public articles, docs and guides by others, picked to read more on the lessons, from the basics to running many agents. Each one names the lessons it fits, and each lesson lists them under Read more.</p>'
  if (!S.data) return `<section class="lib-read" aria-labelledby="lib-read-title">${title}<p class="lib-empty">Reading the list…</p></section>`
  return `<section class="lib-read" aria-labelledby="lib-read-title">${title}${lead}${LEVELS.map(([id, name]) => {
    const items = resources.filter((r) => r.level === id && safeUrl(r.url))
    return items.length ? `<section class="lib-read-group"><h4>${esc(name)} <span>${items.length}</span></h4><ul class="lib-read-list">${items.map((r) => readingItem(r, all)).join('')}</ul></section>` : ''
  }).join('')}</section>`
}
function readingView() {
  return `${coursesPart()}${readingPart()}${notesPart()}`
}
// Your notes: the person's own notes and their notes on talks, private to this Mac, at the foot of Courses and reading.
function notesPart() {
  const shelf = S.data?.shelf
  const { notes, talks } = shelfParts(shelf)
  const where = [shelf?.dir || '~/.aretuza/library/shelf', shelf?.talks?.dir || '~/.aretuza/library/talks']
  const banner = `<p class="lib-private-box"><b>Private to this Mac.</b> Your own notes, in ${esc(where[0])}, and your notes on talks, in ${esc(where[1])}. The board reads them only to show them here, and never sends them anywhere: not to a model, not to the Ask bar, not to a team board.</p>`
  const head = `<h2 class="lib-part-title">Your notes <span>${notes.length + talks.length}</span></h2>`
  if (!notes.length && !talks.length) return `<section class="lib-reading">${head}${banner}<p class="lib-empty">No notes yet. Put your own notes in that folder as markdown files, with an index.json that lists them, and they show here. Notes on talks go in the talks folder the same way.</p></section>`
  const kinds = [...new Set(notes.map((i) => i.kind || 'other'))].sort((a, b) => (Object.keys(KINDS).indexOf(a) + 99) % 99 - (Object.keys(KINDS).indexOf(b) + 99) % 99)
  // The notes by kind, then the talks under their own heading.
  return `<section class="lib-reading">${head}${banner}${kinds.map((k) => shelfGroup(KINDS[k] || (k === 'other' ? 'Other' : k[0].toUpperCase() + k.slice(1)), notes.filter((i) => (i.kind || 'other') === k), 'data-shelf')).join('')}${talks.length ? shelfGroup('Talks', talks, 'data-talk') : ''}</section>`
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
    <button type="button" class="ghost lib-back" data-lib="back-shelf">Back to courses and reading</button>
    <p class="lib-crumb">${esc([KINDS[kind]?.replace(/s$/, '') || kind, item.date].filter(Boolean).join(' · '))}${kind || item.date ? ' · ' : ''}<b class="lib-private">private to this Mac</b></p>
    <h2 class="lib-lesson-title" tabindex="-1">${esc(title)}</h2>
    ${talk && source ? `<p class="lib-doc-source">${esc(source)}</p>` : ''}
    ${d?.error ? `<p class="lib-empty">${esc(d.error)}</p>` : d ? `<div class="md lib-md">${noVideoLinks(mdToHtml(text))}</div>` : '<p class="lib-empty">Reading…</p>'}
  </article>`
}
function body() {
  if (S.view === 'notes') return notesView()
  if (S.view === 'shelf') return practiceView()
  if (S.view === 'reading') return S.shelf ? docView() : readingView()
  // The credit for the course stands at the foot of the lessons and of each lesson.
  const foot = S.data?.curriculum ? `<p class="lib-foot">${credit()}</p>` : ''
  return `${S.lesson ? lessonView(S.lesson) : lessonsList()}${foot}`
}
function render() {
  const el = root()
  if (!el) return
  const where = S.view === 'lessons' ? `lessons-${S.lesson || 'all'}` : S.view === 'reading' ? `reading-${S.shelf ? `${S.from}-${S.shelf}` : 'all'}` : S.view
  const html = `${head()}<div class="lib-body" id="lib-body" role="tabpanel" aria-labelledby="lib-tab-${S.view}" data-scroll="lib-${esc(where)}" tabindex="-1">${body()}</div>`
  if (html === S.html) return
  S.html = html
  // A box being typed in keeps its text (S.drafts), the focus and the place of the cursor.
  const a = document.activeElement
  const caret = a && el.contains(a) && /^(TEXTAREA|INPUT)$/.test(a.tagName) && a.id ? { id: a.id, from: a.selectionStart, to: a.selectionEnd, top: a.scrollTop } : null
  keep(el, () => { el.innerHTML = html })
  if (caret) {
    const b = document.getElementById(caret.id)
    if (b) { if (document.activeElement !== b) b.focus({ preventScroll: true }); try { b.setSelectionRange(caret.from, caret.to) } catch {} b.scrollTop = caret.top }
  }
  // The person's own mage in the rewards strip, drawn by the tower at their rank.
  for (const c of el.querySelectorAll('canvas[data-mage]')) {
    try { S.portrait(c, { level: currentRank().level }) } catch { S.portrait = null }
  }
  // An address that names a part further down the page scrolls there once that part is drawn with its data.
  if (S.scrollTo && S.data) {
    const t = el.querySelector(S.scrollTo)
    if (t) { S.scrollTo = null; requestAnimationFrame(() => t.scrollIntoView({ block: 'start' })) }
  }
  const l = S.view === 'lessons' && S.lesson ? lessonsOf(S.data?.curriculum).find((x) => x.id === S.lesson) : null
  const part = { lessons: 'Lessons', shelf: 'Practice on your work', reading: S.part === 'reading' ? 'Reading' : 'Courses and reading', notes: 'Field notes' }[S.view]
  document.title = `${l ? l.title : part} · Library · Aretuza.Code`
}
// The page scrolls as a whole.
const scroller = () => document.scrollingElement || document.documentElement
/** Puts the address of the place that shows in the browser's address bar, as a new entry or in place. */
function syncUrl(push = true) {
  if (!S.page || typeof history === 'undefined') return
  const want = pathOf({ view: S.view, lesson: S.lesson, part: S.part })
  if (location.pathname === want && !location.hash) return
  try { history[push ? 'pushState' : 'replaceState']({ library: want }, '', want) } catch {}
}
function go(change, focus, { push = true } = {}) {
  Object.assign(S, change)
  if (S.view !== 'reading') S.part = null
  syncUrl(push)
  render()
  if (focus) root()?.querySelector(focus)?.focus({ preventScroll: true })
}
// `from` is 'practice' for a lesson opened from a practice card: its Back button then goes to the cards.
// A lesson opened from another lesson keeps where Back goes.
function openLesson(id, from) {
  if (!S.lesson && S.view === 'lessons') S.listScroll = scroller().scrollTop
  if (from === 'practice') { S.practiceScroll = scroller().scrollTop; S.lessonBack = 'shelf' }
  else if (from === 'reading') { S.practiceScroll = scroller().scrollTop; S.lessonBack = 'reading' }
  else if (!S.lesson || S.view !== 'lessons') S.lessonBack = null
  if (S.cheer !== id) S.cheer = null
  go({ view: 'lessons', lesson: id }, '.lib-lesson-title')
  scroller().scrollTop = 0
}
function backToLessons() {
  const was = S.lesson
  S.cheer = null
  if (S.lessonBack === 'shelf' || S.lessonBack === 'reading') {
    const view = S.lessonBack
    S.lessonBack = null
    go({ view, lesson: null, shelf: null })
    scroller().scrollTop = S.practiceScroll
    root()?.querySelector(`${view === 'shelf' ? '.lib-try-lesson' : '.lib-chip'}[data-lesson="${CSS.escape(was || '')}"]`)?.focus({ preventScroll: true })
    return
  }
  go({ lesson: null })
  scroller().scrollTop = S.listScroll
  root()?.querySelector(`.lib-card[data-lesson="${CSS.escape(was || '')}"]`)?.focus({ preventScroll: true })
}
// Done on a practice card: hidden for PRACTICE_DONE_DAYS days, and counted as a decision answered.
function practiceDoneClick(id) {
  if (!/^[0-9a-f]{12}$/.test(String(id))) return
  const items = practiceItems()
  const at = items.findIndex((p) => p.id === id)
  localSet('library-practice-done', JSON.stringify(withDone(practiceDone(), id)))
  noteDecision() // a thing done on the person's own work counts for the streak, as a decision answered does
  S.hooks.changed?.()
  S.hooks.toast?.(`Done. This card stays hidden for ${PRACTICE_DONE_DAYS} days.`)
  // The focus goes to the card that took its place, else to the title of the cards.
  const dones = root()?.querySelectorAll('.lib-try [data-lib="done"]') || []
  ;(dones[Math.min(at, dones.length - 1)] || root()?.querySelector('#lib-practice-title'))?.focus?.({ preventScroll: true })
}
async function openDoc(id, from = 'shelf') {
  S.listScroll = scroller().scrollTop
  go({ shelf: id, from, doc: null }, '.lib-lesson-title', { push: false })
  scroller().scrollTop = 0
  try {
    const r = await fetch(`/api/library/${from === 'talks' ? 'talks' : 'shelf'}/${encodeURIComponent(id)}`)
    const j = await r.json()
    if (S.shelf !== id || S.from !== from) return
    S.doc = r.ok ? j : { error: j.error || 'This item could not be read.' }
  } catch { S.doc = { error: 'This item could not be read.' } }
  render()
}

// ---- grading, Ask the Library and Did I do it?, all through the board's own server
async function postJson(path, data) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
  let j = null
  try { j = await r.json() } catch {}
  if (!r.ok) throw new Error(j?.error || 'The sessions board did not answer. Is aretuza ui still running?')
  return j
}
/** Reads the last result of each question, and today's calls and cost. */
export async function loadAnswers() {
  try {
    const r = await fetch('/api/library/answers')
    if (r.ok) S.answers = await r.json()
  } catch {}
  render()
}
const takeSpend = (r) => { if (S.answers && r?.today) S.answers = { ...S.answers, today: r.today, left: Number.isFinite(r.left) ? r.left : S.answers.left } }
/** Sends one answer to be graded. When it passes the last question of the lesson, the lesson is learned. */
async function sendAnswer(form) {
  const lessonId = form.dataset.answerLesson, q = form.dataset.answerQ
  const key = draftKey(lessonId, q)
  const text = String(form.elements.answer?.value || '').trim()
  S.drafts[key] = form.elements.answer?.value || ''
  if (S.grading) return
  if (text.length < 12) { S.hooks.toast?.('Write a little more: a sentence or two in your own words.', true); form.elements.answer?.focus(); return }
  S.grading = key
  render()
  const all = lessonsOf(S.data?.curriculum)
  const rankBefore = currentRank().level
  try {
    const r = await postJson('/api/library/answer', { lesson: lessonId, question: q, answer: text })
    const results = S.answers?.results || {}
    const kept = { score: r.score, right: r.right, missing: r.missing, hint: r.hint, next: r.next, at: r.at, points: r.points }
    S.answers = { ...(S.answers || {}), results: { ...results, [lessonId]: { ...(results[lessonId] || {}), [q]: kept } } }
    takeSpend(r)
    S.grading = null
    if (r.score >= PASS) S.drafts[key] = ''
    const l = all.find((x) => x.id === lessonId)
    if (r.passed && l && !learned().has(lessonId)) {
      setLearned(lessonId, true)
      S.cheer = lessonId
      S.cheerRank = rankBefore
      S.hooks.toast?.(`Learned: ${l.title}`)
      sendLearned()
      S.hooks.changed?.()
      clearTimeout(S.cheerTimer)
      S.cheerTimer = setTimeout(() => { if (S.cheer === lessonId) { S.cheer = null; render() } }, 12000)
    } else if (q !== 'explain') S.hooks.toast?.(r.score >= PASS ? `Passed: ${r.passedCount} of ${r.of} questions` : 'Graded. Read what is missing, then try again.')
    render()
    // The grade is read out where it shows; the focus goes to it on the page.
    root()?.querySelector(S.cheer === lessonId ? '.lib-cheer' : `#${CSS.escape(`q-${q}`)} .lib-grade, .lib-explain .lib-grade`)?.scrollIntoView?.({ block: 'nearest', behavior: calm() ? 'auto' : 'smooth' })
  } catch (e) {
    S.grading = null
    render()
    S.hooks.toast?.(e.message, true)
  }
}
/** Whether motion is off: the system's reduced motion, or the board's Motion setting. */
const calm = () => { try { return matchMedia('(prefers-reduced-motion: reduce)').matches || document.body.dataset.motion === 'off' } catch { return true } }
/** Did I do it? on a practice card. */
async function checkCard(id) {
  const p = practiceItems().find((x) => x.id === id)
  if (!p || S.checking) return
  S.checking = id
  render()
  try {
    const r = await postJson('/api/library/check', { card: { session: p.session.id, lesson: p.lesson.id, signal: p.signal, at: p.at, try: p.try } })
    S.checks = { ...S.checks, [id]: { done: r.done ?? null, say: String(r.say || ''), by: r.by === 'ai' ? 'ai' : 'rule' } }
    takeSpend(r)
  } catch (e) { S.checks = { ...S.checks, [id]: { error: e.message } } }
  S.checking = null
  render()
}
/** The answer of Ask the Library, with the lessons and pages it used. */
export function askAnswer(a, all = []) {
  if (!a) return ''
  if (a.error) return `<p class="lib-ask-err">${esc(a.error)}</p>`
  const cites = (a.cites || []).map((c) => c.kind === 'lesson' ? `<button type="button" class="lib-chip" data-lesson="${esc(c.id)}">${pixelIcon('book', 1.25)}${esc(c.title)}</button>` : safeUrl(c.url) ? `<a class="lib-chip" href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">${esc(c.title)}</a>` : '').filter(Boolean)
  const some = Number.isFinite(a.lessons) && Number.isFinite(a.all) && a.lessons < a.all
  return `<p class="lib-ask-text">${esc(a.answer)}</p>
    ${cites.length ? `<p class="lib-ask-cites"><span>From</span>${cites.join('')}</p>` : ''}
    <p class="ask-cost">Answered for $${(Number(a.cost) || 0).toFixed(3)}${some ? `, from the ${a.lessons} lessons open to you. Connect the free account for all ${a.all}` : ''}.</p>`
}
async function askLibrary(form) {
  const input = form.querySelector('input')
  const q = String(input?.value || '').trim()
  const out = document.getElementById('lib-ask-answer')
  if (!q || S.ask.busy || !out) return
  S.ask = { busy: true, r: null, error: null }
  out.hidden = false
  out.textContent = 'Asking the Library…'
  try {
    const r = await postJson('/api/library/ask', { question: q })
    takeSpend(r)
    S.ask = { busy: false, r, error: null }
    out.innerHTML = askAnswer(r)
    render()
  } catch (e) {
    S.ask = { busy: false, r: null, error: e.message }
    out.innerHTML = askAnswer({ error: e.message })
  }
}

/** Draws the Library's page again, when something it shows from the board changed (summaries on or off, the sessions). */
export function redrawLibrary() {
  render()
}
/** The address of a part of the Library, or of the lessons, for a link from the tower. */
export function libraryHref(part) {
  return part && PARTS[part] ? (part === 'lessons' ? '/library' : `/library/${part}`) : '/library'
}
/** Opens the Library's page, at a part of it ('practice', 'courses', 'reading', 'notes') or at the lessons. */
export function openLibrary(part) {
  location.href = libraryHref(part)
}
/** Opens the Library's page at one lesson, for a link from outside it, such as a class's lesson on the Summon card. */
export function openLessonPage(id) {
  const lid = String(id || '')
  location.href = LESSON_ID.test(lid) ? `/library/${lid}` : '/library'
}

/**
 * Wires the Library's room in the tower to the board's page. `hooks`: changed() redraws the tower,
 * summariesOn(), toast(text). The room and its Try now line are links to the Library's page.
 */
export function initLibrary(hooks = {}) {
  S.hooks = hooks
  // The practice items follow the sessions, so they are read again every minute while the page is in view.
  setInterval(() => { if (document.visibilityState !== 'hidden') loadPractice() }, PRACTICE_POLL_MS)
  // The tower's drawing of the Library, when tower.js has one: an optional export, so the page works without it.
  import('./tower.js').then((m) => { if (typeof m.paintLibrary === 'function') { S.painter = m.paintLibrary; hooks.changed?.() } }).catch(() => {})
  loadLibrary()
  // The lessons of this browser go to the board's own server, which answers with the account too.
  sendLearned()
}

/** Shows the place an address names, without a new entry in the browser's history. */
function followAddress() {
  const r = routeOf(location.pathname, location.hash)
  S.shelf = null
  S.cheer = null
  if (r.lesson) { S.lessonBack = null; go({ view: 'lessons', lesson: r.lesson }, null, { push: false }) }
  else go({ view: r.view, lesson: null, part: r.view === 'reading' ? r.part : null }, null, { push: false })
  // Reading scrolls to its own heading, below the courses, once the list is there (render); the rest starts at the top.
  S.scrollTo = r.part === 'reading' ? '#lib-read-title' : null
  scroller().scrollTop = 0
  if (S.scrollTo) { S.html = null; render() }
}

/**
 * Starts the Library's own page (library.html). `hooks`: summariesOn(), toast(text, bad), hasSession(id),
 * openSession(id) and focusTab(id). The address picks the part to show, and the browser's Back and Forward
 * move between the places the person opened.
 */
export function initLibraryPage(hooks = {}) {
  S.hooks = hooks
  S.page = true
  const el = root()
  if (!el) return
  // An old address with a lesson after #, such as /library#context-window, becomes /library/context-window.
  const first = routeOf(location.pathname, location.hash)
  if (location.hash && first.lesson) { try { history.replaceState({ library: true }, '', `/library/${first.lesson}`) } catch {} }
  followAddress()
  window.addEventListener('popstate', () => followAddress())
  window.addEventListener('hashchange', () => followAddress())
  setInterval(() => { if (document.visibilityState !== 'hidden') loadPractice() }, PRACTICE_POLL_MS)
  // The person's own mage in the rewards strip is drawn by tower.js, when it has paintMage.
  import('./tower.js').then((m) => { if (typeof m.paintMage === 'function') { S.portrait = m.paintMage; S.html = null; render() } }).catch(() => {})
  document.addEventListener('click', (e) => {
    const t = e.target
    const tab = t.closest('[data-lib-view]')
    if (tab) { go({ view: tab.dataset.libView, lesson: null, shelf: null, part: null }, `[data-lib-view="${tab.dataset.libView}"]`); scroller().scrollTop = 0; return }
    const lesson = t.closest('[data-lesson]')
    if (lesson) { openLesson(lesson.dataset.lesson, lesson.dataset.from); return }
    const shelf = t.closest('[data-shelf]')
    if (shelf) { openDoc(shelf.dataset.shelf, 'shelf'); return }
    const talk = t.closest('[data-talk]')
    if (talk) { openDoc(talk.dataset.talk, 'talks'); return }
    const act = t.closest('[data-lib]')?.dataset.lib
    if (!act) return
    if (act === 'back') backToLessons()
    else if (act === 'badge') { const id = t.closest('[data-lib]').dataset.badge; S.badge = S.badge === id ? null : id; render() }
    else if (act === 'back-shelf') { go({ shelf: null, doc: null }, null, { push: false }); scroller().scrollTop = S.listScroll }
    else if (act === 'to-quiz') { const q = root()?.querySelector('#lib-quiz'); q?.scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' }); root()?.querySelector('.lib-q:not(.is-passed) textarea, .lib-q textarea')?.focus({ preventScroll: true }) }
    else if (act === 'learn') {
      const id = t.closest('[data-lib]').dataset.lessonId
      const on = !learned().has(id)
      setLearned(id, on)
      render()
      hooks.toast?.(on ? 'Marked as learned' : 'Marked as not learned')
      // The board's server keeps it, and sends it to the account when the computer is linked.
      sendLearned(on ? null : id).then((kept) => { if (kept) hooks.toast?.('Your account on code.widal.com keeps this lesson, so it stays learned') })
    } else if (act === 'copy') {
      try { navigator.clipboard.writeText(LINK_COMMAND).then(() => hooks.toast?.('Copied. Paste it in a terminal'), () => {}) } catch {}
    } else if (act === 'connect') connectNow()
    else if (act === 'connect-cancel') cancelConnect()
    else if (act === 'disconnect') { S.unlink = true; render(); root()?.querySelector('[data-lib="disconnect-no"]')?.focus({ preventScroll: true }) }
    else if (act === 'disconnect-no') { S.unlink = false; render(); root()?.querySelector('[data-lib="disconnect"]')?.focus({ preventScroll: true }) }
    else if (act === 'disconnect-yes') disconnectNow()
    else if (act === 'courses') { go({ view: 'reading', lesson: null, shelf: null, part: 'courses' }, '#lib-courses-title'); root()?.querySelector('#lib-courses-title')?.scrollIntoView({ block: 'start' }) }
    else if (act === 'session') location.href = `/#s=${encodeURIComponent(t.closest('[data-lib]').dataset.sid)}`
    else if (act === 'focus') hooks.focusTab?.(t.closest('[data-lib]').dataset.sid)
    else if (act === 'done') practiceDoneClick(t.closest('[data-lib]').dataset.practiceId)
    else if (act === 'check') checkCard(t.closest('[data-lib]').dataset.practiceId)
  })
  // What is typed in an answer box is kept while the page is open, so a redraw never loses it.
  document.addEventListener('input', (e) => {
    const f = e.target.closest?.('form.lib-answer')
    if (f) S.drafts[draftKey(f.dataset.answerLesson, f.dataset.answerQ)] = e.target.value
  })
  document.addEventListener('submit', (e) => {
    const f = e.target
    if (f.matches('form.lib-answer')) { e.preventDefault(); sendAnswer(f); return }
    if (f.matches('form#lib-ask')) { e.preventDefault(); askLibrary(f) }
  })
  // In an answer box, Cmd or Ctrl with Return sends it.
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.target.closest?.('form.lib-answer')) { e.preventDefault(); e.target.closest('form').requestSubmit() }
  })
  // The tabs move with the arrow keys, as tabs do.
  el.addEventListener('keydown', (e) => {
    const tab = e.target.closest?.('[role="tab"]')
    if (!tab || !['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return
    e.preventDefault()
    const tabs = [...el.querySelectorAll('[role="tab"]')]
    const i = tabs.indexOf(tab)
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? tabs.length - 1 : (i + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length
    go({ view: tabs[to].dataset.libView, lesson: null, shelf: null, part: null }, `[data-lib-view="${tabs[to].dataset.libView}"]`)
  })
  loadLibrary()
  loadAccount()
  loadCourses()
  loadConnect()
  // The lessons of this browser go to the board's own server, which answers with the account too.
  sendLearned()
}
