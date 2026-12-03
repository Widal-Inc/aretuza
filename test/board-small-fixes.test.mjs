// Two small faults the 0.7.0 recording showed: "split off just now ago" for a time under a minute old, and the
// Motion choice running out of the top bar's Settings menu (with the bar itself pushing Settings past the window's
// edge between a phone and a wide window). The layout was measured in a browser at 375 to 1300 pixels; these tests
// keep the rules that fixed it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { ago, agoText } from '../src/ui/dom.js'

const UI = join(import.meta.dirname, '..', 'src', 'ui')
const read = (f) => readFileSync(join(UI, f), 'utf8')

test('a time under a minute old reads "just now", never "just now ago"', () => {
  const now = Date.now()
  assert.equal(agoText(now), 'just now')
  assert.equal(agoText(now - 20e3), 'just now')
  assert.equal(agoText(now - 5 * 60e3), '5 min ago')
  assert.equal(agoText(now - 3 * 3600e3), '3 h 0 min ago')
  assert.equal(agoText(0), '')
  assert.equal(agoText(null), '')
  assert.equal(ago(now), 'just now')
})

test('no page of the board adds "ago" after the short time itself', () => {
  for (const f of readdirSync(UI).filter((n) => n.endsWith('.js'))) {
    const src = read(f)
    assert.doesNotMatch(src, /ago\([^()]*\)\)?\}\s*ago/, `${f} adds "ago" after ago(): use agoText`)
    if (f !== 'dom.js') assert.doesNotMatch(src, /=== 'just now' \? a : `\$\{a\} ago`/, `${f} has its own copy of agoText`)
  }
  assert.match(read('app.js'), /split off \$\{esc\(agoText\(t\.split\.at\)\)\}/)
})

test('the Settings menu keeps every choice inside it, and the top bar keeps Settings inside the window', () => {
  const css = read('tower.css')
  assert.match(css, /\.settings-menu \{[^}]*width: 340px; max-width: calc\(100vw - 32px\)/)
  assert.match(css, /\.settings-menu \.set-row \{ flex-wrap: wrap;/)
  assert.match(css, /\.settings-menu \.set-row select \{ min-width: 0; max-width: 100%; \}/)
  const mid = css.match(/@media \(min-width: 761px\) and \(max-width: 1020px\) \{([^}]*\}){4}/)?.[0]
  assert.ok(mid, 'a rule for the widths between a phone and a wide window')
  assert.match(mid, /\.bar \{ flex-wrap: wrap; \}/)
  assert.match(mid, /\.bar-right \{ order: 1; flex: 1 0 calc\(100% - 48px\); justify-content: flex-end; \}/)
  assert.match(css, /@media \(max-width: 560px\) \{\s*\.settings \{ position: static; \}\s*\.settings-menu \{ right: 16px; \}/)
})
