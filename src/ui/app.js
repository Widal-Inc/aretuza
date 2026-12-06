// The board: polls /api/board every 3 seconds and draws the tower. Everything a session wrote is
// treated as text, never as markup. The tower is this page; the Library has its own page at /library
// (library.html) and the pull requests at /prs (prs.html), never on the tower. The top bar links all three, and
// the Library line at the foot of the tower links the Library.
import { paintBoardMark } from './logo.js'
import { CALM_MS, paintDoor, paintPortraits, paintSpire, setClassLooks } from './tower.js'
import { ago, agoText, esc, keep, markPrCount, mdToHtml } from './dom.js'
import { cacheEnds, CACHE_SOON, LET_IT_CHOOSE, limitsNow, stillUnsent, counts, decisionBoard, decisionLogSheet, limitLine, decisionMessage, decisionsSheet, floorsOf, itemList, label, lastSentences, logButton, needsYou, onBoard, openItems, questionsOf, recentLog } from './decisions.js'
import { canType, messageForm, recommends, resumeQuestion, sendQuestion, whyNoTyping } from './reply.js'
import { allowQuestion, permissionBlock, permissionLine, waitsInDialog } from './permission.js'
import { askOpen, closeAsk, initAsk } from './ask.js'
import { activityHtml, clearActivity, markSeen, noteActivity, unseen } from './activity.js'
import { sharedLine, signalFacts } from './signals.js'
import { currentRank, initLibrary, libraryLine, noteDecision, openLessonPage, openLibrary } from './library.js'
import { initSummon, openSummon } from './summon.js'
import { canMove, initMove, movedBlock, movedWords, openMove } from './move.js'
import { readHash } from './link.js'
import { askToConfirm } from './confirm.js'
import { browserNoticesOn, sessionNotice, setBrowserNotices } from './notices.js'
import { ANSWERED, FLOOR, STATE, WRITE, headerCounts, lower, stateWord } from './words.js'
import { notifyPrEvents } from './prs-actions.js'
import { SAVE_EVERY, awayLongEnough, sinceLine, sinceOf, snapshotOf } from './since.js'
import { ANSWER_KEY_SET, answerKey, keysHelp, nextToAnswer } from './board-keys.js'
import { chooseLook, cleanMotion, isDrawn, markHidden, motionOptions, pageLook, showLook, watchLook } from './look.js'
import { quietCard, quietFlag, quietRoof } from './quiet.js'
const $ = (s) => document.querySelector(s)

const ui = {
  board: null, selected: null, nudgeOpen: null, search: '', tab: 'requests', detail: null, towerHtml: null,
  // The Motion setting (look.js): 'all' (the default), 'needs' or 'off'. Anything else stored becomes the default.
  motion: cleanMotion(localGet('motion')),
  // When each session started to need the person, by id: its card fades once from then.
  prev: new Map(), picked: new Set(), arrived: new Map(), order: [], sent: new Map(),
  needs: null, needsHtml: null, needsFrom: null, decisionsHtml: null, decisionsFrom: null, level: 0,
  // The answer form that is open, { sid, key, mode: 'decide' or 'dismiss', where }, and what is typed in it.
  ask: null, askDraft: '', log: null, logHtml: null, logFrom: null,
  // What is typed in the message form of each session, by id, so a redraw or a confirm never loses it.
  nudgeDraft: new Map(),
  // The sessions whose open items are on the decision board, with how many: their rooms show no bubble.
  pinned: new Map(),
  // The whole last message of each session that waits with nothing on its list, by id: { at, text }.
  // /api/board keeps only the start of a message, and a long one asks its question at the end.
  full: new Map(),
  // The Needs you dialog as a queue: the sessions that needed you when it opened (and any that started to
  // since), in the one order, and the ones answered in it, which get a Next button.
  needsList: [], needsAnswered: new Set(),
  // Readings of the 5-hour limit over the last 30 minutes, kept in this browser, for the forecast in the top bar.
  // Decisions logged with Log it and not sent, by session: { ask, text, at, lastAt, state }. The session still
  // waits for them, and its plate says so until it moves on. Kept in this browser, so a reload keeps them.
  unsent: (() => { try { return new Map(JSON.parse(localGet('unsent') || '[]')) } catch { return new Map() } })(),
  readings: (() => { try { return JSON.parse(localGet('limit-readings') || '[]') } catch { return [] } })(),
  // Since you looked: the look at the board that the line compares with (since.js), while the line shows, and when
  // this page last kept a look.
  since: null, seenAt: 0,
  // The open thing that the keys 1 to 4 picked, { sid, key }: e, x and c act on it (board-keys.js).
  keyItem: null,
}
function localGet(k) { try { return localStorage.getItem(k) } catch { return null } }
function localSet(k, v) { try { localStorage.setItem(k, v) } catch {} }
// The details panel at its usual width, or wider for reading the conversation and writing with more of it in view.
ui.wide = localGet('detail-wide') === '1'
function setWide(on) {
  ui.wide = !!on
  localSet('detail-wide', ui.wide ? '1' : '0')
  detailPanel()
}
const saveUnsent = () => localSet('unsent', JSON.stringify([...ui.unsent]))
// The board had a list view until December 2026. Its stored choice is dropped: the board always shows the tower.
try { localStorage.removeItem('view') } catch {}
// The one mark of a hidden page, set once here: both looks stop what moves while the page is hidden (look.js).
markHidden()

const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false })
const money = (s) => (s.costToday == null ? '' : `$${s.costToday < 10 ? s.costToday.toFixed(2) : Math.round(s.costToday)}`)
const unit = (s) => (s.billing === 'subscription' ? 'API value' : s.billing ? 'billed' : '')
const shortPath = (f) => { const p = String(f || '').replace(/^\/Users\/[^/]+/, '~').split('/').filter((x) => !/^-Users-/.test(x)); return p.length > 2 ? { name: p.at(-1), dir: p.slice(-3, -1).join('/') } : { name: p.join('/'), dir: '' } }
const cleanTitle = (t) => String(t || '').replace(/^[^\p{L}\p{N}]+/u, '')
const toolName = (w) => String(w || '').replace(/^mcp__/, '').replace(/^claude_ai_/, '').replace(/__/g, ': ').replace(/[_-]/g, ' ')
const KIND = { command: 'Running', edit: 'Editing', read: 'Reading', search: 'Searching', subagent: 'Subagent', web: 'Web', tool: 'Tool' }

/**
 * The whole last message of a session, as far as the page has it: from its own read of /api/session/<id>
 * (for a session that waits with nothing on its list), the details of the selected session, else the
 * start of the message that /api/board gives.
 */
function fullText(s) {
  const f = ui.full.get(s.id)
  if (f && f.at === s.lastTextAt && f.text) return f.text
  if (ui.detail?.id === s.id && ui.detail.lastText) return ui.detail.lastText
  return s.lastText || ''
}
/** Reads the whole last message of each session that waits for the person with nothing on its list, once per message. */
function loadWhole(sessions) {
  for (const s of sessions) {
    if (s.hub || !s.lastTextAt || !needsYou(s) || openItems(s).length) continue
    const have = ui.full.get(s.id)
    if (have && (have.at === s.lastTextAt || have.loading === s.lastTextAt)) continue
    ui.full.set(s.id, { ...have, loading: s.lastTextAt })
    fetch(`/api/session/${encodeURIComponent(s.id)}`).then((r) => r.json())
      .then((d) => { ui.full.set(s.id, { at: s.lastTextAt, text: d.lastText || '' }); draw() })
      .catch(() => ui.full.delete(s.id))
  }
}

function matches(s) {
  if (!ui.search) return true
  const q = ui.search.toLowerCase()
  return [s.name, s.title, s.project, s.branch, s.ticket, s.lastText, s.lastPrompt, s.terminal?.title, ...(s.files || []).map((f) => f.file), ...(s.actions || []).map((a) => a.text)].some((x) => String(x || '').toLowerCase().includes(q))
}

