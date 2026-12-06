// The person's own Linear API key and team, for Summon on the hub and Move to hub (src/move.mjs): the board hands
// a task to the person's hub agents as a Linear ticket. A Widal.Factory hub takes a ticket that is assigned to the person and
// enters Todo, when their automatic pickup is on, and starts their coder on it within a few minutes. The
// hub cannot be asked to start a session directly yet, so the ticket is the way in.
//
// The key is given once on the board's Settings page (Settings > Linear), sent to the board's own server
// only, checked with one read of the viewer (who the key belongs to, and their teams), and kept in the macOS
// login keychain (service "aretuza-linear"), elsewhere in linear.json in the tool's folder, readable by the
// person only. It is never sent back to the page. linear.json always holds who the key belongs to and the
// team the tickets go to. The key goes to Linear's API and nowhere else.
import { chmodSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { keychainDelete, keychainRead, keychainWrite, useKeychain } from './keychain.mjs'
import { envSetting, home } from './paths.mjs'

/** A personal API key of Linear: its prefix and letters and digits. */
export const LINEAR_KEY = /^lin_api_[A-Za-z0-9]{20,80}$/
const SERVICE = 'aretuza-linear'
const ACCOUNT = 'api-key'
const file = () => join(home(), 'linear.json')

/**
 * Linear's API address: https://api.linear.app/graphql, or ARETUZA_LINEAR_API for a stand-in in a test,
 * which may be plain http on this computer only.
 */
export function linearApi() {
  const raw = envSetting('LINEAR_API') || 'https://api.linear.app/graphql'
  let u
  try { u = new URL(raw) } catch { throw new Error('ARETUZA_LINEAR_API is not an address.') }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname)
  if (u.protocol !== 'https:' && !(local && u.protocol === 'http:')) throw new Error('Linear\'s address must start with https://.')
  return u.href
}

const readFile = () => { try { return JSON.parse(readFileSync(file(), 'utf8')) } catch { return null } }
function writeRecord(record) {
  mkdirSync(home(), { recursive: true })
  writeFileSync(file(), `${JSON.stringify(record)}\n`, { mode: 0o600 })
  chmodSync(file(), 0o600)
}

let cached = null
/** The saved link: { key, viewer, teams, team, savedAt }, or null. Read again only when linear.json changes. */
export function readLinear() {
  let st
  try { st = statSync(file()) } catch { cached = null; return null }
  if (cached && cached.mtime === st.mtimeMs) return cached.link
  const r = readFile()
  if (!r || typeof r !== 'object') return null
  const key = typeof r.key === 'string' ? r.key : r.store === 'keychain' ? keychainRead(SERVICE, ACCOUNT) : null
  const link = key ? { key, viewer: r.viewer || null, teams: Array.isArray(r.teams) ? r.teams : [], team: r.team || null, savedAt: r.savedAt || null } : null
  cached = { mtime: st.mtimeMs, link }
  return link
}

/** Where the key is kept, in words for the person. */
export const keyPlace = () => (useKeychain() ? 'your login keychain (aretuza-linear)' : `${file()}, readable by you only`)

/** One call to Linear's API. Throws with a sentence a person can act on; never with the key in it. */
export async function linearCall(key, query, variables = {}, { fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  let res
  try {
    res = await fetchImpl(linearApi(), { method: 'POST', headers: { authorization: key, 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify({ query, variables }), redirect: 'error', signal: AbortSignal.timeout(timeoutMs) })
  } catch (e) {
    throw new Error(`Linear did not answer: ${e.cause?.code || e.name || e.message}.`)
  }
  if (res.status === 401 || res.status === 403) throw new Error('Linear refused the key: it may be revoked. Make a new personal API key in Linear (Settings, Security and access) and paste it here.')
  let body = null
  try { body = await res.json() } catch {}
  const err = body?.errors?.[0]
  if (err) {
    const code = err.extensions?.code || err.extensions?.type || ''
    if (/AUTHENTICATION|FORBIDDEN/i.test(String(code))) throw new Error('Linear refused the key: it may be revoked. Make a new personal API key in Linear and paste it here.')
    throw new Error(`Linear said: ${String(err.message || 'an error').slice(0, 200)}`)
  }
  if (!res.ok || !body?.data) throw new Error(`Linear answered ${res.status}.`)
  return body.data
}

const clean = (v, n = 200) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n) : null)
const teamOf = (t) => (t && typeof t.id === 'string' && t.id ? { id: clean(t.id, 80), key: clean(t.key, 20), name: clean(t.name, 120) } : null)

