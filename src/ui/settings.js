// The Settings page of the board (/settings): the Team dashboard on code.widal.com, the hub, Linear for Summon
// on the hub, the keys of the agents (Claude Code, Codex, Antigravity CLI), the default agents (the Summon
// classes), notifications, the board's own settings and the Library.
// It reads everything from the board's server in one call (GET /api/settings) and changes one thing at a time.
// A key or a token the person pastes goes to the board's server once and is never shown again: the server
// answers with who is connected, never with the secret. Every question before a change is asked in the page
// (confirm.js), never in a window of the browser. Everything the server or a class file wrote is shown as text.
import { esc } from './dom.js'
import { askToConfirm } from './confirm.js'
import { paintBoardMark } from './logo.js'
import { MOTIONS } from './tower.js'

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
const head = (id, title, sub) => `<header class="set-head"><h2 id="${id}-title">${esc(title)}</h2>${sub ? `<p class="set-sub">${esc(sub)}</p>` : ''}</header>`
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
      <p class="set-acts"><a class="button-link" href="${esc(h.url)}" target="_blank" rel="noopener noreferrer">Open the hub</a><button type="button" data-do="hub-disconnect">Disconnect</button></p>`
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

// ---- Linear: the person's own key, for Summon on the hub (a ticket assigned to them in Todo).
function linearCard() {
  const l = S.data?.linear || {}
  const sub = 'For Summon on the hub'
  if (l.connected) {
    const teams = l.teams || []
    const pick = teams.length > 1 ? `<form class="set-inline" data-form="linear-team"><label for="linear-team">Tickets go to the team</label>
        <select id="linear-team" name="id">${l.team ? '' : '<option value="">Pick a team</option>'}${teams.map((t) => `<option value="${esc(t.id)}" ${l.team?.id === t.id ? 'selected' : ''}>${esc(t.name)} (${esc(t.key)})</option>`).join('')}</select>
        <button type="submit">Save</button></form>` : l.team ? `<p class="set-note">Tickets go to the team ${esc(l.team.name)} (${esc(l.team.key)}).</p>` : '<p class="set-error">The key sees no team in Linear.</p>'
    return `${head('linear', 'Linear', sub)}
      <p class="set-text"><i class="set-dot on" aria-hidden="true"></i>Connected as <b>${esc(l.name || 'you')}</b>${l.email ? ` (${esc(l.email)})` : ''}.</p>
      ${pick}
      <p class="set-note">Summon on the hub makes a ticket in that team, assigned to you in Todo, with the class's instructions in it. Your hub's automatic pickup starts your coder on it within a few minutes. The key is kept in ${esc(l.place || 'your login keychain')}.</p>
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

// ---- Keys: a key per model provider for the agents the person starts. The key goes to the board's server once
// and never comes back: the page sees the provider, its kind, when it was saved and its last 4 characters.
const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
function agentState(a) {
  if (!a) return 'Reading…'
  if (!a.installed) return `not on this computer (no ${a.program})`
  if (a.signedIn === true) return `installed, signed in with ${a.how}`
  if (a.signedIn === false) return `installed, not signed in`
  return `installed; ${a.how || 'the board cannot see its sign-in'}`
}
function keysCard() {
  const k = S.data?.keys
  if (!k) return `${head('keys', 'Keys', 'For the agents you start')}<p class="set-wait">Reading…</p>`
  const rows = k.keys.map((x) => {
    const a = (S.agents || []).find((y) => y.id === x.agent)
    const what = `<p class="set-text"><b>${esc(x.name)}</b> <span class="set-note">for ${esc(x.agentName)}: ${esc(agentState(a))}</span></p>`
    if (x.saved) {
      return `<li class="set-key" data-key-provider="${esc(x.provider)}">${what}
        <p class="set-text"><i class="set-dot on" aria-hidden="true"></i>${esc(cap(x.kind))} ending in <b class="set-code">${esc(x.last4)}</b>, saved ${esc(day(x.savedAt))}. Sessions get it as ${esc(x.env)}.</p>
        <p class="set-acts"><button type="button" data-do="key-remove" data-provider="${esc(x.provider)}">Remove</button></p></li>`
    }
    return `<li class="set-key" data-key-provider="${esc(x.provider)}">${what}
      <form class="set-form set-inline" data-form="key" data-provider="${esc(x.provider)}" autocomplete="off">
        <label for="key-${esc(x.provider)}">Paste ${esc(x.what)}</label>
        <input id="key-${esc(x.provider)}" name="key" type="password" required spellcheck="false" autocomplete="new-password">
        <button type="submit" ${busy(`key-${x.provider}`) ? 'disabled' : ''}>${busy(`key-${x.provider}`) ? 'Saving…' : 'Save'}</button>
      </form>
      <p class="set-note">No key saved: ${esc(x.agentName)} signs in its own way.</p></li>`
  }).join('')
  return `${head('keys', 'Keys', 'For the agents you start: Claude Code, Codex and Antigravity CLI')}
    <ul class="set-keys">${rows}</ul>
    <p class="set-note">A key goes to the board on this Mac once, is kept in ${esc(k.place)}, and is never shown again. Sessions you start with that agent (Summon, Split off, Resume, aretuza start) get it in their environment only, and it is on no command line. In a terminal: aretuza keys.</p>`
}
async function loadAgents(fresh = false) {
  try { S.agents = (await getJson(`/api/agents${fresh ? '?fresh=1' : ''}`)).agents } catch { S.agents = [] }
  render(['keys'])
}

