// Tests for Antigravity CLI (agy): what the status line command records, the calls read from it,
// their cost on Gemini 4 Neon, the account (a plan, or a Gemini API key), the gate before a push,
// the setup in agy, and the rule that no text of a session is kept or leaves the laptop (HER-370).
//
// The fixtures in fixtures/antigravity are status line JSON as Google documents it (the page
// "Status line customization" on antigravity.google, read on 30 Nov 2026), one run of the command
// per line. They are made from that page's example, not saved from a real session: no session of
// agy has run with an account for these tests. Their title and email carry a marker word that must
// never be written or sent. Every folder is a made-up one. Run: node --test
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'widal-code-agy-test-')))
process.env.HOME = join(dir, 'person')
process.env.WIDAL_HOME = join(dir, 'widal')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.WIDAL_COWORK_DIR = join(dir, 'cowork')
process.env.WIDAL_AGY_DIR = join(dir, 'gemini', 'antigravity-cli')
process.env.WIDAL_AGY_CONFIG_DIR = join(dir, 'gemini', 'config')
process.env.GIT_CONFIG_GLOBAL = join(dir, 'gitconfig')
process.env.GIT_CONFIG_NOSYSTEM = '1'
writeFileSync(join(dir, 'gitconfig'), '')
for (const name of ['GEMINI_API_KEY', 'ANTHROPIC_API_KEY', 'NO_COLOR', 'GIT_DIR', 'GIT_WORK_TREE']) delete process.env[name]
mkdirSync(process.env.HOME, { recursive: true })

const agy = await import('../src/antigravity.mjs')
const { load } = await import('../src/store.mjs')
const { cost } = await import('../src/prices.mjs')
const { kindOf } = await import('../src/plans.mjs')
const { readAccounts } = await import('../src/accounts.mjs')
const { makeFinding } = await import('../src/rules.mjs')
const { saveFindings } = await import('../src/findings.mjs')
const { buildPayload } = await import('../src/board.mjs')

const BIN = fileURLToPath(new URL('../cli/widal.mjs', import.meta.url))
const FIXTURES = fileURLToPath(new URL('./fixtures/antigravity/', import.meta.url))
const MARKER = 'PELICANSECRET'
const CONV = '12345678-abcd-ef01-2345-6789abcdef01'
const CONV_API = 'abcdef01-2345-4678-9abc-def012345678'

/** A git repository on a branch, for the folder of the made-up sessions. */
function repo(branch = 'me/abc-537-neon') {
  const root = realpathSync(mkdtempSync(join(dir, 'repo-')))
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { stdio: 'ignore' })
  git('init', '-q', '-b', branch)
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'first')
  return root
}

/** The lines of a fixture, with its made-up folder replaced by a real one. */
const fixture = (name, folder) => readFileSync(join(FIXTURES, name), 'utf8').trim().split('\n').map((l) => l.replaceAll('/home/user/my-project', folder))

/** Runs widal as agy runs it, with `input` on stdin. */
const run = (args, input, env = {}) => spawnSync(process.execPath, [BIN, ...args], { input, encoding: 'utf8', env: { ...process.env, ...env } })

/** Every file below a folder, as one text. */
function allText(folder) {
  let out = ''
  for (const f of readdirSync(folder, { recursive: true, encoding: 'utf8' })) {
    const p = join(folder, f)
    if (statSync(p).isFile()) out += readFileSync(p, 'utf8')
  }
  return out
}

const project = repo()
mkdirSync(process.env.WIDAL_AGY_DIR, { recursive: true })

