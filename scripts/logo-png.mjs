// Writes the pixel logo as PNG files, from src/ui/logo.js, to compare the palettes or to use the logo
// elsewhere.
//
//     node scripts/logo-png.mjs <folder>
//
// In the folder: the mark in every palette and tone at 16, 32, 64 and 256 pixels
// (mark-<palette>-<tone>-<size>.png), the mark with the name at 32 and 64 (lockup-<palette>-<tone>-<size>.png),
// and logo-pixel.png, the 256 pixel mark in the board's colours. docs/images/logo-pixel.png is that file.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { encodePng } from '../src/png.mjs'
import { PALETTES, lockupPixels, markPixels } from '../src/ui/logo.js'

const folder = process.argv[2]
if (!folder) {
  console.error('Usage: node scripts/logo-png.mjs <folder>')
  process.exit(2)
}
mkdirSync(folder, { recursive: true })
let n = 0
const write = (name, image) => { writeFileSync(join(folder, name), encodePng(image)); n++ }
for (const palette of Object.keys(PALETTES)) {
  for (const tone of ['light', 'dark']) {
    for (const size of [16, 32, 64, 256]) write(`mark-${palette}-${tone}-${size}.png`, markPixels(size, { palette, tone }))
    for (const size of [32, 64]) write(`lockup-${palette}-${tone}-${size}.png`, lockupPixels(size, { palette, tone }))
  }
}
write('logo-pixel.png', markPixels(256, { palette: 'board', tone: 'light' }))
console.log(`Wrote ${n} files to ${resolve(folder)}`)
