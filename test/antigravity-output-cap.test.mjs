// Tests for the cap on shell output in Antigravity CLI (agy), HER-555: the hook's answer for each
// kind of call, the round trip of awkward commands through the rewritten command, output under and
// over the limit, the file and the last characters, the exit code, signals, the setting, and the
// setup in agy's hooks.json next to the person's own hooks.
//
// The input of the hook is shaped as Google's page "Hooks" documents it (antigravity.google/docs,
// read on 30 Nov 2026): toolCall with name, id and args, where run_command has CommandLine, Cwd,
// WaitMsBeforeAsync, RunPersistent and RequestedTerminalID. No session of agy has run for these
// tests: the rewritten command is run with sh, as a shell of agy would run it. Run: node --test
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aretuza-code-agy-cap-test-')))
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
const { decodeCommand, encodeCommand, noteCap, parseRunArgs, shellFor } = await import('../src/run-capped.mjs')

const BIN = fileURLToPath(new URL('../cli/aretuza.mjs', import.meta.url))
const work = join(dir, 'work folder')
mkdirSync(work, { recursive: true })
const outputDir = join(process.env.ARETUZA_HOME, 'antigravity', 'output')

/** A run_command call as agy hands it to a PreToolUse hook. */
const call = (args, name = 'run_command') => ({ hookEventName: 'PreToolUse', conversationId: 'conv-1', stepIdx: 4, modelName: 'gemini-4-neon-medium', cwd: work, workspacePaths: [work], toolCall: { id: 'call-1', name, args } })
/** The hook's answer, with this checkout's command as the program. */
const hook = (args, opts = {}) => agy.agyOutputCapHook(call(args), { bin: BIN, cfg: {}, ...opts })
/** Runs aretuza as agy runs a hook, with `input` on stdin. */
const runHook = (input) => JSON.parse(spawnSync(process.execPath, [BIN, 'hook', 'antigravity-output-cap'], { input, encoding: 'utf8', env: process.env }).stdout)
/** Runs a command the way the cap makes agy run it: rewritten by the hook, then given to sh. */
function capped(command, { chars, input, env = {}, cwd = work } = {}) {
  const answer = hook({ CommandLine: command, Cwd: cwd, WaitMsBeforeAsync: 500 }, { cfg: chars ? { agyOutputCap: { chars } } : {} })
  assert.equal(answer?.decision, 'allow', command)
  const r = spawnSync('/bin/sh', ['-c', answer.overwrite.CommandLine], { cwd, input, encoding: 'utf8', env: { ...process.env, SHELL: '/bin/sh', ...env } })
  return { ...r, wrapped: answer.overwrite.CommandLine }
}
/** The same command without the cap. */
const plain = (command, { input, cwd = work } = {}) => spawnSync('/bin/sh', ['-c', command], { cwd, input, encoding: 'utf8', env: { ...process.env, SHELL: '/bin/sh' } })
const files = () => (existsSync(outputDir) ? readdirSync(outputDir).filter((f) => f.endsWith('.log')).sort() : [])

test('the hook rewrites a plain run_command into Aretuza.Code\'s runner, with the command as base64url and the size of the cap', () => {
  const command = 'npm test 2>&1 | tail -n 50'
  const answer = hook({ CommandLine: command, Cwd: work, WaitMsBeforeAsync: 500 })
  assert.deepEqual(Object.keys(answer), ['decision', 'overwrite'])
  assert.equal(answer.decision, 'allow')
  // Only CommandLine changes: agy merges the rest of the arguments as they were.
  assert.deepEqual(Object.keys(answer.overwrite), ['CommandLine'])
  const m = /^(\S+) (\S+) run-capped --chars 10000 -- ([A-Za-z0-9_-]+)$/.exec(answer.overwrite.CommandLine)
  assert.ok(m, answer.overwrite.CommandLine)
  assert.deepEqual([m[1], m[2]], [process.execPath, BIN])
  assert.equal(decodeCommand(m[3]), command)
  assert.equal(agy.unwrapCommand(answer.overwrite.CommandLine), command)
  // The size from Aretuza.Code's settings, and the default for a size it may not have.
  assert.match(hook({ CommandLine: 'ls' }, { cfg: { agyOutputCap: { chars: 20000 } } }).overwrite.CommandLine, / run-capped --chars 20000 -- /)
  for (const chars of [3999, 128001, '20000', 1.5]) assert.match(hook({ CommandLine: 'ls' }, { cfg: { agyOutputCap: { chars } } }).overwrite.CommandLine, / run-capped --chars 10000 -- /, String(chars))
  // A path with a space is put in single quotes. One with a quote or a backslash is not rewritten at all.
  const spaced = join(dir, 'my tools', 'aretuza')
  mkdirSync(join(dir, 'my tools'), { recursive: true })
  writeFileSync(spaced, '')
  assert.match(hook({ CommandLine: 'ls' }, { bin: spaced }).overwrite.CommandLine, new RegExp(` '${spaced}' run-capped `))
  assert.equal(hook({ CommandLine: 'ls' }, { bin: "/opt/it's/widal" }), undefined)
  // A program that is not there: the call stays as it is, so a command never breaks on a missing runner.
  assert.equal(hook({ CommandLine: 'ls' }, { bin: join(dir, 'gone', 'aretuza') }), undefined)
})