test('a model is a plain slug, from the status line\'s display name or from a hook\'s slug', () => {
  assert.equal(agy.modelSlug('Gemini 4 Neon (High)'), 'gemini-4-neon-high')
  assert.equal(agy.modelSlug('Gemini 4 Neon (XHigh)'), 'gemini-4-neon-xhigh')
  assert.equal(agy.modelSlug('gemini-4-neon-low'), 'gemini-4-neon-low')
  assert.equal(agy.modelSlug('Gemini 4 Argon (Medium)'), 'gemini-4-argon-medium')
  assert.equal(agy.modelSlug('rm -rf / ; echo "x"'), undefined)
  assert.equal(agy.modelSlug(42), undefined)
  assert.deepEqual(['gemini-4-neon-low', 'gemini-4-neon-medium', 'gemini-4-neon-high', 'gemini-4-neon-xhigh', 'gemini-pro-orchestrator-neon'].map(agy.effortOf), ['low', 'medium', 'high', 'xhigh', undefined])
})

test('the status line command records only numbers and ids, once per change of the tokens, and prints nothing of its own', () => {
  for (const line of fixture('statusline-neon-high-pro.jsonl', project)) {
    const r = run(['antigravity-statusline'], line)
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', ''])
  }
  const file = join(process.env.WIDAL_HOME, 'antigravity', `${CONV}.jsonl`)
  const lines = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  // Five runs, four changes of the tokens (the second run at 12,000 and 800 tokens changed nothing).
  assert.deepEqual(lines.map((l) => [l.tin, l.tout]), [[0, 0], [12000, 800], [30500, 2100], [52000, 4000]])
  const allowed = new Set(['ts', 'conv', 'm', 'ef', 'tier', 'api', 'tin', 'tout', 'cin', 'cout', 'ccr', 'ccw', 'usd', 'cwd', 'br'])
  for (const l of lines) for (const k of Object.keys(l)) assert.ok(allowed.has(k), `the field ${k} is not on the list`)
  assert.deepEqual([lines[1].conv, lines[1].m, lines[1].ef, lines[1].tier, lines[1].api, lines[1].cwd, lines[1].br], [CONV, 'gemini-4-neon-high', 'high', 'pro', 0, project, 'me/abc-537-neon'])
  // No title, no email, no path of a transcript: the marker is in none of the files Widal.Code wrote.
  const text = allText(process.env.WIDAL_HOME)
  assert.ok(!text.includes(MARKER))
  assert.ok(!text.includes('transcript'))
  // Input that is not JSON, or JSON of another shape, prints nothing and records nothing.
  for (const input of ['not json', '{}', JSON.stringify({ conversation_id: '../../etc', context_window: { total_input_tokens: 1, total_output_tokens: 1 } })]) {
    const r = run(['antigravity-statusline'], input)
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', ''])
  }
  assert.deepEqual(readdirSync(join(process.env.WIDAL_HOME, 'antigravity')), [`${CONV}.jsonl`])
})

test('the calls of a Gemini 4 Neon session: tokens, cache reads when the latest answer explains them, the effort level, the cost at $3 and $15 ($0.15 for a cache read), and the plan', async () => {
  const { records } = await load({ since: 0, sources: ['antigravity'] })
  const calls = records.filter((r) => r.ses === CONV)
  assert.equal(calls.length, 3)
  assert.deepEqual(calls.map((r) => [r.s, r.m, r.ef, r.in, r.cr, r.w5, r.out, r.acct, r.br]), [
    ['antigravity', 'gemini-4-neon-high', 'high', 12000, 0, 0, 800, 'antigravity:pro', 'me/abc-537-neon'],
    // The totals grew by 18,500 in: the latest answer's 6,500 new and 12,000 read from the cache.
    ['antigravity', 'gemini-4-neon-high', 'high', 6500, 12000, 0, 1300, 'antigravity:pro', 'me/abc-537-neon'],
    // The totals grew by 21,500 in, more than the latest answer explains (agy answered twice
    // between two looks): all of it counts as new input, and none is lost.
    ['antigravity', 'gemini-4-neon-high', 'high', 21500, 0, 0, 1900, 'antigravity:pro', 'me/abc-537-neon'],
  ])
  const dollars = calls.map((r) => Math.round(cost(r).total * 1e6) / 1e6)
  // The cache read of the second call costs $0.15 per million tokens, Google's price for Neon's own cache.
  assert.deepEqual(dollars, [0.048, 0.0408, 0.093])
  for (const slug of ['gemini-4-neon-low', 'gemini-4-neon-medium', 'gemini-4-neon-xhigh']) assert.equal(cost({ m: slug, in: 1e6, w5: 0, w1: 0, cr: 0, out: 1e6 }).total, 18)
  // A model with no price shows its tokens and no cost.
  assert.equal(cost({ m: 'gemini-pro-orchestrator-neon', in: 1e6, w5: 0, w1: 0, cr: 0, out: 1e6 }).known, false)
  // A session on a plan counts as a subscription, as a Claude session on a plan does.
  assert.equal(kindOf('antigravity:pro', readAccounts()), 'subscription')
  assert.equal(kindOf('antigravity:unknown', readAccounts()), 'unknown')
})

