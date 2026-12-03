// The Library's courses and reading, for the sessions board's server.
//
// Courses: the live courses that Mihail Eric teaches on Maven, and his free public resources. The Library's
// lessons follow his Stanford course CS146S, so the Library points to what he teaches. code.widal.com scans
// his public Maven pages once a day and serves the list at GET /api/library/courses (its
// docs/free-accounts.md, "Courses"). This server reads that list at most once a day, when the page asks
// for it, and keeps it in <tool folder>/library/courses.json. The request carries no token and nothing
// about the person or their sessions: it is the same public list for everyone. The page never waits for
// it: it gets the kept list at once (or the copy that ships with the tool, src/library/courses.json, when
// none is kept yet), and the newest list the next time it asks. A read that fails is tried again after an
// hour. ARETUZA_UI_COURSES=0 turns the reading off: then the page shows the copy that ships.
//
// Reading: public pages to read more on the lessons, by level, each with the lessons it fits
// (src/library/resources.json). They ship with the tool and are not read from the network.
//
// The Library never links a video: a link to a video site is dropped, from the list read and from the copy.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { ROOT } from './app.mjs'
import { readJson } from './config.mjs'
import { boardHost, defaultAddress, readBoard, request } from './board.mjs'
import { envSetting, home } from './paths.mjs'

const MIN = 60e3
/** The kept list is read again from code.widal.com when it is this old. */
export const COURSES_EVERY = 24 * 60 * MIN
/** After a read that failed, the next try waits this long. */
export const COURSES_RETRY = 60 * MIN
const REQUEST_MS = 15e3
const PATH = '/api/library/courses'
const MAX_COURSES = 12
const MAX_RESOURCES = 12
const LEVELS = ['basics', 'practice', 'advanced']
const VIDEO = /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be|vimeo\.com)$/i

/** The file where the server keeps the last list it read. */
export const coursesFile = () => join(home(), 'library', 'courses.json')

const isObject = (v) => typeof v === 'object' && v !== null && !Array.isArray(v)
/** One line of plain text of at most `max` characters, or null. */
function line(v, max) {
  if (typeof v !== 'string') return null
  const t = v.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  if (!t) return null
  return t.length > max ? `${t.slice(0, max - 3).trimEnd()}...` : t
}
/** An https address that is not on a video site, or null. `host` limits it to one site and its subdomains. */
function link(v, host) {
  if (typeof v !== 'string' || v.length > 500) return null
  let u
  try {
    u = new URL(v)
  } catch {
    return null
  }
  if (u.protocol !== 'https:' || u.username || u.password || VIDEO.test(u.hostname)) return null
  if (host && u.hostname !== host && !u.hostname.endsWith(`.${host}`)) return null
  return u.href
}
const DAY = /^\d{4}-\d{2}-\d{2}$/
const day = (v) => (typeof v === 'string' && DAY.test(v) && Number.isFinite(Date.parse(v)) ? v : null)
/** The same address, for comparing two lists: without a slash at the end. */
const key = (url) => url.replace(/\/+$/, '').toLowerCase()

/** A course as the page shows it, or null. Course links go to maven.com only. */
function cleanCourse(c) {
  if (!isObject(c)) return null
  const title = line(c.title, 200)
  const url = link(c.url, 'maven.com')
  if (!title || !url) return null
  const starts = day(c.nextCohort?.starts)
  const ends = day(c.nextCohort?.ends)
  const amount = Number(c.price?.amount)
  const currency = typeof c.price?.currency === 'string' && /^[A-Z]{3}$/.test(c.price.currency) ? c.price.currency : null
  return {
    title,
    summary: line(c.summary, 300),
    teacher: line(c.teacher, 100) ?? 'Mihail Eric',
    where: line(c.where, 40) ?? 'Maven',
    format: line(c.format, 60),
    url,
    nextCohort: starts ? { starts, ends: ends && ends >= starts ? ends : null } : null,
    price: Number.isFinite(amount) && amount >= 0 && amount < 1e6 && currency ? { amount, currency } : null,
  }
}
/** A free resource as the page shows it, or null. */
function cleanResource(r) {
  if (!isObject(r)) return null
  const title = line(r.title, 200)
  const url = link(r.url)
  if (!title || !url) return null
  return { title, summary: line(r.summary, 300), by: line(r.by, 100), url }
}
/** The list from code.widal.com (or the copy) as the page shows it, or null when it has no course. */
export function cleanFeed(j) {
  if (!isObject(j) || !Array.isArray(j.courses)) return null
  const courses = j.courses.slice(0, MAX_COURSES * 2).map(cleanCourse).filter(Boolean).slice(0, MAX_COURSES)
  if (!courses.length) return null
  const resources = (Array.isArray(j.resources) ? j.resources : []).slice(0, MAX_RESOURCES * 2).map(cleanResource).filter(Boolean).slice(0, MAX_RESOURCES)
  return { courses, resources }
}

let shippedFeed = null
/** The copy of the list that ships with the tool. */
export function shippedCourses() {
  return (shippedFeed ??= cleanFeed(JSON.parse(readFileSync(join(ROOT, 'src', 'library', 'courses.json'), 'utf8'))))
}