test('the hook leaves a call alone: persistent, sent to a terminal, empty, wrapped already, another tool, turned off, Windows, too long, or input it cannot read', () => {
  const none = [
    ['RunPersistent', { CommandLine: 'npm run dev', RunPersistent: true }],
    ['RunPersistent as a word', { CommandLine: 'npm run dev', RunPersistent: 'true' }],
    ['RequestedTerminalID', { CommandLine: 'ls', RequestedTerminalID: 'term-2' }],
    ['RequestedTerminalID 0', { CommandLine: 'ls', RequestedTerminalID: 0 }],
    ['empty', { CommandLine: '' }],
    ['blank', { CommandLine: '  \n ' }],
    ['no command', { Cwd: work }],
    ['not text', { CommandLine: ['ls'] }],
    ['wrapped already', { CommandLine: hook({ CommandLine: 'ls' }).overwrite.CommandLine }],
    ['too long', { CommandLine: `echo ${'x'.repeat(80000)}` }],
  ]
  for (const [what, args] of none) assert.equal(hook(args), undefined, what)
  // Not persistent and no terminal: rewritten.
  assert.ok(hook({ CommandLine: 'ls', RunPersistent: false, RequestedTerminalID: '' }).overwrite)
  assert.ok(hook({ CommandLine: 'ls', RunPersistent: null, RequestedTerminalID: null }).overwrite)
  assert.equal(agy.agyOutputCapHook(call({ CommandLine: 'ls' }, 'view_file'), { bin: BIN, cfg: {} }), undefined)
  assert.equal(hook({ CommandLine: 'ls' }, { cfg: { agyOutputCap: { on: false } } }), undefined)
  assert.equal(hook({ CommandLine: 'ls' }, { platform: 'win32' }), undefined)
  for (const input of [undefined, null, 'text', 7, {}, { toolCall: null }, { toolCall: { name: 'run_command' } }, { toolCall: { name: 'run_command', args: 'ls' } }]) {
    assert.equal(agy.agyOutputCapHook(input, { bin: BIN, cfg: {} }), undefined, JSON.stringify(input))
  }
  // A command that only ends like a wrapped one is still rewritten: only the whole shape counts.
  assert.ok(hook({ CommandLine: 'git push; echo x y run-capped --chars 1 -- bHM' }).overwrite)
  // Through the command, as agy runs it: a decision always, "allow" with no change when the call stays, also for input it cannot read.
  assert.equal(runHook(JSON.stringify(call({ CommandLine: 'ls' }))).overwrite.CommandLine.split(' ').slice(1, 3).join(' '), `${BIN} run-capped`)
  assert.deepEqual(runHook(JSON.stringify(call({ CommandLine: 'npm run dev', RunPersistent: true }))), { decision: 'allow' })
  assert.deepEqual(runHook('not json'), { decision: 'allow' })
  assert.deepEqual(runHook(''), { decision: 'allow' })
  // It never refuses, and never approves on its own: "allow" leaves the call to agy's own rules.
  const source = readFileSync(fileURLToPath(new URL('../src/antigravity.mjs', import.meta.url)), 'utf8')
  assert.doesNotMatch(source, /decision: 'deny'|auto_approve/)
})