test('a session on a Gemini API key pays by the token', async () => {
  writeFileSync(join(process.env.WIDAL_AGY_DIR, 'settings.json'), JSON.stringify({ modelProvider: 'gemini' }))
  try {
    for (const line of fixture('statusline-neon-low-api-key.jsonl', project)) assert.equal(run(['antigravity-statusline'], line, { GEMINI_API_KEY: 'test-key-not-real' }).status, 0)
  } finally {
    writeFileSync(join(process.env.WIDAL_AGY_DIR, 'settings.json'), '{}')
  }
  assert.ok(!allText(process.env.WIDAL_HOME).includes('test-key-not-real'))
  const { records } = await load({ since: 0, sources: ['antigravity'] })
  const [call] = records.filter((r) => r.ses === CONV_API)
  assert.deepEqual([call.m, call.ef, call.in, call.out, call.acct], ['gemini-4-neon-low', 'low', 4000, 300, 'antigravity:api'])
  assert.equal(Math.round(cost(call).total * 1e6) / 1e6, 0.0165)
  assert.equal(kindOf('antigravity:api', readAccounts()), 'usage')
})

test('the reports name Antigravity CLI, and the summary counts its calls', () => {
  const r = run(['summary', '--days', '3650'], '')
  assert.equal(r.status, 0, r.stderr)
  assert.match(r.stdout, /Antigravity CLI/)
  const doctor = run(['doctor'], '')
  assert.match(doctor.stdout, /2 of Antigravity CLI/)
})

test('HER-370: what a sync would send to the board holds no text of an agy session, and no agy call until the board takes them', async () => {
  const payload = await buildPayload({}, { days: 3650 })
  const sent = JSON.stringify(payload)
  assert.ok(!sent.includes(MARKER))
  assert.ok(!sent.includes(dir))
  // The board refuses a whole request with a call of an agent it does not know, so agy's calls wait.
  assert.equal(payload.calls.filter((c) => c.source === 'antigravity').length, 0)
  assert.equal(payload.accounts.filter((a) => a.key.startsWith('antigravity:')).length, 0)
})

test('the gate before a push in agy asks the person while a high risk is open in the repository, and lets every other call be', async () => {
  const call = (CommandLine, Cwd = project, name = 'run_command') => ({ conversationId: CONV, workspacePaths: [project], modelName: 'gemini-4-neon-high', toolCall: { name, args: { CommandLine, Cwd } }, stepIdx: 3 })
  assert.equal(await agy.agyGateHook(call('git push')), undefined)
  const f = makeFinding('code.secret', { key: `${project}:x`, scope: `repo:${project}`, where: { repo: project, file: 'x.py', line: 1 } })
  saveFindings([f], { scope: `repo:${project}`, kind: f.kind, now: Date.now() })
  assert.deepEqual(await agy.agyGateHook(call('git push origin main')), { decision: 'force_ask', reason: 'Widal.Code: 1 high risk is open in this repository: A secret key is in the code. See them with widal check.' })
  for (const command of ['gh pr create --fill', `cd ${project} && git push`]) assert.equal((await agy.agyGateHook(call(command)))?.decision, 'force_ask', command)
  for (const command of ['git status', 'echo git push']) assert.equal(await agy.agyGateHook(call(command)), undefined, command)
  assert.equal(await agy.agyGateHook(call('git push', project, 'view_file')), undefined)
  // Without a Cwd, the first folder of the workspace.
  assert.equal((await agy.agyGateHook({ workspacePaths: [project], toolCall: { name: 'run_command', args: { CommandLine: 'git push' } } }))?.decision, 'force_ask')
  // Through the command, as agy runs it: a decision always, "allow" when there is nothing to ask, also for input it cannot read.
  assert.equal(JSON.parse(run(['hook', 'antigravity-push-gate'], JSON.stringify(call('git push'))).stdout).decision, 'force_ask')
  assert.deepEqual(JSON.parse(run(['hook', 'antigravity-push-gate'], JSON.stringify(call('ls'))).stdout), { decision: 'allow' })
  assert.deepEqual(JSON.parse(run(['hook', 'antigravity-push-gate'], 'not json').stdout), { decision: 'allow' })
  // It never refuses.
  assert.doesNotMatch(readFileSync(fileURLToPath(new URL('../src/antigravity.mjs', import.meta.url)), 'utf8'), /decision: 'deny'/)
})

