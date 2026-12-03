// The pictures of the menu bar app (macos/), made from the pixel mark in src/ui/logo.js, so that the app
// draws the same mark as the board and the website.
//
//     node scripts/macos-assets.mjs                  writes macos/Sources/AretuzaKit/Mark.swift again
//     node scripts/macos-assets.mjs --iconset <dir>  writes the app icon's PNG files into <dir>, a folder
//                                                    named *.iconset that `iconutil -c icns` turns into AppIcon.icns
//
// Mark.swift holds the mark at 16 and 32 pixels as rows of letters, for the icon in the menu bar. The app
// icon is the mark in the brand's dark tone (paper tower, lavender globe) on a midnight square with round
// corners, with the margin that macOS app icons have. test/macos.test.mjs checks that Mark.swift is up to date.
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { encodePng } from '../src/png.mjs'
import { BRAND, PALETTES, markPixels } from '../src/ui/logo.js'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
export const MARK_SWIFT = join(ROOT, 'macos', 'Sources', 'AretuzaKit', 'Mark.swift')

const hex = (data, i) => `#${[0, 1, 2].map((k) => data[i + k].toString(16).padStart(2, '0')).join('')}`

/** The mark at `size` pixels as rows of letters: T for the tower and its ring, G for the globe, . for nothing. */
export function markRows(size) {
  const { width, height, data } = markPixels(size, { palette: BRAND, tone: 'light', glow: false })
  const globe = PALETTES[BRAND].light.globe
  const rows = []
  for (let y = 0; y < height; y++) {
    let row = ''
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4
      row += !data[i + 3] ? '.' : hex(data, i) === globe ? 'G' : 'T'
    }
    rows.push(row)
  }
  return rows
}

/** The text of Mark.swift. */
export function markSwift() {
  const list = (size) => markRows(size).map((r) => `        "${r}",`).join('\n')
  return `// Made by scripts/macos-assets.mjs from src/ui/logo.js. Do not change it by hand: run
// \`node scripts/macos-assets.mjs\` again after a change of the mark.

/// The Aretuza mark as pixel rows, the same drawing as the board's logo: T is the tower and its ring, G the
/// globe, and . is nothing. The menu bar icon is drawn from these rows.
public enum Mark {
    /// The mark drawn at 16 pixels, for a screen at normal resolution.
    public static let rows16: [String] = [
${list(16)}
    ]

    /// The mark drawn at 32 pixels, for a Retina screen.
    public static let rows32: [String] = [
${list(32)}
    ]
}
`
}

/** The sizes of the files in an .iconset folder, by file name. */
export const ICONSET = {
  'icon_16x16.png': 16, 'icon_16x16@2x.png': 32, 'icon_32x32.png': 32, 'icon_32x32@2x.png': 64,
  'icon_128x128.png': 128, 'icon_128x128@2x.png': 256, 'icon_256x256.png': 256, 'icon_256x256@2x.png': 512,
  'icon_512x512.png': 512, 'icon_512x512@2x.png': 1024,
}

/**
 * The app icon at `size` pixels: a midnight square with round corners, 13/16 of the icon wide (the margin of
 * a macOS app icon), with the mark in the middle at the largest size that is drawn by hand or a whole multiple
 * of it. At 16 pixels there is no room for a margin: the square fills the icon.
 */
export function appIconPixels(size) {
  let side = Math.round((size * 13) / 16)
  let mark = Math.floor((side * 0.93) / 16) * 16
  if (mark < 16) { side = size; mark = 16 }
  const tone = PALETTES[BRAND].dark
  const m = markPixels(mark, { palette: BRAND, tone: 'dark', glow: false })
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(tone.surface.slice(i, i + 2), 16))
  const data = new Uint8ClampedArray(size * size * 4)
  const at0 = Math.floor((size - side) / 2), radius = side * 0.225
  // How much of a pixel lies inside the square with round corners, from 4 by 4 points in it.
  const cover = (x, y) => {
    let n = 0
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const px = x - at0 + (sx + 0.5) / 4, py = y - at0 + (sy + 0.5) / 4
      if (px < 0 || py < 0 || px > side || py > side) continue
      const cx = px < radius ? radius : px > side - radius ? side - radius : px
      const cy = py < radius ? radius : py > side - radius ? side - radius : py
      if (Math.hypot(px - cx, py - cy) <= radius) n++
    }
    return n / 16
  }
  const mx0 = Math.floor((size - mark) / 2), my0 = Math.floor((size - mark) / 2)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const a = cover(x, y)
    if (!a) continue
    const i = (y * size + x) * 4, mx = x - mx0, my = y - my0
    const j = mx >= 0 && my >= 0 && mx < mark && my < mark ? (my * mark + mx) * 4 : -1
    const ink = j >= 0 && m.data[j + 3] > 0
    data[i] = ink ? m.data[j] : r; data[i + 1] = ink ? m.data[j + 1] : g; data[i + 2] = ink ? m.data[j + 2] : b
    data[i + 3] = Math.round(a * 255)
  }
  return { width: size, height: size, data }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const i = process.argv.indexOf('--iconset')
  if (i > 0) {
    const dir = process.argv[i + 1]
    if (!dir) { console.error('Usage: node scripts/macos-assets.mjs --iconset <folder>.iconset'); process.exit(2) }
    mkdirSync(dir, { recursive: true })
    for (const [name, size] of Object.entries(ICONSET)) writeFileSync(join(dir, name), encodePng(appIconPixels(size)))
    console.log(`Wrote ${Object.keys(ICONSET).length} icon files to ${resolve(dir)}`)
  } else {
    writeFileSync(MARK_SWIFT, markSwift())
    console.log(`Wrote ${MARK_SWIFT}`)
  }
}
