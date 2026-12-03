// Tests for what the main board took over from the /v2 and /v3 experiments (December 2026): nothing is typed into
// a terminal tab by one click (a quick reply only fills the message box; Send, Let it choose and Resume ask first
// in the board's own dialog with the exact text), one plain line where the board cannot type, the "May be stuck"
// line, the shared files line, and Let it choose as an answer that is logged. With made-up home folders and a
// made-up session; nothing is typed anywhere: a stand-in takes the place of the message path. Run: node --test
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'aretuza-code-v2-port-test-'))
process.env.HOME = join(dir, 'home-folder')
process.env.ARETUZA_HOME = join(dir, 'home')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.ARETUZA_UI_SUMMARIES_PER_HOUR = '0'
process.env.ARETUZA_UI_CI = '0'
process.env.ARETUZA_UI_COURSES = '0'
process.env.ARETUZA_BOARD_ADDRESS = 'http://127.0.0.1:9'
process.env.ARETUZA_AGENT_PATH = join(dir, 'no-agents')
assert.ok(!process.env.ARETUZA_HOME.startsWith(join(homedir(), '.aretuza')) && !process.env.ARETUZA_HOME.startsWith(join(homedir(), '.widal')), 'never the real tool folder')

const ui = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')
/** The text of a function in a source file, from its first line to the first line that closes it. */
const between = (text, from, to = '\n}') => { const i = text.indexOf(from); assert.ok(i >= 0, `${from} is there`); return text.slice(i, text.indexOf(to, i) + to.length) }
const typing = { id: 'a', name: 'shop-api', state: 'asks', pid: 4242, terminal: { app: 'Terminal', title: 'shop-api' }, foreground: true }

// ---- 1. Ask before typing
test('the board types only where it can, and one plain line says why where it cannot', async () => {
  const { canType, whyNoTyping } = await import('../src/ui/reply.js')
  assert.equal(canType(typing), true)
  assert.equal(whyNoTyping(typing), '')
  assert.equal(canType({ ...typing, terminal: null }), false)
  assert.match(whyNoTyping({ ...typing, terminal: null }), /^The board cannot type here: no Terminal or iTerm2 tab was found for it\./)
  assert.match(whyNoTyping({ ...typing, foreground: false }), /^The board cannot type here: the agent is not the program in front of its tab\./)
  assert.equal(whyNoTyping({ ...typing, hub: true }), '', 'a hub session is answered on the hub')
  assert.equal(whyNoTyping({ ...typing, state: 'ended' }), '', 'an ended session is resumed first')
  assert.equal(canType({ ...typing, state: 'ended' }), false)
})

test('a quick reply only fills the message box, and Your best choice shows only where the session recommends a way', async () => {
  const { messageForm, QUICK, BEST_CHOICE, recommends } = await import('../src/ui/reply.js')
  const form = messageForm(typing, { name: 'shop-api', draft: 'Yes <b>' })
  assert.ok(!form.includes('data-chip'), 'no old chip that sends on a click')
  for (const [word, text] of QUICK) assert.ok(form.includes(`data-fill="${text}">${word}</button>`), word)
  assert.deepEqual(QUICK.map(([w]) => w), ['Continue', 'Status?', 'Yes, go ahead'])
  assert.ok(!form.includes(BEST_CHOICE[0]), 'no Your best choice without a recommendation')
  assert.ok(form.includes('value="Yes &lt;b&gt;"'), 'the draft stays in the box, as text')
  assert.match(form, /A quick reply only fills the box\. Send shows you the exact text first/)
  assert.match(messageForm({ ...typing, state: 'working' }, { name: 'x' }), /It works now, so the message waits in its queue/)
  const best = messageForm(typing, { name: 'shop-api', recommend: true })
  assert.ok(best.includes('data-fill="Go on with your best choice and write down what you chose.">Your best choice</button>'))
  // Where the board cannot type: no form at all, the line that says why.
  const off = messageForm({ ...typing, terminal: null }, { name: 'shop-api' })
  assert.ok(!off.includes('<form') && /class="no-type">The board cannot type here/.test(off))
  // A recommendation in the summary or the last message.
  assert.equal(recommends(['All tests pass. I recommend opening the pull request now.']), true)
  assert.equal(recommends([null, 'Two ways work. I would go with the smaller change.']), true)
  assert.equal(recommends(['My suggestion: keep the old report until March.']), true)
  assert.equal(recommends(['Shall I open a pull request?', 'The logs show a timeout.']), false)
  assert.equal(recommends([]), false)
})