// ---- Default agents: the Summon classes, with their art, what each does and may change.
const cap = (t) => String(t || '').charAt(0).toUpperCase() + String(t || '').slice(1)
function agentsCard() {
  const list = S.classes
  const body = !list ? '<p class="set-wait">Reading the classes…</p>' : `<ul class="set-agents">${list.map((c) => `<li class="set-agent">
      <canvas data-class-art="${esc(c.id)}" width="40" height="46" aria-hidden="true"></canvas>
      <div class="set-agent-text">
        <b>${esc(c.name)}${c.source === 'person' ? ' <span class="set-tag">Your own</span>' : ''}</b>
        <span>${esc(c.purpose)}</span>
        <span class="set-agent-meta">${esc(cap(c.model))}${c.effort ? `, ${esc(c.effort)} effort` : ''}${['codex', 'gemini'].filter((a) => c.agents?.[a]?.ok).map((a) => `; on ${a === 'codex' ? 'Codex' : 'Antigravity CLI'} ${esc(c.agents[a].model)}`).join('')} · May change: ${esc(c.short)}</span>
      </div>
      <a class="button-link" href="/#summon=${encodeURIComponent(c.id)}">Summon</a>
    </li>`).join('')}</ul>`
  return `${head('agents', 'Default agents', 'Summon a session with a fixed role, on this Mac or on your hub')}
    ${body}
    <p class="set-note">Summon opens the board with the class picked: you say what it works on, then check what it may do before anything starts. Your own class files in ~/.aretuza/classes change these or add more.</p>`
}
let painter = null
import('./tower.js').then((m) => { painter = m.paintClassCard || null; paintArt() }).catch(() => {})
function paintArt() {
  if (!painter || !S.classes) return
  for (const cv of document.querySelectorAll('canvas[data-class-art]')) {
    const c = S.classes.find((x) => x.id === cv.dataset.classArt)
    if (c?.look) try { painter(cv, c.look) } catch {}
  }
}

