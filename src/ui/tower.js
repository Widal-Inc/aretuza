// The tower view of the sessions board: each session is a mage in a room, drawn in pixel art on a
// small canvas and animated by its state. Everything here is drawn from code: no image files, and
// nothing taken from any game. The page builds the rooms' HTML; this module paints the canvases.
//
//   working     casts at a desk; what stands on the desk shows the step it is on (see PROPS)
//   background  watches a cauldron: it waits for work it started itself
//   asks/yourturn  holds up a lantern: it waits for the person
//   parked      dozes in an armchair by a low fire
//   ended       an empty, dark room with a cold hearth
//
// The candle in each room burns down with the minutes the session's cache stays warm.
// A room is 96 by 72 pixels, and tower.css shows each pixel as 2 by 2 screen pixels.
//
// The mages grow stronger with the person's rank in the Library (rank.js), each level adding to the last:
//   1 a gold trim on the robe's hem   2 a belt with a small gem   3 a glowing staff tip
//   4 a cat beside the mage           5 a faint starry pattern on the robe and a calm glow around it
// None of it moves on its own: it moves only with a room that already moves.
//
// A session the board started as a class (a Judge, a Builder and so on) wears its class's look instead of
// its agent's robe: the class's robe, hat and hair, the item it holds in place of the staff, the emblem on
// its banner and the prop on its desk. The agent still shows as the color of the belt buckle. While such a
// session works, the step's prop keeps the desk and the class's prop moves to the bookcase.
import { paintMark } from './logo.js'
import { TOP_LEVEL } from './rank.js'

export const W = 96, H = 72
const FPS = 6
const FLOOR = 53 // the first row of the floor
const DESK = 44 // the top of the desk

// Robes by agent; hats, hair and skin vary by session so that two mages look different.
const ROBES = {
  'Claude Code': ['#6a4fd8', '#4b35a6', '#c9b8ff'],
  Codex: ['#14957a', '#0c6a56', '#9fe6d4'],
  'Antigravity CLI': ['#2f6fe4', '#2150b0', '#b5ccff'],
  'Widal.Factory': ['#c2652a', '#8f461b', '#ffd2a8'],
}
const HATS = [['#3b3f8f', '#2a2d6b'], ['#7a2f4f', '#5a2039'], ['#2f5f4f', '#21453a'], ['#6b4a2e', '#4f361f'], ['#4a4a5a', '#343442'], ['#8a5a1f', '#664215']]
const BANDS = ['#e8c45a', '#d9d9e6', '#e07a5f', '#7bd389', '#8fc7ff', '#f2a7d0']
const HAIR = ['#2b1d14', '#5a3a22', '#a8642a', '#d8b56a', '#c9c9cf', '#7a2a1f', '#1b1b25']
const SKIN = [['#f2d0b0', '#d9a982'], ['#e0b08a', '#c08860'], ['#b97c50', '#97603b'], ['#8a5634', '#6c4025'], ['#5e3a24', '#472a19']]

// The colors of the room.
const C = {
  line: '#140d12',
  mortar: '#2a2024', stone: ['#4a3c3e', '#45383a', '#4f4143', '#413537'], stoneHi: '#5c4c4e', stoneLo: '#382c2f',
  woodDark: '#33200f', wood: '#5a3a22', woodLight: '#7a5232', woodHi: '#956640',
  plank: ['#4c321f', '#553823'], seam: '#2f1e10', plankHi: '#654430',
  sky: ['#10173c', '#17204e', '#202c64'], star: '#ece9ff', starDim: '#8f8bc8', moon: '#f4efd2', moonLo: '#d6cda4',
  frame: '#6d5d5a', frameHi: '#877573', frameLo: '#4f4240',
  parchment: '#efe3c2', parchmentLo: '#cdbb92', ink: '#3a2c22',
  brass: '#c9a24a', brassLo: '#8a6a2a', brassHi: '#ecd27e',
  wax: '#efe6d2', waxLo: '#cfc3a8', flame: '#ffb347', flameHi: '#fff0b0',
}
const BOOKS = ['#a8423a', '#3f6fb0', '#d9b44a', '#4f8f5a', '#8a5aa8', '#c97a3a', '#2f8a8a', '#b04a6a', '#6a6ab0', '#7a5a3a', '#3a5a4a', '#9a3a2a']
const RUGS = [['#7a2f3a', '#a8463f', '#e0b860'], ['#2f4a6a', '#3f6a8f', '#d9c27a'], ['#3f5a3a', '#5a7d4a', '#e0c070'], ['#5a3a6a', '#7a4f8f', '#e0b0d0'], ['#6a4a2a', '#8f6a3a', '#e8d090']]
// The color of the magic shows the kind of step: the rune circle, the sparks and the staff's gem.
const GLOW = { command: '#5fe08a', edit: '#ffd27a', read: '#ffe9b0', search: '#59d0ff', subagent: '#c9b8ff', web: '#9fe0ff', tool: '#ffcf6b', none: '#59d0ff' }

function hash(s) {
  let h = 2166136261
  for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) }
  return h >>> 0
}
// A small random number source that gives the same numbers for the same seed, so a room keeps its
// books, its rug and its sky from one drawing to the next.
function rng(seed) {
  let s = hash(seed) || 1
  return () => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296 }
}
const HAT_LETTERS = 'Hhjb'
/**
 * The look of a session's mage: its robe by agent, its hat, hair and skin by its id. With `cls`, the look of a
 * class (from its file): the class's robe, hat rows and colors, hair, held item, banner emblem and desk prop.
 */
export function lookOf(seed, agent, cls = null) {
  const h = hash(seed)
  const robe = ROBES[agent] || ROBES['Claude Code']
  const look = {
    robe,
    hat: HATS[h % HATS.length], band: BANDS[(h >>> 3) % BANDS.length],
    hair: HAIR[(h >>> 6) % HAIR.length], skin: SKIN[(h >>> 9) % SKIN.length],
    style: (h >>> 12) % 4, // 0 short hair, 1 long hair, 2 beard, 3 braid
    flip: ((h >>> 15) & 1) === 1,
  }
  if (!cls?.robe) return look
  look.cls = cls.id || 'class'
  look.robe = cls.robe
  look.buckle = robe[2]
  if (cls.hair) look.hair = cls.hair
  // A beard or a braid would hide the class's look less than long hair does; a class keeps short hair or a beard.
  look.style = look.style === 2 ? 2 : 0
  if (cls.hat?.rows?.length === 10) {
    const colors = cls.hat.colors || {}
    look.hat = [colors.H || look.hat[0], colors.h || colors.H || look.hat[1]]
    look.band = colors.b || colors.H || look.band
    // The hat's own letters (a feather, goggles) get digits, so they never take the colors of the mage's letters.
    const extra = {}
    let n = 1
    for (const k of Object.keys(colors)) if (!HAT_LETTERS.includes(k) && k !== 'A' && n <= 9) extra[k] = String(n++)
    look.hatRows = cls.hat.rows.map((r) => r.split('').map((c) => extra[c] || c).join(''))
    look.hatColors = Object.fromEntries(Object.entries(extra).map(([k, d]) => [d, colors[k]]))
  }
  if (cls.item?.rows?.length) look.item = cls.item
  if (cls.emblem?.rows?.length === 7) look.emblem = cls.emblem.rows
  return look
}

// ---- drawing helpers. Every rectangle is cut to the canvas, so nothing is drawn outside it.
let CW = W, CH = H
function px(ctx, x, y, c, w = 1, h = 1) {
  if (x < 0) { w += x; x = 0 }
  if (y < 0) { h += y; y = 0 }
  if (x + w > CW) w = CW - x
  if (y + h > CH) h = CH - y
  if (w <= 0 || h <= 0) return
  ctx.fillStyle = c
  ctx.fillRect(x, y, w, h)
}
const hex = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16))
const rgba = (c, a) => `rgba(${hex(c).join(', ')}, ${a})`
// Mixes a color towards white (t above 0) or black (t below 0).
function tint(c, t) {
  const to = t > 0 ? 255 : 0, k = Math.abs(t)
  return '#' + hex(c).map((v) => Math.round(v + (to - v) * k).toString(16).padStart(2, '0')).join('')
}
function disc(ctx, cx, cy, r, c) {
  for (let dy = -r; dy <= r; dy++) { const w = Math.round(Math.sqrt(r * r - dy * dy)); px(ctx, cx - w, cy + dy, c, w * 2 + 1, 1) }
}
// A soft round light: rings of see-through color, brighter towards the middle.
function glow(ctx, cx, cy, c, rings) {
  for (const [r, a] of rings) disc(ctx, cx, cy, r, rgba(c, a))
}
// A shape with a round top, such as a window, an arch or the back of a chair.
function arch(ctx, x, y, w, h, r, c) {
  for (let dy = 0; dy < h; dy++) {
    const k = dy < r ? r - Math.round(Math.sqrt(r * r - (r - dy) * (r - dy))) : 0
    px(ctx, x + k, y + dy, c, w - 2 * k, 1)
  }
}

