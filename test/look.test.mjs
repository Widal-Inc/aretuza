// Tests for the board's two looks (December 2026): the Quiet pixel tower, the default, and the Drawn tower (their towers
// are tested in quiet.test.mjs). The look is kept in ui.json in the tool's folder and written on the html element of
// every page the server serves; a saved look that is gone maps to the one that came from it. Each icon has a label, no
// page holds an emoji, and the pages away from the tower share one style. Every folder is a made-up one; no real board
// is asked. Run: node --test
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
      assert.match(r.text, /<link rel="stylesheet" href="\/pages\.css">/, `/${p} has the styles both looks share`)
      assert.doesNotMatch(r.text, /clean\.css/, `/${p} loads no style of a look that is gone`)
    }
    assert.equal((await (await fetch(url + 'api/settings')).json()).look, 'quiet-a')
    assert.equal((await (await fetch(url + 'api/board')).json()).look, 'quiet-a', 'the board tells an open page the look, so another page follows a change')

    // Chosen: kept in ui.json next to the other board settings, and served on every page.
    assert.deepEqual(await look('quiet-b'), { status: 200, body: { look: 'quiet-b' } })
    const saved = JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'ui.json'), 'utf8'))
    assert.equal(saved.look, 'quiet-b')
    for (const p of Object.keys(PAGES)) assert.match((await page(p)).text, /<html lang="en" data-look="quiet-b">/, `/${p} in the Drawn tower`)
    assert.equal((await (await fetch(url + 'api/settings')).json()).look, 'quiet-b')

    // Anything else is refused, and the look stays as it was.
    for (const v of ['neon', 'constructor', '__proto__', 7, null]) {
      const bad = await look(v)
      assert.equal(bad.status, 400, String(v))
      assert.match(bad.body.error, /"quiet-a" or "quiet-b"/)
    }
    assert.match((await page('')).text, /data-look="quiet-b"/)
    assert.equal(JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'ui.json'), 'utf8')).look, 'quiet-b', 'a refused look is never written')

    // An existing install that never chose a look, with its other settings, shows the quiet pixel tower too.
    writeFileSync(join(process.env.ARETUZA_HOME, 'ui.json'), JSON.stringify({ summaries: false, prs: { staleDays: 7 } }))
    for (const p of Object.keys(PAGES)) assert.match((await page(p)).text, /<html lang="en" data-look="quiet-a">/, `/${p} of an older install`)
    assert.deepEqual(await look('quiet-b'), { status: 200, body: { look: 'quiet-b' } })
    const kept = JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'ui.json'), 'utf8'))
    assert.deepEqual(kept, { summaries: false, prs: { staleDays: 7 }, look: 'quiet-b' }, 'the other settings stay as they were')

    // A look saved before 0.7.0's two, or one of the looks that are gone, shows the look that came from it: Pixel art
    // the Quiet pixel tower; Clean and the Tower of cards the Drawn tower. The file keeps the old value.
    for (const [old, now] of [['pixel', 'quiet-a'], ['clean', 'quiet-b'], ['quiet-c', 'quiet-b']]) {
      writeFileSync(join(process.env.ARETUZA_HOME, 'ui.json'), JSON.stringify({ look: old, summaries: false }))
      for (const p of Object.keys(PAGES)) assert.match((await page(p)).text, new RegExp(`<html lang="en" data-look="${now}">`), `/${p}: a saved ${old} shows ${now}`)
      assert.equal((await (await fetch(url + 'api/board')).json()).look, now)
      assert.equal(JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'ui.json'), 'utf8')).look, old, 'read only: nothing is written')
      // A page from before the update that still sends an old name is kept as the look it became.
      assert.deepEqual(await look(old), { status: 200, body: { look: now } })
      assert.equal(JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'ui.json'), 'utf8')).look, now)
    }
    // A look in a broken file is not trusted.
    writeFileSync(join(process.env.ARETUZA_HOME, 'ui.json'), JSON.stringify({ look: '"><script>' }))
    assert.match((await page('')).text, /<html lang="en" data-look="quiet-a">/)
    writeFileSync(join(process.env.ARETUZA_HOME, 'ui.json'), JSON.stringify({ look: 'constructor' }))
    assert.match((await page('')).text, /<html lang="en" data-look="quiet-a">/, 'a name that is not a look, even one every object has, is the default')
  } finally { server.close() }
  assert.equal(pageHtml('<!doctype html>\n<html lang="en" data-look="quiet-a">\n<head>', 'quiet-b'), '<!doctype html>\n<html lang="en" data-look="quiet-b">\n<head>', 'one look on the element, never two')
  assert.equal(pageHtml('<html>', 'clean'), '<html data-look="quiet-b">', 'a look that is gone becomes the one that came from it')
  assert.equal(pageHtml('<html>', 'nonsense'), '<html data-look="quiet-a">')
})