/**
 * The test call: reads only the viewer, who the key belongs to, and the viewer's teams. Changes nothing in Linear.
 * Gives { viewer: { id, name, email }, teams: [{ id, key, name }] }.
 */
export async function readViewer(key, options) {
  const d = await linearCall(key, 'query Viewer { viewer { id name email teams(first: 50) { nodes { id key name } } } }', {}, options)
  const v = d.viewer
  if (!v?.id) throw new Error('Linear did not say who the key belongs to.')
  return { viewer: { id: clean(v.id, 80), name: clean(v.name, 120), email: clean(v.email, 200) }, teams: (v.teams?.nodes || []).map(teamOf).filter(Boolean) }
}

/**
 * Checks a key with the test call and saves it, with who it belongs to and their teams. A person in one team
 * gets that team at once; with more, they pick one (chooseTeam). Gives what the page may see: never the key.
 */
export async function connectLinear(key, options) {
  const k = String(key ?? '').trim()
  if (!LINEAR_KEY.test(k)) throw new Error('That is not a personal API key of Linear: it starts with lin_api_. Make one in Linear (Settings, Security and access, Personal API keys).')
  const { viewer, teams } = await readViewer(k, options)
  const before = readLinear()
  const team = teams.length === 1 ? teams[0] : teams.find((t) => t.id === before?.team?.id) || null
  const repoTeams = readFile()?.repoTeams
  let record = { viewer, teams, team, savedAt: Date.now(), ...(repoTeams ? { repoTeams } : {}) }
  if (useKeychain()) { keychainWrite(SERVICE, ACCOUNT, k); record = { ...record, store: 'keychain' } } else record = { ...record, key: k }
  writeRecord(record)
  cached = null
  return linearView()
}

/** Picks the team that the tickets go to, from the teams the key's check found. */
export function chooseTeam(id) {
  const link = readLinear()
  if (!link) throw new Error('Connect Linear first.')
  const team = link.teams.find((t) => t.id === String(id ?? ''))
  if (!team) throw new Error('That is not one of your teams in Linear.')
  const r = readFile()
  writeRecord({ ...r, team })
  cached = null
  return linearView()
}

/** Reads the viewer again with the saved key: "Check again" on the Settings page. */
export async function checkLinear(options) {
  const link = readLinear()
  if (!link) throw new Error('Connect Linear first.')
  const { viewer, teams } = await readViewer(link.key, options)
  const r = readFile()
  writeRecord({ ...r, viewer, teams, team: teams.find((t) => t.id === link.team?.id) || (teams.length === 1 ? teams[0] : null) })
  cached = null
  return linearView()
}

/** Forgets the key and the team on this computer. The key stays valid in Linear until the person revokes it there. */
export function forgetLinear() {
  const r = readFile()
  if (r?.store === 'keychain') keychainDelete(SERVICE, ACCOUNT)
  rmSync(file(), { force: true })
  cached = null
  return linearView()
}

/** What the page may see: who is connected, their teams and the team picked, and where the key is kept. Never the key. */
export function linearView() {
  const link = readLinear()
  if (!link) return { connected: false, place: keyPlace() }
  return { connected: true, name: link.viewer?.name || null, email: link.viewer?.email || null, teams: link.teams, team: link.team, place: keyPlace() }
}

// ---- the ticket that hands a task to the person's hub agents
const TITLE_MAX = 200
const BODY_MAX = 60000
/**
 * What the hub's coder is told about the hub, for a class's task on the hub (Summon) and for a class session moved
 * there (Move to hub): the hub's coder runs it with the hub's own rules and steps, which start from the default
 * branch on GitHub (or, for a move, from the session's branch) and end with one pull request. So the class's rules
 * for this Mac (no commit, no push, no pull request) do not go in the ticket: the class keeps its job and the files
 * it may change, and hands its result back as that pull request. `hub` is what hubOf (classes.mjs) gives, with its
 * paths filled in. `from` is where it starts, in words.
 */