// ---- the mage, 18 by 34 pixels. Letters: H hat, h hat shade, j hat light, b hat band, A hair,
// S skin, s skin shade, W eye white, E eye, R robe, r robe shade, B trim, Y belt, y buckle, K boots, M hand.
// The staff is drawn apart, behind the hand, in column 15.
const STAND = [
  '........H.........',
  '.......HHh........',
  '.......HHh........',
  '......jHHHh.......',
  '......jHHHh.......',
  '.....jHHHHHh......',
  '.....jHHHHHh......',
  '....bbbbbbbbb.....',
  '..HHHHHHHHHHHHh...',
  '...hhAAAAAAAhh....',
  '....AASSSSSAA.....',
  '....ASSSSSSSA.....',
  '....ASWESSWEA.....',
  '....ASSSSSsSA.....',
  '.....SSSSSSs......',
  '.....ASSssSA......',
  '......BSSSB.......',
  '....RRRBBBRRR.....',
  '...RRRRRBRRRRr....',
  '...RRRRRBRRRRrr...',
  '..RRRRRRBRRRRrrM..',
  '..RRRRRRBRRRRr.M..',
  '..RRRRYYyYYRRr....',
  '..RRRRRRBRRRRr....',
  '..RRRRRRBRRRRr....',
  '..RRRrRRBRRrRr....',
  '.RRRRrRRBRRrRRr...',
  '.RRRRrRRBRRrRRr...',
  '.RRRrRRRBRRRrRr...',
  '.RRRrRRRBRRRrRr...',
  '.BBBBBBBBBBBBBB...',
  '..rrrrrrrrrrrr....',
  '...KKK...KKK......',
  '...KKK...KKKK.....',
]
// The same mage with the staff's arm raised: it casts, or holds up a lantern.
const CAST = STAND.slice(0, 9).concat([
  '...hhAAAAAAAhh.M..',
  '....AASSSSSAA.rM..',
  '....ASSSSSSSArr...',
  '....ASWESSWEArr...',
  '....ASSSSSsSArr...',
  '.....SSSSSSsRr....',
  '.....ASSssSARr....',
  '......BSSSBRRr....',
  '....RRRBBBRRRr....',
  '...RRRRRBRRRRr....',
  '...RRRRRBRRRRr....',
  '..RRRRRRBRRRRr....',
  '..RRRRRRBRRRRr....',
], STAND.slice(22))
// Asleep in a chair, hands folded, 18 by 28.
const SIT = [
  '..........H.......',
  '.........HHh......',
  '........jHHh......',
  '.......jHHHHh.....',
  '......jHHHHHh.....',
  '....bbbbbbbbb.....',
  '..HHHHHHHHHHHHh...',
  '...hhAAAAAAAhh....',
  '....AASSSSSAA.....',
  '....ASSSSSSSA.....',
  '....ASWESSWEA.....',
  '....ASSSSSsSA.....',
  '.....SSSssSs......',
  '.....ASSSSSA......',
  '....RRBSSSBRR.....',
  '...RRRRBBBRRRR....',
  '..RRRRRRBRRRRRr...',
  '..RRRMMMBMMMRRr...',
  '..RRRRRRBRRRRRr...',
  '.RRRRRRRBRRRRRRr..',
  '.RRRRRRRRRRRRRRr..',
  '.BBBBBBBBBBBBBBr..',
  '..rrrrr...rrrrr...',
  '..RRRRR...RRRRR...',
  '..RRRRR...RRRRR...',
  '..rrrrr...rrrrr...',
  '..KKKKK...KKKKK...',
  '.KKKKKK...KKKKKK..',
]
// A small owl, the familiar that stands for a helper agent. o dark feather, w feather, f face,
// Y eye, k beak and feet, b belly, c belly spot.
const OWL = [
  'o.......o',
  'oo.....oo',
  'owwwwwwwo',
  'wfffwfffw',
  'wfYfwfYfw',
  'wfffkfffw',
  'wwwbbbwww',
  'owbcbcbwo',
  'owbbbbbwo',
  'owwbcbwwo',
  '.ow...wo.',
  '..k...k..',
]

// The cat that keeps a mage company from rank 4 on, sitting up, and asleep by the fire in a parked room.
// F fur, f fur shade, c chest and paws, Y eye, n nose.
const CAT = [
  '.F.....F...',
  '.FF...FF...',
  '.FFFfFFF...',
  '.FYFFFYF...',
  '.FFFnFFF...',
  '..FFcFF....',
  '..FcccF....',
  '.FFcccFF..F',
  '.FFcccFF..F',
  'FFFcccFFF.F',
  'FFfcccfFFFF',
  '.cc...cc...',
]
const CAT_ASLEEP = [
  '.F.F.......',
  '.FFFFFFFF..',
  'FFfFFFFFFF.',
  'FFFFFfFFFfF',
  'cFFFFFFFFFF',
  '.ffffffffF.',
]
const CAT_COLORS = { F: '#d98a3a', f: '#a8622a', c: '#f2d2a8', Y: '#7be07b', n: '#f29a9a' }
const grid = (rows) => rows.map((r) => r.split(''))

// Hair styles change a few pixels of the head; `dy` moves them for a mage that sits lower.
function styled(rows, style, dy = 0) {
  const g = rows.map((r) => r.split(''))
  const set = (y, x, c) => { if (g[y + dy] && g[y + dy][x] !== undefined) g[y + dy][x] = c }
  if (style === 1) { for (const y of [14, 15]) { set(y, 4, 'A'); set(y, 12, 'A') } for (const y of [16, 17, 18]) { set(y, 4, 'A'); set(y, 3, 'A') } }
  if (style === 2) { for (let x = 5; x <= 11; x++) set(14, x, 'A'); set(14, 8, 's'); for (let x = 6; x <= 10; x++) set(15, x, 'A'); for (let x = 7; x <= 9; x++) set(16, x, 'A'); set(17, 8, 'A') }
  if (style === 3) { for (let y = 14; y <= 20; y++) set(y, 3, 'A'); set(21, 3, 'b') }
  return g
}

// Where the rank's marks go on each pose: the row of the hem, the row of the belt, and the places of the
// stars on the robe (row, column), always on the robe's own color.
const MARKS = {
  stand: { hem: 30, belt: 22, stars: [[18, 5], [20, 11], [23, 4], [24, 11], [25, 6], [26, 10], [27, 3], [28, 11]] },
  sit: { hem: 21, belt: 16, stars: [[15, 4], [18, 12], [18, 4], [19, 11], [20, 3], [20, 9]] },
}
const levelOf = (v) => Math.max(0, Math.min(TOP_LEVEL, Math.floor(Number(v) || 0)))

// Adds the marks of a rank to a mage's grid of letters: G gold trim, g gold dot, Z gem, T star.
function ranked(g, level, pose) {
  const at = pose === SIT ? MARKS.sit : MARKS.stand
  const set = (y, x, c, on) => { if (g[y]?.[x] !== undefined && on.includes(g[y][x])) g[y][x] = c }
  if (level >= 1) {
    for (let x = 0; x < g[at.hem].length; x++) set(at.hem, x, 'G', 'B')
    for (let x = 2; x < g[at.hem - 1].length; x += 2) set(at.hem - 1, x, 'g', 'Rr')
  }
  if (level >= 2) {
    const row = g[at.belt]
    const on = row.map((c, x) => ('RrBYy'.includes(c) ? x : -1)).filter((x) => x >= 0)
    for (let x = on[0]; x <= on.at(-1); x++) row[x] = 'Y'
    row[7] = 'y'; row[8] = 'Z'; row[9] = 'y'
  }
  if (level >= 5) for (const [y, x] of at.stars) set(y, x, 'T', 'R')
  return g
}

function paletteOf(look) {
  return {
    H: look.hat[0], h: look.hat[1], j: tint(look.hat[0], 0.22), b: look.band, A: look.hair, S: look.skin[0], s: look.skin[1], M: look.skin[0],
    W: '#f4f0e8', E: '#1a1420', R: look.robe[0], r: look.robe[1], B: look.robe[2], Y: '#3a2a1c', y: look.buckle || C.brass, K: '#2a2024',
    G: C.brassHi, g: C.brass, Z: '#ff4f6a', T: tint(look.robe[0], 0.42), ...(look.hatColors || {}),
  }
}
// A class's hat in place of the mage's: rows 0 to 9 of a standing or casting mage (a casting mage keeps its
// raised hand in row 9), and rows 0 to 7 of a sitting one, whose head is two rows higher.
function hatted(pose, look) {
  if (!look.hatRows) return pose
  const rows = [...pose]
  if (pose === SIT) { for (let y = 0; y < 8; y++) rows[y] = look.hatRows[y + 2]; return rows }
  for (let y = 0; y < 10; y++) rows[y] = look.hatRows[y]
  if (pose === CAST) rows[9] = look.hatRows[9].slice(0, 15) + 'M' + look.hatRows[9].slice(16)
  return rows
}
// The item a class holds in place of the staff, with its grip cell in the mage's hand. From rank 3 it glows
// softly in the color of the step, as the staff's gem does.
function heldItem(ctx, item, x, y, gem, level) {
  const w = item.rows[0].length
  if (level >= 3) glow(ctx, x + Math.floor(w / 2), y + 1, gem, [[7, 0.05], [5, 0.08], [3, 0.14]])
  sprite(ctx, grid(item.rows), x, y, item.colors)
}

// Draws a grid of letters with a dark outline around it, so the figure stands out from the room.
function sprite(ctx, grid, x0, y0, pal, shut = false) {
  const h = grid.length, w = grid[0].length
  const on = (x, y) => y >= 0 && y < h && x >= 0 && x < w && grid[y][x] !== '.'
  for (let y = -1; y <= h; y++) {
    for (let x = -1; x <= w; x++) {
      if (!on(x, y) && (on(x - 1, y) || on(x + 1, y) || on(x, y - 1) || on(x, y + 1))) px(ctx, x0 + x, y0 + y, C.line)
    }
  }
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w;) {
      const k = grid[y][x]
      let n = 1
      while (x + n < w && grid[y][x + n] === k) n++
      if (k !== '.') { const c = pal[shut && k === 'E' ? 's' : shut && k === 'W' ? 'S' : k]; if (c) px(ctx, x0 + x, y0 + y, c, n, 1) }
      x += n
    }
  }
}

// From rank 3 the gem on the staff is larger and glows softly.
function staff(ctx, x, top, bottom, gem, level = 0) {
  if (level >= 3) glow(ctx, x, top + 1, gem, [[7, 0.05], [5, 0.08], [3, 0.16]])
  px(ctx, x, top + 2, '#8a5a32', 1, bottom - top - 2)
  px(ctx, x + 1, top + 3, C.line, 1, bottom - top - 3)
  px(ctx, x - 1, top + 2, C.brassLo, 3, 1)
  px(ctx, x, top, gem, 1, 2); px(ctx, x - 1, top + 1, gem); px(ctx, x + 1, top + 1, tint(gem, -0.3))
  if (level >= 3) { px(ctx, x, top - 1, tint(gem, 0.5)); px(ctx, x - 1, top, rgba(gem, 0.7)); px(ctx, x + 1, top, rgba(gem, 0.7)) }
  px(ctx, x, top, '#ffffff')
}

