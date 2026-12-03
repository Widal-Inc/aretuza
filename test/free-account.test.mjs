// Tests for a computer linked to a free account on code.widal.com, and for the Library's progress: a link
// with "team": null, an ingest refused with the reason "no_team", the progress pushed and merged across two
// computers (nothing is ever taken away), the rank, GET /api/account connected and not, the page that
// never calls the network itself, and the waits after a 429. A stand-in for code.widal.com answers on a
// free port of this computer, as the board's docs/free-accounts.md says. No test contacts a real server,
// and every folder the tool reads or writes is a made-up one. Run: node --test
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { gunzipSync } from 'node:zlib'

const dir = mkdtempSync(join(tmpdir(), 'aretuza-code-free-account-test-'))
process.env.ARETUZA_NO_BROWSER = '1'
process.env.ARETUZA_UI_SUMMARIES_PER_HOUR = '0'
process.env.ARETUZA_UI_CI = '0'
// Nor does the board send its own notifications: no look for them runs, and no notice is shown.
process.env.ARETUZA_UI_NOTIFY = '0'
// The Connect button and the course list go to this address when a test names no stand-in: a closed port on
// this computer, so nothing ever reaches the real code.widal.com.
process.env.ARETUZA_BOARD_ADDRESS = 'http://127.0.0.1:9'

let computers = 0
/** A made-up computer: its own home folder, tool folder and Claude Code folder. This process uses it from now on. */
function computer() {
  const root = join(dir, `computer-${++computers}`)
  const c = { root, home: join(root, 'person'), aretuza: join(root, 'aretuza') }
  mkdirSync(join(c.home, '.claude'), { recursive: true })
  mkdirSync(c.aretuza, { recursive: true })
  Object.assign(process.env, { HOME: c.home, USERPROFILE: c.home, ARETUZA_HOME: c.aretuza, CLAUDE_CONFIG_DIR: join(c.home, '.claude'), CODEX_HOME: join(root, 'codex'), ARETUZA_COWORK_DIR: join(root, 'cowork') })
  return c
}
computer()
// Never the person's real tool folder.
assert.ok(process.env.ARETUZA_HOME && !process.env.ARETUZA_HOME.startsWith(join(homedir(), '.aretuza')), 'the tests run only with a made-up tool folder')

const { login, readBoard, startBoardSync, status, sync, syncDue, freeText } = await import('../src/board.mjs')
const { LibrarySync, finishedTracks, linkOf, progressFile, readProgress, titlesOf, READ_EVERY, WRITE_EVERY, MAX_WAIT } = await import('../src/library-sync.mjs')
const { startUi, useBoardConnect, useLibraryCourses, useLibrarySync } = await import('../src/ui.mjs')
const { BoardConnect } = await import('../src/board-connect.mjs')
const { COURSES_EVERY, COURSES_RETRY, LibraryCourses, coursesFile, joinFeeds, shippedCourses } = await import('../src/library-courses.mjs')
const ui = await import('../src/ui/library.js')
const { rankOf } = await import('../src/ui/rank.js')

const BIN = fileURLToPath(new URL('../cli/aretuza.mjs', import.meta.url))
const CURRICULUM = JSON.parse(readFileSync(new URL('../src/library/curriculum.json', import.meta.url), 'utf8'))
const BASICS = CURRICULUM.tracks.find((t) => t.id === 'basics').lessons.map((l) => l.id)
const PRACTICE = CURRICULUM.tracks.find((t) => t.id === 'practice').lessons.map((l) => l.id)
const TITLE = Object.fromEntries(CURRICULUM.tracks.flatMap((t) => t.lessons.map((l) => [l.id, l.title])))
const TOKEN_A = 'kbm_FREEtokenA0123456789abcdefghijklmnopqrstuv'
const TOKEN_B = 'kbm_FREEtokenB0123456789abcdefghijklmnopqrstuv'
const TOKEN_TEAM = 'kbm_TEAMtoken0123456789abcdefghijklmnopqrstuvw'

// The ranks of the board (src/library.mjs in its repository): the same table as the page's src/ui/rank.js.
const RANKS = [['Novice', 0], ['Apprentice', 3], ['Adept', 7], ['Journeyman', 11], ['Master', 16], ['Archmage', 21]]
function boardRank(lessons, tracks) {
  let level = 0
  RANKS.forEach(([, at], i) => { if (lessons >= at) level = i })
  const next = RANKS[level + 1]
  return { level, title: RANKS[level][0], lessons, tracks, next: next ? { level: level + 1, title: next[0], lessons: next[1], tracks: 0 } : null }
}

/**
 * A stand-in for code.widal.com. Each token belongs to a person; the progress belongs to the person, so two
 * computers of one person share it, and a write only adds. `free` lists the tokens linked with "Just me".
 * `progress(entry)` may answer a progress request first (a 429, a 401, a delay). The titles a computer
 * sends are kept per person, for learned lessons only, and come back in the answers, as the board's
 * docs/free-accounts.md says. `courses(entry)` answers GET /api/library/courses (404 without it), and a
 * token sent to POST /api/v1/logout stops working.
 */