export function hubRules(className, hub = {}, { from = 'the default branch on GitHub', instructions = true } = {}) {
  const writes = (hub.writes || []).filter(Boolean)
  return [
    instructions ? `You run this as my hub's coder, with my hub's own rules and steps. Where they differ from the instructions above, the hub's win:` : `You run this as my hub's coder, with my hub's own rules and steps:`,
    `- Start from ${from}, as this ticket says.`,
    `- Hand back ${hub.delivers || 'a pull request with the change'}: commit on the branch your hub's step names, push it and open the pull request as the step says${instructions ? ', even where the instructions above say not to commit, push or open one' : ''}.`,
    writes.length ? `- Keep to the ${className}'s job: change only ${writes.join(', ')}.` : null,
    hub.needs ? `- ${hub.needs}` : null,
    instructions ? `- When the instructions above say to stop and ask me, ask me the way your hub's rules say (a question on the step), and park the step until I answer.` : `- When something is not clear, ask me the way your hub's rules say (a question on the step), and park the step until I answer.`,
    `- Never merge, release or publish.`,
  ].filter(Boolean).join('\n')
}

/**
 * The ticket for a class's task on the hub: a title and a description in Markdown with what was asked, the
 * repository, the class's instructions (the Coder's are the hub coder's own, so it has none), what it does on the hub
 * (hubRules), and the marker line the board uses to know a class. `repo` is owner/name on GitHub. The folder on this
 * Mac means nothing on the hub, and its path names the person's home folder, so the ticket names the repository
 * instead. The hub starts from the default branch, so the ticket names no branch of this Mac.
 */
export function hubTicket({ className, classId, purpose, task, firstPrompt, systemPrompt, repo = null, pr = null, folder = null, hub = {}, from = null }) {
  const firstLine = String(task || '').split('\n').map((l) => l.trim()).find(Boolean) || purpose || 'a task'
  const title = `${className}: ${firstLine}`.slice(0, TITLE_MAX)
  const where = [repo ? `Repository: ${repo}` : null, pr ? `Pull request: ${pr}` : null, from?.identifier ? `From the ticket: ${from.identifier}${from.url ? ` ${from.url}` : ''}` : null].filter(Boolean)
  const local = (t) => (folder ? String(t || '').split(folder).join(repo || 'the repository') : String(t || ''))
  const prompt = local(firstPrompt).split('\n').filter((l) => !/^aretuza-class: /.test(l) && !/^(Folder|Branch): /.test(l)).join('\n').trim()
  const own = classId !== 'coder'
  const description = [
    `Handed to my hub agents from the Aretuza.Code board, as ${/^[AEIOU]/i.test(className) ? 'an' : 'a'} ${className}. ${purpose || ''}`.trim(),
    where.length ? where.join('\n') : null,
    `## The task\n\n${prompt || firstLine}`,
    own ? `## How to work: the ${className}'s instructions\n\n${local(systemPrompt).trim()}` : null,
    `## On the hub\n\n${hubRules(className, hub, { instructions: own })}`,
    `aretuza-class: ${classId}`,
  ].filter(Boolean).join('\n\n')
  return { title, description: description.slice(0, BODY_MAX) }
}

/**
 * The team a ticket for a repository goes to: the one picked for that repository the last time, else the team
 * picked in Settings. A hub sends the tickets of each team to the repository it set up for that team, so the
 * person picks the team per repository on the card, and the board remembers it in linear.json.
 */
export function teamFor(repo) {
  const link = readLinear()
  if (!link) return null
  const id = repo ? readFile()?.repoTeams?.[repo] : null
  return link.teams.find((t) => t.id === id) || link.team || null
}

/**
 * Makes the ticket, assigned to the person, in the team's Todo state (or its first state that is not started), so
 * their hub's automatic pickup takes it. `team` is the id of one of the person's teams; without it, the team picked
 * for `repo` before, else the one picked in Settings. With `repo`, the team is remembered for that repository.
 * Gives { id, identifier, url, title, state, team }.
 */
