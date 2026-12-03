// The logo in pixel art: a tower in the shape of the letter A, with a ring around it and a globe inside,
// as wide as it is high, with a flat top. It is the website's mark (option n4) drawn again by hand at
// 16, 32 and 64 pixels, so that each size reads clearly: the ring passes in front of the legs with a
// gap above and below it, and the globe rests just above the ring. The name beside it is a pixel
// drawing too, at two sizes, and keeps the website's loose r: its arm stands apart from its stem.
//
// Everything is drawn from code, like the rooms in tower.js: no image files. The module touches no page
// and no canvas until it is asked to, so the board's server uses it too, to make the browser tab's icon.
//
// Letters in the drawings:
//   tower  d mortar   t shade   T stone   L light   H moonlit edge
//   ring   r shade    R gold    Q highlight
//   globe  g shade    G globe   W highlight
// The light comes from the upper right, as the moon lights the tower's spire.

/** The sizes the mark is drawn at by hand. Any multiple of one of them is that drawing made larger. */
export const MARK_SIZES = [16, 32, 64]

const MARK = {
  16: [
    '.......TL.......',
    '.......TL.......',
    '......tTTL......',
    '......tTTL......',
    '.....TL..TL.....',
    '.....TL..TL.....',
    '....TL....TL....',
    '....TL.GW.TL....',
    '...TL..gG..TL...',
    '.r............r.',
    '.RRRRQQQQQQRRRR.',
    '.....rrrrrr.....',
    '..TL........TL..',
    '.tTL........tTL.',
    '.tTL........tTL.',
    'tTL..........tTL',
  ],
  32: [
    '..............tTTL..............',
    '..............tTTL..............',
    '..............tTTL..............',
    '.............tTTTTL.............',
    '.............tTTTTL.............',
    '............tTTTTTTL............',
    '............tTL..tTL............',
    '...........tTTL..tTTL...........',
    '...........tTTL..tTTL...........',
    '..........tTTL....tTTL..........',
    '..........tTTL....tTTL..........',
    '.........tTTL......tTTL.........',
    '.........tTTL......tTTL.........',
    '.........tTTL......tTTL.........',
    '........tTTL..GGGG..tTTL........',
    '........tTTL.GGGGWG.tTTL........',
    '.......tTTL..GGGWWG..tTTL.......',
    '.......tTTL..GGGGGG..tTTL.......',
    '...rr.tTTTL..gGGGGG..tTTTL.rr...',
    '.rrr.....TL...ggGG...TL.....rrr.',
    '..RRRRRRR..............RRRRRRR..',
    '...RRRRRRQQQQQQQQQQQQQQRRRRRR...',
    '......rrrrrrrrrrrrrrrrrrrr......',
    '....tL....................tL....',
    '...tTTTL................tTTTL...',
    '...tTTTL................tTTTL...',
    '...tTTTL................tTTTL...',
    '..tTTTTL................tTTTTL..',
    '..tTTTTL................tTTTTL..',
    '.tTTTTL..................tTTTTL.',
    '.tTTTTL..................tTTTTL.',
    'tTTTTL....................tTTTTL',
  ],
  64: [
    '.............................tTTTLH.............................',
    '.............................tTTTLH.............................',
    '............................tTTTTdLH............................',
    '............................tTTTTdLH............................',
    '...........................tTTTTdTTLH...........................',
    '...........................tdddddddLH...........................',
    '...........................tTdTTTTTLH...........................',
    '..........................tTdTTTTTTTLH..........................',
    '..........................tTdTTTTTTTLH..........................',
    '.........................tTdTTTTTTTTTLH.........................',
    '.........................tTdTTTTTTTTTLH.........................',
    '........................tddddLH..tddddLH........................',
    '........................tTTTTLH..tTTTTLH........................',
    '.......................tTTTTdLH..tTTTTdLH.......................',
    '.......................tTTTTLH....tTTTTLH.......................',
    '......................tTTTTdLH....tTTTTdLH......................',
    '......................tTTTTdLH....tTTTTdLH......................',
    '.....................tdddddLH......tdddddLH.....................',
    '.....................tTdTTTLH......tTdTTTLH.....................',
    '.....................tTdTTTLH......tTdTTTLH.....................',
    '....................tTdTTTLH........tTdTTTLH....................',
    '....................tTdTTTLH........tTdTTTLH....................',
    '...................tTdTTTLH..........tTdTTTLH...................',
    '...................tdddddLH..........tdddddLH...................',
    '..................tTTTTdTLH..........tTTTTdTLH..................',
    '..................tTTTTdLH............tTTTTdLH..................',
    '.................tTTTTdTLH............tTTTTdTLH.................',
    '.................tTTTTdTLH............tTTTTdTLH.................',
    '................tTTTTdTLH..............tTTTTdTLH................',
    '................tddddddLH..............tddddddLH................',
    '...............tTdTTTTTLH..............tTdTTTTTLH...............',
    '...............tTdTTTTLH......GGGG......tTdTTTTLH...............',
    '...............tTdTTTTLH....GGGGWWGG....tTdTTTTLH...............',
    '..............tTdTTTTTLH....GGGGGWWG....tTdTTTTTLH..............',
    '..............tTdTTTTLH....gGGGGGGWWG....tTdTTTTLH..............',
    '........rr...tdddddddLH....gGGGGGGGWG....tdddddddLH...rr........',
    '......rrr....tTTTTdTLH.....gGGGGGGGGG.....tTTTTdTLH....rrr......',
    '....rrrr....tTTTTdTTLH.....gGGGGGGGGG.....tTTTTdTTLH....rrrr....',
    '...QRRRR......tTTTTdLH......gGGGGGGG......tTTTTdLH......RRRRQ...',
    '...RRRRRQQ..................ggGGGGGG..................QQRRRRR...',
    '...rRRRRRRQQQQ................gggg................QQQQRRRRRRr...',
    '....rrRRRRRRRRQQQQQQQQQQ................QQQQQQQQQQRRRRRRRRrr....',
    '......rrRRRRRRRRRRRRRRRRQQQQQQQQQQQQQQQQRRRRRRRRRRRRRRRRrr......',
    '........rrrrRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRrrrr........',
    '............rrrrrRRRRRRRRRRRRRRRRRRRRRRRRRRRRRRrrrrr............',
    '.................rrrrrrrrrrrrrrrrrrrrrrrrrrrrrr.................',
    '........tTTL........................................tTTL........',
    '........tddddddddLH..........................tddddddddLH........',
    '.......tTTTTdTTTLH............................tTTTTdTTTLH.......',
    '.......tTTTTdTTTLH............................tTTTTdTTTLH.......',
    '......tTTTTdTTTLH..............................tTTTTdTTTLH......',
    '......tTTTTdTTTLH..............................tTTTTdTTTLH......',
    '.....tTTTTdTTTTLH..............................tTTTTdTTTTLH.....',
    '.....tddddddddLH................................tddddddddLH.....',
    '....tTdTTTTTTTLH................................tTdTTTTTTTLH....',
    '....tTdTTTTTTTLH................................tTdTTTTTTTLH....',
    '...tTdTTTTTTTLH..................................tTdTTTTTTTLH...',
    '...tTdTTTTTTTLH..................................tTdTTTTTTTLH...',
    '...tTdTTTTTTTLH..................................tTdTTTTTTTLH...',
    '..tdddddddddLH....................................tdddddddddLH..',
    '..tTTTTdTTTTLH....................................tTTTTdTTTTLH..',
    '.tTTTTdTTTTTLH....................................tTTTTdTTTTTLH.',
    '.tTTTTdTTTTLH......................................tTTTTdTTTTLH.',
    'tTTTTdTTTTTLH......................................tTTTTdTTTTTLH',
  ],
}

