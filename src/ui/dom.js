// Small helpers that the board's page and its Library share: text as HTML, a rewrite of a part of the page
// that keeps where the person was in it, and markdown shown as readable text. Everything a session or a
// file wrote is escaped first, so no tag of its own gets through.

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/** Writes on the top bar's Pull requests link how many pull requests need the person; none shows no number. */
export function markPrCount(n) {
  const b = typeof document === 'undefined' ? null : document.querySelector('#prs-open b')
  if (!b) return
  const k = Number(n) > 0 ? Math.round(Number(n)) : 0
  b.textContent = k ? String(k) : ''
  b.hidden = !k
}

/** How long ago a time was, in short words: "just now", "12 min", "3 h 5 min", "2 d 4 h". */
export function ago(ms) {
  if (!ms) return ''
  const m = Math.max(0, Math.round((Date.now() - ms) / 60e3))
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} h ${m % 60} min`
  return `${Math.floor(h / 24)} d ${h % 24} h`
}
/** The same with "ago": "just now", "12 min ago". Never "just now ago". */
export function agoText(ms) {
  const a = ago(ms)
  return !a || a === 'just now' ? a : `${a} ago`
}

// The attributes that name a button or a field again after a rewrite, so the focus can go back to it.
const NAMES = ['data-act', 'data-id', 'data-tab', 'data-ask', 'data-sid', 'data-key', 'data-where', 'data-choice', 'data-fill', 'data-lib', 'data-lib-view', 'data-lesson', 'data-shelf', 'data-close', 'data-video']
function focusName(root) {
  const a = typeof document === 'undefined' ? null : document.activeElement
  if (!a || a === root || !root.contains(a)) return null
  if (a.id) return `#${CSS.escape(a.id)}`
  const parts = NAMES.filter((k) => a.hasAttribute(k)).map((k) => `[${k}="${CSS.escape(a.getAttribute(k))}"]`)
  return parts.length ? a.tagName.toLowerCase() + parts.join('') : null
}

/**
 * Runs `write`, which replaces what is inside `root`, and keeps what the person had there: how far each box
 * with a data-scroll name was scrolled, which <details data-open-key> were open, and the focus.
 */
export function keep(root, write) {
  const scrolled = new Map([...root.querySelectorAll('[data-scroll]')].map((x) => [x.dataset.scroll, x.scrollTop]))
  const opened = new Map([...root.querySelectorAll('details[data-open-key]')].map((x) => [x.dataset.openKey, x.open]))
  const focus = focusName(root)
  write()
  for (const x of root.querySelectorAll('details[data-open-key]')) if (opened.has(x.dataset.openKey)) x.open = opened.get(x.dataset.openKey)
  for (const x of root.querySelectorAll('[data-scroll]')) if (scrolled.get(x.dataset.scroll)) x.scrollTop = scrolled.get(x.dataset.scroll)
  if (focus) root.querySelector(focus)?.focus({ preventScroll: true })
}

// ---- markdown as readable text: headings, paragraphs, lists, quotes, code, tables and links. The text is
// escaped first; only a link to an http or https address becomes a link, and it opens in a new tab.
const LINK = (url, text) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${text}</a>`
function inline(text) {
  const codes = []
  let t = esc(text).replace(/`([^`]+)`/g, (m, c) => `\u0000${codes.push(c) - 1}\u0000`)
  t = t.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (m, label, url) => LINK(url, label))
  t = t.replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (m, before, url) => {
    const tail = url.match(/[.,;:!?]+$/)?.[0] || ''
    const bare = tail ? url.slice(0, -tail.length) : url
    return `${before}${LINK(bare, bare)}${tail}`
  })
  t = t.replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>').replace(/(^|[\s(])\*([^*\s][^*]*)\*(?=[\s).,;:!?]|$)/g, '$1<i>$2</i>')
  return t.replace(/\u0000(\d+)\u0000/g, (m, i) => `<code>${codes[Number(i)]}</code>`)
}
const LIST = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/
const cells = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim())

/** Markdown as HTML that shows it as readable text. */
export function mdToHtml(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n')
  const out = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) { i++; continue }
    const fence = line.match(/^\s*(```|~~~)/)
    if (fence) {
      const body = []
      i++
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++])
      i++
      out.push(`<pre class="md-code"><code>${esc(body.join('\n'))}</code></pre>`)
      continue
    }
    const head = line.match(/^\s*(#{1,6})\s+(.*?)\s*#*\s*$/)
    if (head) { const n = Math.min(6, head[1].length + 2); out.push(`<h${n} class="md-h">${inline(head[2])}</h${n}>`); i++; continue }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push('<hr>'); i++; continue }
    if (/^\s*>/.test(line)) {
      const body = []
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''))
      out.push(`<blockquote>${mdToHtml(body.join('\n'))}</blockquote>`)
      continue
    }
    if (/^\s*\|/.test(line) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || '')) {
      const top = cells(line)
      i += 2
      const rows = []
      while (i < lines.length && /^\s*\|/.test(lines[i])) rows.push(cells(lines[i++]))
      out.push(`<div class="md-table"><table><thead><tr>${top.map((c) => `<th>${inline(c)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${inline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`)
      continue
    }
    if (LIST.test(line)) {
      const stack = []
      let html = ''
      while (i < lines.length) {
        const m = lines[i].match(LIST)
        if (!m) {
          // A line indented under an item goes on with that item.
          if (stack.length && lines[i].trim() && /^\s{2,}/.test(lines[i]) && !LIST.test(lines[i])) { html += `<br>${inline(lines[i].trim())}`; i++; continue }
          break
        }
        const indent = m[1].replace(/\t/g, '  ').length
        const tag = /\d/.test(m[2]) ? 'ol' : 'ul'
        if (!stack.length || indent > stack.at(-1).indent) { html += `<${tag}><li>`; stack.push({ indent, tag }) }
        else {
          while (stack.length > 1 && indent < stack.at(-1).indent) html += `</li></${stack.pop().tag}>`
          html += '</li><li>'
        }
        html += inline(m[3])
        i++
      }
      while (stack.length) html += `</li></${stack.pop().tag}>`
      out.push(html)
      continue
    }
    const para = []
    while (i < lines.length && lines[i].trim() && !LIST.test(lines[i]) && !/^\s*(#{1,6}\s|>|```|~~~)/.test(lines[i]) && !(/^\s*\|/.test(lines[i]) && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] || ''))) para.push(lines[i++].trim())
    if (!para.length) { out.push(`<p>${inline(lines[i++].trim())}</p>`); continue }
    out.push(`<p>${para.map(inline).join('<br>')}</p>`)
  }
  return out.join('\n')
}
