// A session that waits in a dialog of its own: above all a permission prompt, where Claude Code asks before it runs a
// command, edits a file or uses a tool. The server reads it from the session's file (status "waiting") and the call
// from its log (s.permission: { id, tool, command, description, path, url, at }); another dialog has only its words
// (s.waiting). The board shows the exact command, and offers Allow once, which answers "1. Yes" in its tab for this
// one call after the board's own confirm. Refusing it, allowing it for good, or switching to auto mode stays in the
// tab: those change settings or ask for words. Plain functions and markup, shared by the decision board, the details
// panel and the Needs you dialog. Everything a session wrote is escaped, never shown as markup.
import { ago, esc } from './dom.js'
import { canType, whyNoTyping } from './reply.js'

/** What the call waits for, in a few words: "run a command", "edit a file" or "use WebFetch". */
export function permissionWhat(p) {
  if (!p) return ''
  if (p.command != null) return 'run a command'
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(p.tool)) return 'edit a file'
  return `use ${p.tool || 'a tool'}`
}
/** The short line of a card: "Waits for your OK to run: npm install" or the words of another dialog. */
export function permissionLine(s) {
  const p = s?.permission
  if (p) {
    const what = p.description || p.command || p.path || p.url || p.tool
    return `Waits for your OK to ${permissionWhat(p).replace(/ a (command|file)$/, '')}: ${String(what || '').replace(/\s+/g, ' ').slice(0, 160)}`
  }
  return s?.waiting ? `Waits in its tab: ${s.waiting}` : ''
}
/** One item on the decision board and in the counts: a session waits in a dialog. */
export const waitsInDialog = (s) => !!s && !s.hub && s.state === 'asks' && !!(s.permission || s.waiting)

/** The block that shows the call and its answers. `where` names the place, for the buttons' keys. */
export function permissionBlock(s, where = 'panel') {
  const p = s?.permission
  if (!waitsInDialog(s)) return ''
  const id = esc(s.id)
  const goTab = s.terminal ? `<button type="button" data-act="focus" data-id="${id}">Go to tab</button>` : ''
  if (!p) {
    return `<section class="perm" aria-label="It waits in its tab">
      <p class="perm-head"><b>It waits in its tab:</b> ${esc(s.waiting)}</p>
      <div class="perm-acts">${goTab}</div>
      <p class="perm-note">Answer it there. The board does not answer this kind of question.</p>
    </section>`
  }
  const detail = p.command != null ? `<pre class="perm-cmd" tabindex="0" aria-label="The command">${esc(p.command)}</pre>`
    : p.path ? `<p class="perm-path"><code>${esc(String(p.path).replace(/^\/Users\/[^/]+/, '~'))}</code></p>`
    : p.url ? `<p class="perm-path"><code>${esc(p.url)}</code></p>` : ''
  const allow = canType(s) ? `<button type="button" class="primary" data-act="allow" data-id="${id}" data-call="${esc(p.id)}" data-where="${esc(where)}">Allow once</button>` : ''
  const why = whyNoTyping(s)
  return `<section class="perm" aria-label="It waits for your OK">
      <p class="perm-head"><b>It waits for your OK to ${esc(permissionWhat(p))}</b>${s.since ? ` <span class="perm-when">${esc(ago(s.since))}</span>` : ''}</p>
      ${p.description ? `<p class="perm-why">${esc(p.description)}</p>` : ''}
      ${detail}
      <div class="perm-acts">${allow}${goTab}</div>
      <p class="perm-note">${allow ? 'Allow once answers "1. Yes" in its tab, for this call only. To refuse it, or to allow it for good, answer in the tab.' : esc(why || 'Answer it in its tab.')}</p>
    </section>`
}
/** What the confirm before Allow once says. */
export function allowQuestion(s, name) {
  const p = s.permission
  return {
    title: `Allow ${name} to ${permissionWhat(p)}?`,
    lead: `The board presses 1, "Yes", in its ${s.terminal?.app || 'terminal'} tab, for this one call. It checks first that the session still waits for exactly this call.`,
    text: p.command ?? p.path ?? p.url ?? p.tool,
    textLabel: p.command != null ? 'The command it runs' : 'What it does',
    note: 'The decision log keeps it as allowed once.',
    yes: 'Allow once',
  }
}
