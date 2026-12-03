// Pull requests on the sessions board: the open pull requests in the repositories the person's sessions work in,
// and every open pull request on GitHub that involves the person (authored, review asked for, assigned, mentioned),
// each with one job for the person in plain words: Review it, Fix the failing checks, Answer the review, Rebase,
// Merge, Ask for a review, Stale, or Waiting on others.
//
// Everything is read with the person's own `gh` sign-in, in the background, never while the page waits:
//   1. a short list: two GitHub searches (involves:@me and review-requested:@me) and the open pull requests of each
//      repository a session works in, with when each changed last, its newest commit and the state of its checks;
//   2. the details of each pull request, ten to a call, read again only when it changed, while its checks still
//      run, or after PR_DETAIL_MINUTES.
// GitHub's search is slow (seconds per call), so the list asks for few fields and the details come by number.
//
// The jobs come from a table of rules over plain facts (JOB_RULES and prFacts), so the rules are data and the
// tests check them one by one. The board's server (ui.mjs) passes in how to type into a session's tab, how to
// write a line in the decision log, and the person's settings; nothing here types or writes on its own.
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** The list of pull requests is read again at most this often, in seconds, while the board is open. */
export const PR_SECONDS = 90
/** The details of a pull request whose checks have all ended are read again after this many minutes. */
export const PR_DETAIL_MINUTES = 10
/** A pull request of yours with no activity for this many days is Stale, unless the person picks another number. */
export const STALE_DAYS = 14
/** At most this many pull requests from each search, the newest activity first. */
export const SEARCH_SIZE = 30
/** At most this many open pull requests from each repository a session works in. */
export const REPO_SIZE = 30
/** At most this many repositories are read, the ones with the most sessions first. */
export const REPO_MAX = 12
/** Pull request details per call to GitHub. */
export const DETAIL_BATCH = 10

const short = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s }
const oneLine = (t) => String(t ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return null } }
const lower = (s) => String(s || '').toLowerCase()
/** A repository as owner/name, only with the characters GitHub allows, so it can go into a query as it is. */
export const REPO = /^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/
/** A pull request's key on the board: owner/name#number. */
export const PR_KEY = /^([A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100})#(\d{1,7})$/
/** A GitHub login. */
export const LOGIN = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
export const keyOf = (repo, number) => `${repo}#${number}`

