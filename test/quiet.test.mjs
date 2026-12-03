// Tests for the two towers of the board (December 2026): quiet-a, the Quiet pixel tower, with each session a window;
// quiet-b, the Drawn tower, with each session a card. Each is a value of the Look setting, served on the html element
// of every page. What moves, with Motion at its default: quiet-a's one timer, which moves the windows of working
// sessions a little and runs only while one shows and motion is allowed; the Drawn tower's dot on the card of a
// session that works; and in both the one fade of a card that starts to need you. One mark of a hidden page stops both
// (look.js). Every folder is a made-up one; no real board is asked. Run: node --test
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

const QUIET = ['quiet-a', 'quiet-b']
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
test('each tower is a Look of its own, kept in ui.json and served on the html element of every page', async () => {
  const { LOOKS, LOOK_NAMES, DEFAULT_LOOK, cleanLook } = await import('../src/ui/look.js')
  for (const v of QUIET) {
    assert.ok(LOOKS.includes(v), v)
    assert.ok(LOOK_NAMES[v] && !/[\u2013\u2014]/.test(LOOK_NAMES[v]), `${v} has a plain name`)
    assert.equal(cleanLook(v), v)
  }
  assert.equal(DEFAULT_LOOK, 'quiet-a', 'the quiet pixel tower is the default since 0.7.0')
  assert.equal(LOOKS[0], 'quiet-a', 'the menus list the default first')
  assert.deepEqual([...LOOKS], QUIET, 'two looks, no more')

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
      for (const f of ['pages.css', 'quiet.css', 'quiet-pixel.css', 'drawn.css']) {
        const css = await fetch(url + f)
        assert.equal(css.status, 200, f)
        assert.match(css.headers.get('content-type'), /text\/css/)
      }
    }
  } finally { server.close() }
})

test('the Look menus and the Settings page offer the two towers, and the tower\'s page loads their styles last', async () => {
  const { lookOptions } = await import('../src/ui/look.js')
  for (const f of ['index.html', 'library.html']) {
    for (const [v, name] of [['quiet-a', 'Quiet pixel tower'], ['quiet-b', 'Drawn tower']]) {
      const label = v === 'quiet-a' ? `${name} (default)` : name
      assert.ok(ui(f).includes(`<option value="${v}">${label}</option>`), `${f} offers ${label}`)
      assert.ok(lookOptions('quiet-b').includes(`<option value="${v}"${v === 'quiet-b' ? ' selected' : ''}>${label}</option>`), `Settings offers ${label}`)
    }
  }
  const links = [...ui('index.html').matchAll(/<link rel="stylesheet" href="\/([\w.-]+)">/g)].map((m) => m[1])
  assert.deepEqual(links.slice(-4), ['pages.css', 'quiet.css', 'quiet-pixel.css', 'drawn.css'], 'the shared styles, the towers\' shared rules, the Quiet pixel tower\'s, then the Drawn tower\'s')
})

