// Tests for the three quiet towers of the board (December 2026): quiet-a, the pixel tower with each session a window;
// quiet-b, a drawn tower with cards; quiet-c, a tower of cards. Each is a value of the Look setting, served on the html
// element of every page. None starts an animation loop without a click, but for quiet-a's one timer, which moves the
// windows of working sessions a little and runs only while one shows and motion is allowed. Every folder is a made-up
// one; no real board is asked. Run: node --test
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'aretuza-code-quiet-test-'))
process.env.HOME = join(dir, 'home-folder')
process.env.ARETUZA_HOME = join(dir, 'home')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.ARETUZA_UI_SUMMARIES_PER_HOUR = '0'
process.env.ARETUZA_UI_CI = '0'
process.env.ARETUZA_UI_COURSES = '0'
process.env.ARETUZA_NO_BROWSER = '1'
process.env.ARETUZA_BOARD_ADDRESS = 'http://127.0.0.1:9'
process.env.ARETUZA_KEY_FILE_STORE = '1'
process.env.ARETUZA_HUB_FILE_STORE = '1'
process.env.ARETUZA_AGENT_PATH = join(dir, 'no-agents')
assert.ok(!process.env.ARETUZA_HOME.startsWith(join(homedir(), '.aretuza')) && !process.env.ARETUZA_HOME.startsWith(join(homedir(), '.widal')), 'never the real tool folder')

const QUIET = ['quiet-a', 'quiet-b', 'quiet-c']
const PAGES = ['', 'library', 'prs', 'settings']
const ui = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')
/** Runs `fn` as if on a page of the board with the given look, then leaves no page behind. */
function onPage(look, fn) {
  const had = globalThis.document
  globalThis.document = { documentElement: { dataset: { look } }, querySelector: () => null }
  try { return fn() } finally { if (had === undefined) delete globalThis.document; else globalThis.document = had }
}
/** The body of a function in a file's text, from its first line to the closing brace at its own indent. */
function body(text, start) {
  const at = text.indexOf(start)
  assert.ok(at >= 0, `found ${start}`)
  const indent = text.slice(text.lastIndexOf('\n', at) + 1, at).match(/^\s*/)[0]
  return text.slice(at, text.indexOf(`\n${indent}}`, at) + indent.length + 2)
}

// ---- The setting
test('each quiet tower is a Look of its own, kept in ui.json and served on the html element of every page', async () => {
  const { LOOKS, LOOK_NAMES, LOOK_FAMILY, DEFAULT_LOOK, cleanLook } = await import('../src/ui/look.js')
  for (const v of QUIET) {
    assert.ok(LOOKS.includes(v), v)
    assert.ok(LOOK_NAMES[v] && !/[\u2013\u2014]/.test(LOOK_NAMES[v]), `${v} has a plain name`)
    assert.equal(cleanLook(v), v)
  }
  assert.equal(DEFAULT_LOOK, 'quiet-a', 'the quiet pixel tower is the default since 0.7.0')
  assert.equal(LOOKS[0], 'quiet-a', 'the menus list the default first')
  assert.deepEqual(QUIET.map((v) => LOOK_FAMILY[v]), ['pixel', 'clean', 'clean'], 'A takes the pixel styles for the other pages, B and C the clean ones')

  const { startUi } = await import('../src/ui.mjs')
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    for (const v of QUIET) {
      const r = await fetch(url + 'api/look', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ look: v }) })
      assert.deepEqual(await r.json(), { look: v })
      assert.equal(JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'ui.json'), 'utf8')).look, v, `${v} is kept`)
      for (const p of PAGES) {
        const text = await (await fetch(url + p)).text()
        assert.match(text, new RegExp(`^<!doctype html>\\n<html lang="en" data-look="${v}">`), `/${p} is served with ${v} on its html element`)
      }
      assert.equal((await (await fetch(url + 'api/board')).json()).look, v, `the board tells an open page ${v}`)
      for (const f of ['quiet.css', 'quiet-pixel.css']) {
        const css = await fetch(url + f)
        assert.equal(css.status, 200, f)
        assert.match(css.headers.get('content-type'), /text\/css/)
      }
    }
  } finally { server.close() }
})

