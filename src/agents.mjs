// The coding agents a new session can start with, from the sessions board (Summon, Split off, Resume) and from
// `aretuza start`: Claude Code (Anthropic's models), Codex (OpenAI's models) and Antigravity CLI (the program
// `agy`, Google's Gemini models). Each starts in a new terminal tab, in the person's own install of that agent,
// with its own sign-in, unless the person saved a key for it (keys.mjs). This file knows each agent's program,
// its models and effort levels, whether it is installed and signed in, the flags of a plain start, and the
// sign-in values of the person's Claude Code settings that a class session gets (signInSettings). The flags of
// a class are in classes.mjs.
//
// What each agent can be given, read from `claude --help` (2.1.335), `codex --help` (0.154.0) and `agy --help`
// (1.5.20) and their documentation on 3 Dec 2026, without starting a session:
//   - Claude Code: --model, --effort, the class's instructions with --append-system-prompt-file, and rules.
//   - Codex: -m, -c model_reasoning_effort="<level>", -c developer_instructions="<text>" (added to Codex's own
//     instructions), -s read-only or workspace-write, -a on-request or never, --search, and the first prompt.
//   - Antigravity CLI: --model with the level in the model's name (gemini-4-neon-high), --mode accept-edits or
//     plan, --settings for this session only (its permission rules, modelProvider), and the first prompt with
//     --prompt-interactive. It has no flag that adds instructions, so a class's instructions go at the top of
//     its first prompt, and no read-only mode the board can set.
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import { promisify } from 'node:util'
import { keyEntry, providerOf } from './keys.mjs'
import { claudeDir, envSetting } from './paths.mjs'

const run = promisify(execFile)
const readJson = (f) => { try { return JSON.parse(readFileSync(f, 'utf8')) } catch { return null } }

export const AGENT_IDS = ['claude', 'codex', 'gemini']
/** Each agent: its name on the board, who makes its models, and its program. */
export const AGENTS = {
  claude: { id: 'claude', name: 'Claude Code', maker: 'Anthropic', family: 'Claude', program: 'claude' },
  codex: { id: 'codex', name: 'Codex', maker: 'OpenAI', family: 'OpenAI', program: 'codex' },
  gemini: { id: 'gemini', name: 'Antigravity CLI', maker: 'Google', family: 'Gemini', program: 'agy' },
}
/** The agent of a word: its id, its program, or its name as the board shows it (Claude Code, Codex, Antigravity CLI). */
export function agentId(v) {
  const w = String(v ?? '').trim().toLowerCase()
  if (!w) return null
  if (['claude', 'claude code', 'anthropic'].includes(w)) return 'claude'
  if (['codex', 'openai'].includes(w)) return 'codex'
  if (['gemini', 'agy', 'antigravity', 'antigravity cli', 'google'].includes(w)) return 'gemini'
  return null
}
/** The agent of a word, or a plain error. */
export function needAgent(v) {
  const a = agentId(v)
  if (!a) throw new Error(`The agent is one of claude, codex or gemini (Antigravity CLI), not "${String(v).slice(0, 40)}".`)
  return a
}

// ---- models and effort levels
export const CLAUDE_MODEL = /^(haiku|sonnet|opus|fable|claude-[a-z0-9][a-z0-9.-]{0,60})$/
export const CODEX_MODEL = /^(gpt-[a-z0-9][a-z0-9.-]{0,40}|o\d[a-z0-9.-]{0,30}|codex-[a-z0-9][a-z0-9.-]{0,40})$/
export const GEMINI_MODEL = /^gemini-[a-z0-9][a-z0-9.-]{0,40}$/
export const LEVELS = ['low', 'medium', 'high', 'xhigh', 'max']
/**
 * The models the board knew on 3 Dec 2026 per agent: [value, label]. The pickers offer what the agent can use now
 * (model-tiers.mjs), with the tiers first; any other model name of the agent's kind is taken too.
 */