// ---- the checks
/** Whether one check passes, fails or still runs, from its conclusion, its state or its status. */
export function checkOutcome(c) {
  const state = String(c?.conclusion || c?.state || c?.status || '').toUpperCase()
  if (['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(state)) return 'pass'
  if (['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(state)) return 'fail'
  return 'running'
}
/** What the checks of a pull request say: how many pass, fail and still run, and the names of the failing ones. */
export function checksOf(rollup = []) {
  const out = { pass: 0, fail: 0, running: 0, failing: [] }
  for (const c of rollup || []) {
    const o = checkOutcome(c)
    if (o === 'pass') out.pass++
    else if (o === 'fail') { out.fail++; out.failing.push(c.name || c.context || 'a check') }
    else out.running++
  }
  return out
}
/** The run and the job of a GitHub Actions check, from its address (…/actions/runs/<run>/job/<job>), or nulls. */
export function actionsIds(url) {
  const m = String(url || '').match(/^https:\/\/github\.com\/[^/]+\/[^/]+\/actions\/runs\/(\d+)(?:\/job\/(\d+))?/)
  return { run: m ? Number(m[1]) : null, job: m?.[2] ? Number(m[2]) : null }
}

// ---- the queries. Owner and name are checked against REPO first, so they go into the text as they are.
const PR_FIELDS = `fragment P on PullRequest {
  number title url isDraft createdAt updatedAt
  author { login }
  headRefName baseRefName headRefOid
  headRepository { nameWithOwner }
  repository { nameWithOwner viewerPermission squashMergeAllowed mergeCommitAllowed rebaseMergeAllowed }
  reviewDecision mergeable mergeStateStatus
  labels(first: 8) { nodes { name } }
  assignees(first: 5) { nodes { login } }
  reviewRequests(first: 10) { nodes { requestedReviewer { __typename ... on User { login } ... on Team { slug } } } }
  latestReviews(first: 10) { nodes { author { login } state submittedAt } }
  reviewThreads(first: 30) { nodes { isResolved path line first: comments(first: 1) { nodes { databaseId author { login } body url createdAt } } last: comments(last: 1) { nodes { databaseId author { login } createdAt } } } }
  commits(last: 1) { nodes { commit { oid statusCheckRollup { state contexts(first: 40) { nodes { __typename ... on CheckRun { name status conclusion detailsUrl startedAt } ... on StatusContext { context state targetUrl createdAt } } } } } } }
}`
const split = (repo) => { const [owner, name] = String(repo).split('/'); return { owner, name } }
/** The query for the two searches: the pull requests that involve the person, and those that ask them for a review. */
export function searchQuery(size = SEARCH_SIZE) {
  const q = (what) => `search(query: "is:pr is:open archived:false ${what}:@me sort:updated-desc", type: ISSUE, first: ${size}) { nodes { ... on PullRequest { number updatedAt repository { nameWithOwner } } } }`
  return `query { viewer { login } mine: ${q('involves')} asked: ${q('review-requested')} }`
}
/** The query for the open pull requests of some repositories, with the people who reviewed their newest merged ones. */
export function reposQuery(repos) {
  const parts = repos.filter((r) => REPO.test(r)).map((r, i) => {
    const { owner, name } = split(r)
    return `r${i}: repository(owner: "${owner}", name: "${name}") { nameWithOwner viewerPermission open: pullRequests(states: OPEN, first: ${REPO_SIZE}, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { number updatedAt headRefOid commits(last: 1) { nodes { commit { statusCheckRollup { state } } } } } } merged: pullRequests(states: MERGED, first: 15, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { latestReviews(first: 5) { nodes { author { login } } } } } }`
  })
  return `query { ${parts.join(' ')} }`
}
/** The query for the details of some pull requests, given as keys owner/name#number. */
export function detailsQuery(keys) {
  const parts = keys.map((k, i) => {
    const m = String(k).match(PR_KEY)
    if (!m) return ''
    const { owner, name } = split(m[1])
    return `p${i}: repository(owner: "${owner}", name: "${name}") { pullRequest(number: ${Number(m[2])}) { ...P } }`
  }).filter(Boolean)
  return `${PR_FIELDS}\nquery { ${parts.join(' ')} }`
}

// ---- one pull request from GitHub's answer, in the board's own shape
const MERGE_METHODS = [['squash', 'squashMergeAllowed'], ['merge', 'mergeCommitAllowed'], ['rebase', 'rebaseMergeAllowed']]
const WRITERS = new Set(['ADMIN', 'MAINTAIN', 'WRITE'])
/** One pull request from the details GitHub gives, in the board's shape. */
export function normalizePr(n, now = Date.now()) {
  if (!n || typeof n !== 'object' || !n.repository?.nameWithOwner || !Number.isInteger(n.number)) return null
  const repo = n.repository.nameWithOwner
  const commit = n.commits?.nodes?.[0]?.commit || null
  // A check that ran again shows once: the newest run of each name.
  const byName = new Map()
  for (const c of commit?.statusCheckRollup?.contexts?.nodes || []) {
    const item = c.__typename === 'StatusContext'
      ? { name: c.context || 'a check', state: c.state, url: c.targetUrl || null, at: Date.parse(c.createdAt || '') || 0 }
      : { name: c.name || 'a check', status: c.status, conclusion: c.conclusion, url: c.detailsUrl || null, at: Date.parse(c.startedAt || '') || 0 }
    const had = byName.get(item.name)
    if (!had || item.at >= had.at) byName.set(item.name, item)
  }
  const list = [...byName.values()]
  const checks = checksOf(list)
  const failingDetail = list.filter((c) => checkOutcome(c) === 'fail').map((c) => ({ name: c.name, url: c.url, ...actionsIds(c.url) }))
  const threads = (n.reviewThreads?.nodes || []).filter((t) => t && !t.isResolved).map((t) => {
    const first = t.first?.nodes?.[0] || {}
    const last = t.last?.nodes?.[0] || first
    return { path: t.path || null, line: t.line ?? null, author: first.author?.login || null, body: short(first.body, 400), url: first.url || null, id: first.databaseId || null,
      lastId: last.databaseId || first.databaseId || null, lastAuthor: last.author?.login || null, lastAt: Date.parse(last.createdAt || first.createdAt || '') || null }
  })
  const requested = (n.reviewRequests?.nodes || []).map((r) => r?.requestedReviewer).filter(Boolean).map((r) => (r.__typename === 'Team' ? `team:${r.slug}` : r.login)).filter(Boolean)
  const reviews = (n.latestReviews?.nodes || []).filter((r) => r?.author?.login).map((r) => ({ login: r.author.login, state: r.state, at: Date.parse(r.submittedAt || '') || null }))
  const methods = MERGE_METHODS.filter(([, f]) => n.repository[f] !== false).map(([m]) => m)
  return {
    key: keyOf(repo, n.number), repo, number: n.number, title: short(n.title, 200), url: n.url || `https://github.com/${repo}/pull/${n.number}`,
    author: n.author?.login || null, draft: !!n.isDraft, branch: n.headRefName || null, base: n.baseRefName || null, head: n.headRefOid || commit?.oid || null,
    headRepo: n.headRepository?.nameWithOwner || null,
    createdAt: Date.parse(n.createdAt || '') || null, updatedAt: Date.parse(n.updatedAt || '') || null,
    review: n.reviewDecision || null, requested, reviews, threads,
    checks: { ...checks, failing: failingDetail, total: list.length, rollup: commit?.statusCheckRollup?.state || null },
    mergeable: n.mergeable || 'UNKNOWN', mergeState: n.mergeStateStatus || null,
    labels: (n.labels?.nodes || []).map((l) => l?.name).filter(Boolean), assignees: (n.assignees?.nodes || []).map((a) => a?.login).filter(Boolean),
    permission: n.repository.viewerPermission || null, canMerge: WRITERS.has(n.repository.viewerPermission), methods: methods.length ? methods : ['merge'],
    readAt: now,
  }
}

// ---- who owns a pull request: a session on the board on the same repository and branch, or one whose log links it
const BUSY = new Set(['working', 'background'])
/** The states in which the board may tell a session about its pull request on its own: it waits for its person. */
export const TELL_STATES = new Set(['yourturn', 'asks', 'parked'])
/** The board can type into a session's tab: it runs here, in a tab, with the agent as the program in front. */
export const canTell = (s) => !!s && !s.hub && s.state !== 'ended' && !!s.pid && !!(s.terminal && s.foreground)
/**
 * The session that owns a pull request, or null: a session whose log links the pull request, else one on the same
 * repository and branch (a hub session too, when the hub names its repository and branch, or its work is the pull
 * request). A session that runs wins over one that ended, a link over a branch, and then the newest.
 */
export function ownerOf(pr, sessions = []) {
  if (!pr) return null
  const headRepo = pr.headRepo || pr.repo
  const hits = []
  for (const s of sessions || []) {
    if (!s?.id) continue
    const linked = (s.prs || []).some((p) => p?.url === pr.url || (p?.repo === pr.repo && Number(p?.number) === pr.number))
    const work = String(s.work || '')
    const named = !!s.hub && (work === pr.url || work === pr.key || work.endsWith(`/pull/${pr.number}`) && work.includes(pr.repo))
    const branch = !!pr.branch && s.branch === pr.branch && (s.repo === headRepo || s.repo === pr.repo) && pr.branch !== pr.base
    if (linked || named || branch) hits.push({ s, how: linked || named ? 0 : 1 })
  }
  hits.sort((a, b) => (a.s.state === 'ended') - (b.s.state === 'ended') || a.how - b.how || (b.s.lastAt || 0) - (a.s.lastAt || 0))
  const s = hits[0]?.s
  if (!s) return null
  return { id: s.id, name: s.name || s.project || String(s.id).slice(0, 8), project: s.project || null, state: s.state, hub: !!s.hub, canTell: canTell(s), app: s.terminal?.app || null, cwd: s.hub ? null : s.cwd || null, branch: s.branch || null, model: s.model || null, agent: s.agent || null }
}

// ---- the facts about a pull request, and the job they give
const dayMs = 864e5
/**
 * The plain facts the job rules read. `me` is the person's login, `owner` the session that owns it (ownerOf),
 * `staleDays` when it counts as stale.
 */
export function prFacts(pr, { me = null, owner = null, staleDays = STALE_DAYS, now = Date.now() } = {}) {
  const isMe = (login) => !!me && lower(login) === lower(me)
  const latest = pr.reviews || []
  const changes = latest.filter((r) => r.state === 'CHANGES_REQUESTED')
  const approvals = latest.filter((r) => r.state === 'APPROVED')
  // A comment is new for the person when someone else spoke last on a thread that is still open.
  const fresh = (pr.threads || []).filter((t) => t.lastAuthor && !isMe(t.lastAuthor) && lower(t.lastAuthor) !== lower(pr.author))
  const checks = pr.checks || { pass: 0, fail: 0, running: 0 }
  const mine = isMe(pr.author) || !!owner
  return {
    mine,
    askedMe: (pr.requested || []).some(isMe),
    red: checks.fail > 0,
    green: checks.fail === 0 && checks.running === 0,
    running: checks.running > 0,
    reviewOpen: pr.review === 'CHANGES_REQUESTED' || changes.length > 0 || fresh.length > 0,
    conflicts: pr.mergeable === 'CONFLICTING' || pr.mergeState === 'DIRTY',
    behind: pr.mergeState === 'BEHIND',
    approved: pr.review === 'APPROVED' || (!pr.review && approvals.length > 0 && !changes.length),
    mayMerge: !!pr.canMerge,
    mergeable: pr.mergeable === 'MERGEABLE' && !['BLOCKED', 'BEHIND', 'DIRTY', 'DRAFT', 'UNKNOWN'].includes(pr.mergeState || ''),
    blocked: pr.mergeState === 'BLOCKED',
    unknown: pr.mergeable === 'UNKNOWN' || pr.mergeState === 'UNKNOWN',
    ready: !pr.draft,
    noReviewer: !(pr.requested || []).length && !latest.length,
    stale: !!pr.updatedAt && now - pr.updatedAt >= staleDays * dayMs,
    sessionWorks: !!owner && BUSY.has(owner.state),
    fresh: fresh.length,
    idleDays: pr.updatedAt ? Math.floor((now - pr.updatedAt) / dayMs) : null,
  }
}
/**
 * The jobs, in the order the board ranks them, as data: a job applies when every fact in `all` is true, one fact
 * in `any` is true (when it has `any`), and no fact in `none` is. The first that applies is the pull request's job.
 * `needs` says whether it needs the person now: those show on the tower's floor and send a notice. Stale is the
 * person's to do but can wait, and Waiting on others is never theirs.
 */
export const JOB_RULES = Object.freeze([
  { id: 'review', label: 'Review it', needs: true, all: ['askedMe'] },
  { id: 'fix', label: 'Fix the failing checks', needs: true, all: ['mine', 'red'], none: ['sessionWorks'] },
  { id: 'answer', label: 'Answer the review', needs: true, all: ['mine', 'reviewOpen'], none: ['sessionWorks'] },
  { id: 'rebase', label: 'Rebase', needs: true, all: ['mine'], any: ['conflicts', 'behind'], none: ['sessionWorks'] },
  { id: 'merge', label: 'Merge', needs: true, all: ['mayMerge', 'ready', 'approved', 'green', 'mergeable'] },
  { id: 'ask-review', label: 'Ask for a review', needs: true, all: ['mine', 'ready', 'noReviewer'], none: ['red', 'sessionWorks', 'approved'] },
  { id: 'stale', label: 'Stale', needs: false, all: ['mine', 'stale'], none: ['sessionWorks'] },
  { id: 'waiting', label: 'Waiting on others', needs: false, all: [] },
].map((r, i) => Object.freeze({ ...r, rank: i + 1 })))
export const JOB = Object.freeze(Object.fromEntries(JOB_RULES.map((r) => [r.id, r])))
/** The jobs a session can do for the person, so its row offers Tell the session. */
export const TELLABLE = new Set(['fix', 'answer', 'rebase'])
/** The first rule that applies to the facts. */
export function ruleFor(facts) {
  return JOB_RULES.find((r) => (r.all || []).every((f) => facts[f]) && (!r.any || r.any.some((f) => facts[f])) && !(r.none || []).some((f) => facts[f]))
}
const names = (list) => (list.length > 1 ? `${list.slice(0, -1).join(', ')} and ${list.at(-1)}` : list[0] || '')
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`
const reviewer = (r) => (String(r).startsWith('team:') ? `team ${String(r).slice(5)}` : r)
/** Why the job is what it is, in one or two plain sentences: the failing check, the reviewer's state, the conflict, or who it waits on. */
export function whyOf(id, pr, f, { owner = null, staleDays = STALE_DAYS } = {}) {
  const c = pr.checks || { pass: 0, fail: 0, running: 0, failing: [] }
  const failing = (c.failing || []).map((x) => (typeof x === 'string' ? x : x.name))
  if (id === 'review') return `You are asked to review it. ${pr.author ? `${pr.author} opened it` : 'It was opened'} ${agoWords(pr.createdAt)}.`
  if (id === 'fix') return `The check "${short(failing[0] || 'a check', 60)}" fails${failing.length > 1 ? `, and ${plural(failing.length - 1, 'more check')}` : ''}.`
  if (id === 'answer') {
    const asked = (pr.reviews || []).filter((r) => r.state === 'CHANGES_REQUESTED').map((r) => r.login)
    const parts = []
    if (asked.length) parts.push(`${names(asked)} asked for changes`)
    if (f.fresh) { const who = [...new Set((pr.threads || []).filter((t) => t.lastAuthor && t.lastAuthor !== pr.author).map((t) => t.lastAuthor))]; parts.push(`${plural(f.fresh, 'review comment')} wait for an answer${who.length ? `, from ${names(who.slice(0, 3))}` : ''}`) }
    if (!parts.length) parts.push('Changes were asked for')
    return `${parts.join(', and ')}.`
  }
  if (id === 'rebase') return f.conflicts ? `It has conflicts with ${pr.base || 'its base branch'}.` : `${pr.base || 'Its base branch'} has moved on, and this repository needs the branch up to date before a merge.`
  if (id === 'merge') {
    const by = (pr.reviews || []).filter((r) => r.state === 'APPROVED').map((r) => r.login)
    return `Approved${by.length ? ` by ${names(by.slice(0, 3))}` : ''}, and ${c.total ? (c.pass === 1 ? 'its one check passes' : `all ${c.pass} checks pass`) : 'it has no checks'}.`
  }
  if (id === 'ask-review') return 'It is ready, and nobody is asked to review it.'
  if (id === 'stale') return `No activity for ${f.idleDays ?? staleDays} days. Close it, or update it.`
  // Waiting on others: say who.
  if (f.sessionWorks) return `Its session ${owner?.name || ''} works on it now.`.replace(/ +/g, ' ')
  if (pr.draft) return 'It is a draft. Mark it ready when the work is done.'
  if (f.running) return `${plural(c.running, 'check')} still ${c.running === 1 ? 'runs' : 'run'}.`
  if (f.unknown) return 'GitHub still works out whether it can be merged.'
  if (!f.mine) {
    const reviewers = pr.requested || []
    if (f.approved && f.green && !f.mayMerge) return 'Approved and green. It waits on someone who may merge it.'
    return `It waits on its author${pr.author ? `, ${pr.author}` : ''}${reviewers.length ? `, and on a review from ${names(reviewers.slice(0, 3).map(reviewer))}` : ''}.`
  }
  if ((pr.requested || []).length) return `It waits on a review from ${names(pr.requested.slice(0, 3).map(reviewer))}.`
  if (f.approved && f.green && !f.mayMerge) return 'Approved and green. It waits on someone who may merge it.'
  if (f.blocked) return 'A rule of the repository blocks the merge for now, such as a review it still needs.'
  if (f.red && f.mine) return 'Its checks fail.'
  return 'Nothing for you now.'
}
function agoWords(ms, now = Date.now()) {
  if (!ms) return 'a while ago'
  const m = Math.max(0, Math.round((now - ms) / 60e3))
  if (m < 60) return m <= 1 ? 'just now' : `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 48) return `${h} ${h === 1 ? 'hour' : 'hours'} ago`
  return `${Math.round(h / 24)} days ago`
}
/** The job of a pull request: { id, label, why, needs, rank, tell } for the person, from its facts. */
export function jobOf(pr, ctx = {}) {
  const f = prFacts(pr, ctx)
  const r = ruleFor(f)
  return { id: r.id, label: r.label, needs: r.needs, rank: r.rank, why: whyOf(r.id, pr, f, ctx), tell: TELLABLE.has(r.id) && !!ctx.owner && !ctx.owner.hub, facts: f }
}

// ---- the message a session gets about its pull request
/**
 * The first line of a log of a failed check that says what went wrong: a line GitHub marked as an error (but not
 * "Process completed with exit code"), else the first line that reads as an error or a failed test. Without the
 * time at its start and without colour codes, at most 200 characters; null when no line reads so.
 */
export function firstErrorLine(log) {
  const lines = String(log || '').split(/\r?\n/).map((l) => l.replace(/\u001b\[[0-9;]*[A-Za-z]/g, '').replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z\s?/, '').trimEnd())
  const tidy = (l) => short(l.replace(/^##\[error\]\s*/, '').trim(), 200)
  for (const l of lines) if (/##\[error\]/.test(l) && !/Process completed with exit code/.test(l)) return tidy(l.slice(l.indexOf('##[error]')))
  const ERR = /(^|[\s:[(])(error|Error|ERROR|failed|FAILED|FAIL|failure|AssertionError|Traceback|panic:|not ok)\b|^\s*(✖|✗|×|●)\s/
  const CALM = /^\s*(##\[(group|endgroup|warning|notice)\]|npm (warn|notice)|warning\b)|\b0 (failed|failures|errors?)\b|\bfail(ed)? 0\b|\berrors?: 0\b|^\s*#\s*fail\s+0/i
  for (const l of lines) if (ERR.test(l) && !CALM.test(l) && !/Process completed with exit code/.test(l) && l.trim().length > 3) return tidy(l)
  return null
}
const pullWords = (pr) => `Pull request ${pr.number} (${pr.repo})`
/**
 * The message for the session that owns a pull request, about its job, on one line as the board types it.
 * `errorLine` is the first error line of the first failing check, when the board could read its log.
 */
export function prMessage(pr, { job, errorLine = null } = {}) {
  const failing = (pr.checks?.failing || []).map((x) => (typeof x === 'string' ? x : x.name))
  if (job === 'fix') {
    const first = failing[0] || 'a check'
    const more = failing.length > 1 ? ` The checks ${names(failing.slice(1, 4).map((x) => `"${x}"`))}${failing.length > 4 ? ' and more' : ''} fail too.` : ''
    return oneLine(`${pullWords(pr)}: the check "${first}" fails${errorLine ? ` with: ${errorLine}` : ''}.${more} Fix it, run the check here first, and push.`)
  }
  if (job === 'answer') {
    const asked = (pr.reviews || []).filter((r) => r.state === 'CHANGES_REQUESTED').map((r) => r.login)
    const open = (pr.threads || []).slice(0, 5).map((t, i) => `${i + 1}. ${t.path ? `${t.path}${t.line ? ` line ${t.line}` : ''}, ` : ''}${t.author || 'a reviewer'}: "${short(t.body, 220)}"`)
    const lead = asked.length ? `${names(asked)} asked for changes.` : 'There are review comments to answer.'
    return short(oneLine(`${pullWords(pr)}: ${lead} ${open.length ? `Address these open review comments: ${open.join(' ')}${(pr.threads || []).length > 5 ? ` And ${pr.threads.length - 5} more on GitHub.` : ''}` : 'Read the review on GitHub and address it.'} Then push, and answer each comment.`), 1990)
  }
  if (job === 'rebase') return oneLine(`${pullWords(pr)} has conflicts with ${pr.base || 'its base branch'}, or is behind it. Rebase it on ${pr.base || 'the base branch'}, fix the conflicts, run the checks, and push.`)
  if (job === 'stale') return oneLine(`${pullWords(pr)} has had no activity for a while. Say in two lines whether it is still needed and what is left.`)
  return oneLine(`${pullWords(pr)}: where does it stand, and what is left? Answer in three lines.`)
}

// ---- the events the board tells a session about on its own, once each
/**
 * The things on a session's pull request that the board may tell it about on its own, by kind and by a key that
 * names the one check run or comment, so the same one is never sent twice: each failing check of the newest
 * commit (by its job, else by name and commit), each open thread where a reviewer spoke last (by that comment),
 * and each review that asked for changes (by reviewer and time).
 */
export function tellEvents(pr, { checks = false, review = false } = {}, { me = null } = {}) {
  const out = []
  if (checks) for (const c of pr.checks?.failing || []) out.push({ kind: 'checks', key: `check:${pr.key}:${c.job ? `job${c.job}` : `${c.name}@${pr.head || ''}`}` })
  if (review) {
    for (const t of pr.threads || []) if (t.lastId && t.lastAuthor && lower(t.lastAuthor) !== lower(pr.author) && lower(t.lastAuthor) !== lower(me)) out.push({ kind: 'review', key: `comment:${pr.key}:${t.lastId}` })
    for (const r of pr.reviews || []) if (r.state === 'CHANGES_REQUESTED') out.push({ kind: 'review', key: `review:${pr.key}:${r.login}:${r.at || ''}` })
  }
  return out
}
/** A session the board may tell about its pull request on its own: it runs here, waits for its person, and its agent is in front in its tab. Never one that works. */
export const autoTellable = (s) => canTell(s) && TELL_STATES.has(s.state)

// ---- the settings, kept by the board's server in ui.json under "prs"
export const PR_SETTINGS = Object.freeze({ autoTell: Object.freeze({ checks: false, review: false }), staleDays: STALE_DAYS })
/** The settings with their defaults; a wrong value falls back to the default. */
export function prSettingsOf(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  const a = r.autoTell && typeof r.autoTell === 'object' ? r.autoTell : {}
  const days = Number(r.staleDays)
  return { autoTell: { checks: a.checks === true, review: a.review === true }, staleDays: Number.isInteger(days) && days >= 1 && days <= 365 ? days : STALE_DAYS }
}

// ---- reading GitHub with gh
/** Runs gh and gives its output as JSON. A GraphQL answer with errors still gives the data it has. */
export async function ghJson(args) {
  try {
    const { stdout } = await run('gh', args, { timeout: 30000, maxBuffer: 32e6 })
    return JSON.parse(stdout || 'null')
  } catch (e) {
    if (e.stdout) { try { const j = JSON.parse(e.stdout); if (j && typeof j === 'object' && j.data) return j } catch {} }
    throw e
  }
}
/** Runs gh and gives its output as text. */
export async function ghText(args) {
  const { stdout } = await run('gh', args, { timeout: 30000, maxBuffer: 32e6 })
  return stdout
}
/** Runs gh for a change on GitHub, such as a merge; gives what it printed. */
export async function ghWrite(args) {
  const { stdout, stderr } = await run('gh', args, { timeout: 60000, maxBuffer: 4e6 })
  return oneLine(`${stdout || ''} ${stderr || ''}`)
}
/** What went wrong with gh, in words the page shows. */
export function ghError(e) {
  const m = `${e?.message || ''} ${e?.stderr || ''}`
  if (e?.code === 'ENOENT') return 'Install the GitHub CLI (gh) and sign in with gh auth login to see your pull requests.'
  if (/auth|login|token|401/i.test(m)) return 'Sign in to GitHub with gh auth login to see your pull requests.'
  if (/502|504|timeout|timed out|ETIMEDOUT|ECONNRESET/i.test(m)) return 'GitHub was slow to answer. The board tries again in a minute or two.'
  if (/rate limit/i.test(m)) return 'GitHub\'s rate limit is reached for now. The board tries again later.'
  return 'GitHub could not be read just now.'
}

// ---- the pull requests the board holds, read in the background
const isDone = (pr) => pr.checks?.running === 0 && pr.mergeable !== 'UNKNOWN'
/**
 * The pull requests of the board. `gh`, `ghText` and `ghWrite` stand in for gh in the tests; `settings()` gives
 * the person's settings, `tell(session, text)` types into a session's tab (it checks the session again first),
 * `log(entry)` writes a line in the decision log, `toldFile` keeps the events told already, and `enabled()` says
 * whether the board reads pull requests at all. `tell(session, text, { auto })` is told whether the board sends on its
 * own, so it can check again that the session still waits.
 */
export class PullRequests {
  constructor({ gh = ghJson, text = ghText, write = ghWrite, now = () => Date.now(), seconds = PR_SECONDS, settings = () => PR_SETTINGS, tell = null, log = () => {}, toldFile = null, fresh = null } = {}) {
    Object.assign(this, { gh, text, write, now, seconds, settings, tell, log, toldFile, fresh })
    this.me = null
    this.cache = new Map() // key -> pr
    this.lists = { search: null, repos: new Map(), reviewers: new Map(), at: 0 } // the short list, by part
    this.at = 0
    this.error = null
    this.busy = null
    this.read = 0
    this.jobs = new Map() // key -> the job id at the last read, for the notices
    this.events = []
    this.errorLines = new Map() // job id -> first error line
    this.repos = []
  }

  /** Starts a read when the last one is older than `seconds`; gives its promise, or null when none starts. */
  refresh(sessions = [], { force = false } = {}) {
    if (this.busy) return this.busy
    if (!force && this.now() - this.at < this.seconds * 1000) return null
    this.busy = (async () => {
      // An action during this read asks for the next one at once (soon), so the page shows what changed.
      try { await this.readAll(sessions); await this.afterRead(sessions) } catch (e) { this.error = ghError(e) } finally { this.at = this.soon ? 0 : this.now(); this.soon = false; this.busy = null }
    })()
    return this.busy
  }

  /** The repositories of the sessions, the ones with the most sessions first, at most REPO_MAX. */
  reposOf(sessions) {
    const n = new Map()
    for (const s of sessions || []) if (s?.repo && REPO.test(s.repo) && s.state !== 'ended') n.set(s.repo, (n.get(s.repo) || 0) + 1)
    for (const s of sessions || []) if (s?.repo && REPO.test(s.repo) && !n.has(s.repo)) n.set(s.repo, 0)
    return [...n.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, REPO_MAX).map(([r]) => r)
  }

  async readAll(sessions) {
    const errors = []
    // 1. The short list: the searches, then the repositories of the sessions.
    try {
      const j = await this.gh(['api', 'graphql', '-f', `query=${searchQuery()}`])
      const d = j?.data
      if (!d) throw new Error((j?.errors || []).map((x) => x.message).join('; ') || 'no data')
      if (d.viewer?.login) this.me = d.viewer.login
      const entry = (via) => (n) => n?.repository?.nameWithOwner && Number.isInteger(n.number) ? { key: keyOf(n.repository.nameWithOwner, n.number), repo: n.repository.nameWithOwner, number: n.number, updatedAt: Date.parse(n.updatedAt || '') || null, via } : null
      this.lists.search = [...(d.mine?.nodes || []).map(entry('involves')), ...(d.asked?.nodes || []).map(entry('asked'))].filter(Boolean)
    } catch (e) { errors.push(e) }
    this.repos = this.reposOf(sessions)
    if (this.repos.length) {
      try {
        const j = await this.gh(['api', 'graphql', '-f', `query=${reposQuery(this.repos)}`])
        const d = j?.data || {}
        this.repos.forEach((repo, i) => {
          const r = d[`r${i}`]
          if (!r) return
          this.lists.repos.set(repo, (r.open?.nodes || []).filter((n) => Number.isInteger(n?.number)).map((n) => ({ key: keyOf(repo, n.number), repo, number: n.number, updatedAt: Date.parse(n.updatedAt || '') || null, head: n.headRefOid || null, rollup: n.commits?.nodes?.[0]?.commit?.statusCheckRollup?.state || null, via: 'repo' })))
          const count = new Map()
          for (const p of r.merged?.nodes || []) for (const rv of p?.latestReviews?.nodes || []) if (rv?.author?.login) count.set(rv.author.login, (count.get(rv.author.login) || 0) + 1)
          this.lists.reviewers.set(repo, [...count.entries()].sort((a, b) => b[1] - a[1]).map(([l]) => l))
        })
        if (!d || !Object.keys(d).length) throw new Error('no data')
      } catch (e) { errors.push(e) }
    }
    for (const repo of [...this.lists.repos.keys()]) if (!this.repos.includes(repo)) this.lists.repos.delete(repo)
    if (this.lists.search === null && !this.lists.repos.size && errors.length) throw errors[0]
    // 2. The details: of each pull request that is new, changed, still runs its checks, or was read long ago.
    const wanted = new Map()
    for (const e of [...(this.lists.search || []), ...[...this.lists.repos.values()].flat()]) {
      const had = wanted.get(e.key)
      wanted.set(e.key, had ? { ...had, ...e, via: [...new Set([...(had.via || []), e.via])] } : { ...e, via: [e.via] })
    }
    const now = this.now()
    const stale = [...wanted.values()].filter((e) => {
      const p = this.cache.get(e.key)
      if (!p) return true
      if (e.updatedAt && p.updatedAt !== e.updatedAt) return true
      if (e.head && p.head && e.head !== p.head) return true
      if (e.rollup && p.checks?.rollup && e.rollup !== p.checks.rollup) return true
      return now - p.readAt > (isDone(p) ? PR_DETAIL_MINUTES * 60e3 : this.seconds * 1000 - 5000)
    }).map((e) => e.key)
    for (let i = 0; i < stale.length; i += DETAIL_BATCH) {
      const keys = stale.slice(i, i + DETAIL_BATCH)
      try {
        const j = await this.gh(['api', 'graphql', '-f', `query=${detailsQuery(keys)}`])
        keys.forEach((k, n) => {
          const pr = normalizePr(j?.data?.[`p${n}`]?.pullRequest, this.now())
          if (pr) this.cache.set(k, pr)
        })
      } catch (e) { errors.push(e) }
    }
    for (const [k, p] of this.cache) {
      if (!wanted.has(k)) this.cache.delete(k)
      else p.via = wanted.get(k).via
    }
    this.read++
    this.error = errors.length ? ghError(errors[0]) : null
  }

  /** Reads one pull request again, now, before a merge: GitHub's answer, not the board's copy. */
  async readOne(key) {
    const j = await this.gh(['api', 'graphql', '-f', `query=${detailsQuery([key])}`])
    const pr = normalizePr(j?.data?.p0?.pullRequest, this.now())
    if (pr) { pr.via = this.cache.get(key)?.via || []; this.cache.set(key, pr) }
    return pr
  }

  /** Each pull request with its owner and job, ranked: the job's rank, then the oldest first. */
  list(sessions = []) {
    const { staleDays } = prSettingsOf(this.settings())
    const now = this.now()
    return [...this.cache.values()].map((pr) => {
      const owner = ownerOf(pr, sessions)
      const job = jobOf(pr, { me: this.me, owner, staleDays, now })
      return { ...pr, owner, job, mine: job.facts.mine, reviewers: this.reviewersOf(pr) }
    }).sort((a, b) => a.job.rank - b.job.rank || (a.createdAt || 0) - (b.createdAt || 0))
  }

  /** The people the person may ask to review a pull request: who reviewed the repository's newest merged ones, and this one, never its author or the person. */
  reviewersOf(pr) {
    const out = []
    for (const l of [...(this.lists.reviewers.get(pr.repo) || []), ...(pr.reviews || []).map((r) => r.login), ...(pr.requested || []).filter((r) => !String(r).startsWith('team:'))]) {
      if (!LOGIN.test(l) || lower(l) === lower(pr.author) || lower(l) === lower(this.me) || out.some((x) => lower(x) === lower(l)) || /\[bot\]$/.test(l)) continue
      out.push(l)
    }
    return out.slice(0, 10)
  }

  /** Where the reading stands, for the page: off, reading, ok or error, with the person's login and when it was read. */
  status() {
    const state = this.read ? (this.error ? 'partial' : 'ok') : this.error && !this.busy ? 'error' : 'reading'
    return { state, error: this.error, at: this.read ? this.at : null, me: this.me, reading: !!this.busy, repos: this.repos }
  }

  /** Everything for the /prs page. */
  view(sessions = []) {
    const list = this.list(sessions)
    const s = prSettingsOf(this.settings())
    return { ...this.status(), prs: list.map(strip), counts: countsOf(list), settings: s, events: this.events }
  }

  /** What the tower needs: the pull requests that need the person (at most `limit`), the counts and the notices. */
  boardView(sessions = [], limit = 6) {
    const list = this.list(sessions)
    const needs = list.filter((p) => p.job.needs)
    return { ...this.status(), needs: needs.slice(0, limit).map(strip), counts: countsOf(list), events: this.events }
  }

  /** After a read: a notice for each pull request that started to need the person, and the board's own tells. */
  afterRead(sessions) {
    const list = this.list(sessions)
    const now = this.now()
    const first = this.read <= 1 && !this.jobs.size
    for (const p of list) {
      const was = this.jobs.get(p.key)
      if (!first && p.job.needs && was !== p.job.id) this.events.push({ id: `${p.key}|${p.job.id}|${now}`, at: now, key: p.key, repo: p.repo, number: p.number, title: p.title, url: p.url, job: p.job.id, label: p.job.label, why: p.job.why })
    }
    this.jobs = new Map(list.map((p) => [p.key, p.job.id]))
    this.events = this.events.filter((e) => now - e.at < 3600e3).slice(-30)
    return this.autoTell(sessions, list)
  }

  // ---- the events told already, kept in a file so a restart never sends one twice
  told() {
    if (!this.toldMap) this.toldMap = (this.toldFile && readJson(this.toldFile)) || {}
    return this.toldMap
  }
  markTold(keys, how) {
    const m = this.told()
    for (const k of keys) m[k] = { at: this.now(), how }
    const all = Object.entries(m)
    if (all.length > 2000) this.toldMap = Object.fromEntries(all.sort((a, b) => a[1].at - b[1].at).slice(-1500))
    if (this.toldFile) { try { mkdirSync(join(this.toldFile, '..'), { recursive: true }); writeFileSync(this.toldFile, JSON.stringify(this.toldMap), { mode: 0o600 }) } catch {} }
  }
  /**
   * When the person turns a rule on, what is there now counts as seen: the board tells a session only about a
   * check that fails, or a comment that comes, after that.
   */
  baseline(kinds, sessions = []) {
    const keys = []
    for (const p of this.list(sessions)) if (p.owner && !p.owner.hub) for (const e of tellEvents(p, kinds, { me: this.me })) if (!this.told()[e.key]) keys.push(e.key)
    if (keys.length) this.markTold(keys, 'seen')
    return keys.length
  }

  /**
   * Tells each session that waits for its person about a new failing check or new review comments on its own pull
   * request, once per event, when the person turned that on. Never a session that works, never a merge. One message
   * per session per read: the failing checks first. Gives what was sent.
   */
  async autoTell(sessions = [], list = null) {
    const s = prSettingsOf(this.settings())
    if (!s.autoTell.checks && !s.autoTell.review) return []
    if (!this.tell) return []
    const told = this.told()
    const sent = []
    const done = new Set()
    for (const p of list || this.list(sessions)) {
      if (!p.owner || p.owner.hub || done.has(p.owner.id)) continue
      const events = tellEvents(p, s.autoTell, { me: this.me }).filter((e) => !told[e.key])
      if (!events.length) continue
      const session = sessions.find((x) => x.id === p.owner.id)
      if (!autoTellable(session)) continue
      const kind = events.some((e) => e.kind === 'checks') ? 'checks' : 'review'
      const job = kind === 'checks' ? 'fix' : 'answer'
      const text = await this.messageText(p, job)
      try { await this.tell(session, text, { auto: true }) } catch { continue }
      done.add(session.id)
      this.markTold(events.filter((e) => e.kind === kind).map((e) => e.key), 'auto')
      const entry = this.logEntry(p, { action: 'auto-tell', text, sent: true, auto: true })
      try { this.log(entry) } catch {}
      sent.push(entry)
    }
    return sent
  }

  /** The first error line of the first failing GitHub Actions check of a pull request, read once per job. */
  async errorLineOf(pr) {
    const c = (pr.checks?.failing || []).find((x) => x.job)
    if (!c) return null
    if (this.errorLines.has(c.job)) return this.errorLines.get(c.job)
    let line = null
    try { line = firstErrorLine(await this.text(['api', `repos/${pr.repo}/actions/jobs/${c.job}/logs`])) } catch {}
    this.errorLines.set(c.job, line)
    if (this.errorLines.size > 300) this.errorLines.delete(this.errorLines.keys().next().value)
    return line
  }
  async messageText(pr, job) {
    return prMessage(pr, { job, errorLine: job === 'fix' ? await this.errorLineOf(pr) : null })
  }

  /** The prepared message for the session that owns a pull request, for the page to show before it is sent. */
  async message(key, sessions = []) {
    const p = this.find(key, sessions)
    if (!p.owner) throw new Error('No session on the board works on this pull request.')
    const job = TELLABLE.has(p.job.id) ? p.job.id : p.job.facts.red ? 'fix' : p.job.facts.reviewOpen ? 'answer' : p.job.facts.conflicts || p.job.facts.behind ? 'rebase' : p.job.id
    return { key: p.key, job, text: await this.messageText(p, job), session: { id: p.owner.id, name: p.owner.name, canTell: p.owner.canTell, app: p.owner.app } }
  }

  /** A pull request of the board by its key, with its owner and job; a plain error for one the board does not show. */
  find(key, sessions = []) {
    if (!PR_KEY.test(String(key || ''))) throw new Error('That is not a pull request on the board.')
    const p = this.list(sessions).find((x) => x.key === key)
    if (!p) throw new Error('That pull request is not on the board any more: it may be merged or closed. Wait for the next read, or open it on GitHub.')
    return p
  }

  logEntry(p, { action, text = '', sent = false, auto = false }) {
    return { at: this.now(), kind: 'pr', action, repo: p.repo, number: p.number, title: p.title, url: p.url, job: p.job?.id || null, text: short(oneLine(text), 2000), sent, auto,
      id: p.owner?.id || null, name: p.owner?.name || null, project: p.owner?.project || null }
  }

  /**
   * One action on a pull request from the page, after the page's own confirm where it asks for one:
   *   merge { method, head } (only when GitHub says now that it is mergeable, approved where needed, and green),
   *   review { reviewer } (one of reviewersOf), rerun (the failed GitHub Actions runs), ready, close, and
   *   tell { text } (types the text into the owning session's tab). Each one writes a line in the decision log.
   */
  async act(body = {}, sessions = []) {
    const b = body && typeof body === 'object' ? body : {}
    const action = String(b.action || '')
    if (!PR_ACTIONS.includes(action) || action === 'auto-tell' || action === 'summon') throw new Error('That is not an action on a pull request.')
    let p = this.find(String(b.key || ''), sessions)
    const n = String(p.number)
    let sent = false
    if (action === 'merge') {
      const method = String(b.method || '')
      if (!['squash', 'merge', 'rebase'].includes(method)) throw new Error('The merge method is squash, merge or rebase.')
      // GitHub's own answer now, not the board's copy, which can be a minute old.
      const now = await this.readOne(p.key)
      if (!now) throw new Error('GitHub does not show this pull request any more.')
      p = { ...p, ...now, job: jobOf(now, { me: this.me, owner: p.owner, staleDays: prSettingsOf(this.settings()).staleDays }) }
      if (b.head && now.head !== b.head) throw new Error('New commits came in since the page showed it. Look at it again before you merge.')
      if (!now.canMerge) throw new Error('Your GitHub sign-in may not merge in this repository.')
      if (now.draft) throw new Error('It is a draft. Mark it ready first.')
      if (now.checks.fail || now.checks.running) throw new Error(now.checks.fail ? 'A check fails, so the board does not merge it.' : 'Checks still run. Merge when they pass.')
      if (now.mergeable !== 'MERGEABLE') throw new Error(now.mergeable === 'CONFLICTING' ? 'It has conflicts. Rebase it first.' : 'GitHub has not said yet that it can be merged. Try again in a minute.')
      if (!now.methods.includes(method)) throw new Error(`This repository does not allow ${method} merges.`)
      await this.write(['pr', 'merge', n, '-R', p.repo, `--${method}`, '--match-head-commit', now.head])
      this.cache.delete(p.key)
      return this.done(p, action, method, false)
    }
    if (action === 'review') {
      const who = String(b.reviewer || '')
      if (!LOGIN.test(who) || !this.reviewersOf(p).some((x) => lower(x) === lower(who))) throw new Error('Pick someone from the list of the repository\'s recent reviewers.')
      await this.write(['pr', 'edit', n, '-R', p.repo, '--add-reviewer', who])
      return this.done(p, action, who, false)
    }
    if (action === 'rerun') {
      const runs = [...new Set((p.checks.failing || []).map((c) => c.run).filter((x) => Number.isInteger(x)))]
      if (!runs.length) throw new Error('No failing check of this pull request runs on GitHub Actions, so the board cannot run it again.')
      for (const r of runs) await this.write(['run', 'rerun', String(r), '--failed', '-R', p.repo])
      return this.done(p, action, `${runs.length} ${runs.length === 1 ? 'run' : 'runs'}`, false)
    }
    if (action === 'ready') {
      if (!p.draft) throw new Error('It is not a draft.')
      await this.write(['pr', 'ready', n, '-R', p.repo])
      return this.done(p, action, '', false)
    }
    if (action === 'close') {
      if (!p.mine && !p.canMerge) throw new Error('Only its author, or someone who may merge in this repository, closes it.')
      await this.write(['pr', 'close', n, '-R', p.repo])
      this.cache.delete(p.key)
      return this.done(p, action, '', false)
    }
    // tell: the text the page showed in its confirm goes to the session that owns the pull request.
    if (!p.owner) throw new Error('No session on the board works on this pull request.')
    if (p.owner.hub) throw new Error('That session runs on the hub: tell it there.')
    const s = (sessions || []).find((x) => x.id === p.owner.id)
    if (!canTell(s)) throw new Error('The board types only into a tab where the agent is the program in front, so nothing was sent.')
    if (!this.tell) throw new Error('The board cannot type into a tab here.')
    const text = String(b.text ?? '')
    await this.tell(s, text, { auto: false })
    sent = true
    // What the session was told about counts as told, so the board does not tell it the same thing on its own.
    const kinds = { checks: p.job.facts.red, review: p.job.facts.reviewOpen }
    this.markTold(tellEvents(p, kinds, { me: this.me }).map((e) => e.key), 'person')
    return this.done(p, action, text, sent)
  }
  done(p, action, text, sent) {
    const entry = this.logEntry(p, { action, text, sent })
    try { this.log(entry) } catch {}
    // The next read comes at once, also when a read runs now, so the page shows what changed.
    this.at = 0
    if (this.busy) this.soon = true
    return entry
  }
}
/** The actions the decision log keeps for a pull request. */
export const PR_ACTIONS = ['merge', 'review', 'rerun', 'ready', 'close', 'tell', 'auto-tell', 'summon']
const strip = (p) => { const { facts, ...job } = p.job; return { ...p, job } }
function countsOf(list) {
  const byJob = Object.fromEntries(JOB_RULES.map((r) => [r.id, 0]))
  for (const p of list) byJob[p.job.id]++
  return { open: list.length, needs: list.filter((p) => p.job.needs).length, byJob }
}
/** Whether a file of told events exists, for a test. */
export const toldExists = (f) => existsSync(f)
