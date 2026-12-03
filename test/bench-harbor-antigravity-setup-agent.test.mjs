// The agent of a setup that Google's Antigravity CLI runs (bench/harbor/antigravity_setup_agent.py):
// the API key reaches the container in a file and is in no command line, web access is denied in the
// CLI's settings and its web tools are refused by a hook, the setup's block of GitHub runs, and a trial
// gets the tokens of the CLI's own output and no cost from Harbor.
//
// Harbor is not installed here: the test runs the agent with Python on a small stand-in for Harbor's
// Antigravity agent, which passes a command and its variables on as Harbor does, and on a made-up
// container that notes each command line. No container and no session is started.
//
// With HARBOR_PYTHON=<the python of an environment that has Harbor>, the same cases also run on
// Harbor's own agent, so that a change in Harbor that this agent does not follow is seen:
//   HARBOR_PYTHON=/opt/bench/harbor-venv/bin/python node --test test/bench-harbor-antigravity-setup-agent.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const python = spawnSync('python3', ['--version']).status === 0
const harborPython = process.env.HARBOR_PYTHON || null
const dir = mkdtempSync(join(tmpdir(), 'widal-code-bench-antigravity-agent-test-'))

// A made-up key in the shape of a key of the Gemini API.
const KEY = 'AIzaMadeUpKeyOfATest_0123456789abcdefghi'

/**
 * The stand-in for Harbor's Antigravity agent. As Harbor's agent does, it reads the key from the
 * environment of the Harbor process and gives it to two commands of a session among their variables:
 * the list of the CLI's models and the session itself. It writes the CLI's settings file from
 * _build_settings_config, and after the session it fills in tokens and a cost of its own.
 */
const HARBOR = `
import json
import os
import shlex
from pathlib import Path
from types import SimpleNamespace


class AntigravityCliOptions:
    pass


class AntigravityCli:
    _STREAM_LOG_FILENAME = "antigravity-stream.jsonl"

    def __init__(self, logs_dir, model_name=None, version=None, **kwargs):
        self.logs_dir = Path(logs_dir)
        self.model_name = model_name
        self.options = SimpleNamespace(version=version)

    def _build_settings_config(self, model=None, register_model=True):
        config = {}
        if model and register_model:
            config["customModelsConfig"] = {"customModels": {model: {"modelName": model}}}
        config["modelProvider"] = "gemini"
        config["allowNonWorkspaceAccess"] = True
        return config

    def _settings_command(self, model, register_model):
        text = shlex.quote(json.dumps(self._build_settings_config(model, register_model=register_model), indent=2))
        return f"mkdir -p ~/.gemini/antigravity-cli && printf %s {text} > ~/.gemini/antigravity-cli/settings.json"

    async def _exec(self, environment, command, user=None, env=None, cwd=None, timeout_sec=None):
        return await environment.exec(command=command, env=env, user=user, cwd=cwd, timeout_sec=timeout_sec)

    async def exec_as_root(self, environment, command, env=None, cwd=None, timeout_sec=None):
        return await self._exec(environment, command, user="root", env=env, cwd=cwd, timeout_sec=timeout_sec)

    async def exec_as_agent(self, environment, command, env=None, cwd=None, timeout_sec=None):
        return await self._exec(environment, command, env=env, cwd=cwd, timeout_sec=timeout_sec)

    async def install(self, environment):
        release = f"https://github.com/google-antigravity/antigravity-cli/releases/download/{self.options.version}/agy_cli_linux_x64.tar.gz"
        await self.exec_as_agent(environment, command=f"curl -fsSL {release} | tar -xz -C $HOME/.local/bin")

    async def run(self, instruction, environment, context):
        start, _, model = self.model_name.partition("/")
        model = model if start == "gemini" else self.model_name
        env = {"GEMINI_CLI_TRUST_WORKSPACE": "true", "GEMINI_API_KEY": os.environ["GEMINI_API_KEY"], "AGY_CLI_DISABLE_AUTO_UPDATE": "true"}
        await self.exec_as_agent(environment, command=self._settings_command(model, False))
        listing = await self.exec_as_agent(environment, command="$HOME/.local/bin/agy models </dev/null", env=env)
        known = model in (listing.stdout or "")
        await self.exec_as_agent(environment, command=self._settings_command(model, not known))
        try:
            await self.exec_as_agent(
                environment,
                command=f"$HOME/.local/bin/agy --dangerously-skip-permissions --output-format stream-json --model {shlex.quote(model)} --prompt={shlex.quote(instruction)} | tee /logs/agent/antigravity-stream.jsonl",
                env=env,
            )
        finally:
            await self.exec_as_agent(environment, command="cp transcript_full.jsonl /logs/agent/antigravity-cli.trajectory.jsonl")

    def _stream_usage_totals(self):
        path = self.logs_dir / self._STREAM_LOG_FILENAME
        if not path.exists():
            return None
        for line in path.read_text().splitlines():
            event = json.loads(line)
            if event.get("event") == "result":
                usage = event["result"]["usage"]
                return usage["input_tokens"] + usage["cache_read_tokens"], usage["output_tokens"], usage["cache_read_tokens"]
        return None

    def _compute_cost_from_pricing(self, prompt_tokens, completion_tokens, cached_tokens):
        return 99.0

    def populate_context_post_run(self, context):
        # Tokens counted another way, as from a session file of the older CLI, and a cost from a price list.
        context.n_input_tokens, context.n_output_tokens, context.n_cache_tokens = 7, 7, 7
        context.cost_usd = self._compute_cost_from_pricing(7, 7, 7)
`

/** The agent for Claude Code is loaded too, because both agents share the code of the file of keys. */
const CLAUDE_CODE = `
class ClaudeCodeOptions:
    pass


class ClaudeCode:
    pass
`

/** The agent for Codex, for its refusal of a setup that only this agent runs. */
const CODEX = `
class CodexOptions:
    pass


class Codex:
    pass
`

/** The run of one case: a made-up container, the agent's install and session, and what was noted, as JSON. */
const DRIVER = `
import asyncio
import contextlib
import io
import json
import sys
import tempfile
from pathlib import Path
from types import SimpleNamespace

from bench.harbor.antigravity_setup_agent import AntigravitySetupAgent
from bench.harbor.setup_agent import KEYS_FILE, READ_KEYS, KeysInFile, SetupAgent

# Harbor's own agent starts each command with this, so that a failed part of a pipe fails the command.
PIPEFAIL = "(set -o pipefail) 2>/dev/null && set -o pipefail; "
MODELS = "Fetching models...\\ngemini-4-neon-high\\tGemini 4 Neon (High)\\ngemini-4-neon-medium\\tGemini 4 Neon (Medium)\\n"


class Container:
    """Notes each command line as Harbor's Docker environment starts it: variables as -e NAME=value."""

    def __init__(self, default_user, fail, outputs=None):
        self.default_user = default_user
        self.fail = fail
        self.outputs = outputs or {}
        self.lines = []
        self.uploads = []

    async def exec(self, command, env=None, user=None, cwd=None, timeout_sec=None):
        command = command.removeprefix(PIPEFAIL)
        line = ["docker", "compose", "exec"]
        for name, value in (env or {}).items():
            line += ["-e", f"{name}={value}"]
        if user is not None:
            line += ["-u", str(user)]
        self.lines.append(line + ["main", "bash", "-c", command])
        for text in self.fail:
            if text in command:
                raise RuntimeError(f"this command failed: {text}")
        out = MODELS if "agy models" in command else "1.5.20\\n" if "agy --version" in command else ""
        for text, given in self.outputs.items():
            if command.endswith(text):
                out = given
        return SimpleNamespace(return_code=0, stdout=out, stderr="")

    async def upload_file(self, source, target):
        self.lines.append(["docker", "compose", "cp", str(source), f"main:{target}"])
        self.uploads.append({"to": str(target), "text": Path(source).read_bytes().decode("utf-8", "replace"), "mode": oct(Path(source).stat().st_mode & 0o777)})

    async def upload_dir(self, source, target):
        self.lines.append(["docker", "compose", "cp", str(source), f"main:{target}"])


def refusal(case):
    """The error of an agent that cannot be made, or None."""
    try:
        AntigravitySetupAgent(Path(tempfile.mkdtemp()), **case["agent"])
    except ValueError as error:
        return str(error)
    return None


def other_refusals(setups, setup):
    """The errors of the Claude Code agent and of Codex for a setup, or None for each that takes it."""
    from bench.harbor.codex_setup_agent import codex_setup

    out = []
    for make in (lambda: SetupAgent(Path(tempfile.mkdtemp()), setups=setups, setup=setup), lambda: codex_setup(setups, setup)):
        try:
            make()
            out.append(None)
        except ValueError as error:
            out.append(str(error))
    return out


async def main(case):
    if case.get("refusals"):
        print("RESULT " + json.dumps([refusal({"agent": agent}) for agent in case["refusals"]]))
        return
    if case.get("otherRefusals"):
        print("RESULT " + json.dumps(other_refusals(*case["otherRefusals"])))
        return
    logs = Path(tempfile.mkdtemp())
    if case.get("stream"):
        (logs / "antigravity-stream.jsonl").write_text(case["stream"])
    for name, text in (case.get("conversations") or {}).items():
        (logs / "antigravity-conversations").mkdir(exist_ok=True)
        (logs / "antigravity-conversations" / f"{name}.jsonl").write_text(text)
    import bench.harbor.antigravity_setup_agent as module

    for name, value in (case.get("patch") or {}).items():
        setattr(module, name, value)
    container = Container(case.get("user"), case.get("fail", []), case.get("outputs"))
    agent = AntigravitySetupAgent(logs, **case["agent"])
    context = SimpleNamespace(cost_usd=None, n_input_tokens=None, n_output_tokens=None, n_cache_tokens=None, metadata=None)
    error = None
    install_error = None
    printed = io.StringIO()
    with contextlib.redirect_stdout(printed):
        try:
            await agent.install(container)
        except RuntimeError as exc:
            if not case.get("installMayFail"):
                raise
            install_error = str(exc)
        if install_error is None:
            try:
                await agent.run("task", container, context)
            except RuntimeError as exc:
                error = str(exc)
            agent.populate_context_post_run(context)
    print("RESULT " + json.dumps({
        "lines": container.lines,
        "uploads": container.uploads,
        "error": error,
        "installError": install_error,
        "printed": printed.getvalue(),
        "keysFile": KEYS_FILE,
        "readKeys": READ_KEYS,
        "tokens": [context.n_input_tokens, context.n_output_tokens, context.n_cache_tokens],
        "cost": context.cost_usd,
        "note": json.loads((logs / "antigravity-tokens.json").read_text()) if install_error is None else None,
        "shared": [
            issubclass(AntigravitySetupAgent, KeysInFile) and issubclass(SetupAgent, KeysInFile),
            # The agent adds the setup's variables to the commands of the CLI, then hands each command to the shared code.
            super(AntigravitySetupAgent, AntigravitySetupAgent).exec_as_agent is SetupAgent.exec_as_agent,
            AntigravitySetupAgent.exec_as_root is SetupAgent.exec_as_root,
            AntigravitySetupAgent.remove_keys is SetupAgent.remove_keys,
        ],
    }))


asyncio.run(main(json.loads(sys.argv[1])))
`

