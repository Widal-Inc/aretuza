// Tests for the Library's tutorials (src/library-tutorials.mjs, the route in src/ui.mjs and the lesson's page in
// src/ui/library.js): the small Markdown renderer, every lesson file and its questions, the curriculum with the
// tutorials' minutes and questions, the route that gives a tutorial, the grading of a question that goes deeper,
// and the page with its list of parts. No test calls a real model or touches a real install.
// Run: node --test test/library-tutorials.test.mjs
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'aretuza-code-tutorials-test-'))
process.env.HOME = join(dir, 'home-folder')
process.env.ARETUZA_HOME = join(dir, 'home')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.ARETUZA_UI_SUMMARIES_PER_HOUR = '0'
process.env.ARETUZA_UI_CI = '0'
process.env.ARETUZA_UI_COURSES = '0'
process.env.ARETUZA_BOARD_ADDRESS = 'http://127.0.0.1:9'

const T = await import('../src/library-tutorials.mjs')
const { TUTORIAL_PARTS, CODE_LANGS, blocksHtml, frontMatter, inlineHtml, parseTutorial, parseQuestions, readTutorials, renderMarkdown, withTutorials } = T
const LESSONS = new URL('../src/library/lessons/', import.meta.url).pathname
const curriculum = JSON.parse(readFileSync(new URL('../src/library/curriculum.json', import.meta.url), 'utf8'))
const lessons = curriculum.tracks.flatMap((t) => t.lessons.map((l) => ({ ...l, trackId: t.id })))
const PART_IDS = TUTORIAL_PARTS.map(([id]) => id)

// ---- the renderer
test('the front matter is split on the first ": " only, so a title keeps its colon', () => {
  const { meta, body } = frontMatter('---\nid: context-window\ntitle: What the agent can see: the context window\nminutes: 40\n---\n\n## Why it matters\n')
  assert.deepEqual(meta, { id: 'context-window', title: 'What the agent can see: the context window', minutes: '40' })
  assert.deepEqual(body, ['', '## Why it matters', ''])
  assert.deepEqual(frontMatter('no front matter\n').meta, {})
  const t = parseTutorial('---\nid: x\ntitle: A: B: C\nminutes: 12\n---\n## Why it matters\nText.\n', 'x')
  assert.equal(t.title, 'A: B: C')
  assert.equal(t.minutes, 12)
  assert.throws(() => parseTutorial('---\nid: y\ntitle: T\nminutes: 5\n---\n', 'x'), /id: x/, 'the id must be the file name')
  assert.throws(() => parseTutorial('---\nid: x\ntitle: T\nminutes: soon\n---\n', 'x'), /whole minutes/)
})

test('a line inside a code block that starts with # or ## is code, never a heading or a part', () => {
  const md = '---\nid: x\ntitle: T\nminutes: 10\n---\n## Why it matters\nBefore.\n\n```markdown\n# Project\n## Decisions\n### Notes\n- not a list\n```\n\nAfter.\n## How it works\nMore.\n'
  const t = parseTutorial(md, 'x')
  assert.deepEqual(t.parts.map((p) => p.id), ['why-it-matters', 'how-it-works'], 'only the two parts outside the code block')
  const html = t.parts[0].html
  assert.ok(html.includes('<pre tabindex="0"><code># Project\n## Decisions\n### Notes\n- not a list</code></pre>'), html)
  assert.ok(!/<h[1-6]>/.test(html) && !html.includes('<ul>'))
  assert.ok(html.includes('data-lang="markdown"') && html.includes('<span>Markdown</span>') && html.includes('data-lib="copy-code"'), 'the language over it and a Copy button')
  // A code block that is never closed runs to the end, and a language the board does not know shows as text.
  const open = blocksHtml(['```python', '## inside', 'x = 1'])
  assert.ok(open.includes('data-lang="text"') && open.includes('<code>## inside\nx = 1</code>') && !open.includes('<h3>'))
})