// ---- drawing
// What was sent to a session from the board, or a decision that was logged but not sent yet, with Tell it now.
function sentNote(s) {
  const u = ui.unsent.get(s.id)
  if (u) return `<p class="sent unsent-note">You decided “${esc(u.text)}”, logged ${esc(agoText(u.at))}. Not sent yet: ${esc(label(s))} still waits. ${canType(s) ? `<button type="button" class="ghost link" data-act="tell" data-id="${esc(s.id)}">Tell it now</button>` : ''}</p>`
  return ui.sent.get(s.id) ? `<p class="sent">Sent “${esc(ui.sent.get(s.id).text)}” ${esc(agoText(ui.sent.get(s.id).at))}</p>` : ''
}
// The message form, in the details panel, the Needs you dialog and the sheet of all decisions. A quick reply only
// fills the box, and Send asks first with the exact text (reply.js). Where the board cannot type into the
// session's tab, the form does not open, and the line under its buttons says why.
// `always`: the wide panel shows the form under the conversation without being opened, as in a chat. It takes no focus
// by itself there, so the panel keeps updating until the person clicks into it; Send still asks first.
function nudgeBox(s, { always = false } = {}) {
  if ((!always && ui.nudgeOpen !== s.id) || !canType(s)) return ''
  const recommend = needsYou(s) && recommends([s.summary?.now, s.summary?.explain, fullText(s)])
  return messageForm(s, { name: label(s), draft: ui.nudgeDraft.get(s.id) || '', recommend })
}
/** One line under a session's buttons where the board cannot type into its tab, saying why. */
const noTypeLine = (s) => (whyNoTyping(s) ? `<p class="no-type">${esc(whyNoTyping(s))}</p>` : '')
function prLink(p) {
  const c = p.checks
  let note = '', cls = ''
  if (p.state === 'MERGED') note = 'merged'
  else if (p.state === 'CLOSED') note = 'closed'
  else if (c) {
    if (c.fail) { note = `${c.fail} failing`; cls = 'bad' }
    else if (c.running) note = 'checks running'
    else if (c.pass) { note = 'checks pass'; cls = 'good' }
  }
  const title = c?.failing?.length ? `Failing: ${c.failing.join(', ')}` : ''
  return `<a class="pr ${cls}" href="${esc(p.url)}" target="_blank" rel="noopener" title="${esc(title)}">PR ${esc(p.number)}${note ? ` <span>${esc(note)}</span>` : ''}</a>`
}
const RUN = (r) => r.status !== 'completed' ? { word: r.status === 'queued' ? 'queued' : 'running', cls: 'run' } : r.conclusion === 'success' ? { word: 'passed', cls: 'good' } : ['failure', 'timed_out', 'startup_failure'].includes(r.conclusion) ? { word: 'failed', cls: 'bad' } : { word: r.conclusion || 'done', cls: '' }
const ENV = (e) => ({ success: ['live', 'good'], failure: ['failed', 'bad'], error: ['failed', 'bad'], in_progress: ['deploying', 'run'], queued: ['queued', 'run'], pending: ['pending', 'run'], inactive: ['replaced', ''] }[e.state] || [e.state, ''])
const TSTATE = { done: 'Done', in_progress: 'In progress', waiting_on_you: 'Waits for you', not_started: 'Not started', dropped: 'Dropped' }
// Split off starts the new session on the agent picked here: the session's own by default, or another one. The
// models come from the board's server: the tiers first (each the newest model of that tier the agent can use), then
// the models the agent's sign-in may use, then the ones it refuses, which cannot be picked. The new session keeps
// the account of the one it splits from.
const SPLIT_AGENTS = [['claude', 'Claude Code'], ['codex', 'Codex'], ['gemini', 'Antigravity CLI']]
const SPLIT_FIRST = { claude: ['', 'same as now'], codex: ['', 'Codex default'], gemini: null }
const SPLIT_TIERS = { claude: ['strongest', 'Strongest'], codex: ['strongest', 'Strongest'], gemini: ['everyday', 'Everyday'] }
let pickers = null
async function loadPickers() { try { pickers = (await (await fetch('/api/agents')).json()).pickers || null } catch {} }
function splitOptions(agent) {
  const first = SPLIT_FIRST[agent] ? [{ value: SPLIT_FIRST[agent][0], label: SPLIT_FIRST[agent][1] }] : []
  const list = pickers?.[agent]?.length ? pickers[agent] : [{ value: SPLIT_TIERS[agent][0], label: SPLIT_TIERS[agent][1] }]
  return [...first, ...list].map((m) => `<option value="${esc(m.value)}" ${m.disabled ? 'disabled' : ''}>${esc(m.label)}</option>`).join('')
}
const ownAgent = (s) => ({ Codex: 'codex', 'Antigravity CLI': 'gemini' }[s.agent] || 'claude')
function splitForm(s, t) {
  if (ui.splitOpen !== `${s.id}|${t.key}`) return ''
  const agent = ui.splitAgent || ownAgent(s)
  return `<form class="split" data-split="${esc(s.id)}" data-key="${esc(t.key)}">
    <span class="hint">New session for this thread, in ${esc(s.project || 'its folder')}${s.account ? `, on the account ${esc(s.account)}` : ''}:</span>
    <label>Agent <select name="agent" data-split-agent>${SPLIT_AGENTS.map(([v, n]) => `<option value="${v}" ${v === agent ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    <label>Model <select name="model">${splitOptions(agent)}</select></label>
    <label>Effort <select name="effort"><option value="">default</option><option>low</option><option>medium</option><option>high</option><option>xhigh</option></select></label>
    <button class="primary" type="submit">Start</button>
  </form>`
}
function threadRow(s, t) {
  const can = Boolean(s.cwd)
  return `<li class="thread ${esc(t.status)}">
    <span class="tstate ${esc(t.status)}">${esc(TSTATE[t.status] || t.status)}</span>
    <span class="ttitle">${esc(t.title)}${t.next ? `<span class="tnext">${esc(t.next)}</span>` : ''}${t.split ? `<span class="tsplit">split off ${esc(agoText(t.split.at))}${t.split.model ? `, ${esc(t.split.model)}` : ''}</span>` : ''}</span>
    ${t.status === 'done' ? '' : `<button data-act="split" data-id="${esc(s.id)}" data-key="${esc(t.key)}" ${can ? '' : 'disabled title="The folder of the session is not known"'}>Split off</button>`}
    ${splitForm(s, t)}
  </li>`
}
// What a session asks, with Decide and Dismiss (Done for a plain thing to do), in each place that lists it.
const askState = () => ({ open: ui.ask, draft: ui.askDraft, picked: ui.keyItem })
function cardAsks(s) {
  const open = openItems(s)
  return open.length ? itemList(s, open, 'detail', askState(), 'ask-list small') : ''
}
// CI and deploys: a floor at the foot of the tower, one plate per repository the sessions work in.
// It is folded until the person opens it; the sign says how many runs fail.
function ciFloor() {
  const repos = ui.board?.ci || []
  if (!repos.length) return ''
  const open = localGet('fold-ci') === '1'
  const failing = repos.reduce((n, r) => n + latestFailing(r).length, 0)
  return `<section class="floor f-ci"><details class="ci-board" data-fold="ci" ${open ? 'open' : ''}>
    <summary class="ci-summary"><span class="sign">CI and deploys <b>${repos.length}</b></span><span class="ci-note${failing ? ' bad' : ''}">${failing ? `${failing} failing` : `for the ${repos.length === 1 ? 'repository' : 'repositories'} your sessions work in`}</span></summary>
    ${repos.map((r) => `<section class="repo">
      <div class="repo-head"><a href="https://github.com/${esc(r.repo)}/actions" target="_blank" rel="noopener" class="repo-name">${esc(r.repo)}</a><span class="hint">${esc(r.sessions.join(', '))}</span><span class="hint">${r.at ? `read ${esc(agoText(r.at))}` : 'reading…'}</span></div>
      ${r.error ? `<p class="hint">${esc(r.error)}</p>` : ''}
      ${r.environments?.length ? `<div class="envs">${r.environments.map((e) => { const [w, c] = ENV(e); return `<a class="env ${c}" href="${esc(e.url || e.page || '#')}" target="_blank" rel="noopener" title="${esc(e.ref)} ${esc(e.sha)}"><b>${esc(e.name)}</b> ${esc(w)} <span>${esc(agoText(e.at))} · ${esc(e.sha)}</span></a>` }).join('')}</div>` : (r.at && !r.error ? '<p class="hint">No deploys recorded on GitHub for this repository.</p>' : '')}
      ${orderRuns(r).slice(0, 8).map((x) => { const st = RUN(x); return `<a class="runrow" href="${esc(x.url)}" target="_blank" rel="noopener"><span class="st ${st.cls}">${esc(st.word)}</span><span class="wf">${esc(x.workflowName)}</span><span class="br">${esc(x.headBranch)}</span><span class="tt">${esc(x.displayTitle)}</span><span class="ag">${esc(ago(Date.parse(x.updatedAt || x.createdAt)))}</span></a>` }).join('')}
    </section>`).join('')}
  </details></section>`
}
// Failing runs first (the newest of each workflow and branch), then the ones that run, then the rest.
function orderRuns(r) {
  const failing = new Set(latestFailing(r))
  const rank = (x) => (failing.has(x) ? 0 : RUN(x).cls === 'run' ? 1 : 2)
  return [...(r.runs || [])].sort((a, b) => rank(a) - rank(b))
}
function latestFailing(r) {
  const seen = new Set(), out = []
  for (const x of r.runs || []) { const k = `${x.workflowName}|${x.headBranch}`; if (seen.has(k)) continue; seen.add(k); if (RUN(x).cls === 'bad') out.push(x) }
  return out
}
function summaryBlock(s, big = true) {
  const m = s.summary
  if (!m) {
    // No summary yet: the questions of its whole last message, else the end of it.
    const t = fullText(s)
    const said = (s.state === 'asks' && questionsOf(t, 2).join(' ')) || lastSentences(t, 240)
    return said ? `<p class="said"><span class="who">${s.state === 'asks' ? 'asks' : 'said last'}</span>${esc(said)}</p>` : ''
  }
  return `<dl class="sum ${big ? '' : 'small'}">
    <dt>Goal</dt><dd>${esc(m.goal)}</dd>
    <dt>Done</dt><dd>${esc(m.done)}</dd>
    <dt>${needsYou(s) ? 'Needs' : 'Now'}</dt><dd class="sum-now">${esc(m.now)}</dd>
  </dl>`
}
// ---- the tower view: each session a card on the floor of what it does now.
function roomWhat(s) {
  // Its note on the decision board holds its words; the card says only what kind of wait it is.
  if (needsYou(s)) return s.summary?.now || (s.state === 'asks' ? 'Asks you a question' : s.state === 'yourturn' ? 'Finished its turn' : 'Waits for you')
  if (s.state === 'background') return `Waiting on: ${(s.background || []).join('; ') || 'its own work'}`
  if (s.state === 'working') {
    if (s.summary?.now) return s.summary.now
    if (s.task) return s.task
    const st = s.lastStep
    return st ? `${KIND[st.kind] || 'Step'} ${st.kind === 'tool' ? toolName(st.what) : String(st.what).replace(/^\/Users\/[^/]+/, '~')}` : ''
  }
  return s.summary?.done || s.title || ''
}
// What the session waits for: its first open item, else the questions of its whole last message in full, else the
// end of that message, where a finished turn says what it did and what is next.
function waitsFor(s) {
  const open = openItems(s)
  if (open.length) return open[0].text + (open.length > 1 ? ` (and ${open.length - 1} more)` : '')
  const text = fullText(s)
  return questionsOf(text, 2).join(' ') || lastSentences(text, 160) || (s.state === 'asks' ? 'Asks you something' : 'Finished a turn')
}
// A session on the tower (quiet.js): a card of two lines. The first is its task, with one short flag only when
// something is wrong; the second is the first thing it needs from you, else what it does now, and how long ago.
// The other facts (the project, the cost, the cache, the things on the decision board) are in the details.
function card(s) {
  const need = needsYou(s)
  const open = need ? openItems(s) : []
  // A session moved to the hub says so on its second line, with its ticket (move.js).
  return quietCard(s, {
    title: cleanTitle(s.title) || label(s),
    line: s.moved ? movedWords(s) : waitsInDialog(s) ? permissionLine(s) : need ? (open[0]?.text || waitsFor(s)) : roomWhat(s) || stateWord(s, { inline: true }),
    more: Math.max(0, open.length - 1),
    when: ago(s.since || s.lastAt),
    word: stateWord(s, { open: open.length, inline: true }),
    need, flag: quietFlag(s, ui.unsent.get(s.id) || null),
    sel: ui.selected === s.id, arrived: ui.arrived.has(s.id), level: ui.level,
  })
}
function floor(cls, title, list, empty, top = '') {
  if (!list.length && !empty) return ''
  return `<section class="floor ${cls}">
    ${top}<h2 class="sign">${esc(title)} <b>${list.length}</b></h2>
    ${list.length ? `<div class="rooms">${list.map(card).join('')}</div>` : `<p class="floor-empty">${esc(empty)}</p>`}
  </section>`
}
// The quieter states share one floor, side by side, so the tower stays short.
function part(title, list) {
  if (!list.length) return ''
  return `<div class="part"><h2 class="sign">${esc(title)} <b>${list.length}</b></h2><div class="rooms">${list.map(card).join('')}</div></div>`
}
// A search shows only the rooms and decisions that match, and says so above the tower.
function searchNote(shown, total) {
  if (!ui.search) return ''
  return `<p class="search-note" role="status">Search “${esc(ui.search)}”: ${shown} of ${total} ${total === 1 ? 'session matches' : 'sessions match'}. <button type="button" class="ghost" data-search-clear>Clear the search</button></p>`
}
// From the top: the decision board, the sessions that need you, the working ones, the quieter ones side by side,
// CI and deploys, and at the foot the Library room above the Summon door. The pull requests are not on the tower:
// they have their own page, /prs, and the Pull requests link in the top bar counts the ones that need you.
// The most urgent work has the top of the page; learning waits at the foot until the person goes there.
function towerView() {
  const sessions = ui.board?.sessions || []
  const all = sessions.filter(matches)
  const f = floorsOf(all)
  ui.order = [...f.needs, ...f.working, ...f.brewing, ...f.parked, ...f.ended].map((s) => s.id)
  ui.pinned = onBoard(all)
  // The mages look stronger with the person's rank in the Library.
  ui.level = currentRank().level
  // What the board cannot do on this system (on Windows), above everything else.
  const note = ui.board?.note ? `<p class="search-note" role="note">${esc(ui.board.note)}</p>` : ''
  if (!sessions.length) return `${note}<p class="lane-empty">No agent session runs on this computer. Start Claude Code or Codex in a terminal and it appears here within a few seconds, or <button type="button" class="ghost link" data-summon>summon an agent</button> with a fixed role.</p>`
  // The Drawn tower has a roof drawn with lines; the Quiet pixel tower paints its spire and its battlements.
  const drawn = isDrawn()
  return `<div class="scene">
    ${drawn ? quietRoof() : '<canvas class="spire" width="60" height="44" aria-hidden="true"></canvas>'}
    <div class="tower">
      ${note}
      ${sinceLine(ui.since && sinceOf(ui.since, sessions), { clock, name: label })}
      ${searchNote(all.length, sessions.length)}
      ${drawn ? '' : '<div class="parapet" aria-hidden="true"></div>'}
      ${decisionBoard(all, { searching: !!ui.search, ask: askState(), textOf: fullText })}
      ${floor('f-needs', FLOOR.needs, f.needs, ui.search ? 'No session that needs you matches the search.' : 'Nothing waits for you.', sharedLine(all, { name: label }))}
      ${floor('f-working', FLOOR.working, f.working, ui.search ? '' : 'No session works right now.')}
      ${f.brewing.length || f.parked.length || f.ended.length ? `<section class="floor f-lower"><div class="wing">
        ${part(FLOOR.brewing, f.brewing)}${part(FLOOR.parked, f.parked)}${part(FLOOR.ended, f.ended)}
      </div></section>` : ''}
      ${ciFloor()}
      ${libraryLine()}
      <div class="ground">${summonDoor(drawn)}</div>
    </div>
  </div>`
}

// The Summon door at the foot of the tower: it starts a session with a fixed role, such as a Judge, in a new tab. The
// Quiet pixel tower paints its door beside the words; the Drawn tower's door is the button's own arch.
function summonDoor(drawn = isDrawn()) {
  return `<button type="button" class="summon-door" data-summon title="Start a session with a fixed role, such as a Judge or an Enricher, in a new terminal tab (s)">
    ${drawn ? '' : '<canvas class="door-art" width="32" height="36" aria-hidden="true"></canvas>'}<span class="sign door-sign">Summon an agent</span>
  </button>`
}
// What the details say about a session's class: the round and what it works on when the board started it,
// else only the name, because the board did not start it and cannot vouch for its rules.
const CLASS_VERB = { judge: 'reviewing', warden: 'reviewing for security', tester: 'testing', scribe: 'documenting', builder: 'building for', coder: 'coding for' }
function classLine(s) {
  const c = s.cls
  if (!c) return ''
  if (c.how === 'hub') return `${c.name}, summoned to your hub${s.ticket ? ` with ${s.ticket}` : ''}`
  if (c.how !== 'record') return `Named as ${/^[AEIOU]/i.test(c.name) ? 'an' : 'a'} ${c.name}`
  const target = c.target?.name ? `${CLASS_VERB[c.id] || 'working on'} ${c.target.name}${c.target.branch ? ` on ${c.target.branch}` : ''}` : c.pr ? `${CLASS_VERB[c.id] || 'working on'} pull request ${c.pr}` : ''
  return [c.name, c.round && c.maxRounds ? `round ${c.round} of ${c.maxRounds}` : '', target].filter(Boolean).join(', ')
}

// The top bar: one number for the decisions on the board, one for the sessions on the Needs you floor.
function header() {
  const ss = ui.board?.sessions || []
  const n = unseen()
  const badge = $('#activity-count')
  if (badge) { badge.hidden = !n; badge.textContent = String(n) }
  const { decisions, needYou } = counts(ss)
  const f = floorsOf(ss)
  // The same words and numbers as the floors: Working counts only the sessions that work now.
  $('#counts').innerHTML = headerCounts({ decisions, needYou, working: f.working.length, idle: f.parked.length }).map((c) => `<span${c.needs ? ' class="needs"' : ''}><b>${c.n}</b> ${c.word}</span>`).join('')
  const lim = Object.values(ui.board?.limits || {}).filter((l) => l?.five).sort((a, b) => (b.five.at || 0) - (a.five.at || 0))[0]
  // The limit turns amber from 80%, or when at the pace of the last 30 minutes it reaches 100% before it resets.
  // A reading from before its reset time is shown as reset (limitsNow), and adds nothing to the pace.
  const five = lim ? limitsNow(lim).five : null
  if (five && Number.isFinite(five.pct) && !five.reset) {
    const r = ui.readings
    if (r.length && five.pct < r.at(-1).pct) r.length = 0 // a new 5-hour window began
    if (!r.length || r.at(-1).pct !== five.pct) { r.push({ at: Date.now(), pct: five.pct }); while (r.length && Date.now() - r[0].at > 30 * 60e3) r.shift(); localSet('limit-readings', JSON.stringify(r)) }
  }
  const line = limitLine(lim, ui.readings, { clock })
  $('#limit').textContent = line.text
  $('#limit').title = line.text
  $('#limit').classList.toggle('warn', line.warn)
  const hub = ui.board?.hub
  if (hub?.connected && hub.error) $('#limit').textContent += `${lim ? ' · ' : ''}Factory hub: not read (${hub.error})`
  // Move sessions to your hub, in the Settings menu, only while a hub is connected.
  $('#move-open').hidden = !hub?.connected
  // The pull requests that need you, on the link to their page.
  markPrCount(ui.board?.prs?.counts?.needs)
  markNotices()
  const sm = ui.board?.summaries
  if (sm) { const b = $('#summaries'); b.setAttribute('aria-pressed', String(sm.on)); b.querySelector('b').textContent = sm.on ? `On${sm.costToday ? `, $${sm.costToday.toFixed(2)} today` : ''}` : 'Off' }
  document.title = needYou ? `(${needYou}) Sessions · Aretuza.Code` : 'Sessions · Aretuza.Code'
}
// The three views in the top bar are links: Tower to this page, Library and Pull requests to their own pages.
function markViews() {
  $('#tower-view')?.setAttribute('aria-current', 'page')
}

// What a session does, for someone with no context: the summary's plain explanation, and the step it is on
// right now in everyday words, read from its log (newer than the summary, which is written every few minutes).
const STEP_WORDS = { command: 'running a command', edit: 'changing a file', read: 'reading a file', search: 'searching the code', subagent: 'handing part of the work to a helper agent', web: 'looking something up on the web', tool: 'using a tool' }
function plainStep(s) {
  const st = s.lastStep
  if (!st || !(s.state === 'working' || s.state === 'background')) return ''
  const what = st.kind === 'edit' || st.kind === 'read' ? shortPath(st.what).name : st.kind === 'tool' ? toolName(st.what) : String(st.what || '').replace(/^\/Users\/[^/]+/, '~')
  return `${STEP_WORDS[st.kind] || 'working'}${what ? `: ${what.length > 90 ? what.slice(0, 90) + '…' : what}` : ''}${st.at ? ` (${agoText(st.at)})` : ''}`
}
// Under an ask, the plain explanation folds to three lines, so the ask and the last message stay in reach.
function explainBlock(s, fold = false) {
  const text = s.summary?.explain
  const step = plainStep(s)
  if (!text && !step) return ''
  const body = !text ? '' : fold ? `<details class="explain-fold" data-open-key="explain-${esc(s.id)}"><summary><p>${esc(text)}</p></summary></details>` : `<p>${esc(text)}</p>`
  return `<section class="explain"><h4>What is going on</h4>${body}${step ? `<p class="explain-now"><b>Right now</b> ${esc(step)}</p>` : ''}</section>`
}
// The actions a person needs less often, in a More menu, away from Go to tab and Write a message.
function moreMenu(s, where, { close = false } = {}) {
  const items = [
    close && `<button type="button" data-act="end" data-id="${esc(s.id)}" title="Ends this session in its tab; Resume starts it again">Close session</button>`,
    !s.hub && `<button type="button" data-act="copy" data-id="${esc(s.id)}" title="${esc(s.resume || '')}">Copy resume</button>`,
    !s.hub && s.cwd && `<button type="button" data-act="summon" data-id="${esc(s.id)}" title="Start a Judge, Tester or another class that works on this session's folder and branch">Summon for this session</button>`,
    ui.board?.hub?.connected && canMove(s) && `<button type="button" data-act="move" data-id="${esc(s.id)}" title="Its work goes on as a session of your coder on your hub, through its branch on GitHub and a hand-off ticket in Linear. Its conversation stays here">Move to hub</button>`,
  ].filter(Boolean)
  return items.length ? `<details class="more" data-open-key="more-${where}"><summary>More</summary><div class="more-menu">${items.join('')}</div></details>` : ''
}
// What a session waits for, first in its details: its open items, else the questions of its whole last
// message, else the end of that message.
function askBlock(s) {
  // A permission prompt, or another dialog of its own, comes first: the session is stuck until someone answers.
  if (waitsInDialog(s)) return `${permissionBlock(s, 'panel')}${openItems(s).length ? `<section class="panel-ask"><p class="msg-label">Decisions for you <button class="ghost link" data-act="needs" data-id="${esc(s.id)}">Read it all</button></p>${cardAsks(s)}</section>` : ''}`
  const open = openItems(s)
  const link = ` <button class="ghost link" data-act="needs" data-id="${esc(s.id)}">Read it all</button>`
  if (open.length) return `<section class="panel-ask"><p class="msg-label">Decisions for you${link}</p>${cardAsks(s)}</section>`
  if (!needsYou(s)) return ''
  const text = fullText(s)
  const qs = questionsOf(text, 4)
  return `<section class="panel-ask"><p class="msg-label">${qs.length ? 'It asks you' : 'Waits for you'}${link}</p>${qs.length ? `<ul class="needs-qs small">${qs.map((q) => `<li>${esc(q)}</li>`).join('')}</ul>` : `<p class="panel-said">${esc(lastSentences(text, 240) || 'It finished its turn.')}</p>`}</section>`
}
function detailPanel() {
  const s = (ui.board?.sessions || []).find((x) => x.id === ui.selected)
  const el = $('#detail')
  if (!s) { el.hidden = true; $('.desk').classList.remove('with-detail', 'wide-detail'); return }
  el.hidden = false
  $('.desk').classList.add('with-detail')
  $('.desk').classList.toggle('wide-detail', !!ui.wide)
  el.classList.toggle('wide', !!ui.wide)
  // The board reads the details again every few seconds. While the person types in a form of this
  // panel, the panel is left as it is: writing it again would take the cursor out of the form.
  const typed = typedForm()
  if (typed && el.contains(typed) && (typed.dataset.nudge || typed.dataset.split || typed.dataset.sid) === s.id) return
  const d = ui.detail?.id === s.id ? ui.detail : null
  if (ui.tab === 'requests' && !(s.threads || []).length && !s.summary) ui.tab = 'timeline'
  const facts = [
    ['Class', classLine(s)],
    ['Agent', `${s.agent}${s.model ? `, ${s.model.replace('claude-', '')}` : ''}`],
    ['Account', s.account || ''],
    ['State', stateWord(s, { open: openItems(s).length }) + (s.since ? `, ${ago(s.since)}` : '')],
    ['Background', (s.background || []).join('; ')],
    ['Folder', (s.cwd || '').replace(/^\/Users\/[^/]+/, '~')],
    ['Branch', [s.branch, s.ticket].filter(Boolean).join(' · ')],
    ['Terminal', s.terminal ? `${s.terminal.app}, ${cleanTitle(s.terminal.title)} (${s.tty})` : s.tty ? `${s.tty}, no tab found` : 'none (an editor, the desktop app or a background program)'],
    ['Cost today', money(s) ? `${money(s)} ${unit(s)}` : ''],
    ['Context', s.ctx ? `${Math.round(s.ctx / 1000)}k tokens` : ''],
    ['Tasks', s.tasksTotal ? `${s.tasksDone} of ${s.tasksTotal} done${s.task ? `; now: ${s.task}` : ''}` : ''],
    ['Files changed', s.filesCount ? `${s.filesCount}${s.partial ? '+' : ''}` : ''],
    ...signalFacts(s),
  ].filter(([, v]) => v)
  const openThreads = (s.threads || []).filter((t) => t.status !== 'done' && !t.split).length
  // The conversation, newest last: your requests and its answers, from its log (the server keeps the last 30 in
  // memory). Without them (another agent, or a log not read yet), the last request and the last answer. In the wide
  // panel it has a column of its own, with the message form under it; else it is the Conversation tab.
  const turns = d?.turns || []
  const who = (t) => (t.who === 'you' ? 'You' : s.agent || 'It')
  const convo = turns.length
    ? `<div class="convo" data-scroll="convo-${esc(s.id)}" data-convo tabindex="0" aria-label="The conversation">${turns.map((t) => `<div class="turn ${t.who === 'you' ? 'you' : 'it'}"><p class="turn-who">${esc(who(t))}${t.at ? `, ${esc(clock(t.at))}` : ''}</p><div class="md">${t.who === 'you' ? `<p>${esc(t.text)}</p>` : mdToHtml(t.text)}</div></div>`).join('')}</div><p class="partial">The last ${turns.length} turns from its log. ${ui.wide ? '' : 'Wider (w) gives them a column of their own. '}Nothing of it is kept by the board.</p>`
    : `<p class="msg-label">You asked last</p><div class="msg msg-box" data-scroll="asked-${esc(s.id)}" tabindex="0">${esc(d?.lastPrompt || s.lastPrompt || '')}</div><p class="msg-label">It said last</p><div class="msg msg-box" data-scroll="said-${esc(s.id)}" tabindex="0">${esc(d?.lastText || s.lastText || '')}</div>`
  if (ui.wide && ui.tab === 'messages') ui.tab = (s.threads || []).length || s.summary ? 'requests' : 'timeline'
  let body = ''
  if (ui.tab === 'requests') {
    body = (s.threads || []).length ? `<ul class="threads">${s.threads.map((t) => threadRow(s, t)).join('')}</ul><p class="partial">From ${s.summary?.requests || 0} requests in the whole log, grouped by the summary.</p>` : '<p class="partial">The threads come with the next summary.</p>'
  } else if (ui.tab === 'timeline') {
    const steps = (d?.steps || []).slice().reverse()
    // A command whose description stands in its place opens to show the whole command, instead of a tooltip.
    body = steps.length ? steps.map((st) => { const isFile = st.kind === 'edit' || st.kind === 'read'; const sp = isFile ? shortPath(st.what) : null; const what = isFile ? `${esc(sp.name)}<span class="dir">${esc(sp.dir)}</span>` : esc(st.kind === 'tool' ? toolName(st.what) : st.what); const more = st.detail && st.detail !== st.what ? st.detail : ''; return `<div class="step ${st.sub ? 'sub' : ''} ${esc(st.kind)}"><span class="t">${st.at ? clock(st.at) : ''}</span><span class="k">${esc(KIND[st.kind] || st.kind)}${st.sub ? ' (sub)' : ''}</span>${more ? `<details class="w step-more" data-open-key="step-${esc(String(st.at))}-${more.length}"><summary>${what}</summary><code>${esc(more)}</code></details>` : `<span class="w" title="${esc(st.what || '')}">${what}</span>`}</div>` }).join('') : '<p class="partial">No steps in the part of the log read so far.</p>'
  } else if (ui.tab === 'files') {
    const files = d?.files || s.files || []
    body = files.length ? files.map((f) => { const sp = shortPath(f.file); return `<div class="file" title="${esc(f.file)}"><span class="p">${esc(sp.name)}<span class="dir">${esc(sp.dir)}</span></span><span class="c">${f.edits} ${f.edits === 1 ? 'edit' : 'edits'}, ${esc(agoText(f.last))}</span></div>` }).join('') : '<p class="partial">No file changed in the part of the log read so far.</p>'
  } else {
    body = convo
  }
  // A room of the tower has no place for the message form, so it is in this panel. The panel is written
  // again at every tab change, and a message that is being written keeps its text (ui.nudgeDraft).
  const top = `
    <button data-act="close" class="ghost close" aria-label="Close details" title="Close (Esc)">×</button>
    <button type="button" data-act="wide" class="ghost wide-toggle" aria-pressed="${ui.wide}" title="${ui.wide ? 'Back to the usual width' : 'Make this panel wider, to read the conversation'} (w)">${ui.wide ? 'Narrower' : 'Wider'}</button>
    <h3>${esc(label(s))}</h3><p class="sub">${esc(s.title || '')}</p>
    <div class="row-actions">
      ${s.hub ? `<a class="button-link" href="${esc(s.hubUrl)}" target="_blank" rel="noopener noreferrer">Open on the hub</a>` : s.state === 'ended'
        ? `<button data-act="resume" data-id="${esc(s.id)}" ${s.resumable ? '' : 'disabled'}>Resume in a new tab</button>`
        : `${s.terminal ? `<button data-act="focus" data-id="${esc(s.id)}">Go to tab</button>` : ''}
      ${canType(s) ? `<button data-act="nudge" data-id="${esc(s.id)}">${WRITE}</button>` : ''}`}
      ${moreMenu(s, 'panel', { close: closable(s) })}
    </div>
    ${noTypeLine(s)}
`
  const main = `
    ${ui.wide ? '' : `${nudgeBox(s)}${sentNote(s)}`}
    ${movedBlock(s, { canClose: closable(s) })}
    ${askBlock(s)}
    ${explainBlock(s, needsYou(s))}
    ${!ui.wide && needsYou(s) && fullText(s) ? `<section class="panel-last"><p class="msg-label">Its last message</p><div class="md msg-box" data-scroll="panel-last-${esc(s.id)}" tabindex="0" aria-label="Its last message">${mdToHtml(fullText(s))}</div></section>` : ''}
    ${s.summary ? `${s.summary.explain ? `<details class="sum-fold" data-open-key="sum-fold"><summary>Goal, done and ${needsYou(s) ? 'what it needs' : 'now'}</summary>${summaryBlock(s)}</details>` : summaryBlock(s)}<p class="sum-meta">Summary ${esc(agoText(s.summary.at))}, $${(s.summary.cost || 0).toFixed(4)} <button class="ghost link" data-act="summarize" data-id="${esc(s.id)}">Write it again</button></p>` : (s.agent === 'Claude Code' && ui.board?.summaries?.on ? `<p class="sum-meta">The summary comes within a minute. <button class="ghost link" data-act="summarize" data-id="${esc(s.id)}">Write it now</button></p>` : '')}
    ${d?.decisions?.length ? `<p class="msg-label">Logged for this session ${logButton('ghost link')}</p>${recentLog(d.decisions)}` : ''}
    <details class="facts-fold" data-open-key="facts"><summary>More about this session</summary><dl class="facts">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}${k === 'Class' && s.cls?.lesson ? ` <button class="ghost link" data-act="lesson" data-lesson-id="${esc(s.cls.lesson.id)}">Lesson: ${esc(s.cls.lesson.title || s.cls.lesson.id)}</button>` : ''}</dd>`).join('')}${(s.prs || []).length ? `<dt>Pull requests</dt><dd class="prs">${s.prs.map(prLink).join(' ')}</dd>` : ''}</dl></details>
    <div class="tabs" role="tablist">${[['requests', `Requests${openThreads ? ` <b title="not done yet">${openThreads}</b>` : ''}`], ['timeline', 'Steps'], ['files', 'Files'], ...(ui.wide ? [] : [['messages', 'Conversation']])].map(([k, v]) => `<button role="tab" data-tab="${k}" aria-selected="${ui.tab === k}">${v}</button>`).join('')}</div>
    ${d?.partial || s.partial ? '<p class="partial">Long log: only its newest part is read, so older steps and files are not shown.</p>' : ''}
    ${body}`
  // Wide: the details on the left, and on the right the conversation with the message form under it, so a message
  // is written with the whole exchange in view.
  const html = ui.wide
    ? `${top}<div class="detail-cols"><div class="detail-main">${main}</div><section class="detail-convo" aria-label="The conversation"><p class="msg-label">Conversation</p>${convo}${nudgeBox(s, { always: true })}${sentNote(s)}</section></div>`
    : `${top}${main}`
  // The board is read every 3 seconds; the panel is written again only when it changed, and then it keeps
  // its open steps, the place in each box that scrolls, and the focus.
  if (html === el._html) return
  el._html = html
  keep(el, () => { el.innerHTML = html })
  // The conversation opens at its newest turn; after that it keeps the place the person scrolled to.
  const box = el.querySelector('[data-convo]')
  if (box && el._convo !== `${s.id}|${ui.wide}`) { box.scrollTop = box.scrollHeight; el._convo = `${s.id}|${ui.wide}` }
  // Another session: the panel starts at its top, where the ask is. A redraw of the same one keeps its place.
  if (el._sid !== s.id) { el.scrollTop = 0; el._sid = s.id }
}

