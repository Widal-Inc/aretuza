// Move to hub: the work of one agent session on this computer goes on as a session of the person's coder on their
// Widal.Factory hub. The conversation cannot move, only the work: its branch on GitHub, and a hand-off ticket in
// Linear. The hub cannot be asked to start a session directly yet (its personal token only reads), so the ticket is
// the way in, as for Summon on the hub: it is assigned to the person in their team's Todo state (src/linear.mjs,
// createHubTicket), the hub's automatic pickup takes it, and the hub routes it to their coder (`coder`, or
// `coder-<rig>` when the hub has one per repository).
//
// Before a move the board checks, with read-only git commands in the session's folder, that the work is on GitHub:
// the folder is a git repository with its origin on GitHub, it is on a branch (not the default branch, unless the
// person ticks that they mean it), nothing is left uncommitted, every commit is pushed, and the branch is on origin.
// The board never commits and never pushes. When the work is not on GitHub, the page offers to ask the session to do
// it, with one message typed through the page's own confirm (askText).
//
// Each move is kept in ui-moves.json in the tool's folder: the session, the ticket, the repository, the branch and
// when. A session is moved once: a second move shows the ticket of the first. After a move the board looks for the
// hub session that took the ticket (findPickups) and then says "Picked up on the hub"; it never closes the session on
// this computer by itself.
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { hubRules } from './linear.mjs'
import { home } from './paths.mjs'

const run = promisify(execFile)

/** The marker line at the end of a hand-off ticket: it names the session that was moved. */
export const MOVE_MARK = 'aretuza-move'
export const markerLine = (id) => `${MOVE_MARK}: ${id}`
/** The longest title and text of a ticket, as Linear takes them from the board (src/linear.mjs). */
export const TITLE_MAX = 200
export const BODY_MAX = 60000
/** How long after a move the board looks for the hub session that took it. */
export const PICKUP_DAYS = 3

/** The GitHub repository of a git remote address, as owner/name, or null. */
export function githubRepo(url) {
  const m = String(url || '').trim().match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(\.git)?\/?$/)
  return m ? `${m[1]}/${m[2]}` : null
}

