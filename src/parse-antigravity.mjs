// Reads what Aretuza.Code recorded of one Antigravity CLI (agy) conversation and returns its model
// calls in the record format of the other agents.
//
// The file is ~/.aretuza/antigravity/<conversation id>.jsonl, written by this tool's status line
// command in agy (see antigravity.mjs). Each line is one look at the conversation: the tokens in
// and out of the whole conversation so far ("tin", "tout"), and, when agy gave them, the tokens of
// its latest answer ("cin" in, "ccr" read from the cache, "ccw" written to the cache, "cout" out).
//
// One line whose totals grew is one call. Its tokens are what the totals grew by, so a call is never
// counted twice and none is lost, also when agy answered more than once between two looks.
//
// Whether agy's input total counts cache reads. Google does not say. A look settles it when its
// latest answer read from or wrote to the cache and explains the growth exactly: the growth is the
// answer's new input plus its cache tokens (the total counts them), or its new input alone (the
// total counts new input only, as Claude Code's does). What one look of a conversation settles
// counts for every look of that conversation. A look that settles it splits its growth as its
// answer did.
//
// A look whose growth its latest answer does not explain (agy answered more than once between two
// looks) is split by the cache share of the latest answer, and the call is marked estimated
// ("est"). When the total counts cache reads, the growth is split into new input and cache tokens
// by that share. When it counts new input only, the growth is new input, and cache reads are added
// at the answer's ratio of cache to new input. When nothing settled it, the first way is taken: it
// never adds tokens that the total does not show. A look without a latest answer counts its growth
// as new input, also marked estimated.
//
// Totals that go down. Two runs of the status line can write their lines out of order, so a line
// with lower totals than the line before is a stale one and is skipped. Only totals that fall to
// near nothing (a tenth of the totals before, or less) start the conversation again.
//
// Output holds the thinking: agy gives no split.
//
// The account: "antigravity:api" when agy ran on a Gemini API key or a Google Cloud project,
// "antigravity:<plan tier>" (such as "antigravity:pro") when agy named the plan of a Google
// account, else "antigravity:unknown".
import { basename } from 'node:path'

const num = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : 0)
const text = (v) => (typeof v === 'string' && v ? v : undefined)
const PLAIN = /^[a-z0-9][a-z0-9._-]{0,39}$/

/** The account of a line. */
export const accountOf = (l) => (l.api ? 'antigravity:api' : typeof l.tier === 'string' && PLAIN.test(l.tier) ? `antigravity:${l.tier}` : 'antigravity:unknown')

/** Do totals that went from `p` to `l` start again from nothing? */
export const isReset = (p, l) => num(l.tin) <= num(p.tin) / 10 && num(l.tout) <= num(p.tout) / 10

export class AntigravityParser {
  constructor(file) {
    this.file = file
    this.session = basename(file, '.jsonl')
    this.lines = []
  }

  /** Takes the next line. It never throws: a line it cannot read is skipped. */
  feed(line) {
    try {
      const l = JSON.parse(line)
      if (l && typeof l === 'object' && typeof l.tin === 'number' && typeof l.tout === 'number') this.lines.push(l)
    } catch {
      // A line that is still being written, or broken.
    }
  }

  /** The looks of the conversation as steps: the growth of each, against the look before it that counts. */
  #steps() {
    const steps = []
    let prev
    let epoch = 0
    for (const l of this.lines) {
      if (prev && (l.tin < prev.tin || l.tout < prev.tout)) {
        if (!isReset(prev, l)) continue // A stale line, written after a newer one.
        epoch++
        prev = undefined
      }
      const din = num(l.tin) - num(prev?.tin)
      const dout = num(l.tout) - num(prev?.tout)
      prev = l
      if (din > 0 || dout > 0) steps.push({ l, din, dout, epoch })
    }
    return steps
  }

  result() {
    const steps = this.#steps()
    // What the conversation's looks settle about the input total: true when it counts cache tokens.
    let withCache
    for (const { l, din } of steps) {
      if (typeof l.cin !== 'number' || num(l.ccr) + num(l.ccw) === 0) continue
      if (num(l.cin) + num(l.ccr) + num(l.ccw) === din) withCache ??= true
      else if (num(l.cin) === din) withCache ??= false
    }
    const records = steps.map(({ l, din, dout, epoch }) => {
      const cin = num(l.cin)
      const ccr = num(l.ccr)
      const ccw = num(l.ccw)
      let input = din
      let read = 0
      let written = 0
      let est = false
      if (typeof l.cin !== 'number') est = din > 0
      else if (cin + ccr + ccw === din && withCache !== false) [input, read, written] = [cin, ccr, ccw]
      else if (cin === din && withCache !== true) [input, read, written] = [cin, ccr, ccw]
      else if (withCache === false) {
        // The total counts new input only: the growth is new input, and the cache reads come on top.
        est = true
        if (cin > 0) [read, written] = [Math.round((din * ccr) / cin), Math.round((din * ccw) / cin)]
      } else {
        // The total counts cache tokens, or nothing settled it: split the growth by the answer's share.
        est = true
        const all = cin + ccr + ccw
        if (all > 0) {
          read = Math.round((din * ccr) / all)
          written = Math.round((din * ccw) / all)
          input = din - read - written
        }
      }
      const ses = text(l.conv) ?? this.session
      const r = {
        s: 'antigravity', f: this.file, ses, cwd: text(l.cwd), br: text(l.br),
        ts: num(l.ts), id: `${ses}:${epoch}:${num(l.tin)}:${num(l.tout)}`, m: text(l.m), ef: text(l.ef),
        in: input, w5: written, w1: 0, cr: read, out: dout, th: 0, web: 0, tools: [], add: [], acct: accountOf(l),
      }
      if (est) r.est = 1
      return r
    })
    return { records, meta: {} }
  }
}
