// The Library's progress: which lessons the person marked as learned, kept by the sessions board's own
// server on this computer, and on code.widal.com when the computer is linked there.
//
// The page in the browser keeps the lessons learned in its own storage. It sends their ids to the board's
// server (POST /api/library/learned) when they change and when it loads, and it never talks to the network
// itself. The server keeps them in <tool folder>/library/progress.json, joined with what code.widal.com
// said last. When this computer is linked ("aretuza board login", to a team or to the person's free
// account), the server also sends the list there (PUT /api/library/progress, with the computer's own
// token, which never reaches the page) and reads it back (GET), so that a lesson learned on another
// computer shows here too. What comes from the board only adds lessons: it never takes one away. A write
// also carries each lesson's title and track ("titles"), so the person's account page on code.widal.com can
// list the lessons by name. The titles are the lessons' own, from the curriculum that ships with the tool,
// and each goes once: the file keeps which ones the board took. The board's contract is
// docs/free-accounts.md in its repository.
//
// The board allows a computer 60 writes and 240 reads an hour. So the server writes only when the board
// lacks a lesson, a finished track or a lesson's title, waits two seconds to take several marks in one
// write, writes at most once a minute, and reads at most once in 5 minutes. When the board answers 429 it waits as long as the
// board asks (Retry-After), and twice as long each time it asks again, up to an hour. The page never waits
// for any of this: its answers come from the file at once, and the network runs after them.
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ROOT } from './app.mjs'
import { readJson } from './config.mjs'
import { boardHost, isFree, readBoard, request } from './board.mjs'
import { home } from './paths.mjs'

const MIN = 60e3
/** At most one write to the board in this time. */
export const WRITE_EVERY = MIN
/** At most one read from the board in this time, when nothing is to be written. */
export const READ_EVERY = 5 * MIN
/** A write waits this long after a change, so that several marks go in one write. */
export const SETTLE = 2000
/** The longest wait after a refusal or a failure. */
export const MAX_WAIT = 60 * MIN
const REQUEST_MS = 15e3
// The board's rules for a lesson id and a track, and its limit for one request.
const LESSON_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const TRACKS = ['basics', 'practice', 'advanced']
const MAX_PER_REQUEST = 200
// The board's rule for a title: plain text of 1 to 200 characters, with no < or >.
const MAX_TITLE = 200
const PATH = '/api/library/progress'

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
const isId = (v) => typeof v === 'string' && v.length <= 64 && LESSON_ID.test(v)
/** Whether a time from the file says "less than `ms` ago". A time ahead of now, from a wrong clock, does not count. */
const within = (at, now, ms) => Number.isFinite(at) && at <= now && now - at < ms

/** The file of the progress, in the tool's folder. */
export const progressFile = () => join(home(), 'library', 'progress.json')

/** A short mark of a token, so the file can tell which link the board's answer was for without keeping the token. */
export const linkOf = (token) => createHash('sha256').update(String(token)).digest('hex').slice(0, 16)

let shipped = null
/** The lessons that ship with the tool. */
function shippedCurriculum() {
  return (shipped ??= JSON.parse(readFileSync(join(ROOT, 'src', 'library', 'curriculum.json'), 'utf8')))
}

/**
 * The title and track of each lesson of the curriculum, by id, as the board takes them: plain text of at
 * most 200 characters with no < or >. A title that breaks the rule is left out, never changed.
 */
export function titlesOf(curriculum) {
  const out = new Map()
  for (const t of curriculum?.tracks || []) {
    for (const l of t.lessons || []) {
      const title = typeof l.title === 'string' ? l.title.replace(/[\u0000-\u001f\u007f\s]+/g, ' ').trim() : ''
      if (isId(l.id) && title && title.length <= MAX_TITLE && !/[<>]/.test(title)) out.set(l.id, { id: l.id, title, ...(TRACKS.includes(t.id) ? { track: t.id } : {}) })
    }
  }
  return out
}

/** The tracks whose lessons are all in `learned`, from the curriculum: the board's "finished". */
export function finishedTracks(learned, curriculum) {
  const has = learned instanceof Set ? learned : new Set(learned)
  return (curriculum?.tracks || []).filter((t) => TRACKS.includes(t.id) && t.lessons?.length && t.lessons.every((l) => has.has(l.id))).map((t) => t.id)
}

/** A rank from the board, with only the fields the page reads, or null when it is not one. */
export function cleanRank(r) {
  if (!isObject(r) || !Number.isInteger(r.level) || r.level < 0 || r.level > 20 || !Number.isFinite(r.lessons)) return null
  // The board names a rank "title"; the file keeps it as "name", as the page reads it.
  const name = (x) => { const v = x.title ?? x.name; return typeof v === 'string' ? v.slice(0, 40) : '' }
  const next = isObject(r.next) && Number.isInteger(r.next.level) && Number.isFinite(r.next.lessons) ? { level: r.next.level, name: name(r.next), lessons: r.next.lessons } : null
  return { level: r.level, name: name(r), lessons: Math.max(0, Math.floor(r.lessons)), tracks: Number.isFinite(r.tracks) ? r.tracks : 0, next }
}

