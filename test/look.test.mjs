// Tests for the board's looks (December 2026): the Quiet pixel tower, the default since 0.7.0, the Drawn tower, Clean,
// with session cards and the board's own line icons, Pixel art, the tower as it was, and the Tower of cards (the three
// quiet towers are tested on their own in quiet.test.mjs). The look is kept in ui.json in the tool's folder and written on
// the html element of every page the server serves. Each icon has a label, no page holds an emoji, and the pixel
// look draws exactly what it drew before. Every folder is a made-up one; no real board is asked. Run: node --test
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'aretuza-code-look-test-'))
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

const awaitLook = await import('../src/ui/look.js')
const ui = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')
const PAGES = { '': 'index.html', library: 'library.html', prs: 'prs.html', settings: 'settings.html' }
/** Runs `fn` as if on a page of the board with the given look, then leaves no page behind. */
function onPage(look, fn) {
  const had = globalThis.document
  globalThis.document = { documentElement: { dataset: { look } }, querySelector: () => null }
  try { return fn() } finally { if (had === undefined) delete globalThis.document; else globalThis.document = had }
}

// ---- The setting, and the html element of each page
test('the look is the Quiet pixel tower by default, kept in ui.json when chosen, and written on the html element of /, /library, /prs and /settings', async () => {
  const { startUi, pageHtml } = await import('../src/ui.mjs')
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  const page = async (p) => { const r = await fetch(url + p); return { type: r.headers.get('content-type'), cache: r.headers.get('cache-control'), text: await r.text() } }
  const look = async (v) => { const r = await fetch(url + 'api/look', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ look: v }) }); return { status: r.status, body: await r.json() } }
  try {
    // A new install: no ui.json at all.
    for (const p of Object.keys(PAGES)) {
      const r = await page(p)
      assert.match(r.type, /text\/html/, `/${p}`)
      assert.match(r.text, /^<!doctype html>\n<html lang="en" data-look="quiet-a">/, `/${p} shows the quiet pixel tower first`)
      assert.equal(r.cache, 'no-store', `/${p} is never kept by the browser, so a new look shows at once`)
      assert.match(r.text, /<link rel="stylesheet" href="\/clean\.css">/, `/${p} has the clean look's styles`)
    }
    assert.equal((await (await fetch(url + 'api/settings')).json()).look, 'quiet-a')
    assert.equal((await (await fetch(url + 'api/board')).json()).look, 'quiet-a', 'the board tells an open page the look, so another page follows a change')

    // Chosen: kept in ui.json next to the other board settings, and served on every page.
    assert.deepEqual(await look('pixel'), { status: 200, body: { look: 'pixel' } })
    const saved = JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'ui.json'), 'utf8'))
    assert.equal(saved.look, 'pixel')
    for (const p of Object.keys(PAGES)) assert.match((await page(p)).text, /<html lang="en" data-look="pixel">/, `/${p} in pixel art`)
    assert.equal((await (await fetch(url + 'api/settings')).json()).look, 'pixel')

    // Anything else is refused, and the look stays as it was.
    const bad = await look('neon')
    assert.equal(bad.status, 400)
    assert.match(bad.body.error, /"quiet-a", "quiet-b", "clean", "pixel" or "quiet-c"/)
    assert.match((await page('')).text, /data-look="pixel"/)

    // An existing install that never chose a look, with its other settings, shows the quiet pixel tower too.
    writeFileSync(join(process.env.ARETUZA_HOME, 'ui.json'), JSON.stringify({ summaries: false, prs: { staleDays: 7 } }))
    for (const p of Object.keys(PAGES)) assert.match((await page(p)).text, /<html lang="en" data-look="quiet-a">/, `/${p} of an older install`)
    assert.deepEqual(await look('clean'), { status: 200, body: { look: 'clean' } })
    const kept = JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'ui.json'), 'utf8'))
    assert.deepEqual(kept, { summaries: false, prs: { staleDays: 7 }, look: 'clean' }, 'the other settings stay as they were')
    // A look the person chose stays when the default changes: an install that chose Clean keeps it.
    for (const p of Object.keys(PAGES)) assert.match((await page(p)).text, /<html lang="en" data-look="clean">/, `/${p} keeps the chosen clean look`)
    // A look in a broken file is not trusted.
    writeFileSync(join(process.env.ARETUZA_HOME, 'ui.json'), JSON.stringify({ look: '"><script>' }))
    assert.match((await page('')).text, /<html lang="en" data-look="quiet-a">/)
  } finally { server.close() }
  assert.equal(pageHtml('<!doctype html>\n<html lang="en" data-look="pixel">\n<head>', 'clean'), '<!doctype html>\n<html lang="en" data-look="clean">\n<head>', 'one look on the element, never two')
  assert.equal(pageHtml('<html>', 'nonsense'), '<html data-look="quiet-a">')
})

