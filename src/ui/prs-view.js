// The pull requests as the board shows them: the tower's Pull requests floor (only the ones that need you) and the
// /prs page (all of them, grouped by your job). Plain functions and markup, so the tower, the page and the tests
// use the same code. The server (src/prs.mjs) gives each pull request its job, the reason, and who owns it; this
// file only shows them. Everything GitHub or a session wrote is escaped, never shown as markup.
import { ago, esc } from './dom.js'
import { STATE, lower } from './words.js'

/** The jobs in the order the board ranks them, with the word for a group heading. The server gives the same ids. */
export const JOBS = [
  ['review', 'Review it'],
  ['fix', 'Fix the failing checks'],
  ['answer', 'Answer the review'],
  ['rebase', 'Rebase'],
  ['merge', 'Merge'],
  ['ask-review', 'Ask for a review'],
  ['stale', 'Stale'],
  ['waiting', 'Waiting on others'],
]
const JOB_WORD = Object.fromEntries(JOBS)
/** What each group of the page says under its heading. */
export const JOB_NOTE = {
  review: 'Someone asked you to review these.',
  fix: 'Yours, and a check fails.',
  answer: 'Yours, and a reviewer asked for changes or left comments that wait for an answer.',
  rebase: 'Yours, with conflicts, or behind a base branch that must be up to date.',
  merge: 'Approved and green, and you may merge.',
  'ask-review': 'Yours and ready, and nobody is asked to review them.',
  stale: 'Yours, with no activity for a while: close them, or update them.',
  waiting: 'Nothing for you now. Each says who it waits on.',
}
/** The board types only into a tab where the agent is the program in front. */
export const NO_TAB = 'The board types only into a tab where the agent is the program in front'
const MERGE_WORD = { squash: 'Squash and merge', merge: 'Merge commit', rebase: 'Rebase and merge' }
/** The merge method words in a confirm: "squash", "a merge commit", "rebase". */
export const METHOD_WORDS = { squash: 'squash', merge: 'a merge commit', rebase: 'rebase' }
const since = (ms) => { const a = ago(ms); return a === 'just now' ? a : `${a} ago` }
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const names = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] || '')
const who = (r) => (String(r).startsWith('team:') ? `team ${String(r).slice(5)}` : r)

/** The pull request in a few words: "acme/shop-api #12". */
export const prName = (p) => `${p.repo} #${p.number}`
/** An id for a row of the page, from the key, that a link can jump to. */
export const prAnchor = (p) => `pr-${String(p.key || '').replace(/[^A-Za-z0-9]+/g, '-')}`

/** What the checks say, in words: "10 pass, 1 fails, 2 run", or "no checks". */
export function checksWords(c) {
  if (!c || !c.total) return 'no checks'
  const parts = []
  if (c.fail) parts.push(`${c.fail} ${c.fail === 1 ? 'fails' : 'fail'}`)
  if (c.running) parts.push(`${c.running} ${c.running === 1 ? 'runs' : 'run'}`)
  if (c.pass) parts.push(`${c.pass} ${c.pass === 1 ? 'passes' : 'pass'}`)
  return `checks: ${parts.join(', ')}`
}
/** What the reviews say, in words: who approved, who asked for changes, who is asked to review. */
export function reviewWords(p) {
  const approved = (p.reviews || []).filter((r) => r.state === 'APPROVED').map((r) => r.login)
  const changes = (p.reviews || []).filter((r) => r.state === 'CHANGES_REQUESTED').map((r) => r.login)
  const parts = []
  if (approved.length) parts.push(`approved by ${names(approved.slice(0, 3))}`)
  if (changes.length) parts.push(`changes asked by ${names(changes.slice(0, 3))}`)
  if ((p.requested || []).length) parts.push(`review asked of ${names(p.requested.slice(0, 3).map(who))}`)
  if (!parts.length) parts.push(p.review === 'REVIEW_REQUIRED' ? 'needs a review' : 'no review yet')
  return parts.join(', ')
}
/** The session that owns a pull request, in words: "session shop-api, waits for you". */
export function ownerWords(o) {
  if (!o) return ''
  const state = { asks: 'asks you', yourturn: 'waits for you', parked: 'idle', working: 'works now', background: 'waits on its own work', ended: 'ended' }[o.state] || lower(STATE[o.state] || o.state || '')
  return `${o.hub ? 'hub session' : 'session'} ${o.name}${state ? `, ${state}` : ''}`
}
/** The facts of a pull request, in short pieces for its row. */
export function factsOf(p) {
  return [
    p.author && `by ${p.author}`,
    p.branch && `${p.branch} into ${p.base || '?'}`,
    p.createdAt && `opened ${since(p.createdAt)}`,
    p.updatedAt && `active ${since(p.updatedAt)}`,
    reviewWords(p),
    (p.threads || []).length ? plural(p.threads.length, 'open comment') : '',
    checksWords(p.checks),
    p.mergeable === 'CONFLICTING' || p.mergeState === 'DIRTY' ? 'conflicts' : p.mergeState === 'BEHIND' ? 'behind its base' : '',
  ].filter(Boolean)
}