/**
 * The list read joined with the copy: the courses and resources read come first, in their order. A course
 * keeps the copy's format ("4 week live course") when the list read has none. A free resource of the copy
 * that the list read does not have stays, after the others.
 */
export function joinFeeds(feed, copy = shippedCourses()) {
  if (!feed) return copy
  const formats = new Map(copy.courses.map((c) => [key(c.url), c.format]))
  const courses = feed.courses.map((c) => ({ ...c, format: c.format ?? formats.get(key(c.url)) ?? null }))
  const have = new Set(feed.resources.map((r) => key(r.url)))
  return { courses, resources: [...feed.resources, ...copy.resources.filter((r) => !have.has(key(r.url)))] }
}

/** The kept list as it is read, always in its shape. */
function readKept() {
  const f = readJson(coursesFile(), {})
  return {
    feed: cleanFeed(f?.feed),
    at: Number.isFinite(f?.at) ? f.at : 0,
    triedAt: Number.isFinite(f?.triedAt) ? f.triedAt : 0,
    from: typeof f?.from === 'string' ? f.from.slice(0, 200) : null,
    error: typeof f?.error === 'string' ? f.error.slice(0, 300) : null,
  }
}
function writeKept(k) {
  const file = coursesFile()
  mkdirSync(dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, `${JSON.stringify(k, null, 1)}\n`)
  renameSync(tmp, file)
}
/** Whether a time from the file says "less than `ms` ago". A time ahead of now, from a wrong clock, does not count. */
const within = (at, now, ms) => Number.isFinite(at) && at > 0 && at <= now && now - at < ms

/**
 * The courses of the Library, for the board's server. `now` stands in for the clock in a test. One read
 * from code.widal.com runs at a time, in the background.
 */
export class LibraryCourses {
  constructor({ now = () => Date.now() } = {}) {
    this.now = now
    this.running = null
  }

  /** The address of the board the list is read from: the one this computer is linked to, else code.widal.com. */
  address() {
    return readBoard()?.url ?? defaultAddress()
  }

  /** Whether the list may be read from the network at all. */
  on() {
    return envSetting('UI_COURSES') !== '0'
  }

  /**
   * GET /api/library/courses: { courses, resources, from, checkedAt }. `from` is the board's host when the
   * list came from there, or "shipped" for the copy that ships with the tool. Answers at once, and starts a
   * read in the background when the kept list is a day old (or none is kept) and no try failed in the last hour.
   */
  view({ refresh = true } = {}) {
    const k = readKept()
    const now = this.now()
    if (refresh && this.on() && !this.running && !within(k.at, now, COURSES_EVERY) && !within(k.triedAt, now, COURSES_RETRY)) this.refresh().catch(() => {})
    return { ...joinFeeds(k.feed), from: k.feed ? k.from ?? 'code.widal.com' : 'shipped', checkedAt: k.feed ? k.at : null }
  }

  /** Reads the list from the board once, and keeps it when it is good. A failure keeps the last good list. Gives what it did. */
  refresh() {
    if (this.running) return this.running
    this.running = this.read().finally(() => {
      this.running = null
    })
    return this.running
  }

  async read() {
    const now = this.now()
    let url
    try {
      url = this.address()
    } catch (e) {
      return { did: 'off', error: e.message }
    }
    const k = readKept()
    // The time of the try counts, whatever the answer, so a board that does not answer is asked once an hour.
    writeKept({ ...k, triedAt: now })
    const failed = (error) => {
      writeKept({ ...readKept(), triedAt: now, error })
      return { did: 'failed', error }
    }
    let r
    try {
      // A public list: no token goes with it.
      r = await request(url, PATH, { timeout: REQUEST_MS })
    } catch (e) {
      return failed(String(e?.message ?? 'no connection'))
    }
    if (r.status !== 200) return failed(`${boardHost(url)} answered ${r.status}.`)
    const feed = cleanFeed(r.json)
    if (!feed) return failed(`${boardHost(url)} sent no course.`)
    writeKept({ feed, at: now, triedAt: now, from: boardHost(url), error: undefined })
    return { did: 'read', courses: feed.courses.length }
  }
}

let shippedReading = null
/** The reading list that ships with the tool: public pages by level, each with the lessons it fits. */
export function readingList() {
  if (shippedReading) return shippedReading
  const raw = JSON.parse(readFileSync(join(ROOT, 'src', 'library', 'resources.json'), 'utf8'))
  const resources = (Array.isArray(raw?.resources) ? raw.resources : []).map((r) => {
    const url = link(r?.url)
    const title = line(r?.title, 200)
    if (!url || !title || !LEVELS.includes(r.level)) return null
    return { id: String(r.id), title, by: line(r.by, 120), kind: line(r.kind, 30), level: r.level, lessons: Array.isArray(r.lessons) ? r.lessons.filter((x) => typeof x === 'string') : [], why: line(r.why, 400), url, published: line(r.published, 20) }
  }).filter(Boolean)
  return (shippedReading = { updated: line(raw?.updated, 20), resources })
}
