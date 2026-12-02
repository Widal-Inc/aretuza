// The tower view of the sessions board: each session is a mage in a room, drawn in pixel art on a
// small canvas and animated by its state. Everything here is drawn from code: no image files, and
// nothing taken from any game. The page builds the rooms' HTML; this module paints the canvases.
//
//   working     casts at a desk; a rune circle turns under the mage
//   background  watches a cauldron: it waits for work it started itself
//   asks/yourturn  holds up a lantern at the top of the tower: it waits for the person
//   parked      sleeps in an armchair
//   ended       an empty, dark room
//
// The candle on each desk burns down with the minutes the session's cache stays warm.

export const W = 48, H = 36
const FPS = 6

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

function hash(s) {
  let h = 2166136261
  for (const c of String(s)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619) }
  return h >>> 0
}
export function lookOf(seed, agent) {
  const h = hash(seed)
  return {
    robe: ROBES[agent] || ROBES['Claude Code'],
    hat: HATS[h % HATS.length], band: BANDS[(h >>> 3) % BANDS.length],
    hair: HAIR[(h >>> 6) % HAIR.length], skin: SKIN[(h >>> 9) % SKIN.length],
    style: (h >>> 12) % 4, // 0 short hair, 1 long hair, 2 beard, 3 braid
    flip: ((h >>> 15) & 1) === 1,
  }
}

// ---- the mage, 14 by 20 pixels. Letters: H hat, h hat shade, b hat band, A hair, S skin, s skin
// shade, E eye, R robe, r robe shade, B trim, T staff, G gem, K boots, M hand.
const STAND = [
  '......H.......',
  '.....HH.......',
  '.....HHh......',
  '....HHHh......',
  '....HHHHh.....',
  '...bbbbbbb....',
  '..HHHHHHHHh...',
  '...ASSSSSA....',
  '...ASESESA..G.',
  '...ASSSSSA..T.',
  '....ASsSA...T.',
  '...RRRBRRR..T.',
  '..RRRRBRRRRMT.',
  '..RRRRBRRRr.T.',
  '..RRRRRRRRr.T.',
  '..RRRRRRRRr.T.',
  '..RRRRRRRRr.T.',
  '...RRRRRRr..T.',
  '...KK..KK...T.',
  '............T.',
]
const RAISE = [
  '......H....G..',
  '.....HH....T..',
  '.....HHh...T..',
  '....HHHh...T..',
  '....HHHHh..T..',
  '...bbbbbbb.T..',
  '..HHHHHHHHhT..',
  '...ASSSSSA.M..',
  '...ASESESARR..',
  '...ASSSSSARR..',
  '....ASsSARR...',
  '...RRRBRRR....',
  '..RRRRBRRR....',
  '..RRRRBRRRr...',
  '..RRRRRRRRr...',
  '..RRRRRRRRr...',
  '..RRRRRRRRr...',
  '...RRRRRRr....',
  '...KK..KK.....',
  '..............',
]

function styled(rows, style) {
  const g = rows.map((r) => r.split(''))
  const set = (y, x, c) => { if (g[y] && g[y][x] !== undefined) g[y][x] = c }
  if (style === 1) for (const y of [11, 12, 13]) { set(y, 2, 'A'); set(y, 9, 'A') }
  if (style === 2) { for (let x = 4; x <= 8; x++) set(10, x, 'A'); set(11, 6, 'A'); set(10, 6, 's') }
  if (style === 3) for (const y of [11, 12, 13, 14]) set(y, 2, 'A')
  return g
}

function paletteOf(look, gem) {
  return {
    H: look.hat[0], h: look.hat[1], b: look.band, A: look.hair, S: look.skin[0], s: look.skin[1], M: look.skin[0],
    E: '#1a1420', R: look.robe[0], r: look.robe[1], B: look.robe[2], T: '#8a5a32', G: gem, K: '#2a2024',
  }
}

function sprite(ctx, grid, x0, y0, pal, flip = false, eyesShut = false) {
  const w = grid[0].length
  for (let y = 0; y < grid.length; y++) {
    for (let x = 0; x < w; x++) {
      let c = grid[y][x]
      if (c === '.') continue
      if (eyesShut && c === 'E') c = 's'
      const color = pal[c]
      if (!color) continue
      ctx.fillStyle = color
      ctx.fillRect(flip ? x0 + w - 1 - x : x0 + x, y0 + y, 1, 1)
    }
  }
}