export const MODELS = {
  claude: [['haiku', 'Haiku'], ['sonnet', 'Sonnet'], ['opus', 'Opus'], ['fable', 'Fable']],
  codex: [['gpt-6.2-sol', 'GPT-6.2 Sol'], ['gpt-6.2-astra', 'GPT-6.2 Astra'], ['gpt-5.6-sol', 'GPT-5.6 Sol'], ['gpt-5.6-terra', 'GPT-5.6 Terra'], ['gpt-5.6-luna', 'GPT-5.6 Luna']],
  gemini: [['gemini-4-neon', 'Gemini 4 Neon'], ['gemini-4-hydrogen', 'Gemini 4 Hydrogen'], ['gemini-4-carbon', 'Gemini 4 Carbon']],
}
/**
 * The levels of the Gemini models in Antigravity CLI, as `agy models` listed them on 30 Nov 2026 (release
 * 1.5.20). agy names a level in the model's name, such as gemini-4-neon-high. Google calls medium the default.
 */
export const GEMINI_LEVELS = {
  'gemini-4-neon': ['low', 'medium', 'high', 'xhigh'],
  'gemini-4-hydrogen': ['low', 'medium', 'high', 'xhigh'],
  'gemini-4-carbon': ['low', 'medium', 'high'],
}
/** The effort levels an agent offers for a model. */
export function levelsOf(agent, model) {
  if (agent === 'claude') return /haiku/.test(String(model)) ? [] : LEVELS
  if (agent === 'gemini') return GEMINI_LEVELS[geminiBase(model)] || LEVELS
  return LEVELS
}
const geminiName = (base) => String(base).replace(/^gemini-(\d+(?:\.\d+)*)-([a-z])([a-z]*)$/, (x, v, a, b) => `Gemini ${v} ${a.toUpperCase()}${b}`)
/** The Gemini model of a name without its level: gemini-4-neon-high and neon are both gemini-4-neon. */
export const geminiBase = (m) => {
  const s = String(m || '').toLowerCase()
  const short = { neon: 'gemini-4-neon', hydrogen: 'gemini-4-hydrogen', carbon: 'gemini-4-carbon' }[s]
  if (short) return short
  const lv = s.match(/^(gemini-[a-z0-9.-]+?)-(low|medium|high|xhigh|max)$/)
  return lv ? lv[1] : s
}

/**
 * The model and effort to start an agent with, checked: { model, effort }. The model is what the agent's flag
 * takes; null means the agent's own default. For Antigravity CLI the model's name carries the level
 * (gemini-4-neon-high), from `effort` or the name, medium when neither gives one; a short name (neon) is taken.
 * Throws a plain sentence when the model is not one of the agent's, or the level is not one it offers.
 */
export function pickModelFor(agent, { model = null, effort = null, levels: offered = null } = {}) {
  const m = model == null || model === '' ? null : String(model).trim()
  const e = effort == null || effort === '' ? null : String(effort).trim()
  if (e && !LEVELS.includes(e)) throw new Error(`The effort is one of ${LEVELS.join(', ')}.`)
  if (agent === 'claude') {
    if (m && !CLAUDE_MODEL.test(m)) throw new Error(`Claude Code runs Claude models, such as haiku, sonnet, opus, fable or claude-sonnet-5-5, not "${m.slice(0, 40)}".`)
    return { model: m, effort: m && /haiku/.test(m) ? null : e }
  }
  if (agent === 'codex') {
    if (m && !CODEX_MODEL.test(m)) throw new Error(`Codex runs OpenAI models, such as gpt-6.2-sol or gpt-5.6-terra, not "${m.slice(0, 40)}".`)
    return { model: m, effort: e }
  }
  if (agent === 'gemini') {
    const base = m ? geminiBase(m) : 'gemini-4-neon'
    if (!GEMINI_MODEL.test(base)) throw new Error(`Antigravity CLI runs Gemini models, such as gemini-4-neon, gemini-4-hydrogen or gemini-4-carbon, not "${String(m).slice(0, 40)}".`)
    const named = String(m || '').toLowerCase().match(/-(low|medium|high|xhigh|max)$/)?.[1] || null
    const level = e || named || 'medium'
    const levels = offered?.length ? offered : GEMINI_LEVELS[base]
    if (levels && !levels.includes(level)) throw new Error(`${MODELS.gemini.find(([v]) => v === base)?.[1] || geminiName(base)} has the levels ${levels.join(', ')} in Antigravity CLI, not ${level}.`)
    return { model: `${base}-${level}`, effort: level }
  }
  throw new Error('That is not an agent.')
}