// The middle of the globe and its radius in each drawing, in pixels, for its glow.
const GLOBE = { 16: { x: 8, y: 8, r: 1 }, 32: { x: 16, y: 17, r: 3 }, 64: { x: 32, y: 36, r: 5 } }

const TOWER = 'dtTLH', RING = 'rRQ', BALL = 'gGW'

/**
 * The palettes, each in two tones: `light` for a light surface and `dark` for a dark one. `board` is the
 * board's own night tower: stone like its walls, a gold ring, a lavender globe that glows on dark. The four
 * others are the website's palettes, flat like the website's mark: tower and ring in one colour, the globe
 * in its highlight. `surface` is the colour each tone is shown on; `name` is the colour of the name.
 *
 * Aretuza.Code's own colours are `midnight` (BRAND), midnight and lavender like the Aretuza website: the board's header, the browser tab's icon and the
 * icons of the plugin and the desktop extension. The night tower keeps `board` on its spire.
 */
// The board's colours, in the order of the letters: the stone and mortar of the tower's walls (tower.css),
// the brass of the rooms and the lavender of a helper agent's magic (both in tower.js).
const STONE = ['#3c3f4c', '#474b5c', '#5b6075', '#6c7288', '#8a90a8']
const GOLD = ['#8a6a2a', '#c9a24a', '#ecd27e']
const LAVENDER = ['#9a86e8', '#c9b8ff', '#f4f0ff']