/** The progress file as it is read, always in its shape. */
export function readProgress() {
  const f = readJson(progressFile(), {})
  const learned = {}
  if (isObject(f?.learned)) for (const [id, at] of Object.entries(f.learned)) if (isId(id)) learned[id] = Number.isFinite(at) ? at : 0
  const b = f?.board
  const board = isObject(b) && typeof b.link === 'string' && Array.isArray(b.learned)
    ? { link: b.link, learned: b.learned.filter(isId), finished: Array.isArray(b.finished) ? b.finished.filter((t) => TRACKS.includes(t)) : [], titled: Array.isArray(b.titled) ? b.titled.filter(isId) : [], rank: cleanRank(b.rank), user: typeof b.user === 'string' ? b.user.slice(0, 100) : null, at: Number.isFinite(b.at) ? b.at : 0 }
    : null
  const num = (v) => (Number.isFinite(v) ? v : undefined)
  return {
    learned, board,
    wroteAt: num(f?.wroteAt), readAt: num(f?.readAt), waitUntil: num(f?.waitUntil), wait: num(f?.wait),
    refused: isObject(f?.refused) && typeof f.refused.link === 'string' ? { link: f.refused.link, at: num(f.refused.at), status: num(f.refused.status) } : null,
    // The link whose board refused the titles: its writes go without them.
    noTitles: typeof f?.noTitles === 'string' ? f.noTitles : undefined,
    error: typeof f?.error === 'string' ? f.error.slice(0, 300) : null,
  }
}