// ---- the room
const px = (ctx, x, y, c, w = 1, h = 1) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h) }

function wall(ctx, dim) {
  px(ctx, 0, 0, '#3b2e29', W, 30)
  for (let y = 4; y < 30; y += 5) px(ctx, 0, y, '#30251f', W, 1)
  for (let row = 0; row < 6; row++) for (let x = (row % 2) * 5; x < W; x += 10) px(ctx, x, row * 5, '#30251f', 1, 4)
  px(ctx, 0, 30, '#6b4a2e', W, 6)
  for (let x = 0; x < W; x += 8) px(ctx, x, 31, '#57391f', 1, 5)
  px(ctx, 0, 30, '#7d5836', W, 1)
  // An arched window with the night sky.
  px(ctx, 3, 5, '#1d1715', 9, 12)
  px(ctx, 4, 7, '#1b2347', 7, 9)
  px(ctx, 5, 6, '#1b2347', 5, 1)
  px(ctx, 7, 7, '#1d1715', 1, 9)
  px(ctx, 4, 11, '#1d1715', 7, 1)
  px(ctx, 5, 8, '#e9e6ff'); px(ctx, 9, 13, '#c8c4f0')
  // A shelf with books.
  px(ctx, 37, 6, '#2a1f1b', 9, 15)
  for (const y of [11, 16, 20]) px(ctx, 37, y, '#6b4a2e', 9, 1)
  const books = ['#a8423a', '#3f6fb0', '#d9b44a', '#4f8f5a', '#8a5aa8', '#c97a3a']
  for (let i = 0; i < 4; i++) px(ctx, 38 + i * 2, 7 + (i % 2), books[i], 2, 4 - (i % 2))
  for (let i = 0; i < 4; i++) px(ctx, 38 + i * 2, 12 + ((i + 1) % 2), books[(i + 2) % 6], 2, 4 - ((i + 1) % 2))
  if (dim) { ctx.fillStyle = `rgba(8, 10, 30, ${dim})`; ctx.fillRect(0, 0, W, H) }
}

function candle(ctx, x, base, minutes, frame) {
  const wax = minutes > 0 ? Math.max(1, Math.round(Math.min(60, minutes) / 60 * 8)) : 1
  px(ctx, x - 1, base, '#6b5a4a', 4, 1)
  px(ctx, x, base - wax, '#efe6d2', 2, wax)
  if (minutes > 0) {
    const tall = frame % 4 < 2
    px(ctx, x, base - wax - 2, '#ffb347', 2, 2)
    px(ctx, x + (frame % 6 < 3 ? 0 : 1), base - wax - (tall ? 3 : 2), '#ffe28a', 1, 1)
  } else {
    px(ctx, x + 1, base - wax - 2 - (frame % 8 < 4 ? 0 : 1), 'rgba(200,200,210,0.6)', 1, 1)
  }
}

function desk(ctx) {
  px(ctx, 24, 22, '#8d6440', 13, 2)
  px(ctx, 25, 24, '#6b4a2e', 2, 6); px(ctx, 34, 24, '#6b4a2e', 2, 6)
  px(ctx, 26, 20, '#efe6d2', 5, 2); px(ctx, 26, 20, '#d9ccb0', 1, 2) // a scroll
  px(ctx, 30, 18, '#e9e9f2', 1, 2) // a quill
}

function runeCircle(ctx, cx, cy, frame, color) {
  for (let i = 0; i < 10; i++) {
    const a = (i / 10) * Math.PI * 2 + frame * 0.08
    px(ctx, Math.round(cx + Math.cos(a) * 8), Math.round(cy + Math.sin(a) * 2), i % 3 === 0 ? color : 'rgba(89,208,255,0.45)')
  }
}