/** Whether someone approved it and nobody asks for changes. */
export const approvedOf = (p) => p.review === 'APPROVED' || (!p.review && (p.reviews || []).some((r) => r.state === 'APPROVED') && !(p.reviews || []).some((r) => r.state === 'CHANGES_REQUESTED'))
/**
 * Whether the board offers Merge: GitHub says now that it can be merged, its checks are green, you may merge there,
 * and it is approved (its job is Merge). A pull request nobody approved gets no Merge button, also where the
 * repository would allow it.
 */
export function canMergeNow(p) {
  const c = p.checks || {}
  return !!p.canMerge && !p.draft && !c.fail && !c.running && p.mergeable === 'MERGEABLE' && !['BLOCKED', 'BEHIND', 'DIRTY', 'UNKNOWN', 'DRAFT'].includes(p.mergeState || '') && (p.job?.id === 'merge' || approvedOf(p))
}
/**
 * The actions a row offers, in order: { act, label, primary, off (why it is off, or ''), more (in the More menu) }.
 * Tell the session when a session on this Mac owns it; Merge only when GitHub says it can be merged and the checks
 * are green; Request review for yours, from the repository's recent reviewers; Run failed checks again when a check
 * of GitHub Actions failed; Mark ready for your draft; the Summons and Close in More.
 */
