// Tests for Aretuza.Code's change in Codex: the cap on tool output ("codex-output-cap"), which sets
// tool_output_token_limit at the top of Codex's config.toml. The edit of one line of a TOML file,
// the change with its backup and its undo, and what "aretuza connect" and "aretuza disconnect" do in
// Codex. Every folder is a made-up one. No Codex runs. Run: node --test
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aretuza-code-codex-test-')))
process.env.HOME = join(dir, 'person')
process.env.ARETUZA_HOME = join(dir, 'aretuza')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.ARETUZA_COWORK_DIR = join(dir, 'cowork')
mkdirSync(process.env.HOME, { recursive: true })
mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true })

const { setTop, topValue, tomlLines } = await import('../src/codex-toml.mjs')
const { ACTIONS, CODEX_CAP_TOKENS, apply, applied, codexKeeps, undo } = await import('../src/actions.mjs')
const { connectCodex, disconnectCodex } = await import('../src/codex.mjs')
const { config } = await import('../src/config.mjs')

const BIN = fileURLToPath(new URL('../cli/aretuza.mjs', import.meta.url))
const OWN = join(process.env.HOME, '.aretuza', 'bin', 'aretuza')
const KEY = 'tool_output_token_limit'
const NOTE = 'Set by Aretuza.Code. Take it back with: aretuza undo codex-output-cap'
const FILE = join(process.env.CODEX_HOME, 'config.toml')
const read = () => readFileSync(FILE, 'utf8')
const backups = () => (existsSync(join(process.env.ARETUZA_HOME, 'backup')) ? readdirSync(join(process.env.ARETUZA_HOME, 'backup')).filter((f) => f.startsWith('codex-config.')) : [])

/** A fresh Codex folder with this config.toml (none when `text` is undefined), and no change applied. */
function codex(text) {
  rmSync(process.env.CODEX_HOME, { recursive: true, force: true })
  mkdirSync(process.env.CODEX_HOME, { recursive: true })
  if (text !== undefined) writeFileSync(FILE, text)
  rmSync(join(process.env.ARETUZA_HOME, 'actions.json'), { force: true })
  rmSync(join(process.env.ARETUZA_HOME, 'config.json'), { force: true })
}

// Python 3.11 and later reads TOML (tomllib). Where it is there, every text that the edit makes is
// read by it too: it has to be TOML, with the key at the top and the rest as it was.
const python = spawnSync('python3', ['-I', '-c', 'import tomllib'], { encoding: 'utf8' }).status === 0
function parsed(text) {
  const r = spawnSync('python3', ['-I', '-c', 'import json, sys, tomllib; print(json.dumps(tomllib.loads(sys.stdin.read())))'], { input: text, encoding: 'utf8' })
  assert.equal(r.status, 0, `not TOML:\n${text}\n${r.stderr}`)
  return JSON.parse(r.stdout)
}
// Says in the test report whether the TOML checks below ran, so CI lists them as skipped when Python is missing.
test('python3 with tomllib is here to read the edited TOML', { skip: !python && 'python3 with tomllib is not installed' }, () => {})
/** Checks that `after` is TOML and is `before` with the key at the top set to `value` (or taken out). */
function sameBut(before, after, value) {
  if (!python) return
  const want = parsed(before)
  if (value === undefined) delete want[KEY]
  else want[KEY] = value
  assert.deepEqual(parsed(after), want)
}