test('links: only https, in a new tab with rel noopener; javascript:, http and paths show their words only', () => {
  assert.equal(inlineHtml('[the guide](https://code.claude.com/docs/en/costs)'), '<a href="https://code.claude.com/docs/en/costs" target="_blank" rel="noopener noreferrer">the guide</a>')
  for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'http://example.com/x', '/library/reppit', 'data:text/html,hi', 'https://x.com/a"onmouseover="alert(1)']) {
    const html = inlineHtml(`See [this](${bad}) now.`)
    assert.ok(!html.includes('<a') && !html.includes('href='), `${bad} is never a link: ${html}`)
    assert.ok(html.startsWith('See this'), html)
  }
  // An address with one pair of parentheses stays whole.
  assert.ok(inlineHtml('[w](https://en.wikipedia.org/wiki/Cache_(computing))').includes('href="https://en.wikipedia.org/wiki/Cache_(computing)"'))
  // Words of a link may hold code and bold, never another link.
  assert.equal(inlineHtml('[`/context` **now**](https://a.example)'), '<a href="https://a.example" target="_blank" rel="noopener noreferrer"><code>/context</code> <strong>now</strong></a>')
})

test('HTML in the text is escaped everywhere: paragraphs, headings, lists, code, link words and bold', () => {
  const md = '<script>alert(1)</script> and <img src=x onerror=alert(1)>\n\n### <b>Step</b> 1\n\n- <i>item</i> & more\n1. "quoted" \'single\'\n\n```bash\necho "<tag>" && rm -rf /tmp/x\n```\n\n**<u>bold</u>** and [<em>words</em>](https://a.example) and `<code>`'
  const html = blocksHtml(md.split('\n'))
  for (const raw of ['<script', '<img', '<b>', '<i>', '<u>', '<em>', '<tag>', '<code><code>']) assert.ok(!html.includes(raw), `${raw} is escaped: ${html}`)
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'))
  assert.ok(html.includes('<h4>&lt;b&gt;Step&lt;/b&gt; 1</h4>'))
  assert.ok(html.includes('<li>&lt;i&gt;item&lt;/i&gt; &amp; more</li>'))
  assert.ok(html.includes('<ol><li>&quot;quoted&quot; &#39;single&#39;</li></ol>'))
  assert.ok(html.includes('echo &quot;&lt;tag&gt;&quot; &amp;&amp; rm -rf /tmp/x'))
  assert.ok(html.includes('<strong>&lt;u&gt;bold&lt;/u&gt;</strong>') && html.includes('>&lt;em&gt;words&lt;/em&gt;</a>') && html.includes('<code>&lt;code&gt;</code>'))
  // Every tag in the output is one the renderer makes.
  const tags = new Set([...html.matchAll(/<\/?([a-z0-9]+)/g)].map((m) => m[1]))
  for (const t of tags) assert.ok(['p', 'h3', 'h4', 'ul', 'ol', 'li', 'div', 'span', 'button', 'pre', 'code', 'strong', 'a'].includes(t), `tag ${t}`)
})

test('the blocks: paragraphs, both kinds of list, a list that starts at 3, code with stars in it, and the rest as text', () => {
  assert.equal(blocksHtml(['One line', 'goes on.', '', 'Two.']), '<p>One line goes on.</p>\n<p>Two.</p>')
  assert.equal(blocksHtml(['- a', '- b', '1. c', '2. d']), '<ul><li>a</li><li>b</li></ul>\n<ol><li>c</li><li>d</li></ol>')
  assert.equal(blocksHtml(['3. c', '4. d']), '<ol start="3"><li>c</li><li>d</li></ol>')
  assert.equal(blocksHtml(['- an item', 'that goes on']), '<ul><li>an item that goes on</li></ul>')
  assert.equal(inlineHtml('`Bash(git *)` and `src/**/*.ts` stay code, **this** is bold'), '<code>Bash(git *)</code> and <code>src/**/*.ts</code> stay code, <strong>this</strong> is bold')
  assert.equal(inlineHtml('a ** b with no end'), 'a ** b with no end')
  assert.equal(blocksHtml(['# A first level heading', '#### A fourth', '> a quote']), '<p># A first level heading #### A fourth &gt; a quote</p>')
  assert.equal(renderMarkdown('---\nid: x\n---\n## Part\n### Step\n'), '<h3>Part</h3>\n<h4>Step</h4>')
})

