// A stage of the benchmark on public task sets (bench/harbor-stage.mjs): blocks, the ledger, the stop
// rules, the status file, the Harbor commands and the order they run in. Nothing here starts Harbor or
// Docker: the loop of the stage runs on a made-up Harbor that writes made-up trial folders.
import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { blocksOf, capSteps, capStop, checkApproval, checkBeforeSession, checkCheckout, checkCodexWidalCode, checkEnv, checkHeld, checkWidalCode, claimRun, codexBlockCheck, codexWidalSetups, cleanDisk, commandsOf, DISK_CLEANUP, diskUsed, DockerNotReady, dockerReady, groupsOf, heldFile, holdStop, KEY_NAME, KEY_VARIABLE, ledgerOf, MADE_UP_KEY, openTrials, perSet, planOf, runStage, runsSetup, runWithRetry, shuffled, StageRefused, stageOf, statusOf, stopRule, togetherOf, widalConnects, widalSetups } from '../bench/harbor-stage.mjs'
import { readRecords, WIDAL_NOT_CONNECTED } from '../bench/harbor.mjs'
import { codexTrial, limitOf } from '../bench/codex-trials.mjs'
import { codexKeeps } from '../src/actions.mjs'

const dir = mkdtempSync(join(tmpdir(), 'widal-code-bench-stage-test-'))
const tasks = Array.from({ length: 7 }, (_, i) => ({ dataset: i < 4 ? 'org/set-a' : 'org/set-b', task: `org/task-${i}` }))
const base = {
  name: 'pilot',
  out: join(dir, 'out'),
  jobs: join(dir, 'jobs'),
  setupsFile: '/x/setups.json',
  claudeCode: '2.1.330',
  cap: 100,
  providerCaps: { api: 1500, bedrock: 1500 },
  commands: { api: ['/x/with-key.sh', '/x/harbor.sh'], bedrock: ['/x/harbor.sh'] },
  env: { bedrock: { CLAUDE_CODE_USE_BEDROCK: '1' } },
  setups: [
    { id: 'baseline', model: 'anthropic/claude-sonnet-5-5', provider: 'api' },
    { id: 'tool', model: 'anthropic/claude-sonnet-5-5', provider: 'api' },
  ],
  tasks,
  blockSize: 3,
  seed: 7,
}
const record = (over) => ({ stage: 'pilot', provider: 'api', setup: 'baseline', arm: 'baseline', task: 'org/task-0', rep: 1, cost: 1, closed: true, error: null, harnessError: null, ...over })

test('the shuffle and the blocks are fixed by the seed', () => {
  const a = shuffled(tasks, 7)
  assert.deepEqual(a, shuffled(tasks, 7))
  assert.notDeepEqual(a, shuffled(tasks, 8))
  assert.deepEqual([...a].sort((x, y) => x.task.localeCompare(y.task)), tasks)
  const blocks = blocksOf(tasks, 3, 7)
  assert.deepEqual(blocks.map((b) => b.length), [3, 3, 1])
})

test('a stage file is checked and filled in', () => {
  const s = stageOf(base)
  assert.equal(s.concurrency, 2)
  assert.equal(s.stopAt, 0.9)
  assert.equal(s.reference, 'baseline')
  assert.equal(s.setups[1].arm, 'tool')
  assert.equal(s.setups[1].rep, 1)
  assert.throws(() => stageOf({ ...base, cap: 0 }), /cap/)
  assert.throws(() => stageOf({ ...base, setups: [{ id: 'x', model: 'm', provider: 'other' }] }), /command for the provider "other"/)
  assert.throws(() => stageOf({ ...base, setups: [base.setups[0], { ...base.setups[1], provider: 'bedrock' }] }), /same provider/)
})

test('the ledger adds up the reported cost per provider and per stage', () => {
  const l = ledgerOf([record({ cost: 2 }), record({ provider: 'bedrock', cost: 3 }), record({ stage: 'main', cost: 4 }), record({ cost: null })])
  assert.equal(l.total, 9)
  assert.deepEqual(l.providers, { api: 6, bedrock: 3 })
  assert.deepEqual(l.stages, { pilot: 5, main: 4 })
})

test('the stage stops at 90% of its cap or of a provider\'s cap', () => {
  const s = stageOf(base)
  assert.equal(stopRule([record({ cost: 89 })], s, { blocksDone: 1 }).stop, false)
  assert.match(stopRule([record({ cost: 90 })], s, { blocksDone: 1 }).why, /the stage spent \$90\.00/)
  const other = [record({ stage: 'fable', cost: 1350 })]
  assert.match(stopRule(other, s, { blocksDone: 1 }).why, /provider "api"/)
})

test('before a block, the stage stops when that block would take it over its cap at its mean cost so far', () => {
  const s = stageOf(base)
  // Three trials at $20 each: $60 spent, $20 a trial. A next block of 2 trials ends at $100, which is
  // the cap and not over it; 3 trials would end at $120.
  const three = [0, 1, 2].map((i) => record({ task: `org/task-${i}`, cost: 20 }))
  assert.equal(stopRule(three, s, { blocksDone: 1, nextTrials: 2 }).stop, false)
  assert.match(stopRule(three, s, { blocksDone: 1, nextTrials: 3 }).why, /the 3 trials of the next block, at \$20\.00 a trial so far, would take the stage to about \$120\.00, over its cap of \$100/)
  // A trial that ended on an error of the harness is run again: its cost counts as spent, but it is no
  // trial of the mean. $60 over two trials is $30 a trial, so 2 more end at $120.
  const failed = [record({ task: 'org/task-0', cost: 20, harnessError: 'EnvironmentStartError' }), ...three.slice(1)]
  assert.match(stopRule(failed, s, { blocksDone: 1, nextTrials: 2 }).why, /at \$30\.00 a trial so far, would take the stage to about \$120\.00/)
  // After a block, and with nothing spent yet, there is no forecast.
  assert.equal(stopRule(three, s, { blocksDone: 1, lastBlock: three }).stop, false)
  assert.equal(stopRule([], s, { blocksDone: 0, nextTrials: 50 }).stop, false)
  // The provider's cap is forecast the same way, with the spend of other stages in it: $150 of another
  // stage and $10 of this one, then 5 trials at $10 end at $210 for the provider, over its $200.
  const low = stageOf({ ...base, providerCaps: { api: 200, bedrock: 1500 } })
  const other = [record({ stage: 'main', cost: 150 }), record({ task: 'org/task-1', cost: 10 })]
  assert.equal(stopRule(other, low, { blocksDone: 1, nextTrials: 4 }).stop, false)
  assert.match(stopRule(other, low, { blocksDone: 1, nextTrials: 5 }).why, /would take the provider "api" to about \$210\.00, over its cap of \$200/)
})

test('the stage stops when too many trials of a block fail in the harness', () => {
  const s = stageOf(base)
  const block = [record({ harnessError: 'EnvironmentStartError', cost: 0 }), record({ task: 'org/task-1' }), record({ task: 'org/task-2' })]
  assert.match(stopRule(block, s, { blocksDone: 1, lastBlock: block }).why, /1 of 3 trials/)
})

test('the safety rule stops a setup that solves far fewer tasks, after two blocks only', () => {
  const s = stageOf(base)
  const records = [
    ...[0, 1, 2, 3].map((i) => record({ task: `org/task-${i}`, cost: 0.1 })),
    ...[0, 1, 2, 3].map((i) => record({ task: `org/task-${i}`, setup: 'tool', arm: 'tool', cost: 0.1, closed: i === 0 })),
  ]
  assert.equal(stopRule(records, s, { blocksDone: 1 }).stop, false)
  assert.match(stopRule(records, s, { blocksDone: 2 }).why, /safety rule/)
})

test('the status shows spend and health, and no solved tasks or cost per setup', () => {
  const s = stageOf(base)
  const text = statusOf([record({ cost: 12.5 }), record({ setup: 'tool', arm: 'tool', cost: 3, error: 'AgentTimeoutError', closed: false })], s, { blocksDone: 1, blocks: 3 })
  assert.match(text, /\| this stage \| \$15\.50 \| \$100\.00 \| 16% \|/)
  assert.match(text, /\| tool \| 1 \| 0 \| 1 \|/)
  assert.doesNotMatch(text, /solved \|/i)
  assert.doesNotMatch(text, /\$12\.50/)
})

test('the Harbor commands of a block, one per task set, without the tasks already done', () => {
  const s = stageOf(base)
  const block = [tasks[0], tasks[1], tasks[5]]
  const [a, b] = commandsOf(s, s.setups[0], block, 1)
  assert.equal(a.program, '/x/with-key.sh')
  assert.deepEqual(a.args.slice(0, 4), ['/x/harbor.sh', 'run', '-d', 'org/set-a'])
  assert.deepEqual(a.tasks, ['org/task-0', 'org/task-1'])
  assert.ok(a.args.includes('*task-0') && a.args.includes('setup=baseline') && a.args.includes('version=2.1.330'))
  assert.equal(b.tasks.length, 1)
  const bedrock = stageOf({ ...base, setups: base.setups.map((x) => ({ ...x, provider: 'bedrock' })) })
  const [bed] = commandsOf(bedrock, bedrock.setups[1], [tasks[0]], 1)
  assert.equal(bed.program, '/x/harbor.sh')
  assert.ok(bed.args.includes('CLAUDE_CODE_USE_BEDROCK=1'))

  mkdirSync(join(s.out, 'harbor', 'baseline'), { recursive: true })
  writeFileSync(join(s.out, 'harbor', 'baseline', 'org_task-0-r1.json'), JSON.stringify(record({})))
  const [again] = commandsOf(s, s.setups[0], block, 1)
  assert.deepEqual(again.tasks, ['org/task-1'], 'a finished task is not run again')
})

test('task sets that run together each get their trials at a time, a log and a start of their own', () => {
  assert.equal(perSet(20, 8), 8)
  assert.equal(perSet(12, 8), 6)
  assert.equal(perSet(3, 8), 2)
  assert.equal(perSet(1, 8), 1)
  const s = stageOf({ ...base, concurrency: 8, taskSetsTogether: true })
  const commands = commandsOf(s, s.setups[1], tasks, 1)
  const [a, b] = togetherOf(commands, s.concurrency)
  assert.equal(a.args[a.args.indexOf('-n') + 1], '2')
  assert.equal(b.args[b.args.indexOf('-n') + 1], '2')
  assert.equal(commands[0].args[commands[0].args.indexOf('-n') + 1], '8', 'the commands made for one after the other are left as they are')
  assert.equal(a.folder, b.folder)
  assert.notEqual(a.log, b.log)
  assert.deepEqual([a.delay, b.delay], [0, 2500])
})

test('a value ${env:NAME} is read from the environment and masked in logs', async () => {
  const { expand, mask } = await import('../bench/harbor-stage.mjs')
  process.env.BENCH_TEST_SECRET = 'very-secret-value-123'
  assert.equal(expand('${env:BENCH_TEST_SECRET}'), 'very-secret-value-123')
  assert.equal(expand('plain'), 'plain')
  assert.throws(() => expand('${env:BENCH_TEST_MISSING}'), /BENCH_TEST_MISSING/)
  assert.equal(mask('a very-secret-value-123 b sk-proj-abcdefghijklmnop1234 c'), 'a [key] b [key] c')
  // A key of the Gemini API by its shape, and nothing shorter that only starts like one.
  assert.equal(mask('GEMINI_API_KEY=AIzaMadeUpKeyOfATest_0123456789abcdefghi d AIzaShort'), 'GEMINI_API_KEY=[key] d AIzaShort')
  delete process.env.BENCH_TEST_SECRET
})

// A key is never among the variables of a stage's "env": they are on Harbor's command line.

/** A stage that Codex runs, with the command of its provider. */
const codexStage = { ...base, commands: { openai: ['/x/with-openai.sh', '/x/harbor.sh'] }, env: {}, setups: [{ id: 'openai-sol', model: 'openai/gpt-6.2-sol', provider: 'openai', agent: 'codex' }] }
/** The --ae options of a Harbor command, with their values. */
const variablesOf = (args) => args.filter((a, i) => a === '--ae' || args[i - 1] === '--ae')