test('the Look menus and the Settings page offer the three quiet towers, and the tower\'s page loads their styles last', async () => {
  const { lookOptions } = await import('../src/ui/look.js')
  for (const f of ['index.html', 'library.html']) {
    for (const [v, name] of [['quiet-a', 'Quiet pixel tower'], ['quiet-b', 'Drawn tower'], ['quiet-c', 'Tower of cards']]) {
      const label = v === 'quiet-a' ? `${name} (default)` : name
      assert.ok(ui(f).includes(`<option value="${v}">${label}</option>`), `${f} offers ${label}`)
      assert.ok(lookOptions('clean').includes(`<option value="${v}">${label}</option>`), `Settings offers ${label}`)
    }
  }
  const links = [...ui('index.html').matchAll(/<link rel="stylesheet" href="\/([\w.-]+)">/g)].map((m) => m[1])
  assert.deepEqual(links.slice(-2), ['quiet.css', 'quiet-pixel.css'], 'the quiet towers last, and the quiet pixel tower after the shared rules')
})

// ---- Calm: nothing moves on its own, but for the windows of working sessions in quiet-a
test('no quiet tower starts an animation loop without a click, and quiet-a paints its windows still where none works', async () => {
  // The page: in a quiet tower draw() never mounts the pixel tower's animated rooms. quiet-a paints its windows with
  // the board's Motion setting, its small spire and its quiet door.
  const app = ui('app.js')
  const draw = body(app, 'function draw() {')
  const quiet = draw.slice(draw.indexOf('if (isQuiet()) {'), draw.indexOf('} else if (!isClean()) {'))
  assert.ok(quiet.length > 20, 'draw() has a branch for the quiet towers')
  assert.match(quiet, /paintPortraits\(lanes, \{ motion: ui\.motion \}\)/)
  assert.match(quiet, /paintSpire\(sp, \{ sky: false \}\)/, 'the spire without the moon and stars')
  assert.match(quiet, /paintDoor\(door, \{ quiet: true \}\)/, 'the door without torches')
  assert.doesNotMatch(quiet, /mountTower|setInterval|setTimeout|requestAnimationFrame|paintLibraryRooms/, 'the quiet branch starts nothing itself')
  assert.ok(draw.indexOf('mountTower(') > draw.indexOf('} else if (!isClean()) {'), 'only the pixel look mounts the animated rooms')
  // The page's own timers: the 3 second poll of the board's data, and nothing else that repeats or draws.
  assert.deepEqual([...app.matchAll(/setInterval\(([^)]*)\)/g)].map((m) => m[1]), ['refresh, 3000'])
  assert.doesNotMatch(app, /requestAnimationFrame/)
  // The quiet towers' own code starts no timer at all.
  assert.doesNotMatch(ui('quiet.js'), /setInterval|setTimeout|requestAnimationFrame/)
  assert.doesNotMatch(body(ui('library.js'), 'export function libraryLine() {'), /canvas|setInterval|setTimeout|requestAnimationFrame/, 'the Library line has no picture to paint')

  // The styles: no animation runs without end or more than once, none runs with reduced motion or Motion off, and
  // no transition. The one fade answers a change of state. quiet-a's own styles animate nothing.
  const pixel = ui('quiet-pixel.css').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.doesNotMatch(pixel, /infinite|transition\s*:|animation|@keyframes/, 'quiet-pixel.css animates nothing')
  assert.ok(pixel.trim().startsWith(':root[data-look="quiet-a"] {') && !pixel.includes('quiet-b') && !pixel.includes('quiet-c'), 'every rule of quiet-pixel.css is for quiet-a')
  assert.ok(!ui('quiet.css').includes(':root[data-look="quiet-a"]'), 'quiet.css keeps the shared rules and those of B and C')
  const css = ui('quiet.css').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.doesNotMatch(css, /infinite|transition\s*:/)
  const runs = [...css.matchAll(/animation:\s*([^;}]+)/g)].map((m) => m[1].trim())
  assert.ok(runs.length >= 2)
  for (const r of runs) assert.ok(r === 'none' || /^quiet-arrive [\d.]+s ease-out 1$/.test(r), `animation: ${r}`)
  assert.equal(runs.filter((r) => r !== 'none').length, 1, 'one fade, nothing else')
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*body:not\(\[data-motion="off"\]\) \.room\.q-card\.arrived \{ animation: quiet-arrive/, 'only with motion allowed and Motion not Off')
  assert.match(css, /\.room\.q-card\.arrived, \.room\.q-card\.arrived \.bubble \{ animation: none; \}/, 'the pixel tower\'s bob and blink are off in every quiet tower')
  for (const look of QUIET) assert.ok((css + pixel).includes(`:root[data-look="${look}"]`), `${look} has its styles`)

  // Painting the windows, the spire and the door, as draw() does, schedules nothing outside a page.
  const calls = []
  const keep = { setInterval: globalThis.setInterval, setTimeout: globalThis.setTimeout, raf: globalThis.requestAnimationFrame }
  globalThis.setInterval = (...a) => { calls.push('setInterval'); return keep.setInterval(...a) }
  globalThis.setTimeout = (...a) => { calls.push('setTimeout'); return keep.setTimeout(...a) }
  globalThis.requestAnimationFrame = () => { calls.push('requestAnimationFrame'); return 0 }
  try {
    const { paintPortraits, paintSpire, paintDoor, quietClockState, WIN_W, WIN_H, QUIET_SPIRE_W, QUIET_SPIRE_H, QUIET_DOOR_W, QUIET_DOOR_H } = await import('../src/ui/tower.js')
    const fills = []
    const ctx = { clearRect() {}, fillRect(x, y, w, h) { fills.push([x, y, w, h]) }, set fillStyle(v) {}, get fillStyle() { return '' } }
    const canvas = (dataset = {}) => ({ width: 0, height: 0, dataset, getContext: () => ctx })
    const windows = ['asks', 'working', 'background', 'parked', 'ended'].map((state, i) => canvas({ portrait: '', state, agent: 'Claude Code', seed: `s${i}`, level: '3', ...(state === 'working' ? { step: 'edit' } : {}) }))
    paintPortraits({ querySelectorAll: (sel) => (sel === 'canvas[data-portrait]' ? windows : []) })
    for (const c of windows) assert.deepEqual([c.width, c.height], [WIN_W, WIN_H])
    assert.ok(fills.length > 100, 'the windows and their mages are painted')
    assert.ok(fills.every(([x, y, w, h]) => x >= 0 && y >= 0 && x + w <= WIN_W && y + h <= WIN_H), 'inside the window')
    assert.equal(quietClockState().running, false, 'outside a page nothing moves')
    for (const [paint, w, h] of [[(c) => paintSpire(c, { sky: false }), QUIET_SPIRE_W, QUIET_SPIRE_H], [(c) => paintDoor(c, { quiet: true }), QUIET_DOOR_W, QUIET_DOOR_H]]) {
      fills.length = 0
      const c = canvas()
      paint(c)
      assert.deepEqual([c.width, c.height], [w, h])
      assert.ok(fills.length > 50 && fills.every(([x, y, fw, fh]) => x >= 0 && y >= 0 && x + fw <= w && y + fh <= h), 'the spire and the door inside their canvas')
    }
  } finally {
    globalThis.setInterval = keep.setInterval; globalThis.setTimeout = keep.setTimeout
    if (keep.raf === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = keep.raf
  }
  assert.deepEqual(calls, [], 'no timer and no animation frame')
})

