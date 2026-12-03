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
import { chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'aretuza-code-agy-test-')))
process.env.HOME = join(dir, 'person')
process.env.ARETUZA_HOME = join(dir, 'aretuza')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.ARETUZA_COWORK_DIR = join(dir, 'cowork')
process.env.ARETUZA_AGY_DIR = join(dir, 'gemini', 'antigravity-cli')
process.env.ARETUZA_AGY_CONFIG_DIR = join(dir, 'gemini', 'config')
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

const BIN = fileURLToPath(new URL('../cli/aretuza.mjs', import.meta.url))
const FIXTURES = fileURLToPath(new URL('./fixtures/antigravity/', import.meta.url))
const MARKER = 'PELICANSECRET'
const CONV = '12345678-abcd-ef01-2345-6789abcdef01'
const CONV_API = 'abcdef01-2345-4678-9abc-def012345678'

/** A git repository on a branch, for the folder of the made-up sessions. */
function repo(branch = 'me/abc-537-neon') {
  mkdirSync(join(process.env.HOME, 'work'), { recursive: true })
  const root = realpathSync(mkdtempSync(join(process.env.HOME, 'work', 'repo-')))
  const git = (...args) => execFileSync('git', ['-C', root, ...args], { stdio: 'ignore' })
  git('init', '-q', '-b', branch)
  git('-c', 'user.email=t@example.com', '-c', 'user.name=t', '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', 'first')
  git('remote', 'add', 'origin', 'git@github.com:Acme/widget.git')
  return root
}

/** The lines of a fixture, with its made-up folder replaced by a real one. */
const fixture = (name, folder) => readFileSync(join(FIXTURES, name), 'utf8').trim().split('\n').map((l) => l.replaceAll('/home/user/my-project', folder))

/** Runs aretuza as agy runs it, with `input` on stdin. */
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
mkdirSync(process.env.ARETUZA_AGY_DIR, { recursive: true })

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
  const file = join(process.env.ARETUZA_HOME, 'antigravity', `${CONV}.jsonl`)
  const lines = readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  // Five runs, four changes of the tokens (the second run at 12,000 and 800 tokens changed nothing).
  assert.deepEqual(lines.map((l) => [l.tin, l.tout]), [[0, 0], [12000, 800], [30500, 2100], [52000, 4000]])
  const allowed = new Set(['ts', 'conv', 'm', 'ef', 'tier', 'api', 'tin', 'tout', 'cin', 'cout', 'ccr', 'ccw', 'usd', 'cwd', 'br'])
  for (const l of lines) for (const k of Object.keys(l)) assert.ok(allowed.has(k), `the field ${k} is not on the list`)
  assert.deepEqual([lines[1].conv, lines[1].m, lines[1].ef, lines[1].tier, lines[1].api, lines[1].cwd, lines[1].br], [CONV, 'gemini-4-neon-high', 'high', 'pro', 0, project, 'me/abc-537-neon'])
  // No title, no email, no path of a transcript: the marker is in none of the files Aretuza.Code wrote.
  const text = allText(process.env.ARETUZA_HOME)
  assert.ok(!text.includes(MARKER))
  assert.ok(!text.includes('transcript'))
  // Input that is not JSON, or JSON of another shape, prints nothing and records nothing.
  for (const input of ['not json', '{}', JSON.stringify({ conversation_id: '../../etc', context_window: { total_input_tokens: 1, total_output_tokens: 1 } })]) {
    const r = run(['antigravity-statusline'], input)
    assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', ''])
  }
  assert.deepEqual(readdirSync(join(process.env.ARETUZA_HOME, 'antigravity')), [`${CONV}.jsonl`])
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
    // between two looks). The second look settled that the totals count cache reads, so the growth
    // is split by the latest answer's share: 1,000 new and 8,000 read of its 9,000. Estimated.
    ['antigravity', 'gemini-4-neon-high', 'high', 2389, 19111, 0, 1900, 'antigravity:pro', 'me/abc-537-neon'],
  ])
  assert.deepEqual(calls.map((r) => r.est ?? 0), [0, 0, 1])
  const dollars = calls.map((r) => Math.round(cost(r).total * 1e6) / 1e6)
  // The cache read of the second call costs $0.15 per million tokens, Google's price for Neon's own cache.
  assert.deepEqual(dollars, [0.048, 0.0408, 0.038534])
  for (const slug of ['gemini-4-neon-low', 'gemini-4-neon-medium', 'gemini-4-neon-xhigh']) assert.equal(cost({ m: slug, in: 1e6, w5: 0, w1: 0, cr: 0, out: 1e6 }).total, 18)
  // Gemini 4 Carbon at its price from 1 Dec 2026, and Gemini 4 Hydrogen, each with a cache read.
  assert.equal(cost({ m: 'gemini-4-carbon-medium', in: 1e6, w5: 0, w1: 0, cr: 1e6, out: 1e6 }).total, 24.2)
  assert.equal(cost({ m: 'gemini-4-hydrogen-xhigh', in: 1e6, w5: 0, w1: 0, cr: 1e6, out: 1e6 }).total, 9.075)
  // A model with no price shows its tokens and no cost.
  assert.equal(cost({ m: 'gemini-pro-orchestrator-neon', in: 1e6, w5: 0, w1: 0, cr: 0, out: 1e6 }).known, false)
  // A session on a plan counts as a subscription, as a Claude session on a plan does.
  assert.equal(kindOf('antigravity:pro', readAccounts()), 'subscription')
  assert.equal(kindOf('antigravity:unknown', readAccounts()), 'unknown')
})

