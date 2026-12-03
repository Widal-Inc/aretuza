// Tests for the last two features the main board took over from /v2 and /v3 (December 2026): the "Since you looked"
// line after the person was away from the page 30 minutes or more, and answering decisions with the keyboard
// (e, x, 1 to 4, c, Enter and Shift Enter), listed in the help and on the Settings page. The keys only open a form or
// go to a button: nothing is answered, logged or typed by a key alone, and Shift Enter goes through the board's own
// confirm. With made-up sessions; nothing is typed anywhere. Run: node --test test/board-keys-since.test.mjs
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
  // Both looks style it: a plaque in the Quiet pixel tower, a card in the Drawn tower, each in its own file.
  assert.match(ui('tower.css'), /\n\.since-line \{/)
  for (const [f, look] of [['quiet-pixel.css', 'quiet-a'], ['drawn.css', 'quiet-b']]) {
    const css = ui(f)
    assert.ok(css.indexOf('.since-line') > css.indexOf(`:root[data-look="${look}"] {`), `${f}: the look's own style, under data-look="${look}"`)
  }
})

// ---- 2. Answering with the keyboard
test('e, x, 1 to 4 and c only open a form, go to a button, pick a thing or say why: never an answer', async () => {
  const { answerKey, ANSWER_KEY_SET } = await import('../src/ui/board-keys.js')
  const [shop, crm, auth, ended, working, infra] = board()
  assert.deepEqual(answerKey('e', shop), { open: 'decide', item: shop.actions[0] })
  assert.deepEqual(answerKey('x', shop), { open: 'dismiss', item: shop.actions[0] })
  // A thing to do has Done: e and c go to its button, and Enter on it marks it done.
  assert.deepEqual(answerKey('e', auth), { focus: 'done', item: auth.actions[0] })
  assert.deepEqual(answerKey('c', auth), { focus: 'done', item: auth.actions[0] })
  assert.match(answerKey('c', shop).say, /^This one is a decision: press e to decide it, or x to dismiss it\.$/)
  // 1 to 4 pick the thing e, x and c act on.
  assert.deepEqual(answerKey('2', auth), { pick: 1, item: auth.actions[1] })
  assert.deepEqual(answerKey('e', auth, { picked: 'ccccccccccc2' }), { open: 'decide', item: auth.actions[1] })
  assert.deepEqual(answerKey('x', crm, { picked: 'bbbbbbbbbbb2' }), { open: 'dismiss', item: crm.actions[1] })
  assert.deepEqual(answerKey('e', crm, { picked: 'not-there-any-more' }), { open: 'decide', item: crm.actions[0] }, 'a pick that was answered falls back to the first')
  assert.equal(answerKey('3', auth).say, 'auth <b> has 2 open things.')
  assert.equal(answerKey('2', shop).say, 'shop-api has one open thing.')
  // Nothing to act on.
  assert.match(answerKey('e', null).say, /^Select a session first/)
  assert.equal(answerKey('e', working).say, 'billing has nothing open for you.')
  assert.equal(answerKey('e', { ...shop, actions: [] }).say, 'shop-api has nothing to decide on the board. Press m to write it a message.')
  assert.equal(answerKey('e', { ...infra, hub: true }).say, 'infra runs on the hub: answer it there.')
  assert.equal(answerKey('q', shop), null, 'other keys are not answer keys')
  // Whatever the key and the session, the step is one of these, and none of them answers, logs or sends.
  for (const s of [...board(), null]) for (const k of ANSWER_KEY_SET) for (const picked of [null, 'bbbbbbbbbbb2', 'ccccccccccc1']) {
    const step = answerKey(k, s, { picked })
    for (const f of Object.keys(step)) assert.ok(['open', 'focus', 'pick', 'item', 'say'].includes(f), `${k}: ${f}`)
    assert.ok(!step.open || ['decide', 'dismiss'].includes(step.open))
    assert.ok(!step.focus || step.focus === 'done')
  }
})

