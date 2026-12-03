// The pixel art of the Quiet pixel tower, the board's default look (look.js): each session's window with its mage,
// the spire, the Summon door, and the mages and classes that the Library, Summon and Settings show. Everything here is
// drawn from code: no image files, and nothing taken from any game. The page builds the HTML; this module paints the
// canvases.
//
// A window shows what its session does: a working mage writes with a quill under a small sign of its step, one that
// waits on its own work has an hourglass, one that needs the person holds up an amber lantern, an idle one has its
// eyes shut, and an ended room is empty. Only the windows of working and waiting sessions move, a little, on one
// timer (paintPortraits); every other picture is painted once.
//
// The mages grow stronger with the person's rank in the Library (rank.js), each level adding to the last:
//   1 a gold trim on the robe's hem   2 a belt with a small gem   3 a glowing staff tip
//   4 a cat beside the mage           5 a faint starry pattern on the robe and a calm glow around it
//
// A session the board started as a class (a Judge, a Builder and so on) wears its class's look instead of its agent's
// robe: the class's robe, hat and hair, and the item it holds in place of the staff. The agent still shows as the
// color of the belt buckle.
import { BRAND, paintMark } from './logo.js'
import { TOP_LEVEL } from './rank.js'
import { DEFAULT_MOTION, cleanMotion, onHiddenChange, pageHidden, workMoves } from './look.js'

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
// The color of the gem on a staff.
const GEM = '#59d0ff'

function hash(s) {
  let h = 2166136261
  for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) }
  return h >>> 0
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
let CW = 0, CH = 0 // the size of the canvas being painted: each painter sets it first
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
// The cat that keeps a mage company from rank 4 on, sitting up.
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
const CAT_COLORS = { F: '#d98a3a', f: '#a8622a', c: '#f2d2a8', Y: '#7be07b', n: '#f29a9a' }
const grid = (rows) => rows.map((r) => r.split(''))

// Hair styles change a few pixels of the head.
function styled(rows, style) {
  const g = rows.map((r) => r.split(''))
  const set = (y, x, c) => { if (g[y] && g[y][x] !== undefined) g[y][x] = c }
  if (style === 1) { for (const y of [14, 15]) { set(y, 4, 'A'); set(y, 12, 'A') } for (const y of [16, 17, 18]) { set(y, 4, 'A'); set(y, 3, 'A') } }
  if (style === 2) { for (let x = 5; x <= 11; x++) set(14, x, 'A'); set(14, 8, 's'); for (let x = 6; x <= 10; x++) set(15, x, 'A'); for (let x = 7; x <= 9; x++) set(16, x, 'A'); set(17, 8, 'A') }
  if (style === 3) { for (let y = 14; y <= 20; y++) set(y, 3, 'A'); set(21, 3, 'b') }
  return g
}

// Where the rank's marks go on a mage: the row of the hem, the row of the belt, and the places of the stars on the
// robe (row, column), always on the robe's own color.
const MARKS = { hem: 30, belt: 22, stars: [[18, 5], [20, 11], [23, 4], [24, 11], [25, 6], [26, 10], [27, 3], [28, 11]] }
const levelOf = (v) => Math.max(0, Math.min(TOP_LEVEL, Math.floor(Number(v) || 0)))

