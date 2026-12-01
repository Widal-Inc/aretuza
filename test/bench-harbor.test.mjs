// The benchmark on public task sets through Harbor (bench/harbor.mjs): reading Harbor's results
// into records, and the report with intervals. Uses a made-up jobs folder in a temp folder.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { agyEnvOf, agyStepsOf, capsWanted, CODEX_REFUSAL, codexRefused, costOf, endOf, importJobs, linesRead, READ_CAP_LINES, SHELL_ERROR, WIDAL_NOT_CONNECTED, widalOf, markCost, markdown, markUsageLimit, markVerifier, readRecords, recordOf, report, sessionCost, taskFile, trialsOf, USAGE_LIMIT, usageLimitReached, verifierBlocked } from '../bench/harbor.mjs'
import { signTest } from '../bench/stats.mjs'

const dir = mkdtempSync(join(tmpdir(), 'widal-code-bench-harbor-test-'))

/** A result.json of Harbor's, with only the fields the benchmark reads. */
function result({ task, setup, set = 'set-a', cost = 1, reward = 1, seconds = 100, error = null }) {
  const start = Date.parse('2026-11-22T10:00:00Z')
  return {
    task_name: task,
    trial_name: `${task}__${setup}`,
    config: { task: { source: set }, agent: { kwargs: { setups: '/x/setups.json', setup }, model_name: 'anthropic/claude-fable-5-2' } },
    agent_info: { name: 'claude-code', version: '2.1.330', model_info: { name: 'claude-fable-5-2', provider: 'anthropic' } },
    agent_result: cost === null ? null : { cost_usd: cost, n_input_tokens: 1000, n_cache_tokens: 800, n_output_tokens: 50 },
    verifier_result: reward === null ? null : { rewards: { reward } },
    exception_info: error ? { exception_type: error, exception_message: 'x', exception_traceback: '', occurred_at: '2026-11-22T10:00:00Z' } : null,
    started_at: new Date(start).toISOString(),
    agent_execution: { started_at: new Date(start).toISOString(), finished_at: new Date(start + seconds * 1000).toISOString() },
  }
}

function writeTrial(jobs, r) {
  const folder = join(jobs, 'job-1', r.trial_name)
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'result.json'), JSON.stringify(r))
}

test('a trial becomes a record with the setup as its arm', () => {
  const r = recordOf(result({ task: 'org/task-1', setup: 'baseline', cost: 2.5, reward: 1, seconds: 90 }))
  assert.equal(r.arm, 'baseline')
  assert.equal(r.task, 'org/task-1')
  assert.equal(r.taskSet, 'set-a')
  assert.equal(r.cost, 2.5)
  assert.equal(r.seconds, 90)
  assert.equal(r.closed, true)
  assert.equal(r.harnessError, null)
  assert.deepEqual(r.tokens, { input: 1000, cache: 800, output: 50 })
  assert.equal(recordOf(result({ task: 't', setup: 'x', reward: 0.5 })).closed, false, 'a partial reward is not solved')
  assert.equal(recordOf(result({ task: 't', setup: 'x' }), { arm: 'given' }).arm, 'given')
})

test('an error before the agent spent anything is the harness', () => {
  const r = recordOf(result({ task: 't', setup: 'x', cost: null, reward: null, error: 'EnvironmentStartError' }))
  assert.equal(r.harnessError, 'EnvironmentStartError')
  const agentError = recordOf(result({ task: 't', setup: 'x', cost: 1.2, reward: 0, error: 'AgentTimeoutError' }))
  assert.equal(agentError.harnessError, null, 'a session that spent money and then failed is the agent\'s miss')
  assert.equal(agentError.error, 'AgentTimeoutError')
})

test('task names become file names without slashes', () => {
  assert.equal(taskFile('org/name:1.0 x'), 'org_name_1.0_x')
})