// The calm glow around a mage of the top rank.
function aura(ctx, cx, cy, look) {
  glow(ctx, cx, cy, tint(look.robe[2], 0.3), [[20, 0.035], [16, 0.04], [12, 0.045]])
}

function mage(ctx, look, pose, x0, y0, gem, level = 0) {
  const lifted = pose === CAST
  if (level >= 5) aura(ctx, x0 + 8, y0 + 18, look)
  const item = look.item
  // The hand is in column 15: row 20 when the mage stands, row 9 when it lifts its arm.
  const ix = item ? x0 + 15 - item.grip[0] : 0, iy = item ? y0 + (lifted ? 9 : 20) - item.grip[1] : 0
  if (!item) staff(ctx, x0 + 15, lifted ? y0 - 6 : y0 + 2, lifted ? y0 + 21 : y0 + 34, gem, level)
  else if (!item.front) heldItem(ctx, item, ix, iy, gem, level)
  sprite(ctx, ranked(styled(hatted(pose, look), look.style), level, pose), x0, y0, paletteOf(look))
  if (item?.front) heldItem(ctx, item, ix, iy, gem, level)
  if (level >= 4) sprite(ctx, grid(CAT), x0 - 13, y0 + 22, CAT_COLORS)
}

// ---- the room: the same wall, window, shelf and floor in every state, so a session keeps its room.
function wall(ctx) {
  px(ctx, 0, 0, C.mortar, W, FLOOR)
  for (let row = 0, y = 4; y < FLOOR - 3; row++, y += 6) {
    for (let x = row % 2 ? -7 : 0, i = 0; x < W; i++) {
      const bw = 11 + ((row * 5 + i * 3) % 4)
      px(ctx, x + 1, y + 1, C.stone[(row * 3 + i * 2) % C.stone.length], bw - 1, 5)
      px(ctx, x + 1, y + 1, C.stoneHi, bw - 2, 1)
      px(ctx, x + bw - 1, y + 2, C.stoneLo, 1, 4)
      if ((row * 7 + i * 11) % 9 === 0) { px(ctx, x + 4, y + 3, C.stoneLo, 2, 1); px(ctx, x + 6, y + 4, C.stoneLo) } // a crack
      x += bw
    }
  }
  // The beam under the ceiling, with its brackets.
  px(ctx, 0, 0, C.wood, W, 3); px(ctx, 0, 0, C.woodLight, W, 1); px(ctx, 0, 3, C.woodDark, W, 1)
  for (let x = 6; x < W; x += 17) px(ctx, x, 1, C.woodDark, 3, 1)
  for (const x of [0, 92]) { px(ctx, x, 4, C.woodDark, 4, 2); px(ctx, x + (x ? 2 : 0), 6, C.woodDark, 2, 2) }
  // The skirting board and the floor of planks, the rows taller towards the front.
  px(ctx, 0, FLOOR - 3, C.woodDark, W, 3); px(ctx, 0, FLOOR - 3, C.wood, W, 1)
  ;[[FLOOR, 3], [FLOOR + 3, 4], [FLOOR + 7, 5], [FLOOR + 12, 7]].forEach(([y, h], i) => {
    px(ctx, 0, y, C.plank[i % 2], W, h)
    px(ctx, 0, y, C.seam, W, 1)
    px(ctx, 0, y + 1, C.plankHi, W, 1)
    for (let x = (i * 13) % 23; x < W; x += 23 + i * 3) px(ctx, x, y + 1, C.seam, 1, h - 1)
  })
  px(ctx, 0, FLOOR, 'rgba(0, 0, 0, 0.3)', W, 2)
}

function skyWindow(ctx, x, y, r) {
  const w = 18, h = 27
  arch(ctx, x, y, w, h, 7, C.frameLo)
  arch(ctx, x + 1, y + 1, w - 2, h - 1, 6, C.frame)
  arch(ctx, x + 3, y + 3, w - 6, h - 5, 4, C.sky[0])
  px(ctx, x + 3, y + 11, C.sky[1], w - 6, 7)
  px(ctx, x + 3, y + 18, C.sky[2], w - 6, 5)
  // The moon is new, a crescent or full, a different one in each room.
  const moon = Math.floor(r() * 4), mx = x + 12, my = y + 7
  for (let dy = -2; dy <= 2 && moon; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const lit = dx * dx + dy * dy <= 5
      const cut = moon === 1 ? (dx - 1) ** 2 + (dy + 1) ** 2 <= 4 : moon === 2 ? (dx + 1) ** 2 + (dy + 1) ** 2 <= 4 : false
      if (lit && !cut) px(ctx, mx + dx, my + dy, dx === -1 && dy === 0 && moon === 3 ? C.moonLo : C.moon)
    }
  }
  for (let i = 0; i < 6; i++) {
    const sx = x + 3 + Math.floor(r() * (w - 6)), sy = y + 4 + Math.floor(r() * (h - 8))
    px(ctx, sx, sy, i % 3 ? C.starDim : C.star)
  }
  // The window bars, the light on the frame, and the sill.
  px(ctx, x + 8, y + 2, C.frameLo, 2, h - 3); px(ctx, x + 3, y + 13, C.frameLo, w - 6, 1)
  px(ctx, x + 2, y + 3, C.frameHi, 1, h - 5)
  px(ctx, x - 1, y + h, C.frameHi, w + 2, 1); px(ctx, x - 1, y + h + 1, C.frame, w + 2, 1); px(ctx, x - 1, y + h + 2, 'rgba(0, 0, 0, 0.3)', w + 2, 1)
}

// A star map pinned to the wall: dots joined by lines, a different sky in each room.
function starMap(ctx, x, y, r) {
  px(ctx, x, y, C.parchmentLo, 13, 10); px(ctx, x + 1, y + 1, C.parchment, 11, 8)
  let [lx, ly] = [x + 2 + Math.floor(r() * 3), y + 2 + Math.floor(r() * 5)]
  for (let i = 0; i < 4; i++) {
    const nx = Math.min(x + 10, lx + 2 + Math.floor(r() * 3)), ny = y + 2 + Math.floor(r() * 6)
    for (let t = 1; t < 4; t++) px(ctx, Math.round(lx + (nx - lx) * t / 4), Math.round(ly + (ny - ly) * t / 4), '#9a8a6a')
    px(ctx, lx, ly, '#3a4a8a'); lx = nx; ly = ny
  }
  px(ctx, lx, ly, '#3a4a8a')
  px(ctx, x + 1, y, '#a8423a'); px(ctx, x + 11, y, '#a8423a')
}

// A banner in the color of the agent's robes, or of the class's robe with the class's emblem.
function banner(ctx, x, y, robe, emblem = null) {
  px(ctx, x - 2, y, C.woodDark, 14, 1); px(ctx, x - 3, y, C.brass); px(ctx, x + 12, y, C.brass)
  px(ctx, x, y + 1, robe[0], 10, 15)
  px(ctx, x, y + 1, tint(robe[0], 0.15), 1, 15); px(ctx, x + 9, y + 1, robe[1], 1, 15)
  px(ctx, x, y + 2, robe[2], 10, 1); px(ctx, x, y + 14, robe[2], 10, 1)
  for (let i = 0; i < 4; i++) { px(ctx, x, y + 16 + i, robe[0], 4 - i, 1); px(ctx, x + 6 + i, y + 16 + i, robe[1], 4 - i, 1) }
  if (emblem) { pixels(ctx, emblem, x + 2, y + 5, { X: robe[2] }); return }
  const cx = x + 4, cy = y + 8
  px(ctx, cx, cy - 3, robe[2], 2, 7); px(ctx, cx - 2, cy, robe[2], 6, 1); px(ctx, cx - 1, cy - 1, robe[2], 4, 3)
}
// A grid of letters drawn as it is, without an outline: small things on a desk or a shelf.
function pixels(ctx, rows, x0, y0, pal) {
  for (let y = 0; y < rows.length; y++) {
    for (let x = 0; x < rows[y].length;) {
      const k = rows[y][x]
      let n = 1
      while (x + n < rows[y].length && rows[y][x + n] === k) n++
      if (k !== '.' && pal[k]) px(ctx, x0 + x, y0 + y, pal[k], n, 1)
      x += n
    }
  }
}

// A small round bottle on a shelf or desk.
function bottle(ctx, x, base, c) {
  px(ctx, x + 1, base - 5, '#c9c2b0', 1, 1); px(ctx, x + 1, base - 4, rgba(c, 0.9), 1, 1)
  px(ctx, x, base - 3, c, 3, 3); px(ctx, x, base - 3, tint(c, 0.4))
}

// A bookcase: `own` books with a gold band come first (the Library's own books), the rest are plain.
function bookcase(ctx, x, y, w, h, r, { own = 0, plain = true } = {}) {
  px(ctx, x - 1, y - 2, C.woodLight, w + 2, 2); px(ctx, x - 1, y - 2, C.woodHi, w + 2, 1)
  px(ctx, x, y, C.wood, w, h); px(ctx, x, y, C.woodLight, 1, h)
  px(ctx, x + 2, y + 1, '#1e130b', w - 4, h - 2)
  let gilded = 0
  for (let sy = y + 10; sy < y + h - 2; sy += 10) {
    px(ctx, x + 1, sy, C.woodLight, w - 2, 1); px(ctx, x + 1, sy + 1, C.woodDark, w - 2, 1)
    px(ctx, x + 2, sy - 9, 'rgba(0, 0, 0, 0.35)', w - 4, 1)
    for (let bx = x + 2; bx < x + w - 2;) {
      const t = r()
      const mine = gilded < own
      if (!mine && !plain) break
      if (!mine && t < 0.07 && bx + 3 < x + w - 2) { bottle(ctx, bx, sy, BOOKS[Math.floor(r() * BOOKS.length)]); bx += 4; continue }
      if (!mine && t < 0.12) { bx += 2; continue }
      const bw = t < 0.55 ? 2 : 3, bh = 6 + Math.floor(r() * 3)
      if (bx + bw > x + w - 2) {
        // A book that leans on the side of the case fills the gap at the end of the shelf.
        if (x + w - 2 - bx === 1 && !mine) px(ctx, bx, sy - 5, BOOKS[Math.floor(r() * BOOKS.length)], 1, 5)
        break
      }
      const c = BOOKS[Math.floor(r() * BOOKS.length)]
      px(ctx, bx, sy - bh, c, bw, bh)
      px(ctx, bx, sy - bh, 'rgba(255, 255, 255, 0.18)', 1, bh)
      px(ctx, bx + bw - 1, sy - bh + 1, 'rgba(0, 0, 0, 0.25)', 1, bh - 1)
      if (mine) { px(ctx, bx, sy - bh + 2, C.brassHi, bw, 1); px(ctx, bx + Math.floor(bw / 2), sy - bh + 4, C.brass); gilded++ } else if (t > 0.8) px(ctx, bx, sy - bh + 2, 'rgba(0, 0, 0, 0.3)', bw, 1)
      bx += bw
    }
  }
}