// ---- The Motion setting: its choices say what moves
test('the Motion setting offers what moves now: working sessions and new needs (the default), only new needs, or off', async () => {
  const { MOTIONS, MOTION_NAMES, DEFAULT_MOTION, cleanMotion, motionOptions, workMoves } = await import('../src/ui/look.js')
  assert.deepEqual([...MOTIONS], ['all', 'needs', 'off'], 'the default first')
  assert.equal(DEFAULT_MOTION, 'all')
  assert.deepEqual({ ...MOTION_NAMES }, { all: 'Working sessions and new needs', needs: 'Only new needs', off: 'Off' })
  // A choice saved before keeps its value: "Needs you only" was the fade alone, and is Only new needs now.
  for (const v of MOTIONS) assert.equal(cleanMotion(v), v)
  for (const v of [null, undefined, 'on', 'constructor', '']) assert.equal(cleanMotion(v), 'all', String(v))
  assert.deepEqual(MOTIONS.map(workMoves), [true, false, false], 'working sessions move only with the default')
  assert.equal(motionOptions('needs'), '<option value="all">Working sessions and new needs (default)</option><option value="needs" selected>Only new needs</option><option value="off">Off</option>')
  // Every Motion menu: the tower's and the Library's Settings menu, and the Settings page's Board tab.
  for (const f of ['index.html', 'library.html']) {
    assert.ok(ui(f).includes('<select id="motion"><option value="all">Working sessions and new needs (default)</option><option value="needs">Only new needs</option><option value="off">Off</option></select>'), f)
    assert.doesNotMatch(ui(f), /Needs you only|in pixel art the rooms|clean look/, `${f}: no old words`)
  }
  for (const f of ['app.js', 'library-page.js']) assert.match(ui(f), /\$\('#motion'\)\.innerHTML = motionOptions\(/, `${f} fills its menu from the one list`)
  assert.match(ui('settings.js'), /<select id="set-motion">\$\{motionOptions\(motion\)\}<\/select>/)
  assert.doesNotMatch(ui('settings.js'), /Needs you only|in pixel art the rooms/)
  for (const f of ['app.js', 'library-page.js', 'settings.js', 'tower.js']) assert.doesNotMatch(ui(f), /MOTIONS\.includes|const MOTIONS/, `${f} uses look.js's choices, never a copy`)
})

// ---- Calm: nothing moves but the windows of working sessions in quiet-a, the dot in quiet-b, and the one fade
test('no tower starts an animation loop without a click, and quiet-a paints its windows still where none works', async () => {
  // The page: draw() paints quiet-a's windows with the board's Motion setting, its spire and its door, and nothing in
  // quiet-b, whose roof and door are lines in the markup.
  const app = ui('app.js')
  const draw = body(app, 'function draw() {')
  const pixel = draw.slice(draw.indexOf('if (!isDrawn()) {'), draw.indexOf('document.body.dataset.motion'))
  assert.ok(pixel.length > 20, 'draw() has a part for the Quiet pixel tower')
  assert.match(pixel, /paintPortraits\(lanes, \{ motion: ui\.motion \}\)/)
  assert.match(pixel, /paintSpire\(sp\)/)
  assert.match(pixel, /paintDoor\(door\)/)
  assert.doesNotMatch(pixel, /setInterval|setTimeout|requestAnimationFrame/, 'it starts nothing itself')
  // The page's own timers: the 3 second poll of the board's data, and nothing else that repeats or draws.
  assert.deepEqual([...app.matchAll(/setInterval\(([^)]*)\)/g)].map((m) => m[1]), ['refresh, 3000'])
  assert.doesNotMatch(app, /requestAnimationFrame/)
  // The towers' own code starts no timer at all.
  assert.doesNotMatch(ui('quiet.js'), /setInterval|setTimeout|requestAnimationFrame/)
  assert.doesNotMatch(body(ui('library.js'), 'export function libraryLine() {'), /canvas|setInterval|setTimeout|requestAnimationFrame/, 'the Library line has no picture to paint')
  // The one mark of a hidden page is set once, when the tower's page starts.
  assert.equal([...app.matchAll(/markHidden\(/g)].length, 1)
  assert.ok(app.indexOf('markHidden()') < app.indexOf('function draw() {'), 'at the start of the page, not at each drawing')

  // The styles: no animation runs without end or more than once, none runs with reduced motion or Motion off, and
  // no transition. The one fade answers a change of state. quiet-a's own styles animate nothing.
  const pixelCss = ui('quiet-pixel.css').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.doesNotMatch(pixelCss, /infinite|transition\s*:|animation|@keyframes/, 'quiet-pixel.css animates nothing')
  assert.ok(pixelCss.trim().startsWith(':root[data-look="quiet-a"] {') && !pixelCss.includes('quiet-b'), 'every rule of quiet-pixel.css is for quiet-a')
  const css = ui('quiet.css').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.ok(!css.includes('[data-look="quiet-a"]') && !css.includes('[data-look="quiet-b"]'), 'quiet.css keeps the shared rules only')
  assert.doesNotMatch(css, /infinite|transition\s*:|quiet-c/)
  const runs = [...css.matchAll(/animation:\s*([^;}]+)/g)].map((m) => m[1].trim())
  assert.ok(runs.length >= 2)
  for (const r of runs) assert.ok(r === 'none' || /^quiet-arrive [\d.]+s ease-out 1$/.test(r), `animation: ${r}`)
  assert.equal(runs.filter((r) => r !== 'none').length, 1, 'one fade, nothing else')
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*body:not\(\[data-motion="off"\]\) \.room\.q-card\.arrived \{ animation: quiet-arrive/, 'only with motion allowed and Motion not Off')
  assert.ok(ui('drawn.css').includes(':root[data-look="quiet-b"] {'), 'the Drawn tower has its styles in drawn.css')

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
    for (const [paint, w, h] of [[paintSpire, QUIET_SPIRE_W, QUIET_SPIRE_H], [paintDoor, QUIET_DOOR_W, QUIET_DOOR_H]]) {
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

test('quiet-a runs its one timer only while a working window shows, the page is not marked hidden and Motion is at its default', async () => {
  const tower = await import('../src/ui/tower.js')
  const { markHidden } = await import('../src/ui/look.js')
  const { paintPortraits, quietClockState, QUIET_FPS, LIVE } = tower
  assert.deepEqual([...LIVE], ['working', 'background'], 'only a session that works, or waits on its own work, moves')
  assert.ok(QUIET_FPS >= 1 && QUIET_FPS <= 4, 'a few frames a second at most')
  // A made-up page: its visibility, the system's reduced motion setting and the timers are stand-ins the test turns.
  // The page marks itself hidden with look.js's markHidden, as the tower's page does once when it starts.
  const keep = { document: globalThis.document, matchMedia: globalThis.matchMedia, setInterval: globalThis.setInterval, clearInterval: globalThis.clearInterval, io: globalThis.IntersectionObserver }
  const marks = new Set()
  const page = { hidden: false, on: {}, addEventListener(type, fn) { (this.on[type] ||= []).push(fn) }, documentElement: { toggleAttribute: (n, on) => { if (on) marks.add(n); else marks.delete(n) }, hasAttribute: (n) => marks.has(n) } }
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
    // The page starts: no window yet from an earlier test, then the hidden mark, as the tower's page does first.
    paintPortraits(root([]), { motion: 'all' })
    assert.equal(markHidden(page), true)
    // Nothing works: every window is painted once and nothing runs.
    const still = ['asks', 'yourturn', 'parked', 'ended'].map((s) => win(s))
    paintPortraits(root(still), { motion: 'all' })
    assert.equal(running(), false, 'no working window, no timer')
    assert.equal(started, 0)

    // A working window shows: one timer, at QUIET_FPS frames a second; painting again starts no second one.
    const working = win('working', { step: 'command' })
    paintPortraits(root([...still, working]))
    assert.equal(running(), true, 'a working window moves with the default Motion setting')
    assert.equal(started, 1)
    assert.equal([...timers.values()][0].ms, Math.round(1000 / QUIET_FPS))
    paintPortraits(root([...still, working]), { motion: 'all' })
    assert.equal(started, 1, 'one shared timer, never a second')
    // A frame repaints only the windows that move.
    const before = new Map(fills)
    tick()
    assert.ok(fills.get(working) > before.get(working), 'the working window is drawn again')
    for (const c of still) assert.equal(fills.get(c), before.get(c), `the ${c.dataset.state} window holds still`)

    // The page is hidden: the mark is set, the timer stops, and starts again when the page shows.
    page.hidden = true; fire(page.on.visibilitychange)
    assert.ok(marks.has('data-hidden'), 'the page is marked hidden')
    assert.equal(running(), false, 'stopped while the page is hidden')
    assert.equal(stopped, 1)
    page.hidden = false; fire(page.on.visibilitychange)
    assert.ok(!marks.has('data-hidden'))
    assert.equal(running(), true, 'running again when the page shows')
    assert.equal(page.on.visibilitychange.length, 1, 'one listener for the hidden mark, which the timer follows')

    // The system asks for less motion: it stops at once, and the windows show their still picture.
    system.reduced = true; fire(system.on)
    assert.equal(running(), false, 'stopped with reduced motion')
    paintPortraits(root([...still, working]), { motion: 'all' })
    assert.equal(running(), false, 'and it does not start again while reduced motion is on')
    system.reduced = false; fire(system.on)
    assert.equal(running(), true)

    // The board's Motion setting: Off and Only new needs keep the windows still; the default lets them move.
    paintPortraits(root([...still, working]), { motion: 'off' })
    assert.equal(running(), false, 'stopped with Motion off')
    tick()
    paintPortraits(root([...still, working]), { motion: 'all' })
    assert.equal(running(), true)
    paintPortraits(root([...still, working]), { motion: 'needs' })
    assert.equal(running(), false, 'stopped with Only new needs: only the fade of a card that starts to need you')
    paintPortraits(root([...still, working]), { motion: 'all' })
    assert.equal(running(), true)

    // When no session works any more, it stops.
    paintPortraits(root(still), { motion: 'all' })
    assert.equal(running(), false, 'stopped when none works')
    // A session that waits on its own work moves too, and a window taken off the page stops it at the next frame.
    const waiting = win('background')
    paintPortraits(root([waiting]), { motion: 'all' })
    assert.equal(running(), true, 'a background window moves')
    waiting.isConnected = false
    tick()
    assert.equal(running(), false, 'stopped when its window left the page')

    // Only the windows in the viewport count, when the browser can tell.
    const observers = []
    globalThis.IntersectionObserver = class { constructor(fn) { this.fn = fn; this.seen = []; observers.push(this) } observe(c) { this.seen.push(c) } disconnect() { this.seen = [] } }
    const far = win('working', { step: 'read' })
    paintPortraits(root([...still, far]), { motion: 'all' })
    assert.equal(running(), false, 'not before the browser says the window shows')
    const io = observers.at(-1)
    assert.deepEqual(io.seen, [far], 'only the working window is watched')
    io.fn([{ target: far, isIntersecting: true }])
    assert.equal(running(), true, 'running while it is on screen')
    io.fn([{ target: far, isIntersecting: false }])
    assert.equal(running(), false, 'stopped when it is scrolled away')
  } finally {
    paintPortraits(root([]), { motion: 'all' })
    for (const [k, v] of Object.entries({ document: keep.document, matchMedia: keep.matchMedia, setInterval: keep.setInterval, clearInterval: keep.clearInterval, IntersectionObserver: keep.io })) {
      if (v === undefined) delete globalThis[k]; else globalThis[k] = v
    }
  }
  assert.equal(running(), false)
  assert.equal(started - stopped, 0, 'every timer it started is stopped')
})

// ---- The Drawn tower: one sign of life, and no other look's styles
/** The selectors of the top-level blocks of a style sheet, its comments left out. */
function topBlocks(css) {
  const top = []
  let depth = 0, start = 0
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '{') { if (depth === 0) top.push(css.slice(start, i).trim()); depth++ }
    else if (css[i] === '}') { depth--; if (depth === 0) start = i + 1 }
  }
  assert.equal(depth, 0, 'the braces match')
  return top
}
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')