const standIn = join(dir, 'stand-in')
mkdirSync(join(standIn, 'harbor', 'agents', 'installed'), { recursive: true })
writeFileSync(join(standIn, 'harbor', 'agents', 'installed', 'antigravity_cli.py'), HARBOR)
writeFileSync(join(standIn, 'harbor', 'agents', 'installed', 'claude_code.py'), CLAUDE_CODE)
writeFileSync(join(standIn, 'harbor', 'agents', 'installed', 'codex.py'), CODEX)
writeFileSync(join(standIn, 'pydantic.py'), 'def Field(default=None, **kwargs):\n    return default\n')
writeFileSync(join(dir, 'driver.py'), DRIVER)

// A checkout of Widal.Code: the files it runs from, and the benchmark, the tests and .git, which stay on the runner.
const checkout = join(dir, 'checkout')
for (const folder of ['cli', 'src', 'assets', 'bench', 'test', '.git']) mkdirSync(join(checkout, folder), { recursive: true })
writeFileSync(join(checkout, 'package.json'), '{"name": "@widal/widal-code"}\n')
writeFileSync(join(checkout, 'README.md'), 'Widal.Code\n')

const BLOCK = 'echo 0.0.0.0 github.com >> /etc/hosts'
const CHECK = 'echo GITHUB_BLOCKED > /logs/agent/network-check.txt'
const setups = join(dir, 'setups.json')
writeFileSync(
  setups,
  JSON.stringify({
    setups: [
      { id: 'neon', name: 'Gemini 4 Neon', rootInstall: [BLOCK], agentInstall: [CHECK] },
      { id: 'with-effort', name: 'E', effort: 'high' },
      { id: 'with-settings', name: 'S', settings: { effortLevel: 'high' }, budget: 4 },
      { id: 'with-env', name: 'V', env: { A: '1' } },
      { id: 'neon-widal', name: 'Gemini 4 Neon with Widal.Code', rootInstall: [BLOCK], agentInstall: [CHECK], uploads: [{ from: checkout, to: '/opt/widal-code' }], widalCode: { folder: '/opt/widal-code', hooks: ['widal-push-gate', 'widal-output-cap', 'widal-read-cap'] } },
      { id: 'widal-not-uploaded', name: 'W', uploads: [{ from: dir, to: '/opt/other' }], widalCode: { folder: '/opt/widal-code', hooks: ['widal-push-gate'] } },
      { id: 'widal-odd-hook', name: 'W', uploads: [{ from: dir, to: '/opt/widal-code' }], widalCode: { folder: '/opt/widal-code', hooks: ['widal push gate'] } },
      // The exploratory pilot of 1 Dec 2026: a variable for the CLI, and Widal.Code's caps set after `widal connect`.
      { id: 'neon-compact', name: 'C', rootInstall: [BLOCK], agentInstall: [CHECK], env: { AGY_CLI_AUTO_COMPACT_OVERRIDE: '40000' } },
      { id: 'neon-widal-out4k-compact', name: 'W', rootInstall: [BLOCK], agentInstall: [CHECK], uploads: [{ from: checkout, to: '/opt/widal-code' }], widalCode: { folder: '/opt/widal-code', hooks: ['widal-push-gate', 'widal-output-cap', 'widal-read-cap'], outputCap: 4000, readCap: false }, env: { AGY_CLI_AUTO_COMPACT_OVERRIDE: '40000' } },
      { id: 'with-env-key', name: 'K', env: { AGY_CLI_AUTO_COMPACT_OVERRIDE: '40000', GEMINI_API_KEY: 'AIzaNotHere' } },
      { id: 'with-compact-word', name: 'K', env: { AGY_CLI_AUTO_COMPACT_OVERRIDE: 'soon' } },
      ...['40K', '0.5M', '50%', '12.5%'].map((value, i) => ({ id: `with-compact-${i}`, name: 'K', env: { AGY_CLI_AUTO_COMPACT_OVERRIDE: value } })),
      { id: 'widal-cap-small', name: 'W', uploads: [{ from: checkout, to: '/opt/widal-code' }], widalCode: { folder: '/opt/widal-code', hooks: ['widal-push-gate'], outputCap: 3000 } },
      { id: 'widal-cap-true', name: 'W', uploads: [{ from: checkout, to: '/opt/widal-code' }], widalCode: { folder: '/opt/widal-code', hooks: ['widal-push-gate'], readCap: true } },
      { id: 'widal-cap-text', name: 'W', uploads: [{ from: checkout, to: '/opt/widal-code' }], widalCode: { folder: '/opt/widal-code', hooks: ['widal-push-gate'], outputCap: '4000' } },
      { id: 'widal-cap-other', name: 'W', uploads: [{ from: checkout, to: '/opt/widal-code' }], widalCode: { folder: '/opt/widal-code', hooks: ['widal-push-gate'], other: 1 } },
    ],
  }),
)
const NEON = { setups, setup: 'neon', version: '1.5.20', model_name: 'gemini/gemini-4-neon-medium' }
const NEON_WIDAL = { ...NEON, setup: 'neon-widal' }

// The CLI's output of a session with two requests, in the shape of its documentation: the second
// request read 30,214 tokens from the cache, which the CLI counts apart from the input.
const usage = (input, output, cache) => ({ input_tokens: input, output_tokens: output, thinking_tokens: 0, cache_read_tokens: cache, total_tokens: input + output })
const STREAM = [
  { event: 'init', conversation_id: 'c1', init: { cwd: '/app', tools: ['run_command', 'write_to_file'], permission_mode: 'always-proceed' } },
  { event: 'step_update', step_update: { conversation_id: 'c1', step_index: 2, state: 'DONE', step_type: 'agent_response', usage: usage(30384, 4, 0) } },
  { event: 'step_update', step_update: { conversation_id: 'c1', step_index: 4, state: 'DONE', step_type: 'agent_response', usage: usage(278, 4, 30214) } },
  { event: 'result', result: { conversation_id: 'c1', status: 'SUCCESS', response: 'done', usage: usage(30662, 8, 30214) } },
]
  .map((e) => JSON.stringify(e))
  .join('\n')

// The same session with a subagent, as the sessions with a real key of 30 Nov 2026 showed one: the
// output names the subagent's conversation, and the usage of the last event holds the main
// conversation only. The step record of each conversation carries the tokens of its requests.
const WITH_SUBAGENT = [
  ...STREAM.split('\n').slice(0, 3),
  JSON.stringify({ event: 'step_update', step_update: { conversation_id: 'c1', step_index: 6, state: 'DONE', step_type: 'subagent', tool_name: 'invoke_subagent', subagent_info: { subagents: [{ type_name: 'self', conversation_id: 'c2' }] } } }),
  STREAM.split('\n').at(-1),
].join('\n')
const request = (step, input, output, cache) => ({ step_index: step, source: 'MODEL', type: 'PLANNER_RESPONSE', status: 'DONE', model: 'gemini-4-neon-medium', input_tokens: input, output_tokens: output, cache_read_tokens: cache })
const lines = (...records) => records.map((r) => JSON.stringify(r)).join('\n') + '\n'
const RECORDS = {
  // The main conversation's own record: its tokens are those of the output and are not counted twice.
  c1: lines({ step_index: 0, type: 'USER_INPUT' }, request(2, 30384, 4, 0), request(4, 278, 4, 30214)),
  // The subagent: three requests. Step 3 is in the file twice, first with part of its numbers, and
  // counts once. A step of a tool carries no tokens. A line cut off in the middle is passed over.
  c2: lines({ step_index: 0, type: 'SYSTEM_MESSAGE' }, request(1, 9000, 500, 0), { step_index: 2, type: 'GENERIC', status: 'ERROR', error: 'tool call denied by pre-tool hook' }, request(3, 100, 0, 8000), request(3, 4000, 300, 8000), request(5, 4109, 429, 15990)) + '{"step_index": 7, "type": "PLANNER_RESP',
}