test('awkward commands come through the rewritten command as they were written: quotes, $, newlines, pipes, &&, a heredoc, backslashes, other scripts', () => {
  const commands = [
    'echo "double \\"quoted\\"" \'single \'"\'"\'quoted\'"\'"\'\'',
    'X=5; echo "$X" \'$X\' \\$HOME `echo back` $(echo sub)',
    'for i in 1 2 3\ndo\n  echo "line $i"\ndone',
    "printf 'b\\na\\nc\\n' | sort | head -n 2 && echo ok || echo no",
    'false && echo never; true || echo never; echo end',
    "cat <<'EOF'\n$NOT_EXPANDED \"q\" 'q' `x`\nEOF",
    "printf '%s\\n' 'a\\\\b' \"c\\\\d\" 'tab\there'",
    'echo "héllo ✓ 日本 😀"',
    'echo "*" \'?\' "[x]" "~" \'#not a comment\' # a comment',
    'cd .. && basename "$(pwd)"; pwd',
    'echo out; echo err >&2',
  ]
  for (const command of commands) {
    const a = capped(command)
    const b = plain(command)
    assert.deepEqual([a.stdout, a.stderr, a.status], [b.stdout, b.stderr, b.status], command)
    assert.match(a.wrapped, /^\S+ \S+ run-capped --chars 10000 -- [A-Za-z0-9_-]+$/)
    assert.equal(parseRunArgs(a.wrapped.split(' ').slice(3)).command, command)
  }
  // The runner's own words: a word that is not base64url, or not one the hook made, is refused.
  assert.equal(decodeCommand('bad word'), undefined)
  assert.equal(decodeCommand('ab='), undefined)
  assert.equal(decodeCommand(encodeCommand('ls -la')), 'ls -la')
  const r = spawnSync(process.execPath, [BIN, 'run-capped', '--chars', '10000', '--', 'not!base64'], { encoding: 'utf8' })
  assert.equal(r.status, 2)
  assert.match(r.stderr, /^aretuza run-capped: use /)
})

test('the runner keeps the folder, the input, the exit code and the person\'s shell', () => {
  assert.equal(capped('pwd').stdout, `${work}\n`)
  assert.equal(capped('cat; echo "[done]"', { input: 'from stdin\n' }).stdout, 'from stdin\n[done]\n')
  for (const code of [0, 1, 3, 42, 127]) assert.equal(capped(`echo x; exit ${code}`).status, code)
  assert.equal(capped('no-such-program-here').status, 127)
  // $SHELL runs the command when it is a program.
  assert.equal(capped('echo "$0"', { env: { SHELL: '/bin/bash' } }).stdout, '/bin/bash\n')
  // Without one, bash from the PATH runs it, as agy runs its commands where $SHELL is not set (a task's
  // container, where Docker sets no $SHELL), so that what only bash has works with the cap as without it.
  // /bin/sh only when the PATH has no bash.
  const withBash = mkdtempSync(join(dir, 'bash-'))
  symlinkSync('/bin/bash', join(withBash, 'bash'))
  const noBash = mkdtempSync(join(dir, 'no-bash-'))
  mkdirSync(join(noBash, 'bash'))
  for (const SHELL of [join(dir, 'no-such-shell'), '', 'bash', withBash]) {
    assert.equal(capped('echo "$0"', { env: { SHELL, PATH: `${noBash}:${withBash}:/usr/bin:/bin` } }).stdout, `${join(withBash, 'bash')}\n`, SHELL)
    assert.equal(capped('echo "$0"', { env: { SHELL, PATH: noBash } }).stdout, '/bin/sh\n', SHELL)
  }
  const bashOnly = 'source /dev/null && [[ 1 == 1 ]] && set -o pipefail && echo {1..3} | cat && echo -e "a\\tb"'
  const asBash = spawnSync('/bin/bash', ['-c', bashOnly], { encoding: 'utf8' }).stdout
  assert.equal(asBash, '1 2 3\na\tb\n')
  assert.equal(capped(bashOnly, { env: { SHELL: '', PATH: `${withBash}:/usr/bin:/bin` } }).stdout, asBash, 'the same as bash without the cap')
  assert.equal(shellFor({ PATH: `relative:${withBash}` }), join(withBash, 'bash'), 'a folder of the PATH that is not absolute is passed over')
  assert.equal(shellFor({ SHELL: 'relative/zsh', PATH: noBash }), '/bin/sh')
  assert.equal(shellFor({}), '/bin/sh')
})

