// Tests for the cap on file reads in Antigravity CLI (agy), HER-555: the hook's answer for a read
// with no range, a range under and over the limit, a StartLine without EndLine, a file that ends
// within the cap, binary files, bad input, the setting, both names of a file read and of its path, and
// the note of each shortened read.
//
// The input of the hook is shaped as Google's page "Hooks" documents it (antigravity.google/docs,
// read on 30 Nov 2026): toolCall with name, id and args, where read_file has Path, StartLine and
// EndLine, as in the benchmark's saved Gemini sessions of 30 Nov 2026. No session of agy has run
// for these tests. Run: node --test
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aretuza-code-agy-read-test-')))
process.env.HOME = join(dir, 'person')
process.env.ARETUZA_HOME = join(dir, 'aretuza')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.ARETUZA_COWORK_DIR = join(dir, 'cowork')
process.env.ARETUZA_AGY_DIR = join(dir, 'gemini', 'antigravity-cli')
process.env.ARETUZA_AGY_CONFIG_DIR = join(dir, 'gemini', 'config')
mkdirSync(process.env.HOME, { recursive: true })
mkdirSync(process.env.ARETUZA_AGY_DIR, { recursive: true })

const agy = await import('../src/antigravity.mjs')
const BIN = fileURLToPath(new URL('../cli/aretuza.mjs', import.meta.url))

const work = join(dir, 'work')
mkdirSync(work, { recursive: true })
/** A text file of `n` numbered lines, ending in a newline unless `open`. */
function textFile(name, n, { open = false, width = 0 } = {}) {
  const file = join(work, name)
  const lines = Array.from({ length: n }, (_, i) => `line ${i + 1}${'.'.repeat(width)}`)
  writeFileSync(file, lines.join('\n') + (open || !n ? '' : '\n'))
  return file
}
const big = textFile('big.ts', 1000)
const small = textFile('small.ts', 150)

/** A read_file call as agy hands it to a PreToolUse hook. */
const call = (args, name = 'read_file') => ({ hookEventName: 'PreToolUse', conversationId: 'conv-1', stepIdx: 7, modelName: 'gemini-4-hydrogen-medium', cwd: work, workspacePaths: [work], toolCall: { id: 'call-2', name, args } })
const hook = (args, cfg = {}) => agy.agyReadCapHook(call(args), { cfg })
const cut = (StartLine, EndLine) => ({ decision: 'allow', overwrite: { StartLine, EndLine } })
const runHook = (input) => JSON.parse(spawnSync(process.execPath, [BIN, 'hook', 'antigravity-read-cap'], { input, encoding: 'utf8', env: process.env }).stdout)

test('a read with no range gets the first 200 lines', () => {
  assert.deepEqual(hook({ Path: big }), cut(1, 200))
  assert.deepEqual(hook({ Path: big, StartLine: null, EndLine: null }), cut(1, 200))
  // A path from the session's folder, and a file:// address.
  assert.deepEqual(hook({ Path: 'big.ts' }), cut(1, 200))
  assert.deepEqual(hook({ Path: pathToFileURL(big).href }), cut(1, 200))
})

test('a range within the limit is left alone; a range over it is cut to 200 lines from where it starts', () => {
  for (const [s, e] of [[1, 200], [10, 200], [1, 1], [801, 1000], [450, 649]]) assert.equal(hook({ Path: big, StartLine: s, EndLine: e }), undefined, `${s}-${e}`)
  assert.deepEqual(hook({ Path: big, StartLine: 1, EndLine: 201 }), cut(1, 200))
  assert.deepEqual(hook({ Path: big, StartLine: 1, EndLine: 500 }), cut(1, 200))
  assert.deepEqual(hook({ Path: big, StartLine: 301, EndLine: 800 }), cut(301, 500))
  // An EndLine without a StartLine starts at line 1.
  assert.deepEqual(hook({ Path: big, EndLine: 450 }), cut(1, 200))
  assert.equal(hook({ Path: big, EndLine: 150 }), undefined)
  // Numbers written as digits count the same.
  assert.deepEqual(hook({ Path: big, StartLine: '10', EndLine: '700' }), cut(10, 209))
})

test('a StartLine without an EndLine gets 200 lines from there', () => {
  assert.deepEqual(hook({ Path: big, StartLine: 400 }), cut(400, 599))
  assert.deepEqual(hook({ Path: big, StartLine: 1 }), cut(1, 200))
  // From line 900 the file has only 101 lines left: the read stays as it is.
  assert.equal(hook({ Path: big, StartLine: 900 }), undefined)
  assert.equal(hook({ Path: big, StartLine: 801 }), undefined)
  assert.deepEqual(hook({ Path: big, StartLine: 800 }), cut(800, 999))
})

