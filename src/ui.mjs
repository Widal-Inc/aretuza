// The sessions board: `aretuza ui` opens a page in the browser that shows every coding agent session on
// this computer, sorted by what needs the person, and lets them bring a session's terminal tab to the
// front or type a one-line message into it. The page listens on 127.0.0.1 only and sends nothing
// anywhere, except the summaries, the Ask bar and the Library's grades, Ask the Library and Did I do it?
// (src/library-learn.mjs), which run the person's own `claude -p` with a small model, and the
// Library's parts that talk to code.widal.com, all from this server: on a computer linked there (with
// "aretuza board login" or the Library's Connect button, src/board-connect.mjs), the ids and titles of the
// lessons learned, with the computer's token (src/library-sync.mjs); and once a day the public list of
// courses, with no token (src/library-courses.mjs). The page itself never calls the network. The Settings
// page (/settings) also lets this server read the person's hub with their token (src/hub.mjs), and check their
// Linear key and make a Linear ticket for Summon on the hub and for Move to hub (src/linear.mjs, src/move.mjs). The
// server sends no notification:
// the native ones come from the Aretuza.Code menu bar app (macos/), which reads /api/board, and the browser's own
// from the board's page while it is open.
// The pull requests (src/prs.mjs) are read with the person's own `gh` sign-in, like CI and deploys, and the
// changes the /prs page asks for (a merge, a review asked for, checks run again, ready, close) go through `gh` too,
// only after the person confirms them on the page.
//
// Sources, all read-only: Claude Code's record of each running session (<Claude folder>/sessions/<pid>.json:
// session id, folder, name, busy or idle), the session logs in <Claude folder>/projects, the task lists in
// <Claude folder>/tasks, this tool's per-session records (cost, context, cache, branch, ticket), Codex's
// logs, `ps` for each process's terminal, and AppleScript for the Terminal or iTerm2 tab that owns it.
import { createServer } from 'node:http'
import { execFile } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, realpathSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { promisify } from 'node:util'
import { ROOT, version } from './app.mjs'
import { claudeDir, codexDir, envSetting, home, shortPath } from './paths.mjs'
import { HUB_TOKEN, fetchHubSessions, fetchHubTranscript, forgetHub, freshHubSessions, hubAddress, hubSessionsRead, hubView, readHub, resetHubView, saveHub, tokenPlace } from './hub.mjs'
import { checkLinear, chooseTeam, connectLinear, createHubTicket, findIssues, forgetLinear, handIssueToHub, hubNoteOf, hubTicket, linearView, readIssue, teamFor } from './linear.mjs'
import { nudgeConfig } from './nudge.mjs'
import { tmuxEnter, tmuxPanes, tmuxProgram, tmuxRuns, tmuxShow, tmuxStart, tmuxType } from './tmux.mjs'
import { LibrarySync } from './library-sync.mjs'
import { LibraryCourses, readingList } from './library-courses.mjs'
import { BoardConnect } from './board-connect.mjs'
import { EXPLAIN, LibraryTutor, answerInput, askInput, lessonsIn, publicCurriculum, questionOf, said } from './library-learn.mjs'
import { readTutorials, tutorialView, withTutorials } from './library-tutorials.mjs'
import { CLASS_ID, canRun, classArgs, classRecords, cleanRunFiles, codexClassArgs, effortFor, fillTemplate, geminiClassArgs, geminiFirstPrompt, geminiSettings, hubOf, isCheckRule, loadClasses, pickAgent, pickModel, plainRules, plainRulesOn, readsOnly, realDir, recordByName, rulesOf, runFileOf, saveRecord, sessionName, settingsFileOf, shortMay, slugOf, trusted, trustTeam, writeRunFile, writeSettingsFile } from './classes.mjs'
import { AGENTS, AGENT_IDS, CODEX_KEY_ARGS, GEMINI_LEVELS, LEVELS, agentId, agentStatus, agentsStatus, forgetStatus, geminiBase, levelsOf, needAgent, pickModelFor, promptFlagOf, readyOrThrow, savedWords, signInSettings, startArgs } from './agents.mjs'
import { OWN, PROVIDERS, chooseAccount, keyEnv, keysPlace, kindWords, listKeys, providerOf, removeKey, saveKey, setDefaultKey } from './keys.mjs'
import { available, fitEffort, isTier, markStarted, pickerOptions, refuseRefused, resolveModel, setModelMode, tiersView } from './model-tiers.mjs'
import { keysIn } from './check-log.mjs'
import { methodOf, methodWords } from './method.mjs'
import { PICKUP_DAYS, checkTicket, findPickups, gitFacts, moveTicket, moveView, readMoves, readiness, saveMove, startedFor } from './move.mjs'
import { encodeIco, encodePng } from './png.mjs'
import { PR_ACTIONS, PR_KEY, PullRequests, autoTellable, checksOf, prSettingsOf } from './prs.mjs'
import { LOOKS, OLD_LOOKS, cleanLook } from './ui/look.js'

const run = promisify(execFile)
const PUBLIC = join(ROOT, 'src', 'ui')
/** An idle session waits for its person this long, then it counts as parked. */
export const YOUR_TURN_HOURS = 3
const HOME = () => homedir()

const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return null } }
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
/** The folder where Claude Code keeps the logs of the sessions of a project folder. */
export const projectDir = (cwd) => join(claudeDir(), 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'))
const short = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s }

// ---- a session's last message on /api/board. A long message usually ends with its question, so the board
// keeps its start and its end, and the page loads the whole text from /api/session/<id> when it shows it.
/** The longest last message that /api/board carries whole. */
export const LAST_TEXT_MAX = 1200
/** At most this many characters of the start of a longer message: its first whole sentences. */
export const LAST_TEXT_HEAD = 300
/** The mark between the start and the end of a message that was cut. */
export const CUT_MARK = '…'
/**
 * A last message as the board carries it, on one line: whole when it has at most `max` characters, else its
 * first whole sentences (at most LAST_TEXT_HEAD characters, none when the first sentence is longer), the mark
 * " … ", and its end from the start of a sentence, so the result has at most `max` characters. A code block
 * cut in two is closed and opened again, so a page that leaves out code blocks leaves out only code.
 * Returns { text, cut }.
 */