test('after an answer the same session stays while it has open things, else the most urgent other one is next', async () => {
  const { nextToAnswer } = await import('../src/ui/board-keys.js')
  const list = board()
  assert.equal(nextToAnswer(list, 'c', T), 'c', 'auth still has things open')
  list[0].actions[0].done = true
  // shop-api is done; next: no other question, so the finished turns and then the idle one, the longest wait first.
  assert.equal(nextToAnswer(list, 'a', T), 'f')
  assert.equal(nextToAnswer([{ ...list[0] }, { ...list[3] }, { ...list[4] }], 'a', T), null, 'nothing left to answer')
  // A question comes first, and among them the cache that ends first.
  const q = [{ id: 'x', state: 'yourturn', since: T - 99 * min, actions: [] }, { id: 'y', state: 'asks', since: T - min, cacheUntil: T + 50 * min, actions: [] }, { id: 'z', state: 'asks', since: T - min, cacheUntil: T + 5 * min, actions: [] }]
  assert.equal(nextToAnswer(q, 'gone', T), 'z')
})

test('the page acts on the keys only where no field is typed in, and only opens forms and buttons', () => {
  const app = ui('app.js')
  const keys = between(app, 'function answerKeys(')
  assert.ok(keys.includes('e.metaKey || e.ctrlKey || e.altKey'), 'Cmd C copies; it never marks anything')
  assert.ok(!/answer\(|post\(|sendNudge|confirmSend|letItChoose|submitAsk|requestSubmit|\.click\(\)/.test(keys), 'a key alone answers, logs, sends and clicks nothing')
  assert.ok(keys.includes("ui.ask = { sid: s.id, key: step.item.key, mode: step.open, where: at }") && keys.includes('focusAsk()'), 'e and x open the form, with the focus in its box')
  assert.ok(keys.includes("buttons.find((x) => x.dataset.ask === 'done')") && keys.includes('b?.focus('), 'c goes to Done')
  // The handler: fields and dialogs keep their keys; the Needs you view acts on its own session.
  const down = between(app, "document.addEventListener('keydown', (e) => {", '\n})')
  assert.ok(down.indexOf('if (inField || e.metaKey || e.ctrlKey || e.altKey) return') < down.indexOf('answerKeys(e, byId(ui.selected))'))
  assert.ok(down.includes("answerKeys(e, needs, 'needs')"))
  assert.ok(down.includes("!e.target.closest('button, a, summary, select')"), 'Enter on a button keeps its own meaning, so Enter on Done marks it done')
  // The place of the form: the Needs you view, else the decision board, else the details; else the Needs you view opens.
  const place = between(app, 'function placeOf(')
  assert.ok(place.includes("for (const w of ['board', 'detail'])") && place.includes('openNeeds(s.id)'))
  // After an answer: the pick is cleared and the next session to answer is selected.
  const answer = between(app, 'async function answer(')
  assert.ok(answer.includes('ui.keyItem = null') && answer.indexOf('selectNext(sid, where)') > answer.indexOf('draw()'))
  assert.ok(between(app, 'function selectNext(').includes("if (where === 'needs' || ui.selected !== sid) return"), 'the Needs you view keeps its own Next')
})

test('Shift Enter in the Decide form is Log and tell the session: the same button, through the board\'s confirm with the exact text', () => {
  const app = ui('app.js')
  const down = between(app, "document.addEventListener('keydown', (e) => {", '\n})')
  assert.ok(down.indexOf("e.key === 'Enter' && e.shiftKey && !e.repeat && !e.isComposing") < down.indexOf("if (e.key === 'Escape')"), 'read first, before any other key')
  const shift = between(app, 'function shiftEnter(f)')
  assert.ok(shift.includes("const send = f.querySelector('button[value=\"send\"]')") && shift.includes('f.requestSubmit(send)'), 'it presses Log and tell the session')
  assert.ok(shift.includes('whyNoTyping('), 'where the board cannot type, a notice says why, and nothing is sent')
  assert.ok(!/answer\(|post\(|sendNudge/.test(shift), 'it never sends by itself')
  // That button goes through submitAsk, which asks with the exact text before it logs and sends.
  const submit = between(app, 'async function submitAsk(')
  assert.ok(submit.indexOf('askToConfirm(') < submit.indexOf("answer({ sid, key, action: 'decide', text, send: true })"))
  assert.ok(submit.includes('text: decisionMessage(item.text, text)'))
  // The confirm takes only a fresh Enter, never a held one: the Shift Enter that sent the form may still repeat.
  const confirm = ui('confirm.js')
  assert.ok(between(confirm, "if (e.key === 'Enter' && !e.isComposing) {", '\n      }').includes('if (e.repeat) return'))
})

test('the picked thing is outlined wherever it is listed', async () => {
  const { itemRow } = await import('../src/ui/decisions.js')
  const [, , auth] = board()
  assert.match(itemRow(auth, auth.actions[1], 'board', { picked: { sid: 'c', key: 'ccccccccccc2' } }), /^<li class="ask-item k-decision picked">/)
  assert.match(itemRow(auth, auth.actions[0], 'board', { picked: { sid: 'c', key: 'ccccccccccc2' } }), /^<li class="ask-item k-task">/)
  assert.match(itemRow(auth, auth.actions[1], 'board', { picked: { sid: 'other', key: 'ccccccccccc2' } }), /^<li class="ask-item k-decision">/)
  assert.ok(ui('app.js').includes('const askState = () => ({ open: ui.ask, draft: ui.askDraft, picked: ui.keyItem })'))
  assert.match(ui('tower.css'), /\.ask-item\.picked \{ outline: 2px solid/)
})

test('the help lists every key from one list, and the Settings page\'s Board tab has a Keys row that links to it', async () => {
  const { ANSWER_KEYS, KEY_GROUPS, keysHelp, keysList } = await import('../src/ui/board-keys.js')
  assert.deepEqual(ANSWER_KEYS.map(([k]) => k), ['e', 'x', '1 to 4', 'c', 'Enter', 'Shift Enter'])
  const all = KEY_GROUPS.flatMap(([, keys]) => keys.map(([k]) => k))
  for (const k of ['j / k, arrows', 'n', 'o', 'e', 'x', '1 to 4', 'c', 'Shift Enter', 'g', 'm', 's', 'd', 'l', 'p', 'a', '/', '?', 'Esc']) assert.ok(all.includes(k), k)
  // Each single key the page reads is in the help.
  const down = between(ui('app.js'), "document.addEventListener('keydown', (e) => {", '\n})')
  for (const [, k] of down.matchAll(/e\.key === '([a-z?/])'/g)) assert.ok(all.some((x) => x === k || x.split(/[\s,/]+/).includes(k)), `${k} is in the help`)
  const help = keysHelp()
  assert.ok(help.includes('<h3 class="keys-head">Answer decisions</h3>') && help.includes('<dt><kbd>Shift Enter</kbd></dt>'))
  assert.equal(keysList([['<x>', 'a & b']]), '<dl class="keys-list"><dt><kbd>&lt;x&gt;</kbd></dt><dd>a &amp; b</dd></dl>')
  // The help of the tower is drawn from it; # keys opens it.
  const html = ui('index.html')
  const dlg = between(html, '<dialog id="help"', '</dialog>')
  assert.ok(dlg.includes('<div id="keys-help" class="keys-help"></div>') && !dlg.includes('<dt>'), 'no second list to keep up')
  assert.ok(ui('app.js').includes("$('#keys-help').innerHTML = keysHelp()"))
  assert.ok(between(ui('app.js'), 'function openFromHash()').includes("if (h === 'keys')"))
  // The Settings page's Board tab: a Keys row with the answer keys and All keys.
  const settings = ui('settings.js')
  const card = between(settings, 'function boardCard()')
  assert.ok(card.includes('<b>Keys</b>') && card.includes('keysList(ANSWER_KEYS)') && card.includes('href="/#keys">All keys</a>'))
  for (const f of ['board-keys.js', 'app.js', 'settings.js', 'index.html', 'style.css', 'settings.css', 'tower.css', 'pages.css', 'confirm.js', 'decisions.js']) assert.doesNotMatch(ui(f), DASHES, f)
})
