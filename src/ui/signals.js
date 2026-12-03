// Two warnings the board's server already finds, in words for the tower: a session that may be stuck, and two
// sessions that changed the same files. /api/board gives them as sessions[].stuck (stuckOf in ui.mjs) and
// sessions[].overlaps (overlapsOf in ui.mjs), with the same numbers as the Library's practice cards.
// A plate shows at most one warning line, and only when it fires: the stuck line first, else the shared files.
// A session in the same folder or on the same branch as another, with no shared file yet, shows only in its
// details. Plain functions and markup, so the page and the tests use the same code; every name and path a
// session wrote is escaped.
import { ago, esc } from './dom.js'

const since = (ms) => { const a = ago(ms); return a === 'just now' ? a : `${a} ago` }
const baseName = (f) => String(f || '').split('/').filter(Boolean).at(-1) || String(f || '')

/**
 * What the board's stuck signal found, in plain words: "the same command ran 6 times in 10 min, 4 failed (Run
 * the tests)", or "18 commands in 30 min without changing a file". '' when nothing fired. `lead` puts "May be
 * stuck: " in front, as on the plate.
 */
export function stuckWords(st, { lead = true } = {}) {
  if (!st || !Number.isFinite(st.n) || st.n <= 0) return ''
  const failed = st.failed ? `, ${st.failed >= st.n ? 'each one failed' : `${st.failed} failed`}` : ''
  const words = st.kind === 'repeat'
    ? `the same command ran ${st.n} times in ${st.minutes} min${failed}${st.what ? ` (${st.what})` : ''}`
    : `${st.n} commands in ${st.minutes} min without changing a file${failed}`
  return lead ? `May be stuck: ${words}` : words.charAt(0).toUpperCase() + words.slice(1)
}

/** The other sessions that changed one of the same files as this one, the newest first. */
export const sharedWith = (s) => (s?.overlaps || []).filter((o) => o.filesCount > 0)

/** One shared-file entry in words for a plate: "Also changed by billing-tax: invoices.ts and 2 more (12 min ago)". */
export function overlapWords(o) {
  if (!o?.filesCount) return ''
  const more = o.filesCount > 1 ? ` and ${o.filesCount - 1} more` : ''
  return `Also changed by ${o.name || 'another session'}: ${baseName(o.files?.[0])}${more}${o.at ? ` (${since(o.at)})` : ''}`
}

/**
 * The one warning line of a plate, or '': the stuck line first, then the newest shared files. `title` holds
 * the whole of it (every session that shares files), since the plate shows two lines at most.
 */
export function plateWarning(s) {
  const stuck = stuckWords(s?.stuck)
  if (stuck) return `<span class="plate-warn" title="${esc(stuck)}">${esc(stuck)}</span>`
  const list = sharedWith(s)
  if (!list.length) return ''
  const all = list.map(overlapWords).join('. ')
  return `<span class="plate-warn" title="${esc(all)}">${esc(overlapWords(list[0]))}${list.length > 1 ? esc(`, and ${list.length - 1} more ${list.length === 2 ? 'session' : 'sessions'}`) : ''}</span>`
}

/**
 * The pairs of sessions that changed the same files, each pair once, in the order of the sessions given:
 * [{ a, b, files, filesCount, at }], with a and b the sessions and files as paths in a's folder.
 */
export function overlapPairs(sessions) {
  const by = new Map((sessions || []).map((s) => [s.id, s]))
  const seen = new Set()
  const out = []
  for (const s of sessions || []) {
    for (const o of sharedWith(s)) {
      const other = by.get(o.id)
      if (!other) continue
      const key = [s.id, o.id].sort().join('|')
      if (seen.has(key)) continue
      seen.add(key)
      out.push({ a: s, b: other, files: o.files || [], filesCount: o.filesCount, at: o.at || null })
    }
  }
  return out
}

/**
 * The one line above the Needs you floor while two sessions changed the same files, or '' when none did.
 * Each name is a button that shows that session. `name(s)` gives a session's name.
 */
export function sharedLine(sessions, { name = (s) => s.name || s.id } = {}) {
  const pairs = overlapPairs(sessions)
  if (!pairs.length) return ''
  const who = (s) => `<button type="button" class="ghost link" data-act="open" data-id="${esc(s.id)}">${esc(name(s))}</button>`
  const what = (p) => (p.filesCount === 1 ? esc(baseName(p.files[0])) : `${p.filesCount} files`)
  return `<p class="shared-line" role="note"><b>Shared files:</b> ${pairs.map((p) => `${who(p.a)} and ${who(p.b)} both changed ${what(p)}`).join('; ')}. Changes from one may undo the other.</p>`
}

/**
 * The rows for a session's details ("More about this session"): [label, text]. Shared files name every file
 * the server gives; a session in the same folder or on the same branch with no shared file yet shows here only.
 */
export function signalFacts(s) {
  const rows = []
  const stuck = stuckWords(s?.stuck, { lead: false })
  if (stuck) rows.push(['May be stuck', stuck])
  for (const o of sharedWith(s)) {
    const more = o.filesCount > (o.files || []).length ? ` and ${o.filesCount - o.files.length} more` : ''
    rows.push(['Shared files', `${o.name}: ${(o.files || []).join(', ')}${more}${o.copy ? ', in another copy of the repository' : ''}${o.at ? `, newest ${since(o.at)}` : ''}`])
  }
  for (const o of (s?.overlaps || []).filter((x) => !x.filesCount)) {
    rows.push(['Works beside', o.sameFolder ? `${o.name}, in the same folder` : `${o.name}, on the same branch${o.branch ? `, ${o.branch}` : ''}`])
  }
  return rows
}
