// Tests for the "Since you looked" line, which the main board took over from /v2 and /v3 (December 2026): one line
// at the top of the tower after the person was away from the page 30 minutes or more. With made-up sessions.
// Run: node --test test/board-keys-since.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const ui = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')
/** The text of a function in a source file, from its first line to the first line that closes it. */
const between = (text, from, to = '\n}') => { const i = text.indexOf(from); assert.ok(i >= 0, `${from} is there`); return text.slice(i, text.indexOf(to, i) + to.length) }
const item = (key, text, done = false) => ({ key, text, done })
const T = Date.parse('2026-12-03T18:00:00Z')
const min = 60e3
const DASHES = new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`)
// A busy board: two that came to need the person while they were away, one that finished a turn, one that ended.
const board = () => [
  { id: 'a', name: 'shop-api', state: 'asks', since: T - 5 * min, actions: [item('aaaaaaaaaaa1', 'Say whether to open the pull request against main')] },
  { id: 'b', name: 'crm-import', state: 'parked', since: T - 9e6, actions: [item('bbbbbbbbbbb1', 'Decide whether to drop the contacts with no email'), item('bbbbbbbbbbb2', 'Choose which duplicate to keep: the newest or the oldest')] },
  { id: 'c', name: 'auth <b>', state: 'yourturn', since: T - 12 * min, actions: [item('ccccccccccc1', 'Give the client id'), item('ccccccccccc2', 'Pick which group counts as admin: it-admins or console-admins')] },
  { id: 'd', name: 'release-notes', state: 'ended', since: T - 60 * min, actions: [] },
  { id: 'e', name: 'billing', state: 'working', since: T - 3 * min, actions: [] },
  { id: 'f', name: 'infra', state: 'yourturn', since: T - 50 * min, actions: [item('fffffffffff1', 'Confirm the maintenance window on Saturday at 06:00')] },
]

// ---- 1. Since you looked
test('the look the page keeps holds each session\'s state and open item keys, and no text of a session', async () => {
  const { snapshotOf } = await import('../src/ui/since.js')
  const look = snapshotOf(board(), T)
  assert.equal(look.at, T)
  assert.deepEqual(look.s.a, { state: 'asks', needs: true, open: ['aaaaaaaaaaa1'] })
  assert.deepEqual(look.s.b, { state: 'parked', needs: true, open: ['bbbbbbbbbbb1', 'bbbbbbbbbbb2'] }, 'idle with open things needs the person')
  assert.deepEqual(look.s.e, { state: 'working', needs: false, open: [] })
  assert.doesNotMatch(JSON.stringify(look), /pull request|client id|shop-api/, 'no name, ask or message is kept')
})

test('the line comes only after 30 minutes away, and says what came to need you, finished, ended and the new decisions', async () => {
  const { AWAY_MIN, sinceOf, snapshotOf, changesSince } = await import('../src/ui/since.js')
  assert.equal(AWAY_MIN, 30)
  const now = board()
  // 40 minutes ago shop-api and auth worked, crm-import was idle with one of its two things, release-notes ran.
  const look = snapshotOf(now, T - 40 * min)
  look.s.a = { state: 'working', needs: false, open: [] }
  look.s.b = { state: 'parked', needs: true, open: ['bbbbbbbbbbb1'] }
  look.s.c = { state: 'working', needs: false, open: [] }
  look.s.d = { state: 'parked', needs: false, open: [] }
  const c = changesSince(look, now)
  assert.deepEqual(c.needs.map((s) => s.id), ['a'], 'shop-api came to need you; crm-import needed you already')
  assert.deepEqual(c.finished.map((s) => s.id), ['c'])
  assert.deepEqual(c.ended.map((s) => s.id), ['d'])
  assert.equal(c.decisions, 1 + 1 + 2, "shop-api's one, crm-import's new one and auth's two")
  assert.ok(sinceOf(look, now, T), '40 minutes away')
  assert.equal(sinceOf({ ...look, at: T - 29 * min }, now, T), null, 'under 30 minutes: no line')
  assert.ok(sinceOf({ ...look, at: T - 30 * min }, now, T), 'at 30 minutes the line comes')
  assert.equal(sinceOf(snapshotOf(now, T - 2 * 3600e3), now, T), null, 'nothing changed: no line')
  assert.equal(sinceOf(null, now, T), null, 'no look kept yet (a first visit): no line')
  // A session the kept look did not know counts too: it came to need you, with its open things new.
  const fresh = snapshotOf(now.filter((s) => s.id !== 'f'), T - 40 * min)
  const n = changesSince(fresh, now)
  assert.deepEqual(n.finished.map((s) => s.id), ['f'])
  assert.equal(n.decisions, 1)
})

test('the line is plain words, names each session as a button that shows it, has Hide, and escapes every name', async () => {
  const { sinceLine, sinceOf, sinceText, snapshotOf, NAMES_SHOWN } = await import('../src/ui/since.js')
  const now = board()
  const look = snapshotOf(now, T - 45 * min)
  look.s.a = look.s.c = { state: 'working', needs: false, open: [] }
  look.s.d = { state: 'parked', needs: false, open: [] }
  const since = sinceOf(look, now, T)
  const clock = () => '14:10'
  assert.equal(sinceText(since, { clock }), 'Since you last looked, at 14:10: 1 came to need you (shop-api), 1 finished a turn (auth <b>), 1 ended, 3 new decisions.')
  const html = sinceLine(since, { clock })
  assert.match(html, /^<p class="since-line" role="status">/)
  assert.ok(html.includes('<button type="button" class="ghost link" data-act="open" data-id="a">shop-api</button>'), 'a name shows that session')
  assert.ok(html.includes('>auth &lt;b&gt;</button>') && !html.includes('<b>)'), 'a name is text, never markup')
  assert.ok(html.includes('data-since-hide') && />Hide<\/button><\/p>$/.test(html))
  assert.equal(sinceLine(null), '')
  // Many names: the first three, then how many more.
  const many = Array.from({ length: 5 }, (_, i) => ({ id: `s${i}`, name: `s${i}`, state: 'asks', actions: [] }))
  const t = sinceText(sinceOf(snapshotOf([], T - 45 * min), many, T), { clock })
  assert.equal(NAMES_SHOWN, 3)
  assert.equal(t, 'Since you last looked, at 14:10: 5 came to need you (s0, s1, s2, and 2 more).')
  assert.doesNotMatch(ui('since.js'), DASHES)
})

test('the page keeps a look every minute while in front and when hidden or closed, shows the line at the top of the tower, and the first answer or Hide takes it away', () => {
  const app = ui('app.js')
  const tower = between(app, 'function towerView()')
  assert.ok(tower.indexOf('sinceLine(') > 0 && tower.indexOf('sinceLine(') < tower.indexOf('searchNote(') && tower.indexOf('sinceLine(') < tower.indexOf('decisionBoard('), 'the line is the first thing in the tower')
  const note = between(app, 'function noteLook()')
  assert.ok(note.includes('if (document.hidden || !ui.board) return'), 'a hidden page keeps no look and shows no line')
  assert.ok(note.indexOf('awayLongEnough(before)') < note.indexOf('saveSeen()'), 'the kept look is compared before a new one is kept')
  assert.ok(between(app, 'function saveSeen(').includes('Date.now() - ui.seenAt < SAVE_EVERY'), 'at most one look a minute while in front')
  assert.match(app, /addEventListener\('visibilitychange', \(\) => \{\n {2}if \(document\.hidden\) \{ saveSeen\(true\); return \}\n {2}noteLook\(\)/)
  assert.match(app, /addEventListener\('pagehide', \(\) => saveSeen\(true\)\)/)
  assert.ok(between(app, 'async function refresh()').includes('noteLook()'))
  assert.ok(between(app, 'async function answer(').includes('hideSince()'), 'gone after the first answer')
  assert.ok(between(app, 'async function sendNudge(').includes('hideSince()'), 'a message sent is an answer too')
  assert.ok(app.includes("if (e.target.closest('[data-since-hide]')) { hideSince(); return }"))
  const hide = between(app, 'function hideSince()')
  assert.ok(hide.includes('ui.since = null') && hide.includes('saveSeen(true)'), 'Hide keeps a new look, so the line stays away')
  // Both looks style it: parchment in pixel art, a card in the clean look.
  assert.match(ui('tower.css'), /\n\.since-line \{/)
  const clean = ui('clean.css')
  assert.ok(clean.indexOf('.since-line {') > clean.indexOf(':root[data-look="clean"] {'), 'the clean look\'s own style, under data-look="clean"')
})