// ---- installed and signed in
/** The folders where the agents' programs are looked for: $PATH, then where their installers put them. ARETUZA_AGENT_PATH alone, when set (the tests). */
export function programDirs(env = process.env) {
  const only = envSetting('AGENT_PATH', env)
  if (only) return only.split(delimiter).filter(Boolean)
  const h = homedir()
  return [...new Set([...(env.PATH || '').split(delimiter), join(h, '.local', 'bin'), join(h, '.claude', 'local'), '/opt/homebrew/bin', '/usr/local/bin'].filter(Boolean))]
}
/** The full path of a program, or null. */
export function findProgram(name, env = process.env) {
  for (const d of programDirs(env)) {
    const f = join(d, name)
    try { if (statSync(f).isFile()) return f } catch {}
  }
  return null
}
const agyDir = () => join(homedir(), '.gemini', 'antigravity-cli')

/**
 * Whether an agent is installed and signed in: { id, name, maker, installed, path, signedIn, how }. signedIn is
 * true, false, or null when the board cannot tell (a Google sign-in of Antigravity CLI is kept in its own
 * keyring). `how` says how it signs in, in words. Asks only read-only commands: `claude auth status --json` and
 * `codex login status`. A key saved with `aretuza keys` counts as signed in: the default key, unless `own` asks
 * for the agent's own sign-in. `ownHow` always says how the agent signs in by itself, when the board can tell.
 */
export async function agentStatus(id, { env = process.env, exec = run, own = false } = {}) {
  const a = AGENTS[id]
  const path = findProgram(a.program, env)
  const key = own ? null : keyEntry(providerOf(id))
  const out = { id, name: a.name, maker: a.maker, family: a.family, program: a.program, installed: !!path, path, signedIn: null, how: null, ownHow: null, key: key ? { name: key.name, kind: key.kind, last4: key.last4 } : null }
  if (!path) return out
  const ask = async (args) => { try { return { ok: true, ...(await exec(path, args, { timeout: 8000, maxBuffer: 1e6, env })) } } catch (e) { return { ok: false, stdout: String(e.stdout || ''), stderr: String(e.stderr || ''), code: e.code } } }
  const self = await ownSignIn(id, a, ask, env)
  if (key) return { ...out, signedIn: true, how: `your saved ${savedWords(id, key.kind)} "${key.name}", ending in ${key.last4}`, ownHow: self.how }
  return { ...out, ...self, ownHow: self.how }
}
/** What a saved key is, in words: a Claude subscription token, an Anthropic API key, an OpenAI key or a Gemini key. */
export const savedWords = (agent, kind) => (agent === 'claude' ? (kind === 'setup-token' ? 'Claude subscription token' : 'Anthropic API key') : agent === 'codex' ? 'OpenAI key' : 'Gemini key')
/** How an agent signs in by itself, without a saved key: { signedIn, how }. */
async function ownSignIn(id, a, ask, env) {
  const out = { signedIn: null, how: null }
  if (id === 'claude') {
    const r = await ask(['auth', 'status', '--json'])
    let j = null
    try { j = JSON.parse(r.stdout) } catch {}
    if (!j || typeof j !== 'object') return { ...out, how: 'the board could not read its sign-in' }
    const provider = { bedrock: 'Amazon Bedrock', vertex: 'Google Vertex AI', foundry: 'Microsoft Foundry' }[String(j.apiProvider || '').toLowerCase()]
    const method = provider || (j.authMethod === 'claude.ai' ? 'a Claude subscription' : /api/i.test(String(j.authMethod)) ? 'an Anthropic API key' : j.authMethod ? String(j.authMethod).slice(0, 40) : null)
    return { ...out, signedIn: !!j.loggedIn, how: j.loggedIn ? method : 'not signed in' }
  }
  if (id === 'codex') {
    const r = await ask(['login', 'status'])
    const text = `${r.stdout || ''}\n${r.stderr || ''}`
    if (r.ok && /logged in/i.test(text) && !/not logged in/i.test(text)) return { ...out, signedIn: true, how: /chatgpt/i.test(text) ? 'ChatGPT' : /api key/i.test(text) ? 'an OpenAI API key' : 'its own sign-in' }
    return { ...out, signedIn: false, how: 'not signed in' }
  }
  // Antigravity CLI has no command that tells its sign-in. Its settings say when it uses a key or a Google Cloud project.
  const s = readJson(join(agyDir(), 'settings.json')) || {}
  if (s.modelProvider === 'gemini') return env.GEMINI_API_KEY ? { ...out, signedIn: true, how: 'GEMINI_API_KEY' } : { ...out, signedIn: false, how: 'set to use a Gemini API key, but none is saved or set' }
  if (s.gcp && typeof s.gcp === 'object') return { ...out, signedIn: true, how: 'a Google Cloud project' }
  return { ...out, signedIn: null, how: existsSync(agyDir()) ? 'its Google sign-in, which the board cannot see' : 'not started yet: it asks you to sign in at its first start' }
}
let cache = { at: 0, list: null }
/** Every agent's status, kept for 60 seconds (or asked again with fresh). */
export async function agentsStatus({ fresh = false } = {}) {
  if (!fresh && cache.list && Date.now() - cache.at < 60e3) return cache.list
  const list = await Promise.all(AGENT_IDS.map((id) => agentStatus(id)))
  cache = { at: Date.now(), list }
  return list
}
/** Forgets the statuses read, so that a key saved or removed counts at once. */
export const forgetStatus = () => { cache = { at: 0, list: null } }