// ---- the lesson files
test('every lesson has a tutorial in the seven parts, in order, with only the Markdown the board shows', () => {
  const files = readdirSync(LESSONS)
  assert.deepEqual(files.filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)).sort(), lessons.map((l) => l.id).sort(), 'one tutorial for each lesson, and no other')
  const all = readTutorials(LESSONS)
  assert.equal(all.size, 21, 'every file reads')
  for (const l of lessons) {
    const raw = readFileSync(join(LESSONS, `${l.id}.md`), 'utf8')
    const t = all.get(l.id)
    assert.equal(t.title, l.title, `${l.id}: the title of the curriculum`)
    assert.ok(t.minutes >= 10 && t.minutes <= 90, `${l.id}: minutes`)
    assert.deepEqual(t.parts.map((p) => p.title), TUTORIAL_PARTS.map(([, title]) => title), `${l.id}: the seven parts in order`)
    assert.ok(t.parts.every((p) => p.words > 20 && p.html.length > 100), `${l.id}: each part has text`)
    assert.ok(t.words >= 1500, `${l.id}: in depth (${t.words} words)`)
    assert.ok(t.parts.find((p) => p.id === 'walkthrough').html.includes('<h4>Step 1'), `${l.id}: the Walkthrough goes in steps`)
    assert.ok(!/[\u2013\u2014]/.test(raw), `${l.id}: no en or em dash`)
    assert.ok(!/youtube\.com|youtu\.be|vimeo\.com/i.test(raw), `${l.id}: no video`)
    // Outside code: no raw HTML, no other heading, quote, table or image; every link https.
    let fence = false
    for (const [i, line] of raw.split('\n').entries()) {
      const at = `${l.id}.md:${i + 1}`
      if (/^```/.test(line)) {
        if (!fence) assert.ok(Object.hasOwn(CODE_LANGS, line.slice(3).trim()), `${at}: a code block names bash, text, json, markdown or yaml`)
        fence = !fence
        continue
      }
      if (fence) continue
      const prose = line.replace(/`[^`]*`/g, '')
      assert.ok(!/<\/?[a-zA-Z][^>]*>/.test(prose), `${at}: no HTML outside code`)
      assert.ok(!/^(# |####|> |\||!\[)/.test(line), `${at}: only ## and ### headings, no quote, table or image`)
      for (const m of prose.matchAll(/\]\(([^)\s]*)\)/g)) assert.match(m[1], /^https:\/\//, `${at}: a link to https only`)
    }
    assert.equal(fence, false, `${l.id}: every code block is closed`)
  }
})

test('every lesson has 3 to 5 more questions, with ids its own questions do not use', () => {
  for (const l of lessons) {
    const raw = readFileSync(join(LESSONS, `${l.id}.questions.json`), 'utf8')
    const list = JSON.parse(raw)
    const qs = parseQuestions(raw)
    assert.equal(qs.length, list.length, `${l.id}: every entry is a question`)
    assert.ok(qs.length >= 3 && qs.length <= 5, `${l.id}: 3 to 5 questions`)
    const ids = [...l.questions.map((q) => q.id), ...qs.map((q) => q.id)]
    assert.equal(new Set(ids).size, ids.length, `${l.id}: each id once in the lesson, where the board keeps its answer`)
    assert.ok(!ids.includes('explain'))
    for (const q of qs) {
      assert.ok(q.ask.length >= 12 && /[?.]$/.test(q.ask), `${l.id}/${q.id}: a question`)
      assert.ok(q.rubric.length >= 1 && q.rubric.length <= 4 && q.rubric.every((p) => p.length >= 8 && p.length <= 240), `${l.id}/${q.id}: 1 to 4 short points`)
    }
    assert.ok(!/[\u2013\u2014]/.test(raw), `${l.id}: no en or em dash`)
  }
})