test('import and report: each arm against the baseline, with intervals', () => {
  const jobs = join(dir, 'jobs')
  const out = join(dir, 'out')
  const tasks = ['a/t1', 'a/t2', 'a/t3', 'b/t4', 'b/t5', 'b/t6']
  tasks.forEach((task, i) => {
    const set = task.startsWith('a/') ? 'set-a' : 'set-b'
    writeTrial(jobs, result({ task, setup: 'baseline', set, cost: 2 + i, seconds: 200 }))
    writeTrial(jobs, result({ task, setup: 'cheaper', set, cost: (2 + i) / 2, seconds: 100, reward: i === 5 ? 0 : 1 }))
  })
  writeTrial(jobs, result({ task: 'b/t7', setup: 'cheaper', set: 'set-b', cost: null, reward: null, error: 'EnvironmentStartError' }))

  const records = importJobs(jobs, out)
  assert.equal(records.length, 13)
  assert.ok(existsSync(join(out, 'harbor', 'cheaper', 'a_t1-r1.json')))
  const back = readRecords(out)
  assert.equal(back.length, 13)

  const r = report(back)
  const cheaper = r.arms.find((x) => x.arm === 'cheaper')
  assert.equal(cheaper.tasks, 6, 'the trial with the harness error counts in no total')
  assert.equal(cheaper.solved, 5)
  assert.equal(cheaper.solvedOnlyBaseline, 1)
  assert.ok(Math.abs(cheaper.costRatio.ratio - 0.5) < 1e-9)
  assert.ok(Math.abs(cheaper.timeRatio.ratio - 0.5) < 1e-9)
  assert.equal(cheaper.costSign.less, 6)
  assert.equal(r.failed.length, 1)
  assert.deepEqual(r.bySet.map((s) => s.set), ['set-a', 'set-b'])

  const text = markdown(r)
  assert.match(text, /\| cheaper \| 6 \| 6 \| 5 = 83%/)
  assert.match(text, /-16\.7 \(/)
  assert.match(text, /-50% \(-50% to -50%\)/)
  assert.match(text, /## set-b/)
  assert.match(text, /EnvironmentStartError/)
})

test('the sign test counts both directions and leaves ties out', () => {
  assert.deepEqual(signTest([{ a: 1, b: 2 }, { a: 1, b: 1 }]), { less: 1, n: 1, chance: 1 })
  const all = signTest(Array.from({ length: 13 }, () => ({ a: 1, b: 2 })))
  assert.equal(all.less, 13)
  assert.ok(Math.abs(all.chance - 2 / 2 ** 13) < 1e-12)
  assert.deepEqual(signTest([]), { less: 0, n: 0, chance: null })
})

test('report with two runs per task, an unranked arm, a quality margin and excluded tasks', () => {
  const rec = (task, arm, rep, cost, closed, stage = 'main') => ({ task, arm, rep, cost, closed, seconds: 10, stage, taskSet: 's', harnessError: null })
  const records = []
  for (let i = 0; i < 20; i++) {
    const t = `t${i}`
    for (const rep of [1, 2]) {
      records.push(rec(t, 'baseline', rep, 2, i % 5 !== 0 || rep === 1))
      records.push(rec(t, 'tool', rep, 1, true))
      records.push(rec(t, 'other', rep, 1.9, true))
      records.push(rec(t, 'limited', rep, 1.5, true))
    }
  }
  records.push(rec('tuned', 'tool', 1, 0.1, true), rec('tuned', 'baseline', 1, 9, false))
  records.push(rec('t0', 'tool', 1, 5, true, 'pilot'))
  const r = report(records, { stages: ['main'], unranked: ['limited'], margin: 0.03, exclude: ['tuned'] })
  const tool = r.arms.find((x) => x.arm === 'tool')
  assert.equal(tool.tasks, 20)
  assert.equal(tool.runs, 40)
  assert.ok(Math.abs(tool.costRatio.ratio - 0.5) < 1e-9, 'the excluded task and the other stage count in no number')
  assert.ok(tool.costChanceHolm >= tool.costSign.chance)
  assert.equal(tool.keepsQuality, true)
  assert.deepEqual(r.unranked.map((x) => x.arm), ['limited'])
  assert.ok(!r.arms.some((x) => x.arm === 'limited'))
  assert.equal(r.unranked[0].costChanceHolm, undefined)
  assert.equal(r.noise.tasks, 20)
  assert.ok(Math.abs(r.noise.discordance - 0.2) < 1e-9)
  const text = markdown(r)
  assert.match(text, /## Reported, not ranked/)
  assert.match(text, /## Noise between two runs of the baseline/)
  assert.match(text, /keeps quality \(margin 3 points\)/)
  assert.match(text, /1 tasks are left out/)
})

test('a trial with tokens but no reported cost is priced from its tokens', async () => {
  const { costOf } = await import('../bench/harbor.mjs')
  assert.deepEqual(costOf({ cost_usd: 1.5 }, 'x'), { cost: 1.5, costSource: 'reported' })
  const c = costOf({ cost_usd: null, n_input_tokens: 100_000, n_cache_tokens: 0, n_output_tokens: 0 }, "openai/gpt-6.1-sol")
  assert.equal(c.costSource, 'tokens')
  assert.ok(Math.abs(c.cost - 0.2) < 1e-9, String(c.cost))
  assert.deepEqual(costOf({ n_input_tokens: 5, n_output_tokens: 5 }, 'no-such-model'), { cost: null, costSource: null })
  // The tokens of a whole trial are many calls: 5 million input tokens at $2 a million is $10, not the
  // price of one long prompt.
  const sum = costOf({ n_input_tokens: 5_000_000, n_cache_tokens: 4_000_000, n_output_tokens: 100_000 }, 'openai/gpt-6.2-sol')
  assert.ok(Math.abs(sum.cost - (2 + 0.4 + 1)) < 1e-9, String(sum.cost))
})

test("a Codex trial that ended on an error after it spent tokens is the agent's miss, not the harness's", () => {
  const r = recordOf({
    task_name: 't1', trial_name: 't1__a', config: { agent: { model_name: 'openai/gpt-6.2-sol', kwargs: { setup: 'openai-sol' } } },
    agent_result: { cost_usd: null, n_input_tokens: 200_000, n_cache_tokens: 100_000, n_output_tokens: 5_000 },
    exception_info: { exception_type: 'AgentTimeoutError' },
  })
  assert.equal(r.costSource, 'tokens')
  assert.equal(r.harnessError, null)
  assert.equal(r.error, 'AgentTimeoutError')
})

test('import files a trial only under its own setup, and keeps a finished trial over a failed rerun', () => {
  const jobs = join(dir, 'jobs-two-runs')
  const out = join(dir, 'out-two-runs')
  const first = result({ task: 'a/t1', setup: 'baseline', cost: 2 })
  const second = result({ task: 'a/t1', setup: 'baseline-2', cost: 3 })
  writeTrial(jobs, first)
  writeTrial(jobs, second)
  importJobs(jobs, out, { arm: 'baseline', rep: 1, setup: 'baseline' })
  importJobs(jobs, out, { arm: 'baseline', rep: 2, setup: 'baseline-2' })
  const back = readRecords(out).sort((x, y) => x.rep - y.rep)
  assert.deepEqual(back.map((r) => [r.rep, r.cost]), [[1, 2], [2, 3]])

  const again = join(dir, 'jobs-rerun')
  writeTrial(again, { ...result({ task: 'a/t1', setup: 'baseline', cost: null, reward: null, error: 'AgentSetupTimeoutError' }), trial_name: 'a/t1__rerun' })
  const written = importJobs(again, out, { arm: 'baseline', rep: 1, setup: 'baseline' })
  assert.equal(written.length, 0)
  assert.equal(readRecords(out).find((r) => r.rep === 1).cost, 2, 'the finished trial stays')
})

test('a verifier that could not reach GitHub marks the record, at import and afterwards', () => {
  assert.equal(verifierBlocked('downloading uv 0.9.5\ncurl: (7) Failed to connect to github.com port 443 after 0 ms'), true)
  assert.equal(verifierBlocked('curl: (7) Failed to connect to raw.githubusercontent.com port 443'), true)
  assert.equal(verifierBlocked('1 passed'), false)
  const jobs = join(dir, 'jobs-verifier')
  const out = join(dir, 'out-verifier')
  const r = result({ task: 'tb/t1', setup: 'baseline', reward: 0 })
  writeTrial(jobs, r)
  const folder = join(jobs, 'job-1', r.trial_name)
  importJobs(jobs, out)
  assert.equal(readRecords(out)[0].verifierBlocked, false)
  mkdirSync(join(folder, 'verifier'), { recursive: true })
  writeFileSync(join(folder, 'verifier', 'test-stdout.txt'), 'curl: (7) Failed to connect to github.com port 443 after 0 ms')
  assert.deepEqual(markVerifier(jobs, out), { seen: 1, marked: 1 })
  assert.equal(readRecords(out)[0].verifierBlocked, true)
  importJobs(jobs, out)
  assert.equal(readRecords(out)[0].verifierBlocked, true, 'import reads the verifier log too')
})

test('a task whose verifier could not reach GitHub counts in cost but in no solved number', () => {
  const rec = (task, arm, rep, cost, closed, verifierBlocked = false) => ({ task, arm, rep, cost, closed, seconds: 10, stage: 'main', taskSet: 's', harnessError: null, verifierBlocked })
  const records = []
  for (let i = 0; i < 10; i++) for (const rep of [1, 2]) records.push(rec(`t${i}`, 'baseline', rep, 2, true), rec(`t${i}`, 'tool', rep, 1, i !== 0))
  // The blocked task: one trial of one arm is marked, and the task leaves every arm's solved numbers.
  for (const rep of [1, 2]) records.push(rec('tb', 'baseline', rep, 2, false, rep === 1), rec('tb', 'tool', rep, 1, false))
  const r = report(records)
  const tool = r.arms.find((x) => x.arm === 'tool')
  const base = r.arms.find((x) => x.arm === 'baseline')
  assert.deepEqual(r.unscored, ['tb'])
  assert.equal(tool.tasks, 11, 'the task still counts in cost')
  assert.equal(tool.scoredRuns, 20)
  assert.equal(tool.solved, 18)
  assert.equal(base.solved, 20)
  assert.equal(base.solvedShare.share, 1)
  assert.equal(tool.solvedOnlyBaseline, 2)
  assert.ok(Math.abs(tool.costRatio.ratio - 0.5) < 1e-9)
  assert.equal(r.noise.tasks, 10)
  assert.equal(r.noise.costTasks, 11)
  const text = markdown(r)
  assert.match(text, /1 tasks count in cost and time but in no solved number/)
  assert.match(text, /## Tasks whose tests could not reach GitHub/)
  assert.match(text, /- tb/)
})

// The usage limit of the model account. The texts are made up after what the runs showed: the API's
// error 400 as Claude Code prints it, in the last line of the agent's output or in Harbor's exception.

const LIMIT_MESSAGE = 'You have reached your specified API usage limits. You will regain access on 2026-12-01 at 00:00 UTC.'
const API_ERROR = `API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"${LIMIT_MESSAGE}"}}`
// An account that pays from a credit balance and has used it up. The stage "haiku-tools" showed on
// 28 Nov 2026 how Claude Code ends such a session: a result that is an error, with these words and fields.
const CREDIT_RESULT = 'Credit balance is too low'
const CREDIT_END = { is_error: true, api_error_status: 400, terminal_reason: 'api_error' }
/** Lines of Claude Code's output: what the model says, what a tool gives back, and how the session ends. */
const says = (text) => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] } })
const tool = (text) => JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', content: text }] } })
const ends = (text, over = {}) => JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: text, ...over })