test('a session on a Gemini API key pays by the token', async () => {
  writeFileSync(join(process.env.ARETUZA_AGY_DIR, 'settings.json'), JSON.stringify({ modelProvider: 'gemini' }))
  try {
    for (const line of fixture('statusline-neon-low-api-key.jsonl', project)) assert.equal(run(['antigravity-statusline'], line, { GEMINI_API_KEY: 'test-key-not-real' }).status, 0)
  } finally {
    writeFileSync(join(process.env.ARETUZA_AGY_DIR, 'settings.json'), '{}')
  }
  assert.ok(!allText(process.env.ARETUZA_HOME).includes('test-key-not-real'))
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

test('HER-370: a sync sends agy calls with only allowlisted numbers and ids, the folder with ~, the branch and its ticket, and no text of a session', async () => {
  const payload = await buildPayload({}, { days: 3650 })
  const sent = JSON.stringify(payload)
  assert.ok(!sent.includes(MARKER))
  assert.ok(!sent.includes(process.env.HOME) && !sent.includes(dir))
  const calls = payload.calls.filter((c) => c.source === 'antigravity')
  assert.equal(calls.length, 4)
  const KEYS = ['id', 'ts', 'session', 'source', 'model', 'effort', 'in', 'w5', 'w1', 'cr', 'out', 'th', 'web', 'cost', 'folder', 'repo', 'branch', 'ticket', 'account', 'subagent', 'parent', 'tools', 'added', 'err', 'intr']
  const ID = /^[A-Za-z0-9][A-Za-z0-9:._-]{0,199}$/
  const folder = `~${project.slice(realpathSync(process.env.HOME).length)}`
  for (const c of calls) {
    assert.deepEqual(Object.keys(c), KEYS)
    for (const k of ['ts', 'in', 'w5', 'w1', 'cr', 'out', 'th', 'web', 'err', 'intr']) assert.ok(Number.isInteger(c[k]) && c[k] >= 0, k)
    assert.ok(typeof c.cost === 'number' && c.cost >= 0)
    assert.match(c.id, ID)
    assert.match(c.session, ID)
    assert.match(c.model, /^gemini-4-neon-(low|high)$/)
    assert.match(c.effort, /^(low|high)$/)
    assert.match(c.account, /^antigravity:(pro|api)$/)
    // The folder (cwd) with ~ for the home folder, the repository from its git remote, the branch
    // checked out there and the ticket in its name. Nothing else of the path or the session.
    assert.deepEqual([c.folder, c.repo, c.branch, c.ticket], [folder, 'Acme/widget', 'me/abc-537-neon', 'ABC-537'])
    assert.deepEqual([c.subagent, c.parent, c.tools, c.added], [false, null, [], []])
  }
  const sessions = payload.sessions.filter((x) => x.source === 'antigravity')
  assert.deepEqual(sessions.map((x) => x.id).sort(), [CONV_API, CONV].sort())
  for (const x of sessions) assert.deepEqual([x.folder, x.repo, x.branch, x.ticket], [folder, 'Acme/widget', 'me/abc-537-neon', 'ABC-537'])
  assert.deepEqual(payload.accounts.filter((a) => a.key.startsWith('antigravity:')).map((a) => [a.key, a.billing, a.tier]), [['antigravity:api', 'usage', null], ['antigravity:pro', 'subscription', 'pro']])
})

test('the reports show which numbers of agy are estimates', () => {
  const summary = run(['summary', '--days', '3650'], '').stdout
  assert.match(summary, /The numbers of Antigravity CLI are estimates\. For 1 of its 4 calls the split into new input and cache reads is estimated too/)
  const calls = run(['calls', CONV], '').stdout
  assert.equal((calls.match(/~\$/g) ?? []).length, 1)
  const session = run(['session', CONV], '').stdout
  assert.match(session, /The numbers of Antigravity CLI are estimates/)
  const data = JSON.parse(run(['summary', '--json'], '').stdout)
  assert.ok(JSON.stringify(data).includes('"estimated":true'))
})

test('the gate before a push in agy asks the person while a high risk is open in the repository, and lets every other call be', async () => {
  const call = (CommandLine, Cwd = project, name = 'run_command') => ({ conversationId: CONV, workspacePaths: [project], modelName: 'gemini-4-neon-high', toolCall: { name, args: { CommandLine, Cwd } }, stepIdx: 3 })
  assert.equal(await agy.agyGateHook(call('git push')), undefined)
  const f = makeFinding('code.secret', { key: `${project}:x`, scope: `repo:${project}`, where: { repo: project, file: 'x.py', line: 1 } })
  saveFindings([f], { scope: `repo:${project}`, kind: f.kind, now: Date.now() })
  assert.deepEqual(await agy.agyGateHook(call('git push origin main')), { decision: 'force_ask', reason: 'Aretuza.Code: 1 high risk is open in this repository: A secret key is in the code. See them with aretuza check.' })
  for (const command of ['gh pr create --fill', `cd ${project} && git push`]) assert.equal((await agy.agyGateHook(call(command)))?.decision, 'force_ask', command)
  for (const command of ['git status', 'echo git push']) assert.equal(await agy.agyGateHook(call(command)), undefined, command)
  assert.equal(await agy.agyGateHook(call('git push', project, 'view_file')), undefined)
  // The cap on shell output rewrites the command (HER-555). agy does not say which form the gate
  // sees, so it asks for the rewritten form too, and a command that only ends like one does not hide a push.
  const bin = fileURLToPath(new URL('../cli/aretuza.mjs', import.meta.url))
  const wrapped = agy.agyOutputCapHook(call('git push origin main'), { bin, cfg: {} }).overwrite.CommandLine
  assert.equal((await agy.agyGateHook(call(wrapped)))?.decision, 'force_ask')
  assert.equal(await agy.agyGateHook(call(agy.agyOutputCapHook(call('git status'), { bin, cfg: {} }).overwrite.CommandLine)), undefined)
  assert.equal((await agy.agyGateHook(call('git push; echo a b run-capped --chars 1 -- bHM')))?.decision, 'force_ask')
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
  const settings = join(process.env.ARETUZA_AGY_DIR, 'settings.json')
  const hooks = join(process.env.ARETUZA_AGY_CONFIG_DIR, 'hooks.json')
  const theirs = { type: 'command', command: 'echo their line', padding: 1 }
  writeFileSync(settings, JSON.stringify({ modelProvider: 'google', statusLine: theirs }))
  mkdirSync(process.env.ARETUZA_AGY_CONFIG_DIR, { recursive: true })
  writeFileSync(hooks, JSON.stringify({ 'my-linter': { PostToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: './lint.sh' }] }] } }))
  const said = agy.connectAgy('/opt/widal/bin/widal')
  assert.equal(said.length, 2)
  assert.equal(said[1], 'Antigravity CLI: added the gate before a push, the cap on shell output and the cap on file reads to its hooks.')
  const s = JSON.parse(readFileSync(settings, 'utf8'))
  assert.deepEqual(s, { modelProvider: 'google', statusLine: { type: 'command', command: '/opt/widal/bin/widal antigravity-statusline', stack_with_default: false, padding: 1 } })
  const h = JSON.parse(readFileSync(hooks, 'utf8'))
  assert.deepEqual(Object.keys(h), ['my-linter', 'widal-push-gate', 'widal-output-cap', 'widal-read-cap'])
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
  const env = { ...process.env, ARETUZA_AGY_DIR: join(dir, 'no-agy-here') }
  assert.deepEqual(agy.connectAgy('/opt/widal/bin/widal', { env }), [])
  assert.equal(agy.agyThere(env), false)
})