function rug(ctx, x, y, w, h, colors) {
  const [body, field, trim] = colors
  px(ctx, x, y, body, w, h)
  px(ctx, x + 1, y + 1, trim, w - 2, 1); px(ctx, x + 1, y + h - 2, trim, w - 2, 1)
  px(ctx, x + 3, y + 3, field, w - 6, h - 6)
  for (let dx = 6; dx < w - 6; dx += 6) { const cx = x + dx; px(ctx, cx, y + Math.floor(h / 2) - 1, trim, 1, 3); px(ctx, cx - 1, y + Math.floor(h / 2), trim, 3, 1) }
  for (let dy = 0; dy < h; dy += 2) { px(ctx, x - 1, y + dy, trim); px(ctx, x + w, y + dy, trim) }
  px(ctx, x, y + h, 'rgba(0, 0, 0, 0.25)', w, 1)
}

function desk(ctx, x = 46, w = 32) {
  px(ctx, x + 1, 60, 'rgba(0, 0, 0, 0.3)', w - 2, 2)
  for (const lx of [x + 2, x + w - 5]) { px(ctx, lx, DESK + 5, C.woodDark, 3, 11); px(ctx, lx, DESK + 5, C.wood, 1, 11) }
  px(ctx, x + 4, 56, C.woodDark, w - 8, 1)
  px(ctx, x, DESK, C.woodHi, w, 1); px(ctx, x, DESK + 1, C.woodLight, w, 2)
  px(ctx, x - 1, DESK + 3, C.wood, w + 2, 2); px(ctx, x - 1, DESK + 5, C.woodDark, w + 2, 1)
  px(ctx, x + 8, DESK + 6, C.wood, w - 16, 3); px(ctx, x + 8, DESK + 6, C.woodLight, w - 16, 1)
  px(ctx, x + Math.floor(w / 2) - 1, DESK + 7, C.brass, 2, 1)
}

function candle(ctx, x, base, minutes, frame) {
  const lit = minutes > 0
  const wax = lit ? Math.max(2, Math.round(Math.min(60, minutes) / 60 * 12)) : 2
  const top = base - 2 - wax
  if (lit) glow(ctx, x + 1, top - 3, '#ffbe64', [[7, 0.05], [4, 0.09]])
  px(ctx, x - 2, base - 1, C.brassLo, 6, 1); px(ctx, x - 1, base - 2, C.brass, 4, 1); px(ctx, x + 4, base - 3, C.brassLo, 1, 2)
  px(ctx, x, top, C.wax, 2, wax); px(ctx, x + 1, top, C.waxLo, 1, wax)
  if (wax > 4) px(ctx, x - 1, top + 1, C.wax, 1, 2)
  px(ctx, x, top - 1, '#2a2024')
  if (lit) {
    const sway = frame % 6 < 3 ? 0 : 1
    px(ctx, x, top - 3, C.flame, 2, 2)
    px(ctx, x + sway, top - 4 - (frame % 4 < 2 ? 1 : 0), C.flame, 1, 1 + (frame % 4 < 2 ? 1 : 0))
    px(ctx, x, top - 2, C.flameHi, 1, 1)
  } else {
    for (let i = 0; i < 4; i++) px(ctx, x + [0, 1, 1, 0][i], top - 2 - i * 2, `rgba(200, 200, 210, ${0.5 - i * 0.1})`)
  }
}

// ---- what stands on the desk shows the step the session is on.
function terminal(ctx, x, b, f) {
  glow(ctx, x + 8, b - 9, '#5fe08a', [[11, 0.04], [8, 0.06]])
  px(ctx, x + 4, b - 1, C.brassLo, 9, 1); px(ctx, x + 6, b - 3, C.brassLo, 5, 2)
  px(ctx, x, b - 16, C.brassLo, 17, 13); px(ctx, x, b - 16, C.brass, 17, 1); px(ctx, x, b - 16, C.brass, 1, 13)
  px(ctx, x + 2, b - 14, '#07130d', 13, 9)
  const g = '#5fe08a', d = '#2e8a55'
  ;[[0, 8, d], [2, 10, d], [4, 6, g]].forEach(([dy, n, c]) => px(ctx, x + 3, b - 13 + dy, c, n, 1))
  px(ctx, x + 3, b - 7, g)
  const n = f ? (f >> 1) % 8 : 5
  if (n) px(ctx, x + 5, b - 7, g, n, 1)
  if (!f || f % 6 < 3) px(ctx, x + 5 + n + (n ? 1 : 0), b - 7, '#c8ffd8', 2, 1)
}

function quillAndPage(ctx, x, b, f) {
  px(ctx, x + 1, b - 3, C.wood, 13, 3); px(ctx, x + 1, b - 3, C.woodLight, 13, 1)
  px(ctx, x + 2, b - 14, C.parchment, 11, 11); px(ctx, x + 12, b - 14, C.parchmentLo, 1, 11); px(ctx, x + 2, b - 4, C.parchmentLo, 11, 1)
  const lines = [7, 6, 7, 4, 6], n = f ? 1 + ((f >> 2) % 5) : 5
  for (let i = 0; i < n; i++) px(ctx, x + 4, b - 12 + i * 2, C.ink, lines[i], 1)
  px(ctx, x + 14, b - 4, '#20202e', 4, 4); px(ctx, x + 14, b - 4, '#3a3a50', 4, 1); px(ctx, x + 15, b - 5, '#20202e', 2, 1)
  for (let i = 0; i < 10; i++) {
    const qx = x + 16 + Math.floor(i / 4), qy = b - 6 - i
    px(ctx, qx, qy, '#f4f4fa')
    if (i > 2 && i < 9) px(ctx, qx - 1, qy, '#c9c9dc')
  }
}

function openBook(ctx, x, b, f) {
  px(ctx, x + 6, b - 3, C.woodDark, 6, 3); px(ctx, x + 4, b - 1, C.woodDark, 10, 1)
  px(ctx, x, b - 12, '#7a2f3a', 18, 9)
  px(ctx, x + 1, b - 12, C.parchment, 8, 8); px(ctx, x + 9, b - 12, C.parchment, 8, 8)
  px(ctx, x + 1, b - 13, C.parchment, 3, 1); px(ctx, x + 14, b - 13, C.parchment, 3, 1)
  px(ctx, x + 8, b - 12, C.parchmentLo, 2, 8)
  const at = f ? (f >> 3) % 8 : -1
  for (let i = 0; i < 8; i++) {
    const right = i >= 4, row = b - 11 + (i % 4) * 2
    px(ctx, right ? x + 10 : x + 2, row, i === at ? C.ink : '#a8977a', i % 4 === 3 ? 3 : 5, 1)
  }
  px(ctx, x + 9, b - 4, '#c0392b', 1, 3)
}

function scryingOrb(ctx, x, b, f) {
  const cx = x + 9, cy = b - 10
  glow(ctx, cx, cy, '#59d0ff', [[9, 0.05], [7, 0.07]])
  px(ctx, cx - 4, b - 2, C.brassLo, 9, 2); px(ctx, cx - 3, b - 3, C.brass, 7, 1)
  disc(ctx, cx, cy, 5, '#2a4f8a'); disc(ctx, cx, cy, 4, '#3f7fc0'); disc(ctx, cx - 1, cy - 1, 2, '#8fd0f5')
  const a = f * 0.35
  px(ctx, Math.round(cx + Math.cos(a) * 3), Math.round(cy + Math.sin(a) * 2), '#e6fbff')
  px(ctx, Math.round(cx - Math.cos(a) * 3), Math.round(cy - Math.sin(a) * 2), '#bfeaff')
  px(ctx, cx - 2, cy - 3, '#ffffff')
  px(ctx, cx - 5, cy + 2, C.brass, 1, 3); px(ctx, cx + 5, cy + 2, C.brass, 1, 3)
}

function familiar(ctx, x, b, f) {
  px(ctx, x + 2, b - 3, '#3f6fb0', 14, 1); px(ctx, x + 2, b - 2, C.parchment, 13, 1); px(ctx, x + 2, b - 1, '#3f6fb0', 14, 1)
  px(ctx, x + 4, b - 6, '#a8423a', 11, 1); px(ctx, x + 4, b - 5, C.parchment, 10, 1); px(ctx, x + 4, b - 4, '#a8423a', 11, 1)
  const blink = f && f % 20 < 2
  const pal = { o: '#5a4430', w: '#8a6a4a', f: '#d8c39a', Y: blink ? '#5a4430' : '#ffd25a', k: '#e0a040', b: '#c8b08a', c: '#8a6a4a' }
  sprite(ctx, OWL.map((r) => r.split('')), x + 5, b - 18, pal)
}