// Adds the marks of a rank to a mage's grid of letters: G gold trim, g gold dot, Z gem, T star.
function ranked(g, level) {
  const at = MARKS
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
// raised hand in row 9).
function hatted(pose, look) {
  if (!look.hatRows) return pose
  const rows = [...pose]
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
  sprite(ctx, ranked(styled(hatted(pose, look), look.style), level), x0, y0, paletteOf(look))
  if (item?.front) heldItem(ctx, item, ix, iy, gem, level)
  if (level >= 4) sprite(ctx, grid(CAT), x0 - 13, y0 + 22, CAT_COLORS)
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
























// ---- What the page needs from here besides the pictures.
/** How long a card that just started to need the person counts as new, in milliseconds: it fades once (quiet.css). */
export const CALM_MS = 10000
const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

// The looks of the classes on the board, by class id: the page gives them with setClassLooks, and a window's canvas
// names its class with data-class.
let looks = new Map()
/** Tells the tower the looks of the classes, as { id: look } from the class files. */
export function setClassLooks(map = {}) {
  looks = new Map(Object.entries(map || {}).filter(([, l]) => l && Array.isArray(l.robe)))
}

/** The size of a mage's picture alone, as paintMage draws it. */
export const MAGE_W = 38, MAGE_H = 42
/**
 * Paints one mage alone, standing, on a clear canvas of MAGE_W by MAGE_H pixels: the person's own mage in
 * the Library, at their rank `level` from 0 to 5. Nothing moves.
 */
export function paintMage(canvas, { level = 0, seed = 'library', agent = 'Claude Code', gem = GEM } = {}) {
  if (canvas.width !== MAGE_W) canvas.width = MAGE_W
  if (canvas.height !== MAGE_H) canvas.height = MAGE_H
  const ctx = canvas.getContext('2d')
  CW = MAGE_W; CH = MAGE_H
  ctx.clearRect(0, 0, MAGE_W, MAGE_H)
  mage(ctx, lookOf(seed, agent), STAND, 15, 6, gem, levelOf(level))
}

// ---- The quiet pixel tower (the look quiet-a): each session is a window in the tower's wall, a small room seen
// from outside with its mage behind the sill. A window is WIN_W by WIN_H pixels on a clear canvas, so the stone of
// the wall shows around its arch; quiet-pixel.css shows each pixel as 2 by 2 screen pixels, as it does the spire and
// the door. What the window shows says what the session does:
//   working        the mage writes with a quill, and a small sign on the wall shows the kind of step: a command, an
//                  edit, a read, a search, a helper, the web or a tool, lit softly in lavender
//   background     the mage stands still, and the sign shows an hourglass: it waits on work it started itself
//   asks, yourturn the mage holds up an amber lantern: amber is the one warm color, kept for what needs the person
//   parked         the room is dim and the mage's eyes are shut
//   ended          the room is dark and empty
// Only working and background windows move, by a few pixels, QUIET_FPS frames a second, on one shared timer. The
// timer runs only while at least one such window is on screen, the page is visible, the system allows motion and the
// board's Motion setting is not Off; it stops as soon as one of those is not true, and the windows hold still.
// Every other window is painted once.
/** The size of a window in the quiet pixel tower, in pixels of the drawing. */
export const WIN_W = 36, WIN_H = 28
/** How many frames a second a working window moves. */
export const QUIET_FPS = 3
/** The states whose windows move a little. */
export const LIVE = Object.freeze(['working', 'background'])
const Q = {
  frame: '#6a6484', sill: '#aaa4c0', sillMid: '#8a84a3', sillLo: '#625d7b',
  wall: { lit: ['#231e38', '#2c2645'], dim: ['#1c1a2c', '#232035'], dark: ['#15141e', '#1b1a26'] },
  plate: '#383050', plateEdge: '#5f5587', glyph: '#e6defc', sand: '#b4a6e0', light: '#b9a6ff',
  lamp: '#f2b552', lampHi: '#fff1cc', lampLo: '#8a5a1f', iron: '#2a2433',
  quill: '#f1edfa', quillLo: '#b9b1d3',
}
// The signs, 9 by 7: # is lit, c the cursor of a command (it blinks), s sand, g a grain of sand that falls.
const SIGNS = {
  command: ['.........', '.#.......', '..#......', '...#.....', '..#......', '.#..cccc.', '.........'],
  edit: ['.......#.', '......###', '.....###.', '....###..', '...###...', '..##.....', '.#.......'],
  read: ['##.....##', '#.##.##.#', '#...#...#', '#.##.##.#', '#...#...#', '.###.###.', '....#....'],
  search: ['..###....', '.#...#...', '.#...#...', '.#...#...', '..####...', '.....##..', '......##.'],
  subagent: ['.##...##.', '.##...##.', '.........', '####.####', '####.####', '####.####', '.........'],
  web: ['..#####..', '.#..#..#.', '#...#...#', '#########', '#...#...#', '.#..#..#.', '..#####..'],
  tool: ['...#.#...', '..#####..', '.##...##.', '..#...#..', '.##...##.', '..#####..', '...#.#...'],
  none: ['.........', '.........', '.........', '.#..#..#.', '.........', '.........', '.........'],
  wait: ['#########', '.#sssss#.', '..#sss#..', '...#g#...', '..#.g.#..', '.#.sss.#.', '#########'],
}
// The window's opening: a round top of radius 9 inside a one pixel frame. Its first and last pixel on each row.
const OPEN = { x: 1, y: 1, w: WIN_W - 2, h: WIN_H - 4, r: 9 }
function openRow(y) {
  const dy = y - OPEN.y
  if (dy < 0 || dy >= OPEN.h) return null
  const k = dy < OPEN.r ? OPEN.r - Math.round(Math.sqrt(OPEN.r * OPEN.r - (OPEN.r - dy) * (OPEN.r - dy))) : 0
  return [OPEN.x + k, OPEN.x + OPEN.w - k - 1]
}
// A soft round light that stays inside the opening: rings of see-through color, cut to each row of it.
function lightIn(ctx, cx, cy, c, rings) {
  for (const [r, a] of rings) {
    for (let dy = -r; dy <= r; dy++) {
      const row = openRow(cy + dy)
      if (!row) continue
      const w = Math.round(Math.sqrt(r * r - dy * dy))
      const x0 = Math.max(cx - w, row[0]), x1 = Math.min(cx + w, row[1])
      if (x1 >= x0) px(ctx, x0, cy + dy, rgba(c, a), x1 - x0 + 1, 1)
    }
  }
}
// The writing hand moves by these steps, one a frame: three short strokes, then a rest.
const STROKES = [[0, 0], [1, 0], [0, 0], [1, 0], [1, -1], [0, 0], [0, 0], [0, 0]]
// The light of the sign breathes in four steps.
const BREATH = [0, 1, 2, 1]
/**
 * Paints one window at `frame`: frame 0 is the still picture, which every window shows when nothing may move.
 * `w` is { state, step, look, level } as paintPortraits reads them from the canvas.
 */
export function paintWindow(ctx, w, frame = 0) {
  CW = WIN_W; CH = WIN_H
  ctx.clearRect(0, 0, WIN_W, WIN_H)
  const { state, look } = w
  const working = state === 'working', waiting = state === 'background', needs = state === 'asks' || state === 'yourturn'
  const room = state === 'ended' ? Q.wall.dark : state === 'parked' ? Q.wall.dim : Q.wall.lit
  // The frame, the opening and two faint courses of stone on its back wall.
  arch(ctx, 0, 0, WIN_W, WIN_H - 3, OPEN.r + 1, Q.frame)
  arch(ctx, OPEN.x, OPEN.y, OPEN.w, OPEN.h, OPEN.r, room[0])
  for (const y of [9, 17]) { const [a, b] = openRow(y); px(ctx, a, y, room[1], b - a + 1, 1) }
  for (const [x, y] of [[8, 10], [21, 10], [14, 18], [28, 18]]) px(ctx, x, y, room[1], 1, 7)
  // The sign on the wall, lit in lavender while the session works or waits on its own work.
  if (working || waiting) {
    const b = frame ? BREATH[frame % BREATH.length] : 1
    lightIn(ctx, 28, 10, Q.light, [[10, 0.04 + 0.01 * b], [7, 0.06 + 0.015 * b], [5, 0.05]])
    px(ctx, 25, 3, Q.iron, 1, 3); px(ctx, 31, 3, Q.iron, 1, 3)
    px(ctx, 23, 6, Q.plateEdge, 11, 9); px(ctx, 24, 6, Q.plate, 9, 9); px(ctx, 23, 7, Q.plate, 11, 7)
    const rows = SIGNS[waiting ? 'wait' : SIGNS[w.step] ? w.step : 'none']
    const blink = frame % 6 < 3, fall = frame % 3
    rows.forEach((r, y) => {
      for (let x = 0; x < r.length; x++) {
        const k = r[x]
        if (k === '.') continue
        if (k === 'c' && frame && !blink) continue
        if (k === 'g' && (y === 3 ? fall === 2 : fall !== 1)) continue
        px(ctx, 24 + x, 7 + y, k === 's' ? Q.sand : Q.glyph)
      }
    })
  }
  // The mage, from the hat to the belt. A session that works holds a quill and writes; one that needs the person
  // raises an amber lantern; an idle one has its eyes shut; an ended room is empty.
  if (state !== 'ended') {
    const x0 = 2, y0 = 2
    const pose = needs ? CAST : STAND
    const g = ranked(styled(hatted(pose, look), look.style), w.level || 0)
    if (working) for (const y of [20, 21]) if (g[y][15] === 'M') g[y][15] = '.'
    const pal = paletteOf(look)
    sprite(ctx, g, x0, y0, pal, state === 'parked')
    if (working) {
      const [dx, dy] = frame ? STROKES[frame % STROKES.length] : [0, 0]
      const hx = x0 + 15 + dx, hy = y0 + 20 + dy
      // The quill rises up and to the right from the hand, its feather at the top.
      px(ctx, hx + 1, hy - 1, Q.quillLo); px(ctx, hx + 1, hy - 2, Q.quill); px(ctx, hx + 2, hy - 3, Q.quill, 1, 2); px(ctx, hx + 3, hy - 5, Q.quill)
      px(ctx, hx, hy - 1, C.line); px(ctx, hx + 1, hy, C.line, 1, 2); px(ctx, hx, hy + 2, C.line)
      px(ctx, hx, hy, pal.M, 1, 2)
    }
    if (needs) {
      // The lantern hangs from the raised hand (column 15, rows 9 and 10), in front of the arm.
      const lx = x0 + 15, ly = y0 + 11
      lightIn(ctx, lx, ly + 4, Q.lamp, [[9, 0.05], [6, 0.08], [3, 0.12]])
      px(ctx, lx, ly, Q.iron)
      px(ctx, lx - 1, ly + 1, Q.lampLo, 3, 1); px(ctx, lx - 2, ly + 2, Q.lampLo, 5, 4); px(ctx, lx - 1, ly + 2, Q.lamp, 3, 4)
      px(ctx, lx, ly + 3, Q.lampHi, 1, 2); px(ctx, lx - 1, ly + 6, Q.lampLo, 3, 1)
    }
  }
  // The sill, over the foot of the opening.
  px(ctx, 0, WIN_H - 3, Q.sill, WIN_W, 1); px(ctx, 0, WIN_H - 2, Q.sillMid, WIN_W, 1); px(ctx, 0, WIN_H - 1, Q.sillLo, WIN_W, 1)
}

// The one timer of the quiet tower's windows, and what it may move.
let live = []
let quietTimer = null
let quietFrame = 0
let quietMode = DEFAULT_MOTION
let onScreen = null // the windows in the viewport, while an IntersectionObserver tells; null: every window counts
let seen = null
let listenedOn = null
// A page that shows: there is a page, and it has no data-hidden mark (look.js). Outside a page nothing moves.
const pageShown = () => typeof document !== 'undefined' && !pageHidden(document)
/**
 * Whether the windows may move now: the page shows, the system allows motion, and the Motion setting is at its
 * default, Working sessions and new needs.
 */
export function quietMayMove({ motion = quietMode, reduced = still(), visible = pageShown() } = {}) {
  return visible && !reduced && workMoves(motion)
}
const shown = (w) => w.c.isConnected !== false && (!onScreen || onScreen.has(w.c))
function quietTick() {
  live = live.filter((w) => w.c.isConnected !== false)
  if (!quietMayMove() || !live.some(shown)) return quietClock()
  quietFrame++
  // Each window is at its own point of its cycle, so the mages do not write in step.
  for (const w of live) if (shown(w)) paintWindow(w.ctx, w, quietFrame + w.phase)
}
/** Starts the timer when a live window shows and motion is allowed; else stops it and every window holds still. */
function quietClock() {
  const go = quietMayMove() && live.some(shown)
  if (go && !quietTimer) quietTimer = setInterval(quietTick, Math.round(1000 / QUIET_FPS))
  else if (!go && quietTimer) {
    clearInterval(quietTimer)
    quietTimer = null
    for (const w of live) paintWindow(w.ctx, w, 0)
  }
}
/** Whether the quiet tower's timer runs now, and how many windows may move: for the tests and the screenshots. */
export const quietClockState = () => ({ running: !!quietTimer, live: live.length })
// The page's hidden mark tells the timer when the page is hidden or shown again (look.js, markHidden), and the
// system when it asks for less motion.
function listen() {
  onHiddenChange(quietClock)
  if (typeof document === 'undefined' || listenedOn === document) return
  listenedOn = document
  try { matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', quietClock) } catch {}
}
// Only the windows in the viewport move: the page tells which ones show as the person scrolls.
function watchWindows(list) {
  seen?.disconnect()
  seen = null
  onScreen = null
  if (typeof IntersectionObserver !== 'function' || !list.length) return
  onScreen = new Set()
  seen = new IntersectionObserver((entries) => {
    for (const e of entries) e.isIntersecting ? onScreen.add(e.target) : onScreen.delete(e.target)
    quietClock()
  })
  for (const w of list) seen.observe(w.c)
}
/**
 * Paints the windows under `root`: each canvas[data-portrait] names its session as a room's canvas does (data-state,
 * data-agent, data-seed, data-level, data-class, and data-step for a working one). Each is painted once, still; then
 * the windows of working and background sessions move a little, on the one timer (quietClock). `motion` is the
 * board's Motion setting (look.js): only 'all', the default, lets them move; 'needs' and 'off' keep every window still.
 */
export function paintPortraits(root, { motion = DEFAULT_MOTION } = {}) {
  quietMode = cleanMotion(motion)
  const list = []
  for (const c of root.querySelectorAll('canvas[data-portrait]')) {
    if (c.width !== WIN_W) c.width = WIN_W
    if (c.height !== WIN_H) c.height = WIN_H
    const ctx = c.getContext('2d')
    if (!ctx) continue
    const cls = c.dataset.class ? looks.get(c.dataset.class) : null
    const w = {
      c, ctx, state: c.dataset.state, step: c.dataset.step || 'none', level: levelOf(c.dataset.level), phase: hash(c.dataset.seed || '') % 24,
      look: lookOf(c.dataset.seed || 'portrait', c.dataset.agent, cls ? { ...cls, id: cls.id || c.dataset.class } : null),
    }
    paintWindow(ctx, w, 0)
    if (LIVE.includes(w.state)) list.push(w)
  }
  live = list
  listen()
  watchWindows(list)
  quietClock()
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
  mage(ctx, l, STAND, 5, 7, GEM, levelOf(level))
}

/** The Summon door's size, QUIET_DOOR_W by QUIET_DOOR_H pixels, shown 2 by 2 screen pixels each. */
export const QUIET_DOOR_W = 32, QUIET_DOOR_H = 36
/**
 * Paints the Summon door at the foot of the Quiet pixel tower: a wooden door with iron bands in an arch of muted
 * stone, with no torches and no warm light, since warm light is kept for what needs the person. Nothing moves.
 */
export function paintDoor(canvas) {
  const DW = QUIET_DOOR_W, DH = QUIET_DOOR_H
  if (canvas.width !== DW) canvas.width = DW
  if (canvas.height !== DH) canvas.height = DH
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  CW = DW; CH = DH
  ctx.clearRect(0, 0, DW, DH)
  // The arch of dressed stone, with a joint every five rows on each side.
  arch(ctx, 0, 0, DW, DH, 16, Q.frame)
  arch(ctx, 1, 1, DW - 2, DH - 1, 15, Q.sillMid)
  for (let y = 9; y < DH; y += 5) { px(ctx, 1, y, Q.frame, 4, 1); px(ctx, DW - 5, y, Q.frame, 4, 1) }
  px(ctx, 14, 1, Q.sill, 4, 4); px(ctx, 14, 5, Q.frame, 4, 1)
  // The door: planks, two iron bands with studs, and a ring.
  arch(ctx, 5, 6, 22, DH - 6, 11, '#2e2232')
  arch(ctx, 6, 7, 20, DH - 7, 10, '#5a4336')
  for (let x = 10; x < 26; x += 4) px(ctx, x, 8, '#47342b', 1, DH - 8)
  px(ctx, 7, 9, '#6a5042', 1, DH - 9)
  for (const y of [15, 28]) { px(ctx, 6, y, Q.iron, 20, 2); for (let x = 8; x < 26; x += 4) px(ctx, x, y, '#8a86a0') }
  disc(ctx, 21, 22, 2, '#7a7494'); px(ctx, 21, 22, '#5a4336'); px(ctx, 20, 20, '#b4aecb')
}

/** The quiet pixel tower's spire: QUIET_SPIRE_W by QUIET_SPIRE_H pixels, shown 2 by 2 screen pixels each. */
export const QUIET_SPIRE_W = 60, QUIET_SPIRE_H = 44
let spireOf = null
const darkScheme = () => typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches
/**
 * Paints the spire on top of the Quiet pixel tower: a small cone of slate in the tower's violet, lit from the right,
 * with one dark window, and the logo's 16 pixel mark on its tip, in Aretuza.Code's colors for the page's light or dark
 * sky (it paints again when that setting changes). Nothing moves and nothing glows.
 */
export function paintSpire(canvas) {
  const SW = QUIET_SPIRE_W, SH = QUIET_SPIRE_H, cx = SW / 2
  if (canvas.width !== SW) canvas.width = SW
  if (canvas.height !== SH) canvas.height = SH
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  if (!spireOf && typeof matchMedia === 'function') {
    try { matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => { if (spireOf?.isConnected) paintSpire(spireOf) }) } catch {}
  }
  spireOf = canvas
  CW = SW; CH = SH
  ctx.clearRect(0, 0, SW, SH)
  for (let y = 12; y < SH; y++) {
    const half = Math.round((y - 12) * 0.62) + 1
    const row = Math.floor((y - 12) / 3)
    px(ctx, cx - half, y, '#443f66', half * 2, 1)
    px(ctx, cx, y, '#524c79', half, 1)
    if ((y - 12) % 3 === 0) px(ctx, cx - half, y, '#353152', half * 2, 1)
    else for (let x = cx - half + (row % 2 ? 2 : 5); x < cx + half - 1; x += 6) px(ctx, x, y, '#3a3659')
    px(ctx, cx - half, y, '#2c2946', 1, 1); px(ctx, cx + half - 1, y, '#6c6596', 1, 1)
  }
  paintMark(ctx, { size: 16, palette: BRAND, tone: darkScheme() ? 'dark' : 'light', glow: false, x: cx - 8, y: 0 })
  // One small window with a round top, dark, under a little roof of its own.
  const wx = cx - 3, wy = 30
  for (let i = 0; i < 4; i++) px(ctx, wx + 3 - i - 1, wy - 4 + i, '#353152', 2 + i * 2, 1)
  arch(ctx, wx - 1, wy, 8, 10, 4, Q.frame)
  arch(ctx, wx, wy + 1, 6, 9, 3, Q.wall.lit[0])
  px(ctx, wx - 1, wy + 10, Q.sill, 8, 1)
}
