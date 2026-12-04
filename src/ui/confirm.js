// Asks the person to confirm inside the page: one small dialog of our own, never a window of the browser.
// The board never calls the browser's own confirm, alert or prompt (a test checks that), because those
// windows block the whole page, cannot be styled, and some browsers stop showing them after a few.
//
// The dialog says what will happen and, when the board is about to type into a session's tab, shows the
// exact text that will be typed. The focus stays inside it (Tab and Shift-Tab go round its buttons), Esc
// and a click outside it cancel, Enter confirms (a fresh press, never a held key), and the focus goes back
// to where it was. Only one is open at a time: a new question answers the open one with "no" first.
import { esc } from './dom.js'

let current = null

function dialog() {
  let d = document.getElementById('confirm-dialog')
  if (!d) {
    d = document.createElement('dialog')
    d.id = 'confirm-dialog'
    d.className = 'confirm-sheet'
    d.setAttribute('role', 'alertdialog')
    d.setAttribute('aria-labelledby', 'confirm-title')
    d.setAttribute('aria-describedby', 'confirm-lead')
    document.body.append(d)
  }
  return d
}
const focusable = (d) => [...d.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((x) => !x.disabled && x.offsetParent !== null)

/**
 * The inside of the dialog, as markup. Everything given is shown as text. `texts` shows more than one exact text,
 * each under its own label ([{ label, text }]), such as the title and the text of a ticket.
 */
export function confirmHtml({ title, lead = '', text = null, textLabel = 'The exact text', texts = [], note = '', yes = 'Confirm', no = 'Cancel', danger = false } = {}) {
  const blocks = [...(text == null ? [] : [{ label: textLabel, text }]), ...(Array.isArray(texts) ? texts : [])]
  return `<div class="confirm-in">
    <h2 id="confirm-title">${esc(title)}</h2>
    ${lead ? `<p id="confirm-lead" class="confirm-lead">${esc(lead)}</p>` : '<p id="confirm-lead" hidden></p>'}
    ${blocks.map((b) => `<p class="confirm-label">${esc(b.label)}</p><pre class="confirm-text" tabindex="0">${esc(b.text)}</pre>`).join('')}
    ${note ? `<p class="confirm-note">${esc(note)}</p>` : ''}
    <div class="confirm-acts">
      <button type="button" class="ghost" data-confirm="no">${esc(no)}</button>
      <button type="button" class="${danger ? 'danger' : 'primary'}" data-confirm="yes">${esc(yes)}</button>
    </div>
  </div>`
}

/**
 * Shows the question and gives true when the person confirms, false when they cancel.
 * `title` is the question in a few words, `lead` says what happens, `text` is the exact text that will be
 * typed or sent (shown as it is), `texts` more such texts with their labels, `note` is a line under them, `yes`
 * and `no` name the two buttons, `danger` paints the confirm button red, for an action that ends something, and
 * `wide` makes the dialog wider, for a long text such as a ticket.
 */
export function askToConfirm(options = {}) {
  if (current) current.finish(false)
  const d = dialog()
  const from = document.activeElement
  d.innerHTML = confirmHtml(options)
  d.classList.toggle('confirm-wide', !!options.wide)
  return new Promise((resolve) => {
    const me = {}
    const finish = (ok) => {
      if (current !== me) return
      current = null
      d.removeEventListener('click', onClick)
      d.removeEventListener('keydown', onKey)
      d.removeEventListener('cancel', onCancel)
      if (d.open) d.close()
      if (from?.isConnected) from.focus?.({ preventScroll: true })
      resolve(ok)
    }
    me.finish = finish
    current = me
    // Clicks and keys inside the dialog belong to it alone: the page's own keys (g, m, the arrows) and its
    // click handlers never see them.
    const onClick = (e) => {
      e.stopPropagation()
      if (e.target === d) return finish(false) // the backdrop
      const b = e.target.closest('[data-confirm]')
      if (b) finish(b.dataset.confirm === 'yes')
    }
    const onKey = (e) => {
      e.stopPropagation()
      if (e.key === 'Escape') { e.preventDefault(); return finish(false) }
      if (e.key === 'Enter' && !e.isComposing) {
        // Enter on the Cancel button cancels; anywhere else it confirms. A held key never confirms: the Enter (or
        // Shift Enter) that sent a form may still repeat when this dialog opens.
        e.preventDefault()
        if (e.repeat) return
        return finish(e.target.closest?.('[data-confirm="no"]') ? false : true)
      }
      if (e.key === 'Tab') {
        const list = focusable(d)
        if (!list.length) return
        const i = list.indexOf(document.activeElement)
        const next = e.shiftKey ? (i <= 0 ? list.length - 1 : i - 1) : (i === list.length - 1 ? 0 : i + 1)
        e.preventDefault()
        list[next].focus()
      }
    }
    const onCancel = (e) => { e.preventDefault(); finish(false) }
    d.addEventListener('click', onClick)
    d.addEventListener('keydown', onKey)
    d.addEventListener('cancel', onCancel)
    if (!d.open) d.showModal()
    d.querySelector('[data-confirm="yes"]')?.focus({ preventScroll: true })
  })
}

/** Whether the dialog is open now: the page holds its own keys back while it is. */
export const confirmOpen = () => !!current
