// The Settings page of the board (/settings): the Team dashboard on code.widal.com, the hub, Linear for Summon
// on the hub, the keys of the agents (Claude Code, Codex, Antigravity CLI), the default agents (the Summon
// classes), notifications, the pull requests, the board's own settings (the look, summaries, motion) and the
// Library, in six tabs: Connections, Agents, Notifications, Pull requests, Board and Library. Each tab has its own
// address (/settings#agents), and so has each part (/settings#linear opens the tab that holds it). Its top bar is
// the one every page of the board has.
// It reads everything from the board's server in one call (GET /api/settings) and changes one thing at a time.
// A key or a token the person pastes goes to the board's server once and is never shown again: the server
// answers with who is connected, never with the secret. Every question before a change is asked in the page
// (confirm.js), never in a window of the browser. Everything the server or a class file wrote is shown as text.
import { esc } from './dom.js'
import { askToConfirm } from './confirm.js'
import { paintBoardMark } from './logo.js'
import { browserNoticesOn, setBrowserNotices, testNotice } from './notices.js'
import { markPrCount } from './dom.js'
import { classIcon, lineIcon, icon } from './icons.js'
import { LOOK_NAMES, chooseLook, cleanMotion, isDrawn, lookOptions, motionOptions, watchLook } from './look.js'
import { ANSWER_KEYS, keysList } from './board-keys.js'

const $ = (s) => document.querySelector(s)
const S = { data: null, classes: null, agents: null, connect: null, test: null, hubUrl: '', busy: new Set() }
const BOARD = 'code.widal.com'
const LINK_COMMAND = 'aretuza board login https://code.widal.com'
function localGet(k) { try { return localStorage.getItem(k) } catch { return null } }
function localSet(k, v) { try { localStorage.setItem(k, v) } catch {} }

async function getJson(path) {
  const r = await fetch(path)
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'The board did not answer.')
  return j
}
async function post(path, data = {}) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
  const j = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(j.error || 'The board did not answer.')
  return j
}
function toast(text, bad = false) {
  const t = $('#toast')
  t.textContent = text
  t.className = `toast${bad ? ' bad' : ''}`
  t.hidden = false
  clearTimeout(toast.t)
  toast.t = setTimeout(() => (t.hidden = true), 4200)
}
// In the Drawn tower each part's heading has its icon.
const HEAD_ICON = { team: 'team', hub: 'hub', linear: 'linear', keys: 'key', agents: 'helper', notifications: 'notification', prs: 'pr', board: 'board', library: 'library' }
const head = (id, title, sub) => `<header class="set-head"><h2 id="${id}-title">${lineIcon(HEAD_ICON[id], { hidden: true })}${esc(title)}</h2>${sub ? `<p class="set-sub">${esc(sub)}</p>` : ''}</header>`
const onOff = (id, on, label) => `<button type="button" class="set-switch" id="${id}" role="switch" aria-checked="${on}" aria-label="${esc(label)}"><span>${on ? 'On' : 'Off'}</span></button>`
const busy = (k) => S.busy.has(k)
const whereOf = (team) => (team ? `team ${team}` : 'Just me')

// ---- Team dashboard (code.widal.com): the same link as the Library's Connect button, run by the board's server.
function teamCard() {
  const a = S.data?.team?.account || {}
  const c = S.connect || S.data?.team?.connect || { state: 'idle' }
  const host = c.board || a.board || BOARD
  let body
  if (c.state === 'starting' || (c.state === 'waiting' && !c.code)) body = `<p class="set-text" aria-live="polite">Asking ${esc(host)} for a code…</p>`
  else if (c.state === 'waiting') {
    body = `<p class="set-text">Your code is <b class="set-code" tabindex="-1">${esc(c.code)}</b></p>
      <p class="set-note">A page on ${esc(host)} opened in your browser. Check that it shows this code, sign in with GitHub (that makes your free account the first time), pick "Just me" or your team, and approve.</p>
      <p class="set-acts">${/^https:\/\/|^http:\/\/(127\.0\.0\.1|localhost)/.test(c.page || '') ? `<a class="button-link" href="${esc(c.page)}" target="_blank" rel="noopener noreferrer">Open the page again</a>` : ''}<button type="button" data-do="team-cancel">Cancel</button><span class="set-note" aria-live="polite">Waiting for you to approve. The code ends after 15 minutes.</span></p>`
  } else if (a.connected || a.linked) {
    const who = a.name || c.name
    const team = a.team ?? c.team
    body = `<p class="set-text"><i class="set-dot on" aria-hidden="true"></i>Connected${who ? ` as <b>${esc(who)}</b>` : ''}, ${esc(whereOf(team))}.</p>
      <p class="set-note">${team ? `This computer sends its usage numbers to the team's dashboard, and your Library progress to your account.` : 'Your Library progress goes to your account, so it follows you to every computer you connect.'}${a.refused ? ` ${esc(host)} no longer takes this computer's link: connect again.` : ''}</p>
      <p class="set-acts">${a.refused ? `<button type="button" class="primary" data-do="team-connect">Connect again</button>` : ''}<button type="button" data-do="team-disconnect">Disconnect</button></p>`
  } else {
    const note = c.state === 'denied' ? `The link was denied on ${host}. Nothing was saved.` : c.state === 'expired' ? 'The code ended before it was approved. Nothing was saved.' : c.state === 'failed' ? `Could not connect: ${c.error || 'no answer'}` : ''
    body = `${note ? `<p class="set-error" role="status">${esc(note)}</p>` : ''}
      <p class="set-text"><i class="set-dot" aria-hidden="true"></i>Not connected.</p>
      <p class="set-note">The Team dashboard shows your team what its agents spend and where the tokens go. With "Just me" it is a free account that keeps your Library progress and opens every lesson.</p>
      <p class="set-acts"><button type="button" class="primary" data-do="team-connect">${note ? 'Connect again' : `Connect to ${esc(host)}`}</button><span class="set-note">No account yet? The page that opens makes a free one with GitHub.</span></p>
      <p class="set-note">Or in a terminal: <code>${esc(LINK_COMMAND)}</code></p>`
  }
  return `${head('team', 'Team dashboard', host)}${body}`
}