// ---- what git says about a session's folder, read only
// GIT_OPTIONAL_LOCKS=0 keeps `git status` from writing the index, and GIT_TERMINAL_PROMPT=0 keeps a read of origin
// from asking for a password: it fails instead, and the board then goes by what the folder last fetched.
async function git(cwd, args, { timeout = 8000, env = {} } = {}) {
  try {
    const { stdout } = await run('git', ['-C', cwd, ...args], { timeout, maxBuffer: 8e6, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C', ...env } })
    return { ok: true, out: stdout.trim() }
  } catch (e) {
    return { ok: false, out: String(e.stdout || '').trim() }
  }
}

/**
 * What git says about the work in a folder, with read-only commands: the repository and its origin, the branch,
 * the default branch, the newest commit, how many files have changes that are not committed (and how many are new
 * and not in git), whether the branch is on origin, and how many commits are not pushed. Origin is read with
 * `git ls-remote`, which changes nothing; when it cannot be reached, the folder's own copy of origin's branches
 * stands in (`checked: 'local'`).
 */
export async function gitFacts(cwd) {
  const f = { folder: cwd || null, git: false, top: null, remote: null, repo: null, branch: null, defaultBranch: null, head: null, changed: 0, untracked: 0, onOrigin: null, originHead: null, unpushed: null, checked: null, missing: false }
  if (!cwd || !existsSync(cwd)) return { ...f, missing: true }
  const top = await git(cwd, ['rev-parse', '--show-toplevel'])
  if (!top.ok || !top.out) return f
  f.git = true
  f.top = top.out
  // The address as written in the folder's settings (remote get-url would give it after any rewrite).
  f.remote = (await git(cwd, ['config', '--get', 'remote.origin.url'])).out || null
  f.repo = githubRepo(f.remote)
  f.branch = (await git(cwd, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).out || null
  f.head = (await git(cwd, ['rev-parse', '--verify', '--quiet', 'HEAD'])).out || null
  const status = await git(cwd, ['status', '--porcelain', '--untracked-files=normal'], { timeout: 15000 })
  const lines = status.out.split('\n').filter(Boolean)
  f.untracked = lines.filter((l) => l.startsWith('??')).length
  f.changed = lines.length - f.untracked
  let def = (await git(cwd, ['symbolic-ref', '--quiet', '--short', 'refs/remotes/origin/HEAD'])).out.replace(/^origin\//, '')
  if (f.remote) {
    // One read of origin: its default branch, and where the session's branch is there.
    const own = !process.env.GIT_SSH_COMMAND && !(await git(cwd, ['config', '--get', 'core.sshCommand'])).out
    const refs = ['HEAD', ...(f.branch ? [`refs/heads/${f.branch}`] : [])]
    const ls = await git(cwd, ['ls-remote', '--symref', 'origin', ...refs], { timeout: 12000, env: own ? { GIT_SSH_COMMAND: 'ssh -o BatchMode=yes' } : {} })
    if (ls.ok) {
      f.checked = 'origin'
      const sym = ls.out.match(/^ref: refs\/heads\/(\S+)\s+HEAD$/m)
      if (sym) def = sym[1]
      const at = f.branch ? ls.out.split('\n').map((l) => l.split('\t')).find(([, ref]) => ref === `refs/heads/${f.branch}`) : null
      f.originHead = at ? at[0] : null
      f.onOrigin = !!at
    } else {
      f.checked = 'local'
      f.originHead = f.branch ? (await git(cwd, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${f.branch}`])).out || null : null
      f.onOrigin = !!f.originHead
    }
  }
  if (!def) def = (await git(cwd, ['rev-parse', '--verify', '--quiet', 'refs/heads/main'])).ok ? 'main' : (await git(cwd, ['rev-parse', '--verify', '--quiet', 'refs/heads/master'])).ok ? 'master' : 'main'
  f.defaultBranch = def
  // The commits that are not on origin: after the branch's place there when the folder has that commit, else every
  // commit that no branch of origin holds, as the folder last saw them.
  if (!f.head) f.unpushed = 0
  else if (f.originHead === f.head) f.unpushed = 0
  else if (f.originHead && (await git(cwd, ['cat-file', '-e', `${f.originHead}^{commit}`])).ok) f.unpushed = Number((await git(cwd, ['rev-list', '--count', `${f.originHead}..HEAD`])).out) || 0
  else f.unpushed = Number((await git(cwd, ['rev-list', '--count', 'HEAD', '--not', '--remotes=origin'])).out) || 0
  return f
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`

/**
 * The one message the board offers to type into a session whose work is not on GitHub yet. On a branch of its own:
 * commit and push it. On the default branch or on no branch: put the work on a new branch first.
 */
export function askText(facts) {
  const b = facts?.branch
  if (b && b !== facts.defaultBranch) return `Commit your work on branch ${b} and push it to origin, then say so.`
  return 'Put your work on a new branch, commit it there and push that branch to origin, then say which branch.'
}

/**
 * Whether a session's work can move to the hub, and what stands in its way. `facts` come from gitFacts. `place`
 * says what the board knows: { hub: connected or not, linear: linearView(), moved: the move of this session or
 * null, allowDefault: the person ticked that they mean a move from the default branch }.
 * Gives { ready, checks: [{ key, ok, text }], notes: [text], ask: the message to type or null, onDefault }.
 */
export function readiness(s, facts, { hub = false, linear = null, moved = null, allowDefault = false } = {}) {
  const checks = []
  const add = (key, ok, yes, no) => checks.push({ key, ok: !!ok, text: ok ? yes : no })
  const f = facts || {}
  if (moved) {
    return { ready: false, checks: [{ key: 'moved', ok: false, text: `Moved to your hub already, as ${moved.identifier || 'a ticket'}.` }], notes: [], ask: null, onDefault: false }
  }
  const where = !s || s.hub ? 'It runs on the hub already.' : s.state === 'ended' ? 'It has ended. Resume it first: the board moves a session that runs.' : !s.cwd || f.missing ? 'The board does not know its folder, or the folder is gone.' : null
  add('session', !where, 'It runs on this computer.', where)
  add('hub', hub, 'Your hub is connected.', 'Connect your hub first: Settings, Hub.')
  const team = linear?.team
  add('linear', linear?.connected && team, `Linear is connected; the ticket goes to the team ${team?.name || team?.key}.`,
    linear?.connected ? 'Pick the Linear team for your hub tickets first: Settings, Linear.' : 'Connect Linear first, with your own key, and pick a team: Settings, Linear. The hub takes its work as Linear tickets.')
  if (where) return finish(checks, [], null, false)
  add('git', f.git, 'Its folder is a git repository.', 'Its folder is not in a git repository, so there is no branch the hub could take.')
  if (!f.git) return finish(checks, [], null, false)
  add('github', f.repo, `Its origin is on GitHub: ${f.repo}.`, f.remote ? 'Its origin is not on GitHub, and the hub takes its work from GitHub.' : 'Its repository has no remote named origin, so its work is on this computer only.')
  if (!f.repo) return finish(checks, [], null, false)
  const def = f.defaultBranch || 'main'
  const onDefault = !!f.branch && f.branch === def
  if (!f.branch) add('branch', false, '', 'It is on no branch (a detached HEAD). Ask it to put its work on a branch.')
  else if (onDefault) add('branch', allowDefault, `It is on ${def}, the default branch, as you chose.`, `It is on ${def}, the default branch. Tick "Move from ${def}" if you mean it: the hub's coder then starts its own branch from ${def}.`)
  else add('branch', true, `It is on the branch ${f.branch}.`, '')
  add('committed', !f.changed, 'Everything is committed.', `${plural(f.changed, 'file has', 'files have')} changes that are not committed.`)
  add('pushed', !f.unpushed, 'Every commit is pushed.', `${plural(f.unpushed, 'commit is', 'commits are')} not pushed to GitHub.`)
  if (f.branch) add('origin', f.onOrigin, `The branch ${f.branch} is on GitHub.`, `The branch ${f.branch} is not on GitHub yet.`)
  const notes = []
  if (f.untracked) notes.push(`${plural(f.untracked, 'new file is', 'new files are')} not in git: ${f.untracked === 1 ? 'it stays' : 'they stay'} on this computer.`)
  if (f.checked === 'local') notes.push('GitHub could not be reached just now, so the board went by what this folder last fetched from it.')
  const notThere = !f.branch || !!f.changed || !!f.unpushed || !f.onOrigin
  return finish(checks, notes, notThere ? askText(f) : null, onDefault)
}
function finish(checks, notes, ask, onDefault) {
  return { ready: checks.every((c) => c.ok), checks, notes, ask, onDefault }
}

// ---- the hand-off ticket
const oneLine = (t) => String(t ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
const text = (t) => String(t ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim()
/** The end of a long message: its last whole sentences, at most about `n` characters. */
export function endOf(message, n = 700) {
  const t = text(message).replace(/\s+/g, ' ')
  if (t.length <= n) return t
  const tail = t.slice(-n)
  const start = tail.search(/[.!?]["')\]]* (?=\S)/)
  return start >= 0 && start < n / 2 ? tail.slice(start).replace(/^[.!?"')\]]* /, '') : tail.replace(/^\S*\s/, '')
}

/** A day as YYYY-MM-DD on this computer's clock: a move late in the evening keeps that evening's date. */
const localDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

/**
 * The hand-off ticket of a session: a title "Continue: <its task>" and a text in Markdown with the repository, the
 * branch, the pull request, the goal, what is done, what is next and the open requests (from its summary and its
 * threads), the end of its last message, and an instruction to go on with that branch rather than start over. A
 * class session also carries its class's instructions and what it does on the hub (`cls`: { name, systemPrompt, hub }). The
 * folder on this computer becomes the repository's name. The last line is the marker that names the session.
 */
export function moveTicket(s, facts, { pr = null, lastText = '', cls = null, asks = [], when = new Date() } = {}) {
  const repo = facts.repo
  const local = (t) => {
    let out = String(t ?? '')
    for (const p of [facts.top, s.cwd].filter(Boolean).sort((a, b) => b.length - a.length)) out = out.split(p).join(repo || 'the repository')
    const h = homedir()
    return h && h.length > 1 ? out.split(h + '/').join('~/') : out
  }
  const m = s.summary || {}
  const task = oneLine(local(s.title || m.goal || s.name || s.project || 'the work')).replace(/^[^\p{L}\p{N}]+/u, '') || 'the work'
  const title = `Continue: ${task}`.slice(0, TITLE_MAX).trim()
  const def = facts.defaultBranch || 'main'
  const onDefault = facts.branch === def
  const where = [
    `Repository: ${repo}`,
    `Branch: ${facts.branch}${onDefault ? ' (the default branch)' : ''}`,
    pr ? `Pull request: ${pr}` : null,
    facts.head ? `Last commit: ${String(facts.head).slice(0, 12)}` : null,
  ].filter(Boolean)
  const open = (s.threads || []).filter((t) => t.status !== 'done' && t.status !== 'dropped')
  const next = [
    m.now ? local(oneLine(m.now)) : null,
    open.length ? `Threads that are not done:\n${open.map((t) => `- ${local(oneLine(t.title))} (${String(t.status || '').replace(/_/g, ' ')})${t.next ? `: ${local(oneLine(t.next))}` : ''}`).join('\n')}` : null,
  ].filter(Boolean)
  const requests = (asks || []).map((a) => local(oneLine(a))).filter(Boolean)
  const end = endOf(local(lastText))
  // The hub's coder works on a branch its step names and opens its own pull request, so a moved branch is where it
  // starts from: its commits come along, and the work goes on from them rather than start over.
  const goOn = onDefault
    ? [`- Start from ${def} in ${repo}, on the branch your hub's step names, and open a pull request from it.`]
    : [`- Fetch the branch ${facts.branch} of ${repo}. It holds all the work so far.`, `- Make the branch your hub's step names from it, not from ${def}, so its commits come along, and go on from there. Do not start over.${pr ? ` Its pull request ${pr} stays open: name it in yours.` : ''}`]
  const body = [
    `Moved from ${/^[AEIOU]/i.test(s.agent || '') ? 'an' : 'a'} ${s.agent || 'agent'} session on my computer to my hub agents, with the Aretuza.Code board, on ${localDay(when)}. Its conversation stays on my computer; its work is on GitHub, on the branch below. Go on with it there, rather than start over.`,
    where.join('\n'),
    `## The goal\n\n${local(oneLine(m.goal || s.title || s.name || s.project || 'Not written down.'))}`,
    m.done ? `## What is done\n\n${local(oneLine(m.done))}` : null,
    next.length ? `## What is next\n\n${next.join('\n\n')}` : null,
    requests.length ? `## Open requests\n\nThe session waited for these from me:\n${requests.map((r) => `- ${r}`).join('\n')}` : null,
    end ? `## The end of its last message\n\n${end}` : null,
    `## How to go on\n\n${[...goOn, '- Read what is done first, and the commits on the branch, before you change anything.', '- When something here is not clear, ask me the way your hub\'s rules say (a question on the step).'].join('\n')}`,
    cls ? `## How to work: the ${cls.name}'s instructions\n\n${local(text(cls.systemPrompt)) || 'Not kept on this computer any more.'}` : null,
    cls ? `## On the hub\n\n${hubRules(cls.name, cls.hub || {}, { from: onDefault ? `${def} on GitHub` : `the branch ${facts.branch} on GitHub` })}` : null,
  ].filter(Boolean).join('\n\n')
  const marker = markerLine(s.id)
  // The marker always stays: a text that is too long loses the end of its sections, never the marker.
  const description = `${body.slice(0, BODY_MAX - marker.length - 2)}\n\n${marker}`
  return { title, description }
}

/**
 * Checks a ticket the page sends back for one session: the title and text it showed the person, with the marker
 * line of that session at the end. Throws a plain sentence when it is not right. Gives { title, description }.
 */
export function checkTicket(id, { title, description } = {}) {
  const t = oneLine(title)
  if (!t) throw new Error('The ticket needs a title.')
  if (t.length > TITLE_MAX) throw new Error(`The title is ${t.length} characters long; at most ${TITLE_MAX} fit.`)
  const d = String(description ?? '').replace(/\r\n?/g, '\n')
  if (d.length > BODY_MAX) throw new Error(`The ticket's text is ${d.length} characters long; at most ${BODY_MAX} fit.`)
  if (d.trimEnd().split('\n').at(-1) !== markerLine(id)) throw new Error('The ticket\'s text does not end with the line that names this session. Open Move to hub again.')
  return { title: t, description: d }
}

// ---- the moves, in ui-moves.json in the tool's folder
const file = () => join(home(), 'ui-moves.json')
let kept = null
/** Every move, by the id of the session that was moved: { identifier, url, title, team, repo, branch, at, pickedUp }. */
export function readMoves() {
  let at = null
  try { at = statSync(file()).mtimeMs } catch {}
  if (kept && kept.at === at) return kept.moves
  let moves = {}
  try { moves = JSON.parse(readFileSync(file(), 'utf8')) || {} } catch {}
  kept = { at, moves: moves && typeof moves === 'object' && !Array.isArray(moves) ? moves : {} }
  return kept.moves
}
/** Keeps the move of one session (a new one, or one that was picked up). */
export function saveMove(id, record) {
  const moves = { ...readMoves(), [id]: record }
  mkdirSync(home(), { recursive: true })
  writeFileSync(file(), `${JSON.stringify(moves, null, 1)}\n`, { mode: 0o600 })
  kept = null
  return record
}
/** For tests: read the file again at the next call. */
export const forgetMoves = () => { kept = null }
/** What the page sees of a move. */
export function moveView(m) {
  if (!m) return null
  return { identifier: m.identifier || null, url: m.url || null, title: m.title || null, repo: m.repo || null, branch: m.branch || null, at: m.at || null, pickedUp: m.pickedUp ? { at: m.pickedUp.at || null, hubUrl: m.pickedUp.hubUrl || null, how: m.pickedUp.how || null } : null }
}

// ---- after a move: the hub session that took the ticket
/**
 * The first coder session of the person that the hub started since a ticket was made (from two minutes before it),
 * as GET /api/app/my/sessions lists it: { id, at, url }, or null. It may be for this ticket or for another one of the
 * person's that waits, so the board says only that the hub started a coder and that no session has taken the ticket
 * yet. Move to hub and Summon on the hub show it.
 */
export function startedFor(m, sessions, hubUrl) {
  if (!m?.at || m.pickedUp) return null
  const x = (sessions || []).filter((h) => h && typeof h.id === 'string' && CODER.test(String(h.role || '')) && (Number(h.createdAt) || 0) >= m.at - 120e3)
    .sort((a, b) => (Number(a.createdAt) || 0) - (Number(b.createdAt) || 0))[0]
  return x ? { id: x.id, at: Number(x.createdAt) || null, url: hubUrl ? `${hubUrl}/sessions/${encodeURIComponent(x.id)}` : null } : null
}
const word = (id) => new RegExp(`(^|[^A-Za-z0-9-])${String(id).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![0-9])`)
const CODER = /^coder(-|$)/
const looked = new Map() // hub session id -> when its conversation was last read
/** Forgets when each hub session was last read (for tests). */
export const forgetLooks = () => looked.clear()

/**
 * Finds, for each move that waits, the hub session that took its ticket. A hub session (as GET /api/app/my/sessions
 * lists it, `sessions`) matches when one of its own fields names the ticket (its identifier in its work, claim or
 * title, or the move's branch as its branch), or when the start of its conversation names the ticket or holds the
 * move's marker line: the coder reads the ticket's text at its start. Only a coder's session that started or changed
 * after the move counts, each is read at most once a minute and at most `reads` a pass, and a session that took one
 * move is not given another. `transcript(hubSession)` reads the start of a conversation ('' when there is none).
 * Gives [{ id: the moved session's id, hubId, how: 'field' or 'conversation' }].
 */
export async function findPickups(moves, sessions, { transcript = null, now = Date.now(), reads = 4 } = {}) {
  const taken = new Set(Object.values(moves || {}).map((m) => m?.pickedUp?.hubId).filter(Boolean))
  const waiting = Object.entries(moves || {}).filter(([, m]) => m && !m.pickedUp && m.identifier && m.at && now - m.at < PICKUP_DAYS * 864e5).sort((a, b) => a[1].at - b[1].at)
  const found = []
  let left = reads
  for (const [id, m] of waiting) {
    const after = m.at - 120e3
    const fresh = (sessions || []).filter((h) => h && typeof h.id === 'string' && !taken.has(h.id) && CODER.test(String(h.role || '')) && Math.max(Number(h.createdAt) || 0, Number(h.changedAt) || 0) >= after)
    const names = word(m.identifier)
    let hit = fresh.find((h) => [h.work, h.claim, h.title, h.workTitle, h.ticket].some((v) => typeof v === 'string' && names.test(v)) || (m.branch && m.branch !== m.defaultBranch && h.branch === m.branch))
    let how = hit ? 'field' : null
    if (!hit && transcript) {
      for (const h of fresh) {
        if (!h.hostSession || left <= 0 || now - (looked.get(h.id) || 0) < 60e3) continue
        looked.set(h.id, now)
        left--
        let said = ''
        try { said = String(await transcript(h) || '') } catch { continue }
        if (said.includes(markerLine(id)) || names.test(said)) { hit = h; how = 'conversation'; break }
      }
    }
    if (hit) { taken.add(hit.id); found.push({ id, hubId: hit.id, how }) }
  }
  return found
}