test('an output under the limit comes through whole, with nothing added and no file', () => {
  const before = files()
  const command = "printf 'a%.0s' $(seq 1 3000); echo; printf 'e%.0s' $(seq 1 900) >&2; exit 4"
  const a = capped(command, { chars: 4000 })
  assert.equal(a.stdout, `${'a'.repeat(3000)}\n`)
  assert.equal(a.stderr, 'e'.repeat(900))
  assert.equal(a.status, 4)
  // Exactly at the limit is not over it.
  assert.equal(capped("printf 'z%.0s' $(seq 1 4000)", { chars: 4000 }).stdout, 'z'.repeat(4000))
  assert.deepEqual(files(), before)
})

test('an output over the limit: the first characters as they come, one line with the file, the last 2,000 characters, the whole output in a file with mode 600, and the exit code', () => {
  const full = plain('seq 1 5000').stdout
  assert.equal(full.length, 23893)
  const a = capped('seq 1 5000; exit 3', { chars: 4000 })
  assert.equal(a.status, 3)
  assert.equal(a.stderr, '')
  assert.equal(a.stdout.slice(0, 4000), full.slice(0, 4000))
  const rest = a.stdout.slice(4000)
  const m = /^(\n?)Aretuza\.Code cut this output at 4,000 of 23,893 characters\. The whole output is in (\S+\.log) \(read parts of it with grep, head or tail\)\. The last 2,000 characters follow\.\n/.exec(rest)
  assert.ok(m, rest.slice(0, 300))
  // The line starts on a line of its own: the first 4,000 characters end in the middle of a number.
  assert.equal(m[1], full[3999] === '\n' ? '' : '\n')
  assert.equal(rest.slice(m[0].length), full.slice(-2000))
  const file = m[2]
  assert.ok(file.startsWith(`${outputDir}/`), file)
  assert.equal(readFileSync(file, 'utf8'), full)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  // Two runs never share a file.
  const b = capped('seq 1 5000', { chars: 4000 })
  const file2 = /The whole output is in (\S+\.log)/.exec(b.stdout)[1]
  assert.notEqual(file2, file)
  assert.equal(readFileSync(file2, 'utf8'), full)
})

test('stdout and stderr count together; the file holds both in the order they came; just over the limit shows only the characters not shown yet', () => {
  const a = capped("printf 'o%.0s' $(seq 1 3000); printf 'e%.0s' $(seq 1 3000) >&2; echo; echo end", { chars: 4000 })
  // 3,000 on stdout and the first 1,000 on stderr, then nothing more live.
  assert.equal(a.stdout.slice(0, 3000), 'o'.repeat(3000))
  assert.equal(a.stderr, 'e'.repeat(1000))
  assert.match(a.stdout, /cut this output at 4,000 of 6,005 characters/)
  assert.ok(a.stdout.endsWith(`${'e'.repeat(1995)}\nend\n`))
  const file = /The whole output is in (\S+\.log)/.exec(a.stdout)[1]
  assert.equal(readFileSync(file, 'utf8'), `${'o'.repeat(3000)}${'e'.repeat(3000)}\nend\n`)
  // Ten characters over: only those ten follow the line, nothing twice.
  const b = capped("printf 'y%.0s' $(seq 1 4010)", { chars: 4000 })
  assert.equal(b.stdout, `${'y'.repeat(4000)}\nAretuza.Code cut this output at 4,000 of 4,010 characters. The whole output is in ${/The whole output is in (\S+\.log)/.exec(b.stdout)[1]} (read parts of it with grep, head or tail). The last 10 characters follow.\n${'y'.repeat(10)}`)
  // A character made of two halves is never split at the limit.
  const c = capped(`printf 'x%.0s' $(seq 1 3999); printf '😀😀'`, { chars: 4000 })
  assert.equal(c.stdout.slice(0, 3999), 'x'.repeat(3999))
  assert.match(c.stdout, /cut this output at 3,999 of 4,003 characters/)
  assert.ok(c.stdout.endsWith('😀😀'))
})

test('files of whole outputs older than 7 days go when a new one is written; other files stay', () => {
  mkdirSync(outputDir, { recursive: true })
  const old = join(outputDir, '20261101-101010-123-0a1b2c3d.log')
  const young = join(outputDir, '20261128-101010-124-0a1b2c3e.log')
  const theirs = join(outputDir, 'notes.txt')
  for (const f of [old, young, theirs]) writeFileSync(f, 'x')
  const days = (n) => (Date.now() - n * 86400e3) / 1000
  utimesSync(old, days(8), days(8))
  utimesSync(young, days(2), days(2))
  utimesSync(theirs, days(30), days(30))
  // An output under the limit writes no file, and deletes none.
  capped('seq 1 500', { chars: 4000 })
  assert.equal(existsSync(old), true)
  capped('seq 1 5000', { chars: 4000 })
  assert.deepEqual([existsSync(old), existsSync(young), existsSync(theirs)], [false, true, true])
})