async function standIn({ people = { [TOKEN_A]: 'fiona', [TOKEN_B]: 'fiona', [TOKEN_TEAM]: 'octo' }, free = [TOKEN_A, TOKEN_B], poll = [], progress, courses, interval = 5, start } = {}) {
  const seen = []
  const store = new Map() // person -> Map(kind:id -> at)
  const titles = new Map() // person -> Map(id -> { title, track })
  const gone = new Set()
  let url
  const server = createServer(async (req, res) => {
    const parts = []
    for await (const part of req) parts.push(part)
    const raw = Buffer.concat(parts)
    const text = (req.headers['content-encoding'] === 'gzip' ? gunzipSync(raw) : raw).toString('utf8')
    const entry = { method: req.method, path: req.url, headers: req.headers, body: text ? JSON.parse(text) : undefined }
    seen.push(entry)
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1]
    const person = gone.has(token) ? undefined : people[token]
    let answer
    const answerOf = (p) => {
      const rows = [...(store.get(p) ?? new Map())].map(([key, at]) => ({ kind: key.split(':')[0], id: key.split(':')[1], at }))
      const named = titles.get(p) ?? new Map()
      const learned = rows.filter((r) => r.kind === 'lesson').map((r) => ({ id: r.id, at: r.at, ...(named.get(r.id) ?? {}) }))
      const finished = rows.filter((r) => r.kind === 'track').map((r) => ({ track: r.id, at: r.at }))
      return { learned, finished, rank: boardRank(learned.length, finished.length) }
    }
    if (req.url === '/api/v1/device/start') answer = start?.(entry) ?? { status: 200, json: { device_code: 'dc-1', user_code: 'BCDF-GHJK', verification_uri: `${url}/device`, verification_uri_complete: `${url}/device?code=BCDF-GHJK`, expires_in: 900, interval } }
    else if (req.url === '/api/v1/device/poll') answer = poll.shift() ?? { status: 400, json: { error: 'expired_token' } }
    else if (req.url === '/api/library/courses') answer = (await courses?.(entry)) ?? { status: 404, json: { error: 'not found' } }
    else if (!person) answer = { status: 401, json: { error: 'This machine token is not known to the board.' } }
    else if (req.url === '/api/v1/logout') { gone.add(token); answer = { status: 200, json: { ok: true } } }
    else if (req.url === '/api/v1/ingest') answer = free.includes(token) ? { status: 403, json: { error: 'This computer is linked to your free account only, with no team.', reason: 'no_team' } } : { status: 200, json: { ok: true, stored: {} } }
    else if (req.url === '/api/v1/me') answer = { status: 200, json: { machine: { id: 12, name: 'fiona-mac', lastSeenAt: null }, team: free.includes(token) ? null : { login: 'Acme' }, user: { login: person }, board: url } }
    else if (req.url === '/api/library/progress') {
      answer = (await progress?.(entry)) ?? undefined
      if (!answer && req.method === 'GET') answer = { status: 200, json: answerOf(person) }
      if (!answer && req.method === 'PUT') {
        const have = store.get(person) ?? new Map()
        store.set(person, have)
        let added = 0
        for (const id of entry.body.learned ?? []) if (!have.has(`lesson:${id}`)) { have.set(`lesson:${id}`, Date.now()); added++ }
        for (const t of entry.body.finished ?? []) if (!have.has(`track:${t}`)) { have.set(`track:${t}`, Date.now()); added++ }
        const named = titles.get(person) ?? new Map()
        titles.set(person, named)
        for (const t of entry.body.titles ?? []) if (have.has(`lesson:${t.id}`)) named.set(t.id, { title: t.title, ...(t.track ? { track: t.track } : {}) })
        answer = { status: 200, json: { ...answerOf(person), added } }
      }
    } else answer = { status: 404, json: { error: 'not found' } }
    const headers = { 'content-type': 'application/json', ...(answer.headers ?? {}) }
    res.writeHead(answer.status, headers)
    res.end(JSON.stringify(answer.json ?? {}))
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${server.address().port}`
  return {
    url, seen, store,
    lessonsOf: (p) => [...(store.get(p) ?? new Map()).keys()].filter((k) => k.startsWith('lesson:')).map((k) => k.slice(7)).sort(),
    tracksOf: (p) => [...(store.get(p) ?? new Map()).keys()].filter((k) => k.startsWith('track:')).map((k) => k.slice(6)).sort(),
    progressCalls: () => seen.filter((e) => e.path === '/api/library/progress'),
    titlesOf: (p) => Object.fromEntries(titles.get(p) ?? new Map()),
    close: () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve) }),
  }
}

/** Links the made-up computer as a login writes board.json. */
function link(url, fields = {}) {
  writeFileSync(join(process.env.ARETUZA_HOME, 'board.json'), JSON.stringify({ url, token: TOKEN_A, machine: { id: 12, name: 'fiona-mac' }, team: null, free: true, user: 'fiona', linkedAt: Date.now() - 86400e3, ...fields }))
}
const boardJson = () => JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'board.json'), 'utf8'))
/** A clock that the test moves. */
function clock(start = Date.parse('2026-12-03T18:00:00Z')) {
  let t = start
  const now = () => t
  now.add = (ms) => { t += ms }
  return now
}
/** Runs the command with the made-up computer's folders. */
const run = (args) => new Promise((resolve) => {
  const child = spawn(process.execPath, [BIN, ...args], { env: { ...process.env, NO_COLOR: '1' } })
  let stdout = ''
  child.stdout.on('data', (d) => (stdout += d))
  child.stderr.on('data', (d) => (stdout += d))
  child.on('close', (code) => resolve({ code, stdout }))
  child.stdin.end()
})

test('the one line for a free account says it plainly', () => {
  assert.equal(freeText('https://code.widal.com'), 'Linked to your free account on code.widal.com (no team board)')
})

test('board login with "team": null links the computer to the free account: no usage data, no first sync, and the Library progress goes up at once', async () => {
  computer()
  const b = await standIn({ poll: [{ status: 428, json: { error: 'authorization_pending' } }, { status: 200, json: { token: TOKEN_A, machine: { id: 12, name: 'fiona-mac' }, team: null, user: { login: 'fiona' } } }] })
  // Two lessons learned on this computer before the link.
  new LibrarySync({ auto: false }).learned({ learned: BASICS.slice(0, 2) })
  const lines = []
  try {
    const result = await login(b.url, { out: (l) => lines.push(l), open: () => {}, sleep: async () => {}, name: 'fiona-mac' })
    assert.deepEqual(result, { free: true })
    const saved = boardJson()
    assert.deepEqual([saved.team, saved.free, saved.user, saved.token], [null, true, 'fiona', TOKEN_A])
    const host = new URL(b.url).host
    assert.ok(lines.some((l) => l.startsWith(`Linked to your free account on ${host} (no team board).`)), lines.join('\n'))
    assert.ok(lines.some((l) => /sends no usage data/.test(l)), 'the person is told that no usage data goes')
    assert.ok(lines.some((l) => /pick the team/.test(l)), 'and how to send it to a team board later')
    assert.ok(!lines.join('\n').includes(TOKEN_A), 'the token is never printed')
    // No ingest, at the link or later.
    assert.equal(b.seen.filter((e) => e.path === '/api/v1/ingest').length, 0)
    assert.equal(syncDue(Date.now(), readBoard()), false)
    assert.equal(startBoardSync(Date.now(), () => { throw new Error('no sync may start') }), false)
    assert.deepEqual(await sync(), { free: true })
    assert.equal(b.seen.filter((e) => e.path === '/api/v1/ingest').length, 0)
    // The Library progress went to the account with the computer's token, and the person saw it.
    const put = b.progressCalls().find((e) => e.method === 'PUT')
    assert.equal(put.headers.authorization, `Bearer ${TOKEN_A}`)
    assert.deepEqual(put.body, { learned: BASICS.slice(0, 2), finished: [], titles: BASICS.slice(0, 2).map((id) => ({ id, title: TITLE[id], track: 'basics' })) })
    assert.deepEqual(b.lessonsOf('fiona'), BASICS.slice(0, 2).sort())
    assert.ok(lines.some((l) => /Your Library progress is on your account: 2 lessons learned, rank Novice/.test(l)), lines.join('\n'))
  } finally {
    await b.close()
  }
})

test('an ingest refused with the reason "no_team" means a free account, not a removed computer; status and doctor say so', async () => {
  computer()
  const b = await standIn()
  try {
    // An older link: board.json names no free account, but the board says the computer has no team.
    link(b.url, { team: 'Acme', free: undefined })
    const r = await sync()
    assert.deepEqual(r, { free: true })
    const saved = boardJson()
    assert.equal(saved.free, true)
    assert.equal(saved.team, null)
    assert.equal(saved.stopped, undefined, 'background sync is not marked as refused')
    assert.ok(existsSync(join(process.env.ARETUZA_HOME, 'board.json')), 'the link stays')
    assert.equal(syncDue(Date.now(), readBoard()), false, 'and no sync runs again')

    const host = new URL(b.url).host
    const text = await status()
    assert.ok(text.startsWith(`Linked to your free account on ${host} (no team board).`), text)
    assert.ok(!/removed this computer/.test(text), text)
    assert.match(text, /Usage data\s+none sent/)

    const doctor = await run(['doctor'])
    assert.match(doctor.stdout, new RegExp(`Linked to your free account on ${host.replace(/\./g, '\\.')} \\(no team board\\)`))
    const cmd = await run(['board', 'sync'])
    assert.equal(cmd.code, 0)
    assert.match(cmd.stdout, /no team board\), so Aretuza\.Code sends no usage data/)
  } finally {
    await b.close()
  }
})

test('status reads "team": null from GET /api/v1/me and turns a link into a free one; a team link stays a team link', async () => {
  computer()
  const b = await standIn()
  try {
    link(b.url, { team: 'Acme', free: undefined })
    const text = await status()
    assert.match(text, /^Linked to your free account on .* \(no team board\)\./)
    assert.equal(boardJson().free, true)

    link(b.url, { token: TOKEN_TEAM, team: 'Acme', free: undefined, user: 'octo' })
    const team = await status()
    assert.match(team, /Team\s+Acme/)
    assert.ok(!/free account/.test(team.split('\n')[0]))
    assert.equal(boardJson().free, undefined)
  } finally {
    await b.close()
  }
})

test('progress on two computers of one person: pushed, merged both ways, finished tracks sent, nothing ever removed', async () => {
  const b = await standIn()
  const now = clock()
  try {
    // Computer A learns two lessons and pushes them.
    const a = computer()
    link(b.url)
    const syncA = new LibrarySync({ now, auto: false })
    const first = syncA.learned({ learned: [BASICS[0], BASICS[1], 'not-a-lesson-we-ship', 'Bad Id'] })
    assert.deepEqual(first.learned.sort(), [BASICS[0], BASICS[1]].sort(), 'only lessons that ship are taken')
    assert.deepEqual([first.account.connected, first.account.linked, first.account.free, first.account.pending, first.account.board], [false, true, true, true, new URL(b.url).host])
    now.add(2500)
    assert.equal((await syncA.tick()).did, 'write')
    assert.deepEqual(b.lessonsOf('fiona'), [BASICS[0], BASICS[1]].sort())

    // Computer B, the same person, learns another one. Its write brings back all three.
    const bb = computer()
    link(b.url, { token: TOKEN_B, machine: { id: 13, name: 'fiona-laptop' } })
    const syncB = new LibrarySync({ now, auto: false })
    syncB.learned({ learned: [BASICS[2]] })
    now.add(2500)
    assert.equal((await syncB.tick()).did, 'write')
    assert.deepEqual(Object.keys(readProgress().learned).sort(), [BASICS[0], BASICS[1], BASICS[2]].sort())
    const onB = syncB.account()
    assert.equal(onB.connected, true)
    assert.equal(onB.name, 'fiona')
    assert.deepEqual([onB.rank.level, onB.rank.name, onB.rank.lessons], [1, 'Apprentice', 3])
    assert.deepEqual(onB.learned.sort(), [BASICS[0], BASICS[1], BASICS[2]].sort())
    // B sends fewer lessons than the board has: nothing is taken away there.
    assert.deepEqual(b.lessonsOf('fiona'), [BASICS[0], BASICS[1], BASICS[2]].sort())

    // Back on A: a read, once 5 minutes have passed, brings B's lesson. The page gets it with its next call.
    process.env.ARETUZA_HOME = a.aretuza
    process.env.HOME = a.home
    assert.equal((await syncA.tick()).did, 'none', 'no read within 5 minutes of the last answer')
    now.add(READ_EVERY)
    assert.equal((await syncA.tick()).did, 'read')
    const page = syncA.learned({ learned: [BASICS[0]] })
    assert.deepEqual(page.learned.sort(), [BASICS[0], BASICS[1], BASICS[2]].sort(), 'the page is told every lesson, also the one it did not send')

    // A lesson the account keeps stays learned, also when the page marks it as not learned.
    const back = syncA.learned({ learned: [BASICS[1], BASICS[2]], unlearned: [BASICS[0]] })
    assert.ok(back.learned.includes(BASICS[0]))
    // One that only this computer has can be taken back before it is sent.
    syncA.learned({ learned: [BASICS[3]] })
    const undo = syncA.learned({ learned: [], unlearned: [BASICS[3]] })
    assert.ok(!undo.learned.includes(BASICS[3]))

    // Every lesson of Basics learned: the track goes up as finished.
    syncA.learned({ learned: BASICS })
    now.add(WRITE_EVERY)
    assert.equal((await syncA.tick()).did, 'write')
    const last = b.progressCalls().filter((e) => e.method === 'PUT').at(-1)
    assert.deepEqual(last.body.finished, ['basics'])
    assert.deepEqual(last.body.learned.sort(), [...BASICS].sort())
    assert.deepEqual(b.tracksOf('fiona'), ['basics'])
    assert.deepEqual(finishedTracks(new Set([...BASICS, ...PRACTICE]), CURRICULUM), ['basics', 'practice'])
    const onA = syncA.account()
    assert.deepEqual([onA.rank.level, onA.rank.name], [2, 'Adept'])
    // The token never reaches what the page gets.
    assert.ok(!JSON.stringify([onA, page, back]).includes('kbm_'))
    void bb
  } finally {
    await b.close()
  }
})

test('the rank on the page: the one the board gives when it is higher, else the one of the lessons in this browser', () => {
  const account = { connected: true, rank: { level: 2, name: 'Adept', lessons: 7, next: { level: 3, name: 'Journeyman', lessons: 11 } } }
  assert.deepEqual([ui.rankWith(account, 3).level, ui.rankWith(account, 3).name, ui.rankWith(account, 3).toNext], [2, 'Adept', 4])
  assert.equal(ui.rankWith(account, 12).name, 'Journeyman', 'more lessons here than the board knows yet: the rank of this browser')
  assert.equal(ui.rankWith({ connected: false, rank: account.rank }, 3).name, 'Apprentice', 'without the account only this browser counts')
  assert.equal(ui.rankWith({ connected: true, rank: { level: 99, lessons: 3 } }, 0).name, rankOf(0).name, 'a rank the page does not know is not used')
  // Without the account the page shows how to get it: the Connect button, and the command as the second way.
  const steps = ui.connectBox({ connected: false })
  assert.ok(steps.includes('data-lib="connect"') && steps.includes('Connect to code.widal.com'))
  assert.ok(steps.includes('aretuza board login https://code.widal.com'))
  const all = ui.lessonsOf(CURRICULUM)
  const gated = all.find((l) => l.track.id === 'practice')
  assert.ok(ui.lessonPage(gated, all, new Set(), { connected: false }).includes('data-lib="connect"'))
  assert.ok(ui.lessonPage(gated, all, new Set(), { connected: false }).includes('aretuza board login https://code.widal.com'))
  // A computer that is linked and waits for the board says so, with no button to connect.
  const waiting = ui.connectBox({ connected: false, linked: true, board: 'code.widal.com', name: 'fiona', team: null })
  assert.ok(/Connected to code\.widal\.com as <b>fiona<\/b>, Just me/.test(waiting) && !waiting.includes('data-lib="connect"'), waiting)
  // A lesson the account keeps has no Mark as not learned; one only this browser has does.
  const open = all.find((l) => l.id === BASICS[0])
  const kept = { connected: true, learned: [BASICS[0]], rank: { level: 0, lessons: 1 } }
  assert.ok(!ui.lessonPage(open, all, new Set([BASICS[0]]), kept).includes('Mark as not learned'))
  assert.ok(ui.lessonPage(open, all, new Set([BASICS[0]]), { connected: true, learned: [], rank: { level: 0, lessons: 0 } }).includes('Mark as not learned'))
  // With the account the Practice and Advanced lessons open.
  assert.ok(ui.lessonPage(gated, all, new Set(), kept).includes('data-lib="learn"'))
})

test('GET /api/account: not connected without a link; connected with the name, the rank and the lessons once the board answered', async () => {
  computer()
  const b = await standIn()
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  // The server's sync, with a clock the test moves and no step of its own.
  const now = clock(Date.now())
  const s = new LibrarySync({ now, auto: false })
  useLibrarySync(s)
  try {
    assert.deepEqual(await (await fetch(url + 'api/account')).json(), { connected: false })
    // The page sends its lessons: kept in the tool's folder, even with no link.
    const r = await fetch(url + 'api/library/learned', { method: 'POST', headers: { 'content-type': 'application/json', origin: url.slice(0, -1) }, body: JSON.stringify({ learned: BASICS.slice(0, 3) }) })
    const j = await r.json()
    assert.deepEqual(j.learned.sort(), BASICS.slice(0, 3).sort())
    assert.deepEqual(j.account, { connected: false })
    assert.deepEqual(Object.keys(readProgress().learned).sort(), BASICS.slice(0, 3).sort())
    assert.ok(progressFile().startsWith(process.env.ARETUZA_HOME))
    // Linked, before the board answered: not connected, and the page knows the link waits.
    link(b.url)
    const waiting = await (await fetch(url + 'api/account')).json()
    assert.equal(waiting.connected, false)
    assert.equal(waiting.linked, true)
    // The server's sync sends the lessons once they settled, and keeps the board's answer.
    now.add(3000)
    assert.equal((await s.tick()).did, 'write')
    assert.deepEqual(b.lessonsOf('fiona'), BASICS.slice(0, 3).sort())
    const a = await (await fetch(url + 'api/account')).json()
    assert.equal(a.connected, true)
    assert.equal(a.name, 'fiona')
    assert.deepEqual([a.rank.level, a.rank.name], [1, 'Apprentice'])
    assert.deepEqual(a.learned.sort(), BASICS.slice(0, 3).sort())
    assert.ok(!JSON.stringify(a).includes('kbm_'), 'the token never reaches the page')
    // Another site may not send lessons.
    assert.equal((await fetch(url + 'api/library/learned', { method: 'POST', headers: { origin: 'https://evil.example' }, body: '{}' })).status, 403)
  } finally {
    server.close()
    await b.close()
  }
})

test('the page never calls the network itself: every fetch goes to its own server, and code.widal.com is only a link', () => {
  const root = fileURLToPath(new URL('../src/ui/', import.meta.url))
  const files = []
  const walk = (d) => { for (const f of readdirSync(d, { withFileTypes: true })) f.isDirectory() ? walk(join(d, f.name)) : /\.(js|html)$/.test(f.name) && files.push(join(d, f.name)) }
  walk(root)
  assert.ok(files.length > 5)
  for (const f of files) {
    const src = readFileSync(f, 'utf8')
    for (const m of src.matchAll(/\bfetch\(\s*([^,)]*)/g)) assert.ok(/^(['"`])\//.test(m[1].trim()) || /^(url|path)$/.test(m[1].trim()), `${f}: fetch(${m[1]}) goes to the board's own server only`)
    assert.ok(!/XMLHttpRequest|sendBeacon|new WebSocket|new EventSource/.test(src), `${f}: no other way to the network`)
    assert.ok(!/fetch\([^)]*(SITE|code\.widal\.com)/.test(src), `${f}: never a request to code.widal.com`)
    assert.ok(!/kbm_/.test(src), `${f}: no token`)
  }
  const lib = readFileSync(join(root, 'library.js'), 'utf8')
  assert.ok(lib.includes("fetch('/api/library/learned'"), 'the lessons go to the board\'s own server')
})

