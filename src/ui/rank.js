// The ranks a person earns by the lessons they learn in the Library. This is the one table of ranks: the
// Library shows the rank, the tower draws the mages stronger by it, and the server can import it later.
// Plain JavaScript with no page code, so Node and the browser both read it.

/** Each rank and the number of lessons learned it starts at. Archmage is all 21 lessons. */
export const RANKS = Object.freeze([
  { level: 0, name: 'Novice', at: 0 },
  { level: 1, name: 'Apprentice', at: 3 },
  { level: 2, name: 'Adept', at: 7 },
  { level: 3, name: 'Journeyman', at: 11 },
  { level: 4, name: 'Master', at: 16 },
  { level: 5, name: 'Archmage', at: 21 },
].map((r) => Object.freeze(r)))

/** The highest level, the one a mage reaches with every lesson learned. */
export const TOP_LEVEL = RANKS.at(-1).level

/**
 * The rank for a number of lessons learned: its level and name, the next rank (null at the top), how many
 * lessons are left to it, and how far the person is from this rank to the next, from 0 to 1.
 */
export function rankOf(learned) {
  const n = Math.max(0, Math.floor(Number(learned) || 0))
  const rank = RANKS.findLast((r) => n >= r.at)
  const next = RANKS[rank.level + 1] || null
  return {
    level: rank.level, name: rank.name, at: rank.at, learned: n,
    next, toNext: next ? next.at - n : 0,
    part: next ? (n - rank.at) / (next.at - rank.at) : 1,
  }
}
