// The Library's tutorials, for the sessions board's server (src/ui.mjs). Each lesson of the curriculum has an
// in-depth tutorial in src/library/lessons/<id>.md and more questions in <id>.questions.json.
//
// A tutorial file starts with a front matter between two lines of ---, with one "name: value" per line (id, title
// and minutes). A title holds a colon, so each line is split on its first ": " only, never read as YAML. Then come
// seven parts, each under a "## " heading, in this order: Why it matters, How it works, Walkthrough, Try it on your
// work, Common mistakes, Checklist, Going deeper. Inside a part the files use a small part of Markdown only: "### "
// headings, paragraphs, lists with "- " or "1. ", fenced code blocks with a language, `inline code`, **bold** and
// [links](https://...).
//
// The board turns that Markdown into HTML here, with its own small renderer for exactly that part of Markdown:
//   - every piece of text is escaped, so raw HTML in a file shows as text and never as a tag;
//   - a link becomes a link only to an https address, and opens in a new tab with rel noopener; any other link
//     (http, javascript:, a path) shows its words only;
//   - a fenced code block keeps its lines as they are, with a Copy button. A line inside it that starts with # or
//     ## is code, never a heading;
//   - anything else (a "# " or "#### " heading, a quote, a table) shows as plain text in a paragraph.
// The page shows that HTML as the server gave it. Nothing in a lesson file runs on the page.
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/** The seven parts of a tutorial, in order: [id, title]. The id is the part's address, /library/<lesson>#<id>. */
export const TUTORIAL_PARTS = Object.freeze([
  ['why-it-matters', 'Why it matters'],
  ['how-it-works', 'How it works'],
  ['walkthrough', 'Walkthrough'],
  ['try-it-on-your-work', 'Try it on your work'],
  ['common-mistakes', 'Common mistakes'],
  ['checklist', 'Checklist'],
  ['going-deeper', 'Going deeper'],
])
/** The languages a code block may name, with the word the page shows over it. */
export const CODE_LANGS = Object.freeze({ bash: 'Terminal', text: 'Text', json: 'JSON', markdown: 'Markdown', yaml: 'YAML' })

const ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
/** A link the page may open: https only, with no space, quote, angle bracket or backslash in it. */
const SAFE_URL = /^https:\/\/[^\s"'<>`\\]+$/
const FENCE = /^```([A-Za-z0-9_-]*)\s*$/
const FENCE_END = /^```\s*$/

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]))

/**
 * The front matter and the rest of a file: { meta, body }, `body` as a list of lines. Each line of the front
 * matter is split on its first ": " only, so a value may hold more colons. A file without a front matter gives an
 * empty `meta` and all its lines.
 */
export function frontMatter(text) {
  const lines = String(text ?? '').replace(/^﻿/, '').replace(/\r\n?/g, '\n').split('\n')
  const end = lines[0] === '---' ? lines.indexOf('---', 1) : -1
  if (end < 0) return { meta: {}, body: lines }
  const meta = {}
  for (const line of lines.slice(1, end)) {
    const at = line.indexOf(': ')
    if (at > 0) meta[line.slice(0, at).trim()] = line.slice(at + 2).trim()
  }
  return { meta, body: lines.slice(end + 1) }
}

// The place where a run of `n` backticks that opens at `from` ends, or -1.
function codeEnd(src, from, n) {
  for (let i = from; i < src.length;) {
    const j = src.indexOf('`', i)
    if (j < 0) return -1
    let k = j
    while (src[k] === '`') k++
    if (k - j === n) return j
    i = k
  }
  return -1
}
// The next "**" at or after `from` that is not inside inline code, or -1.
function boldEnd(src, from) {
  for (let i = from; i < src.length;) {
    if (src[i] === '`') {
      let n = 0
      while (src[i + n] === '`') n++
      const end = codeEnd(src, i + n, n)
      i = end < 0 ? i + n : end + n
      continue
    }
    if (src[i] === '*' && src[i + 1] === '*') return i
    i++
  }
  return -1
}
// A link at the start of a text: [words](address), with at most one level of parentheses in the address.
const LINK_AT = /^\[([^\]\n]+)\]\(([^()\s]*(?:\([^()\s]*\)[^()\s]*)*)\)/

/**
 * One line of text as HTML: `code`, **bold** and [words](https://...), with everything else escaped. A link to
 * anything but an https address shows its words only. Inside a link's words there is no other link.
 */