test('a write waits two seconds for more marks, goes at most once a minute, and backs off on 429 as long as the board asks, longer each time', async () => {
  computer()
  let busy = [{ seconds: 120 }, { seconds: 30 }]
  const b = await standIn({ progress: (e) => (e.method === 'PUT' && busy.length ? { status: 429, headers: { 'retry-after': String(busy.shift().seconds) }, json: { error: 'Too many requests.' } } : undefined) })
  const now = clock()
  try {
    link(b.url)
    const s = new LibrarySync({ now, auto: false })
    s.learned({ learned: [BASICS[0]] })
    assert.equal((await s.tick()).did, 'none', 'two seconds for more marks first')
    now.add(2000)
    assert.deepEqual(await s.tick(), { did: 'busy', wait: 120e3 }, 'the board asked for 120 seconds')
    now.add(60e3)
    assert.equal((await s.tick()).did, 'none', 'still waiting')
    now.add(60e3)
    // The second 429 asks for 30 seconds, but the wait doubles: 240 seconds.
    assert.deepEqual(await s.tick(), { did: 'busy', wait: 240e3 })
    now.add(239e3)
    assert.equal((await s.tick()).did, 'none')
    now.add(1e3)
    assert.equal((await s.tick()).did, 'write')
    assert.equal(readProgress().waitUntil, undefined, 'the wait ends with an answer')
    // A new mark 10 seconds later waits for the minute since the last write.
    now.add(10e3)
    s.learned({ learned: [BASICS[1]] })
    now.add(2000)
    assert.equal((await s.tick()).did, 'none')
    now.add(WRITE_EVERY - 12e3)
    assert.equal((await s.tick()).did, 'write')
    assert.equal(b.progressCalls().filter((e) => e.method === 'PUT').length, 4, 'two refused and two taken')
    assert.deepEqual(b.lessonsOf('fiona'), [BASICS[0], BASICS[1]].sort())
    // Several marks in a row go in one write.
    s.learned({ learned: [BASICS[2]] })
    s.learned({ learned: [BASICS[3]] })
    s.learned({ learned: [BASICS[4]] })
    now.add(WRITE_EVERY)
    assert.equal((await s.tick()).did, 'write')
    assert.equal(b.progressCalls().filter((e) => e.method === 'PUT').length, 5)
    // The longest wait is an hour, whatever the board asks.
    busy = [{ seconds: 99999 }]
    s.learned({ learned: [BASICS[5]] })
    now.add(WRITE_EVERY)
    assert.deepEqual(await s.tick(), { did: 'busy', wait: MAX_WAIT })
  } finally {
    await b.close()
  }
})

