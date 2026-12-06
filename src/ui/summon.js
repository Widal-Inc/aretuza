// Summon: start a session with a fixed role (a class, such as a Coder, a Judge or an Enricher) on this Mac, in a new
// terminal tab, on Claude Code, Codex or Antigravity CLI (Gemini), or on the person's hub, as a Linear ticket that
// the hub's coder takes. Three steps in one dialog:
//   1. What should it do: the place (This Mac or Your hub, when a hub is connected) and the job, as cards grouped by
//      kind of work, each with its art, a plain name of the job, the class's name and its model and rules in short.
//      A class the hub does not run is shown, greyed, with why.
//   2. The form: the main input first (the task, or what it works on), then the folder, then the other inputs under
//      More options.
//   3. The check. On this Mac: one plain sentence of what starts where, the Agent, Account and Model choices, what it
//      may and may not do, and its first prompt, which can be edited; the facts, the command and the instructions
//      are under More details. On the hub: the steps from the ticket to the pull request, the Linear team (a hub
//      sends each team's tickets to the repository it set up for it), and the ticket's title and text, which can be
//      edited.
// Nothing starts before the person clicks the button on the check, and nothing is ever typed into a tab that is
// open already. The server checks every field again. After a ticket for the hub is made, the dialog follows it
// (GET /api/summon/hub) until a hub session takes it, and says what it sees.
import { esc } from './dom.js'
import { openLessonPage } from './library.js'
import { classIcon, lineIcon } from './icons.js'

const S = { tk: { q: '', list: null, mine: true, busy: false, error: null, picked: null, auto: null }, step: 'pick', classes: null, folder: null, team: null, errors: [], cls: null, target: null, dir: null, plan: null, request: null, busy: false, error: null, edited: false, hooks: {}, places: null, where: 'mac', result: null, status: null }
const dialog = () => document.getElementById('summon')
const inner = () => document.getElementById('summon-in')
const MODELS = [{ value: 'strongest', label: 'Strongest' }, { value: 'everyday', label: 'Everyday' }, { value: 'fast', label: 'Fast' }, { value: 'haiku', label: 'Haiku' }, { value: 'sonnet', label: 'Sonnet' }, { value: 'opus', label: 'Opus' }, { value: 'fable', label: 'Fable' }]
const TIERS = ['strongest', 'everyday', 'fast']
const cap = (t) => String(t || '').charAt(0).toUpperCase() + String(t || '').slice(1)
// A class names a tier, which always means the newest model of that tier; on Claude Code that is Claude Code's own
// name for its newest model of a family: "Sonnet, high effort".
const CLAUDE_TIER = { strongest: 'Opus', everyday: 'Sonnet', fast: 'Haiku' }
const modelWord = (m) => (TIERS.includes(m) ? CLAUDE_TIER[m] : cap(m))
const an = (name) => `${/^[AEIOU]/i.test(String(name)) ? 'an' : 'a'} ${name}`
const modelLine = (c) => `${modelWord(c.model)}${c.effort ? `, ${c.effort} effort` : ''}`
const AGENT_NAMES = { claude: 'Claude Code', codex: 'Codex', gemini: 'Antigravity CLI' }

// The job of each built-in class in plain words, and the groups on the first step. A class with an id of its own (the
// person's or a repo's) has neither: its name and purpose stand in, under "Your own classes".
const JOB = {
  coder: { action: 'Code a change', blurb: 'Reads the code, makes the change, runs the tests and commits it on a branch of its own.' },
  builder: { action: 'Build one slice of a plan', blurb: 'Builds one slice of a plan you chose, runs its check after each step and commits it.' },
  scout: { action: 'Find out how something works', blurb: 'Reads the code or the web and reports facts with sources. Changes nothing.' },
  enricher: { action: 'Turn a request into a plan', blurb: 'Researches, gives you two options, and after your choice writes a plan in small slices.' },
  tester: { action: 'Write tests for a change', blurb: 'Writes and runs tests for another session\'s change and lists what they do not cover.' },
  judge: { action: 'Review a change', blurb: 'Reviews one change on another model than the one that wrote it, and writes one report.' },
  warden: { action: 'Check a change for security', blurb: 'Reviews one change for security problems and runs the security checks you have.' },
  scribe: { action: 'Update the docs', blurb: 'Updates the README, the docs and the changelog for a change, in plain words.' },
}
const GROUPS = [
  { title: 'Write code', ids: ['coder', 'builder'] },
  { title: 'Plan and find out', ids: ['scout', 'enricher'] },
  { title: 'Check a change', ids: ['tester', 'judge', 'warden'] },
  { title: 'Docs', ids: ['scribe'] },
]
const jobOf = (c) => JOB[c.id] || { action: c.name, blurb: c.purpose }
// What it may change, in a few words, for a card.
const mayShort = (c) => ({ 'Reads only': 'changes nothing', 'Edits files in the folder, commits, never pushes': 'edits and commits, never pushes' }[c.short] || String(c.short || '').replace(/^Edits/, 'edits'))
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
const onHub = () => S.where === 'hub' && !!S.places?.hub?.connected
const hubOk = (c) => c.hub?.offered !== false
// The short line on a card the hub does not run: the first part of why, such as "it works on a change that is not merged yet".
const offLine = (c) => { const w = String(c.hub?.why || '').split(/[,.]/)[0].trim(); return w ? `This Mac only for now: ${w.charAt(0).toLowerCase()}${w.slice(1)}.` : 'This Mac only for now.' }

let painter = null
import('./tower.js').then((m) => { if (typeof m.paintClassCard === 'function') { painter = m.paintClassCard; paintArt() } }).catch(() => {})
function paintArt() {
  if (!painter || !S.classes) return
  for (const cv of inner()?.querySelectorAll('canvas[data-class-art]') || []) {
    const c = S.classes.find((x) => x.id === cv.dataset.classArt)
    if (c?.look) try { painter(cv, c.look) } catch {}
  }
}
const art = (c) => `<canvas data-class-art="${esc(c.id)}" width="40" height="46" aria-hidden="true"></canvas>${lineIcon(classIcon(c.id), { size: 24, hidden: true, cls: 'sum-icon' })}`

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