test('the curriculum takes the tutorials\' minutes, parts and more questions, and the page never gets a rubric', async () => {
  const withT = withTutorials(curriculum, readTutorials(LESSONS))
  const cw = withT.tracks[0].lessons.find((l) => l.id === 'context-window')
  assert.equal(cw.minutes, 40)
  assert.deepEqual(cw.tutorial.parts.map((p) => p.id), PART_IDS)
  assert.ok(cw.tutorial.parts.every((p) => Number.isInteger(p.minutes) && p.minutes >= 1 && !('html' in p)), 'the parts without their text')
  assert.deepEqual(cw.deeper.map((q) => q.id), ['compaction-keeps', 'handoff-note', 'big-outputs', 'scenario-currency-symbol'])
  assert.equal(cw.questions.length, 4, 'the lesson\'s own questions stay as they were')
  // A question of the tutorial whose id the lesson uses already is left out.
  const clash = withTutorials(curriculum, new Map([['context-window', { minutes: 5, parts: [], questions: [{ id: 'late-session', ask: 'Again?', rubric: ['x'] }, { id: 'explain', ask: 'No?', rubric: ['y'] }, { id: 'new-one', ask: 'Yes?', rubric: ['z'] }] }]]))
  assert.deepEqual(clash.tracks[0].lessons.find((l) => l.id === 'context-window').deeper.map((q) => q.id), ['new-one'])
  const { publicCurriculum } = await import('../src/library-learn.mjs')
  const pub = JSON.stringify(publicCurriculum(withT))
  assert.ok(!pub.includes('"rubric"') && !pub.includes('"keyPoints"'))
  assert.ok(publicCurriculum(withT).tracks[0].lessons.find((l) => l.id === 'context-window').deeper.every((q) => Object.keys(q).join() === 'id,ask'))
})

test('the cache-and-cost summary says what the tutorial says: with tools loaded on demand, an MCP server can change and the cache stays', () => {
  const cc = lessons.find((l) => l.id === 'cache-and-cost')
  assert.ok(!/turning tools on and off|turning tools on or off/.test(JSON.stringify(cc)), 'no longer that any change of tools breaks the cache')
  assert.match(cc.summary, /tool search/)
  assert.match(cc.summary, /adding or removing an MCP server keeps the cache/)
  assert.match(readFileSync(join(LESSONS, 'cache-and-cost.md'), 'utf8'), /connecting or removing a server mid-session keeps the cache/)
})

// ---- the board's server
test('the board gives a tutorial as HTML, only for a lesson the person may open', async () => {
  const ui = await import('../src/ui.mjs')
  const { server, url } = await ui.startUi({ port: 0, open: false, log: false })
  try {
    const r = await fetch(url + 'api/library/lessons/context-window')
    assert.equal(r.status, 200)
    const t = await r.json()
    assert.equal(t.title, 'What the agent can see: the context window')
    assert.deepEqual(t.parts.map((p) => p.id), PART_IDS)
    assert.ok(t.parts.every((p) => typeof p.html === 'string' && p.html.length > 100 && !/<script|<img|<iframe|on\w+=/i.test(p.html)))
    assert.ok(t.parts[2].html.includes('<h4>Step 1: See what fills the window</h4>'))
    const gated = await fetch(url + 'api/library/lessons/reppit')
    assert.equal(gated.status, 403)
    assert.match((await gated.json()).error, /free account/)
    for (const bad of ['nope', '..%2F..%2Fcurriculum', 'x'.repeat(70)]) assert.equal((await fetch(url + `api/library/lessons/${bad}`)).status, 404, bad)
    // The Library itself: the tutorial's minutes and parts, and its questions without their rubrics.
    const text = await (await fetch(url + 'api/library')).text()
    assert.ok(!text.includes('"rubric"') && !text.includes('"html"'), 'no rubric and no tutorial text in /api/library')
    const lib = JSON.parse(text)
    const cw = lib.curriculum.tracks[0].lessons.find((l) => l.id === 'context-window')
    assert.equal(cw.minutes, 40)
    assert.equal(cw.tutorial.parts.length, 7)
    assert.equal(cw.deeper.length, 4)
  } finally { server.close() }
})

test('a question that goes deeper is graded and kept under its lesson, and only the lesson\'s own questions make it learned', async () => {
  const { LibraryTutor, answerInput } = await import('../src/library-learn.mjs')
  const withT = withTutorials(curriculum, readTutorials(LESSONS))
  const run = async () => JSON.stringify({ result: '{"score": 3, "right": ["all"], "missing": [], "hint": "", "next": "Go on."}', total_cost_usd: 0.001 })
  const file = join(dir, 'deeper.json')
  const tutor = new LibraryTutor({ file, run, perHour: 50 })
  const ask = (lesson, question) => tutor.grade(answerInput({ lesson, question, answer: 'A full answer in my own words, long enough.' }, withT))
  const cw = withT.tracks[0].lessons.find((l) => l.id === 'context-window')
  for (const q of cw.deeper) {
    const r = await ask('context-window', q.id)
    assert.equal(r.deeper, true)
    assert.equal(r.passed, false, 'the questions that go deeper never make the lesson learned')
    assert.deepEqual(r.points, q.rubric)
  }
  assert.equal((await ask('context-window', 'what-and-cost')).deeper, false)
  // The two lessons whose own questions both use the id "parts" keep their answers apart.
  await ask('clear-requests', 'parts')
  await ask('write-a-spec', 'parts')
  const kept = JSON.parse(readFileSync(file, 'utf8')).results
  assert.ok(kept['clear-requests'].parts && kept['write-a-spec'].parts, 'each kept under its own lesson')
  assert.deepEqual(Object.keys(kept['context-window']).sort(), [...cw.deeper.map((q) => q.id), 'what-and-cost'].sort())
  // The board shows a deeper question's points once it is answered.
  const ui = await import('../src/ui.mjs')
  ui.useLibraryTutor(tutor)
  try {
    assert.deepEqual(ui.answersView().results['context-window']['handoff-note'].points, cw.deeper.find((q) => q.id === 'handoff-note').rubric)
  } finally { ui.useLibraryTutor(null) }
})