// ---- Hub: the person's sessions on a Widal.Factory hub, read with their personal token.
function hubCard() {
  const h = S.data?.hub || {}
  const contact = S.data?.contact || 'https://www.widal.com/contact'
  if (h.connected) {
    const n = h.sessions
    return `${head('hub', 'Hub', 'Your agents on a Widal.Factory hub')}
      <p class="set-text"><i class="set-dot on" aria-hidden="true"></i>Connected to <b>${esc(h.url)}</b>.</p>
      <p class="set-note">${n == null ? 'Reading your sessions there…' : `${n} ${n === 1 ? 'session' : 'sessions'} of yours on the hub now. The tower shows them in their own robe colour, with Open on the hub.`}</p>
      ${h.error ? `<p class="set-error" role="status">${esc(h.error)}</p>` : ''}
      <p class="set-note">The token is kept in ${esc(h.place || 'your keychain')}. To make it useless, revoke it on the hub's Set up page.</p>
      <p class="set-acts"><a class="button-link" href="${esc(h.url)}" target="_blank" rel="noopener noreferrer">Open the hub</a><button type="button" data-do="hub-disconnect">Disconnect</button></p>
      <p class="set-text"><b>Move sessions to your hub.</b> The work of a session on this Mac goes on as a session of your coder on the hub: its branch on GitHub, and a hand-off ticket in Linear. Its conversation stays here. It needs Linear, below.</p>
      <p class="set-acts"><a class="button-link" href="/#move">Move sessions to your hub</a></p>`
  }
  return `${head('hub', 'Hub', 'Your agents on a Widal.Factory hub')}
    <p class="set-text"><i class="set-dot" aria-hidden="true"></i>Not connected.</p>
    <form class="set-form" data-form="hub" autocomplete="off">
      <label for="hub-url">Your hub's address</label>
      <input id="hub-url" name="url" type="url" inputmode="url" placeholder="https://factory.example.com" value="${esc(S.hubUrl || '')}" required spellcheck="false">
      <label for="hub-token">Your personal token</label>
      <input id="hub-token" name="token" type="password" placeholder="whub_…" required spellcheck="false" autocomplete="new-password">
      <p class="set-note">Make it on the hub's Set up page, in the Aretuza.Code card. It goes to the board on this Mac only, which checks it with one read of your sessions, keeps it in ${esc(h.place || 'your login keychain')} and never shows it again.</p>
      <p class="set-acts"><button type="submit" class="primary" ${busy('hub') ? 'disabled' : ''}>${busy('hub') ? 'Checking…' : 'Connect the hub'}</button></p>
    </form>
    <div class="set-aside">
      <p class="set-text"><b>Not a client yet?</b> A hub runs your team's agents in your own cloud, on the tickets of your tracker, and this board shows them next to the sessions on your Mac.</p>
      <p class="set-acts"><a class="button-link primary-link" href="${esc(contact)}" target="_blank" rel="noopener noreferrer">Talk to us</a><span class="set-note">Opens www.widal.com/contact, where you can book a call.</span></p>
    </div>`
}

// ---- Linear: the person's own key, for Summon on the hub and Move to hub (a ticket assigned to them in Todo).
function linearCard() {
  const l = S.data?.linear || {}
  const sub = 'For Summon on the hub and Move to hub'
  if (l.connected) {
    const teams = l.teams || []
    const pick = teams.length > 1 ? `<form class="set-inline" data-form="linear-team"><label for="linear-team">Tickets go to the team</label>
        <select id="linear-team" name="id">${l.team ? '' : '<option value="">Pick a team</option>'}${teams.map((t) => `<option value="${esc(t.id)}" ${l.team?.id === t.id ? 'selected' : ''}>${esc(t.name)} (${esc(t.key)})</option>`).join('')}</select>
        <button type="submit">Save</button></form>` : l.team ? `<p class="set-note">Tickets go to the team ${esc(l.team.name)} (${esc(l.team.key)}).</p>` : '<p class="set-error">The key sees no team in Linear.</p>'
    return `${head('linear', 'Linear', sub)}
      <p class="set-text"><i class="set-dot on" aria-hidden="true"></i>Connected as <b>${esc(l.name || 'you')}</b>${l.email ? ` (${esc(l.email)})` : ''}.</p>
      ${pick}
      <p class="set-note">Summon on the hub makes a ticket in that team, assigned to you in Todo, with the class's instructions in it, and Move to hub makes one that hands over a session's work. Your hub's automatic pickup starts your coder on it within a few minutes. Your hub sends each team's tickets to the repository it set up for that team, so the Summon card lets you pick another team for a repository, and remembers it. The key is kept in ${esc(l.place || 'your login keychain')}.</p>
      <p class="set-acts"><button type="button" data-do="linear-check" ${busy('linear-check') ? 'disabled' : ''}>Check again</button><button type="button" data-do="linear-disconnect">Disconnect</button></p>`
  }
  return `${head('linear', 'Linear', sub)}
    <p class="set-text"><i class="set-dot" aria-hidden="true"></i>Not connected.</p>
    <form class="set-form" data-form="linear" autocomplete="off">
      <label for="linear-key">Your personal API key</label>
      <input id="linear-key" name="key" type="password" placeholder="lin_api_…" required spellcheck="false" autocomplete="new-password">
      <p class="set-note">Make one in Linear: Settings, Security and access, Personal API keys. The board checks it with one read of who it belongs to and their teams, changes nothing, keeps it in ${esc(l.place || 'your login keychain')}, and never shows it again.</p>
      <p class="set-acts"><button type="submit" class="primary" ${busy('linear') ? 'disabled' : ''}>${busy('linear') ? 'Checking…' : 'Check and save'}</button></p>
    </form>`
}

