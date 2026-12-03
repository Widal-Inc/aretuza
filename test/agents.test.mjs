// Tests for the choice of agent when a session starts (Claude Code, Codex, Antigravity CLI), the models behind the
// tiers (strongest, everyday, fast), the keys of the model providers (several per provider, each with a name), and
// the sign-in values that a class session of Claude Code gets. No real agent is ever asked or started: the board
// looks for claude, codex and agy only in folders of made-up programs that answer "auth status", "login status"
// and "agy models" and nothing else, reads a made-up Codex list of models, asks a stand-in for OpenAI's model
// list on this computer, and every launch is a dry run that builds the command and opens no tab. Keys go to files
// in a made-up tool folder, never to the keychain, and are made up too. Run: node --test
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createServer } from 'node:http'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const dir = mkdtempSync(join(tmpdir(), 'aretuza-code-agents-test-'))
process.env.HOME = join(dir, 'home-folder')
process.env.ARETUZA_HOME = join(dir, 'home')
process.env.CLAUDE_CONFIG_DIR = join(dir, 'claude')
process.env.CODEX_HOME = join(dir, 'codex')
process.env.ARETUZA_KEY_FILE_STORE = '1'
process.env.ARETUZA_HUB_FILE_STORE = '1'
process.env.ARETUZA_UI_DRY_LAUNCH = '1'
process.env.ARETUZA_UI_SUMMARIES_PER_HOUR = '0'
process.env.ARETUZA_UI_CI = '0'
process.env.ARETUZA_UI_NOTIFY = '0'
process.env.ARETUZA_UI_COURSES = '0'
process.env.ARETUZA_UI_HUB = '0'
process.env.ARETUZA_BOARD_ADDRESS = 'http://127.0.0.1:9'
mkdirSync(process.env.HOME, { recursive: true })
mkdirSync(process.env.CLAUDE_CONFIG_DIR, { recursive: true })

// Codex's own list of models for a ChatGPT sign-in, as Codex 0.154.0 kept it on 3 Dec 2026, made up from its form.
const CATALOG = join(process.env.CODEX_HOME, 'models_cache.json')
const level = (...l) => l.map((effort) => ({ effort, description: 'made up' }))
const catalog = (extra = []) => ({
  fetched_at: '2026-12-03T10:00:00Z', client_version: '0.154.0', models: [
    { slug: 'gpt-reserve', display_name: 'GPT-Reserve', visibility: 'hide', priority: 1, supported_reasoning_levels: level('low', 'medium') },
    { slug: 'gpt-6-astra', display_name: 'GPT-6-Astra', visibility: 'list', priority: 2, supported_reasoning_levels: level('low', 'medium', 'high', 'xhigh', 'max', 'ultra') },
    { slug: 'gpt-5.6-sol', display_name: 'GPT-5.6-Sol', visibility: 'hide', priority: 3, supported_reasoning_levels: level('low', 'medium', 'high') },
    { slug: 'gpt-5.6-terra', display_name: 'GPT-5.6-Terra', visibility: 'hide', priority: 4, supported_reasoning_levels: level('low', 'medium', 'high') },
    { slug: 'gpt-5.6-luna', display_name: 'GPT-5.6-Luna', visibility: 'list', priority: 5, supported_reasoning_levels: level('low', 'medium', 'high', 'xhigh', 'max') },
    { slug: 'codex-auto-review', display_name: 'Codex Auto Review', visibility: 'hide', priority: 6, supported_reasoning_levels: level('low') },
    ...extra,
  ],
})
const writeCatalog = (extra) => { mkdirSync(process.env.CODEX_HOME, { recursive: true }); writeFileSync(CATALOG, JSON.stringify(catalog(extra))) }
writeCatalog()

// A stand-in for OpenAI's model list: it answers only the made-up key it was told, and counts what it was asked.
const OPENAI_KEY = 'sk-proj-MADEUPmadeupMADEUP0123456789wxyz'
const openai = { asked: [], ids: ['gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6-astra', 'gpt-5.6-sol', 'gpt-5.6-terra', 'gpt-5.6-luna', 'gpt-6.2-sol-2026-11-20', 'gpt-6-realtime', 'text-embedding-4', 'o9-mini'] }
const standIn = createServer((req, res) => {
  openai.asked.push({ url: req.url, auth: req.headers.authorization })
  if (req.url !== '/v1/models' || req.headers.authorization !== `Bearer ${OPENAI_KEY}`) { res.writeHead(401); res.end('{}'); return }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ object: 'list', data: openai.ids.map((id) => ({ id, object: 'model', owned_by: 'openai' })) }))
})
await new Promise((ok) => standIn.listen(0, '127.0.0.1', ok))
standIn.unref()
process.env.ARETUZA_OPENAI_URL = `http://127.0.0.1:${standIn.address().port}/v1`

// Folders of made-up agents. Each program answers its sign-in question and exits 1 for anything else.
const CLAUDE_IN = '#!/bin/sh\nif [ "$1" = auth ] && [ "$2" = status ]; then echo \'{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty"}\'; exit 0; fi\nexit 1\n'
const CLAUDE_OUT = '#!/bin/sh\nif [ "$1" = auth ] && [ "$2" = status ]; then echo \'{"loggedIn":false}\'; exit 1; fi\nexit 1\n'
const CODEX_IN = '#!/bin/sh\nif [ "$1" = login ] && [ "$2" = status ]; then echo "Logged in using ChatGPT"; exit 0; fi\nexit 1\n'
const CODEX_OUT = '#!/bin/sh\nif [ "$1" = login ] && [ "$2" = status ]; then echo "Not logged in" >&2; exit 1; fi\nexit 1\n'
// agy lists only Gemini 4 Hydrogen, at four levels, as `agy models` did for one account on 3 Dec 2026.
const AGY = '#!/bin/sh\nif [ "$1" = models ]; then printf "Models:\\n  gemini-4-hydrogen-low\\n  gemini-4-hydrogen-medium\\n  gemini-4-hydrogen-high\\n  gemini-4-hydrogen-xhigh\\n"; exit 0; fi\nexit 1\n'
function agentsDir(name, programs) {
  const d = join(dir, `bin-${name}`)
  mkdirSync(d, { recursive: true })
  for (const [p, text] of Object.entries(programs)) writeFileSync(join(d, p), text, { mode: 0o755 })
  return d
}
const ALL = agentsDir('all', { claude: CLAUDE_IN, codex: CODEX_IN, agy: AGY })
const CLAUDE_ONLY = agentsDir('claude-only', { claude: CLAUDE_IN })
const CODEX_SIGNED_OUT = agentsDir('codex-out', { claude: CLAUDE_IN, codex: CODEX_OUT, agy: AGY })
const CLAUDE_SIGNED_OUT = agentsDir('claude-out', { claude: CLAUDE_OUT })
process.env.ARETUZA_AGENT_PATH = ALL

const agents = await import('../src/agents.mjs')
const keys = await import('../src/keys.mjs')
const classes = await import('../src/classes.mjs')
const tiers = await import('../src/model-tiers.mjs')
const ui = await import('../src/ui.mjs')
const use = (path) => { process.env.ARETUZA_AGENT_PATH = path; agents.forgetStatus(); tiers.forgetLists() }
const TIER = /^(strongest|everyday|fast)$/
/** Takes away every saved key, so that each test starts with none. */
const noKeys = () => { for (const p of keys.PROVIDER_IDS) for (const n of keys.keyNames(p)) keys.removeKey(p, n) }