/** Starts a capped command in the background, and resolves once it printed "ready". */
function startCapped(command) {
  const answer = hook({ CommandLine: command })
  const child = spawn(process.execPath, [BIN, ...answer.overwrite.CommandLine.split(' ').slice(2)], { cwd: work, env: { ...process.env, SHELL: '/bin/sh' } })
  let out = ''
  const ended = new Promise((resolve) => child.on('close', (code, signal) => resolve({ code, signal, out })))
  const ready = new Promise((resolve) => child.stdout.on('data', (b) => {
    out += b
    if (out.includes('ready')) resolve()
  }))
  return { child, ready, ended }
}

test('a signal to the runner goes on to the command, and the runner ends as the command ended', async () => {
  // The command catches SIGTERM itself: it hears it only because the runner passes it on.
  const caught = startCapped("trap 'echo got TERM; exit 5' TERM; echo ready; while :; do sleep 0.1; done")
  await caught.ready
  caught.child.kill('SIGTERM')
  const a = await caught.ended
  assert.deepEqual([a.code, a.signal, a.out], [5, null, 'ready\ngot TERM\n'])
  // A command that a signal ends: the runner ends by the same signal (Ctrl+C, a kill at a timeout).
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const killed = startCapped('echo ready; exec sleep 30')
    await killed.ready
    killed.child.kill(signal)
    const r = await killed.ended
    assert.deepEqual([r.code, r.signal], [null, signal])
  }
})

test('a program that the command leaves running cannot hold the runner', () => {
  const start = Date.now()
  const a = capped('(sleep 4 &); echo hi')
  assert.deepEqual([a.stdout, a.status], ['hi\n', 0])
  assert.ok(Date.now() - start < 3500, `took ${Date.now() - start} ms`)
})

test('"aretuza output-cap" and "aretuza settings" turn the cap off and on and set its size in Aretuza.Code\'s settings, and the hook follows at once', () => {
  const aretuza = (...args) => spawnSync(process.execPath, [BIN, ...args], { encoding: 'utf8', env: process.env })
  const config = () => JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'config.json'), 'utf8'))
  assert.match(aretuza('output-cap').stdout, /^The cap on shell output in Antigravity CLI: on, at 10,000 characters\./)
  let r = aretuza('output-cap', 'off')
  assert.equal(r.status, 0)
  assert.deepEqual(config().agyOutputCap, { on: false, chars: 10000 })
  assert.deepEqual(runHook(JSON.stringify(call({ CommandLine: 'ls' }))), { decision: 'allow' })
  r = aretuza('output-cap', 'on', '--chars', '20000')
  assert.match(r.stdout, /on, at 20,000 characters/)
  assert.deepEqual(config().agyOutputCap, { on: true, chars: 20000 })
  assert.match(runHook(JSON.stringify(call({ CommandLine: 'ls' }))).overwrite.CommandLine, / run-capped --chars 20000 -- /)
  // A size out of range, or no on or off, changes nothing.
  for (const args of [['on', '--chars', '3000'], ['on', '--chars', '200000'], ['on', '--chars', 'ten'], ['on', '--chars'], ['--chars', '5000'], ['maybe']]) {
    r = aretuza('output-cap', ...args)
    assert.equal(r.status, 1, args.join(' '))
    assert.match(r.stderr, /^aretuza: /)
  }
  assert.deepEqual(config().agyOutputCap, { on: true, chars: 20000 })
  // "aretuza settings" turns it off and on, keeps the size, and undo puts it back.
  r = aretuza('settings', 'set', 'antigravity.output-cap', 'off')
  assert.equal(r.status, 0, r.stderr)
  assert.deepEqual(config().agyOutputCap, { on: false, chars: 20000 })
  const listed = JSON.parse(aretuza('settings', '--json').stdout).settings.find((s) => s.key === 'antigravity.output-cap')
  assert.deepEqual([listed.group, listed.value, listed.default], ['Antigravity CLI', 'off', 'on'])
  aretuza('settings', 'undo')
  assert.deepEqual(config().agyOutputCap, { on: true, chars: 20000 })
  aretuza('output-cap', 'on', '--chars', '10000')
})