// ---- Keys: keys per model provider for the agents the person starts, several each, one the default. A key goes to
// the board's server once and never comes back: the page sees each key's name, kind, last 4 characters, when it was
// saved and whether it is the default.
const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
function agentState(a) {
  if (!a) return 'Reading…'
  if (!a.installed) return `not on this computer (no ${a.program})`
  if (a.signedIn === true) return `installed, signed in with ${a.how}`
  if (a.signedIn === false) return `installed, not signed in`
  return `installed; ${a.how || 'the board cannot see its sign-in'}`
}
const kindOf = (k) => (k === 'setup-token' ? 'Subscription (setup-token)' : cap(k))
// How to get each kind of key, said once under the Add form.
const HOW_TO = {
  claude: 'For a Claude subscription: run claude setup-token in a terminal and sign in with that subscription\'s account. It prints a token that starts with sk-ant-oat; paste it here. Do this once per subscription, each under its own name. An Anthropic API key (sk-ant-api…) works too.',
  openai: 'Make one at platform.openai.com, API keys. With a key, Codex can use the models your ChatGPT sign-in refuses, such as GPT-6.2.',
  gemini: 'Make one in Google AI Studio, Get API key.',
}
function keyRow(x, k) {
  return `<li data-key-name="${esc(k.name)}">
      <p class="set-text"><i class="set-dot on" aria-hidden="true"></i><b>${esc(k.name)}</b>${k.default ? ' <span class="set-tag">Default</span>' : ''} <span class="set-note">${esc(kindOf(k.kind))}, ending in <b class="set-code">${esc(k.last4)}</b>, saved ${esc(day(k.savedAt))}. Sessions get it as ${esc(k.env)}.</span></p>
      <p class="set-acts">${k.default ? '' : `<button type="button" data-do="key-default" data-provider="${esc(x.provider)}" data-name="${esc(k.name)}">Make default</button>`}<button type="button" data-do="key-remove" data-provider="${esc(x.provider)}" data-name="${esc(k.name)}">Remove</button></p></li>`
}
function keysCard() {
  const k = S.data?.keys
  if (!k) return `${head('keys', 'Keys', 'For the agents you start')}<p class="set-wait">Reading…</p>`
  const rows = k.keys.map((x) => {
    const a = (S.agents || []).find((y) => y.id === x.agent)
    const list = x.keys || []
    const b = `key-${x.provider}`
    return `<li class="set-key" data-key-provider="${esc(x.provider)}">
      <p class="set-text"><b>${esc(x.name)}</b> <span class="set-note">for ${esc(x.agentName)}: ${esc(agentState(a))}</span></p>
      ${list.length ? `<ul class="set-last">${list.map((y) => keyRow(x, y)).join('')}</ul>` : `<p class="set-note">No key saved: ${esc(x.agentName)} signs in its own way.</p>`}
      <form class="set-form set-inline" data-form="key" data-provider="${esc(x.provider)}" autocomplete="off">
        <label for="key-name-${esc(x.provider)}">${list.length ? 'Add another key: its name' : 'Its name'}</label>
        <input id="key-name-${esc(x.provider)}" name="name" type="text" required spellcheck="false" maxlength="32" pattern="[A-Za-z0-9][A-Za-z0-9_.\-]{0,31}" placeholder="such as work or team-2" value="${list.length ? '' : 'Default'}">
        <label for="key-${esc(x.provider)}">Paste ${esc(x.what)}</label>
        <input id="key-${esc(x.provider)}" name="key" type="password" required spellcheck="false" autocomplete="new-password">
        <button type="submit" ${busy(b) ? 'disabled' : ''}>${busy(b) ? 'Saving…' : 'Save'}</button>
      </form>
      <p class="set-note">${esc(HOW_TO[x.provider] || '')} The key is never shown again. A key saved under a name that is there already takes its place.</p></li>`
  }).join('')
  return `${head('keys', 'Keys', 'For the agents you start: Claude Code, Codex and Antigravity CLI')}
    <ul class="set-keys">${rows}</ul>
    <p class="set-note">A key goes to the board on this Mac once, is kept in ${esc(k.place)}, and is never shown again. Sessions you start with that agent (Summon, Split off, Resume, aretuza start) get the default key in their environment only, and it is on no command line; Summon lets you pick another key, and Split off and Resume keep the key the session ran on. In a terminal: aretuza keys.</p>`
}
async function loadAgents(fresh = false) {
  try { S.agents = (await getJson(`/api/agents${fresh ? '?fresh=1' : ''}`)).agents } catch { S.agents = [] }
  render(['keys'])
}