export function actionsOf(p) {
  const out = []
  const job = p.job?.id
  const o = p.owner
  if (o && !o.hub) out.push({ act: 'tell', label: 'Tell the session', primary: !!p.job?.tell, off: o.canTell ? '' : NO_TAB })
  if (canMergeNow(p)) out.push({ act: 'merge', label: 'Merge', primary: job === 'merge', off: '' })
  if (p.mine && !p.draft && (p.reviewers || []).length) out.push({ act: 'review', label: 'Request review', primary: job === 'ask-review', off: '' })
  if ((p.checks?.failing || []).some((c) => c.run) && p.canMerge) out.push({ act: 'rerun', label: 'Run failed checks again', primary: false, off: '' })
  if (p.draft && p.mine) out.push({ act: 'ready', label: 'Mark ready', primary: false, off: '', more: true })
  out.push({ act: 'summon-judge', label: 'Summon a Judge to review it', primary: false, off: '', more: true })
  if (['fix', 'answer', 'rebase'].includes(job) || (p.mine && p.checks?.fail)) out.push({ act: 'summon-builder', label: 'Summon a Builder to fix it', primary: false, off: '', more: true })
  if (p.mine || p.canMerge) out.push({ act: 'close', label: 'Close it', primary: false, off: '', more: true, danger: true })
  return out
}
const button = (p, a) => `<button type="button" class="${a.primary ? 'primary' : ''}${a.danger ? ' danger-text' : ''}" data-pr-act="${esc(a.act)}" data-pr="${esc(p.key)}"${a.off ? ` disabled title="${esc(a.off)}"` : ''}>${esc(a.label)}</button>`
function mergePick(p) {
  const methods = p.methods || ['merge']
  if (methods.length < 2) return ''
  return `<label class="pr-pick"><span class="sr">Merge method for ${esc(prName(p))}</span><select data-pr-method="${esc(p.key)}">${methods.map((m) => `<option value="${esc(m)}">${esc(MERGE_WORD[m] || m)}</option>`).join('')}</select></label>`
}
function reviewerPick(p) {
  return `<label class="pr-pick"><span class="sr">Who reviews ${esc(prName(p))}</span><select data-pr-reviewer="${esc(p.key)}">${(p.reviewers || []).map((r) => `<option value="${esc(r)}">${esc(r)}</option>`).join('')}</select></label>`
}
/** A review asked of you is done on GitHub: the link opens the changed files there. */
const reviewLink = (p) => `<a class="button-link pr-go" href="${esc(p.url)}/files" target="_blank" rel="noopener noreferrer">Review on GitHub</a>`
/** The buttons of a row: the main ones, then a More menu, then the links to GitHub. */
export function rowActions(p) {
  const acts = actionsOf(p)
  const main = [...(p.job?.id === 'review' ? [reviewLink(p)] : []), ...acts.filter((a) => !a.more).map((a) => a.act === 'merge' ? `<span class="pr-with">${mergePick(p)}${button(p, a)}</span>` : a.act === 'review' ? `<span class="pr-with">${reviewerPick(p)}${button(p, a)}</span>` : button(p, a))]
  const more = acts.filter((a) => a.more)
  return `<div class="pr-acts">
      ${main.join('')}
      ${more.length ? `<details class="more pr-more" data-open-key="pr-more-${esc(p.key)}"><summary>More</summary><div class="more-menu">${more.map((a) => button(p, a)).join('')}</div></details>` : ''}
      <span class="pr-links"><a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">GitHub</a><a href="${esc(p.url)}/checks" target="_blank" rel="noopener noreferrer">Checks</a><a href="${esc(p.url)}/files" target="_blank" rel="noopener noreferrer">Files</a></span>
    </div>`
}
/** One row of the /prs page: what it is, your job and why, its facts, and its actions. */
export function prRow(p) {
  const job = p.job || {}
  const failing = (p.checks?.failing || []).slice(0, 4)
  return `<li class="pr-row j-${esc(job.id)}" id="${esc(prAnchor(p))}" data-pr-row="${esc(p.key)}">
    <div class="pr-head">
      <a class="pr-num" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(prName(p))}</a>
      <a class="pr-title" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.title)}</a>
      ${p.draft ? '<span class="pr-tag">Draft</span>' : ''}${(p.labels || []).slice(0, 4).map((l) => `<span class="pr-label">${esc(l)}</span>`).join('')}
    </div>
    <p class="pr-job"><b class="pr-job-name">${esc(job.label || JOB_WORD[job.id] || '')}</b> <span class="pr-why">${esc(job.why || '')}</span></p>
    ${failing.length ? `<p class="pr-failing">Failing: ${failing.map((c) => c.url ? `<a href="${esc(c.url)}" target="_blank" rel="noopener noreferrer">${esc(c.name)}</a>` : esc(c.name)).join(', ')}${(p.checks.failing.length > 4) ? `, and ${p.checks.failing.length - 4} more` : ''}</p>` : ''}
    <p class="pr-facts">${factsOf(p).map((x) => `<span>${esc(x)}</span>`).join('')}${p.owner ? `<span class="pr-owner">${esc(ownerWords(p.owner))}</span>` : ''}</p>
    ${rowActions(p)}
  </li>`
}