function sparks(ctx, x, y, frame, color) {
  for (let i = 0; i < 2; i++) {
    const t = (frame + i * 3) % 12
    const a = i * 1.7 + t * 0.4
    const r = 1 + t * 0.35
    if (t < 9) px(ctx, Math.round(x + Math.cos(a) * r), Math.round(y - t * 0.4 + Math.sin(a) * r), t < 4 ? '#ffffff' : color)
  }
}

function cauldron(ctx, frame) {
  px(ctx, 26, 23, '#1e1e24', 11, 6); px(ctx, 25, 24, '#1e1e24', 13, 4)
  px(ctx, 27, 22, '#2e2e36', 9, 1)
  px(ctx, 27, 23, '#5fd36a', 9, 1)
  px(ctx, 28, 29, frame % 2 ? '#ff8a3a' : '#ffb347', 7, 1) // the fire under it
  for (let i = 0; i < 3; i++) {
    const t = (frame + i * 4) % 12
    if (t < 9) px(ctx, 28 + i * 3, 22 - t, t < 5 ? '#7be07b' : 'rgba(123,224,123,0.5)')
  }
}

function armchair(ctx) {
  px(ctx, 9, 14, '#7a2f3a', 16, 6) // back
  px(ctx, 8, 20, '#8f3a46', 18, 6) // seat
  px(ctx, 7, 18, '#6a2832', 3, 9); px(ctx, 24, 18, '#6a2832', 3, 9) // arms
  px(ctx, 9, 26, '#3a1e1a', 2, 4); px(ctx, 23, 26, '#3a1e1a', 2, 4)
}

function zzz(ctx, x, y, frame) {
  const glyph = [[0, 0], [1, 0], [2, 0], [3, 0], [2, 1], [1, 2], [0, 3], [1, 3], [2, 3], [3, 3]]
  for (let i = 0; i < 2; i++) {
    const t = (frame + i * 8) % 16
    const gx = x + i * 4 + Math.round(t / 5), gy = y - Math.round(t / 2)
    if (t < 13) for (const [dx, dy] of glyph) px(ctx, gx + dx, gy + dy, t < 9 ? '#e9e6ff' : 'rgba(233,230,255,0.45)')
  }
}

function lantern(ctx, x, y, frame) {
  // A soft round glow: three rings of pixels, brighter towards the lantern.
  const strong = frame % 8 < 4
  for (const [r, a] of [[7, 0.08], [5, 0.12], [3, strong ? 0.22 : 0.16]]) {
    ctx.fillStyle = `rgba(255, 179, 71, ${a})`
    for (let dy = -r; dy <= r; dy++) { const w = Math.round(Math.sqrt(r * r - dy * dy)); ctx.fillRect(x + 1 - w, y + 1 + dy, w * 2 + 1, 1) }
  }
  px(ctx, x, y - 1, '#2a2024', 3, 1)
  px(ctx, x, y, '#ffcf6b', 3, 3)
  px(ctx, x + 1, y + 1, '#fff2c4', 1, 1)
  px(ctx, x, y + 3, '#2a2024', 3, 1)
}

/** Paints one room for one session at one frame. */
export function paintRoom(ctx, room, frame) {
  const look = lookOf(room.seed, room.agent)
  const state = room.state
  ctx.clearRect(0, 0, W, H)
  if (state === 'ended') {
    wall(ctx, 0.55)
    px(ctx, 14, 21, '#4a3a33', 10, 2); px(ctx, 15, 23, '#3a2c26', 2, 7); px(ctx, 21, 23, '#3a2c26', 2, 7)
    candle(ctx, 30, 29, 0, frame)
    return
  }
  if (state === 'parked') {
    wall(ctx, 0.38)
    armchair(ctx)
    sprite(ctx, styled(STAND, look.style).slice(0, 15), 10, 8, paletteOf(look, '#59d0ff'), false, true)
    candle(ctx, 31, 29, room.cache, frame)
    zzz(ctx, 21, 7, 0) // idle sessions stay still
    return
  }
  wall(ctx, 0)
  if (state === 'working') {
    desk(ctx)
    candle(ctx, 33, 21, room.cache, frame)
    runeCircle(ctx, 14, 31, room.still ? 0 : frame, '#59d0ff')
    const cast = room.still || frame % 24 < 18
    sprite(ctx, styled(cast ? RAISE : STAND, look.style), 7, 10, paletteOf(look, cast ? '#9fe8ff' : '#59d0ff'))
    if (!room.still) sparks(ctx, cast ? 18 : 19, cast ? 10 : 18, frame, '#59d0ff')
    return
  }
  if (state === 'background') {
    cauldron(ctx, room.still ? 0 : frame)
    candle(ctx, 21, 29, room.cache, frame)
    sprite(ctx, styled(STAND, look.style), 6, 10, paletteOf(look, '#7be07b'))
    return
  }
  // asks or yourturn: the mage holds up a lantern and waits for the person.
  ctx.fillStyle = 'rgba(255, 179, 71, 0.10)'
  ctx.fillRect(0, 0, W, H)
  candle(ctx, 33, 29, room.cache, frame)
  const pal = paletteOf(look, '#ffcf6b')
  pal.T = 'transparent'
  sprite(ctx, styled(RAISE, look.style), 13, 10, pal)
  // A question pulses the lantern; a finished turn keeps it steady.
  const pulse = state === 'asks' && !room.still
  lantern(ctx, 23, 9 + (pulse && frame % 8 >= 4 ? 1 : 0), pulse ? frame : 0)
}

