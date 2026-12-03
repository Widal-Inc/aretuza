// Tests for the pull requests of the sessions board (src/prs.mjs, src/ui/prs-view.js, src/ui/prs-actions.js and the
// /prs page): the job rules one by one, who owns a pull request, the first error line of a failed check, the message a
// session gets, the reads (the short list, then only the details that changed), the notices, the board's own tells
// (once per event, never while a session works), the actions and their decision log lines, the page's markup and its
// confirm before a merge or a message. GitHub is never called: a fake gh, a script on PATH, answers from made-up data.
// Run: node --test test/prs.test.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'aretuza-code-prs-test-'))
process.env.HOME = join(dir, 'home-folder')
process.env.ARETUZA_HOME = join(dir, 'home')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.ARETUZA_UI_SUMMARIES_PER_HOUR = '0'
process.env.ARETUZA_UI_CI = '0'
process.env.ARETUZA_UI_PRS = '1'
process.env.ARETUZA_UI_COURSES = '0'
process.env.ARETUZA_UI_HUB = '0'
process.env.ARETUZA_BOARD_ADDRESS = 'http://127.0.0.1:9'

// ---- the fake gh: answers GraphQL from made-up pull requests, prints a job's log, and writes down every call.
const bin = join(dir, 'bin')
mkdirSync(bin, { recursive: true })
const ghState = join(dir, 'gh-state.json')
const ghCalls = join(dir, 'gh-calls.jsonl')
writeFileSync(join(bin, 'gh'), `#!/usr/bin/env node
import('node:fs').then(({ readFileSync, appendFileSync }) => {
  const args = process.argv.slice(2)
  appendFileSync(${JSON.stringify(ghCalls)}, JSON.stringify(args) + '\\n')
  const st = JSON.parse(readFileSync(${JSON.stringify(ghState)}, 'utf8'))
  const out = (o) => { process.stdout.write(typeof o === 'string' ? o : JSON.stringify(o)); process.exit(0) }
  const fail = (m) => { process.stderr.write(m); process.exit(1) }
  if (st.fail && st.fail[args.slice(0, 2).join(' ')]) fail(st.fail[args.slice(0, 2).join(' ')])
  if (args[0] === 'api' && args[1] === 'graphql') {
    const q = args.find((a) => a.startsWith('query=')).slice(6)
    const light = (k) => { const p = st.prs[k]; return p && { number: p.number, updatedAt: p.updatedAt, repository: { nameWithOwner: p.repository.nameWithOwner } } }
    if (q.includes('search(')) out({ data: { viewer: { login: st.login }, mine: { nodes: (st.search.involves || []).map(light).filter(Boolean) }, asked: { nodes: (st.search.asked || []).map(light).filter(Boolean) } } })
    const data = {}
    if (q.includes(' open: pullRequests(')) {
      for (const m of q.matchAll(/r(\\d+): repository\\(owner: "([^"]+)", name: "([^"]+)"\\)/g)) {
        const repo = m[2] + '/' + m[3]
        const r = st.repos[repo]
        if (!r) { data['r' + m[1]] = null; continue }
        const open = Object.values(st.prs).filter((p) => p.repository.nameWithOwner === repo).map((p) => ({ number: p.number, updatedAt: p.updatedAt, headRefOid: p.headRefOid, commits: { nodes: [{ commit: { statusCheckRollup: { state: p.commits.nodes[0].commit.statusCheckRollup ? p.commits.nodes[0].commit.statusCheckRollup.state : null } } }] } }))
        data['r' + m[1]] = { nameWithOwner: repo, viewerPermission: r.permission, open: { nodes: open }, merged: { nodes: [{ latestReviews: { nodes: (r.reviewers || []).map((l) => ({ author: { login: l } })) } }] } }
      }
      out({ data })
    }
    for (const m of q.matchAll(/p(\\d+): repository\\(owner: "([^"]+)", name: "([^"]+)"\\) \\{ pullRequest\\(number: (\\d+)\\)/g)) data['p' + m[1]] = { pullRequest: st.prs[m[2] + '/' + m[3] + '#' + m[4]] || null }
    out({ data })
  }
  const job = args[0] === 'api' && (args[1] || '').match(/actions\\/jobs\\/(\\d+)\\/logs$/)
  if (job) out((st.logs || {})[job[1]] || '')
  out('done')
})
`)
chmodSync(join(bin, 'gh'), 0o755)
process.env.PATH = `${bin}:${process.env.PATH}`

const prs = await import('../src/prs.mjs')
const { JOB_RULES, PullRequests, actionsIds, autoTellable, detailsQuery, firstErrorLine, jobOf, normalizePr, ownerOf, prFacts, prMessage, prSettingsOf, reposQuery, ruleFor, searchQuery, tellEvents } = prs
const view = await import('../src/ui/prs-view.js')
const actions = await import('../src/ui/prs-actions.js')
const { decisionLogSheet, recentLog } = await import('../src/ui/decisions.js')

const NOW = Date.parse('2026-12-03T12:00:00Z')
const iso = (ms) => new Date(ms).toISOString()
const H = 3600e3, D = 864e5

/** A made-up pull request as GitHub's GraphQL gives it. */
function ghPr({ repo = 'acme/shop', number = 12, title = 'Retry payments on timeout', author = 'dev-a', draft = false, branch = 'fix/retry', base = 'main', head = 'abc1234def', created = NOW - 2 * D, updated = NOW - 2 * H,
  review = null, requested = [], reviews = [], threads = [], checks = [{ name: 'test', conclusion: 'SUCCESS' }], mergeable = 'MERGEABLE', mergeState = 'CLEAN', permission = 'WRITE', labels = [], methods = { squash: true, merge: true, rebase: false } } = {}) {
  return {
    number, title, url: `https://github.com/${repo}/pull/${number}`, isDraft: draft, createdAt: iso(created), updatedAt: iso(updated),
    author: { login: author }, headRefName: branch, baseRefName: base, headRefOid: head, headRepository: { nameWithOwner: repo },
    repository: { nameWithOwner: repo, viewerPermission: permission, squashMergeAllowed: methods.squash, mergeCommitAllowed: methods.merge, rebaseMergeAllowed: methods.rebase },
    reviewDecision: review, mergeable, mergeStateStatus: mergeState,
    labels: { nodes: labels.map((name) => ({ name })) }, assignees: { nodes: [] },
    reviewRequests: { nodes: requested.map((r) => ({ requestedReviewer: r.startsWith('team:') ? { __typename: 'Team', slug: r.slice(5) } : { __typename: 'User', login: r } })) },
    latestReviews: { nodes: reviews.map(([login, state, at = NOW - H]) => ({ author: { login }, state, submittedAt: iso(at) })) },
    reviewThreads: { nodes: threads.map((t, i) => ({ isResolved: !!t.resolved, path: t.path || 'src/pay.ts', line: t.line ?? 10, first: { nodes: [{ databaseId: 100 + i, author: { login: t.by || 'alice' }, body: t.body || 'Please handle the error here.', url: `https://github.com/${repo}/pull/${number}#discussion_r${100 + i}`, createdAt: iso(NOW - H) }] }, last: { nodes: [{ databaseId: t.lastId || 100 + i, author: { login: t.last || t.by || 'alice' }, createdAt: iso(NOW - H) }] } })) },
    commits: { nodes: [{ commit: { oid: head, statusCheckRollup: { state: checks.some((c) => /FAIL/.test(c.conclusion || '')) ? 'FAILURE' : checks.some((c) => !c.conclusion && !c.state) ? 'PENDING' : 'SUCCESS', contexts: { nodes: checks.map((c, i) => c.state ? { __typename: 'StatusContext', context: c.name, state: c.state, targetUrl: null, createdAt: iso(NOW - H) } : { __typename: 'CheckRun', name: c.name, status: c.conclusion ? 'COMPLETED' : 'IN_PROGRESS', conclusion: c.conclusion || null, detailsUrl: c.url ?? `https://github.com/${repo}/actions/runs/${700 + i}/job/${900 + i}`, startedAt: iso(c.at || NOW - H) }) } } } }] },
  }
}
const pr = (o = {}, now = NOW) => normalizePr(ghPr(o), now)
const job = (o, ctx = {}) => jobOf(pr(o), { me: 'dev-a', now: NOW, ...ctx }).id
const working = { id: 's1', name: 'shop', state: 'working' }
const waiting = { id: 's1', name: 'shop', state: 'yourturn' }

