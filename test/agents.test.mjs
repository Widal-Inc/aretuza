// Tests for the choice of agent when a session starts (Claude Code, Codex, Antigravity CLI), the keys of the
// model providers, and the sign-in values that a class session of Claude Code gets. No real agent is ever
// asked or started: the board looks for claude, codex and agy only in folders of made-up programs that answer
// "auth status" and "login status" and nothing else, and every launch is a dry run that builds the command
// and opens no tab. Keys go to files in a made-up tool folder, never to the keychain. Run: node --test
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync } from 'node:fs'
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

// Folders of made-up agents. Each program answers its sign-in question and exits 1 for anything else.
const CLAUDE_IN = '#!/bin/sh\nif [ "$1" = auth ] && [ "$2" = status ]; then echo \'{"loggedIn":true,"authMethod":"claude.ai","apiProvider":"firstParty"}\'; exit 0; fi\nexit 1\n'
const CLAUDE_OUT = '#!/bin/sh\nif [ "$1" = auth ] && [ "$2" = status ]; then echo \'{"loggedIn":false}\'; exit 1; fi\nexit 1\n'
const CODEX_IN = '#!/bin/sh\nif [ "$1" = login ] && [ "$2" = status ]; then echo "Logged in using ChatGPT"; exit 0; fi\nexit 1\n'
const CODEX_OUT = '#!/bin/sh\nif [ "$1" = login ] && [ "$2" = status ]; then echo "Not logged in" >&2; exit 1; fi\nexit 1\n'
const AGY = '#!/bin/sh\nexit 1\n'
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
const ui = await import('../src/ui.mjs')
const use = (path) => { process.env.ARETUZA_AGENT_PATH = path; agents.forgetStatus() }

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
    assert.deepEqual(x.args.slice(0, 4), ['-C', proj, '-m', cx.model])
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
    assert.match(g.args[1], /^gemini-4-(neon|hydrogen|carbon)-(low|medium|high|xhigh)$/)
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
  assert.deepEqual(v.models.map(([m]) => m), ['haiku', 'sonnet', 'opus', 'fable'])
  const b = (await plan({ class: 'builder', inputs: INPUTS.builder, agent: 'gemini' })).view
  assert.equal(b.agentName, 'Antigravity CLI')
  assert.deepEqual(b.models.map(([m]) => m), ['gemini-4-neon', 'gemini-4-hydrogen', 'gemini-4-carbon'])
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
  await assert.rejects(ui.summon({ class: 'builder', dir: proj, inputs: INPUTS.builder, agent: 'codex' }), /Codex is not signed in \(not signed in\)\. Run codex login in a terminal, or save an OpenAI key with: aretuza keys add openai/)
  use(CLAUDE_SIGNED_OUT)
  await assert.rejects(ui.startAgent({ agent: 'claude', cwd: proj, prompt: 'Go' }), /Claude Code is not signed in .*aretuza keys add claude/)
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
  assert.match(c.command, /&& claude --model sonnet --effort low "\$p"$/)
  const x = await ui.startAgent({ agent: 'codex', cwd: proj, model: 'gpt-6.2-sol', effort: 'xhigh', prompt: 'Go' })
  assert.ok(x.command.endsWith(`codex -C ${proj} -m gpt-6.2-sol -c 'model_reasoning_effort="xhigh"' "$p"`))
  const g = await ui.startAgent({ agent: 'gemini', cwd: proj, model: 'hydrogen', effort: 'high', prompt: 'Go' })
  assert.ok(g.command.endsWith('agy --model gemini-4-hydrogen-high "--prompt-interactive=$p"'))
  assert.equal((await ui.startAgent({ agent: 'gemini', cwd: proj, prompt: 'Go' })).model, 'gemini-4-neon-medium', 'Neon at medium when nothing is picked')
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
  const file = join(process.env.ARETUZA_HOME, 'keys', 'claude')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(statSync(join(process.env.ARETUZA_HOME, 'keys')).mode & 0o777, 0o700)
  assert.equal(keys.saveKey('claude', 'sk-ant-api03-MADEUPmadeupMADEUPmadeup0123456789').env, 'ANTHROPIC_API_KEY')
  keys.saveKey('claude', SECRET)

  // The tab reads the key where the agent starts: its variable is in front of the program, the key is not.
  const s = await ui.startAgent({ agent: 'claude', cwd: proj, prompt: 'Go' })
  assert.ok(!s.command.includes(SECRET))
  assert.ok(s.command.includes(`CLAUDE_CODE_OAUTH_TOKEN="$(cat '${file}' 2>/dev/null)" claude "$p"`))
  const p = await plan({ class: 'scout', inputs: INPUTS.scout })
  assert.ok(!JSON.stringify(p.view).includes(SECRET) && !p.view.command.includes(SECRET))
  assert.equal(p.view.key.last4, '6789')
  // The same in the keychain, the way the tab would read it on a Mac.
  assert.deepEqual(Object.keys(keys.keyEnv('claude')), ['CLAUDE_CODE_OAUTH_TOKEN'])

  // Codex with a saved key reads it through a provider of its own; Antigravity CLI through modelProvider.
  const OPENAI = 'sk-proj-MADEUPmadeupMADEUP0123456789wxyz', GEMINI = 'AIzaMADEUPmadeupMADEUPmadeup0123456789'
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
    assert.ok(!added.includes(GEMINI) && JSON.parse(added).keys.find((k) => k.provider === 'gemini').last4 === '6789')
    const settings = await (await fetch(url + 'api/settings')).text()
    for (const k of [SECRET, OPENAI, GEMINI]) assert.ok(!settings.includes(k))
    const agentsNow = await (await fetch(url + 'api/agents')).text()
    for (const k of [SECRET, OPENAI, GEMINI]) assert.ok(!agentsNow.includes(k))
    const bad = await post('api/keys/add', { provider: 'openai', key: 'sk-short' })
    assert.equal(bad.status, 400)
    assert.ok(!(await bad.text()).includes('sk-short'))
    const removed = await (await post('api/keys/remove', { provider: 'gemini' })).json()
    assert.equal(removed.keys.find((k) => k.provider === 'gemini').saved, false)
    assert.ok(!existsSync(join(process.env.ARETUZA_HOME, 'keys', 'gemini')))
  } finally { server.close() }

  // The command line: `aretuza keys add` reads the key from stdin and prints only its last 4 characters.
  const cli = join(import.meta.dirname, '..', 'cli', 'aretuza.mjs')
  const added = spawnSync(process.execPath, [cli, 'keys', 'add', 'gemini'], { input: GEMINI, encoding: 'utf8', env: process.env })
  assert.equal(added.status, 0, added.stderr)
  assert.ok(!added.stdout.includes(GEMINI) && added.stdout.includes('ending in 6789'))
  const listed = execFileSync(process.execPath, [cli, 'keys'], { encoding: 'utf8', env: process.env })
  for (const k of [SECRET, OPENAI, GEMINI]) assert.ok(!listed.includes(k))
  assert.match(listed, /claude {2}setup-token, ending in 6789/)
  const wrong = spawnSync(process.execPath, [cli, 'keys', 'add', 'openai'], { input: 'not-a-key-at-all', encoding: 'utf8', env: process.env })
  assert.notEqual(wrong.status, 0)
  assert.ok(!`${wrong.stdout}${wrong.stderr}`.includes('not-a-key-at-all'))
  // No file in the tool folder holds a key, other than each key's own file.
  const holders = []
  const walk = (d) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if ([SECRET, OPENAI, GEMINI].some((k) => readFileSync(p, 'utf8').includes(k))) holders.push(p.slice(process.env.ARETUZA_HOME.length + 1)) } }
  walk(process.env.ARETUZA_HOME)
  assert.deepEqual(holders.sort(), ['keys/claude', 'keys/gemini', 'keys/openai'])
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
  assert.deepEqual(g.args.slice(0, 6), ['--conversation', conv, '--model', 'gemini-4-neon-medium', '--mode', 'accept-edits'])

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