test('a removed computer (401) and a board with no Library yet (404) stop the sync; the page is never kept waiting by a slow board', async () => {
  computer()
  const gone = await standIn({ people: {} })
  const now = clock()
  try {
    link(gone.url)
    const s = new LibrarySync({ now, auto: false })
    assert.equal((await s.tick()).did, 'refused')
    assert.deepEqual([s.account().connected, s.account().linked, s.account().refused], [false, true, true])
    now.add(MAX_WAIT * 2)
    assert.equal((await s.tick()).did, 'off', 'nothing more is sent for that link')
    assert.equal(gone.progressCalls().length, 1)
  } finally {
    await gone.close()
  }

  computer()
  const old = await standIn({ progress: () => ({ status: 404, json: { error: 'not found' } }) })
  try {
    link(old.url)
    const s = new LibrarySync({ now, auto: false })
    assert.deepEqual(await s.tick(), { did: 'missing', wait: MAX_WAIT })
  } finally {
    await old.close()
  }

  // A board that takes 3 seconds to answer: the page's calls answer at once all the same.
  computer()
  let release
  const slow = await standIn({ progress: () => new Promise((ok) => { release = () => ok(undefined) }) })
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    link(slow.url)
    const t0 = Date.now()
    const a = await (await fetch(url + 'api/account')).json()
    const p = await (await fetch(url + 'api/library/learned', { method: 'POST', body: JSON.stringify({ learned: [BASICS[0]] }) })).json()
    assert.ok(Date.now() - t0 < 1000, `answered in ${Date.now() - t0} ms`)
    assert.equal(a.connected, false)
    assert.deepEqual(p.learned, [BASICS[0]])
    // Let the board answer, and wait until the background read is done, so that nothing runs after the test.
    for (let i = 0; i < 100 && !release; i++) await new Promise((ok) => setTimeout(ok, 20))
    release?.()
    for (let i = 0; i < 100; i++) {
      if (!(await (await fetch(url + 'api/account')).json()).syncing) break
      await new Promise((ok) => setTimeout(ok, 20))
    }
  } finally {
    server.close()
    await slow.close()
  }
})