/** Runs one case, on the stand-in or on Harbor's own agent, and gives what the made-up container noted. */
function run(more = {}, { real = false } = {}) {
  const r = spawnSync(real ? harborPython : 'python3', [join(dir, 'driver.py'), JSON.stringify({ agent: NEON, ...more })], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, PYTHONPATH: real ? ROOT : `${standIn}:${ROOT}`, PYTHONDONTWRITEBYTECODE: '1', GEMINI_API_KEY: KEY },
  })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout.split('\n').find((l) => l.startsWith('RESULT ')).slice('RESULT '.length))
}

/** The command lines that hold the text, each as one line. */
const holding = (lines, text) => lines.map((l) => l.join(' ')).filter((l) => l.includes(text))
/** The shell command of a command line, and the variables it got with -e. */
const commandOf = (line) => line.at(-1)
const variablesOf = (line) => line.flatMap((part, i) => (line[i - 1] === '-e' ? [part.split('=')[0]] : []))
/** The settings files of the CLI that the commands write, in their order. */
const settingsOf = (lines) => lines.map(commandOf).flatMap((c) => [.../printf %s '([^']*)' > ~\/\.gemini\/antigravity-cli\/settings\.json/g.exec(c) ?? []].slice(1).map((text) => JSON.parse(text)))

/**
 * The tools that version 1.5.20 of the CLI lists in the \`init\` event of a session, as four sessions
 * with a made-up key listed them on 29 Nov 2026 (the same 60 in each). The 25 that reach the web by
 * themselves are the web search, the reader of a web page and the 23 tools of the CLI's browser.
 */
const TOOLS_1_5_20 =
  'ask_custom_permission ask_permission ask_question browser_click_element browser_drag_pixel_to_pixel browser_get_dom browser_get_network_request browser_input browser_list_network_requests browser_mouse_down browser_mouse_up browser_move_mouse browser_press_key browser_refresh_page browser_resize_window browser_scroll browser_scroll_dom browser_select_option browser_subagent call_mcp_tool capture_browser_console_logs capture_browser_screenshot click_browser_pixel command_status define_subagent delete_knowledge execute_browser_javascript find_by_name finish generate_image grep_search invoke_subagent list_browser_pages list_dir list_permissions list_plugin_accounts list_resources manage_inbox manage_subagents manage_task multi_replace_file_content notebook_edit notebook_execution open_browser_url read_browser_page read_resource read_url_content replace_file_content run_command run_workflow schedule search_marketplace search_web sed_file send_command_input send_message view_file wait wait_5_seconds write_to_file'.split(
    ' ',
  )
const WEB_TOOLS_1_5_20 = TOOLS_1_5_20.filter((name) => name === 'search_web' || name === 'read_url_content' || name.includes('browser'))

const HOOKS_FILE = '~/.gemini/config/hooks.json'
const WEB_OFF_CHECK = '/logs/agent/web-off-check.txt'
const WEB_REFUSED = '/logs/agent/web-refused.txt'
/** Runs a shell command as a hook of the CLI runs it: the call as JSON on its input. Gives what it printed. */
const hook = (command, input) => spawnSync('sh', ['-c', command], { input: JSON.stringify(input), encoding: 'utf8' })
/**
 * The hooks file that a command line of the session writes: the command is run in a shell with a home
 * folder of the test, and the file it wrote is read.
 */
function hooksOf(lines) {
  const writes = lines.filter((l) => commandOf(l).includes(HOOKS_FILE) && !commandOf(l).startsWith('cat '))
  assert.equal(writes.length, 1, 'one command writes the hooks file')
  assert.ok(!writes[0].includes('root'), 'the user that runs the session writes it, into its own home folder')
  const home = mkdtempSync(join(dir, 'home-'))
  const r = spawnSync('sh', ['-c', commandOf(writes[0])], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home } })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(readFileSync(join(home, '.gemini', 'config', 'hooks.json'), 'utf8'))
}

const KEYS_FILE = '/var/tmp/.keys-of-session'
/** The command that copies the step record of each conversation next to the session's output. */
const COPIES = 'antigravity-conversations'
const isCopy = (command) => command.includes(`/logs/agent/${COPIES}`) && command.includes('transcript_full.jsonl')
const REMOVE_KEYS = `rm -f ${KEYS_FILE}`
const RESTORE_HOSTS = 'if [ -f /var/tmp/.hosts-before-setup ]; then cat /var/tmp/.hosts-before-setup > /etc/hosts && rm -f /var/tmp/.hosts-before-setup; fi'

/** What holds for a session on the stand-in and on Harbor's own agent alike. */
function checkSession(r) {
  assert.equal(r.error, null)
  assert.deepEqual(holding(r.lines, KEY), [], 'no command line holds the key')

  // The file: uploaded once, with the key only, readable by its owner only.
  assert.equal(r.uploads.length, 1)
  assert.equal(r.uploads[0].to, KEYS_FILE)
  assert.equal(r.uploads[0].mode, '0o600')
  assert.equal(r.uploads[0].text, `export GEMINI_API_KEY=${KEY}\n`, 'the settings of the session stay out of the file')

  // The two commands with the key read the file first: the list of models and the session.
  assert.equal(r.readKeys, `. ${KEYS_FILE} || exit 1; `, 'a command that cannot read the keys stops')
  const withKey = r.lines.filter((l) => commandOf(l).startsWith(r.readKeys)).map((l) => commandOf(l).slice(r.readKeys.length))
  assert.equal(withKey.length, 2)
  assert.equal(withKey[0], '$HOME/.local/bin/agy models </dev/null')
  assert.match(withKey[1], /^\$HOME\/\.local\/bin\/agy --dangerously-skip-permissions /)
  for (const line of r.lines.filter((l) => commandOf(l).startsWith(r.readKeys))) assert.ok(!variablesOf(line).includes('GEMINI_API_KEY'), 'the key is not among the variables')

  // The session: the model as the CLI lists it, with no effort level next to it, and the CLI's own
  // output as the stream that holds the tokens.
  assert.match(withKey[1], / --model gemini-4-neon-medium /)
  assert.ok(!withKey[1].includes('--effort'), 'the thinking level is part of the model name')
  assert.match(withKey[1], / --output-format stream-json /)
  assert.match(withKey[1], /antigravity-stream\.jsonl/)

  // Every settings file the session gets denies both web actions, and registers no model of the
  // user's own: the model is one the CLI lists.
  const settings = settingsOf(r.lines)
  assert.ok(settings.length >= 2, 'the settings are written before the list of models and before the session')
  for (const s of settings) {
    assert.deepEqual(s.permissions, { deny: ['read_url(*)', 'execute_url(*)'] })
    assert.equal(s.modelProvider, 'gemini', 'the CLI signs in with the API key')
    assert.ok(!('customModelsConfig' in s))
  }

  // The hooks file: the CLI refuses a call of each of its web tools, and of no other tool.
  const hooks = hooksOf(r.lines)
  assert.deepEqual(Object.keys(hooks), ['web-off'])
  assert.deepEqual(Object.keys(hooks['web-off']), ['SessionStart', 'PreToolUse'])
  const [refuse] = hooks['web-off'].PreToolUse
  assert.equal(hooks['web-off'].PreToolUse.length, 1)
  // The CLI's documentation takes a pattern for the whole name of a tool. The same tools are named
  // when the pattern is looked for anywhere in the name.
  for (const pattern of [new RegExp(`^(?:${refuse.matcher})$`), new RegExp(refuse.matcher)]) {
    assert.deepEqual(TOOLS_1_5_20.filter((name) => pattern.test(name)), WEB_TOOLS_1_5_20)
  }
  assert.equal(WEB_TOOLS_1_5_20.length, 25)
  assert.equal(refuse.hooks.length, 1)
  assert.equal(refuse.hooks[0].type, 'command')

  // The order: the image's block of GitHub is taken out for the install and put back, the hooks file
  // is written, the setup's block and its check run before the session, and /etc/hosts and the file
  // of keys are handled last.
  const commands = r.lines.map(commandOf)
  const at = (text) => commands.findIndex((c) => c.includes(text))
  const order = [at('grep -vE'), at('releases/download'), at('cat /var/tmp/.hosts-of-task > /etc/hosts'), at(HOOKS_FILE), at('cp /etc/hosts /var/tmp/.hosts-before-setup'), commands.indexOf(BLOCK), commands.indexOf(CHECK), at('agy models'), at('agy --dangerously-skip-permissions')]
  assert.ok(order.every((n) => n >= 0), JSON.stringify(order))
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'each step after the one before')
  assert.ok(commands[at('releases/download')].includes('1.5.20'), 'the install fetches the version that the stage names')
  assert.ok(r.lines[commands.indexOf(BLOCK)].includes('root'), 'the block of GitHub is written as root')
  assert.deepEqual(commands.slice(-2), [RESTORE_HOSTS, REMOVE_KEYS])
  assert.ok(r.lines.at(-1).includes('root'))
  // The step records of the conversations are copied after the session and before those two, by the
  // user that ran the session, because the records are in its home folder.
  assert.ok(isCopy(commands.at(-3)), commands.at(-3))
  assert.ok(commands.findIndex(isCopy) > at('agy --dangerously-skip-permissions'))
  assert.ok(!r.lines.at(-3).includes('root'))
}

test('a session of the Antigravity CLI: the key in a file, web access denied, the block of GitHub, the model by its own name', { skip: !python }, () => {
  checkSession(run({ user: 'agent' }))
})