export function inlineHtml(src, { links = true } = {}) {
  src = String(src ?? '')
  let out = '', text = ''
  const flush = () => { out += esc(text); text = '' }
  for (let i = 0; i < src.length;) {
    const c = src[i]
    if (c === '`') {
      let n = 0
      while (src[i + n] === '`') n++
      const end = codeEnd(src, i + n, n)
      if (end >= 0) {
        flush()
        let code = src.slice(i + n, end)
        if (/^ .*[^ ].* $/.test(code)) code = code.slice(1, -1)
        out += `<code>${esc(code)}</code>`
        i = end + n
      } else { text += src.slice(i, i + n); i += n }
      continue
    }
    if (c === '*' && src[i + 1] === '*') {
      const end = boldEnd(src, i + 2)
      if (end > i + 2) {
        flush()
        out += `<strong>${inlineHtml(src.slice(i + 2, end), { links })}</strong>`
        i = end + 2
        continue
      }
    }
    if (c === '[' && links) {
      const m = LINK_AT.exec(src.slice(i))
      if (m) {
        flush()
        const words = inlineHtml(m[1], { links: false })
        out += SAFE_URL.test(m[2]) ? `<a href="${esc(m[2])}" target="_blank" rel="noopener noreferrer">${words}</a>` : words
        i += m[0].length
        continue
      }
    }
    text += c
    i++
  }
  flush()
  return out
}

/** A fenced code block: its language over it with a Copy button, and its lines as they are. */
export function codeBlock(code, lang) {
  const kind = Object.hasOwn(CODE_LANGS, lang) ? lang : 'text'
  return `<div class="lib-pre" data-lang="${kind}"><div class="lib-pre-head"><span>${CODE_LANGS[kind]}</span><button type="button" class="ghost lib-pre-copy" data-lib="copy-code" aria-label="Copy this ${esc(CODE_LANGS[kind].toLowerCase())} block">Copy</button></div><pre tabindex="0"><code>${esc(code)}</code></pre></div>`
}

/**
 * Lines of Markdown as HTML blocks: "## " and "### " headings (h3 and h4), paragraphs, lists and fenced code
 * blocks. A fence is found first, so nothing inside it is read as a heading or a list. A fence that is never closed
 * runs to the end.
 */
export function blocksHtml(lines) {
  const out = []
  let para = [], list = null
  const endPara = () => { if (para.length) out.push(`<p>${inlineHtml(para.join(' '))}</p>`); para = [] }
  const endList = () => {
    if (list) out.push(`<${list.tag}${list.start !== 1 ? ` start="${list.start}"` : ''}>${list.items.map((x) => `<li>${inlineHtml(x)}</li>`).join('')}</${list.tag}>`)
    list = null
  }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const fence = FENCE.exec(line)
    if (fence) {
      endPara(); endList()
      const code = []
      let j = i + 1
      while (j < lines.length && !FENCE_END.test(lines[j])) code.push(lines[j++])
      out.push(codeBlock(code.join('\n'), fence[1]))
      i = j
      continue
    }
    if (!line.trim()) { endPara(); endList(); continue }
    const h = /^(#{2,3}) +(.*\S)\s*$/.exec(line)
    if (h) { endPara(); endList(); out.push(h[1].length === 2 ? `<h3>${inlineHtml(h[2])}</h3>` : `<h4>${inlineHtml(h[2])}</h4>`); continue }
    const ul = /^[-*] +(.*)$/.exec(line), ol = /^(\d{1,3})\. +(.*)$/.exec(line)
    if (ul || ol) {
      endPara()
      const tag = ul ? 'ul' : 'ol'
      if (list && list.tag !== tag) endList()
      if (!list) list = { tag, start: ol ? Number(ol[1]) : 1, items: [] }
      list.items.push(ul ? ul[1] : ol[2])
      continue
    }
    // A line right under a list item goes on with that item.
    if (list) { list.items[list.items.length - 1] += ` ${line.trim()}`; continue }
    para.push(line.trim())
  }
  endPara(); endList()
  return out.join('\n')
}

/** A whole Markdown text as HTML, after its front matter. */
export function renderMarkdown(text) {
  return blocksHtml(frontMatter(text).body)
}

/** The parts of a body, split at each "## " heading outside a code block: [{ title, lines }]. Text before the first one is left out. */
export function splitParts(lines) {
  const parts = []
  let inFence = false, cur = null
  for (const line of lines) {
    if (inFence) { if (FENCE_END.test(line)) inFence = false }
    else if (FENCE.test(line)) inFence = true
    else {
      const h = /^## +(.*\S)\s*$/.exec(line)
      if (h) { cur = { title: h[1], lines: [] }; parts.push(cur); continue }
    }
    if (cur) cur.lines.push(line)
  }
  return parts
}