// The review of 30 Nov 2026 (pull request 50): one test for each finding.

/** The calls the parser makes of looks, as [new input, cache read, output, estimated]. */
async function parsed(looks) {
  const { AntigravityParser } = await import('../src/parse-antigravity.mjs')
  const p = new AntigravityParser('/x/conv.jsonl')
  for (const l of looks) p.feed(JSON.stringify({ conv: 'conv', ...l }))
  return p.result().records
}
const shape = (records) => records.map((r) => [r.in, r.cr, r.out, r.est ?? 0])

test('review 1: growth that the latest answer does not explain is split by its cache share, and marked estimated', async () => {
  // Two answers of 1,000 new and 50,000 cached between two looks. Nothing settles how the totals
  // count, so the growth is split by the answer's share: it never adds tokens the totals do not show.
  const two = await parsed([{ tin: 0, tout: 0 }, { tin: 102000, tout: 200, cin: 1000, ccr: 50000, cout: 100 }])
  assert.deepEqual(shape(two), [[2000, 100000, 200, 1]])
  assert.equal(Math.round(cost({ ...two[0], m: 'gemini-4-neon-high' }).total * 1e6) / 1e6, 0.024)
  // An earlier look settles that the totals count new input only: the growth is new input, and
  // the cache reads come on top at the answer's ratio.
  const newOnly = await parsed([{ tin: 1000, tout: 100, cin: 1000, ccr: 50000, cout: 100 }, { tin: 3000, tout: 300, cin: 1000, ccr: 50000, cout: 100 }])
  assert.deepEqual(shape(newOnly), [[1000, 50000, 100, 0], [2000, 100000, 200, 1]])
  // A look that settles it, later in the file, counts for the looks before it too.
  const later = await parsed([{ tin: 102000, tout: 200, cin: 1000, ccr: 50000, cout: 100 }, { tin: 153000, tout: 300, cin: 1000, ccr: 50000, cout: 100 }])
  assert.deepEqual(shape(later), [[2000, 100000, 200, 1], [1000, 50000, 100, 0]])
  // A look without a latest answer: all new input, estimated.
  assert.deepEqual(shape(await parsed([{ tin: 500, tout: 50 }])), [[500, 0, 50, 1]])
})

