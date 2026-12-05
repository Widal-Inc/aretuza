// The board's own small line icons, for the Drawn tower: drawn for this board on a grid of 20 by 20, with a line of
// 1.5 pixels in the color of the text around them (currentColor). No icon font, no image file, and no picture
// from an icon library or any other source. Each icon has a label, the meaning it stands for in words: an icon
// with no text beside it carries that label for screen readers, and one next to its own text is hidden from them.
// The Quiet pixel tower draws no line icon: lineIcon() gives nothing there, and quiet-pixel.css hides any other.
import { esc } from './dom.js'
import { isDrawn } from './look.js'

// A dot: a line of no length, which the round cap draws as a dot.
const dot = (x, y) => `<path d="M${x} ${y}h.01"/>`
const ring = (r = 7) => `<circle cx="10" cy="10" r="${r}"/>`

/** Every icon: its label and its drawing, the inside of an SVG with a viewBox of 0 0 20 20. */
export const ICONS = Object.freeze({
  // The kinds of step a session is on
  terminal: { label: 'Running a command', svg: '<rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2"/><path d="M6 8.25l2.25 2-2.25 2M10.5 12.5h3.5"/>' },
  edit: { label: 'Editing files', svg: '<path d="M12.75 3.75l3.5 3.5L7.5 16H4v-3.5z"/><path d="M10.75 5.75l3.5 3.5"/>' },
  read: { label: 'Reading', svg: `<path d="M2.5 10s2.75-5 7.5-5 7.5 5 7.5 5-2.75 5-7.5 5-7.5-5-7.5-5z"/><circle cx="10" cy="10" r="2.25"/>` },
  search: { label: 'Searching', svg: '<circle cx="8.75" cy="8.75" r="5.25"/><path d="M12.75 12.75l4 4"/>' },
  helper: { label: 'A helper agent', svg: '<circle cx="7.5" cy="7" r="2.75"/><path d="M2.75 16.5c0-2.75 2.1-4.5 4.75-4.5s4.75 1.75 4.75 4.5"/><circle cx="14.25" cy="8.25" r="1.75"/><path d="M13.25 12.2c.3-.1.65-.15 1-.15 1.75 0 3 1.3 3 3.2"/>' },
  web: { label: 'The web', svg: `${ring()}<path d="M3 10h14"/><path d="M10 3c-1.9 2-2.85 4.35-2.85 7s.95 5 2.85 7c1.9-2 2.85-4.35 2.85-7S11.9 5 10 3z"/>` },
  tool: { label: 'Using a tool', svg: '<path d="M7 2.75v3.5M13 2.75v3.5M4.75 6.25h10.5v3a5.25 5.25 0 0 1-10.5 0zM10 14.5v2.75"/>' },
  working: { label: 'Working', svg: '<path d="M2.5 10h3l2-5 4 10 2-5h4"/>' },
  // The states of a session
  background: { label: 'Waiting on its own work', svg: '<path d="M5.5 2.75h9M5.5 17.25h9"/><path d="M6.75 2.75c0 3.6 3.25 4.4 3.25 7.25s-3.25 3.65-3.25 7.25M13.25 2.75c0 3.6-3.25 4.4-3.25 7.25s3.25 3.65 3.25 7.25"/>' },
  needs: { label: 'Needs you', svg: '<circle cx="10" cy="6.75" r="3.25"/><path d="M3.75 17.25c0-3.4 2.75-5.75 6.25-5.75s6.25 2.35 6.25 5.75"/>' },
  question: { label: 'A question', svg: `<path d="M5 3h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9.5l-3.75 3v-3H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M8.25 6.75a1.75 1.75 0 1 1 2.5 1.6c-.5.25-.75.6-.75 1.15v.35"/>${dot(10, 11.6)}` },
  decision: { label: 'A decision', svg: '<path d="M10 2.75v14.5M7 17.25h6"/><path d="M10 4.25h5.25L17 6l-1.75 1.75H10M10 9.75H4.75L3 11.5l1.75 1.75H10"/>' },
  task: { label: 'A thing to do', svg: '<rect x="3" y="3" width="14" height="14" rx="2.5"/><path d="M6.75 10.25l2.25 2.25 4.25-4.5"/>' },
  idle: { label: 'Idle', svg: `${ring()}<path d="M8.25 7.5v5M11.75 7.5v5"/>` },
  ended: { label: 'Ended', svg: `${ring()}<rect x="7.25" y="7.25" width="5.5" height="5.5" rx="1"/>` },
  stuck: { label: 'May be stuck', svg: `<path d="M8.7 3.5a1.5 1.5 0 0 1 2.6 0l6.1 11a1.5 1.5 0 0 1-1.3 2.25H3.9a1.5 1.5 0 0 1-1.3-2.25z"/><path d="M10 8v3.5"/>${dot(10, 14)}` },
  shared: { label: 'Shared files', svg: '<path d="M7.25 5.25V4a1.25 1.25 0 0 1 1.25-1.25h5L16.75 6v7.75A1.25 1.25 0 0 1 15.5 15h-1.25"/><rect x="3.25" y="5.25" width="11" height="12" rx="1.25"/><path d="M6 10h5.5M6 13h3.5"/>' },
  // Pull requests and checks
  pr: { label: 'Pull request', svg: '<circle cx="5.5" cy="4.75" r="1.75"/><circle cx="5.5" cy="15.25" r="1.75"/><circle cx="14.5" cy="15.25" r="1.75"/><path d="M5.5 6.5v7M14.5 13.5V8.25A2.5 2.5 0 0 0 12 5.75H9.25M11 4l-1.75 1.75L11 7.5"/>' },
  'checks-fail': { label: 'Checks failing', svg: `${ring()}<path d="M7.5 7.5l5 5M12.5 7.5l-5 5"/>` },
  'checks-pass': { label: 'Checks passing', svg: `${ring()}<path d="M6.75 10.25l2.25 2.25 4.25-4.5"/>` },
  'checks-run': { label: 'Checks running', svg: `${ring()}<path d="M10 6.25V10l2.5 1.5"/>` },
  merge: { label: 'Merge', svg: '<circle cx="5.5" cy="4.75" r="1.75"/><circle cx="5.5" cy="15.25" r="1.75"/><circle cx="14.5" cy="10" r="1.75"/><path d="M5.5 6.5v7M5.5 6.5c0 2.6 2.1 3.5 4.5 3.5h2.75"/>' },
  deploy: { label: 'Deploys', svg: '<path d="M10 13.5V3.75M6.25 7.5L10 3.75l3.75 3.75M3.75 16.25h12.5"/>' },
  // The Library
  library: { label: 'The Library', svg: '<path d="M2.75 17h14.5"/><rect x="4" y="4.25" width="3" height="12.75" rx=".5"/><rect x="8.5" y="6.25" width="3" height="10.75" rx=".5"/><path d="M12.6 7.3l2.4-.65a.5.5 0 0 1 .6.35l2.55 9.5"/>' },
  lesson: { label: 'A lesson', svg: '<path d="M10 5.25C8.5 4.1 6.3 3.6 3 3.8v11.5c3.3-.2 5.5.3 7 1.45 1.5-1.15 3.7-1.65 7-1.45V3.8c-3.3-.2-5.5.3-7 1.45zM10 5.25v11.5"/>' },
  practice: { label: 'Practice', svg: `${ring()}${ring(3.75)}${dot(10, 10)}` },
  passed: { label: 'Passed', svg: '<path d="M4.25 10.5l3.75 3.75 7.75-8.5"/>' },
  lock: { label: 'Needs a free account', svg: '<rect x="4.25" y="8.75" width="11.5" height="8.5" rx="1.75"/><path d="M7 8.75v-2.5a3 3 0 0 1 6 0v2.5"/>' },
  streak: { label: 'Days in a row', svg: '<path d="M10 17.25c-2.9 0-5-1.95-5-4.6 0-3.15 2.4-4.4 2.85-7.9 1.3.95 2.1 2.2 2.4 3.5.7-.7 1.2-1.7 1.2-3 2.3 1.5 3.55 4.25 3.55 7.4 0 2.65-2.1 4.6-5 4.6z"/>' },
  rank: { label: 'Rank', svg: '<circle cx="10" cy="7.75" r="4.5"/><path d="M7.4 11.45L6.25 17.25l3.75-1.9 3.75 1.9-1.15-5.8"/>' },
  note: { label: 'A note', svg: '<path d="M16.75 11.25V5a2 2 0 0 0-2-2H5.25a2 2 0 0 0-2 2v9.75a2 2 0 0 0 2 2h6z"/><path d="M11.25 16.75v-3.5a2 2 0 0 1 2-2h3.5M6.5 7h7M6.5 10h4"/>' },
  // A session's facts
  file: { label: 'Files', svg: '<path d="M11.25 2.75H6A1.25 1.25 0 0 0 4.75 4v12A1.25 1.25 0 0 0 6 17.25h8A1.25 1.25 0 0 0 15.25 16V6.75z"/><path d="M11.25 2.75v4h4"/>' },
  cost: { label: 'Cost', svg: `${ring()}<path d="M12.25 7.6c-.4-.75-1.2-1.15-2.25-1.15-1.3 0-2.25.65-2.25 1.6 0 2.1 4.6 1.2 4.6 3.6 0 1-1 1.7-2.35 1.7-1.15 0-2-.45-2.4-1.2M10 5.25v1.2M10 13.35v1.4"/>` },
  clock: { label: 'Time', svg: `${ring()}<path d="M10 6.25V10l2.75 1.75"/>` },
  folder: { label: 'Project folder', svg: '<path d="M2.75 6v9a1.75 1.75 0 0 0 1.75 1.75h11A1.75 1.75 0 0 0 17.25 15V8a1.75 1.75 0 0 0-1.75-1.75H10L8.25 4.25H4.5A1.75 1.75 0 0 0 2.75 6z"/>' },
  open: { label: 'Open', svg: '<path d="M8 5.5l4.5 4.5L8 14.5"/>' },
  // Summon and the classes
  summon: { label: 'Summon an agent', svg: '<path d="M3 17.25h14M5 17.25V8a5 5 0 0 1 10 0v9.25"/><path d="M10 9.75v4.5M7.75 12h4.5"/>' },
  coder: { label: 'Coder', svg: '<path d="M7 6.25L3.25 10 7 13.75M13 6.25L16.75 10 13 13.75M11.25 4.5l-2.5 11"/>' },
  scout: { label: 'Scout', svg: `${ring()}<path d="M12.85 7.15l-1.7 4-4 1.7 1.7-4z"/>` },
  builder: { label: 'Builder', svg: '<path d="M10.55 3.1l6.35 6.35-2.45 2.45-6.35-6.35z"/><path d="M11.25 8.75l-7.5 7.5"/>' },
  judge: { label: 'Judge', svg: `${dot(10, 3)}<path d="M10 5v11.5M6.5 16.75h7M3.75 6.25h12.5"/><path d="M3.75 6.25L2.25 10.5a1.75 1.75 0 0 0 3 0zM16.25 6.25l-1.5 4.25a1.75 1.75 0 0 0 3 0z"/>` },
  warden: { label: 'Warden', svg: '<path d="M10 2.75l6 2.25v4.5c0 3.75-2.5 6.5-6 7.75-3.5-1.25-6-4-6-7.75V5z"/>' },
  tester: { label: 'Tester', svg: '<path d="M7.5 2.75h5M8.5 2.75v4.75l-4.4 7.6A1.4 1.4 0 0 0 5.3 17.25h9.4a1.4 1.4 0 0 0 1.2-2.15l-4.4-7.6V2.75"/><path d="M5.9 12.5h8.2"/>' },
  scribe: { label: 'Scribe', svg: '<path d="M10 2.75l4.5 5.5-2 7.25h-5l-2-7.25z"/><path d="M10 2.75v5.5"/><circle cx="10" cy="9.5" r="1.25"/><path d="M7 17.25h6"/>' },
  enricher: { label: 'Enricher', svg: '<rect x="4.25" y="3.75" width="11.5" height="13.5" rx="1.75"/><path d="M7.75 2.5h4.5v2.5h-4.5zM7.5 9h5M7.5 12h5M7.5 15h2.5"/>' },
  // The board's settings and places
  settings: { label: 'Settings', svg: '<path d="M3 5.5h7.5M15 5.5h2M3 10h2M9 10h8M3 14.5h6M13 14.5h4"/><circle cx="12.75" cy="5.5" r="2"/><circle cx="7" cy="10" r="2"/><circle cx="11" cy="14.5" r="2"/>' },
  hub: { label: 'Hub', svg: '<circle cx="10" cy="10" r="2.25"/><circle cx="4.25" cy="4.5" r="1.75"/><circle cx="15.75" cy="4.5" r="1.75"/><circle cx="10" cy="16.25" r="1.75"/><path d="M5.5 5.75l2.85 2.65M14.5 5.75l-2.85 2.65M10 12.25v2.25"/>' },
  team: { label: 'Team dashboard', svg: '<path d="M2.75 17h14.5"/><rect x="4.25" y="10.5" width="3" height="6.5" rx=".75"/><rect x="8.5" y="5" width="3" height="12" rx=".75"/><rect x="12.75" y="8" width="3" height="9" rx=".75"/>' },
  notification: { label: 'Notifications', svg: '<path d="M5.25 13.5V9a4.75 4.75 0 0 1 9.5 0v4.5l1.5 1.75H3.75z"/><path d="M8.25 17.25a1.9 1.9 0 0 0 3.5 0"/>' },
  key: { label: 'Keys', svg: '<circle cx="6.75" cy="13.25" r="3.5"/><path d="M9.25 10.75l7-7M13.5 6.5l2 2M11.75 8.25l1.5 1.5"/>' },
  linear: { label: 'Linear', svg: '<path d="M4 6.5h12M4 10h12M4 13.5h7.5"/>' },
  board: { label: 'The board', svg: '<rect x="2.75" y="3.75" width="14.5" height="12.5" rx="2"/><path d="M2.75 8h14.5M8 8v8.25"/>' },
})
/** The names of all icons. */
export const ICON_NAMES = Object.freeze(Object.keys(ICONS))