test('the TOML edit: a new key goes after the last value at the top, before the first table, and every other line stays', () => {
  const cases = [
    // [what, text before, text after]
    ['an empty file', '', `${KEY} = 2500\n`],
    ['comments only, no table', '# mine\n# more\n', `# mine\n# more\n${KEY} = 2500\n`],
    ['no line end at the end', 'model = "x"', `model = "x"\n${KEY} = 2500\n`],
    ['values, then a comment and a table', 'model = "x"\nweb_search = "cached"\n\n# MCP\n[mcp_servers.docs]\ncommand = "d"\n', `model = "x"\nweb_search = "cached"\n${KEY} = 2500\n\n# MCP\n[mcp_servers.docs]\ncommand = "d"\n`],
    ['a table first', '[mcp_servers.docs]\ncommand = "d"\n', `${KEY} = 2500\n\n[mcp_servers.docs]\ncommand = "d"\n`],
    ['an array of tables first', '[[skills]]\nname = "a"\n', `${KEY} = 2500\n\n[[skills]]\nname = "a"\n`],
  ]
  for (const [what, before, after] of cases) {
    assert.equal(setTop(before, KEY, 2500), after, what)
    sameBut(before, after, 2500)
  }
})

test('the TOML edit: a line inside a string over more lines, a list or an inline table is never a table or a key', () => {
  const tricky = [
    'notes = """',
    '[not.a.table]',
    `${KEY} = 1`,
    'a "quoted" word and \\""" not the end yet',
    '"""',
    "raw = '''",
    '[also.not]',
    "'''",
    'list = [',
    '  [1, 2], # a comment with ] and [ in it',
    '  ["[x]", \'#not a comment\'],',
    ']',
    'inline = { a = "[", b = { c = 1 } }',
    'hash = "a # in a string"',
    '',
    '[real]',
    `${KEY} = 9`,
    '',
  ].join('\n')
  const p = tomlLines(tricky)
  assert.equal(p.lines[p.header].text, '[real]')
  assert.equal(p.lines[p.lastTop].text, 'hash = "a # in a string"')
  assert.deepEqual(topValue(tricky, KEY), { found: false }, 'the key inside a string and the key in [real] are not at the top')
  const after = setTop(tricky, KEY, 2500)
  assert.equal(after, tricky.replace('hash = "a # in a string"\n', `hash = "a # in a string"\n${KEY} = 2500\n`))
  sameBut(tricky, after, 2500)
})

test('the TOML edit: a value that is there changes in place, keeps its spaces and comment, and goes when taken out', () => {
  const before = `model = "x"\n${KEY}   =   8_000   # mine\n\n[t]\nk = 1\n`
  assert.deepEqual(topValue(before, KEY), { found: true, value: 8000, text: '8_000' })
  const set = setTop(before, KEY, 2500, { note: NOTE })
  assert.equal(set, `model = "x"\n${KEY}   =   2500   # mine\n\n[t]\nk = 1\n`, 'no note on a line that was there')
  sameBut(before, set, 2500)
  const out = setTop(set, KEY, undefined)
  assert.equal(out, 'model = "x"\n\n[t]\nk = 1\n')
  sameBut(before, out, undefined)
  assert.equal(setTop(out, KEY, undefined), out, 'nothing to take out')
  // A quoted key is the same key. A dotted key, and a key in a table, are others.
  assert.deepEqual(topValue(`"${KEY}" = 3000\n`, KEY), { found: true, value: 3000, text: '3000' })
  assert.deepEqual(topValue(`a.${KEY} = 3000\n[profiles.x]\n${KEY} = 5\n`, KEY), { found: false })
  // A value that is not a whole number is shown as it is written.
  assert.deepEqual(topValue(`${KEY} = "lots"\n`, KEY), { found: true, value: undefined, text: '"lots"' })
  // Written twice: Codex does not read the file, and Aretuza.Code does not change it.
  assert.throws(() => setTop(`${KEY} = 1\n${KEY} = 2\n`, KEY, 2500), /is written 2 times at the top of the file/)
})

test('the TOML edit keeps Windows line ends', () => {
  const before = 'model = "x"\r\n\r\n[t]\r\nk = 1\r\n'
  const after = setTop(before, KEY, 2500, { note: NOTE })
  assert.equal(after, `model = "x"\r\n${KEY} = 2500  # ${NOTE}\r\n\r\n[t]\r\nk = 1\r\n`)
  assert.equal(setTop(after, KEY, undefined), before)
  assert.equal(setTop('[t]\r\nk = 1\r\n', KEY, 2500), `${KEY} = 2500\r\n\r\n[t]\r\nk = 1\r\n`)
})