function skyMirror(ctx, x, b, f) {
  const cx = x + 9, cy = b - 10
  px(ctx, cx - 1, b - 4, C.brassLo, 3, 3); px(ctx, cx - 4, b - 1, C.brassLo, 9, 1)
  disc(ctx, cx, cy, 7, C.brassLo); disc(ctx, cx, cy, 6, C.brass)
  disc(ctx, cx, cy, 5, '#6fb6ea')
  for (let dy = 1; dy <= 5; dy++) { const w = Math.round(Math.sqrt(25 - dy * dy)); px(ctx, cx - w, cy + dy, '#9fd4f5', w * 2 + 1, 1) }
  px(ctx, cx + 2, cy - 3, '#fff2a8', 2, 2)
  const off = f ? ((f >> 2) % 12) - 6 : -2
  for (const [dx, dy, n] of [[-2, 1, 5], [-1, 0, 3]]) {
    for (let i = 0; i < n; i++) { const qx = cx + off + dx + i, qy = cy + dy; if ((qx - cx) ** 2 + (qy - cy) ** 2 <= 20) px(ctx, qx, qy, '#ffffff') }
  }
  px(ctx, cx - 3, cy - 2, '#2a3a5a'); px(ctx, cx - 2, cy - 3, '#2a3a5a'); px(ctx, cx - 1, cy - 2, '#2a3a5a')
}

function gear(ctx, cx, cy, r, a, c, d) {
  for (let i = 0; i < 8; i++) { const t = a + (i * Math.PI) / 4; px(ctx, Math.round(cx + Math.cos(t) * (r + 1)), Math.round(cy + Math.sin(t) * (r + 1)), c) }
  disc(ctx, cx, cy, r, c); disc(ctx, cx, cy, r - 2, d); px(ctx, cx, cy, '#2a2024')
}
function gears(ctx, x, b, f) {
  px(ctx, x + 1, b - 1, C.woodDark, 16, 1)
  gear(ctx, x + 6, b - 8, 5, f * 0.12, C.brass, C.brassLo)
  gear(ctx, x + 13, b - 5, 3, 0.3 - f * 0.2, '#b0b8c8', '#6a7080')
}

// No step is known: a rolled scroll and two closed books.
function scrollAndBooks(ctx, x, b) {
  px(ctx, x + 1, b - 3, '#4f8f5a', 11, 3); px(ctx, x + 2, b - 2, C.parchment, 9, 1)
  px(ctx, x + 2, b - 6, '#8a5aa8', 9, 3); px(ctx, x + 3, b - 5, C.parchment, 7, 1)
  px(ctx, x + 13, b - 4, C.parchment, 6, 3); px(ctx, x + 13, b - 2, C.parchmentLo, 6, 1)
  px(ctx, x + 12, b - 4, C.parchmentLo, 1, 3); px(ctx, x + 19, b - 4, C.parchmentLo, 1, 3); px(ctx, x + 15, b - 4, '#a8423a', 1, 3)
}

const PROPS = { command: terminal, edit: quillAndPage, read: openBook, search: scryingOrb, subagent: familiar, web: skyMirror, tool: gears, none: scrollAndBooks }

// ---- the prop of each class: on its desk while it waits for the person, on the bookcase while it works or
// rests. Each sits with its bottom row on the surface. `lit` is false when the session is not working.
const CLASS_PROPS = {
  // An unrolled map with a dotted path and a red pin, and a small brass compass beside it.
  scout: { rows: ['......R.......', 'QpppppkppQ....', 'QpgpppppgQ.yyy', 'QppgpgpgpQ.yRy', 'QpppppppgQ.yyy', 'QQQQQQQQQQ....'],
    colors: { p: '#efe3c2', Q: '#cdbb92', g: '#4f8f5a', R: '#c0392b', k: '#3a2c22', y: '#c9a24a' } },
  // A slanted board with a blue plan pinned on it, and brass dividers in front.
  enricher: { rows: ['.....wwwwwww', '....wbbbbbbw', '....wbLLbLbw', '...wbbbbbbbw', '...wbLbLLbbw', '..wbbbbbbbbw', '..wwwwwwwwww', '..W..y...W..', '..W.y.y..W..'],
    colors: { w: '#7a5232', b: '#2f5fa8', L: '#cfe3ff', W: '#5a3a22', y: '#c9a24a' } },
  // A dark iron anvil with a bar on it that glows while the session works.
  builder: { rows: ['...oooooo...', 'aaaaaaaaaaa.', '.aAAAAAAAAA.', '....AAAAA...', '....AAAAA...', '...dddddddd.', '..dddddddddd'],
    colors: (lit) => ({ a: '#8a929c', A: '#5a616b', d: '#3a3f47', o: lit ? '#ffd27a' : '#9a6a3a' }) },
  // A wooden rack with three tubes: two green and one red.
  tester: { rows: ['.cc..cc..cc.', 'wccwwccwwccw', '.LL..LL..RR.', '.LL..LL..RR.', '.LL..LL..RR.', '.ll..ll..rr.', 'wwwwwwwwwwww', 'w..........w'],
    colors: { c: '#cfeff2', w: '#7a5232', L: '#5fe08a', l: '#3fae6a', R: '#e0604a', r: '#a8402f' } },
  // A gavel on a round block, beside a short stack of papers with red marks.
  judge: { rows: ['.HHH......ppp', '.HHHhhhh..pRp', '.HHH......ppp', 'bbbbbbb...pRp', 'BBBBBBB...ppp'],
    colors: { H: '#5a3a22', h: '#956640', b: '#956640', B: '#5a3a22', p: '#efe3c2', R: '#c0392b' } },
  // An iron-bound box with a brass padlock on the front.
  warden: { rows: ['.kkkkkkkkk.', 'kwwwwwwwwwk', 'kkkkkkkkkkk', 'kwwwy.ywwwk', 'kwwyyyyywwk', 'kwwyyYyywwk', 'kkkkkkkkkkk'],
    colors: { k: '#9aa3ad', w: '#5a3a22', y: '#c9a24a', Y: '#3a2a1c' } },
  // A round black inkwell, and a scroll that hangs over the front edge of the desk.
  scribe: { rows: ['.kk..........', 'kKKk.........', 'kKKk.pppppppp', 'kkkk.PPPPPPPP'],
    hang: ['pppppppp', 'plllllpp', 'pppppppp', 'pllllppp', 'pppppppp', '.PPPPPP.'],
    colors: { k: '#1a1420', K: '#3a2c5a', p: '#efe3c2', P: '#cdbb92', l: '#3a2c22' } },
}
/** The prop of a class drawn with its bottom row just above `base`; on a desk, a hanging part goes over its front edge. */
function classProp(ctx, id, x, base, { lit = false, desk = false } = {}) {
  const p = CLASS_PROPS[id]
  if (!p) return
  const pal = typeof p.colors === 'function' ? p.colors(lit) : p.colors
  if (id === 'builder' && lit) glow(ctx, x + 6, base - p.rows.length, '#ffd27a', [[6, 0.06], [4, 0.1]])
  pixels(ctx, p.rows, x, base - p.rows.length, pal)
  if (desk && p.hang) pixels(ctx, p.hang, x + 5, base, pal)
}
// The bookcase's third shelf, cleared of its books, holds the class's prop while the session works or rests.
function shelfProp(ctx, id, lit) {
  const p = CLASS_PROPS[id]
  if (!p) return
  px(ctx, 78, 29, '#1e130b', 14, 9)
  px(ctx, 78, 29, 'rgba(0, 0, 0, 0.35)', 14, 1)
  const w = p.rows[0].length
  classProp(ctx, id, 78 + Math.max(0, Math.floor((14 - w) / 2)), 38, { lit })
}

function runes(ctx, cx, cy, frame, color) {
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2 + frame * 0.06
    px(ctx, Math.round(cx + Math.cos(a) * 13), Math.round(cy + Math.sin(a) * 3), i % 4 === 0 ? color : rgba(color, 0.4))
  }
}

function sparks(ctx, gx, gy, tx, ty, frame, color) {
  for (let i = 0; i < 3; i++) {
    const t = ((frame + i * 4) % 12) / 12
    px(ctx, Math.round(gx + (tx - gx) * t), Math.round(gy + (ty - gy) * t - Math.sin(t * Math.PI) * 5), t < 0.3 ? '#ffffff' : color)
  }
}

function cauldron(ctx, frame) {
  const cx = 60
  glow(ctx, cx, 42, '#7be07b', [[14, 0.04], [10, 0.06]])
  // The fire under it.
  px(ctx, cx - 7, 60, '#4a2a14', 14, 2); px(ctx, cx - 6, 60, '#6a3a1a', 5, 1); px(ctx, cx + 2, 61, '#6a3a1a', 5, 1)
  for (let i = 0; i < 5; i++) {
    const h = 2 + ((i * 7 + (frame >> 1)) % 3)
    px(ctx, cx - 5 + i * 2 + (i > 2 ? 1 : 0), 60 - h, i % 2 ? C.flame : '#ff7a3a', 2, h)
  }
  px(ctx, cx - 1, 57, C.flameHi, 2, 2)
  // The legs, the pot and the brew.
  px(ctx, cx - 10, 52, '#1e1e24', 2, 10); px(ctx, cx + 8, 52, '#1e1e24', 2, 10)
  for (let dy = -6; dy <= 6; dy++) { const w = Math.round(10 * Math.sqrt(1 - (dy / 7) ** 2)); px(ctx, cx - w, 51 + dy, '#25252d', w * 2 + 1, 1) }
  for (let dy = -4; dy <= 5; dy++) { const w = Math.round(9 * Math.sqrt(1 - (dy / 7) ** 2)); px(ctx, cx - w, 51 + dy, '#31313b', 3, 1) }
  px(ctx, cx - 11, 44, '#3b3b46', 23, 2); px(ctx, cx - 10, 44, '#55556a', 21, 1)
  px(ctx, cx - 9, 45, '#5fd36a', 19, 1); px(ctx, cx - 5, 45, '#9ff09a', 4, 1)
  for (let i = 0; i < 3; i++) {
    const t = (frame + i * 5) % 15
    if (t < 11) px(ctx, cx - 5 + i * 5 + (t % 4 < 2 ? 0 : 1), 43 - t, t < 6 ? '#9ff09a' : 'rgba(123, 224, 123, 0.45)', t < 3 ? 2 : 1, t < 3 ? 2 : 1)
  }
}

