// Tests for the menu bar app for macOS (macos/) that run without Swift: its pixel mark is the board's, its
// bundle is a menu bar app with its own id, and the build script signs ad hoc unless given a Developer ID.
// The app's logic has its own tests: `swift test` in macos/. Run: node --test
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const read = (path) => readFileSync(join(ROOT, path), 'utf8')
const { MARK_SWIFT, markRows, markSwift, appIconPixels, ICONSET } = await import('../scripts/macos-assets.mjs')

test('the menu bar icon is drawn from the same pixel mark as the board: Mark.swift is up to date', () => {
  assert.equal(readFileSync(MARK_SWIFT, 'utf8'), markSwift(), 'run node scripts/macos-assets.mjs after a change of src/ui/logo.js')
  for (const size of [16, 32]) {
    const rows = markRows(size)
    assert.equal(rows.length, size)
    assert.ok(rows.every((r) => r.length === size && /^[TG.]+$/.test(r)))
    assert.ok(rows.join('').includes('G'), 'the globe is there, apart from the tower')
  }
})

test('the app icon is the mark on a midnight square with round corners, in every size of an icon set', () => {
  assert.equal(Object.keys(ICONSET).length, 10)
  for (const size of new Set(Object.values(ICONSET))) {
    const { width, height, data } = appIconPixels(size)
    assert.equal(width, size)
    assert.equal(height, size)
    const at = (x, y) => [...data.slice((y * size + x) * 4, (y * size + x) * 4 + 4)]
    if (size >= 32) assert.equal(at(0, 0)[3], 0, 'the corner is clear: macOS icons have a margin')
    const middle = at(size >> 1, Math.round(size * 0.85))
    assert.equal(middle[3], 255)
  }
  // The midnight square, and the paper tower and lavender globe of the brand's dark tone.
  const { data } = appIconPixels(1024)
  const colours = new Set()
  for (let i = 0; i < data.length; i += 4) if (data[i + 3] === 255) colours.add(`#${[0, 1, 2].map((k) => data[i + k].toString(16).padStart(2, '0')).join('')}`)
  assert.deepEqual([...colours].sort(), ['#0e1630', '#c9bfe3', '#f6f7fa'])
})

test('the app is a menu bar app with its own bundle id, for macOS 14 or newer', () => {
  const plist = read('macos/Info.plist')
  const value = (key) => plist.match(new RegExp(`<key>${key}</key>\\s*<(?:string>([^<]*)</string|(true|false)/)>`))?.slice(1).find((v) => v !== undefined)
  assert.equal(value('CFBundleIdentifier'), 'com.aretuza.code')
  assert.equal(value('CFBundleName'), 'Aretuza.Code')
  assert.equal(value('CFBundleExecutable'), 'AretuzaCode')
  assert.equal(value('LSUIElement'), 'true')
  assert.equal(value('LSMinimumSystemVersion'), '14.0')
  assert.ok(value('NSAppleEventsUsageDescription'), 'macOS shows why the app asks to control the browser')
  assert.ok(read('macos/Package.swift').includes('.macOS(.v14)'))
  assert.ok(read('macos/AretuzaCode.entitlements').includes('com.apple.security.automation.apple-events'))
})

test('the build script signs ad hoc by default, and with a Developer ID signs with the hardened runtime and notarizes', () => {
  const sh = read('scripts/build-macos-app.sh')
  assert.ok(sh.includes('codesign --force --sign - --timestamp=none "$APP"'))
  assert.ok(sh.includes('--options runtime --timestamp --entitlements'))
  assert.ok(/xcrun notarytool submit "\$ZIP" "\$\{NOTARY\[@\]\}" --wait/.test(sh) && sh.includes('xcrun stapler staple "$APP"'))
  assert.ok(sh.includes('ARETUZA_SIGN_IDENTITY') && sh.includes('ARETUZA_NOTARY_PROFILE') && sh.includes('ARETUZA_NOTARY_KEY_ID'))
  assert.ok(sh.includes('plutil -remove AretuzaCheckout'), 'a build to hand out names no folder of the Mac it was built on')
  assert.ok(read('.gitignore').split('\n').includes('dist/'), 'the built app stays out of git')
})

test('the app and its docs use no long dashes', () => {
  const swift = (dir) => readdirSync(join(ROOT, dir)).filter((f) => f.endsWith('.swift')).map((f) => read(join(dir, f))).join('\n')
  const text = [swift('macos/Sources/AretuzaKit'), swift('macos/Sources/AretuzaCode'), swift('macos/Tests/AretuzaKitTests'), read('macos/Info.plist'),
    read('scripts/build-macos-app.sh'), read('scripts/macos-assets.mjs'), read('docs/macos-app.md'), read('src/ui/link.js')].join('\n')
  // The dashes are built from their codes, so that this file holds none either.
  assert.ok(!new RegExp(`[${String.fromCharCode(0x2013)}${String.fromCharCode(0x2014)}]`).test(text))
})