test('"apply codex-output-cap" sets the cap with a note and a backup, takes --tokens from 1000 to 32000, and undo puts back what was there', () => {
  const before = '# my Codex\nmodel = "gpt-6.2-sol"\n\n[mcp_servers.docs]\ncommand = "docs"\n'
  codex(before)
  const had = backups().length
  const said = apply('codex-output-cap', OWN, Date.now())
  assert.equal(said[0], 'Set "tool_output_token_limit" to 1000 in Codex\'s config.toml. Codex keeps at most about 1,200 tokens (about 4,800 characters) of each tool\'s output in the context: the start and the end.')
  assert.match(said[1], /^New Codex sessions use it\. Codex reads files with shell commands too/)
  assert.equal(said.at(-1), 'Take it back with: aretuza undo codex-output-cap')
  assert.equal(read(), `# my Codex\nmodel = "gpt-6.2-sol"\n${KEY} = 1000  # ${NOTE}\n\n[mcp_servers.docs]\ncommand = "docs"\n`)
  assert.equal(applied()['codex-output-cap'].before.chosen, false, 'the default size, not one the person named')
  assert.equal(backups().length, had + 1, 'the file as it was is in the backup folder')
  assert.deepEqual(apply('codex-output-cap', OWN), ['codex-output-cap is already applied.'])
  // Another size: undo still goes back to what was there first.
  assert.match(apply('codex-output-cap', OWN, Date.now(), ['--tokens', '4000'])[0], /^Set "tool_output_token_limit" to 4000 in Codex's config\.toml\. Codex keeps at most about 4,800 tokens \(about 19,200 characters\)/)
  assert.equal(topValue(read(), KEY).value, 4000)
  assert.equal(applied()['codex-output-cap'].before.chosen, true, 'a size named with --tokens is the person\'s choice')
  for (const bad of ['999', '32001', 'abc', '2.5e3']) assert.throws(() => apply('codex-output-cap', OWN, Date.now(), ['--tokens', bad]), /--tokens is a whole number from 1000 to 32000\./, bad)
  assert.equal(undo('codex-output-cap', OWN)[0], 'codex-output-cap is taken back. Codex\'s config.toml is as it was before it. aretuza connect leaves the cap off until you apply it again.')
  assert.equal(read(), before)
  assert.equal(applied()['codex-output-cap'], undefined)
})

test('"apply codex-output-cap" says what value it replaced, undo puts it back, and a value changed by hand stays', () => {
  codex(`${KEY} = 8000\n`)
  assert.deepEqual(apply('codex-output-cap', OWN)[0].split('\n'), [
    'Set "tool_output_token_limit" to 1000 in Codex\'s config.toml. Codex keeps at most about 1,200 tokens (about 4,800 characters) of each tool\'s output in the context: the start and the end.',
    'It was 8000 before. aretuza undo codex-output-cap puts that back.',
  ])
  undo('codex-output-cap', OWN)
  assert.equal(read(), `${KEY} = 8000\n`)
  // Changed by hand after the apply: undo leaves it, and says so.
  codex('')
  apply('codex-output-cap', OWN)
  writeFileSync(FILE, `${KEY} = 7000\n`)
  assert.equal(ACTIONS['codex-output-cap'].inPlace(undefined, applied()['codex-output-cap'].before), false)
  assert.deepEqual(undo('codex-output-cap', OWN), [
    'codex-output-cap is taken back, except for one setting.',
    '"tool_output_token_limit" in Codex\'s config.toml was not put back, because it was changed after this tool set it: it is 7000 now, and it was not set before the change.',
  ])
  assert.equal(read(), `${KEY} = 7000\n`)
  // A value that is not a whole number, or a key written twice: nothing is changed, and the reason is one sentence.
  codex(`${KEY} = "lots"\n`)
  assert.throws(() => apply('codex-output-cap', OWN), /"tool_output_token_limit" in .*config\.toml is "lots", which is not a whole number, so Aretuza\.Code does not change it\./)
  assert.equal(read(), `${KEY} = "lots"\n`)
  assert.equal(applied()['codex-output-cap'], undefined)
})

test('"apply codex-output-cap" makes the file, and Codex\'s folder, when they are not there', () => {
  rmSync(process.env.CODEX_HOME, { recursive: true, force: true })
  apply('codex-output-cap', OWN)
  assert.equal(read(), `${KEY} = 1000  # ${NOTE}\n`)
  undo('codex-output-cap', OWN)
  assert.equal(read(), '')
})

test('connect sets the cap in Codex, keeps a value of the person\'s, and leaves it off after an undo; disconnect takes it out and forgets the undo', () => {
  // Not on this computer: one sentence, and nothing is made.
  rmSync(process.env.CODEX_HOME, { recursive: true, force: true })
  assert.deepEqual(connectCodex(OWN), ['Codex is not on this computer. Its session logs are read once it is. Run aretuza connect again after its first start, to cap its tool output.'])
  assert.equal(existsSync(process.env.CODEX_HOME), false)

  codex('model = "x"\n')
  const said = connectCodex(OWN)
  assert.equal(said[0], 'Codex: its session logs are read as they are.')
  assert.match(said[1], /^Codex: set tool_output_token_limit to 1000 in .*config\.toml\. Codex keeps at most about 4,800 characters of each tool's output in the context, the start and the end\. Take it back with: aretuza undo codex-output-cap$/)
  assert.equal(read(), `model = "x"\n${KEY} = 1000  # ${NOTE}\n`)
  assert.match(connectCodex(OWN)[1], /^Codex: the cap on tool output was already set \(tool_output_token_limit = 1000 in .*\)\.$/)
  // Changed by hand: connect keeps it.
  writeFileSync(FILE, `${KEY} = 6000\n`)
  assert.match(connectCodex(OWN)[1], /^Codex: tool_output_token_limit is 6000 in .* now, not the 1000 that Aretuza\.Code set\. That was kept\.$/)
  assert.equal(read(), `${KEY} = 6000\n`)

  // The person's own value from before: kept.
  codex(`${KEY} = 6000\n`)
  assert.match(connectCodex(OWN)[1], /sets tool_output_token_limit to 6000 already\. Your value was kept\. Set Aretuza\.Code's cap of 1000 with: aretuza apply codex-output-cap$/)
  assert.equal(applied()['codex-output-cap'], undefined)

  // Taken back by the person: connect leaves it off, and apply turns it on again.
  codex('')
  connectCodex(OWN)
  undo('codex-output-cap', OWN)
  assert.deepEqual(config().codexOutputCap, { on: false })
  assert.equal(connectCodex(OWN)[1], 'Codex: the cap on tool output stays off, because you took it back. Turn it on again with: aretuza apply codex-output-cap')
  assert.equal(read(), '')
  apply('codex-output-cap', OWN)
  assert.equal(config().codexOutputCap, undefined)

  // Disconnect takes it out, and a later connect sets it again.
  assert.deepEqual(disconnectCodex(OWN), ['codex-output-cap is taken back. Codex\'s config.toml is as it was before it.'])
  assert.equal(read(), '')
  assert.equal(config().codexOutputCap, undefined)
  assert.deepEqual(disconnectCodex(OWN), [], 'nothing left to take out')
  connectCodex(OWN)
  assert.equal(topValue(read(), KEY).value, 1000)
  disconnectCodex(OWN)

  // A file that Aretuza.Code does not change: connect says why in one sentence, and goes on.
  codex(`${KEY} = 1\n${KEY} = 2\n`)
  assert.match(connectCodex(OWN)[1], /^Codex: the cap on tool output was not set\. "tool_output_token_limit" is written 2 times at the top of the file/)
})

test('the cap is 1,000 tokens, and Codex keeps it and a fifth more, rounded up as Codex rounds it', () => {
  assert.equal(CODEX_CAP_TOKENS, 1000)
  // Codex 0.171.0: with_serialization_allowance multiplies the limit by 1.2 and rounds up (f64, ceil),
  // at 4 bytes a token. The same sums in JavaScript give the same numbers.
  assert.deepEqual(codexKeeps(1000), { tokens: 1200, chars: 4800 })
  assert.deepEqual(codexKeeps(2500), { tokens: 3000, chars: 12000 })
  assert.deepEqual(codexKeeps(10000), { tokens: 12000, chars: 48000 })
  assert.deepEqual(codexKeeps(1001), { tokens: 1202, chars: 4808 })
  assert.match(ACTIONS['codex-output-cap'].what, /The size is 1000 tokens, .* about 4,800 characters at 1000 tokens\. .*The setting replaces the model's own limit, .* A size above the model's own limit lets Codex keep more than without the setting\.$/)
})

test('connect moves the 2500 that an earlier version set by default to 1000, keeps a size the person chose, and disconnect then puts the person\'s own value back', () => {
  // The state that an earlier version left: the cap at its default of 2500, with no word of a choice.
  const earlier = (tokens, value, more = {}) => {
    codex(value === undefined ? `model = "x"\n${KEY} = ${tokens}  # ${NOTE}\n` : `model = "x"\n${KEY} = ${tokens}\n`)
    writeFileSync(join(process.env.ARETUZA_HOME, 'actions.json'), JSON.stringify({ 'codex-output-cap': { at: Date.parse('2026-11-29T12:00:00Z'), before: { value, tokens, ...more } } }))
  }
  mkdirSync(process.env.ARETUZA_HOME, { recursive: true })

  // Nothing of the person's before: connect sets 1000, says what it replaced, and disconnect takes the line out.
  earlier(2500, undefined)
  const said = connectCodex(OWN)
  assert.match(said[1], /^Codex: set tool_output_token_limit to 1000 in .*config\.toml, in place of the 2500 that an earlier version of Aretuza\.Code set\. Codex keeps at most about 4,800 characters of each tool's output in the context, the start and the end\. Take it back with: aretuza undo codex-output-cap$/)
  assert.equal(read(), `model = "x"\n${KEY} = 1000  # ${NOTE}\n`)
  assert.deepEqual(applied()['codex-output-cap'].before, { tokens: 1000, chosen: false }, 'nothing was set before, as the earlier version kept it')
  assert.match(connectCodex(OWN)[1], /^Codex: the cap on tool output was already set \(tool_output_token_limit = 1000 in /, 'a second connect changes nothing')
  assert.deepEqual(disconnectCodex(OWN), ['codex-output-cap is taken back. Codex\'s config.toml is as it was before it.'])
  assert.equal(read(), 'model = "x"\n')

  // The person's own 8000 from before the earlier apply: connect sets 1000, and disconnect puts 8000 back.
  earlier(2500, 8000)
  assert.match(connectCodex(OWN)[1], /in place of the 2500 that an earlier version of Aretuza\.Code set/)
  assert.equal(topValue(read(), KEY).value, 1000)
  assert.deepEqual(disconnectCodex(OWN), ['codex-output-cap is taken back. Codex\'s config.toml is as it was before it.'])
  assert.equal(read(), `model = "x"\n${KEY} = 8000\n`)

  // A size the person named with --tokens stays, also when it is 2500.
  codex('model = "x"\n')
  apply('codex-output-cap', OWN, Date.now(), ['--tokens', '2500'])
  assert.match(connectCodex(OWN)[1], /^Codex: the cap on tool output was already set \(tool_output_token_limit = 2500 in /)
  assert.equal(topValue(read(), KEY).value, 2500)
  disconnectCodex(OWN)
  assert.equal(read(), 'model = "x"\n')

  // An earlier size that was not a default (4000, named with --tokens before the choice was kept): it stays.
  earlier(4000, undefined)
  assert.match(connectCodex(OWN)[1], /^Codex: the cap on tool output was already set \(tool_output_token_limit = 4000 in /)
  // The earlier default, changed by hand since: the person's value stays.
  earlier(2500, undefined)
  writeFileSync(FILE, `${KEY} = 3000\n`)
  assert.match(connectCodex(OWN)[1], /^Codex: tool_output_token_limit is 3000 in .* now, not the 2500 that Aretuza\.Code set\. That was kept\.$/)
  assert.equal(read(), `${KEY} = 3000\n`)
  // Taken back by the person: it stays off, whatever an earlier version set.
  earlier(2500, undefined)
  undo('codex-output-cap', OWN)
  assert.equal(connectCodex(OWN)[1], 'Codex: the cap on tool output stays off, because you took it back. Turn it on again with: aretuza apply codex-output-cap')
  assert.equal(read(), 'model = "x"\n')
})

test('"aretuza connect" and "aretuza disconnect" set the cap in Codex and take it out, from the command line', () => {
  const own = realpathSync(mkdtempSync(join(tmpdir(), 'aretuza-code-codex-cli-')))
  const env = { PATH: process.env.PATH, HOME: join(own, 'person'), ARETUZA_HOME: join(own, 'aretuza'), CLAUDE_CONFIG_DIR: join(own, 'claude'), CODEX_HOME: join(own, 'codex'), ARETUZA_COWORK_DIR: join(own, 'cowork') }
  for (const d of [env.HOME, env.CLAUDE_CONFIG_DIR, env.CODEX_HOME]) mkdirSync(d, { recursive: true })
  const file = join(env.CODEX_HOME, 'config.toml')
  writeFileSync(file, 'model = "gpt-6.2-sol"\n')
  const run = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env })
  const connect = run('connect')
  assert.equal(connect.status, 0, connect.stderr)
  assert.match(connect.stdout, /^Codex: set tool_output_token_limit to 1000 in /m)
  assert.equal(readFileSync(file, 'utf8'), `model = "gpt-6.2-sol"\n${KEY} = 1000  # ${NOTE}\n`)
  assert.match(run('apply').stdout, /^ {2}codex-output-cap\n {4}Sets "tool_output_token_limit" in Codex's config\.toml/m)
  assert.match(run('doctor').stdout, /Change: codex-output-cap +applied on /)
  const disconnect = run('disconnect')
  assert.equal(disconnect.status, 0, disconnect.stderr)
  assert.match(disconnect.stdout, /^codex-output-cap is taken back\. Codex's config\.toml is as it was before it\.$/m)
  assert.equal(readFileSync(file, 'utf8'), 'model = "gpt-6.2-sol"\n')
})

test('"aretuza connect" on a computer with Codex and no Claude Code sets the cap in Codex', () => {
  // A container of the benchmark's Codex stages has Codex's folder and no folder of Claude Code
  // (bench/harbor/v1-codex-widal). Connect makes the folder for Claude Code's settings, and goes on to Codex.
  const own = realpathSync(mkdtempSync(join(tmpdir(), 'aretuza-code-codex-alone-')))
  const env = { PATH: process.env.PATH, HOME: join(own, 'person'), CODEX_HOME: join(own, 'codex') }
  for (const d of [env.HOME, env.CODEX_HOME]) mkdirSync(d, { recursive: true })
  const file = join(env.CODEX_HOME, 'config.toml')
  writeFileSync(file, 'web_search = "disabled"\n')
  const run = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env })
  const connect = run('connect')
  assert.equal(connect.status, 0, connect.stderr)
  assert.match(connect.stdout, /^Codex: set tool_output_token_limit to 1000 in /m)
  assert.equal(readFileSync(file, 'utf8'), `web_search = "disabled"\n${KEY} = 1000  # ${NOTE}\n`)
  const disconnect = run('disconnect')
  assert.equal(disconnect.status, 0, disconnect.stderr)
  assert.equal(readFileSync(file, 'utf8'), 'web_search = "disabled"\n')
})