function writeOutput(jobs, r, text, name = 'claude-code.txt') {
  const folder = join(jobs, 'job-1', r.trial_name, 'agent')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, name), text)
}

test('the text of the usage limit is matched in any case of letters, and nothing near it', () => {
  assert.ok(USAGE_LIMIT.test(LIMIT_MESSAGE))
  assert.ok(USAGE_LIMIT.test('API ERROR 400: USAGE LIMITS REACHED'))
  assert.ok(USAGE_LIMIT.test('Claude AI usage limit reached'))
  assert.ok(USAGE_LIMIT.test("You've hit your usage limit."))
  // The limits of a Claude subscription.
  assert.ok(USAGE_LIMIT.test('5-hour limit reached ∙ resets 3pm'))
  assert.ok(USAGE_LIMIT.test('Weekly limit reached ∙ resets Dec 4'))
  assert.ok(USAGE_LIMIT.test("You've hit your limit · resets 2am (America/Los_Angeles)"))
  assert.ok(USAGE_LIMIT.test('Opus limit reached, now using Sonnet'))
  assert.ok(USAGE_LIMIT.test('harbor.agents.installed.base.ApiUsageLimitError'))
  assert.ok(USAGE_LIMIT.test('ApiRateLimitError'), 'how Harbor ends a session that the plan of a subscription stopped')
  assert.ok(USAGE_LIMIT.test(CREDIT_RESULT))
  assert.ok(USAGE_LIMIT.test('API ERROR 400: YOUR CREDIT BALANCE IS TOO LOW TO USE THE API'))
  for (const other of ['API Error: 429 rate limit', 'Reached maximum budget ($4)', 'Reached max turns (40)', 'the time limit of the task was reached', 'the output limit was hit', 'API Error: 500 Internal server error', 'the limit of the context window', 'the balance of the account', '']) assert.ok(!USAGE_LIMIT.test(other), other)
})

test('only the agent\'s own last words count, not the model\'s text or a tool\'s output', () => {
  const quoted = [says(`The test expects "${LIMIT_MESSAGE}"`), tool(`raise UsageError("usage limit reached")`), ends('Done. The client now reports "usage limit reached".')].join('\n')
  assert.equal(endOf(quoted), '', 'a session that ended well has no error line')
  assert.equal(usageLimitReached({}, quoted), false)

  const refused = [says('I will read the file.'), says(API_ERROR), ends(API_ERROR, { is_error: true })].join('\n')
  assert.equal(endOf(refused), ends(API_ERROR, { is_error: true }))
  assert.equal(usageLimitReached({}, refused), true)

  assert.equal(usageLimitReached({}, JSON.stringify({ type: 'result', subtype: 'error_during_execution', result: 'usage limit reached' })), true, 'a result whose subtype is an error')
  assert.equal(usageLimitReached({}, JSON.stringify({ type: 'turn.failed', error: { message: "You've hit your usage limit." } })), true, 'a failed turn of Codex is an error line too')
  assert.equal(usageLimitReached({}, 'Claude AI usage limit reached|1764547200\n'), true, 'a line that is not JSON is the program\'s own')
  assert.equal(usageLimitReached({}, ends('Reached maximum budget ($4)', { subtype: 'error_max_budget_usd', is_error: true })), false, 'the budget of one session is the agent\'s own limit')
  assert.equal(usageLimitReached({}, '{"type":"result","is_error":true,"result":"usage limit reached'), false, 'half a line is not read')

  const exception = (type, message) => ({ exception_info: { exception_type: type, exception_message: message } })
  assert.equal(usageLimitReached(exception('NonZeroAgentExitCodeError', `Command failed (exit 1): claude --print\nstdout: ${API_ERROR}\nstderr: None`)), true)
  assert.equal(usageLimitReached(exception('ApiUsageLimitError', 'Command failed (exit 1)')), true, 'Harbor names the error itself')
  assert.equal(usageLimitReached(exception('AgentTimeoutError', 'Agent execution timed out after 3000 seconds')), false)
  // Harbor names a killed process ApiRateLimitError when the task's prompt in the command says "rate-limited".
  const killed = exception('ApiRateLimitError', `Command failed (exit 137): agy --prompt='The client is anonymous-rate-limited with HTTP 403'`)
  assert.equal(usageLimitReached(killed), false, 'a process killed at the time limit did not stop at a usage limit')
  assert.equal(usageLimitReached(killed, 'AGY_ERROR: {"status":"RESOURCE_EXHAUSTED"}'), true, 'the agent\'s own line still counts')
  assert.equal(usageLimitReached(exception('ApiRateLimitError', 'Command failed (exit 1): claude --print')), true, 'a process that ended itself keeps Harbor\'s name')
})

test('a trial that ended at the usage limit is an error of the harness, also when it spent money', () => {
  const refused = ends(API_ERROR, { is_error: true })
  // The session spent $0.07 before the account was refused, and the verifier gave reward 0.
  const spent = recordOf(result({ task: 't', setup: 'x', cost: 0.07, reward: 0, error: 'NonZeroAgentExitCodeError' }), { output: refused })
  assert.equal(spent.harnessError, 'UsageLimitReached')
  assert.equal(spent.error, 'UsageLimitReached')
  assert.equal(spent.closed, false)
  assert.equal(spent.cost, 0.07, 'the money was spent, so the ledger still counts it')
  // Claude Code ended with exit code 0, so Harbor saw no error at all.
  const quiet = recordOf(result({ task: 't', setup: 'x', cost: 0.07, reward: 0 }), { output: refused })
  assert.equal(quiet.harnessError, 'UsageLimitReached')
  // The same trial without that line is the agent's miss, as before.
  const miss = recordOf(result({ task: 't', setup: 'x', cost: 0.07, reward: 0, error: 'NonZeroAgentExitCodeError' }), { output: ends('I could not fix it.') })
  assert.equal(miss.harnessError, null)
  assert.equal(miss.error, 'NonZeroAgentExitCodeError')
})

