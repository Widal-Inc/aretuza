// Connect from the sessions board: the Library's "Connect to code.widal.com" button links this computer to
// the person's account on code.widal.com, as "aretuza board login" does, with the board's own server doing
// every step. The board's contract is docs/free-accounts.md in its repository, "Connect from the board".
//
//   1. The page asks its server to connect (POST /api/connect). The server asks the board for a device code,
//      with "via": "board", so the board's approval page says the Connect button asked and picks "Just me"
//      first. It opens the approval page in the browser, and gives the page the code the person sees and the
//      page's address. The device code stays in the server.
//   2. The server polls the board every few seconds, as the command does, until the person approves or
//      denies, or the code ends after 15 minutes. The page asks the server how it goes (GET /api/connect).
//   3. Once approved, the server saves the link in board.json in the tool's folder, exactly as the command
//      does (mode 600), and the Library's progress goes to the account at once. The token never reaches the
//      page: the page gets the person's name and the team, or "Just me".
//   4. Disconnect (POST /api/disconnect) tells the board, which stops taking the token, and deletes the
//      link on this computer, as "aretuza board logout" does.
// A page that closes while a code waits leaves nothing behind: the code ends on the board after 15 minutes.
import { boardHost, computerName, defaultAddress, isFree, logout, openBrowser, pollLink, readBoard, saveLink, startLink } from './board.mjs'

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
/** The states the page can read. */
export const STATES = ['idle', 'starting', 'waiting', 'connected', 'denied', 'expired', 'failed']

/**
 * The link that the Connect button runs, one at a time for the whole server. `open` opens a page in the
 * browser, `sleep` waits and `now` is the clock; a test stands in for them. `onLinked` runs once the link is
 * saved.
 */
export class BoardConnect {
  constructor({ open = openBrowser, sleep = wait, now = () => Date.now(), name = computerName(), onLinked = () => {} } = {}) {
    Object.assign(this, { open, sleep, now, name, onLinked })
    this.state = 'idle'
    this.link = null
    this.error = null
    this.saved = null
    // Each start counts up, so a loop from an earlier start that was cancelled ends at its next turn.
    this.turn = 0
    this.loop = null
  }

  /** What the page reads: the state, the code and the page to approve it on while it waits, and who connected. Never a token or the device code. */
  view() {
    let board
    try {
      board = boardHost(this.link?.url ?? defaultAddress())
    } catch {
      board = 'code.widal.com'
    }
    const v = { state: this.state, board }
    if (this.state === 'waiting' || this.state === 'starting') Object.assign(v, this.link ? { code: this.link.code, page: this.link.open, until: this.link.until } : {})
    if (this.state === 'connected' && this.saved) Object.assign(v, { name: this.saved.user ?? null, team: this.saved.team ?? null, free: isFree(this.saved) })
    if (this.error) v.error = this.error
    return v
  }

  /**
   * POST /api/connect: starts a link, or gives the one that waits already, so a second click shows the same
   * code. Answers once the board gave a code, or failed to.
   */
  async start() {
    if ((this.state === 'waiting' && this.link && this.now() < this.link.until) || this.state === 'starting') return this.view()
    const turn = ++this.turn
    Object.assign(this, { state: 'starting', link: null, error: null, saved: null })
    let link
    try {
      link = await startLink(defaultAddress(), { name: this.name, via: 'board' })
    } catch (e) {
      if (turn === this.turn) Object.assign(this, { state: 'failed', error: plainError(e) })
      return this.view()
    }
    if (turn !== this.turn) return this.view()
    Object.assign(this, { state: 'waiting', link })
    try {
      this.open(link.open)
    } catch {
      // The page shows the address too, with a button to open it.
    }
    this.loop = this.poll(turn).catch((e) => {
      if (turn === this.turn) Object.assign(this, { state: 'failed', error: plainError(e) })
    })
    return this.view()
  }

  /** Polls the board until the person approves or denies, the code ends, or a newer start or Cancel ends this one. */
  async poll(turn) {
    const link = this.link
    while (turn === this.turn) {
      if (this.now() > link.until) {
        Object.assign(this, { state: 'expired', link: null })
        return
      }
      await this.sleep(link.interval * 1000)
      if (turn !== this.turn) return
      let r
      try {
        r = await pollLink(link)
      } catch (e) {
        if (turn !== this.turn) return
        const state = e.reason === 'denied' ? 'denied' : e.reason === 'expired' ? 'expired' : 'failed'
        Object.assign(this, { state, link: null, error: state === 'failed' ? plainError(e) : null })
        return
      }
      if (turn !== this.turn) return
      if (r.answer) {
        const { board } = await saveLink(link.url, r.answer, this.name)
        Object.assign(this, { state: 'connected', link: null, saved: board })
        try {
          await this.onLinked(board)
        } catch {
          // The Library's sync tries again on its own.
        }
        return
      }
    }
  }

  /** POST /api/connect/cancel: stops waiting for the code. Nothing was saved, and the code ends on the board on its own. */
  cancel() {
    this.turn++
    Object.assign(this, { state: 'idle', link: null, error: null })
    return this.view()
  }

  /** POST /api/disconnect: tells the board, deletes the link on this computer, and says what happened in one line. */
  async disconnect() {
    this.turn++
    Object.assign(this, { state: 'idle', link: null, error: null, saved: null })
    const linked = !!readBoard()
    const said = await logout()
    return { ...this.view(), linked, said }
  }
}

/** An error in one plain line for the page. */
function plainError(e) {
  return String(e?.message ?? 'Something went wrong.').replace(/\s+/g, ' ').slice(0, 300)
}