test('the Drawn tower has one sign of life, a dot on the card of a session that works, which stops with less motion, Motion not at its default, a hidden page or no session at work', async () => {
  const css = noComments(ui('drawn.css'))
  assert.doesNotMatch(css, /transition\s*:/)
  // One animation in the whole file, on one selector: the dot of a working card's window, only while the page shows
  // (no data-hidden on the html element) and Motion is at its default (data-motion="all" on the body).
  const runs = [...css.matchAll(/([^{};]+)\{\s*animation:\s*([^;}]+)/g)].map((m) => ({ sel: m[1].trim(), run: m[2].trim() }))
  assert.deepEqual(runs, [{ sel: '&:not([data-hidden]) body[data-motion="all"] .st-working .q-emblem::after', run: 'drawn-life 2.4s ease-in-out infinite' }])
  // Only when the system allows motion.
  const at = css.indexOf(runs[0].sel)
  assert.match(css.slice(css.lastIndexOf('@media', at), at), /^@media \(prefers-reduced-motion: no-preference\) \{\s*$/)
  // It only breathes: the dot fades a little and back, on the compositor, and moves nothing.
  assert.match(css, /@keyframes drawn-life \{ 50% \{ opacity: 0\.25; \} \}/)
  assert.equal([...css.matchAll(/@keyframes/g)].length, 1)
  // The dot itself is still and small; it is on a working card's window only.
  assert.match(css, /\.st-working \.q-emblem::after \{[^}]*width: 7px; height: 7px; border-radius: 50%;/)
  const { quietCard } = await import('../src/ui/quiet.js')
  for (const state of ['asks', 'yourturn', 'working', 'background', 'parked', 'ended']) {
    const html = onPage('quiet-b', () => quietCard({ id: 's', agent: 'Claude Code', state }, { title: 't', line: 'l', word: state, when: '1 min' }))
    assert.equal(/class="[^"]*\bst-working\b/.test(html), state === 'working', `${state}: a dot only while it works`)
  }
  // The page sets what the selector reads: Motion on the body at every drawing, and data-hidden while hidden.
  assert.match(body(ui('app.js'), 'function draw() {'), /document\.body\.dataset\.motion = ui\.motion/)
  const { markHidden, pageHidden } = await import('../src/ui/look.js')
  assert.equal(markHidden(), false, 'outside a page it does nothing')
  assert.equal(pageHidden(), false)
  const marks = new Set()
  const doc = Object.assign(new EventTarget(), { hidden: false, documentElement: { toggleAttribute: (n, on) => { if (on) marks.add(n); else marks.delete(n); return on }, hasAttribute: (n) => marks.has(n) } })
  assert.equal(markHidden(doc), true)
  assert.ok(!marks.has('data-hidden'), 'a page that shows')
  doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange'))
  assert.ok(marks.has('data-hidden'), 'hidden: the dot stops')
  assert.equal(pageHidden(doc), true)
  doc.hidden = false; doc.dispatchEvent(new Event('visibilitychange'))
  assert.ok(!marks.has('data-hidden'), 'shown again: it breathes again')
  assert.doesNotMatch(body(ui('look.js'), 'export function markHidden('), /setInterval|setTimeout|requestAnimationFrame/)
  assert.doesNotMatch(ui('quiet.js'), /markHidden|visibilitychange/, 'one mark only, set by look.js')
  assert.doesNotMatch(ui('tower.js'), /visibilitychange|visibilityState/, 'the timer reads the same mark')
})

