// One top-level key in Codex's config.toml: read it, set it, or take it out, and leave every other
// line of the file as it was.
//
// Codex keeps its user settings in $CODEX_HOME/config.toml (~/.codex/config.toml without
// CODEX_HOME). A person writes that file by hand, and Codex itself writes to it too (a model picked
// with /model, the trust of a folder, the review of a hook), keeping the rest of the file as it is.
// So Aretuza.Code changes one line, and never writes the file anew from a parsed copy: comments,
// order and spacing stay.
//
// A top-level key has to stand before the first table header ("[name]" or "[[name]]"). To find the
// headers, the text is read with the states that TOML has: strings on one line ("..." and '...'),
// strings over more lines ("""...""" and '''...'''), comments, and lists or inline tables that run
// over more lines. A line that starts inside one of those is never a header and never a key.
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { backup, replaceFile } from './install.mjs'
import { codexDir } from './paths.mjs'

/** Codex's own config file. */
export const codexConfigFile = () => join(codexDir(), 'config.toml')

/** Is Codex on this computer? Its folder is made on its first start. */
export const codexThere = () => existsSync(codexDir())

const BARE = /^[A-Za-z0-9_-]+/
const BASIC_KEY = /^"((?:[^"\\]|\\.)*)"/
const LITERAL_KEY = /^'([^']*)'/

/**
 * The key at the start of a line, as its parts: `tool_output_token_limit` gives
 * ["tool_output_token_limit"], `a."b.c"` gives ["a", "b.c"]. Also the rest of the line after "=".
 * Undefined when the line does not start with a key and "=".
 */
function keyOf(line) {
  let rest = line.trimStart()
  const parts = []
  for (;;) {
    const m = BARE.exec(rest) ?? BASIC_KEY.exec(rest) ?? LITERAL_KEY.exec(rest)
    if (!m) return undefined
    parts.push(m[1] ?? m[0])
    rest = rest.slice(m[0].length).trimStart()
    if (rest.startsWith('.')) {
      rest = rest.slice(1).trimStart()
      continue
    }
    if (!rest.startsWith('=')) return undefined
    return { parts, value: rest.slice(1) }
  }
}

/**
 * The lines of a TOML text, each with what it is: `{ text, kind, key }`. The kind is "header" (a
 * table header), "key" (the start of a key and its value at the top of a line), "more" (a line
 * inside a value that started on an earlier line), or "other" (nothing, or a comment). `key` holds
 * the parts of the key of a "key" line. Also `header`, the index of the first header (-1 when there
 * is none), and `lastTop`, the index of the line on which the last value before that header ends
 * (-1 when there is none). A line keeps its "\r" when the file has Windows line ends.
 */
export function tomlLines(text) {
  const lines = text.split('\n').map((t) => ({ text: t, kind: 'other' }))
  let mode = '' // '', '"', "'", '"""' or "'''"
  let depth = 0 // open "[" and "{" inside a value
  let inValue = false
  let header = -1
  let lastTop = -1
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const open = mode === '' && depth === 0
    const t = line.text.replace(/\r$/, '')
    const lead = t.trimStart()
    if (!open) line.kind = 'more'
    else if (lead.startsWith('[')) {
      line.kind = 'header'
      if (header < 0) header = i
      // A header has no value: the brackets are its name, read no further.
      inValue = false
      continue
    } else if (lead && !lead.startsWith('#')) {
      const k = keyOf(t)
      if (k) {
        line.kind = 'key'
        line.key = k.parts
        inValue = true
      }
    }
    // The characters of the line: where strings, comments, lists and inline tables open and close.
    // The key itself holds no "[" or "{" outside quotes, so the whole line can be read.
    for (let j = 0; j < t.length; j++) {
      const c = t[j]
      if (mode === '"') {
        if (c === '\\') j++
        else if (c === '"') mode = ''
      } else if (mode === "'") {
        if (c === "'") mode = ''
      } else if (mode === '"""' || mode === "'''") {
        if (mode === '"""' && c === '\\') j++
        else if (t.startsWith(mode, j)) {
          // A closing quote can come with up to two more quotes before it, which belong to the text.
          let end = j + 3
          while (end < t.length && end < j + 5 && t[end] === mode[0]) end++
          j = end - 1
          mode = ''
        }
      } else if (c === '#') break
      else if (c === '"' || c === "'") {
        const three = c.repeat(3)
        if (t.startsWith(three, j)) {
          mode = three
          j += 2
        } else mode = c
      } else if (c === '[' || c === '{') depth++
      else if ((c === ']' || c === '}') && depth > 0) depth--
    }
    // A string on one line ends with the line, also when its closing quote is missing.
    if (mode === '"' || mode === "'") mode = ''
    if (inValue && mode === '' && depth === 0) {
      if (header < 0) lastTop = i
      inValue = false
    }
  }
  // A key after the first header belongs to that table, not to the top.
  for (const [i, line] of lines.entries()) if (header >= 0 && i > header && line.kind === 'key') line.table = true
  return { lines, header, lastTop }
}