// The words of some lines, for the reading time of each part: fences and the marks of Markdown do not count.
const wordsIn = (lines) => lines.filter((l) => !FENCE.test(l) && !FENCE_END.test(l)).join(' ').replace(/[#*`[\]()]/g, ' ').split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'part'

/**
 * One tutorial file read: { id, title, minutes, words, parts: [{ id, title, words, minutes, html }] }. The parts
 * keep the file's order; a part's id is its place in TUTORIAL_PARTS, or its title as an id. A part's minutes are
 * its share of the tutorial's minutes by its words, at least 1. Throws a plain error when the front matter lacks an
 * id that matches `id`, a title or whole minutes.
 */
export function parseTutorial(text, id) {
  const { meta, body } = frontMatter(text)
  if (!meta.id || !ID.test(meta.id) || (id && meta.id !== id)) throw new Error(`${id || 'a tutorial'}: the front matter needs "id: ${id || '<lesson id>'}"`)
  const title = String(meta.title || '').trim()
  if (!title || title.length > 200) throw new Error(`${meta.id}: the front matter needs a title`)
  const minutes = Number(meta.minutes)
  if (!Number.isInteger(minutes) || minutes < 1 || minutes > 600) throw new Error(`${meta.id}: the front matter needs whole minutes`)
  const found = splitParts(body)
  const seen = new Set()
  const parts = found.map((p) => {
    let pid = TUTORIAL_PARTS.find(([, t]) => t === p.title)?.[0] || slug(p.title)
    while (seen.has(pid)) pid += '-more'
    seen.add(pid)
    return { id: pid, title: p.title, words: wordsIn(p.lines), html: blocksHtml(p.lines) }
  })
  const words = parts.reduce((n, p) => n + p.words, 0)
  for (const p of parts) p.minutes = Math.max(1, Math.round((minutes * p.words) / Math.max(1, words)))
  return { id: meta.id, title, minutes, words, parts }
}

/**
 * The more questions of a tutorial, from <id>.questions.json: each { id, ask, rubric } with a plain id, a question
 * and 1 to 6 short points. An entry that is not one is left out.
 */
export function parseQuestions(text) {
  let list
  try { list = JSON.parse(text) } catch { return [] }
  return (Array.isArray(list) ? list : []).filter((q) => q && typeof q.id === 'string' && ID.test(q.id) && q.id.length <= 64 && typeof q.ask === 'string' && q.ask.trim()
    && Array.isArray(q.rubric) && q.rubric.length >= 1 && q.rubric.length <= 6 && q.rubric.every((p) => typeof p === 'string' && p.trim()))
    .map((q) => ({ id: q.id, ask: q.ask.trim(), rubric: q.rubric.map((p) => p.trim()) }))
}

/**
 * Every tutorial in a folder, by lesson id: { ...parseTutorial, questions }. A file that cannot be read is left out,
 * so its lesson shows its short text only (a test reads every file).
 */
export function readTutorials(dir) {
  const out = new Map()
  let files = []
  try { files = readdirSync(dir) } catch { return out }
  for (const f of files.filter((x) => /^[a-z0-9-]+\.md$/.test(x)).sort()) {
    const id = f.slice(0, -3)
    try {
      const t = parseTutorial(readFileSync(join(dir, f), 'utf8'), id)
      const qfile = join(dir, `${id}.questions.json`)
      out.set(id, { ...t, questions: existsSync(qfile) ? parseQuestions(readFileSync(qfile, 'utf8')) : [] })
    } catch {}
  }
  return out
}

/**
 * The curriculum with its tutorials: each lesson that has one takes the tutorial's minutes, its parts' ids, titles
 * and minutes (`tutorial`, without the text), and its more questions (`deeper`, with their rubrics). A question of
 * the tutorial whose id the lesson's own questions use, or "explain", is left out, so each id is used once in a
 * lesson: the board keeps each answer by lesson and question. Only the lesson's own questions count for learned.
 */
export function withTutorials(curriculum, tutorials) {
  return {
    ...curriculum,
    tracks: (curriculum?.tracks || []).map((t) => ({
      ...t,
      lessons: (t.lessons || []).map((l) => {
        const tut = tutorials.get(l.id)
        if (!tut) return l
        const taken = new Set([...(l.questions || []).map((q) => q.id), 'explain'])
        const deeper = tut.questions.filter((q) => !taken.has(q.id) && taken.add(q.id))
        return { ...l, minutes: tut.minutes, tutorial: { minutes: tut.minutes, parts: tut.parts.map(({ id, title, minutes }) => ({ id, title, minutes })) }, deeper }
      }),
    })),
  }
}

/** One tutorial as the page reads it: { id, title, minutes, parts: [{ id, title, minutes, html }] }, or null. */
export function tutorialView(tutorials, id) {
  const t = tutorials.get(id)
  return t ? { id: t.id, title: t.title, minutes: t.minutes, parts: t.parts.map(({ id: pid, title, minutes, html }) => ({ id: pid, title, minutes, html })) } : null
}