/** The form the person types in. A form that was sent or closed is not typed in any more, even while it still has the focus. */
function typedForm() {
  const f = document.activeElement?.closest?.('form.nudge, form.split, form.ask-form')
  if (!f) return null
  if (f.matches('form.ask-form')) return isOpenAsk(f.dataset) ? f : null
  return (f.matches('form.split') ? ui.splitOpen === `${f.dataset.split}|${f.dataset.key}` : ui.nudgeOpen === f.dataset.nudge || (ui.wide && ui.selected === f.dataset.nudge)) ? f : null
}
const isOpenAsk = (d) => !!ui.ask && ui.ask.sid === d.sid && ui.ask.key === d.key && ui.ask.where === d.where && ui.ask.mode === (d.mode || d.ask)
// ---- Needs you, in full: a click on the speech bubble of a room, on the "decisions" chip of a session,
// or on Read it all on the decision board
// opens everything the session needs from the person in one dialog that scrolls: all it asks, the plain
// explanation, its whole last message, how long it has waited, and Go to tab, Write a message and Close.
// The Needs you dialog is also a queue: "2 of 6 that need you" with Previous and Next (and the left and right
// arrow keys), in the one order of the board, and a Next button once the session's items are answered.
function needsQueue() { return floorsOf((ui.board?.sessions || []).filter(matches)).needs.map((s) => s.id) }
function needsPlace() {
  for (const id of needsQueue()) if (!ui.needsList.includes(id)) ui.needsList.push(id) // started to need you since
  const live = ui.needsList.filter((id) => id === ui.needs || needsYou(byId(id)))
  return { live, i: live.indexOf(ui.needs) }
}
function stepNeeds(by) {
  const { live, i } = needsPlace()
  const next = i < 0 ? null : live[i + by]
  if (next) openNeeds(next)
}
function needsHtml(s) {
  const d = ui.detail?.id === s.id ? ui.detail : null
  const { live, i } = needsPlace()
  const next = i >= 0 ? byId(live[i + 1]) : null
  const nav = i < 0 ? '' : `<nav class="needs-nav" aria-label="Sessions that need you">
        <button type="button" class="ghost" data-needs-step="-1" ${i > 0 ? '' : 'disabled'} aria-label="Previous session that needs you" title="Previous (left arrow)">‹</button>
        <span>${i + 1} of ${live.length} that need you</span>
        <button type="button" class="ghost" data-needs-step="1" ${next ? '' : 'disabled'} aria-label="Next session that needs you" title="Next (right arrow)">›</button>
      </nav>`
  // Each answer from the decision log, for the items answered already (the server gives the last few).
  const logged = new Map((d?.decisions || []).map((x) => [x.key, x]))
  const still = needsYou(s)
  const open = openItems(s), answered = (s.actions || []).filter((a) => a.done)
  const full = d?.lastText || fullText(s)
  const asked = d?.lastPrompt || s.lastPrompt || ''
  const qs = open.length ? [] : questionsOf(full, 6)
  const things = open.length === 1 ? 'one thing' : `${open.length} things`
  const kicker = s.permission ? 'Waits for your OK' : s.waiting && s.state === 'asks' ? 'Waits in a dialog in its tab' : s.state === 'asks' ? 'Asks you a question' : s.state === 'yourturn' ? 'Finished its turn and waits for you'
    : open.length ? `${STATE[s.state] || s.state}, with ${things} still open for you`
    : `Does not wait for you any more: ${lower(STATE[s.state] || s.state)}`
  const facts = [s.since && `${still ? 'Waiting' : 'In this state for'} ${ago(s.since)}, since ${clock(s.since)}`, money(s) && `${money(s)} today${unit(s) ? `, ${unit(s)}` : ''}`, s.terminal && `in ${s.terminal.app}`].filter(Boolean)
  // The prompt cache, in words, while an answer can still keep it.
  const m = still ? cacheEnds(s) : null
  const cache = m != null && m <= CACHE_SOON ? `<p class="sheet-cache${m < 10 ? ' soon' : ''}">Answer within ${m} min to keep the prompt cache${s.ctx ? ` (${Math.round(s.ctx / 1000)}k tokens)` : ''}. After that, the next answer reads it all again at the full price.</p>` : ''
  const acts = s.hub ? `<a class="button-link" href="${esc(s.hubUrl)}" target="_blank" rel="noopener noreferrer">Open on the hub</a>`
    : s.state === 'ended' ? `<button data-act="resume" data-id="${esc(s.id)}" ${s.resumable ? '' : 'disabled'}>Resume in a new tab</button>`
    : `${s.terminal ? `<button data-act="focus" data-id="${esc(s.id)}">Go to tab<span class="key">g</span></button>` : ''}
      ${canType(s) ? `<button data-act="nudge" data-id="${esc(s.id)}" aria-expanded="${ui.nudgeOpen === s.id}">${WRITE}<span class="key">m</span></button>` : ''}
      ${moreMenu(s, 'needs', { close: closable(s) })}`
  // Once its items are answered here, the next session that needs you is one click away.
  const nextButton = next && ui.needsAnswered.has(s.id) && !open.length ? `<button type="button" class="primary" data-needs-step="1">Next: ${esc(label(next))}</button>` : ''
  return `<header class="sheet-head st-${esc(s.state)}${still ? ' wants' : ''}">
      <div class="sheet-top"><p class="sheet-kicker">${esc(kicker)}</p>${nav}</div>
      <h2 id="needs-title" tabindex="-1">${esc(label(s))}</h2>
      <p class="sheet-sub">${esc([cleanTitle(s.title), s.project !== label(s) ? s.project : '', s.branch].filter(Boolean).join(' · '))}</p>
      <button type="button" class="ghost sheet-close" data-close="needs" aria-label="Close" title="Close (Esc)">×</button>
    </header>
    <div class="sheet-body" data-scroll="needs-${esc(s.id)}">
      <p class="sheet-facts">${facts.map((f, i) => (i ? `<span>${esc(f)}</span>` : `<b>${esc(f)}</b>`)).join('')}</p>
      ${cache}
      ${permissionBlock(s, 'needs')}
      <section class="needs-asks">
        <h3>What it needs from you${open.length > 1 ? ` <span class="n">${open.length} things</span>` : ''}</h3>
        ${open.length ? `${itemList(s, open, 'needs', askState(), 'ask-list big')}<p class="sheet-note">Decide or dismiss each one. Every answer goes in the decision log, and Log and tell the session also types it into its tab.</p>`
          : qs.length ? `<ul class="needs-qs">${qs.map((q) => `<li>${esc(q)}</li>`).join('')}</ul><p class="sheet-note">The questions in its last message.</p>`
          : answered.length ? '<p class="sheet-note">You answered all it asked for. If it still waits, tell it so with Write a message.</p>'
          : `<p class="sheet-note">Nothing in particular: it finished its turn and waits for what you want next. Its last message is below.</p>`}
        ${answered.length ? `<h3 class="answered-head">Answered already</h3><ul class="answered">${answered.map((a) => { const x = logged.get(a.key); return `<li><span class="answered-ask">${esc(a.text)}</span><span class="answered-what">${x ? `<b>${esc(ANSWERED[x.action] || x.action)}</b>${x.text ? ` ${esc(x.text)}` : ''}${x.action === 'decide' ? `<span class="answered-sent">${x.sent ? 'sent to the session' : 'not sent'}</span>` : ''}` : '<b>Done</b>'}</span></li>` }).join('')}</ul>` : ''}
      </section>
      ${s.summary?.explain ? `<section class="explain"><h4>What is going on</h4><details class="explain-fold" data-open-key="needs-explain"><summary><p>${esc(s.summary.explain)}</p></summary></details></section>` : ''}
      <section class="needs-last">
        <h3>Its last message${s.lastTextAt ? ` <span class="n">${esc(agoText(s.lastTextAt))}</span>` : ''}</h3>
        ${full ? `<div class="md msg-box" data-scroll="needs-last-${esc(s.id)}" tabindex="0" aria-label="Its last message">${mdToHtml(full)}</div>` : '<p class="sheet-note">No message in the part of its log read so far.</p>'}
        ${!d && !s.hub && full ? '<p class="sheet-note">Reading the whole message…</p>' : ''}
      </section>
      ${asked ? `<details class="needs-asked" data-open-key="needs-asked"><summary>What you asked it last</summary><div class="msg msg-box" data-scroll="needs-asked-${esc(s.id)}" tabindex="0">${esc(asked)}</div></details>` : ''}
    </div>
    <footer class="sheet-foot">
      ${sentNote(s)}
      ${noTypeLine(s)}
      ${nudgeBox(s)}
      <div class="sheet-acts">${nextButton}${acts}</div>
    </footer>`
}
function renderNeeds() {
  const dlg = $('#needs')
  if (!dlg.open || !ui.needs) return
  const s = byId(ui.needs)
  if (!s) { dlg.close(); return }
  // Never written over while the person types a message in it.
  const typed = typedForm()
  if (typed && dlg.contains(typed)) return
  const html = needsHtml(s)
  if (html === ui.needsHtml) return
  ui.needsHtml = html
  const inner = $('#needs-in')
  keep(inner, () => { inner.innerHTML = html })
}
function openNeeds(id) {
  const s = byId(id)
  if (!s) return
  const dlg = $('#needs')
  if (!dlg.open) { ui.needsFrom = document.activeElement; ui.needsList = needsQueue(); ui.needsAnswered = new Set() }
  // The details behind show the same session, and their read of its log brings its whole last message.
  if (ui.selected !== id) select(id, true, false)
  else loadDetail()
  ui.needs = id
  ui.needsHtml = null
  if (!dlg.open) dlg.showModal()
  renderNeeds()
  dlg.querySelector('#needs-title')?.focus({ preventScroll: true })
}