test('the job rules are a table of facts, ranked in the order of the jobs', () => {
  assert.deepEqual(JOB_RULES.map((r) => r.id), ['review', 'fix', 'answer', 'rebase', 'merge', 'ask-review', 'stale', 'waiting'])
  assert.deepEqual(JOB_RULES.map((r) => r.label), ['Review it', 'Fix the failing checks', 'Answer the review', 'Rebase', 'Merge', 'Ask for a review', 'Stale', 'Waiting on others'])
  assert.deepEqual(JOB_RULES.map((r) => r.rank), [1, 2, 3, 4, 5, 6, 7, 8])
  assert.deepEqual(JOB_RULES.filter((r) => r.needs).map((r) => r.id), ['review', 'fix', 'answer', 'rebase', 'merge', 'ask-review'], 'stale and waiting do not need you now')
  // With no fact true, only Waiting on others applies; each rule names only facts that prFacts gives.
  assert.equal(ruleFor({}).id, 'waiting')
  const known = Object.keys(prFacts(pr(), { me: 'dev-a' }))
  for (const r of JOB_RULES) for (const f of [...(r.all || []), ...(r.any || []), ...(r.none || [])]) assert.ok(known.includes(f), `${r.id} reads the fact ${f}`)
})

test('Review it: a review asked of you comes first, even on your own pull request with failing checks', () => {
  assert.equal(job({ author: 'bob', requested: ['dev-a'], review: 'REVIEW_REQUIRED' }), 'review')
  assert.equal(job({ author: 'bob', requested: ['DEV-A'] }), 'review', 'the login in any case')
  assert.equal(job({ requested: ['dev-a'], checks: [{ name: 'test', conclusion: 'FAILURE' }] }), 'review')
  assert.notEqual(job({ author: 'bob', requested: ['team:core'] }), 'review', 'a team is not you')
  assert.match(jobOf(pr({ author: 'bob', requested: ['dev-a'] }), { me: 'dev-a', now: NOW }).why, /You are asked to review it\. bob opened it/)
})

test('Fix the failing checks: yours, with a red check, unless its session works on it now', () => {
  const red = { checks: [{ name: 'test', conclusion: 'FAILURE' }, { name: 'lint', conclusion: 'SUCCESS' }, { name: 'build', conclusion: 'TIMED_OUT' }] }
  assert.equal(job(red), 'fix')
  assert.equal(job({ ...red, author: 'bot-x' }, { owner: waiting }), 'fix', 'a pull request a session of yours owns is yours')
  assert.equal(job({ ...red, author: 'bob' }), 'waiting', 'not yours: waiting on its author')
  const j = jobOf(pr(red), { me: 'dev-a', now: NOW })
  assert.equal(j.why, 'The check "test" fails, and 1 more check.')
  const w = jobOf(pr(red), { me: 'dev-a', owner: working, now: NOW })
  assert.equal(w.id, 'waiting')
  assert.equal(w.why, 'Its session shop works on it now.')
})

test('Answer the review: yours, with changes asked for or a comment where the reviewer spoke last', () => {
  assert.equal(job({ review: 'CHANGES_REQUESTED', reviews: [['alice', 'CHANGES_REQUESTED']] }), 'answer')
  assert.equal(job({ threads: [{ by: 'alice' }] }), 'answer')
  assert.equal(job({ threads: [{ by: 'alice', last: 'dev-a' }], requested: ['alice'] }), 'waiting', 'you answered last: it waits on the reviewer')
  assert.equal(job({ threads: [{ by: 'alice', resolved: true }], requested: ['alice'] }), 'waiting', 'a resolved thread asks nothing')
  const j = jobOf(pr({ review: 'CHANGES_REQUESTED', reviews: [['alice', 'CHANGES_REQUESTED']], threads: [{ by: 'alice' }, { by: 'carol' }] }), { me: 'dev-a', now: NOW })
  assert.equal(j.why, 'alice asked for changes, and 2 review comments wait for an answer, from alice and carol.')
})

test('Rebase: yours, with conflicts or behind a base that must be up to date', () => {
  assert.equal(job({ mergeable: 'CONFLICTING', mergeState: 'DIRTY' }), 'rebase')
  assert.equal(job({ mergeState: 'BEHIND' }), 'rebase')
  assert.equal(job({ author: 'bob', mergeable: 'CONFLICTING' }), 'waiting')
  assert.equal(jobOf(pr({ mergeable: 'CONFLICTING' }), { me: 'dev-a', now: NOW }).why, 'It has conflicts with main.')
})

test('Merge: approved and green and mergeable, not a draft, when you may merge, yours or not', () => {
  const ok = { review: 'APPROVED', reviews: [['alice', 'APPROVED']] }
  assert.equal(job(ok), 'merge')
  assert.equal(job({ ...ok, author: 'bob' }), 'merge', 'someone else\'s, and you may merge')
  assert.equal(job({ ...ok, permission: 'READ' }), 'waiting', 'you may not merge there')
  assert.match(jobOf(pr({ ...ok, permission: 'READ' }), { me: 'dev-a', now: NOW }).why, /waits on someone who may merge it/)
  assert.equal(job({ ...ok, draft: true }), 'waiting')
  assert.equal(job({ ...ok, checks: [{ name: 'test' }] }), 'waiting', 'a check still runs')
  assert.equal(job({ ...ok, mergeState: 'BLOCKED' }), 'waiting', 'a rule of the repository blocks it')
  assert.equal(job({ reviews: [['alice', 'APPROVED']] }), 'merge', 'no review required, and someone approved')
  assert.equal(jobOf(pr({ ...ok, checks: [{ name: 'a', conclusion: 'SUCCESS' }, { name: 'b', conclusion: 'SKIPPED' }] }), { me: 'dev-a', now: NOW }).why, 'Approved by alice, and all 2 checks pass.')
})