// ---- Lesson titles, the Connect button and the courses (3 Dec 2026)

test('a write carries the lessons\' titles once, so the account page can name them; a board that refuses them still gets the lessons', async () => {
  // Every title of the curriculum follows the board's rule: plain text of 1 to 200 characters, no < or >.
  const titles = titlesOf(CURRICULUM)
  assert.equal(titles.size, 21)
  for (const t of titles.values()) assert.ok(t.title.length >= 1 && t.title.length <= 200 && !/[<>\u0000-\u001f]/.test(t.title) && ['basics', 'practice', 'advanced'].includes(t.track), t.id)

  computer()
  const b = await standIn()
  const now = clock()
  try {
    link(b.url)
    const s = new LibrarySync({ now, auto: false })
    s.learned({ learned: BASICS.slice(0, 2) })
    now.add(2500)
    assert.equal((await s.tick()).did, 'write')
    const put = b.progressCalls().at(-1)
    assert.deepEqual(put.body.titles, BASICS.slice(0, 2).map((id) => ({ id, title: TITLE[id], track: 'basics' })))
    assert.deepEqual(b.titlesOf('fiona'), Object.fromEntries(BASICS.slice(0, 2).map((id) => [id, { title: TITLE[id], track: 'basics' }])))
    // Taken: no write for them again, and the next lesson goes with its own title.
    now.add(WRITE_EVERY)
    assert.equal((await s.tick()).did, 'none')
    s.learned({ learned: [BASICS[2]] })
    now.add(WRITE_EVERY)
    assert.equal((await s.tick()).did, 'write')
    assert.deepEqual(b.progressCalls().at(-1).body.titles.map((t) => t.id), BASICS.slice(0, 3))
    assert.equal(b.progressCalls().filter((e) => e.method === 'PUT').length, 2)
  } finally {
    await b.close()
  }

  // A link from before this version: the board has the lessons but no title. One write sends them, then nothing.
  computer()
  const old = await standIn()
  try {
    link(old.url, { token: TOKEN_TEAM, team: 'Acme', free: undefined, user: 'octo' })
    const t0 = now()
    old.store.set('octo', new Map([[`lesson:${BASICS[0]}`, t0]]))
    mkdirSync(join(process.env.ARETUZA_HOME, 'library'), { recursive: true })
    writeFileSync(progressFile(), JSON.stringify({ learned: { [BASICS[0]]: t0 }, board: { link: linkOf(TOKEN_TEAM), learned: [BASICS[0]], finished: [], rank: { level: 0, title: 'Novice', lessons: 1, tracks: 0, next: null }, at: t0 }, readAt: t0 }))
    const s = new LibrarySync({ now, auto: false })
    assert.equal((await s.tick()).did, 'write', 'the titles the board lacks')
    assert.deepEqual(old.titlesOf('octo'), { [BASICS[0]]: { title: TITLE[BASICS[0]], track: 'basics' } })
    now.add(WRITE_EVERY)
    assert.equal((await s.tick()).did, 'none')
  } finally {
    await old.close()
  }

  // A board that refuses the titles: the next write goes without them, and the lessons get there.
  computer()
  const strict = await standIn({ progress: (e) => (e.method === 'PUT' && e.body.titles ? { status: 400, json: { error: 'A title is plain text.', field: 'titles[0].title' } } : undefined) })
  try {
    link(strict.url)
    const s = new LibrarySync({ now, auto: false })
    s.learned({ learned: [BASICS[0]] })
    now.add(2500)
    assert.equal((await s.tick()).did, 'refused')
    assert.equal(readProgress().noTitles, linkOf(TOKEN_A))
    now.add(WRITE_EVERY)
    assert.equal((await s.tick()).did, 'write')
    assert.equal(strict.progressCalls().at(-1).body.titles, undefined)
    assert.deepEqual(strict.lessonsOf('fiona'), [BASICS[0]])
    now.add(WRITE_EVERY)
    assert.equal((await s.tick()).did, 'none', 'no write for titles the board refuses')
  } finally {
    await strict.close()
  }
})