// ---- All decisions: "Show all N" on the decision board opens every open item in a sheet that scrolls,
// with the same answers, Read it all and Write a message, which writes the message in the sheet itself.
function renderDecisions() {
  const dlg = $('#decisions')
  if (!dlg.open) return
  // Never written over while the person types a message in it.
  const typed = typedForm()
  if (typed && dlg.contains(typed)) return
  const html = decisionsSheet((ui.board?.sessions || []).filter(matches), { form: (s) => sentNote(s) + nudgeBox(s), ask: askState(), textOf: fullText })
  if (html === ui.decisionsHtml) return
  ui.decisionsHtml = html
  const inner = $('#decisions-in')
  keep(inner, () => { inner.innerHTML = html })
}
function openDecisions() {
  const dlg = $('#decisions')
  if (!dlg.open) { ui.decisionsFrom = document.activeElement; ui.decisionsHtml = null; dlg.showModal() }
  renderDecisions()
  dlg.querySelector('#decisions-title')?.focus({ preventScroll: true })
}

// ---- The decision log: "Decision log" on the decision board, in the sheet of all decisions and in a
// session's details opens every answer, newest first, grouped by day.
function renderLog() {
  const dlg = $('#decision-log')
  if (!dlg.open) return
  const html = decisionLogSheet(ui.log)
  if (html === ui.logHtml) return
  ui.logHtml = html
  const inner = $('#decision-log-in')
  keep(inner, () => { inner.innerHTML = html })
}
async function loadLog() {
  try {
    const r = await fetch('/api/decisions')
    if (!r.ok) throw new Error((await r.json()).error || 'failed')
    ui.log = await r.json()
    renderLog()
  } catch (e) { toast(`The decision log was not read: ${e.message}`, true) }
}
function openLog() {
  const dlg = $('#decision-log')
  if (!dlg.open) { ui.logFrom = document.activeElement; ui.log = null; ui.logHtml = null; dlg.showModal() }
  renderLog()
  loadLog()
  dlg.querySelector('#log-title')?.focus({ preventScroll: true })
}