export async function createHubTicket({ title, description, team = null, repo = null }, options) {
  const link = readLinear()
  if (!link) throw new Error('Connect Linear in Settings first: the hub takes tasks as Linear tickets.')
  const pick = team ? link.teams.find((x) => x.id === String(team)) : teamFor(repo)
  if (team && !pick) throw new Error('That is not one of your teams in Linear. Check again in Settings, Linear.')
  if (!pick?.id) throw new Error('Pick the Linear team for your hub tickets in Settings first.')
  const t = clean(title, TITLE_MAX)
  if (!t) throw new Error('The ticket needs a title.')
  const body = String(description ?? '').replace(/\r\n?/g, '\n').slice(0, BODY_MAX)
  const states = await linearCall(link.key, 'query States($team: String!) { team(id: $team) { states { nodes { id name type position } } } }', { team: pick.id }, options)
  const nodes = states.team?.states?.nodes || []
  const todo = nodes.find((s) => s.type === 'unstarted' && /^to ?do$/i.test(s.name)) || nodes.filter((s) => s.type === 'unstarted').sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0]
  if (!todo) throw new Error(`The team ${pick.name || pick.key} in Linear has no Todo state.`)
  const input = { teamId: pick.id, title: t, description: body, assigneeId: link.viewer?.id, stateId: todo.id }
  const d = await linearCall(link.key, 'mutation Hand($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier url title } } }', { input }, options)
  const issue = d.issueCreate?.issue
  if (!d.issueCreate?.success || !issue?.id) throw new Error('Linear did not make the ticket.')
  if (repo && /^[\w.-]+\/[\w.-]+$/.test(repo)) {
    const r = readFile()
    if (r && r.repoTeams?.[repo] !== pick.id) { writeRecord({ ...r, repoTeams: { ...(r.repoTeams || {}), [repo]: pick.id } }); cached = null }
  }
  return { id: clean(issue.id, 80), identifier: clean(issue.identifier, 40), url: /^https:\/\//.test(issue.url || '') ? clean(issue.url, 400) : null, title: clean(issue.title, TITLE_MAX), state: todo.name, team: pick }
}

// ---- Picking a ticket to work on (Summon): the person's open tickets, or a search, read with their own key.
const ISSUE_FIELDS = 'id identifier title description url priority updatedAt state { name type } team { id key name } assignee { id name }'
const OPEN = '{ state: { type: { nin: ["completed", "canceled"] } } }'
const issueView = (i) => (i && typeof i.id === 'string' ? {
  id: clean(i.id, 80), identifier: clean(i.identifier, 40), title: clean(i.title, 300), description: String(i.description || '').slice(0, 8000),
  url: /^https:\/\//.test(i.url || '') ? clean(i.url, 400) : null, state: clean(i.state?.name, 60), stateType: clean(i.state?.type, 30),
  team: teamOf(i.team), assignee: i.assignee?.name ? clean(i.assignee.name, 120) : null, updatedAt: i.updatedAt ? Date.parse(i.updatedAt) || null : null,
} : null)
/** A ticket key such as HER-123. */
export const ISSUE_KEY = /^[A-Za-z][A-Za-z0-9]{0,9}-\d{1,7}$/
/**
 * Tickets to pick from: with no words, the person's own open tickets, the newest first; with a key such as HER-123,
 * that ticket; else the open tickets whose title holds the words, in every team the key sees. At most 25. Reads only.
 */
export async function findIssues({ q = '' } = {}, options) {
  const link = readLinear()
  if (!link) throw new Error('Connect Linear in Settings first, with your own key, to pick a ticket.')
  const words = String(q || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 120)
  if (ISSUE_KEY.test(words)) {
    const d = await linearCall(link.key, `query One($id: String!) { issue(id: $id) { ${ISSUE_FIELDS} } }`, { id: words.toUpperCase() }, options).catch((e) => { if (/not found|Entity not found/i.test(e.message)) return { issue: null }; throw e })
    return { issues: [issueView(d.issue)].filter(Boolean), mine: false }
  }
  if (words) {
    const d = await linearCall(link.key, `query Find($q: String!) { issues(first: 25, orderBy: updatedAt, filter: { title: { containsIgnoreCase: $q }, state: { type: { nin: ["completed", "canceled"] } } }) { nodes { ${ISSUE_FIELDS} } } }`, { q: words }, options)
    return { issues: (d.issues?.nodes || []).map(issueView).filter(Boolean), mine: false }
  }
  const d = await linearCall(link.key, `query Mine { viewer { assignedIssues(first: 25, orderBy: updatedAt, filter: ${OPEN}) { nodes { ${ISSUE_FIELDS} } } } }`, {}, options)
  return { issues: (d.viewer?.assignedIssues?.nodes || []).map(issueView).filter(Boolean), mine: true }
}
/** One ticket by its id, as findIssues gives it. */
export async function readIssue(id, options) {
  const link = readLinear()
  if (!link) throw new Error('Connect Linear in Settings first.')
  const d = await linearCall(link.key, `query One($id: String!) { issue(id: $id) { ${ISSUE_FIELDS} } }`, { id: String(id) }, options)
  const i = issueView(d.issue)
  if (!i) throw new Error('Linear does not know that ticket, or your key cannot see it.')
  return i
}
/** The team's Todo state, or its first state that is not started. */
async function todoOf(key, teamId, options) {
  const states = await linearCall(key, 'query States($team: String!) { team(id: $team) { states { nodes { id name type position } } } }', { team: teamId }, options)
  const nodes = states.team?.states?.nodes || []
  return nodes.find((s) => s.type === 'unstarted' && /^to ?do$/i.test(s.name)) || nodes.filter((s) => s.type === 'unstarted').sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0] || null
}
/**
 * Hands a ticket that is there already to the person's hub, as their coder takes any ticket: assigned to them and in
 * its team's Todo, with a comment that says so. A ticket that is started, done or canceled is refused: the hub takes a
 * ticket when it enters Todo. `note`, when given, is a paragraph added to that comment, such as the way of working the
 * repository follows (method.mjs), because the ticket itself stays as its author wrote it. Gives { id, identifier,
 * url, title, state, team, changed }.
 */
