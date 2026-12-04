// Summon: start a session with a fixed role (a class, such as a Judge or an Enricher) in a new terminal tab, on
// Claude Code, Codex or Antigravity CLI (Gemini). The card says which agents are installed and signed in, and
// which can run the class: Antigravity CLI has no read-only mode, so it never runs a class that reads only.
// Three steps in one dialog: pick a class from cards with its art; say what it works on (a session on the
// board, a folder, a question); then check a card with the command it will run, its first prompt, which can
// be edited, and what it may and may not do. Nothing starts before the person clicks Summon on that card,
// and nothing is ever typed into a tab that is open already. The server checks every field again.
//
// With a hub connected, the form also asks where it runs: This Mac, as above, or Hub. On the hub the task goes
// to the person's hub agents as a Linear ticket, assigned to them in Todo, with the class's instructions in it;
// the card shows the ticket's title and text, which can be edited, before anything is sent. This needs the
// person's own Linear key (Settings, Linear). A direct start of a session on the hub comes later.
import { esc } from './dom.js'
import { learned, openLessonPage } from './library.js'
import { classIcon, lineIcon } from './icons.js'

const S = { step: 'pick', classes: null, folder: null, team: null, errors: [], cls: null, target: null, dir: null, plan: null, request: null, busy: false, error: null, edited: false, hooks: {}, places: null, where: 'mac', result: null, agents: null }
const dialog = () => document.getElementById('summon')
const inner = () => document.getElementById('summon-in')
const MODELS = [{ value: 'strongest', label: 'Strongest' }, { value: 'everyday', label: 'Everyday' }, { value: 'fast', label: 'Fast' }, { value: 'haiku', label: 'Haiku' }, { value: 'sonnet', label: 'Sonnet' }, { value: 'opus', label: 'Opus' }, { value: 'fable', label: 'Fable' }]
const TIERS = ['strongest', 'everyday', 'fast']
const cap = (t) => String(t || '').charAt(0).toUpperCase() + String(t || '').slice(1)
// A class names a tier, which always means the newest model of that tier; on Claude Code that is Claude Code's own
// name for its newest model of a family: "Strongest (Opus), high effort".
const CLAUDE_TIER = { strongest: 'Opus', everyday: 'Sonnet', fast: 'Haiku' }
const modelWord = (m) => (TIERS.includes(m) ? `${cap(m)} (${CLAUDE_TIER[m]})` : cap(m))
const an = (name) => `${/^[AEIOU]/i.test(String(name)) ? 'an' : 'a'} ${name}`
const VERB = { judge: 'review', warden: 'review for security', tester: 'test', scribe: 'document', builder: 'build from' }
const modelLine = (c) => `${modelWord(c.model)}${c.effort ? `, ${c.effort} effort` : ''}`
const AGENT_NAMES = { claude: 'Claude Code', codex: 'Codex', gemini: 'Antigravity CLI' }
// The other agents a class also runs on, for its card: "also on Codex and Antigravity CLI".
const alsoOn = (c) => { const o = ['codex', 'gemini'].filter((a) => c.agents?.[a]?.ok).map((a) => AGENT_NAMES[a]); return o.length ? `also on ${o.join(' and ')}` : '' }
// An agent's state in words, for the Agent choice: installed, signed in and how, or why not.
function agentWords(a) {
  if (a.ok === false) return 'not for this class'
  if (a.installed === false) return 'not installed'
  if (a.signedIn === false) return 'not signed in'
  if (a.signedIn === true) return `signed in${a.how ? ` with ${a.how}` : ''}`
  return a.how ? `sign-in not known: ${a.how}` : 'installed'
}
const agentUsable = (a) => a.ok !== false && a.installed !== false && a.signedIn !== false
const sessions = () => (S.hooks.sessions?.() || []).filter((s) => !s.hub && s.cwd)
const home = (p) => String(p || '').replace(/^\/Users\/[^/]+/, '~')
// A class that waits for a lesson is suggested once the lesson is learned; it can always be summoned.
const waitsFor = (c) => { const done = learned(); return (c.unlock || []).filter((l) => !done.has(l.id)) }