function hearth(ctx, lit) {
  const x = 48, y = 27, w = 25
  px(ctx, x, y, C.frameLo, w, FLOOR - y)
  for (let row = 0; y + 1 + row * 5 < FLOOR; row++) {
    for (let bx = x + (row % 2 ? 0 : 3); bx < x + w - 1; bx += 6) px(ctx, bx, y + 1 + row * 5, row % 2 ? C.frame : C.frameHi, Math.min(5, x + w - 1 - bx), 4)
  }
  arch(ctx, x + 4, y + 7, w - 8, FLOOR - y - 7, 8, '#120c0a')
  px(ctx, x - 3, y - 3, C.woodLight, w + 6, 2); px(ctx, x - 3, y - 3, C.woodHi, w + 6, 1); px(ctx, x - 2, y - 1, C.woodDark, w + 4, 1)
  px(ctx, x - 2, FLOOR, C.frameLo, w + 4, 2); px(ctx, x - 2, FLOOR, C.frame, w + 4, 1)
  const log = lit ? '#5a3418' : '#2a2220'
  px(ctx, x + 6, FLOOR - 3, log, 13, 2); px(ctx, x + 8, FLOOR - 5, log, 9, 2)
  px(ctx, x + 6, FLOOR - 3, lit ? '#8a5a2a' : '#3a3030', 1, 2); px(ctx, x + 16, FLOOR - 5, lit ? '#8a5a2a' : '#3a3030', 1, 2)
  if (lit) {
    for (const [ex, ey, c] of [[9, -3, '#ff7a3a'], [12, -2, '#ffb347'], [15, -3, '#ff5a2a'], [11, -5, '#ff9a3a'], [14, -4, '#ffd27a']]) px(ctx, x + ex, FLOOR + ey, c)
    px(ctx, x + 10, FLOOR - 8, '#ff7a3a', 2, 3); px(ctx, x + 13, FLOOR - 7, C.flame, 2, 2); px(ctx, x + 11, FLOOR - 7, C.flameHi)
  } else {
    for (let i = 0; i < 12; i++) px(ctx, x + 6 + i, FLOOR - 1, i % 3 ? '#5a5a62' : '#46464e')
    px(ctx, x + 9, FLOOR - 2, '#6a6a72', 3, 1)
  }
}

function armchair(ctx, x, y, front) {
  const back = '#7a2f3a', seat = '#8f3a46', side = '#6a2832', dark = '#4e1c24', hi = '#a34b56'
  if (front) {
    for (const ax of [x - 1, x + 27]) { arch(ctx, ax, y + 8, 6, 15, 3, side); px(ctx, ax + 1, y + 10, hi, 1, 11) }
    return
  }
  arch(ctx, x + 2, y, 28, 16, 7, back)
  px(ctx, x + 4, y + 3, hi, 1, 12)
  for (const ty of [y + 5, y + 10]) for (let tx = x + 8; tx < x + 28; tx += 6) px(ctx, tx, ty, dark)
  px(ctx, x + 1, y + 15, seat, 30, 6); px(ctx, x + 1, y + 15, hi, 30, 1)
  px(ctx, x, y + 21, dark, 32, 3)
  px(ctx, x + 1, y + 24, C.woodDark, 2, 3); px(ctx, x + 29, y + 24, C.woodDark, 2, 3)
  px(ctx, x, y + 27, 'rgba(0, 0, 0, 0.3)', 32, 1)
}

function zzz(ctx, x, y) {
  const glyph = [[0, 0], [1, 0], [2, 0], [3, 0], [2, 1], [1, 2], [0, 3], [1, 3], [2, 3], [3, 3]]
  ;[[0, 4, 1], [5, 0, 0.6]].forEach(([dx, dy, a]) => { for (const [gx, gy] of glyph) px(ctx, x + dx + gx, y + dy + gy, `rgba(233, 230, 255, ${a})`) })
}

function lantern(ctx, x, y, strong) {
  glow(ctx, x + 2, y + 5, '#ffb347', [[18, 0.05], [13, 0.07], [8, strong ? 0.18 : 0.12], [4, 0.12]])
  px(ctx, x + 1, y, '#2a2024', 3, 1)
  px(ctx, x, y + 1, C.brassLo, 5, 1); px(ctx, x + 1, y + 1, C.brass, 3, 1)
  px(ctx, x, y + 2, '#ffcf6b', 5, 5)
  px(ctx, x + 2, y + 3, '#fff6d6', 1, 3)
  px(ctx, x, y + 2, C.brassLo, 1, 5); px(ctx, x + 4, y + 2, C.brassLo, 1, 5)
  px(ctx, x, y + 7, C.brassLo, 5, 1); px(ctx, x + 1, y + 8, C.brass, 3, 1)
}

// A rolled letter with a red seal: there is something for the person to read.
function letter(ctx, x, b) {
  px(ctx, x, b - 4, C.parchment, 14, 3); px(ctx, x, b - 2, C.parchmentLo, 14, 1)
  px(ctx, x - 1, b - 4, C.parchmentLo, 1, 3); px(ctx, x + 14, b - 4, C.parchmentLo, 1, 3)
  px(ctx, x + 6, b - 4, '#a8423a', 1, 3); disc(ctx, x + 7, b - 3, 1, '#c0392b'); px(ctx, x + 7, b - 3, '#e0604a')
}

// ---- one room for one session. The back layer never moves, so the loop below draws it once per
// room and keeps a copy; the front layer is drawn on every frame.
function back(ctx, room) {
  const look = lookOf(room.seed, room.agent, room.cls)
  const r = rng(`${room.seed}:room`)
  const state = room.state
  const level = levelOf(room.level)
  wall(ctx)
  skyWindow(ctx, 3, 8, r)
  starMap(ctx, 26, 8, r)
  banner(ctx, 56, 4, look.robe, look.emblem)
  bookcase(ctx, 76, 8, 18, 44, r)
  const onDesk = look.cls && (state === 'asks' || state === 'yourturn')
  if (look.cls && !onDesk) shelfProp(ctx, look.cls, state === 'working')
  rug(ctx, 14, 59, 44, 9, RUGS[Math.floor(r() * RUGS.length)])
  if (state === 'parked' || state === 'ended') {
    hearth(ctx, state === 'parked')
    armchair(ctx, 12, 34)
    if (state === 'parked') {
      if (level >= 5) aura(ctx, 27, 46, look)
      sprite(ctx, ranked(styled(hatted(SIT, look), look.style, -2), level, SIT), 19, 30, paletteOf(look), true)
    }
    armchair(ctx, 12, 34, true)
    // A dozing mage of rank 3 or more leans the staff by the chair, and its cat sleeps by the fire.
    if (state === 'parked' && level >= 3 && !look.item) staff(ctx, 46, 30, 58, GLOW.none, level)
    if (state === 'parked' && level >= 4) sprite(ctx, grid(CAT_ASLEEP), 48, 57, CAT_COLORS)
    candle(ctx, 70, 24, state === 'parked' ? room.cache : 0, 0)
    if (state === 'parked') { ctx.fillStyle = 'rgba(8, 10, 30, 0.32)'; ctx.fillRect(0, 0, W, H); glow(ctx, 60, 48, '#ff8c3c', [[12, 0.06], [7, 0.08]]); zzz(ctx, 38, 22) }
    else {
      ctx.fillStyle = 'rgba(6, 8, 24, 0.58)'; ctx.fillRect(0, 0, W, H)
      for (let i = 0; i < 9; i++) px(ctx, 6 + i + Math.floor(i / 2), FLOOR + 3 + i, 'rgba(170, 180, 255, 0.10)', 14, 1)
    }
    return
  }
  if (state === 'background') return
  // A class that waits for the person has a longer desk: its prop on the left, then the letter, then the candle.
  if (onDesk) desk(ctx, 42, 38)
  else desk(ctx)
  if (state !== 'working') {
    if (onDesk) { classProp(ctx, look.cls, 45, DESK + 2, { desk: true }); letter(ctx, 60, DESK + 2) }
    else letter(ctx, 57, DESK + 2)
    ctx.fillStyle = 'rgba(255, 179, 71, 0.07)'; ctx.fillRect(0, 0, W, H)
  }
}

function front(ctx, room, frame) {
  const look = lookOf(room.seed, room.agent, room.cls)
  const state = room.state
  const level = levelOf(room.level)
  const f = room.still ? 0 : frame
  if (state === 'working') {
    const step = Object.hasOwn(PROPS, room.step || '') ? room.step : 'none'
    const color = GLOW[step]
    runes(ctx, 35, 64, f, color)
    PROPS[step](ctx, 51, DESK + 2, f)
    candle(ctx, 72, DESK + 2, room.cache, f)
    const cast = room.still || frame % 24 < 18
    mage(ctx, look, cast ? CAST : STAND, 26, 29, cast ? tint(color, 0.4) : color, level)
    if (!room.still && cast) sparks(ctx, 41, 23, 59, DESK - 6, frame, color)
    return
  }
  if (state === 'background') {
    cauldron(ctx, f)
    candle(ctx, 19, 35, room.cache, f)
    mage(ctx, look, STAND, 22, 29, '#7be07b', level)
    return
  }
  if (state === 'asks' || state === 'yourturn') {
    candle(ctx, look.cls ? 76 : 72, DESK + 2, room.cache, f)
    // A question pulses the lantern and makes it sway; a finished turn keeps it steady.
    const pulse = state === 'asks' && !room.still
    const sway = pulse && frame % 8 >= 4 ? 1 : 0
    if (look.item) {
      // A class holds its item, so its lantern hangs from an iron bracket on the wall beside it.
      mage(ctx, look, STAND, 28, 29, '#ffcf6b', level)
      px(ctx, 50, 20, '#2a2024', 2, 6); px(ctx, 46, 22, '#2a2024', 5, 1); px(ctx, 47, 23, '#2a2024', 1, 1)
    } else {
      mage(ctx, look, CAST, 28, 29, '#ffcf6b', level)
      px(ctx, 43, 23, '#8a5a32', 4, 1)
    }
    lantern(ctx, 45, 24 + sway, pulse && frame % 8 < 4)
  }
}

