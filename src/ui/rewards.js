// Rewards in the Library, for a person who connected a free account on code.widal.com: a streak of days
// and badges for clear milestones, drawn as small pixel icons. Pure functions over what the page keeps in
// the browser (the lessons learned, the active days, the decisions answered), so Node can test them too.

/** A time as its day, YYYY-MM-DD, in the person's own time zone. */
export function dayKey(t = Date.now()) {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const DAY = /^\d{4}-\d{2}-\d{2}$/
// The day before a day. It counts in UTC, so a change of the clock in spring or autumn moves nothing.
function dayBefore(key) {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d - 1)).toISOString().slice(0, 10)
}
const daysIn = (days) => new Set((Array.isArray(days) ? days : []).filter((d) => typeof d === 'string' && DAY.test(d)))

/**
 * The streak: how many days in a row the person learned a lesson or answered a decision. A streak that went
 * on until yesterday still counts today, until the day ends; `today` says whether today is done already.
 */
export function streakOf(days, today = dayKey()) {
  const set = daysIn(days)
  let at = set.has(today) ? today : dayBefore(today)
  let n = 0
  while (set.has(at)) { n++; at = dayBefore(at) }
  return { days: n, today: set.has(today) }
}

/** The longest run of days in a row there ever was. */
export function longestStreak(days) {
  let best = 0, run = 0, prev = null
  for (const d of [...daysIn(days)].sort()) {
    run = prev && dayBefore(d) === prev ? run + 1 : 1
    best = Math.max(best, run)
    prev = d
  }
  return best
}

/** The badges, in the order the page shows them, each with how to earn it. */
export const BADGES = Object.freeze([
  { id: 'first-lesson', title: 'First lesson', how: 'Learn your first lesson.', icon: 'book' },
  { id: 'basics', title: 'Basics done', how: 'Learn every lesson of the Basics track.', icon: 'medal1', track: 'basics' },
  { id: 'practice', title: 'Practice done', how: 'Learn every lesson of the Practice track.', icon: 'medal2', track: 'practice' },
  { id: 'advanced', title: 'Advanced done', how: 'Learn every lesson of the Advanced track.', icon: 'medal3', track: 'advanced' },
  { id: 'all-lessons', title: 'Every lesson', how: 'Learn every lesson in the Library.', icon: 'hat' },
  { id: 'week', title: 'Seven days in a row', how: 'Keep a streak for 7 days.', icon: 'flame' },
  { id: 'ten-decisions', title: 'Ten decisions', how: 'Answer 10 decisions on the board.', icon: 'lantern' },
  { id: 'first-note', title: 'First field note', how: 'Read your first field note.', icon: 'quill' },
].map((b) => Object.freeze(b)))

/**
 * Which badges are earned. `curriculum` is the Library's lessons, `learned` a Set of lesson ids, `days` the
 * active days, `decisions` the number of decisions answered, `notesRead` whether a field note was read.
 */
export function badgesOf({ curriculum, learned = new Set(), days = [], decisions = 0, notesRead = false } = {}) {
  const tracks = curriculum?.tracks || []
  const ids = tracks.flatMap((t) => (t.lessons || []).map((l) => l.id))
  const count = ids.filter((id) => learned.has(id)).length
  const trackDone = (id) => { const t = tracks.find((x) => x.id === id); return !!t?.lessons?.length && t.lessons.every((l) => learned.has(l.id)) }
  const earned = {
    'first-lesson': count >= 1,
    'all-lessons': ids.length > 0 && count === ids.length,
    week: longestStreak(days) >= 7,
    'ten-decisions': decisions >= 10,
    'first-note': !!notesRead,
  }
  return BADGES.map((b) => ({ ...b, earned: b.track ? trackDone(b.track) : !!earned[b.id] }))
}