test('review 2: a stale line from an older run is not counted, and only a fall to near nothing starts again', async () => {
  // As the parser reads a file that has one: 100, 300, then 200 written late, then 400.
  assert.deepEqual((await parsed([{ tin: 100, tout: 10 }, { tin: 300, tout: 30 }, { tin: 200, tout: 20 }, { tin: 400, tout: 40 }])).reduce((n, r) => n + r.in, 0), 400)
  // record() does not write it: a run that finished late with older totals.
  const input = (tin, tout) => ({ conversation_id: 'stale-conv', context_window: { total_input_tokens: tin, total_output_tokens: tout } })
  const t = Date.now()
  agy.record(input(100, 10), { now: t })
  agy.record(input(300, 30), { now: t + 1000 })
  assert.equal(agy.record(input(200, 20), { now: t + 1200 }), undefined)
  // A fall to near nothing within 30 seconds is a late run of the first looks too.
  assert.equal(agy.record(input(0, 0), { now: t + 1300 }), undefined)
  agy.record(input(400, 40), { now: t + 2000 })
  // Later, a fall to near nothing is a new start, and its calls keep ids of their own.
  agy.record(input(20, 2), { now: t + 60e3 })
  agy.record(input(400, 40), { now: t + 61e3 })
  const { AntigravityParser } = await import('../src/parse-antigravity.mjs')
  const p = new AntigravityParser(join(process.env.ARETUZA_HOME, 'antigravity', 'stale-conv.jsonl'))
  for (const line of readFileSync(p.file, 'utf8').trim().split('\n')) p.feed(line)
  const records = p.result().records
  assert.deepEqual(records.map((r) => r.in), [100, 200, 100, 20, 380])
  assert.equal(new Set(records.map((r) => r.id)).size, records.length)
})