test('a file that ends within the cap is left alone, also with a long range; a binary file is left alone; a file the hook cannot read is judged by the range', () => {
  assert.equal(hook({ Path: small }), undefined)
  assert.equal(hook({ Path: small, StartLine: 1, EndLine: 500 }), undefined)
  // Exactly 200 lines, with and without a newline at the end, and 201 lines.
  assert.equal(hook({ Path: textFile('two-hundred.ts', 200) }), undefined)
  assert.equal(hook({ Path: textFile('two-hundred-open.ts', 200, { open: true }) }), undefined)
  assert.deepEqual(hook({ Path: textFile('two-hundred-one.ts', 201, { open: true }) }), cut(1, 200))
  assert.equal(hook({ Path: textFile('empty.ts', 0) }), undefined)
  // Long lines: the 200th line ends far past the first 64 KB that the hook reads at once.
  assert.deepEqual(hook({ Path: textFile('wide.ts', 400, { width: 1000 }) }), cut(1, 200))
  assert.equal(hook({ Path: textFile('wide-short.ts', 200, { width: 1000 }) }), undefined)
  // An image: agy shows it as it does.
  const png = join(work, 'shot.png')
  writeFileSync(png, Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d]), Buffer.alloc(5000, 10)]))
  assert.equal(hook({ Path: png }), undefined)
  assert.equal(agy.linesOf(png, 200), 'binary')
  // A file that is not there, or a folder: the range alone decides.
  assert.deepEqual(hook({ Path: join(work, 'gone.ts') }), cut(1, 200))
  assert.deepEqual(hook({ Path: join(work, 'gone.ts'), StartLine: 5, EndLine: 900 }), cut(5, 204))
  assert.equal(hook({ Path: join(work, 'gone.ts'), StartLine: 5, EndLine: 100 }), undefined)
  assert.equal(agy.linesOf(work, 200), undefined)
})

test('bad input gets a plain allow: another tool, no Path, line numbers that are not line numbers, a range that ends before it starts, nothing readable', () => {
  const none = [
    ['no Path', { StartLine: 1, EndLine: 900 }],
    ['empty Path', { Path: '' }],
    ['Path not text', { Path: ['a.ts'] }],
    ['StartLine 0', { Path: big, StartLine: 0, EndLine: 900 }],
    ['StartLine text', { Path: big, StartLine: 'first', EndLine: 900 }],
    ['StartLine half', { Path: big, StartLine: 1.5 }],
    ['EndLine -1', { Path: big, StartLine: 1, EndLine: -1 }],
    ['EndLine text', { Path: big, EndLine: 'end' }],
    ['backwards', { Path: big, StartLine: 500, EndLine: 100 }],
  ]
  for (const [what, args] of none) assert.equal(hook(args), undefined, what)
  assert.equal(agy.agyReadCapHook(call({ Path: big }, 'run_command'), { cfg: {} }), undefined)
  for (const input of [undefined, null, 'text', 7, {}, { toolCall: null }, { toolCall: { name: 'read_file' } }, { toolCall: { name: 'read_file', args: 'big.ts' } }]) {
    assert.equal(agy.agyReadCapHook(input, { cfg: {} }), undefined, JSON.stringify(input))
  }
  // Through the command, as agy runs it: a decision always.
  assert.deepEqual(runHook(JSON.stringify(call({ Path: big, StartLine: 1, EndLine: 500 }))), cut(1, 200))
  assert.deepEqual(runHook(JSON.stringify(call({ Path: big, StartLine: 1, EndLine: 50 }))), { decision: 'allow' })
  assert.deepEqual(runHook('not json'), { decision: 'allow' })
  assert.deepEqual(runHook(''), { decision: 'allow' })
  // It never refuses.
  assert.doesNotMatch(readFileSync(fileURLToPath(new URL('../src/antigravity.mjs', import.meta.url)), 'utf8'), /decision: 'deny'|auto_approve/)
})