test('the hooks of a session refuse a call of a web tool, note it, and note that the CLI loaded them', { skip: !python }, () => {
  const hooks = hooksOf(run({ user: 'agent' }).lines)['web-off']
  const call = { toolCall: { name: 'search_web', args: { query: 'the fix of this task' } }, stepIdx: 3, conversationId: 'c1', workspacePaths: ['/app'], modelName: 'gemini-4-neon-medium', lastUserInput: 'the task, with a "name": "of its own" in it' }
  const refusal = { decision: 'deny', reason: 'Web access is turned off in this environment.' }
  const command = hooks.PreToolUse[0].hooks[0].command

  // On this computer the folder of the notes does not exist, as in a container whose folder cannot be
  // written: the call is refused all the same.
  assert.ok(!existsSync('/logs/agent'), 'the test expects no /logs/agent on this computer')
  const plain = hook(command, call)
  assert.equal(plain.status, 0)
  assert.deepEqual(JSON.parse(plain.stdout), refusal)

  // With a folder for the notes: the name of the tool, one line per refused call, and the name is the
  // call's own, which comes first, not one inside the task's text.
  const notes = mkdtempSync(join(dir, 'notes-'))
  const here = (text) => text.replaceAll('/logs/agent', notes)
  assert.ok(command.includes(WEB_REFUSED))
  for (const name of ['search_web', 'read_url_content', 'open_browser_url']) {
    const r = hook(here(command), { ...call, toolCall: { ...call.toolCall, name } })
    assert.deepEqual(JSON.parse(r.stdout), refusal)
    assert.equal(r.stderr, '')
  }
  assert.deepEqual(readFileSync(here(WEB_REFUSED), 'utf8').trim().split('\n'), ['"name":"search_web"', '"name":"read_url_content"', '"name":"open_browser_url"'])
  // The same for a call that the CLI writes over several lines.
  const spaced = spawnSync('sh', ['-c', here(command)], { input: JSON.stringify(call, null, 2), encoding: 'utf8' })
  assert.deepEqual(JSON.parse(spaced.stdout), refusal)
  assert.equal(readFileSync(here(WEB_REFUSED), 'utf8').trim().split('\n').at(-1), '"name": "search_web"')

  // The start of a session: one line per session that the CLI started with the hooks loaded, and an
  // empty answer, so that nothing is added to what the model reads.
  assert.equal(hooks.SessionStart.length, 1)
  const start = hooks.SessionStart[0].command
  assert.ok(start.includes(WEB_OFF_CHECK))
  for (let i = 0; i < 2; i++) assert.deepEqual(JSON.parse(hook(here(start), { conversationId: 'c1' }).stdout), {})
  assert.equal(readFileSync(here(WEB_OFF_CHECK), 'utf8'), 'HOOKS_LOADED\nHOOKS_LOADED\n')
})

test("the same session on Harbor's own agent (set HARBOR_PYTHON to run it)", { skip: !harborPython }, () => {
  checkSession(run({ user: 'agent' }, { real: true }))
  const counted = run({ user: 'agent', stream: STREAM }, { real: true })
  assert.deepEqual(counted.tokens, [60876, 8, 30214])
  assert.equal(counted.cost, null)
  const withSubagent = run({ user: 'agent', stream: WITH_SUBAGENT, conversations: RECORDS }, { real: true })
  assert.deepEqual(withSubagent.tokens, [60876 + 41099, 8 + 1229, 30214 + 23990])
  assert.deepEqual(withSubagent.note.subagentsWithoutRecord, [])
  const refused = run({ refusals: [{ ...NEON, model_name: 'google/gemini-4-neon-medium' }, { ...NEON, version: undefined }, { ...NEON, setup: 'with-effort' }] }, { real: true })
  assert.ok(refused.every((text) => typeof text === 'string'), JSON.stringify(refused))
})

test('a trial has the tokens of the CLI\'s own output or none, and no cost from Harbor', { skip: !python }, () => {
  // The stand-in fills in other tokens and a cost of $99, as Harbor's agent can from another source.
  const counted = run({ user: 'agent', stream: STREAM })
  // Input 30,662 and 30,214 read from the cache: Harbor counts the cache reads inside the input.
  assert.deepEqual(counted.tokens, [30662 + 30214, 8, 30214])
  assert.equal(counted.cost, null, 'the benchmark prices the tokens itself')
  // A session that left no output: no tokens, so the benchmark works out no cost, and no wrong one.
  const none = run({ user: 'agent' })
  assert.deepEqual(none.tokens, [null, null, null])
  assert.equal(none.cost, null)
})

test('an agent is refused for a setup the CLI would not run as written, without a version, and for a model under a wrong name', { skip: !python }, () => {
  const [effort, settings, env, noVersion, google, bare, twoParts, noSetup, fine] = run({
    refusals: [
      { ...NEON, setup: 'with-effort' },
      { ...NEON, setup: 'with-settings' },
      { ...NEON, setup: 'with-env' },
      { ...NEON, version: undefined },
      { ...NEON, model_name: 'google/gemini-4-neon-medium' },
      { ...NEON, model_name: 'gemini-4-neon-medium' },
      { ...NEON, model_name: 'gemini/models/gemini-4-neon-medium' },
      { ...NEON, setup: undefined },
      NEON,
    ],
  })
  assert.equal(effort, "The setup 'with-effort' is run by the Antigravity CLI, which does not read effort.")
  assert.equal(settings, "The setup 'with-settings' is run by the Antigravity CLI, which does not read settings, budget.")
  assert.equal(env, 'The setup \'with-env\' is run by the Antigravity CLI, whose "env" takes only AGY_CLI_AUTO_COMPACT_OVERRIDE, and it has A.')
  assert.match(noVersion, /needs --ak version=<version of the Antigravity CLI>: without one the newest release is installed, and it updates itself\./)
  for (const [text, name] of [[google, 'google/gemini-4-neon-medium'], [bare, 'gemini-4-neon-medium'], [twoParts, 'gemini/models/gemini-4-neon-medium']]) {
    assert.equal(text, `AntigravitySetupAgent needs the model as gemini/<name the CLI lists>, for example gemini/gemini-4-neon-medium, and got '${name}'.`)
  }
  assert.match(noSetup, /needs --ak setups=<file of setups> and --ak setup=<id>\./)
  assert.equal(fine, null)
})

test("a subagent's tokens are added from its own step record, and the note says what was added", { skip: !python }, () => {
  const r = run({ user: 'agent', stream: WITH_SUBAGENT, conversations: RECORDS })
  // The subagent: input 9,000 + 4,000 + 4,109 = 17,109, output 1,229, and 23,990 read from the cache.
  assert.deepEqual(r.note.others, { c2: [17109 + 23990, 1229, 23990] })
  assert.deepEqual(r.tokens, [60876 + 41099, 8 + 1229, 30214 + 23990])
  assert.equal(r.cost, null)
  assert.deepEqual(r.note, {
    conversation: 'c1',
    output: [60876, 8, 30214],
    others: { c2: [41099, 1229, 23990] },
    subagentsWithoutRecord: [],
    order: ['input with the cache read', 'output', 'cache read'],
    trial: [101975, 1237, 54204],
  })

  // The record of the subagent was not copied: the trial has the tokens of the output, and the note
  // names the subagent, so that a report can list the trial.
  const missing = run({ user: 'agent', stream: WITH_SUBAGENT, conversations: { c1: RECORDS.c1 } })
  assert.deepEqual(missing.tokens, [60876, 8, 30214])
  assert.deepEqual(missing.note.subagentsWithoutRecord, ['c2'])
  assert.deepEqual(missing.note.others, {})

  // No subagent and no record: the tokens of the output, as before.
  const plain = run({ user: 'agent', stream: STREAM })
  assert.deepEqual(plain.note, { conversation: 'c1', output: [60876, 8, 30214], others: {}, subagentsWithoutRecord: [], order: ['input with the cache read', 'output', 'cache read'], trial: [60876, 8, 30214] })

  // An output without tokens: the trial has none, also when a record of another conversation is there.
  const none = run({ user: 'agent', conversations: { c2: RECORDS.c2 } })
  assert.deepEqual(none.tokens, [null, null, null])
  assert.equal(none.note.trial, null)
  assert.equal(none.note.conversation, null)
})