// ---- Answering a thing a session asks: Decide and Dismiss open a small form under it, Done answers at once.
const focusAsk = () => (document.querySelector('dialog[open]') || document).querySelector('form.ask-form input[name="text"]')?.focus()
function toggleAsk(b) {
  const same = isOpenAsk(b.dataset)
  ui.ask = same ? null : { sid: b.dataset.sid, key: b.dataset.key, mode: b.dataset.ask, where: b.dataset.where }
  ui.askDraft = ''
  // One form at a time: the message form closes, as Write a message closes this one.
  if (!same) ui.nudgeOpen = null
  draw()
  if (!same) focusAsk()
}
async function answer({ sid, key, action, text = '', send = false, where = ui.ask?.where }) {
  const s = byId(sid)
  try {
    const r = await post('/api/decision', { id: sid, key, action, text, send })
    if (where === 'needs') ui.needsAnswered.add(sid)
    ui.ask = null
    ui.askDraft = ''
    const item = (s?.actions || []).find((a) => a.key === key)
    if (item) item.done = true // it leaves the board now; the next read of the board agrees
    noteDecision() // a decision answered, dismissed or done: it counts for the streak
    hideSince() // the first answer takes the Since you looked line away
    ui.keyItem = null
    if (action === 'decide' && !r.sent && s) {
      // Logged only: the session still waits for this answer. Say so, and offer to send the same text now.
      ui.unsent.set(sid, { key, ask: item?.text || r.ask || '', text, at: Date.now(), lastAt: s.lastAt || 0, state: s.state })
      saveUnsent()
      toast(`Logged. ${label(s)} still waits for an answer${canType(s) ? '' : ': the board cannot type into its tab'}.`, false, canType(s) ? { label: 'Tell it now', run: () => tellNow(sid) } : null)
    } else toast(action === 'dismiss' ? 'Dismissed, and written in the decision log' : action === 'done' ? 'Marked done, and written in the decision log' : r.sent ? `Logged, and sent to ${label(s || r)}` : 'Logged in the decision log')
    if ($('#decision-log').open) loadLog()
    draw()
    selectNext(sid, where)
    refresh()
  } catch (err) { toast(err.message, true) }
}
// After an answer to the selected session, the next session to answer is selected (board-keys.js): the same one while
// it still has open things, else the most urgent other one. The Needs you view has its own Next button.
function selectNext(sid, where) {
  if (where === 'needs' || ui.selected !== sid) return
  const next = nextToAnswer((ui.board?.sessions || []).filter(matches), sid)
  if (!next || next === sid) return
  select(next, true, where !== 'board')
  if (where === 'board') document.querySelector(`.f-decide .note[data-id="${CSS.escape(next)}"]`)?.scrollIntoView({ block: 'nearest' })
}
// Tell it now: the decision that was logged but not sent is typed into the session's tab, after the same
// confirm as Log and tell the session. The decision log keeps its line as it was written.
async function tellNow(sid) {
  const s = byId(sid), u = ui.unsent.get(sid)
  if (!s || !u) return toast('That decision is not waiting to be sent any more.', true)
  if (!canType(s)) return toast('The board types only into a tab where the agent is the program in front.', true)
  const text = decisionMessage(u.ask, u.text)
  const ok = await askToConfirm({ title: `Send this to ${label(s)}?`, lead: `It is typed into its ${s.terminal?.app || 'terminal'} tab and sent with Return.`, text, textLabel: 'The exact text it gets', note: 'The decision log already has it, marked as not sent.', yes: 'Send it' })
  if (!ok) return
  await sendNudge(sid, text)
}
async function submitAsk(f, submitter) {
  const { sid, key, mode } = f.dataset
  const text = f.elements.text.value.trim()
  if (mode === 'dismiss') return answer({ sid, key, action: 'dismiss', text })
  if (submitter?.value === 'choose') return letItChoose(sid, key)
  if (!text) { toast('Write what you decided first.', true); f.elements.text.focus(); return }
  if (submitter?.value !== 'send') return answer({ sid, key, action: 'decide', text })
  const s = byId(sid)
  const item = (s?.actions || []).find((a) => a.key === key)
  if (!s || !item) return toast('That is not on the board any more.', true)
  // The exact text that is typed into the tab, before anything is sent. The answer form stays open behind
  // the question, with what was typed in it, so Cancel goes back to it.
  const ok = await askToConfirm({ title: `Send this to ${label(s)}?`, lead: `It is typed into its ${s.terminal?.app || 'terminal'} tab and sent with Return, and written in the decision log.`, text: decisionMessage(item.text, text), textLabel: 'The exact text it gets', yes: 'Log and send' })
  if (!ok) return
  answer({ sid, key, action: 'decide', text, send: true })
}