/** The lines of a top-level key that is exactly `key` (no dots), as indexes. */
const topLines = (parsed, key) => parsed.lines.flatMap((l, i) => (l.kind === 'key' && !l.table && l.key.length === 1 && l.key[0] === key ? [i] : []))

/** The value of a line of a key, without a comment after it and without spaces. */
const valueText = (line) => {
  const k = keyOf(line.text.replace(/\r$/, ''))
  return k ? k.value.replace(/#.*$/, '').trim() : ''
}

/** A whole number in TOML's decimal form (digits, with "_" between them), or undefined. */
const wholeNumber = (text) => (/^\+?\d+(_\d+)*$/.test(text) ? Number(text.replace(/[+_]/g, '')) : undefined)

/**
 * The value of a top-level key of a TOML text: `{ found, value, text }`. `value` is a number when the
 * value is a whole number, else undefined, and `text` is the value as it is written. A key that is
 * written twice fails: Codex does not read such a file.
 */
export function topValue(text, key) {
  const parsed = tomlLines(text)
  const at = topLines(parsed, key)
  if (at.length > 1) throw new Error(`"${key}" is written ${at.length} times at the top of the file, so Aretuza.Code does not change it. Codex does not read a file with a key written twice.`)
  if (!at.length) return { found: false }
  const raw = valueText(parsed.lines[at[0]])
  return { found: true, value: wholeNumber(raw), text: raw }
}

/**
 * The text with one top-level key set to a whole number, or taken out when `value` is undefined.
 * Every other line stays as it was. A line that was there keeps its spaces and its comment, and only
 * its value changes. A new line goes after the last value at the top, before the first table header;
 * with neither, it goes at the start of the file (or at its end, when the file holds no table).
 * `note` is a comment for a new line. Returns the text as it was when there is nothing to change.
 */
export function setTop(text, key, value, { note } = {}) {
  const parsed = tomlLines(text)
  const found = topLines(parsed, key)
  if (found.length > 1) throw new Error(`"${key}" is written ${found.length} times at the top of the file, so Aretuza.Code does not change it. Codex does not read a file with a key written twice.`)
  const lines = parsed.lines.map((l) => l.text)
  const cr = text.includes('\r\n') ? '\r' : ''
  if (found.length) {
    const i = found[0]
    if (value === undefined) {
      lines.splice(i, 1)
      return lines.join('\n')
    }
    const line = lines[i].replace(/\r$/, '')
    const eq = line.indexOf('=')
    const after = line.slice(eq + 1)
    // The value there is a whole number (setCodexValue checks that first), so a "#" after it starts its comment.
    const comment = /\s+#.*$/.exec(after)?.[0] ?? ''
    const space = /^\s*/.exec(after)[0] || ' '
    lines[i] = `${line.slice(0, eq + 1)}${space}${value}${comment}${cr}`
    return lines.join('\n')
  }
  if (value === undefined) return text
  const line = `${key} = ${value}${note ? `  # ${note}` : ''}${cr}`
  // A table and no value at the top: the line goes first, with an empty line before the table.
  if (parsed.lastTop < 0 && parsed.header >= 0) {
    lines.splice(0, 0, line, cr)
    return lines.join('\n')
  }
  // After the last value at the top, or with no table at the end, before the file's last line end.
  const at = parsed.lastTop >= 0 ? parsed.lastTop + 1 : lines.at(-1).replace(/\r$/, '') === '' ? lines.length - 1 : lines.length
  // A file that ends without a line end gets one after the new line.
  if (at === lines.length) lines.push(line, '')
  else lines.splice(at, 0, line)
  return lines.join('\n')
}

/** The text of Codex's config file, or '' when there is none. */
const configText = () => (existsSync(codexConfigFile()) ? readFileSync(codexConfigFile(), 'utf8') : '')

/** The value of a top-level key in Codex's config file, as `topValue` gives it. */
export const codexValue = (key) => topValue(configText(), key)

/**
 * Sets a top-level key in Codex's config file to a whole number, or takes it out (`value`
 * undefined). The file is copied to this tool's backup folder first, and then replaced as a whole.
 * A missing file is made, and so is Codex's folder. Returns the number that was there before, or
 * undefined. A value before that is not a whole number fails, and nothing is changed: Codex reads
 * only a whole number there, and the person has to look at it.
 */
export function setCodexValue(key, value, { note } = {}) {
  const file = codexConfigFile()
  const text = configText()
  const before = topValue(text, key)
  if (before.found && before.value === undefined) throw new Error(`"${key}" in ${file} is ${before.text}, which is not a whole number, so Aretuza.Code does not change it.`)
  const next = setTop(text, key, value, { note })
  if (next !== text) {
    if (existsSync(file)) backup(file, 'codex-config', '.toml')
    else mkdirSync(dirname(file), { recursive: true })
    replaceFile(file, next)
  }
  return before.value
}