/**
 * Paints one room for one session at one frame. `room.step` is the kind of step a working session is on,
 * `room.level` the person's rank level from 0 to 5, which makes the mage look stronger, and `room.cls` the look
 * of the session's class, when the board started it as one.
 */
export function paintRoom(ctx, room, frame) {
  CW = W; CH = H
  ctx.clearRect(0, 0, W, H)
  back(ctx, room)
  front(ctx, room, frame)
}

/**
 * Paints the Library: tall shelves full of books, a ladder, a reading desk with an open book, a warm
 * lamp and a globe, on a canvas the size of a room. `books` of the books on the shelves have a gold
 * band: the Library's own books. The other places on the shelves hold plain books, so the shelves
 * always look full. `frame` moves the lamp's flame.
 */
export function paintLibrary(canvas, { books = 12, frame = 0 } = {}) {
  if (canvas.width !== W) canvas.width = W
  if (canvas.height !== H) canvas.height = H
  const ctx = canvas.getContext('2d')
  CW = W; CH = H
  ctx.clearRect(0, 0, W, H)
  const r = rng('library')
  wall(ctx)
  // Three tall bookcases cover the back wall; the gold books fill them from the left.
  let left = Math.max(0, Math.floor(books))
  for (const x of [3, 34, 65]) {
    const before = left
    bookcase(ctx, x, 6, 28, 46, r, { own: left })
    left = Math.max(0, before - 4 * 9)
  }
  rug(ctx, 22, 60, 52, 9, RUGS[0])
  // The ladder leans on the middle case.
  for (let i = 0; i < 52; i++) {
    const y = 9 + i, dx = Math.round(i * 0.16)
    if (i % 6 === 4) { px(ctx, 55 + dx, y, '#b8854f', 7, 1); px(ctx, 55 + dx, y + 1, C.woodDark, 7, 1) }
    px(ctx, 54 + dx, y, '#c8925a'); px(ctx, 62 + dx, y, '#c8925a')
    px(ctx, 53 + dx, y, C.line); px(ctx, 55 + dx, y, C.woodDark); px(ctx, 63 + dx, y, C.woodDark)
  }
  px(ctx, 53, 8, C.brass, 11, 1)
  // The globe on its stand.
  const gx = 84, gy = 44
  px(ctx, gx - 1, gy + 7, C.woodDark, 3, 9); px(ctx, gx - 4, FLOOR + 6, C.woodDark, 9, 2)
  disc(ctx, gx, gy, 6, '#2f6fa8')
  for (const [dx, dy, w] of [[-4, -3, 3], [-3, -2, 4], [-2, -1, 3], [1, 0, 3], [2, 1, 3], [1, 2, 2], [-3, 3, 2]]) px(ctx, gx + dx, gy + dy, '#5a9a4a', w, 1)
  px(ctx, gx - 3, gy - 4, 'rgba(255, 255, 255, 0.5)', 2, 1)
  for (let dy = -7; dy <= 7; dy++) px(ctx, gx + Math.round(Math.sqrt(49 - dy * dy)), gy + dy, C.brass)
  px(ctx, gx, gy - 8, C.brass, 1, 2)
  // The reading desk with an open book and a lamp.
  desk(ctx, 8, 30)
  openBook(ctx, 12, DESK + 2, 0)
  const lx = 33, ly = DESK
  glow(ctx, lx + 1, ly - 9, '#ffbe64', [[18, 0.04], [12, 0.06], [7, frame % 6 < 3 ? 0.1 : 0.08]])
  px(ctx, lx - 2, ly - 1, C.brassLo, 6, 1); px(ctx, lx, ly - 4, C.brass, 2, 3)
  px(ctx, lx - 2, ly - 9, '#e8d090', 6, 5); px(ctx, lx - 2, ly - 9, C.brassHi, 6, 1); px(ctx, lx + 3, ly - 8, C.brassLo, 1, 4)
  px(ctx, lx, ly - 11 - (frame % 4 < 2 ? 1 : 0), C.flame, 2, 2 + (frame % 4 < 2 ? 1 : 0)); px(ctx, lx, ly - 10, C.flameHi)
}

// ---- the animation loop: one timer for all canvases, a few frames a second, stopped while the page
// is hidden and whenever no room moves. Calm by default: the eye should go to what needs the person,
// not to busy rooms that need nothing. The person picks the motion:
//   needs (the default): only a room that just started to need the person moves, for 10 seconds, and then
//     holds a steady lamp; every other room is a still picture, drawn again when its state or step changes;
//   all: every room that works or waits moves, as before;
//   off: nothing moves.
// Nothing moves either when the person asked their system for less motion.
let frame = 0
let timer = null
const MOVES = new Set(['working', 'background', 'asks', 'yourturn'])
const WAITS = new Set(['asks', 'yourturn'])
/** How long a room that just started to need the person moves, in milliseconds. */
export const CALM_MS = 10000
/** The motion choices, in the order the settings show them. */
export const MOTIONS = ['needs', 'all', 'off']
const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
let mode = 'needs'
/** Whether a room moves now: by the person's choice, the system setting, its state and when it started to wait. */
export function moves(room, { motion = 'needs', arrived = 0, now = Date.now(), reduced = false } = {}) {
  if (reduced || motion === 'off') return false
  if (motion === 'all') return MOVES.has(room.state)
  return WAITS.has(room.state) && arrived > 0 && now - arrived < CALM_MS
}
const moving = (p) => moves(p.room, { motion: mode, arrived: p.arrived, reduced: still() })

// The kind of step a working session is on. The page gives it as data-step on the canvas, from the
// session's last step; without it, the room reads the first word of what its plate says the session does.
const KINDS = [
  ['command', /^(running|run|build|install|deploy|test|start|execut|compil|lint|check)/],
  ['search', /^(searching|search|find|grep|look(s|ing)? for|hunt|trac|scan)/],
  ['read', /^(reading|read|review|stud|inspect|look(s|ing)? (at|over|through|into)|compar|open)/],
  ['edit', /^(editing|edit|writ|chang|fix|add|updat|refactor|renam|remov|mov|creat|implement|patch|replac|delet|clean)/],
  ['subagent', /^(subagent|hand|delegat|spawn)/],
  ['web', /^(web|brows|fetch|look(s|ing)? up|download|visit)/],
  ['tool', /^tool/],
]
function stepOf(c) {
  if (c.dataset.step) return c.dataset.step
  const text = (c.closest?.('.room')?.querySelector('.what')?.textContent || '').trim().toLowerCase()
  return KINDS.find(([, re]) => re.test(text))?.[0] || 'none'
}

// The looks of the classes on the board, by class id: the page gives them with setClassLooks, and a room's
// canvas names its class with data-class.
let looks = new Map()
/** Tells the tower the looks of the classes, as { id: look } from the class files. */
export function setClassLooks(map = {}) {
  looks = new Map(Object.entries(map || {}).filter(([, l]) => l && Array.isArray(l.robe)))
}
function roomsIn(root) {
  return [...root.querySelectorAll('canvas[data-room]')].map((c) => {
    if (c.width !== W) c.width = W
    if (c.height !== H) c.height = H
    const ctx = c.getContext('2d')
    const cls = c.dataset.class ? looks.get(c.dataset.class) : null
    const room = { state: c.dataset.state, agent: c.dataset.agent, seed: c.dataset.seed, cache: Number(c.dataset.cache) || 0, level: levelOf(c.dataset.level), cls: cls ? { ...cls, id: cls.id || c.dataset.class } : null }
    if (room.state === 'working') room.step = stepOf(c)
    return { ctx, room, back: null, arrived: Number(c.dataset.arrived) || 0 }
  })
}

function draw(p) {
  CW = W; CH = H
  p.ctx.clearRect(0, 0, W, H)
  if (p.back) p.ctx.drawImage(p.back, 0, 0)
  else back(p.ctx, p.room)
  front(p.ctx, p.room, frame)
}

let painted = []
const stop = () => { if (timer) { clearInterval(timer); timer = null } }
function tick() {
  if (document.hidden) return
  frame++
  let any = false
  for (const p of painted) {
    if (!p.ctx.canvas.isConnected) continue
    if (moving(p)) { any = true; p.room.still = false; draw(p) }
    else if (!p.room.still) { p.room.still = true; paintRoom(p.ctx, p.room, 0) } // its 10 seconds are over: a steady lamp
  }
  if (!any) stop()
}
/**
 * Finds the room canvases under `root` and paints them now. `motion` is the person's choice: 'needs', 'all' or
 * 'off' (`paused` is the same as 'off'). A canvas names when its session started to need the person with
 * data-arrived, and the kind of step a working session is on with data-step.
 */
export function mountTower(root, { motion = 'needs', paused = false } = {}) {
  mode = paused ? 'off' : MOTIONS.includes(motion) ? motion : 'needs'
  painted = roomsIn(root)
  for (const p of painted) {
    const go = moving(p)
    p.room.still = !go
    paintRoom(p.ctx, p.room, go ? frame : 0)
    if (go) {
      const copy = document.createElement('canvas')
      copy.width = W; copy.height = H
      const cx = copy.getContext('2d')
      if (cx) { back(cx, p.room); p.back = copy }
    }
  }
  if (!painted.some(moving)) return stop()
  if (!timer) timer = setInterval(tick, 1000 / FPS)
}

/** The size of a mage's picture alone, as paintMage draws it. */
export const MAGE_W = 38, MAGE_H = 42
/**
 * Paints one mage alone, standing, on a clear canvas of MAGE_W by MAGE_H pixels: the person's own mage in
 * the Library, at their rank `level` from 0 to 5. Nothing moves.
 */
