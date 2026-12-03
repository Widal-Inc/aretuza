// Writes the pixel logo as PNG files, from src/ui/logo.js, to compare the palettes or to use the logo
// elsewhere.
//
//     node scripts/logo-png.mjs <folder>
//     node scripts/logo-png.mjs --assets
//
// In the folder: the mark in every palette and tone at 16, 32, 64 and 256 pixels
// (mark-<palette>-<tone>-<size>.png), the mark with the name at 32 and 64 (lockup-<palette>-<tone>-<size>.png),
// and logo-pixel.png, the 256 pixel mark in Aretuza.Code's colours (BRAND, light).
//
// With --assets it writes the files of this repo again from the drawing: docs/images/logo-pixel.png (midnight,
// for a light page) and docs/images/logo-pixel-dark.png (paper and pale lavender, for a dark page), and
// the app icon in assets/ (aretuza-code-512.png and aretuza-code-1024.png for the plugin and the desktop
// extension, aretuza-code.svg for the README).
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { encodePng } from '../src/png.mjs'
import { BRAND, PALETTES, iconPixels, iconSvg, lockupPixels, markPixels } from '../src/ui/logo.js'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const folder = process.argv[2]
if (!folder) {
  console.error('Usage: node scripts/logo-png.mjs <folder>, or node scripts/logo-png.mjs --assets')
  process.exit(2)
}
let n = 0
const write = (file, image) => { writeFileSync(file, typeof image === 'string' ? image : encodePng(image)); n++ }
const logo = () => markPixels(256, { palette: BRAND, tone: 'light' })
const logoDark = () => markPixels(256, { palette: BRAND, tone: 'dark' })
if (folder === '--assets') {
  mkdirSync(join(ROOT, 'assets'), { recursive: true })
  write(join(ROOT, 'docs', 'images', 'logo-pixel.png'), logo())
  write(join(ROOT, 'docs', 'images', 'logo-pixel-dark.png'), logoDark())
  write(join(ROOT, 'assets', 'aretuza-code-512.png'), iconPixels(512))
  write(join(ROOT, 'assets', 'aretuza-code-1024.png'), iconPixels(1024))
  write(join(ROOT, 'assets', 'aretuza-code.svg'), iconSvg())
  console.log(`Wrote ${n} files to ${ROOT}`)
} else {
  mkdirSync(folder, { recursive: true })
  for (const palette of Object.keys(PALETTES)) {
    for (const tone of ['light', 'dark']) {
      for (const size of [16, 32, 64, 256]) write(join(folder, `mark-${palette}-${tone}-${size}.png`), markPixels(size, { palette, tone }))
      for (const size of [32, 64]) write(join(folder, `lockup-${palette}-${tone}-${size}.png`), lockupPixels(size, { palette, tone }))
    }
  }
  write(join(folder, 'logo-pixel.png'), logo())
  console.log(`Wrote ${n} files to ${resolve(folder)}`)
}