export const BRAND = 'midnight'

export const PALETTES = {
  board: {
    label: 'Board (night tower)',
    light: { tower: STONE, ring: GOLD, globe: LAVENDER, name: '#3c3f4c', surface: '#ffffff' },
    dark: { tower: STONE, ring: GOLD, globe: LAVENDER, glow: '#c9b8ff', name: '#e9e3cf', surface: '#1d232a' },
  },
  oxblood: {
    label: 'Oxblood and plum',
    light: { tower: '#5a1e2e', globe: '#b8893b', surface: '#fbf7f2' },
    dark: { tower: '#fbf7f2', globe: '#c99a4a', surface: '#24142b' },
  },
  forest: {
    label: 'Forest and vital',
    light: { tower: '#0f2a22', globe: '#2a8a5f', surface: '#f6fafa' },
    dark: { tower: '#f6fafa', globe: '#5fb38a', surface: '#0f2a22' },
  },
  midnight: {
    label: 'Midnight and lavender',
    light: { tower: '#0e1630', globe: '#7b68b5', surface: '#f6f7fa' },
    dark: { tower: '#f6f7fa', globe: '#c9bfe3', surface: '#0e1630' },
  },
  teal: {
    label: 'Teal (widal.com)',
    light: { tower: '#003840', globe: '#096c7f', surface: '#f6fafb' },
    dark: { tower: '#f6fafb', globe: '#9be0db', surface: '#003840' },
  },
}

/** The colour of each letter of a drawing in one palette and tone; a flat palette gives one colour per part. */
function colorsOf(palette, tone) {
  const p = PALETTES[palette]?.[tone]
  if (!p) throw new Error(`There is no palette "${palette}" with a ${tone} tone.`)
  const part = (letters, c, ring) => Object.fromEntries([...letters].map((l, i) => [l, Array.isArray(c) ? c[i] : c ?? ring]))
  return { ...part(TOWER, p.tower), ...part(RING, p.ring, p.tower), ...part(BALL, p.globe), name: p.name ?? p.tower, glow: p.glow ?? null }
}

const rgbOf = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16))

/** The drawing and how much larger it is shown, for a size of 16, 32, 64 or a multiple of one of them. */
function drawingFor(size) {
  const base = [64, 32, 16].find((b) => size >= b && size % b === 0)
  if (!base) throw new Error(`The mark is drawn at 16, 32 and 64 pixels and their multiples, not at ${size}.`)
  return { rows: MARK[base], base, scale: size / base }
}

// The soft glow of the globe on a dark surface: three rings of see-through colour, in steps, as pixel art
// has no smooth gradients. It shows only inside the A, above the ring: on a free pixel whose nearest
// neighbours in its row, left and right, are the tower or the globe, and with the ring below it.
const insides = {}
function insideOf(base) {
  const rows = MARK[base]
  const near = (row, x, step) => { for (let i = x + step; i >= 0 && i < row.length; i += step) if (row[i] !== '.') return row[i]; return '.' }
  const side = (c) => c !== '.' && !RING.includes(c)
  return (insides[base] ??= rows.map((row, y) => [...row].map((c, x) => c === '.' && side(near(row, x, -1)) && side(near(row, x, 1)) && rows.slice(y + 1).some((r) => RING.includes(r[x])))))
}
function glowAlpha(base, x, y) {
  if (!insideOf(base)[y][x]) return 0
  const g = GLOBE[base], d = Math.hypot(x + 0.5 - g.x, y + 0.5 - g.y) / g.r
  return d <= 1.5 ? 0.3 : d <= 2.2 ? 0.16 : d <= 3 ? 0.07 : 0
}

