// Tests for the lessons' videos (src/ui/library.js, src/library/curriculum.json and the pages' Content-Security-
// Policy in src/ui.mjs): every lesson names its video's length, an open lesson shows the video above In short with
// nothing loaded before play, a lesson that needs the account shows none, the pages allow media from code.widal.com
// only, and a redraw keeps a video that plays. No test loads a video, calls code.widal.com or touches a real install.
// Run: node --test test/library-videos.test.mjs
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'aretuza-code-videos-test-'))
process.env.HOME = join(dir, 'home-folder')
process.env.ARETUZA_HOME = join(dir, 'home')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.ARETUZA_UI_SUMMARIES_PER_HOUR = '0'
process.env.ARETUZA_UI_CI = '0'
process.env.ARETUZA_UI_COURSES = '0'
process.env.ARETUZA_BOARD_ADDRESS = 'http://127.0.0.1:9'

const curriculum = JSON.parse(readFileSync(new URL('../src/library/curriculum.json', import.meta.url), 'utf8'))
const { lessonsOf, lessonPage, lessonVideo, videoOf, keepVideo, videoShown, VIDEO_SITE } = await import('../src/ui/library.js')
const { publicCurriculum } = await import('../src/library-learn.mjs')
const all = lessonsOf(publicCurriculum(curriculum))
const DASHES = /[\u2013\u2014]/

test('every lesson names the length of its video, in whole seconds', () => {
  assert.equal(all.length, 21)
  for (const l of all) {
    assert.ok(Number.isInteger(l.video?.seconds) && l.video.seconds >= 20 && l.video.seconds <= 300, `${l.id}: ${JSON.stringify(l.video)}`)
  }
})

test('an open lesson shows its video above In short, from code.widal.com, with nothing loaded before play', () => {
  assert.equal(VIDEO_SITE, 'https://code.widal.com/library/videos')
  assert.deepEqual(videoOf('context-window'), { mp4: 'https://code.widal.com/library/videos/context-window.mp4', vtt: 'https://code.widal.com/library/videos/context-window.vtt' })
  const l = all.find((x) => x.id === 'context-window')
  const page = lessonPage(l, all, new Set(), { connected: false }, 'lessons', [], null, { state: 'loading' })
  const video = /<video [^>]*>/.exec(page)?.[0]
  assert.ok(video, 'a video element')
  for (const part of ['data-video="context-window"', ' controls', 'preload="none"', 'playsinline', 'crossorigin="anonymous"', 'src="https://code.widal.com/library/videos/context-window.mp4"', 'aria-label="Video: What the agent can see: the context window"']) {
    assert.ok(video.includes(part), part)
  }
  assert.ok(!/autoplay|poster=/.test(video), 'nothing plays or loads on its own')
  const track = /<track [^>]*>/.exec(page)?.[0]
  assert.equal(track, '<track kind="captions" src="https://code.widal.com/library/videos/context-window.vtt" srclang="en" label="English">')
  assert.ok(!/\bdefault\b/.test(track), 'the captions track is off until the person turns it on: the captions are in the picture')
  assert.ok(page.indexOf('<figure class="lib-video">') < page.indexOf('id="lib-short-title"'), 'the video comes before In short')
  assert.match(page, /A video of about 1 min, with the captions in the picture\. It loads from code\.widal\.com only when you press play, and sends nothing about you\./)
  // Every media address on the page is on code.widal.com.
  for (const m of page.matchAll(/<(?:video|track|source|audio)[^>]* src="([^"]+)"/g)) assert.ok(m[1].startsWith('https://code.widal.com/library/videos/'), m[1])
  assert.doesNotMatch(lessonVideo(l) + lessonVideo(l, true), DASHES)
})

test('a lesson that needs the account, or that has no video, shows none', () => {
  const gated = all.find((x) => x.id === 'reppit')
  const locked = lessonPage(gated, all, new Set(), { connected: false })
  assert.ok(!locked.includes('<video') && !locked.includes('/library/videos/'))
  // With the account it shows.
  assert.ok(lessonPage(gated, all, new Set(), { connected: true, learned: [], rank: { level: 0, lessons: 0 } }).includes('data-video="reppit"'))
  const l = all.find((x) => x.id === 'skills')
  assert.equal(lessonVideo({ ...l, video: undefined }), '')
  assert.equal(lessonVideo({ ...l, video: { seconds: 0 } }), '')
  assert.equal(lessonVideo({ ...l, id: '../x', video: { seconds: 60 } }), '')
})

test('a video that could not be loaded says so under it', () => {
  const l = all.find((x) => x.id === 'skills')
  const failed = lessonVideo(l, true)
  assert.ok(failed.includes('class="lib-video-note is-bad"'))
  assert.ok(failed.includes('The video could not be loaded from code.widal.com.'))
  assert.ok(failed.includes('<video '), 'the video stays, so play tries again')
})

test('the pages allow media from code.widal.com only', async () => {
  const ui = await import('../src/ui.mjs')
  assert.equal(ui.PAGE_CSP, 'media-src https://code.widal.com')
  const { server, url } = await ui.startUi({ port: 0, open: false, log: false })
  try {
    for (const path of ['', 'library', 'library/context-window', 'settings', 'prs']) {
      const r = await fetch(url + path)
      assert.equal(r.status, 200, path)
      assert.equal(r.headers.get('content-security-policy'), 'media-src https://code.widal.com', path)
      await r.text()
    }
  } finally { server.close() }
})

// Stand-ins for the elements: only what keepVideo and videoShown use.
function videoEl(id, state = {}) {
  return { dataset: { video: id }, paused: true, readyState: 0, error: null, replaced: null, replaceWith(x) { this.replaced = x }, matches: (s) => s === 'video[data-video]', ...state }
}
const rootWith = (...videos) => ({ querySelectorAll: () => videos, contains: (x) => videos.includes(x) })

test('a redraw keeps the video that plays, or that was started, and leaves one not started or failed', () => {
  const cases = [
    [{ paused: false, readyState: 0 }, true, 'playing'],
    [{ paused: true, readyState: 2 }, true, 'paused after it started'],
    [{ paused: true, readyState: 0 }, false, 'never started'],
    [{ paused: true, readyState: 0, error: { code: 2 } }, false, 'failed'],
  ]
  for (const [state, kept, name] of cases) {
    const old = videoEl('skills', state)
    const slot = videoEl('skills')
    keepVideo(rootWith(slot), old)
    assert.equal(slot.replaced === old, kept, name)
  }
  // The video of another lesson is never put in place.
  const other = videoEl('skills')
  keepVideo(rootWith(other), videoEl('reppit', { paused: false }))
  assert.equal(other.replaced, null)
  keepVideo(rootWith(other), null)
})

test('the page waits to draw while the video is full screen or in picture in picture', () => {
  const v = videoEl('skills')
  const root = rootWith(v)
  assert.equal(videoShown(root, {}), false)
  assert.equal(videoShown(root, { fullscreenElement: v }), true)
  assert.equal(videoShown(root, { webkitFullscreenElement: v }), true)
  assert.equal(videoShown(root, { pictureInPictureElement: v }), true)
  assert.equal(videoShown(rootWith(videoEl('skills', { webkitDisplayingFullscreen: true })), {}), true)
  // Another element full screen, or a video outside the Library, does not hold the page.
  assert.equal(videoShown(root, { fullscreenElement: { matches: () => false } }), false)
  assert.equal(videoShown(rootWith(), { fullscreenElement: v }), false)
})