/** The pull requests that match the page's filters: one repository, and a search over title, number, repository, author, branch and labels. */
export function filterPrs(list, { repo = '', q = '' } = {}) {
  const query = String(q || '').trim().toLowerCase()
  return (list || []).filter((p) => (!repo || p.repo === repo) && (!query || [p.title, `#${p.number}`, String(p.number), p.repo, p.author, p.branch, p.job?.label, p.owner?.name, ...(p.labels || [])].some((x) => String(x || '').toLowerCase().includes(query))))
}
/** The pull requests grouped by job, in the board's order; empty groups left out. */
export function groupsOf(list) {
  return JOBS.map(([id, label]) => ({ id, label, items: (list || []).filter((p) => p.job?.id === id) })).filter((g) => g.items.length)
}
/** The status line of the page and the floor: who is signed in, when it was read, or what went wrong. */
export function statusWords(v) {
  if (!v || v.state === 'off') return 'Pull requests are off on this board (ARETUZA_UI_PRS=0).'
  if (v.state === 'error') return v.error || 'GitHub could not be read.'
  if (v.state === 'reading' || !v.at) return 'Reading your pull requests from GitHub…'
  return `Read ${since(v.at)}${v.me ? ` as ${v.me}` : ''}${v.reading ? ', reading again now' : ''}.${v.error ? ` ${v.error}` : ''}`
}
/** The whole list of the /prs page, grouped by job, with its filters applied. */
export function prsList(view, { repo = '', q = '' } = {}) {
  const all = view?.prs || []
  if (!all.length) {
    if (!view || view.state === 'reading') return '<p class="pr-empty">Reading your pull requests from GitHub. The first read takes up to a minute when many pull requests involve you.</p>'
    if (view.state === 'error' || view.state === 'off') return `<p class="pr-empty">${esc(statusWords(view))}</p>`
    return '<p class="pr-empty">No open pull request in the repositories your sessions work in, and none that involves you.</p>'
  }
  const shown = filterPrs(all, { repo, q })
  if (!shown.length) return `<p class="pr-empty">No pull request matches${q ? ` “${esc(q)}”` : ''}${repo ? ` in ${esc(repo)}` : ''}. <button type="button" class="ghost link" data-pr-clear>Clear the filters</button></p>`
  return groupsOf(shown).map((g) => `<section class="pr-group g-${esc(g.id)}" aria-labelledby="g-${esc(g.id)}">
      <h2 id="g-${esc(g.id)}">${esc(g.label)} <span class="n">${g.items.length}</span></h2>
      <p class="pr-group-note">${esc(JOB_NOTE[g.id] || '')}</p>
      <ol class="pr-rows">${g.items.map(prRow).join('')}</ol>
    </section>`).join('')
}
/** The repositories in the list, for the filter, the most pull requests first. */
export function reposOf(list) {
  const n = new Map()
  for (const p of list || []) n.set(p.repo, (n.get(p.repo) || 0) + 1)
  return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([r, c]) => ({ repo: r, n: c }))
}
/** The counts over the page's list: open, need you, and how many of each job. */
export function countsLine(view) {
  const c = view?.counts || {}
  if (!c.open) return ''
  return `${plural(c.open, 'open pull request')}, ${c.needs || 0} ${c.needs === 1 ? 'needs' : 'need'} you`
}

/** The settings of the board's own tells, and of Stale, as a small form on the page. */
export function settingsBlock(s = {}) {
  const a = s.autoTell || {}
  const days = s.staleDays || 14
  return `<section class="pr-settings" id="pr-settings" aria-labelledby="pr-settings-title">
    <h2 id="pr-settings-title">Tell sessions on their own</h2>
    <p class="pr-group-note">Off until you turn it on. When a pull request of a session on this Mac gets a failing check, or new review comments, and that session waits for you with its agent in front in its tab, the board types the same message as Tell the session into it. Once for each failing check run and each comment, never while the session works, and never a merge. Each one is written in the decision log. What is there when you turn it on counts as seen.</p>
    <label class="pr-toggle"><input type="checkbox" data-pr-setting="checks" ${a.checks ? 'checked' : ''}> When a check fails on a session's own pull request, tell the session</label>
    <label class="pr-toggle"><input type="checkbox" data-pr-setting="review" ${a.review ? 'checked' : ''}> When a session's own pull request gets new review comments, tell the session</label>
    <label class="pr-toggle pr-days">A pull request of yours is stale after <select data-pr-setting="staleDays">${[3, 7, 14, 21, 30, 60].map((d) => `<option value="${d}" ${d === days ? 'selected' : ''}>${d} days</option>`).join('')}${[3, 7, 14, 21, 30, 60].includes(days) ? '' : `<option value="${days}" selected>${days} days</option>`}</select> with no activity</label>
  </section>`
}