test('a trial that the account refused for too little credit is an error of the harness too', () => {
  // Claude Code ends such a session with a result that is an error and says so, with subtype "success".
  const refused = ends(CREDIT_RESULT, CREDIT_END)
  assert.equal(usageLimitReached({}, refused), true)
  // The session worked for 19 turns and spent $0.02 before the account refused the next call.
  const spent = recordOf(result({ task: 't', setup: 'x', cost: 0.02, reward: 0, error: 'NonZeroAgentExitCodeError' }), { output: [says('I will read the file.'), refused].join('\n') })
  assert.equal(spent.harnessError, 'UsageLimitReached')
  assert.equal(spent.error, 'UsageLimitReached')
  assert.equal(spent.cost, 0.02, 'the money was spent, so the ledger still counts it')
  // Refused at the first call: no cost, and Harbor's exception holds the agent's last line.
  const first = recordOf(result({ task: 't', setup: 'x', cost: null, reward: null, error: 'NonZeroAgentExitCodeError' }), { output: refused })
  assert.equal(first.harnessError, 'UsageLimitReached')
  // A model that only writes the words, in a session that ended well, is not refused.
  assert.equal(usageLimitReached({}, [says(`The API says "${CREDIT_RESULT}"`), tool(`raise BillingError("${CREDIT_RESULT}")`), ends(`Done. The client now shows "${CREDIT_RESULT}".`)].join('\n')), false)
  // A session that went on: the account refused a request, then a background command of the session
  // ended and woke it, the account answered again, and the session ended with its answer. It counts as
  // refused, because it did not run as the other sessions did.
  const wentOn = [says('I will run the tests in the background.'), refused, says('The tests pass.'), ends('The fix is in place and the tests pass.')].join('\n')
  assert.equal(usageLimitReached({}, wentOn), true)
  assert.equal(recordOf(result({ task: 't', setup: 'x', cost: 0.3, reward: 1 }), { output: wentOn }).harnessError, 'UsageLimitReached')
})

test('mark-usage-limit marks the records of refused trials that were written before, and no other record', () => {
  const jobs = join(dir, 'jobs-credit')
  const out = join(dir, 'out-credit')
  const refused = `${says('I will read the file.')}\n${ends(CREDIT_RESULT, CREDIT_END)}\n`
  const trials = {
    spent: result({ task: 'c/t1', setup: 'baseline', cost: 0.02, reward: 0, error: 'NonZeroAgentExitCodeError' }),
    quiet: result({ task: 'c/t2', setup: 'baseline', cost: 0.03, reward: 0 }),
    first: result({ task: 'c/t3', setup: 'baseline', cost: null, reward: null, error: 'NonZeroAgentExitCodeError' }),
    solved: result({ task: 'c/t4', setup: 'baseline', cost: 2, reward: 1 }),
    missed: result({ task: 'c/t5', setup: 'baseline', cost: 2, reward: 0, error: 'NonZeroAgentExitCodeError' }),
  }
  for (const r of Object.values(trials)) writeTrial(jobs, r)
  for (const name of ['spent', 'quiet', 'first']) writeOutput(jobs, trials[name], refused)
  writeOutput(jobs, trials.solved, `${ends('Done.')}\n`)
  writeOutput(jobs, trials.missed, `${ends('I could not fix it.')}\n`)
  // The records as a stage wrote them before the harness knew the words: what the agent "ended" itself.
  const old = (r, harnessError) => ({ v: 1, source: 'harbor', task: r.task_name, arm: 'baseline', rep: 1, trial: r.trial_name, cost: r.agent_result?.cost_usd ?? null, reward: 0, closed: false, error: r.exception_info?.exception_type ?? null, harnessError, stage: 'main' })
  mkdirSync(join(out, 'harbor', 'baseline'), { recursive: true })
  const fileOf = (r) => join(out, 'harbor', 'baseline', `${taskFile(r.task_name)}-r1.json`)
  writeFileSync(fileOf(trials.spent), JSON.stringify(old(trials.spent, null)))
  writeFileSync(fileOf(trials.quiet), JSON.stringify(old(trials.quiet, null)))
  writeFileSync(fileOf(trials.first), JSON.stringify(old(trials.first, 'NonZeroAgentExitCodeError')))
  writeFileSync(fileOf(trials.solved), JSON.stringify({ ...old(trials.solved, null), reward: 1, closed: true }))
  // The record of c/t5 is of a later trial of the same task, which ran again: the old trial must not mark it.
  writeFileSync(fileOf(trials.missed), JSON.stringify({ ...old(trials.missed, null), trial: 'c/t5__again' }))
  const before = readRecords(out)

  assert.deepEqual(markUsageLimit(jobs, out, { write: false }), { seen: 4, refused: 3, changed: 3 })
  assert.deepEqual(readRecords(out), before, 'a dry run writes nothing')

  assert.deepEqual(markUsageLimit(jobs, out), { seen: 4, refused: 3, changed: 3 })
  const after = new Map(readRecords(out).map((r) => [r.task, r]))
  for (const task of ['c/t1', 'c/t2', 'c/t3']) {
    assert.equal(after.get(task).harnessError, 'UsageLimitReached', task)
    assert.equal(after.get(task).error, 'UsageLimitReached', task)
  }
  assert.equal(after.get('c/t1').cost, 0.02, 'no other field changes')
  assert.equal(after.get('c/t4').harnessError, null)
  assert.equal(after.get('c/t4').closed, true)
  assert.equal(after.get('c/t5').harnessError, null)
  assert.equal(after.get('c/t5').error, 'NonZeroAgentExitCodeError')
  assert.deepEqual(markUsageLimit(jobs, out), { seen: 4, refused: 3, changed: 0 }, 'a second pass changes nothing')
})

// A request of the session as Claude Code writes it, with where it ran, and a result line with the cost of
// the session until then.
const request = (geo = 'us') => JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 10, output_tokens: 5, inference_geo: geo } } })
const costs = (total) => ends('Done.', { total_cost_usd: total })

test('the cost of a session is in its last result line, and the model\'s text is not read as one', () => {
  const jobs = join(dir, 'jobs-lines')
  const woken = result({ task: 'l/t1', setup: 'baseline', cost: 0.3025 })
  writeTrial(jobs, woken)
  // The session ended its work, and a background command woke it twice. A tool printed a line that looks
  // like a result line, and the model wrote one: both sit inside JSON strings.
  const fake = JSON.stringify({ type: 'result', total_cost_usd: 99 })
  writeOutput(jobs, woken, [request(), costs(0.3025), tool(fake), says(fake), request(), costs(0.3107), request(), costs(0.3186), ''].join('\n'))
  const file = join(jobs, 'job-1', woken.trial_name, 'agent', 'claude-code.txt')
  assert.deepEqual(sessionCost(file), { lines: 3, cost: 0.3186, usOnly: true })
  assert.equal(sessionCost(join(jobs, 'job-1', 'no-such-trial', 'agent', 'claude-code.txt')), null)

  const record = recordOf(woken, { session: sessionCost(file) })
  assert.equal(record.cost, 0.3186)
  assert.equal(record.costSource, 'reported')
  assert.equal(record.resultLines, 3)
  assert.equal(record.costFramework, 0.3025, 'what Harbor handed over stays in the record')

  // A long output is read in parts: a result line after more than one part is still found.
  const long = result({ task: 'l/t2', setup: 'baseline', cost: 0.5 })
  writeTrial(jobs, long)
  writeOutput(jobs, long, [request('global'), costs(0.5), tool('é'.repeat(900_000)), tool('x'.repeat(700_000)), request('global'), costs(0.75), ''].join('\n'))
  assert.deepEqual(sessionCost(join(jobs, 'job-1', long.trial_name, 'agent', 'claude-code.txt')), { lines: 2, cost: 0.75, usOnly: false })
})