export function keepEnds(text, max = LAST_TEXT_MAX) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim()
  if (t.length <= max) return { text: t, cut: false }
  let headEnd = 0
  for (const m of t.slice(0, LAST_TEXT_HEAD + 1).matchAll(/[.!?]["')\]]*(?= )/g)) headEnd = m.index + m[0].length
  let head = t.slice(0, headEnd)
  const room = max - head.length - CUT_MARK.length - 10
  let from = t.length - room
  // The end starts with a whole sentence when one starts in its first 300 characters, else with a whole word.
  const next = t.slice(from, from + 300).match(/[.!?]["')\]]* (?=\S)/)
  if (next) from += next.index + next[0].length
  else { const sp = t.indexOf(' ', from); if (sp >= 0 && sp < from + 80) from = sp + 1 }
  let tail = t.slice(from)
  const fences = (x) => (x.match(/```/g) || []).length
  if (fences(head) % 2) head += ' ```'
  if (fences(t.slice(0, from)) % 2) tail = '``` ' + tail
  return { text: head ? `${head} ${CUT_MARK} ${tail}` : `${CUT_MARK} ${tail}`, cut: true }
}
// The things each session's last message asks for on its "Waiting on you: ..." line, read from the whole
// message: the line can be anywhere in it, and /api/board carries a long message cut and on one line.
const askLines = new Map() // session id -> [text]

// ---- reading a session log incrementally (they reach 100+ MB, so only the tail first, then new bytes)
const logs = new Map() // file -> { offset, state }
export function freshState() {
  return { title: null, lastPrompt: null, lastText: null, lastTextAt: null, steps: [], files: new Map(), prs: new Map(), branch: null, lastAt: null, model: null, errors: 0, partial: false, calls: new Map(), bg: new Map(), bgDone: new Set(), unanswered: new Map(), compacts: [], openCalls: new Map(), turns: [] }
}
// The conversation as the details panel shows it: the person's requests and the agent's answers, newest last. It is
// read from the log like the last prompt, kept in memory only, and never written anywhere.
const TURNS = 40
const TURN_MAX = 6000
function addTurn(state, who, text, at) {
  const t = String(text || '').trim()
  if (!t) return
  const last = state.turns.at(-1)
  // An answer in several text blocks of one message reads as one.
  if (last && last.who === who && who === 'it' && at && last.at && at - last.at < 2000) { last.text = `${last.text}\n\n${t}`.slice(0, TURN_MAX); return }
  state.turns.push({ who, text: t.slice(0, TURN_MAX), at: at || null })
  if (state.turns.length > TURNS) state.turns.shift()
}
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
function stepOf(name, input = {}) {
  if (name === 'Bash') return { kind: 'command', what: short(input.description || input.command, 90), detail: short(input.command, 400) }
  if (EDIT_TOOLS.has(name)) return { kind: 'edit', what: input.file_path || input.notebook_path || '', file: input.file_path || input.notebook_path }
  if (name === 'Read') return { kind: 'read', what: input.file_path || '' }
  if (name === 'Grep' || name === 'Glob') return { kind: 'search', what: short(input.pattern, 90) }
  if (name === 'Task' || name === 'Agent') return { kind: 'subagent', what: short(input.description || input.prompt, 90) }
  if (name === 'WebSearch' || name === 'WebFetch') return { kind: 'web', what: short(input.query || input.url, 90) }
  return { kind: 'tool', what: short(name, 60) }
}
// Background work of a session: a shell command, a watch or a helper agent that it started to run on
// its own. Claude Code says in the log when one starts ("running in background with ID: <id>", "Monitor
// started (task <id>", "agentId: <id>") and sends a task notification with its status when it ends.
const BG_STARTED = [/running in background with ID: (\w+)/, /Monitor started \(task (\w+)/, /agentId: (\w+)/]
const BG_ENDED = /<task-id>(\w+)<\/task-id>[\s\S]{0,600}?<status>(completed|failed|killed|stopped|expired|cancelled|timed_out|error)<\/status>/g
/** Background work older than this counts no more: a restart of Claude Code can end it without a notice. */
export const BACKGROUND_HOURS = 6
function noteBackground(state, content, at) {
  const parts = typeof content === 'string' ? [{ text: content }] : Array.isArray(content) ? content : []
  for (const b of parts) {
    const text = b?.type === 'tool_result' ? (typeof b.content === 'string' ? b.content : JSON.stringify(b.content ?? '')) : b?.text ?? (typeof b === 'object' ? '' : String(b))
    if (!text) continue
    if (b?.type === 'tool_result') {
      for (const re of BG_STARTED) {
        const hit = text.match(re)
        if (hit) { state.bg.set(hit[1], { what: state.calls.get(b.tool_use_id)?.what || 'background work', at }); break }
      }
      const stopped = text.match(/Successfully stopped task: (\w+)/)
      if (stopped) state.bgDone.add(stopped[1])
    }
    for (const hit of text.matchAll(BG_ENDED)) state.bgDone.add(hit[1])
  }
}
/**
 * Where each rule about a session starts: the board's own signals (a session that seems stuck, two sessions
 * that may change the same files) and the Library's practice items use these same numbers.
 *   - contextTokens, cacheMinutes, asks, costToday: the practice items about a full context window, a cache
 *     about to end on a session that waits, many open asks, and a high cost today;
 *   - stuckRepeat, stuckRepeatFailed, stuckRepeatMinutes: the same command run again and again (stuckOf);
 *   - stuckCommands, stuckMinutes: a long run of commands without a change to a file (stuckOf);
 *   - sharedFileHours: how long a change to a file counts when two sessions changed it (overlapsOf).
 */
export const SIGNAL = Object.freeze({ contextTokens: 150_000, cacheMinutes: 10, asks: 3, costToday: 20, stuckRepeat: 4, stuckRepeatFailed: 6, stuckRepeatMinutes: 10, stuckCommands: 15, stuckMinutes: 25, sharedFileHours: 2 })
/**
 * The states in which the board looks for a session that seems stuck: it runs now. A session that waits on its
 * own background work (state "background") waits by design, so it is never marked, however long its last turn ran.
 */
export const STUCK_STATES = new Set(['working'])
/**
 * Whether a session seems stuck, from the steps of its own thread (not its helper agents), or null:
 *   - repeat: it ran the same command at least SIGNAL.stuckRepeat times in the last SIGNAL.stuckRepeatMinutes
 *     minutes without changing a file in between, or at least SIGNAL.stuckRepeatFailed times in that time with
 *     SIGNAL.stuckRepeat or more of them failing, changes or not (a fix that keeps failing);
 *   - run: it ran at least SIGNAL.stuckCommands commands since it last changed a file, the first of them at
 *     least SIGNAL.stuckMinutes minutes ago, and SIGNAL.stuckRepeat or more of them failed. Only for a session
 *     that changes files: one that only reads, such as a review, runs commands by design. A long run in which
 *     nothing fails is work such as watching checks, a deploy or reading code, not a loop.
 * Returns { kind: 'repeat' or 'run', n: how many runs, minutes: since the first of them, since: when that was,
 * what: the repeated command's description (null for a run), failed: how many of the n failed }.
 */
export function stuckOf(log, now = Date.now()) {
  const own = (log?.steps || []).filter((x) => !x.sub)
  let cut = own.length
  while (cut > 0 && own[cut - 1].kind !== 'edit') cut--
  const sinceEdit = own.slice(cut)
  const from = now - SIGNAL.stuckRepeatMinutes * 60e3
  const tally = (steps) => {
    const m = new Map()
    for (const x of steps) {
      if (x.kind !== 'command' || !x.at || x.at < from || x.at > now) continue
      const k = x.detail || x.what
      const e = m.get(k) || { what: x.what || k, n: 0, failed: 0, since: x.at }
      e.n++
      if (x.err) e.failed++
      e.since = Math.min(e.since, x.at)
      m.set(k, e)
    }
    return [...m.values()].sort((a, b) => b.n - a.n || a.since - b.since)
  }
  const again = tally(sinceEdit).find((e) => e.n >= SIGNAL.stuckRepeat) || tally(own).find((e) => e.n >= SIGNAL.stuckRepeatFailed && e.failed >= SIGNAL.stuckRepeat)
  if (again) return { kind: 'repeat', n: again.n, minutes: Math.max(1, Math.round((now - again.since) / 60e3)), since: again.since, what: again.what, failed: again.failed }
  const cmds = sinceEdit.filter((x) => x.kind === 'command')
  const first = cmds.find((x) => x.at)?.at
  const failedCmds = cmds.filter((x) => x.err).length
  if (log?.files?.size && cmds.length >= SIGNAL.stuckCommands && first && now - first >= SIGNAL.stuckMinutes * 60e3 && failedCmds >= SIGNAL.stuckRepeat) {
    return { kind: 'run', n: cmds.length, minutes: Math.round((now - first) / 60e3), since: first, what: null, failed: failedCmds }
  }
  return null
}
/**
 * Which sessions may change the same files: for each session that runs, the others that changed one of the
 * same files in the last SIGNAL.sharedFileHours hours (the same path, or the same path in another copy of one
 * repository), that work in the same folder, or that work on the same branch of one repository. A session idle
 * for hours, an ended one and one on a hub are left out: they change nothing on this computer now.
 * Returns a Map from each session id that runs to a list, those with shared files first and then the newest:
 * { id, name, files: the shared files as paths in this session's folder, newest first, at most 5, filesCount,
 * copy: true when a file is in another copy of the repository, sameFolder, branch: the shared branch or null,
 * at: the newest change to a shared file, or null }.
 */
export function overlapsOf(sessions = [], now = Date.now()) {
  const live = (sessions || []).filter((s) => s?.id && !s.hub && s.state !== 'ended' && s.state !== 'parked')
  const rel = (s, f) => (s.cwd && String(f).startsWith(s.cwd + '/') ? String(f).slice(s.cwd.length + 1) : null)
  const recent = new Map(live.map((s) => [s.id, (s.files || []).filter((f) => f?.file && f.last && now - f.last <= SIGNAL.sharedFileHours * 3600e3)]))
  const out = new Map(live.map((s) => [s.id, []]))
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j]
      const sameFolder = !!a.cwd && a.cwd === b.cwd
      const where = (s) => s.repo || s.cwd
      const branch = a.branch && a.branch === b.branch && where(a) && where(a) === where(b) ? a.branch : null
      const sameRepo = !!a.repo && a.repo === b.repo
      const theirs = new Map()
      for (const f of recent.get(b.id)) {
        theirs.set(f.file, f)
        const r = sameRepo && rel(b, f.file)
        if (r) theirs.set(`rel:${r}`, f)
      }
      const shared = []
      for (const f of recent.get(a.id)) {
        const r = sameRepo && rel(a, f.file)
        const g = theirs.get(f.file) || (r && theirs.get(`rel:${r}`))
        if (g) shared.push({ mine: f.file, theirs: g.file, last: Math.max(f.last, g.last) })
      }
      if (!sameFolder && !branch && !shared.length) continue
      shared.sort((x, y) => y.last - x.last)
      const entry = (me, other, side) => ({
        id: other.id, name: nameOf(other), files: shared.slice(0, 5).map((f) => rel(me, f[side]) || f[side]), filesCount: shared.length,
        copy: shared.some((f) => f.mine !== f.theirs), sameFolder, branch, at: shared[0]?.last || null,
      })
      out.get(a.id).push(entry(a, b, 'mine'))
      out.get(b.id).push(entry(b, a, 'theirs'))
    }
  }
  for (const list of out.values()) list.sort((x, y) => (y.filesCount ? 1 : 0) - (x.filesCount ? 1 : 0) || (y.at || 0) - (x.at || 0))
  return out
}
/** The background work of a session that has started and not ended (in the part of the log read). */
export function pendingBackground(log) {
  if (!log?.bg) return []
  const since = Date.now() - BACKGROUND_HOURS * 3600e3
  return [...log.bg.entries()].filter(([id, b]) => !log.bgDone.has(id) && b.at && b.at > since).map(([id, b]) => ({ id, ...b }))
}

export function eat(state, line) {
  let o
  try { o = JSON.parse(line) } catch { return }
  const at = o.timestamp ? Date.parse(o.timestamp) : null
  if (at) state.lastAt = at
  if (o.gitBranch) state.branch = o.gitBranch
  if (o.type === 'ai-title' && o.aiTitle) state.title = o.aiTitle
  if (o.type === 'last-prompt' && o.lastPrompt) state.lastPrompt = o.lastPrompt
  if (o.type === 'queue-operation' && typeof o.content === 'string') noteBackground(state, o.content, at)
  if (typeof o.attachment?.prompt === 'string') noteBackground(state, o.attachment.prompt, at)
  if (o.type === 'pr-link' && o.prUrl) state.prs.set(o.prUrl, { number: o.prNumber, url: o.prUrl, repo: o.prRepository })
  // When the conversation was compacted, by /compact or on its own: a practice card about the context checks it.
  if (o.type === 'system' && o.subtype === 'compact_boundary' && at) { state.compacts.push(at); if (state.compacts.length > 50) state.compacts.shift() }
  const m = o.message
  if (!m || typeof m !== 'object') return
  if (o.type === 'user') noteBackground(state, m.content, at)
  if (o.type === 'user' && typeof m.content === 'string' && !o.isSidechain && !m.content.startsWith('<')) { state.lastPrompt = m.content; state.openCalls.clear(); addTurn(state, 'you', m.content, at) }
  if (o.type === 'user' && Array.isArray(m.content)) {
    for (const b of m.content) {
      if (b?.type === 'text' && !o.isSidechain && b.text && !b.text.startsWith('<')) { state.lastPrompt = b.text; state.openCalls.clear(); addTurn(state, 'you', b.text, at) }
      if (b?.type === 'tool_result') state.openCalls.delete(b.tool_use_id)
      if (b?.type === 'tool_result' && b.is_error) state.errors++
      // The step of a call that failed is marked, so a command that fails again and again shows as such.
      if (b?.type === 'tool_result' && state.unanswered.has(b.tool_use_id)) { if (b.is_error) state.unanswered.get(b.tool_use_id).err = true; state.unanswered.delete(b.tool_use_id) }
    }
  }
  if (o.type === 'assistant' && Array.isArray(m.content)) {
    if (m.model) state.model = m.model
    for (const b of m.content) {
      if (b?.type === 'text' && b.text && !o.isSidechain) { state.lastText = b.text; state.lastTextAt = at; addTurn(state, 'it', b.text, at) }
      if (b?.type === 'tool_use') {
        if (b.input?.run_in_background || b.name === 'Monitor') state.calls.set(b.id, { what: short(b.input?.description || b.input?.command || b.input?.prompt || b.name, 90) })
        if (state.calls.size > 200) state.calls.delete(state.calls.keys().next().value)
        const s = { at, sub: !!o.isSidechain, ...stepOf(b.name, b.input || {}) }
        state.steps.push(s)
        if (state.steps.length > 400) state.steps.splice(0, state.steps.length - 400)
        if (b.id) { state.unanswered.set(b.id, s); if (state.unanswered.size > 100) state.unanswered.delete(state.unanswered.keys().next().value) }
        // A call of the session itself that has no result yet: the one a permission prompt asks about.
        if (b.id && !o.isSidechain) {
          const i = b.input || {}
          // The message the call is in: Claude Code writes each block of one message on a line of its own, with the
          // message's id. A permission prompt asks about the calls of the newest message, one after another.
          state.callBatch = m.id || o.uuid || at
          state.openCalls.set(b.id, { batch: state.callBatch, id: b.id, tool: String(b.name || ''), command: b.name === 'Bash' && typeof i.command === 'string' ? i.command.slice(0, 4000) : null, description: short(i.description, 200) || null, path: i.file_path || i.notebook_path || null, url: typeof i.url === 'string' ? i.url.slice(0, 400) : null, at })
          if (state.openCalls.size > 50) state.openCalls.delete(state.openCalls.keys().next().value)
        }
        if (s.file) {
          const f = state.files.get(s.file) || { file: s.file, edits: 0, last: 0 }
          f.edits++; f.last = at || f.last
          state.files.set(s.file, f)
        }
      }
    }
  }
}
export function readLog(file) {
  let size
  try { size = statSync(file).size } catch { return null }
  let entry = logs.get(file)
  if (!entry || size < entry.offset) {
    entry = { offset: Math.max(0, size - 3_000_000), state: freshState(), started: false }
    entry.state.partial = entry.offset > 0
    logs.set(file, entry)
  }
  if (size > entry.offset) {
    const fd = openSync(file, 'r')
    try {
      const buf = Buffer.alloc(size - entry.offset)
      readSync(fd, buf, 0, buf.length, entry.offset)
      let text = buf.toString('utf8')
      // Only the very first read of a log that is longer than the tail starts inside a line.
      const first = !entry.started && entry.offset > 0
      const cut = text.lastIndexOf('\n')
      if (cut < 0) return entry.state
      text = text.slice(0, cut)
      entry.offset += Buffer.byteLength(text, 'utf8') + 1
      const lines = text.split('\n')
      entry.started = true
      if (first) lines.shift()
      for (const line of lines) if (line) eat(entry.state, line)
    } finally { closeSync(fd) }
  }
  return entry.state
}

// ---- terminals: which app and tab owns each tty (cached for 4 seconds)
let terms = { at: 0, map: new Map() }
async function terminals(procs) {
  if (Date.now() - terms.at < 4000) return terms.map
  procs = procs || await processes()
  const runningApps = new Set([...procs.values()].map((p) => (p.command.match(/\/(Terminal|iTerm)\.app\//) || [])[1]).filter(Boolean))
  const map = new Map()
  const scripts = {
    Terminal: 'set out to ""\nset sep to character id 9\ntell application "Terminal"\nrepeat with w in windows\nset i to 0\nrepeat with t in tabs of w\nset i to i + 1\nset out to out & (tty of t) & sep & (id of w) & sep & i & sep & (custom title of t) & sep & (selected of t) & linefeed\nend repeat\nend repeat\nend tell\nreturn out',
    iTerm2: 'set out to ""\nset sep to character id 9\ntell application "iTerm2"\nrepeat with w in windows\nset i to 0\nrepeat with t in tabs of w\nset i to i + 1\nrepeat with s in sessions of t\nset out to out & (tty of s) & sep & (id of w) & sep & i & sep & (name of s) & sep & "false" & linefeed\nend repeat\nend repeat\nend repeat\nend tell\nreturn out',
  }
  for (const [app, script] of Object.entries(scripts)) {
    try {
      // ARETUZA_UI_TERMINALS=0 reads no tab of Terminal or iTerm2: the tests set it, so they never read a person's tabs.
      if (envSetting('UI_TERMINALS') === '0' || !runningApps.has(app === 'Terminal' ? 'Terminal' : 'iTerm')) continue
      const { stdout } = await run('osascript', ['-e', script], { timeout: 4000 })
      for (const line of stdout.split('\n')) {
        const [tty, win, tabIndex, title, selected] = line.split('\t')
        if (tty) map.set(tty.replace('/dev/', ''), { app, win, tab: Number(tabIndex), title: (title || '').trim(), selected: selected === 'true' })
      }
    } catch { /* the app is not running, or Automation is not allowed yet */ }
  }
  // Sessions inside tmux (tmux.mjs): on Linux, and on a Mac for sessions that run in tmux. A pane's tty is never
  // a Terminal or iTerm2 tab's, which is the tty of the tmux client.
  if (tmuxProgram() && (envSetting('TMUX_PATH') || tmuxRuns(procs))) for (const [tty, t] of await tmuxPanes()) map.set(tty, t)
  terms = { at: Date.now(), map }
  return map
}
/** What the board cannot do yet on Windows, where it shows Claude Code sessions from their own files only. */
export const WINDOWS_NOTE = 'Starting a session, Go to tab and typing into a session are not built for Windows yet. Run your agents in WSL inside tmux to use them there.'
async function processes() {
  // Windows has no ps. Until the board reads its process list another way, it sees no processes there: Claude Code
  // sessions still show from their own files, without a terminal, and Codex and Antigravity CLI sessions do not.
  if (process.platform === 'win32') return new Map()
  const { stdout } = await run('ps', ['-axo', 'pid=,ppid=,tty=,stat=,lstart=,command='])
  const out = new Map()
  for (const line of stdout.split('\n')) {
    const m = line.match(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(\w{3} \w{3}\s+\d+ [\d:]+ \d{4})\s+(.*)$/)
    // A process without a terminal has the tty ?? on macOS and ? on Linux: both become ??.
    if (m) out.set(Number(m[1]), { pid: Number(m[1]), ppid: Number(m[2]), tty: m[3] === '?' ? '??' : m[3], stat: m[4], started: Date.parse(m[5]), command: m[6] })
  }
  return out
}

// ---- the sessions
function ownRecord(id) { return readJson(join(home(), 'sessions', `${id}.json`)) }
function currentTask(id) {
  const dir = join(claudeDir(), 'tasks', id)
  if (!existsSync(dir)) return null
  let tasks = []
  for (const f of readdirSync(dir)) if (f.endsWith('.json')) { const t = readJson(join(dir, f)); if (t) tasks.push(t) }
  const doing = tasks.find((t) => t.status === 'in_progress')
  return { doing: doing ? doing.activeForm || doing.subject : null, done: tasks.filter((t) => t.status === 'completed').length, total: tasks.length }
}
function costToday(w) {
  if (!w) return null
  const today = new Date().toLocaleDateString('sv-SE')
  if (w.day !== today) return 0
  return Math.max(0, (w.cost ?? 0) - (w.dayStart ?? 0))
}
/** Where a Claude Code session stands: working, asks (its last message is a question), yourturn, or parked. */
export function stateOf(cc, log, now) {
  if (cc.status === 'busy') return { state: 'working', since: cc.statusUpdatedAt }
  const since = Number(cc.statusUpdatedAt || log?.lastAt || now)
  // Claude Code says in its session file when it waits for the person in a dialog: a permission prompt (to run a
  // command, edit a file, ...), a plan to approve, or input an MCP server needs. Seen with Claude Code 2.1.337 on
  // 5 Dec 2026: status "waiting" and waitingFor "permission prompt" while a Bash command waited for a yes.
  if (cc.status === 'waiting') return { state: 'asks', since, waiting: String(cc.waitingFor || '').slice(0, 200) || 'your answer' }
  const asks = /\?\s*$/.test((log?.lastText || '').trim())
  // A session that ended its turn with background work still running wakes up when that work ends: it
  // does not wait for its person, unless its last message asks them something.
  if (!asks && pendingBackground(log).length) return { state: 'background', since }
  if (now - since > YOUR_TURN_HOURS * 3600e3) return { state: 'parked', since }
  return { state: asks ? 'asks' : 'yourturn', since }
}

/** A waitingFor of Claude Code that is a permission prompt: "permission prompt", or "approve Bash: <command>" in other versions. */
export const PERMISSION_WAIT = /permission|^approve (?!plan)/i
/**
 * The call a permission prompt asks about: the first call of the session's newest message that has no result yet,
 * as the log has it ({ id, tool, command, description, path, url, at }), or null. Claude Code asks about the calls
 * of a message one after another, in their order; a call of an older message that never got a result counts not.
 */
export function waitingCall(log) {
  if (!log?.openCalls?.size) return null
  for (const c of log.openCalls.values()) if (c.batch === log.callBatch) { const { batch, ...call } = c; return call }
  return null
}

// ---- classes: which sessions the board started as a class (see classes.mjs). Three signals, trusted in this
// order: the board's own record, kept by the session id it chose with --session-id; the session's name, when
// the person gave it (nameSource "user") and it starts with a known class id and a hyphen, so a project
// folder called "builder" is not taken for a Builder; and the marker "aretuza-class: <id>" (or "widal-class: <id>", from before the change of name) on the first line of
// the first prompt. Only a session found by its record claims the class's rules: the board started it.
let known = { at: 0, classes: new Map() }
function knownClasses() {
  if (Date.now() - known.at > 30e3) { try { known = { at: Date.now(), classes: loadClasses().classes } } catch { known = { at: Date.now(), classes: new Map() } } }
  return known.classes
}
const markers = new Map() // session id -> the class id on the first line of its first prompt, or null
function markerOf(id, logFile) {
  if (markers.has(id)) return markers.get(id)
  if (!logFile || !existsSync(logFile)) return null
  const first = firstPrompt(logFile)
  const m = String(first || '').match(/^(?:aretuza|widal)-class: ([a-z][a-z0-9-]{0,30})\s*(\n|$)/)
  // A log without a first prompt yet is read again on a later call.
  if (first != null) markers.set(id, m ? m[1] : null)
  return m ? m[1] : null
}
function lessonTitle(id) {
  try { return libraryCurriculum().tracks.flatMap((t) => t.lessons || []).find((l) => l.id === id)?.title || null } catch { return null }
}
/** The class of a session, or null: { id, name, how: record, name or marker, ... }. */
export function classOf(id, { name = null, nameSource = null, logFile = null, marker = null } = {}) {
  const r = classRecords()[id]
  const k = knownClasses()
  if (r && CLASS_ID.test(String(r.class))) {
    const c = k.get(r.class)
    const lesson = r.lesson || c?.lesson?.id || null
    return { id: r.class, name: r.className || c?.name || r.class, how: 'record', source: r.source || null, round: r.round || null, maxRounds: r.maxRounds || null,
      target: r.target ? { name: r.target.name || null, branch: r.target.branch || null } : null, targetBranch: r.targetBranch || null, pr: r.pr || null, model: r.model || null,
      lesson: lesson ? { id: lesson, title: lessonTitle(lesson) } : null, look: r.look || c?.look || null }
  }
  let found = null, how = null
  const named = String(name || '').match(/^([a-z][a-z0-9-]{0,30}?)-/)
  if (nameSource === 'user' && named) {
    // The longest known id that the name starts with, so "judge-x" is a Judge even if a class "judge-x" is unknown.
    const ids = [...k.keys()].filter((c) => String(name).startsWith(`${c}-`)).sort((a, b) => b.length - a.length)
    if (ids.length) { found = ids[0]; how = 'name' }
  }
  if (!found) { const m = marker || markerOf(id, logFile); if (m && k.has(m)) { found = m; how = 'marker' } }
  if (!found) return null
  const c = k.get(found)
  return { id: found, name: c.name, how, source: c.source, lesson: c.lesson?.id ? { id: c.lesson.id, title: lessonTitle(c.lesson.id) } : null, look: c.look || null }
}

// The options of Claude Code that take a value, so the word after them is that value and not the prompt.
// A list option (<items...> in `claude --help`) takes every word up to the next option.
const TAKES_VALUE = new Set(['--model', '--effort', '--permission-mode', '--session-id', '-n', '--name', '--append-system-prompt', '--append-system-prompt-file', '--system-prompt', '--system-prompt-file', '--output-format', '--input-format', '--settings', '--setting-sources', '--fallback-model', '--agent', '--agents', '--max-turns', '--max-budget-usd', '--json-schema', '--plugin-dir', '--plugin-url', '--debug-file', '--permission-prompt-tool', '--permission-prompts', '--autocompact', '--environment', '--remote-control-session-name-prefix', '--system-prompt-snapshot'])
const TAKES_LIST = new Set(['--add-dir', '--allowedTools', '--allowed-tools', '--disallowedTools', '--disallowed-tools', '--tools', '--mcp-config', '--betas', '--file'])
/**
 * Whether a command line is a run of `claude -p` (print mode), read from its options only. The first word that
 * is no option and no option's value starts the prompt, and nothing in the prompt counts: a session started
 * with a task such as "why does mkdir -p fail" stays on the board.
 */
export function isPrintRun(command) {
  const words = String(command || '').trim().split(/\s+/)
  let i = words.findIndex((w) => /(^|\/)(claude|cli\.m?js)$/.test(w))
  i = i < 0 ? 1 : i + 1
  for (; i < words.length; i++) {
    const w = words[i]
    if (w === '--') return false
    if (!w.startsWith('-')) return false
    if (w === '-p' || w === '--print' || /^-[a-zA-Z]*p[a-zA-Z]*$/.test(w) && !w.startsWith('--')) return true
    const name = w.split('=')[0]
    if (w.includes('=')) continue
    // A value never starts with "-": an empty value (--setting-sources "") leaves no word in the process list.
    if (TAKES_VALUE.has(name)) { if (words[i + 1] !== undefined && !words[i + 1].startsWith('-')) i++; continue }
    if (TAKES_LIST.has(name)) { while (words[i + 1] && !words[i + 1].startsWith('-')) i++; continue }
    // --resume and -r take a session id when one follows; alone they open the list of sessions.
    if ((name === '--resume' || name === '-r') && /^[0-9a-f][0-9a-f-]{7,}$/.test(words[i + 1] || '')) i++
  }
  return false
}

async function claudeSessions(procs, termMap) {
  const dir = join(claudeDir(), 'sessions')
  if (!existsSync(dir)) return []
  const now = Date.now()
  const out = []
  for (const f of readdirSync(dir)) {
    if (!/^\d+\.json$/.test(f)) continue
    const cc = readJson(join(dir, f))
    if (!cc?.sessionId || !alive(Number(cc.pid))) continue
    if (cc.kind && cc.kind !== 'interactive') continue
    const proc = procs.get(Number(cc.pid))
    // A run of `claude -p` (a summary or an Ask answer being written, or a script) is no session to show.
    if (proc && isPrintRun(proc.command)) continue
    const log = readLog(join(projectDir(cc.cwd), `${cc.sessionId}.jsonl`))
    const w = ownRecord(cc.sessionId)
    const st = stateOf(cc, log, now)
    const term = proc && proc.tty !== '??' ? termMap.get(proc.tty) : null
    const fg = proc && /\+/.test(proc.stat)
    const task = currentTask(cc.sessionId)
    const logFile = join(projectDir(cc.cwd), `${cc.sessionId}.jsonl`)
    const said = keepEnds(log?.lastText)
    askLines.set(cc.sessionId, asksFromText(log?.lastText))
    out.push({
      cls: classOf(cc.sessionId, { name: cc.name, nameSource: cc.nameSource, logFile }),
      id: cc.sessionId, agent: 'Claude Code', pid: Number(cc.pid), name: cc.name || null, cwd: cc.cwd,
      project: cc.cwd.split('/').slice(-1)[0], title: log?.title || null,
      ...st, permission: st.waiting && PERMISSION_WAIT.test(st.waiting) ? waitingCall(log) : null,
      lastAt: log?.lastAt || null, startedAt: Number(cc.startedAt) || proc?.started || null,
      branch: w?.branch || log?.branch || null, ticket: w?.ticket || null,
      model: w?.model || log?.model || null, costToday: costToday(w), costTotal: w?.cost ?? null,
      billing: w?.billing || null, ctx: w?.ctx ?? null, cacheUntil: w?.cacheUntil ?? null,
      lastPrompt: short(log?.lastPrompt, 300), lastText: said.text, lastTextCut: said.cut, lastTextAt: log?.lastTextAt || null,
      task: task?.doing || null, tasksDone: task?.done ?? null, tasksTotal: task?.total ?? null,
      files: [...(log?.files.values() || [])].sort((a, b) => b.last - a.last).slice(0, 40),
      filesCount: log?.files.size || 0, prs: [...(log?.prs.values() || [])].slice(-3), errors: log?.errors || 0,
      lastStep: log?.steps.at(-1) || null, partial: !!log?.partial, background: pendingBackground(log).map((b) => b.what), stuck: STUCK_STATES.has(st.state) ? stuckOf(log, now) : null,
      tty: proc && proc.tty !== '??' ? proc.tty : null, terminal: term ? { app: term.app, title: term.title, tab: term.tab } : null, foreground: !!fg,
      resume: `claude --resume ${cc.sessionId}`,
    })
  }
  return out
}

// Codex keeps one log per session under ~/.codex/sessions/YYYY/MM/DD. A running Codex process is
// matched to the newest log in its folder.
async function codexSessions(procs, termMap) {
  const root = join(codexDir(), 'sessions')
  const codexProcs = [...procs.values()].filter((p) => /(^|\/)codex( |$)/.test(p.command) && !/app-server|helper/i.test(p.command))
  if (!existsSync(root) || !codexProcs.length) return []
  const day = new Date()
  const files = []
  for (let back = 0; back < 3; back++) {
    const d = new Date(day - back * 864e5)
    const dir = join(root, String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'))
    if (existsSync(dir)) for (const f of readdirSync(dir)) if (f.endsWith('.jsonl')) files.push(join(dir, f))
  }
  const out = []
  for (const p of codexProcs) {
    let cwd = null
    try { const { stdout } = await run('lsof', ['-a', '-p', String(p.pid), '-d', 'cwd', '-Fn']); cwd = stdout.split('\n').find((l) => l.startsWith('n'))?.slice(1) } catch {}
    const k = classOfCommand(`codex-${p.pid}`, p.command)
    // A session the board started has its name in its first prompt, so its own log is the one that holds it.
    const newest = files.map((f) => ({ f, m: statSync(f).mtimeMs })).sort((a, b) => b.m - a.m).find(({ f }) => (k.name ? readHead(f).includes(k.name) : !cwd || readHead(f, 4000).includes(cwd)))
    const mt = newest?.m || null
    const term = p.tty !== '??' ? termMap.get(p.tty) : null
    const own = newest ? codexMeta(newest.f) : null
    const rec = k.recordId ? classRecords()[k.recordId] : null
    out.push({
      id: `codex-${p.pid}`, agent: 'Codex', pid: p.pid, name: k.name, cwd, project: cwd ? cwd.split('/').slice(-1)[0] : 'Codex',
      title: null, state: mt && Date.now() - mt < 60e3 ? 'working' : 'yourturn', since: mt, lastAt: mt,
      branch: rec?.branch || null, ticket: null, model: rec?.model || own?.model || null, costToday: null, files: [], filesCount: 0, prs: [], steps: [],
      tty: p.tty !== '??' ? p.tty : null, terminal: term ? { app: term.app, title: term.title, tab: term.tab } : null, foreground: /\+/.test(p.stat),
      resume: own?.id ? `codex resume ${own.id}` : 'codex resume', cls: k.cls, recordId: k.recordId,
    })
  }
  return out
}

/**
 * The class of a Codex or Antigravity CLI session from its command line, where its first prompt is: the record of
 * the session the board started under the name in its marker line ("aretuza-class: judge judge-repo-3f2a"),
 * else the class the marker names. Returns { cls, recordId, name }.
 */
export function classOfCommand(id, command) {
  const c = String(command || '')
  const name = (c.match(/(?:aretuza|widal)-class: [a-z][a-z0-9-]{0,30} ([a-z][a-z0-9-]{1,60})/) || [])[1] || null
  const rec = name ? recordByName(name) : null
  if (rec && CLASS_ID.test(String(rec.class))) return { cls: classOf(rec.id), recordId: rec.id, name }
  return { cls: classOf(id, { marker: (c.match(/(?:aretuza|widal)-class: ([a-z][a-z0-9-]{0,30})/) || [])[1] }), recordId: null, name }
}
/** The first bytes of a file as text, or "" (64 KB by default): enough for the first prompt of a session. */
function readHead(file, n = 65536) {
  try {
    const fd = openSync(file, 'r')
    try { const buf = Buffer.alloc(n); const got = readSync(fd, buf, 0, n, 0); return buf.toString('utf8', 0, got) } finally { closeSync(fd) }
  } catch { return '' }
}
/** The id, folder, kind and model of a Codex session, from the first lines of its log. */
function codexMeta(file) {
  try {
    let meta = null, model = null
    for (const line of readHead(file).split('\n')) {
      let j = null
      try { j = JSON.parse(line) } catch { continue }
      if (j?.type === 'session_meta' && !meta) meta = j.payload || {}
      if (j?.type === 'turn_context' && typeof j.payload?.model === 'string') { model = j.payload.model; break }
    }
    if (!meta || !SESSION_ID.test(String(meta.id || ''))) return null
    return { id: meta.id, cwd: typeof meta.cwd === 'string' ? meta.cwd : null, exec: meta.source === 'exec' || /exec/.test(String(meta.originator || '')), model }
  } catch { return null }
}

// Antigravity CLI (agy): a running agy in a terminal tab is a session. Its subcommands (agy models, agy mcp) and
// its print runs (agy -p) are not. What Aretuza.Code records from agy's status line (antigravity.mjs) gives its
// conversation id, model, branch and the time of its last answer, matched by its folder.
const AGY_SUBCOMMANDS = new Set(['acp', 'agent', 'agents', 'changelog', 'conversations', 'help', 'install', 'mcp', 'mic-serve', 'models', 'plugin', 'plugins', 'remote-control', 'update'])
const AGY_VALUE = new Set(['--add-dir', '--agent', '--conversation', '--effort', '--input-format', '--json-schema', '--log-file', '--mode', '--model', '--output-format', '--print-timeout', '--project', '--resume', '-r', '--settings'])
/** Whether a command line is an interactive session of agy, read from its options until the first prompt. */
export function isAgySession(command) {
  const words = String(command || '').trim().split(/\s+/)
  if (!/(^|\/)agy$/.test(words[0] || '')) return false
  if (words[1] && AGY_SUBCOMMANDS.has(words[1])) return false
  for (let i = 1; i < words.length; i++) {
    const w = words[i]
    if (!w.startsWith('-')) return true
    if (/^--?(prompt-interactive|i)(=|$)/.test(w)) return true
    if (/^(-p|--print|--prompt)(=|$)/.test(w)) return false
    if (AGY_VALUE.has(w)) i++
  }
  return true
}
const agyRecords = () => join(home(), 'antigravity')
/** The newest line that Aretuza.Code recorded of an agy conversation in a folder: { conv, m, br, ts }, or null. */
function agyNewest(cwd) {
  let best = null
  try {
    for (const f of readdirSync(agyRecords())) {
      if (!f.endsWith('.jsonl')) continue
      const file = join(agyRecords(), f)
      const st = statSync(file)
      if (best && st.mtimeMs <= best.mtime) continue
      const text = readFileSync(file, 'utf8').trimEnd()
      let last = null
      try { last = JSON.parse(text.slice(text.lastIndexOf('\n') + 1)) } catch {}
      if (last?.cwd === cwd) best = { ...last, mtime: st.mtimeMs }
    }
  } catch {}
  return best
}
async function agySessions(procs, termMap) {
  const out = []
  for (const p of procs.values()) {
    if (p.tty === '??' || !isAgySession(p.command)) continue
    // A helper that agy starts runs the same program under it: only the agy that a shell started counts.
    if (/(^|\/)agy( |$)/.test(procs.get(p.ppid)?.command || '')) continue
    let cwd = null
    try { const { stdout } = await run('lsof', ['-a', '-p', String(p.pid), '-d', 'cwd', '-Fn']); cwd = stdout.split('\n').find((l) => l.startsWith('n'))?.slice(1) } catch {}
    const last = cwd ? agyNewest(cwd) : null
    const mt = last?.mtime || null
    const term = termMap.get(p.tty)
    const k = classOfCommand(`agy-${p.pid}`, p.command)
    const rec = k.recordId ? classRecords()[k.recordId] : null
    out.push({
      id: `agy-${p.pid}`, agent: 'Antigravity CLI', pid: p.pid, name: k.name, cwd, project: cwd ? cwd.split('/').slice(-1)[0] : 'Antigravity CLI',
      title: null, state: mt && Date.now() - mt < 60e3 ? 'working' : 'yourturn', since: mt || p.started, lastAt: mt,
      branch: last?.br || rec?.branch || null, ticket: null, model: last?.m || rec?.model || null, costToday: null, files: [], filesCount: 0, prs: [], steps: [],
      tty: p.tty, terminal: term ? { app: term.app, title: term.title, tab: term.tab } : null, foreground: /\+/.test(p.stat),
      resume: last?.conv ? `agy --conversation ${last.conv}` : 'agy --continue', cls: k.cls, recordId: k.recordId,
    })
  }
  return out
}

// A class session the board started on Codex or Antigravity CLI that ended today: found by the name in its first
// prompt, in Codex's logs or agy's transcripts, so that Resume can start it again on the same agent.
const owned = new Map() // session name -> { ownId, at } once found
const missed = new Map() // session name -> when it was last looked for and not found
function ownLogOf(rec) {
  const name = rec.sessionName
  if (owned.has(name)) return owned.get(name)
  // A log not found yet is looked for again after 30 seconds, not at every read of the board.
  if (Date.now() - (missed.get(name) || 0) < 30e3) return null
  missed.set(name, Date.now())
  const since = (rec.at || 0) - 60e3
  const holds = (f) => readHead(f).includes(name)
  let hit = null
  if (rec.agent === 'codex') {
    for (let back = -1; back < 2 && !hit; back++) {
      const d = new Date((rec.at || Date.now()) + back * 864e5)
      const dir = join(codexDir(), 'sessions', String(d.getFullYear()), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0'))
      let names = []
      try { names = readdirSync(dir).filter((f) => f.endsWith('.jsonl')) } catch {}
      for (const f of names) {
        const file = join(dir, f)
        try { if (statSync(file).mtimeMs < since) continue } catch { continue }
        if (!holds(file)) continue
        const m = codexMeta(file)
        if (m) { hit = { ownId: m.id, at: statSync(file).mtimeMs }; break }
      }
    }
  } else if (rec.agent === 'gemini') {
    const brain = join(HOME(), '.gemini', 'antigravity-cli', 'brain')
    let dirs = []
    try { dirs = readdirSync(brain) } catch {}
    for (const conv of dirs) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(conv)) continue
      const file = join(brain, conv, '.system_generated', 'logs', 'transcript.jsonl')
      try { if (statSync(file).mtimeMs < since) continue } catch { continue }
      if (holds(file)) { hit = { ownId: conv, at: statSync(file).mtimeMs }; break }
    }
  }
  if (hit) owned.set(name, hit)
  return hit
}
function endedOtherClasses(live) {
  const running = new Set(live.map((s) => s.recordId).filter(Boolean))
  const out = []
  const day = Date.now() - 24 * 3600e3
  for (const [id, r] of Object.entries(classRecords())) {
    if (!['codex', 'gemini'].includes(r?.agent) || !r.sessionName || running.has(id) || !(r.at > day)) continue
    const own = ownLogOf(r)
    if (!own) continue
    const cwd = typeof r.folder === 'string' ? r.folder : null
    out.push({
      cls: classOf(id), id, agent: AGENTS[r.agent].name, name: r.sessionName, state: 'ended', since: own.at, lastAt: own.at, cwd,
      project: cwd ? cwd.split('/').slice(-1)[0] : null, title: null, branch: r.branch || null, ticket: null, model: r.model || null, costToday: null,
      files: [], filesCount: 0, prs: [], ownId: own.ownId, recordId: id,
      resume: r.agent === 'codex' ? `codex resume ${own.ownId}` : `agy --conversation ${own.ownId}`,
      resumable: !startRefusal() && !!cwd && existsSync(cwd),
    })
  }
  return out
}

// The log of a session whose process has ended, found once among the project folders, and the folder
// the session ran in (every line of a Claude Code log names it).
const found = new Map()
function logOf(id) {
  if (found.has(id)) return found.get(id)
  const root = join(claudeDir(), 'projects')
  let hit = null
  if (existsSync(root)) for (const d of readdirSync(root)) { const f = join(root, d, `${id}.jsonl`); if (existsSync(f)) { hit = f; break } }
  found.set(id, hit)
  return hit
}
function cwdOf(file) {
  if (!file) return null
  try {
    const fd = openSync(file, 'r')
    const buf = Buffer.alloc(65536)
    const n = readSync(fd, buf, 0, buf.length, 0)
    closeSync(fd)
    for (const line of buf.toString('utf8', 0, n).split('\n')) { const m = line.match(/"cwd":"((?:[^"\\]|\\.)*)"/); if (m) return JSON.parse(`"${m[1]}"`) }
  } catch {}
  return null
}

// Sessions that ran today but whose process has ended, from this tool's records.
function endedToday(liveIds) {
  const dir = join(home(), 'sessions')
  if (!existsSync(dir)) return []
  const today = new Date().toLocaleDateString('sv-SE')
  const out = []
  for (const f of readdirSync(dir)) {
    const id = f.replace(/\.json$/, '')
    if (liveIds.has(id)) continue
    const w = readJson(join(dir, f))
    if (!w || w.day !== today) continue
    const file = logOf(id)
    const log = file ? readLog(file) : null
    const cwd = cwdOf(file)
    const said = keepEnds(log?.lastText)
    askLines.set(id, asksFromText(log?.lastText))
    out.push({ cls: classOf(id, { logFile: file }), id, agent: 'Claude Code', state: 'ended', since: w.callAt || w.at, lastAt: w.callAt || w.at, cwd, project: cwd ? cwd.split('/').slice(-1)[0] : w.project?.split('/').slice(-1)[0], title: log?.title || null, branch: w.branch, ticket: w.ticket, model: w.model, costToday: costToday(w), billing: w.billing, lastPrompt: short(log?.lastPrompt, 300), lastText: said.text, lastTextCut: said.cut, files: [...(log?.files.values() || [])].sort((a, b) => b.last - a.last).slice(0, 40), filesCount: log?.files.size || 0, prs: [...(log?.prs.values() || [])].slice(-3), resume: `claude --resume ${id}`, resumable: !startRefusal() && !!cwd && existsSync(cwd) })
  }
  return out
}

// The newest board, for the Library's practice items: the page asks for the board every 3 seconds, so the
// Library reads this one instead of asking every process and tab again.
let lastBoard = null
/** Every session the board shows, with the plan's limits and the pull requests that need the person. */
export async function board() {
  const procs = await processes()
  const termMap = await terminals(procs)
  const live = [...await claudeSessions(procs, termMap), ...await codexSessions(procs, termMap), ...await agySessions(procs, termMap)]
  const ended = [...endedToday(new Set(live.map((s) => s.id))), ...endedOtherClasses(live)]
  const limits = readJson(join(home(), 'limits.json'))
  // The person's sessions on a Widal.Factory hub, when this computer is connected to one (hub.mjs).
  const hub = envSetting('UI_HUB') === '0' ? { connected: false, sessions: [] } : hubView()
  const sessions = [...live, ...ended, ...hub.sessions]
  // A hub session that took a ticket of Summon on the hub shows that class's look, and the ticket in its title.
  const taken = Object.values(readSummons()).filter((r) => r?.pickedUp?.hubId)
  for (const r of taken) {
    const s = hub.sessions.find((x) => x.id === `hub:${r.pickedUp.hubId}`)
    if (!s) continue
    const c = knownClasses().get(r.class)
    s.cls = { id: r.class, name: r.className || c?.name || r.class, how: 'hub', source: c?.source || null, look: c?.look ? { ...c.look, id: r.class } : null, lesson: null }
    s.title = `${s.cls.name} on ${r.identifier}: ${String(r.title || '').replace(/^[^:]{1,40}: /, '')}`.slice(0, 200)
    s.ticket = r.identifier
  }
  for (const s of sessions) {
    // The saved key a session the board started runs on, by its name only; nothing for the agent's own sign-in.
    if (!s.hub) { const a = accountOfSession(s, procs); s.account = a && a !== OWN ? a : null }
    const c = summaryCache().items[s.id]
    if (c) s.summary = c
    s.repo = await repoOf(s.cwd)
    for (const p of s.prs || []) { const st = prs.get(p.url); if (st && !st.error) Object.assign(p, { state: st.state, draft: st.draft, review: st.review, checks: st.checks }) }
  }
  // A session moved to the hub (Move to hub, src/move.mjs) carries its ticket, and whether the hub picked it up.
  const moves = readMoves()
  const hubList = hub.connected ? hubSessionsRead() : []
  for (const s of sessions) {
    if (s.hub || !moves[s.id]) continue
    s.moved = moveView(moves[s.id])
    // Until a hub session takes the ticket: the coder the hub started for it, if any.
    const started = !s.moved.pickedUp && hub.connected ? startedFor(moves[s.id], hubList, hub.url) : null
    if (started) s.moved.started = started
  }
  if (hub.connected) watchPickups()
  // Sessions that may change the same files, and the ones that seem stuck (only those that run have steps).
  const overlaps = overlapsOf(sessions)
  for (const s of sessions) {
    s.overlaps = overlaps.get(s.id) || []
    s.stuck = s.stuck || null
    s.actions = s.state === 'working' ? [] : actionsOf(s)
    s.threads = (s.summary?.threads || []).map((t) => { const key = threadKey(t); return { ...t, key, split: splitMarks()[s.id]?.[key] || null } })
  }
  queueSummaries(sessions)
  if (envSetting('UI_CI') !== '0') refreshCi(sessions)
  // The pull requests: read in the background, never waited for here; the tower shows the ones that need you.
  let prView = { state: 'off', needs: [], counts: { open: 0, needs: 0 }, events: [] }
  if (prsOn()) { pullRequests().refresh(sessions); prView = pullRequests().boardView(sessions) }
  lastBoard = { at: Date.now(), note: process.platform === 'win32' ? WINDOWS_NOTE : null, sessions, limits, look: boardLook(), summaries: summaryStatus(), ci: ciView(sessions), prs: prView, hub: { connected: hub.connected, url: hub.url || null, at: hub.at || null, error: hub.error || null } }
  return lastBoard
}

function detail(id) {
  for (const [file, entry] of logs) {
    if (file.endsWith(`${id}.jsonl`)) {
      const s = entry.state
      return { id, steps: s.steps.slice(-200), files: [...s.files.values()].sort((a, b) => b.last - a.last), partial: s.partial, lastPrompt: s.lastPrompt, lastText: s.lastText, turns: s.turns.slice(-30), decisions: readDecisions({ id, limit: 3 }).decisions }
    }
  }
  return { id, steps: [], files: [], decisions: readDecisions({ id, limit: 3 }).decisions }
}

// ---- actions on a terminal tab. The tab is found by the process's tty, never by a title.
async function tabOf(pid) {
  // Only an agent session that is on the board, never any other process.
  const onBoard = (await board()).sessions.some((s) => s.pid === Number(pid) && s.state !== 'ended')
  if (!onBoard) throw new Error('That process is not an agent session on the board.')
  if (process.platform === 'win32') throw new Error(WINDOWS_NOTE)
  const procs = await processes()
  const p = procs.get(Number(pid))
  if (!p || p.tty === '??') throw new Error('This session has no terminal: it may run in an editor or the desktop app.')
  terms.at = 0
  const t = (await terminals(procs)).get(p.tty)
  if (!t) throw new Error(`No Terminal or iTerm2 tab and no tmux pane owns ${p.tty}. Is it in another terminal app, or has Automation not been allowed yet?`)
  return { p, t, tty: `/dev/${p.tty}` }
}
async function focus(pid) {
  const { t, tty } = await tabOf(pid)
  if (t.app === 'tmux') return tmuxShow(t)
  const script = t.app === 'Terminal'
    ? 'on run argv\ntell application "Terminal"\nrepeat with w in windows\nrepeat with t in tabs of w\nif tty of t is item 1 of argv then\nset selected of t to true\nset index of w to 1\nactivate\nreturn "ok"\nend if\nend repeat\nend repeat\nend tell\nreturn "none"\nend run'
    : 'on run argv\ntell application "iTerm2"\nrepeat with w in windows\nrepeat with t in tabs of w\nrepeat with s in sessions of t\nif tty of s is item 1 of argv then\nselect w\ntell t to select\ntell s to select\nactivate\nreturn "ok"\nend if\nend repeat\nend repeat\nend repeat\nend tell\nreturn "none"\nend run'
  const { stdout } = await run('osascript', ['-e', script, tty], { timeout: 5000 })
  if (stdout.trim() !== 'ok') throw new Error('The tab was not found any more.')
  return { app: t.app, title: t.title }
}
/** A message as it is typed: one line without control characters, at most 500 characters. */
/** The longest message the board types into a tab. */
export const MESSAGE_MAX = 2000
export function cleanMessage(text) {
  text = String(text ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim()
  if (!text) throw new Error('Type what to send first.')
  if (text.length > MESSAGE_MAX) throw new Error(`The message is ${text.length} characters long; at most ${MESSAGE_MAX} fit. Shorten it, or send it in the tab itself.`)
  return text
}
async function nudge(pid, text) {
  text = cleanMessage(text)
  const { p, t, tty } = await tabOf(pid)
  // Only type into a tab whose foreground process is this agent, never into a shell.
  if (!/\+/.test(p.stat)) throw new Error('The agent is not the foreground program of its tab, so nothing was typed.')
  if (t.app === 'tmux') {
    // The same two steps as in a tab: the text, then a Return of its own a moment later (see below).
    await tmuxType(t.pane, text)
    await new Promise((r) => setTimeout(r, 600))
    await tmuxEnter(t.pane)
    return { app: 'tmux', sent: text }
  }
  const script = t.app === 'Terminal'
    ? 'on run argv\ntell application "Terminal"\nrepeat with w in windows\nrepeat with t in tabs of w\nif tty of t is item 1 of argv then\ndo script (item 2 of argv) in t\nreturn "ok"\nend if\nend repeat\nend repeat\nend tell\nreturn "none"\nend run'
    : 'on run argv\ntell application "iTerm2"\nrepeat with w in windows\nrepeat with t in tabs of w\nrepeat with s in sessions of t\nif tty of s is item 1 of argv then\ntell s to write text (item 2 of argv) newline no\nreturn "ok"\nend if\nend repeat\nend repeat\nend repeat\nend tell\nreturn "none"\nend run'
  const { stdout } = await run('osascript', ['-e', script, tty, text], { timeout: 5000 })
  if (stdout.trim() !== 'ok') throw new Error('The tab was not found any more.')
  // Claude Code takes a long text that arrives at once as a paste, and the Return at its end then stays
  // inside the paste, so nothing is sent. A Return of its own, a moment later, sends it. After a short
  // message that was sent already, the Return meets an empty prompt and does nothing.
  await new Promise((r) => setTimeout(r, 600))
  const enter = t.app === 'Terminal'
    ? 'on run argv\ntell application "Terminal"\nrepeat with w in windows\nrepeat with t in tabs of w\nif tty of t is item 1 of argv then\ndo script "" in t\nreturn "ok"\nend if\nend repeat\nend repeat\nend tell\nreturn "none"\nend run'
    : 'on run argv\ntell application "iTerm2"\nrepeat with w in windows\nrepeat with t in tabs of w\nrepeat with s in sessions of t\nif tty of s is item 1 of argv then\ntell s to write text ""\nreturn "ok"\nend if\nend repeat\nend repeat\nend repeat\nend tell\nreturn "none"\nend run'
  await run('osascript', ['-e', enter, tty], { timeout: 5000 })
  return { app: t.app, sent: text }
}

// ---- Allow once: the answer "1. Yes" to a permission prompt, for the one call the board showed. Claude Code's
// prompt takes the key 1 at once: tried with Claude Code 2.1.337 on 5 Dec 2026, a 1 alone ran the waiting Bash
// command. Its other choices change settings ("Yes, and don't ask again", "Yes, and switch to auto mode") or ask
// for words, so the board never sends another key. Right before it types, it reads again: the session still waits
// on a permission prompt, the oldest open call in its log is the one the person saw, and the agent is the program in
// front of its tab. The answer goes in the decision log.
export async function allowOnce(id, callId, { type = typeKey } = {}) {
  const sid = String(id ?? '')
  const cid = String(callId ?? '')
  if (!SESSION_ID.test(sid) || !/^[\w-]{1,100}$/.test(cid)) throw new Error('That is not a call of a session on the board.')
  const s = (await board()).sessions.find((x) => x.id === sid && !x.hub)
  if (!s || s.agent !== 'Claude Code' || !s.pid) throw new Error('That session is not on the board.')
  const gone = 'It does not wait for a permission any more, so nothing was typed.'
  const other = 'It waits for another call now, so nothing was typed. Look at it again.'
  if (!s.permission) throw new Error(gone)
  if (s.permission.id !== cid) throw new Error(other)
  const cc = readJson(join(claudeDir(), 'sessions', `${s.pid}.json`))
  if (cc?.sessionId !== sid || cc.status !== 'waiting' || !PERMISSION_WAIT.test(String(cc.waitingFor || ''))) throw new Error(gone)
  if (waitingCall(readLog(join(projectDir(cc.cwd), `${sid}.jsonl`)))?.id !== cid) throw new Error(other)
  const app = await type(s.pid, '1')
  const call = s.permission
  const entry = { at: Date.now(), kind: 'permission', id: sid, name: s.name || null, project: s.project || null, title: s.title || null, key: cid, ask: call.command ? `Run: ${call.command.slice(0, 300)}` : `${call.tool}${call.path ? `: ${call.path}` : ''}`, action: 'allow', text: 'Allowed once', sent: true }
  mkdirSync(home(), { recursive: true })
  appendFileSync(decisionFile(), JSON.stringify(entry) + '\n', { mode: 0o600 })
  return { allowed: true, app, call }
}
/**
 * Presses one key in a session's tab: tmux and iTerm2 send it alone. Terminal types a line with its Return; after a 1
 * that answered a permission prompt, the Return meets an empty prompt and does nothing.
 */
async function typeKey(pid, key) {
  const { p, t, tty } = await tabOf(pid)
  if (!/\+/.test(p.stat)) throw new Error('The agent is not the foreground program of its tab, so nothing was typed.')
  if (t.app === 'tmux') { await tmuxType(t.pane, key); return 'tmux' }
  const script = t.app === 'Terminal'
    ? 'on run argv\ntell application "Terminal"\nrepeat with w in windows\nrepeat with t in tabs of w\nif tty of t is item 1 of argv then\ndo script (item 2 of argv) in t\nreturn "ok"\nend if\nend repeat\nend repeat\nend tell\nreturn "none"\nend run'
    : 'on run argv\ntell application "iTerm2"\nrepeat with w in windows\nrepeat with t in tabs of w\nrepeat with s in sessions of t\nif tty of s is item 1 of argv then\ntell s to write text (item 2 of argv) newline no\nreturn "ok"\nend if\nend repeat\nend repeat\nend repeat\nend tell\nreturn "none"\nend run'
  const { stdout } = await run('osascript', ['-e', script, tty, key], { timeout: 5000 })
  if (stdout.trim() !== 'ok') throw new Error('The tab was not found any more.')
  return t.app
}

// ---- Close a session that is done: its agent ends, as with /exit, and its tab stays open at the shell.
// The board sends the process SIGTERM, so a text left half typed in the prompt is never sent. The
// session's log stays, and Resume on the board starts it again.
/** The states in which the board closes a session: it waits for the person and runs nothing of its own. */
export const CLOSABLE = ['yourturn', 'asks', 'parked']
/** Why the board does not close this session, or null when it may. */
export function closeRefusal(s) {
  if (!s || s.hub || s.state === 'ended' || !s.pid) return 'That is not a running agent session on this computer.'
  if (s.state === 'working') return 'This session is working: wait until it finishes its turn, or stop it in its tab.'
  if (s.state === 'background') return 'This session waits for work of its own that runs in the background: stop that in its tab first.'
  if (!CLOSABLE.includes(s.state)) return 'This session cannot be closed from the board.'
  return null
}
async function closeSession(pid) {
  pid = Number(pid)
  const s = (await board()).sessions.find((x) => x.pid === pid && !x.hub)
  const no = closeRefusal(s)
  if (no) throw new Error(no)
  process.kill(pid, 'SIGTERM')
  for (let i = 0; i < 50 && alive(pid); i++) await new Promise((r) => setTimeout(r, 100))
  if (alive(pid)) throw new Error('The session did not end within 5 seconds. Go to its tab and type /exit.')
  return { closed: true, agent: s.agent }
}

// ---- CI and deploys: for the GitHub repositories the sessions work in, the newest runs of GitHub
// Actions, the checks of each session's pull requests, and the newest deploy to each environment.
// Read with the person's own `gh` sign-in, in the background, at most once in CI_SECONDS per
// repository, so a page that is open costs a few calls a minute.
export const CI_SECONDS = 90
const repos = new Map() // folder -> owner/name, or null
const ci = new Map() // owner/name -> { at, runs, environments, error }
const prs = new Map() // url -> { at, checks }
let ciBusy = false
/** The GitHub repository of a git remote address, as owner/name. */
export function repoOfRemote(url) {
  const m = String(url || '').trim().match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(\.git)?\/?$/)
  return m ? `${m[1]}/${m[2]}` : null
}
async function repoOf(cwd) {
  if (!cwd) return null
  if (repos.has(cwd)) return repos.get(cwd)
  let repo = null
  try { repo = repoOfRemote((await run('git', ['-C', cwd, 'remote', 'get-url', 'origin'], { timeout: 4000 })).stdout) } catch {}
  repos.set(cwd, repo)
  return repo
}
const gh = async (args) => JSON.parse((await run('gh', args, { timeout: 20000, maxBuffer: 8e6 })).stdout || 'null')
/** What the checks of a pull request say (src/prs.mjs). */
export { checksOf }
async function refreshRepo(repo) {
  const entry = { at: Date.now(), runs: [], environments: [], error: null }
  try {
    entry.runs = (await gh(['run', 'list', '-R', repo, '--limit', '12', '--json', 'databaseId,workflowName,displayTitle,headBranch,status,conclusion,event,createdAt,updatedAt,url'])) || []
    const deploys = (await gh(['api', `repos/${repo}/deployments?per_page=40`])) || []
    const newest = new Map()
    for (const d of deploys) if (!newest.has(d.environment)) newest.set(d.environment, d)
    for (const d of [...newest.values()].slice(0, 8)) {
      const st = ((await gh(['api', `repos/${repo}/deployments/${d.id}/statuses?per_page=1`])) || [])[0] || {}
      entry.environments.push({ name: d.environment, ref: d.ref, sha: String(d.sha || '').slice(0, 7), at: Date.parse(st.created_at || d.created_at), state: st.state || 'pending', url: st.log_url || st.target_url || st.environment_url || null, page: st.environment_url || null })
    }
  } catch (e) {
    entry.error = /auth|login|token/i.test(e.message) ? 'Sign in to GitHub with `gh auth login` to see CI and deploys.' : /not found|404|Could not resolve/i.test(e.message) ? 'GitHub does not show this repository to your sign-in.' : 'GitHub could not be read just now.'
  }
  ci.set(repo, entry)
}
async function refreshPr(url) {
  try {
    const p = await gh(['pr', 'view', url, '--json', 'number,title,state,isDraft,mergeStateStatus,reviewDecision,statusCheckRollup,url'])
    prs.set(url, { at: Date.now(), state: p.state, draft: p.isDraft, review: p.reviewDecision, merge: p.mergeStateStatus, checks: checksOf(p.statusCheckRollup) })
  } catch { prs.set(url, { at: Date.now(), error: true }) }
}
/** Starts a background read of what is older than CI_SECONDS; never waits for GitHub. */
function refreshCi(sessions) {
  if (ciBusy) return
  ciBusy = true
  ;(async () => {
    try {
      const stale = (m, k) => !m.has(k) || Date.now() - m.get(k).at > CI_SECONDS * 1000
      const wanted = new Set(sessions.map((s) => s.repo).filter(Boolean))
      for (const repo of wanted) if (stale(ci, repo)) await refreshRepo(repo)
      const urls = new Set(sessions.filter((s) => s.state !== 'ended').flatMap((s) => (s.prs || []).slice(-2).map((p) => p.url)))
      for (const url of urls) if (stale(prs, url)) await refreshPr(url)
    } finally { ciBusy = false }
  })()
}
function ciView(sessions) {
  const wanted = [...new Set(sessions.map((s) => s.repo).filter(Boolean))]
  return wanted.map((repo) => ({ repo, sessions: sessions.filter((s) => s.repo === repo && s.state !== 'ended').map((s) => s.name || s.project), ...(ci.get(repo) || { at: null, runs: [], environments: [] }) }))
}

// ---- Requests: what the person asked a session, from the whole log (a long session's newest 3 MB can
// hold only its last hour). Typed prompts, and the messages sent while the session worked, which the
// log keeps as queue operations and queued commands. Read once from the start, then only what was added.
const reqs = new Map() // file -> { offset, list: [{ at, text }] }
/** Adds one request, unless it is a notice or a command of the tool, or the same text as one just seen. */
export function noteRequest(list, text, at) {
  text = String(text ?? '').trim()
  if (!text || text.startsWith('<') || /^(Caveat:|\[Request interrupted)/.test(text)) return
  if (list.slice(-4).some((r) => r.text === short(text, 500))) return
  list.push({ at: at || null, text: short(text, 500) })
  if (list.length > 300) list.shift()
}
/** The requests in some lines of a log. */
export function requestsIn(lines, list = []) {
  for (const line of lines) {
    const queued = line.includes('"queue-operation"') && line.includes('"enqueue"')
    const command = line.includes('"queued_command"')
    const user = line.includes('"type":"user"')
    if (!queued && !command && !user) continue
    let o
    try { o = JSON.parse(line) } catch { continue }
    const at = o.timestamp ? Date.parse(o.timestamp) : null
    if (o.type === 'queue-operation' && o.operation === 'enqueue') noteRequest(list, o.content, at)
    else if (o.attachment?.type === 'queued_command') noteRequest(list, o.attachment.prompt, at)
    else if (o.type === 'user' && !o.isSidechain && !o.isMeta) {
      const c = o.message?.content
      if (typeof c === 'string') noteRequest(list, c, at)
      else if (Array.isArray(c)) for (const b of c) if (b?.type === 'text') noteRequest(list, b.text, at)
    }
  }
  return list
}
function readRequests(file) {
  let size
  try { size = statSync(file).size } catch { return [] }
  let entry = reqs.get(file)
  if (!entry || size < entry.offset) { entry = { offset: 0, list: [] }; reqs.set(file, entry) }
  const fd = openSync(file, 'r')
  try {
    let rest = ''
    while (entry.offset < size) {
      const n = Math.min(8e6, size - entry.offset)
      const buf = Buffer.alloc(n)
      readSync(fd, buf, 0, n, entry.offset)
      const text = rest + buf.toString('utf8')
      const cut = text.lastIndexOf('\n')
      if (cut < 0) { rest = text; entry.offset += n; continue }
      requestsIn(text.slice(0, cut).split('\n'), entry.list)
      rest = text.slice(cut + 1)
      entry.offset += n
    }
    entry.offset -= Buffer.byteLength(rest, 'utf8') // a line still being written is read next time
  } finally { closeSync(fd) }
  return entry.list
}

// ---- Summaries: three short lines per session (the goal, what is done, what it does or needs now),
// written by the person's own `claude -p` with a small model from the session's log. One at a time,
// at most SUMMARIES_PER_HOUR an hour, again only when the session has moved on. Kept in
// <tool folder>/ui-summaries.json. Off with the switch on the page (<tool folder>/ui.json).
export const SUMMARIES_PER_HOUR = Number(envSetting('UI_SUMMARIES_PER_HOUR') || 60)
const SUMMARY_MODEL = 'claude-haiku-5-5'
let cache = null
function summaryCache() {
  if (!cache) cache = readJson(join(home(), 'ui-summaries.json')) || { items: {} }
  return cache
}
function saveCache() {
  try { mkdirSync(home(), { recursive: true }); writeFileSync(join(home(), 'ui-summaries.json'), JSON.stringify(cache)) } catch {}
}
const uiSettings = () => ({ summaries: true, ...(readJson(join(home(), 'ui.json')) || {}) })
// ---- The look of the board: the Quiet pixel tower (quiet-a, the default, also for an install that never chose one) or
// the Drawn tower (quiet-b), look.js. Kept in ui.json in the tool's folder, so it holds across browsers and restarts; a
// look the person chose stays. A saved look that is gone (Clean, Pixel art, the Tower of cards) shows the look that
// came from it (OLD_LOOKS); the file keeps its old value until the person picks a look again. The server writes the
// look on the html element of each page it serves (pageHtml), so a page never shows the other look first.
/** The look the board shows: one of LOOKS in look.js. */
export const boardLook = () => cleanLook(uiSettings().look)
/** Keeps the look the person chose. A look that is gone is kept as the one it became; anything else is refused. */
export function setLook(choice) {
  const look = LOOKS.includes(choice) ? choice : typeof choice === 'string' && Object.hasOwn(OLD_LOOKS, choice) ? OLD_LOOKS[choice] : null
  if (!look) throw new Error(`The look is ${LOOKS.slice(0, -1).map((l) => `"${l}"`).join(', ')} or "${LOOKS.at(-1)}".`)
  mkdirSync(home(), { recursive: true })
  writeFileSync(join(home(), 'ui.json'), JSON.stringify({ ...uiSettings(), look }))
  return { look }
}
/** A page of the board with the look on its html element: <html lang="en" data-look="quiet-a">. */
export function pageHtml(html, look = boardLook()) {
  return String(html).replace(/<html(\s[^>]*)?>/i, (tag, attrs = '') => `<html${attrs.replace(/\sdata-look="[^"]*"/g, '')} data-look="${cleanLook(look)}">`)
}
function setSummaries(on) {
  mkdirSync(home(), { recursive: true })
  writeFileSync(join(home(), 'ui.json'), JSON.stringify({ ...uiSettings(), summaries: !!on }))
  return summaryStatus()
}
const spent = [] // [time, cost] of the summaries of the last hour
function summaryStatus() {
  const today = new Date().toLocaleDateString('sv-SE')
  const items = Object.values(summaryCache().items).filter((c) => c.at && new Date(c.at).toLocaleDateString('sv-SE') === today)
  return { on: uiSettings().summaries, today: items.length, costToday: items.reduce((a, c) => a + (c.cost || 0), 0), perHour: SUMMARIES_PER_HOUR, running: !!working }
}
/** When a session's summary is out of date: the session changed its state, or it has moved on for five minutes. */
export function summaryKey(s) {
  return `${s.state}|${Math.floor((s.lastAt || 0) / 300e3)}`
}
function firstPrompt(file) {
  try {
    const fd = openSync(file, 'r')
    const buf = Buffer.alloc(262144)
    const n = readSync(fd, buf, 0, buf.length, 0)
    closeSync(fd)
    for (const line of buf.toString('utf8', 0, n).split('\n')) {
      let o
      try { o = JSON.parse(line) } catch { continue }
      const c = o?.type === 'user' && !o.isSidechain ? o.message?.content : null
      const text = typeof c === 'string' ? c : Array.isArray(c) ? c.find((b) => b?.type === 'text')?.text : null
      if (text && !text.startsWith('<')) return text
    }
  } catch {}
  return null
}
/** The prompt for one summary, from what the board knows of the session and its log. */
export function summaryPrompt(s, log, goal, requests = []) {
  const steps = (log?.steps || []).slice(-30).map((x) => `${x.kind}: ${String(x.what || '').slice(0, 140)}`)
  const files = [...(log?.files?.values() || [])].sort((a, b) => b.last - a.last).slice(0, 12).map((f) => f.file.split('/').slice(-2).join('/'))
  const minutes = s.since ? Math.round((Date.now() - s.since) / 60e3) : null
  const data = {
    title: s.title, state: s.state, minutesInState: minutes, project: s.project, branch: s.branch, ticket: s.ticket,
    firstRequest: short(goal, 900), lastRequest: short(log?.lastPrompt, 600), recentSteps: steps, filesChanged: files,
    pullRequests: (s.prs || []).map((p) => p.url), lastMessage: String(log?.lastText || '').slice(-1800),
    requests: requests.slice(-30).map((r, i) => `${i + 1}. ${r.at ? new Date(r.at).toISOString().slice(5, 16).replace('T', ' ') : ''} ${short(r.text, 280)}`),
  }
  return `You write the status of one AI coding agent session for the person who started it. They run several sessions at once and read this to know what is going on without opening the session. Use only the facts below; do not guess. States: working, background (finished its turn, waits for its own background work, and goes on when it ends), asks (waits for an answer to a question), yourturn (finished a turn and waits), parked (idle for hours), ended.

Reply with one JSON object and nothing else:
{"explain": "3 or 4 short sentences for someone who has not looked at this session and knows little about software: what it works on and why that matters, what it is doing at this moment in everyday words (say what a step is for, for example 'running the tests to check that the change works', never a bare command), how far it has come, and what comes next or what it waits for",
 "goal": "what the person wants from this session, at most 14 words",
 "done": "what the session has done so far that matters, at most 24 words",
 "now": "what it does right now, or what it needs from the person to go on, at most 20 words",
 "asks": ["each separate thing the person must do, give or decide for the session to go on, as an instruction of at most 16 words, taken from the session's last message: one item per decision or task, with its steps in that one item; [] when it needs nothing"],
 "lesson": "one lesson a developer could reuse from this session so far, at most 30 plain words, such as a mistake to avoid or a step that saved time; an empty string when the session has taught nothing yet. Never a secret, a key, a password, an address, or the name of a customer or a person",
 "practice": {"lesson": "the id of the one lesson from LESSONS below that the person can best practice in this session now", "try": "one concrete thing the person can do in this session now that practices that lesson, in plain words, 1 or 2 sentences, such as what to ask the session or what to check"} or null when no lesson fits,
 "threads": [{"title": "one thing the person asked the session for, at most 10 words", "status": "done, in_progress, waiting_on_you, not_started or dropped", "next": "what is left, at most 16 words, or empty when done", "requests": [the numbers of the requests about it]}]}
For "threads": group the numbered requests into the separate pieces of work the person asked for (at most 10, the newest work first); merge follow-ups into their thread; "dropped" is work the person asked for that the session never did or answered. Judge each status from the steps, the files and the last message.
For "practice": use only an id from LESSONS. Base "try" on what this session does now (its request, steps, files or last message), never a general tip, and give null when nothing fits. Never a secret, a key, a password, an address, or the name of a customer or a person.
Plain words, no markdown, no names of states. In "explain", explain any technical word you cannot avoid. Put a thing in "asks" only when the session asks the person for it; never invent one. Never list the same thing twice in other words, never split one task into its steps, and never add an item for replying to or telling the session, since answering an item tells the session. Write a "lesson" only when the facts show it, never a general tip.

LESSONS (id: title):
${lessonIndex().map((l) => `${l.id}: ${short(l.title, 50)}`).join('\n')}

SESSION:
${JSON.stringify(data)}`
}
let working = null
const queue = []
function queueSummaries(sessions) {
  if (!uiSettings().summaries) return
  const order = { asks: 0, yourturn: 1, working: 2, background: 2, parked: 3, ended: 4 }
  for (const s of [...sessions].sort((a, b) => (order[a.state] ?? 9) - (order[b.state] ?? 9))) {
    if (s.agent !== 'Claude Code') continue
    const c = summaryCache().items[s.id]
    const key = summaryKey(s)
    // A change of state always gets a new summary; a session that keeps working gets one every five minutes.
    const busy = (x) => x === 'working' || x === 'background'
    if (c && (!Array.isArray(c.asks) || !Array.isArray(c.threads) || typeof c.explain !== 'string')) { if (!queue.some((q) => q.id === s.id)) queue.push({ id: s.id, key, s }); continue }
    if (c && (c.key === key || (busy(s.state) && busy(c.state) && Date.now() - c.at < 300e3))) continue
    if (c && (s.state === 'parked' || s.state === 'ended') && c.state === s.state) continue
    if (!queue.some((q) => q.id === s.id)) queue.push({ id: s.id, key, s })
  }
  drain()
}
async function drain() {
  if (working || !queue.length) return
  const hour = Date.now() - 3600e3
  while (spent.length && spent[0] < hour) spent.shift()
  if (spent.length >= SUMMARIES_PER_HOUR) return
  const job = queue.shift()
  working = job.id
  try { await summarize(job.s, job.key) } catch { /* the next board call tries again */ }
  working = null
  spent.push(Date.now())
  setTimeout(drain, 500)
}
async function summarize(s, key) {
  const file = s.cwd ? join(projectDir(s.cwd), `${s.id}.jsonl`) : logOf(s.id)
  const log = file && existsSync(file) ? readLog(file) : null
  if (!log) return null
  const requests = readRequests(file)
  const prompt = summaryPrompt(s, log, firstPrompt(file), requests)
  const { stdout } = await run('claude', ['-p', '--model', SUMMARY_MODEL, '--output-format', 'json', '--tools', '', '--strict-mcp-config', '--setting-sources', 'local', '--no-session-persistence', prompt], { cwd: tmpdir(), timeout: 120000, maxBuffer: 4e6 })
  const r = JSON.parse(stdout)
  const text = String(r.result || '')
  const obj = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1))
  const asks = cleanAsks((Array.isArray(obj.asks) ? obj.asks : []).map((a) => short(a, 180)).filter(Boolean)).slice(0, 8)
  const STATES = ['done', 'in_progress', 'waiting_on_you', 'not_started', 'dropped']
  const shown = requests.slice(-30)
  const threads = (Array.isArray(obj.threads) ? obj.threads : []).slice(0, 10).map((t) => ({
    title: short(t.title, 120), status: STATES.includes(t.status) ? t.status : 'in_progress', next: short(t.next, 160),
    requests: (Array.isArray(t.requests) ? t.requests : []).map(Number).filter((n) => n >= 1 && n <= shown.length).sort((x, y) => x - y).map((n) => shown[n - 1].text).slice(0, 6),
  })).filter((t) => t.title)
  // A lesson stays with the session until a newer summary writes another one: the Library's field notes.
  const prev = summaryCache().items[s.id]
  const lesson = cleanLesson(obj.lesson)
  // A thing to practice in the session, for the Library: kept until a newer summary gives another one.
  const practice = cleanPractice(obj.practice)
  const item = { explain: short(obj.explain, 700), goal: short(obj.goal, 160), done: short(obj.done, 240), now: short(obj.now, 200), asks, threads, requests: requests.length, at: Date.now(), cost: r.total_cost_usd || 0, key, state: s.state,
    lesson: lesson || prev?.lesson || '', lessonAt: lesson ? Date.now() : prev?.lessonAt || null, name: s.name || null, project: s.project || null, title: s.title || null,
    practice: practice || prev?.practice || null, practiceAt: practice ? Date.now() : prev?.practiceAt || null }
  summaryCache().items[s.id] = item
  saveCache()
  return item
}

// ---- Action items: what the sessions need from the person, from each summary's "asks", or, without a
// summary, from a line of the session's last message such as "Waiting on you: ...". The person answers
// one on the page (see the decision log below), and the item is then marked handled in
// <tool folder>/ui-actions.json. An item also goes away on its own when the session's newest summary no
// longer names it. Marks from the tick boxes the board had before December 2026, and from the experimental
// board v2, which ticked items until it was removed in December 2026, have the same form, so items ticked
// then stay handled.
const ASK_LINE = /^\s*(?:\d+[.)]\s*)?(?:[-*]\s*)?\**\s*(?:waiting on you|needs? from you|what i need from you|for you to do|your turn|blocked on you)\s*\**\s*[:-]\s*\**\s*(.+)$/im
/** The things a message asks the person for, from its "Waiting on you: a, b, and c" line; [] when it has none. */
export function asksFromText(text) {
  const m = String(text || '').match(ASK_LINE)
  if (!m) return []
  return m[1].replace(/\.$/, '').split(/;\s*|,\s+(?:and\s+)?(?![^(]*\))|\s+and\s+(?=the\s|a\s|an\s|your\s)/i).map((x) => short(x.replace(/^(and|the)\s+/i, (w) => w.toLowerCase() === 'and ' ? '' : w), 180)).filter((x) => x.length > 3).slice(0, 8)
}
const itemKey = (text) => createHash('sha1').update(String(text).toLowerCase().replace(/\W+/g, ' ').trim()).digest('hex').slice(0, 12)
/** A thread keeps its key when a new summary words its title another way: the key comes from its oldest request. */
export const threadKey = (t) => itemKey(t.requests?.[0] || t.title)
const marksFile = () => join(home(), 'ui-actions.json')
let marks = null
let marksAt = null
/** The marks of handled items, read again when the file changes (another board, or an older one, may write it). */
function actionMarks() {
  let at = null
  try { at = statSync(marksFile()).mtimeMs } catch {}
  if (!marks || at !== marksAt) { marks = readJson(marksFile()) || {}; marksAt = at }
  return marks
}
function saveMarks(m) {
  mkdirSync(home(), { recursive: true })
  writeFileSync(marksFile(), JSON.stringify(m))
  try { marksAt = statSync(marksFile()).mtimeMs } catch {}
}
// An item that only asks the person to report back to the session ("Reply done when...", "Tell the session to
// go on"): answering any item on the board already tells the session, so it is a copy of the item before it.
const FOLLOW_UP = /^(?:then\s+)?(?:(?:reply|respond|answer|write back|say)\s+(?:["'“]?\s*(?:done|yes|ok|okay|go|continue)\b|when\b|once\b|after\b)|report back|come back|let (?:the|this|it) session know|tell (?:the|this) session (?:to|when|that|it)\b|tell it to\b|confirm (?:to|with) (?:the|this) session|confirm when\b)/i
const WORDS = (t) => new Set(String(t).toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w.length > 3))
/** How alike two items are by their longer words, from 0 to 1. */
function alike(a, b) {
  const x = WORDS(a), y = WORDS(b)
  if (!x.size || !y.size) return 0
  let both = 0
  for (const w of x) if (y.has(w)) both++
  return both / Math.min(x.size, y.size)
}
/**
 * The things a session asks, each once: drops an item that is the same thing in other words as an earlier one,
 * and, when there are other items, one that only asks the person to reply to or tell the session.
 */
export function cleanAsks(list) {
  const items = (Array.isArray(list) ? list : []).map((t) => String(t || '').trim()).filter(Boolean)
  const kept = []
  for (const t of items) {
    if (kept.some((k) => k.toLowerCase() === t.toLowerCase() || alike(k, t) >= 0.75)) continue
    kept.push(t)
  }
  const real = kept.filter((t) => !FOLLOW_UP.test(t))
  return real.length ? real : kept
}
/** The action items of one session: from its summary, or from its last message. */
function actionsOf(s) {
  // A summary written before the action items has no list: the line of the message stands in until it is written again.
  const texts = Array.isArray(s.asks) ? s.asks : s.summary?.asks?.length ? s.summary.asks : Array.isArray(s.summary?.asks) ? [] : askLines.get(s.id) ?? asksFromText(s.lastText)
  const m = actionMarks()[s.id] || {}
  return cleanAsks(texts).map((text) => { const key = itemKey(text); return { key, text, done: !!m[key]?.done } })
}

// ---- The decision log: every answer to a thing a session asks, one JSON line each in
// <tool folder>/decisions.jsonl: when, the session (id, name, project), the ask, the answer (decide, dismiss
// or done), what the person decided or why they dropped it, and whether it was sent to the session. The
// file stays on this computer; the board only shows it on its page.
/** The longest decision the board writes down and sends, and the longest reason for a dismissal or a note on done. */
export const DECISION_MAX = 1000
export const REASON_MAX = 300
export const DECISION_ACTIONS = ['decide', 'dismiss', 'done']
/** The most lines GET /api/decisions returns. */
export const LOG_MAX = 200
const decisionFile = () => join(home(), 'decisions.jsonl')
const oneLine = (t) => String(t ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
/** The message that tells a session what the person decided. The page shows the same text before it is sent (decisions.js). */
export function decisionMessage(ask, text) {
  return `Decision on "${oneLine(ask)}": ${oneLine(text)}`
}
let logRead = { size: -1, at: -1, list: [] }
/** The log, newest first: all of it, or one session's lines, at most `limit`. Read again only when the file changed. */
export function readDecisions({ id = null, limit = LOG_MAX } = {}) {
  let st
  try { st = statSync(decisionFile()) } catch { return { decisions: [], total: 0 } }
  if (st.size !== logRead.size || st.mtimeMs !== logRead.at) {
    const list = []
    for (const line of readFileSync(decisionFile(), 'utf8').split('\n')) {
      if (!line.trim()) continue
      try { const e = JSON.parse(line); if (e && typeof e === 'object' && Number.isFinite(e.at) && (e.kind === 'pr' ? PR_ACTIONS.includes(e.action) : e.kind === 'permission' ? e.action === 'allow' : DECISION_ACTIONS.includes(e.action))) list.push(e) } catch { /* a broken line is skipped */ }
    }
    logRead = { size: st.size, at: st.mtimeMs, list: list.sort((a, b) => b.at - a.at) }
  }
  const all = id ? logRead.list.filter((e) => e.id === id) : logRead.list
  return { decisions: all.slice(0, limit), total: all.length }
}
/**
 * Answers one thing a session asks: checks it, sends a decision to the session when `send` is true (through
 * the same path as Write a message, which types only into a tab where the agent is the program in front),
 * writes the line in the decision log, and marks the item handled so it leaves the board. When sending fails,
 * nothing is logged and the item stays. `tell` stands in for the message path in the tests.
 */
export async function recordDecision(input, { tell = nudge } = {}) {
  const b = input && typeof input === 'object' ? input : {}
  const id = String(b.id ?? '')
  const key = String(b.key ?? '')
  const action = String(b.action ?? '')
  if (!SESSION_ID.test(id)) throw new Error('That is not a session on the board.')
  if (!/^[0-9a-f]{12}$/.test(key)) throw new Error('That is not a thing a session asks.')
  if (!DECISION_ACTIONS.includes(action)) throw new Error('The answer is decide, dismiss or done.')
  if (b.text != null && typeof b.text !== 'string') throw new Error('The text must be plain text.')
  if (b.send != null && typeof b.send !== 'boolean') throw new Error('Send is true or false.')
  const text = oneLine(b.text)
  if (action === 'decide' && !text) throw new Error('Write what you decided first.')
  const max = action === 'decide' ? DECISION_MAX : REASON_MAX
  if (text.length > max) throw new Error(`That text is ${text.length} characters long; at most ${max} fit.`)
  const send = b.send === true
  if (send && action !== 'decide') throw new Error('Only a decision is sent to the session.')
  const s = (await board()).sessions.find((x) => x.id === id)
  if (!s || s.hub) throw new Error('That session is not on the board.')
  // The items are read again here, also for a session that started to work since the page was drawn.
  const item = actionsOf(s).find((a) => a.key === key)
  if (!item) throw new Error('That is not one of the things this session asks.')
  if (item.done) throw new Error('That one is answered already.')
  let sent = false
  if (send) {
    if (!s.pid || s.state === 'ended') throw new Error('The session does not run, so nothing was sent or logged. Use Log it to write it down only.')
    try { await tell(s.pid, decisionMessage(item.text, text)) } catch (e) { throw new Error(`${e.message} Nothing was logged: use Log it to write it down without sending.`) }
    sent = true
  }
  const entry = { at: Date.now(), id, name: s.name || null, project: s.project || null, title: s.title || null, key, ask: item.text, action, text, sent }
  mkdirSync(home(), { recursive: true })
  appendFileSync(decisionFile(), JSON.stringify(entry) + '\n', { mode: 0o600 })
  const m = actionMarks()
  m[id] = m[id] || {}
  m[id][key] = { done: true, at: entry.at, action }
  saveMarks(m)
  return entry
}

/** Writes one line about a pull request in the decision log: what the person (or the board, on its own) did. */
export function logPrLine(entry) {
  mkdirSync(home(), { recursive: true })
  appendFileSync(decisionFile(), JSON.stringify(entry) + '\n', { mode: 0o600 })
}

// ---- Pull requests (src/prs.mjs): the open ones in the repositories the sessions work in and the ones that
// involve the person, each with their job. Read with `gh` in the background, every PR_SECONDS while the board is
// open (and while the board tells sessions on its own, also when it is closed). ARETUZA_UI_PRS=0 turns it off;
// without that setting, ARETUZA_UI_CI=0 turns it off too.
const prsOn = () => (envSetting('UI_PRS') ?? envSetting('UI_CI')) !== '0'
let prBoard = null
/** The settings of the pull requests: the board's own tells, and the days until one counts as stale. */
export const prSettings = () => prSettingsOf(uiSettings().prs)
/** Types a message about its pull request into a session's tab. On its own, the board first checks that the session still waits for its person. */
async function tellSession(s, text, { auto = false } = {}) {
  if (auto) {
    const fresh = (await board()).sessions.find((x) => x.id === s.id)
    if (!autoTellable(fresh)) throw new Error('The session does not wait for its person now.')
  }
  return nudge(s.pid, text)
}
const pullRequests = () => (prBoard ??= new PullRequests({ settings: prSettings, tell: tellSession, log: logPrLine, toldFile: join(home(), 'ui-pr-told.json') }))
/** For a test: the pull requests the server uses, or null for a new one at the next call. */
export function usePullRequests(p) {
  prBoard = p
}
/** The sessions of the newest board, read again when it is older than a few seconds. */
async function sessionsNow(maxAge = 5e3) {
  return (lastBoard && Date.now() - lastBoard.at < maxAge ? lastBoard : await board()).sessions
}
/** What the /prs page reads: every pull request with its job, the sessions (for Summon), and the settings. */
export async function prsView() {
  if (!prsOn()) return { state: 'off', prs: [], counts: { open: 0, needs: 0, byJob: {} }, settings: prSettings(), events: [], sessions: [] }
  const sessions = await sessionsNow()
  pullRequests().refresh(sessions)
  return { ...pullRequests().view(sessions), sessions: sessions.filter((s) => !s.hub && s.cwd && s.state !== 'ended').map((s) => ({ id: s.id, name: s.name || null, project: s.project || null, title: s.title || null, cwd: s.cwd, branch: s.branch || null, repo: s.repo || null, state: s.state, model: s.model || null })) }
}
/**
 * Changes the settings of the pull requests from the page. A rule that is turned on counts what is there now as
 * seen, so the board tells a session only about what comes after.
 */
export async function savePrSettings(b = {}) {
  const was = prSettings()
  const next = prSettingsOf({ ...was, ...(b && typeof b === 'object' ? b : {}), autoTell: { ...was.autoTell, ...(b?.autoTell && typeof b.autoTell === 'object' ? b.autoTell : {}) } })
  mkdirSync(home(), { recursive: true })
  writeFileSync(join(home(), 'ui.json'), JSON.stringify({ ...uiSettings(), prs: next }))
  const on = { checks: next.autoTell.checks && !was.autoTell.checks, review: next.autoTell.review && !was.autoTell.review }
  if (prsOn() && (on.checks || on.review)) pullRequests().baseline(on, await sessionsNow())
  autoTimer()
  return next
}
/** While the board tells sessions on its own, it reads the pull requests every minute, also with its page closed. */
let autoTicker = null
function autoTimer() {
  const want = prsOn() && listening && (prSettings().autoTell.checks || prSettings().autoTell.review)
  if (want && !autoTicker) { autoTicker = setInterval(() => { board().catch(() => {}) }, 60e3); autoTicker.unref?.() }
  if (!want && autoTicker) { clearInterval(autoTicker); autoTicker = null }
}
let listening = false

// ---- Starting a session: a new terminal tab in a folder runs Claude Code with the given flags and an
// optional first prompt. Resume, Split off and `aretuza start` use it. The prompt goes through a file only
// the person can read, which is deleted before Claude Code starts, so no quoting can break the command.
export const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
export const MODEL_NAME = /^(haiku|sonnet|opus|fable|claude-[a-z0-9][a-z0-9.-]{0,60})$/
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']
const sh = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`
// A word of a command line, quoted only when it holds a character the shell would read: the same command, easier to read on the card.
const word = (v) => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(String(v)) ? String(v) : sh(v))
/** The flags of a running Claude Code that a new session of the same person keeps: how it asks for permission, and its extra folders. Never a prompt, a model or --resume. */
export function carriedFlags(command) {
  const words = String(command || '').split(/\s+/)
  const out = []
  for (let i = 0; i < words.length; i++) {
    const w = words[i]
    if (w === '--dangerously-skip-permissions' || w === '--chrome') out.push(w)
    else if ((w === '--permission-mode' || w === '--add-dir') && words[i + 1] && !words[i + 1].startsWith('-')) out.push(w, words[++i])
  }
  return out
}
/** Adds the chosen model and effort to the flags, after checking them. */
export function withPick(flags, { model, effort } = {}) {
  const out = [...flags]
  if (model) { if (!MODEL_NAME.test(model)) throw new Error('That is not a model name, such as sonnet, opus or claude-haiku-5-5.'); out.push('--model', model) }
  if (effort) { if (!EFFORT_LEVELS.includes(effort)) throw new Error(`The effort is one of ${EFFORT_LEVELS.join(', ')}.`); out.push('--effort', effort) }
  return out
}
// Options that take a list of values (<items...> in `claude --help`): a word after them that is no option is read
// as one more item, so a first prompt right after such a list would be swallowed by it.
const LIST_OPTIONS = new Set(['--add-dir', '--allowedTools', '--allowed-tools', '--disallowedTools', '--disallowed-tools', '--tools', '--mcp-config', '--betas', '--file', '--plugin-url'])
/**
 * The flags in an order in which the prompt that follows them cannot be read as part of a list option: when
 * the last option takes a list, the list options move to the front, before the other flags. When there are
 * only list options, "--" ends the options. Flags that already end with another option stay as they are.
 */
export function endOptions(args) {
  args = args.map(String)
  let last = -1
  for (let i = 0; i < args.length; i++) if (args[i].startsWith('-')) last = i
  if (last < 0 || !LIST_OPTIONS.has(args[last])) return args
  const lists = [], rest = []
  for (let i = 0; i < args.length; i++) {
    if (LIST_OPTIONS.has(args[i])) {
      const group = [args[i]]
      while (i + 1 < args.length && !args[i + 1].startsWith('-')) group.push(args[++i])
      lists.push(...group)
    } else rest.push(args[i])
  }
  return rest.length ? [...lists, ...rest] : [...lists, '--']
}
// A flag that a shell variable fills, such as { var: 'di', pre: 'developer_instructions=' } for Codex's added
// instructions: "<pre>$<var>" in the command, with the variable read from a file like the prompt.
const VAR_NAME = /^[a-z]{1,10}$/
const VAR_PRE = /^[A-Za-z0-9_.=-]{0,60}$/
const ENV_NAME = /^[A-Z_][A-Z0-9_]{0,60}$/
const PROGRAMS = new Set(['claude', 'codex', 'agy'])
function flagWord(a) {
  if (a && typeof a === 'object') {
    if (!VAR_NAME.test(String(a.var)) || a.var === 'p' || !VAR_PRE.test(String(a.pre ?? ''))) throw new Error('A flag of the launch is not right.')
    return `"${a.pre ?? ''}$${a.var}"`
  }
  return word(a)
}
/**
 * The words of a command a new tab runs, from the program on: the key variables (keys.mjs), the program, its
 * flags, and the first prompt as "$p" (after the flags, or as --prompt-interactive="$p" for Antigravity CLI).
 * An env value is a shell expression that reads a key where the agent starts, never a key.
 */
export function programLine({ program = 'claude', args = [], prompt = false, promptFlag = null, env = {} }) {
  if (!PROGRAMS.has(program)) throw new Error('That is not an agent\'s program.')
  const flags = prompt && program === 'claude' ? endOptions(args) : args
  const vars = Object.entries(env || {}).map(([k, v]) => {
    if (!ENV_NAME.test(k) || !/^\$\((security find-generic-password -s [a-z-]+ -a [a-z]+(:[A-Za-z0-9][A-Za-z0-9_.-]{0,31})? -w|cat '[^']+') 2>\/dev\/null\)$/.test(String(v))) throw new Error('A key of the launch is not right.')
    return `${k}="${v}"`
  })
  const tail = prompt ? [promptFlag ? `"${promptFlag}$p"` : '"$p"'] : []
  return [...vars, program, ...flags.map(flagWord), ...tail].join(' ')
}
/**
 * The command a new tab runs: cd into the folder, then the agent's program with the flags, and the first prompt
 * from a file that only the person can read and that is deleted before the agent starts. `vars` are more texts
 * that go the same way, such as Codex's added instructions ({ di: text }). Returns { command, file, files }.
 */
export function launchCommand({ cwd, program = 'claude', args = [], prompt = null, promptFlag = null, vars = {}, env = {} }) {
  const line = programLine({ program, args, prompt: !!prompt, promptFlag, env })
  const texts = Object.entries(vars || {})
  if (!prompt && !texts.length) return { command: `cd ${sh(cwd)} && ${line}`.trim(), file: null, files: [] }
  const files = []
  const put = (text) => { const f = join(tmpdir(), `aretuza-start-${randomBytes(8).toString('hex')}.txt`); writeFileSync(f, String(text), { mode: 0o600 }); files.push(f); return f }
  const reads = []
  if (prompt) reads.push(`p="$(cat ${sh(put(prompt))})"`)
  for (const [k, text] of texts) { if (!VAR_NAME.test(k) || k === 'p') throw new Error('A text of the launch is not right.'); reads.push(`${k}="$(cat ${sh(put(text))})"`) }
  return { command: `cd ${sh(cwd)} && ${reads.join(' && ')} && rm -f ${files.map(sh).join(' ')} && ${line}`, file: prompt ? files[0] : null, files }
}
/**
 * The line the board types into a new tab: the command itself when it is short, else a line that runs it from a
 * file. A new tab's shell has not started reading when the line arrives, so the terminal holds it, and macOS holds
 * at most 1024 bytes of one line (MAX_CANON): a longer line is cut and never runs. A class's command, with its
 * allow and deny rules, is about 3 KB, so Summon opened a tab and no agent started. A long command goes into a file
 * that only the person can read; the typed line runs it in the tab's own shell (".", so the cd and the agent stay
 * in that shell, as when it is typed), and the file deletes itself first. Returns { line, file }.
 */
export const TYPED_MAX = 800
export function typedLine(command) {
  if (Buffer.byteLength(command) <= TYPED_MAX) return { line: command, file: null }
  const file = join(tmpdir(), `aretuza-start-${randomBytes(8).toString('hex')}.sh`)
  writeFileSync(file, `rm -f ${sh(file)}\n${command}\n`, { mode: 0o600 })
  return { line: `. ${sh(file)}`, file }
}
/** Why the board cannot start a session in a new tab here, or null when it can: Terminal or iTerm2 on macOS, tmux elsewhere. */
export function startRefusal(platform = process.platform) {
  if (platform === 'win32') return WINDOWS_NOTE
  if (platform === 'darwin' || tmuxProgram()) return null
  return 'Starting a session in a new tab needs tmux on this computer (or Terminal or iTerm2 on macOS). Install tmux, for example with sudo apt install tmux, and try again.'
}
export async function launch({ cwd, program = 'claude', args = [], prompt = null, promptFlag = null, vars = {}, env = {}, procs = null }) {
  // ARETUZA_UI_DRY_LAUNCH=1 (for tests) builds the command and opens no tab.
  const dry = envSetting('UI_DRY_LAUNCH') === '1'
  const refusal = dry ? null : startRefusal()
  if (refusal) throw new Error(refusal)
  if (!cwd || !existsSync(cwd)) throw new Error('That folder is not there.')
  const plan = { cwd, program, args, prompt, promptFlag, vars, env }
  if (dry) { const { command, files } = launchCommand(plan); for (const f of files) try { unlinkSync(f) } catch {} ; return { app: 'none (dry run)', command } }
  // The tab gets a short line (typedLine): a long one is cut by the terminal and never runs.
  const { command, files } = launchCommand(plan)
  const { line, file } = typedLine(command)
  const drop = () => { for (const f of [...files, file].filter(Boolean)) try { unlinkSync(f) } catch {} }
  // Not on macOS: a new tmux window (tmux.mjs), which types the line into a new shell.
  if (process.platform !== 'darwin') {
    try { return await tmuxStart({ cwd, command: line }) } catch (e) { drop(); throw e }
  }
  procs = procs || await processes()
  const apps = new Set([...procs.values()].map((p) => (p.command.match(/\/(Terminal|iTerm)\.app\//) || [])[1]).filter(Boolean))
  const app = apps.has('Terminal') || !apps.has('iTerm') ? 'Terminal' : 'iTerm2'
  const script = app === 'Terminal'
    ? 'on run argv\ntell application "Terminal"\ndo script (item 1 of argv)\nactivate\nend tell\nreturn "ok"\nend run'
    : 'on run argv\ntell application "iTerm2"\nset w to (create window with default profile)\ntell current session of w to write text (item 1 of argv)\nactivate\nend tell\nreturn "ok"\nend run'
  // No cleanup when osascript fails: it may time out while macOS asks the person to allow it, and the tab can
  // still open and need the files after that.
  await run('osascript', ['-e', script, line], { timeout: 8000 })
  return { app }
}

// ---- Starting an agent: Claude Code, Codex or Antigravity CLI (agents.mjs), with the key the person saved for it.
/**
 * Whether the board checks that an agent is installed and signed in before it starts one. Always, except in a
 * dry launch (ARETUZA_UI_DRY_LAUNCH=1) without ARETUZA_AGENT_PATH: a test that builds a command only, on a
 * computer where the agents may not be.
 */
const checksAgents = () => envSetting('UI_DRY_LAUNCH') !== '1' || !!envSetting('AGENT_PATH')
async function ready(agent, own = false) {
  if (checksAgents()) readyOrThrow(await agentStatus(agent, { own }))
}
/**
 * The account a new session of an agent runs on, and what its tab sets for it: { env, keyed, account, key }.
 * `choice` is a saved key's name, OWN for the agent's own sign-in, or nothing for the provider's default key.
 * `account` is the key's name, or OWN.
 */
function keyFor(agent, choice = null) {
  const provider = providerOf(agent)
  const a = chooseAccount(provider, choice)
  return { env: a.key ? keyEnv(provider, a.key.name) : {}, keyed: !!a.key, account: a.account, key: a.key }
}
/** How the agent signs in by itself, in words, for the lists of models (ChatGPT for Codex), from the status read last. */
async function ownHow(agent) {
  try { return (await agentsStatus()).find((x) => x.id === agent)?.ownHow || null } catch { return null }
}

// ---- Which account each session the board started runs on. A class session keeps it in its record; a plain
// start (aretuza start, Split off) in ui-starts.json: a Claude Code session by the id the board gave it, a Codex or
// Antigravity CLI session by its folder and the time it started, since the board does not choose their ids.
const startsFile = () => join(home(), 'ui-starts.json')
let startsRead = null
const starts = () => (startsRead ??= readJson(startsFile()) || {})
function saveStart(id, record) {
  const r = starts()
  r[id] = record
  const old = Date.now() - 30 * 864e5
  for (const [k, v] of Object.entries(r)) if (!v?.at || v.at < old) delete r[k]
  mkdirSync(home(), { recursive: true })
  writeFileSync(startsFile(), JSON.stringify(r))
}
/** Forgets the start records read from disk (for tests). */
export const forgetStarts = () => { startsRead = null }
const matched = new Map() // "<agent>-<pid>" -> start record, once found
/**
 * The account of a session on the board: a saved key's name, OWN, or null when the board did not start it or
 * does not know. `procs` gives a running Codex or agy process its start time.
 */
export function accountOfSession(s, procs = null) {
  const r = classRecords()[s.recordId || s.id]
  if (r && typeof r.account === 'string') return r.account
  const own = starts()[s.id]
  if (own && typeof own.account === 'string') return own.account
  const agent = agentId(s.agent)
  if (agent === 'claude' || !s.pid || !s.cwd) return null
  if (matched.has(s.id)) return matched.get(s.id).account
  const started = procs?.get(s.pid)?.started
  if (!Number.isFinite(started)) return null
  // The process starts after the board opened its tab: within 90 seconds of the record, in the same folder.
  const hit = Object.values(starts()).filter((x) => x?.agent === agent && x.cwd === s.cwd && started >= x.at - 2000 && started <= x.at + 90e3).sort((a, b) => Math.abs(started - a.at) - Math.abs(started - b.at))[0]
  if (hit) matched.set(s.id, hit)
  return hit && typeof hit.account === 'string' ? hit.account : null
}

/**
 * The model and effort a session starts on: { model, effort, tier, lane, name, note, words }. `model` is a tier
 * (strongest, everyday, fast), a fixed model, or nothing for the agent's default. A tier becomes the newest model
 * the agent can use with the account it runs on (model-tiers.mjs). A fixed model that the sign-in refuses, such
 * as GPT-6.2 with a ChatGPT sign-in, is refused here with a plain sentence. `fit` lowers an effort that the model
 * does not offer to the next one it does, for a class's own effort; an effort the person picked is checked.
 */
async function modelFor(agent, { model = null, effort = null, account = null, fit = false } = {}) {
  const m = model == null || model === '' ? null : String(model).trim()
  if (m && !isTier(m)) pickModelFor(agent, { model: m, effort: agent === 'gemini' ? null : effort })
  const how = agent === 'codex' ? await ownHow('codex') : null
  const av = agent === 'claude' ? null : await available(agent, { account, how })
  if (m && !isTier(m) && av) refuseRefused(agent, m, av)
  const r = await resolveModel(agent, m, { account, how, list: av })
  const base = agent === 'gemini' && r.model ? geminiBase(r.model) : r.model
  const listed = av?.models.find((x) => x.value === base)
  const levels = r.levels || listed?.levels || null
  const e = fit ? fitEffort(effort, levels) : effort
  const p = pickModelFor(agent, { model: r.model, effort: e, levels: agent === 'gemini' ? levels : null })
  return { ...r, model: p.model, base, effort: p.effort, levels }
}

/**
 * Starts a plain session of an agent in a new tab, with no class: `aretuza start`, and Split off. `carried` are
 * flags of a running Claude Code to keep (carriedFlags), for Claude Code only. `account` picks the saved key it
 * runs on (keys.mjs); `model` may be a tier. A Claude Code session gets an id from the board, so that the board
 * knows its account; the account of every start is kept in ui-starts.json.
 */
export async function startAgent({ agent = 'claude', cwd, model = null, effort = null, prompt = null, carried = [], procs = null, account = null }) {
  const a = needAgent(agent)
  const k = keyFor(a, account)
  await ready(a, !k.keyed)
  const p = await modelFor(a, { model, effort, account: k.account })
  const sessionId = a === 'claude' ? randomUUID() : null
  const args = a === 'claude' ? [...carried, '--session-id', sessionId, ...startArgs(a, { model: p.model, effort: p.effort })] : startArgs(a, { model: p.model, effort: p.effort, dir: cwd, keyed: k.keyed })
  const r = await launch({ cwd, program: AGENTS[a].program, args, prompt, promptFlag: promptFlagOf(a), env: k.env, procs })
  const at = Date.now()
  saveStart(sessionId || `${a}@${at}`, { agent: a, account: k.account, cwd: realDir(cwd) || cwd, at, model: p.model })
  markStarted({ ...p, model: p.base })
  return { ...r, agent: a, agentName: AGENTS[a].name, model: p.model, tier: p.tier, modelName: p.name, effort: p.effort, keyed: k.keyed, account: k.keyed ? k.account : null, sessionId }
}

// ---- Resume a session whose process has ended, on its own agent, in a new tab in its folder: `claude --resume`
// for Claude Code, `codex resume` and `agy --conversation` for a class session the board started on those agents.
async function resume(id) {
  if (!SESSION_ID.test(String(id))) throw new Error('That is not a session id.')
  const s = (await board()).sessions.find((x) => x.id === id)
  if (!s) throw new Error('That session is not on the board.')
  if (s.state !== 'ended') throw new Error('That session still runs: use Go to tab.')
  if (!s.cwd || !existsSync(s.cwd)) throw new Error('The folder the session ran in is not there any more.')
  const plan = resumePlan(s)
  await ready(plan.agent, !plan.keyed)
  const { keyed, account, note, ...how } = plan
  const r = await launch({ cwd: s.cwd, ...how })
  return { ...r, agent: plan.agent, account: keyed ? account : null, note: [note, r.note].filter(Boolean).join(' ') || null }
}
/**
 * The account a session starts again on: the one it ran on, when the board knows it and that key is still saved;
 * else the default. { env, keyed, account, note }: `note` says when the key it ran on is gone.
 */
function resumeKey(agent, s) {
  const was = accountOfSession(s)
  if (!was) return { ...keyFor(agent), note: null }
  try { return { ...keyFor(agent, was), note: null } } catch {
    const k = keyFor(agent)
    return { ...k, note: `The key "${was}" it ran on is no longer saved, so it starts on ${k.keyed ? `your default key "${k.account}"` : `${AGENTS[agent].name}'s own sign-in`}.` }
  }
}
/**
 * How a session starts again, always on the agent it ran on: { agent, program, args, vars, env }. A class session
 * gets its class's flags again, with the key saved for its agent now; one of Claude Code also gets the sign-in
 * values of the person's settings again.
 */
export function resumePlan(s) {
  const agent = agentId(s.agent) || 'claude'
  const r = classRecords()[s.recordId || s.id]
  const { env, keyed, account, note } = resumeKey(agent, s)
  const tail = { keyed, account, note }
  if (agent === 'codex') {
    if (!s.ownId) throw new Error('The board does not know this Codex session\'s own id: use codex resume in its folder.')
    const args = ['resume']
    const vars = {}
    for (let i = 0; Array.isArray(r?.args) && i < r.args.length; i++) {
      const a = r.args[i]
      if (a && typeof a === 'object') {
        // The class's instructions come again from its file, while it is kept.
        const f = runFileOf(s.recordId || s.id)
        if (a.var === 'di' && existsSync(f)) { vars.di = JSON.stringify(readFileSync(f, 'utf8')); args.push(a) } else args.pop()
        continue
      }
      args.push(String(a))
    }
    if (keyed) args.push(...CODEX_KEY_ARGS)
    args.push(s.ownId)
    return { agent, program: 'codex', args, vars, env, ...tail }
  }
  if (agent === 'gemini') {
    if (!s.ownId) throw new Error('The board does not know this Antigravity CLI conversation: use agy --continue in its folder.')
    const args = ['--conversation', s.ownId]
    if (r?.model) args.push('--model', r.model)
    if (r?.mode) args.push('--mode', r.mode)
    if (r?.class) args.push('--settings', JSON.stringify(geminiSettings(agySettings(), { keyed })))
    else if (keyed) args.push('--settings', JSON.stringify({ modelProvider: 'gemini' }))
    return { agent, program: 'agy', args, vars: {}, env, ...tail }
  }
  const flags = resumeFlags(s.id)
  if (r?.class) {
    const signIn = signInSettings()
    if (signIn) flags.splice(flags.indexOf('--setting-sources') + 2, 0, '--settings', writeSettingsFile(s.id, signIn))
  }
  return { agent, program: 'claude', args: ['--resume', s.id, ...flags], vars: {}, env, ...tail }
}
/** Antigravity CLI's own settings (read only), for a class session's permission rules. */
const agySettings = () => readJson(join(HOME(), '.gemini', 'antigravity-cli', 'settings.json')) || {}
/**
 * The flags a session the board started as a class gets again when it is resumed: its model, effort, rules and
 * permission mode, and its system prompt while the file is kept. Claude Code reuses the recorded system prompt
 * after --resume only until the conversation is compacted; after that the flags of the new start apply. It
 * always starts with --setting-sources "", also for a record written before the board passed it, so that a
 * resumed class loads no settings file either.
 */
export function resumeFlags(id) {
  const r = classRecords()[id]
  if (!r || !Array.isArray(r.args)) return []
  const out = r.args.map(String).includes('--setting-sources') ? [] : ['--setting-sources', '']
  for (let i = 0; i < r.args.length; i++) {
    const a = String(r.args[i])
    // The sign-in settings file is written again at each start, from the person's settings as they are then.
    if (a === '--session-id' || a === '-n' || a === '--name' || a === '--settings') { i++; continue }
    if (a === '--append-system-prompt-file') { const f = r.args[i + 1]; i++; if (f === runFileOf(id) && existsSync(f)) out.push(a, f); continue }
    out.push(a)
  }
  return out
}

// ---- Split off: one thread of a session goes into a new session of its own, with a handoff prompt.
let splits = null
const splitMarks = () => (splits ??= readJson(join(home(), 'ui-threads.json')) || {})
/**
 * The first prompt of a session that takes over one thread of another. With `tell`, the new session first tells
 * the session it splits from that it took the thread, so that two agents do not work on it: the board itself never
 * types into that session's tab without the person's confirm, but Claude Code sessions on one computer can send
 * each other a message (ListAgents, SendMessage), and the first session sees it as a message from a peer.
 */
export function handoff(s, t, { tell = false } = {}) {
  const lines = [
    `You take over one thread of the ${s.agent || 'Claude Code'} session "${s.name || s.project}" (folder ${s.cwd}${s.branch ? `, branch ${s.branch}` : ''}). It was split off with Aretuza.Code's sessions board, so that each session keeps one job. Work only on this thread.`,
    '',
    `Thread: ${t.title}`,
    `State: ${t.status.replace(/_/g, ' ')}${t.next ? `; left: ${t.next}` : ''}`,
  ]
  if (s.summary?.goal) lines.push(`The other session's goal: ${s.summary.goal}`)
  if (s.summary?.done) lines.push(`What it has done: ${s.summary.done}`)
  if (t.requests?.length) lines.push('', 'What the person asked about this thread, oldest first:', ...t.requests.map((r) => `- ${r}`))
  const files = (s.files || []).slice(0, 10).map((f) => f.file)
  if (files.length) lines.push('', `Files the other session changed lately: ${files.join(', ')}`)
  if (s.prs?.length) lines.push(`Its pull requests: ${s.prs.map((p) => p.url).join(', ')}`)
  if (tell) {
    lines.push('', `Before anything else, tell the session "${s.name}" that you took this thread, so that two agents do not work on it. Find it with ListAgents and send it this one line with SendMessage:`,
      `I took over the thread "${t.title}", split off on the Aretuza.Code board. Leave it to me and do not work on it.`,
      'If it is not listed, or the message does not reach it, say so in your two lines.')
  }
  lines.push('', 'Read what you need first, then say in two lines what you will do.')
  return lines.join('\n')
}
/**
 * Split off a thread into a new session, on the agent the person picks (the session's own when none is picked).
 * A new Claude Code session keeps how the old one asked for permission and its extra folders; another agent
 * starts with its own settings.
 */
async function split(id, key, pick = {}) {
  if (!SESSION_ID.test(String(id))) throw new Error('That is not a session id.')
  const procs = await processes()
  const s = (await board()).sessions.find((x) => x.id === id)
  if (!s) throw new Error('That session is not on the board.')
  const t = (s.threads || []).find((x) => x.key === key)
  if (!t) throw new Error('That thread is not in the session\'s summary any more.')
  const agent = pick.agent ? needAgent(pick.agent) : agentId(s.agent) || 'claude'
  const p = s.pid ? procs.get(s.pid) : null
  const carried = agent === 'claude' && agentId(s.agent) === 'claude' && p ? carriedFlags(p.command) : []
  // The new session keeps the account of the one it splits from, on the same agent, while that key is saved.
  let account = pick.account || null
  if (!account && agent === agentId(s.agent)) { const was = accountOfSession(s, procs); try { if (was) { chooseAccount(providerOf(agent), was); account = was } } catch {} }
  // Only Claude Code sessions can message each other, and only a running session with a name can be found.
  const tell = agent === 'claude' && agentId(s.agent) === 'claude' && !!s.name && s.state !== 'ended'
  const r = await startAgent({ agent, cwd: s.cwd, model: pick.model || null, effort: pick.effort || null, prompt: handoff(s, t, { tell }), carried, procs, account })
  const m = splitMarks()
  m[id] = m[id] || {}
  m[id][key] = { at: Date.now(), agent, model: r.model || pick.model || null, effort: pick.effort || null, account: r.account }
  mkdirSync(home(), { recursive: true })
  writeFileSync(join(home(), 'ui-threads.json'), JSON.stringify(m))
  return { ...r, title: t.title }
}

// ---- Summon: start a class (classes.mjs) in a new terminal tab. The page first asks for a plan (dry), shows
// the person the command, the first prompt and what the class may and may not do, and starts it only when they
// click Summon on that card. Nothing is ever typed into a tab that is open already.
const CODEX_SESSION = /^codex-\d+$/
const REL_PATH = /^(?![/-])(?!.*(^|\/)\.\.(\/|$))[A-Za-z0-9._/-]{1,160}$/
const GIT_REF = /^(?!-)(?!.*\.\.)[A-Za-z0-9._/-]{1,120}$/
const PR_REF = /^(\d{1,7}|https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d{1,7})$/
const ORDER = ['coder', 'scout', 'enricher', 'builder', 'tester', 'judge', 'warden', 'scribe']
const filled = (v) => (Array.isArray(v) ? v.length > 0 : v != null && String(v).trim() !== '')
const cleanText = (v, n, what) => {
  const t = String(v ?? '').replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, ' ').trim()
  if (t.length > n) throw new Error(`${what} is ${t.length} characters long; at most ${n} fit.`)
  return t
}
async function gitOut(cwd, args) { try { return (await run('git', ['-C', cwd, ...args], { timeout: 4000 })).stdout.trim() } catch { return '' } }
/** What git says about a folder: its top folder, the repo it belongs to (the same for all its worktrees), the branch and the default branch. */
async function repoFacts(dir) {
  const top = await gitOut(dir, ['rev-parse', '--show-toplevel'])
  const common = await gitOut(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir'])
  const branch = await gitOut(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])
  let def = (await gitOut(dir, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).replace(/^origin\//, '')
  if (!def && top) def = (await gitOut(dir, ['rev-parse', '--verify', '--quiet', 'refs/heads/main'])) ? 'main' : (await gitOut(dir, ['rev-parse', '--verify', '--quiet', 'refs/heads/master'])) ? 'master' : ''
  return { top: top || null, repoKey: common || top || dir, branch: branch && branch !== 'HEAD' ? branch : null, defaultBranch: def || 'main' }
}
/** The classes the page offers, for a folder when one is given (then a trusted team's classes count too). */
export async function classesView(dir = null) {
  const real = dir ? realDir(String(dir)) : null
  const facts = real ? await repoFacts(real) : { top: null }
  const { classes, team, errors } = loadClasses({ repo: facts.top })
  const rank = (id) => (ORDER.includes(id) ? ORDER.indexOf(id) : 99)
  const list = [...classes.values()].sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id)).map((c) => ({
    id: c.id, name: c.name, purpose: c.purpose || '', useWhen: c.useWhen || [], notFor: c.notFor || [], source: c.source, version: c.version,
    model: c.agents.claude.model, effort: effortFor(c.agents.claude.model, c.agents.claude.effort), mode: c.agents.claude.permissionMode, short: shortMay(c), readsOnly: readsOnly(c),
    agent: ['codex', 'gemini'].includes(c.agent) && canRun(c, c.agent).ok ? c.agent : 'claude',
    agents: Object.fromEntries(AGENT_IDS.map((a) => {
      const k = canRun(c, a)
      const own = a === 'claude' ? { model: c.agents.claude.model, effort: effortFor(c.agents.claude.model, c.agents.claude.effort) } : k.ok ? { model: c.agents[a].model, effort: c.agents[a].effort || null } : {}
      return [a, { ok: k.ok, why: k.why, ...own }]
    })),
    reviewer: !!c.agents.claude.modelRule?.differentFromTarget, maxRounds: c.maxRounds || null,
    lesson: c.lesson?.id ? { id: c.lesson.id, title: lessonTitle(c.lesson.id), why: c.lesson.why || '' } : null,
    unlock: (c.unlock?.lessons || []).map((id) => ({ id, title: lessonTitle(id) || id })), target: c.target?.kind || 'none',
    inputs: c.inputs.map((i) => ({ name: i.name, label: String(i.label || i.name), hint: String(i.hint || ''), required: !!i.required, type: i.type || null, default: i.default ?? null })),
    look: c.look ? { ...c.look, id: c.id } : null,
    hub: (({ offered, why, delivers, needs }) => ({ offered, why, delivers, needs }))(hubOf(c)),
  }))
  return { classes: list, folder: real ? shortPath(real) : null, team: { repo: facts.top ? shortPath(facts.top) : null, pending: pendingView(team) }, errors: errors.map((e) => ({ file: e.file ? shortPath(e.file) : e.id, error: e.error })) }
}
/** A repo's class files that wait for trust, as the page shows them: what each changes, its prompts, and the hash a trust must name. */
const pendingView = (team) => team.pending.map((p) => ({ id: p.id, name: p.name, hash: p.hash, changes: p.changes, texts: p.texts || [] }))
const TEAM_FILE = /^[a-z][a-z0-9-]{0,30}\.json$/
/**
 * Trusts the class files of the repo of a folder that the page showed, each by the hash the page showed:
 * `files` is [{ name, hash }]. When a file on disk no longer has that hash (it changed after the notice was
 * shown, or is gone), nothing is trusted and the person is asked to look again. A file the notice did not
 * show stays untrusted.
 */
export async function trustClasses(dir, files) {
  const real = realDir(String(dir || ''))
  if (!real) throw new Error('That folder is not there.')
  const facts = await repoFacts(real)
  if (!facts.top) throw new Error('That folder is not in a git repository, so it has no classes of its own.')
  const shown = Array.isArray(files) ? files : []
  if (!shown.length || shown.length > 100 || !shown.every((f) => f && TEAM_FILE.test(String(f.name)) && /^[0-9a-f]{64}$/.test(String(f.hash)))) {
    throw new Error('The board cannot tell which class files you saw. Look at what this repo\'s classes change again, then trust them.')
  }
  const { team } = loadClasses({ repo: facts.top })
  const now = new Map(team.pending.map((p) => [p.name, p]))
  const changed = shown.filter((f) => now.get(f.name)?.hash !== f.hash && !trusted(facts.top, f)).map((f) => f.name)
  if (changed.length) {
    const one = changed.length === 1
    throw new Error(`The class ${one ? 'file' : 'files'} ${changed.join(', ')} in this repo changed after the board showed ${one ? 'it' : 'them'}. Nothing was trusted. Look at what ${one ? 'it changes' : 'they change'} again, then trust ${one ? 'it' : 'them'}.`)
  }
  trustTeam(facts.top, shown.filter((f) => now.has(f.name)).map((f) => ({ name: f.name, hash: f.hash })))
  known.at = 0
  return classesView(real)
}
/** The folder of a repository's own checkout: the one that holds its .git folder, also when `facts` is of a worktree. */
function mainTop(facts) {
  const common = String(facts.repoKey || '')
  return common.endsWith(`${sep}.git`) ? dirname(common) : facts.top
}
/**
 * The new worktree of a class: { path, branch, base, main }, beside the repository's own checkout, in
 * "<checkout>-worktrees/<class>-<words>-<4 hex>", on the branch "<class>/<words>-<4 hex>" from the default branch.
 */
function worktreeFor(c, id, facts, task, target) {
  if (target) throw new Error(`The ${c.name} works on a session, in its folder, so it gets no new worktree.`)
  if (!facts.top) throw new Error('A new worktree needs a git repository. Pick a folder of one, or work in the folder as it is.')
  if (readsOnly(c)) throw new Error(`The ${c.name} changes no file, so it needs no new worktree.`)
  if ((c.target?.kind || 'none') !== 'none') throw new Error(`The ${c.name} works on what is in its folder, so it gets no new worktree.`)
  const main = mainTop(facts)
  const words = slugOf(String(task || c.name)).slice(0, 32).replace(/-+$/, '') || id
  const tail = randomBytes(2).toString('hex')
  return { path: join(dirname(main), `${basename(main)}-worktrees`, `${id}-${words}-${tail}`), branch: `${id}/${words}-${tail}`, base: facts.defaultBranch || 'main', main }
}
/**
 * Makes a class's new worktree: fetches the default branch from origin (the worktree starts from origin's newest
 * commit when that works, else from the local branch) and adds the worktree on its new branch. Changes no other
 * folder and no other branch.
 */
export async function makeWorktree(w) {
  if (existsSync(w.path)) throw new Error(`${shortPath(w.path)} is there already. Start it again for another name.`)
  mkdirSync(dirname(w.path), { recursive: true })
  let from = w.base
  try { await run('git', ['-C', w.main, 'fetch', '--quiet', 'origin', w.base], { timeout: 30000 }); from = `origin/${w.base}` } catch { /* no origin, or offline: the local branch */ }
  try { await run('git', ['-C', w.main, 'worktree', 'add', '--quiet', '-b', w.branch, w.path, from], { timeout: 30000 }) } catch (e) {
    throw new Error(`git could not make the worktree: ${String(e.stderr || e.message).trim().split('\n').at(-1).slice(0, 200)}`)
  }
  return w
}
/**
 * The projects the board knows, for Summon's folder choice: the repositories of the folders your sessions work in
 * and of the classes it started, each with its own checkout first and then the other folders (worktrees) where a
 * session runs. [{ name, repo, main, defaultBranch, folders: [{ dir, branch, sessions }] }], the most recent first.
 */
export async function projectsView() {
  const b = await board()
  const byRepo = new Map()
  const seen = new Set()
  const add = async (folder, s = null) => {
    const real = realDir(folder)
    if (!real) return
    const facts = await repoFacts(real)
    const key = facts.repoKey || real
    const main = facts.top ? mainTop(facts) : real
    let p = byRepo.get(key)
    if (!p) { p = { name: (facts.top && (await repoOf(main))) || basename(main), repo: facts.top ? await repoOf(main) : null, main, mainShort: shortPath(main), defaultBranch: facts.top ? facts.defaultBranch : null, folders: [], at: 0 }; byRepo.set(key, p) }
    const dir = facts.top || real
    let f = p.folders.find((x) => x.dir === dir)
    if (!f) { f = { dir, short: shortPath(dir), branch: facts.branch, sessions: [] }; p.folders.push(f) }
    if (s) { f.sessions.push(s.name || s.title || s.project); p.at = Math.max(p.at, s.lastAt || s.since || 0) }
  }
  for (const s of b.sessions) if (!s.hub && s.cwd && !seen.has(`${s.cwd}|${s.id}`)) { seen.add(`${s.cwd}|${s.id}`); await add(s.cwd, s) }
  for (const r of Object.values(classRecords()).sort((x, y) => (y.at || 0) - (x.at || 0)).slice(0, 30)) if (r?.folder) await add(r.folder)
  const list = [...byRepo.values()].sort((x, y) => y.at - x.at || x.name.localeCompare(y.name)).slice(0, 40)
  // The repository's own checkout comes first in its group, then the folders with sessions.
  for (const p of list) {
    if (!p.folders.some((f) => f.dir === p.main) && existsSync(p.main)) p.folders.push({ dir: p.main, short: shortPath(p.main), branch: null, sessions: [] })
    p.folders.sort((a, b) => (a.dir === p.main ? -1 : b.dir === p.main ? 1 : b.sessions.length - a.sessions.length))
    delete p.at
  }
  return { projects: list }
}

/**
 * Checks what the page sends to start a class and works out everything the launch needs: the folder, the
 * target, the values of the placeholders, the model, the filled prompts and the flags. Throws a plain error
 * for anything that is not right. Writes nothing.
 */
export async function summonPlan(body = {}, { sessions = null } = {}) {
  const id = String(body.class ?? '')
  if (!CLASS_ID.test(id)) throw new Error('That is not a class.')
  const given = body.inputs && typeof body.inputs === 'object' && !Array.isArray(body.inputs) ? body.inputs : {}
  // The target: a session on this computer's board.
  const tid = given.target_session ?? body.target ?? null
  let target = null
  if (filled(tid)) {
    if (!SESSION_ID.test(String(tid)) && !CODEX_SESSION.test(String(tid))) throw new Error('That is not a session id.')
    sessions = sessions || (await board()).sessions
    target = sessions.find((x) => x.id === tid && !x.hub)
    if (!target) throw new Error('That session is not on the board.')
  }
  const asked = filled(body.dir) ? String(body.dir) : target?.cwd
  if (!asked) throw new Error('Pick the folder the class works in.')
  if (/[\u0000-\u001f]/.test(asked) || !asked.startsWith('/')) throw new Error('The folder is a full path, such as /Users/you/project.')
  const dir = realDir(asked)
  if (!dir) throw new Error('That folder is not there.')
  const facts = await repoFacts(dir)
  const { classes, team } = loadClasses({ repo: facts.top })
  const c = classes.get(id)
  if (!c) throw new Error(team.pending.some((p) => p.id === id) ? `The class "${id}" comes from this repo and waits until you trust its classes.` : `There is no class "${id}".`)
  const has = (n) => c.inputs.some((i) => i.name === n)
  // Where it works: the folder as it is, or a new git worktree of its repository on a new branch from the default
  // branch, which the board makes when the class starts (makeWorktree). A new worktree never changes a folder another
  // session works in. Only a class that edits files and works on no session can have one.
  const worktree = body.place === 'worktree' ? worktreeFor(c, id, facts, given.task, target) : null
  const targetInput = c.inputs.find((i) => i.name === 'target_session')
  if (targetInput?.required && !target && !filled(given.pr)) throw new Error(`Pick what the ${c.name} works on: a session on the board, or a pull request.`)

  const values = {
    folder: worktree ? worktree.path : dir, branch: worktree ? worktree.branch : facts.branch || 'no branch', default_branch: facts.defaultBranch,
    target_session: target ? target.name || target.title || target.project : null, target_branch: target?.branch || facts.branch,
    target_files: target ? (target.files || []).slice(0, 12).map((f) => String(f.file).replace(`${target.cwd}/`, '')).join(', ') : null,
    target_goal: target?.summary?.goal || target?.title || null, target_model: target?.model || null,
  }
  // The way of working the repository follows (Loobster's RePPITS method today): a line of the first prompt, so the
  // session works inside it, also on the hub, where the Coder has no instructions of the board's (method.mjs).
  values.method = methodWords(methodOf(dir))
  // Each input of the class: what the page sent, else its default; checked by its kind.
  for (const input of c.inputs) {
    const n = input.name
    if (n === 'target_session') continue
    let v = given[n]
    if (!filled(v) && input.default != null) v = typeof input.default === 'string' ? fillTemplate(input.default, { ...values, slug: slugOf(values.task) }, '') : input.default
    if (n === 'web' || input.type === 'boolean') { values[n] = v === true || v === 'true' || v === 'on'; continue }
    if (n === 'checks' || input.type === 'list') {
      const list = (Array.isArray(v) ? v : String(v ?? '').split('\n')).map((x) => String(x).trim()).filter(Boolean)
      if (list.length > 12) throw new Error('At most 12 commands may run without asking.')
      for (const r of list) if (!isCheckRule(r)) throw new Error(`"${r.slice(0, 80)}" is not a command rule such as Bash(npm run check *): it starts with the name of the program it runs.`)
      values[n] = list
      continue
    }
    if (!filled(v)) { if (input.required) throw new Error(`${input.label || n} is needed.`); values[n] = null; continue }
    if (n === 'task') values.task = cleanText(v, 8000, input.label || 'The task')
    else if (n === 'report' || n === 'last_report') values[n] = cleanText(v, 20000, 'The report')
    else if (n === 'base') { if (!GIT_REF.test(String(v))) throw new Error('Compare with a branch name, such as main.'); values.base = String(v) }
    else if (n === 'pr') { if (!PR_REF.test(String(v).trim())) throw new Error('A pull request is its number, or its address on github.com.'); values.pr = String(v).trim() }
    else if (['plan_file', 'spec_dir', 'spec_file'].includes(n)) {
      if (!REL_PATH.test(String(v))) throw new Error(`${input.label || n} is a path inside the folder, such as docs/specs/login.md.`)
      if (n === 'plan_file') {
        let real = null
        try { real = realpathSync(resolve(dir, String(v))) } catch {}
        if (!real || !real.startsWith(dir + sep) || !statSync(real).isFile()) throw new Error('That plan file is not in the folder.')
      }
      values[n] = String(v)
    } else if (n === 'slice') values.slice = cleanText(v, 200, 'The slice').replace(/\n/g, ' ')
    else values[n] = cleanText(v, 4000, input.label || n)
    if (n === 'task') values.slug = slugOf(values.task)
  }
  if (has('spec_file') && !values.slug) values.slug = slugOf(values.task)
  if (c.target?.kind === 'plan' && !filled(values.plan_file) && !filled(values.report)) throw new Error(`The ${c.name} needs a plan file, or a report to fix.`)

  // Review rounds: the Judge counts its rounds per branch, and offers no round after the last.
  let round = null, previous = null
  if (c.maxRounds) {
    const rounds = Object.entries(classRecords()).filter(([, r]) => r.class === id && r.repoKey === facts.repoKey && r.targetBranch === values.target_branch).sort((a, b) => a[1].at - b[1].at)
    round = rounds.length + 1
    if (round > c.maxRounds) throw new Error(`${c.maxRounds} rounds of the ${c.name} are done on ${values.target_branch || 'this branch'}. Rethink the approach with an Enricher.`)
    previous = rounds.at(-1) || null
    if (previous) {
      values.since = previous[1].head || null
      const f = logOf(previous[0])
      const text = f ? readLog(f)?.lastText : null
      if (text) values.last_report = String(text).slice(0, 6000)
    }
    values.round = round
  }
  const head = values.target_branch ? (await gitOut(dir, ['rev-parse', '--short=12', values.target_branch])) || null : null

  // The agent: the person's pick, else the class's default, or for a reviewer another family than the author's.
  const chosenAgent = filled(body.agent) ? needAgent(body.agent) : null
  const statuses = new Map((await agentsStatus()).map((x) => [x.id, x]))
  const startable = (a) => !!statuses.get(a)?.installed && statuses.get(a)?.signedIn !== false
  const choice = pickAgent(c, target, chosenAgent, startable)
  const agent = choice.agent
  const can = canRun(c, agent)
  if (!can.ok) throw new Error(can.why)

  // The account it runs on: a saved key of the agent's provider, or the agent's own sign-in (keys.mjs).
  const k = keyFor(agent, filled(body.account) ? String(body.account) : null)

  // The model, and the effort it takes, for that agent. A class names a tier (strongest, everyday or fast), which
  // becomes the newest model the agent can use with that account; the person may pick a tier or a model.
  const chosen = filled(body.model) ? String(body.model).trim() : null
  if (filled(body.effort) && !EFFORT_LEVELS.includes(body.effort)) throw new Error(`The effort is one of ${EFFORT_LEVELS.join(', ')}.`)
  let pick, effort, resolved
  if (agent === 'claude') {
    if (chosen && !MODEL_NAME.test(chosen) && !isTier(chosen)) throw new Error('That is not a model name for Claude Code, such as strongest, sonnet, opus or claude-haiku-5-5.')
    const base = pickModel(c, target?.model, chosen)
    resolved = await modelFor('claude', { model: base.model, effort: filled(body.effort) ? body.effort : c.agents.claude.effort, account: k.account, fit: !filled(body.effort) })
    pick = { ...base, model: resolved.model, reason: resolved.tier && !chosen && !base.ask ? `${base.reason} Now that is ${resolved.name}, ${resolved.words}.` : base.reason }
    effort = effortFor(resolved.model, resolved.effort)
  } else {
    const own = c.agents[agent]
    resolved = await modelFor(agent, { model: chosen || own.model, effort: filled(body.effort) ? body.effort : own.effort || null, account: k.account, fit: !filled(body.effort) })
    const what = resolved.tier ? `the newest ${resolved.tier} model, ${resolved.name}, ${resolved.words}` : resolved.name
    pick = { model: resolved.model, reason: chosen ? `You picked ${what}.` : `The ${c.name} runs on ${what}, on ${AGENTS[agent].name}, unless you pick another model.`, ask: false }
    effort = resolved.effort
  }
  values.model = pick.model

  // The prompts, filled; the person may have edited the first one on the card. On Codex and Antigravity CLI the
  // marker line also names the session, because the board does not choose their session ids.
  const sessionId = randomUUID()
  const name = sessionName(id, basename(worktree ? worktree.main : dir))
  const systemPrompt = fillTemplate(c.systemPrompt, values)
  const marker = agent === 'claude' ? `aretuza-class: ${id}` : `aretuza-class: ${id} ${name}`
  let first = fillTemplate(c.firstPrompt, values).replace(/^(?:aretuza|widal)-class: [a-z][a-z0-9-]{0,30}[^\n]*\n?/, '')
  first = first ? `${marker}\n${first}` : marker
  if (agent === 'gemini') first = geminiFirstPrompt(marker, systemPrompt, first)
  if (filled(body.firstPrompt)) {
    first = cleanText(body.firstPrompt, 30000, 'The first prompt').replace(/^(?:aretuza|widal)-class: [a-z][a-z0-9-]{0,30}[^\n]*\n?/, '')
    first = first ? `${marker}\n${first}` : marker
  }
  const keys = [...keysIn(systemPrompt + '\n' + first).keys()]
  if (keys.length) throw new Error(`The prompt holds what looks like a secret (${keys.join(', ')}). Take it out first.`)

  const runFile = runFileOf(sessionId)
  const web = values.web !== false
  const { env, keyed } = k
  const rules = rulesOf(c, values, { web })
  const signIn = agent === 'claude' ? signInSettings() : null
  let args, recordArgs = null, vars = {}, mode, words
  if (agent === 'claude') {
    args = classArgs(c, { sessionId, name, model: pick.model, effort, runFile, settingsFile: signIn ? settingsFileOf(sessionId) : null, values, web })
    mode = c.agents.claude.permissionMode
    words = plainRules(c, rules)
  } else if (agent === 'codex') {
    recordArgs = codexClassArgs(c, { dir: worktree ? worktree.path : dir, model: pick.model, effort, web })
    args = [...recordArgs, ...(keyed ? CODEX_KEY_ARGS : [])]
    vars = { di: JSON.stringify(systemPrompt) }
    mode = `${c.agents.codex.sandbox}, ${c.agents.codex.approval === 'never' ? 'never asks' : 'asks when it needs more'}`
    words = plainRulesOn(c, 'codex', { web })
  } else {
    args = geminiClassArgs(c, { model: pick.model, settings: geminiSettings(agySettings(), { keyed }) })
    mode = c.agents.gemini.mode
    words = plainRulesOn(c, 'gemini', { web })
  }
  const program = AGENTS[agent].program
  const promptFlag = promptFlagOf(agent)
  // No warning about the person's own allow rules: a class of Claude Code starts with --setting-sources "", so no
  // settings file of the person or the project loads in its session, and only the class's own rules count.
  const warnings = []
  if (pick.ask) warnings.push(pick.reason)
  if (resolved.note) warnings.push(`${resolved.note}: ${AGENTS[agent].name} with ${k.keyed ? 'that key' : 'its own sign-in'} cannot use ${resolved.note.includes(' and ') ? 'them' : 'it'}, so the ${c.name} runs on ${resolved.name}.`)
  // The note of a class that edits on an agent without rules per path says what it could change there.
  if (agent !== 'claude' && c.agents[agent].note && !readsOnly(c)) warnings.push(c.agents[agent].note)
  const st = statuses.get(agent)
  if (st && !st.installed) warnings.push(`${AGENTS[agent].name} is not on this computer, so the ${c.name} cannot start on it. Pick another agent.`)
  else if (st?.signedIn === false) warnings.push(`${AGENTS[agent].name} is not signed in. Sign in first, or save a key in Settings, Keys.`)
  else if (st && st.signedIn == null && agent === 'gemini') warnings.push(`The board cannot see whether Antigravity CLI is signed in with Google. If it is not, it asks you in the new tab.`)
  const yourSettings = agent === 'claude'
    ? `Not loaded: only the rules below count, and your hooks do not run in this session.${signIn ? ` Only your sign-in comes along: ${[...Object.keys(signIn).filter((k) => k !== 'env'), ...Object.keys(signIn.env || {})].join(', ')}.` : ''}`
    : agent === 'codex' ? 'Your Codex settings load as usual; the flags below win over them.' : 'Your Antigravity CLI settings load as usual; the rules below are added to your deny rules for this session only.'
  const work = worktree ? worktree.path : dir
  return {
    c, dir: work, project: dir, worktree, facts, target, values, round, head, sessionId, name, runFile, args, recordArgs: recordArgs || args, vars, env, program, promptFlag, agent, signIn, systemPrompt, firstPrompt: first, effort, pick, rules, web, warnings, team, mode, account: k.account, resolved,
    view: {
      class: { id: c.id, name: c.name, source: c.source, lesson: c.lesson?.id ? { id: c.lesson.id, title: lessonTitle(c.lesson.id) } : null },
      folder: shortPath(work), dir: work, branch: worktree ? worktree.branch : facts.branch, base: values.base || null, pr: values.pr || null,
      worktree: worktree ? { path: shortPath(worktree.path), branch: worktree.branch, from: worktree.base, project: shortPath(worktree.main) } : null,
      target: target ? { id: target.id, name: values.target_session, agent: target.agent || null, branch: target.branch || null, model: target.model || null } : null,
      agent, agentName: AGENTS[agent].name, agentReason: choice.reason,
      agents: AGENT_IDS.map((a) => ({ id: a, name: AGENTS[a].name, maker: AGENTS[a].maker, ...canRun(c, a), installed: statuses.get(a)?.installed ?? null, signedIn: statuses.get(a)?.signedIn ?? null, how: statuses.get(a)?.how || null })),
      models: await pickerOptions(agent, { account: k.account, how: agent === 'codex' ? await ownHow('codex') : null }), levels: resolved.levels || levelsOf(agent, pick.model),
      model: pick.model, modelChoice: chosen || resolved.tier || pick.model, modelName: resolved.name, tier: resolved.tier, modelReason: pick.reason, modelAsk: pick.ask, effort, mode, round, maxRounds: c.maxRounds || null,
      ...words, warnings, name, yourSettings,
      accounts: accountChoices(agent), account: k.account,
      key: keyed ? { name: k.key.name, providerName: PROVIDERS[providerOf(agent)].name, kind: k.key.kind, what: savedWords(agent, k.key.kind), last4: k.key.last4, env: k.key.env, place: keysPlace() } : null,
      command: `cd ${sh(work)} && ${programLine({ program, args, prompt: true, promptFlag, env })}`,
      firstPrompt: first, systemPrompt, team: { pending: pendingView(team) },
    },
  }
}
/** What a class does on the hub (hubOf in classes.mjs), with the paths it may change filled in from the values of its inputs. */
function hubFor(c, values = {}) {
  const h = hubOf(c)
  const defaults = Object.fromEntries((c.inputs || []).filter((i) => typeof i.default === 'string' && !i.default.includes('{')).map((i) => [i.name, i.default]))
  const writes = h.writes.map((p) => p.replace(/\{([a-z_]+)\}/g, (m, k) => (typeof values[k] === 'string' && values[k]) || defaults[k] || '')).filter((p) => p && !p.startsWith('/') && !/^\*+$/.test(p))
  return { ...h, writes }
}
/**
 * Summon on the hub: the class's task goes to the person's hub agents as a Linear ticket, assigned to them in
 * Todo, with the class's instructions and what it does on the hub in its text (src/linear.mjs). The hub's automatic
 * pickup starts their coder on it. The hub works in a repository on GitHub and starts from its default branch, so
 * the folder must belong to one, and a class that works on a change that is not merged yet (hubOf) is refused. The
 * person picks the Linear team on the card, since a hub sends each team's tickets to the repository it set up for
 * that team; the board remembers the team per repository. With `dry`, only says what the ticket would say. The
 * person may change its title and text on the card; the text is checked for secrets again before anything is sent.
 * After the ticket is made, the board follows it (hubSummonStatus) until a hub session takes it.
 */
export async function summonHub(body = {}, { create = createHubTicket, hand = handIssueToHub } = {}) {
  const hub = readHub()
  if (!hub) throw new Error('Connect your hub in Settings first.')
  // A ticket picked from Linear: the Coder hands that ticket itself to the hub (assigned to the person, in Todo), as
  // the hub's coder takes any ticket; another class makes a ticket of its own that names it.
  const picked = filled(body.ticket) ? await readIssue(String(body.ticket)) : null
  // The hub's coder works with the hub's own agent: the plan is the class on Claude Code, for its texts.
  // The hub works in its own clone, so a folder here only names the repository: never a new worktree.
  const plan = await summonPlan({ ...body, place: null, agent: 'claude', model: null })
  const h = hubFor(plan.c, plan.values)
  if (!h.offered) throw new Error(`Your hub does not run the ${plan.c.name} yet. ${h.why}`)
  const repo = await repoOf(plan.dir)
  if (picked && plan.c.id === 'coder') {
    if (body.dry) return { ...plan.view, where: 'hub', repo, defaultBranch: plan.facts.defaultBranch, handOff: picked, onHub: h, linear: linearView(), hub: { url: hub.url } }
    const issue = await hand(picked.id, { className: plan.c.name, note: plan.values.method })
    saveSummon(issue.identifier, { identifier: issue.identifier, url: issue.url || null, title: issue.title, class: plan.c.id, className: plan.c.name, repo, team: issue.team?.key || null, at: Date.now(), handed: true })
    return { where: 'hub', issue, class: plan.c.name, handed: true, hub: { url: hub.url } }
  }
  if (!repo) throw new Error('Your hub works in a repository on GitHub, and this folder belongs to none (its git remote origin is not on github.com). Pick the folder of a repository on GitHub.')
  const ticket = hubTicket({ className: plan.c.name, classId: plan.c.id, purpose: plan.c.purpose, task: plan.values.task, firstPrompt: plan.firstPrompt, systemPrompt: plan.systemPrompt, repo, pr: plan.values.pr || null, folder: plan.dir, hub: h, from: picked })
  const team = picked ? picked.team : teamFor(repo)
  if (body.dry) return { ...plan.view, where: 'hub', repo, defaultBranch: plan.facts.defaultBranch, ticket, onHub: h, linear: linearView(), team, from: picked, hub: { url: hub.url } }
  const title = filled(body.title) ? cleanText(body.title, 200, 'The title').replace(/\s+/g, ' ') : ticket.title
  const description = filled(body.description) ? cleanText(body.description, 60000, 'The ticket text') : ticket.description
  const keys = [...keysIn(`${title}\n${description}`).keys()]
  if (keys.length) throw new Error(`The ticket holds what looks like a secret (${keys.join(', ')}). Take it out first.`)
  const issue = await create({ title, description, team: filled(body.team) ? String(body.team) : picked?.team?.id || null, repo })
  if (issue?.identifier) saveSummon(issue.identifier, { identifier: issue.identifier, url: issue.url || null, title: issue.title || title, class: plan.c.id, className: plan.c.name, repo, team: issue.team?.key || null, at: Date.now() })
  return { where: 'hub', issue, class: plan.c.name, hub: { url: hub.url } }
}

// ---- after Summon on the hub: the board follows each ticket it made until a hub session takes it, as it does for
// Move to hub (findPickups in src/move.mjs), and says what it sees: no session yet, a coder that started and has not
// taken the ticket (its Claude account may be at a limit), or the session that works on it. Kept in
// ui-hub-summons.json in the tool's folder for 3 days.
const summonsFile = () => join(home(), 'ui-hub-summons.json')
/** The tickets Summon on the hub made: identifier -> { identifier, url, title, class, className, repo, team, at, pickedUp }. */
export function readSummons() { try { const j = JSON.parse(readFileSync(summonsFile(), 'utf8')); return j && typeof j === 'object' && !Array.isArray(j) ? j : {} } catch { return {} } }
function saveSummon(key, record) {
  const now = Date.now()
  const all = Object.fromEntries(Object.entries(readSummons()).filter(([, r]) => r && now - (r.at || 0) < PICKUP_DAYS * 864e5))
  all[key] = record
  mkdirSync(home(), { recursive: true })
  writeFileSync(summonsFile(), `${JSON.stringify(all)}\n`, { mode: 0o600 })
}
/**
 * Where a ticket that Summon on the hub made stands: { identifier, url, title, className, at, state, session, hub }.
 * state is 'waiting' (no coder session of the person started on the hub since the ticket was made), 'started' (one
 * started and has not taken the ticket yet), 'working' (a session took it: its fields or its conversation name the
 * ticket) or 'unknown' (the hub's list cannot be read). Reads the hub's list again when the board's copy is older
 * than 20 seconds.
 */
export async function hubSummonStatus(identifier, { now = Date.now(), transcript = null } = {}) {
  const rec = readSummons()[String(identifier || '')]
  if (!rec) throw new Error('The board did not make that ticket.')
  const h = readHub()
  const out = { identifier: rec.identifier, url: rec.url, title: rec.title, className: rec.className, repo: rec.repo, team: rec.team, at: rec.at, minutes: Math.max(0, Math.round((now - rec.at) / 60e3)), hub: h ? { url: h.url } : null }
  if (!h) return { ...out, state: 'unknown', error: 'Your hub is not connected any more.' }
  const list = await freshHubSessions(20e3)
  const v = hubView()
  if (!rec.pickedUp && list.length) {
    const found = await findPickups({ [rec.identifier]: rec }, list, { transcript: transcript || ((x) => fetchHubTranscript(h, x.hostSession)), now })
    if (found.length) {
      rec.pickedUp = { at: now, hubId: found[0].hubId, hubUrl: `${h.url}/sessions/${encodeURIComponent(found[0].hubId)}`, how: found[0].how }
      saveSummon(rec.identifier, rec)
    }
  }
  const hubLink = (x) => ({ id: x.id, agent: x.agent || null, role: x.role || null, state: x.state || null, createdAt: Number(x.createdAt) || null, url: `${h.url}/sessions/${encodeURIComponent(x.id)}` })
  // What the hub's tracker sync wrote on the ticket says whether the hub has it, which of the person's agents it waits
  // on (so the page can tell "not routed" from "routed, and no coder starts"), whether a coder parked it on a question
  // to the person, and its pull requests. A coder of a rig may not be in the person's own session list, so this is
  // also how the page learns that the work is done.
  let note = null
  try { note = await hubNoteOf(rec.identifier) } catch { /* Linear could not be read: the page says what it knows */ }
  if (rec.pickedUp) {
    const x = list.find((y) => y && y.id === rec.pickedUp.hubId)
    return { ...out, state: 'working', session: x ? hubLink(x) : { id: rec.pickedUp.hubId, url: rec.pickedUp.hubUrl }, routed: note }
  }
  if (!list.length && v.error) return { ...out, state: 'unknown', error: v.error, routed: note }
  const first = startedFor(rec, list, h.url)
  const x = first && list.find((y) => y.id === first.id)
  if (x) return { ...out, state: 'started', session: hubLink(x), routed: note }
  return { ...out, state: 'waiting', session: null, routed: note }
}

/** Starts a class: writes its system prompt file and its record, then opens the tab. With `dry`, only says what it would do. */
export async function summon(body = {}) {
  if (body.where === 'hub') return summonHub(body)
  const plan = await summonPlan(body)
  if (body.dry) return plan.view
  const { c, dir, facts, target, values, sessionId, name, runFile, args, recordArgs, vars, env, program, promptFlag, agent, signIn, systemPrompt, firstPrompt: first, effort, pick, round, head, mode } = plan
  await ready(agent, plan.account === OWN)
  if (plan.worktree) await makeWorktree(plan.worktree)
  writeRunFile(sessionId, systemPrompt)
  if (signIn) writeSettingsFile(sessionId, signIn)
  saveRecord(sessionId, {
    class: c.id, className: c.name, source: c.source, version: c.version, sessionName: name, folder: dir, repoKey: facts.repoKey,
    branch: facts.branch, targetBranch: values.target_branch || null, target: target ? { id: target.id, name: values.target_session, agent: target.agent || null, branch: target.branch || null, model: target.model || null } : null,
    pr: values.pr || null, round, maxRounds: c.maxRounds || null, head, agent, model: pick.model, effort, account: plan.account,
    mode: agent === 'claude' ? c.agents.claude.permissionMode : agent === 'gemini' ? c.agents.gemini.mode : mode,
    // The flags without the key's: Resume adds the key that is saved then.
    args: recordArgs,
    runFile, look: c.look ? { ...c.look, id: c.id } : null, lesson: c.lesson?.id || null, at: Date.now(),
  })
  try { cleanRunFiles(new Set([sessionId])) } catch {}
  known.at = 0
  const r = await launch({ cwd: dir, program, args, prompt: first, promptFlag, vars, env })
  // Summoned from a pull request on the /prs page: the decision log says so.
  if (body.fromPr && PR_KEY.test(String(body.fromPr)) && prBoard) {
    try { const p = prBoard.find(String(body.fromPr), lastBoard?.sessions || []); logPrLine(prBoard.logEntry(p, { action: 'summon', text: `${c.name}, as ${name}` })) } catch {}
  }
  markStarted({ ...plan.resolved, model: plan.resolved.base })
  return { ...r, sessionId, name, class: c.name, agent, agentName: AGENTS[agent].name, model: pick.model, account: plan.account === OWN ? null : plan.account }
}
/**
 * The accounts a session of an agent can run on, for the Account choice: each saved key of its provider (name,
 * kind, last 4 characters, default), then the agent's own sign-in. The choice shows when there is more than one.
 */
function accountChoices(agent) {
  const provider = providerOf(agent)
  const keys = listKeys().find((x) => x.provider === provider)?.keys || []
  return [...keys.map((x) => ({ value: x.name, label: `${x.name}: ${kindWords(x.kind)} ending in ${x.last4}${x.default ? ', default' : ''}`, default: x.default })),
    { value: OWN, label: `${AGENTS[agent].name}'s own sign-in`, default: !keys.length }]
}

// ---- Move to hub (src/move.mjs): a session's work goes on as a session of the person's coder on their hub, through a
// hand-off ticket in Linear. The conversation stays here. The page asks for the checks first (moveCheck), shows the
// exact ticket in its own confirm, and sends back what it showed (moveSessions). The board never commits or pushes.
/** The pull request of a session in its repository that is still open, by its address, or null. */
function openPr(s, repo) {
  const own = (p) => p?.url && String(p.url).toLowerCase().includes(`github.com/${String(repo).toLowerCase()}/pull/`) && !['MERGED', 'CLOSED'].includes(p.state)
  return [...(s.prs || [])].reverse().find(own)?.url || null
}
/** A class session's instructions and rules for its hand-off: the filled ones the board started it with, else the class's own. */
function classForMove(s, facts) {
  if (!s.cls?.id) return null
  let c = null
  try { c = loadClasses({ repo: facts.top }).classes.get(s.cls.id) || null } catch {}
  let systemPrompt = ''
  try { const f = runFileOf(s.recordId || s.id); if (existsSync(f)) systemPrompt = readFileSync(f, 'utf8') } catch {}
  if (!c) return { name: s.cls.name || s.cls.id, systemPrompt, hub: {} }
  const values = { folder: facts.repo, branch: facts.branch || 'no branch', default_branch: facts.defaultBranch, target_branch: facts.branch }
  if (!systemPrompt) systemPrompt = fillTemplate(c.systemPrompt, values)
  return { name: c.name, systemPrompt, hub: hubFor(c, values) }
}
/**
 * The checks of one session for Move to hub, and the ticket it would make: { id, name, ready, checks, notes, ask,
 * canType, moved, ticket, ... }. The summary is read again from its file, so a board that writes no summaries of its
 * own uses the newest one another board wrote. A ticket whose text holds what looks like a key is not given.
 */
async function moveCheck(s, { allowDefault = false } = {}) {
  const facts = s.cwd && !s.hub ? await gitFacts(s.cwd) : { missing: true }
  const moved = readMoves()[s.id] || null
  const r = readiness(s, facts, { hub: !!readHub(), linear: linearView(), moved, allowDefault })
  let ticket = null
  if (!moved && !s.hub && facts.repo && facts.branch) {
    const summary = readJson(join(home(), 'ui-summaries.json'))?.items?.[s.id] || s.summary || null
    const threads = (summary?.threads || []).map((t) => ({ ...t, key: threadKey(t) }))
    const asks = (s.state === 'working' ? [] : actionsOf({ ...s, summary })).filter((a) => !a.done).map((a) => a.text)
    ticket = moveTicket({ ...s, summary, threads }, facts, { pr: openPr(s, facts.repo), lastText: detail(s.id).lastText || s.lastText || '', cls: classForMove(s, facts), asks })
    const keys = [...keysIn(`${ticket.title}\n${ticket.description}`).keys()]
    if (keys.length) {
      r.checks.push({ key: 'secret', ok: false, text: `The hand-off holds what looks like a secret (${keys.join(', ')}), so the board will not send it to Linear. Take it out of the session's summary or last message first.` })
      r.ready = false
      ticket = null
    }
  }
  return {
    id: s.id, name: s.name || s.project || null, title: s.title || null, agent: s.agent || null, state: s.state, folder: s.cwd ? shortPath(s.cwd) : null,
    repo: facts.repo || null, branch: facts.branch || null, defaultBranch: facts.defaultBranch || null, head: facts.head ? String(facts.head).slice(0, 12) : null,
    ...r, canType: !s.hub && s.state !== 'ended' && !!(s.terminal && s.foreground), moved: moveView(moved), ticket,
  }
}
/** The sessions Move to hub offers: those that run on this computer and wait for nothing of the hub. */
const movable = (s) => !s.hub && s.state !== 'ended' && !!s.pid
/**
 * The checks for Move to hub: for the sessions named (`ids`), or for every session that runs on this computer.
 * `allowDefault` names the sessions whose person ticked a move from the default branch. Checks four at a time.
 */
export async function moveChecks(b = {}) {
  const sessions = (await board()).sessions
  const ids = Array.isArray(b.ids) ? b.ids.map(String).slice(0, 50) : null
  const list = ids ? ids.map((id) => sessions.find((s) => s.id === id)).filter(Boolean) : sessions.filter(movable)
  const allow = new Set(Array.isArray(b.allowDefault) ? b.allowDefault.map(String) : [])
  const out = []
  for (let i = 0; i < list.length; i += 4) out.push(...await Promise.all(list.slice(i, i + 4).map((s) => moveCheck(s, { allowDefault: allow.has(s.id) }))))
  const h = readHub()
  return { hub: h ? { connected: true, url: h.url } : { connected: false }, linear: linearView(), sessions: out }
}
const moving = new Set()
/**
 * Moves sessions to the hub: for each item { id, title, description, allowDefault }, the title and text the page
 * showed the person, checks the session again, and makes its ticket in Linear (createHubTicket), one after the
 * other. A session moved already, one that is no longer ready and a text with what looks like a key are refused.
 * Each move is kept in ui-moves.json. Gives { moved: [{ id, name, issue }], refused: [{ id, name, why }] }.
 */
export async function moveSessions(b = {}, { create = createHubTicket } = {}) {
  const items = Array.isArray(b.items) ? b.items.slice(0, 20) : []
  if (!items.length) throw new Error('Pick a session to move first.')
  if (!readHub()) throw new Error('Connect your hub in Settings first.')
  const sessions = (await board()).sessions
  const moved = [], refused = []
  for (const item of items) {
    const id = String(item?.id ?? '')
    const s = sessions.find((x) => x.id === id && !x.hub)
    const name = s?.name || s?.project || id
    const no = (why) => refused.push({ id, name, why })
    if (!s) { no('That session is not on the board any more.'); continue }
    const was = readMoves()[id]
    if (was) { no(`It was moved already, as ${was.identifier || 'a ticket'}.`); continue }
    if (moving.has(id)) { no('It is being moved now.'); continue }
    moving.add(id)
    try {
      const facts = await gitFacts(s.cwd)
      const r = readiness(s, facts, { hub: true, linear: linearView(), moved: null, allowDefault: item.allowDefault === true })
      if (!r.ready) { no(r.checks.filter((c) => !c.ok).map((c) => c.text).join(' ')); continue }
      const ticket = checkTicket(id, item)
      const keys = [...keysIn(`${ticket.title}\n${ticket.description}`).keys()]
      if (keys.length) { no(`The ticket holds what looks like a secret (${keys.join(', ')}), so it was not sent.`); continue }
      const issue = await create(ticket)
      saveMove(id, { identifier: issue.identifier, url: issue.url, title: issue.title || ticket.title, team: issue.team?.key || issue.team?.name || null, repo: facts.repo, branch: facts.branch, defaultBranch: facts.defaultBranch, head: facts.head, at: Date.now(), name: s.name || s.project || null })
      moved.push({ id, name, issue })
    } catch (e) { no(e.message) } finally { moving.delete(id) }
  }
  return { moved, refused }
}
// After a move the board looks for the hub session that took its ticket, in the background, at most every 30
// seconds while the page is open (findPickups in src/move.mjs). It only marks the move; it closes nothing.
let pickups = { at: 0, busy: false }
/** One look for the hub sessions that took moved tickets, and the tickets of Summon on the hub. Gives how many it found. */
export async function pickupPass() {
  const h = readHub()
  if (!h) return 0
  const moves = readMoves()
  const summons = Object.fromEntries(Object.entries(readSummons()).filter(([, r]) => r && !r.pickedUp))
  if (!Object.values(moves).some((m) => m && !m.pickedUp) && !Object.keys(summons).length) return 0
  const transcript = (x) => fetchHubTranscript(h, x.hostSession)
  const list = hubSessionsRead()
  const found = await findPickups(moves, list, { transcript })
  for (const f of found) {
    const m = readMoves()[f.id]
    if (m && !m.pickedUp) saveMove(f.id, { ...m, pickedUp: { at: Date.now(), hubId: f.hubId, hubUrl: `${h.url}/sessions/${encodeURIComponent(f.hubId)}`, how: f.how } })
  }
  // A hub session that took a moved ticket does not take a summoned one too.
  const busy = new Set(found.map((f) => f.hubId))
  const more = Object.keys(summons).length ? await findPickups(summons, list.filter((x) => !busy.has(x?.id)), { transcript }) : []
  for (const f of more) {
    const r = readSummons()[f.id]
    if (r && !r.pickedUp) saveSummon(f.id, { ...r, pickedUp: { at: Date.now(), hubId: f.hubId, hubUrl: `${h.url}/sessions/${encodeURIComponent(f.hubId)}`, how: f.how } })
  }
  return found.length + more.length
}
function watchPickups() {
  if (pickups.busy || Date.now() - pickups.at < 30e3) return
  pickups.busy = true
  pickupPass().catch(() => {}).finally(() => { pickups = { at: Date.now(), busy: false } })
}

// ---- Ask: the person's own Claude Code answers from a summary of the board. A few cents per question.
async function ask(question) {
  const b = await board()
  const brief = b.sessions.map((s) => ({ name: s.name || s.project, agent: s.agent, state: s.state, minutes: s.since ? Math.round((Date.now() - s.since) / 60e3) : null, title: s.title, project: s.project, branch: s.branch, ticket: s.ticket, task: s.task, asked: s.lastPrompt, needsFromPerson: (s.actions || []).filter((a) => !a.done).map((a) => a.text), lastMessage: s.lastText, files: (s.files || []).slice(0, 12).map((f) => f.file.replace(HOME(), '~')), prs: (s.prs || []).map((p) => p.url), costTodayUSD: s.costToday && Math.round(s.costToday * 100) / 100 }))
  const prompt = `You answer questions about the AI coding agent sessions on this person's computer. Answer in plain, short sentences, in Markdown: a short list when you name several sessions, the most urgent first. Name each session exactly as its "name" field, so the board can link it. Give a pull request as its address. Say when the data does not tell. States: working, background (waits for its own background work, not for the person), asks (waits for an answer to a question), yourturn (finished a turn, waits), parked (idle more than ${YOUR_TURN_HOURS} hours), ended (ran today, process gone).\n\nSESSIONS (JSON):\n${JSON.stringify(brief)}\n\nQUESTION: ${String(question).slice(0, 1000)}`
  const { stdout } = await run('claude', ['-p', '--model', 'claude-haiku-5-5', '--output-format', 'json', '--tools', '', '--strict-mcp-config', '--setting-sources', 'local', '--no-session-persistence', prompt], { cwd: '/tmp', timeout: 120000, maxBuffer: 4e6 })
  const r = JSON.parse(stdout)
  // The sessions the answer names, by their name, so the page links each one to its details.
  const answer = String(r.result || '')
  const named = b.sessions.filter((s) => { const n = s.name || s.project; return n && new RegExp(`(^|[^\\w-])${String(n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\w-])`).test(answer) })
  return { answer, cost: r.total_cost_usd, sessions: named.slice(0, 12).map((s) => ({ id: s.id, name: s.name || s.project, state: s.state })) }
}

// ---- The Library: lessons on working with AI coding agents, things to practice on the sessions that run
// now, field notes from the sessions' own work, and the person's private shelf.
//   - The lessons (src/library/curriculum.json) are our own short text. They follow the topics and order of
//     Mihail Eric's Stanford course CS146S, The Modern Software Developer, and link to public pages only.
//   - Each lesson has an in-depth tutorial in seven parts, with more questions (src/library/lessons/<id>.md and
//     <id>.questions.json, read by src/library-tutorials.mjs). The lessons take the tutorials' minutes and more
//     questions here; the page asks for a tutorial's text when it opens that lesson (GET /api/library/lessons/<id>).
//   - Each lesson names the length of its video ("video": { "seconds" }). The browser plays it from
//     code.widal.com/library/videos/<id>.mp4 when the person presses play; this server never fetches it, and the
//     pages' Content-Security-Policy (PAGE_CSP) allows media from that site only.
//   - The practice cards name a lesson, the sessions that run now that can practice it, and one thing to try
//     in them: from the summaries (the field "practice") and from rules over what the board knows
//     (practiceSignals), one card for each lesson (practiceOf).
//   - The field notes are the lessons that the summaries draw from what each session did (the field "lesson").
//   - The shelf is the person's own notes: markdown files in <tool folder>/library/shelf, listed in its
//     index.json, and their notes on talks in <tool folder>/library/talks, listed the same way. They may
//     hold private material, so the board reads them only to show them on this page. Nothing from the
//     shelf or the talks goes to a model, to the Ask bar, to a team board or anywhere else.
let curriculum = null, tutorials = null
/** The tutorials of the lessons, by lesson id, read once (src/library-tutorials.mjs). */
const libraryTutorials = () => (tutorials ??= readTutorials(join(ROOT, 'src', 'library', 'lessons')))
/** The lessons that ship with the tool, with their tutorials' minutes, parts and more questions, read once. */
export function libraryCurriculum() {
  return (curriculum ??= withTutorials(JSON.parse(readFileSync(join(ROOT, 'src', 'library', 'curriculum.json'), 'utf8')), libraryTutorials()))
}
/**
 * The tutorial of one lesson as the page shows it: its parts, each with its HTML (made from the file's Markdown,
 * with every text escaped). A lesson of a track that needs the free account gives its tutorial only with the
 * account, as its questions are graded only then.
 */
export function libraryLesson(id) {
  const lesson = typeof id === 'string' && id.length <= 64 ? lessonsIn(libraryCurriculum()).find((l) => l.id === id) : null
  if (!lesson) throw said('That is not a lesson of the Library.', 404)
  if (!canOpen(lesson)) throw said('This lesson needs a free account on code.widal.com. Connect it in the Library first.', 403)
  const t = tutorialView(libraryTutorials(), id)
  if (!t) throw said('This lesson has no tutorial yet.', 404)
  return t
}
const SECRET = /\b(sk-[\w-]{8,}|ghp_\w{8,}|gho_\w{8,}|github_pat_\w{8,}|AKIA[0-9A-Z]{8,}|kbm_\w{8,}|xox[abprs]-[\w-]{8,})/
/** A lesson as the field notes keep it: one plain line, never one that holds what looks like a key. */
export function cleanLesson(text) {
  const t = short(typeof text === 'string' ? text : '', 300)
  return SECRET.test(t) ? '' : t
}

// ---- Practice on your work: a lesson to try on a session that runs now, with one concrete thing to do in it.
// Two sources, merged into one list:
//   - the summary: Claude Haiku picks a lesson for the session and one thing to try (its field "practice");
//   - signals: rules over what the board already knows, with no extra model call: failing CI, a full context
//     window, a cache about to run out on a session that waits, many open asks, two sessions on one folder,
//     one file or one branch (overlapsOf), a high cost today, and a session that seems stuck (stuckOf). The
//     numbers are the board's own (SIGNAL), so a card and the board's signals agree.
// One card for each lesson, with every session it applies to. A session that has ended, or has been idle for
// hours, drops out. The page keeps which ones the person marked done.
/** At most this many practice items. */
export const PRACTICE_MAX = 12
/** A summary's practice item counts for this many hours after the summary gave it. */
export const PRACTICE_HOURS = 12
const PRACTICE_PER_SESSION = 3
/** The lessons by id and title, in order: what the summary picks from. */
export function lessonIndex() {
  return (libraryCurriculum().tracks || []).flatMap((t) => (t.lessons || []).map((l) => ({ id: l.id, title: l.title })))
}
const lessonById = (id) => lessonIndex().find((l) => l.id === id) || null
const SECRET_WORDS = /\b(password|passwd|passphrase|secret|token|api[ _-]?key)\b\s*(is\s*)?[:=]\s*\S{4,}|-----BEGIN [A-Z ]*PRIVATE KEY/i
/** A summary's "practice" as it is kept: a lesson id of the curriculum and one plain line to try; null for anything else, or for a line that looks like it holds a secret. */
export function cleanPractice(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p)) return null
  const lesson = typeof p.lesson === 'string' ? p.lesson.trim() : ''
  if (!lessonById(lesson)) return null
  const text = short(typeof p.try === 'string' ? p.try : '', 300)
  if (!text || SECRET.test(text) || SECRET_WORDS.test(text)) return null
  return { lesson, try: text }
}
const FAILED = new Set(['failure', 'timed_out', 'startup_failure'])
/** The newest run of each workflow and branch, when it failed. */
function failingRuns(runs) {
  const seen = new Set(), out = []
  for (const r of runs || []) {
    const k = `${r.workflowName}|${r.headBranch}`
    if (seen.has(k)) continue
    seen.add(k)
    if (r.status === 'completed' && FAILED.has(r.conclusion)) out.push(r)
  }
  return out
}
const dollars = (n) => `$${n < 10 ? n.toFixed(2) : Math.round(n)}`
const nameOf = (s) => s.name || s.project || 'This session'
/** Names in one line: "a and b", "a, b and c", or "3 sessions" when some share a name. */
export function namesOf(list) {
  const names = list.filter(Boolean).map(nameOf)
  if (new Set(names).size < names.length) return `${names.length} sessions`
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0] || 'A session'
}
/** What a session that seems stuck did, as the start of a sentence. */
function stuckWords(who, k) {
  if (k.kind === 'repeat') return `${who} ran the same command ${k.n} times in ${k.minutes} min${k.what ? ` (${short(k.what, 60)})` : ''}${k.failed ? `, and it failed ${k.failed >= k.n ? 'each time' : `${k.failed} times`}` : ''}`
  return `${who} has run ${k.n} commands in ${k.minutes} min without changing a file`
}
const WAITS = new Set(['asks', 'yourturn'])
const runAt = (r) => Date.parse(r?.updatedAt || r?.createdAt || '') || null
/** Whether a session counts for practice now: it runs on this computer and has not been idle for hours. */
const practiceLive = (sessions) => (sessions || []).filter((s) => s?.id && !s.hub && s.state !== 'ended' && s.state !== 'parked')
/**
 * The practice items that rules find in the board's sessions and its CI, with no model call. Each names the
 * session, the lesson id, one sentence to try, when it began, and a score: the more useful now, the higher.
 * For a card about several sessions, an item also carries the parts that practiceOf joins: `brief` (the
 * session and its number, such as "big (180k tokens)") with `many` (the rest of the sentence for all of
 * them), or, for sessions that work side by side, `fact` and `advice`.
 */
export function practiceSignals(sessions = [], ci = [], now = Date.now()) {
  const live = practiceLive(sessions)
  const out = []
  const add = (s, lesson, text, at, score, signal, parts = {}) => out.push({ s, lesson, try: text, at: at || now, score, signal, ...parts })
  const byRepo = new Map((ci || []).map((r) => [r.repo, r]))
  const ciSeen = new Set()
  const total = live.reduce((a, s) => a + (s.costToday || 0), 0)
  for (const s of live) {
    const who = nameOf(s)
    // CI fails on its pull request or on its branch: make the agent prove its work.
    const pr = (s.prs || []).find((p) => p.checks?.fail > 0 && p.state !== 'MERGED' && p.state !== 'CLOSED')
    const run = s.branch ? failingRuns(byRepo.get(s.repo)?.runs).find((r) => r.headBranch === s.branch) : null
    if (pr || run) {
      if (s.repo) ciSeen.add(s.repo)
      const check = pr ? (pr.checks.failing?.[0] ? `the check "${short(pr.checks.failing[0], 60)}"` : 'its checks') : `the run "${short(run.workflowName, 60)}"`
      add(s, 'prove-it-works', `${pr ? `Pull request ${pr.number} of ${who}` : `The branch of ${who}`} fails ${check} on CI. Ask it to run that check on this Mac, fix it, and show you the passing output before it pushes again.`, run ? runAt(run) : s.lastAt, 85, 'ci',
        { brief: `${who} (${pr ? `pull request ${pr.number}` : `branch ${short(s.branch, 40)}`})`, many: MANY.ci })
    }
    // Its context window fills up.
    if (s.ctx >= SIGNAL.contextTokens) add(s, 'context-window', `${who} carries about ${Math.round(s.ctx / 1000)}k tokens of context, and every turn reads them all again. At the next break, run /compact with a note on what to keep, or ask it to write what it knows to a file and start a new session from that note.`, s.lastAt, 70, 'context',
      { brief: `${who} (${Math.round(s.ctx / 1000)}k tokens)`, many: MANY.context })
    // It waits for the person, and its cache runs out soon.
    const left = s.cacheUntil ? (s.cacheUntil - now) / 60e3 : 0
    if (WAITS.has(s.state) && left > 0 && left <= SIGNAL.cacheMinutes) add(s, 'cache-and-cost', `${who} waits for you and its cache ends in ${Math.max(1, Math.round(left))} min. Answer it now, or close it if its job is done, so the next turn does not pay to read everything again.`, s.since, 95, 'cache',
      { brief: `${who} (${Math.max(1, Math.round(left))} min)`, many: MANY.cache })
    // It asks the person for many things.
    const asks = (s.actions || []).filter((a) => !a.done).length
    if (asks >= SIGNAL.asks) add(s, 'answer-asks', `${who} asks you ${asks} things. Answer them in one message, one line each with a short reason, so it can go on without asking again.`, s.since, 80, 'asks',
      { brief: `${who} (${asks} things)`, many: MANY.asks })
    // It cost a lot today: over the line, or most of the day's cost of three or more sessions.
    const cost = s.costToday || 0
    if (cost >= SIGNAL.costToday || (live.length >= 3 && cost >= SIGNAL.costToday / 2 && cost > total / 2)) add(s, 'cost-per-outcome', `${who} used about ${dollars(cost)} ${s.billing === 'subscription' ? 'of API value ' : ''}today. Write down what it delivered so far, such as a merged change or a fixed bug, and stop or split it if that result is not close.`, s.lastAt, 55, 'cost',
      { brief: `${who} (${dollars(cost)})`, many: MANY.cost })
    // It seems stuck (the board's own signal, stuckOf): the same command again and again, or a long run of
    // commands without a change to a file.
    const k = s.stuck
    if (k?.n) {
      const did = stuckWords(who, k)
      const jobs = (s.summary?.threads || []).filter((t) => t.status !== 'done' && t.status !== 'dropped').length
      const brief = `${who} (${k.kind === 'repeat' ? `the same command ${k.n} times in ${k.minutes} min` : `${k.n} commands in ${k.minutes} min`})`
      if (jobs >= 3) add(s, 'one-session-one-job', `${did}, and it holds ${jobs} jobs. Split one job off into a new session with Split off in its Requests tab, so each session keeps one job.`, k.since, 75, 'stuck', { brief, many: MANY.jobs })
      else add(s, 'reppit', `${did}. If it is stuck, ask it to stop and write a short plan: what it tried, what it found, and the next step you can check.`, k.since, 75, 'stuck', { brief, many: MANY.stuck })
    }
  }
  // CI fails on a repository where no session's branch or pull request is the one that fails: one item, for
  // the session there that moved last.
  for (const r of ci || []) {
    if (!r?.repo || ciSeen.has(r.repo)) continue
    const run = failingRuns(r.runs)[0]
    const s = live.filter((x) => x.repo === r.repo).sort((a, b) => (b.lastAt || 0) - (a.lastAt || 0))[0]
    if (run && s) add(s, 'prove-it-works', `CI fails on ${r.repo}: the run "${short(run.workflowName, 60)}" on ${short(run.headBranch, 40)}. Ask ${nameOf(s)} to run the same check on this Mac and show you the output before it calls a change done.`, runAt(run), 45, 'ci',
      { brief: `${nameOf(s)} (${short(r.repo, 60)})`, many: MANY.ci })
  }
  // Two sessions in one folder, or two that changed the same file or work on the same branch of one repository
  // lately (the board's own signal, overlapsOf). The names come in the board's order, so each session of a
  // folder or a pair gets the same sentence, and a card about all of them says it once.
  const overlaps = overlapsOf(live, now)
  const byId = new Map(live.map((s) => [s.id, s]))
  const inOrder = (ids) => live.filter((x) => ids.has(x.id))
  for (const s of live) {
    const list = overlaps.get(s.id) || []
    if (!list.length) continue
    const folder = list.filter((o) => o.sameFolder)
    const at = Math.max(s.lastAt || 0, ...list.map((o) => byId.get(o.id)?.lastAt || 0)) || null
    const say = (fact, advice, score) => add(s, 'parallel-sessions', `${fact} ${advice}`, at, score, 'parallel', { fact, advice })
    if (folder.length) {
      say(`${namesOf(inOrder(new Set([s.id, ...folder.map((o) => o.id)])))} work in the same folder, ${s.project || basename(s.cwd)}.`, 'Give each its own git worktree and branch, so they never change the same files at once.', 65)
      continue
    }
    const o = list[0], pair = namesOf(inOrder(new Set([s.id, o.id])))
    if (o.filesCount) say(`${pair} both changed ${short(o.files[0], 80)}${o.filesCount > 1 ? ` and ${o.filesCount - 1} more ${o.filesCount === 2 ? 'file' : 'files'}` : ''}.`, 'Let one finish and merge first, and have the other take that in before it goes on.', 60)
    else say(`${pair} work on the same branch, ${short(o.branch, 60)}, in two copies of the repository.`, 'Give each its own branch, so one never undoes what the other did.', 55)
  }
  return out
}
// The rest of a card's sentence after the sessions, for a card about several sessions with the same signal.
const MANY = Object.freeze({
  ci: 'fail checks on CI. Ask each to run its failing check on this Mac, fix it, and show you the passing output before it pushes again.',
  context: 'carry a lot of context, and every turn reads all of it again. At the next break, run /compact in each with a note on what to keep, or have one write what it knows to a file and start a new session from that note.',
  cache: 'wait for you, and their caches end soon. Answer the one that ends first now, or close the ones whose job is done, so the next turn does not pay to read everything again.',
  asks: 'ask you several things each. Answer each session in one message, one line per thing with a short reason, so it can go on without asking again.',
  cost: 'used a lot today. Write down what each delivered so far, such as a merged change or a fixed bug, and stop or split the ones whose result is not close.',
  stuck: 'may be stuck: they run commands without getting further. Ask each to stop and write a short plan: what it tried, what it found, and the next step you can check.',
  jobs: 'may be stuck, and each holds several jobs. Split one job off each into a new session with Split off in its Requests tab, so each session keeps one job.',
})
/** A list of parts in one line: "a and b", "a, b and c", or "a, b, c, d and 2 more" after four. */
const listOf = (parts) => (parts.length > 4 ? `${parts.slice(0, 4).join(', ')} and ${parts.length - 4} more` : parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0] || '')
/**
 * The sentence of a card, from its items, the most useful first. One item: its own sentence. Several items
 * with the lead's signal: one sentence that names them all. Other items keep their own sentence on the card's
 * list of sessions.
 */
function cardText(items) {
  const lead = items[0]
  const same = items.filter((x) => x.source === 'signal' && x.signal === lead.signal)
  if (lead.source !== 'signal' || same.length < 2) return lead.try
  if (lead.fact) {
    const facts = [...new Set(same.map((x) => x.fact))]
    return [...facts.slice(0, 3), ...new Set(same.map((x) => x.advice))].join(' ')
  }
  if (lead.many && same.every((x) => x.brief && x.many === lead.many)) return `${listOf(same.map((x) => x.brief))} ${lead.many}`
  return lead.try
}
/**
 * The practice cards the Library shows: one for each lesson that the summaries or the signals give for the
 * sessions that run and were not idle for hours. A card names every session it applies to, the most useful
 * first; that one leads the card, and the card's sentence names all sessions with the same signal. The most
 * useful card first and then the newest, at most 3 cards led by one session, and PRACTICE_MAX in all. When a
 * summary and a signal name the same session and lesson, the more useful one stays, and the summary's when
 * they are as useful.
 *
 * Each card: { id, lesson, try, source, signal, at, session: the lead { id, name, project, tab }, sessions:
 * every session, the lead first, each with its own `try`, source, signal, at and `key` }. A card's id is its
 * lead's key, and a key is the id one session and lesson had when each card named one session, so the done
 * marks that a browser keeps still match.
 */
export function practiceOf(sessions = [], ci = [], now = Date.now()) {
  const live = practiceLive(sessions)
  const found = []
  for (const s of live) {
    const p = cleanPractice(s.summary?.practice)
    const at = s.summary?.practiceAt || null
    if (!p || !at || now - at > PRACTICE_HOURS * 3600e3) continue
    // A session that waits for its person is the one to practice on now.
    found.push({ s, lesson: p.lesson, try: p.try, at, score: 65 + (WAITS.has(s.state) ? 10 : 0), source: 'summary' })
  }
  for (const x of practiceSignals(live, ci, now)) found.push({ ...x, source: 'signal' })
  const best = new Map()
  for (const x of found) {
    const k = `${x.s.id}|${x.lesson}`
    if (!best.has(k) || x.score > best.get(k).score) best.set(k, x)
  }
  const order = (a, b) => b.score - a.score || (b.at || 0) - (a.at || 0)
  const byLesson = new Map()
  for (const x of [...best.values()].sort(order)) byLesson.set(x.lesson, [...(byLesson.get(x.lesson) || []), x])
  const led = new Map()
  const out = []
  for (const items of [...byLesson.values()].sort((a, b) => order(a[0], b[0]))) {
    if (out.length >= PRACTICE_MAX) break
    // A session that leads 3 cards already hands this one to the next session on it, if there is one.
    const i = items.findIndex((x) => (led.get(x.s.id) || 0) < PRACTICE_PER_SESSION)
    if (i < 0) continue
    const list = [items[i], ...items.filter((_, j) => j !== i)]
    const lead = list[0]
    led.set(lead.s.id, (led.get(lead.s.id) || 0) + 1)
    const l = lessonById(lead.lesson)
    const who = (x) => ({ id: x.s.id, name: x.s.name || null, project: x.s.project || null, tab: !!x.s.terminal })
    out.push({
      id: itemKey(`${lead.s.id}|${lead.lesson}`), session: who(lead), lesson: { id: l.id, title: l.title }, try: cardText(list),
      source: lead.source, signal: lead.signal || null, at: lead.at || null,
      sessions: list.map((x) => ({ ...who(x), key: itemKey(`${x.s.id}|${x.lesson}`), try: x.try, source: x.source, signal: x.signal || null, at: x.at || null })),
    })
  }
  return out
}
/** The practice items now, from the newest board, which is asked for again when it is older than a few seconds. */
export async function practiceNow() {
  const b = lastBoard && Date.now() - lastBoard.at < 10e3 ? lastBoard : await board()
  return practiceOf(b.sessions, b.ci)
}

/** The field notes: the newest lesson of each session that has one, newest first, at most 50. */
export function notesOf(items = {}) {
  return Object.entries(items || {}).filter(([, c]) => typeof c?.lesson === 'string' && c.lesson.trim())
    .map(([id, c]) => ({ id, lesson: c.lesson, name: c.name || null, project: c.project || null, title: c.title || null, at: c.lessonAt || c.at || null }))
    .sort((a, b) => (b.at || 0) - (a.at || 0)).slice(0, 50)
}
/** The folder of the person's private shelf. */
export const shelfDir = () => join(home(), 'library', 'shelf')
/** The folder of the person's private notes on talks, a second part of the shelf with the same rules. */
export const talksDir = () => join(home(), 'library', 'talks')
// An id has letters, digits, - and _ only (a talk's id keeps the case of its source), never a dot or a slash.
const SHELF_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,120}$/
const SHELF_FILE = /^[A-Za-z0-9][A-Za-z0-9_-]*(\.[A-Za-z0-9_-]+)*\.md$/
/** The items that index.json lists with a plain id and a plain file name in the folder itself; no other. */
function shelfItems(index) {
  return (Array.isArray(index?.items) ? index.items : []).filter((i) => i && SHELF_ID.test(String(i.id)) && SHELF_FILE.test(String(i.file)) && String(i.file).length <= 160)
}
const shelfText = (v, n) => short(typeof v === 'string' ? v : '', n)
const shelfEntry = (i) => ({ id: i.id, title: shelfText(i.title, 200) || i.id, kind: shelfText(i.kind, 40), date: shelfText(i.date, 40), source: shelfText(i.source, 400), private: true })
/** The list of one private folder from its index.json, always marked private. */
function privateList(dir) {
  const index = readJson(join(dir, 'index.json'))
  if (!index) return { private: true, found: false, dir: shortPath(dir), items: [] }
  return {
    private: true, found: true, dir: shortPath(dir), updated: shelfText(index.updated, 40) || null,
    items: shelfItems(index).map((i) => ({ ...shelfEntry(i), summary: shelfText(i.summary, 1500) })),
  }
}
/** One item of a private folder with its text, or null for an id that its index.json does not list or a file outside the folder. */
function privateItem(dir, id) {
  id = String(id ?? '')
  if (!SHELF_ID.test(id)) return null
  const item = shelfItems(readJson(join(dir, 'index.json'))).find((i) => i.id === id)
  if (!item) return null
  try {
    const file = realpathSync(join(dir, item.file))
    if (!file.startsWith(realpathSync(dir) + sep) || statSync(file).size > 2e6) return null
    return { ...shelfEntry(item), id, text: readFileSync(file, 'utf8') }
  } catch { return null }
}
/** What the page shows of the shelf: the notes, and the talks under their own heading. */
export function shelfView() {
  return { ...privateList(shelfDir()), talks: privateList(talksDir()) }
}
/** One note of the shelf with its text, or null. */
export const shelfItem = (id) => privateItem(shelfDir(), id)
/** One talk of the shelf with its text, or null. */
export const talkItem = (id) => privateItem(talksDir(), id)
/**
 * The Library as the page reads it. The reading list ships with the tool (src/library/resources.json). The
 * lessons come without the rubrics of their questions and without their key points (publicCurriculum), and
 * with the last result of each question the person answered (answers).
 */
