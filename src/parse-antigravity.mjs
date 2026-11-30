// Reads what Widal.Code recorded of one Antigravity CLI (agy) conversation and returns its model
// calls in the record format of the other agents.
//
// The file is ~/.widal/antigravity/<conversation id>.jsonl, written by this tool's status line
// command in agy (see antigravity.mjs). Each line is one look at the conversation: the tokens in
// and out of the whole conversation so far ("tin", "tout"), and, when agy gave them, the tokens of
// its latest answer ("cin" in, "ccr" read from the cache, "ccw" written to the cache, "cout" out).
//
// One line whose totals grew is one call. Its tokens are what the totals grew by, so a call is never
// counted twice and none is lost, also when agy answered more than once between two looks. The
// latest answer splits the input into new input and cache reads, when it explains all of the
// growth: as one answer whose input, cache reads and cache writes add up to the growth, or whose
// new input alone is the growth (the totals then count new input only, as Claude Code's do). Else
// all of the growth counts as new input. Google does not say which of the two its totals do: that is
// read from the numbers, not from its documentation. Output holds the thinking: agy gives no split.
//
// The account: "antigravity:api" when agy ran on a Gemini API key, "antigravity:<plan tier>" (such
// as "antigravity:pro") when agy named the plan of the account, else "antigravity:unknown".
import { basename } from 'node:path'

const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
const text = (v) => (typeof v === 'string' && v ? v : undefined)
const PLAIN = /^[a-z0-9][a-z0-9._-]{0,39}$/

/** The account of a line. */
export const accountOf = (l) => (l.api ? 'antigravity:api' : typeof l.tier === 'string' && PLAIN.test(l.tier) ? `antigravity:${l.tier}` : 'antigravity:unknown')

export class AntigravityParser {
  constructor(file) {
    this.file = file
    this.session = basename(file, '.jsonl')
    this.records = []
    this.prev = undefined
  }

  /** Takes the next line. It never throws: a line it cannot read is skipped. */
  feed(line) {
    let l
    try {
      l = JSON.parse(line)
    } catch {
      return
    }
    if (!l || typeof l !== 'object' || typeof l.tin !== 'number' || typeof l.tout !== 'number') return
    const p = this.prev
    this.prev = l
    // Totals that went down start again from nothing (a conversation that agy cleared, for example).
    const reset = p && (l.tin < p.tin || l.tout < p.tout)
    const din = num(l.tin) - (p && !reset ? num(p.tin) : 0)
    const dout = num(l.tout) - (p && !reset ? num(p.tout) : 0)
    if (din <= 0 && dout <= 0) return
    let input = din
    let read = 0
    let written = 0
    const has = typeof l.cin === 'number'
    if (has && (num(l.cin) + num(l.ccr) + num(l.ccw) === din || num(l.cin) === din)) {
      input = num(l.cin)
      read = num(l.ccr)
      written = num(l.ccw)
    }
    this.records.push({
      s: 'antigravity', f: this.file, ses: text(l.conv) ?? this.session, cwd: text(l.cwd), br: text(l.br),
      ts: num(l.ts), id: `${text(l.conv) ?? this.session}:${num(l.tin)}:${num(l.tout)}`, m: text(l.m), ef: text(l.ef),
      in: input, w5: written, w1: 0, cr: read, out: dout, th: 0, web: 0, tools: [], add: [], acct: accountOf(l),
    })
  }

  result() {
    return { records: this.records, meta: {} }
  }
}