test('a session without a result line has an estimated cost, on the scale of the reported ones', () => {
  const agent = { cost_usd: 0.4, n_input_tokens: 1000, n_cache_tokens: 800, n_output_tokens: 50 }
  // Cut off at the time limit: no result line. Harbor's estimate is at list prices.
  const us = costOf(agent, 'claude-haiku-5-5', { lines: 0, cost: null, usOnly: true })
  assert.equal(us.costSource, 'estimated')
  assert.ok(Math.abs(us.cost - 0.44) < 1e-12)
  assert.deepEqual(costOf(agent, 'claude-haiku-5-5', { lines: 0, cost: null, usOnly: false }), { cost: 0.4, costSource: 'estimated' })
  // One result line: the session's own cost. Result lines without a cost, or no output: what Harbor hands over.
  assert.deepEqual(costOf(agent, 'claude-haiku-5-5', { lines: 1, cost: 0.41, usOnly: true }), { cost: 0.41, costSource: 'reported' })
  assert.deepEqual(costOf(agent, 'claude-haiku-5-5', { lines: 1, cost: null, usOnly: true }), { cost: 0.4, costSource: 'reported' })
  assert.deepEqual(costOf(agent, 'claude-haiku-5-5', null), { cost: 0.4, costSource: 'reported' })
  // A session that never made a request has no estimate, and stays an error of the harness.
  const none = recordOf(result({ task: 'l/t3', setup: 'baseline', cost: null, reward: null, error: 'AgentSetupTimeoutError' }), { session: { lines: 0, cost: null, usOnly: false } })
  assert.equal(none.cost, null)
  assert.equal(none.harnessError, 'AgentSetupTimeoutError')
  assert.equal(none.resultLines, 0)
  // A session that was cut off after it spent money is the agent's, with its estimate.
  const cut = recordOf(result({ task: 'l/t4', setup: 'baseline', cost: 0.4, reward: 0, error: 'AgentTimeoutError' }), { session: { lines: 0, cost: null, usOnly: true } })
  assert.equal(cut.costSource, 'estimated')
  assert.equal(cut.harnessError, null)
})

test('import takes the cost from the session\'s output, and mark-cost does the same for records written before', () => {
  const jobs = join(dir, 'jobs-cost')
  const out = join(dir, 'out-cost')
  const trials = {
    once: result({ task: 'm/t1', setup: 'baseline', cost: 1.5 }),
    woken: result({ task: 'm/t2', setup: 'baseline', cost: 0.2 }),
    cut: result({ task: 'm/t3', setup: 'baseline', cost: 1, reward: 0, error: 'AgentTimeoutError' }),
    gone: result({ task: 'm/t4', setup: 'baseline', cost: 0.7 }),
    again: result({ task: 'm/t5', setup: 'baseline', cost: 0.2 }),
  }
  for (const r of Object.values(trials)) writeTrial(jobs, r)
  writeOutput(jobs, trials.once, [request(), costs(1.5), ''].join('\n'))
  writeOutput(jobs, trials.woken, [request(), costs(0.2), request(), costs(0.26), ''].join('\n'))
  writeOutput(jobs, trials.cut, [request(), request(), ''].join('\n'))
  writeOutput(jobs, trials.again, [request(), costs(0.2), request(), costs(0.9), ''].join('\n'))
  // The records as a stage wrote them before: the cost that Harbor handed over, called reported.
  const old = (r) => ({ v: 1, source: 'harbor', task: r.task_name, arm: 'baseline', rep: 1, trial: r.trial_name, model: 'claude-fable-5-2', cost: r.agent_result.cost_usd, costSource: 'reported', reward: 1, closed: true, error: null, harnessError: null })
  mkdirSync(join(out, 'harbor', 'baseline'), { recursive: true })
  const fileOf = (r) => join(out, 'harbor', 'baseline', `${taskFile(r.task_name)}-r1.json`)
  for (const name of ['once', 'woken', 'cut', 'gone']) writeFileSync(fileOf(trials[name]), JSON.stringify(old(trials[name])))
  // The record of m/t5 is of a later trial of the same task: the old trial must not change it.
  writeFileSync(fileOf(trials.again), JSON.stringify({ ...old(trials.again), trial: 'm/t5__again' }))
  const before = readRecords(out)

  const dry = markCost(jobs, out, { write: false })
  assert.deepEqual({ ...dry, before: Math.round(dry.before * 100), after: Math.round(dry.after * 100) }, { seen: 4, several: 1, estimated: 1, noOutput: 1, changed: 3, before: 340, after: 356 })
  assert.deepEqual(readRecords(out), before, 'a dry run writes nothing')

  assert.equal(markCost(jobs, out).changed, 3)
  const after = new Map(readRecords(out).map((r) => [r.task, r]))
  assert.deepEqual([after.get('m/t1').cost, after.get('m/t1').costSource, after.get('m/t1').resultLines], [1.5, 'reported', 1])
  assert.deepEqual([after.get('m/t2').cost, after.get('m/t2').costSource, after.get('m/t2').resultLines, after.get('m/t2').costFramework], [0.26, 'reported', 2, 0.2])
  assert.equal(after.get('m/t3').costSource, 'estimated')
  assert.ok(Math.abs(after.get('m/t3').cost - 1.1) < 1e-12)
  assert.equal(after.get('m/t3').costFramework, 1)
  assert.equal(after.get('m/t2').closed, true, 'no other field changes')
  assert.deepEqual(after.get('m/t4'), before.find((r) => r.task === 'm/t4'), 'a trial without a session output keeps its record')
  assert.deepEqual(after.get('m/t5'), before.find((r) => r.task === 'm/t5'), 'the record of another trial is not touched')
  assert.equal(markCost(jobs, out).changed, 0, 'a second pass changes nothing')

  // Import writes the same as the marking command.
  const fresh = join(dir, 'out-cost-fresh')
  const imported = new Map(importJobs(jobs, fresh).map((r) => [r.task, r]))
  for (const task of ['m/t1', 'm/t2', 'm/t3']) {
    for (const key of ['cost', 'costSource', 'resultLines', 'costFramework']) assert.equal(imported.get(task)[key], after.get(task)[key], `${task} ${key}`)
  }
  assert.deepEqual([imported.get('m/t4').cost, imported.get('m/t4').costSource, imported.get('m/t4').resultLines], [0.7, 'reported', null])
  assert.equal(imported.get('m/t5').cost, 0.9)
})