/** Pixels from rows of letters: { width, height, data } with red, green, blue and alpha per pixel. */
function pixelsOf(rows, colors, scale, glowAt) {
  const bw = rows[0].length, bh = rows.length, width = bw * scale, height = bh * scale
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < bh; y++) {
    for (let x = 0; x < bw; x++) {
      const letter = rows[y][x]
      let rgb, a
      if (letter !== '.') { rgb = rgbOf(letter === '#' ? colors.name : colors[letter]); a = 255 }
      else if (glowAt) { const k = glowAt(x, y); if (!k) continue; rgb = rgbOf(colors.glow); a = Math.round(k * 255) }
      else continue
      for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
        const i = ((y * scale + dy) * width + x * scale + dx) * 4
        data[i] = rgb[0]; data[i + 1] = rgb[1]; data[i + 2] = rgb[2]; data[i + 3] = a
      }
    }
  }
  return { width, height, data }
}

/**
 * The mark's pixels at `size` (16, 32, 64, or a multiple such as 256), in one palette and tone. The globe
 * glows on the dark tone of a palette that has a glow, unless `glow` is false. With `fill` the tone's
 * surface fills the square behind the mark, so that it reads on any background, as a browser tab's icon.
 * @returns {{width: number, height: number, data: Uint8ClampedArray}}
 */
export function markPixels(size, { palette = 'board', tone = 'dark', glow = true, fill = false } = {}) {
  const { rows, base, scale } = drawingFor(size)
  const colors = colorsOf(palette, tone)
  const img = pixelsOf(rows, colors, scale, glow && colors.glow ? (x, y) => glowAlpha(base, x, y) : null)
  return fill ? onSurface(img, surfaceOf(palette, tone)) : img
}

const surfaceOf = (palette, tone) => PALETTES[palette][tone].surface

/** The pixels laid on a surface colour: every pixel is opaque, a see-through one mixed with the surface. */
function onSurface({ width, height, data }, surface) {
  const [r, g, b] = rgbOf(surface), out = new Uint8ClampedArray(data.length)
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255
    out[i] = Math.round(data[i] * a + r * (1 - a)); out[i + 1] = Math.round(data[i + 1] * a + g * (1 - a)); out[i + 2] = Math.round(data[i + 2] * a + b * (1 - a)); out[i + 3] = 255
  }
  return { width, height, data: out }
}

/** Whether a pixel of a square of `size` lies outside its rounded corners of radius `r`. */
function outsideCorner(x, y, size, r) {
  const cx = x < r ? r : x >= size - r ? size - r : null, cy = y < r ? r : y >= size - r ? size - r : null
  return cx !== null && cy !== null && Math.hypot(x + 0.5 - cx, y + 0.5 - cy) > r
}

/**
 * The app icon: the mark on its tone's surface, a square of `size` pixels with rounded corners and an edge
 * of `pad` pixels around the mark. size - 2 * pad has to be 16, 32, 64 or a multiple of one of them: 512
 * with an edge of 32 holds the 64 pixel drawing made 7 times larger. The plugin and the desktop extension
 * use it, in the dark tone of the brand palette: a light mark on plum, which reads on light and dark.
 */
export function iconPixels(size = 512, { palette = BRAND, tone = 'dark', pad = size / 16 } = {}) {
  const mark = markPixels(size - 2 * pad, { palette, tone })
  const [r, g, b] = rgbOf(surfaceOf(palette, tone)), radius = size / 8
  const data = new Uint8ClampedArray(size * size * 4)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    if (outsideCorner(x, y, size, radius)) continue
    const i = (y * size + x) * 4, mx = x - pad, my = y - pad
    const j = mx >= 0 && my >= 0 && mx < mark.width && my < mark.height ? (my * mark.width + mx) * 4 : -1
    const a = j < 0 ? 0 : mark.data[j + 3] / 255
    data[i] = Math.round((j < 0 ? 0 : mark.data[j]) * a + r * (1 - a)); data[i + 1] = Math.round((j < 0 ? 0 : mark.data[j + 1]) * a + g * (1 - a))
    data[i + 2] = Math.round((j < 0 ? 0 : mark.data[j + 2]) * a + b * (1 - a)); data[i + 3] = 255
  }
  return { width: size, height: size, data }
}

/**
 * The app icon as an SVG drawing, one rectangle per run of equal pixels of the 64 pixel mark, on a rounded
 * square of 72 units: README.md shows it, and it stays sharp at any size.
 */