// ---- the tower's floor: only the pull requests that need you, compact like the decision board
/** How many pull requests the floor shows; "All pull requests" opens the rest. */
export const FLOOR_SIZE = 5
/**
 * The one action of a note on the floor: Review on GitHub for a review asked of you, else the row's main action
 * (Merge with the repository's first method, which its confirm names), else none. Asking for a review needs a pick
 * of who, so that one is on the page.
 */
export function floorAction(p) {
  if (p.job?.id === 'review') return reviewLink(p)
  const a = actionsOf(p).find((x) => x.primary && !x.more && x.act !== 'review')
  if (a) return `<button type="button" data-pr-act="${esc(a.act)}" data-pr="${esc(p.key)}"${a.off ? ` disabled title="${esc(a.off)}"` : ''}>${esc(a.label)}</button>`
  return ''
}
function floorNote(p) {
  return `<li class="note pr-note j-${esc(p.job?.id)}" data-pr-row="${esc(p.key)}">
    <p class="pr-note-job">${esc(p.job?.label || '')}</p>
    <div class="note-head"><a class="note-name" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer" title="${esc(p.title)}">${esc(prName(p))}</a></div>
    <p class="pr-note-title">${esc(p.title)}</p>
    <p class="pr-note-why">${esc(p.job?.why || '')}</p>
    ${p.owner ? `<p class="pr-note-owner">${esc(ownerWords(p.owner))}</p>` : ''}
    <div class="note-acts">${floorAction(p)}<a class="pr-note-link" href="/prs#${esc(prAnchor(p))}">Open on the page</a></div>
  </li>`
}
/**
 * The Pull requests floor of the tower: the ones that need you, the most urgent first, at most FLOOR_SIZE, with a
 * link to the /prs page. Nothing when pull requests are off or there is nothing to read; one line when none needs you.
 */
export function prFloor(v, { search = '' } = {}) {
  if (!v || v.state === 'off') return ''
  const open = v.counts?.open || 0
  if (v.state === 'error' && !open) return `<section class="floor f-prs"><h2 class="sign">Pull requests</h2><p class="floor-empty">${esc(v.error || 'GitHub could not be read.')} <a class="pr-all-link" href="/prs">Pull requests</a></p></section>`
  if (!open && v.state !== 'ok' && v.state !== 'partial') return ''
  const needs = filterPrs(v.needs || [], { q: search })
  const total = search ? needs.length : v.counts?.needs || 0
  const body = needs.length
    ? `<div class="board pr-board"><ol class="notes pr-notes">${needs.slice(0, FLOOR_SIZE).map(floorNote).join('')}</ol>
        <div class="board-foot"><span>${total > FLOOR_SIZE ? `The ${FLOOR_SIZE} most urgent of ${total}. ` : ''}Your job for each, from GitHub.</span><span class="board-buttons"><a class="board-all" href="/prs">All pull requests (${open})</a></span></div></div>`
    : `<p class="floor-empty">${search ? 'No pull request that needs you matches the search.' : `No pull request needs you.${open ? ` ${open} ${open === 1 ? 'is' : 'are'} open.` : ''}`} <a class="board-all small" href="/prs">All pull requests</a></p>`
  return `<section class="floor f-prs" aria-labelledby="prs-sign">
    <h2 class="sign" id="prs-sign">Pull requests <b>${total}</b></h2>
    ${body}
  </section>`
}

/** The words of a decision log line about a pull request: what was done. */
export const PR_DONE = {
  merge: 'Merged', review: 'Asked for a review', rerun: 'Ran failed checks again', ready: 'Marked ready', close: 'Closed',
  tell: 'Told the session', 'auto-tell': 'Told the session on its own', summon: 'Summoned',
}
/** The text of a notice for a pull request that started to need you. */
export function noticeOf(e) {
  return { title: `Pull request ${e.number} needs you: ${e.label}`, body: `${e.repo}: ${e.title}. ${e.why}`.slice(0, 220), tag: `pr:${e.key}` }
}