// ---- Notifications: macOS notices from the board's server, and the browser's own as a second way.
const KIND_WORDS = [['needs', 'A session starts to need you'], ['cache', 'A waiting session\'s cache ends in 5 minutes'], ['hub', 'A hub session asks something']]
const browserOn = () => localGet('notify') === '1'
function testResult() {
  const t = S.test
  if (!t) return ''
  const row = (key, name, state) => {
    const answered = t.answers?.[key]
    const ask = `<span class="set-ask">Did it arrive? <button type="button" data-test-yes="${key}">Yes</button><button type="button" data-test-no="${key}">No</button></span>`
    return `<li><b>${esc(name)}</b> ${state.text}${state.ask ? (answered === 'yes' ? ' <span class="set-ok">It arrived.</span>' : answered === 'no' ? ` <span class="set-help">${state.help}</span>` : ask) : state.help ? ` <span class="set-help">${state.help}</span>` : ''}</li>`
  }
  const mac = t.mac == null ? { text: 'Sending…' } : t.mac.sent ? { text: 'Sent by the board.', ask: true, help: 'macOS holds back notices from Script Editor, the program the board sends them with. Open System Settings, Notifications, Script Editor, and turn on Allow notifications. Focus or Do Not Disturb hold them back too.' } : { text: `Not sent: ${esc(t.mac.error || 'no answer')}.`, help: S.data?.platform !== 'darwin' ? 'macOS notifications need a Mac.' : '' }
  const br = t.browser == null ? { text: 'Asking the browser…' } : t.browser === 'shown' || t.browser === 'sent' ? { text: t.browser === 'shown' ? 'Shown by the browser.' : 'Sent to the browser.', ask: true, help: 'Your Mac may hold back notices from this browser: open System Settings, Notifications, pick your browser, and turn on Allow notifications.' } : t.browser === 'blocked' ? { text: 'Blocked by the browser.', help: 'Click the icon left of the address (127.0.0.1), open the site settings, set Notifications to Allow, and reload this page.' } : { text: 'This browser shows no notifications.', help: '' }
  return `<ul class="set-test">${row('mac', 'On this Mac:', mac)}${row('browser', 'In this browser:', br)}</ul>`
}
function notifyCard() {
  const n = S.data?.notify || {}
  const mac = S.data?.platform === 'darwin'
  const last = (n.last || []).map((x) => `<li><span class="set-time">${esc(new Date(x.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false }))}</span> ${esc(x.title)}${x.sent ? '' : ` <span class="set-help">not sent: ${esc(x.error || 'no answer')}</span>`}</li>`).join('')
  return `${head('notifications', 'Notifications', 'When something needs you, also while this page is closed')}
    <div class="set-row"><span><b>Notifications on this Mac</b><span class="set-note">Sent by the board while aretuza ui runs, with a sound.</span></span>${onOff('notify-on', !!n.on, 'Notifications on this Mac')}</div>
    ${!n.enabled ? '<p class="set-error">ARETUZA_UI_NOTIFY=0 turns them off for this run of the board.</p>' : ''}
    <fieldset class="set-kinds" ${n.on ? '' : 'disabled'}><legend>Send one when</legend>
      ${KIND_WORDS.map(([k, w]) => `<label><input type="checkbox" data-kind="${k}" ${n[k] ? 'checked' : ''}> ${esc(w)}</label>`).join('')}
    </fieldset>
    <p class="set-note">${mac ? 'macOS lists them under Script Editor, the program the board sends them with: System Settings, Notifications, Script Editor. ' : 'These notices need a Mac. '}Each one comes once. At most one every 20 seconds and 6 in 10 minutes; more at once come together in one notice.${n.nudge ? ' aretuza nudge is on too: a session it warns about before its cache ends gets no second notice from the board.' : ''}</p>
    <div class="set-row"><span><b>Also in this browser</b><span class="set-note">The browser's own notice, while this board is open in a tab.</span></span>${onOff('notify-browser', browserOn(), 'Notifications in this browser')}</div>
    <p class="set-acts"><button type="button" data-do="notify-test" ${S.test && (S.test.mac == null || S.test.browser == null) ? 'disabled' : ''}>Send a test notification</button></p>
    ${testResult()}
    ${last ? `<h3 class="set-h3">Sent lately</h3><ul class="set-last">${last}</ul>` : ''}`
}