/** Writes the progress file through a temp file, so no reader sees half of it. */
function writeProgress(p) {
  const file = progressFile()
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(p, null, 1)}\n`)
  renameSync(tmp, file)
}

/** The board's answer for this link, when there is one: what the board said last about this person's progress. */
const boardFor = (p, link) => (p.board?.link === link && p.refused?.link !== link ? p.board : null)

/**
 * The progress of this computer and its sync with code.widal.com. The board's server makes one. `now`,
 * `writeEvery`, `readEvery` and `settle` stand in for the clock and the waits in a test, and `auto: false`
 * starts no step on its own: the test (or "aretuza board login") calls tick() itself.
 */
export class LibrarySync {
  constructor({ curriculum = shippedCurriculum(), now = () => Date.now(), writeEvery = WRITE_EVERY, readEvery = READ_EVERY, settle = SETTLE, auto = true } = {}) {
    Object.assign(this, { curriculum, now, writeEvery, readEvery, settle, auto })
    this.ids = new Set((curriculum?.tracks || []).flatMap((t) => (t.lessons || []).map((l) => l.id)))
    this.titles = titlesOf(curriculum)
    this.running = null
    this.timer = null
    this.changedAt = 0
    this.stopped = false
  }

  /** Starts nothing more: the board's server stopped. A step that runs ends on its own. */
  stop() {
    this.stopped = true
    clearTimeout(this.timer)
    this.timer = null
  }

  /** Every lesson learned: on this computer, and what the board said for this link. */
  all(p = readProgress(), board = readBoard()) {
    const known = board ? boardFor(p, linkOf(board.token)) : null
    return [...new Set([...Object.keys(p.learned), ...(known?.learned ?? [])])]
  }

  /**
   * What the board lacks: true when a lesson or a finished track here is not in its last answer for this
   * link, or a learned lesson's title has not gone to it yet.
   */
  behind(p, link) {
    const known = boardFor(p, link)
    const all = new Set([...Object.keys(p.learned), ...(known?.learned ?? [])])
    if (!known) return all.size > 0
    const have = new Set(known.learned)
    const done = new Set(known.finished)
    const titled = new Set(known.titled)
    const named = p.noTitles === link ? new Map() : this.titles
    return [...all].some((id) => !have.has(id) || (named.has(id) && !titled.has(id))) || finishedTracks(all, this.curriculum).some((t) => !done.has(t))
  }

  /**
   * POST /api/library/learned: the lessons the page holds, and the ones the person just marked as not
   * learned. Only ids of the shipped lessons are taken. A lesson that the board keeps stays learned: the
   * board never takes one away. Answers at once with every lesson learned, for the page to add to its own.
   */
  learned(body) {
    const given = (Array.isArray(body?.learned) ? body.learned : []).slice(0, 1000).filter((id) => isId(id) && this.ids.has(id))
    const taken = (Array.isArray(body?.unlearned) ? body.unlearned : []).slice(0, 1000).filter(isId)
    const p = readProgress()
    const board = readBoard()
    const kept = new Set((board && boardFor(p, linkOf(board.token))?.learned) || [])
    let changed = false
    const now = this.now()
    for (const id of given) if (!(id in p.learned)) { p.learned[id] = now; changed = true }
    for (const id of taken) if (id in p.learned && !kept.has(id) && !given.includes(id)) { delete p.learned[id]; changed = true }
    if (changed) {
      writeProgress(p)
      this.changedAt = now
    }
    this.kick()
    return { learned: this.all(p, board), account: this.account({ kick: false }) }
  }

  /**
   * GET /api/account: { connected: true, name, rank, learned } when this computer is linked and the board
   * answered for this link, else { connected: false }, with `linked` when a link waits for the board's
   * first answer. It answers from the file at once, and starts a refresh in the background when one is due.
   */
  account({ kick = true } = {}) {
    if (kick) this.kick()
    const board = readBoard()
    if (!board) return { connected: false }
    const p = readProgress()
    const link = linkOf(board.token)
    const known = boardFor(p, link)
    const state = { board: boardHost(board.url), free: isFree(board), syncing: !!this.running, pending: this.behind(p, link) }
    // The name and the team are the link's own, from board.json: the page can say who is linked before the board answers.
    if (!known || !known.rank) return { connected: false, linked: true, refused: p.refused?.link === link || undefined, name: board.user ?? null, team: board.team ?? null, ...state }
    return { connected: true, name: known.user ?? board.user ?? null, rank: known.rank, learned: known.learned, team: board.team ?? null, ...state }
  }

  /** What may be done now: 'write', 'read', or null; and when the next write may go, for the timer. */
  due(p, link, now = this.now()) {
    // A wait that the board asked for, or after a failure. One more than an hour ahead comes from a wrong clock.
    if (Number.isFinite(p.waitUntil) && now < p.waitUntil && p.waitUntil - now <= MAX_WAIT) return { what: null, at: p.waitUntil }
    // A lesson the board lacks: a write, once the marks settled and a minute passed since the last one. Its
    // answer holds the whole list, so no read goes before it.
    if (this.behind(p, link)) {
      const at = Math.max(this.changedAt + this.settle, within(p.wroteAt, now, this.writeEvery) ? p.wroteAt + this.writeEvery : 0)
      return now >= at ? { what: 'write' } : { what: null, at }
    }
    if (!boardFor(p, link) || !within(p.readAt, now, this.readEvery)) return { what: 'read' }
    return { what: null }
  }

  /** Starts a step in the background when one is due now, and sets the timer for a write that waits. Never throws. */
  kick() {
    try {
      if (!this.auto || this.stopped) return
      const board = readBoard()
      if (!board || this.running) return
      const p = readProgress()
      const link = linkOf(board.token)
      if (p.refused?.link === link) return
      const { what, at } = this.due(p, link)
      if (what) this.tick().catch(() => {})
      else if (at) this.later(at)
    } catch {
      // The next request tries again.
    }
  }

  later(at) {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => { this.timer = null; this.kick() }, Math.max(50, at - this.now()))
    this.timer.unref?.()
  }

  /** One step with the board, when one is due: a write or a read. At most one runs at a time. Gives what it did. */
  tick() {
    if (this.running) return this.running
    this.running = this.step().finally(() => {
      this.running = null
      this.kick()
    })
    return this.running
  }

  async step() {
    const board = readBoard()
    if (!board) return { did: 'off' }
    const link = linkOf(board.token)
    let p = readProgress()
    if (p.refused?.link === link) return { did: 'off', status: p.refused.status }
    const now = this.now()
    const { what } = this.due(p, link, now)
    if (!what) return { did: 'none' }
    const all = this.all(p, board)
    const sent = all.slice(-MAX_PER_REQUEST)
    // The titles of the lessons in this write, so the account page can name them.
    const titles = p.noTitles === link ? [] : sent.filter((id) => this.titles.has(id)).map((id) => this.titles.get(id))
    const body = what === 'write' ? { learned: sent, finished: finishedTracks(all, this.curriculum), ...(titles.length ? { titles } : {}) } : undefined
    // The time of the try counts for the board's limit, whatever the answer.
    writeProgress({ ...p, [what === 'write' ? 'wroteAt' : 'readAt']: now })
    let r
    try {
      r = await request(board.url, PATH, { method: what === 'write' ? 'PUT' : 'GET', token: board.token, body, timeout: REQUEST_MS })
    } catch (e) {
      return this.failed(now, 'network', String(e?.message ?? 'no connection'))
    }
    // The file again: the page may have sent a lesson while the request ran.
    p = readProgress()
    if (r.status === 200 && Array.isArray(r.json?.learned)) {
      const learned = r.json.learned.map((x) => x?.id).filter(isId)
      for (const id of learned) if (!(id in p.learned)) p.learned[id] = now
      const finished = (Array.isArray(r.json.finished) ? r.json.finished : []).map((x) => x?.track).filter((t) => TRACKS.includes(t))
      // The lessons whose title the board has: the ones it names in its answer, the ones this computer sent
      // before for this link, and the ones in this write, which the board took.
      const before = boardFor(p, link)?.titled ?? []
      const named = r.json.learned.filter((x) => isId(x?.id) && typeof x.title === 'string' && x.title).map((x) => x.id)
      const titled = [...new Set([...before, ...named, ...(what === 'write' ? titles.map((t) => t.id) : [])])].filter((id) => learned.includes(id))
      // The answer to a write holds the whole list too, so it counts as a read.
      writeProgress({ ...p, board: { link, learned, finished, titled, rank: cleanRank(r.json.rank), user: board.user ?? null, at: now }, readAt: now, waitUntil: undefined, wait: undefined, refused: undefined, error: undefined })
      return { did: what, learned: learned.length }
    }
    // Only 401 means the board no longer takes the token (docs/free-accounts.md); a 403 or anything else is a
    // passing refusal, tried again later, so a hiccup never ends the sync for good.
    if (r.status === 403) return this.failed(now, 'refused', 'The board refused the progress for now (403).')
    // A board that refuses the titles still takes the lessons: the next write goes without them.
    if (r.status === 400 && titles.length && /^titles/.test(String(r.json?.field ?? ''))) {
      writeProgress({ ...p, noTitles: link })
      return this.failed(now, 'refused', 'The board refused the lessons\' titles. The lessons go without them.')
    }
    if (r.status === 401) {
      // The board no longer takes the token: the computer was removed there. Nothing more is sent for this link.
      writeProgress({ ...p, board: undefined, refused: { link, at: now, status: r.status }, error: 'The board no longer takes this computer\'s token. Link it again with aretuza board login.' })
      return { did: 'refused', status: r.status }
    }
    if (r.status === 429) return this.failed(now, 'busy', 'The board asked to wait: too many requests.', r.retryAfter)
    if (r.status === 404 || r.status === 405) return this.failed(now, 'missing', 'The board does not keep Library progress yet.', MAX_WAIT / 1000)
    if (r.status === 400 || r.status === 413) return this.failed(now, 'refused', `The board refused the progress (${r.status}).`, MAX_WAIT / 1000)
    return this.failed(now, 'error', `The board answered ${r.status}.`)
  }

  /** Waits before the next try: what the board asked, at least a minute, and twice the last wait, up to an hour. */
  failed(now, did, error, retryAfter) {
    const p = readProgress()
    const asked = Number.isFinite(retryAfter) ? retryAfter * 1000 : 0
    const wait = Math.min(MAX_WAIT, Math.max(this.writeEvery, asked, (p.wait ?? 0) * 2))
    writeProgress({ ...p, waitUntil: now + wait, wait, error })
    return { did, wait }
  }
}

/** The row about the Library in "aretuza board status": the lessons learned and the rank, as the board said last. */
export function progressRow() {
  const board = readBoard()
  if (!board) return undefined
  const p = readProgress()
  const link = linkOf(board.token)
  const here = Object.keys(p.learned).length
  if (p.refused?.link === link) return 'the board no longer takes this computer\'s token'
  const known = boardFor(p, link)
  if (!known && !here) return `no lessons learned yet${p.error ? ` (last try: ${p.error})` : ''}`
  if (!known) return `${here} ${here === 1 ? 'lesson' : 'lessons'} learned on this computer, not on the board yet: the sessions board (aretuza ui) sends them${p.error ? ` (last try: ${p.error})` : ''}`
  const rank = known.rank?.name ? `, rank ${known.rank.name}` : ''
  return `${known.learned.length} ${known.learned.length === 1 ? 'lesson' : 'lessons'} learned on your account${rank}`
}

/**
 * Right after "aretuza board login": one write or read with the board, so the person sees their progress on
 * the account at once. One line to print, or undefined when the board did not answer.
 */
export async function afterLink() {
  const sync = new LibrarySync({ auto: false })
  const r = await sync.tick()
  if (r.did !== 'write' && r.did !== 'read') return undefined
  const a = sync.account({ kick: false })
  if (!a.connected) return undefined
  return `Your Library progress is on your account: ${a.learned.length} ${a.learned.length === 1 ? 'lesson' : 'lessons'} learned${a.rank?.name ? `, rank ${a.rank.name}` : ''}.`
}