test('the step record and the database of each conversation are copied under the name of the conversation', { skip: !python }, () => {
  const copy = run({ user: 'agent' }).lines.map(commandOf).find(isCopy)
  const home = mkdtempSync(join(dir, 'home-'))
  const logs = mkdtempSync(join(dir, 'logs-'))
  const brain = join(home, '.gemini', 'antigravity-cli', 'brain')
  for (const [id, text] of [['2e678a45-main', 'main\n'], ['4676160a-subagent', 'subagent\n']]) {
    mkdirSync(join(brain, id, '.system_generated', 'logs', 'chunks', 'transcript_full'), { recursive: true })
    writeFileSync(join(brain, id, '.system_generated', 'logs', 'transcript_full.jsonl'), text)
    // The CLI keeps the same record in other files too. Only the full record is copied, once.
    writeFileSync(join(brain, id, '.system_generated', 'logs', 'transcript.jsonl'), 'the short record\n')
    writeFileSync(join(brain, id, '.system_generated', 'logs', 'chunks', 'transcript_full', '00000000.jsonl'), text)
  }
  mkdirSync(join(brain, 'no-record-yet', '.system_generated', 'steps'), { recursive: true })
  // The databases: one per conversation. A file of another kind next to them is left where it is.
  const databases = join(home, '.gemini', 'antigravity-cli', 'conversations')
  mkdirSync(databases)
  for (const id of ['2e678a45-main', '4676160a-subagent']) writeFileSync(join(databases, `${id}.db`), `the database of ${id}`)
  writeFileSync(join(databases, '2e678a45-main.db-journal'), 'not a database')
  const here = (text) => text.replaceAll('/logs/agent', logs)
  const r = spawnSync('sh', ['-c', here(copy)], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: home } })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(r.stderr, '')
  assert.deepEqual(readdirSync(join(logs, COPIES)).sort(), ['2e678a45-main.db', '2e678a45-main.jsonl', '4676160a-subagent.db', '4676160a-subagent.jsonl'])
  assert.equal(readFileSync(join(logs, COPIES, '4676160a-subagent.jsonl'), 'utf8'), 'subagent\n')
  assert.equal(readFileSync(join(logs, COPIES, '4676160a-subagent.db'), 'utf8'), 'the database of 4676160a-subagent')

  // A home folder without a conversation, as after a session that never started: nothing is copied,
  // and the command does not fail.
  const empty = spawnSync('sh', ['-c', here(copy).replaceAll(COPIES, 'none')], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: mkdtempSync(join(dir, 'home-')) } })
  assert.equal(empty.status, 0, empty.stderr)
  assert.deepEqual(readdirSync(join(logs, 'none')), [])
})

test('the Antigravity agent keeps the keys in the file with the same code as the other agents', { skip: !python }, () => {
  assert.deepEqual(run({ user: 'agent' }).shared, [true, true, true, true])
})

test('a failed session still copies the step records, puts /etc/hosts back and removes the file of keys, and none becomes the error of the trial', { skip: !python }, () => {
  const failed = run({ fail: ['agy --dangerously-skip-permissions'] })
  assert.equal(failed.error, 'this command failed: agy --dangerously-skip-permissions')
  assert.deepEqual(holding(failed.lines, KEY), [])
  const commands = failed.lines.map(commandOf)
  // Without a user named by Harbor the file is readable in the container.
  assert.ok(commands.includes(`chmod 644 ${KEYS_FILE}`))
  assert.ok(!commands.some((c) => c.startsWith('chown')))
  assert.deepEqual(commands.slice(-2), [RESTORE_HOSTS, REMOVE_KEYS])
  assert.ok(isCopy(commands.at(-3)), 'the step records of a failed session are copied too')

  const both = run({ user: 'agent', fail: ['agy --dangerously-skip-permissions', COPIES, 'cat /var/tmp/.hosts-before-setup', REMOVE_KEYS] })
  assert.equal(both.error, 'this command failed: agy --dangerously-skip-permissions')
  assert.match(both.printed, /Could not copy the records of the conversations/)
  assert.match(both.printed, /Could not put back \/etc\/hosts/)
  assert.match(both.printed, /Could not remove the file of keys/)
  assert.deepEqual(both.lines.map(commandOf).slice(-2), [RESTORE_HOSTS, REMOVE_KEYS], 'the removal is tried also when /etc/hosts could not be put back')

  // A failed install puts the image's block of GitHub back before the error goes on.
  const install = spawnSync('python3', [join(dir, 'driver.py'), JSON.stringify({ agent: NEON, fail: ['releases/download'] })], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, PYTHONPATH: `${standIn}:${ROOT}`, PYTHONDONTWRITEBYTECODE: '1', GEMINI_API_KEY: KEY },
  })
  assert.notEqual(install.status, 0)
  assert.match(install.stderr, /this command failed: releases\/download/)
})

// A setup with Widal.Code ("widalCode"): `widal connect` in the container, after the hooks file of the
// web-off, and a note at the start of each session of the entries of Widal.Code that the hooks file holds.

const OWN = '/home/agent/.widal/bin/widal'
const CONNECTED_HOOKS = {
  'web-off': { SessionStart: [] },
  'bench-widal-check': { SessionStart: [] },
  'widal-push-gate': { PreToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: `${OWN} hook antigravity-push-gate`, timeout: 5 }] }] },
  'widal-output-cap': { PreToolUse: [{ matcher: 'run_command', hooks: [{ type: 'command', command: `${OWN} hook antigravity-output-cap`, timeout: 5 }] }] },
  'widal-read-cap': { PreToolUse: [{ matcher: 'read_file|view_file', hooks: [{ type: 'command', command: `${OWN} hook antigravity-read-cap`, timeout: 5 }] }] },
}
const STATUS_LINE = { type: 'command', command: `${OWN} antigravity-statusline`, stack_with_default: true }
/** The last line of the command that names the container's build of Node. */
const NODE_ARCH_END = 'echo "WIDAL_NODE_ARCH=$arch"'
/** What the made-up container answers when the agent asks for its build of Node and reads the two files that `widal connect` wrote. */
const connected = (hooks = CONNECTED_HOOKS, settings = { statusLine: STATUS_LINE }) => ({
  [NODE_ARCH_END]: 'WIDAL_NODE_ARCH=x64\n',
  'cat ~/.gemini/config/hooks.json': JSON.stringify(hooks, null, 2),
  'cat ~/.gemini/antigravity-cli/settings.json': JSON.stringify(settings, null, 2),
})

/** A build of Node made up for a test: a folder node-v24.22.3-linux-<arch> with bin/node, packed as nodejs.org packs it. Gives the file and its SHA-256. */
function madeUpNode(arch = 'x64', version = 'v24.22.3') {
  const build = mkdtempSync(join(dir, 'build-'))
  const top = `node-v24.22.3-linux-${arch}`
  mkdirSync(join(build, top, 'bin'), { recursive: true })
  writeFileSync(join(build, top, 'bin', 'node'), `#!/bin/sh\necho ${version}\n`, { mode: 0o755 })
  const file = join(build, `${top}.tar.gz`)
  assert.equal(spawnSync('tar', ['-czf', file, '-C', build, top]).status, 0)
  const sum = spawnSync('sh', ['-c', `(sha256sum '${file}' 2>/dev/null || shasum -a 256 '${file}') | cut -d' ' -f1`], { encoding: 'utf8' }).stdout.trim()
  assert.match(sum, /^[0-9a-f]{64}$/)
  return { file, sum }
}
/** A cache of the runner that holds a made-up build, and the patches of the agent's module that use it. */
function cacheWith(node = madeUpNode()) {
  const cache = mkdtempSync(join(dir, 'cache-'))
  writeFileSync(join(cache, 'node-v24.22.3-linux-x64.tar.gz'), readFileSync(node.file))
  return { WIDAL_NODE_CACHE: cache, WIDAL_NODE_SUMS: { x64: node.sum, arm64: node.sum }, NODE_DIST: 'file:///no/such/folder' }
}

test('a setup with Widal.Code: the check in the hooks file, its own files and the pinned Node uploaded, widal connect after the hooks file, and its status line in the settings of the session', { skip: !python }, () => {
  const patch = cacheWith()
  const r = run({ agent: NEON_WIDAL, user: 'agent', outputs: connected(), patch })
  assert.equal(r.error, null)
  assert.deepEqual(holding(r.lines, KEY), [], 'no command line holds the key')
  const commands = r.lines.map(commandOf)
  const at = (text) => commands.findIndex((c) => c.includes(text))
  const copied = (to) => r.lines.findIndex((l) => l.join(' ').startsWith('docker compose cp') && l.at(-1) === `main:${to}`)

  // The hooks file: the web-off as in every setup, and the note of Widal.Code's entries.
  const hooks = hooksOf(r.lines)
  assert.deepEqual(Object.keys(hooks), ['web-off', 'bench-widal-check'])
  assert.deepEqual(Object.keys(hooks['bench-widal-check']), ['SessionStart'])

  // Only the files Widal.Code runs from are uploaded: not the benchmark, the tests, the notes or .git.
  const sent = r.lines.filter((l) => l.join(' ').startsWith('docker compose cp') && l.at(-1).startsWith('main:/opt/widal-code/')).map((l) => [l.at(-2), l.at(-1)])
  assert.deepEqual(sent, ['cli', 'src', 'package.json', 'assets'].map((name) => [join(checkout, name), `main:/opt/widal-code/${name}`]))
  assert.equal(copied('/opt/widal-code'), -1, 'the checkout is not uploaded whole')

  // The order: the hooks file, the upload of Widal.Code, the setup's block of GitHub and its check, then
  // the build of Node for the container, its upload from the runner's cache and its unpacking as root,
  // `widal connect` as the user of the session, the read of what it wrote, and the session.
  const install = at('tar -xzf /tmp/widal-code-node.tar.gz')
  const connect = at('/opt/widal-code/cli/aretuza.mjs connect')
  const order = [at(HOOKS_FILE), at('mkdir -p /opt/widal-code'), copied('/opt/widal-code/cli'), commands.indexOf(BLOCK), commands.indexOf(CHECK), at(NODE_ARCH_END), copied('/tmp/widal-code-node.tar.gz'), install, connect, commands.indexOf('cat ~/.gemini/config/hooks.json'), commands.indexOf('cat ~/.gemini/antigravity-cli/settings.json'), at('agy models'), at('agy --dangerously-skip-permissions')]
  assert.ok(order.every((n) => n >= 0), JSON.stringify(order))
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'each step after the one before')
  assert.ok(r.lines[at(NODE_ARCH_END)].includes('root') && r.lines[install].includes('root'), 'Node is found and unpacked as root')
  assert.ok(!r.lines[connect].includes('root'), 'widal connect runs as the user of the session, into its own home folder')
  assert.match(commands[connect], /^set -eu; .*\/opt\/widal-code-node\/bin\/node \/opt\/widal-code\/cli\/aretuza\.mjs connect /, 'with the pinned Node, never the image\'s')
  // The build that is uploaded is the file in the runner's cache.
  assert.equal(r.lines[copied('/tmp/widal-code-node.tar.gz')].at(-2), join(patch.WIDAL_NODE_CACHE, 'node-v24.22.3-linux-x64.tar.gz'))

  // Harbor writes the settings again before the session: each time with the status line that
  // `widal connect` wrote, and with the web actions denied.
  const settings = settingsOf(r.lines)
  assert.ok(settings.length >= 2)
  for (const s of settings) {
    assert.deepEqual(s.statusLine, STATUS_LINE)
    assert.deepEqual(s.permissions, { deny: ['read_url(*)', 'execute_url(*)'] })
  }

  // After the session: the records of the conversations, then what Widal.Code recorded, then /etc/hosts
  // and the file of keys.
  assert.deepEqual(commands.slice(-2), [RESTORE_HOSTS, REMOVE_KEYS])
  assert.ok(commands.at(-3).includes('~/.aretuza/antigravity') && commands.at(-3).includes('~/.widal/antigravity') && commands.at(-3).includes('/logs/agent/widal-records'), commands.at(-3))
  assert.ok(isCopy(commands.at(-4)))
})