test('Ask for a review: yours and ready, green or still running, with nobody asked and no review', () => {
  assert.equal(job({}), 'ask-review')
  assert.equal(job({ requested: ['alice'] }), 'waiting')
  assert.match(jobOf(pr({ requested: ['alice', 'team:core'] }), { me: 'dev-a', now: NOW }).why, /It waits on a review from alice and team core\./)
  assert.equal(job({ draft: true }), 'waiting')
  assert.equal(jobOf(pr({ draft: true }), { me: 'dev-a', now: NOW }).why, 'It is a draft. Mark it ready when the work is done.')
})

test('Stale: yours with no activity for the days you set; someone else\'s waits on its author', () => {
  assert.equal(job({ requested: ['alice'], updated: NOW - 20 * D }), 'stale')
  assert.equal(job({ requested: ['alice'], updated: NOW - 20 * D }, { staleDays: 30 }), 'waiting')
  assert.equal(jobOf(pr({ requested: ['alice'], updated: NOW - 20 * D }), { me: 'dev-a', now: NOW }).why, 'No activity for 20 days. Close it, or update it.')
  assert.equal(job({ author: 'bob', updated: NOW - 40 * D }), 'waiting')
  assert.equal(jobOf(pr({ author: 'bob', requested: ['carol'] }), { me: 'dev-a', now: NOW }).why, 'It waits on its author, bob, and on a review from carol.')
  assert.equal(job({ checks: [{ name: 'test', conclusion: 'FAILURE' }], updated: NOW - 40 * D }), 'fix', 'a job to do still comes before stale')
})

test('a pull request belongs to the session whose log links it, else to one on its repository and branch', () => {
  const p = pr({ branch: 'fix/retry' })
  const s = (o) => ({ id: o.id, name: o.id, state: 'yourturn', repo: 'acme/shop', branch: 'fix/retry', lastAt: NOW, pid: 1, terminal: { app: 'Terminal' }, foreground: true, ...o })
  assert.equal(ownerOf(p, [s({ id: 'a' })]).id, 'a')
  assert.equal(ownerOf(p, [s({ id: 'a', repo: 'acme/other' })]), null, 'another repository')
  assert.equal(ownerOf(p, [s({ id: 'a', branch: 'main' })]), null, 'another branch')
  assert.equal(ownerOf(pr({ branch: 'main', base: 'main' }), [s({ id: 'a', branch: 'main' })]), null, 'a pull request from the base branch belongs to nobody by its branch')
  assert.equal(ownerOf(p, [s({ id: 'a', lastAt: NOW }), s({ id: 'b', branch: 'x', prs: [{ url: p.url }], lastAt: NOW - H })]).id, 'b', 'a link wins over a branch')
  assert.equal(ownerOf(p, [s({ id: 'a', state: 'ended', lastAt: NOW }), s({ id: 'b', lastAt: NOW - H })]).id, 'b', 'one that runs wins over one that ended')
  assert.equal(ownerOf(p, [{ id: 'hub:1', hub: true, name: 'coder', state: 'working', work: p.url }]).hub, true, 'a hub session whose work is the pull request')
  const o = ownerOf(p, [s({ id: 'a' })])
  assert.equal(o.canTell, true)
  assert.equal(ownerOf(p, [s({ id: 'a', foreground: false })]).canTell, false, 'a shell in front: the board does not type')
})

test('GitHub\'s answer becomes the board\'s shape: the newest run of each check, failing ones with their run and job, open threads only', () => {
  const p = pr({ checks: [{ name: 'test', conclusion: 'FAILURE', at: NOW - 2 * H }, { name: 'test', conclusion: 'SUCCESS', at: NOW - H }, { name: 'lint', conclusion: 'FAILURE' }, { name: 'deploy', state: 'PENDING' }, { name: 'ext', conclusion: 'FAILURE', url: 'https://ci.example.com/1' }],
    threads: [{ by: 'alice' }, { by: 'bob', resolved: true }], requested: ['alice', 'team:core'], methods: { squash: false, merge: true, rebase: true } })
  assert.deepEqual({ pass: p.checks.pass, fail: p.checks.fail, running: p.checks.running, total: p.checks.total }, { pass: 1, fail: 2, running: 1, total: 4 })
  assert.deepEqual(p.checks.failing.map((c) => [c.name, c.run, c.job]), [['lint', 702, 902], ['ext', null, null]])
  assert.equal(p.threads.length, 1)
  assert.deepEqual(p.requested, ['alice', 'team:core'])
  assert.deepEqual(p.methods, ['merge', 'rebase'])
  assert.deepEqual(actionsIds('https://github.com/acme/shop/actions/runs/55/job/66'), { run: 55, job: 66 })
  assert.equal(normalizePr(null), null)
  assert.equal(normalizePr({ number: 1 }), null)
})

test('the queries ask only for repositories with plain names, and the searches use @me', () => {
  assert.match(searchQuery(), /involves:@me sort:updated-desc/)
  assert.match(searchQuery(), /review-requested:@me/)
  const q = reposQuery(['acme/shop', 'evil"/x', 'acme/web'])
  assert.match(q, /r0: repository\(owner: "acme", name: "shop"\)/)
  assert.match(q, /r1: repository\(owner: "acme", name: "web"\)/)
  assert.doesNotMatch(q, /evil/)
  assert.match(detailsQuery(['acme/shop#12', 'nope']), /p0: repository\(owner: "acme", name: "shop"\) \{ pullRequest\(number: 12\) \{ \.\.\.P \} \}/)
})

test('the first error line of a failed check skips the exit code line, the timestamps and lines that say nothing failed', () => {
  const log = [
    '2026-12-03T10:00:00.1234567Z ##[group]Run npm test',
    '2026-12-03T10:00:01.0000000Z > node --test',
    '2026-12-03T10:00:02.0000000Z # fail 0',
    '2026-12-03T10:00:03.0000000Z npm warn deprecated something failed',
    '2026-12-03T10:00:04.0000000Z \u001b[31mnot ok 3 - retries three times\u001b[0m',
    '2026-12-03T10:00:05.0000000Z AssertionError: Expected 3, got 4',
    '2026-12-03T10:00:06.0000000Z ##[error]Process completed with exit code 1.',
  ].join('\n')
  assert.equal(firstErrorLine(log), 'not ok 3 - retries three times')
  assert.equal(firstErrorLine('x\n2026-12-03T10:00:00Z ##[error]src/a.ts(3,1): error TS2304: Cannot find name \'y\'.\n##[error]Process completed with exit code 2.'), 'src/a.ts(3,1): error TS2304: Cannot find name \'y\'.')
  assert.equal(firstErrorLine('all good\n0 failed\n##[error]Process completed with exit code 1.'), null)
  assert.equal(firstErrorLine('FAIL src/pay.test.ts').length <= 200, true)
  assert.equal(firstErrorLine(`Error: ${'x'.repeat(400)}`).length, 200)
})