/** Throws a plain sentence when an agent cannot start: it is not installed, or it is not signed in. */
export function readyOrThrow(st) {
  const a = AGENTS[st.id]
  if (!st.installed) throw new Error(`${a.name} is not on this computer: there is no "${a.program}" on your PATH or in ~/.local/bin. Install it first.`)
  if (st.signedIn === false) {
    const fix = { claude: 'Start claude in a terminal and sign in, or save a key with: aretuza keys add claude', codex: 'Run codex login in a terminal, or save an OpenAI key with: aretuza keys add openai', gemini: 'Save a Gemini key with: aretuza keys add gemini, or set GEMINI_API_KEY' }[st.id]
    throw new Error(`${a.name} is not signed in${st.how && st.how !== 'not signed in' ? ` (${st.how})` : ''}. ${fix}.`)
  }
  return st
}

// ---- a plain start, with no class
/** Codex with a saved OpenAI key: a provider of its own that reads the key from OPENAI_API_KEY (Codex's model_providers.<id>.env_key). */
export const CODEX_KEY_ARGS = ['-c', 'model_provider="aretuza_openai"', '-c', 'model_providers.aretuza_openai.name="OpenAI, key from Aretuza.Code"', '-c', 'model_providers.aretuza_openai.base_url="https://api.openai.com/v1"', '-c', 'model_providers.aretuza_openai.env_key="OPENAI_API_KEY"']
/** Antigravity CLI with a saved Gemini key: its setting modelProvider "gemini" makes it read GEMINI_API_KEY. */
export const GEMINI_KEY_SETTINGS = { modelProvider: 'gemini' }

/**
 * The flags of a plain start of an agent, before the first prompt. `keyed` says that a key is saved for it, so
 * Codex is told to read OPENAI_API_KEY and Antigravity CLI GEMINI_API_KEY. Claude Code reads its key's variable
 * by itself.
 */