test('the setup in agy keeps the person\'s own status line command and hooks, runs that command, and disconnect puts them back', () => {
  const settings = join(process.env.WIDAL_AGY_DIR, 'settings.json')
  const hooks = join(process.env.WIDAL_AGY_CONFIG_DIR, 'hooks.json')
  const theirs = { type: 'command', command: 'echo their line', padding: 1 }
  writeFileSync(settings, JSON.stringify({ modelProvider: 'google', statusLine: theirs }))
  mkdirSync(process.env.WIDAL_AGY_CONFIG_DIR, { recursive: true })
  writeFileSync(hooks, JSON.stringify({ 'my-linter': { PostToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: './lint.sh' }] }] } }))
  const said = agy.connectAgy('/opt/widal/bin/widal')
  assert.equal(said.length, 2)
  const s = JSON.parse(readFileSync(settings, 'utf8'))
  assert.deepEqual(s, { modelProvider: 'google', statusLine: { type: 'command', command: '/opt/widal/bin/widal antigravity-statusline', stack_with_default: false } })
  const h = JSON.parse(readFileSync(hooks, 'utf8'))
  assert.deepEqual(Object.keys(h), ['my-linter', 'widal-push-gate'])
  assert.deepEqual(h['widal-push-gate'], { PreToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: '/opt/widal/bin/widal hook antigravity-push-gate', timeout: 5 }] }] })
  // A second connect changes nothing, and keeps the person's command.
  assert.deepEqual(agy.connectAgy('/opt/widal/bin/widal'), ['Antigravity CLI: its status line command was already set.'])
  // The status line records, then prints what the person's own command prints.
  const [line] = fixture('statusline-neon-high-pro.jsonl', project).slice(-1)
  assert.equal(run(['antigravity-statusline'], line).stdout, 'their line\n')
  // Disconnect: their status line and their hook as they were, ours gone.
  assert.equal(agy.disconnectAgy(), true)
  assert.deepEqual(JSON.parse(readFileSync(settings, 'utf8')), { modelProvider: 'google', statusLine: theirs })
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(hooks, 'utf8'))), ['my-linter'])
  assert.equal(agy.disconnectAgy(), false)
  // A settings file that is not plain JSON is left as it is.
  writeFileSync(settings, '{ "statusLine": // a comment\n }')
  assert.match(agy.connectAgy('/opt/widal/bin/widal')[0], /is not plain JSON/)
  assert.equal(readFileSync(settings, 'utf8'), '{ "statusLine": // a comment\n }')
  writeFileSync(settings, '{}')
  agy.disconnectAgy()
})

test('connect sets up nothing in agy when agy is not on this computer', () => {
  const env = { ...process.env, WIDAL_AGY_DIR: join(dir, 'no-agy-here') }
  assert.deepEqual(agy.connectAgy('/opt/widal/bin/widal', { env }), [])
  assert.equal(agy.agyThere(env), false)
})