// ---- The board: motion and summaries.
function boardCard() {
  const sm = S.data?.summaries || {}
  const motion = MOTIONS.includes(localGet('motion')) ? localGet('motion') : 'needs'
  return `${head('board', 'The board', '')}
    <div class="set-row"><span><b>Summaries</b><span class="set-note">Three lines per session from Claude Haiku, through your own Claude Code, about a tenth of a cent each, at most ${esc(sm.perHour ?? 60)} an hour.${sm.costToday ? ` $${esc(sm.costToday.toFixed(2))} today.` : ''}</span></span>${onOff('summaries-on', !!sm.on, 'Summaries')}</div>
    <div class="set-row"><label for="set-motion"><b>Motion</b><span class="set-note">Which rooms of the tower move. Your system's reduced motion setting stops all of it.</span></label>
      <select id="set-motion"><option value="needs" ${motion === 'needs' ? 'selected' : ''}>Needs you only</option><option value="all" ${motion === 'all' ? 'selected' : ''}>All</option><option value="off" ${motion === 'off' ? 'selected' : ''}>Off</option></select></div>`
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

function render(parts = ['team', 'hub', 'linear', 'keys', 'agents', 'notifications', 'board', 'library']) {
  const html = { team: teamCard, hub: hubCard, linear: linearCard, keys: keysCard, agents: agentsCard, notifications: notifyCard, board: boardCard, library: libraryCard }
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
      const ok = await askToConfirm({ title: 'Disconnect Linear?', lead: 'The board forgets your Linear key on this computer, and Summon on the hub stops until you connect again. The key stays valid in Linear until you revoke it there.', yes: 'Disconnect', no: 'Keep it connected', danger: true })
      if (!ok) return
      S.data.linear = await post('/api/linear/disconnect')
      toast('Linear disconnected')
      render(force(['linear']))
    } else if (what === 'key-remove') {
      const x = (S.data?.keys?.keys || []).find((k) => k.provider === el.dataset.provider)
      if (!x) return
      const ok = await askToConfirm({ title: `Remove the ${x.name} key?`, lead: `The board deletes it from ${S.data.keys.place}. Sessions you start with ${x.agentName} after this sign in its own way. The key stays valid with ${x.name} until you revoke it there.`, yes: 'Remove the key', no: 'Keep it', danger: true })
      if (!ok) return
      S.data.keys = await post('/api/keys/remove', { provider: x.provider })
      toast(`Removed the ${x.name} key`)
      render(force(['keys']))
      loadAgents(true)
    } else if (what === 'notify-test') {
      S.test = { mac: null, browser: null, answers: {} }
      render(force(['notifications']))
      const [mac, browser] = await Promise.all([post('/api/notify/test').then((j) => j.mac).catch((e) => ({ sent: false, error: e.message })), browserTest()])
      Object.assign(S.test, { mac, browser })
      render(force(['notifications']))
    }
  } catch (e) {
    toast(e.message, true)
    render(force(['team', 'hub', 'linear']))
  }
}
/** The browser's own test notice: 'shown', 'sent' (no word back within 3 seconds), 'blocked' or 'none'. */
async function browserTest() {
  if (!('Notification' in window)) return 'none'
  let p = Notification.permission
  if (p === 'default') { try { p = await Notification.requestPermission() } catch { p = 'denied' } }
  if (p !== 'granted') return 'blocked'
  return new Promise((ok) => {
    try {
      const n = new Notification('Aretuza.Code: a test notification', { body: 'This is how this browser tells you when a session needs you.', tag: 'aretuza-test' })
      const t = setTimeout(() => ok('sent'), 3000)
      n.onshow = () => { clearTimeout(t); ok('shown') }
      n.onerror = () => { clearTimeout(t); ok('blocked') }
    } catch { ok('none') }
  })
}
async function saveNotify(change) {
  try { S.data.notify = { ...S.data.notify, ...(await post('/api/notify', change)).notify } } catch (e) { toast(e.message, true) }
  render(force(['notifications']))
}

document.addEventListener('click', (e) => {
  const d = e.target.closest('[data-do]')
  if (d) { act(d.dataset.do, d); return }
  const yes = e.target.closest('[data-test-yes]'), no = e.target.closest('[data-test-no]')
  if (yes || no) { S.test.answers = { ...S.test.answers, [(yes || no).dataset[yes ? 'testYes' : 'testNo']]: yes ? 'yes' : 'no' }; render(force(['notifications'])); return }
  const sw = e.target.closest('.set-switch')
  if (!sw) return
  const on = sw.getAttribute('aria-checked') !== 'true'
  if (sw.id === 'notify-on') saveNotify({ on })
  else if (sw.id === 'notify-browser') {
    (async () => {
      if (on && 'Notification' in window && Notification.permission === 'default') { try { await Notification.requestPermission() } catch {} }
      if (on && !('Notification' in window && Notification.permission === 'granted')) { toast('This browser blocks notifications from the board: allow them in the site settings first.', true); return }
      localSet('notify', on ? '1' : '0')
      render(force(['notifications']))
    })()
  } else if (sw.id === 'summaries-on') {
    post('/api/summaries', { on }).then((sm) => { S.data.summaries = sm; toast(on ? 'Summaries on' : 'Summaries off'); render(force(['board'])) }).catch((err) => toast(err.message, true))
  }
})
document.addEventListener('change', (e) => {
  const k = e.target.closest('[data-kind]')
  if (k) { saveNotify({ [k.dataset.kind]: k.checked }); return }
  if (e.target.id === 'set-motion') { localSet('motion', MOTIONS.includes(e.target.value) ? e.target.value : 'needs'); toast('Motion saved: the board follows it at once') }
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
      S.busy.add(`key-${provider}`); render(force(['keys']))
      const key = f.elements.key.value
      f.elements.key.value = ''
      try { S.data.keys = await post('/api/keys/add', { provider, key }) } finally { S.busy.delete(`key-${provider}`) }
      const x = S.data.keys.keys.find((k) => k.provider === provider)
      toast(`Saved the ${x?.name || provider} key, ending in ${x?.last4 || '…'}`)
      render(force(['keys']))
      loadAgents(true)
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

const mark = $('.set-bar .mark')
if (mark) paintBoardMark(mark)
load()
loadClasses()
loadAgents()
// A link such as /settings#linear (from the Summon card) opens at that part.
const part = location.hash.slice(1)
if (/^[a-z]+$/.test(part)) setTimeout(() => document.getElementById(part)?.scrollIntoView({ block: 'start' }), 300)