test('quiet-a runs its one timer only while a working window shows and motion is allowed', async () => {
  const tower = await import('../src/ui/tower.js')
  const { paintPortraits, quietClockState, QUIET_FPS, LIVE } = tower
  assert.deepEqual([...LIVE], ['working', 'background'], 'only a session that works, or waits on its own work, moves')
  assert.ok(QUIET_FPS >= 1 && QUIET_FPS <= 4, 'a few frames a second at most')
  // A made-up page: its visibility, the system's reduced motion setting and the timers are stand-ins the test turns.
  const keep = { document: globalThis.document, matchMedia: globalThis.matchMedia, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, io: globalThis.IntersectionObserver }
  const page = { visibilityState: 'visible', on: {}, addEventListener(type, fn) { (this.on[type] ||= []).push(fn) } }
  const system = { reduced: false, on: [] }
  const timers = new Map()
  let started = 0, stopped = 0, next = 1
  globalThis.document = page
  globalThis.matchMedia = (q) => ({ matches: /reduced-motion: reduce/.test(q) ? system.reduced : false, addEventListener: (type, fn) => system.on.push(fn) })
  globalThis.setInterval = (fn, ms) => { started++; const id = next++; timers.set(id, { fn, ms }); return id }
  globalThis.clearInterval = (id) => { if (timers.delete(id)) stopped++ }
  delete globalThis.IntersectionObserver
  const fills = new Map()
  const win = (state, extra = {}) => {
    const c = { width: 0, height: 0, isConnected: true, dataset: { portrait: '', state, agent: 'Codex', seed: state, level: '0', ...extra } }
    const ctx = { clearRect() {}, fillRect() { fills.set(c, (fills.get(c) || 0) + 1) }, fillStyle: '' }
    c.getContext = () => ctx
    return c
  }
  const root = (list) => ({ querySelectorAll: (sel) => (sel === 'canvas[data-portrait]' ? list : []) })
  const running = () => quietClockState().running
  const tick = () => { for (const t of timers.values()) t.fn() }
  const fire = (list) => { for (const fn of list || []) fn() }
  try {
    // Nothing works: every window is painted once and nothing runs.
    const still = ['asks', 'yourturn', 'parked', 'ended'].map((s) => win(s))
    paintPortraits(root(still), { motion: 'needs' })
    assert.equal(running(), false, 'no working window, no timer')
    assert.equal(started, 0)

    // A working window shows: one timer, at QUIET_FPS frames a second; painting again starts no second one.
    const working = win('working', { step: 'command' })
    paintPortraits(root([...still, working]), { motion: 'needs' })
    assert.equal(running(), true, 'a working window moves with the default Motion setting')
    assert.equal(started, 1)
    assert.equal([...timers.values()][0].ms, Math.round(1000 / QUIET_FPS))
    paintPortraits(root([...still, working]), { motion: 'needs' })
    assert.equal(started, 1, 'one shared timer, never a second')
    // A frame repaints only the windows that move.
    const before = new Map(fills)
    tick()
    assert.ok(fills.get(working) > before.get(working), 'the working window is drawn again')
    for (const c of still) assert.equal(fills.get(c), before.get(c), `the ${c.dataset.state} window holds still`)

    // The page is hidden: it stops, and starts again when the page shows.
    page.visibilityState = 'hidden'; fire(page.on.visibilitychange)
    assert.equal(running(), false, 'stopped while the page is hidden')
    assert.equal(stopped, 1)
    page.visibilityState = 'visible'; fire(page.on.visibilitychange)
    assert.equal(running(), true, 'running again when the page shows')

    // The system asks for less motion: it stops at once, and the windows show their still picture.
    system.reduced = true; fire(system.on)
    assert.equal(running(), false, 'stopped with reduced motion')
    paintPortraits(root([...still, working]), { motion: 'all' })
    assert.equal(running(), false, 'and it does not start again while reduced motion is on')
    system.reduced = false; fire(system.on)
    assert.equal(running(), true)

    // The board's Motion setting Off stops it; Needs you only and All let the windows move.
    paintPortraits(root([...still, working]), { motion: 'off' })
    assert.equal(running(), false, 'stopped with Motion off')
    tick()
    paintPortraits(root([...still, working]), { motion: 'all' })
    assert.equal(running(), true)

    // When no session works any more, it stops.
    paintPortraits(root(still), { motion: 'needs' })
    assert.equal(running(), false, 'stopped when none works')
    // A session that waits on its own work moves too, and a window taken off the page stops it at the next frame.
    const waiting = win('background')
    paintPortraits(root([waiting]), { motion: 'needs' })
    assert.equal(running(), true, 'a background window moves')
    waiting.isConnected = false
    tick()
    assert.equal(running(), false, 'stopped when its window left the page')

    // Only the windows in the viewport count, when the browser can tell.
    const observers = []
    globalThis.IntersectionObserver = class { constructor(fn) { this.fn = fn; this.seen = []; observers.push(this) } observe(c) { this.seen.push(c) } disconnect() { this.seen = [] } }
    const far = win('working', { step: 'read' })
    paintPortraits(root([...still, far]), { motion: 'needs' })
    assert.equal(running(), false, 'not before the browser says the window shows')
    const io = observers.at(-1)
    assert.deepEqual(io.seen, [far], 'only the working window is watched')
    io.fn([{ target: far, isIntersecting: true }])
    assert.equal(running(), true, 'running while it is on screen')
    io.fn([{ target: far, isIntersecting: false }])
    assert.equal(running(), false, 'stopped when it is scrolled away')
  } finally {
    paintPortraits(root([]), { motion: 'needs' })
    for (const [k, v] of Object.entries({ document: keep.document, matchMedia: keep.matchMedia, setInterval: keep.setInterval, clearInterval: keep.clearInterval, IntersectionObserver: keep.io })) {
      if (v === undefined) delete globalThis[k]; else globalThis[k] = v
    }
  }
  assert.equal(running(), false)
  assert.equal(started - stopped, 0, 'every timer it started is stopped')
})