test('Send shows the board\'s own confirm with the exact text and the session before anything is typed, also for a typed message', async () => {
  const { sendQuestion, typedText } = await import('../src/ui/reply.js')
  const q = sendQuestion(typing, 'shop-api', '  go on\nand finish\u0007 ')
  assert.equal(q.title, 'Send this to shop-api?')
  assert.equal(q.text, 'go on and finish', 'the text as the server types it: one line, no control characters')
  assert.equal(typedText('a\tb'), 'a b')
  assert.match(q.lead, /typed into its Terminal tab and sent with Return/)
  assert.equal(q.yes, 'Send it')
  assert.match(sendQuestion({ ...typing, state: 'working' }, 'x', 'go').lead, /waits in its queue/)
  const app = ui('app.js')
  // The click on a quick reply fills the box and sends nothing.
  const fill = between(app, 'if (fill) {', '\n')
  assert.ok(fill.includes('input.value = fill.dataset.fill') && !/sendNudge|confirmSend|post\(|askToConfirm/.test(fill), 'a quick reply only fills the box')
  assert.ok(!/data-chip/.test(app), 'no click handler that sends a chip')
  // Send goes through the confirm; only the confirm calls sendNudge.
  const submit = between(app, "if (f.matches('form.nudge'))", '\n')
  assert.ok(submit.includes('confirmSend(') && !submit.includes('sendNudge('), 'Send asks first, also for a typed message')
  const confirm = between(app, 'async function confirmSend(')
  assert.ok(confirm.indexOf('askToConfirm(sendQuestion(') > 0 && confirm.indexOf('askToConfirm(') < confirm.indexOf('sendNudge('), 'the confirm comes before anything is typed')
  assert.ok(confirm.includes('if (!canType(s))'), 'and only where the board can type')
  // Every call of sendNudge comes after a confirm: in confirmSend and in Tell it now.
  const callers = [...app.matchAll(/await sendNudge\(/g)].length
  assert.equal(callers, 2)
  assert.ok(between(app, 'async function tellNow(').includes('askToConfirm('))
  // The page never uses a window of the browser for it.
  for (const f of ['app.js', 'reply.js', 'signals.js', 'decisions.js']) assert.doesNotMatch(ui(f).replace(/^\s*\/\/.*$/gm, ''), /(^|[^\w.$])(window\.)?(confirm|alert|prompt)\s*\(/m, f)
})

test('Resume and g on an ended session ask first, and the details and Needs you show a line where the board cannot type', async () => {
  const { resumeQuestion } = await import('../src/ui/reply.js')
  const q = resumeQuestion({ id: 'e', state: 'ended', agent: 'Codex', cwd: '/Users/sam/code/shop' }, 'shop')
  assert.equal(q.title, 'Resume shop?')
  assert.match(q.lead, /opens a new terminal tab in ~\/code\/shop and starts the Codex session again/)
  assert.equal(q.yes, 'Resume')
  const app = ui('app.js')
  const resume = between(app, 'async function resumeSession(')
  assert.ok(resume.indexOf('askToConfirm(resumeQuestion(') > 0 && resume.indexOf('askToConfirm(') < resume.indexOf("post('/api/resume'"), 'Resume asks before the new tab')
  assert.ok(between(app, 'async function focusTab(').includes("if (s?.state === 'ended') return resumeSession(id)"), 'g on an ended session goes through the same question')
  // No dead Write a message button: it shows where the board can type, and the line says why elsewhere.
  const panel = between(app, 'function detailPanel()')
  assert.ok(panel.includes('${canType(s) ? `<button data-act="nudge"') && panel.includes('${noTypeLine(s)}'))
  const needs = between(app, 'function needsHtml(s)')
  assert.ok(needs.includes('${canType(s) ? `<button data-act="nudge"') && needs.includes('${noTypeLine(s)}'))
  assert.ok(!/data-act="nudge"[^`]*disabled/.test(app), 'no disabled Write a message')
  // m opens the form only where the board can type.
  assert.ok(between(app, 'function openMessage(s)').includes('if (canType(s)) { ui.nudgeOpen = s.id'))
})

test('the decision board shows Write a message only where the board can type, and the line elsewhere', async () => {
  const { decisionBoard } = await import('../src/ui/decisions.js')
  const item = (text) => ({ key: Math.random().toString(16).slice(2, 14).padEnd(12, '0'), text })
  const html = decisionBoard([
    { ...typing, actions: [item('Say whether to merge')] },
    { id: 'b', name: 'docs', state: 'yourturn', pid: 1, terminal: null, actions: [item('Give the key')] },
  ])
  assert.ok(/data-act="reply" data-id="a"/.test(html))
  assert.ok(!/data-act="reply" data-id="b"/.test(html) && html.includes('no Terminal or iTerm2 tab was found for it'))
})

// ---- 2 and 3. May be stuck, and shared files
test('the stuck line says what the server found, in plain words', async () => {
  const { stuckWords } = await import('../src/ui/signals.js')
  assert.equal(stuckWords(null), '')
  assert.equal(stuckWords({ kind: 'repeat', n: 0 }), '')
  assert.equal(stuckWords({ kind: 'repeat', n: 6, minutes: 10, failed: 4, what: 'Run the tests' }), 'May be stuck: the same command ran 6 times in 10 min, 4 failed (Run the tests)')
  assert.equal(stuckWords({ kind: 'repeat', n: 7, minutes: 9, failed: 7, what: 'npm test' }), 'May be stuck: the same command ran 7 times in 9 min, each one failed (npm test)')
  assert.equal(stuckWords({ kind: 'repeat', n: 4, minutes: 8, failed: 0, what: null }), 'May be stuck: the same command ran 4 times in 8 min')
  assert.equal(stuckWords({ kind: 'run', n: 18, minutes: 30, failed: 0, what: null }), 'May be stuck: 18 commands in 30 min without changing a file')
  assert.equal(stuckWords({ kind: 'run', n: 18, minutes: 30, failed: 2 }, { lead: false }), '18 commands in 30 min without changing a file, 2 failed')
})

test('a plate shows one warning line at most: the stuck line first, then shared files, and nothing for a folder alone', async () => {
  const { plateWarning, overlapWords, sharedWith, signalFacts } = await import('../src/ui/signals.js')
  const at = Date.now() - 12 * 60e3
  const shared = { id: 'b', name: 'billing<x>', files: ['src/routes/invoices.ts', 'src/a.ts', 'src/b.ts'], filesCount: 3, copy: false, sameFolder: false, branch: null, at }
  const folder = { id: 'c', name: 'docs', files: [], filesCount: 0, copy: false, sameFolder: true, branch: null, at: null }
  const stuck = { kind: 'repeat', n: 6, minutes: 10, failed: 6, what: 'Run the tests' }
  assert.equal(overlapWords(shared), 'Also changed by billing<x>: invoices.ts and 2 more (12 min ago)')
  assert.equal(overlapWords(folder), '')
  assert.deepEqual(sharedWith({ overlaps: [folder, shared] }).map((o) => o.id), ['b'])
  const both = plateWarning({ stuck, overlaps: [shared] })
  assert.equal((both.match(/class="plate-warn"/g) || []).length, 1, 'one line at most')
  assert.match(both, /May be stuck: the same command ran 6 times/)
  const onlyShared = plateWarning({ stuck: null, overlaps: [shared, { ...shared, id: 'd', name: 'web' }] })
  assert.match(onlyShared, />Also changed by billing&lt;x&gt;: invoices\.ts and 2 more \(12 min ago\), and 1 more session</, 'names are text, not markup')
  assert.equal(plateWarning({ stuck: null, overlaps: [folder] }), '', 'the same folder with no shared file shows only in the details')
  assert.equal(plateWarning({}), '')
  // The details name every file, and the session in the same folder too.
  const facts = signalFacts({ stuck, overlaps: [shared, folder, { ...folder, id: 'e', name: 'api', sameFolder: false, branch: 'feat/x' }] })
  assert.deepEqual(facts.map(([k]) => k), ['May be stuck', 'Shared files', 'Works beside', 'Works beside'])
  assert.match(facts[1][1], /^billing<x>: src\/routes\/invoices\.ts, src\/a\.ts, src\/b\.ts, newest 12 min ago$/)
  assert.equal(facts[2][1], 'docs, in the same folder')
  assert.equal(facts[3][1], 'api, on the same branch, feat/x')
})

test('one line above Needs you names each pair that changed the same files, only when files are shared, with no thread drawn', async () => {
  const { overlapPairs, sharedLine } = await import('../src/ui/signals.js')
  const o = (id, name, files) => ({ id, name, files, filesCount: files.length, copy: false, sameFolder: true, branch: null, at: Date.now() })
  const sessions = [
    { id: 'a', name: 'shop-api', overlaps: [o('b', 'billing', ['src/routes/invoices.ts'])] },
    { id: 'b', name: 'billing', overlaps: [o('a', 'shop-api', ['src/routes/invoices.ts'])] },
    { id: 'c', name: 'docs', overlaps: [{ ...o('d', 'web', []), filesCount: 0 }] },
    { id: 'd', name: 'web', overlaps: [{ ...o('c', 'docs', []), filesCount: 0 }] },
  ]
  assert.deepEqual(overlapPairs(sessions).map((p) => [p.a.id, p.b.id]), [['a', 'b']], 'each pair once, and none for a folder alone')
  const line = sharedLine(sessions, { name: (s) => s.name })
  assert.match(line, /^<p class="shared-line" role="note"><b>Shared files:<\/b> /)
  assert.ok(line.includes('data-act="open" data-id="a">shop-api</button> and ') && line.includes('data-id="b">billing</button> both changed invoices.ts'))
  assert.ok(line.includes('Changes from one may undo the other.'))
  assert.equal(sharedLine(sessions.slice(2)), '', 'nothing when no file is shared')
  assert.equal(sharedLine([]), '')
  const app = ui('app.js')
  assert.ok(between(app, 'function room(s)').includes('${plateWarning(s)}'), 'the plate has the warning line')
  assert.ok(/floor\('f-needs'[^\n]*sharedLine\(all, \{ name: label \}\)\)/.test(app), 'the line sits at the top of the Needs you floor')
  assert.ok(between(app, 'function detailPanel()').includes('...signalFacts(s)'), 'and the details list them')
  assert.ok(!/<svg|layoutThreads|class="thread-line/.test(app + ui('signals.js')), 'no red thread across the tower')
})

test('the new lines use only colors the board already has, and no dash', () => {
  const css = ui('tower.css')
  const i = css.indexOf('/* ---- Two warnings the board\'s server finds')
  assert.ok(i > 0)
  const before = css.slice(0, i).toLowerCase(), added = css.slice(i).toLowerCase()
  for (const c of added.match(/#[0-9a-f]{3,8}\b/g) || []) assert.ok(before.includes(c), `${c} is a color the board had`)
  // The dashes are built from their codes, so that this file holds none either.
  const dashes = new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`)
  for (const f of ['reply.js', 'signals.js', 'app.js', 'decisions.js', 'tower.css']) assert.doesNotMatch(ui(f), dashes, f)
})

// ---- 4. Let it choose
test('Let it choose shows only where the board can type, skips the box check, and is logged and sent after the confirm', async () => {
  const { itemRow, LET_IT_CHOOSE, decisionMessage, DECISION_MAX } = await import('../src/ui/decisions.js')
  const s = { ...typing, actions: [{ key: 'abcdef012345', text: 'Pick Postgres or SQLite' }] }
  const open = { open: { sid: 'a', key: 'abcdef012345', mode: 'decide', where: 'board' }, draft: '' }
  const row = itemRow(s, s.actions[0], 'board', open)
  assert.match(row, /<button type="submit" class="ghost" value="choose" formnovalidate title="[^"]+">Let it choose<\/button>/, 'a third answer, which an empty box does not stop')
  assert.ok(row.includes('value="send">Log and tell the session') && row.includes('value="log">Log it'))
  for (const off of [{ ...s, foreground: false }, { ...s, terminal: null }, { ...s, state: 'ended' }]) {
    const r = itemRow(off, s.actions[0], 'board', open)
    assert.ok(!r.includes('value="choose"') && !r.includes('value="send"') && r.includes('class="no-type"') && r.includes('value="log"'), 'Log it only, with the line that says why')
  }
  assert.equal(LET_IT_CHOOSE, 'Left to you: go on with your best choice and write down what you chose.')
  assert.ok(decisionMessage('Pick Postgres or SQLite', LET_IT_CHOOSE).length < DECISION_MAX)
  const app = ui('app.js')
  const submit = between(app, 'async function submitAsk(')
  assert.ok(submit.indexOf("submitter?.value === 'choose'") < submit.indexOf("if (!text)"), 'Let it choose needs nothing in the box')
  const choose = between(app, 'async function letItChoose(')
  assert.ok(choose.includes('text: decisionMessage(item.text, LET_IT_CHOOSE)') && choose.includes("textLabel: 'The exact text it gets'"), 'the confirm shows the exact text')
  assert.ok(choose.indexOf('askToConfirm(') < choose.indexOf("answer({ sid, key, action: 'decide', text: LET_IT_CHOOSE, send: true })"), 'logged and sent only after the confirm')
})

test('the server logs Let it choose as a decision and sends the exact text, through the stand-in for the tab', async () => {
  const { spawn } = await import('node:child_process')
  const { createHash } = await import('node:crypto')
  const { recordDecision, readDecisions, projectDir } = await import('../src/ui.mjs')
  const { LET_IT_CHOOSE } = await import('../src/ui/decisions.js')
  const id = '66666666-2222-4333-8444-555555555555'
  const cwd = join(dir, 'choose-project')
  mkdirSync(projectDir(cwd), { recursive: true })
  mkdirSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions'), { recursive: true })
  const child = spawn('sleep', ['120'], { detached: true, stdio: 'ignore' })
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${child.pid}.json`), JSON.stringify({ pid: child.pid, sessionId: id, cwd, name: 'choose-test', status: 'idle', statusUpdatedAt: Date.now() - 60e3, kind: 'interactive' }))
  writeFileSync(join(projectDir(cwd), `${id}.jsonl`), JSON.stringify({ type: 'assistant', timestamp: new Date().toISOString(), message: { content: [{ type: 'text', text: 'Waiting on you: pick Postgres or SQLite.' }] } }) + '\n')
  const key = createHash('sha1').update('pick postgres or sqlite').digest('hex').slice(0, 12)
  const calls = []
  try {
    const e = await recordDecision({ id, key, action: 'decide', text: LET_IT_CHOOSE, send: true }, { tell: async (pid, text) => { calls.push([pid, text]); return { sent: text } } })
    assert.deepEqual(calls, [[child.pid, `Decision on "pick Postgres or SQLite": ${LET_IT_CHOOSE}`]])
    assert.equal(e.sent, true)
    assert.deepEqual(readDecisions({ id }).decisions.map((x) => [x.action, x.text, x.sent]), [['decide', LET_IT_CHOOSE, true]], 'answered and logged, never ticked')
  } finally { child.kill() }
})