export function paintMage(canvas, { level = 0, seed = 'library', agent = 'Claude Code', gem = GLOW.none } = {}) {
  if (canvas.width !== MAGE_W) canvas.width = MAGE_W
  if (canvas.height !== MAGE_H) canvas.height = MAGE_H
  const ctx = canvas.getContext('2d')
  CW = MAGE_W; CH = MAGE_H
  ctx.clearRect(0, 0, MAGE_W, MAGE_H)
  mage(ctx, lookOf(seed, agent), STAND, 15, 6, gem, levelOf(level))
}

/** The size of a session's portrait in the quiet pixel tower, in pixels of the drawing. */
export const PORTRAIT = 24
/**
 * Paints the still portraits under `root`: each canvas[data-portrait] shows its session's mage from the hat to the
 * belt, on a clear canvas of PORTRAIT by PORTRAIT pixels, so the page's own tile shows behind it. It names its
 * session as a room's canvas does (data-state, data-agent, data-seed, data-level, data-class). A session that asks
 * or finished its turn raises a hand; an idle or ended one has its eyes shut. No staff, prop or glow, and nothing
 * moves: each portrait is painted once.
 */
export function paintPortraits(root) {
  for (const c of root.querySelectorAll('canvas[data-portrait]')) {
    if (c.width !== PORTRAIT) c.width = PORTRAIT
    if (c.height !== PORTRAIT) c.height = PORTRAIT
    const ctx = c.getContext('2d')
    if (!ctx) continue
    const cls = c.dataset.class ? looks.get(c.dataset.class) : null
    const look = lookOf(c.dataset.seed || 'portrait', c.dataset.agent, cls ? { ...cls, id: cls.id || c.dataset.class } : null)
    const state = c.dataset.state
    const pose = state === 'asks' || state === 'yourturn' ? CAST : STAND
    CW = PORTRAIT; CH = PORTRAIT
    ctx.clearRect(0, 0, PORTRAIT, PORTRAIT)
    sprite(ctx, ranked(styled(hatted(pose, look), look.style), levelOf(c.dataset.level), pose), 3, 1, paletteOf(look), state === 'parked' || state === 'ended')
  }
}

/** The size of a class's picture on its card in the Summon picker. */
export const CARD_W = 40, CARD_H = 46
/**
 * Paints a class for its card: its mage standing in front of its banner, holding its item, on a strip of floor,
 * on a canvas of CARD_W by CARD_H pixels. `look` is the class's look from its file. Nothing moves.
 */
export function paintClassCard(canvas, look, { agent = 'Claude Code', level = 0, id = look?.id } = {}) {
  if (canvas.width !== CARD_W) canvas.width = CARD_W
  if (canvas.height !== CARD_H) canvas.height = CARD_H
  const ctx = canvas.getContext('2d')
  CW = CARD_W; CH = CARD_H
  ctx.clearRect(0, 0, CARD_W, CARD_H)
  px(ctx, 0, 0, C.mortar, CARD_W, CARD_H)
  for (let row = 0, y = 0; y < 40; row++, y += 6) for (let x = row % 2 ? -6 : 0, i = 0; x < CARD_W; i++, x += 12) { px(ctx, x + 1, y + 1, C.stone[(row + i) % C.stone.length], 11, 5); px(ctx, x + 1, y + 1, C.stoneHi, 10, 1) }
  px(ctx, 0, 40, C.plank[0], CARD_W, 6); px(ctx, 0, 40, C.seam, CARD_W, 1); px(ctx, 0, 41, C.plankHi, CARD_W, 1)
  const l = lookOf(id || 'class', agent, look ? { ...look, id } : null)
  banner(ctx, 25, 1, l.robe, l.emblem)
  mage(ctx, l, STAND, 5, 7, GLOW.none, levelOf(level))
}

/**
 * Paints the Summon door at the foot of the tower on a 44 by 36 canvas: a wooden door with iron bands in a
 * stone arch, a brass star on the keystone, a torch on each side and warm light under the door. Nothing moves.
 */
export function paintDoor(canvas) {
  const DW = 44, DH = 36
  if (canvas.width !== DW) canvas.width = DW
  if (canvas.height !== DH) canvas.height = DH
  const ctx = canvas.getContext('2d')
  CW = DW; CH = DH
  ctx.clearRect(0, 0, DW, DH)
  // The stone arch, its blocks and the keystone with a brass star.
  arch(ctx, 6, 2, 32, 34, 16, C.line)
  arch(ctx, 7, 3, 30, 33, 15, C.frameLo)
  for (let y = 4; y < DH; y += 5) { px(ctx, 7, y, C.frameHi, 3, 1); px(ctx, 34, y, C.frameHi, 3, 1) }
  px(ctx, 19, 1, C.frame, 6, 5); px(ctx, 19, 1, C.frameHi, 6, 1)
  px(ctx, 21, 2, C.brassHi, 2, 3); px(ctx, 20, 3, C.brass, 4, 1)
  // The door: planks, two iron bands with studs, a ring and the light under it.
  arch(ctx, 11, 7, 22, 29, 11, '#4a2e17')
  arch(ctx, 12, 8, 20, 28, 10, '#6b4423')
  for (let x = 16; x < 32; x += 4) px(ctx, x, 9, '#4f3119', 1, 26)
  for (const y of [15, 27]) { px(ctx, 12, y, '#2a2024', 20, 2); for (let x = 14; x < 32; x += 4) px(ctx, x, y, '#8a929c') }
  px(ctx, 13, 9, 'rgba(255, 255, 255, 0.10)', 1, 26)
  disc(ctx, 27, 22, 2, C.brassLo); px(ctx, 27, 22, '#6b4423'); px(ctx, 26, 20, C.brassHi)
  px(ctx, 12, 34, '#ffcf6b', 20, 1); px(ctx, 12, 35, 'rgba(255, 207, 107, 0.45)', 20, 1)
  // A torch on each side, on an iron bracket.
  for (const tx of [2, 40]) {
    glow(ctx, tx + 1, 12, '#ffb347', [[6, 0.07], [3, 0.12]])
    px(ctx, tx, 14, '#5a3a22', 2, 6); px(ctx, tx - 1, 19, '#2a2024', 4, 1)
    px(ctx, tx, 11, C.flame, 2, 3); px(ctx, tx, 10, '#ff7a3a', 1, 1); px(ctx, tx + 1, 12, C.flameHi)
  }
}

/**
 * Paints the spire on top of the tower: slate tiles, a lit window, the moon and stars, on a 180 by 66 canvas.
 * The logo crowns it: the 16 pixel mark, whose ring rests on the spire's tip and whose globe glows. With
 * `sky: false` it paints only the spire, the logo and a dim window: no moon and no stars.
 */
export function paintSpire(canvas, { sky = true } = {}) {
  const SW = 180, SH = 66
  if (canvas.width !== SW) canvas.width = SW
  if (canvas.height !== SH) canvas.height = SH
  const ctx = canvas.getContext('2d')
  CW = SW; CH = SH
  ctx.clearRect(0, 0, SW, SH)
  // Stars, some brighter with a small cross, and the moon with its shadows.
  const r = rng('spire')
  for (let i = 0; i < (sky ? 26 : 0); i++) {
    const x = Math.floor(r() * SW), y = Math.floor(r() * 50)
    if ((Math.abs(x - 90) < 30 && y > 8) || (Math.abs(x - 90) < 11 && y < 18)) continue
    px(ctx, x, y, i % 4 ? C.starDim : C.star)
    if (i % 7 === 0) { px(ctx, x - 1, y, rgba(C.star, 0.4)); px(ctx, x + 1, y, rgba(C.star, 0.4)); px(ctx, x, y - 1, rgba(C.star, 0.4)); px(ctx, x, y + 1, rgba(C.star, 0.4)) }
  }
  if (sky) {
    glow(ctx, 152, 15, '#f4efd2', [[13, 0.04], [11, 0.05]])
    disc(ctx, 152, 15, 9, C.moon)
    disc(ctx, 148, 12, 2, C.moonLo); disc(ctx, 155, 18, 3, C.moonLo); px(ctx, 151, 20, C.moonLo, 2, 1); px(ctx, 157, 11, C.moonLo, 2, 2)
  }
  // The spire: rows of slate tiles that widen towards the base, lit by the moon on the right.
  for (let y = 12; y < SH; y++) {
    const half = Math.round((y - 12) * 0.62) + 1
    const row = Math.floor((y - 12) / 3)
    px(ctx, 90 - half, y, '#3e4a6b', half * 2, 1)
    px(ctx, 90, y, '#4a5880', half, 1)
    if ((y - 12) % 3 === 0) px(ctx, 90 - half, y, '#2a3350', half * 2, 1)
    else for (let x = 90 - half + (row % 2 ? 2 : 5); x < 90 + half - 1; x += 6) px(ctx, x, y, '#2f3852')
    px(ctx, 90 - half, y, '#262e48', 1, 1); px(ctx, 90 + half - 1, y, '#5a6a94', 1, 1)
  }
  // The logo on the tip, in the board's own colours, with its legs on either side of the tip.
  paintMark(ctx, { size: 16, palette: 'board', tone: 'dark', x: 82, y: 0 })
  // A lit window in a small roof of its own.
  const wx = 84, wy = 40
  for (let i = 0; i < 6; i++) px(ctx, wx + 5 - i, wy - 6 + i, '#2f3852', 2 + i * 2, 1)
  px(ctx, wx - 1, wy - 1, '#262e48', 14, 2)
  px(ctx, wx, wy + 1, '#1d1715', 12, 14)
  if (sky) glow(ctx, wx + 6, wy + 8, '#ffcf6b', [[10, 0.05]])
  px(ctx, wx + 1, wy + 2, sky ? '#ffcf6b' : '#8a7a5a', 10, 12)
  px(ctx, wx + 1, wy + 2, sky ? '#ffe9a8' : '#9a8a68', 4, 5)
  px(ctx, wx + 5, wy + 2, '#1d1715', 2, 12); px(ctx, wx + 1, wy + 7, '#1d1715', 10, 1)
  px(ctx, wx - 1, wy + 15, '#5a6a94', 14, 1)
}