// ---- Default agents: the Summon classes, with their art, what each does and may change. Each class names a tier
// (strongest, everyday or fast) per agent; Models says whether a tier always means the newest model (the default)
// or stays pinned, and what each tier means now.
const cap = (t) => String(t || '').charAt(0).toUpperCase() + String(t || '').slice(1)
const TIER_WORDS = { strongest: 'Strongest', everyday: 'Everyday', fast: 'Fast' }
const CLAUDE_TIER = { strongest: 'Opus', everyday: 'Sonnet', fast: 'Haiku' }
const tierOf = (m, claude = false) => (TIER_WORDS[m] ? `${TIER_WORDS[m]}${claude ? ` (${CLAUDE_TIER[m]})` : ''}` : cap(m))
let models = null
async function loadModels(fresh = false) {
  try { models = await getJson(`/api/models${fresh ? '?fresh=1' : ''}`) } catch { models = { error: true, lanes: [], newer: [] } }
  render(['agents'])
}
function modelsPart() {
  if (!models) return '<p class="set-wait">Reading the models…</p>'
  const lanes = (models.lanes || []).filter((l) => !l.error)
  const line = (l) => {
    const who = `${l.agentName}${l.account && l.account !== 'own' && l.agent === 'codex' ? ` with your OpenAI key "${l.account}"` : ''}`
    const parts = (l.tiers || []).map((t) => `${TIER_WORDS[t.tier]}: <b>${esc(t.name)}</b>`)
    const notes = [...new Set((l.tiers || []).map((t) => t.note).filter(Boolean))]
    return `<li><b>${esc(who)}</b><br>${parts.join(' · ')}<span class="set-note">${esc(models.mode === 'pinned' ? 'Pinned.' : `${cap(l.words)}.`)}${notes.length ? ` ${esc(notes.join('; '))}.` : ''}</span></li>`
  }
  return `<div class="set-row"><label for="models-mode"><b>Models</b><span class="set-note">Always the newest: each tier starts on the newest model the agent can use with how it signs in. Pinned: each tier keeps the model it meant at its first start after you pin.</span></label>
      <select id="models-mode"><option value="newest" ${models.mode !== 'pinned' ? 'selected' : ''}>Always the newest (default)</option><option value="pinned" ${models.mode === 'pinned' ? 'selected' : ''}>Pinned</option></select></div>
    <ul class="set-last">${lanes.map(line).join('')}</ul>
    ${(models.newer || []).length ? `<p class="set-note" role="status">${esc(models.newer[0])}${models.newer.length > 1 ? ` (and ${models.newer.length - 1} more)` : ''}</p>` : ''}`
}
function agentsCard() {
  const list = S.classes
  const body = !list ? '<p class="set-wait">Reading the classes…</p>' : `<ul class="set-agents">${list.map((c) => `<li class="set-agent">
      <canvas data-class-art="${esc(c.id)}" width="40" height="46" aria-hidden="true"></canvas>
      <div class="set-agent-text">
        <b>${esc(c.name)}${c.source === 'person' ? ' <span class="set-tag">Your own</span>' : ''}</b>
        <span>${esc(c.purpose)}</span>
        <span class="set-agent-meta">${esc(tierOf(c.model, true))}${c.effort ? `, ${esc(c.effort)} effort` : ''}${['codex', 'gemini'].filter((a) => c.agents?.[a]?.ok).map((a) => `; on ${a === 'codex' ? 'Codex' : 'Antigravity CLI'} ${esc(tierOf(c.agents[a].model).toLowerCase())}`).join('')} · May change: ${esc(c.short)}</span>
      </div>
      <a class="button-link" href="/#summon=${encodeURIComponent(c.id)}">Summon</a>
    </li>`).join('')}</ul>`
  return `${head('agents', 'Default agents', 'Summon a session with a fixed role, on this Mac or on your hub')}
    ${modelsPart()}
    ${body}
    <p class="set-note">Summon opens the board with the class picked: you say what it works on, then check what it may do before anything starts. Your own class files in ~/.aretuza/classes change these or add more, with a tier or a fixed model.</p>`
}
let painter = null
import('./tower.js').then((m) => { painter = m.paintClassCard || null; paintArt() }).catch(() => {})
function paintArt() {
  // The Drawn tower shows each class's line icon in place of its picture.
  if (isDrawn()) {
    for (const cv of document.querySelectorAll('canvas[data-class-art]')) if (!cv.previousElementSibling?.matches('svg.icon')) cv.insertAdjacentHTML('beforebegin', icon(classIcon(cv.dataset.classArt), { size: 28, hidden: true, cls: 'set-agent-icon' }))
    return
  }
  if (!painter || !S.classes) return
  for (const cv of document.querySelectorAll('canvas[data-class-art]')) {
    const c = S.classes.find((x) => x.id === cv.dataset.classArt)
    if (c?.look) try { painter(cv, c.look) } catch {}
  }
}