test('the setting: off, another number of lines from 100 to 2,000, through "aretuza read-cap" and "aretuza settings", and the hook follows at once', () => {
  assert.equal(hook({ Path: big }, { agyReadCap: { on: false } }), undefined)
  assert.deepEqual(hook({ Path: big }, { agyReadCap: { lines: 500 } }), cut(1, 500))
  assert.equal(hook({ Path: big, StartLine: 1, EndLine: 450 }, { agyReadCap: { lines: 500 } }), undefined)
  for (const lines of [99, 2001, '300', 1.5]) assert.deepEqual(hook({ Path: big }, { agyReadCap: { lines } }), cut(1, 200), String(lines))
  const aretuza = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: process.env })
  const config = () => JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'config.json'), 'utf8'))
  assert.match(aretuza('read-cap').stdout, /^The cap on file reads in Antigravity CLI: on, at 200 lines per read\./)
  assert.equal(aretuza('read-cap', 'off').status, 0)
  assert.deepEqual(config().agyReadCap, { on: false, lines: 200 })
  assert.deepEqual(runHook(JSON.stringify(call({ Path: big }))), { decision: 'allow' })
  assert.match(aretuza('read-cap', 'on', '--lines', '300').stdout, /on, at 300 lines per read/)
  assert.deepEqual(runHook(JSON.stringify(call({ Path: big }))), cut(1, 300))
  for (const args of [['on', '--lines', '99'], ['on', '--lines', '2001'], ['on', '--lines', 'many'], ['on', '--lines'], ['--lines', '300'], ['maybe']]) {
    const r = aretuza('read-cap', ...args)
    assert.equal(r.status, 1, args.join(' '))
    assert.match(r.stderr, /^aretuza: /)
  }
  assert.deepEqual(config().agyReadCap, { on: true, lines: 300 })
  assert.equal(aretuza('settings', 'set', 'antigravity.read-cap', 'off').status, 0)
  assert.deepEqual(config().agyReadCap, { on: false, lines: 300 })
  aretuza('settings', 'undo')
  assert.deepEqual(config().agyReadCap, { on: true, lines: 300 })
})

test('a read is capped by either name (read_file, as the model calls it, and view_file, as agy names the step) and with either name of its path', () => {
  assert.deepEqual(agy.READ_TOOLS, ['read_file', 'view_file'])
  for (const name of agy.READ_TOOLS) {
    assert.deepEqual(agy.agyReadCapHook(call({ Path: big }, name), { cfg: {} }), cut(1, 200), name)
    assert.deepEqual(agy.agyReadCapHook(call({ AbsolutePath: big, StartLine: 301, EndLine: 800 }, name), { cfg: {} }), cut(301, 500), name)
    assert.equal(agy.agyReadCapHook(call({ AbsolutePath: small }, name), { cfg: {} }), undefined, `${name}: a short file`)
  }
  // Path comes first when both are there.
  assert.equal(agy.agyReadCapHook(call({ Path: small, AbsolutePath: big }), { cfg: {} }), undefined)
  for (const name of ['write_file', 'view_file_outline', 'read_url_content', 'VIEW_FILE']) assert.equal(agy.agyReadCapHook(call({ Path: big }, name), { cfg: {} }), undefined, name)
  // The entry of the hooks file matches both names, as agy's guide writes a matcher for two tools.
  const pattern = new RegExp(`^(?:${agy.READ_TOOLS.join('|')})$`)
  assert.deepEqual(['read_file', 'view_file', 'view_file_outline', 'run_command'].filter((n) => pattern.test(n)), ['read_file', 'view_file'])
})

test('each read that the hook shortens is noted in caps.log with its conversation, and a read left alone is not', () => {
  const log = join(process.env.ARETUZA_HOME, 'antigravity', 'caps.log')
  const before = () => (spawnSync('sh', ['-c', `cat '${log}' 2>/dev/null`], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean))
  const was = before().length
  // The test before left the cap at 300 lines.
  assert.deepEqual(runHook(JSON.stringify(call({ Path: big }, 'view_file'))), cut(1, 300))
  assert.deepEqual(runHook(JSON.stringify(call({ Path: small }))), { decision: 'allow' })
  assert.deepEqual(runHook(JSON.stringify({ ...call({ Path: big }), conversationId: 'not an id; rm -rf /' })), cut(1, 300))
  const lines = before().slice(was)
  assert.equal(lines.length, 2, lines.join('\n'))
  assert.match(lines[0], /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z conv-1 read-cap$/)
  assert.match(lines[1], /^\S+ - read-cap$/, 'an id that is not a plain id is not written')
  assert.doesNotMatch(lines.join('\n'), /big\.ts|work/, 'nothing of the file is written')
})