/**
 * One icon as an SVG picture, `size` pixels wide. `label` names it for a screen reader (its own label by
 * default); with `hidden`, a screen reader skips it, for an icon next to text that says the same. Unknown
 * names draw nothing.
 */
export function icon(name, { size = 16, label = null, hidden = false, cls = '' } = {}) {
  const i = ICONS[name]
  if (!i) return ''
  const words = label || i.label
  const a11y = hidden ? 'aria-hidden="true"' : `role="img" aria-label="${esc(words)}"`
  return `<svg class="icon i-${name}${cls ? ` ${esc(cls)}` : ''}" viewBox="0 0 20 20" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" ${a11y} focusable="false">${hidden ? '' : `<title>${esc(words)}</title>`}${i.svg}</svg>`
}
/** An icon in the Drawn tower only: nothing in the Quiet pixel tower, which has pixel art instead, and outside a page. */
export function lineIcon(name, options) {
  return isDrawn() ? icon(name, options) : ''
}

/** The icon of the kind of step a session is on (its last step's kind). */
export const STEP_ICON = Object.freeze({ command: 'terminal', edit: 'edit', read: 'read', search: 'search', subagent: 'helper', web: 'web', tool: 'tool', none: 'working' })
/** The icon of a session's state, and of its kind of step while it works. */
export function sessionIcon(s, needs = false) {
  if (needs) return s?.state === 'asks' ? 'question' : 'needs'
  if (s?.state === 'working') return STEP_ICON[s.lastStep?.kind] || 'working'
  return { background: 'background', parked: 'idle', ended: 'ended', asks: 'question', yourturn: 'needs' }[s?.state] || 'working'
}
/** The icon of a class by its id; a class of the person's own gets the icon of a helper agent. */
export const classIcon = (id) => (['coder', 'scout', 'builder', 'judge', 'warden', 'tester', 'scribe', 'enricher'].includes(id) ? id : 'helper')
/** The icon of a job on a pull request. */
export const JOB_ICON = Object.freeze({ review: 'read', fix: 'checks-fail', answer: 'question', rebase: 'pr', merge: 'merge', 'ask-review': 'needs', stale: 'clock', waiting: 'background' })