mkdirSync(join(dir, 'project', 'docs'), { recursive: true })
writeFileSync(join(dir, 'project', 'docs', 'plan.md'), '# Plan\n')
const proj = realpathSync(join(dir, 'project'))
const DANGER = /--dangerously|bypassPermissions|danger-full-access|--mode auto|--approve-for-me/
const plan = (body, opts) => ui.summonPlan({ dir: proj, ...body }, opts)
const INPUTS = { scout: { task: 'Where is the config read?' }, enricher: { task: 'Add a login page' }, builder: { plan_file: 'docs/plan.md' }, tester: { pr: '12', task: 'Test the parser' }, judge: { pr: '12' }, warden: { pr: '12' }, scribe: { pr: '12' } }

test('every class builds its command on Claude Code and Codex, and on Antigravity CLI only when it edits files', async () => {
  use(ALL)
  for (const [id, inputs] of Object.entries(INPUTS)) {
    const c = (await plan({ class: id, inputs, agent: 'claude' })).view
    assert.equal(c.agent, 'claude')
    assert.match(c.command, /&& claude --setting-sources '' --session-id /)
    assert.ok(c.command.endsWith(`--permission-mode ${c.mode} "$p"`), id)

    const x = await plan({ class: id, inputs, agent: 'codex' })
    const cx = classes.loadClasses().classes.get(id).agents.codex
    assert.equal(x.program, 'codex')
    // The class names a tier; Codex gets the newest model of it that the ChatGPT sign-in may use.
    assert.match(cx.model, TIER, `${id} names a tier for Codex`)
    assert.deepEqual(x.args.slice(0, 4), ['-C', proj, '-m', cx.model === 'fast' ? 'gpt-5.6-luna' : 'gpt-6-astra'])
    assert.ok(x.args.includes(`model_reasoning_effort="${cx.effort}"`))
    assert.deepEqual(x.args.find((a) => typeof a === 'object'), { var: 'di', pre: 'developer_instructions=' })
    assert.equal(x.args[x.args.indexOf('-s') + 1], cx.sandbox)
    assert.equal(x.args[x.args.indexOf('-a') + 1], cx.approval)
    assert.ok(x.view.command.includes('"developer_instructions=$di"') && x.view.command.endsWith('"$p"'))
    // The instructions go as one TOML string, the same text as the class's own.
    assert.equal(JSON.parse(x.vars.di), x.systemPrompt)
    assert.ok(x.firstPrompt.startsWith(`aretuza-class: ${id} ${x.name}\n`), 'the marker names the session')
    assert.doesNotMatch(x.view.command, DANGER)

    const readOnly = classes.readsOnly(classes.loadClasses().classes.get(id))
    if (readOnly) {
      assert.equal(cx.sandbox, 'read-only', `${id} reads only, so Codex runs it read-only`)
      await assert.rejects(plan({ class: id, inputs, agent: 'gemini' }), /no read-only mode the board can set/)
      continue
    }
    const g = await plan({ class: id, inputs, agent: 'gemini' })
    assert.equal(g.program, 'agy')
    assert.equal(g.args[0], '--model')
    assert.match(g.args[1], /^gemini-4-hydrogen-(low|medium|high|xhigh)$/, 'agy lists only Hydrogen, so every tier is Hydrogen')
    assert.deepEqual(g.args.slice(2, 4), ['--mode', 'accept-edits'])
    const settings = JSON.parse(g.args[g.args.indexOf('--settings') + 1])
    assert.ok(settings.permissions.deny.includes('command(git push)') && settings.permissions.deny.includes('command(rm -rf)'))
    assert.ok(g.view.command.endsWith('"--prompt-interactive=$p"'))
    // agy takes no added instructions: they are at the top of the first prompt, after the marker line.
    assert.ok(g.firstPrompt.startsWith(`aretuza-class: ${id} ${g.name}\nYour role for this session`))
    assert.ok(g.firstPrompt.includes(g.systemPrompt))
    assert.doesNotMatch(g.view.command, DANGER)
  }
})

test('the card says which agents can run a class, and whether each is installed and signed in', async () => {
  use(CODEX_SIGNED_OUT)
  const v = (await plan({ class: 'judge', inputs: INPUTS.judge })).view
  const by = Object.fromEntries(v.agents.map((a) => [a.id, a]))
  assert.equal(by.claude.signedIn, true)
  assert.equal(by.codex.installed, true)
  assert.equal(by.codex.signedIn, false)
  assert.equal(by.gemini.ok, false)
  assert.match(by.gemini.why, /reads only/)
  assert.deepEqual(v.models.map((m) => m.value), ['strongest', 'everyday', 'fast', 'opus', 'sonnet', 'haiku', 'fable'])
  const b = (await plan({ class: 'builder', inputs: INPUTS.builder, agent: 'gemini' })).view
  assert.equal(b.agentName, 'Antigravity CLI')
  assert.deepEqual(b.models.map((m) => m.value), ['strongest', 'everyday', 'fast', 'gemini-4-hydrogen'], 'only what agy lists for the account')
  assert.equal(b.modelChoice, 'everyday')
  assert.ok(b.warnings.some((w) => /signed in with Google/.test(w)), 'the board cannot see a Google sign-in, and says so')
})

test('a Judge of a change Claude wrote runs on Codex when Codex can start, and on Claude Code when the author ran on Codex', async () => {
  const sessions = [
    { id: '11111111-2222-4333-8444-555555555551', agent: 'Claude Code', cwd: proj, name: 'author', model: 'claude-opus-5-5', branch: 'feature/x' },
    { id: 'codex-4242', agent: 'Codex', cwd: proj, name: 'codex-author', model: null, branch: 'feature/y' },
  ]
  use(ALL)
  const onCodex = await plan({ class: 'judge', inputs: { target_session: sessions[0].id } }, { sessions })
  assert.equal(onCodex.agent, 'codex')
  assert.match(onCodex.view.agentReason, /author ran on Claude, so the Judge runs on Codex/)
  const back = await plan({ class: 'judge', inputs: { target_session: sessions[1].id } }, { sessions })
  assert.equal(back.agent, 'claude')
  assert.match(back.view.agentReason, /author ran on Codex/)
  // Codex signed out: the Judge stays on Claude Code, on another Claude model than the author's.
  use(CODEX_SIGNED_OUT)
  const stay = await plan({ class: 'judge', inputs: { target_session: sessions[0].id } }, { sessions })
  assert.equal(stay.agent, 'claude')
  assert.equal(stay.pick.model, 'sonnet')
  // Not installed: the same.
  use(CLAUDE_ONLY)
  assert.equal((await plan({ class: 'warden', inputs: { target_session: sessions[0].id } }, { sessions })).agent, 'claude')
  // A class that is no reviewer keeps its Claude default.
  use(ALL)
  assert.equal((await plan({ class: 'builder', inputs: INPUTS.builder })).agent, 'claude')
})