export async function library() {
  return { curriculum: publicCurriculum(libraryCurriculum()), practice: await practiceNow(), fieldNotes: notesOf(summaryCache().items), shelf: shelfView(), reading: readingList(), answers: answersView() }
}

// ---- Learning by answering (src/library-learn.mjs): the questions of each lesson, Explain it back and Ask the
// Library, graded and answered by the person's own Claude Code with Claude Haiku, one call at a time and at most
// LIBRARY_AI_PER_HOUR an hour, with the cost counted. Nothing of the person's shelf or notes goes to the model.
let tutor = null
const libraryTutor = () => (tutor ??= new LibraryTutor())
/** For a test: the tutor that the server uses (with a stand in for Claude Code), or null for a new one. */
export function useLibraryTutor(t) {
  tutor = t
}
/**
 * The last result of each question the person answered, with the key points of that question (its rubric, or
 * the lesson's key points for Explain it back): once a question is answered, the page may show what a full
 * answer covers. Questions not answered yet show nothing of their rubric.
 */
export function answersView() {
  const v = libraryTutor().view()
  const lessons = lessonsIn(libraryCurriculum())
  const results = {}
  for (const [id, qs] of Object.entries(v.results || {})) {
    const l = lessons.find((x) => x.id === id)
    if (!l || !qs || typeof qs !== 'object') continue
    for (const [qid, r] of Object.entries(qs)) {
      const points = qid === EXPLAIN ? l.keyPoints : questionOf(l, qid)?.rubric
      if (points && r && typeof r === 'object') (results[id] ??= {})[qid] = { ...r, points }
    }
  }
  return { ...v, results }
}
/** Whether the person may open a lesson: the Basics track is open to everyone, the rest with the free account. */
const canOpen = (lesson) => lesson.trackId === 'basics' || account()?.connected === true
/**
 * Grades an answer to one question, or an Explain it back, and keeps its result. When the answer passes the
 * last question of the lesson, the lesson counts as learned: it is added to the progress, which goes to the
 * account as Mark as learned does.
 */