// Let it choose: the decision is left to the session. After the same confirm as Log and tell the session, the board
// logs it and types `Decision on "<the ask>": Left to you: ...` into its tab. The answer form stays open behind
// the question, so Cancel goes back to it.
async function letItChoose(sid, key) {
  const s = byId(sid)
  const item = (s?.actions || []).find((a) => a.key === key)
  if (!s || !item) return toast('That is not on the board any more.', true)
  if (!canType(s)) return toast(whyNoTyping(s) || 'The board cannot type into its tab.', true)
  const ok = await askToConfirm({ title: `Let ${label(s)} choose?`, lead: `It is typed into its ${s.terminal?.app || 'terminal'} tab and sent with Return, and written in the decision log as left to the session.`, text: decisionMessage(item.text, LET_IT_CHOOSE), textLabel: 'The exact text it gets', yes: 'Log and send' })
  if (!ok) return
  answer({ sid, key, action: 'decide', text: LET_IT_CHOOSE, send: true })
}

function draw() {
  // Never redraw the tower under a message being typed; the header, the details and the dialogs still update.
  if (typedForm()) { header(); markViews(); detailPanel(); renderNeeds(); renderDecisions(); renderLog(); return }
  const html = towerView()
  // The rooms keep their animation between polls: they are redrawn only when something changed.
  if (html !== ui.towerHtml) {
    const lanes = $('#lanes')
    keep(lanes, () => { lanes.innerHTML = html })
    ui.towerHtml = html
    // The looks of the classes of the sessions on the board, for the rooms of the sessions started as a class.
    setClassLooks(Object.fromEntries((ui.board?.sessions || []).filter((s) => s.cls?.look).map((s) => [s.cls.id, s.cls.look])))
    // The Quiet pixel tower paints its windows, its spire and its door; the windows of working sessions move a little,
    // on tower.js's one timer, with the Motion setting at its default. The Drawn tower draws no picture.
    if (!isDrawn()) {
      paintPortraits(lanes, { motion: ui.motion })
      const sp = $('.spire'); if (sp) paintSpire(sp)
      const door = $('.door-art'); if (door) paintDoor(door)
    }
  }
  document.body.dataset.motion = ui.motion
  markViews()
  header()
  detailPanel()
  renderNeeds()
  renderDecisions()
  renderLog()
  if (ui.nudgeOpen) {
    // While a dialog is open, its form is the one to type in: the page behind it takes no focus.
    const host = $('#needs').open ? $('#needs') : $('#decisions').open ? $('#decisions') : document
    host.querySelector(`form[data-nudge="${CSS.escape(ui.nudgeOpen)}"] input`)?.focus()
  }
}

// ---- data
async function refresh() {
  try {
    const r = await fetch('/api/board')
    const b = await r.json()
    // The board's server started again, on a new version or the same one: the page loads again so it runs the
    // server's own code, unless a form is being typed in; then it says so once.
    if (b.build && ui.build && b.build !== ui.build) {
      if (!document.activeElement?.closest?.('form, dialog[open]')) { location.reload(); return }
      if (!ui.buildNoted) { ui.buildNoted = true; toast('The board was updated. Reload the page when you are done here.') }
    }
    if (b.build && !ui.build) ui.build = b.build
    for (const s of b.sessions) {
      const before = ui.prev.get(s.id)
      const now = needsYou(s)
      if (before === false && now) {
        ui.arrived.set(s.id, Date.now())
        setTimeout(() => ui.arrived.delete(s.id), CALM_MS)
        // A notice from this browser, when Browser notices is on: a click opens this session here (notices.js). The
        // same moment goes in the Activity list (activity.js).
        const title = `${label(s)} ${s.permission ? 'waits for your OK' : s.state === 'asks' ? 'asks you' : s.state === 'yourturn' ? 'finished a turn' : 'waits for you'}`
        const body = s.permission ? (s.permission.command || s.permission.description || s.permission.path || s.permission.tool) : waitsFor(s)
        sessionNotice(s.id, { title, body }, { onTower: true })
        noteActivity({ id: s.id, kind: s.permission ? 'permission' : s.state === 'asks' ? 'asks' : 'yourturn', title, body })
      }
      // Your hub's coder took a ticket of Summon on the hub, or a moved session was picked up on the hub.
      if (ui.prev.size && s.hub && s.ticket && !ui.prev.has(s.id)) noteActivity({ id: s.id, kind: 'hub', title: `Your hub's coder took ${s.ticket}`, body: s.title || '', url: s.hubUrl })
      if (ui.prev.size && s.moved?.pickedUp && !ui.picked.has(s.id)) noteActivity({ id: s.id, kind: 'moved', title: `${label(s)} was picked up on the hub as ${s.moved.identifier || 'its ticket'}`, url: s.moved.pickedUp.hubUrl })
      if (s.moved?.pickedUp) ui.picked.add(s.id)
      ui.prev.set(s.id, now)
    }
    ui.board = b
    noteLook()
    // A look chosen on another page or in another browser shows here at the next read.
    if (b.look && !ui.choosingLook && showLook(b.look)) relook()
    // A notice for a pull request that started to need you (the same switch as for the sessions).
    notifyPrEvents(b.prs?.events, { enabled: browserNoticesOn() })
    for (const [id, u] of ui.unsent) if (!stillUnsent(u, b.sessions.find((x) => x.id === id))) { ui.unsent.delete(id); saveUnsent() }
    loadWhole(b.sessions)
    if (ui.selected) loadDetail()
    draw()
  } catch { /* the server restarts; try again on the next tick */ }
}
async function loadDetail() {
  const id = ui.selected
  try {
    const d = await (await fetch(`/api/session/${encodeURIComponent(id)}`)).json()
    if (ui.selected === id) { ui.detail = d; detailPanel(); renderNeeds() }
  } catch {}
}
// ---- Since you looked (since.js): the page keeps a look at the board every minute while it is in front, and when it
// is hidden or closed. Back in front after 30 minutes or more, the line compares that look with the board now.
function readSeen() { try { return JSON.parse(localGet('seen') || 'null') } catch { return null } }
function saveSeen(force = false) {
  if (!ui.board || (!force && Date.now() - ui.seenAt < SAVE_EVERY)) return
  ui.seenAt = Date.now()
  localSet('seen', JSON.stringify(snapshotOf(ui.board.sessions, ui.seenAt)))
}
/** While the page is in front: the line starts when the kept look is 30 minutes old or more, then a new look is kept. */
function noteLook() {
  if (document.hidden || !ui.board) return
  const before = readSeen()
  if (!ui.since && awayLongEnough(before)) ui.since = before
  saveSeen()
}
function hideSince() {
  if (!ui.since) return
  ui.since = null
  saveSeen(true)
  draw()
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { saveSeen(true); return }
  noteLook()
  draw()
})
window.addEventListener('pagehide', () => saveSeen(true))

async function post(path, data) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
  const j = await r.json()
  if (!r.ok) throw new Error(j.error || 'failed')
  return j
}
/** A short notice at the foot of the page, or of the open dialog. `action` adds one button, { label, run }, and keeps the notice longer. */
function toast(text, bad = false, action = null) {
  const t = $('#toast')
  // An open dialog covers the page, so the notice shows inside it.
  const host = document.querySelector('dialog[open]') || document.body
  if (t.parentElement !== host) host.append(t)
  t.textContent = text
  if (action) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'toast-act'
    b.textContent = action.label
    b.addEventListener('click', () => { t.hidden = true; action.run() })
    t.append(b)
  }
  t.className = `toast${bad ? ' bad' : ''}${action ? ' with-act' : ''}`
  t.hidden = false
  clearTimeout(toast.t)
  toast.t = setTimeout(() => (t.hidden = true), action ? 9000 : 3200)
}

// ---- actions
const byId = (id) => (ui.board?.sessions || []).find((s) => s.id === id)
// A session the board can close: it runs on this computer and waits for you, with nothing of its own running.
const CLOSABLE = ['yourturn', 'asks', 'parked']
const closable = (s) => !s.hub && !!s.pid && CLOSABLE.includes(s.state)
async function closeSession(id) {
  const s = byId(id)
  if (!s || !closable(s)) return
  const again = s.agent === 'Codex' ? 'and codex resume in its folder starts it again' : s.agent === 'Antigravity CLI' ? 'and agy --continue in its folder starts it again' : 'and Resume on the board starts it again'
  const ok = await askToConfirm({ title: `Close ${label(s)}?`, lead: `This ends the ${s.agent} session, as /exit does. Its tab stays open at the shell, its history is kept, ${again}.`, yes: 'Close session', no: 'Keep it running', danger: true })
  if (!ok) return
  try { await post('/api/close', { pid: s.pid }); toast(`Closed ${label(s)}`); refresh() } catch (e) { toast(e.message, true) }
}
async function resumeSession(id) {
  const s = byId(id)
  if (!s) return
  if (!s.resumable) return toast('The folder it ran in is not there any more, so the board cannot resume it.', true)
  // It opens a new tab and starts the session again, which reads its whole history: the board asks first.
  if (!(await askToConfirm(resumeQuestion(s, label(s))))) return
  try { const r = await post('/api/resume', { id }); toast(`Resumed ${label(s)} on ${s?.agent || 'Claude Code'}${r.account ? `, account ${r.account}` : ''}, in a new ${r.app} tab.${r.note ? ` ${r.note}` : ''}`) } catch (e) { toast(e.message, true) }
}
// Allow once: after the board's own confirm with the exact command, the server presses 1, "Yes", in the session's
// tab, and only when the session still waits for exactly that call (permission.js, allowOnce in ui.mjs).
async function allowOnce(id, call) {
  const s = byId(id)
  if (!s?.permission || s.permission.id !== call) return toast('It does not wait for that call any more.', true)
  if (!(await askToConfirm(allowQuestion(s, label(s))))) return
  try { await post('/api/allow', { id, call }); toast(`Allowed once: ${label(s)} goes on`); refresh() } catch (e) { toast(e.message, true) }
}
async function focusTab(id) {
  const s = byId(id)
  if (s?.state === 'ended') return resumeSession(id)
  if (!s?.pid) return
  try { const r = await post('/api/focus', { pid: s.pid }); toast(`Opened in ${r.app}: ${label(s)}${r.note ? `. ${r.note}` : ''}`) } catch (e) { toast(e.message, true) }
}
function select(id, open = false, scroll = true) {
  // The message form is in the details panel, so it closes when the panel shows another session.
  if (ui.nudgeOpen && ui.nudgeOpen !== id) ui.nudgeOpen = null
  if (ui.keyItem && ui.keyItem.sid !== id) ui.keyItem = null
  ui.selected = id
  if (open) { ui.tab = ui.tab || 'timeline'; loadDetail() }
  draw()
  const el = document.querySelector(`.room[data-id="${CSS.escape(id)}"]`)
  if (scroll) el?.scrollIntoView({ block: 'nearest' })
  // With the focus on a card (Tab), j and k take the focus along to the card they choose.
  if (document.activeElement?.matches?.('.room[data-id]') && document.activeElement !== el) el?.focus({ preventScroll: true })
}
// Send in the message form: the board's own dialog shows the exact text and the session first, for a quick reply
// and for a message the person typed alike. Esc or Cancel keeps the text in the box.
async function confirmSend(id, text) {
  const s = byId(id)
  if (!s) return toast('That session is not on the board any more.', true)
  if (!canType(s)) return toast(whyNoTyping(s) || 'The board cannot type into its tab.', true)
  if (!(await askToConfirm(sendQuestion(s, label(s), text)))) return false
  return await sendNudge(id, text)
}
/** Types the message into the session's tab, after its confirm. Gives true when it was sent. */
async function sendNudge(id, text) {
  const s = byId(id)
  try {
    const r = await post('/api/nudge', { pid: s.pid, text })
    ui.sent.set(id, { text: r.sent, at: Date.now() }); ui.nudgeOpen = null; ui.nudgeDraft.delete(id)
    if (ui.unsent.delete(id)) saveUnsent() // the person wrote to it: it does not wait for a decision that was not sent
    if (needsYou(s)) noteDecision() // an answer to a session that waited for the person
    hideSince()
    toast(`Sent to ${label(s)} in ${r.app}`); draw()
    return true
  } catch (e) { toast(e.message, true); return false }
}