test('the message for a session names the pull request, the failing check and its first error, or the comments to answer, on one line', () => {
  const red = pr({ checks: [{ name: 'test', conclusion: 'FAILURE' }, { name: 'lint', conclusion: 'FAILURE' }] })
  assert.equal(prMessage(red, { job: 'fix', errorLine: 'AssertionError: Expected 3, got 4' }), 'Pull request 12 (acme/shop): the check "test" fails with: AssertionError: Expected 3, got 4. The checks "lint" fail too. Fix it, run the check here first, and push.')
  assert.equal(prMessage(pr({ checks: [{ name: 'test', conclusion: 'FAILURE' }] }), { job: 'fix' }), 'Pull request 12 (acme/shop): the check "test" fails. Fix it, run the check here first, and push.')
  const rev = pr({ reviews: [['alice', 'CHANGES_REQUESTED']], threads: [{ by: 'alice', path: 'src/pay.ts', line: 40, body: 'Handle the timeout.\nAnd log it.' }] })
  assert.equal(prMessage(rev, { job: 'answer' }), 'Pull request 12 (acme/shop): alice asked for changes. Address these open review comments: 1. src/pay.ts line 40, alice: "Handle the timeout. And log it." Then push, and answer each comment.')
  assert.match(prMessage(pr({ mergeable: 'CONFLICTING' }), { job: 'rebase' }), /has conflicts with main, or is behind it\. Rebase it on main/)
  const long = pr({ threads: Array.from({ length: 9 }, (_, i) => ({ by: 'alice', body: 'y'.repeat(400), line: i })) })
  const m = prMessage(long, { job: 'answer' })
  assert.ok(m.length <= 2000 && !/[\n\r]/.test(m), 'one line that fits the message path')
  assert.match(m, /And 4 more on GitHub\./)
})

test('the settings: the board\'s own tells are off until turned on, and stale is 14 days', () => {
  assert.deepEqual(prSettingsOf(undefined), { autoTell: { checks: false, review: false }, staleDays: 14 })
  assert.deepEqual(prSettingsOf({ autoTell: { checks: true, review: 'yes' }, staleDays: 7 }), { autoTell: { checks: true, review: false }, staleDays: 7 })
  assert.equal(prSettingsOf({ staleDays: 0 }).staleDays, 14)
  assert.equal(prSettingsOf({ staleDays: 2.5 }).staleDays, 14)
})