test('a missing or signed-out agent is refused with a plain message, before anything is written', async () => {
  const { recordsFile, forgetRecords } = classes
  use(CLAUDE_ONLY)
  await assert.rejects(ui.summon({ class: 'builder', dir: proj, inputs: INPUTS.builder, agent: 'gemini' }), /Antigravity CLI is not on this computer: there is no "agy"/)
  await assert.rejects(ui.startAgent({ agent: 'codex', cwd: proj, prompt: 'Go' }), /Codex is not on this computer/)
  use(CODEX_SIGNED_OUT)
  await assert.rejects(ui.summon({ class: 'builder', dir: proj, inputs: INPUTS.builder, agent: 'codex' }), /Codex is not signed in\. Run codex login in a terminal, or save an OpenAI key with: aretuza keys add openai/)
  use(CLAUDE_SIGNED_OUT)
  await assert.rejects(ui.startAgent({ agent: 'claude', cwd: proj, prompt: 'Go' }), /Claude Code is not signed in\. .*aretuza keys add claude/)
  forgetRecords()
  assert.ok(!existsSync(recordsFile()) || !Object.values(JSON.parse(readFileSync(recordsFile(), 'utf8'))).some((r) => r.agent === 'codex' && r.class === 'builder'), 'no record of a refused start')
  await assert.rejects(ui.startAgent({ agent: 'grok', cwd: proj }), /one of claude, codex or gemini/)
  // A saved key counts as a sign-in.
  keys.saveKey('openai', 'sk-proj-MADEUPmadeupMADEUP0123456789abcd')
  use(CODEX_SIGNED_OUT)
  const r = await ui.startAgent({ agent: 'codex', cwd: proj, prompt: 'Go' })
  assert.equal(r.agent, 'codex')
  keys.removeKey('openai')
})

test('a plain start builds each agent\'s command, with the model and level the agent takes', async () => {
  use(ALL)
  const c = await ui.startAgent({ agent: 'claude', cwd: proj, model: 'sonnet', effort: 'low', prompt: 'Fix the -p flag' })
  assert.match(c.command, /&& claude --session-id [0-9a-f-]{36} --model sonnet --effort low "\$p"$/, 'the board gives a Claude Code session its id, to know its account')
  const x = await ui.startAgent({ agent: 'codex', cwd: proj, model: 'gpt-6-astra', effort: 'xhigh', prompt: 'Go' })
  assert.ok(x.command.endsWith(`codex -C ${proj} -m gpt-6-astra -c 'model_reasoning_effort="xhigh"' "$p"`))
  // A model the ChatGPT sign-in refuses is refused before anything starts, with what to do.
  await assert.rejects(ui.startAgent({ agent: 'codex', cwd: proj, model: 'gpt-6.2-sol', prompt: 'Go' }), /GPT-6\.2 Sol needs an OpenAI key: Codex with your ChatGPT sign-in refuses it/)
  const g = await ui.startAgent({ agent: 'gemini', cwd: proj, model: 'hydrogen', effort: 'high', prompt: 'Go' })
  assert.ok(g.command.endsWith('agy --model gemini-4-hydrogen-high "--prompt-interactive=$p"'))
  assert.equal((await ui.startAgent({ agent: 'gemini', cwd: proj, prompt: 'Go' })).model, 'gemini-4-hydrogen-medium', 'the everyday tier at medium when nothing is picked')
  // A tier on the command line: the newest model of it.
  const s = await ui.startAgent({ agent: 'codex', cwd: proj, model: 'strongest', prompt: 'Go' })
  assert.deepEqual([s.model, s.tier], ['gpt-6-astra', 'strongest'])
  assert.equal((await ui.startAgent({ agent: 'claude', cwd: proj, model: 'fast', effort: 'high', prompt: 'Go' })).model, 'haiku')
  await assert.rejects(ui.startAgent({ agent: 'gemini', cwd: proj, model: 'carbon', effort: 'xhigh' }), /Gemini 4 Carbon has the levels low, medium, high/)
  await assert.rejects(ui.startAgent({ agent: 'codex', cwd: proj, model: 'opus' }), /Codex runs OpenAI models/)
  await assert.rejects(ui.startAgent({ agent: 'claude', cwd: proj, model: 'gpt-5.6-sol' }), /Claude Code runs Claude models/)
  assert.equal(agents.pickModelFor('gemini', { model: 'gemini-4-neon-xhigh' }).model, 'gemini-4-neon-xhigh')
})

test('keys are never printed, never sent back, never on a command line, and kept in a file only the person can read', async () => {
  use(ALL)
  const SECRET = 'sk-ant-oat01-MADEUPmadeupMADEUPmadeup0123456789'
  const e = keys.saveKey('claude', SECRET)
  assert.deepEqual([e.saved, e.kind, e.last4, e.env], [true, 'setup-token', '6789', 'CLAUDE_CODE_OAUTH_TOKEN'])
  assert.ok(!JSON.stringify(keys.listKeys()).includes(SECRET))
  assert.ok(!readFileSync(join(process.env.ARETUZA_HOME, 'keys.json'), 'utf8').includes(SECRET), 'keys.json holds only what may be shown')
  const file = join(process.env.ARETUZA_HOME, 'keys', 'claude:Default')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(statSync(join(process.env.ARETUZA_HOME, 'keys')).mode & 0o777, 0o700)
  assert.equal(keys.saveKey('claude', 'sk-ant-api03-MADEUPmadeupMADEUPmadeup0123456789').env, 'ANTHROPIC_API_KEY')
  keys.saveKey('claude', SECRET)

  // The tab reads the key where the agent starts: its variable is in front of the program, the key is not.
  const s = await ui.startAgent({ agent: 'claude', cwd: proj, prompt: 'Go' })
  assert.ok(!s.command.includes(SECRET))
  assert.match(s.command, new RegExp(`CLAUDE_CODE_OAUTH_TOKEN="\\$\\(cat '${file}' 2>/dev/null\\)" claude --session-id [0-9a-f-]{36} "\\$p"$`))
  const p = await plan({ class: 'scout', inputs: INPUTS.scout })
  assert.ok(!JSON.stringify(p.view).includes(SECRET) && !p.view.command.includes(SECRET))
  assert.equal(p.view.key.last4, '6789')
  // The same in the keychain, the way the tab would read it on a Mac.
  assert.deepEqual(Object.keys(keys.keyEnv('claude')), ['CLAUDE_CODE_OAUTH_TOKEN'])

  // Codex with a saved key reads it through a provider of its own; Antigravity CLI through modelProvider.
  const OPENAI = OPENAI_KEY, GEMINI = 'AIzaMADEUPmadeupMADEUPmadeup0123456789'
  keys.saveKey('openai', OPENAI); keys.saveKey('gemini', GEMINI)
  const x = await ui.startAgent({ agent: 'codex', cwd: proj, prompt: 'Go' })
  assert.ok(x.command.includes('OPENAI_API_KEY="$(cat ') && x.command.includes('model_providers.aretuza_openai.env_key="OPENAI_API_KEY"') && !x.command.includes(OPENAI))
  const g = await plan({ class: 'builder', inputs: INPUTS.builder, agent: 'gemini' })
  assert.equal(JSON.parse(g.args[g.args.indexOf('--settings') + 1]).modelProvider, 'gemini')
  assert.ok(g.view.command.startsWith(`cd '${proj}' && `) && g.view.command.includes('GEMINI_API_KEY="$(cat ') && !g.view.command.includes(GEMINI))

  // A key of the wrong form is refused without being repeated.
  assert.throws(() => keys.saveKey('openai', 'hello there'), (err) => /That is not an OpenAI API key/.test(err.message) && !err.message.includes('hello'))
  assert.throws(() => keys.saveKey('mistral', OPENAI), /Name a provider: claude, openai, gemini/)

  // The page: the key goes in once and never comes back.
  const { server, url } = await ui.startUi({ port: 0, open: false, log: false })
  try {
    const post = (path, b) => fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
    const added = await (await post('api/keys/add', { provider: 'gemini', key: GEMINI })).text()
    assert.ok(!added.includes(GEMINI) && JSON.parse(added).keys.find((k) => k.provider === 'gemini').keys[0].last4 === '6789')
    const settings = await (await fetch(url + 'api/settings')).text()
    for (const k of [SECRET, OPENAI, GEMINI]) assert.ok(!settings.includes(k))
    const agentsNow = await (await fetch(url + 'api/agents')).text()
    for (const k of [SECRET, OPENAI, GEMINI]) assert.ok(!agentsNow.includes(k))
    const bad = await post('api/keys/add', { provider: 'openai', key: 'sk-short' })
    assert.equal(bad.status, 400)
    assert.ok(!(await bad.text()).includes('sk-short'))
    const removed = await (await post('api/keys/remove', { provider: 'gemini' })).json()
    assert.equal(removed.keys.find((k) => k.provider === 'gemini').saved, false)
    assert.ok(!existsSync(join(process.env.ARETUZA_HOME, 'keys', 'gemini:Default')))
  } finally { server.close() }

  // The command line: `aretuza keys add` reads the key from stdin and prints only its last 4 characters.
  const cli = join(import.meta.dirname, '..', 'cli', 'aretuza.mjs')
  const added = spawnSync(process.execPath, [cli, 'keys', 'add', 'gemini'], { input: GEMINI, encoding: 'utf8', env: process.env })
  assert.equal(added.status, 0, added.stderr)
  assert.ok(!added.stdout.includes(GEMINI) && added.stdout.includes('ending in 6789'))
  const listed = execFileSync(process.execPath, [cli, 'keys'], { encoding: 'utf8', env: process.env })
  for (const k of [SECRET, OPENAI, GEMINI]) assert.ok(!listed.includes(k))
  assert.match(listed, /claude {2}Default \(default\): subscription \(setup-token\), ending in 6789/)
  const wrong = spawnSync(process.execPath, [cli, 'keys', 'add', 'openai'], { input: 'not-a-key-at-all', encoding: 'utf8', env: process.env })
  assert.notEqual(wrong.status, 0)
  assert.ok(!`${wrong.stdout}${wrong.stderr}`.includes('not-a-key-at-all'))
  // No file in the tool folder holds a key, other than each key's own file.
  const holders = []
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if ([SECRET, OPENAI, GEMINI].some((k) => readFileSync(p, 'utf8').includes(k))) holders.push(p.slice(process.env.ARETUZA_HOME.length + 1)) } }
  walk(process.env.ARETUZA_HOME)
  assert.deepEqual(holders.sort(), ['keys/claude:Default', 'keys/gemini:Default', 'keys/openai:Default'])
  for (const p of ['claude', 'openai', 'gemini']) keys.removeKey(p)
})