test('import reads the end of the agent\'s output, and the report counts such a trial in no number', () => {
  const jobs = join(dir, 'jobs-limit')
  const out = join(dir, 'out-limit')
  const refused = `${ends(API_ERROR, { is_error: true })}\n`
  for (const task of ['a/t1', 'a/t2', 'a/t3']) {
    writeTrial(jobs, result({ task, setup: 'baseline', cost: 2 }))
    writeTrial(jobs, result({ task, setup: 'tool', cost: 1, reward: task === 'a/t3' ? 0 : 1 }))
  }
  // t3 of "tool" ended at the usage limit. t2 of "tool" only quotes the words, in megabytes of output:
  // the last part of the file is read from the start of a line, so the cut line of the model is dropped.
  writeOutput(jobs, result({ task: 'a/t3', setup: 'tool' }), `${says('I will read the file.')}\n${refused}`)
  writeOutput(jobs, result({ task: 'a/t2', setup: 'tool' }), `${says(`usage limit reached ${'x'.repeat(400_000)} usage limit reached`)}\n${ends('Done.')}\n`)
  // A Codex trial keeps its output under another name.
  writeTrial(jobs, result({ task: 'a/t4', setup: 'tool', cost: 1, reward: 0 }))
  writeOutput(jobs, result({ task: 'a/t4', setup: 'tool' }), `${JSON.stringify({ type: 'turn.failed', error: { message: "You've hit your usage limit." } })}\n`, 'codex.txt')

  importJobs(jobs, out)
  const records = readRecords(out)
  assert.deepEqual(records.filter((r) => r.harnessError).map((r) => [r.arm, r.task, r.harnessError]), [['tool', 'a/t3', 'UsageLimitReached'], ['tool', 'a/t4', 'UsageLimitReached']])
  const r = report(records)
  const row = r.arms.find((x) => x.arm === 'tool')
  assert.equal(row.tasks, 2, 'the two trials at the usage limit count in no total')
  assert.equal(row.solved, 2, 'and not as tasks the tool failed')
  assert.deepEqual(r.failed.map((f) => [f.task, f.error]), [['a/t3', 'UsageLimitReached'], ['a/t4', 'UsageLimitReached']])
  assert.match(markdown(r), /\| tool \| a\/t3 \| 1 \| UsageLimitReached \|/)

  // A trial that finished is not replaced when it runs again and ends at the usage limit.
  const again = join(dir, 'jobs-limit-again')
  const rerun = { ...result({ task: 'a/t1', setup: 'tool', cost: 0.01, reward: 0 }), trial_name: 'a/t1__again' }
  writeTrial(again, rerun)
  writeOutput(again, rerun, refused)
  assert.equal(importJobs(again, out).length, 0)
  assert.equal(readRecords(out).find((x) => x.arm === 'tool' && x.task === 'a/t1').closed, true)
})

test('the trials of given tasks in a jobs folder are counted', () => {
  const jobs = join(dir, 'jobs-count')
  assert.equal(trialsOf(jobs, ['a/t1']), 0, 'a folder that is not there has no trial')
  writeTrial(jobs, result({ task: 'a/t1', setup: 'baseline' }))
  writeTrial(jobs, result({ task: 'a/t2', setup: 'baseline' }))
  assert.equal(trialsOf(jobs, ['a/t1', 'a/t9']), 1)
  assert.equal(trialsOf(jobs, ['a/t1', 'a/t2']), 2)
})

// The Antigravity CLI (Google's CLI for the Gemini 4 models). Its trials are priced from their tokens,
// and a session that the Gemini API refused is found by the one line the CLI writes when it ends on an
// error.

/** The line the CLI writes on its error output when it ends on an error, as Harbor's agent reads it. */
const agyError = (status, retryable = true) => `AGY_ERROR: {"short_error":"the API refused the request","status":"${status}","retryable":${retryable}}`

test('a trial of the Antigravity CLI is priced from its tokens at the list price of Gemini 4 Neon', () => {
  // Harbor's count: the input holds the input read from the cache. 1 million tokens of new input at $3,
  // 4 million read from the cache at $0.15 a million, and 100,000 of output (thinking is in it) at $15.
  const c = costOf({ cost_usd: null, n_input_tokens: 5_000_000, n_cache_tokens: 4_000_000, n_output_tokens: 100_000 }, 'gemini-4-neon-medium')
  assert.equal(c.costSource, 'tokens')
  assert.ok(Math.abs(c.cost - (3 + 0.6 + 1.5)) < 1e-9, String(c.cost))
  // Every thinking level of the model has the same price, with and without Harbor's "gemini/".
  for (const model of ['gemini-4-neon-low', 'gemini-4-neon-high', 'gemini-4-neon-xhigh', 'gemini/gemini-4-neon-medium']) {
    assert.ok(Math.abs(costOf({ n_input_tokens: 5_000_000, n_cache_tokens: 4_000_000, n_output_tokens: 100_000 }, model).cost - 5.1) < 1e-9, model)
  }
  // Another Gemini model has no price here, so its trial has no cost and no wrong one.
  assert.deepEqual(costOf({ n_input_tokens: 5, n_output_tokens: 5 }, 'gemini-4-argon-medium'), { cost: null, costSource: null })
  const r = recordOf({
    task_name: 't1', trial_name: 't1__neon', config: { agent: { model_name: 'gemini/gemini-4-neon-medium', kwargs: { setup: 'neon' } } },
    agent_info: { name: 'antigravity-cli', version: '1.5.20', model_info: { name: 'gemini-4-neon-medium', provider: 'gemini' } },
    agent_result: { cost_usd: null, n_input_tokens: 60_876, n_cache_tokens: 30_214, n_output_tokens: 8 },
    verifier_result: { rewards: { reward: 1 } },
  })
  assert.equal(r.costSource, 'tokens')
  assert.ok(Math.abs(r.cost - (30_662 * 3 + 30_214 * 0.15 + 8 * 15) / 1e6) < 1e-12, String(r.cost))
  assert.equal(r.harnessError, null)
})

test('a session that the Gemini API refused is a usage limit, by the error line of the Antigravity CLI', () => {
  const refused = agyError('RESOURCE_EXHAUSTED')
  assert.ok(USAGE_LIMIT.test(refused))
  assert.ok(USAGE_LIMIT.test(agyError('RESOURCE_EXHAUSTED', false)))
  assert.equal(usageLimitReached({}, refused), true)
  // Harbor names the refused session by the same line, in the message of its error.
  assert.equal(usageLimitReached({ exception_info: { exception_type: 'ApiRateLimitError', exception_message: `Command failed (exit 1)\nstderr: ${refused}` } }), true)
  // Another error of the CLI is not a usage limit, and neither are the words without the CLI's line.
  for (const other of [agyError('UNAUTHENTICATED', false), agyError('UNAVAILABLE'), agyError('INTERNAL'), 'RESOURCE_EXHAUSTED', 'the status RESOURCE_EXHAUSTED means a quota is used up']) assert.ok(!USAGE_LIMIT.test(other), other)
})

test('of the error output of the Antigravity CLI only its own error lines are read', () => {
  // The CLI logs many lines per session there. A log line can hold any words, also those of a usage limit.
  const log = ['I1129 10:00:01 planner: the task says "usage limit reached" in its README', 'W1129 10:00:02 retry after RESOURCE_EXHAUSTED, attempt 2 of 5', 'I1129 10:00:09 done'].join('\n')
  const keep = (line) => line.startsWith('AGY_ERROR:')
  assert.equal(linesRead(log, keep), '')
  assert.equal(linesRead(`${log}\n  ${agyError('RESOURCE_EXHAUSTED')}\n`, keep), `  ${agyError('RESOURCE_EXHAUSTED')}`)
  assert.equal(linesRead(log), log, "another agent's output is read as it is")

  const jobs = join(dir, 'jobs-agy')
  const out = join(dir, 'out-agy')
  const trial = (task, error = null) => ({ ...result({ task, setup: 'neon', cost: null, reward: 0, error }), agent_result: { cost_usd: null, n_input_tokens: 60_876, n_cache_tokens: 30_214, n_output_tokens: 8 } })
  const trials = { worked: trial('g/t1'), refused: trial('g/t2', 'NonZeroAgentExitCodeError'), failed: trial('g/t3', 'NonZeroAgentExitCodeError') }
  for (const r of Object.values(trials)) writeTrial(jobs, r)
  // The session that worked retried a refused request and went on: its log holds the words, and no error line.
  writeOutput(jobs, trials.worked, `${log}\n`, 'antigravity-cli.err')
  writeOutput(jobs, trials.refused, `${log}\n${agyError('RESOURCE_EXHAUSTED')}\n`, 'antigravity-cli.err')
  writeOutput(jobs, trials.failed, `${log}\n${agyError('INTERNAL')}\n`, 'antigravity-cli.err')
  importJobs(jobs, out, { arm: 'neon', rep: 1, setup: 'neon' })
  const by = Object.fromEntries(readRecords(out).map((r) => [r.task, r]))
  assert.equal(by['g/t1'].harnessError, null)
  assert.equal(by['g/t2'].harnessError, 'UsageLimitReached')
  assert.equal(by['g/t2'].closed, false)
  assert.equal(by['g/t3'].harnessError, null, 'another error of the CLI after it spent tokens stays the agent\'s')
  assert.equal(by['g/t3'].error, 'NonZeroAgentExitCodeError')
})