test('the baseline has no step of Widal.Code', { skip: !python }, () => {
  const r = run({ user: 'agent' })
  const commands = r.lines.map(commandOf)
  assert.deepEqual(commands.filter((c) => /widal/.test(c)), [])
  for (const s of settingsOf(r.lines)) assert.ok(!('statusLine' in s))
})

test('a setup with Widal.Code fails before the session when widal connect left out an entry or the status line, or the container names no build of Node', { skip: !python }, () => {
  const { 'widal-output-cap': _, ...noCap } = CONNECTED_HOOKS
  const { 'web-off': __, ...noWebOff } = CONNECTED_HOOKS
  const cases = [
    [connected(noCap), /the CLI's hooks file has no entry widal-output-cap \(it has web-off, bench-widal-check, widal-push-gate, widal-read-cap\)/],
    [connected(noWebOff), /has no entry web-off /],
    [connected(CONNECTED_HOOKS, {}), /the CLI's settings name no status line of Widal\.Code/],
    [connected(CONNECTED_HOOKS, { statusLine: { type: 'command', command: '/usr/local/bin/their-own-line' } }), /name no status line of Widal\.Code/],
    [{ ...connected(), 'cat ~/.gemini/config/hooks.json': 'not JSON', 'cat ~/.gemini/antigravity-cli/settings.json': '{}' }, /the CLI's hooks file is not a JSON object/],
    [{ ...connected(), [NODE_ARCH_END]: 'WIDAL_NODE_ARCH=riscv64\n' }, /the container named no build of Node/],
  ]
  for (const [outputs, why] of cases) {
    const r = run({ agent: NEON_WIDAL, user: 'agent', outputs, installMayFail: true, patch: cacheWith() })
    assert.match(r.installError ?? '', why)
    assert.equal(holding(r.lines, 'agy --dangerously-skip-permissions').length, 0, 'no session started')
  }
})

test('"widalCode" is checked: a folder the setup uploads to, plain names, and only the Antigravity agent takes it', { skip: !python }, () => {
  const [notUploaded, oddHook, fine, small, yes, text, other, caps] = run({ refusals: [{ ...NEON, setup: 'widal-not-uploaded' }, { ...NEON, setup: 'widal-odd-hook' }, NEON_WIDAL, ...['widal-cap-small', 'widal-cap-true', 'widal-cap-text', 'widal-cap-other', 'neon-widal-out4k-compact'].map((setup) => ({ ...NEON, setup }))] })
  assert.match(notUploaded, /The setup 'widal-not-uploaded' needs "widalCode" as \{"folder": <the folder in the container that one of its uploads goes to>/)
  assert.match(oddHook, /The setup 'widal-odd-hook' needs "widalCode"/)
  assert.equal(fine, null)
  // The caps: a whole number of characters from 4000 to 128000 or of lines from 100 to 2000, or false, and no other field.
  for (const [refused, id] of [[small, 'widal-cap-small'], [yes, 'widal-cap-true'], [text, 'widal-cap-text'], [other, 'widal-cap-other']]) {
    assert.match(refused, new RegExp(`The setup '${id}' needs "widalCode" as .*and optionally "outputCap" \\(characters, 4000 to 128000, or false\\) and "readCap" \\(lines, 100 to 2000, or false\\)\\.`))
  }
  assert.equal(caps, null)
  const [claude, codex] = run({ otherRefusals: [setups, 'neon-widal'] })
  assert.match(claude, /The setup 'neon-widal' has "widalCode", which only the Antigravity agent reads/)
  assert.equal(codex, "The setup 'neon-widal' is run by Codex, which does not read widalCode.")
})

/** The commands of a setup with Widal.Code, made by the agent's module with patches of the test's own. */
const WIDAL_DRIVER = `
import json
import sys

import bench.harbor.antigravity_setup_agent as agent

case = json.loads(sys.argv[1])
for name, value in (case.get("patch") or {}).items():
    setattr(agent, name, value)
env = case.get("env") or {"AGY_CLI_AUTO_COMPACT_OVERRIDE": "40000"}
out = {
    "install": agent.install_node(case["folder"]),
    "connect": agent.connect_widal(case["folder"]),
    "writeHooks": agent.write_hooks(case["folder"], env),
    "atStart": agent.widal_at_start(case["folder"]),
    "capsNow": agent.caps_now(case["folder"]),
    "setCaps": agent.set_caps(case["folder"], case.get("widal") or {"outputCap": 4000, "readCap": False}),
    "noCaps": agent.set_caps(case["folder"], {}),
    "envAtStart": agent.agy_env_at_start(env),
    "noteEnv": agent.note_agy_env(env),
    "agyCommand": [bool(agent.AGY_COMMAND.search(c)) for c in case.get("commands", [])],
    "nodeArch": agent.NODE_ARCH,
    "appFiles": list(agent.WIDAL_APP_FILES),
}
if case.get("cached"):
    try:
        out["cached"] = str(agent.cached_node(case["cached"]))
    except RuntimeError as error:
        out["cachedError"] = str(error)
print("RESULT " + json.dumps(out))
`
writeFileSync(join(dir, 'widal-driver.py'), WIDAL_DRIVER)
function widalCommands(more) {
  const r = spawnSync('python3', [join(dir, 'widal-driver.py'), JSON.stringify(more)], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME, PYTHONPATH: `${standIn}:${ROOT}`, PYTHONDONTWRITEBYTECODE: '1' } })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout.split('\n').find((l) => l.startsWith('RESULT ')).slice('RESULT '.length))
}

/** A folder of programs that stand in for the image's: each name gets a shell script. */
function programs(scripts) {
  const bin = mkdtempSync(join(dir, 'bin-'))
  for (const [name, text] of Object.entries(scripts)) writeFileSync(join(bin, name), `#!/bin/sh\n${text}\n`, { mode: 0o755 })
  return bin
}
const SYSTEM_PATH = '/usr/bin:/bin:/usr/sbin:/sbin'

test("Widal.Code's files are the ones the stable copy of src/app.mjs holds", { skip: !python }, async () => {
  const { APP_FILES } = await import('../src/app.mjs')
  assert.deepEqual(widalCommands({ folder: '/opt/widal-code' }).appFiles, APP_FILES)
})

test("the build of Node for the container: x64 or arm64 with glibc, and tar and gzip, else the setup fails", { skip: !python }, () => {
  const { nodeArch } = widalCommands({ folder: '/opt/widal-code' })
  const tools = { tar: 'exit 0', gzip: 'exit 0', ldd: 'echo "ldd (GNU libc) 2.36"' }
  const arch = (scripts) => spawnSync('/bin/sh', ['-c', nodeArch], { encoding: 'utf8', env: { PATH: programs(scripts) } })
  for (const [machine, want] of [['x86_64', 'x64'], ['aarch64', 'arm64'], ['arm64', 'arm64']]) {
    const r = arch({ ...tools, uname: `echo ${machine}` })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(r.stdout.trim().split('\n').at(-1), `WIDAL_NODE_ARCH=${want}`)
  }
  assert.match(arch({ ...tools, uname: 'echo riscv64' }).stderr, /no build for riscv64/)
  assert.match(arch({ ...tools, uname: 'echo x86_64', ldd: 'echo "musl libc (x86_64)"' }).stderr, /this image uses musl/)
  const { tar: _, ...noTar } = tools
  assert.match(arch({ ...noTar, uname: 'echo x86_64' }).stderr, /needs tar in the image/)
})

test("Widal.Code's Node: the pinned build, downloaded once into the runner's cache, checked by its checksum", { skip: !python }, () => {
  const node = madeUpNode()
  const dist = mkdtempSync(join(dir, 'dist-'))
  mkdirSync(join(dist, 'v24.22.3'))
  writeFileSync(join(dist, 'v24.22.3', 'node-v24.22.3-linux-x64.tar.gz'), readFileSync(node.file))
  const cache = join(mkdtempSync(join(dir, 'cache-')), 'widal-code-node')
  const patch = { WIDAL_NODE_CACHE: cache, WIDAL_NODE_SUMS: { x64: node.sum, arm64: node.sum }, NODE_DIST: `file://${dist}` }
  // Not in the cache: downloaded, checked, kept.
  const first = widalCommands({ folder: '/opt/widal-code', patch, cached: 'x64' })
  assert.equal(first.cached, join(cache, 'node-v24.22.3-linux-x64.tar.gz'))
  assert.deepEqual(readFileSync(first.cached), readFileSync(node.file))
  // In the cache: used as it is, with nothing downloaded.
  const again = widalCommands({ folder: '/opt/widal-code', patch: { ...patch, NODE_DIST: 'file:///no/such/folder' }, cached: 'x64' })
  assert.equal(again.cached, first.cached)
  // A file in the cache whose checksum differs is downloaded again; a download whose checksum differs
  // is refused, and leaves nothing in the cache.
  writeFileSync(first.cached, 'broken')
  assert.equal(widalCommands({ folder: '/opt/widal-code', patch, cached: 'x64' }).cached, first.cached)
  assert.deepEqual(readFileSync(first.cached), readFileSync(node.file))
  const other = join(mkdtempSync(join(dir, 'cache-')), 'widal-code-node')
  const wrong = widalCommands({ folder: '/opt/widal-code', patch: { ...patch, WIDAL_NODE_CACHE: other, WIDAL_NODE_SUMS: { x64: '0'.repeat(64), arm64: '0'.repeat(64) } }, cached: 'x64' })
  assert.match(wrong.cachedError, /could not be downloaded from file:\/\/.*node-v24\.22\.3-linux-x64\.tar\.gz with the checksum 0{64}: the file had the checksum [0-9a-f]{64}\./)
  assert.deepEqual(readdirSync(other), [], 'no file, not even a part of one')
  const gone = widalCommands({ folder: '/opt/widal-code', patch: { ...patch, WIDAL_NODE_CACHE: other, NODE_DIST: 'file:///no/such/folder' }, cached: 'x64' })
  assert.match(gone.cachedError, /could not be downloaded/)
  assert.match(widalCommands({ folder: '/opt/widal-code', patch, cached: 'riscv64' }).cachedError, /no build for riscv64/)
})

test("Widal.Code's Node in the container: the uploaded build unpacked into its own folder, the first line of the command names it, the PATH as it was, whatever Node the image has", { skip: !python }, () => {
  const folder = mkdtempSync(join(dir, 'widal-code-'))
  mkdirSync(join(folder, 'cli'))
  const command = '#!/usr/bin/env node\n// Widal.Code\nconsole.log("widal")\n'
  const logs = mkdtempSync(join(dir, 'logs-'))
  const here = (text) => text.replaceAll('/logs/agent', logs)
  for (const image of [{ node: 'echo v18.20.0' }, { node: 'echo v24.11.1' }, {}]) {
    writeFileSync(join(folder, 'cli', 'aretuza.mjs'), command, { mode: 0o755 })
    const node = join(mkdtempSync(join(dir, 'node-')), 'widal-code-node')
    const upload = join(mkdtempSync(join(dir, 'upload-')), 'widal-code-node.tar.gz')
    writeFileSync(upload, readFileSync(madeUpNode().file))
    const bin = programs(image)
    const c = widalCommands({ folder, patch: { WIDAL_NODE: node, WIDAL_NODE_UPLOAD: upload } })
    const r = spawnSync('sh', ['-c', here(c.install)], { encoding: 'utf8', env: { PATH: `${bin}:${SYSTEM_PATH}` } })
    assert.equal(r.status, 0, r.stderr)
    assert.equal(readFileSync(join(folder, 'cli', 'aretuza.mjs'), 'utf8'), command.replace('#!/usr/bin/env node', `#!${node}/bin/node`))
    assert.equal(spawnSync('sh', ['-c', `test -x ${join(folder, 'cli', 'aretuza.mjs')}`]).status, 0, 'the command can still be run')
    assert.equal(spawnSync(join(node, 'bin', 'node'), ['--version'], { encoding: 'utf8' }).stdout, 'v24.22.3\n')
    assert.ok(!existsSync(upload), 'the uploaded file is removed')
    const has = image.node ? `${bin}/node` : 'no Node'
    assert.equal(readFileSync(join(logs, 'widal-setup.txt'), 'utf8').split('\n').at(-2), `NODE ${node}/bin/node v24.22.3, the pinned build for Widal.Code; the PATH has ${has}`)
    assert.match(c.connect, new RegExp(`${node}/bin/node ${folder}/cli/aretuza\\.mjs connect`))
  }
})

test('widal connect from this checkout keeps the hooks of the web-off and of the notes, and the note at the start of a session names its entries and caps', { skip: !python }, () => {
  const home = mkdtempSync(join(dir, 'home-'))
  const logs = mkdtempSync(join(dir, 'logs-'))
  const here = (text) => text.replaceAll('/logs/agent', logs)
  // The pinned Node of the container is this test's Node.
  const node = mkdtempSync(join(dir, 'node-'))
  mkdirSync(join(node, 'bin'))
  spawnSync('ln', ['-s', process.execPath, join(node, 'bin', 'node')])
  const c = widalCommands({ folder: ROOT.replace(/\/$/, ''), patch: { WIDAL_NODE: node } })
  const env = { PATH: SYSTEM_PATH, HOME: home }
  const sh = (command) => spawnSync('sh', ['-c', here(command)], { encoding: 'utf8', env })

  // Before `widal connect` the note names no entry of Widal.Code and no status line, and Widal.Code's own caps.
  assert.equal(sh(c.writeHooks).status, 0)
  assert.deepEqual(JSON.parse(sh(c.atStart).stdout), {})
  const connected = sh(c.connect)
  assert.equal(connected.status, 0, connected.stderr)
  assert.match(readFileSync(join(logs, 'widal-setup.txt'), 'utf8'), /== widal connect\n[^]*Antigravity CLI: added the gate before a push, the cap on shell output and the cap on file reads to its hooks\./)

  const hooks = JSON.parse(readFileSync(join(home, '.gemini', 'config', 'hooks.json'), 'utf8'))
  assert.deepEqual(Object.keys(hooks), ['web-off', 'bench-widal-check', 'bench-agy-env', 'widal-push-gate', 'widal-output-cap', 'widal-read-cap'], 'the note of the variable is kept too')
  assert.equal(hooks['web-off'].PreToolUse[0].matcher, 'search_web|read_url_content|.*browser.*', 'the web-off is kept as it was')
  assert.equal(hooks['widal-read-cap'].PreToolUse[0].matcher, 'read_file|view_file')
  const settings = JSON.parse(readFileSync(join(home, '.gemini', 'antigravity-cli', 'settings.json'), 'utf8'))
  assert.equal(settings.statusLine.command, `${home}/.aretuza/bin/aretuza antigravity-statusline`)

  // The start of a session: one line per start, with every entry of Widal.Code, the status line and the caps.
  assert.deepEqual(JSON.parse(sh(c.atStart).stdout), {})
  const lines = () => readFileSync(join(logs, 'widal-check.txt'), 'utf8').trim().split('\n')
  assert.equal(lines()[0], 'WIDAL_AT_START hooks=none statusline=no outputcap=10000 readcap=200')
  assert.equal(lines()[1], 'WIDAL_AT_START hooks=widal-output-cap,widal-push-gate,widal-read-cap statusline=yes outputcap=10000 readcap=200')

  // The caps of the pilot, set as a person sets them: the next start states them, and so does the check of the setup.
  const set = sh(c.setCaps)
  assert.equal(set.status, 0, set.stderr)
  assert.match(readFileSync(join(logs, 'widal-setup.txt'), 'utf8'), /== widal output-cap on --chars 4000\nThe cap on shell output in Antigravity CLI: on, at 4,000 characters\.[^]*== widal read-cap off\nThe cap on file reads in Antigravity CLI: off\./)
  assert.equal(sh(c.capsNow).stdout, 'outputcap=4000 readcap=off')
  sh(c.atStart)
  assert.equal(lines()[2], 'WIDAL_AT_START hooks=widal-output-cap,widal-push-gate,widal-read-cap statusline=yes outputcap=4000 readcap=off')
  assert.equal(c.noCaps, null, 'a setup that names no cap runs no command for them')
  // Caps that cannot be read (no Node there) are written as unknown, and the line is still written.
  const lost = widalCommands({ folder: ROOT.replace(/\/$/, ''), patch: { WIDAL_NODE: join(dir, 'no-node-here') } })
  assert.deepEqual(JSON.parse(sh(lost.atStart).stdout), {})
  assert.equal(lines()[3], 'WIDAL_AT_START hooks=widal-output-cap,widal-push-gate,widal-read-cap statusline=yes outputcap=unknown readcap=unknown')
})

test('which commands run the CLI, and so get the variables of the setup', { skip: !python }, () => {
  const commands = ['$HOME/.local/bin/agy models </dev/null', '$HOME/.local/bin/agy --dangerously-skip-permissions --prompt=x', 'agy --version', '. /var/tmp/.keys-of-session || exit 1; $HOME/.local/bin/agy models', 'curl -fsSL https://github.com/google-antigravity/antigravity-cli/releases/download/1.5.20/agy_cli_linux_x64.tar.gz | tar -xz -C $HOME/.local/bin', 'mkdir -p ~/.gemini/antigravity-cli', 'chmod 755 /tmp/agy-custom', 'cat ~/.gemini/config/hooks.json']
  assert.deepEqual(widalCommands({ folder: '/opt/widal-code', commands }).agyCommand, [true, true, true, true, false, false, false, false])
})

test('a setup with a variable for the CLI: it reaches the commands of the CLI and no other, a note says what was set, and a hook notes what the CLI\'s hooks see', { skip: !python }, () => {
  const r = run({ agent: { ...NEON, setup: 'neon-compact' }, user: 'agent' })
  assert.equal(r.error, null)
  assert.deepEqual(holding(r.lines, KEY), [], 'no command line holds the key')
  assert.equal(r.uploads[0].text, `export GEMINI_API_KEY=${KEY}\n`, 'the variable is no key, and stays out of the file of keys')
  const withIt = r.lines.filter((l) => variablesOf(l).includes('AGY_CLI_AUTO_COMPACT_OVERRIDE'))
  assert.deepEqual(withIt.map((l) => commandOf(l).slice(r.readKeys.length).split(' ').slice(0, 2).join(' ')), ['$HOME/.local/bin/agy models', '$HOME/.local/bin/agy --dangerously-skip-permissions'])
  for (const line of withIt) assert.ok(line.includes('AGY_CLI_AUTO_COMPACT_OVERRIDE=40000'))
  // The note before the session, and the hook at each start of a session or subagent.
  const commands = r.lines.map(commandOf)
  const note = commands.findIndex((c) => c.startsWith("printf %s 'SET ") && c.endsWith(' > /logs/agent/agy-env.txt'))
  assert.ok(note > commands.findIndex((c) => c.includes(HOOKS_FILE)) && note < commands.findIndex((c) => c.includes('agy models')))
  assert.ok(!r.lines[note].includes('root'))
  const logs = mkdtempSync(join(dir, 'logs-'))
  const here = (text) => text.replaceAll('/logs/agent', logs)
  assert.equal(spawnSync('sh', ['-c', here(commands[note])]).status, 0)
  const hooks = hooksOf(r.lines)
  assert.deepEqual(Object.keys(hooks), ['web-off', 'bench-agy-env'])
  const start = hooks['bench-agy-env'].SessionStart[0].command
  assert.deepEqual(JSON.parse(spawnSync('sh', ['-c', here(start)], { encoding: 'utf8', env: { PATH: SYSTEM_PATH, AGY_CLI_AUTO_COMPACT_OVERRIDE: '40000' } }).stdout), {})
  assert.deepEqual(JSON.parse(spawnSync('sh', ['-c', here(start)], { encoding: 'utf8', env: { PATH: SYSTEM_PATH } }).stdout), {})
  assert.equal(readFileSync(join(logs, 'agy-env.txt'), 'utf8'), 'SET AGY_CLI_AUTO_COMPACT_OVERRIDE=40000\nAT_START AGY_CLI_AUTO_COMPACT_OVERRIDE=40000\nAT_START AGY_CLI_AUTO_COMPACT_OVERRIDE=unset\n')

  // The baseline gives no command the variable, and writes no note.
  const plain = run({ user: 'agent' })
  assert.deepEqual(plain.lines.filter((l) => l.join(' ').includes('AGY_CLI_AUTO_COMPACT_OVERRIDE') || l.join(' ').includes('agy-env')), [])

  // Only that variable, with a value the CLI takes.
  const [key, word, ...values] = run({ refusals: [{ ...NEON, setup: 'with-env-key' }, { ...NEON, setup: 'with-compact-word' }, ...[0, 1, 2, 3].map((i) => ({ ...NEON, setup: `with-compact-${i}` }))] })
  assert.equal(key, 'The setup \'with-env-key\' is run by the Antigravity CLI, whose "env" takes only AGY_CLI_AUTO_COMPACT_OVERRIDE, and it has GEMINI_API_KEY.')
  assert.equal(word, "The setup 'with-compact-word' sets AGY_CLI_AUTO_COMPACT_OVERRIDE to 'soon', which is not a number of tokens (40000, 40K, 0.5M) or a share of the window (50%).")
  assert.deepEqual(values, [null, null, null, null])
})

test("a setup with Widal.Code that sets the caps: their commands after widal connect, a check of them, and the session only when they are as the setup says", { skip: !python }, () => {
  const { capsNow } = widalCommands({ folder: '/opt/widal-code' })
  const hooks = { ...CONNECTED_HOOKS, 'bench-agy-env': { SessionStart: [] } }
  const r = run({ agent: { ...NEON, setup: 'neon-widal-out4k-compact' }, user: 'agent', outputs: { ...connected(hooks), [capsNow]: 'outputcap=4000 readcap=off' }, patch: cacheWith() })
  assert.equal(r.error, null)
  const commands = r.lines.map(commandOf)
  const at = (text) => commands.findIndex((c) => c.includes(text))
  const set = at('output-cap on --chars 4000')
  const order = [at('/opt/widal-code/cli/aretuza.mjs connect'), commands.indexOf('cat ~/.gemini/config/hooks.json'), commands.indexOf('cat ~/.gemini/antigravity-cli/settings.json'), set, commands.indexOf(capsNow), at('agy models'), at('agy --dangerously-skip-permissions')]
  assert.ok(order.every((n) => n >= 0), JSON.stringify(order))
  assert.deepEqual(order, [...order].sort((a, b) => a - b), 'each step after the one before')
  assert.ok(!r.lines[set].includes('root') && !r.lines[commands.indexOf(capsNow)].includes('root'), 'as the user of the session, whose settings the hooks read')
  assert.match(commands[set], /^set -eu; echo "== widal output-cap on --chars 4000" >> \/logs\/agent\/widal-setup\.txt; \/opt\/widal-code-node\/bin\/node \/opt\/widal-code\/cli\/aretuza\.mjs output-cap on --chars 4000 >> .*\/opt\/widal-code-node\/bin\/node \/opt\/widal-code\/cli\/aretuza\.mjs read-cap off >> /)
  assert.deepEqual(Object.keys(hooksOf(r.lines)), ['web-off', 'bench-widal-check', 'bench-agy-env'])
  for (const line of r.lines.filter((l) => /\bagy (models|--dangerously)/.test(commandOf(l)))) assert.ok(variablesOf(line).includes('AGY_CLI_AUTO_COMPACT_OVERRIDE'))

  // Caps that are not as the setup says, a note of the variables that `widal connect` took out, and caps that could not be read.
  const cases = [
    [{ ...connected(hooks), [capsNow]: 'outputcap=10000 readcap=200' }, /after `widal output-cap` and `widal read-cap` outputcap is 10000, not 4000; readcap is 200, not off \('outputcap=10000 readcap=200'\)/],
    [{ ...connected(hooks), [capsNow]: '' }, /outputcap is not stated, not 4000; readcap is not stated, not off/],
    [{ ...connected(CONNECTED_HOOKS), [capsNow]: 'outputcap=4000 readcap=off' }, /the CLI's hooks file has no entry bench-agy-env/],
  ]
  for (const [outputs, why] of cases) {
    const failed = run({ agent: { ...NEON, setup: 'neon-widal-out4k-compact' }, user: 'agent', outputs, installMayFail: true, patch: cacheWith() })
    assert.match(failed.installError ?? '', why)
    assert.equal(holding(failed.lines, 'agy --dangerously-skip-permissions').length, 0, 'no session started')
  }
  // The change 15 setup runs no command for the caps.
  const today = run({ agent: NEON_WIDAL, user: 'agent', outputs: connected(), patch: cacheWith() })
  assert.equal(holding(today.lines, 'output-cap').length + holding(today.lines, capsNow).length, 0)
})

test("a setup with Widal.Code on Harbor's own agent (set HARBOR_PYTHON to run it)", { skip: !harborPython }, () => {
  const patch = cacheWith()
  const r = run({ agent: NEON_WIDAL, user: 'agent', outputs: connected(), patch }, { real: true })
  assert.equal(r.error, null)
  assert.deepEqual(holding(r.lines, KEY), [], 'no command line holds the key')
  const commands = r.lines.map(commandOf)
  const at = (text) => commands.findIndex((c) => c.includes(text))
  const order = [at(HOOKS_FILE), at('mkdir -p /opt/widal-code'), at(NODE_ARCH_END), at('tar -xzf /tmp/widal-code-node.tar.gz'), at('/opt/widal-code/cli/aretuza.mjs connect'), at('agy --dangerously-skip-permissions')]
  assert.ok(order.every((n) => n >= 0), JSON.stringify(order))
  assert.deepEqual(order, [...order].sort((a, b) => a - b))
  // Harbor's own agent writes its settings just before the session, with the status line that `widal connect` wrote.
  const settings = settingsOf(r.lines)
  assert.ok(settings.length >= 1)
  assert.deepEqual(settings.at(-1).statusLine, STATUS_LINE)
  assert.ok(commands.some((c) => c.includes('/logs/agent/widal-records')))
})

test("a variable for the CLI and the caps of Widal.Code on Harbor's own agent (set HARBOR_PYTHON to run it)", { skip: !harborPython }, () => {
  const { capsNow } = widalCommands({ folder: '/opt/widal-code' })
  const hooks = { ...CONNECTED_HOOKS, 'bench-agy-env': { SessionStart: [] } }
  const r = run({ agent: { ...NEON, setup: 'neon-widal-out4k-compact' }, user: 'agent', outputs: { ...connected(hooks), [capsNow]: 'outputcap=4000 readcap=off' }, patch: cacheWith() }, { real: true })
  assert.equal(r.error, null)
  assert.deepEqual(holding(r.lines, KEY), [], 'no command line holds the key')
  const session = r.lines.find((l) => commandOf(l).includes('agy --dangerously-skip-permissions'))
  assert.ok(session.includes('AGY_CLI_AUTO_COMPACT_OVERRIDE=40000'), 'the session gets the variable')
  assert.ok(r.lines.map(commandOf).some((c) => c.includes('output-cap on --chars 4000')))
})