// ---- Notifications. The board's server sends none. The native ones, also while the board is closed, come from
// the Aretuza.Code menu bar app (macos/), which keeps its own settings (the macOS defaults of com.aretuza.code) and
// its own Notifications menu, so this page only says how to start it. The browser's own notices come from the
// board's pages while one is open (notices.js), and are switched and tested here.
function testResult() {
  const t = S.test
  if (!t) return ''
  const ask = `<span class="set-ask">Did it arrive? <button type="button" data-test-yes="browser">Yes</button><button type="button" data-test-no="browser">No</button></span>`
  const st = t.browser == null ? { text: 'Asking the browser…' } : t.browser === 'shown' || t.browser === 'sent' ? { text: t.browser === 'shown' ? 'Shown by the browser.' : 'Sent to the browser.', ask: true, help: 'Your Mac may hold back notices from this browser: open System Settings, Notifications, pick your browser, and turn on Allow notifications. Focus or Do Not Disturb hold them back too.' } : t.browser === 'blocked' ? { text: 'Blocked by the browser.', help: 'Click the icon left of the address (127.0.0.1), open the site settings, set Notifications to Allow, and reload this page.' } : { text: 'This browser shows no notifications.', help: '' }
  const tail = st.ask ? (t.answer === 'yes' ? ' <span class="set-ok">It arrived.</span>' : t.answer === 'no' ? ` <span class="set-help">${st.help}</span>` : ask) : st.help ? ` <span class="set-help">${st.help}</span>` : ''
  return `<ul class="set-test"><li><b>In this browser:</b> ${st.text}${tail}</li></ul>`
}
function notifyCard() {
  const n = S.data?.notify || {}
  const mac = S.data?.platform === 'darwin'
  return `${head('notifications', 'Notifications', 'When a session needs you')}
    <h3 class="set-h3">On this Mac: the menu bar app</h3>
    <p class="set-text">The Aretuza.Code menu bar app sends the notifications, also while this board is closed. They show as Aretuza.Code, and a click opens the board at that session. It notifies when a session asks you something, finishes a turn or has a new decision for you, when the cache of a session that waits for you ends within 5 minutes, and when a Widal.Factory session asks you something.</p>
    ${mac ? '' : '<p class="set-error">The menu bar app needs a Mac with macOS 14 or newer.</p>'}
    <p class="set-note">To start it, run <code>scripts/build-macos-app.sh</code> in a checkout of the Aretuza.Code repository, then <code>open dist/Aretuza.Code.app</code>. It needs macOS 14 or newer, and the first time macOS asks whether Aretuza.Code may show notifications.</p>
    <p class="set-note">Which notifications come is set in the app, not on this page: the Notifications menu of its menu bar icon turns all of them, or each kind, on and off. The app keeps these settings itself.</p>
    ${n.nudge ? '<p class="set-note"><code>aretuza nudge</code> is on too. It warns before a cache ends with a notice of its own, which macOS shows as Script Editor. <code>aretuza nudge off</code> leaves that warning to the menu bar app.</p>' : ''}
    <h3 class="set-h3">In this browser</h3>
    <div class="set-row"><span><b>Browser notices</b><span class="set-note">This browser's own notice when a session or a pull request starts to need you, only while a page of this board is open in a tab. A click opens the board at that session. With the menu bar app running, leave this off, or each notice comes twice.</span></span>${onOff('notify-browser', browserNoticesOn(), 'Browser notices')}</div>
    <p class="set-acts"><button type="button" data-do="notify-test" ${S.test && S.test.browser == null ? 'disabled' : ''}>Send a test notification</button><span class="set-note">It tests this browser's notices only.</span></p>
    ${testResult()}`
}

// ---- Pull requests: the board's own tells and Stale, kept by the board's server under "prs" in ui.json.
const STALE_CHOICES = [3, 7, 14, 21, 30, 60]
function prsCard() {
  const p = S.data?.prs || {}
  const set = p.settings || {}
  const a = set.autoTell || {}
  const days = set.staleDays || 14
  const choices = STALE_CHOICES.includes(days) ? STALE_CHOICES : [...STALE_CHOICES, days].sort((x, y) => x - y)
  return `${head('prs', 'Pull requests', 'Read from GitHub with your own gh sign-in')}
    ${p.on === false ? '<p class="set-error">Pull requests are off for this run of the board (ARETUZA_UI_PRS=0, or ARETUZA_UI_CI=0).</p>' : ''}
    <p class="set-text"><b>Tell sessions on their own.</b> Off until you turn it on. When a pull request of a session on this Mac gets a failing check, or new review comments, and that session waits for you with its agent in front in its tab, the board types the same message as Tell the session into it. Once for each failing check run and each comment, never while the session works, and never a merge. Each one is written in the decision log. What is there when you turn it on counts as seen. While one is on, the board reads GitHub every minute, also with its page closed.</p>
    <div class="set-row"><span><b>When a check fails</b><span class="set-note">on a session's own pull request, tell the session.</span></span>${onOff('pr-checks', !!a.checks, 'Tell the session when a check fails on its pull request')}</div>
    <div class="set-row"><span><b>When new review comments come</b><span class="set-note">on a session's own pull request, tell the session.</span></span>${onOff('pr-review', !!a.review, 'Tell the session about new review comments on its pull request')}</div>
    <div class="set-row"><label for="pr-stale"><b>Stale after</b><span class="set-note">A pull request of yours with no activity for this long gets the job Stale.</span></label>
      <select id="pr-stale">${choices.map((d) => `<option value="${d}" ${d === days ? 'selected' : ''}>${d} days</option>`).join('')}</select></div>
    <p class="set-acts"><a class="button-link" href="/prs">Open the pull requests</a>${p.needs ? `<span class="set-note">${esc(p.needs)} ${p.needs === 1 ? 'needs' : 'need'} you now.</span>` : ''}</p>`
}
async function savePrs(change) {
  try {
    const r = await post('/api/prs/settings', change)
    S.data.prs = { ...S.data.prs, settings: r.settings }
    toast(change.staleDays ? `Stale after ${r.settings.staleDays} days with no activity` : Object.values(change.autoTell || {})[0] ? 'On. The board tells the session once for each new one, only while it waits for you.' : 'Off')
  } catch (e) { toast(e.message, true) }
  render(force(['prs']))
}