document.addEventListener('click', (e) => {
  // An open More or Settings menu closes on any click outside it; a More menu also after a choice in it.
  for (const m of document.querySelectorAll('details.more[open], details.settings[open]')) if (!m.contains(e.target) || e.target.closest('.more-menu button')) m.open = false
  const step = e.target.closest('[data-needs-step]')
  if (step) { stepNeeds(Number(step.dataset.needsStep)); return }
  // The Library line at the foot of the tower is a link to the Library's page.
  if (e.target.closest('[data-summon]')) { openSummon(); return }
  if (e.target.closest('[data-decisions-all]')) { openDecisions(); return }
  if (e.target.closest('[data-decision-log]')) { openLog(); return }
  // Decide, Dismiss and Done on a thing a session asks; a quick choice fills the box; Cancel closes the form.
  const ans = e.target.closest('button[data-ask]')
  if (ans) { e.stopPropagation(); if (ans.dataset.ask === 'done') answer({ sid: ans.dataset.sid, key: ans.dataset.key, action: 'done', where: ans.dataset.where }); else toggleAsk(ans); return }
  const choice = e.target.closest('button[data-choice]')
  if (choice) { const input = choice.closest('form').elements.text; input.value = choice.dataset.choice; ui.askDraft = input.value; input.focus(); return }
  if (e.target.closest('[data-ask-cancel]')) { ui.ask = null; ui.askDraft = ''; draw(); return }
  if (e.target.closest('[data-search-clear]')) { ui.search = ''; $('#search').value = ''; draw(); return }
  if (e.target.closest('[data-since-hide]')) { hideSince(); return }
  // A quick reply only fills the message box: nothing is sent until Send, and Send asks first.
  const fill = e.target.closest('[data-fill]')
  if (fill) { const f = fill.closest('form'); const input = f.elements.text; input.value = fill.dataset.fill; ui.nudgeDraft.set(f.dataset.nudge, input.value); input.focus(); return }
  const tab = e.target.closest('[data-tab]')
  if (tab) { ui.tab = tab.dataset.tab; detailPanel(); return }
  const act = e.target.closest('[data-act]')
  const card = e.target.closest('[data-id]')
  const id = act?.dataset.id || card?.dataset.id
  if (act) {
    e.stopPropagation()
    const a = act.dataset.act
    if (a === 'focus') focusTab(id)
    if (a === 'allow') allowOnce(id, act.dataset.call)
    if (a === 'resume') resumeSession(id)
    if (a === 'end') closeSession(id)
    if (a === 'split') { const k = `${id}|${act.dataset.key}`; ui.splitOpen = ui.splitOpen === k ? null : k; ui.splitAgent = null; draw() }
    // Write a message on a note opens the message form: in the sheet of all decisions when it is open, else in the details panel.
    if (a === 'reply') { ui.ask = null; ui.nudgeOpen = id; select(id, true) }
    if (a === 'summarize') { toast('Writing the summary…'); post('/api/summarize', { id }).then(() => refresh()).catch((err) => toast(err.message, true)) }
    if (a === 'nudge') { ui.selected = id; ui.ask = null; ui.nudgeOpen = ui.nudgeOpen === id ? null : id; draw() }
    if (a === 'open') select(id, true)
    if (a === 'needs') openNeeds(id)
    if (a === 'tell') tellNow(id)
    if (a === 'close') { ui.selected = null; ui.nudgeOpen = null; draw() }
    if (a === 'wide') setWide(!ui.wide)
    if (a === 'copy') { navigator.clipboard?.writeText(byId(id)?.resume || ''); toast('Resume command copied') }
    if (a === 'summon') openSummon({ target: id })
    if (a === 'move') openMove({ id })
    if (a === 'lesson') openLessonPage(act.dataset.lessonId)
    return
  }
  if (card && !e.target.closest('form, a, summary, label, input')) select(card.dataset.id, true)
})
// Another agent for Split off brings its own models. The panel is not drawn again while its form has the focus,
// so the model list changes in place.
document.addEventListener('change', (e) => {
  const sel = e.target.closest?.('[data-split-agent]')
  if (!sel || !SPLIT_TIERS[sel.value]) return
  ui.splitAgent = sel.value
  const m = sel.form?.elements.model
  if (m) m.innerHTML = splitOptions(sel.value)
})
// What is typed in an answer form is kept, so a redraw of the page never loses it.
document.addEventListener('input', (e) => {
  if (e.target.name !== 'text') return
  if (e.target.closest('form.ask-form')) ui.askDraft = e.target.value
  const nudge = e.target.closest('form.nudge')
  if (nudge) ui.nudgeDraft.set(nudge.dataset.nudge, e.target.value)
})
document.addEventListener('submit', async (e) => {
  const f = e.target
  if (f.matches('form.split')) {
    e.preventDefault()
    try { const r = await post('/api/split', { id: f.dataset.split, key: f.dataset.key, agent: f.elements.agent?.value || null, model: f.elements.model.value, effort: f.elements.effort.value }); ui.splitOpen = null; ui.splitAgent = null; toast(`Split off "${r.title}" into a new ${r.agentName || 'Claude Code'} session${r.model ? ` on ${r.model}` : ''}${r.account ? `, account ${r.account}` : ''}, in a ${r.app} tab${r.note ? `. ${r.note}` : ''}`); refresh() } catch (err) { toast(err.message, true) }
    return
  }
  if (f.matches('form.ask-form')) { e.preventDefault(); submitAsk(f, e.submitter); return }
  if (f.matches('form.nudge')) { e.preventDefault(); const t = f.elements.text.value; if (t.trim()) confirmSend(f.dataset.nudge, t); else { toast('Write a message first, or pick a quick reply.', true); f.elements.text.focus() } }
})
document.addEventListener('toggle', (e) => { const d = e.target; if (d.dataset?.fold) localSet(`fold-${d.dataset.fold}`, d.open ? '1' : '0') }, true)

$('#needs').addEventListener('click', (e) => {
  if (e.target === e.currentTarget || e.target.closest('[data-close="needs"]')) e.currentTarget.close() // the backdrop, or the close button
})
$('#needs').addEventListener('close', () => {
  const id = ui.needs
  ui.needs = null
  ui.needsHtml = null
  if (ui.nudgeOpen === id) ui.nudgeOpen = null
  draw()
  const back = ui.needsFrom?.isConnected ? ui.needsFrom : id && document.querySelector(`#lanes [data-id="${CSS.escape(id)}"]`)
  back?.focus?.({ preventScroll: true })
})
$('#decisions').addEventListener('click', (e) => {
  if (e.target === e.currentTarget || e.target.closest('[data-close="decisions"]')) e.currentTarget.close() // the backdrop, or the close button
})
$('#decisions').addEventListener('close', () => {
  ui.decisionsHtml = null
  ui.nudgeOpen = null
  draw()
  const back = ui.decisionsFrom?.isConnected ? ui.decisionsFrom : document.querySelector('[data-decisions-all]')
  back?.focus?.({ preventScroll: true })
})
$('#decision-log').addEventListener('click', (e) => {
  if (e.target === e.currentTarget || e.target.closest('[data-close="decision-log"]')) e.currentTarget.close() // the backdrop, or the close button
})
$('#decision-log').addEventListener('close', () => {
  ui.logHtml = null
  const back = ui.logFrom?.isConnected ? ui.logFrom : document.querySelector('[data-decision-log]')
  back?.focus?.({ preventScroll: true })
})
// Tower on the tower's page goes back to its top.
$('#tower-view').addEventListener('click', (e) => { e.preventDefault(); window.scrollTo({ top: 0 }) })
initLibrary({
  changed: () => draw(),
  summariesOn: () => !!ui.board?.summaries?.on,
  toast,
})

initSummon({ sessions: () => ui.board?.sessions || [], toast, refresh: () => refresh() })
// Move to hub (move.js): asking a session to commit and push goes through the same confirm as Write a message.
initMove({ toast, refresh: () => refresh(), confirmSend })
$('#move-open').addEventListener('click', () => { $('#settings').open = false; openMove() })