export function iconSvg({ palette = BRAND, tone = 'dark' } = {}) {
  const { width, height, data } = markPixels(64, { palette, tone, glow: false })
  const hex = (i) => `#${[0, 1, 2].map((k) => data[i + k].toString(16).padStart(2, '0')).join('')}`
  const rects = []
  for (let y = 0; y < height; y++) {
    let x = 0
    while (x < width) {
      const i = (y * width + x) * 4
      if (!data[i + 3]) { x++; continue }
      let e = x + 1
      while (e < width && data[(y * width + e) * 4 + 3] && hex((y * width + e) * 4) === hex(i)) e++
      rects.push(`<rect x="${x + 4}" y="${y + 4}" width="${e - x}" height="1" fill="${hex(i)}"/>`)
      x = e
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 72 72" shape-rendering="crispEdges"><rect width="72" height="72" rx="9" fill="${surfaceOf(palette, tone)}"/>${rects.join('')}</svg>\n`
}

// Paints pixels on a canvas or its 2D context, one rectangle per run of equal pixels in a row, so they
// stay crisp at any size. A canvas is cleared and sized to the picture first; a context is drawn on at x, y.
function paintPixels(target, { width, height, data }, at = {}) {
  let ctx = target, x0 = at.x ?? 0, y0 = at.y ?? 0
  if (typeof target.getContext === 'function') {
    if (target.width !== width) target.width = width
    if (target.height !== height) target.height = height
    ctx = target.getContext('2d')
    ctx.clearRect(0, 0, width, height)
    x0 = 0; y0 = 0
  }
  for (let y = 0; y < height; y++) {
    let x = 0
    while (x < width) {
      const i = (y * width + x) * 4
      if (!data[i + 3]) { x++; continue }
      let e = x + 1
      while (e < width && [0, 1, 2, 3].every((k) => data[(y * width + e) * 4 + k] === data[i + k])) e++
      ctx.fillStyle = data[i + 3] === 255 ? `rgb(${data[i]}, ${data[i + 1]}, ${data[i + 2]})` : `rgba(${data[i]}, ${data[i + 1]}, ${data[i + 2]}, ${Math.round((data[i + 3] / 255) * 1000) / 1000})`
      ctx.fillRect(x0 + x, y0 + y, e - x, 1)
      x = e
    }
  }
}

/**
 * Paints the mark. `target` is a canvas, which is sized to the mark and cleared, or a 2D context, which is
 * drawn on at `x`, `y`. `size` is 16, 32, 64 or a multiple of one of them.
 */
export function paintMark(target, { size = 32, palette = 'board', tone = 'dark', glow = true, x = 0, y = 0 } = {}) {
  paintPixels(target, markPixels(size, { palette, tone, glow }), { x, y })
}

/**
 * Paints the mark in Aretuza.Code's colours (BRAND) on a canvas of the page's header, in the page's tone:
 * midnight and lavender when the computer is set to light, paper and pale lavender when it is set to dark. It paints
 * again when that setting changes.
 */
export function paintBoardMark(canvas, { size = 32 } = {}) {
  const dark = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null
  const paint = () => paintMark(canvas, { size, palette: BRAND, tone: dark?.matches ? 'dark' : 'light' })
  paint()
  try { dark?.addEventListener('change', paint) } catch {}
}

// ---- the name, as pixel letters. Each letter is its rows, from the top of the capital A to the line the
// letters stand on; the short letters start lower. The r is a stem and an arm with a gap between them.
const LETTERS = {
  9: {
    A: ['..####..', '..####..', '.##..##.', '.##..##.', '.##..##.', '##....##', '########', '##....##', '##....##'],
    r: ['.....', '.....', '##.##', '##.#.', '##...', '##...', '##...', '##...', '##...'],
    e: ['......', '......', '.####.', '##..##', '##..##', '######', '##....', '##..##', '.####.'],
    t: ['.....', '.##..', '#####', '.##..', '.##..', '.##..', '.##..', '.##..', '..###'],
    u: ['......', '......', '##..##', '##..##', '##..##', '##..##', '##..##', '##..##', '.#####'],
    z: ['......', '......', '######', '....##', '...##.', '..##..', '.##...', '##....', '######'],
    a: ['......', '......', '.####.', '....##', '.#####', '##..##', '##..##', '##..##', '.#####'],
  },
  18: {
    A: [
      '......####......', '.....######.....', '.....######.....', '.....######.....', '....###..###....', '....###..###....',
      '....###..###....', '...###....###...', '...###....###...', '...###....###...', '..###......###..', '..############..',
      '..############..', '..############..', '.###........###.', '.###........###.', '.###........###.', '###..........###',
    ],
    r: [
      '.........', '.........', '.........', '.........', '##...####', '##..#####', '###.###..', '###.#....', '###......',
      '###......', '###......', '###......', '###......', '###......', '###......', '###......', '###......', '###......',
    ],
    e: [
      '.............', '.............', '.............', '.............', '....#####....', '..#########..', '.###########.',
      '.###.....###.', '###.......###', '###.......###', '#############', '#############', '###..........', '###..........',
      '.###.....###.', '.###########.', '..#########..', '....#####....',
    ],
    t: [
      '.........', '..###....', '..###....', '..###....', '#########', '#########', '#########', '..###....', '..###....',
      '..###....', '..###....', '..###....', '..###....', '..###....', '..###....', '..####...', '...######', '....#####',
    ],
    u: [
      '............', '............', '............', '............', '###......###', '###......###', '###......###',
      '###......###', '###......###', '###......###', '###......###', '###......###', '###......###', '###......###',
      '####....####', '############', '.###########', '..######.###',
    ],
    z: [
      '...........', '...........', '...........', '...........', '###########', '###########', '###########', '......###..',
      '.....###...', '.....###...', '....###....', '...###.....', '...###.....', '..###......', '.###.......', '###########',
      '###########', '###########',
    ],
    a: [
      '............', '............', '............', '............', '....#####...', '..#########.', '.##########.',
      '.###....####', '.........###', '.......#####', '..##########', '.###########', '####.....###', '###......###',
      '###.....####', '####...#####', '.###########', '..######.###',
    ],
  },
}
// Where each letter starts, from the left edge of the name; the gaps follow the website's name.
const PLACES = { 9: [0, 9, 15, 22, 28, 35, 42], 18: [0, 18, 28, 42, 54, 69, 81] }
const NAME = 'Aretuza'

/** The sizes of the name: the height of its capital A in pixels. 9 goes with the 16 pixel mark, 18 with 32. */
export const NAME_SIZES = [9, 18]

/** The name as rows of letters: # for ink, . for the background. */
export function nameRows(cap = 18) {
  const letters = LETTERS[cap]
  if (!letters) throw new Error(`The name is drawn with a capital A of 9 or 18 pixels, not ${cap}.`)
  const width = Math.max(...[...NAME].map((c, i) => PLACES[cap][i] + letters[c][0].length))
  const rows = Array.from({ length: cap }, () => Array(width).fill('.'))
  ;[...NAME].forEach((c, i) => letters[c].forEach((row, y) => [...row].forEach((v, x) => { if (v === '#') rows[y][PLACES[cap][i] + x] = '#' })))
  return rows.map((r) => r.join(''))
}

/** The name's pixels with a capital A of `cap` pixels, made `scale` times larger, in one palette and tone. */
export function namePixels(cap = 18, { palette = 'board', tone = 'dark', scale = 1 } = {}) {
  return pixelsOf(nameRows(cap), colorsOf(palette, tone), scale, null)
}

/** Paints the name on a canvas (sized to it and cleared) or on a 2D context at `x`, `y`. */
export function paintName(target, { cap = 18, palette = 'board', tone = 'dark', scale = 1, x = 0, y = 0 } = {}) {
  paintPixels(target, namePixels(cap, { palette, tone, scale }), { x, y })
}

/**
 * The mark with the name beside it, as the website sets them: the name's capital A about 0.57 of the mark's
 * height, a gap of a fifth of it, both centred on one line. `size` is 16, 32 or 64.
 */
export function lockupPixels(size = 32, { palette = 'board', tone = 'dark', glow = true } = {}) {
  const cap = size >= 32 ? 18 : 9
  const scale = size === 64 ? 2 : 1
  const mark = markPixels(size, { palette, tone, glow })
  const name = namePixels(cap, { palette, tone, scale })
  const gap = Math.round(size / 5)
  const width = mark.width + gap + name.width, height = size
  const data = new Uint8ClampedArray(width * height * 4)
  const put = (img, x0, y0) => {
    for (let y = 0; y < img.height; y++) data.set(img.data.subarray(y * img.width * 4, (y + 1) * img.width * 4), ((y0 + y) * width + x0) * 4)
  }
  put(mark, 0, 0)
  put(name, mark.width + gap, Math.round((size - name.height) / 2))
  return { width, height, data }
}