// ---- The board: the look, summaries, motion, and the keys that answer decisions (board-keys.js).
function boardCard() {
  const sm = S.data?.summaries || {}
  const motion = cleanMotion(localGet('motion'))
  return `${head('board', 'The board', '')}
    <div class="set-row"><label for="set-look"><b>Look</b><span class="set-note">The Quiet pixel tower, the default, shows each session as a window in a tower of pixel art, with its mage inside. The Drawn tower shows each session as a card in a tower drawn with one thin line, with small line icons. Both have the same features. Kept on this computer, for every browser.</span></label>
      <select id="set-look">${lookOptions()}</select></div>
    <div class="set-row"><span><b>Summaries</b><span class="set-note">Three lines per session from Claude Haiku, through your own Claude Code, about a tenth of a cent each, at most ${esc(sm.perHour ?? 60)} an hour.${sm.costToday ? ` $${esc(sm.costToday.toFixed(2))} today.` : ''}</span></span>${onOff('summaries-on', !!sm.on, 'Summaries')}</div>
    <div class="set-row"><label for="set-motion"><b>Motion</b><span class="set-note">With working sessions, a session that works moves a little: in the Quiet pixel tower its mage writes, in the Drawn tower a small dot on its card glows. With new needs, a card that starts to need you fades once. Only new needs keeps that fade alone. Your system's reduced motion setting stops all of it.</span></label>
      <select id="set-motion">${motionOptions(motion)}</select></div>
    <div class="set-row set-keys-row"><span><b>Keys</b><span class="set-note">Answer decisions from the keyboard on the tower, on the selected session. A key only opens a form or goes to a button: nothing is logged or typed by a key alone, and the board shows you the exact text before it types into a tab.</span>${keysList(ANSWER_KEYS)}</span><a class="button-link" href="/#keys">All keys</a></div>`
}

// ---- Library
function libraryCard() {
  let n = 0
  try { n = JSON.parse(localGet('library-learned') || '[]').length } catch {}
  const a = S.data?.team?.account || {}
  return `${head('library', 'Library', 'Learn to build software with coding agents')}
    <p class="set-text">${n ? `${n} ${n === 1 ? 'lesson' : 'lessons'} learned in this browser.` : 'No lesson learned in this browser yet.'} ${a.connected ? 'Your progress also goes to your account on the Team dashboard.' : 'The basics are open to everyone; practice and advanced lessons open with a free account (Team dashboard, above).'}</p>
    <p class="set-acts"><a class="button-link" href="/library">Open the Library</a></p>`
}

function render(parts = ['team', 'hub', 'linear', 'keys', 'agents', 'notifications', 'prs', 'board', 'library']) {
  const html = { team: teamCard, hub: hubCard, linear: linearCard, keys: keysCard, agents: agentsCard, notifications: notifyCard, prs: prsCard, board: boardCard, library: libraryCard }
  for (const p of parts) {
    const el = document.getElementById(p)
    // A field that is being typed in keeps what is typed: that part is written again only after its own action.
    if (!el || (el.contains(document.activeElement) && document.activeElement.matches('input:not([type="checkbox"]), select') && !parts.forced)) continue
    el.innerHTML = html[p]()
  }
  if (parts.includes('agents')) paintArt()
}
const force = (parts) => Object.assign(parts, { forced: true })

async function load() {
  try {
    S.data = await getJson('/api/settings')
    if (!S.connect || !['starting', 'waiting'].includes(S.connect.state)) S.connect = S.data.team?.connect || null
  } catch (e) { toast(`The settings were not read: ${e.message}`, true) }
  markPrCount(S.data?.prs?.needs)
  render()
  if (S.connect && ['starting', 'waiting'].includes(S.connect.state)) pollConnect()
}
async function loadClasses() {
  try { S.classes = (await getJson('/api/classes')).classes } catch { S.classes = [] }
  render(['agents'])
}