export function startArgs(agent, { model = null, effort = null, dir = null, keyed = false } = {}) {
  const p = pickModelFor(agent, { model, effort })
  if (agent === 'claude') return [...(p.model ? ['--model', p.model] : []), ...(p.effort ? ['--effort', p.effort] : [])]
  if (agent === 'codex') return [...(dir ? ['-C', dir] : []), ...(p.model ? ['-m', p.model] : []), ...(p.effort ? ['-c', `model_reasoning_effort="${p.effort}"`] : []), ...(keyed ? CODEX_KEY_ARGS : [])]
  return ['--model', p.model, ...(keyed ? ['--settings', JSON.stringify(GEMINI_KEY_SETTINGS)] : [])]
}
/** How the first prompt goes to an agent: after the flags for Claude Code and Codex, as --prompt-interactive=<text> for Antigravity CLI. */
export const promptFlagOf = (agent) => (agent === 'gemini' ? '--prompt-interactive=' : null)
/** The command that resumes a session of an agent, by its own id: claude --resume, codex resume, agy --conversation. */
export function resumeArgsOf(agent, id) {
  if (agent === 'codex') return ['resume', id]
  if (agent === 'gemini') return ['--conversation', id]
  return ['--resume', id]
}

// ---- the sign-in of a class session of Claude Code
// A class session starts with --setting-sources "" so that no settings file of the person loosens its rules.
// That also keeps out a sign-in set in those files: an apiKeyHelper, or the variables that send Claude Code to
// Amazon Bedrock, Google Vertex AI or Microsoft Foundry. These are the only values that go to a class session,
// through a settings file of its own (--settings), readable by the person only. Nothing else passes: no
// permissions, hooks, status line, model or any other variable.
export const SIGN_IN_KEYS = ['apiKeyHelper', 'awsAuthRefresh', 'awsCredentialExport']
export const SIGN_IN_ENV = new Set([
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY',
  'CLAUDE_CODE_SKIP_BEDROCK_AUTH', 'CLAUDE_CODE_SKIP_VERTEX_AUTH', 'CLAUDE_CODE_SKIP_FOUNDRY_AUTH',
  'AWS_REGION', 'AWS_DEFAULT_REGION', 'AWS_PROFILE', 'AWS_BEARER_TOKEN_BEDROCK', 'ANTHROPIC_BEDROCK_BASE_URL',
  'ANTHROPIC_VERTEX_PROJECT_ID', 'CLOUD_ML_REGION', 'ANTHROPIC_VERTEX_BASE_URL',
  'ANTHROPIC_FOUNDRY_RESOURCE', 'ANTHROPIC_FOUNDRY_BASE_URL', 'ANTHROPIC_FOUNDRY_API_KEY',
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN',
  'ANTHROPIC_MODEL', 'ANTHROPIC_SMALL_FAST_MODEL', 'ANTHROPIC_SMALL_FAST_MODEL_AWS_REGION',
  'ANTHROPIC_DEFAULT_HAIKU_MODEL', 'ANTHROPIC_DEFAULT_SONNET_MODEL', 'ANTHROPIC_DEFAULT_OPUS_MODEL', 'ANTHROPIC_DEFAULT_FABLE_MODEL',
])
const SIGN_IN_ENV_PATTERN = /^VERTEX_REGION_[A-Z0-9_]{1,60}$/
export const isSignInEnv = (k) => SIGN_IN_ENV.has(k) || SIGN_IN_ENV_PATTERN.test(k)
/**
 * The sign-in values of the person's own Claude Code settings (<Claude folder>/settings.json): { apiKeyHelper,
 * awsAuthRefresh, awsCredentialExport, env: { only the sign-in variables } }, each a string, or null when there is
 * none. Only the person's user settings count: a repo's settings could name an apiKeyHelper that runs its own
 * command.
 */
export function signInSettings(file = join(claudeDir(), 'settings.json')) {
  const s = readJson(file)
  if (!s || typeof s !== 'object' || Array.isArray(s)) return null
  const out = {}
  for (const k of SIGN_IN_KEYS) if (typeof s[k] === 'string' && s[k].trim() && s[k].length <= 4000) out[k] = s[k]
  const env = {}
  if (s.env && typeof s.env === 'object' && !Array.isArray(s.env)) {
    for (const [k, v] of Object.entries(s.env)) if (isSignInEnv(k) && typeof v === 'string' && v.length <= 4000) env[k] = v
  }
  if (Object.keys(env).length) out.env = env
  return Object.keys(out).length ? out : null
}