test('the Look choice is in the Settings menu of the tower and the Library, and on the Settings page under The board', () => {
  for (const f of ['index.html', 'library.html']) {
    const html = ui(f)
    const menu = html.slice(html.indexOf('<details class="settings"'), html.indexOf('</details>'))
    assert.match(menu, /<label class="set-row look-pick"[^>]*><span>Look<\/span><select id="look"><option value="quiet-a">Quiet pixel tower \(default\)<\/option><option value="quiet-b">Drawn tower<\/option><\/select><\/label>/, `${f}: a quick choice in the menu, the default first`)
    assert.doesNotMatch(html, /Clean|Pixel art|Tower of cards|quiet-c/, `${f} names no look that is gone`)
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
  assert.doesNotMatch(board, /Clean|Pixel art|Tower of cards/, 'the note names only the two looks')
  const { lookOptions, LOOKS, DEFAULT_LOOK, OLD_LOOKS, cleanLook } = awaitLook
  assert.deepEqual(LOOKS, ['quiet-a', 'quiet-b'], 'the default first')
  assert.equal(DEFAULT_LOOK, 'quiet-a')
  assert.deepEqual({ ...OLD_LOOKS }, { pixel: 'quiet-a', clean: 'quiet-b', 'quiet-c': 'quiet-b' })
  assert.equal(cleanLook('quiet-b'), 'quiet-b', 'a chosen look stays')
  assert.equal(cleanLook('pixel'), 'quiet-a')
  assert.equal(cleanLook('clean'), 'quiet-b')
  assert.equal(cleanLook('quiet-c'), 'quiet-b')
  for (const v of [undefined, null, '', 'neon', 'constructor', 'toString', 42]) assert.equal(cleanLook(v), 'quiet-a', String(v))
  assert.equal(lookOptions('quiet-b'), '<option value="quiet-a">Quiet pixel tower (default)</option><option value="quiet-b" selected>Drawn tower</option>')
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
  const { ICONS, ICON_NAMES, icon, lineIcon, STEP_ICON, sessionIcon, classIcon, JOB_ICON } = await import('../src/ui/icons.js')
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
  // In the Quiet pixel tower and outside a page, no line icon is drawn at all.
  assert.equal(lineIcon('pr'), '')
  assert.equal(onPage('quiet-a', () => lineIcon('pr')), '')
  assert.match(onPage('quiet-b', () => lineIcon('pr', { hidden: true })), /^<svg class="icon i-pr"/)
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

// ---- The pages both looks share, and the pictures each look has
test('the pages away from the tower share one style in both looks: pixel art in the Quiet pixel tower, line icons in the Drawn tower', async () => {
  const { decisionBoard } = await import('../src/ui/decisions.js')
  const { prRow } = await import('../src/ui/prs-view.js')
  const { libraryLine } = await import('../src/ui/library.js')
  const s = { id: 's1', name: 'shop-api', state: 'asks', since: Date.now() - 60e3, actions: [{ key: 'k1', text: 'Say whether to open the pull request', done: false }] }
  const pr = { key: 'acme/shop#12', repo: 'acme/shop', number: 12, title: 'Retries', url: 'https://github.com/acme/shop/pull/12', job: { id: 'fix', label: 'Fix the failing checks', why: 'A check fails.' }, checks: { total: 2, fail: 1, failing: [{ name: 'test' }] } }
  // The pull request row has its line icons in the Drawn tower only; the decision board has none in either look.
  assert.doesNotMatch(onPage('quiet-a', () => prRow(pr)), /class="icon /, 'no line icon in the Quiet pixel tower')
  assert.match(onPage('quiet-b', () => prRow(pr)), /<svg class="icon i-/, 'the Drawn tower has its icons')
  for (const look of ['quiet-a', 'quiet-b']) assert.doesNotMatch(onPage(look, () => decisionBoard([s])), /class="icon /, `${look}: the floor's name has no icon`)
  // The Library line: the pixel book at 2 screen pixels a pixel in the Quiet pixel tower, the line icon in the Drawn tower.
  assert.match(onPage('quiet-a', libraryLine), /<svg class="px-icon" viewBox="0 0 12 12" width="24" height="24"/)
  assert.match(onPage('quiet-b', libraryLine), /<svg class="icon i-library"/)
  const { pixelIcon } = await import('../src/ui/rewards.js')
  assert.match(pixelIcon('book'), /^<svg class="px-icon"/, 'the Library\'s pixel icons are as they were')

  // One style for the details panel, the dialogs, the Library, the pull requests and Settings: pages.css, under
  // :root[data-look], loaded on every page after the base styles and before the two looks' own files, which come last.
  const css = ui('pages.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const top = []
  let depth = 0, start = 0
  for (let i = 0; i < css.length; i++) {
    if (css[i] === '{') { if (depth === 0) top.push(css.slice(start, i).trim()); depth++ }
    else if (css[i] === '}') { depth--; if (depth === 0) start = i + 1 }
  }
  assert.equal(depth, 0, 'the braces of pages.css match')
  assert.deepEqual(top, [':root[data-look]'], 'every rule is for both looks')
  assert.doesNotMatch(css, /quiet-a|quiet-b|\.scene|\.q-card|\.f-ci|\.since-line|\.search-note/, 'nothing of the tower itself, and nothing for one look only')
  for (const sel of ['.lib-head', '.lib-card', '.sum-card', '.set-head h2', '.pr-title', '.explain', '.note-items .ask-item']) assert.ok(css.includes(sel), `pages.css styles ${sel}`)
  for (const f of Object.values(PAGES)) {
    const links = [...ui(f).matchAll(/<link rel="stylesheet" href="\/([\w.-]+)">/g)].map((m) => m[1])
    assert.deepEqual(links.slice(links.indexOf('pages.css')), f === 'index.html' ? ['pages.css', 'quiet.css', 'quiet-pixel.css', 'drawn.css'] : ['pages.css', 'quiet-pixel.css', 'drawn.css'], `${f}: the shared style, then the looks' own`)
    assert.ok(links.indexOf('pages.css') > links.indexOf('style.css'), f)
  }
  // The Quiet pixel tower hides any line icon on every page; the Drawn tower hides the pixel pictures of the classes.
  assert.match(ui('quiet-pixel.css'), /^ {2}svg\.icon \{ display: none !important; \}$/m)
  assert.match(ui('drawn.css'), /\.sum-pick canvas, \.sum-hero canvas \{ display: none; \}/)
  assert.match(ui('drawn.css'), /\.set-agent canvas \{ display: none; \}/)
  // No file is left of the looks that are gone, and no script asks for them.
  assert.throws(() => ui('clean.css'), /ENOENT/)
  for (const f of readdirSync(new URL('../src/ui', import.meta.url))) {
    if (!/\.(js|css|html)$/.test(f)) continue
    assert.doesNotMatch(ui(f), /clean\.css|data-look="(clean|pixel|quiet-c)"|isClean|isQuiet|mountTower|paintRoom|libraryFloor/, `${f} has nothing of the looks that are gone`)
  }
})

test('AGENTS.md asks that both looks keep the same features', () => {
  const agents = readFileSync(new URL('../AGENTS.md', import.meta.url), 'utf8')
  assert.match(agents, /the looks of the board/i)
  assert.match(agents, /same features/i)
})