test('review 3: the person\'s padding and "enabled" stay; a command they turned off is not run', () => {
  const settings = join(process.env.ARETUZA_AGY_DIR, 'settings.json')
  writeFileSync(settings, JSON.stringify({ statusLine: { type: 'command', command: 'echo off line', enabled: false, padding: 2 } }))
  agy.connectAgy('/opt/widal/bin/widal')
  assert.deepEqual(JSON.parse(readFileSync(settings, 'utf8')).statusLine, { type: 'command', command: '/opt/widal/bin/widal antigravity-statusline', stack_with_default: true, padding: 2 })
  const [line] = fixture('statusline-neon-high-pro.jsonl', project).slice(-1)
  assert.equal(run(['antigravity-statusline'], line).stdout, '')
  agy.disconnectAgy()
  assert.deepEqual(JSON.parse(readFileSync(settings, 'utf8')).statusLine, { type: 'command', command: 'echo off line', enabled: false, padding: 2 })
  writeFileSync(settings, '{}')
})

test('review 5: a session on a Gemini API key or a Google Cloud project is never shown as a subscription', () => {
  const settings = join(process.env.ARETUZA_AGY_DIR, 'settings.json')
  const env = (extra = {}) => ({ ...process.env, ...extra })
  writeFileSync(settings, JSON.stringify({ modelProvider: 'gemini' }))
  assert.equal(agy.paysByToken(env()), true)
  writeFileSync(settings, JSON.stringify({ auth: { type: 'gemini-api-key' } }))
  assert.equal(agy.paysByToken(env()), true)
  writeFileSync(settings, JSON.stringify({ auth: { type: 'agent-platform' } }))
  assert.equal(agy.paysByToken(env()), true)
  writeFileSync(settings, '{}')
  assert.equal(agy.paysByToken(env({ AGY_ADC_AUTH: 'true' })), true)
  assert.equal(agy.paysByToken(env()), false)
  // The plan tier does not win over a sign of paying by the token.
  writeFileSync(settings, JSON.stringify({ modelProvider: 'gemini' }))
  const line = agy.lineOf({ conversation_id: 'c', plan_tier: 'Pro', context_window: { total_input_tokens: 1, total_output_tokens: 1 } }, { env: env() })
  assert.equal(line.api, 1)
  writeFileSync(settings, '{}')
})