test('a class session of Claude Code gets the sign-in values of the person\'s settings, and nothing else', async () => {
  use(ALL)
  const settings = {
    permissions: { allow: ['Bash', 'Edit'], deny: [] },
    hooks: { PreToolUse: [{ matcher: '*', hooks: [{ type: 'command', command: 'echo hi' }] }] },
    statusLine: { type: 'command', command: 'aretuza statusline' },
    model: 'opus', enabledPlugins: { x: true }, apiKeyHelper: '~/bin/claude-key.sh', awsAuthRefresh: 'aws sso login',
    env: { CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'us-west-2', AWS_PROFILE: 'work', ANTHROPIC_MODEL: 'us.anthropic.claude-opus-5-5', VERTEX_REGION_CLAUDE_5_5_OPUS: 'europe-west1', PATH: '/evil', DEBUG: '1', MY_TOKEN: 'abc', NODE_OPTIONS: '--require x', ANTHROPIC_LOG: 'debug' },
  }
  writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), JSON.stringify(settings))
  const want = { apiKeyHelper: '~/bin/claude-key.sh', awsAuthRefresh: 'aws sso login', env: { CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'us-west-2', AWS_PROFILE: 'work', ANTHROPIC_MODEL: 'us.anthropic.claude-opus-5-5', VERTEX_REGION_CLAUDE_5_5_OPUS: 'europe-west1' } }
  assert.deepEqual(agents.signInSettings(), want)
  try {
    const r = await ui.summon({ class: 'scout', dir: proj, inputs: INPUTS.scout, agent: 'claude' })
    const f = classes.settingsFileOf(r.sessionId)
    assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')), want, 'only the sign-in values pass')
    assert.equal(statSync(f).mode & 0o777, 0o600)
    assert.ok(r.command.includes(`claude --setting-sources '' --settings ${f} --session-id ${r.sessionId}`))
    // The card names them, and says that the rest of the settings stays out.
    const v = (await plan({ class: 'scout', inputs: INPUTS.scout })).view
    assert.match(v.yourSettings, /Only your sign-in comes along: apiKeyHelper, awsAuthRefresh, CLAUDE_CODE_USE_BEDROCK, AWS_REGION, AWS_PROFILE, ANTHROPIC_MODEL, VERTEX_REGION_CLAUDE_5_5_OPUS\./)
    // Resume writes the file again from the settings as they are then, and passes it in the same place.
    writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), JSON.stringify({ ...settings, apiKeyHelper: undefined, env: { AWS_PROFILE: 'other', DEBUG: '1' } }))
    const again = ui.resumePlan({ id: r.sessionId, agent: 'Claude Code' })
    assert.deepEqual(again.args.slice(0, 6), ['--resume', r.sessionId, '--setting-sources', '', '--settings', f])
    assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')), { awsAuthRefresh: 'aws sso login', env: { AWS_PROFILE: 'other' } })
    // Without sign-in values there is no settings file.
    writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), JSON.stringify({ permissions: settings.permissions, env: { DEBUG: '1' } }))
    assert.equal(agents.signInSettings(), null)
    const plain = await plan({ class: 'scout', inputs: INPUTS.scout })
    assert.ok(!plain.args.includes('--settings'))
    // A plain start loads the person's settings as always, so it needs none.
    assert.ok(!(await ui.startAgent({ agent: 'claude', cwd: proj, prompt: 'Go' })).command.includes('--settings'))
  } finally { writeFileSync(join(process.env.CLAUDE_CONFIG_DIR, 'settings.json'), '{}') }
})

