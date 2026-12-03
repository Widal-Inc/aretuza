// Board v2: the parts that only compute, with no page around them, so the tests can call them.
// Everything here reads the same JSON as the board (/api/board and /api/session/<id>).

/** The states in which a session waits for its person. */
export const NEEDS = new Set(['asks', 'yourturn'])
/** One word for each state, used in the header, on the floors, on the plates and in the scroll. */
export const STATE_WORD = { asks: 'Asks you', yourturn: 'Your turn', working: 'Working', background: 'Waiting on its own work', parked: 'Idle', ended: 'Ended' }

/** The things a session asks of its person that are not marked done. */
export const openItems = (s) => (s?.actions || []).filter((a) => !a.done)

/**
 * Whether a session belongs on the Needs you floor: it asks, it finished a turn, or it went idle with
 * things for you still open. An idle session with open items is not done with you.
 */
export function needsYou(s) {
  if (!s || s.hub && !NEEDS.has(s.state)) return false
  if (NEEDS.has(s.state)) return true
  return s.state === 'parked' && openItems(s).length > 0
}

/** A message as plain text: no code blocks, no markdown marks, one space between words. */
export function plain(t) {
  return String(t || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]*)\*\*/g, '$1')
    .replace(/^\s*([-*]|\d+[.)])\s+/gm, '')
    .replace(/^#+\s*/gm, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\|/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/** The sentences of a text. A full stop inside an address or a number does not end a sentence. */
export function sentences(text) {
  return plain(text).split(/(?<=[.!?])\s+(?=[^a-z])/).map((x) => x.trim()).filter(Boolean)
}

/** The questions a message asks, in full and in order: the last `max` of them. */
export function questionsOf(text, max = 4) {
  return sentences(text).filter((x) => /\?["')\]]*$/.test(x)).slice(-max)
}

/** The last sentences of a message, at most `n` characters, for a session that finished without a question. */
export function lastSentences(text, n = 220) {
  const all = sentences(text)
  const out = []
  for (let i = all.length - 1; i >= 0; i--) {
    if (out.length && [all[i], ...out].join(' ').length > n) break
    out.unshift(all[i])
  }
  const t = out.join(' ')
  return t.length > n ? t.slice(0, n - 1).replace(/\s+\S*$/, '') + '…' : t
}

/**
 * The order in which to answer the sessions that need you: first the ones whose prompt cache ends
 * soonest (an answer before it ends saves reading the whole context again), then the longest wait.
 */
export function queueOrder(sessions, now = Date.now()) {
  const list = sessions.filter(needsYou)
  const warm = list.filter((s) => s.cacheUntil && s.cacheUntil > now).sort((a, b) => a.cacheUntil - b.cacheUntil)
  const cold = list.filter((s) => !(s.cacheUntil && s.cacheUntil > now)).sort((a, b) => (a.since || 0) - (b.since || 0))
  return [...warm, ...cold].map((s) => s.id)
}

/** The path of a file inside the folder a session runs in, or null when it lies outside. */
const inside = (s, file) => (s.cwd && String(file).startsWith(s.cwd + '/') ? String(file).slice(s.cwd.length + 1) : null)

/**
 * Pairs of live sessions that may overwrite each other: they changed the same file within the last
 * `windowMs` (the same path, or the same path inside two copies of one repository), or they work on
 * the same branch of the same repository or folder.
 * @returns {{a: string, b: string, branch: string|null, files: {file: string, last: number, copy: boolean}[]}[]}
 */
export function overlapsOf(sessions, now = Date.now(), windowMs = 2 * 3600e3) {
  const live = sessions.filter((s) => s.state !== 'ended' && !s.hub)
  const recent = new Map(live.map((s) => [s.id, (s.files || []).filter((f) => f.last && now - f.last <= windowMs)]))
  const out = []
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j]
      const where = (s) => s.repo || s.cwd
      const branch = a.branch && a.branch === b.branch && where(a) && where(a) === where(b) ? a.branch : null
      const sameRepo = a.repo && a.repo === b.repo
      const byPath = new Map()
      for (const f of recent.get(b.id)) {
        byPath.set(f.file, f)
        const rel = sameRepo && inside(b, f.file)
        if (rel) byPath.set(`rel:${rel}`, f)
      }
      const files = []
      for (const f of recent.get(a.id)) {
        const rel = sameRepo && inside(a, f.file)
        const g = byPath.get(f.file) || (rel && byPath.get(`rel:${rel}`))
        if (g) files.push({ file: inside(a, f.file) || f.file, last: Math.max(f.last, g.last), copy: g.file !== f.file })
      }
      files.sort((x, y) => y.last - x.last)
      if (branch || files.length) out.push({ a: a.id, b: b.id, branch, files })
    }
  }
  return out
}

