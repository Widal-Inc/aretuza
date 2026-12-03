// What the buttons of a pull request do, on the tower's floor and on the /prs page alike. Every change on GitHub
// goes through the board's server, which runs the person's own `gh`; a merge, a close and a message typed into a
// session's tab first ask in the page's own dialog (confirm.js), never in a window of the browser. The dialog of a
// message shows the exact text that is typed. Each action is written in the decision log by the server.
import { askToConfirm } from './confirm.js'
import { METHOD_WORDS, noticeOf, prName } from './prs-view.js'

export async function post(path, data) {
  const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
  const j = await r.json()
  if (!r.ok) throw new Error(j.error || 'failed')
  return j
}
/** The folder a class summoned for a pull request works in: its session's, else that of a session on the same repository. */
export function folderFor(p, sessions = []) {
  if (p.owner?.cwd) return p.owner.cwd
  return (sessions || []).find((s) => !s.hub && s.repo === p.repo && s.cwd)?.cwd || null
}
/** The merge method picked next to the button, else the repository's first. */
const methodOf = (el, p) => {
  const v = el.closest('.pr-with')?.querySelector('[data-pr-method]')?.value
  return (p.methods || []).includes(v) ? v : (p.methods || ['merge'])[0]
}
const reviewerOf = (el, p) => el.closest('.pr-with')?.querySelector('[data-pr-reviewer]')?.value || (p.reviewers || [])[0] || ''

/** The question before a merge: the repository, the number, the title, the method and the commit. */
export function mergeQuestion(p, method) {
  return {
    title: `Merge ${prName(p)}?`,
    lead: `${p.repo}, pull request ${p.number}: “${p.title}”, ${p.branch || 'its branch'} into ${p.base || 'its base'}, with ${METHOD_WORDS[method] || method}.`,
    note: `The board asks GitHub again first, and merges only when it can still be merged, its checks are green, and its newest commit is still ${String(p.head || '').slice(0, 7) || 'the one shown'}. No session merges it on its own.`,
    yes: `Merge with ${method}`,
  }
}
/** The question before a close. */
export function closeQuestion(p) {
  return { title: `Close ${prName(p)}?`, lead: `${p.repo}, pull request ${p.number}: “${p.title}”. It is closed on GitHub without a merge. Its branch stays, and it can be opened again there.`, yes: 'Close it', no: 'Keep it open', danger: true }
}
/** The question before a message is typed into a session's tab, with the exact text. */
export function tellQuestion(p, m) {
  return { title: `Send this to ${m.session.name}?`, lead: `About ${prName(p)}. It is typed into its ${m.session.app || 'terminal'} tab and sent with Return, and written in the decision log.`, text: m.text, textLabel: 'The exact text it gets', yes: 'Send it' }
}

/**
 * Runs the action of a button with data-pr-act and data-pr. `ctx` gives find(key) for the pull request as the page
 * shows it, sessions(), toast(text, bad), refresh(), and summon(options) to open the Summon dialog.
 */
export async function prAction(el, ctx) {
  const key = el.dataset.pr
  const act = el.dataset.prAct
  const p = ctx.find(key)
  if (!p) return ctx.toast('That pull request is not on the board any more.', true)
  const run = async (body, done) => {
    el.disabled = true
    try { await post('/api/prs/action', { key, ...body }); ctx.toast(done); ctx.refresh() } catch (e) { ctx.toast(e.message, true) } finally { el.disabled = false }
  }
  if (act === 'tell') {
    let m
    try { m = await post('/api/prs/message', { key }) } catch (e) { return ctx.toast(e.message, true) }
    if (!(await askToConfirm(tellQuestion(p, m)))) return
    return run({ action: 'tell', text: m.text }, `Sent to ${m.session.name}`)
  }
  if (act === 'merge') {
    const method = methodOf(el, p)
    if (!(await askToConfirm(mergeQuestion(p, method)))) return
    return run({ action: 'merge', method, head: p.head }, `Merged ${prName(p)}`)
  }
  if (act === 'review') {
    const who = reviewerOf(el, p)
    if (!who) return ctx.toast('Nobody reviewed in this repository lately, so the board has nobody to offer. Ask on GitHub.', true)
    return run({ action: 'review', reviewer: who }, `Asked ${who} to review ${prName(p)}`)
  }
  if (act === 'rerun') return run({ action: 'rerun' }, `The failed checks of ${prName(p)} run again`)
  if (act === 'ready') return run({ action: 'ready' }, `${prName(p)} is ready for review`)
  if (act === 'close') {
    if (!(await askToConfirm(closeQuestion(p)))) return
    return run({ action: 'close' }, `Closed ${prName(p)}`)
  }
  const target = p.owner && !p.owner.hub ? p.owner.id : null
  const dir = folderFor(p, ctx.sessions?.())
  if (act === 'summon-judge') return ctx.summon({ cls: 'judge', target, dir, inputs: { pr: p.url }, fromPr: key })
  if (act === 'summon-builder') {
    // The Builder gets what to fix as its report: the same text as Tell the session.
    let report = `${prName(p)}: ${p.job?.why || ''}`
    if (p.owner) { try { report = (await post('/api/prs/message', { key })).text } catch {} }
    return ctx.summon({ cls: 'builder', target, dir, inputs: { report }, fromPr: key })
  }
}

/**
 * Shows a browser notice for each pull request that started to need the person, once: the newest one notified is
 * kept in this browser, so the tower and the /prs page never both notify. A first look notifies only what came in
 * the last two minutes. A click brings the board to the front at that pull request.
 */
export function notifyPrEvents(events, { enabled = false, now = Date.now() } = {}) {
  let last = null
  try { last = Number(localStorage.getItem('pr-notified-at')) || null } catch {}
  const from = last ?? now - 120e3
  const fresh = (events || []).filter((e) => e.at > from)
  if (!fresh.length) return []
  try { localStorage.setItem('pr-notified-at', String(Math.max(...fresh.map((e) => e.at)))) } catch {}
  if (!enabled || typeof Notification === 'undefined' || Notification.permission !== 'granted') return []
  return fresh.slice(-3).map((e) => {
    const n = noticeOf(e)
    const note = new Notification(n.title, { body: n.body, tag: n.tag })
    note.onclick = () => { window.focus(); location.href = `/prs#pr-${String(e.key).replace(/[^A-Za-z0-9]+/g, '-')}` }
    return note
  })
}