// ---- the reads, with a gh that answers from a list in this test
function fakeGh(state) {
  const calls = []
  const gh = async (args) => {
    const q = args.find((a) => a.startsWith('query=')).slice(6)
    calls.push(q.includes('search(') ? 'search' : q.includes(' open: pullRequests(') ? 'repos' : `details:${[...q.matchAll(/pullRequest\(number: (\d+)\)/g)].map((m) => m[1]).join(',')}`)
    if (state.fail) throw Object.assign(new Error('HTTP 502'), { stderr: 'HTTP 502' })
    const light = (p) => ({ number: p.number, updatedAt: p.updatedAt, repository: { nameWithOwner: p.repository.nameWithOwner } })
    if (q.includes('search(')) return { data: { viewer: { login: 'dev-a' }, mine: { nodes: state.prs.filter((p) => p.involves).map(light) }, asked: { nodes: [] } } }
    const data = {}
    if (q.includes(' open: pullRequests(')) {
      for (const m of q.matchAll(/r(\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\)/g)) {
        const repo = `${m[2]}/${m[3]}`
        data[`r${m[1]}`] = { nameWithOwner: repo, open: { nodes: state.prs.filter((p) => p.repository.nameWithOwner === repo).map((p) => ({ number: p.number, updatedAt: p.updatedAt, headRefOid: p.headRefOid, commits: p.commits })) }, merged: { nodes: [{ latestReviews: { nodes: [{ author: { login: 'alice' } }, { author: { login: 'carol' } }, { author: { login: 'alice' } }] } }] } }
      }
      return { data }
    }
    for (const m of q.matchAll(/p(\d+): repository\(owner: "([^"]+)", name: "([^"]+)"\) \{ pullRequest\(number: (\d+)\)/g)) data[`p${m[1]}`] = { pullRequest: state.prs.find((p) => p.repository.nameWithOwner === `${m[2]}/${m[3]}` && p.number === Number(m[4])) || null }
    return { data }
  }
  return { gh, calls }
}

test('a read takes the short list first, then the details of only what is new, changed or still runs its checks', async () => {
  let now = NOW
  const state = { prs: [ghPr({ number: 1 }), ghPr({ number: 2, checks: [{ name: 'test' }] }), Object.assign(ghPr({ repo: 'other/lib', number: 7, author: 'bob', requested: ['dev-a'] }), { involves: true })] }
  const { gh, calls } = fakeGh(state)
  const p = new PullRequests({ gh, now: () => now })
  const sessions = [{ id: 's1', repo: 'acme/shop', branch: 'fix/retry', state: 'yourturn' }]
  await p.refresh(sessions)
  assert.deepEqual(calls, ['search', 'repos', 'details:7,1,2'])
  assert.equal(p.me, 'dev-a')
  assert.deepEqual(p.list(sessions).map((x) => [x.key, x.job.id]), [['other/lib#7', 'review'], ['acme/shop#1', 'ask-review'], ['acme/shop#2', 'ask-review']])
  assert.deepEqual(p.reviewersOf(p.cache.get('acme/shop#1')), ['alice', 'carol'], 'the repository\'s recent reviewers, the most often first')
  // Within the time of a read, nothing is asked again.
  calls.length = 0
  assert.equal(p.refresh(sessions), null)
  // A minute and a half later: only the pull request whose checks still run.
  now += 91e3
  await p.refresh(sessions)
  assert.deepEqual(calls, ['search', 'repos', 'details:2'])
  // A pull request that changed is read again; one that is gone leaves the list.
  calls.length = 0
  now += 91e3
  state.prs[0].updatedAt = iso(now)
  state.prs[1].commits.nodes[0].commit.statusCheckRollup.contexts.nodes[0] = { __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS', startedAt: iso(now) }
  state.prs[1].commits.nodes[0].commit.statusCheckRollup.state = 'SUCCESS'
  state.prs.splice(2, 1)
  await p.refresh(sessions, { force: true })
  assert.deepEqual(calls, ['search', 'repos', 'details:1,2'])
  assert.deepEqual([...p.cache.keys()].sort(), ['acme/shop#1', 'acme/shop#2'])
  // GitHub fails: the board keeps what it had and says so.
  state.fail = true
  await p.refresh(sessions, { force: true })
  assert.equal(p.status().state, 'partial')
  assert.match(p.status().error, /GitHub was slow to answer/)
  assert.equal(p.cache.size, 2)
})

test('a notice when a pull request starts to need you, never on the first read', async () => {
  let now = NOW
  const state = { prs: [ghPr({ number: 1, requested: ['alice'] })] }
  const { gh } = fakeGh(state)
  const p = new PullRequests({ gh, now: () => now })
  const ss = [{ id: 's1', repo: 'acme/shop', branch: 'other', state: 'yourturn' }]
  await p.refresh(ss)
  assert.deepEqual(p.events, [])
  state.prs.push(ghPr({ number: 2, checks: [{ name: 'test', conclusion: 'FAILURE' }] }))
  state.prs[0].updatedAt = iso(now + 1)
  state.prs[0].reviewDecision = 'CHANGES_REQUESTED'
  state.prs[0].latestReviews.nodes = [{ author: { login: 'alice' }, state: 'CHANGES_REQUESTED', submittedAt: iso(now) }]
  now += 91e3
  await p.refresh(ss)
  assert.deepEqual(p.events.map((e) => [e.key, e.job, e.label]), [['acme/shop#2', 'fix', 'Fix the failing checks'], ['acme/shop#1', 'answer', 'Answer the review']])
  // The same job again is no new notice.
  now += 91e3
  await p.refresh(ss, { force: true })
  assert.equal(p.events.length, 2)
  const n = view.noticeOf(p.events[0])
  assert.equal(n.title, 'Pull request 2 needs you: Fix the failing checks')
  assert.match(n.body, /^acme\/shop: Retry payments on timeout\. The check "test" fails\./)
})

test('the board tells a session about its pull request on its own only when turned on, once per check run, and never while it works', async () => {
  let now = NOW
  const settings = { autoTell: { checks: false, review: false } }
  const state = { prs: [ghPr({ number: 3, branch: 'fix/retry', checks: [{ name: 'test', conclusion: 'FAILURE' }] })] }
  const { gh } = fakeGh(state)
  const told = [], logged = []
  const session = { id: 's1', name: 'shop', repo: 'acme/shop', branch: 'fix/retry', state: 'yourturn', pid: 4242, terminal: { app: 'Terminal' }, foreground: true }
  const p = new PullRequests({ gh, now: () => now, settings: () => settings, tell: async (s, text, o) => told.push({ id: s.id, text, auto: o.auto }), log: (e) => logged.push(e), toldFile: join(dir, 'told-1.json'),
    text: async (args) => (args[1] === 'repos/acme/shop/actions/jobs/900/logs' ? 'Error: payment retried 4 times' : '') })
  await p.refresh([session])
  assert.equal(told.length, 0, 'off by default')
  settings.autoTell.checks = true
  assert.deepEqual(await p.autoTell([{ ...session, state: 'working' }]), [], 'never a session that works')
  assert.deepEqual(await p.autoTell([{ ...session, foreground: false }]), [], 'never a tab with a shell in front')
  assert.deepEqual(await p.autoTell([{ ...session, state: 'background' }]), [], 'never one that waits on its own work')
  const sent = await p.autoTell([session])
  assert.equal(sent.length, 1)
  assert.deepEqual(told, [{ id: 's1', auto: true, text: 'Pull request 3 (acme/shop): the check "test" fails with: Error: payment retried 4 times. Fix it, run the check here first, and push.' }])
  assert.deepEqual(logged.map((e) => [e.kind, e.action, e.repo, e.number, e.sent, e.auto, e.id]), [['pr', 'auto-tell', 'acme/shop', 3, true, true, 's1']])
  // Never twice for the same check run, also after a restart of the board.
  assert.deepEqual(await p.autoTell([session]), [])
  const again = new PullRequests({ gh, now: () => now, settings: () => settings, tell: async () => told.push('again'), toldFile: join(dir, 'told-1.json') })
  await again.refresh([session])
  assert.equal(told.length, 1)
  // The check runs again and fails again: a new run is a new event.
  state.prs[0].commits.nodes[0].commit.statusCheckRollup.contexts.nodes[0].detailsUrl = 'https://github.com/acme/shop/actions/runs/701/job/950'
  state.prs[0].updatedAt = iso(now + 1)
  now += 91e3
  await p.refresh([session])
  assert.equal(told.length, 2)
  // New review comments, with that rule on.
  settings.autoTell.review = true
  state.prs[0].reviewThreads.nodes = ghPr({ threads: [{ by: 'alice', body: 'Log the retry.' }] }).reviewThreads.nodes
  state.prs[0].updatedAt = iso(now + 2)
  now += 91e3
  await p.refresh([session])
  assert.equal(told.length, 3)
  assert.match(told[2].text, /Address these open review comments: 1\. src\/pay\.ts line 10, alice: "Log the retry\."/)
  assert.equal(autoTellable({ ...session, hub: true }), false)
})

test('turning a rule on counts what is there now as seen', async () => {
  const settings = { autoTell: { checks: false, review: false } }
  const { gh } = fakeGh({ prs: [ghPr({ number: 4, checks: [{ name: 'test', conclusion: 'FAILURE' }] })] })
  const told = []
  const session = { id: 's1', repo: 'acme/shop', branch: 'fix/retry', state: 'yourturn', pid: 1, terminal: { app: 'Terminal' }, foreground: true }
  const p = new PullRequests({ gh, now: () => NOW, settings: () => settings, tell: async (s, t) => told.push(t), toldFile: join(dir, 'told-2.json') })
  await p.refresh([session])
  assert.equal(p.baseline({ checks: true }, [session]), 1)
  settings.autoTell.checks = true
  assert.deepEqual(await p.autoTell([session]), [])
  assert.deepEqual(tellEvents(p.list([session])[0], { checks: true }), [{ kind: 'checks', key: 'check:acme/shop#4:job900' }])
})

test('the actions: a merge asks GitHub again and merges only green, mergeable and at the commit shown; each writes a line in the log', async () => {
  const state = { prs: [ghPr({ number: 5, review: 'APPROVED', reviews: [['alice', 'APPROVED']] }), ghPr({ number: 6, draft: true }), ghPr({ number: 8, checks: [{ name: 'test', conclusion: 'FAILURE' }] })] }
  const { gh } = fakeGh(state)
  const writes = [], logged = [], told = []
  const session = { id: 's1', name: 'shop', repo: 'acme/shop', branch: 'fix/retry', state: 'yourturn', pid: 1, terminal: { app: 'iTerm2' }, foreground: true }
  const p = new PullRequests({ gh, now: () => NOW, write: async (args) => { writes.push(args.join(' ')); return '' }, log: (e) => logged.push(e), tell: async (s, t) => told.push([s.id, t]), toldFile: join(dir, 'told-3.json') })
  await p.refresh([{ id: 'other', repo: 'acme/shop', branch: 'main', state: 'working' }])
  await assert.rejects(p.act({ key: 'acme/shop#5', action: 'merge', method: 'octopus' }, []), /squash, merge or rebase/)
  await assert.rejects(p.act({ key: 'acme/shop#5', action: 'merge', method: 'rebase', head: 'abc1234def' }, []), /does not allow rebase merges/)
  await assert.rejects(p.act({ key: 'acme/shop#5', action: 'merge', method: 'squash', head: 'old' }, []), /New commits came in/)
  // A check failed since the board's last read: GitHub's answer now counts.
  state.prs[0].commits.nodes[0].commit.statusCheckRollup.contexts.nodes = [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: null, startedAt: iso(NOW) }]
  await assert.rejects(p.act({ key: 'acme/shop#5', action: 'merge', method: 'squash', head: 'abc1234def' }, []), /A check fails, so the board does not merge it/)
  state.prs[0].commits.nodes[0].commit.statusCheckRollup.contexts.nodes = [{ __typename: 'CheckRun', name: 'test', status: 'COMPLETED', conclusion: 'SUCCESS', detailsUrl: null, startedAt: iso(NOW) }]
  state.prs[0].mergeable = 'UNKNOWN'
  await assert.rejects(p.act({ key: 'acme/shop#5', action: 'merge', method: 'squash', head: 'abc1234def' }, []), /has not said yet/)
  state.prs[0].mergeable = 'MERGEABLE'
  assert.equal(writes.length, 0, 'nothing ran on GitHub yet')
  const m = await p.act({ key: 'acme/shop#5', action: 'merge', method: 'squash', head: 'abc1234def' }, [])
  assert.deepEqual(writes, ['pr merge 5 -R acme/shop --squash --match-head-commit abc1234def'])
  assert.deepEqual([m.kind, m.action, m.text, m.repo, m.number], ['pr', 'merge', 'squash', 'acme/shop', 5])
  assert.equal(p.cache.has('acme/shop#5'), false, 'merged: it leaves the list')
  // Request review: only someone from the list.
  await assert.rejects(p.act({ key: 'acme/shop#6', action: 'review', reviewer: 'mallory' }, []), /recent reviewers/)
  await p.act({ key: 'acme/shop#6', action: 'review', reviewer: 'carol' }, [])
  await p.act({ key: 'acme/shop#6', action: 'ready' }, [])
  await assert.rejects(p.act({ key: 'acme/shop#8', action: 'ready' }, []), /not a draft/)
  await p.act({ key: 'acme/shop#8', action: 'rerun' }, [])
  await p.act({ key: 'acme/shop#6', action: 'close' }, [])
  assert.deepEqual(writes.slice(1), ['pr edit 6 -R acme/shop --add-reviewer carol', 'pr ready 6 -R acme/shop', 'run rerun 700 --failed -R acme/shop', 'pr close 6 -R acme/shop'])
  // Tell the session: only to the session that owns it, and only into its tab with the agent in front.
  await assert.rejects(p.act({ key: 'acme/shop#8', action: 'tell', text: 'x' }, []), /No session on the board works on this pull request/)
  await assert.rejects(p.act({ key: 'acme/shop#8', action: 'tell', text: 'x' }, [{ ...session, foreground: false }]), /types only into a tab where the agent is the program in front/)
  const msg = await p.message('acme/shop#8', [session])
  assert.deepEqual([msg.job, msg.session.name, msg.session.app], ['fix', 'shop', 'iTerm2'])
  await p.act({ key: 'acme/shop#8', action: 'tell', text: msg.text }, [session])
  assert.deepEqual(told, [['s1', msg.text]])
  assert.ok(p.told()['check:acme/shop#8:job900'], 'told by the person: the board does not tell it the same on its own')
  assert.deepEqual(logged.map((e) => [e.action, e.number, e.sent]), [['merge', 5, false], ['review', 6, false], ['ready', 6, false], ['rerun', 8, false], ['close', 6, false], ['tell', 8, true]])
  await assert.rejects(p.act({ key: 'acme/shop#999', action: 'close' }, []), /not on the board any more/)
  // After an action the next read comes at once, also when a read ran during it.
  assert.equal(p.at, 0)
  p.at = NOW
  const reading = p.refresh([], { force: true })
  await p.act({ key: 'acme/shop#8', action: 'rerun' }, [])
  await reading
  assert.equal(p.at, 0, 'the read that ran does not push the next one back')
  await assert.rejects(p.act({ key: 'acme/shop#8', action: 'auto-tell' }, []), /not an action/)
})

test('the page\'s rows: what it is, the job and why, the facts, and only the actions that fit', () => {
  const base = { ...pr({ review: 'APPROVED', reviews: [['alice', 'APPROVED']], labels: ['payments'] }), mine: true, reviewers: ['alice', 'carol'] }
  const withJob = (p, ctx = {}) => ({ ...p, job: jobOf(p, { me: 'dev-a', now: NOW, ...ctx }) })
  const merge = withJob(base)
  assert.deepEqual(view.actionsOf(merge).map((a) => a.act), ['merge', 'review', 'summon-judge', 'close'])
  assert.equal(view.actionsOf(merge).find((a) => a.act === 'merge').primary, true)
  const row = view.prRow(merge)
  assert.match(row, /<a class="pr-num" href="https:\/\/github\.com\/acme\/shop\/pull\/12"[^>]*>acme\/shop #12<\/a>/)
  assert.match(row, /<b class="pr-job-name">Merge<\/b> <span class="pr-why">Approved by alice, and its one check passes\.<\/span>/)
  assert.match(row, /<select data-pr-method="acme\/shop#12"><option value="squash">Squash and merge<\/option><option value="merge">Merge commit<\/option><\/select>/)
  assert.match(row, /<span class="pr-label">payments<\/span>/)
  // Red: no Merge, but Run failed checks again and the Builder; a session that owns it gets Tell the session.
  const red = withJob({ ...pr({ checks: [{ name: 'test', conclusion: 'FAILURE' }] }), mine: true, reviewers: [] }, { owner: { id: 's1', name: 'shop', state: 'yourturn', canTell: true } })
  red.owner = { id: 's1', name: 'shop', state: 'yourturn', canTell: false }
  const acts = view.actionsOf(red)
  assert.deepEqual(acts.map((a) => a.act), ['tell', 'rerun', 'summon-judge', 'summon-builder', 'close'])
  assert.equal(acts[0].off, view.NO_TAB, 'Tell is off with the reason when the board cannot type into its tab')
  assert.match(view.prRow(red), /<button type="button" class="primary" data-pr-act="tell" data-pr="acme\/shop#12" disabled title="The board types only/)
  assert.match(view.prRow(red), /Failing: <a href="https:\/\/github\.com\/acme\/shop\/actions\/runs\/700\/job\/900"/)
  assert.match(view.prRow(red), /<span class="pr-owner">session shop, waits for you<\/span>/)
  // A title that holds markup stays text.
  assert.match(view.prRow({ ...merge, title: '<img src=x onerror=alert(1)>' }), /&lt;img src=x onerror=alert\(1\)&gt;/)
  // Not yours, may not merge: only the Judge.
  const theirs = withJob({ ...pr({ author: 'bob', permission: 'READ' }), mine: false, reviewers: ['alice'] })
  assert.deepEqual(view.actionsOf(theirs).map((a) => a.act), ['summon-judge'])
  // Green and mergeable, but nobody approved it: no Merge button, also where you may merge.
  const unapproved = withJob({ ...pr({ author: 'bob', requested: ['dev-a'] }), mine: false, reviewers: [] })
  assert.equal(unapproved.job.id, 'review')
  assert.ok(!view.actionsOf(unapproved).some((a) => a.act === 'merge'))
})

test('the page groups by job in the board\'s order, filters by repository and by search, and says what it waits for', () => {
  const list = [
    { ...pr({ number: 1 }), job: { id: 'waiting', label: 'Waiting on others', why: 'x' } },
    { ...pr({ number: 2, title: 'Add CSV export' }), job: { id: 'fix', label: 'Fix the failing checks', why: 'y' } },
    { ...pr({ repo: 'acme/web', number: 3, author: 'carol' }), job: { id: 'review', label: 'Review it', why: 'z' } },
  ]
  assert.deepEqual(view.groupsOf(list).map((g) => [g.id, g.items.length]), [['review', 1], ['fix', 1], ['waiting', 1]])
  assert.deepEqual(view.filterPrs(list, { repo: 'acme/shop' }).map((p) => p.number), [1, 2])
  assert.deepEqual(view.filterPrs(list, { q: 'csv' }).map((p) => p.number), [2])
  assert.deepEqual(view.filterPrs(list, { q: 'carol' }).map((p) => p.number), [3])
  assert.deepEqual(view.filterPrs(list, { q: '#3' }).map((p) => p.number), [3])
  const html = view.prsList({ state: 'ok', prs: list }, {})
  assert.ok(html.indexOf('Review it') < html.indexOf('Fix the failing checks') && html.indexOf('Fix the failing checks') < html.indexOf('Waiting on others'))
  assert.match(view.prsList({ state: 'ok', prs: list }, { q: 'nothing' }), /No pull request matches “nothing”/)
  assert.match(view.prsList({ state: 'reading', prs: [] }), /Reading your pull requests/)
  assert.match(view.prsList({ state: 'error', error: 'Sign in to GitHub with gh auth login to see your pull requests.', prs: [] }), /gh auth login/)
  assert.deepEqual(view.reposOf(list), [{ repo: 'acme/shop', n: 2 }, { repo: 'acme/web', n: 1 }])
  assert.match(view.settingsBlock({ autoTell: { checks: true }, staleDays: 7 }), /<input type="checkbox" data-pr-setting="checks" checked>/)
  assert.match(view.settingsBlock({ autoTell: { checks: true }, staleDays: 7 }), /<option value="7" selected>7 days<\/option>/)
})

test('the tower\'s floor shows only what needs you, at most five, with a link to the page; nothing when pull requests are off', () => {
  const needs = Array.from({ length: 7 }, (_, i) => ({ ...pr({ number: i + 1 }), job: { id: 'review', label: 'Review it', why: 'You are asked to review it.', needs: true }, owner: null }))
  const html = view.prFloor({ state: 'ok', needs, counts: { open: 12, needs: 7 } })
  assert.match(html, /<h2 class="sign" id="prs-sign">Pull requests <b>7<\/b><\/h2>/)
  assert.equal((html.match(/class="note pr-note/g) || []).length, 5)
  assert.match(html, /The 5 most urgent of 7\./)
  assert.match(html, /<a class="board-all" href="\/prs">All pull requests \(12\)<\/a>/)
  assert.match(html, /href="\/prs#pr-acme-shop-1">Open on the page<\/a>/)
  assert.match(html, /<p class="pr-note-job">Review it<\/p>/)
  assert.match(html, /<a class="button-link pr-go" href="https:\/\/github\.com\/acme\/shop\/pull\/1\/files"[^>]*>Review on GitHub<\/a>/)
  const m = { ...pr({ review: 'APPROVED' }), job: { id: 'merge', label: 'Merge', why: 'w', needs: true }, mine: true, reviewers: [] }
  assert.equal(view.floorAction(m), '<button type="button" data-pr-act="merge" data-pr="acme/shop#12">Merge</button>', 'Merge on the floor, with the confirm naming the method')
  assert.match(view.prFloor({ state: 'ok', needs: [], counts: { open: 3, needs: 0 } }), /No pull request needs you\. 3 are open\./)
  assert.equal(view.prFloor({ state: 'off' }), '')
  assert.equal(view.prFloor({ state: 'reading', needs: [], counts: { open: 0 } }), '')
  assert.match(view.prFloor({ state: 'ok', needs, counts: { open: 12, needs: 7 } }, { search: 'nothing' }), /No pull request that needs you matches the search\./)
})

test('a merge, a close and a message ask first in the page\'s own dialog, which names the repository, the number, the method and the exact text', () => {
  const p = { ...pr({ number: 41 }), reviewers: [] }
  const q = actions.mergeQuestion(p, 'squash')
  assert.equal(q.title, 'Merge acme/shop #41?')
  assert.match(q.lead, /^acme\/shop, pull request 41: “Retry payments on timeout”, fix\/retry into main, with squash\.$/)
  assert.match(q.note, /its newest commit is still abc1234/)
  assert.equal(q.yes, 'Merge with squash')
  assert.equal(actions.closeQuestion(p).danger, true)
  const t = actions.tellQuestion(p, { text: 'Pull request 41 (acme/shop): the check "test" fails.', session: { name: 'shop', app: 'Terminal' } })
  assert.equal(t.text, 'Pull request 41 (acme/shop): the check "test" fails.')
  assert.match(t.lead, /typed into its Terminal tab and sent with Return/)
  assert.equal(actions.folderFor({ ...p, owner: null }, [{ repo: 'acme/shop', cwd: '/work/shop' }]), '/work/shop')
  // No window of the browser anywhere in the new page code: only the page's own dialog.
  for (const f of ['prs.js', 'prs-view.js', 'prs-actions.js']) {
    const code = readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')
    assert.doesNotMatch(code, /(^|[^\w.$])(window\.)?(confirm|alert|prompt)\s*\(/m, `${f} calls a window of the browser`)
  }
  assert.match(readFileSync(new URL('../src/ui/prs-actions.js', import.meta.url), 'utf8'), /askToConfirm\(mergeQuestion/)
})

test('the decision log shows what was done to a pull request', () => {
  const e = { at: NOW, kind: 'pr', action: 'merge', repo: 'acme/shop', number: 5, title: 'Retry <payments>', url: 'https://github.com/acme/shop/pull/5', text: 'squash', id: 's1', name: 'shop' }
  const html = decisionLogSheet({ decisions: [e, { ...e, action: 'auto-tell', text: 'Pull request 5: fix it.' }], total: 2 }, { now: NOW })
  assert.match(html, /<b>acme\/shop #5<\/b> <a href="https:\/\/github\.com\/acme\/shop\/pull\/5"[^>]*>Retry &lt;payments&gt;<\/a> <span>shop<\/span>/)
  assert.match(html, /<b>Merged<\/b><span class="log-text">squash<\/span>/)
  assert.match(html, /<b>Told the session on its own<\/b>/)
  assert.match(html, /on GitHub/)
  assert.match(recentLog([e]), /Pull request 5, Retry &lt;payments&gt;/)
})

// ---- the board's server, with the fake gh on PATH
test('the server reads pull requests with gh, serves /prs, runs an action through gh after the checks, and logs it', async () => {
  const { startUi, readDecisions, usePullRequests, board } = await import('../src/ui.mjs')
  // A session of this test's own process, in a git folder whose remote is acme/shop, on the branch fix/retry.
  const cwd = join(dir, 'shop')
  mkdirSync(cwd, { recursive: true })
  execFileSync('git', ['init', '-q', cwd])
  execFileSync('git', ['-C', cwd, 'remote', 'add', 'origin', 'https://github.com/acme/shop.git'])
  const id = '22222222-3333-4444-8555-666666666666'
  mkdirSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions'), { recursive: true })
  mkdirSync(join(process.env.ARETUZA_HOME, 'sessions'), { recursive: true })
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: id, cwd, name: 'shop', status: 'idle', statusUpdatedAt: Date.now() - 60e3 }))
  writeFileSync(join(process.env.ARETUZA_HOME, 'sessions', `${id}.json`), JSON.stringify({ day: new Date().toLocaleDateString('sv-SE'), branch: 'fix/retry' }))
  const now = Date.now()
  writeFileSync(ghState, JSON.stringify({
    login: 'dev-a',
    prs: {
      'acme/shop#12': ghPr({ number: 12, created: now - D, updated: now - H, checks: [{ name: 'test', conclusion: 'FAILURE', at: now - H }] }),
      'acme/shop#13': ghPr({ number: 13, branch: 'feat/csv', created: now - D, updated: now - H, review: 'APPROVED', reviews: [['alice', 'APPROVED', now - H]], checks: [{ name: 'test', conclusion: 'SUCCESS', at: now - H }] }),
      'acme/web#40': ghPr({ repo: 'acme/web', number: 40, author: 'carol', branch: 'carol/nav', created: now - D, updated: now - H, requested: ['dev-a'] }),
    },
    search: { involves: ['acme/shop#12', 'acme/shop#13'], asked: ['acme/web#40'] },
    repos: { 'acme/shop': { permission: 'WRITE', reviewers: ['alice', 'carol'] } },
    logs: { 900: '##[error]Expected 3 retries, got 4' },
  }))
  writeFileSync(ghCalls, '')
  usePullRequests(null)
  const { server, url } = await startUi({ port: 0, open: false, log: false })
  try {
    const get = async (path) => { const r = await fetch(url + path.slice(1)); return { status: r.status, type: r.headers.get('content-type'), body: r.headers.get('content-type')?.includes('json') ? await r.json() : await r.text() } }
    const post = async (path, body) => { const r = await fetch(url + path.slice(1), { method: 'POST', headers: { 'content-type': 'application/json', origin: url.slice(0, -1) }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() } }
    let v
    for (let i = 0; i < 50; i++) { v = (await get('/api/prs')).body; if (v.state === 'ok' && v.prs.length === 3) break; await new Promise((r) => setTimeout(r, 100)) }
    assert.equal(v.state, 'ok')
    assert.equal(v.me, 'dev-a')
    assert.deepEqual(v.prs.map((p) => [p.key, p.job.id]), [['acme/web#40', 'review'], ['acme/shop#12', 'fix'], ['acme/shop#13', 'merge']])
    const own = v.prs.find((p) => p.key === 'acme/shop#12')
    assert.equal(own.owner.id, id, 'the session on acme/shop and fix/retry owns it')
    assert.equal(own.owner.canTell, false, 'it has no terminal tab here')
    assert.equal(own.job.facts, undefined, 'the facts stay on the server')
    assert.deepEqual(v.counts, { open: 3, needs: 3, byJob: { review: 1, fix: 1, answer: 0, rebase: 0, merge: 1, 'ask-review': 0, stale: 0, waiting: 0 } })
    assert.ok(v.sessions.some((s) => s.id === id && s.repo === 'acme/shop'), 'the sessions for Summon')
    // The tower carries the ones that need you.
    const b = await board()
    assert.deepEqual(b.prs.needs.map((p) => p.key), ['acme/web#40', 'acme/shop#12', 'acme/shop#13'])
    // The page itself.
    const page = await get('/prs')
    assert.match(page.type, /text\/html/)
    assert.match(page.body, /<title>Pull requests · Aretuza\.Code<\/title>/)
    assert.match(page.body, /href="\/confirm\.css"/)
    assert.match(page.body, /<a class="view-link" href="\/prs" aria-current="page"/)
    assert.match((await get('/')).body, /<a class="view-link" id="prs-open" href="\/prs"/)
    assert.equal((await get('/prs.js')).status, 200)
    // The prepared message reads the failing job's log with gh.
    const msg = await post('/api/prs/message', { key: 'acme/shop#12' })
    assert.equal(msg.body.text, 'Pull request 12 (acme/shop): the check "test" fails with: Expected 3 retries, got 4. Fix it, run the check here first, and push.')
    // Sending it is refused: the session has no tab with the agent in front. Nothing is logged.
    assert.match((await post('/api/prs/action', { key: 'acme/shop#12', action: 'tell', text: msg.body.text })).body.error, /types only into a tab/)
    // A merge through the fake gh: after GitHub's answer is read again, with the method and the commit.
    const calls = () => readFileSync(ghCalls, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
    const before = calls().length
    const merged = await post('/api/prs/action', { key: 'acme/shop#13', action: 'merge', method: 'squash', head: 'abc1234def' })
    assert.equal(merged.status, 200, JSON.stringify(merged.body))
    const ran = calls().slice(before)
    assert.equal(ran[0][1], 'graphql', 'it asks GitHub again first')
    assert.deepEqual(ran.at(-1), ['pr', 'merge', '13', '-R', 'acme/shop', '--squash', '--match-head-commit', 'abc1234def'])
    // A red one is refused before anything runs on GitHub.
    const n = calls().length
    assert.match((await post('/api/prs/action', { key: 'acme/shop#12', action: 'merge', method: 'squash', head: 'abc1234def' })).body.error, /A check fails/)
    assert.ok(!calls().slice(n).some((c) => c[0] === 'pr'), 'no gh pr merge for a red pull request')
    // The decision log has the merge.
    const log = readDecisions().decisions
    assert.deepEqual([log[0].kind, log[0].action, log[0].repo, log[0].number, log[0].text], ['pr', 'merge', 'acme/shop', 13, 'squash'])
    assert.deepEqual((await get('/api/decisions')).body.decisions[0].action, 'merge')
    // The settings: the board's own tells, off until turned on, kept in ui.json.
    assert.deepEqual(v.settings, { autoTell: { checks: false, review: false }, staleDays: 14 })
    const set = await post('/api/prs/settings', { autoTell: { checks: true }, staleDays: 7 })
    assert.deepEqual(set.body.settings, { autoTell: { checks: true, review: false }, staleDays: 7 })
    assert.deepEqual(JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'ui.json'), 'utf8')).prs, set.body.settings)
    assert.ok(existsSync(join(process.env.ARETUZA_HOME, 'ui-pr-told.json')), 'what failed when it was turned on counts as seen')
    // Another site cannot ask for an action.
    const r = await fetch(url + 'api/prs/action', { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: JSON.stringify({ key: 'acme/shop#13', action: 'close' }) })
    assert.equal(r.status, 403)
    // No call ever went anywhere but the fake gh, and none wrote but the one merge.
    assert.deepEqual(calls().filter((c) => c[0] !== 'api').map((c) => c.slice(0, 2).join(' ')), ['pr merge'])
  } finally {
    await new Promise((r) => server.close(r))
    usePullRequests(null)
  }
})