test('review 6: the person\'s command gets 3 seconds, and a program it left running cannot stretch the wait', async () => {
  const c = JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'config.json'), 'utf8'))
  const [line] = fixture('statusline-neon-high-pro.jsonl', project).slice(-1)
  const timed = (command) => {
    writeFileSync(join(process.env.ARETUZA_HOME, 'config.json'), JSON.stringify({ ...c, antigravity: { statusLineBefore: { type: 'command', command } } }))
    const start = Date.now()
    const r = run(['antigravity-statusline'], line)
    return { ms: Date.now() - start, out: r.stdout }
  }
  const held = timed('(sleep 8) & echo quick')
  assert.equal(held.out, 'quick\n')
  assert.ok(held.ms < 2500, `took ${held.ms} ms`)
  const slow = timed('sleep 8; echo never')
  assert.equal(slow.out, '')
  assert.ok(slow.ms < 4500, `took ${slow.ms} ms`)
  writeFileSync(join(process.env.ARETUZA_HOME, 'config.json'), JSON.stringify(c))
})

test('review 7 and the small ones: disconnect works from the copy when Aretuza.Code\'s settings lost it, and removes our own line when both are gone, files keep their link and mode, and a moved install is followed', () => {
  const settings = join(process.env.ARETUZA_AGY_DIR, 'settings.json')
  // settings.json is a link to a file elsewhere, with mode 600.
  const real = join(dir, 'dotfiles', 'agy-settings.json')
  mkdirSync(dirname(real), { recursive: true })
  writeFileSync(real, JSON.stringify({ statusLine: { type: 'command', command: 'echo mine' } }))
  chmodSync(real, 0o600)
  rmSync(settings, { force: true })
  symlinkSync(real, settings)
  agy.connectAgy('/opt/widal/bin/widal')
  assert.ok(lstatSync(settings).isSymbolicLink())
  assert.equal(statSync(real).mode & 0o777, 0o600)
  assert.equal(JSON.parse(readFileSync(real, 'utf8')).statusLine.command, '/opt/widal/bin/widal antigravity-statusline')
  // The tool moved: connect follows it.
  assert.deepEqual(agy.connectAgy('/new/place/bin/widal').slice(0, 1), ['Antigravity CLI: its status line command now calls the tool where it is now.'])
  assert.equal(JSON.parse(readFileSync(real, 'utf8')).statusLine.command, '/new/place/bin/widal antigravity-statusline')
  // Aretuza.Code's settings lost what was there: the copy next to agy's settings puts it back.
  const c = JSON.parse(readFileSync(join(process.env.ARETUZA_HOME, 'config.json'), 'utf8'))
  delete c.antigravity
  writeFileSync(join(process.env.ARETUZA_HOME, 'config.json'), JSON.stringify(c))
  assert.equal(agy.disconnectAgy(), true)
  assert.deepEqual(JSON.parse(readFileSync(real, 'utf8')).statusLine, { type: 'command', command: 'echo mine' })
  // With neither, nothing says what to put back: our own line goes, and the rest of the file stays.
  agy.connectAgy('/opt/widal/bin/widal')
  delete c.antigravity
  writeFileSync(join(process.env.ARETUZA_HOME, 'config.json'), JSON.stringify(c))
  rmSync(join(process.env.ARETUZA_AGY_DIR, 'settings.widal-backup.json'))
  const other = JSON.parse(readFileSync(real, 'utf8'))
  writeFileSync(real, JSON.stringify({ ...other, modelProvider: 'gemini' }))
  assert.equal(agy.disconnectAgy(), true)
  assert.deepEqual(JSON.parse(readFileSync(real, 'utf8')), { modelProvider: 'gemini' })
  rmSync(settings)
  writeFileSync(settings, '{}')
})