// A trial of the Antigravity CLI: what its step records show, and for a setup with Widal.Code, what it
// shows of Widal.Code (correction of 30 Nov 2026 to change 15).

test('the step records of a trial of the Antigravity CLI: shell errors among the command results, and reads over the cap', () => {
  const folder = mkdtempSync(join(dir, 'agy-trial-'))
  assert.equal(agyStepsOf(folder), null, 'no step records: another agent')
  mkdirSync(join(folder, 'agent', 'antigravity-conversations'), { recursive: true })
  const step = (content, type = 'GENERIC') => JSON.stringify({ step_index: 1, type, content })
  const out = (text, code = 0) => `Created At: x\nCommand exited with code ${code}.\n\nCommand output:\n${text}`
  writeFileSync(join(folder, 'agent', 'antigravity-conversations', 'main.jsonl'), [
    step(out('ok\r\n')),
    step(out('bash: rg: command not found\r\n', 127)),
    step(out('sh: 1: source: not found\r\n', 127)),
    step(out('sh: 1: Syntax error: "(" unexpected\r\n', 2)),
    step(out('sh: 1: ${x/a/b}: Bad substitution\r\n', 2)),
    step('Showing lines 1-200 of 900 (a.ts)\n'),
    step('Showing lines 401-600 of 900 (a.ts)\n'),
    // The model's own words and the call are not results: they do not count.
    step('I will run a command that may say command not found', 'PLANNER_RESPONSE'),
    '{"step_index": 9, "type": "GENER',
  ].join('\n'))
  writeFileSync(join(folder, 'agent', 'antigravity-conversations', 'sub.jsonl'), [step('Showing lines 1-1600 of 5000 (b.go)\n'), step(out('fine'))].join('\n'))
  assert.deepEqual(agyStepsOf(folder), { commands: 6, shellErrors: 4, reads: 3, longReads: 1 })
  assert.ok(SHELL_ERROR.test('zsh: command not found: rg'))
  assert.ok(!SHELL_ERROR.test('3 tests passed'))
})

test("what a trial shows of Widal.Code: each session's start with every entry and the status line, the acts of its caps, its Node", async () => {
  const { DEFAULT_LINES } = await import('../src/antigravity.mjs')
  assert.equal(READ_CAP_LINES, DEFAULT_LINES)
  const hooks = ['widal-push-gate', 'widal-output-cap', 'widal-read-cap']
  const trial = (files) => {
    const folder = mkdtempSync(join(dir, 'widal-trial-'))
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(folder, path, '..'), { recursive: true })
      writeFileSync(join(folder, path), text)
    }
    return folder
  }
  const full = 'WIDAL_AT_START hooks=widal-output-cap,widal-push-gate,widal-read-cap statusline=yes\n'
  const seen = widalOf(trial({
    'agent/widal-check.txt': full + full,
    'agent/widal-records/caps.log.1': 'T c1 output-cap\nT c1 run\n',
    'agent/widal-records/caps.log': 'T c1 run\nT c1 cut\nT c2 read-cap\nT - other\nbroken\n',
    'agent/widal-setup.txt': 'NODE /opt/widal-code-node/bin/node v24.22.3, the pinned build for Widal.Code; the PATH has no Node\n== widal connect\n',
  }), hooks)
  assert.deepEqual(seen, { starts: 2, connected: true, caps: { outputCap: 1, run: 2, cut: 1, readCap: 1 }, node: 'NODE /opt/widal-code-node/bin/node v24.22.3, the pinned build for Widal.Code; the PATH has no Node' })
  // A subagent that started without the read cap, a session without the status line, and no line at all.
  assert.equal(widalOf(trial({ 'agent/widal-check.txt': full + 'WIDAL_AT_START hooks=widal-output-cap,widal-push-gate statusline=yes\n' }), hooks).connected, false)
  assert.equal(widalOf(trial({ 'agent/widal-check.txt': 'WIDAL_AT_START hooks=widal-output-cap,widal-push-gate,widal-read-cap statusline=no\n' }), hooks).connected, false)
  assert.deepEqual(widalOf(trial({}), hooks), { starts: 0, connected: false, caps: { outputCap: 0, run: 0, cut: 0, readCap: 0 }, node: null })

  // In the record: a trial that ran without Widal.Code connected ends on WIDAL_NOT_CONNECTED, also when it
  // spent; an error before the session that spent nothing keeps its own name.
  const unconnected = { starts: 1, connected: false, caps: {} }
  assert.equal(recordOf(result({ task: 't', setup: 'gw' }), { widal: unconnected }).harnessError, WIDAL_NOT_CONNECTED)
  assert.equal(recordOf(result({ task: 't', setup: 'gw', cost: 0, error: 'AgentSetupTimeoutError' }), { widal: unconnected }).harnessError, 'AgentSetupTimeoutError')
  assert.equal(recordOf(result({ task: 't', setup: 'gw' }), { widal: { ...unconnected, connected: true } }).harnessError, null)
  assert.equal(recordOf(result({ task: 't', setup: 'gw' })).widal, undefined, 'a setup without Widal.Code has no such field')
})

// The exploratory pilot of 1 Dec 2026: the line WIDAL_AT_START states the caps, a setup that sets them is held
// to them, and a setup with variables for the CLI keeps a note of them.