/** Asks the board's server until `check` holds, at most 5 seconds. */
async function until(check, what) {
  for (let i = 0; i < 250; i++) {
    const v = await check()
    if (v) return v
    await new Promise((ok) => setTimeout(ok, 20))
  }
  throw new Error(`waited 5 seconds for ${what}`)
}
const post = (url, path, origin = url.slice(0, -1)) => fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json', origin }, body: '{}' })

test('Connect from the board: the server gets a code with "via": "board", the page sees the code and never the token, and the link is saved as the command saves it', async () => {
  computer()
  const approved = { status: 200, json: { token: TOKEN_A, machine: { id: 12, name: 'fiona-mac' }, team: null, user: { login: 'fiona' } } }
  const b = await standIn({ interval: 1, poll: [approved] })
  process.env.ARETUZA_BOARD_ADDRESS = b.url
  // Two lessons learned on this computer before it connects.
  new LibrarySync({ auto: false }).learned({ learned: BASICS.slice(0, 2) })
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    assert.deepEqual(await (await fetch(url + 'api/connect')).json(), { state: 'idle', board: new URL(b.url).host })
    // Another site may not start a link.
    assert.equal((await post(url, 'api/connect', 'https://evil.example')).status, 403)
    assert.equal(b.seen.filter((e) => e.path === '/api/v1/device/start').length, 0)

    const started = await (await post(url, 'api/connect')).json()
    assert.equal(started.state, 'waiting')
    assert.equal(started.code, 'BCDF-GHJK')
    assert.equal(started.page, `${b.url}/device?code=BCDF-GHJK`)
    const start = b.seen.find((e) => e.path === '/api/v1/device/start')
    assert.equal(start.body.via, 'board')
    assert.equal(start.body.os, process.platform)
    assert.ok(!JSON.stringify(started).includes('dc-1'), 'the device code stays in the server')
    // A second click while the code waits shows the same code, and asks the board for no other.
    assert.equal((await (await post(url, 'api/connect')).json()).code, 'BCDF-GHJK')
    assert.equal(b.seen.filter((e) => e.path === '/api/v1/device/start').length, 1)

    const done = await until(async () => { const v = await (await fetch(url + 'api/connect')).json(); return v.state === 'connected' && v }, 'the link')
    assert.deepEqual([done.name, done.team, done.free], ['fiona', null, true])
    assert.equal(b.seen.filter((e) => e.path === '/api/v1/device/poll')[0].body.device_code, 'dc-1')
    // Saved as "aretuza board login" saves it: board.json, mode 600.
    const file = join(process.env.ARETUZA_HOME, 'board.json')
    assert.equal(statSync(file).mode & 0o777, 0o600)
    const saved = boardJson()
    assert.deepEqual([saved.url, saved.token, saved.team, saved.free, saved.user, saved.machine.id], [b.url, TOKEN_A, null, true, 'fiona', 12])
    // The Library's progress goes to the account at once, with the titles, and the page then reads it as connected.
    const a = await until(async () => { const v = await (await fetch(url + 'api/account')).json(); return v.connected && v }, 'the account')
    assert.deepEqual([a.name, a.team, a.free], ['fiona', null, true])
    assert.deepEqual(b.lessonsOf('fiona'), BASICS.slice(0, 2).sort())
    assert.equal(b.progressCalls()[0].body.titles.length, 2)
    assert.ok(!JSON.stringify([started, done, a]).includes('kbm_'), 'the token never reaches the page')
    assert.equal(b.seen.filter((e) => e.path === '/api/v1/ingest').length, 0, 'a "Just me" link sends no usage data')

    // Disconnect: another site may not; the page can, and the board stops taking the token.
    assert.equal((await post(url, 'api/disconnect', 'https://evil.example')).status, 403)
    assert.ok(existsSync(file))
    const off = await (await post(url, 'api/disconnect')).json()
    assert.match(off.said, /removed this computer/)
    assert.deepEqual([off.state, off.account.connected], ['idle', false])
    assert.ok(!existsSync(file), 'board.json is deleted')
    const logout = b.seen.find((e) => e.path === '/api/v1/logout')
    assert.equal(logout.headers.authorization, `Bearer ${TOKEN_A}`)
    assert.deepEqual(await (await fetch(url + 'api/account')).json(), { connected: false })
  } finally {
    server.close()
    await b.close()
    process.env.ARETUZA_BOARD_ADDRESS = 'http://127.0.0.1:9'
  }
})