// ---- actions
let connectTimer = null
function pollConnect() {
  clearTimeout(connectTimer)
  connectTimer = setTimeout(async () => {
    try {
      const was = S.connect?.state
      S.connect = await getJson('/api/connect')
      if (S.connect.state === 'connected' && was !== 'connected') { toast(`Connected to ${S.connect.board || BOARD}`); await load(); return }
    } catch {}
    render(['team'])
    if (['starting', 'waiting'].includes(S.connect?.state)) pollConnect()
  }, 2000)
}
async function act(what, el) {
  try {
    if (what === 'team-connect') {
      S.connect = { state: 'starting' }; render(['team'])
      S.connect = await post('/api/connect')
      render(['team'])
      document.querySelector('#team .set-code')?.focus({ preventScroll: true })
      if (['starting', 'waiting'].includes(S.connect.state)) pollConnect()
    } else if (what === 'team-cancel') {
      S.connect = await post('/api/connect/cancel'); clearTimeout(connectTimer); render(['team'])
    } else if (what === 'team-disconnect') {
      const a = S.data?.team?.account || {}
      const ok = await askToConfirm({ title: `Disconnect this computer from ${a.board || BOARD}?`, lead: `Your lessons stay learned, here and on your account, and Practice and Advanced lock again until you connect.${a.team ? ` It also stops sending usage numbers to the team ${a.team}.` : ''}`, yes: 'Disconnect', no: 'Keep it connected', danger: true })
      if (!ok) return
      const j = await post('/api/disconnect')
      toast(j.said || 'Disconnected')
      S.connect = null
      await load()
    } else if (what === 'hub-disconnect') {
      const h = S.data?.hub || {}
      const ok = await askToConfirm({ title: `Disconnect from ${h.url}?`, lead: 'The board forgets the token on this computer and stops showing your hub sessions. The token stays valid until you revoke it on the hub\'s Set up page.', yes: 'Disconnect', no: 'Keep it connected', danger: true })
      if (!ok) return
      await post('/api/hub/disconnect')
      toast('Disconnected from the hub')
      await load()
    } else if (what === 'linear-check') {
      S.busy.add('linear-check'); render(force(['linear']))
      try { S.data.linear = await post('/api/linear/check'); toast('Linear answered: the key works') } finally { S.busy.delete('linear-check') }
      render(force(['linear']))
    } else if (what === 'linear-disconnect') {
      const ok = await askToConfirm({ title: 'Disconnect Linear?', lead: 'The board forgets your Linear key on this computer, and Summon on the hub and Move to hub stop until you connect again. The key stays valid in Linear until you revoke it there.', yes: 'Disconnect', no: 'Keep it connected', danger: true })
      if (!ok) return
      S.data.linear = await post('/api/linear/disconnect')
      toast('Linear disconnected')
      render(force(['linear']))
    } else if (what === 'key-remove') {
      const x = (S.data?.keys?.keys || []).find((k) => k.provider === el.dataset.provider)
      const one = x?.keys?.find((k) => k.name === el.dataset.name)
      if (!x || !one) return
      const next = x.keys.filter((k) => k.name !== one.name)
      const after = !next.length ? `Sessions you start with ${x.agentName} after this sign in its own way.` : one.default ? `The key "${[...next].sort((a, b) => a.savedAt - b.savedAt)[0].name}" becomes the default.` : 'The default stays as it is.'
      const ok = await askToConfirm({ title: `Remove the ${x.name} key "${one.name}"?`, lead: `The board deletes it from ${S.data.keys.place}. ${after} The key stays valid with ${x.name} until you revoke it there.`, yes: 'Remove the key', no: 'Keep it', danger: true })
      if (!ok) return
      S.data.keys = await post('/api/keys/remove', { provider: x.provider, name: one.name })
      toast(`Removed the ${x.name} key "${one.name}"`)
      render(force(['keys']))
      loadAgents(true)
      loadModels()
    } else if (what === 'key-default') {
      S.data.keys = await post('/api/keys/default', { provider: el.dataset.provider, name: el.dataset.name })
      toast(`"${el.dataset.name}" is the default key now`)
      render(force(['keys']))
      loadAgents(true)
      loadModels()
    } else if (what === 'notify-test') {
      S.test = { browser: null, answer: null }
      render(force(['notifications']))
      S.test.browser = await testNotice()
      render(force(['notifications']))
    }
  } catch (e) {
    toast(e.message, true)
    render(force(['team', 'hub', 'linear']))
  }
}
document.addEventListener('click', (e) => {
  const d = e.target.closest('[data-do]')
  if (d) { act(d.dataset.do, d); return }
  const yes = e.target.closest('[data-test-yes]'), no = e.target.closest('[data-test-no]')
  if (yes || no) { S.test.answer = yes ? 'yes' : 'no'; render(force(['notifications'])); return }
  const sw = e.target.closest('.set-switch')
  if (!sw) return
  const on = sw.getAttribute('aria-checked') !== 'true'
  if (sw.id === 'notify-browser') {
    setBrowserNotices(on).then((r) => {
      if (r.error) toast(r.error, true)
      else toast(r.on ? 'Browser notices on, in every tab of the board in this browser' : 'Browser notices off')
      render(force(['notifications']))
    })
  } else if (sw.id === 'pr-checks') savePrs({ autoTell: { checks: on } })
  else if (sw.id === 'pr-review') savePrs({ autoTell: { review: on } })
  else if (sw.id === 'summaries-on') {
    post('/api/summaries', { on }).then((sm) => { S.data.summaries = sm; toast(on ? 'Summaries on' : 'Summaries off'); render(force(['board'])) }).catch((err) => toast(err.message, true))
  }
})
document.addEventListener('change', (e) => {
  if (e.target.id === 'pr-stale') { savePrs({ staleDays: Number(e.target.value) }); return }
  if (e.target.id === 'set-look') {
    chooseLook(e.target.value).then((look) => { toast(`Look: ${LOOK_NAMES[look] || look}. Every page of the board shows it now`); render(force(['team', 'hub', 'linear', 'keys', 'agents', 'notifications', 'prs', 'board', 'library'])) }).catch((err) => toast(err.message, true))
    return
  }
  if (e.target.id === 'set-motion') { localSet('motion', cleanMotion(e.target.value)); toast('Motion saved: the board follows it at once') }
  if (e.target.id === 'models-mode') {
    post('/api/models/mode', { mode: e.target.value }).then((m) => { models = m; toast(m.mode === 'pinned' ? 'Pinned: each tier keeps the model it means at its next start' : 'Always the newest: each tier follows new models again'); render(force(['agents'])) }).catch((err) => toast(err.message, true))
  }
})
document.addEventListener('submit', async (e) => {
  const f = e.target.closest('form[data-form]')
  if (!f) return
  e.preventDefault()
  const kind = f.dataset.form
  try {
    if (kind === 'hub') {
      S.busy.add('hub'); render(force(['hub']))
      const url = f.elements.url.value, token = f.elements.token.value
      S.hubUrl = url
      try { S.data.hub = await post('/api/hub/connect', { url, token }) } finally { S.busy.delete('hub') }
      toast(`Connected to ${S.data.hub.url}`)
      render(force(['hub']))
    } else if (kind === 'linear') {
      S.busy.add('linear'); render(force(['linear']))
      const key = f.elements.key.value
      try { S.data.linear = await post('/api/linear/connect', { key }) } finally { S.busy.delete('linear') }
      toast(`Linear: connected as ${S.data.linear.name || 'you'}`)
      render(force(['linear']))
    } else if (kind === 'key') {
      const provider = f.dataset.provider
      const key = f.elements.key.value, name = f.elements.name.value.trim()
      f.elements.key.value = ''
      S.busy.add(`key-${provider}`); render(force(['keys']))
      try { S.data.keys = await post('/api/keys/add', { provider, key, name }) } finally { S.busy.delete(`key-${provider}`) }
      const x = S.data.keys.keys.find((k) => k.provider === provider)
      const y = x?.keys?.find((k) => k.name === name)
      toast(`Saved the ${x?.name || provider} key "${name}", ending in ${y?.last4 || '…'}${y?.default ? ', the default' : ''}`)
      render(force(['keys']))
      loadAgents(true)
      loadModels()
    } else if (kind === 'linear-team') {
      if (!f.elements.id.value) return toast('Pick a team first.', true)
      S.data.linear = await post('/api/linear/team', { id: f.elements.id.value })
      toast(`Tickets go to ${S.data.linear.team?.name}`)
      render(force(['linear']))
    }
  } catch (err) {
    toast(err.message, true)
    // The form is written again without what was typed: a secret is never kept in the page.
    render(force([kind === 'hub' ? 'hub' : kind === 'key' ? 'keys' : 'linear']))
  }
})