test('a stage whose env has a key is refused, and the error says to give the key in the environment of the command', () => {
  const refused = (env) => {
    try {
      stageOf({ ...codexStage, env })
    } catch (error) {
      return error.message
    }
    return null
  }
  assert.equal(
    refused({ openai: { OPENAI_API_KEY: '${env:OPENAI_API_KEY}' } }),
    'The stage\'s "env" for the provider "openai" has the variable OPENAI_API_KEY, which holds a key by its name. ' +
      'The variables of "env" are put on Harbor\'s command line (--ae), where the process list of the machine shows them. ' +
      'Give the key in the environment of the command instead: the first program of "commands" for this provider can be a script that exports the key and then starts Harbor, as /opt/bench/with-key.sh does for the Anthropic key. ' +
      'The agent reads the key from that environment and gives it to the container in a file.',
  )
  // Every name that says key, in any case of letters, and also when the key itself is written into the file.
  for (const name of ['CODEX_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'client_secret', 'DB_PASSWORD', 'SERVICE_CREDENTIALS']) assert.match(refused({ openai: { [name]: 'made-up-value' } }), new RegExp(`has the variable ${name}, which holds a key by its name`))
  // A value that is read from a variable with such a name, under a name that does not say key.
  assert.match(refused({ openai: { SIGN_IN: '${env:OPENAI_API_KEY}' } }), /has the variable SIGN_IN with the value of OPENAI_API_KEY, which holds a key by its name/)
  // The variables of a provider that no setup of the stage uses are checked too.
  assert.match(refused({ bedrock: { CLAUDE_CODE_USE_BEDROCK: '1' }, other: { A_TOKEN: 'made-up-value' } }), /for the provider "other" has the variable A_TOKEN/)
  assert.throws(() => checkEnv({ api: { ANTHROPIC_API_KEY: 'made-up-value' } }), /provider "api" has the variable ANTHROPIC_API_KEY/)
})

test('a stage whose env has no key runs as before', () => {
  // The variables go to Harbor with --ae, in the order of the stage file. (An earlier test wrote a record
  // of the first setup, so these commands are those of the second.)
  const bedrock = stageOf({ ...base, env: { bedrock: { CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'us-west-2' } }, setups: base.setups.map((x) => ({ ...x, provider: 'bedrock' })) })
  assert.deepEqual(variablesOf(commandsOf(bedrock, bedrock.setups[1], [tasks[2]], 1)[0].args), ['--ae', 'CLAUDE_CODE_USE_BEDROCK=1', '--ae', 'AWS_REGION=us-west-2'])
  // A stage with an empty env, with none, or with variables of another provider only gives Harbor none.
  const { env, ...noEnv } = base
  for (const stage of [stageOf(base), stageOf(noEnv), stageOf({ ...base, env: {} })]) assert.deepEqual(variablesOf(commandsOf(stage, stage.setups[1], [tasks[2]], 1)[0].args), [])
  assert.deepEqual(stageOf(noEnv).env, {})
  assert.deepEqual(stageOf(base).env, env)
  // A value ${env:NAME} of a variable that holds no key is still read from the runner's environment.
  process.env.BENCH_TEST_REGION = 'made-up-region'
  const read = stageOf({ ...base, env: { api: { BENCH_REGION: '${env:BENCH_TEST_REGION}' } } })
  assert.deepEqual(variablesOf(commandsOf(read, read.setups[1], [tasks[2]], 1)[0].args), ['--ae', 'BENCH_REGION=made-up-region'])
  delete process.env.BENCH_TEST_REGION
  checkEnv({})
  checkEnv(undefined)
})

test('the stage runner and the agents find a key by the same names', () => {
  const agent = readFileSync(join(import.meta.dirname, '..', 'bench', 'harbor', 'setup_agent.py'), 'utf8')
  const names = /^KEY_NAME = re\.compile\(r"([^"]+)", re\.IGNORECASE\)$/m.exec(agent)
  assert.ok(names, 'KEY_NAME of bench/harbor/setup_agent.py')
  assert.equal(KEY_NAME.source, names[1])
  assert.equal(KEY_NAME.flags, 'i')
})

test('the key of a Codex stage reaches Harbor in the environment of its command, and is on no command line', async () => {
  const folder = mkdtempSync(join(dir, 'codex-stage-'))
  const key = 'made-up-key-of-the-script-0123456789'
  // The first program of the command is a script that exports the key and runs the rest. The made-up
  // Harbor behind it notes its own command line and the key it finds in its environment.
  writeFileSync(join(folder, 'with-openai.sh'), `#!/bin/sh\nexport OPENAI_API_KEY='${key}'\nexec "$@"\n`)
  writeFileSync(join(folder, 'harbor.sh'), `#!/bin/sh\nprintf '%s\\n' "$0" "$@" > '${join(folder, 'command-line')}'\nprintf '%s' "$OPENAI_API_KEY" > '${join(folder, 'key-in-environment')}'\n`)
  for (const script of ['with-openai.sh', 'harbor.sh']) chmodSync(join(folder, script), 0o755)
  const stage = stageOf({ ...codexStage, out: join(folder, 'out'), jobs: join(folder, 'jobs'), dockerWait: 0, commands: { openai: [join(folder, 'with-openai.sh'), join(folder, 'harbor.sh')] }, tasks: [tasks[0]] })
  const [c] = commandsOf(stage, stage.setups[0], stage.tasks, 1)
  assert.equal(c.program, join(folder, 'with-openai.sh'))
  assert.deepEqual(variablesOf(c.args), [], 'the stage runner gives Harbor no variable on the command line')

  const end = await runStage(stage)
  assert.deepEqual(end, { blocks: 1, blocksDone: 1, stopped: null })
  const line = readFileSync(join(folder, 'command-line'), 'utf8').split('\n')
  assert.equal(line[0], join(folder, 'harbor.sh'))
  assert.ok(line.includes('bench.harbor.codex_setup_agent:CodexSetupAgent') && line.includes('setup=openai-sol'))
  assert.ok(!line.includes('--ae') && !line.join(' ').includes(key), 'the command line of Harbor has no variable and no key')
  assert.equal(readFileSync(join(folder, 'key-in-environment'), 'utf8'), key, 'Harbor finds the key in its environment')
})

test('with "keyNames" the runner reads the provider\'s key by its name from the key store, and the key reaches Harbor in its environment only', async () => {
  const folder = mkdtempSync(join(dir, 'codex-key-name-'))
  const key = 'made-up-key-of-the-store-0123456789'
  const name = '/widal-bench/openai-api-key-2026-11-30'
  // A made-up "aws" that answers for one name, as Parameter Store would, and notes its arguments.
  const bin = join(folder, 'bin')
  mkdirSync(bin)
  writeFileSync(join(bin, 'aws'), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${join(folder, 'aws-args')}'\ncase "$*" in *"--name ${name} "*) printf '%s\\n' '${key}' ;; *) exit 254 ;; esac\n`)
  writeFileSync(join(folder, 'harbor.sh'), `#!/bin/sh\nprintf '%s\\n' "$0" "$@" > '${join(folder, 'command-line')}'\nprintf '%s' "$OPENAI_API_KEY" > '${join(folder, 'key-in-environment')}'\n`)
  for (const script of [join(bin, 'aws'), join(folder, 'harbor.sh')]) chmodSync(script, 0o755)
  const stage = stageOf({ ...codexStage, out: join(folder, 'out'), jobs: join(folder, 'jobs'), dockerWait: 0, commands: { openai: [join(folder, 'harbor.sh')] }, keyNames: { openai: name }, tasks: [tasks[0]] })
  const [c] = commandsOf(stage, stage.setups[0], stage.tasks, 1)
  const script = fileURLToPath(new URL('../bench/with-stored-key.sh', import.meta.url))
  assert.equal(c.program, script)
  assert.deepEqual(c.args.slice(0, 4), ['OPENAI_API_KEY', name, join(folder, 'harbor.sh'), 'run'])
  assert.deepEqual(KEY_VARIABLE, { api: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY', google: 'GEMINI_API_KEY' })

  const path = process.env.PATH
  process.env.PATH = `${bin}:${path}`
  try {
    assert.deepEqual(await runStage(stage), { blocks: 1, blocksDone: 1, stopped: null })
  } finally {
    process.env.PATH = path
  }
  const line = readFileSync(join(folder, 'command-line'), 'utf8')
  assert.ok(line.startsWith(`${join(folder, 'harbor.sh')}\nrun\n`))
  assert.ok(!line.includes(key), 'the command line of Harbor has no key')
  assert.equal(readFileSync(join(folder, 'key-in-environment'), 'utf8'), key, 'Harbor finds the key in its environment')
  assert.ok(!readFileSync(join(folder, 'aws-args'), 'utf8').includes(key), 'the AWS command gets the name, not the key')

  // A name for a provider that has no key variable, or that is not the name of a key, is refused.
  assert.throws(() => stageOf({ ...codexStage, keyNames: { subscription: name } }), /"keyNames" names a key for the provider "subscription"\. It is for the providers api, openai, google\./)
  assert.throws(() => stageOf({ ...codexStage, keyNames: { openai: 'sk-made-up' } }), /which is not the name of a key in the store\. Such a name starts with \//)
})

test('Codex runs its setup with codex_setup_agent.py, and another Harbor agent gets no setup', async () => {
  const { commandsOf, stageOf } = await import('../bench/harbor-stage.mjs')
  const stage = stageOf({
    name: 'x', out: '/tmp/widal-bench-none', jobs: '/tmp/j', setupsFile: '/s.json', claudeCode: '2.1.330', cap: 10,
    commands: { openai: ['/run.sh', '/harbor.sh'] },
    setups: [
      { id: 'openai-sol', model: 'openai/gpt-6.2-sol', provider: 'openai', agent: 'codex' },
      { id: 'aider', model: 'openai/gpt-6.2-sol', provider: 'openai', agent: 'aider' },
    ],
    tasks: [{ dataset: 'd', task: 'd/t1' }],
  })
  const [c] = commandsOf(stage, stage.setups[0], stage.tasks, 1)
  assert.equal(c.args[c.args.indexOf('-a') + 1], 'bench.harbor.codex_setup_agent:CodexSetupAgent')
  assert.ok(c.args.includes('setup=openai-sol'))
  assert.ok(c.args.includes('setups=/s.json'))
  const [other] = commandsOf(stage, stage.setups[1], stage.tasks, 1)
  assert.equal(other.args[other.args.indexOf('-a') + 1], 'aider')
  assert.ok(!other.args.includes('--ak'))
})

test('each setup, also a second run of an arm, gets a job folder of its own', () => {
  const s = stageOf({ ...base, setups: [...base.setups, { id: 'baseline-2', arm: 'baseline', rep: 2, model: 'anthropic/claude-sonnet-5-5', provider: 'api' }] })
  const [one] = commandsOf(s, s.setups[0], [tasks[3]], 1)
  const [two] = commandsOf(s, s.setups[2], [tasks[3]], 1)
  assert.equal(one.folder, join(s.jobs, 'pilot', 'baseline', 'block-1'))
  assert.equal(two.folder, join(s.jobs, 'pilot', 'baseline-2', 'block-1'))
  const i = one.args.indexOf('--agent-setup-timeout-multiplier')
  assert.equal(one.args[i + 1], '5', 'the setup of an agent gets five times Harbor\'s time by default, which is 30 minutes')
  const none = stageOf({ ...base, setupTimeoutMultiplier: 0 })
  assert.ok(!commandsOf(none, none.setups[0], [tasks[3]], 1)[0].args.includes('--agent-setup-timeout-multiplier'))
})

test('the docker of bench/harbor/bin passes commands on and locks only builds', async () => {
  const { execFileSync } = await import('node:child_process')
  const { chmodSync } = await import('node:fs')
  const fake = mkdtempSync(join(tmpdir(), 'widal-code-fake-docker-'))
  writeFileSync(join(fake, 'docker'), '#!/bin/sh\necho "real $*"\n')
  chmodSync(join(fake, 'docker'), 0o755)
  const bin = join(import.meta.dirname, '..', 'bench', 'harbor', 'bin')
  const env = { ...process.env, PATH: `${bin}:${fake}:/usr/bin:/bin`, TMPDIR: fake }
  const run = (...args) => execFileSync(join(bin, 'docker'), args, { env, encoding: 'utf8' }).trim()
  assert.equal(run('ps', '-q'), 'real ps -q')
  assert.equal(run('compose', '--project-name', 'p', '--project-directory', '/x/task', 'build'), 'real compose --project-name p --project-directory /x/task build')
  assert.equal(run('compose', '--project-directory', '/x/task', 'up', '-d'), 'real compose --project-directory /x/task up -d')
})

// The loop of a stage, on a made-up Harbor.

const two = [
  { id: 'baseline', model: 'anthropic/claude-sonnet-5-5', provider: 'api' },
  { id: 'tool', model: 'anthropic/claude-sonnet-5-5', provider: 'api' },
  { id: 'baseline-2', arm: 'baseline', rep: 2, model: 'anthropic/claude-sonnet-5-5', provider: 'api' },
  { id: 'tool-2', arm: 'tool', rep: 2, model: 'anthropic/claude-sonnet-5-5', provider: 'api' },
]

/** A stage with folders of its own, two runs of two arms, one block, and no wait for Docker. */
const fresh = (name, over = {}) => stageOf({ ...base, out: join(dir, name, 'out'), jobs: join(dir, name, 'jobs'), setups: two, blockSize: 7, dockerWait: 0, ...over })

/** The line with which Claude Code ends a session that the API refused at the usage limit. */
const refused = JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: 'API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"You have reached your specified API usage limits. You will regain access on 2026-12-01 at 00:00 UTC."}}' })

// Harbor gives every job a folder of its own, also when a command runs again.
let jobs = 0

/**
 * A made-up Harbor. It notes when a command starts and ends, and writes one trial folder per task of
 * the command, as Harbor does. `fail` can make an attempt end with an error before any trial, and
 * `output` gives the agent's output of a trial.
 */
function madeUpHarbor(events, { fail = () => null, output = () => null, files = () => ({}) } = {}) {
  return async (c) => {
    const setup = c.args.find((a) => a.startsWith('setup=')).slice('setup='.length)
    events.push(`start ${setup}`)
    await new Promise((resolve) => setImmediate(resolve))
    const failure = fail(setup, c)
    if (failure) {
      events.push(`failed ${setup}`)
      return { code: 1, output: failure }
    }
    const job = join(c.folder, `job-${++jobs}`)
    for (const task of c.tasks) {
      const trial = join(job, `${task.split('/').pop()}__${setup}`)
      mkdirSync(join(trial, 'agent'), { recursive: true })
      const text = output(setup, task)
      if (text) writeFileSync(join(trial, 'agent', 'claude-code.txt'), text)
      for (const [path, content] of Object.entries(files(setup, task))) {
        mkdirSync(dirname(join(trial, path)), { recursive: true })
        writeFileSync(join(trial, path), content)
      }
      writeFileSync(join(trial, 'result.json'), JSON.stringify({
        task_name: task,
        trial_name: `${task.split('/').pop()}__${setup}`,
        config: { task: { source: 'set' }, agent: { kwargs: { setup } } },
        agent_result: { cost_usd: 0.5 },
        verifier_result: { rewards: { reward: text ? 0 : 1 } },
        exception_info: null,
      }))
    }
    events.push(`end ${setup}`)
    return { code: 0, output: `${c.tasks.length} trials\n` }
  }
}

const noWait = async () => {}

test('the setups of a block run in groups: one run number after another', () => {
  const s = fresh('groups')
  assert.deepEqual(groupsOf(s).map((g) => [g.rep, g.setups.map((x) => x.id)]), [[1, ['baseline', 'tool']], [2, ['baseline-2', 'tool-2']]])
  const turned = fresh('groups', { setups: [two[2], two[0], two[3], two[1]] })
  assert.deepEqual(groupsOf(turned).map((g) => g.rep), [1, 2], 'run 1 comes first, whatever the order in the stage file')
  const together = fresh('groups', { runNumbersTogether: true })
  assert.deepEqual(groupsOf(together).map((g) => [g.rep, g.setups.length]), [[null, 4]])
})

test('the setups of one run number run at the same time, and the run numbers one after another', async () => {
  const events = []
  const s = fresh('order')
  const end = await runStage(s, { run: madeUpHarbor(events), wait: noWait })
  assert.deepEqual(end, { blocks: 1, blocksDone: 1, stopped: null })
  const first = (text) => events.indexOf(text)
  const last = (text) => events.lastIndexOf(text)
  assert.ok(first('start tool') < first('end baseline'), 'the two setups of run 1 run at the same time')
  assert.ok(first('start baseline-2') > Math.max(last('end baseline'), last('end tool')), 'run 2 starts when every setup of run 1 has ended')
  assert.ok(first('start tool-2') < first('end baseline-2'), 'the two setups of run 2 run at the same time')
  const records = readRecords(s.out)
  assert.equal(records.length, 28, 'seven tasks in four setups')
  assert.deepEqual([...new Set(records.map((r) => `${r.arm} ${r.rep}`))].sort(), ['baseline 1', 'baseline 2', 'tool 1', 'tool 2'])
  assert.ok(existsSync(join(s.out, 'status-pilot.md')) && existsSync(join(s.out, 'ledger.json')))
})

test('a stage stops before a block that would take it over its cap, and says so in its status file', async () => {
  const events = []
  // Seven tasks in blocks of 3, four setups: 12 trials in the first block at $0.50 each are $6, under the
  // stop at 90% of the cap of $10. The next 12 trials would take the stage to $12.
  const s = fresh('forecast', { blockSize: 3, cap: 10 })
  const end = await runStage(s, { run: madeUpHarbor(events), wait: noWait })
  assert.equal(end.blocksDone, 1)
  assert.match(end.stopped, /the 12 trials of the next block, at \$0\.50 a trial so far, would take the stage to about \$12\.00, over its cap of \$10/)
  assert.equal(readRecords(s.out).length, 12)
  assert.match(readFileSync(join(s.out, 'status-pilot.md'), 'utf8'), /over its cap of \$10/)
})

test('with runNumbersTogether every setup of a block starts at once, as before', async () => {
  const events = []
  await runStage(fresh('at-once', { runNumbersTogether: true }), { run: madeUpHarbor(events), wait: noWait })
  assert.deepEqual(events.slice(0, 4), ['start baseline', 'start tool', 'start baseline-2', 'start tool-2'])
})

test('task sets that run together keep the order of the run numbers', async () => {
  const events = []
  const waits = []
  const s = fresh('sets-together', { taskSetsTogether: true, concurrency: 8 })
  await runStage(s, { run: madeUpHarbor(events), wait: async (ms) => waits.push(ms) })
  assert.deepEqual(events.slice(0, 4).sort(), ['start baseline', 'start baseline', 'start tool', 'start tool'], 'both task sets of both setups of run 1 start before any ends')
  assert.ok(events.indexOf('start baseline-2') > Math.max(events.lastIndexOf('end baseline'), events.lastIndexOf('end tool')))
  assert.ok(waits.includes(2500), 'the second task set of a setup starts 2.5 seconds after the first')
  assert.equal(readRecords(s.out).length, 28)
})

test('--plan prints the groups in the order they run', () => {
  const plan = planOf(fresh('plan'))
  assert.deepEqual(plan.filter((l) => !l.startsWith('    ')), ['block 1: 7 tasks', '  run 1, 2 setups at the same time:', '  then run 2, 2 setups at the same time:'])
  assert.deepEqual(plan.filter((l) => l.startsWith('    ')).map((l) => l.trim().split(':')[0]), ['baseline', 'baseline', 'tool', 'tool', 'baseline-2', 'baseline-2', 'tool-2', 'tool-2'])
  assert.match(plan[2], /^ {4}baseline: \d tasks of org\/set-[ab], 2 at a time$/)
  assert.equal(planOf(fresh('plan', { runNumbersTogether: true }))[1], '  all run numbers, 4 setups at the same time:')
  assert.equal(planOf(fresh('plan', { setups: [two[0]] }))[1], '  run 1, 1 setup:')
})

test('a trial that ended at the usage limit stops the stage after the block, with that reason', async () => {
  const events = []
  // Two blocks. In block 1 the account reaches its usage limit while "tool" runs.
  const s = fresh('usage-limit', { blockSize: 4 })
  const hit = blocksOf(s.tasks, s.blockSize, s.seed)[0][0].task
  const end = await runStage(s, { run: madeUpHarbor(events, { output: (setup, task) => (setup === 'tool' && task === hit ? `${refused}\n` : null) }), wait: noWait })
  assert.equal(end.blocksDone, 1)
  assert.equal(end.blocks, 2)
  assert.match(end.stopped, /^the model account reached its usage limit: 1 of 16 trials of the last block/)
  assert.ok(events.includes('end baseline-2') && events.includes('end tool-2'), 'the block is finished first, so that every setup has run it')
  const records = readRecords(s.out)
  assert.equal(records.length, 16, 'block 2 did not run')
  const limited = records.filter((r) => r.harnessError === 'UsageLimitReached')
  assert.deepEqual(limited.map((r) => [r.arm, r.task, r.error, r.closed]), [['tool', hit, 'UsageLimitReached', false]])
  assert.match(readFileSync(join(s.out, 'status-pilot.md'), 'utf8'), /Stopped: the model account reached its usage limit/)

  // Run again once the account works: only the trial that hit the limit runs again in block 1, and the
  // stage goes on with block 2.
  const again = []
  const next = await runStage(s, { run: madeUpHarbor(again), wait: noWait })
  assert.deepEqual(next, { blocks: 2, blocksDone: 2, stopped: null })
  assert.deepEqual(again.slice(0, 2), ['start tool', 'end tool'], 'block 1 runs the one trial that hit the limit and nothing else')
  assert.equal(readRecords(s.out).length, 28)
  assert.equal(readRecords(s.out).filter((r) => r.harnessError).length, 0)
})

test('the usage limit comes before the other stop rules', () => {
  const s = stageOf(base)
  const block = [record({ harnessError: 'UsageLimitReached', error: 'UsageLimitReached', cost: 95, closed: false }), record({ task: 'org/task-1', harnessError: 'EnvironmentStartError', cost: 0 }), record({ task: 'org/task-2' })]
  assert.match(stopRule(block, s, { blocksDone: 1, lastBlock: block }).why, /usage limit: 1 of 3 trials/)
  assert.match(stopRule(block, s, { blocksDone: 1 }).why, /the stage spent/, 'before a block, only the records of that block count for the usage limit')
})

test('the stage waits until Docker answers, and gives up with a clear error', async () => {
  let clock = 0
  const wait = async (ms) => (clock += ms)
  const calls = []
  const after = (tries) => async (program, args) => {
    calls.push([program, ...args].join(' '))
    return calls.length > tries ? { code: 0, output: 'Server Version: 29' } : { code: 1, output: 'Client:\nCannot connect to the Docker daemon at unix:///var/run/docker.sock.\n' }
  }
  await dockerReady({ run: after(2), wait, now: () => clock, seconds: 300, every: 5 })
  assert.deepEqual(calls, ['docker info', 'docker info', 'docker info'])
  assert.equal(clock, 10_000, 'two waits of five seconds')

  calls.length = 0
  clock = 0
  await assert.rejects(dockerReady({ run: after(Infinity), wait, now: () => clock, seconds: 20, every: 5 }), /Docker did not answer "docker info" within 20 seconds \(Cannot connect to the Docker daemon at unix:\/\/\/var\/run\/docker\.sock\.\)\. Start Docker/)
  assert.equal(calls.length, 5, 'tries at 0, 5, 10, 15 and 20 seconds')
  await assert.rejects(dockerReady({ run: after(Infinity), wait, now: () => clock, seconds: 0 }), DockerNotReady)

  // The stage itself: no Harbor command starts while Docker does not answer, and "dockerWait": 0 skips the check.
  const events = []
  calls.length = 0
  clock = 0
  await assert.rejects(runStage(fresh('no-docker', { dockerWait: 10 }), { run: madeUpHarbor(events), program: after(Infinity), wait, now: () => clock }), /within 10 seconds/)
  assert.deepEqual(events, [])
  calls.length = 0
  await runStage(fresh('docker-up', { dockerWait: 10 }), { run: madeUpHarbor(events), program: after(1), wait, now: () => clock })
  assert.equal(calls.length, 2)
  assert.ok(events.length > 0)
  assert.equal(stageOf(base).dockerWait, 300)
})

test('a Harbor command whose download of the tasks failed starts again, at most twice', async () => {
  const failed = 'harbor_client.errors.ApiConnectionError: Connection failed\n'
  const command = { program: '/x/harbor.sh', args: [], folder: '/x', tasks: ['org/task-0'] }
  const attempt = (results, made = () => 0) => {
    const waits = []
    let n = 0
    return { waits, run: () => runWithRetry(command, { run: async () => results[n++], trials: () => made(n), wait: async (ms) => waits.push(ms), retries: 2, pause: 30 }) }
  }
  const down = { code: 1, output: failed }
  const fine = { code: 0, output: 'done\n' }

  const third = attempt([down, down, fine])
  const r = await third.run()
  assert.equal(r.code, 0)
  assert.equal(r.attempts, 3)
  assert.deepEqual(third.waits, [30_000, 30_000])
  assert.match(r.output, /ApiConnectionError[\s\S]*attempt 1 of 3[\s\S]*attempt 2 of 3[\s\S]*done/, 'the log keeps every attempt')

  const never = await attempt([down, down, down, fine]).run()
  assert.deepEqual([never.code, never.attempts], [1, 3], 'two new starts, then the error stands')

  const other = await attempt([{ code: 1, output: 'Traceback: ValueError\n' }, fine]).run()
  assert.equal(other.attempts, 1, 'another error is not tried again')

  const ended = await attempt([{ code: 0, output: `1 trial ended on ApiConnectionError\n` }, fine]).run()
  assert.equal(ended.attempts, 1, 'a command that ended without an error is not started again')

  const spent = await attempt([down, fine], (n) => n).run()
  assert.equal(spent.attempts, 1, 'a command that made a trial is not started again, so that no session runs twice')
})

test('a failed download does not lose the block', async () => {
  const events = []
  const failedOnce = new Set()
  const s = fresh('download', { setups: [two[0]] })
  const fail = (setup, c) => {
    const key = c.args[c.args.indexOf('-d') + 1]
    if (failedOnce.has(key)) return null
    failedOnce.add(key)
    return 'ApiConnectionError: Connection failed\n'
  }
  const waits = []
  const end = await runStage(s, { run: madeUpHarbor(events, { fail }), wait: async (ms) => waits.push(ms) })
  assert.equal(end.stopped, null)
  assert.equal(readRecords(s.out).length, 7, 'every task of the block has its record')
  assert.deepEqual(events, ['start baseline', 'failed baseline', 'start baseline', 'end baseline', 'start baseline', 'failed baseline', 'start baseline', 'end baseline'])
  assert.deepEqual(waits, [30_000, 30_000])
  assert.match(readFileSync(join(s.jobs, 'pilot', 'baseline', 'block-1', 'harbor.log'), 'utf8'), /ApiConnectionError[\s\S]*The download of the tasks failed \(attempt 1 of 3\)[\s\S]*trials/)
  assert.equal(stageOf(base).downloadRetries, 2)
})

test('the disk cleanup is off unless the stage file turns it on, and its options are checked', () => {
  assert.equal(stageOf(base).diskCleanup, undefined)
  assert.deepEqual(stageOf({ ...base, diskCleanup: { above: 70 } }).diskCleanup, { path: '/', every: 120, above: 70 })
  assert.deepEqual(stageOf({ ...base, diskCleanup: { above: 80, path: '/var/lib/docker', every: 60 } }).diskCleanup, { path: '/var/lib/docker', every: 60, above: 80 })
  for (const bad of [true, 70, {}, { above: 0 }, { above: 100 }, { above: '70%' }, { above: 70, every: 0 }]) assert.throws(() => stageOf({ ...base, diskCleanup: bad }), /"diskCleanup" needs/, JSON.stringify(bad))
})

test('how full the disk is, counted as df counts it', () => {
  // 100 blocks, 30 free, of which a program may write 20: 70 in use of 90, rounded up.
  assert.equal(diskUsed('/x', () => ({ blocks: 100, bfree: 30, bavail: 20 })), 78)
  assert.equal(diskUsed('/x', () => ({ blocks: 100, bfree: 100, bavail: 95 })), 0)
  assert.equal(diskUsed('/x', () => ({ blocks: 0, bfree: 0, bavail: 0 })), 0)
  const real = diskUsed(dir)
  assert.ok(real >= 0 && real <= 100, 'the disk of this computer')
})

test('the disk cleanup removes the build cache and unused images, and never a network, a container or a volume', async () => {
  const s = stageOf({ ...base, diskCleanup: { above: 70, path: '/data' } })
  const calls = []
  const lines = []
  const docker = (code = 0, output = 'Total reclaimed space: 12GB\n') => async (program, args) => {
    calls.push([program, ...args].join(' '))
    return { code, output }
  }
  const disk = (...levels) => (path) => {
    assert.equal(path, '/data')
    return levels.length > 1 ? levels.shift() : levels[0]
  }

  assert.equal(await cleanDisk(s, { run: docker(), used: disk(70), log: (l) => lines.push(l) }), null, 'at the limit, not above it')
  assert.deepEqual(calls, [])
  assert.deepEqual(lines, [])

  assert.deepEqual(await cleanDisk(s, { run: docker(), used: disk(74, 26), log: (l) => lines.push(l) }), { before: 74, after: 26, errors: [] })
  assert.deepEqual(calls, ['docker builder prune -a -f', 'docker image prune -a -f'])
  assert.deepEqual(lines, ["disk 74%, above 70%: removing Docker's build cache and the images that no container uses", 'cleanup ended, disk 26%'])

  // What the commands may never be: a prune of everything removed networks that trials had just made.
  for (const [program, args] of DISK_CLEANUP) {
    assert.equal(program, 'docker')
    assert.ok(['builder', 'image'].includes(args[0]), args.join(' '))
    assert.equal(args[1], 'prune')
    for (const word of ['system', 'network', 'container', 'volume', '--volumes']) assert.ok(!args.includes(word), `${args.join(' ')} has no "${word}"`)
  }

  // A command that fails is named, with the last line of its output, and the other one still runs.
  calls.length = 0
  lines.length = 0
  const failed = await cleanDisk(s, { run: docker(1, 'Error response from daemon:\na prune operation is already running\n'), used: disk(90, 88), log: (l) => lines.push(l) })
  assert.equal(calls.length, 2)
  assert.deepEqual(failed.errors, ['docker builder prune -a -f ended with code 1: a prune operation is already running', 'docker image prune -a -f ended with code 1: a prune operation is already running'])
  assert.match(lines[1], /^cleanup ended, disk 88%\. docker builder prune -a -f ended with code 1/)
})

test('a stage with the disk cleanup looks at the disk at its start and on a timer, and stops the timer at its end', async () => {
  const s = fresh('disk', { setups: [two[0]], diskCleanup: { above: 70, every: 120 } })
  const calls = []
  const timers = []
  let level = 60
  let look = null
  const program = async (name, args) => {
    calls.push([name, ...args].join(' '))
    // A cleanup takes a while: a look that comes meanwhile must not start a second one.
    await new Promise((resolve) => setImmediate(resolve))
    level = 30
    return { code: 0, output: '' }
  }
  const timer = (fn, ms) => {
    look = fn
    timers.push(`start ${ms}`)
    return () => timers.push('stop')
  }
  // The disk fills while Harbor runs, and the timer fires twice at once.
  const events = []
  const harbor = madeUpHarbor(events)
  const run = async (c) => {
    level = 75
    await Promise.all([look(), look()])
    return harbor(c)
  }
  const end = await runStage(s, { run, program, timer, used: () => level, now: () => Date.UTC(2026, 10, 26, 3, 0, 0) })
  assert.equal(end.stopped, null)
  assert.deepEqual(timers, ['start 120000', 'stop'])
  // The block has two task sets, so Harbor starts twice: two cleanups, each one for two looks at once.
  assert.deepEqual(calls, ['docker builder prune -a -f', 'docker image prune -a -f', 'docker builder prune -a -f', 'docker image prune -a -f'])
  const log = readFileSync(join(s.out, 'disk-cleanup-pilot.log'), 'utf8').split('\n').filter(Boolean)
  assert.equal(log[0], "2026-11-26T03:00:00.000Z disk 75%, above 70%: removing Docker's build cache and the images that no container uses")
  assert.equal(log[1], '2026-11-26T03:00:00.000Z cleanup ended, disk 30%')
  assert.equal(readRecords(s.out).length, 7)

  // A cleanup that cannot start is written to the log, and the stage goes on. The timer stops also when the stage fails.
  const t = fresh('disk-fails', { setups: [two[0]], diskCleanup: { above: 70 } })
  timers.length = 0
  await runStage(t, { run: madeUpHarbor([]), program: async () => { throw new Error('spawn docker ENOENT') }, timer, used: () => 95 })
  assert.match(readFileSync(join(t.out, 'disk-cleanup-pilot.log'), 'utf8'), /the cleanup failed: spawn docker ENOENT/)
  assert.deepEqual(timers, ['start 120000', 'stop'])
  timers.length = 0
  await assert.rejects(runStage(fresh('disk-throws', { setups: [two[0]], diskCleanup: { above: 70 } }), { run: async () => { throw new Error('harbor broke') }, program, timer, used: () => 10 }), /harbor broke/)
  assert.deepEqual(timers, ['start 120000', 'stop'])

  // Without the option the stage starts no timer and no Docker command.
  calls.length = 0
  timers.length = 0
  await runStage(fresh('no-disk', { setups: [two[0]] }), { run: madeUpHarbor([]), program, timer, used: () => 99 })
  assert.deepEqual([calls, timers], [[], []])
})

// The Antigravity CLI (Google's CLI for the Gemini 4 models) runs a setup with antigravity_setup_agent.py.

/** A stage that the Antigravity CLI runs, with the command of its provider. */
const neonStage = { ...base, commands: { google: ['/x/with-google.sh', '/x/harbor.sh'] }, env: {}, antigravity: '1.5.20', setups: [{ id: 'neon', model: 'gemini/gemini-4-neon-medium', provider: 'google', agent: 'antigravity' }] }

test('the Antigravity CLI runs its setup with antigravity_setup_agent.py, at the version the stage names', () => {
  const stage = stageOf(neonStage)
  const [c] = commandsOf(stage, stage.setups[0], [tasks[0]], 1)
  assert.equal(c.program, '/x/with-google.sh')
  assert.equal(c.args[c.args.indexOf('-a') + 1], 'bench.harbor.antigravity_setup_agent:AntigravitySetupAgent')
  assert.equal(c.args[c.args.indexOf('-m') + 1], 'gemini/gemini-4-neon-medium')
  for (const option of [`setups=${base.setupsFile}`, 'setup=neon', 'version=1.5.20']) assert.ok(c.args.includes(option), option)
  assert.ok(!c.args.includes(`version=${base.claudeCode}`), "not the version of Claude Code")
  assert.deepEqual(variablesOf(c.args), [], 'no variable on the command line, so no key')
  assert.deepEqual([runsSetup(undefined), runsSetup('codex'), runsSetup('antigravity'), runsSetup('aider')], [true, true, true, false])
})

test('a stage for the Antigravity CLI is refused without a version of the CLI, and with a model that is not written gemini/<name>', () => {
  const { antigravity, ...unpinned } = neonStage
  assert.throws(() => stageOf(unpinned), /needs "antigravity": the version of the CLI to install\. Without one the newest release is installed, and it updates itself/)
  assert.throws(() => stageOf({ ...neonStage, antigravity: '' }), /needs "antigravity"/)
  for (const model of ['google/gemini-4-neon-medium', 'gemini-4-neon-medium', 'gemini/models/gemini-4-neon-medium']) {
    assert.throws(() => stageOf({ ...neonStage, setups: [{ ...neonStage.setups[0], model }] }), new RegExp(`The setup "neon" is run by the Antigravity CLI, so its model is written "gemini/" and then the name the CLI lists.*It has "${model}"\\.`), model)
  }
  // A stage of another agent needs neither.
  assert.doesNotThrow(() => stageOf(codexStage))
  assert.doesNotThrow(() => stageOf(base))
})

test('the key of a stage for the Antigravity CLI reaches Harbor in the environment of its command, and its records keep the setup', async () => {
  const folder = mkdtempSync(join(dir, 'neon-stage-'))
  const key = 'AIzaMadeUpKeyOfTheScript_0123456789abcdef'
  writeFileSync(join(folder, 'with-google.sh'), `#!/bin/sh\nexport GEMINI_API_KEY='${key}'\nexec "$@"\n`)
  writeFileSync(join(folder, 'harbor.sh'), `#!/bin/sh\nprintf '%s\\n' "$0" "$@" > '${join(folder, 'command-line')}'\nprintf '%s' "$GEMINI_API_KEY" > '${join(folder, 'key-in-environment')}'\n`)
  for (const script of ['with-google.sh', 'harbor.sh']) chmodSync(join(folder, script), 0o755)
  const stage = stageOf({ ...neonStage, out: join(folder, 'out'), jobs: join(folder, 'jobs'), dockerWait: 0, commands: { google: [join(folder, 'with-google.sh'), join(folder, 'harbor.sh')] }, tasks: [tasks[0]] })
  const end = await runStage(stage)
  assert.deepEqual(end, { blocks: 1, blocksDone: 1, stopped: null })
  const line = readFileSync(join(folder, 'command-line'), 'utf8').split('\n')
  assert.ok(line.includes('bench.harbor.antigravity_setup_agent:AntigravitySetupAgent') && line.includes('setup=neon') && line.includes('version=1.5.20'))
  assert.ok(!line.includes('--ae') && !line.join(' ').includes(key), 'the command line of Harbor has no variable and no key')
  assert.equal(readFileSync(join(folder, 'key-in-environment'), 'utf8'), key, 'Harbor finds the key in its environment')
})

// A stage whose setup runs Widal.Code in the Antigravity CLI ("widalCode"): before its first block the runner
// checks that the Widal.Code it uploads writes the entries that the setup names.

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const COMMIT = 'a'.repeat(40)
const HEAD = 'b'.repeat(40)

test('a stage with Widal.Code starts only when its Widal.Code writes every entry the setup names and the status line', () => {
  const folder = mkdtempSync(join(dir, 'widal-stage-'))
  const setupsFile = join(folder, 'bench', 'harbor', 'stage', 'setups.json')
  mkdirSync(join(folder, 'bench', 'harbor', 'stage'), { recursive: true })
  const widal = (id, hooks) => ({ id, name: 'W', uploads: [{ from: '${setups}/../../..', to: '/opt/widal-code' }], widalCode: { folder: '/opt/widal-code', hooks } })
  writeFileSync(setupsFile, JSON.stringify({ setups: [{ id: 'gw-baseline', name: 'B' }, widal('gw-widal', ['widal-push-gate', 'widal-output-cap'])] }))
  const stage = stageOf({ ...neonStage, setupsFile, widalCodeCommit: COMMIT, setups: [{ id: 'gw-baseline', model: 'gemini/gemini-4-neon-low', provider: 'google', agent: 'antigravity' }, { id: 'gw-widal', model: 'gemini/gemini-4-neon-low', provider: 'google', agent: 'antigravity' }] })
  const asked = []
  const connects = (hooks, more = {}) => (path) => {
    asked.push(path)
    return { status: 0, hooks, statusLine: true, said: 'Widal.Code 0.3.2', ...more }
  }
  const checks = (path, commit) => {
    asked.push(`checked ${path} for ${commit}`)
    return HEAD
  }

  // The folder is the upload's, with ${setups} filled in: the checkout that holds the file of setups.
  assert.deepEqual(widalSetups(stage), [{ id: 'gw-widal', folder: resolve(folder), hooks: ['widal-push-gate', 'widal-output-cap'] }])
  assert.throws(() => checkWidalCode(stage, { connects: connects(['widal-push-gate']), checks }), new RegExp(`The setup "gw-widal" runs the Widal.Code of ${resolve(folder)}, whose \`widal connect\` wrote no entry widal-output-cap for the Antigravity CLI \\(its entries: widal-push-gate\\)\\. Start the stage from a checkout that has them\\.`))
  assert.deepEqual(asked, [`checked ${resolve(folder)} for ${COMMIT}`, resolve(folder)], 'the commit is checked first')
  assert.throws(() => checkWidalCode(stage, { connects: connects(['widal-push-gate', 'widal-output-cap'], { statusLine: false }), checks }), /whose `widal connect` set no status line for the Antigravity CLI/)
  assert.throws(() => checkWidalCode(stage, { connects: connects([], { status: 1, said: "ENOENT: no such file or directory, open '/root/.claude/settings.json.1.tmp'" }), checks }), /whose `widal connect` ended with 1 \(ENOENT: no such file or directory/)
  assert.deepEqual(checkWidalCode(stage, { connects: connects(['widal-push-gate', 'widal-output-cap']), checks }), [`Widal.Code of ${resolve(folder)}, at ${HEAD} with the files of the stage's commit ${COMMIT}: \`widal connect\` writes widal-push-gate, widal-output-cap and the status line.`])
  // A checkout that does not run the stage's commit refuses the stage before `widal connect` runs.
  assert.throws(() => checkWidalCode(stage, { connects: () => assert.fail('not asked'), checks: () => { throw new Error('another Widal.Code') } }), /another Widal\.Code/)
  // Without a commit in the stage file, the stage is refused.
  assert.throws(() => checkWidalCode({ ...stage, widalCodeCommit: undefined }, { connects: connects(['widal-push-gate', 'widal-output-cap']) }), /needs "widalCodeCommit": the full id of the commit of Widal\.Code that all its trials run/)
  assert.throws(() => stageOf({ ...neonStage, widalCodeCommit: 'abc123' }), /"widalCodeCommit" is "abc123", which is not the full id of a commit/)

  // A stage with no setup of the Antigravity CLI reads no file of setups.
  assert.deepEqual(checkWidalCode(stageOf(base), { connects: () => assert.fail('not asked') }), [])
})

test('widal connect of this checkout writes its three entries for the Antigravity CLI and the status line, in a home folder of its own', () => {
  const found = widalConnects(ROOT)
  assert.equal(found.status, 0, found.said)
  assert.deepEqual(found.hooks, ['widal-push-gate', 'widal-output-cap', 'widal-read-cap'])
  assert.equal(found.statusLine, true)
  // A folder that holds no Widal.Code: the command fails, and nothing is found.
  const none = widalConnects(mkdtempSync(join(dir, 'no-widal-')))
  assert.notEqual(none.status, 0)
  assert.deepEqual([none.hooks, none.statusLine], [[], false])
})

test('before the first block the steps of a Codex setup before its session run here, and a step that fails refuses the stage', () => {
  // The committed Widal.Code setup of change 16: `widal connect` of this checkout and the check of the cap.
  const committed = JSON.parse(readFileSync(fileURLToPath(new URL('../bench/harbor/v1-codex-widal/stages/codex-cap1000-sol-low.json', import.meta.url)), 'utf8'))
  const local = stageOf({ ...committed, setupsFile: fileURLToPath(new URL('../bench/harbor/v1-codex-widal/setups.json', import.meta.url)) })
  assert.deepEqual(checkBeforeSession(local), ['The setup "cap1000-sol-low-widal": its steps before the session ran here (tool_output_token_limit: 1000).'])

  // The steps run with the folder of the upload in the place of its target, and each set once.
  const folder = mkdtempSync(join(dir, 'before-session-'))
  mkdirSync(join(folder, 'code'))
  const setupsFile = join(folder, 'setups.json')
  const spec = (id, steps) => ({ id, uploads: [{ from: '${setups}/code', to: '/opt/widal-code' }], beforeSession: steps })
  writeFileSync(setupsFile, JSON.stringify({ setups: [spec('a', ['test -d /opt/widal-code', 'echo ok']), spec('b', ['test -d /opt/widal-code', 'echo ok']), spec('c', ['false']), { id: 'plain' }] }))
  const stage = (ids) => stageOf({ ...codexStage, setupsFile, setups: ids.map((id) => ({ id, model: 'openai/gpt-6.2-sol', provider: 'openai', agent: 'codex' })) })
  const ran = []
  const runs = (steps) => {
    ran.push(steps)
    return { failed: null, said: 'ok' }
  }
  assert.deepEqual(checkBeforeSession(stage(['plain', 'a', 'b']), { runs }), ['The setup "a": its steps before the session ran here (ok).', 'The setup "b": its steps before the session ran here (ok).'])
  assert.deepEqual(ran, [[`test -d ${join(folder, 'code')}`, 'echo ok']], 'the same steps run once, with the folder in the place of /opt/widal-code')
  assert.deepEqual(checkBeforeSession(stage(['a'])), ['The setup "a": its steps before the session ran here (ok).'])
  assert.throws(() => checkBeforeSession(stage(['plain', 'c'])), /The setup "c" runs "false" before its session, and it failed on this machine/)
  // A stage with no Codex setup has nothing to check.
  assert.deepEqual(checkBeforeSession(stageOf({ ...base, setupsFile })), [])
})

// The correction of 30 Nov 2026 to change 15: one commit of Widal.Code for every trial, and the checks of
// each trial and of each cap.

test('a checkout runs the pinned Widal.Code: clean, at the commit or after it, with the same files of Widal.Code', () => {
  const repo = mkdtempSync(join(dir, 'repo-'))
  const env = { ...process.env, GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.com', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.com' }
  const g = (...args) => {
    const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', env })
    assert.equal(r.status, 0, r.stderr)
    return r.stdout.trim()
  }
  g('init', '-q', '-b', 'main')
  for (const [file, text] of [['cli/widal.mjs', 'one'], ['src/a.mjs', 'one'], ['package.json', '{}'], ['bench/run.mjs', 'one']]) {
    mkdirSync(dirname(join(repo, file)), { recursive: true })
    writeFileSync(join(repo, file), text)
  }
  g('add', '-A')
  g('commit', '-q', '-m', 'one')
  const pin = g('rev-parse', 'HEAD')
  writeFileSync(join(repo, 'bench/run.mjs'), 'two')
  g('commit', '-q', '-a', '-m', 'the benchmark only')
  const later = g('rev-parse', 'HEAD')
  assert.equal(checkCheckout(repo, pin), later, 'a later commit that changes only the benchmark passes')
  assert.equal(checkCheckout(repo, later), later)
  // A file of Widal.Code changed since the commit.
  writeFileSync(join(repo, 'src/a.mjs'), 'two')
  g('commit', '-q', '-a', '-m', 'code')
  assert.throws(() => checkCheckout(repo, pin), new RegExp(`runs another Widal.Code than the commit ${pin} that the stage names: src/a.mjs changed since`))
  g('reset', '-q', '--hard', later)
  // Not committed: a change, and a new file.
  writeFileSync(join(repo, 'cli/widal.mjs'), 'changed')
  assert.throws(() => checkCheckout(repo, pin), /has changes that are not committed \(M cli\/widal\.mjs\)/)
  g('checkout', '-q', '--', 'cli/widal.mjs')
  writeFileSync(join(repo, 'src/new.mjs'), 'new')
  assert.throws(() => checkCheckout(repo, pin), /has changes that are not committed \(\?\? src\/new\.mjs\)/)
  rmSync(join(repo, 'src/new.mjs'))
  // A commit that the checkout does not hold: on another branch, or not there at all.
  g('checkout', '-q', '-b', 'other', pin)
  writeFileSync(join(repo, 'bench/run.mjs'), 'other')
  g('commit', '-q', '-a', '-m', 'other')
  const other = g('rev-parse', 'HEAD')
  g('checkout', '-q', 'main')
  assert.throws(() => checkCheckout(repo, other), new RegExp(`is at ${later}, which does not hold the commit ${other}`))
  assert.throws(() => checkCheckout(repo, 'c'.repeat(40)), /does not hold the commit c{40}/)
  // A folder inside the checkout, a folder that is no checkout, and a commit that is not a full id.
  assert.throws(() => checkCheckout(join(repo, 'src'), pin), /is not the top folder of a git checkout/)
  assert.throws(() => checkCheckout(mkdtempSync(join(dir, 'plain-')), pin), /is not the top folder of a git checkout/)
  assert.throws(() => checkCheckout(repo, pin.slice(0, 12)), /needs "widalCodeCommit"/)
})

const HOOKS = ['widal-push-gate', 'widal-output-cap', 'widal-read-cap']
const AT_START = 'WIDAL_AT_START hooks=widal-output-cap,widal-push-gate,widal-read-cap statusline=yes\n'
/** A step record of the Antigravity CLI: the results of two commands, one of them a shell error, and of a read of 200 lines. */
const STEPS = [
  { step_index: 2, type: 'GENERIC', status: 'DONE', content: 'Created At: x\nCommand exited with code 0.\n\nCommand output:\nok\r\n' },
  { step_index: 4, type: 'GENERIC', status: 'DONE', content: 'Created At: x\nCommand exited with code 127.\n\nCommand output:\nsh: 1: source: not found\r\n' },
  { step_index: 6, type: 'GENERIC', status: 'DONE', content: 'Showing lines 1-200 of 900 (src/big.ts)\n1: ...' },
].map((s) => JSON.stringify(s)).join('\n')
/** The files of a trial of the Antigravity CLI, with Widal.Code's notes for the setup "tool". */
const agyFiles = ({ start = AT_START, caps = ['output-cap', 'run', 'read-cap'] } = {}) => (setup) => ({
  'agent/antigravity-conversations/c1.jsonl': STEPS,
  ...(setup === 'tool' ? { 'agent/widal-check.txt': start, 'agent/widal-records/caps.log': caps.map((e) => `2026-11-30T20:00:00.000Z c1 ${e}\n`).join(''), 'agent/widal-setup.txt': 'NODE /opt/widal-code-node/bin/node v24.22.3, the pinned build for Widal.Code; the PATH has no Node\n' } : {}),
})
const one = [two[0], two[1]]

test('a setup with Widal.Code: each record keeps the commit and what the trial shows, the status file shows the counts, and the checkout is checked before each block', async () => {
  const s = fresh('gw-records', { setups: one, blockSize: 4, widalCodeCommit: COMMIT })
  const asked = []
  const checks = (folder, commit) => {
    asked.push([folder, commit])
    return HEAD
  }
  const widal = [{ id: 'tool', folder: '/x/checkout', hooks: HOOKS }]
  const end = await runStage(s, { run: madeUpHarbor([], { files: agyFiles() }), wait: noWait, widal, checks })
  assert.deepEqual(end, { blocks: 2, blocksDone: 2, stopped: null })
  assert.deepEqual(asked, [['/x/checkout', COMMIT], ['/x/checkout', COMMIT]], 'once before each block')
  const records = readRecords(s.out)
  const tool = records.filter((r) => r.setup === 'tool')
  assert.equal(tool.length, 7)
  for (const r of tool) {
    assert.equal(r.widalCodeCommit, COMMIT)
    assert.equal(r.checkoutCommit, HEAD)
    assert.deepEqual(r.widal, { starts: 1, connected: true, caps: { outputCap: 1, run: 1, cut: 0, readCap: 1 }, node: 'NODE /opt/widal-code-node/bin/node v24.22.3, the pinned build for Widal.Code; the PATH has no Node' })
    assert.deepEqual(r.agySteps, { commands: 2, shellErrors: 1, reads: 1, longReads: 0 })
    assert.equal(r.harnessError, null)
  }
  for (const r of records.filter((x) => x.setup === 'baseline')) {
    assert.ok(!('widal' in r) && !('widalCodeCommit' in r), 'the baseline has no Widal.Code')
    assert.deepEqual(r.agySteps, { commands: 2, shellErrors: 1, reads: 1, longReads: 0 })
  }
  const status = readFileSync(join(s.out, 'status-pilot.md'), 'utf8')
  assert.match(status, new RegExp(`## Antigravity CLI\\n\\nThe setups with Widal.Code run its commit ${COMMIT}\\.`))
  assert.match(status, /\| baseline \| 7 \| 14 \| 7 \| 7 \| 0 \|  \|  \|  \|  \|  \|/)
  assert.match(status, /\| tool \| 7 \| 14 \| 7 \| 7 \| 0 \| 7 of 7 \| 7 \| 7 \| 0 \| 7 \|/)
  assert.doesNotMatch(status.slice(status.indexOf('## Antigravity CLI')), /solved|closed|\$/i, 'no result in the counts')

  // A checkout that changes while the stage runs stops it before the next block.
  const moved = fresh('gw-moved', { setups: one, blockSize: 4, widalCodeCommit: COMMIT })
  let calls = 0
  const changes = () => {
    if (++calls > 1) throw new Error('src/a.mjs changed since')
    return HEAD
  }
  const stopped = await runStage(moved, { run: madeUpHarbor([], { files: agyFiles() }), wait: noWait, widal, checks: changes })
  assert.equal(stopped.blocksDone, 1)
  assert.equal(stopped.stopped, 'the checkout of Widal.Code changed: src/a.mjs changed since')
})

test('a session of the Widal.Code setup that started without Widal.Code connected counts in no number and stops the stage after its block', async () => {
  const s = fresh('gw-unconnected', { setups: one, blockSize: 4, widalCodeCommit: COMMIT })
  const widal = [{ id: 'tool', folder: '/x/checkout', hooks: HOOKS }]
  const start = AT_START + 'WIDAL_AT_START hooks=widal-push-gate statusline=yes\n'
  const end = await runStage(s, { run: madeUpHarbor([], { files: agyFiles({ start }) }), wait: noWait, widal, checks: () => HEAD })
  assert.equal(end.blocksDone, 1)
  assert.match(end.stopped, /^4 trials of the last block \(tool\) started a session without every entry of Widal\.Code and its status line \(no complete line WIDAL_AT_START\), and count in no number$/)
  assert.deepEqual([...new Set(readRecords(s.out).filter((r) => r.setup === 'tool').map((r) => r.harnessError))], [WIDAL_NOT_CONNECTED])
  // No line at all is the same.
  const none = fresh('gw-no-line', { setups: one, blockSize: 4, widalCodeCommit: COMMIT })
  const ended = await runStage(none, { run: madeUpHarbor([], { files: agyFiles({ start: '' }) }), wait: noWait, widal, checks: () => HEAD })
  assert.match(ended.stopped, /started a session without every entry of Widal\.Code/)
})

test('after the first block each cap of the Widal.Code setup is checked on its own', async () => {
  const widal = [{ id: 'tool', folder: '/x/checkout', hooks: HOOKS }]
  const runWith = async (name, files) => runStage(fresh(name, { setups: one, blockSize: 4, widalCodeCommit: COMMIT }), { run: madeUpHarbor([], { files }), wait: noWait, widal, checks: () => HEAD })
  // The hook rewrote commands, but agy never ran Widal.Code's runner.
  const noRun = await runWith('gw-no-run', agyFiles({ caps: ['output-cap', 'output-cap', 'read-cap'] }))
  assert.equal(noRun.blocksDone, 1)
  assert.equal(noRun.stopped, 'the cap on shell output acted in none of the 4 trials of the setup "tool": Widal.Code\'s runner ran no command (it rewrote 8)')
  // The runner ran, and the hook of the reads never shortened one.
  const noRead = await runWith('gw-no-read', agyFiles({ caps: ['output-cap', 'run', 'cut'] }))
  assert.equal(noRead.stopped, 'the cap on file reads shortened no read in the 4 trials of the setup "tool"')
  // Both caps acted, and a read still showed more than 200 lines.
  const long = (setup) => ({ ...agyFiles()(setup), 'agent/antigravity-conversations/c2.jsonl': JSON.stringify({ step_index: 1, type: 'GENERIC', content: 'Showing lines 1-1600 of 5000 (a.go)\n' }) })
  const notHeld = await runWith('gw-long-read', long)
  assert.equal(notHeld.stopped, '4 reads in the 4 trials of the setup "tool" showed more than 200 lines, so the cap on file reads did not hold for them')

  // As a rule on records: trials that ended on an error of the harness do not count, and a stage without Widal.Code has nothing to check.
  const s = stageOf({ ...base, setups: one })
  const w = (caps, more = {}) => record({ setup: 'tool', arm: 'tool', widal: { starts: 1, connected: true, caps }, agySteps: { commands: 3, shellErrors: 0, reads: 2, longReads: 0 }, ...more })
  const fine = { outputCap: 3, run: 3, cut: 1, readCap: 2 }
  assert.equal(capStop([w(fine)], s), null)
  assert.equal(capStop([w(fine), w({ ...fine, run: 0, readCap: 0 })], s), null, 'the sum over the trials counts')
  assert.equal(capStop([w({ ...fine, run: 0 }, { harnessError: 'EnvironmentStartError' })], s), null)
  assert.equal(capStop([record({}), record({ setup: 'tool', arm: 'tool' })], s), null)
  assert.match(stopRule([w({ ...fine, readCap: 0 })], s, { blocksDone: 1 }).why, /the cap on file reads shortened no read/)
})

// The exploratory pilot of 1 Dec 2026: setups that set Widal.Code's caps, one of them with the cap on file
// reads off, and setups with a variable for the CLI.

const OUT4K = { outputcap: '4000', readcap: 'off' }
const AT_START_OUT4K = 'WIDAL_AT_START hooks=widal-output-cap,widal-push-gate,widal-read-cap statusline=yes outputcap=4000 readcap=off\n'

test('a setup with the cap on file reads off is not held to shortened reads or to reads over 200 lines, and stops when that hook shortened a read', async () => {
  const widal = [{ id: 'tool', folder: '/x/checkout', hooks: HOOKS, caps: OUT4K }]
  const runWith = async (name, files) => runStage(fresh(name, { setups: one, blockSize: 4, widalCodeCommit: COMMIT }), { run: madeUpHarbor([], { files }), wait: noWait, widal, checks: () => HEAD })
  // The hook of the reads shortened none, a read showed 1,600 lines, and the hooks of the CLI saw the variable.
  const long = (setup) => ({
    ...agyFiles({ start: AT_START_OUT4K, caps: ['output-cap', 'run', 'cut'] })(setup),
    'agent/antigravity-conversations/c2.jsonl': JSON.stringify({ step_index: 1, type: 'GENERIC', content: 'Showing lines 1-1600 of 5000 (a.go)\n' }),
    ...(setup === 'tool' ? { 'agent/agy-env.txt': 'SET AGY_CLI_AUTO_COMPACT_OVERRIDE=40000\nAT_START AGY_CLI_AUTO_COMPACT_OVERRIDE=40000\n' } : {}),
  })
  const name = 'gp-read-off'
  const end = await runWith(name, long)
  assert.deepEqual(end, { blocks: 2, blocksDone: 2, stopped: null })
  const tool = readRecords(join(dir, name, 'out')).filter((r) => r.setup === 'tool')
  assert.equal(tool.length, 7)
  for (const r of tool) {
    assert.deepEqual(r.widal.wanted, OUT4K)
    assert.deepEqual(r.widal.capsAtStart, ['outputcap=4000 readcap=off'])
    assert.equal(r.widal.connected, true)
    assert.equal(r.agySteps.longReads, 1)
    assert.deepEqual(r.agyEnv, { set: ['AGY_CLI_AUTO_COMPACT_OVERRIDE=40000'], atStart: ['AGY_CLI_AUTO_COMPACT_OVERRIDE=40000'], starts: 1 })
  }
  const status = readFileSync(join(dir, name, 'out', 'status-pilot.md'), 'utf8')
  assert.match(status, /\| setup \| trials \| commands \| with a shell error \| reads \| over the cap \| Widal\.Code connected \| rewritten \| run by the cap \| cut \| reads shortened \| caps at start \| variables at start \|/)
  assert.match(status, /\| tool \| 7 \| 14 \| 7 \| 14 \| 7 \| 7 of 7 \| 7 \| 7 \| 7 \| 0 \| outputcap=4000 readcap=off \| AGY_CLI_AUTO_COMPACT_OVERRIDE=40000 \|/)
  assert.match(status, /\| baseline \| 7 \| 14 \| 7 \| 14 \| 7 \|  \|  \|  \|  \|  \|  \|  \|/)

  // The hook of the reads shortened reads all the same: the setup did not run as it says.
  const shortened = await runWith('gp-read-off-shortened', agyFiles({ start: AT_START_OUT4K, caps: ['output-cap', 'run', 'read-cap'] }))
  assert.equal(shortened.blocksDone, 1)
  assert.equal(shortened.stopped, 'the cap on file reads is off in the setup "tool", and its hook shortened 4 reads in the 4 trials of the setup "tool"')
  // The cap on shell output is still checked.
  const noRun = await runWith('gp-read-off-no-run', agyFiles({ start: AT_START_OUT4K, caps: ['output-cap'] }))
  assert.match(noRun.stopped, /^the cap on shell output acted in none of the 4 trials of the setup "tool"/)
  // A session that started with other caps than the setup sets counts in no number and stops the stage.
  const other = await runWith('gp-other-caps', agyFiles({ start: AT_START_OUT4K + AT_START.replace('statusline=yes', 'statusline=yes outputcap=10000 readcap=200'), caps: ['output-cap', 'run'] }))
  assert.equal(other.blocksDone, 1)
  assert.equal(other.stopped, '4 trials of the last block (tool) started a session without every entry of Widal.Code and its status line, or with other caps than the setup sets (no complete line WIDAL_AT_START), and count in no number')

  // As a rule on records: the read cap is checked where it is on, and a setup is off only when all its trials say so.
  const s = stageOf({ ...base, setups: one })
  const w = (caps, wanted, more = {}) => record({ setup: 'tool', arm: 'tool', widal: { starts: 1, connected: true, caps, ...(wanted ? { wanted } : {}) }, agySteps: { commands: 3, shellErrors: 0, reads: 2, longReads: 2 }, ...more })
  const ran = { outputCap: 3, run: 3, cut: 1, readCap: 0 }
  assert.equal(capStop([w(ran, OUT4K)], s), null)
  assert.match(capStop([w(ran, { outputcap: '4000' })], s), /the cap on file reads shortened no read/, 'a setup that leaves the read cap as it is')
  assert.match(capStop([w({ ...ran, readCap: 1 }, null)], s), /2 reads in the 1 trials of the setup "tool" showed more than 200 lines/, 'the change 15 setup as before')
  assert.match(capStop([w(ran, OUT4K), w(ran, null)], s), /the cap on file reads shortened no read/)
})

test('before the first block a setup that sets the caps runs their commands after widal connect, and the stage is refused when they leave other caps', () => {
  const folder = mkdtempSync(join(dir, 'widal-caps-stage-'))
  const setupsFile = join(folder, 'bench', 'harbor', 'stage', 'setups.json')
  mkdirSync(join(folder, 'bench', 'harbor', 'stage'), { recursive: true })
  const widal = (id, more = {}) => ({ id, name: 'W', uploads: [{ from: '${setups}/../../..', to: '/opt/widal-code' }], widalCode: { folder: '/opt/widal-code', hooks: ['widal-push-gate', 'widal-output-cap'], ...more } })
  const write = (...setups) => writeFileSync(setupsFile, JSON.stringify({ setups: [{ id: 'gp-baseline', name: 'B' }, ...setups] }))
  write(widal('gp-widal'), widal('gp-out4k', { outputCap: 4000, readCap: false }), widal('gp-out4k-compact', { outputCap: 4000, readCap: false }))
  const gemini = (id) => ({ id, model: 'gemini/gemini-4-neon-medium', provider: 'google', agent: 'antigravity' })
  const stage = stageOf({ ...neonStage, setupsFile, widalCodeCommit: COMMIT, setups: ['gp-baseline', 'gp-widal', 'gp-out4k', 'gp-out4k-compact'].map(gemini) })
  assert.deepEqual(widalSetups(stage).map((w) => [w.id, w.caps ?? null]), [['gp-widal', null], ['gp-out4k', OUT4K], ['gp-out4k-compact', OUT4K]])
  assert.deepEqual(capSteps(OUT4K), [['output-cap', 'on', '--chars', '4000'], ['read-cap', 'off']])
  assert.deepEqual(capSteps({ readcap: '200' }), [['read-cap', 'on', '--lines', '200']])
  assert.deepEqual(capSteps(null), [])

  const asked = []
  const connects = (capsNow, capsSaid = '') => (path, options) => {
    asked.push([path, options?.caps ?? null])
    return { status: 0, hooks: ['widal-push-gate', 'widal-output-cap'], statusLine: true, said: 'Widal.Code 0.3.2', ...(options?.caps ? { capsNow, capsSaid } : {}) }
  }
  let checked = 0
  const checks = () => {
    checked++
    return HEAD
  }
  const lines = checkWidalCode(stage, { connects: connects('outputcap=4000 readcap=off'), checks })
  assert.equal(checked, 1, 'the checkout is checked once')
  assert.deepEqual(asked, [[resolve(folder), null], [resolve(folder), OUT4K]], 'widal connect runs once per folder and caps')
  assert.deepEqual(lines, [
    `Widal.Code of ${resolve(folder)}, at ${HEAD} with the files of the stage's commit ${COMMIT}: \`widal connect\` writes widal-push-gate, widal-output-cap and the status line.`,
    `Widal.Code of ${resolve(folder)}, at ${HEAD} with the files of the stage's commit ${COMMIT}: \`widal connect\` writes widal-push-gate, widal-output-cap and the status line, and \`widal output-cap on --chars 4000\` and \`widal read-cap off\` leave outputcap=4000 readcap=off.`,
  ])
  assert.throws(() => checkWidalCode(stage, { connects: connects('outputcap=10000 readcap=200', 'widal output-cap on --chars 4000 ended with 1: unknown command'), checks }), new RegExp(`The setup "gp-out4k" runs the Widal.Code of ${resolve(folder)}, whose caps after \`widal output-cap on --chars 4000\` and \`widal read-cap off\` are outputcap=10000 readcap=200 \\(widal output-cap on --chars 4000 ended with 1: unknown command\\), not outputcap=4000 readcap=off\\.`))
  assert.throws(() => checkWidalCode(stage, { connects: connects(null), checks }), /whose caps after .* are not known, not outputcap=4000 readcap=off/)

  // A read cap of another size than the 200 lines that the counts of long reads go by is refused.
  write(widal('gp-widal', { readCap: 400 }))
  assert.throws(() => checkWidalCode(stageOf({ ...stage, setups: [gemini('gp-widal')] }), { connects: () => assert.fail('not asked'), checks }), /The setup "gp-widal" sets the cap on file reads to 400 lines\. The stage runner counts the reads that showed more than 200 lines/)
})

test('widal connect of this checkout and then its commands for the caps leave the caps that the pilot sets', () => {
  const found = widalConnects(ROOT, { caps: OUT4K })
  assert.equal(found.status, 0, found.said)
  assert.deepEqual([found.capsNow, found.capsSaid], ['outputcap=4000 readcap=off', ''])
  assert.deepEqual(widalConnects(ROOT, { caps: { readcap: '200' } }).capsNow, 'outputcap=10000 readcap=200', "a cap the setup does not name keeps Widal.Code's default")
  const refused = widalConnects(ROOT, { caps: { outputcap: '3000' } })
  assert.equal(refused.capsNow, 'outputcap=10000 readcap=200')
  assert.match(refused.capsSaid, /^widal output-cap on --chars 3000 ended with 1: .*--chars is a whole number of characters from 4000 to 128000\./)
  assert.ok(!('capsNow' in widalConnects(ROOT)), 'without caps nothing more runs')
})

test("the committed pilot stage passes the stage runner's check of Widal.Code with this checkout's files", () => {
  const committed = JSON.parse(readFileSync(fileURLToPath(new URL('../bench/harbor/v1-gemini-pilot/stages/gemini-pilot-neon-medium.json', import.meta.url)), 'utf8'))
  const local = stageOf({ ...committed, setupsFile: fileURLToPath(new URL('../bench/harbor/v1-gemini-pilot/setups.json', import.meta.url)) })
  const lines = checkWidalCode(local, { checks: () => HEAD })
  assert.equal(lines.length, 2)
  assert.match(lines[1], /`widal output-cap on --chars 4000` and `widal read-cap off` leave outputcap=4000 readcap=off\.$/)
  assert.deepEqual(widalSetups(local).map((w) => [w.id, w.caps ?? null]), [['gp-widal', null], ['gp-out4k', OUT4K], ['gp-compact', null], ['gp-out4k-compact', OUT4K]])
})

// The correction of 30 Nov 2026 to change 16: a Codex trial without a cost, the OK on the spend, the commit of
// Widal.Code, the stages that run alone, and the check of the Codex files of each block.

const cwSetups = [
  { id: 'cw-baseline', model: 'openai/gpt-6.2-sol', provider: 'openai', agent: 'codex' },
  { id: 'cw-widal', model: 'openai/gpt-6.2-sol', provider: 'openai', agent: 'codex' },
]
const cwStage = (name, over = {}) => stageOf({ ...base, name, out: join(dir, name, 'out'), jobs: join(dir, name, 'jobs'), commands: { openai: ['/x/harbor.sh'] }, env: {}, providerCaps: { openai: 5200 }, setups: cwSetups, blockSize: 7, dockerWait: 0, codexChecks: { outputCap: 1000, capped: ['cw-widal'], effort: 'low' }, ...over })
const cwRecord = (over) => record({ stage: 'unpriced', provider: 'openai', setup: 'cw-baseline', arm: 'cw-baseline', ...over })

test('a Codex trial that ran and has no cost stops the stage after its block, and the forecast does not count it', () => {
  const s = cwStage('unpriced')
  const block = [cwRecord({ task: 'org/task-0', cost: 2 }), cwRecord({ task: 'org/task-0', setup: 'cw-widal', arm: 'cw-widal', cost: null }), cwRecord({ task: 'org/task-1', cost: 2 })]
  const after = stopRule(block, s, { blocksDone: 1, lastBlock: block })
  assert.match(after.why, /^1 trials of the stage ran Codex and have no cost, so their spend is in no cap \(cw-widal on org\/task-0\)\. Find their cost and write it into their records \("cost"\) before the stage goes on$/)
  assert.equal(after.hold, true, 'the stop waits for a person')
  // After a restart, before the next block, no block is the last one: the stop still holds, because the rule
  // reads all the stage's records. It ends when the cost is in the record.
  assert.match(stopRule(block, s, { blocksDone: 0, nextTrials: 3 }).why, /^1 trials of the stage ran Codex and have no cost/)
  const found = block.map((r) => (r.cost === null ? { ...r, cost: 2, costSource: 'found by a person' } : r))
  assert.equal(stopRule(found, s, { blocksDone: 0, nextTrials: 3 }).stop, false)
  // A trial of another stage in the same records folder does not stop this one.
  assert.equal(stopRule(block.map((r) => ({ ...r, stage: 'other' })), s, { blocksDone: 0, nextTrials: 3 }).stop, false)
  // A dry run spends nothing and its trials have no cost.
  assert.equal(stopRule(block, cwStage('unpriced', { dryRun: true, commands: { openai: ['/x/with-made-up-openai-key.sh', '/x/harbor.sh'] } }), { blocksDone: 1, lastBlock: block }).stop, false)
  // A trial without a cost that ended on an error of the harness runs again, and is no such trial.
  const failed = [cwRecord({ cost: null, harnessError: 'EnvironmentStartError' }), ...Array.from({ length: 10 }, (_, i) => cwRecord({ task: `org/task-${i + 1}`, cost: 2 }))]
  assert.equal(stopRule(failed, s, { blocksDone: 1, lastBlock: failed }).stop, false)
  // The mean of the forecast is over the trials with a cost: $4 over two such trials is $2 a trial, so 49
  // more end at $102, over the cap of $100. Counting the trial without a cost would give $1.33 and pass. (A
  // stage without Codex, where a trial without a cost does not stop the stage first.)
  const mixed = [record({ cost: 2 }), record({ task: 'org/task-1', cost: null }), record({ task: 'org/task-2', cost: 2 })]
  assert.match(stopRule(mixed, stageOf(base), { blocksDone: 1, nextTrials: 49 }).why, /at \$2\.00 a trial so far, would take the stage to about \$102\.00/)
  // A Claude Code stage is not stopped by the rule of Codex.
  const claude = [record({ cost: null }), record({ task: 'org/task-1' })]
  assert.equal(stopRule(claude, stageOf(base), { blocksDone: 1, lastBlock: claude }).stop, false)
})

test('a stage whose spend nobody has approved does not start, and an approved one says who approved it', () => {
  assert.throws(() => checkApproval(cwStage('approval', { spendApproval: 'pending' })), /^Error: The stage "approval" waits for a person's OK on its spend \(its cap is \$100, and \$5200 for the provider "openai" over all stages\)\. Record the OK in a correction of bench\/PREREGISTRATION\.md, write who approved and when into the stage file's "spendApproval", and commit it\. Nothing was started\.$/)
  assert.deepEqual(checkApproval(cwStage('approval', { spendApproval: 'a made-up approver, a made-up date' })), ['The stage\'s spend was approved: a made-up approver, a made-up date.'])
  assert.deepEqual(checkApproval(cwStage('approval')), [], 'a stage without the field is not checked')
  assert.throws(() => cwStage('approval', { spendApproval: '' }), /"spendApproval" is "pending", or the name of the person/)
})

test('the Codex setup with Widal.Code has its checkout checked against the stage\'s commit, as the Antigravity setups do', () => {
  // The committed stage file: the Widal.Code setup uploads the checkout that holds the file of setups.
  const committed = JSON.parse(readFileSync(fileURLToPath(new URL('../bench/harbor/v1-codex-widal/stages/codex-cap1000-sol-low.json', import.meta.url)), 'utf8'))
  const local = stageOf({ ...committed, setupsFile: fileURLToPath(new URL('../bench/harbor/v1-codex-widal/setups.json', import.meta.url)) })
  assert.deepEqual(codexWidalSetups(local), [{ id: 'cap1000-sol-low-widal', folder: resolve(fileURLToPath(new URL('..', import.meta.url))), hooks: null }], 'the baseline uploads nothing and is not checked')
  const asked = []
  const checks = (folder, commit) => {
    asked.push([folder, commit])
    return 'c'.repeat(40)
  }
  assert.deepEqual(checkCodexWidalCode(local, { checks }), [`Widal.Code of ${resolve(fileURLToPath(new URL('..', import.meta.url)))}, for Codex: at ${'c'.repeat(40)}, with the files of the stage's commit ${committed.widalCodeCommit}.`])
  assert.deepEqual(asked, [[resolve(fileURLToPath(new URL('..', import.meta.url))), committed.widalCodeCommit]])
  // checkCheckout refuses a stage without the commit, and a checkout that does not run it.
  assert.throws(() => checkCodexWidalCode({ ...local, widalCodeCommit: undefined }), /needs "widalCodeCommit"/)
  assert.throws(() => checkCodexWidalCode(local, { checks: () => { throw new Error('another Widal.Code') } }), /another Widal\.Code/)
  // A stage with no Codex setup that sets up Widal.Code has nothing to check.
  assert.deepEqual(checkCodexWidalCode(stageOf(base)), [])
})

test('a stage that runs alone does not start beside another stage, and no stage starts beside it', () => {
  const alone = cwStage('alone', { runsAlone: true })
  const other = cwStage('other', { out: alone.out })
  const live = new Set([101, 102])
  const alive = (pid) => live.has(pid)
  const releaseOther = claimRun(other, { pid: 101, host: 'runner', alive })
  assert.throws(() => claimRun(alone, { pid: 102, host: 'runner', alive }), /^Error: The stage "alone" runs alone, and "other" runs now \(process 101 on runner, since .*\)\. Start this stage when it has ended\./)
  releaseOther()
  const releaseAlone = claimRun(alone, { pid: 102, host: 'runner', alive })
  assert.throws(() => claimRun(other, { pid: 101, host: 'runner', alive }), /The stage "alone" runs alone, and "alone" runs now/)
  // A note of a process that has ended is removed; a note of another machine counts as running.
  live.delete(102)
  const release = claimRun(other, { pid: 101, host: 'runner', alive })
  assert.ok(!existsSync(join(alone.out, 'running', 'alone.json')))
  release()
  writeFileSync(join(alone.out, 'running', 'far.json'), JSON.stringify({ stage: 'far', pid: 7, host: 'elsewhere', alone: true, started: 'x' }))
  assert.throws(() => claimRun(other, { pid: 101, host: 'runner', alive }), /"far" runs alone, and "far" runs now \(process 7 on elsewhere/)
  releaseAlone()
  // Two stages that do not run alone run side by side.
  const a = claimRun(cwStage('a', { out: join(dir, 'side', 'out') }), { pid: 101, host: 'runner', alive: () => true })
  const b = claimRun(cwStage('b', { out: join(dir, 'side', 'out') }), { pid: 103, host: 'runner', alive: () => true })
  assert.deepEqual(readdirSync(join(dir, 'side', 'out', 'running')).sort(), ['a.json', 'b.json'])
  a()
  b()
})

test('a second start of a stage that runs already is refused, so that its open trials do not run twice', () => {
  const s = cwStage('twice')
  const live = new Set([201])
  const alive = (pid) => live.has(pid)
  const release = claimRun(s, { pid: 201, host: 'runner', alive })
  const note = readFileSync(join(s.out, 'running', 'twice.json'), 'utf8')
  assert.throws(() => claimRun(s, { pid: 202, host: 'runner', alive }), (error) => error instanceof StageRefused && /^The stage "twice" runs already \(process 201 on runner, since .*\)\. A second start would run the same open trials at the same time and pay for them twice, so nothing was started\./.test(error.message))
  assert.equal(readFileSync(join(s.out, 'running', 'twice.json'), 'utf8'), note, 'the note of the first start stays')
  // A stage that runs alone is refused in the same way by its own note.
  const alone = cwStage('twice-alone', { runsAlone: true })
  const releaseAlone = claimRun(alone, { pid: 201, host: 'runner', alive })
  assert.throws(() => claimRun(alone, { pid: 202, host: 'runner', alive }), /The stage "twice-alone" runs already/)
  releaseAlone()
  // When the first process has ended, its note is removed and the stage starts again.
  live.delete(201)
  const again = claimRun(s, { pid: 202, host: 'runner', alive })
  assert.equal(JSON.parse(readFileSync(join(s.out, 'running', 'twice.json'), 'utf8')).pid, 202)
  again()
  release()
  // A note of the same stage on another machine counts as running.
  writeFileSync(join(s.out, 'running', 'twice.json'), JSON.stringify({ stage: 'twice', pid: 7, host: 'elsewhere', alone: false, started: 'x' }))
  assert.throws(() => claimRun(s, { pid: 202, host: 'runner', alive }), /The stage "twice" runs already \(process 7 on elsewhere, since x\)/)
})

/**
 * A made-up Codex trial: the note of Codex's settings and one rollout of the main thread, and maybe one of a
 * subagent. `effort` null writes a turn that names no level, and false no turn at all. Each tool output line
 * carries the limit that Codex 0.171.0 records next to it ("metadata": {"fallback_token_limit_override": N}):
 * by default the cap's (1.2 times the cap, rounded up), or 12,000 without a cap (Codex's own 10,000 tokens);
 * `limit` names another, and null writes no "metadata". An output written as {output, limit} has a limit of
 * its own.
 */
function codexFiles(trial, { task = 'org/task-0', setup = 'cw-baseline', cap = null, limit, note = true, effort = 'low', outputs = [], subagent = null, cost = 0.5 }) {
  const sessions = join(trial, 'agent', 'sessions', '2026', '12', '01')
  mkdirSync(sessions, { recursive: true })
  writeFileSync(join(trial, 'result.json'), JSON.stringify({ task_name: task, trial_name: trial.split('/').pop(), config: { task: { source: 'set' }, agent: { model_name: 'openai/gpt-6.2-sol', kwargs: { setup } } }, agent_result: { cost_usd: cost }, verifier_result: { rewards: { reward: 1 } }, exception_info: null }))
  if (note) writeFileSync(join(trial, 'agent', 'codex-config-at-start.toml'), `web_search = "disabled"\n${cap === null ? '' : `tool_output_token_limit = ${cap}  # Set by Widal.Code\n`}`)
  const all = limit === undefined ? (cap === null ? 12_000 : Math.ceil(cap * 1.2)) : limit
  const tokens = { type: 'event_msg', payload: { type: 'token_count', info: { total_token_usage: { input_tokens: 1000, cached_input_tokens: 800, output_tokens: 50 } } } }
  const turn = (level) => (level === false ? [] : [{ type: 'turn_context', payload: level === null ? { model: 'gpt-6.2-sol' } : { effort: level, model: 'gpt-6.2-sol' } }])
  const line = (item, i) => {
    const own = item !== null && typeof item === 'object' && !Array.isArray(item) && 'output' in item
    const output = own ? item.output : item
    const n = own ? item.limit : all
    return { timestamp: '2026-12-01T04:00:00.000Z', ordinal: i, type: 'response_item', payload: { type: i % 2 ? 'custom_tool_call_output' : 'function_call_output', call_id: `c${i}`, output }, ...(n === null ? {} : { metadata: { fallback_token_limit_override: n } }) }
  }
  const rollout = (id, source, level, texts) => [{ type: 'session_meta', payload: { id, source } }, ...turn(level), ...texts.map(line), tokens].map((e) => JSON.stringify(e)).join('\n')
  writeFileSync(join(sessions, 'rollout-main.jsonl'), `${rollout('main', 'exec', effort, outputs)}\n`)
  if (subagent) writeFileSync(join(sessions, 'rollout-child.jsonl'), `${rollout('child', { subagent: { thread_spawn: { parent_thread_id: 'main' } } }, subagent.effort, subagent.outputs ?? [])}\n`)
}

const LONG = 'x'.repeat(13_000)
/** An output longer than the limit of a cap of 1,000 tokens (1,200 tokens, 4,800 bytes): 1,500 tokens. */
const OVER = 'o'.repeat(6000)
const CUT_TEXT = `Wall time: 0.1 seconds\nOutput:\nstart…3200 tokens truncated…end`

/**
 * A tool output as Codex 0.154.0 wrote it into a rollout on 22 Nov 2026 (a real run with no cap set): a list of
 * parts, the first with the tool's lines above the output. Code mode cut each long output of that run to the
 * default budget of an exec call, 10,000 tokens, with a line of the original count, the number of lines, and the
 * marker in place of the middle; the cut outputs had 40,156 and 40,157 bytes.
 */
const codexOutput = (text) => [{ type: 'input_text', text: 'Script completed\nWall time 0.1 seconds\nOutput:\n' }, { type: 'input_text', text }]
const cutTo = (tokens, original) => codexOutput(`Warning: truncated output (original token count: ${original})\nTotal output lines: 924\n\n${'a'.repeat(tokens * 2)}…${original - tokens} tokens truncated…${'z'.repeat(tokens * 2)}\n\nexit_code=0`)
/** An output that an exec call cut at the budget the model named in its first line, 2,500 tokens: about 10,000 bytes. */
const AT_2500 = cutTo(2500, 20033)
/** An output that an exec call cut at its default budget of 10,000 tokens: about 40,000 bytes. */
const AT_DEFAULT = cutTo(10_000, 20033)
const bytesOf = (output) => Buffer.byteLength(output.map((part) => part.text).join('\n'))

test('the limit that Codex 0.171.0 records next to a tool output is the cap times 1.2, rounded up', () => {
  assert.deepEqual([1000, 2500, 10_000, 1001, 32_000].map(limitOf), [1200, 3000, 12_000, 1202, 38_400])
  for (const cap of [1000, 1001, 1234, 2500, 4000, 10_000, 32_000]) assert.equal(limitOf(cap), codexKeeps(cap).tokens, `${cap}`)
})

test("a Codex trial's files: its cap at the start, its outputs as the tools gave them, the limit that Codex recorded for each, and the effort of its main thread", () => {
  const trial = join(mkdtempSync(join(dir, 'codex-trial-')), 'task-0__cw-widal')
  codexFiles(trial, { cap: 1000, outputs: ['short', CUT_TEXT, [{ type: 'input_text', text: 'Output:' }, { type: 'input_text', text: LONG }], 'Warning: truncated output (original token count: 13448)'], subagent: { effort: 'xhigh', outputs: [CUT_TEXT] } })
  const t = codexTrial(trial, { capTokens: 1000 })
  assert.deepEqual(t.config, { cap: 1000, text: '1000' })
  assert.equal(t.ranSession, true)
  assert.deepEqual(t.efforts, ['low'], 'the subagent\'s level is not the main thread\'s')
  assert.deepEqual([t.outputs, t.cut, t.long], [5, 3, 1], 'the outputs of every thread, with the subagent\'s cut one; only the long one is longer than 1,200 tokens')
  assert.deepEqual([t.longest, t.largestCut], [13_008, 66])
  assert.deepEqual([t.limits, t.noLimit], [{ 1200: 5 }, 0])
  assert.deepEqual([t.spent, t.priced, t.turns, t.noEffort], [true, true, 1, 0])
  // The edge of "long": 4,800 bytes are 1,200 tokens, the cap's limit; 4,801 bytes are 1,201 tokens.
  const edge = join(mkdtempSync(join(dir, 'codex-trial-')), 'task-0__cw-baseline')
  codexFiles(edge, { outputs: ['y'.repeat(4800), 'y'.repeat(4801)] })
  const e = codexTrial(edge, { capTokens: 1000 })
  assert.deepEqual([e.long, e.config, e.limits], [1, { cap: null, text: null }, { 12000: 2 }])
  // Without a cap, nothing counts as long.
  assert.equal(codexTrial(edge).long, 0)
  // A line without "metadata", one whose limit is no whole number, and one with the limit inside the payload
  // (where Codex does not write it) record no limit.
  const none = join(mkdtempSync(join(dir, 'codex-trial-')), 'task-0__cw-widal')
  codexFiles(none, { cap: 1000, outputs: [{ output: 'a', limit: null }, { output: 'b', limit: '1200' }, 'c'] })
  const file = join(none, 'agent', 'sessions', '2026', '12', '01', 'rollout-main.jsonl')
  const moved = readFileSync(file, 'utf8').split('\n').map((l) => (l.includes('"c2"') ? JSON.stringify({ ...JSON.parse(l), metadata: undefined, payload: { ...JSON.parse(l).payload, metadata: { fallback_token_limit_override: 1200 } } }) : l))
  writeFileSync(file, moved.join('\n'))
  assert.deepEqual(['limits', 'noLimit', 'outputs'].map((k) => codexTrial(none, { capTokens: 1000 })[k]), [{}, 3, 3])
  // A trial whose session did not start has no rollout.
  const empty = join(mkdtempSync(join(dir, 'codex-trial-')), 'task-0__x')
  mkdirSync(join(empty, 'agent'), { recursive: true })
  assert.deepEqual(codexTrial(empty), { ranSession: false, spent: false, priced: false, config: null, efforts: [], turns: 0, noEffort: 0, outputs: 0, cut: 0, long: 0, longest: 0, largestCut: 0, limits: {}, noLimit: 0 })
  // A turn that names no level is counted, and so is a main thread with no turn.
  const level = join(mkdtempSync(join(dir, 'codex-trial-')), 'task-0__cw-widal')
  codexFiles(level, { cap: 1000, effort: null, outputs: [OVER] })
  assert.deepEqual(['efforts', 'turns', 'noEffort'].map((k) => codexTrial(level)[k]), [[], 1, 1])
  const noTurn = join(mkdtempSync(join(dir, 'codex-trial-')), 'task-0__cw-widal')
  codexFiles(noTurn, { cap: 1000, effort: false, outputs: [OVER], subagent: { effort: 'xhigh' } })
  assert.deepEqual(['efforts', 'turns', 'noEffort'].map((k) => codexTrial(noTurn)[k]), [[], 0, 0], 'a subagent\'s turn is not the main thread\'s')
})

test('a cut marker in a rollout is the tool\'s own cut: outputs cut at 2,500 and at 10,000 tokens both count as long, and as cut by the tool', () => {
  const trial = join(mkdtempSync(join(dir, 'codex-trial-')), 'task-0__cw-baseline')
  codexFiles(trial, { outputs: [AT_2500, AT_DEFAULT, 'short'] })
  const t = codexTrial(trial, { capTokens: 1000 })
  assert.ok(bytesOf(AT_2500) > 10_000 && bytesOf(AT_2500) < 10_300, `${bytesOf(AT_2500)}`)
  assert.ok(bytesOf(AT_DEFAULT) > 40_000 && bytesOf(AT_DEFAULT) < 40_300, `${bytesOf(AT_DEFAULT)}`)
  assert.deepEqual([t.outputs, t.cut, t.long, t.largestCut, t.longest, t.limits], [3, 2, 2, bytesOf(AT_DEFAULT), bytesOf(AT_DEFAULT), { 12000: 3 }])
})

test('after a block the runner reads the Codex files and stops when a rule of "codexChecks" fails', () => {
  const s = cwStage('codex-check')
  const block = (n) => join(s.jobs, s.name, '{setup}', `block-${n}`, 'job-1')
  const write = (n, setup, over = {}) => codexFiles(join(block(n).replace('{setup}', setup), `task-0__${setup}`), { setup, ...over })
  // Block 1, the cap acting: the capped setup started with the cap, Codex recorded the cap's limit of 1,200
  // tokens and one output was longer; the baseline has no cap, Codex recorded its own limit of 12,000 tokens,
  // and one output was longer than 1,200 tokens.
  write(1, 'cw-widal', { cap: 1000, outputs: [OVER, 'short'] })
  write(1, 'cw-baseline', { outputs: [AT_DEFAULT, 'short'] })
  const good = codexBlockCheck(s, 1)
  assert.equal(good.stop, false)
  assert.deepEqual(good.setups, {
    'cw-baseline': { sessions: 1, outputs: 2, cut: 1, long: 1, longest: bytesOf(AT_DEFAULT), largestCut: bytesOf(AT_DEFAULT), limits: { 12000: 2 }, noLimit: 0, efforts: ['low'], noEffort: 0 },
    'cw-widal': { sessions: 1, outputs: 2, cut: 0, long: 1, longest: 6000, largestCut: 0, limits: { 1200: 2 }, noLimit: 0, efforts: ['low'], noEffort: 0 },
  })
  // No output longer than the cap's limit: the cap cut nothing.
  write(2, 'cw-widal', { cap: 1000, outputs: ['short', 'y'.repeat(4800)] })
  write(2, 'cw-baseline', { outputs: [LONG] })
  const none = codexBlockCheck(s, 2)
  assert.equal(none.why, 'the 1 sessions of "cw-widal" in block 2 show no tool output longer than 1200 tokens, the limit that the cap of 1000 tokens gives (the cap and a fifth more), so the cap cut nothing: no output was that long, or Codex\'s files do not hold the outputs as the tools gave them')
  assert.equal(none.hold, true, 'the stop waits for a person')
  // The baseline shows no output longer than the cap's limit: the cap could change nothing.
  write(3, 'cw-widal', { cap: 1000, outputs: [OVER] })
  write(3, 'cw-baseline', { outputs: ['short'] })
  assert.match(codexBlockCheck(s, 3).why, /^the 1 sessions of "cw-baseline" in block 3 show no tool output longer than 1200 tokens, the limit that the cap of 1000 tokens gives \(the cap and a fifth more\), so the cap could change nothing in them/)
  // The capped setup started without the cap, the baseline with it, a note is missing, the level is another.
  write(4, 'cw-widal', { cap: null, outputs: [OVER] })
  write(4, 'cw-baseline', { cap: 1000, outputs: [AT_DEFAULT] })
  assert.match(codexBlockCheck(s, 4).why, /^the Codex files of block 4 break a rule of the stage: cw-baseline: the trial task-0__cw-baseline started with tool_output_token_limit 1000, which this setup does not set; cw-widal: the trial task-0__cw-widal started with tool_output_token_limit not set, not 1000$/)
  write(5, 'cw-widal', { cap: 1000, outputs: [OVER], note: false })
  write(5, 'cw-baseline', { outputs: [AT_DEFAULT], effort: 'medium' })
  assert.match(codexBlockCheck(s, 5).why, /cw-baseline: the trial task-0__cw-baseline ran at the effort level medium, not low; cw-widal: the trial task-0__cw-widal has no note of Codex's settings/)
  // A session that spent tokens and has no cost and no tokens in Harbor's result (a subagent without a count):
  // its spend is in no cap.
  write(7, 'cw-widal', { cap: 1000, outputs: [OVER], cost: null })
  write(7, 'cw-baseline', { outputs: [AT_DEFAULT] })
  assert.match(codexBlockCheck(s, 7).why, /cw-widal: the trial task-0__cw-widal spent tokens and Harbor gave it no cost and no tokens, so its spend is in no cap$/)
  // A trial that started no session is not read, and a block with no session has nothing to check.
  mkdirSync(join(block(6).replace('{setup}', 'cw-widal'), 'task-0__cw-widal', 'agent'), { recursive: true })
  writeFileSync(join(block(6).replace('{setup}', 'cw-widal'), 'task-0__cw-widal', 'result.json'), JSON.stringify({ task_name: 'org/task-0', trial_name: 'task-0__cw-widal' }))
  assert.equal(codexBlockCheck(s, 6).stop, false)
  // The note says 1000, but Codex cut the model's copies at its own 12,000 tokens (a profile or -c won, for
  // example): Codex did not use the cap.
  write(8, 'cw-widal', { cap: 1000, limit: 12_000, outputs: [OVER, 'short'] })
  write(8, 'cw-baseline', { outputs: [AT_DEFAULT] })
  assert.equal(codexBlockCheck(s, 8).why, 'Codex recorded another limit than 1200 tokens, the limit that the cap of 1000 tokens gives (the cap and a fifth more) for 2 tool outputs of the 1 sessions of "cw-widal" in block 8: 12000 (2) (tokens, with the number of outputs). Codex did not use the cap')
  // One output of the capped setup at another limit is enough to stop it, and the stop names only that one.
  write(13, 'cw-widal', { cap: 1000, outputs: [OVER, { output: 'short', limit: 3000 }] })
  write(13, 'cw-baseline', { outputs: [AT_DEFAULT] })
  assert.match(codexBlockCheck(s, 13).why, /^Codex recorded another limit than 1200 tokens, .* for 1 tool outputs of the 1 sessions of "cw-widal" in block 13: 3000 \(1\) \(tokens, with the number of outputs\)\. Codex did not use the cap$/)
  // The block that stopped the first stages on 30 Nov 2026: the baseline holds outputs that their exec call cut
  // at 2,500 tokens. With the limit that Codex records, the check passes when Codex's own limit is 2,500 tokens
  // (3,000 recorded) or 10,000 (12,000 recorded): both are above the cap's.
  write(9, 'cw-widal', { cap: 1000, outputs: [OVER, AT_2500] })
  write(9, 'cw-baseline', { limit: 3000, outputs: [AT_2500, AT_2500, AT_DEFAULT] })
  const own = codexBlockCheck(s, 9)
  assert.equal(own.stop, false)
  assert.deepEqual([own.setups['cw-baseline'].cut, own.setups['cw-baseline'].limits, own.setups['cw-widal'].cut], [3, { 3000: 3 }, 1])
  // Codex's own limit no larger than the cap's: the cap could change nothing.
  write(10, 'cw-widal', { cap: 1000, outputs: [OVER] })
  write(10, 'cw-baseline', { limit: 1200, outputs: [AT_DEFAULT, { output: 'short', limit: 12_000 }] })
  assert.equal(codexBlockCheck(s, 10).why, 'Codex recorded a limit no larger than 1200 tokens, the limit that the cap of 1000 tokens gives (the cap and a fifth more) for 1 tool outputs of the 1 sessions of "cw-baseline" in block 10, which sets no cap: 1200 (1) (tokens, with the number of outputs). Codex\'s own limit is not above the cap, so the cap could change nothing')
  // A turn of the main thread that names no level, and a main thread with no turn, fail the check of the level.
  write(11, 'cw-widal', { cap: 1000, outputs: [OVER], effort: null })
  write(11, 'cw-baseline', { outputs: [AT_DEFAULT], effort: false })
  const level = codexBlockCheck(s, 11)
  assert.equal(level.why, 'the Codex files of block 11 break a rule of the stage: cw-baseline: the main thread of the trial task-0__cw-baseline has no turn, so its effort level is not known; cw-widal: 1 of the 1 turns of the main thread of the trial task-0__cw-widal name no effort level, so its level is not known')
  assert.deepEqual([level.setups['cw-widal'].noEffort, level.setups['cw-widal'].efforts], [1, []])
  // Codex's files record no limit at all (as Codex 0.154.0 wrote them): the check cannot tell, and stops.
  write(12, 'cw-widal', { cap: 1000, limit: null, outputs: [OVER, 'short'] })
  write(12, 'cw-baseline', { outputs: [AT_DEFAULT] })
  assert.equal(codexBlockCheck(s, 12).why, 'the 1 sessions of "cw-widal" in block 12 have 2 tool outputs, and Codex\'s files record the limit of none of them ("fallback_token_limit_override"), so the check cannot tell what limit Codex used: find out why before the stage goes on')
  // Some outputs without a limit beside others with one: counted, and no stop.
  write(14, 'cw-widal', { cap: 1000, outputs: [OVER, { output: 'short', limit: null }] })
  write(14, 'cw-baseline', { outputs: [AT_DEFAULT, { output: 'short', limit: null }] })
  const some = codexBlockCheck(s, 14)
  assert.equal(some.stop, false)
  assert.deepEqual([some.setups['cw-widal'].noLimit, some.setups['cw-baseline'].noLimit], [1, 1])
  // A stage without "codexChecks" is not checked.
  assert.equal(codexBlockCheck(stageOf(codexStage), 1), null)
  assert.throws(() => cwStage('codex-check', { codexChecks: { outputCap: 1000, capped: ['nobody'] } }), /"codexChecks" needs "capped": the ids of its Codex setups that set the cap \(its Codex setups: cw-baseline, cw-widal\)/)
})

test('in a dry run the rules on tool outputs do not apply, the others do, and no stop waits for a person', () => {
  const s = cwStage('codex-dry', { dryRun: true, commands: { openai: ['/x/bench/with-made-up-openai-key.sh', '/x/harbor.sh'] } })
  const block = (n, setup) => join(s.jobs, s.name, setup, `block-${n}`, 'job-1', `task-0__${setup}`)
  // No model answered, so no tool ran: no output at all passes.
  codexFiles(block(1, 'cw-widal'), { setup: 'cw-widal', cap: 1000 })
  codexFiles(block(1, 'cw-baseline'), { setup: 'cw-baseline' })
  assert.equal(codexBlockCheck(s, 1).stop, false)
  // The notes of Codex's settings and the level are checked as in a stage.
  codexFiles(block(2, 'cw-widal'), { setup: 'cw-widal', cap: null })
  codexFiles(block(2, 'cw-baseline'), { setup: 'cw-baseline' })
  const wrong = codexBlockCheck(s, 2)
  assert.match(wrong.why, /cw-widal: the trial task-0__cw-widal started with tool_output_token_limit not set, not 1000/)
  assert.equal(wrong.hold, false)
  holdStop(s, wrong.why, 1)
  assert.ok(!existsSync(heldFile(s)), 'a dry run keeps no stop')
})

/** A made-up Harbor for a Codex stage: each trial gets Codex's files, as `files` says for its setup and task. */
function madeUpCodexHarbor(files) {
  return async (c) => {
    const setup = c.args.find((a) => a.startsWith('setup=')).slice('setup='.length)
    const job = join(c.folder, `job-${++jobs}`)
    for (const task of c.tasks) codexFiles(join(job, `${task.split('/').pop()}__${setup}`), { task, setup, ...files(setup, task) })
    return { code: 0, output: `${c.tasks.length} trials\n` }
  }
}

test('a Codex stage runs its blocks with the check of the Codex files, its status shows what they hold, and the records of its Widal.Code setup keep the commit', async () => {
  const pin = 'e'.repeat(40)
  const s = cwStage('codex-run', { cap: 1000, widalCodeCommit: pin })
  const widal = [{ id: 'cw-widal', folder: '/opt/bench/widal-code-codex-widal', hooks: null }]
  const checks = () => 'c'.repeat(40)
  const files = (setup) => (setup === 'cw-widal' ? { cap: 1000, outputs: [OVER, 'short'] } : { outputs: [AT_DEFAULT] })
  const end = await runStage(s, { run: madeUpCodexHarbor(files), wait: noWait, widal, checks })
  assert.deepEqual(end, { blocks: 1, blocksDone: 1, stopped: null })
  const records = readRecords(s.out)
  assert.equal(records.length, 14)
  const of = (setup) => records.filter((r) => r.setup === setup)
  assert.deepEqual([...new Set(of('cw-widal').map((r) => `${r.widalCodeCommit} ${r.checkoutCommit} ${r.harnessError}`))], [`${pin} ${'c'.repeat(40)} null`], 'no line WIDAL_AT_START is asked of a Codex session')
  assert.deepEqual([...new Set(of('cw-baseline').map((r) => `${r.widalCodeCommit} ${r.checkoutCommit}`))], ['undefined undefined'])
  const status = readFileSync(join(s.out, 'status-codex-run.md'), 'utf8')
  assert.match(status, new RegExp(`## Codex\\n\\nThe setups with Widal\\.Code run its commit ${pin}, from a checkout at ${'c'.repeat(40)}\\.`))
  assert.match(status, /\| setup \| sessions \| tool outputs \| limits \| without a limit \| long \| cut by the tool \| longest, bytes \| effort levels \| turns without a level \|/)
  assert.match(status, /the cap of 1000 tokens gives 1200, and the 10,000 tokens of Codex's own list of models give 12000\. Long: longer than 1200 tokens \(4800 bytes\), so the cap cuts it\./)
  assert.match(status, /\| cw-baseline \| 7 \| 7 \| 12000 \(7\) \| 0 \| 7 \| 7 \| 40\d{3} \| low \| 0 \|/)
  assert.match(status, /\| cw-widal \| 7 \| 14 \| 1200 \(14\) \| 0 \| 7 \| 0 \| 6000 \| low \| 0 \|/)
  assert.deepEqual(JSON.parse(readFileSync(join(s.out, 'ledger.json'), 'utf8')).checkouts, { 'codex-run': ['c'.repeat(40)] })
  assert.deepEqual(readdirSync(join(s.out, 'running')), [], 'the note that the stage runs is gone')

  // When no output of the capped setup's sessions is longer than the cap's limit, the stage stops after the block.
  const t = cwStage('codex-stop', { cap: 1000, blockSize: 4 })
  const none = (setup) => (setup === 'cw-widal' ? { cap: 1000, outputs: ['short'] } : { outputs: [LONG] })
  const stopped = await runStage(t, { run: madeUpCodexHarbor(none), wait: noWait })
  assert.equal(stopped.blocksDone, 1)
  assert.match(stopped.stopped, /^the 4 sessions of "cw-widal" in block 1 show no tool output longer than 1200 tokens/)
  assert.match(readFileSync(join(t.out, 'status-codex-stop.md'), 'utf8'), /Stopped: the 4 sessions of "cw-widal"/)
  // The stop holds over a restart: the stage does not start, and no Harbor command runs, until a person has
  // removed the file that holds it.
  assert.match(JSON.parse(readFileSync(heldFile(t), 'utf8')).why, /^the 4 sessions of "cw-widal" in block 1 show no tool output longer than 1200 tokens/)
  let ran = 0
  const counted = (c) => {
    ran++
    return madeUpCodexHarbor(none)(c)
  }
  await assert.rejects(runStage(t, { run: counted, wait: noWait }), (error) => {
    assert.ok(error instanceof StageRefused)
    assert.match(error.message, /^The stage "codex-stop" stopped at .* after 1 blocks, and that stop waits for a person: the 4 sessions of "cw-widal" in block 1 show no tool output longer than 1200 tokens/)
    assert.ok(error.message.endsWith(`Find the cause, write what was found and done in a correction of bench/PREREGISTRATION.md, and then remove ${heldFile(t)}. Nothing was started.`), error.message)
    return true
  })
  assert.equal(ran, 0)
  assert.deepEqual(readdirSync(join(t.out, 'running')), [], 'a refused start leaves no note that the stage runs')
  rmSync(heldFile(t))
  const next = await runStage(t, { run: counted, wait: noWait })
  assert.ok(ran > 0)
  assert.match(next.stopped, /in block 2 show no tool output longer than 1200 tokens/)
})

test('a Codex trial without a cost stops the stage, and the stop holds over restarts until its cost is in its record and a person removed the stop', async () => {
  const s = cwStage('codex-unpriced', { cap: 1000, blockSize: 4 })
  // The task without a cost is one of the first block.
  const task = blocksOf(s.tasks, s.blockSize, s.seed)[0][0].task
  const files = (setup, t) => (setup === 'cw-widal' ? { cap: 1000, outputs: [OVER], cost: t === task ? null : 0.5 } : { outputs: [AT_DEFAULT] })
  const first = await runStage(s, { run: madeUpCodexHarbor(files), wait: noWait })
  assert.equal(first.blocksDone, 1)
  assert.equal(first.stopped.split(').')[0], `1 trials of the stage ran Codex and have no cost, so their spend is in no cap (cw-widal on ${task}`)
  // Both rules saw it: the stage's records, and the session's files that show spent tokens.
  const held = JSON.parse(readFileSync(heldFile(s), 'utf8'))
  assert.match(held.why, new RegExp(`^1 trials of the stage ran Codex and have no cost.*; the Codex files of block 1 break a rule of the stage: cw-widal: the trial ${task.split('/').pop()}__cw-widal spent tokens`))
  assert.throws(() => checkHeld(s), StageRefused)
  // A person removes the stop without writing the cost into the record: the rule reads the records before the
  // next block, stops again, and holds the stop again. No block runs.
  rmSync(heldFile(s))
  const again = await runStage(s, { run: madeUpCodexHarbor(files), wait: noWait })
  assert.deepEqual([again.blocksDone, existsSync(heldFile(s))], [0, true])
  assert.match(again.stopped, /^1 trials of the stage ran Codex and have no cost/)
  // With the cost in the record and the stop removed, the stage goes on.
  const record = join(s.out, 'harbor', 'cw-widal', `${task.replace('/', '_')}-r1.json`)
  writeFileSync(record, JSON.stringify({ ...JSON.parse(readFileSync(record, 'utf8')), cost: 0.5, costSource: 'found by a person' }))
  rmSync(heldFile(s))
  // Its first block ran no trial in this start, so its files, checked when it ran, do not stop it again.
  const on = await runStage(s, { run: madeUpCodexHarbor((setup) => (setup === 'cw-widal' ? { cap: 1000, outputs: [OVER] } : { outputs: [AT_DEFAULT] })), wait: noWait })
  assert.deepEqual(on, { blocks: 2, blocksDone: 2, stopped: null })
  assert.ok(!existsSync(heldFile(s)))
})