test('Connect from the board: a denied link, an expired code, Cancel and an unreachable board save nothing, and say so', async () => {
  computer()
  const quiet = { open: () => {}, name: 'fiona-mac' }
  const boardFile = join(process.env.ARETUZA_HOME, 'board.json')
  // Denied on the board.
  const denied = await standIn({ poll: [{ status: 428, json: { error: 'authorization_pending' } }, { status: 400, json: { error: 'access_denied' } }] })
  process.env.ARETUZA_BOARD_ADDRESS = denied.url
  try {
    const opened = []
    const c = new BoardConnect({ ...quiet, open: (p) => opened.push(p), sleep: async () => {} })
    assert.equal((await c.start()).state, 'waiting')
    assert.deepEqual(opened, [`${denied.url}/device?code=BCDF-GHJK`], 'the approval page opens in the browser')
    await c.loop
    assert.equal(c.view().state, 'denied')
    assert.equal(c.view().code, undefined, 'no code is shown once it is over')
    assert.ok(!existsSync(boardFile))
  } finally {
    await denied.close()
  }
  // The code expired on the board, and the code that ran out of time here.
  const expired = await standIn({ poll: [{ status: 400, json: { error: 'expired_token' } }] })
  process.env.ARETUZA_BOARD_ADDRESS = expired.url
  try {
    const c = new BoardConnect({ ...quiet, sleep: async () => {} })
    await c.start()
    await c.loop
    assert.equal(c.view().state, 'expired')
    const now = clock(Date.now())
    const late = new BoardConnect({ ...quiet, now, sleep: async () => { now.add(16 * 60e3) } })
    await late.start()
    await late.loop
    assert.equal(late.view().state, 'expired')
    assert.ok(!existsSync(boardFile))
  } finally {
    await expired.close()
  }
  // Cancel while the code waits: the poll that was due never goes.
  const waiting = await standIn({ poll: [{ status: 428, json: { error: 'authorization_pending' } }] })
  process.env.ARETUZA_BOARD_ADDRESS = waiting.url
  try {
    let wake
    const c = new BoardConnect({ ...quiet, sleep: () => new Promise((ok) => { wake = ok }) })
    await c.start()
    assert.equal(c.cancel().state, 'idle')
    wake()
    await c.loop
    assert.equal(waiting.seen.filter((e) => e.path === '/api/v1/device/poll').length, 0)
    assert.equal(c.view().state, 'idle')
  } finally {
    await waiting.close()
  }
  // A board that does not answer.
  process.env.ARETUZA_BOARD_ADDRESS = 'http://127.0.0.1:9'
  const c = new BoardConnect({ ...quiet, sleep: async () => {} })
  const v = await c.start()
  assert.equal(v.state, 'failed')
  assert.match(v.error, /Could not reach the board/)
  assert.ok(!existsSync(boardFile))
})