export async function answerFromPage(body) {
  const input = answerInput(body, libraryCurriculum(), canOpen)
  const r = await libraryTutor().grade(input)
  if (r.passed && !r.was) librarySync().learned({ learned: [input.lesson.id] })
  return r
}
/** Ask the Library: an answer from the lessons the person may open and the titles of the reading list. */
export async function askLibrary(body) {
  const question = askInput(body)
  const lessons = lessonsIn(libraryCurriculum()).filter(canOpen)
  const reading = (readingList().resources || []).filter((r) => r?.id && r.title && /^https:\/\//.test(String(r.url || '')))
  return { ...(await libraryTutor().ask(question, lessons, reading)), lessons: lessons.length, all: lessonsIn(libraryCurriculum()).length }
}

// ---- Did I do it? A practice card checked against what its session did since the card came. Rules over the
// session's steps and the board's own signals tell for most cards, with no model call; only a card that no
// rule fits goes to Claude Haiku, under the Library's limit.
/** A command that checks work: a test run, a linter, a type check or a build. */
export const CHECK_COMMAND = /(^|[\s;&|(])((npm|pnpm|yarn|bun)\s+(run\s+)?(test|check|lint|typecheck|type-check|build|verify)\b|npx\s+(tsc|eslint|vitest|jest|playwright|mocha)\b|node\s+--test\b|(pytest|jest|vitest|mocha|tsc|eslint|ruff|mypy|rspec|phpunit|tox)\b|go\s+(test|vet)\b|cargo\s+(test|check|clippy)\b|make\s+(test|check|lint)\b|\.?\/?(gradlew|gradle|mvn)\s+\S*test|dotnet\s+test\b|swift\s+test\b|gh\s+pr\s+checks\b)/
const minsAgo = (at, now) => { const m = Math.max(0, Math.round((now - at) / 60e3)); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago` }
const commandOf = (x) => short(x.detail || x.what, 60)
/**
 * Whether the person did what a practice card asks, from rules: { done: true or false, say, rule }, or null
 * when no rule fits the card. `card` is { lesson, signal, at }; `session` the session on the board now, `log`
 * its log as readLog keeps it, `sessions` every session on the board. Only steps since the card came count.
 *   - check: the lesson on proving work, or failing CI: a check command (CHECK_COMMAND) after the newest edit;
 *   - compact: the lesson on the context window, or a full context: a compaction, or a context under the line;
 *   - answered: a cache about to end, or many asks: the session no longer waits, or has no open asks;
 *   - apart: sessions that share a folder, a branch or files: a git worktree made, or no overlap now;
 *   - unstuck: a session that seemed stuck no longer does.
 */
export function practiceCheck({ card, session: s, log, sessions = [], now = Date.now() }) {
  const since = Number.isFinite(card?.at) && card.at > 0 ? card.at : now - 2 * 3600e3
  const steps = (log?.steps || []).filter((x) => !x.sub && x.at && x.at >= since)
  const { lesson, signal } = card || {}
  const yes = (say, rule) => ({ done: true, say: `Yes: ${say}`, rule })
  const notYet = (say, rule) => ({ done: false, say: `Not yet: ${say}`, rule })
  if (signal === 'ci' || lesson === 'prove-it-works') {
    let last = -1
    steps.forEach((x, i) => { if (x.kind === 'edit') last = i })
    const checks = steps.filter((x, i) => i > last && x.kind === 'command' && CHECK_COMMAND.test(x.detail || x.what || ''))
    const ok = checks.filter((x) => !x.err)
    if (ok.length) return yes(`after its ${last >= 0 ? 'last change' : 'work'} it ran ${commandOf(ok.at(-1))}, ${minsAgo(ok.at(-1).at, now)}, and it passed.`, 'check')
    if (checks.length) return notYet(`it ran ${commandOf(checks.at(-1))} after its last change, but the check failed.`, 'check')
    if (last >= 0) return notYet('it changed files, and ran no check after the last change.', 'check')
    return notYet('it has changed no file and run no check since this card came.', 'check')
  }
  if (signal === 'context' || lesson === 'context-window') {
    const c = (log?.compacts || []).filter((t) => t >= since)
    if (c.length) return yes(`it was compacted ${minsAgo(c.at(-1), now)}.`, 'compact')
    if (signal === 'context' && Number.isFinite(s?.ctx) && s.ctx > 0 && s.ctx < SIGNAL.contextTokens) return yes(`its context is down to about ${Math.round(s.ctx / 1000)}k tokens.`, 'compact')
    return notYet('it was not compacted or started fresh since this card came.', 'compact')
  }
  if (signal === 'cache' || signal === 'asks' || lesson === 'answer-asks') {
    if (s?.state === 'ended') return yes('the session is closed.', 'answered')
    const open = (s?.actions || []).filter((a) => !a.done).length
    if (!WAITS.has(s?.state)) return yes('you answered it, and it works again.', 'answered')
    if (signal !== 'cache' && open === 0) return yes('it has no open asks now.', 'answered')
    return notYet(open ? `it still waits for you, with ${open} open ${open === 1 ? 'ask' : 'asks'}.` : 'it still waits for you.', 'answered')
  }
  if (signal === 'parallel' || lesson === 'parallel-sessions') {
    if (steps.some((x) => x.kind === 'command' && /\bgit\s+worktree\s+add\b/.test(x.detail || x.what || ''))) return yes('it made a git worktree.', 'apart')
    const o = (overlapsOf(sessions, now).get(s?.id) || [])[0]
    if (!o) return yes('it no longer shares a folder, a branch or files with another session.', 'apart')
    return notYet(`it still ${o.sameFolder ? 'works in the same folder as' : o.filesCount ? 'changes the same files as' : 'works on the same branch as'} ${o.name}.`, 'apart')
  }
  if (signal === 'stuck') {
    if (!s?.stuck) return yes('it no longer runs the same commands without getting further.', 'unstuck')
    return notYet('it still runs commands without changing a file.', 'unstuck')
  }
  return null
}
const PRACTICE_SIGNALS = new Set(['ci', 'context', 'cache', 'asks', 'cost', 'stuck', 'parallel'])
/** Did I do it? on a practice card: from the rules, else from Claude Haiku, else "the board cannot tell". */
export async function checkPractice(body) {
  const c = body?.card
  const sid = typeof c?.session === 'string' ? c.session : null
  if (!sid || sid.length > 100 || !/^[\w.-]+$/.test(sid)) throw said('That is not a practice card.')
  const lesson = lessonById(c.lesson)
  if (!lesson) throw said('That is not a practice card.')
  const card = { lesson: lesson.id, signal: PRACTICE_SIGNALS.has(c.signal) ? c.signal : null, at: Number.isFinite(Number(c.at)) ? Number(c.at) : null, try: short(typeof c.try === 'string' ? c.try : '', 400) }
  const b = await board()
  const s = b.sessions.find((x) => x.id === sid)
  if (!s) return { done: null, say: 'That session is not on the board any more, so the board cannot tell. Mark it Done when you did it.', by: 'rule' }
  const file = s.agent === 'Claude Code' ? (s.cwd ? join(projectDir(s.cwd), `${s.id}.jsonl`) : logOf(s.id)) : null
  const log = file && existsSync(file) ? readLog(file) : null
  const ruled = practiceCheck({ card, session: s, log, sessions: b.sessions })
  if (ruled) return { ...ruled, by: 'rule' }
  if (!log || !card.try) return { done: null, say: 'The board cannot see what this session did, so only you can tell. Mark it Done when you did it.', by: 'rule' }
  const since = card.at || Date.now() - 2 * 3600e3
  const steps = log.steps.filter((x) => !x.sub && x.at && x.at >= since).slice(-40)
  const requests = readRequests(file).filter((r) => r.at && r.at >= since).slice(-10).map((r) => r.text)
  return libraryTutor().check({ text: card.try, lesson: lesson.title, requests, steps })
}

// ---- the free account on code.widal.com
// The Library's progress, and its sync with code.widal.com from this server (never from the page).
let progress = null
const librarySync = () => (progress ??= new LibrarySync({ curriculum: libraryCurriculum() }))
/** For a test: the progress sync that the server uses, or null for a new one at the next call. */
export function useLibrarySync(sync) {
  if (progress !== sync) progress?.stop()
  progress = sync
}
/**
 * The person's account on code.widal.com, as the page reads it: { connected: true, name, rank, learned }
 * when this computer is linked (to a team or to the free account) and the board answered, else
 * { connected: false }. From the last known state at once; a refresh runs in the background.
 */
export function account() {
  return librarySync().account()
}
/** The lessons the page holds, merged into the tool's folder, and sent to code.widal.com when linked. */
export function learnedFromPage(b) {
  return librarySync().learned(b)
}
// The courses of the Library, read from code.widal.com at most once a day (src/library-courses.mjs).
let courses = null
const libraryCourses = () => (courses ??= new LibraryCourses())
/** For a test: the courses that the server uses, or null for a new one at the next call. */
export function useLibraryCourses(c) {
  courses = c
}
// The Library's Connect button: links this computer to code.widal.com from this server (src/board-connect.mjs).
// Once the link is saved, the Library's progress goes to the account at once.
let connecting = null
const connector = () => (connecting ??= new BoardConnect({ onLinked: () => librarySync().tick() }))
/** For a test: the link that the Connect button runs, or null for a new one at the next call. */
export function useBoardConnect(c) {
  if (connecting !== c) connecting?.cancel()
  connecting = c
}

// ---- Settings: the page at /settings reads and changes these.
/** Where a person who is not a client yet can talk to Widal about a hub: the contact page, with a call to book. */
export const CONTACT_URL = 'https://www.widal.com/contact'
/** The hub as Settings shows it: the address and how many of the person's sessions run there. Never the token. */
async function hubSettings() {
  const h = readHub()
  if (!h) return { connected: false, place: tokenPlace() }
  // hubView starts the background read when it is due; until that read ends the page says it is reading, because a
  // hub can take longer to list the sessions than a page should wait.
  const v = hubView()
  return { connected: true, url: h.url, sessions: v.at ? v.sessions.length : null, error: v.error || null, place: tokenPlace() }
}
/**
 * Connects the hub from the Settings page, as `aretuza hub connect` does: checks the address and the token,
 * reads the person's sessions with it once, and saves it. The token is never sent back to the page.
 */
export async function hubConnect(b = {}) {
  const url = hubAddress(b.url)
  const token = String(b.token ?? '').trim()
  if (!HUB_TOKEN.test(token)) throw new Error('That is not a token of the hub: it starts with whub_. Make one on the hub\'s Set up page, in the Aretuza.Code card.')
  const list = await fetchHubSessions({ url, token })
  saveHub(url, token)
  resetHubView(list)
  return { connected: true, url, sessions: list.length, error: null, place: tokenPlace() }
}
/** Disconnects the hub: forgets the token on this computer, as `aretuza hub disconnect` does. */
export function hubDisconnect() {
  const had = readHub()
  forgetHub()
  resetHubView()
  return { connected: false, place: tokenPlace(), forgot: had?.url || null }
}
/**
 * The agents a session can start with, whether each is installed and signed in, and the options of each agent's
 * model picker for its default account: the tiers first, then the models it may use, then the ones its sign-in
 * refuses, which cannot be picked. Never a key.
 */
export async function agentsView({ fresh = false } = {}) {
  const agents = await agentsStatus({ fresh })
  const how = agents.find((a) => a.id === 'codex')?.ownHow || null
  const pickers = {}
  for (const id of AGENT_IDS) { try { pickers[id] = await pickerOptions(id, { how: id === 'codex' ? how : null }) } catch { pickers[id] = [] } }
  return { agents, pickers, levels: LEVELS, geminiLevels: GEMINI_LEVELS }
}
/** What each tier means now for each agent, the setting (always the newest, or pinned) and the newer models since the last start. */
export async function modelsView({ fresh = false } = {}) {
  return tiersView({ fresh, how: { codex: await ownHow('codex') } })
}
/** Sets the models to always the newest, or pinned; answers as modelsView. */
export async function modelsMode(b = {}) {
  setModelMode(String(b.mode ?? ''))
  return modelsView()
}
/** The keys saved for the agents (provider, name, kind, when, last 4 characters, default), never a key. */
export const keysView = () => ({ keys: listKeys(), place: keysPlace() })
/** Saves a key the page sent once, under its name; answers with the keys as keysView shows them, never with the key. */
export function keyAdd(b = {}) {
  saveKey(String(b.provider ?? ''), b.key, { name: b.name == null || b.name === '' ? undefined : String(b.name) })
  forgetStatus()
  return keysView()
}
/** Deletes one saved key, by its provider and name. */
export function keyRemove(b = {}) {
  removeKey(String(b.provider ?? ''), b.name == null || b.name === '' ? null : String(b.name))
  forgetStatus()
  return keysView()
}
/** Makes one saved key its provider's default. */
export function keyDefault(b = {}) {
  setDefaultKey(String(b.provider ?? ''), String(b.name ?? ''))
  forgetStatus()
  return keysView()
}
/** Everything the Settings page shows, in one read. No token and no key is ever in it. */
export async function settingsView() {
  return {
    platform: process.platform,
    keys: keysView(),
    team: { connect: connector().view(), account: account() },
    hub: await hubSettings(),
    linear: linearView(),
    // The board sends no notification itself (the menu bar app and the browser do): the page only says whether
    // aretuza nudge also warns before a cache ends.
    notify: { nudge: !!nudgeConfig().on },
    // The pull requests: the board's own tells and Stale (kept under "prs" in ui.json, changed with
    // POST /api/prs/settings), and how many need the person at the newest read of the board.
    prs: { on: prsOn(), settings: prSettings(), needs: lastBoard?.prs?.counts?.needs ?? null },
    summaries: summaryStatus(),
    // The board's look: the Quiet pixel tower or the Drawn tower (ui.json, changed with POST /api/look).
    look: boardLook(),
    contact: CONTACT_URL,
  }
}

// ---- HTTP
// The version of the board's server and when it started: it changes with every start of a new or the same version.
const BUILD = `${version()}-${Date.now().toString(36)}`
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' }

// The browser tab's icon: the logo in Aretuza.Code's colours, a light mark on midnight that reads on a light and
// a dark tab, drawn by the page's own logo.js, at 16 and 32 pixels, as one ICO file and as two PNG files.
// Made at the first request and kept.
let icons = null
async function iconFiles() {
  if (icons) return icons
  const { BRAND, markPixels } = await import('./ui/logo.js')
  const png = (size) => encodePng(markPixels(size, { palette: BRAND, tone: 'dark', fill: true }))
  const small = png(16), large = png(32)
  icons = {
    '/favicon.ico': { type: 'image/x-icon', body: encodeIco([{ size: 16, png: small }, { size: 32, png: large }]) },
    '/favicon.png': { type: 'image/png', body: large },
    '/favicon-16.png': { type: 'image/png', body: small },
  }
  return icons
}
/**
 * The Content-Security-Policy of the board's pages. It names media only: the one place a page may load a video
 * or captions from is code.widal.com, for the Library's lesson videos. Every other media load is refused, also
 * from the board itself.
 */
export const PAGE_CSP = 'media-src https://code.widal.com'
/** Whether an address is the Library's page: /library, or /library/ and one part or lesson id. */
export const libraryPage = (path) => /^\/library(\/([a-z0-9]+(-[a-z0-9]+)*)?)?\/?$/.test(String(path)) && String(path).length <= 90
const send = (res, code, body) => { res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(body)) }
const body = (req) => new Promise((ok) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => { try { ok(JSON.parse(d || '{}')) } catch { ok({}) } }) })

/**
 * Starts the board on 127.0.0.1 and opens it in the browser.
 * @param {{port?: number, open?: boolean, log?: boolean}} [options] Port 0 picks a free one.
 */
export async function startUi({ port = 4777, open = true, log = true } = {}) {
  const server = createServer(async (req, res) => {
    // Only a page that this computer's own address serves may read the board: a web page whose name points
    // at 127.0.0.1 (DNS rebinding) sends its own name as Host, and is refused here.
    if (!/^(127\.0\.0\.1|localhost|\[::1\]):\d+$/.test(String(req.headers.host || ''))) return send(res, 403, { error: 'refused: open the board at http://127.0.0.1' })
    // Only this computer's own pages may call the actions.
    const origin = req.headers.origin
    if (req.method === 'POST' && origin && !/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(origin)) return send(res, 403, { error: 'refused' })
    const url = new URL(req.url, 'http://x')
    try {
      // The build of this server: an open page that sees another one reloads, so it never runs old code (app.js).
      if (url.pathname === '/api/board') return send(res, 200, { ...(await board()), build: BUILD })
      if (url.pathname.startsWith('/api/session/')) return send(res, 200, detail(decodeURIComponent(url.pathname.slice(13))))
      if (url.pathname === '/api/library') return send(res, 200, await library())
      // The practice items alone, which the page reads again every minute for the tower's Library floor.
      if (url.pathname === '/api/library/practice') return send(res, 200, { practice: await practiceNow() })
      if (url.pathname === '/api/account') return send(res, 200, account())
      if (url.pathname === '/api/library/courses') return send(res, 200, libraryCourses().view())
      if (url.pathname.startsWith('/api/library/lessons/')) return send(res, 200, libraryLesson(decodeURIComponent(url.pathname.slice(21))))
      if (req.method === 'POST' && url.pathname === '/api/connect') return send(res, 200, await connector().start())
      if (req.method === 'POST' && url.pathname === '/api/connect/cancel') return send(res, 200, connector().cancel())
      if (url.pathname === '/api/connect') return send(res, 200, connector().view())
      if (req.method === 'POST' && url.pathname === '/api/disconnect') return send(res, 200, { ...(await connector().disconnect()), account: account() })
      if (req.method === 'POST' && url.pathname === '/api/library/learned') return send(res, 200, learnedFromPage(await body(req)))
      if (url.pathname === '/api/settings') return send(res, 200, await settingsView())
      // Where Summon can run a class: this Mac always, and the hub when it is connected (with Linear for the ticket).
      // The projects for Summon's folder choice: the repositories of your sessions' folders.
      if (url.pathname === '/api/projects') return send(res, 200, await projectsView())
      // Tickets to pick from, for Summon: your open tickets, or a search by words or a key such as HER-123. Reads only.
      if (url.pathname === '/api/linear/issues') return send(res, 200, await findIssues({ q: url.searchParams.get('q') || '' }))
      if (url.pathname === '/api/summon/where') return send(res, 200, { hub: readHub() ? { connected: true, url: readHub().url } : { connected: false }, linear: linearView() })
      if (req.method === 'POST' && url.pathname === '/api/hub/connect') return send(res, 200, await hubConnect(await body(req)))
      if (req.method === 'POST' && url.pathname === '/api/hub/disconnect') return send(res, 200, hubDisconnect())
      if (req.method === 'POST' && url.pathname === '/api/linear/connect') return send(res, 200, await connectLinear((await body(req)).key))
      if (req.method === 'POST' && url.pathname === '/api/linear/team') return send(res, 200, chooseTeam((await body(req)).id))
      if (req.method === 'POST' && url.pathname === '/api/linear/check') return send(res, 200, await checkLinear())
      if (req.method === 'POST' && url.pathname === '/api/linear/disconnect') return send(res, 200, forgetLinear())
      // The agents and their keys: the page sends a key once, and never gets one back.
      if (url.pathname === '/api/agents') return send(res, 200, await agentsView({ fresh: url.searchParams.get('fresh') === '1' }))
      if (req.method === 'POST' && url.pathname === '/api/keys/add') return send(res, 200, keyAdd(await body(req)))
      if (req.method === 'POST' && url.pathname === '/api/keys/remove') return send(res, 200, keyRemove(await body(req)))
      if (req.method === 'POST' && url.pathname === '/api/keys/default') return send(res, 200, keyDefault(await body(req)))
      // The models behind the tiers: what each means now, and the setting Always the newest or Pinned.
      if (url.pathname === '/api/models') return send(res, 200, await modelsView({ fresh: url.searchParams.get('fresh') === '1' }))
      if (req.method === 'POST' && url.pathname === '/api/models/mode') return send(res, 200, await modelsMode(await body(req)))
      // Learning by answering: the questions, Explain it back, Ask the Library and Did I do it?
      if (url.pathname === '/api/library/answers') return send(res, 200, answersView())
      if (req.method === 'POST' && url.pathname === '/api/library/answer') return send(res, 200, await answerFromPage(await body(req)))
      if (req.method === 'POST' && url.pathname === '/api/library/ask') return send(res, 200, await askLibrary(await body(req)))
      if (req.method === 'POST' && url.pathname === '/api/library/check') return send(res, 200, await checkPractice(await body(req)))
      if (url.pathname === '/api/decisions') return send(res, 200, readDecisions())
      if (url.pathname === '/api/prs') return send(res, 200, await prsView())
      if (req.method === 'POST' && url.pathname === '/api/prs/message') { if (!prsOn()) throw new Error('Pull requests are off.'); return send(res, 200, await pullRequests().message((await body(req)).key, await sessionsNow())) }
      if (req.method === 'POST' && url.pathname === '/api/prs/action') { if (!prsOn()) throw new Error('Pull requests are off.'); const b = await body(req); return send(res, 200, await pullRequests().act(b, (await board()).sessions)) }
      if (req.method === 'POST' && url.pathname === '/api/prs/settings') return send(res, 200, { settings: await savePrSettings(await body(req)) })
      if (req.method === 'POST' && url.pathname === '/api/prs/refresh') { if (prsOn()) pullRequests().refresh(await sessionsNow(), { force: true }); return send(res, 200, { ok: true }) }
      if (url.pathname === '/api/classes') return send(res, 200, await classesView(url.searchParams.get('dir')))
      if (url.pathname.startsWith('/api/library/shelf/')) {
        const item = shelfItem(decodeURIComponent(url.pathname.slice(19)))
        return item ? send(res, 200, item) : send(res, 404, { error: 'That is not an item on your shelf.' })
      }
      if (url.pathname.startsWith('/api/library/talks/')) {
        const item = talkItem(decodeURIComponent(url.pathname.slice(19)))
        return item ? send(res, 200, item) : send(res, 404, { error: 'That is not a talk on your shelf.' })
      }
      if (req.method === 'POST' && url.pathname === '/api/focus') return send(res, 200, await focus((await body(req)).pid))
      if (req.method === 'POST' && url.pathname === '/api/nudge') { const b = await body(req); return send(res, 200, await nudge(b.pid, b.text)) }
      if (req.method === 'POST' && url.pathname === '/api/split') { const b = await body(req); return send(res, 200, await split(b.id, b.key, { agent: b.agent || null, model: b.model || null, effort: b.effort || null, account: b.account || null })) }
      if (req.method === 'POST' && url.pathname === '/api/decision') return send(res, 200, await recordDecision(await body(req)))
      if (req.method === 'POST' && url.pathname === '/api/allow') { const b = await body(req); return send(res, 200, await allowOnce(b.id, b.call)) }
      if (req.method === 'POST' && url.pathname === '/api/summaries') return send(res, 200, setSummaries((await body(req)).on))
      if (req.method === 'POST' && url.pathname === '/api/look') return send(res, 200, setLook((await body(req)).look))
      if (req.method === 'POST' && url.pathname === '/api/summarize') {
        const id = (await body(req)).id
        const s = (await board()).sessions.find((x) => x.id === id)
        if (!s) throw new Error('That session is not on the board.')
        return send(res, 200, await summarize(s, summaryKey(s)))
      }
      if (req.method === 'POST' && url.pathname === '/api/summon') return send(res, 200, await summon(await body(req)))
      // Where a ticket of Summon on the hub stands: no session yet, a session that started, or the one that took it.
      if (url.pathname === '/api/summon/hub') return send(res, 200, await hubSummonStatus(url.searchParams.get('ticket')))
      // Move to hub: the checks and the ticket of each session first, then the tickets the page showed the person.
      if (req.method === 'POST' && url.pathname === '/api/move/check') return send(res, 200, await moveChecks(await body(req)))
      if (req.method === 'POST' && url.pathname === '/api/move') return send(res, 200, await moveSessions(await body(req)))
      if (req.method === 'POST' && url.pathname === '/api/classes/trust') { const b = await body(req); return send(res, 200, await trustClasses(b.dir, b.files)) }
      if (req.method === 'POST' && url.pathname === '/api/resume') return send(res, 200, await resume((await body(req)).id))
      if (req.method === 'POST' && url.pathname === '/api/close') return send(res, 200, await closeSession((await body(req)).pid))
      if (req.method === 'POST' && url.pathname === '/api/ask') return send(res, 200, await ask((await body(req)).question))
      if (req.method === 'GET' && ['/favicon.ico', '/favicon.png', '/favicon-16.png'].includes(url.pathname)) {
        const icon = (await iconFiles())[url.pathname]
        res.writeHead(200, { 'content-type': icon.type, 'cache-control': 'max-age=3600' })
        return res.end(icon.body)
      }
      // The Settings page is at /settings, and the pull requests at /prs. The Library is its own page at /library, and
      // /library/<part or lesson> opens it there (libraryPage).
      const page = url.pathname === '/' ? 'index.html' : url.pathname === '/settings' || url.pathname === '/settings/' ? 'settings.html' : url.pathname === '/prs' || url.pathname === '/prs/' ? 'prs.html' : libraryPage(url.pathname) ? 'library.html' : url.pathname.replace(/\.\./g, '')
      const file = resolve(PUBLIC, `.${page.startsWith('/') ? '' : '/'}${page}`)
      if (file.startsWith(PUBLIC + sep) && existsSync(file) && statSync(file).isFile()) {
        // A page carries the board's look on its html element, so it is never kept by the browser after a change.
        if (extname(file) === '.html') { res.writeHead(200, { 'content-type': TYPES['.html'], 'cache-control': 'no-store', 'content-security-policy': PAGE_CSP }); return res.end(pageHtml(readFileSync(file, 'utf8'))) }
        // Scripts and styles are asked for again at each load (no-cache), so a page never mixes old and new code after an update.
        res.writeHead(200, { 'content-type': TYPES[extname(file)] || 'text/plain', 'cache-control': 'no-cache' }); return res.end(readFileSync(file))
      }
      send(res, 404, { error: 'not found' })
    } catch (e) {
      send(res, Number.isInteger(e.status) && e.status >= 400 && e.status < 600 ? e.status : 400, { error: e.message })
    }
  })
  // When the board stops, its Library sync starts nothing more, and a code that waits is no longer polled.
  server.on('close', () => { useLibrarySync(null); useBoardConnect(null); listening = false; autoTimer() })
  await new Promise((ok, bad) => { server.once('error', bad); server.listen(port, '127.0.0.1', ok) })
  listening = true
  autoTimer()
  const url = `http://127.0.0.1:${server.address().port}/`
  if (log) console.log(`The sessions board runs at ${url}\nIt shows the agent sessions on this computer and refreshes every 3 seconds. Ctrl-C stops it.`)
  if (open) {
    // Windows opens an address with the program that its settings name for it, through url.dll.
    const [opener, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : ['xdg-open', [url]]
    execFile(opener, args, () => {})
  }
  return { server, url }
}
