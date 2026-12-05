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
  let record = { viewer, teams, team, savedAt: Date.now() }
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
 * The ticket for a class's task: a title and a description in Markdown with what was asked, where it works,
 * the class's instructions and its rules, and the marker line the board uses to know a class. `plan` is
 * what the board worked out for the class (summonPlan in ui.mjs); `repo` is owner/name on GitHub, or null.
 */
export function hubTicket({ className, classId, purpose, task, firstPrompt, systemPrompt, may = [], mayNot = [], repo = null, branch = null, base = null, pr = null, folder = null }) {
  const firstLine = String(task || '').split('\n').map((l) => l.trim()).find(Boolean) || purpose || 'a task'
  const title = `${className}: ${firstLine}`.slice(0, TITLE_MAX)
  const realBranch = branch && branch !== 'no branch' ? branch : null
  const where = [repo ? `Repository: ${repo}` : null, realBranch ? `Branch: ${realBranch}` : null, base ? `Compare with: ${base}` : null, pr ? `Pull request: ${pr}` : null].filter(Boolean)
  // The folder on this Mac means nothing on the hub, and its path names the person's home folder: the ticket
  // says the repository instead, and drops the prompt's own Folder and Branch lines, which the lines above hold.
  const local = (t) => (folder ? String(t || '').split(folder).join(repo || 'the repository') : String(t || ''))
  const prompt = local(firstPrompt).split('\n').filter((l) => !/^aretuza-class: /.test(l) && !/^(Folder|Branch): /.test(l)).join('\n').trim()
  const list = (xs) => xs.map((x) => `- ${x}`).join('\n')
  const description = [
    `Handed to my hub agents from the Aretuza.Code board, as ${/^[AEIOU]/i.test(className) ? 'an' : 'a'} ${className}. ${purpose || ''}`.trim(),
    where.length ? where.join('\n') : null,
    `## The task\n\n${prompt || firstLine}`,
    `## How to work: the ${className}'s instructions\n\n${local(systemPrompt).trim()}`,
    may.length || mayNot.length ? `## Its rules\n\nIt may:\n${list(may)}\n\nIt may not:\n${list(mayNot)}` : null,
    `aretuza-class: ${classId}`,
  ].filter(Boolean).join('\n\n')
  return { title, description: description.slice(0, BODY_MAX) }
}

/**
 * Makes the ticket in the picked team, assigned to the person, in the team's Todo state (or its first state
 * that is not started), so their hub's automatic pickup takes it. Gives { id, identifier, url, title }.
 */
export async function createHubTicket({ title, description }, options) {
  const link = readLinear()
  if (!link) throw new Error('Connect Linear in Settings first: the hub takes tasks as Linear tickets.')
  if (!link.team?.id) throw new Error('Pick the Linear team for your hub tickets in Settings first.')
  const t = clean(title, TITLE_MAX)
  if (!t) throw new Error('The ticket needs a title.')
  const body = String(description ?? '').replace(/\r\n?/g, '\n').slice(0, BODY_MAX)
  const states = await linearCall(link.key, 'query States($team: String!) { team(id: $team) { states { nodes { id name type position } } } }', { team: link.team.id }, options)
  const nodes = states.team?.states?.nodes || []
  const todo = nodes.find((s) => s.type === 'unstarted' && /^to ?do$/i.test(s.name)) || nodes.filter((s) => s.type === 'unstarted').sort((a, b) => (a.position ?? 0) - (b.position ?? 0))[0]
  if (!todo) throw new Error(`The team ${link.team.name || link.team.key} in Linear has no Todo state.`)
  const input = { teamId: link.team.id, title: t, description: body, assigneeId: link.viewer?.id, stateId: todo.id }
  const d = await linearCall(link.key, 'mutation Hand($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id identifier url title } } }', { input }, options)
  const issue = d.issueCreate?.issue
  if (!d.issueCreate?.success || !issue?.id) throw new Error('Linear did not make the ticket.')
  return { id: clean(issue.id, 80), identifier: clean(issue.identifier, 40), url: /^https:\/\//.test(issue.url || '') ? clean(issue.url, 400) : null, title: clean(issue.title, TITLE_MAX), state: todo.name, team: link.team }
}