export async function handIssueToHub(id, { className = 'Coder', note = null } = {}, options) {
  const link = readLinear()
  if (!link) throw new Error('Connect Linear in Settings first.')
  const i = await readIssue(id, options)
  if (['started', 'completed', 'canceled'].includes(i.stateType)) throw new Error(`${i.identifier} is ${i.state} already. Your hub takes a ticket when it enters Todo, so move it back first, or pick another one.`)
  const todo = await todoOf(link.key, i.team.id, options)
  if (!todo) throw new Error(`The team ${i.team.name} in Linear has no Todo state.`)
  const input = {}
  if (link.viewer?.id) input.assigneeId = link.viewer.id
  if (i.state !== todo.name) input.stateId = todo.id
  const changed = []
  if (i.assignee !== (link.viewer?.name || null)) changed.push(`assigned to ${link.viewer?.name || 'you'}`)
  if (input.stateId) changed.push(`moved from ${i.state} to ${todo.name}`)
  if (Object.keys(input).length) {
    const d = await linearCall(link.key, 'mutation Hand($id: String!, $input: IssueUpdateInput!) { issueUpdate(id: $id, input: $input) { success } }', { id: i.id, input }, options)
    if (!d.issueUpdate?.success) throw new Error('Linear did not change the ticket.')
  }
  await linearCall(link.key, 'mutation Note($input: CommentCreateInput!) { commentCreate(input: $input) { success } }', { input: { issueId: i.id, body: `Handed to my hub agents from the Aretuza.Code board, as ${/^[AEIOU]/i.test(className) ? 'an' : 'a'} ${className}${changed.length ? `: ${changed.join(', ')}` : ''}.${note ? `\n\n${clean(note, 2000)}` : ''}` } }, options)
  return { id: i.id, identifier: i.identifier, url: i.url, title: i.title, state: todo.name, team: i.team, changed }
}
/**
 * What the hub's tracker sync wrote on a ticket: its progress comment, which says which of the person's agents the
 * work waits on ("waits on nils_coder-factory"), which steps are parked on a question to the person ("deferred": the
 * hub's coder leaves a step so when it needs its owner's answer), and the pull requests of the steps. Gives
 * { waitsOn: [names], asks: steps parked on a question, prs: [{ url, merged }], at }, or null when the hub has
 * written none yet. Reads only.
 */
export async function hubNoteOf(identifier, options) {
  const link = readLinear()
  if (!link || !ISSUE_KEY.test(String(identifier || ''))) return null
  const d = await linearCall(link.key, 'query Note($id: String!) { issue(id: $id) { comments(first: 20) { nodes { body updatedAt } } } }', { id: String(identifier) }, options)
  const c = (d.issue?.comments?.nodes || []).find((x) => /^Progress of the work on this ticket\./.test(String(x.body || '')))
  if (!c) return null
  const body = String(c.body)
  const waitsOn = [...new Set([...body.matchAll(/waits on ([\w\\.-]+)/g)].map((m) => m[1].replace(/\\/g, '')))]
  const asks = body.split('\n').filter((l) => /^- .*: deferred$/.test(l)).length
  const prs = [...body.matchAll(/^- (https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+) \([^)]*\)(, merged as )?/gm)].map((m) => ({ url: m[1], merged: !!m[2] }))
  return { waitsOn, asks, prs, at: Date.parse(c.updatedAt) || null }
}