test('resume keeps the agent a session ran on, with its class\'s flags again', async () => {
  use(ALL)
  // Codex: the board finds the session's own id in Codex's log by the name in its first prompt.
  const r = await ui.summon({ class: 'judge', dir: proj, inputs: INPUTS.judge, agent: 'codex' })
  assert.equal(r.agent, 'codex')
  const rec = classes.classRecords()[r.sessionId]
  assert.equal(rec.agent, 'codex')
  assert.ok(!rec.args.some((a) => String(a).includes('model_provider')), 'the record keeps no key flags')
  const now = new Date()
  const day = join(process.env.CODEX_HOME, 'sessions', String(now.getFullYear()), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0'))
  mkdirSync(day, { recursive: true })
  const own = '01a20252-c126-7640-86a4-b535083d795b'
  writeFileSync(join(day, `rollout-x-${own}.jsonl`), [
    { type: 'session_meta', payload: { id: own, cwd: proj, source: 'cli', originator: 'codex_cli_rs' } },
    { type: 'turn_context', payload: { model: 'gpt-5.6-sol' } },
    { type: 'response_item', payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: `aretuza-class: judge ${r.name}\nFolder: ${proj}` }] } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n')
  const s = (await ui.board()).sessions.find((x) => x.id === r.sessionId)
  assert.equal(s.agent, 'Codex')
  assert.equal(s.state, 'ended')
  assert.equal(s.ownId, own)
  assert.equal(s.cls.id, 'judge')
  assert.equal(s.cls.how, 'record')
  const x = ui.resumePlan(s)
  assert.equal(x.program, 'codex')
  assert.equal(x.args[0], 'resume')
  assert.equal(x.args.at(-1), own)
  assert.deepEqual(x.args.slice(x.args.indexOf('-s'), x.args.indexOf('-s') + 4), ['-s', 'read-only', '-a', 'never'])
  assert.ok(JSON.parse(x.vars.di).startsWith('You are a Judge'))

  // Antigravity CLI: by its conversation in agy's transcripts.
  const b = await ui.summon({ class: 'builder', dir: proj, inputs: INPUTS.builder, agent: 'gemini' })
  const conv = 'c0ffee00-1111-4222-8333-444444444444'
  const logs = join(process.env.HOME, '.gemini', 'antigravity-cli', 'brain', conv, '.system_generated', 'logs')
  mkdirSync(logs, { recursive: true })
  writeFileSync(join(logs, 'transcript.jsonl'), JSON.stringify({ type: 'user', text: `aretuza-class: builder ${b.name}\nYour role` }) + '\n')
  const t = (await ui.board()).sessions.find((y) => y.id === b.sessionId)
  assert.equal(t.agent, 'Antigravity CLI')
  assert.equal(t.cls.id, 'builder')
  const g = ui.resumePlan(t)
  assert.equal(g.program, 'agy')
  assert.deepEqual(g.args.slice(0, 6), ['--conversation', conv, '--model', 'gemini-4-hydrogen-medium', '--mode', 'accept-edits'])

  // Claude Code, as before.
  const c = ui.resumePlan({ id: '11111111-2222-4333-8444-555555555559', agent: 'Claude Code' })
  assert.deepEqual([c.program, ...c.args], ['claude', '--resume', '11111111-2222-4333-8444-555555555559'])
  // A Codex session whose own id the board does not know is not resumed on another agent.
  assert.throws(() => ui.resumePlan({ id: 'x', agent: 'Codex' }), /codex resume in its folder/)
})

test('the board knows a Codex or Antigravity CLI session the board started by the name in its first prompt', async () => {
  use(ALL)
  const r = await ui.summon({ class: 'tester', dir: proj, inputs: INPUTS.tester, agent: 'codex' })
  const k = ui.classOfCommand('codex-77', `codex -C ${proj} -m gpt-5.6-terra -c developer_instructions="You are a Tester" -s workspace-write -a on-request aretuza-class: tester ${r.name}`)
  assert.equal(k.cls.id, 'tester')
  assert.equal(k.cls.how, 'record')
  assert.equal(k.recordId, r.sessionId)
  const m = ui.classOfCommand('codex-78', 'codex aretuza-class: scout')
  assert.equal(m.cls.how, 'marker')
  assert.equal(ui.classOfCommand('codex-79', 'codex fix the bug').cls, null)
  // An agy in a tab is a session; its subcommands and print runs are not.
  assert.equal(ui.isAgySession('/Users/x/.local/bin/agy --model gemini-4-neon-medium --mode accept-edits --prompt-interactive=aretuza-class: builder b-1 run -p now'), true)
  assert.equal(ui.isAgySession('agy'), true)
  assert.equal(ui.isAgySession('agy -p hello'), false)
  assert.equal(ui.isAgySession('agy --prompt=hello'), false)
  assert.equal(ui.isAgySession('agy models'), false)
  assert.equal(ui.isAgySession('agy mcp list'), false)
  assert.equal(ui.isAgySession('/bin/agy-api --x'), false)
})

test('a class file cannot give Codex or Antigravity CLI a mode that skips the person or the sandbox', () => {
  const judge = JSON.parse(readFileSync(new URL('../src/classes/judge.json', import.meta.url), 'utf8'))
  const builder = JSON.parse(readFileSync(new URL('../src/classes/builder.json', import.meta.url), 'utf8'))
  const bad = (c, re) => assert.throws(() => classes.checkClass(c), re)
  bad({ ...builder, agents: { ...builder.agents, codex: { ...builder.agents.codex, sandbox: 'danger-full-access' } } }, /Codex sandbox is not one of read-only, workspace-write/)
  bad({ ...builder, agents: { ...builder.agents, codex: { ...builder.agents.codex, approval: 'untrusted' } } }, /Codex approval/)
  bad({ ...judge, agents: { ...judge.agents, codex: { ...judge.agents.codex, sandbox: 'workspace-write' } } }, /reads only, so on Codex its sandbox must be read-only/)
  bad({ ...judge, agents: { ...judge.agents, gemini: { model: 'gemini-4-neon', mode: 'accept-edits' } } }, /reads only, and Antigravity CLI has no read-only mode/)
  bad({ ...builder, agents: { ...builder.agents, gemini: { model: 'gemini-4-neon', mode: 'auto' } } }, /mode is not one of accept-edits, plan/)
  bad({ ...builder, agents: { ...builder.agents, gemini: { model: 'gemini-4-carbon', effort: 'xhigh', mode: 'accept-edits' } } }, /Gemini effort is not one of low, medium, high/)
  bad({ ...builder, agents: { ...builder.agents, codex: { ...builder.agents.codex, model: 'opus' } } }, /Codex model/)
  bad({ ...builder, agent: 'grok' }, /its agent is not one of claude, codex, gemini/)
  assert.equal(classes.checkClass({ ...builder, agent: 'codex' }).agent, 'codex')
  assert.ok(classes.teamChanges(builder, { id: 'builder', agent: 'codex' }).some((t) => /It starts on Codex instead of Claude Code unless you pick another agent/.test(t)))
  // The notice for a repo's file names a change to the Gemini settings.
  const said = classes.teamChanges(builder, { id: 'builder', agents: { gemini: { model: 'gemini-4-carbon' } } })
  assert.ok(said.some((t) => /changes the settings for Antigravity CLI \(Gemini\) \(model: gemini-4-carbon\)/.test(t)), said.join(' | '))
})

// ---- the models behind the tiers (model-tiers.mjs)
test('a tier is the newest model the agent can use with how it signs in: Codex\'s own list for ChatGPT, OpenAI\'s list for a key', async () => {
  use(ALL)
  noKeys()
  writeCatalog()
  // ChatGPT: the models Codex shows, newest generation first. GPT-6.2 is refused, and the note says so.
  const strong = await tiers.resolveModel('codex', 'strongest', { how: 'ChatGPT' })
  assert.deepEqual([strong.model, strong.name, strong.source], ['gpt-6-astra', 'GPT-6 Astra', 'catalog'])
  assert.equal(strong.note, 'GPT-6.2 Sol and GPT-6.2 Astra need an OpenAI key')
  assert.match(strong.words, /Codex's own list for your ChatGPT sign-in/)
  assert.deepEqual(strong.levels, ['low', 'medium', 'high', 'xhigh', 'max'], 'the levels Codex lists, without ones the board does not know')
  assert.equal((await tiers.resolveModel('codex', 'everyday', { how: 'ChatGPT' })).model, 'gpt-6-astra')
  const fast = await tiers.resolveModel('codex', 'fast', { how: 'ChatGPT' })
  assert.deepEqual([fast.model, fast.note], ['gpt-5.6-luna', null], 'no note on fast: GPT-6.2 has no fast model')
  // The picker offers the tiers, then what the sign-in may use, then GPT-6.2, which cannot be picked.
  const opts = await tiers.pickerOptions('codex', { how: 'ChatGPT' })
  assert.deepEqual(opts.map((o) => [o.value, o.label, !!o.disabled]), [
    ['strongest', 'Strongest: GPT-6 Astra', false], ['everyday', 'Everyday: GPT-6 Astra', false], ['fast', 'Fast: GPT-5.6 Luna', false],
    ['gpt-6-astra', 'GPT-6 Astra', false], ['gpt-5.6-luna', 'GPT-5.6 Luna', false],
    ['gpt-6.2-sol', 'GPT-6.2 Sol: needs an OpenAI key', true], ['gpt-6.2-astra', 'GPT-6.2 Astra: needs an OpenAI key', true],
  ])
  // A newer model in Codex's list is used at once, and a newer kind of model too.
  writeCatalog([{ slug: 'gpt-6.4-nova', visibility: 'list', priority: 1, supported_reasoning_levels: level('low', 'medium', 'high') }])
  assert.equal((await tiers.resolveModel('codex', 'strongest')).model, 'gpt-6.4-nova')
  assert.equal((await tiers.resolveModel('codex', 'fast')).model, 'gpt-5.6-luna', 'a new kind is no fast model')
  // No list: the built-in table, for ChatGPT without GPT-6.2.
  rmSync(CATALOG)
  const table = await tiers.resolveModel('codex', 'strongest', { how: 'ChatGPT' })
  assert.deepEqual([table.model, table.source], ['gpt-6-astra', 'table'])
  assert.match(table.words, /built-in list of 3 Dec 2026, because Codex's own list \(models_cache\.json\) could not be read/)
  writeCatalog()

  // A saved OpenAI key: OpenAI's list for that key, asked once a day with the key, and only of the stand-in.
  openai.asked.length = 0
  keys.saveKey('openai', OPENAI_KEY, { name: 'work' })
  const k = await tiers.resolveModel('codex', 'strongest')
  assert.deepEqual([k.model, k.source, k.lane, k.note], ['gpt-6.2-sol', 'openai', 'openai-key', null])
  assert.match(k.words, /OpenAI's model list for your key work/)
  assert.equal((await tiers.resolveModel('codex', 'everyday')).model, 'gpt-6.2-astra')
  assert.equal((await tiers.resolveModel('codex', 'fast')).model, 'gpt-5.6-luna')
  assert.equal(openai.asked.length, 1, 'the list is kept a day, not asked at every start')
  assert.deepEqual(openai.asked[0], { url: '/v1/models', auth: `Bearer ${OPENAI_KEY}` })
  const listed = readFileSync(join(process.env.ARETUZA_HOME, 'model-lists.json'), 'utf8')
  assert.ok(!listed.includes(OPENAI_KEY) && listed.includes('gpt-6.2-sol'), 'the kept list holds model names, never the key')
  assert.ok(!(await tiers.available('codex')).models.some((m) => /realtime|embedding|2026|o9/.test(m.value)), 'only models for coding, without dated copies')
  // The agent's own sign-in is still a choice, with Codex's list.
  assert.equal((await tiers.resolveModel('codex', 'strongest', { account: 'own' })).model, 'gpt-6-astra')
  // A key OpenAI refuses: the table, with all of GPT-6.2, and the reason.
  keys.saveKey('openai', 'sk-proj-MADEUPotherOTHERother0123456789', { name: 'other' })
  const bad = await tiers.resolveModel('codex', 'strongest', { account: 'other' })
  assert.deepEqual([bad.model, bad.source], ['gpt-6.2-sol', 'table'])
  assert.match(bad.words, /OpenAI refused the key/)
  keys.removeKey('openai', 'other'); keys.removeKey('openai', 'work')

  // Claude Code: its own names. Antigravity CLI: what agy lists, else the table.
  assert.deepEqual((await Promise.all(['strongest', 'everyday', 'fast'].map((t) => tiers.resolveModel('claude', t)))).map((r) => r.model), ['opus', 'sonnet', 'haiku'])
  assert.deepEqual([(await tiers.resolveModel('gemini', 'strongest')).model, (await tiers.resolveModel('gemini', 'strongest')).source], ['gemini-4-hydrogen', 'agy'])
  use(CLAUDE_ONLY)
  assert.equal((await tiers.resolveModel('gemini', 'strongest')).model, 'gemini-4-carbon', 'without agy, the table')
  use(ALL)
  // A fixed model stays as it is.
  assert.deepEqual([(await tiers.resolveModel('codex', 'gpt-5.6-terra')).model, (await tiers.resolveModel('codex', 'gpt-5.6-terra')).source], ['gpt-5.6-terra', 'fixed'])
})

test('pinned models keep what a tier meant, and the board says in one line when a newer model came', async () => {
  use(ALL)
  noKeys()
  writeCatalog()
  tiers.setModelMode('newest')
  // A start notes its model; a newer one in the list since then gets one line.
  const r = await ui.startAgent({ agent: 'codex', cwd: proj, model: 'strongest', prompt: 'Go' })
  assert.equal(r.model, 'gpt-6-astra')
  assert.deepEqual((await tiers.tiersView({ how: { codex: 'ChatGPT' } })).newer, [])
  writeCatalog([{ slug: 'gpt-6.3-sol', visibility: 'list', priority: 1 }])
  const v = await tiers.tiersView({ how: { codex: 'ChatGPT' } })
  assert.ok(v.newer.includes('Strongest on Codex is GPT-6.3 Sol now; the last start used GPT-6 Astra.'), v.newer.join(' | '))
  assert.ok(!v.newer.some((l) => /Fast|Claude Code/.test(l)), 'only the tiers that changed')
  const codex = v.lanes.find((l) => l.lane === 'codex')
  assert.deepEqual(codex.tiers.map((t) => t.model), ['gpt-6.3-sol', 'gpt-6.3-sol', 'gpt-5.6-luna'])
  // Pinned: each tier keeps what it meant at its first use after the pin, also when a newer model comes.
  writeCatalog()
  tiers.setModelMode('pinned')
  assert.equal((await tiers.resolveModel('codex', 'strongest')).model, 'gpt-6-astra')
  assert.equal((await tiers.resolveModel('claude', 'strongest')).model, 'claude-opus-5-5', 'a pin on Claude Code is its full name')
  writeCatalog([{ slug: 'gpt-6.3-sol', visibility: 'list', priority: 1 }])
  const pinned = await tiers.resolveModel('codex', 'strongest')
  assert.deepEqual([pinned.model, pinned.source], ['gpt-6-astra', 'pinned'])
  assert.ok((await tiers.tiersView()).newer.includes('A newer model came for strongest on Codex: GPT-6.3 Sol. You pinned GPT-6 Astra.'))
  tiers.setModelMode('newest')
  assert.equal((await tiers.resolveModel('codex', 'strongest')).model, 'gpt-6.3-sol')
  writeCatalog()

  // The page: what each tier means, the setting, and no key.
  keys.saveKey('openai', OPENAI_KEY, { name: 'work' })
  const { server, url } = await ui.startUi({ port: 0, open: false, log: false })
  try {
    const m = await (await fetch(url + 'api/models')).text()
    assert.ok(!m.includes(OPENAI_KEY))
    const j = JSON.parse(m)
    assert.equal(j.mode, 'newest')
    assert.deepEqual(j.lanes.map((l) => l.lane), ['claude', 'codex', 'openai-key', 'gemini'])
    const set = await (await fetch(url + 'api/models/mode', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'pinned' }) })).json()
    assert.equal(set.mode, 'pinned')
    assert.equal((await fetch(url + 'api/models/mode', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode: 'sometimes' }) })).status, 400)
    const a = await (await fetch(url + 'api/agents')).json()
    assert.deepEqual(a.pickers.codex.slice(0, 3).map((o) => o.value), ['strongest', 'everyday', 'fast'])
  } finally { server.close(); tiers.setModelMode('newest'); keys.removeKey('openai', 'work') }

  // The command line: each agent and tier, with where it came from.
  const cli = join(import.meta.dirname, '..', 'cli', 'aretuza.mjs')
  const out = execFileSync(process.execPath, [cli, 'models', 'tiers'], { encoding: 'utf8', env: process.env })
  assert.match(out, /^Models: always the newest \(the default\)/)
  assert.match(out, /Codex, from Codex's own list for your ChatGPT sign-in:\n {2}Strongest {2}gpt-6-astra +GPT-6 Astra\. GPT-6\.2 Sol and GPT-6\.2 Astra need an OpenAI key/)
  assert.match(out, /Antigravity CLI, from agy models:\n {2}Strongest {2}gemini-4-hydrogen/)
  assert.match(out, /Claude Code, Claude Code's own names, which always mean its newest model:\n {2}Strongest {2}opus/)
  assert.match(execFileSync(process.execPath, [cli, 'models', 'tiers', 'pinned'], { encoding: 'utf8', env: process.env }), /^Pinned: each tier keeps/)
  tiers.setModelMode('newest')
  // The spend report keeps its name.
  assert.match(execFileSync(process.execPath, [cli, 'models'], { encoding: 'utf8', env: process.env }), /No model calls in the last 30 days/)
})