test('each tower\'s styles are its own: drawn.css only for the Drawn tower, quiet-pixel.css only for the Quiet pixel tower, and both on every page', () => {
  const drawn = noComments(ui('drawn.css'))
  assert.deepEqual(topBlocks(drawn), [':root[data-look="quiet-b"]', '@keyframes drawn-life'])
  assert.deepEqual(topBlocks(noComments(ui('quiet-pixel.css'))), [':root[data-look="quiet-a"]'])
  for (const f of ['pages.css', 'quiet.css', 'quiet-pixel.css', 'tower.css', 'style.css']) assert.doesNotMatch(ui(f).replace(/\/\*[\s\S]*?\*\//g, ''), /quiet-b/, `${f} has no rule for the Drawn tower`)
  // The rules for markup that is gone are gone: the floor's icons, the flag's icon, the door's icon, the spire's window.
  assert.doesNotMatch(drawn, /\.sign svg\.icon|\.q-flag svg|\.summon-door svg|\.q-spire-window|\.spire, \.parapet|\.door-art|nth-child\(4n\)|\.q-library \.sign b/)
  // Every page of the board loads both, the Drawn tower's last.
  for (const f of ['index.html', 'library.html', 'prs.html', 'settings.html']) {
    const links = [...ui(f).matchAll(/<link rel="stylesheet" href="\/([\w.-]+)">/g)].map((m) => m[1])
    assert.deepEqual(links.slice(-2), ['quiet-pixel.css', 'drawn.css'], `${f} loads the looks' own files last`)
  }
})

// ---- The card of two lines
test('a session on the tower is a card of two lines: its task with one flag at most, then what it needs and how long', async () => {
  const { quietCard, quietFlag, quietEmblem, quietRoof, CACHE_FLAG } = await import('../src/ui/quiet.js')
  const now = Date.now()
  const s = { id: 's1', agent: 'Claude Code', state: 'asks', since: now - 6e4, actions: [{ key: 'k', text: 'Say whether to open the pull request', done: false }] }
  const o = { title: 'Retries <on> "timeout"', line: 'Say whether to open the pull request', more: 2, when: '6 min', word: 'asks you', need: true, flag: null, sel: true, arrived: true }
  for (const look of ['quiet-b']) {
    const html = onPage(look, () => quietCard(s, o))
    assert.match(html, /^<article class="room q-card st-asks wants sel arrived" data-id="s1" data-agent="Claude Code" tabindex="0"/, 'in the Tab order')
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
  for (const look of QUIET) {
    const flagged = onPage(look, () => quietCard(s, { ...o, flag: quietFlag(stuck, null, now) }))
    assert.match(flagged, /<span class="q-flag f-warn" title="May be stuck: [^"]+">May be stuck<\/span>/, `${look}: the flag is words only`)
  }

  // The roof of the Drawn tower: a spire behind twelve battlements, a picture only. The cone is open at its foot, so
  // in the drawing the wall's line is its foot. No window in the spire, and eight battlements on a phone.
  const roof = quietRoof()
  assert.match(roof, /^<div class="q-roof" aria-hidden="true">/)
  assert.equal(roof.match(/<span><\/span>/g).length, 12)
  assert.match(roof, /<path class="q-spire-cone" d="M16 120 L60 14 L104 120"\/>/)
  assert.doesNotMatch(roof, /circle|q-spire-window/)
  assert.match(ui('drawn.css'), /\.q-merlons span:nth-child\(3n\) \{ display: none; \}/)
  for (const f of ['quiet.js', 'quiet.css', 'quiet-pixel.css', 'drawn.css']) assert.doesNotMatch(ui(f), /[\u2013\u2014]|[\p{Extended_Pictographic}]/u, `${f}: no dash and no emoji`)
})

test('both towers keep every floor in the same order, with the Library as one line with the rank', async () => {
  const app = ui('app.js')
  const view = body(app, 'function towerView() {')
  const order = ['decisionBoard(', 'FLOOR.needs', 'FLOOR.working', 'FLOOR.brewing', 'FLOOR.parked', 'FLOOR.ended', 'ciFloor()', 'libraryLine()', 'summonDoor(drawn)']
  const at = order.map((k) => view.indexOf(k))
  assert.ok(at.every((i) => i > 0), 'every floor is there')
  assert.deepEqual([...at].sort((x, y) => x - y), at, 'in the same order as in the other looks')
  assert.match(app, /function card\(s\) \{[\s\S]*?return quietCard\(s, \{/, 'every floor draws its sessions as cards of two lines')
  // The Drawn tower's roof and door are in the markup; the Quiet pixel tower's spire, battlements and door are pictures.
  assert.match(view, /\$\{drawn \? quietRoof\(\) : '<canvas class="spire"/)
  assert.match(view, /\$\{drawn \? '' : '<div class="parapet" aria-hidden="true"><\/div>'\}/)
  assert.match(body(app, 'function summonDoor('), /\$\{drawn \? '' : '<canvas class="door-art"/)
  assert.doesNotMatch(body(app, 'function summonDoor('), /lineIcon|icon\(/, 'the door has no icon')
  for (const f of ['app.js', 'decisions.js', 'library.js', 'since.js']) assert.doesNotMatch(ui(f), /class="sign"[^>]*>\$\{lineIcon|<h2 class="sign"[^>]*>\$\{signIcon|since-line" role="status">\$\{lineIcon/, `${f}: no icon on a floor's name or the since line`)
  assert.equal([...app.matchAll(/list\.map\(card\)/g)].length, 2, 'the floors and the parts of the lower floor')

  const { libraryLine } = await import('../src/ui/library.js')
  for (const look of ['quiet-a', 'quiet-b']) {
    const html = onPage(look, libraryLine)
    assert.match(html, /<a class="q-lib" href="\/library" aria-label="Open the Library\. Novice\./)
    assert.match(html, /<span class="q-lib-line"><b>Novice<\/b>/, `${look}: the rank first, on one line`)
    assert.doesNotMatch(html, /lib-bar|<canvas|lib-plate/, 'no bar and no picture to paint')
    assert.match(html, /<h2 class="sign">Library<\/h2>/, `${look}: the floor's name has no count, the line says it`)
  }
  assert.match(onPage('quiet-a', libraryLine), /class="px-icon"/, 'the pixel book in the quiet pixel tower')
  assert.match(onPage('quiet-b', libraryLine), /<svg class="icon i-library"/, 'the line icon in the others')
})