test('the caps at the start of a session: stated in the line, kept in the record, and held to what the setup sets', () => {
  const hooks = ['widal-push-gate', 'widal-output-cap', 'widal-read-cap']
  const trial = (files) => {
    const folder = mkdtempSync(join(dir, 'widal-caps-trial-'))
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(folder, path, '..'), { recursive: true })
      writeFileSync(join(folder, path), text)
    }
    return folder
  }
  const line = (caps) => `WIDAL_AT_START hooks=widal-output-cap,widal-push-gate,widal-read-cap statusline=yes ${caps}\n`
  assert.deepEqual(capsWanted({ folder: '/opt/widal-code', hooks, outputCap: 4000, readCap: false }), { outputcap: '4000', readcap: 'off' })
  assert.deepEqual(capsWanted({ folder: '/opt/widal-code', hooks, readCap: 200 }), { readcap: '200' })
  assert.equal(capsWanted({ folder: '/opt/widal-code', hooks }), null, 'a setup that sets no cap is held to none')
  assert.equal(capsWanted(undefined), null)

  // A setup that sets no cap: the line with the caps is connected, and the record keeps what the line stated.
  const today = widalOf(trial({ 'agent/widal-check.txt': line('outputcap=10000 readcap=200').repeat(2) }), hooks)
  assert.deepEqual(today, { starts: 2, connected: true, caps: { outputCap: 0, run: 0, cut: 0, readCap: 0 }, node: null, capsAtStart: ['outputcap=10000 readcap=200'] })
  assert.equal(widalOf(trial({ 'agent/widal-check.txt': line('outputcap=unknown readcap=unknown') }), hooks).connected, true, 'caps that could not be read stop nothing where the setup sets none')

  // A setup that sets the caps: every start must state them.
  const wanted = { outputcap: '4000', readcap: 'off' }
  const out4k = widalOf(trial({ 'agent/widal-check.txt': line('outputcap=4000 readcap=off').repeat(2) }), hooks, wanted)
  assert.deepEqual(out4k, { starts: 2, connected: true, caps: { outputCap: 0, run: 0, cut: 0, readCap: 0 }, node: null, capsAtStart: ['outputcap=4000 readcap=off'], wanted })
  const subagentOther = widalOf(trial({ 'agent/widal-check.txt': line('outputcap=4000 readcap=off') + line('outputcap=10000 readcap=200') }), hooks, wanted)
  assert.equal(subagentOther.connected, false, 'one start with other caps is enough')
  assert.deepEqual(subagentOther.capsAtStart, ['outputcap=4000 readcap=off', 'outputcap=10000 readcap=200'], 'every state is kept, also after the first that differs')
  assert.equal(widalOf(trial({ 'agent/widal-check.txt': line('outputcap=unknown readcap=unknown') }), hooks, wanted).connected, false)
  assert.equal(widalOf(trial({ 'agent/widal-check.txt': 'WIDAL_AT_START hooks=widal-output-cap,widal-push-gate,widal-read-cap statusline=yes\n' }), hooks, wanted).connected, false, 'a line without the caps does not show them')
  assert.equal(widalOf(trial({ 'agent/widal-check.txt': line('outputcap=4000 readcap=off extra') }), hooks, wanted).connected, false)
  assert.equal(widalOf(trial({ 'agent/widal-check.txt': 'WIDAL_AT_START hooks=widal-output-cap,widal-push-gate statusline=yes outputcap=4000 readcap=off\n' }), hooks, wanted).connected, false, 'the entries still count')
})

test('the note of the variables that a setup sets for the CLI: what was set, and what the hooks saw at each start', () => {
  const folder = mkdtempSync(join(dir, 'agy-env-trial-'))
  assert.equal(agyEnvOf(folder), null, 'a trial without the note')
  mkdirSync(join(folder, 'agent'))
  writeFileSync(join(folder, 'agent', 'agy-env.txt'), 'SET AGY_CLI_AUTO_COMPACT_OVERRIDE=40000\nAT_START AGY_CLI_AUTO_COMPACT_OVERRIDE=40000\nAT_START AGY_CLI_AUTO_COMPACT_OVERRIDE=40000\nAT_START AGY_CLI_AUTO_COMPACT_OVERRIDE=unset\n')
  assert.deepEqual(agyEnvOf(folder), { set: ['AGY_CLI_AUTO_COMPACT_OVERRIDE=40000'], atStart: ['AGY_CLI_AUTO_COMPACT_OVERRIDE=40000', 'AGY_CLI_AUTO_COMPACT_OVERRIDE=unset'], starts: 3 })
  assert.deepEqual(recordOf(result({ task: 't', setup: 'gp' }), { agyEnv: agyEnvOf(folder) }).agyEnv.starts, 3)
  assert.equal(recordOf(result({ task: 't', setup: 'gp' })).agyEnv, undefined, 'a setup without variables has no such field')
})

// Codex's refusals for too little credit or too many requests (correction of 30 Nov 2026 to change 16): the
// texts of Codex 0.171.0 (codex-rs/protocol/src/error.rs), in the line "turn.failed" with which `codex exec
// --json` ends a turn that failed.
const codexLine = (type, message) => JSON.stringify(type === 'turn.failed' ? { type, error: { message } } : { type, message })
const QUOTA = 'Quota exceeded. Check your plan and billing details.'
const RETRIES = 'exceeded retry limit, last status: 429 Too Many Requests, request id: req_123'

test("Codex's refusals for too little credit or too many requests count as the usage limit", () => {
  for (const message of [QUOTA, RETRIES, 'rate limit exceeded: Rate limit reached for gpt-6.2-astra on tokens per min (TPM)', 'insufficient_quota', 'credit_balance_exhausted', 'organization_spend_limit_exceeded', 'project_spend_limit_exceeded', 'rate_limit_exceeded']) {
    assert.ok(CODEX_REFUSAL.test(message), message)
    const output = [codexLine('item.completed', 'I read the file.'), codexLine('turn.failed', message)].join('\n')
    assert.equal(codexRefused(endOf(output)), true, message)
    assert.equal(usageLimitReached({}, output), true, message)
  }
  // The session spent tokens before the account refused it: it is an error of the harness, which runs again
  // and counts in no number, and its cost still counts in the ledger.
  const r = recordOf(
    { task_name: 't1', trial_name: 't1__cw', config: { agent: { model_name: 'openai/gpt-6.2-astra', kwargs: { setup: 'cw-astra-high-widal' } } }, agent_result: { cost_usd: 1.25, n_input_tokens: 400_000, n_cache_tokens: 300_000, n_output_tokens: 9_000 }, verifier_result: { rewards: { reward: 0 } }, exception_info: { exception_type: 'NonZeroAgentExitCodeError', exception_message: 'Command failed (exit 1): codex exec' } },
    { output: codexLine('turn.failed', QUOTA) },
  )
  assert.deepEqual([r.harnessError, r.error, r.cost, r.closed], ['UsageLimitReached', 'UsageLimitReached', 1.25, false])
  // Harbor's Codex agent names the refusal itself when Codex ends with an error code, which counts too.
  for (const type of ['ApiUsageLimitError', 'ApiRateLimitError']) assert.equal(usageLimitReached({ exception_info: { exception_type: type, exception_message: `Command failed (exit 1): codex exec\nstdout: ${codexLine('turn.failed', RETRIES)}` } }), true, type)
})

test("a Codex retry that is followed by a good end, a bare 429 of Claude Code, and other failed turns are not the usage limit", () => {
  // Codex writes a line "error" while it retries, and the session can end well after it.
  const retried = [codexLine('error', 'Reconnecting... 2/5 (rate limit exceeded: Rate limit reached for gpt-6.2-sol)'), codexLine('item.completed', 'done'), JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 10 } })].join('\n')
  assert.equal(codexRefused(endOf(retried)), false)
  assert.equal(usageLimitReached({}, retried), false)
  // The words in the model's text or a tool's output are not read.
  const quoted = [JSON.stringify({ type: 'item.completed', item: { type: 'command_execution', aggregated_output: QUOTA } }), JSON.stringify({ type: 'turn.completed' })].join('\n')
  assert.equal(usageLimitReached({}, quoted), false)
  // Claude Code's bare 429 is not matched, as before.
  assert.ok(!USAGE_LIMIT.test('API Error: 429 rate limit'))
  assert.equal(usageLimitReached({}, JSON.stringify({ type: 'result', is_error: true, result: 'API Error: 429 rate limit' })), false)
  // Another failed turn of Codex stays the agent's.
  for (const message of ["Codex ran out of room in the model's context window. Start a new thread or clear earlier history before retrying.", 'Selected model is at capacity. Please try a different model.', 'stream disconnected before completion: Incomplete response returned, reason: content_filter']) {
    assert.equal(usageLimitReached({}, codexLine('turn.failed', message)), false, message)
  }
})
