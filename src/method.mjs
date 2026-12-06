// The way of working a repository follows, so a class session can work inside it. Today it knows one: Loobster, an
// open source plugin for Claude Code and Codex (github.com/NilsWidal/loobster). Loobster runs the RePPITS method:
// Research, Propose, Plan, Implement, Test and Secure, which is Mihail Eric's RePPIT method with a Secure step added.
// Its plans are Markdown files under plans/ (a parent plan and one file per task) or Linear tickets with sub-issues,
// its research is kept in research/, a running loop keeps its state in plans/loop/, and the compliance frameworks
// its Secure step checks are set in .claude/loobster-frameworks.json.
//
// methodOf() reads a few files of the folder and never runs anything. The files are data from the repository: only
// their names and a fixed pattern count, and no text of theirs reaches a prompt.
import { lstatSync, openSync, readSync, closeSync } from 'node:fs'
import { join } from 'node:path'

const FRAMEWORKS = { hipaa: 'HIPAA', hitrust: 'HITRUST', iso27001: 'ISO 27001', soc2: 'SOC 2' }
const NAMES = /\b(?:loobster|reppits?)\b/i
const MAX = 64 * 1024

/** A regular file of the folder (no link), else null. */
function fileIn(dir, rel) {
  try { const s = lstatSync(join(dir, rel)); return s.isFile() ? s : null } catch { return null }
}
function dirIn(dir, rel) {
  try { return lstatSync(join(dir, rel)).isDirectory() } catch { return false }
}
/** The first 64 KB of a regular file of the folder, as text, else ''. */
function head(dir, rel) {
  if (!fileIn(dir, rel)) return ''
  let fd
  try {
    fd = openSync(join(dir, rel), 'r')
    const buf = Buffer.alloc(MAX)
    const n = readSync(fd, buf, 0, MAX, 0)
    return buf.subarray(0, n).toString('utf8')
  } catch { return '' } finally { if (fd !== undefined) try { closeSync(fd) } catch {} }
}
function json(dir, rel) { try { return JSON.parse(head(dir, rel)) } catch { return null } }

/**
 * Whether the folder follows Loobster, and how: { id: 'loobster', found: [what showed it], frameworks: [names] or
 * null }, or null when nothing shows it. `frameworks` is null when the folder does not choose them; Loobster then
 * checks all four.
 */
export function methodOf(dir) {
  if (!dir) return null
  const found = []
  if (fileIn(dir, '.claude/loobster.json')) found.push('.claude/loobster.json')
  const fw = json(dir, '.claude/loobster-frameworks.json')
  if (fileIn(dir, '.claude/loobster-frameworks.json')) found.push('.claude/loobster-frameworks.json')
  if (dirIn(dir, 'plans/loop')) found.push('plans/loop/')
  if (/^# Signals hub/m.test(head(dir, 'signals/README.md'))) found.push('signals/')
  const plugins = json(dir, '.claude/settings.json')?.enabledPlugins
  if (plugins && typeof plugins === 'object' && Object.entries(plugins).some(([k, on]) => on && /^loobster@/.test(k))) found.push('the loobster plugin in .claude/settings.json')
  for (const f of ['AGENTS.md', 'CLAUDE.md']) if (NAMES.test(head(dir, f))) found.push(f)
  if (!found.length) return null
  const list = Array.isArray(fw?.frameworks) ? [...new Set(fw.frameworks.map((x) => String(x).toLowerCase()).filter((x) => FRAMEWORKS[x]))].map((x) => FRAMEWORKS[x]) : null
  return { id: 'loobster', found, frameworks: list && list.length ? list : null }
}

const and = (xs) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`)

/**
 * The method in one paragraph for a first prompt or a hub ticket, which the session reads even where it has no class
 * instructions of its own (the hub's coder), so it carries the rules that matter. Null without a method.
 */
export function methodWords(m) {
  if (!m) return null
  const fw = m.frameworks ? `the frameworks that .claude/loobster-frameworks.json turns on (${and(m.frameworks)})` : 'all four frameworks Loobster knows (HIPAA, HITRUST, ISO 27001 and SOC 2), because the repository does not choose'
  return `This repository uses Loobster, the RePPITS method: Research, Propose, Plan, Implement, Test, Secure (found: ${and(m.found)}). Build from its plan: the task's file under plans/ or the Linear sub-issue, with its parent plan, and take the task's acceptance criteria as your checks. Leave plans/loop/ alone, because a running loop keeps its state there. Do not review your own change: the review and the Secure step, which checks ${fw}, belong to separate agents.`
}