// ---- the animation loop: one timer for all canvases, eight frames a second, stopped while the
// page is hidden, and no motion at all when the person asked for less motion.
let frame = 0
let timer = null
const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

function roomsIn(root) {
  return [...root.querySelectorAll('canvas[data-room]')].map((c) => {
    const ctx = c.getContext('2d')
    return { ctx, room: { state: c.dataset.state, agent: c.dataset.agent, seed: c.dataset.seed, cache: Number(c.dataset.cache) || 0 } }
  })
}

let painted = []
/** Finds the room canvases under `root`, paints them now, and keeps them moving unless `paused`. */
export function mountTower(root, { paused = false } = {}) {
  painted = roomsIn(root)
  const s = paused || still()
  for (const p of painted) { p.room.still = s; paintRoom(p.ctx, p.room, frame) }
  if (s) { if (timer) { clearInterval(timer); timer = null } return }
  if (!timer) {
    timer = setInterval(() => {
      if (document.hidden) return
      frame++
      for (const p of painted) if (p.ctx.canvas.isConnected) paintRoom(p.ctx, p.room, frame)
    }, 1000 / FPS)
  }
}

/** Paints the spire on top of the tower, the moon and a few stars, on a 120 by 44 canvas. */
export function paintSpire(canvas) {
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, 120, 44)
  // Stars and the moon.
  for (const [x, y] of [[8, 6], [22, 14], [31, 4], [92, 20], [111, 30], [14, 30], [84, 6]]) px(ctx, x, y, '#e9e6ff')
  for (let y = -6; y <= 6; y++) for (let x = -6; x <= 6; x++) if (x * x + y * y <= 36) px(ctx, 102 + x, 10 + y, '#f4efd2')
  px(ctx, 99, 8, '#ddd6b4', 2, 2); px(ctx, 104, 12, '#ddd6b4', 3, 2); px(ctx, 101, 14, '#ddd6b4')
  // The spire: a stepped cone of slate tiles with a lit window and an orb on top.
  for (let y = 8; y < 44; y++) {
    const half = Math.round((y - 8) * 0.62) + 1
    px(ctx, 60 - half, y, '#3e4a6b', half * 2, 1)
    px(ctx, 60 - half, y, '#2f3852', 2, 1)
    if (y % 5 === 0) px(ctx, 60 - half, y, '#2f3852', half * 2, 1)
  }
  px(ctx, 58, 2, '#c9b8ff', 4, 4); px(ctx, 59, 1, '#c9b8ff', 2, 6); px(ctx, 59, 3, '#ffffff')
  px(ctx, 59, 6, '#8a8fa8', 2, 3)
  px(ctx, 56, 26, '#1d1715', 8, 10); px(ctx, 57, 27, '#ffcf6b', 6, 8); px(ctx, 57, 26, '#1d1715', 1, 1); px(ctx, 62, 26, '#1d1715', 1, 1)
  px(ctx, 60, 27, '#1d1715', 1, 8); px(ctx, 57, 31, '#1d1715', 6, 1)
}