let painter = null
import('./tower.js').then((m) => { if (typeof m.paintClassCard === 'function') { painter = m.paintClassCard; paintArt() } }).catch(() => {})
function paintArt() {
  if (!painter || !S.classes) return
  for (const cv of inner()?.querySelectorAll('canvas[data-class-art]') || []) {
    const c = S.classes.find((x) => x.id === cv.dataset.classArt)
    if (c?.look) try { painter(cv, c.look) } catch {}
  }
}

function head(kicker, title, sub) {
  return `<header class="sheet-head summon-head">
    <p class="sheet-kicker">${esc(kicker)}</p>
    <h2 id="summon-title" tabindex="-1">${esc(title)}</h2>
    ${sub ? `<p class="sheet-sub">${esc(sub)}</p>` : ''}
    <button type="button" class="ghost sheet-close" data-summon-close aria-label="Close" title="Close (Esc)">×</button>
  </header>`
}
// The notice for a repo's own class files. Its Trust button carries the folder and, for each file, the hash of
// the file as this notice describes it, so the server trusts exactly what the person read, and refuses a file
// that changed after the notice was shown.
function teamNotice(team, dir) {
  const p = team?.pending || []
  if (!p.length || !dir) return ''
  const files = p.map((x) => ({ name: x.name, hash: x.hash }))
  return `<section class="sum-team"><h3>This repo has classes of its own</h3>
    ${p.map((x) => `<p class="sum-team-file"><b>${esc(x.name)}</b></p><ul>${x.changes.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>
      ${(x.texts || []).map((t) => `<details class="sum-more"><summary>${esc(t.label)} in ${esc(x.name)}</summary><pre class="sum-cmd" tabindex="0">${esc(t.text)}</pre></details>`).join('')}`).join('')}
    <p class="sheet-note">Until you trust them, the board uses your own and the built-in classes. A change to these files asks again.</p>
    <button type="button" data-summon-trust data-trust-dir="${esc(dir)}" data-trust-files="${esc(JSON.stringify(files))}">Trust this repo's classes</button></section>`
}
function cards() {
  if (!S.classes) return '<p class="sheet-note">Reading the classes…</p>'
  return `<ul class="sum-classes">${S.classes.map((c) => {
    const wait = waitsFor(c)
    return `<li class="sum-card${wait.length ? ' is-later' : ''}">
      <button type="button" class="sum-pick" data-summon-class="${esc(c.id)}">
        <canvas data-class-art="${esc(c.id)}" width="40" height="46" aria-hidden="true"></canvas>${lineIcon(classIcon(c.id), { size: 24, hidden: true, cls: 'sum-icon' })}
        <span class="sum-text">
          <b class="sum-name">${esc(c.name)}${c.source === 'team' ? ' <span class="sum-tag">From this repo</span>' : c.source === 'person' ? ' <span class="sum-tag">Your own</span>' : ''}</b>
          <span class="sum-purpose">${esc(c.purpose)}</span>
          <span class="sum-model">${esc(modelLine(c))}${alsoOn(c) ? `, ${esc(alsoOn(c))}` : ''} · ${esc(c.short)}</span>
        </span>
      </button>
      ${wait.length ? `<p class="sum-later">Suggested after the lesson <button type="button" class="ghost link" data-summon-lesson="${esc(wait[0].id)}">${esc(wait[0].title)}</button></p>` : ''}
    </li>`
  }).join('')}</ul>`
}
function pickView() {
  return `${head('Summon an agent', 'Pick a class', 'A new terminal tab opens with Claude Code, Codex or Antigravity CLI set up for the role and given its first prompt. You pick the agent and check what it may do before it starts.')}
    <div class="sheet-body" data-scroll="summon-pick">
      ${S.error ? `<p class="sum-error" role="alert">${esc(S.error)}</p>` : ''}
      ${cards()}
      ${teamNotice(S.team, S.dir)}
      ${(S.errors || []).length ? `<p class="sheet-note">Not used: ${S.errors.map((e) => `${esc(e.file)} (${esc(e.error)})`).join('; ')}</p>` : ''}
    </div>`
}

// ---- step 2: what the class works on
function sessionOption(s, picked) {
  const bits = [s.branch, { asks: 'asks you', yourturn: 'your turn', working: 'working', background: 'waits', parked: 'idle', ended: 'ended' }[s.state] || s.state, s.model ? String(s.model).replace(/^claude-/, '') : null].filter(Boolean)
  return `<option value="${esc(s.id)}" ${picked === s.id ? 'selected' : ''}>${esc(s.name || s.title || s.project)} · ${esc(bits.join(' · '))}</option>`
}
function folderField(c, hidden) {
  const known = [...new Set(sessions().map((s) => s.cwd))]
  const dir = S.request?.dir ?? S.dir ?? ''
  return `<div class="sum-field" data-folder-field ${hidden ? 'hidden' : ''}>
    <label for="sum-dir">Folder</label>
    <input id="sum-dir" name="dir" list="sum-dirs" value="${esc(dir)}" placeholder="/Users/you/project" autocomplete="off" spellcheck="false">
    <datalist id="sum-dirs">${known.map((d) => `<option value="${esc(d)}">${esc(home(d))}</option>`).join('')}</datalist>
    <span class="hint">The folder the ${esc(c.name)} works in. Its current branch is used.</span>
  </div>`
}
function inputField(c, i) {
  const id = `sum-${i.name}`
  const given = S.request?.inputs?.[i.name]
  const value = Array.isArray(given) ? given.join('\n') : given ?? (typeof i.default === 'string' && !i.default.includes('{') ? i.default : Array.isArray(i.default) ? i.default.join('\n') : '')
  const label = `${esc(i.label)}${i.required ? '' : ' <span class="opt">(optional)</span>'}`
  const hint = i.hint ? `<span class="hint">${esc(i.hint)}</span>` : typeof i.default === 'string' && i.default.includes('{') ? `<span class="hint">Leave it empty for ${esc(i.default.replace('{default_branch}', 'the default branch').replace('{spec_dir}/{slug}.md', 'a file named after the request'))}.</span>` : ''
  if (i.type === 'boolean') return `<div class="sum-field sum-check"><label><input type="checkbox" name="${esc(i.name)}" ${(S.request?.inputs?.[i.name] ?? i.default) ? 'checked' : ''}> ${esc(i.label)}</label></div>`
  const big = ['task', 'report'].includes(i.name) || i.type === 'list'
  const field = big
    ? `<textarea id="${id}" name="${esc(i.name)}" rows="${i.name === 'report' ? 6 : 3}" ${i.required ? 'required' : ''} placeholder="${esc(i.type === 'list' ? 'One per line, such as Bash(npm run check *)' : '')}">${esc(value)}</textarea>`
    : `<input id="${id}" name="${esc(i.name)}" value="${esc(value)}" ${i.required ? 'required' : ''} autocomplete="off" spellcheck="false">`
  return `<div class="sum-field"><label for="${id}">${label}</label>${field}${hint}</div>`
}
function formView() {
  const c = S.cls
  const targetInput = c.inputs.find((i) => i.name === 'target_session')
  const picked = S.request?.target ?? S.target ?? ''
  const pickedSession = sessions().find((s) => s.id === picked)
  const lesson = c.lesson ? `<p><b>Its lesson</b> <button type="button" class="ghost link" data-summon-lesson="${esc(c.lesson.id)}">${esc(c.lesson.title || c.lesson.id)}</button>${c.lesson.why ? `: ${esc(c.lesson.why)}` : ''}</p>` : ''
  return `${head(`Summon ${an(c.name)}`, c.name, c.purpose)}
    <div class="sheet-body" data-scroll="summon-form">
      <div class="sum-hero">
        <canvas data-class-art="${esc(c.id)}" width="40" height="46" aria-hidden="true"></canvas>${lineIcon(classIcon(c.id), { size: 24, hidden: true, cls: 'sum-icon' })}
        <div>
          ${c.useWhen?.length ? `<p><b>Use it when</b></p><ul>${c.useWhen.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
          ${c.notFor?.length ? `<p><b>Not for</b> ${c.notFor.map(esc).join(' ')}</p>` : ''}
          <p><b>Runs on</b> Claude Code, ${esc(modelLine(c))}${c.reviewer ? ', or another model than the one that wrote the change' : ''}${alsoOn(c) ? `; ${esc(alsoOn(c))}` : ''}. ${esc(c.short)}.</p>
          ${c.readsOnly ? '<p class="hint">It reads only, so it does not run on Antigravity CLI, which has no read-only mode the board can set.</p>' : ''}
          ${lesson}
        </div>
      </div>
      ${S.error ? `<p class="sum-error" role="alert">${esc(S.error)}</p>` : ''}
      <form class="sum-form" data-summon-form novalidate>
        ${whereField()}
        ${targetInput ? `<div class="sum-field">
          <label for="sum-target">${esc(targetInput.label)}${targetInput.required ? '' : ' <span class="opt">(optional)</span>'}</label>
          <select id="sum-target" name="target">
            <option value="">${targetInput.required ? 'A pull request instead (give its number below)' : 'No session'}</option>
            ${sessions().map((s) => sessionOption(s, picked)).join('')}
          </select>
          <span class="hint">${esc(targetInput.hint || 'A session on the board: the class works in its folder and on its branch.')}</span>
        </div>` : ''}
        ${folderField(c, !!pickedSession)}
        ${c.inputs.filter((i) => i.name !== 'target_session').map((i) => inputField(c, i)).join('')}
        <div class="sum-acts">
          <button type="button" class="ghost" data-summon-back>Back to the classes</button>
          <button type="submit" class="primary">Check what it will run</button>
        </div>
      </form>
    </div>`
}

// Where it runs: only with a hub connected. This Mac is the default.
function whereField() {
  const hub = S.places?.hub
  if (!hub?.connected) return ''
  const linear = S.places?.linear
  const onHub = S.where === 'hub'
  return `<fieldset class="sum-where"><legend>Run on</legend>
      <label><input type="radio" name="where" value="mac" ${onHub ? '' : 'checked'}> <b>This Mac</b> <span class="hint">A new terminal tab here, with the rules you check on the next card.</span></label>
      <label><input type="radio" name="where" value="hub" ${onHub ? 'checked' : ''}> <b>Hub</b> <span class="hint">A Linear ticket for your hub agents, assigned to you in Todo, with this class's instructions in it. Your hub's automatic pickup starts it within a few minutes.</span></label>
      <p class="hint sum-later-note">A direct start of a session on the hub comes later. For now the hub takes its work as tickets.</p>
      ${onHub && !linear?.connected ? '<p class="sum-warn">To run on the hub, connect Linear first, with your own key: <a href="/settings#linear">Settings, Linear</a>.</p>' : ''}
      ${onHub && linear?.connected && !linear.team ? '<p class="sum-warn">Pick the Linear team for your hub tickets first: <a href="/settings#linear">Settings, Linear</a>.</p>' : ''}
    </fieldset>`
}

// ---- step 3 on the hub: the ticket to check before it goes
function hubView() {
  const c = S.cls, p = S.plan, t = p.ticket, l = p.linear || {}
  const ready = l.connected && l.team
  const facts = [
    ['Hub', p.hub?.url],
    ['Linear team', l.team ? `${l.team.name} (${l.team.key})` : 'not picked yet'],
    ['Assigned to', l.name ? `you (${l.name})` : 'you'],
    ['State', 'Todo'],
    p.repo && ['Repository', p.repo],
    p.branch && ['Branch', p.branch],
  ].filter((x) => x && x[1])
  return `${head('Check before it goes', `Hand ${an(c.name)} task to your hub`, 'As a Linear ticket that your hub agents take.')}
    <div class="sheet-body" data-scroll="summon-hub">
      ${S.error ? `<p class="sum-error" role="alert">${esc(S.error)}</p>` : ''}
      ${ready ? '' : '<p class="sum-warn">Connect Linear and pick its team first: <a href="/settings#linear">Settings, Linear</a>. Then come back here.</p>'}
      <dl class="facts sum-facts">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      <div class="sum-field"><label for="sum-ticket-title">Title</label><input id="sum-ticket-title" value="${esc(S.ticketTitle ?? t.title)}" maxlength="200" autocomplete="off"></div>
      <div class="sum-field"><label for="sum-ticket-text">Text <span class="opt">(you can change it; it holds the class's instructions and rules)</span></label><textarea id="sum-ticket-text" class="sum-first-text" rows="14" spellcheck="false">${esc(S.ticketText ?? t.description)}</textarea></div>
      <p class="sheet-note">Your hub takes a ticket that is assigned to you and enters Todo when your automatic pickup is on (My agents on the hub). The hub's coder works with the hub's own rules; this class's rules go in the text as instructions.</p>
    </div>
    <footer class="sheet-foot"><div class="sheet-acts">
      <button type="button" class="ghost" data-summon-edit>Back</button>
      <button type="button" class="primary" data-summon-go ${S.busy || !ready ? 'disabled' : ''}>${S.busy ? 'Making the ticket…' : 'Make the ticket'}</button>
    </div></footer>`
}
// After the ticket is made: its key, a link to it, and the hub.
function doneView() {
  const r = S.result, i = r.issue || {}
  return `${head('Handed to your hub', `${i.identifier || 'The ticket'} is in Todo`, i.title || '')}
    <div class="sheet-body" data-scroll="summon-done">
      <p>Linear has the ticket, assigned to you in ${esc(i.team?.name || 'your team')}. Your hub's automatic pickup starts your coder on it within a few minutes, and its session shows in the tower once it runs.</p>
      <p class="sum-acts" style="justify-content:flex-start">${i.url ? `<a class="button-link" href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">Open ${esc(i.identifier || 'the ticket')} in Linear</a>` : ''}${r.hub?.url ? `<a class="button-link" href="${esc(r.hub.url)}/my-agents?tab=work" target="_blank" rel="noopener noreferrer">See it on the hub</a>` : ''}</p>
    </div>
    <footer class="sheet-foot"><div class="sheet-acts"><button type="button" class="primary" data-summon-close>Close</button></div></footer>`
}

// ---- step 3: the card to check before it starts
function confirmView() {
  const c = S.cls, p = S.plan
  if (p.where === 'hub') return hubView()
  const agent = p.agent || 'claude'
  const modeWords = agent === 'codex' ? `Sandbox ${p.mode}` : agent === 'gemini' ? (p.mode === 'accept-edits' ? 'accept-edits: edits files in the folder without asking, asks before commands your settings do not allow' : p.mode)
    : p.mode === 'dontAsk' ? 'dontAsk: anything outside its rules is refused, it never stops to ask' : p.mode === 'acceptEdits' ? 'acceptEdits: edits files without asking, asks before other commands' : p.mode
  const facts = [
    ['Folder', `${p.folder}${p.branch ? `, branch ${p.branch}` : ''}`],
    p.target && ['Works on', `${p.target.name}${p.target.branch ? ` on ${p.target.branch}` : ''}${p.target.model ? `, written with ${String(p.target.model).replace(/^claude-/, '')}` : p.target.agent && p.target.agent !== 'Claude Code' ? `, written with ${p.target.agent}` : ''}`],
    p.pr && ['Pull request', p.pr],
    p.base && ['Compared with', p.base],
    p.round && ['Round', `${p.round} of ${p.maxRounds}`],
    ['Effort', p.effort || 'the model\'s default'],
    [agent === 'codex' ? 'Sandbox' : 'Permission mode', agent === 'codex' ? p.mode : modeWords],
    ['Your settings', p.yourSettings || 'Not loaded: only the rules below count, and your hooks do not run in this session'],
    p.key && ['Sign-in', `Your saved ${p.key.what} "${p.key.name}", ending in ${p.key.last4}, in its environment only`],
    ['Session name', p.name],
  ].filter(Boolean)
  const agents = p.agents || [{ id: 'claude', name: 'Claude Code', ok: true }]
  const models = p.models || MODELS
  const choice = p.modelChoice || p.model
  // The saved keys of the agent's provider and its own sign-in: the choice shows when there is more than one.
  const accounts = p.accounts || []
  const notHere = agents.filter((a) => a.id !== agent && !agentUsable(a))
  return `${head('Check before it starts', `Summon ${an(c.name)}`, `In a new terminal tab, in ${p.folder}.`)}
    <div class="sheet-body" data-scroll="summon-confirm">
      ${S.error ? `<p class="sum-error" role="alert">${esc(S.error)}</p>` : ''}
      ${(p.warnings || []).map((w) => `<p class="sum-warn">${esc(w)}</p>`).join('')}
      ${teamNotice(p.team, p.dir)}
      <dl class="facts sum-facts">
        <dt>Agent</dt><dd><select data-summon-agent aria-label="Agent">${agents.map((a) => `<option value="${esc(a.id)}" ${a.id === agent ? 'selected' : ''} ${agentUsable(a) || a.id === agent ? '' : 'disabled'}>${esc(a.name)} (${esc(a.maker || '')}) · ${esc(agentWords(a))}</option>`).join('')}</select>
          ${p.agentReason ? `<span class="hint">${esc(p.agentReason)}</span>` : ''}
          ${notHere.length ? `<ul class="sum-agents-off">${notHere.map((a) => `<li>${esc(a.ok === false ? a.why : `${a.name}: ${agentWords(a)}`)}</li>`).join('')}</ul>` : ''}</dd>
        ${accounts.length > 1 ? `<dt>Account</dt><dd><select data-summon-account aria-label="Account">${accounts.map((a) => `<option value="${esc(a.value)}" ${a.value === p.account ? 'selected' : ''}>${esc(a.label)}</option>`).join('')}</select> <span class="hint">The saved key it runs on, or the agent's own sign-in. Settings, Keys adds more.</span></dd>` : ''}
        <dt>Model</dt><dd><select data-summon-model aria-label="Model">${models.map((m) => `<option value="${esc(m.value)}" ${m.value === choice ? 'selected' : ''} ${m.disabled ? 'disabled' : ''}>${esc(m.label)}</option>`).join('')}${models.some((m) => m.value === choice) ? '' : `<option value="${esc(choice)}" selected>${esc(choice)}</option>`}</select> <span class="hint">${esc(p.modelReason)}</span></dd>
        ${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}
      </dl>
      <div class="sum-rules">
        <section><h3>It may</h3><ul>${p.may.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></section>
        <section><h3>It may not</h3><ul>${p.mayNot.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></section>
      </div>
      <label class="sum-first" for="sum-first"><b>Its first prompt</b> <span class="hint">You can change it before it starts.</span></label>
      <textarea id="sum-first" class="sum-first-text" rows="9" spellcheck="false">${esc(S.edited ? S.firstPrompt : p.firstPrompt)}</textarea>
      <details class="sum-more" data-open-key="summon-command"><summary>The command it runs</summary><pre class="sum-cmd" tabindex="0">${esc(p.command)}</pre><p class="sheet-note">$p is the first prompt above${agent === 'codex' ? ', and $di the class\'s instructions as one TOML string. Both go' : '. It goes'} through a file only you can read, which is deleted before ${esc(p.agentName || 'Claude Code')} starts.${p.key ? ` ${esc(p.key.env)} is read from ${p.key.place || 'your keychain'} where the agent starts, so the key is on no command line.` : ''}</p></details>
      <details class="sum-more" data-open-key="summon-system"><summary>${agent === 'gemini' ? 'Its instructions (Antigravity CLI takes none on top of its own, so they are at the top of the first prompt)' : agent === 'codex' ? 'The instructions it gets on top of Codex\'s own' : 'The instructions it gets on top of Claude Code\'s own'}</summary><pre class="sum-cmd" tabindex="0">${esc(p.systemPrompt)}</pre></details>
    </div>
    <footer class="sheet-foot"><div class="sheet-acts">
      <button type="button" class="ghost" data-summon-edit>Back</button>
      <button type="button" class="primary" data-summon-go ${S.busy || !agentUsable(agents.find((a) => a.id === agent) || {}) ? 'disabled' : ''}>${S.busy ? 'Starting…' : `Summon the ${esc(c.name)}${agent === 'claude' ? '' : ` on ${esc(p.agentName)}`}`}</button>
    </div></footer>`
}

function render(focus = '#summon-title') {
  const el = inner()
  if (!el) return
  el.innerHTML = S.step === 'pick' ? pickView() : S.step === 'form' ? formView() : S.step === 'done' ? doneView() : confirmView()
  paintArt()
  if (focus) el.querySelector(focus)?.focus({ preventScroll: true })
}
async function loadClasses() {
  try {
    const r = await fetch(`/api/classes${S.dir ? `?dir=${encodeURIComponent(S.dir)}` : ''}`)
    const j = await r.json()
    if (!r.ok) throw new Error(j.error || 'The classes could not be read.')
    S.classes = j.classes; S.team = j.team; S.folder = j.folder; S.errors = j.errors || []
    if (S.cls) S.cls = S.classes.find((c) => c.id === S.cls.id) || S.cls
  } catch (e) { S.error = e.message }
}

/** Where the class can run: this Mac always; the hub when it is connected, with Linear for the ticket. */
async function loadPlaces() {
  try { S.places = await (await fetch('/api/summon/where')).json() } catch { S.places = null }
}
/**
 * Opens the Summon dialog. `target` is a session id to preset as what the class works on; `cls` a class id to open
 * at, as a link from the Settings page does; `dir` a folder for a class with no session; `inputs` values to preset
 * in its form, such as a pull request; and `fromPr` the pull request it was summoned from (owner/name#number),
 * which the decision log names.
 */
export async function openSummon({ target = null, cls = null, dir = null, inputs = null, fromPr = null } = {}) {
  const dlg = dialog()
  if (!dlg) return
  const t = target ? sessions().find((s) => s.id === target) : null
  Object.assign(S, { step: 'pick', cls: null, plan: null, request: null, error: null, busy: false, edited: false, target: t ? t.id : null, dir: t?.cwd || dir || null, preset: inputs || null, fromPr: fromPr || null, where: 'mac', result: null, ticketTitle: null, ticketText: null })
  if (!dlg.open) { S.opener = document.activeElement; dlg.showModal() }
  render()
  await Promise.all([loadClasses(), loadPlaces()])
  const pick = cls && S.classes?.find((c) => c.id === cls)
  if (pick && S.step === 'pick') { S.cls = pick; S.request = startRequest(); S.step = 'form'; render(); return }
  if (S.step === 'pick') render(null)
}
/** What the form starts with: the session picked, and the values given when the dialog opened. */
const startRequest = () => (S.target || S.preset ? { target: S.target, inputs: { ...(S.preset || {}) } } : null)

function requestFrom(form) {
  const c = S.cls
  const inputs = {}
  for (const i of c.inputs) {
    if (i.name === 'target_session') continue
    const el = form.elements[i.name]
    if (!el) continue
    if (i.type === 'boolean') inputs[i.name] = el.checked
    else if (i.type === 'list') inputs[i.name] = el.value.split('\n').map((x) => x.trim()).filter(Boolean)
    else if (el.value.trim()) inputs[i.name] = el.value.trim()
  }
  const target = form.elements.target?.value || null
  if (target) inputs.target_session = target
  const dir = target ? null : form.elements.dir?.value.trim() || null
  const where = form.elements.where?.value === 'hub' ? 'hub' : 'mac'
  return { class: c.id, dir, target, inputs, ...(where === 'hub' ? { where } : {}), ...(S.fromPr ? { fromPr: S.fromPr } : {}) }
}
async function post(body) {
  const r = await fetch('/api/summon', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const j = await r.json()
  if (!r.ok) throw new Error(j.error || 'failed')
  return j
}
async function preview(model, agent, account) {
  S.busy = true
  try {
    // A new agent starts from the class's model for it, its default account, and its own first prompt.
    if (agent) { S.request.agent = agent; S.request.model = null; S.request.account = null; S.edited = false }
    if (account) S.request.account = account
    const body = { ...S.request, model: model || S.request.model || undefined, dry: true }
    S.plan = await post(body)
    S.request.model = model || S.request.model || null
    S.request.agent = S.plan.agent || S.request.agent || null
    S.request.account = S.plan.account || S.request.account || null
    S.error = null
    S.step = 'confirm'
  } catch (e) { S.error = e.message } finally { S.busy = false }
  render(S.step === 'confirm' ? '#summon-title' : '.sum-error')
}

/** Wires the dialog to the page. `hooks`: sessions(), toast(text, bad), refresh(). */
export function initSummon(hooks = {}) {
  S.hooks = hooks
  const dlg = dialog()
  if (!dlg) return
  dlg.addEventListener('click', async (e) => {
    const t = e.target
    if (t === dlg || t.closest('[data-summon-close]')) { dlg.close(); return }
    const pick = t.closest('[data-summon-class]')
    if (pick) { S.cls = S.classes.find((c) => c.id === pick.dataset.summonClass); S.request = startRequest(); S.error = null; S.step = 'form'; S.where = 'mac'; render(); return }
    const lesson = t.closest('[data-summon-lesson]')
    if (lesson) { dlg.close(); openLessonPage(lesson.dataset.summonLesson); return }
    if (t.closest('[data-summon-back]')) { S.step = 'pick'; S.error = null; render(); return }
    if (t.closest('[data-summon-edit]')) { S.step = 'form'; S.error = null; S.ticketTitle = null; S.ticketText = null; render(); return }
    const trust = t.closest('[data-summon-trust]')
    if (trust) {
      let files = []
      try { files = JSON.parse(trust.dataset.trustFiles || '[]') } catch {}
      try {
        const r = await fetch('/api/classes/trust', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ dir: trust.dataset.trustDir, files }) })
        const j = await r.json()
        if (!r.ok) throw new Error(j.error || 'failed')
        S.classes = j.classes
        if (S.step !== 'confirm') S.team = j.team
        hooks.toast?.('Trusted this repo\'s classes')
        if (S.step === 'confirm') return preview()
        render(null)
      } catch (err) {
        // A file changed after the notice was shown: read the files again, so the notice shows what they say now.
        if (S.step === 'confirm') await preview()
        else await loadClasses()
        S.error = err.message
        render('.sum-error')
      }
      return
    }
    if (t.closest('[data-summon-go]') && S.plan?.where === 'hub') {
      if (S.busy) return
      S.ticketTitle = inner().querySelector('#sum-ticket-title')?.value
      S.ticketText = inner().querySelector('#sum-ticket-text')?.value
      S.busy = true; render(null)
      try {
        S.result = await post({ ...S.request, where: 'hub', title: S.ticketTitle, description: S.ticketText })
        S.busy = false; S.error = null; S.step = 'done'
        hooks.toast?.(`Made ${S.result.issue?.identifier || 'the ticket'} in Linear for your hub agents`)
        render('#summon-title')
      } catch (err) { S.error = err.message; S.busy = false; render('.sum-error') }
      return
    }
    if (t.closest('[data-summon-go]')) {
      if (S.busy) return
      S.busy = true; render(null)
      const first = inner().querySelector('#sum-first')?.value
      try {
        const r = await post({ ...S.request, agent: S.plan.agent, model: S.plan.modelChoice || S.plan.model, account: S.plan.account, firstPrompt: first })
        hooks.toast?.(`Summoned ${an(r.class)}${r.agent && r.agent !== 'claude' ? ` on ${r.agentName}` : ''} in a new ${r.app} tab, as ${r.name}${r.model ? `, on ${r.model}` : ''}${r.account ? `, with your key "${r.account}"` : ''}${r.note ? `. ${r.note}` : ''}`)
        dlg.close()
        hooks.refresh?.()
      } catch (err) { S.error = err.message; S.busy = false; render('.sum-error') }
    }
  })
  dlg.addEventListener('change', (e) => {
    if (e.target.matches('[data-summon-agent]')) return preview(null, e.target.value)
    if (e.target.matches('[data-summon-model]')) { S.firstPrompt = inner().querySelector('#sum-first')?.value; return preview(e.target.value) }
    if (e.target.matches('[data-summon-account]')) { S.firstPrompt = inner().querySelector('#sum-first')?.value; return preview(null, null, e.target.value) }
    // A session picked as the target brings its own folder, so the folder field hides.
    if (e.target.matches('#sum-target')) { const f = inner().querySelector('[data-folder-field]'); if (f) f.hidden = !!e.target.value }
    // This Mac or the hub: the form is written again with what is typed in it, and the note for the hub.
    if (e.target.matches('input[name="where"]')) {
      const form = e.target.closest('form')
      S.request = requestFrom(form)
      S.where = e.target.value === 'hub' ? 'hub' : 'mac'
      render('input[name="where"]:checked')
    }
  })
  dlg.addEventListener('input', (e) => { if (e.target.matches('#sum-first')) { S.edited = true; S.firstPrompt = e.target.value } })
  dlg.addEventListener('submit', (e) => {
    if (!e.target.matches('[data-summon-form]')) return
    e.preventDefault()
    S.request = requestFrom(e.target)
    S.where = S.request.where === 'hub' ? 'hub' : 'mac'
    S.edited = false
    S.ticketTitle = null; S.ticketText = null
    preview()
  })
  dlg.addEventListener('close', () => {
    S.busy = false
    const back = S.opener?.isConnected ? S.opener : document.querySelector('[data-summon]')
    back?.focus?.({ preventScroll: true })
  })
}