$('#search').addEventListener('input', (e) => { ui.search = e.target.value; draw() })
// Motion (look.js): working sessions and new needs (the default), only new needs, or off. The page body carries
// data-motion for the styles, so no click handler may match that attribute. A change of the system's reduced motion
// setting is followed.
const setMotion = (m) => { ui.motion = cleanMotion(m); localSet('motion', ui.motion); ui.towerHtml = null; draw() }
$('#motion').innerHTML = motionOptions(ui.motion)
$('#motion').value = ui.motion
$('#motion').addEventListener('change', (e) => setMotion(e.target.value))
try { matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', () => { ui.towerHtml = null; draw() }) } catch {}
// The look, one of those in look.js (the Quiet pixel tower by default), kept by the board's server for every browser. The tower is drawn again.
function relook() { $('#look').value = pageLook(); ui.towerHtml = null; draw() }
$('#look').value = pageLook()
$('#look').addEventListener('change', async (e) => {
  ui.choosingLook = true
  try { await chooseLook(e.target.value); relook() } catch (err) { toast(err.message, true); $('#look').value = pageLook() } finally { ui.choosingLook = false }
})
watchLook(relook)
$('#summaries').addEventListener('click', async () => {
  const on = !(ui.board?.summaries?.on)
  try { await post('/api/summaries', { on }); toast(on ? 'Summaries on: each session gets three lines from Claude Haiku, at most 60 an hour' : 'Summaries off'); refresh() } catch (e) { toast(e.message, true) }
})
// Browser notices: this browser tells the person when a session or a pull request starts to need them, while a
// page of the board is open (notices.js). The board's server sends none. The notices that also come while the
// board is closed are the menu bar app's, which the Settings page points to.
function markNotices() {
  const on = browserNoticesOn()
  $('#notify').setAttribute('aria-pressed', String(on))
  $('#notify b').textContent = on ? 'On' : 'Off'
}
markNotices()
$('#notify').addEventListener('click', async () => {
  const r = await setBrowserNotices(!browserNoticesOn())
  markNotices()
  if (r.error) return toast(r.error, true)
  toast(r.on ? 'Browser notices on: this browser tells you when a session needs you, while the board is open. With the board closed, the menu bar app does (All settings)' : 'Browser notices off')
})
// The Settings page is another tab of the same board: what it changes in this browser applies here at once.
window.addEventListener('storage', (e) => {
  if (e.key === 'motion') { setMotion(e.newValue); $('#motion').value = ui.motion }
  if (e.key === 'notify') markNotices()
})

// Activity (activity.js): the list under the top bar's button. Opening it marks its items as seen.
function showActivity(open) {
  const panel = $('#activity'), button = $('#activity-open')
  if (!panel) return
  panel.hidden = !open
  button.setAttribute('aria-expanded', String(open))
  if (open) { panel.innerHTML = activityHtml({ notices: browserNoticesOn() }); markSeen(); header() }
}
$('#activity-open')?.addEventListener('click', (e) => { e.stopPropagation(); showActivity($('#activity').hidden) })
$('#activity')?.addEventListener('click', (e) => {
  if (e.target.closest('[data-act-clear]')) { clearActivity(); showActivity(true); return }
  if (e.target.closest('[data-act-notices]')) { $('#notify')?.click(); showActivity(true); return }
  const url = e.target.closest('[data-act-url]')?.dataset.actUrl
  if (url) { window.open(url, '_blank', 'noopener'); showActivity(false); return }
  if (e.target.closest('[data-act="open"]')) setTimeout(() => showActivity(false), 0)
})
document.addEventListener('click', (e) => { if (!$('#activity')?.hidden && !e.target.closest('.activity-wrap')) showActivity(false) })
// Ask about your sessions: the bar and the panel of its answers (ask.js).
initAsk({ post, stateWord: (x) => stateWord(byId(x.id) || x, { inline: true }) })

// m opens the message form where the board can type into the session's tab, and else says why it cannot.
function openMessage(s) {
  if (!s) return
  if (canType(s)) { ui.nudgeOpen = s.id; draw(); return }
  toast(whyNoTyping(s) || (s.hub ? 'This session runs on the hub: answer it there.' : 'This session has ended: press g to resume it first.'), true)
}
// ---- Answering from the keyboard (board-keys.js): e, x, 1 to 4 and c only open a form or put the focus on a button.
// The item's buttons are where its note is: in the Needs you view when it is open, else on the decision board, else
// in the session's details. When neither shows it, the Needs you view opens.
const itemButtons = (s, item, where) => (where === 'needs' ? $('#needs') : where === 'board' ? $('.f-decide') : $('#detail'))
  ?.querySelectorAll(`button[data-ask][data-sid="${CSS.escape(s.id)}"][data-key="${CSS.escape(item.key)}"][data-where="${where}"]`) || []
function placeOf(s, item, where) {
  if (where) return where
  for (const w of ['board', 'detail']) if ([...itemButtons(s, item, w)].some((b) => b.offsetParent !== null)) return w
  openNeeds(s.id)
  return 'needs'
}
function answerKeys(e, s, where = null) {
  if (!ANSWER_KEY_SET.includes(e.key) || e.metaKey || e.ctrlKey || e.altKey) return false
  e.preventDefault()
  const step = answerKey(e.key, s, { picked: ui.keyItem?.sid === s?.id ? ui.keyItem.key : null })
  if (!step) return true
  if (step.say) { toast(step.say); return true }
  if (step.pick != null) ui.keyItem = { sid: s.id, key: step.item.key }
  const at = placeOf(s, step.item, where)
  if (step.open) {
    ui.ask = { sid: s.id, key: step.item.key, mode: step.open, where: at }
    ui.askDraft = ''
    ui.nudgeOpen = null
    draw()
    focusAsk()
    return true
  }
  draw()
  // A pick puts the focus on the item's first button; Done waits for Enter on its button.
  const buttons = [...itemButtons(s, step.item, at)]
  const b = step.focus === 'done' ? buttons.find((x) => x.dataset.ask === 'done') : buttons[0]
  b?.focus({ preventScroll: true })
  b?.scrollIntoView({ block: 'nearest' })
  return true
}
// Shift Enter in the Decide form is Log and tell the session: the same button, so the board's own confirm shows the
// exact text before anything is typed. Where the board cannot type into the session's tab, a notice says why. In the
// message form and the Dismiss form it is Enter.
function shiftEnter(f) {
  if (!f.matches('form.ask-form') || f.dataset.mode !== 'decide') { f.requestSubmit(); return }
  const send = f.querySelector('button[value="send"]')
  if (send) { f.requestSubmit(send); return }
  toast(`${whyNoTyping(byId(f.dataset.sid)) || 'The board cannot type into its tab.'} Enter logs it only.`, true)
}
document.addEventListener('keydown', (e) => {
  const inField = e.target.closest('input, textarea, dialog')
  if (e.key === 'Enter' && e.shiftKey && !e.repeat && !e.isComposing && e.target.matches?.('form.ask-form input[name="text"], form.nudge input[name="text"]')) {
    e.preventDefault()
    shiftEnter(e.target.form)
    return
  }
  if (e.key === 'Escape') {
    // An answer form closes first, and the dialog it is in stays open; the decision log over it closes as usual.
    if (ui.ask && e.target.closest('form.ask-form')) { e.preventDefault(); ui.ask = null; ui.askDraft = ''; draw(); return }
    if (!$('#activity')?.hidden) { e.preventDefault(); showActivity(false); return }
    // The panel of answers of the Ask bar closes next.
    if (askOpen()) { e.preventDefault(); closeAsk(); $('#ask-input').blur(); return }
    const menu = document.querySelector('details.settings[open], details.more[open]')
    if (menu) { e.preventDefault(); menu.open = false; menu.querySelector('summary')?.focus(); return }
    if (ui.nudgeOpen) { ui.nudgeOpen = null; draw(); return }
    if (inField) { e.target.blur(); return }
    ui.selected = null; ui.keyItem = null; draw(); return
  }
  // In the Needs you view, g goes to the session's tab and m opens the message form, as on the board, and the keys
  // that answer act on its session.
  const needs = $('#needs').open && byId(ui.needs)
  if (needs && !e.target.closest('input, textarea') && !e.metaKey && !e.ctrlKey) {
    if (e.key === 'g') { e.preventDefault(); focusTab(needs.id); return }
    if (e.key === 'm') { e.preventDefault(); openMessage(needs); return }
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); stepNeeds(e.key === 'ArrowRight' ? 1 : -1); return }
    if (answerKeys(e, needs, 'needs')) return
  }
  if (inField || e.metaKey || e.ctrlKey || e.altKey) return
  // A card is in the Tab order: Enter or Space on it opens its details, as a click does.
  const focused = e.target.closest?.('.room[data-id]')
  if (focused && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); select(focused.dataset.id, true, false); return }
  // j and k go on from the card that has the focus, else from the chosen one.
  const i = ui.order.indexOf(focused ? focused.dataset.id : ui.selected)
  if (e.key === 'j' || e.key === 'ArrowDown') { e.preventDefault(); select(ui.order[Math.min(ui.order.length - 1, i + 1)] ?? ui.order[0], !!ui.selected) }
  else if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); select(ui.order[Math.max(0, i - 1)] ?? ui.order[0], !!ui.selected) }
  else if (e.key === 'n') {
    const needs = ui.order.filter((id) => needsYou(byId(id)))
    if (needs.length) select(needs[(needs.indexOf(ui.selected) + 1) % needs.length], true)
    else toast('Nothing waits for you')
  }
  // Enter on a button, a link or a menu keeps its own meaning (Enter on Done marks it done).
  else if (e.key === 'Enter' && ui.selected && !e.target.closest('button, a, summary, select')) select(ui.selected, true)
  else if (e.key === 'o' && ui.selected) { const s = byId(ui.selected); if (needsYou(s) || openItems(s).length) openNeeds(ui.selected); else toast('This session does not wait for you') }
  else if (answerKeys(e, byId(ui.selected))) return
  else if (e.key === 'd') { e.preventDefault(); openDecisions() }
  else if (e.key === 'l') { e.preventDefault(); openLibrary() }
  else if (e.key === 's') { e.preventDefault(); openSummon() }
  else if (e.key === 'p') { e.preventDefault(); location.href = '/prs' }
  else if (e.key === 'g' && ui.selected) focusTab(ui.selected)
  else if (e.key === 'w' && ui.selected) { e.preventDefault(); setWide(!ui.wide) }
  else if (e.key === 'm' && ui.selected) { e.preventDefault(); openMessage(byId(ui.selected)) }
  else if (e.key === '/') { e.preventDefault(); $('#search').focus() }
  else if (e.key === 'a') { e.preventDefault(); $('#ask-input').focus() }
  else if (e.key === '?') $('#help').showModal()
})
// The keys in the help come from the one list (board-keys.js).
$('#keys-help').innerHTML = keysHelp()

// A link from the Settings page or another page of the board: #summon opens the Summon dialog, and #summon=<class>
// the dialog at that class. The address loses the part, so a reload does not open it again. An old #library link
// goes to the Library's own page.
function openFromHash() {
  const h = location.hash.slice(1)
  const m = h.match(/^summon(?:=([a-z][a-z0-9-]{0,30}))?$/)
  if (m) { history.replaceState(null, '', location.pathname); openSummon({ cls: m[1] || null }); return true }
  if (h === 'library') { location.replace('/library'); return true }
  // #move, from the Hub card of the Settings page: Move sessions to your hub.
  if (h === 'move') { history.replaceState(null, '', location.pathname); openMove(); return true }
  // #keys, from the Settings page's Board tab: the help with every key.
  if (h === 'keys') { history.replaceState(null, '', location.pathname); if (!$('#help').open) $('#help').showModal(); return true }
  return false
}
// The board opens at one session with #s=<id> (link.js): the menu bar app opens that address from a notification,
// and so does a click on one of this browser's notices (notices.js).
const fromHash = () => { const h = readHash(location.hash); if (h.tab) ui.tab = h.tab; if (h.message) ui.nudgeOpen = h.id; return h.id }
/**
 * Shows the session that the address names: chooses it, opens its details and scrolls to its room. A dialog
 * that covers the tower closes first, unless the person is typing in it.
 */
function openLinked(id) {
  const typed = typedForm()
  for (const d of document.querySelectorAll('dialog[open]')) if (!typed || !d.contains(typed)) d.close()
  markViews()
  select(id, true)
  if (!byId(id)) toast('That session is not on the board now')
}
const linked = fromHash()
ui.selected = linked
window.addEventListener('hashchange', () => { if (openFromHash()) return; const id = fromHash(); if (id) openLinked(id) })
let firstDraw = true
const _refresh = refresh
// The logo before the product's name, in the board's colours.
const brandMark = $('.brand .mark')
if (brandMark) paintBoardMark(brandMark)
async function boot() {
  loadPickers()
  await _refresh()
  // On a wide screen the details show the first session that needs you, but the page stays at its top,
  // where the decision board is: opening the board never scrolls it.
  if (firstDraw && !ui.selected && window.innerWidth >= 1280) {
    const first = ui.order.find((id) => needsYou(byId(id))) || ui.order[0]
    if (first) select(first, true, false)
  }
  // A tab that opens at one session (#s=<id>) shows that session, and scrolls to it.
  if (firstDraw && linked && ui.selected === linked) openLinked(linked)
  else if (ui.selected) loadDetail()
  firstDraw = false
  openFromHash()
}
boot()
setInterval(refresh, 3000)