test('the courses: read from code.widal.com with no token at most once a day, kept in the tool\'s folder, the copy that ships until then, and the last good list when a read fails', async () => {
  computer()
  const AI = 'https://maven.com/the-modern-software-developer/ai-course'
  const feed = {
    courses: [
      { title: 'AI Software Development: From First Prompt to Production Code', summary: 'Ship production features 2x faster', teacher: 'Mihail Eric', where: 'Maven', url: AI, nextCohort: { starts: '2027-01-11', ends: '2027-02-05' }, price: { amount: 2100, currency: 'USD' } },
      { title: 'A new course', summary: 'Found by the daily scan.', teacher: 'Mihail Eric', where: 'Maven', url: 'https://maven.com/the-modern-software-developer/a-new-course', nextCohort: null, price: null },
      { title: 'A recording', url: 'https://www.youtube.com/watch?v=x' },
      { title: 'Somewhere else', url: 'https://courses.example/course' },
    ],
    resources: [
      { title: 'CS146S: The Modern Software Developer', summary: 'His Stanford course.', by: 'Mihail Eric, Stanford University', url: 'https://themodernsoftware.dev/' },
      { title: 'A talk', url: 'https://youtu.be/x' },
    ],
  }
  let failing = false
  const b = await standIn({ courses: () => (failing ? { status: 500, json: { error: 'down' } } : { status: 200, json: feed }) })
  // Linked: the list still goes without the token.
  link(b.url)
  const now = clock(Date.now())
  const lc = new LibraryCourses({ now })
  const calls = () => b.seen.filter((e) => e.path === '/api/library/courses')
  try {
    // Before the first read: the copy that ships, at once, and a read in the background.
    const first = lc.view()
    assert.equal(first.from, 'shipped')
    assert.deepEqual(first, { ...shippedCourses(), from: 'shipped', checkedAt: null })
    await lc.running
    assert.equal(calls().length, 1)
    assert.equal(calls()[0].headers.authorization, undefined, 'no token goes with the list')
    const v = lc.view()
    assert.equal(v.from, new URL(b.url).host)
    assert.deepEqual(v.courses.map((c) => c.title), ['AI Software Development: From First Prompt to Production Code', 'A new course'], 'a video and a page off maven.com are dropped')
    assert.equal(v.courses[0].format, '4 week live course', 'the copy\'s format joins the list read')
    assert.deepEqual(v.courses[0].nextCohort, { starts: '2027-01-11', ends: '2027-02-05' })
    assert.deepEqual(v.courses[0].price, { amount: 2100, currency: 'USD' })
    assert.equal(v.courses[1].nextCohort, null)
    assert.ok(!JSON.stringify(v).includes('youtu'), 'no video')
    assert.deepEqual(v.resources.map((r) => r.url), ['https://themodernsoftware.dev/', 'https://github.com/mihail911/modern-software-dev-assignments', 'https://www.mihaileric.com/The-Emperor-Has-No-Clothes/'], 'the copy\'s free resources stay after the ones read')
    assert.ok(coursesFile().startsWith(process.env.ARETUZA_HOME))
    assert.equal(JSON.parse(readFileSync(coursesFile(), 'utf8')).feed.courses.length, 2)

    // Within a day: from the file, no read.
    now.add(COURSES_EVERY - 60e3)
    lc.view()
    assert.equal(lc.running, null)
    assert.equal(calls().length, 1)
    // A day old: a read. It fails, so the last good list stays, and the next try waits an hour.
    now.add(2 * 60e3)
    failing = true
    lc.view()
    assert.equal((await lc.running).did, 'failed')
    assert.equal(calls().length, 2)
    assert.equal(lc.view().courses.length, 2)
    assert.equal(lc.view().from, new URL(b.url).host)
    now.add(COURSES_RETRY - 60e3)
    lc.view()
    assert.equal(calls().length, 2, 'no try within the hour')
    now.add(2 * 60e3)
    failing = false
    lc.view()
    assert.equal((await lc.running).did, 'read')
    assert.equal(calls().length, 3)

    // The server answers GET /api/library/courses with it.
    useLibraryCourses(lc)
    const { server, url } = await startUi({ port: 0, open: false, log: false })
    try {
      const r = await (await fetch(url + 'api/library/courses')).json()
      assert.deepEqual(r.courses.map((c) => c.url), [AI, 'https://maven.com/the-modern-software-developer/a-new-course'])
    } finally {
      server.close()
      useLibraryCourses(null)
    }

    // ARETUZA_UI_COURSES=0: never a read, and the copy that ships when nothing is kept.
    process.env.ARETUZA_UI_COURSES = '0'
    rmSync(coursesFile())
    now.add(COURSES_EVERY * 2)
    assert.equal(lc.view().from, 'shipped')
    assert.equal(lc.running, null)
    assert.equal(calls().length, 3)
  } finally {
    delete process.env.ARETUZA_UI_COURSES
    await b.close()
  }
  // The join keeps the copy when nothing was read.
  assert.deepEqual(joinFeeds(null), shippedCourses())
})