// ---- the lesson's page
test('a lesson\'s page: In short, the list of the seven parts with their addresses, the parts, Read more without the tutorial\'s own links, and every question', async () => {
  const { lessonsOf, lessonPage, contentsList, quizPart, minutesText } = await import('../src/ui/library.js')
  const { publicCurriculum } = await import('../src/library-learn.mjs')
  const tuts = readTutorials(LESSONS)
  const all = lessonsOf(publicCurriculum(withTutorials(curriculum, tuts)))
  const l = all.find((x) => x.id === 'context-window')
  const tutorial = { state: 'ok', parts: T.tutorialView(tuts, 'context-window').parts }
  const on = { connected: false }
  const page = lessonPage(l, all, new Set(), on, 'lessons', [], null, tutorial)
  assert.ok(page.includes('class="lib-lesson has-tutorial"'))
  assert.ok(page.includes('<h3 class="lib-short-title" id="lib-short-title">In short</h3>') && page.includes(l.summary.slice(0, 40)))
  for (const id of PART_IDS) {
    assert.ok(page.includes(`<section class="lib-part" id="${id}" data-part="${id}"`), id)
    assert.equal(page.split(`href="/library/context-window#${id}"`).length - 1, 2, `${id}: in the list beside the lesson and in the folded one`)
  }
  assert.ok(page.includes('<nav class="lib-toc lib-toc-rail" aria-label="Parts of this lesson">') && page.includes('<details class="lib-toc lib-toc-fold"'))
  assert.ok(page.includes('about 40 min') && page.includes('Part 3 of 7 · 13 min'))
  assert.ok(page.includes('href="/library/context-window#questions"'))
  assert.ok(page.indexOf('id="lib-short-title"') < page.indexOf('id="why-it-matters"') && page.indexOf('id="going-deeper"') < page.indexOf('id="lib-quiz"'), 'In short, then the parts, then the questions')
  // A page the tutorial links already is not listed again under Read more.
  const reading = JSON.parse(readFileSync(new URL('../src/library/resources.json', import.meta.url), 'utf8')).resources
  const withMore = lessonPage(l, all, new Set(), on, 'lessons', reading, null, tutorial)
  for (const m of withMore.matchAll(/href="(https:\/\/[^"]+)"/g)) assert.equal(withMore.split(`href="${m[1]}"`).length - 1, 1, `${m[1]} once`)
  // While the tutorial is read, and when it could not be.
  assert.ok(lessonPage(l, all, new Set(), on, 'lessons', [], null, { state: 'loading' }).includes('Reading the tutorial…'))
  assert.ok(lessonPage(l, all, new Set(), on, 'lessons', [], null, { state: 'error', error: '<b>down</b>' }).includes('The tutorial could not be read: &lt;b&gt;down&lt;/b&gt;'))
  // A lesson that needs the account shows none of its tutorial, even when one was given.
  const gated = all.find((x) => x.id === 'reppit')
  const locked = lessonPage(gated, all, new Set(), on, 'lessons', [], null, { state: 'ok', parts: T.tutorialView(tuts, 'reppit').parts })
  assert.ok(!locked.includes('lib-part') && !locked.includes('lib-toc') && !locked.includes('Walkthrough'))
  // The questions: the lesson's own count for learned, the ones that go deeper after them, numbered on.
  const q = quizPart(l, { results: { 'context-window': { 'handoff-note': { score: 3, right: [], missing: [], hint: '', next: '' } } } })
  assert.ok(q.includes('<h3 id="lib-quiz-title" tabindex="-1">Check what you learned <span>0 of 4 passed</span></h3>'))
  assert.ok(q.includes('when questions 1 to 4 pass, the lesson counts as learned'))
  assert.ok(q.includes('Go deeper <span>1 of 4 passed</span>') && q.includes('they do not change whether the lesson counts as learned'))
  assert.ok(q.includes('id="q-scenario-currency-symbol"') && /<span class="lib-q-n" aria-hidden="true">8<\/span>/.test(q))
  assert.ok(contentsList(l, l.tutorial.parts, 'fold').includes('<summary><b>Contents</b> <span>7 parts, about 40 min'))
  assert.deepEqual([minutesText(40), minutesText(60), minutesText(250)], ['40 min', '1 h', '4 h 10 min'])
})