test('Summon resolves a class\'s tier with the account it runs on, and refuses a model the sign-in refuses', async () => {
  use(ALL)
  noKeys()
  writeCatalog()
  const judge = await plan({ class: 'judge', inputs: INPUTS.judge, agent: 'codex' })
  assert.equal(judge.pick.model, 'gpt-6-astra')
  assert.match(judge.view.modelReason, /runs on the newest strongest model, GPT-6 Astra, from Codex's own list for your ChatGPT sign-in/)
  assert.ok(judge.view.warnings.some((w) => /GPT-6\.2 Sol and GPT-6\.2 Astra need an OpenAI key: Codex with its own sign-in cannot use them, so the Judge runs on GPT-6 Astra/.test(w)))
  assert.equal(judge.view.modelChoice, 'strongest')
  assert.ok(judge.view.models.find((m) => m.value === 'gpt-6.2-sol').disabled)
  await assert.rejects(plan({ class: 'judge', inputs: INPUTS.judge, agent: 'codex', model: 'gpt-6.2-astra' }), /GPT-6\.2 Astra needs an OpenAI key/)
  // With an OpenAI key, GPT-6.2 is the strongest, and the model the Judge is told it runs on.
  keys.saveKey('openai', OPENAI_KEY, { name: 'work' })
  try {
    const k = await plan({ class: 'judge', inputs: INPUTS.judge, agent: 'codex' })
    assert.equal(k.pick.model, 'gpt-6.2-sol')
    assert.ok(k.firstPrompt.includes('You run on gpt-6.2-sol.'))
    assert.equal(k.view.account, 'work')
    assert.deepEqual(k.view.accounts.map((a) => a.value), ['work', 'own'])
    assert.ok(k.view.command.includes('OPENAI_API_KEY="$(cat ') && k.view.command.includes('openai:work'))
    // The person picks Codex's own sign-in: no key, and Codex's own list.
    const own = await plan({ class: 'judge', inputs: INPUTS.judge, agent: 'codex', account: 'own' })
    assert.equal(own.pick.model, 'gpt-6-astra')
    assert.ok(!own.view.command.includes('OPENAI_API_KEY') && own.view.key === null)
    // A Scout is fast; Claude Code takes its own name for the newest Haiku; the class's effort fits the model.
    const scout = await plan({ class: 'scout', inputs: INPUTS.scout, agent: 'claude' })
    assert.deepEqual([scout.pick.model, scout.effort], ['haiku', null])
    const enricher = await plan({ class: 'enricher', inputs: INPUTS.enricher, agent: 'gemini' })
    assert.equal(enricher.args[1], 'gemini-4-hydrogen-high')
  } finally { keys.removeKey('openai', 'work') }
})

// ---- several keys per provider (keys.mjs)
test('a provider keeps several keys, each with a name, one the default; a key from before names becomes Default', async () => {
  use(ALL)
  const WORK = 'sk-ant-oat01-MADEUPworkWORKwork0123456789abcd', HOME_ = 'sk-ant-oat01-MADEUPhomeHOMEhome0123456789efgh', API = 'sk-ant-api03-MADEUPapiAPIapi0123456789ijkl'
  for (const p of keys.PROVIDER_IDS) for (const n of keys.keyNames(p)) keys.removeKey(p, n)
  // A keys.json and a key file from before names: one Claude key, kept under the account "claude".
  mkdirSync(join(process.env.ARETUZA_HOME, 'keys'), { recursive: true })
  writeFileSync(join(process.env.ARETUZA_HOME, 'keys', 'claude'), WORK, { mode: 0o600 })
  writeFileSync(join(process.env.ARETUZA_HOME, 'keys.json'), JSON.stringify({ claude: { savedAt: 1764700000000, last4: 'abcd', kind: 'setup-token', env: 'CLAUDE_CODE_OAUTH_TOKEN' } }))
  const old = keys.listKeys().find((k) => k.provider === 'claude')
  assert.deepEqual(old.keys.map((k) => [k.name, k.default, k.last4]), [['Default', true, 'abcd']])
  assert.equal(keys.keyEnv('claude').CLAUDE_CODE_OAUTH_TOKEN, `$(cat '${join(process.env.ARETUZA_HOME, 'keys', 'claude')}' 2>/dev/null)`, 'it stays where it was kept')

  // Two more subscriptions and an API key, each under its own name.
  keys.saveKey('claude', HOME_, { name: 'home' })
  keys.saveKey('claude', API, { name: 'api' })
  assert.deepEqual(keys.keyNames('claude'), ['Default', 'home', 'api'])
  assert.equal(keys.keyEntry('claude').name, 'Default', 'the first key stays the default')
  assert.deepEqual([keys.keyEntry('claude', 'api').env, keys.keyEntry('claude', 'home').env], ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN'])
  assert.throws(() => keys.saveKey('claude', API, { name: 'two words' }), /letters, digits/)
  assert.throws(() => keys.saveKey('claude', API, { name: 'own' }), /own sign-in/)
  assert.throws(() => keys.removeKey('claude'), /Claude has 3 keys: Default, home, api\. Name the one to remove\./)
  keys.setDefaultKey('claude', 'home')
  assert.equal(keys.keyEntry('claude').name, 'home')
  assert.throws(() => keys.setDefaultKey('claude', 'nobody'), /no Claude key named "nobody"/)
  assert.ok(!readFileSync(join(process.env.ARETUZA_HOME, 'keys.json'), 'utf8').match(/MADEUP/), 'keys.json holds no key')

  // A start on a named key: its variable reads that key's file; "own" reads none; an unknown name is refused.
  const s = await ui.startAgent({ agent: 'claude', cwd: proj, prompt: 'Go', account: 'api' })
  assert.ok(s.command.includes(`ANTHROPIC_API_KEY="$(cat '${join(process.env.ARETUZA_HOME, 'keys', 'claude:api')}' 2>/dev/null)" claude --session-id ${s.sessionId} `))
  assert.equal(s.account, 'api')
  assert.ok(!s.command.includes(API))
  const d = await ui.startAgent({ agent: 'claude', cwd: proj, prompt: 'Go' })
  assert.ok(d.command.includes('claude:home') && d.account === 'home', 'no account picked: the default')
  const own = await ui.startAgent({ agent: 'claude', cwd: proj, prompt: 'Go', account: 'own' })
  assert.ok(!own.command.includes('CLAUDE_CODE_OAUTH_TOKEN') && !own.command.includes('ANTHROPIC_API_KEY') && own.account === null)
  await assert.rejects(ui.startAgent({ agent: 'claude', cwd: proj, prompt: 'Go', account: 'nobody' }), /There is no Claude key named "nobody"\. The saved ones: home, Default, api\./)
  // The board knows which account a session it started runs on, by the id it gave it, and Resume keeps it.
  ui.forgetStarts()
  assert.equal(ui.accountOfSession({ id: s.sessionId, agent: 'Claude Code' }), 'api')
  assert.equal(ui.accountOfSession({ id: own.sessionId, agent: 'Claude Code' }), 'own')
  const again = ui.resumePlan({ id: s.sessionId, agent: 'Claude Code' })
  assert.deepEqual([again.account, Object.keys(again.env)], ['api', ['ANTHROPIC_API_KEY']])
  assert.ok(again.env.ANTHROPIC_API_KEY.includes('claude:api'))
  assert.deepEqual(Object.keys(ui.resumePlan({ id: own.sessionId, agent: 'Claude Code' }).env), [], 'its own sign-in stays its own')
  // A key that is gone: Resume starts on the default, and says so.
  keys.removeKey('claude', 'api')
  const gone = ui.resumePlan({ id: s.sessionId, agent: 'Claude Code' })
  assert.equal(gone.account, 'home')
  assert.match(gone.note, /The key "api" it ran on is no longer saved, so it starts on your default key "home"\./)

  // A Codex session the board started plainly: known by its folder and the time its process started.
  keys.saveKey('openai', OPENAI_KEY, { name: 'team' })
  const x = await ui.startAgent({ agent: 'codex', cwd: proj, prompt: 'Go', account: 'team' })
  assert.ok(x.command.includes('openai:team'))
  ui.forgetStarts()
  const procs = new Map([[4242, { pid: 4242, started: Date.now(), command: 'codex -C x' }], [4343, { pid: 4343, started: Date.now() - 3600e3, command: 'codex' }]])
  assert.equal(ui.accountOfSession({ id: 'codex-4242', agent: 'Codex', pid: 4242, cwd: proj }, procs), 'team')
  assert.equal(ui.accountOfSession({ id: 'codex-4343', agent: 'Codex', pid: 4343, cwd: proj }, procs), null, 'a Codex started an hour before is not the one the board started')
  // A class session keeps its account in its record; the card and Resume read it from there.
  const r = await ui.summon({ class: 'judge', dir: proj, inputs: INPUTS.judge, agent: 'codex', account: 'team' })
  assert.equal(r.account, 'team')
  assert.equal(classes.classRecords()[r.sessionId].account, 'team')
  assert.equal(ui.accountOfSession({ id: 'codex-9', recordId: r.sessionId, agent: 'Codex' }), 'team')

  // The page lists several keys, makes one the default, removes one by its name, and never sends a key back.
  const { server, url } = await ui.startUi({ port: 0, open: false, log: false })
  try {
    const post = async (path, b) => { const res = await fetch(url + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }); const t = await res.text(); for (const k of [WORK, HOME_, API, OPENAI_KEY]) assert.ok(!t.includes(k)); return { status: res.status, j: JSON.parse(t) } }
    const added = await post('api/keys/add', { provider: 'claude', name: 'team-2', key: API })
    assert.deepEqual(added.j.keys.find((k) => k.provider === 'claude').keys.map((k) => k.name), ['home', 'Default', 'team-2'])
    const def = await post('api/keys/default', { provider: 'claude', name: 'team-2' })
    assert.equal(def.j.keys.find((k) => k.provider === 'claude').default, 'team-2')
    assert.equal((await post('api/keys/add', { provider: 'claude', name: 'bad name', key: API })).status, 400)
    const removed = await post('api/keys/remove', { provider: 'claude', name: 'team-2' })
    assert.equal(removed.j.keys.find((k) => k.provider === 'claude').default, 'Default', 'the oldest key left becomes the default')
    const page = await (await fetch(url + 'api/settings')).text()
    for (const k of [WORK, HOME_, API, OPENAI_KEY]) assert.ok(!page.includes(k))
  } finally { server.close() }

  // The command line: add with a name, list, default, remove by name.
  const cli = join(import.meta.dirname, '..', 'cli', 'aretuza.mjs')
  const add = spawnSync(process.execPath, [cli, 'keys', 'add', 'claude', '--name', 'personal'], { input: HOME_, encoding: 'utf8', env: process.env })
  assert.equal(add.status, 0, add.stderr)
  assert.match(add.stdout, /^Saved the Claude key "personal" \(subscription \(setup-token\)\), ending in efgh/)
  assert.match(add.stdout, /--account personal/)
  const listed = execFileSync(process.execPath, [cli, 'keys'], { encoding: 'utf8', env: process.env })
  assert.match(listed, /claude {2}Default \(default\): subscription \(setup-token\), ending in abcd/)
  assert.match(listed, /claude {2}personal: subscription \(setup-token\), ending in efgh/)
  assert.match(listed, /run claude setup-token and sign in with that subscription's account/)
  for (const k of [WORK, HOME_, API, OPENAI_KEY]) assert.ok(!listed.includes(k))
  assert.match(execFileSync(process.execPath, [cli, 'keys', 'default', 'claude', 'personal'], { encoding: 'utf8', env: process.env }), /"personal" is the default now/)
  assert.match(execFileSync(process.execPath, [cli, 'keys', 'remove', 'claude', 'personal'], { encoding: 'utf8', env: process.env }), /Deleted the Claude key "personal"\. Sessions you start with Claude Code use the key "(Default|home)" now\./)
  for (const p of keys.PROVIDER_IDS) for (const n of keys.keyNames(p)) keys.removeKey(p, n)
  assert.ok(!readdirSync(join(process.env.ARETUZA_HOME, 'keys')).length, 'every key file is gone')
})
