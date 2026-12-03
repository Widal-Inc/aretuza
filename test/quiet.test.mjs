// Tests for the three quiet towers of the board (December 2026): quiet-a, the pixel tower kept still; quiet-b, a
// drawn tower with cards; quiet-c, a tower of cards. Each is a value of the Look setting, served on the html element
// of every page, and none starts an animation loop or a drawing timer without a click. The Drawn tower has one sign
// of life, a dot on the card of a session that works, and its styles need no other look's (drawn.css). Every folder
// is a made-up one; no real board is asked. Run: node --test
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
      for (const f of ['quiet.css', 'drawn.css']) {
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
  assert.deepEqual(links.slice(-2), ['quiet.css', 'drawn.css'], 'the quiet towers\' styles, then the Drawn tower\'s')
})

// ---- Calm: nothing moves on its own
test('no quiet tower starts an animation loop or a drawing timer without a click', async () => {
  // The page: in a quiet tower draw() paints once, still, and never mounts the pixel tower's animated rooms.
  const app = ui('app.js')
  const draw = body(app, 'function draw() {')
  const quiet = draw.slice(draw.indexOf('if (isQuiet()) {'), draw.indexOf('} else if (!isClean()) {'))
  assert.ok(quiet.length > 20, 'draw() has a branch for the quiet towers')
  assert.match(quiet, /paintPortraits\(lanes\)/)
  assert.match(quiet, /paintSpire\(sp, \{ sky: false \}\)/, 'the spire without the moon and stars')
  assert.doesNotMatch(quiet, /mountTower|setInterval|setTimeout|requestAnimationFrame|paintLibraryRooms/, 'the quiet branch starts nothing')
  assert.ok(draw.indexOf('mountTower(') > draw.indexOf('} else if (!isClean()) {'), 'only the pixel look mounts the animated rooms')
  // The page's own timers: the 3 second poll of the board's data, and nothing else that repeats or draws.
  assert.deepEqual([...app.matchAll(/setInterval\(([^)]*)\)/g)].map((m) => m[1]), ['refresh, 3000'])
  assert.doesNotMatch(app, /requestAnimationFrame/)
  // The quiet towers' own code starts no timer at all.
  assert.doesNotMatch(ui('quiet.js'), /setInterval|setTimeout|requestAnimationFrame/)
  assert.doesNotMatch(body(ui('library.js'), 'export function libraryLine() {'), /canvas|setInterval|setTimeout|requestAnimationFrame/, 'the Library line has no picture to paint')

  // The styles: no animation runs without end or more than once, none runs with reduced motion or Motion off, and
  // no transition. The one fade answers a change of state.
  const css = ui('quiet.css').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.doesNotMatch(css, /infinite|transition\s*:/)
  const runs = [...css.matchAll(/animation:\s*([^;}]+)/g)].map((m) => m[1].trim())
  assert.ok(runs.length >= 2)
  for (const r of runs) assert.ok(r === 'none' || /^quiet-arrive [\d.]+s ease-out 1$/.test(r), `animation: ${r}`)
  assert.equal(runs.filter((r) => r !== 'none').length, 1, 'one fade, nothing else')
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*body:not\(\[data-motion="off"\]\) \.room\.q-card\.arrived \{ animation: quiet-arrive/, 'only with motion allowed and Motion not Off')
  assert.match(css, /\.room\.q-card\.arrived, \.room\.q-card\.arrived \.bubble \{ animation: none; \}/, 'the pixel tower\'s bob and blink are off in every quiet tower')
  for (const look of ['quiet-a', 'quiet-c']) assert.ok(css.includes(`:root[data-look="${look}"]`), `${look} has its styles`)
  assert.ok(!css.includes('[data-look="quiet-b"]') && ui('drawn.css').includes(':root[data-look="quiet-b"] {'), 'the Drawn tower has its styles in drawn.css')

  // Painting the portraits, the spire and the door, as draw() does, schedules nothing.
  const calls = []
  const keep = { setInterval: globalThis.setInterval, setTimeout: globalThis.setTimeout, raf: globalThis.requestAnimationFrame }
  globalThis.setInterval = (...a) => { calls.push('setInterval'); return keep.setInterval(...a) }
  globalThis.setTimeout = (...a) => { calls.push('setTimeout'); return keep.setTimeout(...a) }
  globalThis.requestAnimationFrame = () => { calls.push('requestAnimationFrame'); return 0 }
  try {
    const { paintPortraits, paintSpire, paintDoor, PORTRAIT } = await import('../src/ui/tower.js')
    const fills = []
    const ctx = { clearRect() {}, fillRect(x, y, w, h) { fills.push([x, y, w, h]) }, set fillStyle(v) {}, get fillStyle() { return '' } }
    const canvas = (dataset = {}) => ({ width: 0, height: 0, dataset, getContext: () => ctx })
    const portraits = ['asks', 'working', 'background', 'parked', 'ended'].map((state, i) => canvas({ portrait: '', state, agent: 'Claude Code', seed: `s${i}`, level: '3' }))
    paintPortraits({ querySelectorAll: (sel) => (sel === 'canvas[data-portrait]' ? portraits : []) })
    for (const c of portraits) assert.deepEqual([c.width, c.height], [PORTRAIT, PORTRAIT])
    assert.ok(fills.length > 100, 'the mages are painted')
    assert.ok(fills.every(([x, y, w, h]) => x >= 0 && y >= 0 && x + w <= PORTRAIT && y + h <= PORTRAIT), 'inside the portrait')
    paintSpire(canvas(), { sky: false })
    paintDoor(canvas())
  } finally {
    globalThis.setInterval = keep.setInterval; globalThis.setTimeout = keep.setTimeout
    if (keep.raf === undefined) delete globalThis.requestAnimationFrame; else globalThis.requestAnimationFrame = keep.raf
  }
  assert.deepEqual(calls, [], 'no timer and no animation frame')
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