test('the parts read are kept in this browser only, as a part seen through, and an address names a part', async () => {
  const { readParts, addSeen, coverOf, READ_COVER, partOfHash, routeOf, pathOf } = await import('../src/ui/library.js')
  assert.deepEqual(readParts(JSON.stringify({ 'context-window': ['why-it-matters', 'walkthrough', 'walkthrough', '<b>', 7], 'BAD ID': ['x'], reppit: 'no' })), { 'context-window': ['why-it-matters', 'walkthrough'] })
  assert.deepEqual(readParts('not json'), {})
  assert.deepEqual(addSeen([[0, 100], [300, 400]], 90, 310), [[0, 400]])
  assert.deepEqual(addSeen([[0, 100]], 500, 600), [[0, 100], [500, 600]])
  assert.equal(coverOf([[0, 100], [500, 600]], 0, 600), 1 / 3, 'a jump does not see what it passes')
  assert.ok(coverOf(addSeen(addSeen([], 0, 900), 850, 1700), 100, 1600) >= READ_COVER, 'scrolling through sees it all')
  assert.equal(partOfHash('#walkthrough'), 'walkthrough')
  assert.equal(partOfHash('#questions'), 'questions')
  assert.equal(partOfHash('#<b>'), null)
  assert.deepEqual(routeOf('/library/context-window', '#walkthrough'), { view: 'lessons', lesson: 'context-window', part: 'lessons' })
  assert.equal(pathOf({ view: 'lessons', lesson: 'context-window' }), '/library/context-window')
  // The page script: its storage key for the parts read is never in a request it sends.
  const js = readFileSync(new URL('../src/ui/library.js', import.meta.url), 'utf8')
  assert.equal(js.match(/'library-read'/g).length, 2, 'read and written in this browser only')
  assert.ok(!/fetch\([^)]*library-read|body: JSON\.stringify\(\{[^}]*read/.test(js))
  assert.ok(!/[\u2013\u2014]/.test(js), 'no en or em dash')
})

test('the styles: one reading column, code that scrolls inside its own box, the list that stays in view or folds, and each look\'s marks', () => {
  const css = (f) => readFileSync(new URL(`../src/ui/${f}`, import.meta.url), 'utf8')
  const pages = css('pages.css')
  assert.match(pages, /\.lib-lesson\.has-tutorial \{ grid-template-columns: minmax\(0, 35rem\)/)
  assert.match(pages, /\.lib-pre pre \{[^}]*overflow-x: auto;[^}]*white-space: pre;/)
  assert.match(pages, /\.lib-pre \{ min-width: 0; overflow: hidden;/)
  assert.match(pages, /\.lib-prose code \{[^}]*overflow-wrap: anywhere;/)
  assert.match(pages, /@media \(max-width: 1000px\) \{[\s\S]*\.lib-toc-rail \{ display: none; \}[\s\S]*\.lib-toc-fold \{ display: block;/)
  assert.ok(css('quiet-pixel.css').includes('.lib-toc-mark {') && css('drawn.css').includes('.lib-toc-mark {'))
  for (const f of ['pages.css', 'library.css', 'quiet-pixel.css', 'drawn.css']) assert.ok(!/[\u2013\u2014]/.test(css(f)), `${f}: no en or em dash`)
  assert.doesNotMatch(css('quiet-pixel.css').replace(/\/\*[\s\S]*?\*\//g, ''), /transition|animation/)
})