// ---- the pixel icons, drawn from letters as small SVG pictures. Each letter is a color, "." is empty.
const ICONS = {
  book: {
    pal: { o: '#3a2418', p: '#f3e6c4', l: '#9a8a6a', c: '#a8423a', g: '#ecd27e' },
    rows: ['............', '.oooo..oooo.', 'oppppooppppo', 'opllpoopllpo', 'oppppooppppo', 'opllpoopllpo', 'oppppooppppo', 'oppppppppppo', 'cccccgcccccc', '.cccccccccc.', '............', '............'],
  },
  medal1: medal('#b87333', '#e0a36a', '#3f6fb0', '#2f8a8a', 1),
  medal2: medal('#a9b1bf', '#e6eaf0', '#8a5aa8', '#6a4f9a', 2),
  medal3: medal('#c9a24a', '#ffe9a0', '#a8423a', '#7a2f3a', 3),
  hat: {
    pal: { o: '#1b1430', h: '#4b35a6', j: '#6a4fd8', b: '#ecd27e', S: '#fff6c8' },
    rows: ['.......o....', '......ojo...', '.....ojho...', '.....ojhho..', '....ojShho..', '....ojhhhho.', '...ojhhhhho.', '...obbbbbbbo', '.ojjhhhhhhho', 'ojhhhhhhhhho', '.oooooooooo.', '............'],
  },
  flame: {
    pal: { o: '#5a1a0a', r: '#e0442a', n: '#ff8a3a', y: '#ffc94a', w: '#fff3c0' },
    rows: ['.....o......', '....oro.....', '....orro....', '...orrro.o..', '..orrnrrono.', '..ornnrrrro.', '.orrnnnnrro.', '.ornnyynnro.', '.ornyywynro.', '.ornywwynro.', '..ornyyrro..', '...oooooo...'],
  },
  lantern: {
    pal: { o: '#2a1c10', b: '#c9a24a', l: '#ffcf6b', w: '#fff6d6' },
    rows: ['....oooo....', '...o....o...', '....oooo....', '...obbbbo...', '..obbbbbbo..', '..oblllbbo..', '..oblwwlbo..', '..oblwwlbo..', '..obllllbo..', '..obbbbbbo..', '...obbbbo...', '....oooo....'],
  },
  quill: {
    pal: { o: '#2a2030', w: '#f4f4fa', f: '#b9b9d0', q: '#c9a24a', k: '#3a3a6a' },
    rows: ['.........ooo', '........owwo', '.......owwfo', '......owwfo.', '.....owwfo..', '....owwfo...', '...owwfo....', '...owfo.....', '..oqoo......', '.oqo........', 'oqo.........', 'kk..........'],
  },
  star: {
    pal: { o: '#7a4a10', y: '#ffc94a', w: '#fff3c0' },
    rows: ['.....oo.....', '....oyyo....', '....oyyo....', 'ooooywwyoooo', 'oyyyywwyyyyo', '.oyyyyyyyyo.', '..oyyyyyyo..', '..oyyyyyyo..', '.oyyyooyyyo.', '.oyyo..oyyo.', 'oyoo....ooyo', 'oo........oo'],
  },
  lock: {
    pal: { o: '#6b5a44', b: '#c9a24a', k: '#3a2c22' },
    rows: ['.oooo.', '.o..o.', '.o..o.', 'bbbbbb', 'bbkkbb', 'bbkkbb', 'bbbbbb'],
  },
}
// A medal on a ribbon, in a metal, with one, two or three marks: one for each track.
function medal(metal, shine, ribbon, ribbon2, marks) {
  const pips = { 1: [5], 2: [3, 7], 3: [2, 5, 8] }[marks]
  const face = (r) => r.split('').map((c, x) => (c === 'g' && pips.some((p) => x === p || x === p + 1) ? 'S' : c)).join('')
  return {
    pal: { o: '#2a2018', R: ribbon, B: ribbon2, g: metal, h: shine, S: '#fffbe8' },
    rows: ['..RR....BB..', '..RRR..BBB..', '...RRRBBB...', '....RRBB....', '...oooooo...', '..oggggggo..', '.oghggggggo.', face('.oggggggggo.'), face('.oggggggggo.'), '.oggggggggo.', '..oggggggo..', '...oooooo...'],
  }
}

/** One pixel icon as an SVG picture, `scale` screen pixels for each of its pixels. Unknown names draw nothing. */
export function pixelIcon(name, scale = 2) {
  const icon = ICONS[name]
  if (!icon) return ''
  const rows = icon.rows
  const w = Math.max(...rows.map((r) => r.length)), h = rows.length
  let rects = ''
  rows.forEach((r, y) => {
    for (let x = 0; x < r.length;) {
      let n = 1
      while (x + n < r.length && r[x + n] === r[x]) n++
      const c = icon.pal[r[x]]
      if (r[x] !== '.' && c) rects += `<rect x="${x}" y="${y}" width="${n}" height="1" fill="${c}"/>`
      x += n
    }
  })
  return `<svg class="px-icon" viewBox="0 0 ${w} ${h}" width="${w * scale}" height="${h * scale}" shape-rendering="crispEdges" aria-hidden="true" focusable="false">${rects}</svg>`
}