/**
 * Whether a working session seems stuck: it ran the same command at least 4 times in the last 10
 * minutes without changing a file, or at least 6 times in any case.
 * @returns {{what: string, times: number, errors: boolean}|null}
 */
export function stuckOf(steps, now = Date.now(), errorsRise = 0) {
  const recent = (steps || []).filter((x) => x.at && now - x.at <= 10 * 60e3)
  const counts = new Map()
  for (const x of recent) if (x.kind === 'command') { const k = x.detail || x.what; counts.set(k, { what: x.what || k, n: (counts.get(k)?.n || 0) + 1 }) }
  const top = [...counts.values()].sort((x, y) => y.n - x.n)[0]
  if (!top) return null
  const edited = recent.some((x) => x.kind === 'edit')
  if (top.n >= 6 || (top.n >= 4 && !edited)) return { what: top.what, times: top.n, errors: errorsRise >= 3 }
  return null
}

/**
 * When a plan limit reaches 100% at the pace of the readings of the last 30 minutes, or null when it
 * does not rise or there are too few readings. Readings are { at, pct }, oldest first.
 */
export function forecast(readings, now = Date.now()) {
  const recent = (readings || []).filter((r) => Number.isFinite(r.pct) && now - r.at <= 30 * 60e3)
  if (recent.length < 2) return null
  const first = recent[0], last = recent.at(-1)
  const dt = last.at - first.at, dp = last.pct - first.pct
  if (dt < 5 * 60e3 || dp <= 0 || last.pct >= 100) return null
  return last.at + (100 - last.pct) / (dp / dt)
}

/**
 * What changed between two looks at the board: sessions that finished a turn or started to ask,
 * pull requests that were merged or whose checks began to fail, and the money spent.
 */
export function changesSince(before, sessions) {
  const out = { yourturn: [], asks: [], merged: [], failing: [], ended: [], spent: 0 }
  if (!before?.s) return out
  for (const s of sessions) {
    const b = before.s[s.id]
    if (s.state === 'asks' && b?.state !== 'asks') out.asks.push(s.id)
    else if (s.state === 'yourturn' && b?.state !== 'yourturn') out.yourturn.push(s.id)
    if (s.state === 'ended' && b && b.state !== 'ended') out.ended.push(s.id)
    for (const p of s.prs || []) {
      const was = b?.prs?.[p.url]
      if (p.state === 'MERGED' && was && was.state !== 'MERGED') out.merged.push(s.id)
      if (p.checks?.fail && !(was?.fail > 0)) out.failing.push(s.id)
    }
    // A session that was not there before spent all of its cost of today since then.
    out.spent += Math.max(0, (s.costToday || 0) - (b ? b.cost || 0 : 0))
  }
  return out
}

/** What the board keeps of one look, to compare with the next. */
export function snapshotOf(sessions, at = Date.now()) {
  const s = {}
  for (const x of sessions) s[x.id] = { state: x.state, cost: x.costToday || 0, prs: Object.fromEntries((x.prs || []).map((p) => [p.url, { state: p.state || null, fail: p.checks?.fail || 0 }])) }
  return { at, s }
}