test('the Drawn tower has one sign of life, a dot on the card of a session that works, which stops with less motion, Motion Off, a hidden page or no session at work', async () => {
  const css = noComments(ui('drawn.css'))
  assert.doesNotMatch(css, /transition\s*:/)
  // One animation in the whole file, on one selector: the dot of a working card's window, only while the page shows
  // (no data-hidden on the html element) and Motion is not Off (data-motion on the body).
  const runs = [...css.matchAll(/([^{};]+)\{\s*animation:\s*([^;}]+)/g)].map((m) => ({ sel: m[1].trim(), run: m[2].trim() }))
  assert.deepEqual(runs, [{ sel: '&:not([data-hidden]) body:not([data-motion="off"]) .st-working .q-emblem::after', run: 'drawn-life 2.4s ease-in-out infinite' }])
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
  const { markHidden } = await import('../src/ui/quiet.js')
  assert.equal(markHidden(), false, 'outside a page it does nothing')
  const marks = new Set()
  const doc = Object.assign(new EventTarget(), { hidden: false, documentElement: { toggleAttribute: (n, on) => { if (on) marks.add(n); else marks.delete(n); return on } } })
  assert.equal(markHidden(doc), true)
  assert.ok(!marks.has('data-hidden'), 'a page that shows')
  doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange'))
  assert.ok(marks.has('data-hidden'), 'hidden: the dot stops')
  doc.hidden = false; doc.dispatchEvent(new Event('visibilitychange'))
  assert.ok(!marks.has('data-hidden'), 'shown again: it breathes again')
  assert.doesNotMatch(body(ui('quiet.js'), 'export function markHidden('), /setInterval|setTimeout|requestAnimationFrame/)
})

test('the Drawn tower needs nothing from clean.css: no rule there applies to it, and drawn.css holds every style it draws with', () => {
  // No rule of clean.css applies to quiet-b; the one that hides the clean family's icons in the pixel looks leaves it out.
  const clean = noComments(ui('clean.css'))
  for (const sel of topBlocks(clean)) {
    if (sel.startsWith('@keyframes')) continue
    if (sel.startsWith(':root:not(')) assert.ok(sel.includes('[data-look="quiet-b"]'), `${sel}: the Drawn tower keeps its icons`)
    else assert.ok(!sel.includes('quiet-b'), `${sel} does not apply to the Drawn tower`)
  }
  // Every rule of drawn.css is under the Drawn tower, so no other look gets a style from it.
  const drawn = noComments(ui('drawn.css'))
  assert.deepEqual(topBlocks(drawn), [':root[data-look="quiet-b"]', '@keyframes drawn-life'])
  // Every class clean.css styles is styled in drawn.css too, but for the clean look's own card and Library room, which
  // the Drawn tower does not draw (it draws quiet.js's card of two lines and the Library as one line), and the color of
  // the icon on the Working floor's name, which it hides.
  const classes = (t) => new Set([...t.matchAll(/\.([a-z][\w-]*)/g)].map((m) => m[1]))
  const notDrawn = ['card-icon', 'plate', 'plate-title', 'what', 'board-link', 'bubble', 'bubble-more', 'plate-warn', 'meta', 'todo-chip', 'arrived', 'lib-room', 'lib-room-icon', 'lib-plate', 'lib-plate-title', 'lib-plate-meta', 'unsent', 'f-working']
  const has = classes(drawn)
  assert.deepEqual([...classes(clean)].filter((c) => !has.has(c) && !notDrawn.includes(c)), [], 'drawn.css styles every class clean.css does')
  // Every page of the board loads drawn.css, after clean.css.
  for (const f of ['index.html', 'library.html', 'prs.html', 'settings.html']) {
    const links = [...ui(f).matchAll(/<link rel="stylesheet" href="\/([\w.-]+)">/g)].map((m) => m[1])
    assert.equal(links.at(-1), 'drawn.css', `${f} loads drawn.css last`)
    assert.ok(links.indexOf('clean.css') < links.indexOf('drawn.css'), f)
  }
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
  assert.match(a, /<canvas class="q-portrait" data-portrait data-state="asks" data-agent="Claude Code" data-seed="s1" data-level="4" width="24" height="24" aria-hidden="true"><\/canvas>/, 'the quiet pixel tower shows a still portrait')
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

  // The roof of B and C: a spire behind battlements, a picture only. The cone is open at its foot, so in the
  // Drawn tower the wall's line is its foot; the Drawn tower shows twelve of the sixteen merlons.
  const roof = quietRoof()
  assert.match(roof, /^<div class="q-roof" aria-hidden="true">/)
  assert.equal(roof.match(/<span><\/span>/g).length, 16)
  assert.match(roof, /<path class="q-spire-cone" d="M16 120 L60 14 L104 120"\/>/)
  assert.match(ui('drawn.css'), /\.q-merlons span:nth-child\(4n\) \{ display: none; \}/)
  for (const f of ['quiet.js', 'quiet.css', 'drawn.css']) assert.doesNotMatch(ui(f), /[\u2013\u2014]|[\p{Extended_Pictographic}]/u, `${f}: no dash and no emoji`)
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