test('connect adds the cap as its own entry next to the gate and the person\'s hooks, a second connect changes nothing, and disconnect takes out only Aretuza.Code\'s entries', () => {
  const hooks = join(process.env.ARETUZA_AGY_CONFIG_DIR, 'hooks.json')
  mkdirSync(process.env.ARETUZA_AGY_CONFIG_DIR, { recursive: true })
  const theirs = {
    'my-linter': { PostToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: './lint.sh' }] }] },
    'my-guard': { PreToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: './guard.sh', timeout: 10 }] }] },
  }
  writeFileSync(hooks, JSON.stringify(theirs))
  const said = agy.connectAgy('/opt/widal/bin/widal')
  assert.ok(said.includes('Antigravity CLI: added the gate before a push, the cap on shell output and the cap on file reads to its hooks.'), said.join('\n'))
  const h = JSON.parse(readFileSync(hooks, 'utf8'))
  assert.deepEqual(Object.keys(h), ['my-linter', 'my-guard', 'widal-push-gate', 'widal-output-cap', 'widal-read-cap'])
  assert.deepEqual(h['widal-output-cap'], { PreToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: '/opt/widal/bin/widal hook antigravity-output-cap', timeout: 5 }] }] })
  assert.deepEqual(h['widal-read-cap'], { PreToolUse: [{ matcher: 'read_file|view_file', hooks: [{ type: 'command', command: '/opt/widal/bin/widal hook antigravity-read-cap', timeout: 5 }] }] })
  assert.deepEqual({ 'my-linter': h['my-linter'], 'my-guard': h['my-guard'] }, theirs)
  assert.deepEqual(agy.connectAgy('/opt/widal/bin/widal'), ['Antigravity CLI: its status line command was already set.'])
  // An install from before the caps, with the gate only: connect adds the caps.
  const cap = h['widal-output-cap']
  delete h['widal-output-cap']
  delete h['widal-read-cap']
  writeFileSync(hooks, JSON.stringify(h))
  assert.ok(agy.connectAgy('/opt/widal/bin/widal').includes('Antigravity CLI: added the cap on shell output and the cap on file reads to its hooks.'))
  assert.equal(agy.disconnectAgy(), true)
  assert.deepEqual(JSON.parse(readFileSync(hooks, 'utf8')), theirs)
  // The cap alone (the gate taken out by hand) still counts for disconnect.
  writeFileSync(hooks, JSON.stringify({ ...theirs, 'widal-output-cap': cap }))
  assert.equal(agy.disconnectAgy(), true)
  assert.deepEqual(JSON.parse(readFileSync(hooks, 'utf8')), theirs)
  // A hooks.json that is not plain JSON is left as it is, and connect says what is missing.
  writeFileSync(hooks, '{ // a comment\n }')
  assert.ok(agy.connectAgy('/opt/widal/bin/widal').some((l) => /not plain JSON, so the gate before a push, the cap on shell output and the cap on file reads were not added/.test(l)))
  assert.equal(readFileSync(hooks, 'utf8'), '{ // a comment\n }')
})

test('caps.log notes each command the hook rewrote, each command the runner ran and each output it cut, and nothing of the command', () => {
  const log = join(process.env.ARETUZA_HOME, 'antigravity', 'caps.log')
  const events = () => (existsSync(log) ? readFileSync(log, 'utf8').trim().split('\n').filter(Boolean) : [])
  const was = events().length
  // Through the hook, as agy runs it: a rewritten command is noted with its conversation, one left alone is not.
  assert.equal(runHook(JSON.stringify(call({ CommandLine: 'echo secret-word' }))).decision, 'allow')
  assert.deepEqual(runHook(JSON.stringify(call({ CommandLine: 'ls', RunPersistent: true }))), { decision: 'allow' })
  // The runner: a short output is noted as run, a long one as run and cut.
  assert.equal(capped('echo short').status, 0)
  assert.equal(capped(`${process.execPath} -e "process.stdout.write('y'.repeat(30000))"`).status, 0)
  const lines = events().slice(was)
  assert.deepEqual(lines.map((l) => l.split(' ').slice(1).join(' ')), ['conv-1 output-cap', '- run', '- run', '- cut'])
  for (const line of lines) assert.match(line, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z /)
  assert.doesNotMatch(lines.join('\n'), /secret-word|short|repeat/)
  // An event it does not know is not written, and a note never fails.
  noteCap('other')
  assert.equal(events().length, was + 4)
})