// ---- The card of two lines
test('a session on a quiet tower is a card of two lines: its task with one flag at most, then what it needs and how long', async () => {
  const { quietCard, quietFlag, quietEmblem, quietRoof, CACHE_FLAG } = await import('../src/ui/quiet.js')
  const now = Date.now()
  const s = { id: 's1', agent: 'Claude Code', state: 'asks', since: now - 6e4, actions: [{ key: 'k', text: 'Say whether to open the pull request', done: false }] }
  const o = { title: 'Retries <on> "timeout"', line: 'Say whether to open the pull request', more: 2, when: '6 min', word: 'asks you', need: true, flag: null, sel: true, arrived: true }
  for (const look of ['quiet-b', 'quiet-c']) {
    const html = onPage(look, () => quietCard(s, o))
    assert.match(html, /^<article class="room q-card st-asks wants sel arrived" data-id="s1"/)
    assert.match(html, /<b class="q-name">Retries &lt;on&gt; &quot;timeout&quot;<\/b>/, 'escaped')
    assert.match(html, /<span class="q-line"><span class="q-text">Say whether to open the pull request<\/span><span class="q-more">\+2<\/span><\/span>/)
    assert.match(html, /<span class="q-when">6 min<\/span>/)
    assert.match(html, /<span class="q-emblem" aria-hidden="true"><svg class="icon i-question"/, `${look}: the icon of its state`)
    assert.doesNotMatch(html, /q-flag|<canvas|bubble|plate|meta/, 'no flag when none fires, and no other line')
    assert.match(html, /aria-label="Retries &lt;on&gt; &quot;timeout&quot;: asks you 6 min\. Say whether to open the pull request, and 2 more"/)
  }
  const a = onPage('quiet-a', () => quietCard(s, { ...o, level: 4 }))
  assert.match(a, /<canvas class="q-portrait" data-portrait data-state="asks" data-agent="Claude Code" data-seed="s1" data-level="4" width="36" height="28" aria-hidden="true"><\/canvas>/, 'the quiet pixel tower shows the session as a window')
  assert.match(quietEmblem({ ...s, state: 'working', lastStep: { kind: 'edit' } }, false, { look: 'quiet-a' }), /data-state="working"[^>]* data-step="edit"/, 'a working window names its kind of step, for its sign')
  assert.match(quietEmblem({ ...s, state: 'working' }, false, { look: 'quiet-a' }), /data-step="none"/)
  assert.doesNotMatch(a, /data-step/, 'only a working window has a sign')
  assert.doesNotMatch(a, /<svg class="icon/, 'and no line icon')
  assert.match(onPage('quiet-b', () => quietEmblem({ ...s, state: 'working', cls: { id: 'judge' } }, false)), /i-judge/, 'a class shows its emblem')

  // One flag at most, the most pressing first.
  assert.equal(quietFlag(s, null, now), null)
  assert.equal(quietFlag(s, { text: 'Yes' }, now).text, 'Not sent yet')
  const stuck = { ...s, stuck: { kind: 'repeat', n: 6, minutes: 9, failed: 6, what: 'Run the tests' } }
  assert.equal(quietFlag(stuck, null, now).text, 'May be stuck')
  assert.match(quietFlag(stuck, null, now).tip, /the same command ran 6 times/)
  assert.equal(quietFlag({ ...s, cacheUntil: now + 4 * 60e3 }, null, now).text, 'Cache 4 min')
  assert.equal(quietFlag({ ...s, cacheUntil: now + (CACHE_FLAG + 20) * 60e3 }, null, now), null, 'a cache that lasts longer shows on the decision board, not on the card')
  assert.equal(quietFlag({ ...s, state: 'working', cacheUntil: now + 4 * 60e3 }, null, now), null, 'only while it waits for you')
  const shared = quietFlag({ ...s, overlaps: [{ name: 'billing', filesCount: 1, files: ['src/invoices.ts'] }] }, null, now)
  assert.equal(shared.text, 'Shared files')
  assert.match(shared.tip, /Also changed by billing: invoices\.ts/)
  const flagged = onPage('quiet-c', () => quietCard(s, { ...o, flag: quietFlag(stuck, null, now) }))
  assert.match(flagged, /<span class="q-flag f-warn" title="May be stuck: [^"]+"><svg class="icon i-stuck"[^>]*>.*<\/svg>May be stuck<\/span>/)

  // The roof of B and C: a spire behind battlements, a picture only.
  const roof = quietRoof()
  assert.match(roof, /^<div class="q-roof" aria-hidden="true">/)
  assert.equal(roof.match(/<span><\/span>/g).length, 16)
  for (const f of ['quiet.js', 'quiet.css', 'quiet-pixel.css']) assert.doesNotMatch(ui(f), /[\u2013\u2014]|[\p{Extended_Pictographic}]/u, `${f}: no dash and no emoji`)
})

test('the quiet towers keep every floor in the same order, with the Library as one line with the rank', async () => {
  const app = ui('app.js')
  const view = body(app, 'function towerView() {')
  const order = ['decisionBoard(', 'FLOOR.needs', 'FLOOR.working', 'FLOOR.brewing', 'FLOOR.parked', 'FLOOR.ended', 'ciFloor()', 'libraryLine()', 'summonDoor()']
  const at = order.map((k) => view.indexOf(k))
  assert.ok(at.every((i) => i > 0), 'every floor is there')
  assert.deepEqual([...at].sort((x, y) => x - y), at, 'in the same order as in the other looks')
  assert.match(view, /\$\{isQuiet\(\) \? libraryLine\(\) : libraryFloor\(\)\}/)
  assert.match(app, /const card = \(s\) => \(isQuiet\(\) \? quietRoom\(s\) : room\(s\)\)/, 'every floor draws its sessions as quiet cards')
  assert.equal([...app.matchAll(/list\.map\(card\)/g)].length, 2, 'the floors and the parts of the lower floor')

  const { libraryLine } = await import('../src/ui/library.js')
  for (const look of ['quiet-a', 'quiet-b']) {
    const html = onPage(look, libraryLine)
    assert.match(html, /<a class="q-lib" href="\/library" aria-label="Open the Library\. Novice\./)
    assert.match(html, /<span class="q-lib-line"><b>Novice<\/b>/, `${look}: the rank first, on one line`)
    assert.doesNotMatch(html, /lib-bar|<canvas|lib-plate/, 'no bar and no picture to paint')
  }
  assert.match(onPage('quiet-a', libraryLine), /class="px-icon"/, 'the pixel book in the quiet pixel tower')
  assert.match(onPage('quiet-b', libraryLine), /<svg class="icon i-library"/, 'the line icon in the others')
})