// Where it runs: This Mac or Your hub, only with a hub connected. This Mac is the default.
function placeField() {
  const hub = S.places?.hub
  if (!hub?.connected) return ''
  const linear = S.places?.linear
  const h = onHub()
  return `<fieldset class="sum-place"><legend>Where it runs</legend>
      <div class="sum-seg" role="radiogroup" aria-label="Where it runs">
        <label><input type="radio" name="where" value="mac" ${h ? '' : 'checked'}><span>This Mac</span></label>
        <label><input type="radio" name="where" value="hub" ${h ? 'checked' : ''}><span>Your hub</span></label>
      </div>
      <p class="hint">${h ? 'The board makes a Linear ticket for you, and your hub\'s coder takes it within a few minutes. It starts from the default branch on GitHub and hands back a pull request.' : 'A new terminal tab on this Mac, with the rules you check before it starts.'}</p>
      ${h && !linear?.connected ? '<p class="sum-warn">To run on your hub, connect Linear first, with your own key: <a href="/settings#linear">Settings, Linear</a>.</p>' : ''}
    </fieldset>`
}

// ---- step 1: what should it do
function card(c) {
  const job = jobOf(c)
  const off = onHub() && !hubOk(c)
  const tag = c.source === 'team' ? ' <span class="sum-tag">From this repo</span>' : c.source === 'person' ? ' <span class="sum-tag">Your own</span>' : ''
  return `<li class="sum-card${off ? ' is-off' : ''}">
      <button type="button" class="sum-pick" data-summon-class="${esc(c.id)}" ${off ? `aria-disabled="true" title="${esc(c.hub?.why || '')}"` : ''}>
        ${art(c)}
        <span class="sum-text">
          <b class="sum-action">${esc(job.action)}</b>
          <span class="sum-classname">${esc(c.name)}${tag}</span>
          <span class="sum-purpose">${esc(job.blurb)}</span>
          <span class="sum-model">${off ? esc(offLine(c)) : `${esc(modelWord(c.model))} · ${esc(mayShort(c))}`}</span>
        </span>
      </button>
    </li>`
}
function cards() {
  if (!S.classes) return '<p class="sheet-note">Reading the classes…</p>'
  const known = new Set(GROUPS.flatMap((g) => g.ids))
  const groups = GROUPS.map((g) => ({ title: g.title, list: g.ids.map((id) => S.classes.find((c) => c.id === id)).filter(Boolean) }))
  const own = S.classes.filter((c) => !known.has(c.id))
  if (own.length) groups.push({ title: 'Your own classes', list: own })
  return groups.filter((g) => g.list.length).map((g) => `<section class="sum-group"><h3>${esc(g.title)}</h3><ul class="sum-classes">${g.list.map(card).join('')}</ul></section>`).join('')
}
function pickView() {
  return `${head('Summon an agent', 'What should it do?', 'Each one starts an agent with a role and its own rules, which you check before it starts.')}
    <div class="sheet-body" data-scroll="summon-pick">
      ${S.error ? `<p class="sum-error" role="alert">${esc(S.error)}</p>` : ''}
      ${placeField()}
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
// The folder: a project from the list of your sessions' repositories (each with its own folder first, then the
// worktrees where a session runs), or another folder typed in. On the hub only the repository counts.
const OTHER = '__other'
function folderField(c, hidden) {
  const list = S.projects || []
  const dir = S.request?.dir ?? S.dir ?? ''
  const known = list.flatMap((p) => p.folders.map((f) => f.dir))
  const other = !!dir && !known.includes(dir)
  const pick = other ? OTHER : dir || known[0] || OTHER
  const opt = (p, f) => {
    const what = f.dir === p.main ? `${p.name}, its own folder` : `${f.short.split('/').pop()} (a worktree)`
    const extra = [f.branch && `on ${f.branch}`, f.sessions.length && `${f.sessions.length === 1 ? 'session' : 'sessions'} ${f.sessions.slice(0, 2).join(', ')}${f.sessions.length > 2 ? ` and ${f.sessions.length - 2} more` : ''}`].filter(Boolean).join(', ')
    return `<option value="${esc(f.dir)}" ${pick === f.dir ? 'selected' : ''}>${esc(what)}${extra ? `, ${esc(extra)}` : ''}</option>`
  }
  return `<div class="sum-field" data-folder-field ${hidden ? 'hidden' : ''}>
    <label for="sum-project">${onHub() ? 'Repository' : 'Project'}</label>
    <select id="sum-project" name="project">
      ${list.map((p) => `<optgroup label="${esc(p.repo || p.name)}">${p.folders.map((f) => opt(p, f)).join('')}</optgroup>`).join('')}
      <option value="${OTHER}" ${pick === OTHER ? 'selected' : ''}>Another folder</option>
    </select>
    <input id="sum-dir" name="dir" value="${esc(other ? dir : '')}" placeholder="/Users/you/project" autocomplete="off" spellcheck="false" ${pick === OTHER ? '' : 'hidden'} aria-label="Another folder">
    <span class="hint">${onHub() ? 'Your hub works in its own clone of this repository, from the default branch on GitHub.' : list.length ? 'The repositories your sessions work in. Pick Another folder for one that is not in the list.' : 'No session runs in a repository yet: give the folder.'}</span>
  </div>`
}
// Where a class that changes files works: a new git worktree on a new branch, which the board makes when it starts,
// or the folder as it is. Only a class that edits files and works on no session; the Coder starts in a new worktree.
const worktreeOk = (c) => !c.readsOnly && (c.target || 'none') === 'none'
function placeChoice(c) {
  if (onHub() || !worktreeOk(c)) return ''
  const w = (S.request?.place ?? (c.id === 'coder' ? 'worktree' : 'here')) === 'worktree'
  return `<fieldset class="sum-workplace"><legend>Where it changes files</legend>
    <label><input type="radio" name="place" value="worktree" ${w ? 'checked' : ''}> <b>A new worktree, on a new branch</b> <span class="hint">The board makes a fresh copy of the project beside it, from the default branch. The folders of your other sessions stay as they are.</span></label>
    <label><input type="radio" name="place" value="here" ${w ? '' : 'checked'}> <b>The folder as it is</b> <span class="hint">On its current branch, with the changes that are in it now.</span></label>
  </fieldset>`
}
function inputField(c, i) {
  const id = `sum-${i.name}`
  const given = S.request?.inputs?.[i.name]
  const value = Array.isArray(given) ? given.join('\n') : given ?? (typeof i.default === 'string' && !i.default.includes('{') ? i.default : Array.isArray(i.default) ? i.default.join('\n') : '')
  const label = `${esc(i.label)}${i.required ? '' : ' <span class="opt">(optional)</span>'}`
  const hint = i.hint ? `<span class="hint">${esc(i.hint)}</span>` : typeof i.default === 'string' && i.default.includes('{') ? `<span class="hint">Leave it empty for ${esc(i.default.replace('{default_branch}', 'the default branch').replace('{spec_dir}/{slug}.md', 'a file named after the request'))}.</span>` : ''
  if (i.type === 'boolean') return `<div class="sum-field sum-check"><label><input type="checkbox" name="${esc(i.name)}" ${(S.request?.inputs?.[i.name] ?? i.default) ? 'checked' : ''}> ${esc(i.label)}</label></div>`
  const big = ['task', 'report'].includes(i.name) || i.type === 'list'
  const rows = i.name === 'report' ? 6 : i.name === 'task' && i.required ? 5 : 3
  const field = big
    ? `<textarea id="${id}" name="${esc(i.name)}" rows="${rows}" ${i.required ? 'required' : ''} placeholder="${esc(i.type === 'list' ? 'One per line, such as Bash(npm run check *)' : i.name === 'task' ? 'For example: the login page shows no error when the password is wrong. Show one under the field.' : '')}">${esc(value)}</textarea>`
    : `<input id="${id}" name="${esc(i.name)}" value="${esc(value)}" ${i.required ? 'required' : ''} autocomplete="off" spellcheck="false">`
  return `<div class="sum-field"><label for="${id}">${label}</label>${field}${hint}</div>`
}
function targetField(c, targetInput, picked) {
  return `<div class="sum-field">
    <label for="sum-target">${esc(targetInput.label)}${targetInput.required ? '' : ' <span class="opt">(optional)</span>'}</label>
    <select id="sum-target" name="target">
      <option value="">${targetInput.required ? 'A pull request instead (give its number below)' : 'No session'}</option>
      ${sessions().map((s) => sessionOption(s, picked)).join('')}
    </select>
    <span class="hint">${esc(targetInput.hint || 'A session on the board: the class works in its folder and on its branch.')}</span>
  </div>`
}
// More about a class: when to use it, what it is not for, the agents it runs on, its lesson.
function about(c) {
  const lesson = c.lesson ? `<p><b>Its lesson</b> <button type="button" class="ghost link" data-summon-lesson="${esc(c.lesson.id)}">${esc(c.lesson.title || c.lesson.id)}</button>${c.lesson.why ? `: ${esc(c.lesson.why)}` : ''}</p>` : ''
  const also = ['codex', 'gemini'].filter((a) => c.agents?.[a]?.ok).map((a) => AGENT_NAMES[a])
  return `<details class="sum-about" data-open-key="summon-about"><summary>About the ${esc(c.name)}</summary>
      ${c.useWhen?.length ? `<p><b>Use it when</b></p><ul>${c.useWhen.map((t) => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
      ${c.notFor?.length ? `<p><b>Not for</b> ${c.notFor.map(esc).join(' ')}</p>` : ''}
      <p><b>Runs on</b> Claude Code (${esc(modelLine(c))}${c.reviewer ? ', or another model than the one that wrote the change' : ''})${also.length ? `, and also on ${esc(also.join(' and '))}` : ''}. ${esc(c.short)}.</p>
      ${c.readsOnly ? '<p class="hint">It reads only, so it does not run on Antigravity CLI, which has no read-only mode the board can set.</p>' : ''}
      ${onHub() && c.hub?.delivers ? `<p><b>On your hub</b> it hands back ${esc(c.hub.delivers)}.${c.hub.needs ? ` ${esc(c.hub.needs)}` : ''}</p>` : ''}
      ${lesson}
    </details>`
}
// ---- A Linear ticket to start from (for a class with a task): your open tickets first, a search by words or by a key
// such as HER-123, and the picked ticket fills the task, which stays yours to change. On the hub the Coder hands that
// ticket itself to your hub; another class makes a ticket of its own that names it.
const tkWhen = (t) => [t.state, t.team?.name, t.assignee ? `assigned to ${t.assignee}` : 'not assigned'].filter(Boolean).join(' · ')
const tkRow = (t) => `<span class="tk-key">${esc(t.identifier)}</span><span class="tk-title">${esc(t.title)}</span><span class="tk-meta">${esc(tkWhen(t))}</span>`
function tkList() {
  const T = S.tk
  if (T.error) return `<p class="sum-error tk-err">${esc(T.error)}</p>`
  if (!T.list) return '<p class="hint">Reading your tickets…</p>'
  if (!T.list.length) return `<p class="hint">${T.mine ? 'No open ticket is assigned to you. Search by words or a key.' : 'No open ticket matches.'}</p>`
  return `<p class="tk-head">${T.mine ? 'Your open tickets, the newest first' : `${T.list.length} matching ${T.list.length === 1 ? 'ticket' : 'tickets'}`}${T.busy ? ' · reading…' : ''}</p>
    <ul class="tk-items">${T.list.map((t) => `<li><button type="button" class="tk-pick" data-tk-pick="${esc(t.id)}">${tkRow(t)}</button></li>`).join('')}</ul>`
}
function ticketField(c) {
  if (!c.inputs.some((i) => i.name === 'task')) return ''
  if (!S.places?.linear?.connected) return '<p class="hint sum-tk-off">To start from a Linear ticket, connect Linear with your own key in <a href="/settings#linear">Settings, Linear</a>.</p>'
  const p = S.tk.picked
  const handHint = onHub() ? (c.id === 'coder' ? 'Your hub\'s coder takes this ticket itself: the board assigns it to you and moves it to Todo.' : `The task comes from this ticket, and the ticket the board makes for your hub names it.`) : 'The task comes from this ticket. Change it below as you like.'
  if (p) return `<div class="sum-field sum-tk"><span class="sum-label">Linear ticket</span><div class="tk-picked">${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer" class="tk-link">${tkRow(p)}</a>` : `<span class="tk-link">${tkRow(p)}</span>`}<button type="button" class="ghost" data-tk-clear>Pick another</button></div><span class="hint">${esc(handHint)}</span></div>`
  return `<div class="sum-field sum-tk"><label for="sum-tk-q">Start from a Linear ticket <span class="opt">(optional)</span></label>
    <input id="sum-tk-q" type="search" value="${esc(S.tk.q)}" placeholder="Search by words, or a key such as HER-123" autocomplete="off" spellcheck="false">
    <div class="tk-list" data-tk-list aria-live="polite">${tkList()}</div></div>`
}
const ticketText = (t) => `${t.identifier}: ${t.title}${t.description ? `\n\n${t.description}` : ''}${t.url ? `\n\n${t.url}` : ''}`
let tkTimer = null
async function loadTickets(q = '') {
  const T = S.tk
  T.busy = true; T.error = null
  const want = q
  try {
    const r = await fetch(`/api/linear/issues?q=${encodeURIComponent(q)}`)
    const j = await r.json()
    if (want !== S.tk.q) return
    if (!r.ok) throw new Error(j.error || 'Linear could not be read.')
    T.list = j.issues || []; T.mine = !!j.mine
  } catch (e) { if (want === S.tk.q) T.error = e.message } finally { if (want === S.tk.q) T.busy = false }
  const box = inner()?.querySelector('[data-tk-list]')
  if (box) box.innerHTML = tkList()
}
function formView() {
  const c = S.cls
  const job = jobOf(c)
  const targetInput = c.inputs.find((i) => i.name === 'target_session')
  const picked = S.request?.target ?? S.target ?? ''
  const pickedSession = sessions().find((s) => s.id === picked)
  // The input that matters most comes first: what it works on when it needs a session, else the task. Optional
  // inputs that are not the task go under More options, open when one of them has a value.
  const rest = c.inputs.filter((i) => i.name !== 'target_session')
  const main = rest.filter((i) => i.required || (i.name === 'task' && !targetInput))
  const more = rest.filter((i) => !main.includes(i))
  const moreSet = more.some((i) => { const v = S.request?.inputs?.[i.name]; return Array.isArray(v) ? v.length : v != null && String(v) !== '' })
  const where = onHub() ? 'On your hub' : 'On this Mac'
  return `${head(`${where}: ${an(c.name)}`, job.action, job.blurb)}
    <div class="sheet-body" data-scroll="summon-form">
      <div class="sum-hero">
        ${art(c)}
        <div>
          <p class="sum-hero-line"><b>${esc(c.name)}</b> · ${esc(modelLine(c))} · ${esc(mayShort(c))}</p>
          ${about(c)}
        </div>
      </div>
      ${S.error ? `<p class="sum-error" role="alert">${esc(S.error)}</p>` : ''}
      <form class="sum-form" data-summon-form novalidate>
        ${placeField()}
        ${targetInput ? targetField(c, targetInput, picked) : ''}
        ${ticketField(c)}
        ${main.map((i) => inputField(c, i)).join('')}
        ${folderField(c, !!pickedSession)}
        ${placeChoice(c)}
        ${more.length ? `<details class="sum-more-opts" ${moreSet ? 'open' : ''}><summary>More options</summary><div class="sum-form">${more.map((i) => inputField(c, i)).join('')}</div></details>` : ''}
        <div class="sum-acts">
          <button type="button" class="ghost" data-summon-back>Back</button>
          <button type="submit" class="primary">${onHub() ? 'Next: check the ticket' : 'Next: check it'}</button>
        </div>
      </form>
    </div>`
}

// ---- step 3 on the hub: the ticket to check before it goes
// The check when the Coder takes a ticket that is there already: the board changes that ticket only.
function handOffView() {
  const c = S.cls, p = S.plan, t = p.handOff, l = p.linear || {}
  return `${head('Check before it goes', `Hand ${t.identifier} to your hub`, t.title)}
    <div class="sheet-body" data-scroll="summon-hand">
      ${S.error ? `<p class="sum-error" role="alert">${esc(S.error)}</p>` : ''}
      <ol class="sum-steps">
        <li>The board assigns ${esc(t.identifier)} to ${esc(l.name ? `you (${l.name})` : 'you')}${t.assignee && t.assignee !== l.name ? ` (now ${esc(t.assignee)})` : ''} and moves it to Todo${t.state && !/^to ?do$/i.test(t.state) ? ` (now ${esc(t.state)})` : ''}, with a comment that says so. It makes no new ticket.</li>
        <li>Your hub starts your coder on it, usually within a few minutes. Its automatic pickup must be on: My agents, Set up, on <a href="${esc(p.hub?.url || '#')}/my-agents/setup" target="_blank" rel="noopener noreferrer">your hub</a>.</li>
        <li>It works in the repository your hub set up for the team ${esc(t.team?.name || '')}, from its default branch, and hands back ${esc(p.onHub?.delivers || 'a pull request')}.</li>
      </ol>
      ${t.url ? `<p><a href="${esc(t.url)}" target="_blank" rel="noopener noreferrer">Open ${esc(t.identifier)} in Linear</a></p>` : ''}
      ${t.description ? `<details class="sum-more" data-open-key="summon-hand-text"><summary>The ticket's text, as your hub's coder reads it</summary><pre class="sum-cmd" tabindex="0">${esc(t.description)}</pre></details>` : ''}
    </div>
    <footer class="sheet-foot"><div class="sheet-acts">
      <button type="button" class="ghost" data-summon-edit>Back</button>
      <button type="button" class="primary" data-summon-go ${S.busy ? 'disabled' : ''}>${S.busy ? 'Handing it over…' : 'Hand it to my hub'}</button>
    </div></footer>`
}
function hubView() {
  if (S.plan.handOff) return handOffView()
  const c = S.cls, p = S.plan, t = p.ticket, l = p.linear || {}
  const teams = l.teams || []
  const team = S.teamId ? teams.find((x) => x.id === S.teamId) : p.team || l.team
  const ready = l.connected && team
  const teamPick = teams.length > 1
    ? `<select id="sum-team" data-summon-team aria-label="Linear team">${teams.map((x) => `<option value="${esc(x.id)}" ${team?.id === x.id ? 'selected' : ''}>${esc(x.name)} (${esc(x.key)})</option>`).join('')}</select>`
    : `<b>${esc(team ? `${team.name} (${team.key})` : 'not picked yet')}</b>`
  return `${head('Check before it goes', `Start ${an(c.name)} on your hub`, p.repo ? `For ${p.repo}.` : '')}
    <div class="sheet-body" data-scroll="summon-hub">
      ${S.error ? `<p class="sum-error" role="alert">${esc(S.error)}</p>` : ''}
      ${l.connected ? '' : '<p class="sum-warn">Connect Linear first, with your own key: <a href="/settings#linear">Settings, Linear</a>. Then come back here.</p>'}
      <ol class="sum-steps">
        <li>The board makes a ticket in the Linear team ${teamPick}, assigned to ${esc(l.name ? `you (${l.name})` : 'you')}, in Todo.</li>
        <li>Your hub starts your coder on it, usually within a few minutes. Its automatic pickup must be on: My agents, Set up, on <a href="${esc(p.hub?.url || '#')}/my-agents/setup" target="_blank" rel="noopener noreferrer">your hub</a>.</li>
        <li>It works in the repository your hub set up for that team, from its default branch (${esc(p.defaultBranch || 'main')}), and hands back ${esc(p.onHub?.delivers || 'a pull request')}.</li>
      </ol>
      <p class="hint">Your hub picks the repository by the team, not by this folder. Pick the team whose tickets go to ${esc(p.repo || 'this repository')}; the board remembers it for that repository.</p>
      <div class="sum-field"><label for="sum-ticket-title">The ticket's title</label><input id="sum-ticket-title" value="${esc(S.ticketTitle ?? t.title)}" maxlength="200" autocomplete="off"></div>
      <details class="sum-more" data-open-key="summon-ticket-text"><summary>The ticket's text, which you can change</summary>
        <p class="hint">It holds your task, the ${esc(c.name)}'s instructions and what it does on your hub. Your hub's own rules win where they differ.</p>
        <textarea id="sum-ticket-text" class="sum-first-text" rows="14" spellcheck="false">${esc(S.ticketText ?? t.description)}</textarea>
      </details>
    </div>
    <footer class="sheet-foot"><div class="sheet-acts">
      <button type="button" class="ghost" data-summon-edit>Back</button>
      <button type="button" class="primary" data-summon-go ${S.busy || !ready ? 'disabled' : ''}>${S.busy ? 'Making the ticket…' : 'Start on my hub'}</button>
    </div></footer>`
}
// After the ticket is made: where it stands on the hub, followed until a session takes it.
const clock = (ms) => (ms ? new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '')
function statusWords(st, i) {
  const id = i.identifier || 'the ticket'
  if (!st) return { tone: 'wait', text: `Linear has ${id}. Waiting for your hub to start an agent on it, which usually takes one to three minutes.` }
  const since = st.session?.createdAt ? Math.round((Date.now() - st.session.createdAt) / 60e3) : 0
  // What the hub wrote on the ticket comes first: a pull request, or a question that waits for the person.
  const prs = st.routed?.prs || []
  if (prs.length) return { tone: 'ok', text: prs.every((p) => p.merged) ? `Your hub's work on ${id} is merged.` : `Your hub's coder opened a pull request for ${id}. Its review and merge go on on the hub.`, pr: prs.find((p) => !p.merged)?.url || prs[0].url }
  if (st.routed?.asks) return { tone: 'warn', text: `Your hub's coder asks you a question about ${id} and waits for your answer. Answer it on your hub, under My agents, Work: the coder goes on once you answer.` }
  if (st.state === 'working') return { tone: 'ok', text: `Your hub's coder works on ${id}. It hands back ${S.plan?.onHub?.delivers || 'a pull request'}, and its session shows in the tower.` }
  if (st.state === 'started' && since >= 10) return { tone: 'warn', text: `Your hub started a coder session at ${clock(st.session.createdAt)}, and no session has taken ${id} in ${since} minutes. Open it on your hub to see why: often the Claude account it runs on is at its usage limit, and it waits until the limit resets.` }
  if (st.state === 'started') return { tone: 'wait', text: `Your hub started a coder session at ${clock(st.session.createdAt)}. Waiting for it to take ${id}.` }
  const routed = st.routed?.waitsOn?.length ? st.routed.waitsOn.join(' and ') : null
  if (st.state === 'waiting' && routed && st.minutes >= 10) return { tone: 'warn', text: `Your hub has ${id} and routed it to ${routed}, but no coder has started in ${st.minutes} minutes. That is a problem on the hub: its controller does not start the session. Open your hub to see it, or tell its admin.` }
  if (st.state === 'waiting' && routed) return { tone: 'wait', text: `Your hub has ${id} and routed it to ${routed}. Waiting for that coder to start, which usually takes a minute or two.` }
  if (st.state === 'waiting' && st.minutes >= 10) return { tone: 'warn', text: `Your hub has not taken ${id} in ${st.minutes} minutes. Check that Automatic pickup is on (My agents, Set up, on your hub), and that ${id} is still in Todo and assigned to you.` }
  if (st.state === 'unknown') return { tone: 'warn', text: `The board cannot read your hub's sessions just now${st.error ? `: ${st.error}` : ''}. ${id} is in Linear all the same.` }
  return { tone: 'wait', text: `Linear has ${id}. Waiting for your hub to start an agent on it, which usually takes one to three minutes${st.minutes ? ` (${st.minutes} so far)` : ''}.` }
}
function doneView() {
  const r = S.result, i = r.issue || {}, st = S.status
  const w = statusWords(st, i)
  const link = st?.session?.url || null
  return `${head('On your hub', `${i.identifier || 'The ticket'} is in Todo${r.handed ? ', assigned to you' : ''}`, i.title || '')}
    <div class="sheet-body" data-scroll="summon-done">
      <p class="sum-status is-${esc(w.tone)}" role="status" aria-live="polite">${esc(w.text)}</p>
      <p class="sum-acts" style="justify-content:flex-start">${w.pr && /^https:\/\/github\.com\//.test(w.pr) ? `<a class="button-link" href="${esc(w.pr)}" target="_blank" rel="noopener noreferrer">Open the pull request</a>` : ''}${i.url ? `<a class="button-link" href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">Open ${esc(i.identifier || 'the ticket')} in Linear</a>` : ''}${link ? `<a class="button-link" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Open the session on your hub</a>` : r.hub?.url ? `<a class="button-link" href="${esc(r.hub.url)}/my-agents?tab=work" target="_blank" rel="noopener noreferrer">See your work on the hub</a>` : ''}</p>
      <p class="sheet-note">You can close this. Once your hub's coder takes the ticket, its session shows in the tower as ${esc(an(r.class || 'agent'))}.</p>
    </div>
    <footer class="sheet-foot"><div class="sheet-acts"><button type="button" class="primary" data-summon-close>Close</button></div></footer>`
}
let follow = null
function stopFollow() { if (follow) { clearTimeout(follow); follow = null } }
async function followTicket() {
  stopFollow()
  const id = S.result?.issue?.identifier
  if (!id || S.step !== 'done' || !dialog()?.open) return
  try {
    const r = await fetch(`/api/summon/hub?ticket=${encodeURIComponent(id)}`)
    const j = await r.json()
    if (r.ok) S.status = j
  } catch {}
  if (S.step !== 'done' || !dialog()?.open) return
  render(null)
  // While the panel is open it follows the ticket until its pull request is there, more slowly once a coder works.
  const prs = S.status?.routed?.prs || []
  if (!prs.length) follow = setTimeout(followTicket, S.status?.state === 'working' ? 60000 : 15000)
}

// ---- step 3 on this Mac: the card to check before it starts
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
  const agentName = p.agentName || AGENT_NAMES[agent] || 'Claude Code'
  const summary = p.worktree
    ? `${agentName} starts in a new terminal tab, in a new worktree ${home(p.worktree.path)} on the new branch ${p.worktree.branch} from ${p.worktree.from}, with ${p.modelName || modelWord(choice)}${p.effort ? ` at ${p.effort} effort` : ''}. The board makes the worktree when you start it.`
    : `${agentName} starts in a new terminal tab in ${home(p.folder)}${p.branch ? `, on the branch ${p.branch}` : ''}, with ${p.modelName || modelWord(choice)}${p.effort ? ` at ${p.effort} effort` : ''}.`
  return `${head('Check before it starts', `Start ${an(c.name)}`, summary)}
    <div class="sheet-body" data-scroll="summon-confirm">
      ${S.error ? `<p class="sum-error" role="alert">${esc(S.error)}</p>` : ''}
      ${(p.warnings || []).map((w) => `<p class="sum-warn">${esc(w)}</p>`).join('')}
      ${teamNotice(p.team, p.dir)}
      <div class="sum-choices">
        <label class="sum-choice"><span>Agent</span><select data-summon-agent aria-label="Agent">${agents.map((a) => `<option value="${esc(a.id)}" ${a.id === agent ? 'selected' : ''} ${agentUsable(a) || a.id === agent ? '' : 'disabled'}>${esc(a.name)} · ${esc(agentWords(a))}</option>`).join('')}</select></label>
        ${accounts.length > 1 ? `<label class="sum-choice"><span>Account</span><select data-summon-account aria-label="Account">${accounts.map((a) => `<option value="${esc(a.value)}" ${a.value === p.account ? 'selected' : ''}>${esc(a.label)}</option>`).join('')}</select></label>` : ''}
        <label class="sum-choice"><span>Model</span><select data-summon-model aria-label="Model">${models.map((m) => `<option value="${esc(m.value)}" ${m.value === choice ? 'selected' : ''} ${m.disabled ? 'disabled' : ''}>${esc(m.label)}</option>`).join('')}${models.some((m) => m.value === choice) ? '' : `<option value="${esc(choice)}" selected>${esc(choice)}</option>`}</select></label>
      </div>
      <p class="hint sum-choice-note">${esc(p.modelReason || '')}${p.agentReason ? ` ${esc(p.agentReason)}` : ''}${accounts.length > 1 ? ' Settings, Keys adds more accounts.' : ''}</p>
      ${notHere.length ? `<ul class="sum-agents-off">${notHere.map((a) => `<li>${esc(a.ok === false ? a.why : `${a.name}: ${agentWords(a)}`)}</li>`).join('')}</ul>` : ''}
      <div class="sum-rules">
        <section><h3>It may</h3><ul>${p.may.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></section>
        <section><h3>It may not</h3><ul>${p.mayNot.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></section>
      </div>
      <label class="sum-first" for="sum-first"><b>Its first prompt</b> <span class="hint">You can change it before it starts.</span></label>
      <textarea id="sum-first" class="sum-first-text" rows="6" spellcheck="false">${esc(S.edited ? S.firstPrompt : p.firstPrompt)}</textarea>
      <details class="sum-more" data-open-key="summon-details"><summary>More details</summary>
        <dl class="facts sum-facts">${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>
      </details>
      <details class="sum-more" data-open-key="summon-command"><summary>The command it runs</summary><pre class="sum-cmd" tabindex="0">${esc(p.command)}</pre><p class="sheet-note">$p is the first prompt above${agent === 'codex' ? ', and $di the class\'s instructions as one TOML string. Both go' : '. It goes'} through a file only you can read, which is deleted before ${esc(agentName)} starts.${p.key ? ` ${esc(p.key.env)} is read from ${p.key.place || 'your keychain'} where the agent starts, so the key is on no command line.` : ''}</p></details>
      <details class="sum-more" data-open-key="summon-system"><summary>${agent === 'gemini' ? 'Its instructions (Antigravity CLI takes none on top of its own, so they are at the top of the first prompt)' : agent === 'codex' ? 'The instructions it gets on top of Codex\'s own' : 'The instructions it gets on top of Claude Code\'s own'}</summary><pre class="sum-cmd" tabindex="0">${esc(p.systemPrompt)}</pre></details>
    </div>
    <footer class="sheet-foot"><div class="sheet-acts">
      <button type="button" class="ghost" data-summon-edit>Back</button>
      <button type="button" class="primary" data-summon-go ${S.busy || !agentUsable(agents.find((a) => a.id === agent) || {}) ? 'disabled' : ''}>${S.busy ? 'Starting…' : `Start the ${esc(c.name)}${agent === 'claude' ? '' : ` on ${esc(agentName)}`}`}</button>
    </div></footer>`
}

function render(focus = '#summon-title') {
  const el = inner()
  if (!el) return
  if (S.step === 'form' && S.places?.linear?.connected && S.tk.list == null && !S.tk.busy && !S.tk.picked && S.cls?.inputs.some((i) => i.name === 'task')) loadTickets('')
  // Keep what is open and where the body was scrolled, so a status that comes in does not jump the page.
  const body = el.querySelector('.sheet-body')
  const keep = focus === null && body ? { top: body.scrollTop, open: [...el.querySelectorAll('details[open][data-open-key]')].map((d) => d.dataset.openKey) } : null
  el.innerHTML = S.step === 'pick' ? pickView() : S.step === 'form' ? formView() : S.step === 'done' ? doneView() : confirmView()
  paintArt()
  if (keep) {
    for (const k of keep.open) el.querySelector(`details[data-open-key="${k}"]`)?.setAttribute('open', '')
    const b = el.querySelector('.sheet-body')
    if (b) b.scrollTop = keep.top
  }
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

/** The projects for the folder choice: the repositories of your sessions' folders (projectsView in ui.mjs). */
async function loadProjects() {
  try { S.projects = (await (await fetch('/api/projects')).json()).projects || [] } catch { S.projects = [] }
}
/** Where the class can run: this Mac always; the hub when it is connected, with Linear for the ticket. */
async function loadPlaces() {
  try { S.places = await (await fetch('/api/summon/where')).json() } catch { S.places = null }
}
// The place picked last is remembered in this browser only.
const PLACE_KEY = 'summon-where'
const savedPlace = () => { try { return localStorage.getItem(PLACE_KEY) === 'hub' ? 'hub' : 'mac' } catch { return 'mac' } }
const savePlace = (w) => { try { localStorage.setItem(PLACE_KEY, w) } catch {} }
/**
 * Opens the Summon dialog. `target` is a session id to preset as what the class works on; `cls` a class id to open
 * at, as a link from the Settings page does; `dir` a folder for a class with no session; `inputs` values to preset
 * in its form, such as a pull request; and `fromPr` the pull request it was summoned from (owner/name#number),
 * which the decision log names.
 */
export async function openSummon({ target = null, cls = null, dir = null, inputs = null, fromPr = null } = {}) {
  const dlg = dialog()
  if (!dlg) return
  stopFollow()
  const t = target ? sessions().find((s) => s.id === target) : null
  S.tk = { q: '', list: null, mine: true, busy: false, error: null, picked: null, auto: null }
  Object.assign(S, { step: 'pick', cls: null, plan: null, request: null, error: null, busy: false, edited: false, target: t ? t.id : null, dir: t?.cwd || dir || null, preset: inputs || null, fromPr: fromPr || null, where: savedPlace(), result: null, status: null, ticketTitle: null, ticketText: null, teamId: null })
  if (!dlg.open) { S.opener = document.activeElement; dlg.showModal() }
  render()
  await Promise.all([loadClasses(), loadPlaces(), loadProjects()])
  // A class the hub does not run, opened from a link, starts on this Mac.
  const pick = cls && S.classes?.find((c) => c.id === cls)
  if (pick && onHub() && !hubOk(pick)) S.where = 'mac'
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
  const project = form.elements.project?.value
  const dir = target ? null : (project && project !== OTHER ? project : form.elements.dir?.value.trim()) || null
  const where = onHub() ? 'hub' : 'mac'
  const place = !target && where === 'mac' && worktreeOk(c) ? form.elements.place?.value || null : null
  return { class: c.id, dir, target, inputs, ...(S.tk.picked ? { ticket: S.tk.picked.id } : {}), ...(place ? { place } : {}), ...(where === 'hub' ? { where } : {}), ...(S.fromPr ? { fromPr: S.fromPr } : {}) }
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
    if (pick) {
      const c = S.classes.find((x) => x.id === pick.dataset.summonClass)
      if (!c) return
      if (onHub() && !hubOk(c)) { S.error = `Your hub does not run the ${c.name} yet. ${c.hub?.why || ''} Pick This Mac above to start it here.`; render('.sum-error'); return }
      S.cls = c; S.request = startRequest(); S.error = null; S.step = 'form'; S.tk.picked = null; S.tk.auto = null; render(); return
    }
    const tkPick = t.closest('[data-tk-pick]')
    if (tkPick) {
      const tk = (S.tk.list || []).find((x) => x.id === tkPick.dataset.tkPick)
      const form = inner().querySelector('[data-summon-form]')
      if (!tk || !form) return
      S.request = requestFrom(form)
      const now = S.request.inputs.task || ''
      // The ticket fills the task, unless you wrote one of your own.
      if (!now || now === S.tk.auto) { S.request.inputs.task = ticketText(tk); S.tk.auto = S.request.inputs.task }
      S.tk.picked = tk
      S.request.ticket = tk.id
      render('#sum-task')
      return
    }
    if (t.closest('[data-tk-clear]')) {
      const form = inner().querySelector('[data-summon-form]')
      if (form) S.request = requestFrom(form)
      if (S.request?.inputs?.task === S.tk.auto) S.request.inputs.task = ''
      if (S.request) delete S.request.ticket
      S.tk.picked = null; S.tk.auto = null
      render('#sum-tk-q')
      return
    }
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
        const team = S.teamId || S.plan.team?.id || null
        S.result = S.plan.handOff ? await post({ ...S.request, where: 'hub' }) : await post({ ...S.request, where: 'hub', title: S.ticketTitle, description: S.ticketText, ...(team ? { team } : {}) })
        S.busy = false; S.error = null; S.step = 'done'; S.status = null
        hooks.toast?.(`Made ${S.result.issue?.identifier || 'the ticket'} in Linear for your hub`)
        render('#summon-title')
        follow = setTimeout(followTicket, 4000)
      } catch (err) { S.error = err.message; S.busy = false; render('.sum-error') }
      return
    }
    if (t.closest('[data-summon-go]')) {
      if (S.busy) return
      S.busy = true; render(null)
      const first = inner().querySelector('#sum-first')?.value
      try {
        const r = await post({ ...S.request, agent: S.plan.agent, model: S.plan.modelChoice || S.plan.model, account: S.plan.account, firstPrompt: first })
        hooks.toast?.(`Started ${an(r.class)}${r.agent && r.agent !== 'claude' ? ` on ${r.agentName}` : ''} in a new ${r.app} tab, as ${r.name}${r.model ? `, on ${r.model}` : ''}${r.account ? `, with your key "${r.account}"` : ''}${r.note ? `. ${r.note}` : ''}`)
        dlg.close()
        hooks.refresh?.()
      } catch (err) { S.error = err.message; S.busy = false; render('.sum-error') }
    }
  })
  dlg.addEventListener('change', (e) => {
    if (e.target.matches('[data-summon-agent]')) return preview(null, e.target.value)
    if (e.target.matches('[data-summon-model]')) { S.firstPrompt = inner().querySelector('#sum-first')?.value; return preview(e.target.value) }
    if (e.target.matches('[data-summon-account]')) { S.firstPrompt = inner().querySelector('#sum-first')?.value; return preview(null, null, e.target.value) }
    if (e.target.matches('[data-summon-team]')) { S.teamId = e.target.value; return }
    // A session picked as the target brings its own folder, so the folder field hides.
    if (e.target.matches('#sum-target')) { const f = inner().querySelector('[data-folder-field]'); if (f) f.hidden = !!e.target.value }
    // Another folder shows its field; a project from the list hides it.
    if (e.target.matches('#sum-project')) { const o = inner().querySelector('#sum-dir'); if (o) { o.hidden = e.target.value !== OTHER; if (!o.hidden) o.focus() } }
    // This Mac or the hub: the step is written again with what is typed in it, and the notes for that place.
    if (e.target.matches('input[name="where"]')) {
      const form = e.target.closest('form')
      if (form && S.cls) S.request = requestFrom(form)
      S.where = e.target.value === 'hub' ? 'hub' : 'mac'
      savePlace(S.where)
      S.error = null
      if (S.cls && onHub() && !hubOk(S.cls)) S.error = `Your hub does not run the ${S.cls.name} yet. ${S.cls.hub?.why || ''}`
      render('input[name="where"]:checked')
    }
  })
  dlg.addEventListener('input', (e) => {
    if (e.target.matches('#sum-first')) { S.edited = true; S.firstPrompt = e.target.value }
    // The search waits for a short pause in the typing, then asks Linear.
    if (e.target.matches('#sum-tk-q')) { S.tk.q = e.target.value.trim(); clearTimeout(tkTimer); tkTimer = setTimeout(() => loadTickets(S.tk.q), 300) }
  })
  dlg.addEventListener('submit', (e) => {
    if (!e.target.matches('[data-summon-form]')) return
    e.preventDefault()
    if (onHub() && !hubOk(S.cls)) { S.error = `Your hub does not run the ${S.cls.name} yet. ${S.cls.hub?.why || ''} Pick This Mac to start it here.`; render('.sum-error'); return }
    S.request = requestFrom(e.target)
    S.edited = false
    S.ticketTitle = null; S.ticketText = null; S.teamId = null
    preview()
  })
  dlg.addEventListener('close', () => {
    S.busy = false
    stopFollow()
    const back = S.opener?.isConnected ? S.opener : document.querySelector('[data-summon]')
    back?.focus?.({ preventScroll: true })
  })
}