test('the Look choice is in the Settings menu of the tower and the Library, and on the Settings page under The board', () => {
  for (const f of ['index.html', 'library.html']) {
    const html = ui(f)
    const menu = html.slice(html.indexOf('<details class="settings"'), html.indexOf('</details>'))
    assert.match(menu, /<label class="set-row look-pick"[^>]*><span>Look<\/span><select id="look"><option value="quiet-a">Quiet pixel tower \(default\)<\/option><option value="quiet-b">Drawn tower<\/option><option value="clean">Clean<\/option><option value="pixel">Pixel art<\/option><option value="quiet-c">Tower of cards<\/option><\/select><\/label>/, `${f}: a quick choice in the menu, the default first`)
  }
  for (const f of ['app.js', 'library-page.js']) {
    assert.match(ui(f), /chooseLook\(e\.target\.value\)/, `${f} saves the choice with the server`)
    assert.match(ui(f), /watchLook\(relook\)/, `${f} follows a choice made in another tab`)
    assert.match(ui(f), /b\.look && !\w+\.choosingLook && showLook\(b\.look\)/, `${f} follows a choice made in another browser`)
  }
  const js = ui('settings.js')
  const board = js.slice(js.indexOf('function boardCard()'), js.indexOf('// ---- Library'))
  assert.match(board, /<label for="set-look"><b>Look<\/b>/)
  assert.match(board, /lookOptions\(\)/)
  assert.ok(board.indexOf('set-look') < board.indexOf('summaries-on') && board.indexOf('summaries-on') < board.indexOf('set-motion'), 'Look, then Summaries, then Motion')
  assert.match(js, /e\.target\.id === 'set-look'\) \{\s*chooseLook\(/)
  const { lookOptions, LOOKS, DEFAULT_LOOK, cleanLook } = awaitLook
  assert.deepEqual(LOOKS, ['quiet-a', 'quiet-b', 'clean', 'pixel', 'quiet-c'], 'the default first')
  assert.equal(DEFAULT_LOOK, 'quiet-a')
  assert.equal(cleanLook('pixel'), 'pixel')
  assert.equal(cleanLook('clean'), 'clean', 'a chosen look stays')
  assert.equal(cleanLook(undefined), 'quiet-a')
  assert.equal(lookOptions('pixel'), '<option value="quiet-a">Quiet pixel tower (default)</option><option value="quiet-b">Drawn tower</option><option value="clean">Clean</option><option value="pixel" selected>Pixel art</option><option value="quiet-c">Tower of cards</option>')
  assert.equal(lookOptions('quiet-a').split('</option>')[0], '<option value="quiet-a" selected>Quiet pixel tower (default)')
})

test('no page links the experimental board v2 any more, and the Settings page has six tabs, each with its address', () => {
  for (const f of ['index.html', 'library.html', 'prs.html', 'settings.html', 'settings.js', 'app.js', 'library-page.js']) assert.doesNotMatch(ui(f), /href="\/v2"|Board v2/, `${f} has no link to v2`)
  const html = ui('settings.html')
  const tabs = [...html.matchAll(/<button type="button" role="tab" id="tab-([a-z]+)" aria-controls="panel-\1" aria-selected="(true|false)"(?: tabindex="-1")?>([^<]+)<\/button>/g)].map((m) => [m[1], m[3], m[2]])
  assert.deepEqual(tabs, [['connections', 'Connections', 'true'], ['agents', 'Agents', 'false'], ['notifications', 'Notifications', 'false'], ['prs', 'Pull requests', 'false'], ['board', 'Board', 'false'], ['library', 'Library', 'false']])
  assert.match(html, /<div class="set-tabs" role="tablist" aria-label="Parts of the settings">/)
  const panel = (id) => html.slice(html.indexOf(`id="panel-${id}"`), html.indexOf('</div>', html.indexOf(`id="panel-${id}"`)))
  const parts = { connections: ['team', 'hub', 'linear'], agents: ['keys', 'agents'], notifications: ['notifications'], prs: ['prs'], board: ['board'], library: ['library'] }
  for (const [tab, ids] of Object.entries(parts)) {
    assert.match(html, new RegExp(`<div class="set-panel" role="tabpanel" id="panel-${tab}" aria-labelledby="tab-${tab}"${tab === 'connections' ? '' : ' hidden'}>`), tab)
    assert.deepEqual([...panel(tab).matchAll(/<section class="set-card" id="([a-z]+)"/g)].map((m) => m[1]), ids, `the tab ${tab} holds its parts`)
  }
  const js = ui('settings.js')
  assert.match(js, /const TABS = Object\.freeze\(\{ connections: \['team', 'hub', 'linear'\], agents: \['keys', 'agents'\], notifications: \['notifications'\], prs: \['prs'\], board: \['board'\], library: \['library'\] \}\)/, 'the script knows the same parts')
  for (const key of ['ArrowRight', 'ArrowLeft', 'Home', 'End']) assert.ok(js.includes(key), `${key} moves between the tabs`)
  assert.match(js, /window\.addEventListener\('hashchange', followHash\)/, 'Back and Forward follow the address')
  assert.match(js, /location\.hash = name/, 'a click is a new entry in the history')
  assert.match(ui('settings.css'), /\.set-tabs \{ display: flex; flex-wrap: wrap;/, 'on a phone the tabs wrap, so the page never scrolls sideways')
})

// ---- The icons
test('each icon is our own line drawing with a label: 20 by 20, a line of 1.5 in the text color, and a name for screen readers', async () => {
  const { ICONS, ICON_NAMES, icon, cleanIcon, STEP_ICON, sessionIcon, classIcon, JOB_ICON } = await import('../src/ui/icons.js')
  assert.ok(ICON_NAMES.length >= 40)
  // Every meaning the board shows as a prop or a word has an icon.
  for (const n of ['terminal', 'edit', 'read', 'search', 'helper', 'web', 'background', 'needs', 'question', 'decision', 'idle', 'ended', 'pr', 'checks-fail', 'checks-pass', 'merge', 'library', 'lesson', 'practice', 'summon', 'scout', 'builder', 'judge', 'warden', 'tester', 'scribe', 'enricher', 'settings', 'hub', 'team', 'notification', 'stuck', 'shared']) assert.ok(ICONS[n], `an icon for ${n}`)
  for (const n of ICON_NAMES) {
    const i = ICONS[n]
    assert.ok(typeof i.label === 'string' && i.label.length > 2 && !/[\u2013\u2014]/.test(i.label), `${n} has a label in plain words`)
    assert.doesNotMatch(i.svg, /<(image|text|use|script|foreignObject)|href=|fill="(?!none)|stroke="#|style=/, `${n} is plain lines only`)
    const svg = icon(n)
    assert.match(svg, /^<svg class="icon i-[a-z-]+" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1\.5" stroke-linecap="round" stroke-linejoin="round" role="img" aria-label="[^"]+" focusable="false"><title>[^<]+<\/title>/, n)
    assert.ok(svg.includes(`aria-label="${i.label}"`), `${n} is named by its label`)
    const hidden = icon(n, { hidden: true, size: 20 })
    assert.match(hidden, /width="20" height="20"[^>]* aria-hidden="true" focusable="false">/, `${n} next to its own text is skipped by a screen reader`)
    assert.doesNotMatch(hidden, /<title>|aria-label/)
  }
  assert.match(icon('pr', { label: 'Pull request "12" <b>' }), /aria-label="Pull request &quot;12&quot; &lt;b&gt;"/, 'a label is escaped')
  assert.equal(icon('no-such-icon'), '')
  // Each kind of step, state, class and job has its icon.
  for (const kind of ['command', 'edit', 'read', 'search', 'subagent', 'web', 'tool', 'none']) assert.ok(ICONS[STEP_ICON[kind]], kind)
  assert.equal(sessionIcon({ state: 'working', lastStep: { kind: 'command' } }), 'terminal')
  assert.equal(sessionIcon({ state: 'asks' }, true), 'question')
  assert.equal(sessionIcon({ state: 'parked' }, true), 'needs', 'an idle session that waits for you')
  assert.equal(sessionIcon({ state: 'background' }), 'background')
  assert.equal(sessionIcon({ state: 'ended' }), 'ended')
  for (const f of readdirSync(new URL('../src/classes', import.meta.url))) {
    const id = JSON.parse(readFileSync(new URL(`../src/classes/${f}`, import.meta.url), 'utf8')).id
    assert.equal(classIcon(id), id, `the class ${id} has its own icon`)
  }
  assert.equal(classIcon('my-own-class'), 'helper')
  const { JOBS } = await import('../src/ui/prs-view.js')
  for (const [id] of JOBS) assert.ok(ICONS[JOB_ICON[id]], `the job ${id}`)
  // In the pixel look and outside a page, no line icon is drawn at all.
  assert.equal(cleanIcon('pr'), '')
  assert.equal(onPage('pixel', () => cleanIcon('pr')), '')
  assert.match(onPage('clean', () => cleanIcon('pr', { hidden: true })), /^<svg class="icon i-pr"/)
})

test('no emoji in any page, script or style of the board, and no icon font or icon library', () => {
  const files = []
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else files.push(p) } }
  walk(new URL('../src/ui', import.meta.url).pathname)
  assert.ok(files.length > 20)
  for (const f of files) {
    const text = readFileSync(f, 'utf8')
    const found = text.match(/[\p{Extended_Pictographic}\u{1F000}-\u{1FAFF}\u{FE0F}\u{200D}]/u)
    assert.equal(found, null, `${f} has the character ${found?.[0]} (U+${found?.[0].codePointAt(0).toString(16)})`)
    assert.doesNotMatch(text, /@font-face|font-awesome|material-icons|lucide|heroicons|feather-icons|bootstrap-icons/i, `${f} loads no icon font or library`)
  }
})

// ---- The pixel look stays as it was
test('the pixel look draws what it drew before: no line icon, its own pictures, and the clean styles only under data-look="clean"', async () => {
  const { decisionBoard } = await import('../src/ui/decisions.js')
  const { prRow } = await import('../src/ui/prs-view.js')
  const { libraryFloor } = await import('../src/ui/library.js')
  const s = { id: 's1', name: 'shop-api', state: 'asks', since: Date.now() - 60e3, actions: [{ key: 'k1', text: 'Say whether to open the pull request', done: false }] }
  const pr = { key: 'acme/shop#12', repo: 'acme/shop', number: 12, title: 'Retries', url: 'https://github.com/acme/shop/pull/12', job: { id: 'fix', label: 'Fix the failing checks', why: 'A check fails.' }, checks: { total: 2, fail: 1, failing: [{ name: 'test' }] } }
  for (const [name, draw] of [['decision board', () => decisionBoard([s])], ['pull request row', () => prRow(pr)], ['Library room', () => libraryFloor()]]) {
    const plain = draw()
    assert.doesNotMatch(plain, /class="icon /, `${name}: no line icon outside a page`)
    assert.equal(onPage('pixel', draw), plain, `${name}: the pixel look draws the same as before`)
    assert.match(onPage('clean', draw), /<svg class="icon i-/, `${name}: the clean look has its icons`)
  }
  assert.match(onPage('pixel', libraryFloor), /class="lib-shelves"|data-library/, 'the Library room keeps its picture in pixel art')
  assert.match(onPage('clean', libraryFloor), /class="lib-room-icon"/)
  assert.doesNotMatch(onPage('clean', libraryFloor), /data-library|lib-shelves/, 'no picture of the Library in the clean look')

  // The tower paints its rooms, spire, Library and door only in the pixel look; its drawing code is untouched.
  const app = ui('app.js')
  assert.match(app, /if \(!isClean\(\)\) \{\s*mountTower\(lanes, \{ motion: ui\.motion \}\); fitHints\(\); const sp = \$\('\.spire'\); if \(sp\) paintSpire\(sp\); paintLibraryRooms\(lanes\)\s*const door = \$\('\.door-art'\); if \(door\) paintDoor\(door\)/)
  assert.match(app, /\$\{isClean\(\) \? `<span class="card-icon">/, 'a card icon only in the clean look')
  assert.match(app, /isClean\(\) && s\.filesCount/, 'the files on a card only in the clean look')
  for (const f of ['tower.js', 'tower.css', 'logo.js', 'rewards.js', 'rank.js']) assert.doesNotMatch(ui(f), /data-look|isClean|clean\.css/, `${f} is the pixel look's own and knows nothing of the clean one`)
  const { pixelIcon } = await import('../src/ui/rewards.js')
  assert.match(pixelIcon('book'), /^<svg class="px-icon"/, 'the Library\'s pixel icons are as they were')

  // Every rule of clean.css is under the clean look and the tower of cards (quiet-c), except the one that hides the
  // clean family's own elements in the pixel family. So the pixel look gets no new style, and the Drawn tower (quiet-b),
  // of the clean family too, takes nothing from it: its styles are in drawn.css (quiet.test.mjs).
  const css = ui('clean.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const top = []
  let depth = 0, start = 0
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '{') { if (depth === 0) top.push(css.slice(start, i).trim()); depth++ }
    else if (css[i] === '}') { depth--; if (depth === 0) start = i + 1 }
  }
  assert.equal(depth, 0, 'the braces of clean.css match')
  const family = '[data-look="clean"], [data-look="quiet-b"], [data-look="quiet-c"]'
  assert.deepEqual(top, [`:root:not(${family}) :is(svg.icon, .card-icon, .lib-room-icon, .set-agent-icon, .sum-icon)`, ':root:is([data-look="clean"], [data-look="quiet-c"])', '@keyframes clean-arrive'])
  assert.ok(css.includes(`:root:not(${family}) :is(`) && /:root:not\([^{]*\) :is\([^)]*\) \{ display: none !important; \}/.test(css), 'the clean look\'s own elements never show in the pixel look')
  // The clean styles come after the pixel look's own on every page, then the quiet towers' styles on the tower's page,
  // and the Drawn tower's last on every page.
  for (const f of Object.values(PAGES)) {
    const links = [...ui(f).matchAll(/<link rel="stylesheet" href="\/([\w.-]+)">/g)].map((m) => m[1])
    assert.deepEqual(links.slice(-3), f === 'index.html' ? ['quiet.css', 'quiet-pixel.css', 'drawn.css'] : [links.at(-3), 'clean.css', 'drawn.css'], `${f} loads clean.css after the pixel styles`)
  }
  assert.match(css, /@media \(prefers-reduced-motion: no-preference\) \{\s*\.room\.arrived \{ animation: clean-arrive/, 'a card moves only when the system allows motion')
  assert.match(css, /body\[data-motion="off"\] \.room\.arrived \{ animation: none; \}/, 'and never with Motion off')
})

test('AGENTS.md asks that all looks keep the same features', () => {
  const agents = readFileSync(new URL('../AGENTS.md', import.meta.url), 'utf8')
  assert.match(agents, /the looks of the board/i)
  assert.match(agents, /same features/i)
})