// Browser notices changed in another tab of the board show here at once.
window.addEventListener('storage', (e) => { if (e.key === 'notify') render(force(['notifications'])) })

const mark = $('.bar .mark')
if (mark) paintBoardMark(mark)
load()
loadClasses()
loadAgents()
loadModels()
// ---- The tabs. Each has its own address, /settings#<tab>, and so has each part: /settings#linear (from the Summon
// card) opens the tab that holds it, at that part. A click on a tab is a new entry in the browser's history, so
// Back goes to the tab before. The arrow keys, Home and End move between the tabs.
const TABS = Object.freeze({ connections: ['team', 'hub', 'linear'], agents: ['keys', 'agents'], notifications: ['notifications'], prs: ['prs'], board: ['board'], library: ['library'] })
/** The tab an address names, by its own name or by a part it holds; the first tab for anything else. */
function tabOf(hash) {
  const h = String(hash || '').replace(/^#/, '')
  if (TABS[h]) return { tab: h, part: null }
  const tab = Object.keys(TABS).find((t) => TABS[t].includes(h))
  return tab ? { tab, part: h } : { tab: 'connections', part: null }
}
const tabs = () => [...document.querySelectorAll('.set-tabs [role="tab"]')]
function showTab(name, { focus = false } = {}) {
  for (const t of tabs()) {
    const on = t.id === `tab-${name}`
    t.setAttribute('aria-selected', String(on))
    t.tabIndex = on ? 0 : -1
    document.getElementById(t.getAttribute('aria-controls')).hidden = !on
    if (on && focus) t.focus()
  }
}
function followHash() {
  const { tab, part } = tabOf(location.hash)
  showTab(tab)
  // The browser's own jump to a part happens before the tab shows, so the page scrolls here instead.
  requestAnimationFrame(() => { if (part) document.getElementById(part)?.scrollIntoView({ block: 'start' }); else window.scrollTo(0, 0) })
}
document.querySelector('.set-tabs')?.addEventListener('click', (e) => {
  const t = e.target.closest('[role="tab"]')
  if (!t) return
  const name = t.id.slice(4)
  if (location.hash.slice(1) === name) return showTab(name)
  location.hash = name
})
document.querySelector('.set-tabs')?.addEventListener('keydown', (e) => {
  const list = tabs(), i = list.indexOf(document.activeElement)
  if (i < 0) return
  const to = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: list.length - 1 }[e.key]
  if (to == null) return
  e.preventDefault()
  const t = list[(to + list.length) % list.length]
  history.pushState(null, '', `#${t.id.slice(4)}`)
  showTab(t.id.slice(4), { focus: true })
})
window.addEventListener('hashchange', followHash)
followHash()
// A look chosen in another tab of the board shows here at once.
watchLook(() => render(force(['team', 'hub', 'linear', 'keys', 'agents', 'notifications', 'prs', 'board', 'library'])))
