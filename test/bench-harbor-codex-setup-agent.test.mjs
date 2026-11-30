// The agent of a setup that Codex runs (bench/harbor/codex_setup_agent.py): the API key reaches the
// container in a file and is in no command line, as with the agent for Claude Code and with the same
// code; the setup's "beforeSession" runs after Harbor wrote Codex's settings and before the session, and
// two notes record what the session started with; the effort level "ultra" reaches Codex's settings.
// Harbor is not installed here: the test runs the agent with Python on a small stand-in for Harbor's
// Codex agent, which passes a command and its variables on as Harbor does and writes Codex's settings at
// the same point of a session, and on a made-up container that notes each command line. No container
// and no session is started.
//
// With HARBOR_PYTHON=<the python of an environment that has Harbor>, the cases of "beforeSession" and of
// the effort level also run on Harbor's own Codex agent, so that a change in Harbor that this agent does
// not follow is seen:
//   HARBOR_PYTHON=/opt/bench/harbor-venv/bin/python node --test test/bench-harbor-codex-setup-agent.test.mjs
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const python = spawnSync('python3', ['--version']).status === 0
const harborPython = process.env.HARBOR_PYTHON || null
const dir = mkdtempSync(join(tmpdir(), 'widal-code-bench-codex-agent-test-'))

// A made-up key with a space and a dollar sign, which the file of keys must keep as they are.
const KEY = 'sk-made-up-key with a space and $HOME'

/**
 * The stand-in for Harbor's Codex agent. As Harbor's agent does, it reads the key from the environment
 * of the Harbor process, gives it to three commands of a session among their variables, and empties the
 * variable of the key that is not in use. One of the commands writes the key into Codex's sign-in file.
 */
const HARBOR = `
import json
import os
import tempfile
from pathlib import Path

SIGN_IN = '''cat > /tmp/codex-secrets/auth.json <<EOF
{"OPENAI_API_KEY": "\${OPENAI_API_KEY}"}
EOF
ln -sf /tmp/codex-secrets/auth.json "$CODEX_HOME/auth.json"'''


class CodexOptions:
    pass


class Codex:
    def __init__(self, logs_dir, *args, **kwargs):
        self.logs_dir = logs_dir
        self._resolved_env_vars = {}
        self.reasoning_effort = kwargs.get("reasoning_effort")

    def _build_effective_config(self, openai_base_url=None):
        return {"web_search": "disabled"}

    async def _upload_effective_config(self, environment, config, remote_path):
        with tempfile.TemporaryDirectory() as folder:
            local = Path(folder) / "config.toml"
            local.write_text("".join(f"{key} = {json.dumps(value)}\\n" for key, value in config.items()))
            await environment.upload_file(local, remote_path)

    async def install(self, environment):
        await self.exec_as_agent(environment, command="npm install -g @openai/codex", env={"NVM_NODEJS_ORG_MIRROR": "https://nodejs.org/dist"})

    async def _exec(self, environment, command, user=None, env=None, cwd=None, timeout_sec=None):
        return await environment.exec(command=command, env=env, user=user, cwd=cwd, timeout_sec=timeout_sec)

    async def exec_as_root(self, environment, command, env=None, cwd=None, timeout_sec=None):
        return await self._exec(environment, command, user="root", env=env, cwd=cwd, timeout_sec=timeout_sec)

    async def exec_as_agent(self, environment, command, env=None, cwd=None, timeout_sec=None):
        return await self._exec(environment, command, env=env, cwd=cwd, timeout_sec=timeout_sec)

    async def run(self, instruction, environment, context):
        home = {"CODEX_HOME": "/installed-agent/codex-home"}
        await self.exec_as_agent(environment, command='mkdir -p "$CODEX_HOME" /tmp/codex-secrets', env=home)
        await self._upload_effective_config(environment, self._build_effective_config(), "/installed-agent/codex-home/config.toml")
        env = {**home, "OPENAI_API_KEY": os.environ["OPENAI_API_KEY"], "CODEX_API_KEY": ""}
        await self.exec_as_agent(environment, command=SIGN_IN, env=env)
        effort = f"-c model_reasoning_effort={self.reasoning_effort} " if self.reasoning_effort else ""
        try:
            await self.exec_as_agent(environment, command=f"CODEX_API_KEY= codex exec {effort}-- " + instruction, env=env)
        finally:
            await self.exec_as_agent(environment, command='cp -R "$CODEX_HOME/sessions" /logs/agent/sessions', env=env)
            await self.exec_as_root(environment, command="rm -rf /tmp/codex-secrets /installed-agent/codex-home")
`

/** The agent for Claude Code is loaded too, because both agents share the code of the file of keys. */
const CLAUDE_CODE = `
class ClaudeCodeOptions:
    pass


class ClaudeCode:
    pass
`

/** The run of one case: a made-up container, the agent's install and session, and what was noted, as JSON. */
const DRIVER = `
import asyncio
import contextlib
import io
import json
import sys
from pathlib import Path

import tempfile
from types import SimpleNamespace

from harbor.agents.installed.codex import Codex
from bench.harbor.codex_setup_agent import CODEX_CONFIG, CodexSetupAgent, before_session_command, codex_options_of, codex_setup
from bench.harbor.setup_agent import KEYS_FILE, READ_KEYS, KeysInFile, SetupAgent

# Harbor's own agent starts each command with this, so that a failed part of a pipe fails the command.
PIPEFAIL = "(set -o pipefail) 2>/dev/null && set -o pipefail; "


class Container:
    """Notes each command line as Harbor's Docker environment starts it: variables as -e NAME=value."""

    def __init__(self, default_user, fail):
        self.default_user = default_user
        self.fail = fail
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
        # What Harbor's own agent reads back: the user's ids, and the version of Codex after its install.
        out = "\\nCODEX_RUNTIME_ID 1000 1000\\n" if "CODEX_RUNTIME_ID" in command else "codex-cli 0.171.0\\n" if "codex --version" in command else ""
        return SimpleNamespace(return_code=0, stdout=out, stderr="")

    async def upload_file(self, source, target):
        self.lines.append(["docker", "compose", "cp", str(source), f"main:{target}"])
        self.uploads.append({"to": str(target), "text": Path(source).read_text(), "mode": oct(Path(source).stat().st_mode & 0o777)})

    async def upload_dir(self, source, target):
        self.lines.append(["docker", "compose", "cp", str(source), f"main:{target}"])


def refusal(make):
    """The error of a setup that an agent refuses, or None."""
    try:
        make()
    except ValueError as error:
        return str(error)
    return None


async def main(case):
    if case.get("functions"):
        setups = case["setups"]
        print(json.dumps({
            "options": {name: codex_options_of(codex_setup(setups, name)) for name in ("codex", "widal", "ultra")},
            "command": before_session_command("echo hi; exit 3"),
            "refused": [
                refusal(lambda: codex_setup(setups, "turbo")),
                refusal(lambda: codex_setup(setups, "claude-only")),
                refusal(lambda: SetupAgent(Path(tempfile.mkdtemp()), setups=setups, setup="widal")),
                refusal(lambda: SetupAgent(Path(tempfile.mkdtemp()), setups=setups, setup="ultra")),
            ],
        }))
        return
    container = Container(case.get("user"), case.get("fail", []))
    # On Harbor's own agent the model and the version of Codex are named, as a stage names them.
    named = {"model_name": "openai/gpt-6.2-sol", "version": "0.171.0"} if case.get("real") else {}
    if case.get("harbor_alone"):
        agent = Codex(Path(tempfile.mkdtemp()), **named)
    else:
        agent = CodexSetupAgent(Path(tempfile.mkdtemp()), setups=case["setups"], setup=case.get("setup", "codex"), **named)
    context = SimpleNamespace(cost_usd=None, n_input_tokens=None, n_output_tokens=None, n_cache_tokens=None, metadata=None)
    error = None
    printed = io.StringIO()
    with contextlib.redirect_stdout(printed):
        await agent.install(container)
        try:
            await agent.run("task", container, context)
        except RuntimeError as exc:
            error = str(exc)
    print(json.dumps({
        "codexConfig": CODEX_CONFIG,
        "lines": container.lines,
        "uploads": container.uploads,
        "error": error,
        "printed": printed.getvalue(),
        "keysFile": KEYS_FILE,
        "readKeys": READ_KEYS,
        "shared": [
            issubclass(CodexSetupAgent, KeysInFile) and issubclass(SetupAgent, KeysInFile),
            CodexSetupAgent.exec_as_agent is SetupAgent.exec_as_agent,
            CodexSetupAgent.exec_as_root is SetupAgent.exec_as_root,
            CodexSetupAgent.remove_keys is SetupAgent.remove_keys,
        ],
    }))


asyncio.run(main(json.loads(sys.argv[1])))
`

const standIn = join(dir, 'stand-in')
mkdirSync(join(standIn, 'harbor', 'agents', 'installed'), { recursive: true })
writeFileSync(join(standIn, 'harbor', 'agents', 'installed', 'codex.py'), HARBOR)
writeFileSync(join(standIn, 'harbor', 'agents', 'installed', 'claude_code.py'), CLAUDE_CODE)
writeFileSync(join(standIn, 'pydantic.py'), 'def Field(default=None, **kwargs):\n    return default\n')
writeFileSync(join(dir, 'driver.py'), DRIVER)
const setups = join(dir, 'setups.json')
const BLOCK = 'echo 0.0.0.0 example.org >> /etc/hosts'
const CONNECT = 'node /opt/widal-code/cli/widal.mjs connect'
const CHECK = 'node /opt/widal-code/check.mjs'
writeFileSync(
  setups,
  JSON.stringify({
    setups: [
      { id: 'codex', effort: 'low', rootInstall: [BLOCK], agentInstall: ['echo ready'] },
      // The Widal.Code setup of a stage: the same, with Widal.Code uploaded and connected before the session.
      { id: 'widal', effort: 'low', rootInstall: [BLOCK], agentInstall: ['echo ready'], uploads: [{ from: dir, to: '/opt/widal-code' }], beforeSession: [CONNECT, CHECK] },
      { id: 'ultra', effort: 'ultra', rootInstall: [BLOCK] },
      { id: 'turbo', effort: 'turbo' },
      { id: 'claude-only', settings: {}, budget: 4 },
    ],
  }),
)

/** Runs one case, on the stand-in or on Harbor's own agent, and gives what the made-up container noted. */
function run(more = {}, { real = false } = {}) {
  const r = spawnSync(real ? harborPython : 'python3', [join(dir, 'driver.py'), JSON.stringify({ setups, ...more, ...(real ? { real: true } : {}) })], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: process.env.HOME, PYTHONPATH: real ? ROOT : `${standIn}:${ROOT}`, PYTHONDONTWRITEBYTECODE: '1', OPENAI_API_KEY: KEY },
  })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout)
}

/** The command lines that hold the text, each as one line. */
const holding = (lines, text) => lines.map((l) => l.join(' ')).filter((l) => l.includes(text))
/** The shell command of a command line, and the variables it got with -e. */
const commandOf = (line) => line.at(-1)
const variablesOf = (line) => line.flatMap((part, i) => (line[i - 1] === '-e' ? [part.split('=')[0]] : []))

const KEYS_FILE = '/var/tmp/.keys-of-session'
const CONFIG = '/installed-agent/codex-home/config.toml'
const BEFORE_NOTE = '/logs/agent/before-session.txt'
const CONFIG_NOTE = '/logs/agent/codex-config-at-start.toml'
const COPY_CONFIG = `cp ${CONFIG} ${CONFIG_NOTE}`
const LOAD_NVM = 'if [ -s ~/.nvm/nvm.sh ]; then . ~/.nvm/nvm.sh; fi; '
const REMOVE_KEYS = `rm -f ${KEYS_FILE}`
const RESTORE_HOSTS = 'if [ -f /var/tmp/.hosts-before-setup ]; then cat /var/tmp/.hosts-before-setup > /etc/hosts && rm -f /var/tmp/.hosts-before-setup; fi'

test('the stand-in passes the key on the command line, as Harbor does without this agent', { skip: !python }, () => {
  const r = run({ harbor_alone: true })
  assert.equal(holding(r.lines, KEY).length, 3, 'three commands of a session show the key')
  assert.deepEqual(r.uploads.map((u) => u.to), [CONFIG], "only Codex's settings file is uploaded")
})

test('the key of a Codex session is in no command line: it reaches the container in a file that each command reads', { skip: !python }, () => {
  const r = run({ user: 'agent' })
  assert.deepEqual(holding(r.lines, KEY), [], 'no command line holds the key')
  assert.equal(r.error, null)

  // The file: uploaded once for the three commands, with the key only, readable by its owner only.
  const keys = r.uploads.filter((u) => u.to === KEYS_FILE)
  assert.equal(keys.length, 1)
  assert.equal(r.keysFile, KEYS_FILE)
  assert.equal(keys[0].mode, '0o600')
  assert.match(keys[0].text, /^export OPENAI_API_KEY=.*\n$/)
  assert.equal(keys[0].text.trim().split('\n').length, 1, 'the emptied key variable and the folder of Codex stay out of the file')
  assert.ok(!r.uploads.some((u) => u.to !== KEYS_FILE && u.text.includes(KEY)), "Codex's settings file has no key")

  // The three commands with the key read the file first, and still get their other variables with -e.
  const session = r.lines.filter((l) => commandOf(l).startsWith(r.readKeys))
  assert.deepEqual(session.map((l) => commandOf(l).slice(r.readKeys.length).split('\n')[0]), ['cat > /tmp/codex-secrets/auth.json <<EOF', 'CODEX_API_KEY= codex exec -c model_reasoning_effort=low -- task', 'cp -R "$CODEX_HOME/sessions" /logs/agent/sessions'])
  assert.equal(r.readKeys, `. ${KEYS_FILE} || exit 1; `, 'a command that cannot read the keys stops')
  for (const line of session) assert.deepEqual(variablesOf(line), ['CODEX_HOME', 'CODEX_API_KEY'])
  assert.deepEqual(holding(session, 'CODEX_API_KEY=').map((l) => /-e CODEX_API_KEY=(\S*)/.exec(l)[1]), ['', '', ''], 'the variable that Harbor empties stays empty')

  // The file belongs to the user of the agent's commands. It is uploaded just before the first command
  // that has the key, and removed last, after /etc/hosts is put back.
  const commands = r.lines.map(commandOf)
  const upload = commands.findIndex((c) => c === `main:${KEYS_FILE}`)
  assert.equal(commands[upload - 1], COPY_CONFIG, 'a command without a key is passed on as it is')
  assert.equal(commands[upload + 1], `chown agent ${KEYS_FILE} && chmod 600 ${KEYS_FILE}`)
  assert.ok(r.lines[upload + 1].includes('root'))
  assert.ok(commands[upload + 2].startsWith(r.readKeys))
  assert.deepEqual(commands.slice(-2), [RESTORE_HOSTS, REMOVE_KEYS])
  assert.ok(r.lines.at(-1).includes('root'))
  // The steps of the install and of the setup have no key and are passed on as they are.
  for (const command of ['npm install -g @openai/codex', 'echo 0.0.0.0 example.org >> /etc/hosts', 'echo ready']) assert.ok(commands.includes(command), command)
})

test('both agents keep the keys in the file with the same code', { skip: !python }, () => {
  assert.deepEqual(run({ user: 'agent' }).shared, [true, true, true, true])
})

test('the shell reads the key from the file as it is, and the sign-in file of Codex gets it', { skip: !python }, () => {
  const r = run({ user: 'agent' })
  const signIn = commandOf(r.lines.find((l) => commandOf(l).startsWith(`${r.readKeys}cat > /tmp/codex-secrets/auth.json`)))
  // The command as the container would run it, with the two files in a folder of this test.
  const folder = mkdtempSync(join(dir, 'shell-'))
  const keys = join(folder, 'keys')
  const auth = join(folder, 'auth.json')
  const home = join(folder, 'codex-home')
  mkdirSync(home)
  const here = (command) => command.replaceAll(KEYS_FILE, keys).replaceAll('/tmp/codex-secrets/auth.json', auth)
  const shell = (command) => spawnSync('sh', ['-c', here(command)], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: '/somewhere', CODEX_HOME: home, CODEX_API_KEY: '' } })

  // Without the file of keys the command stops before it writes anything.
  assert.notEqual(shell(signIn).status, 0)
  assert.ok(!existsSync(auth))

  writeFileSync(keys, r.uploads.find((u) => u.to === KEYS_FILE).text)
  const done = shell(signIn)
  assert.equal(done.status, 0, done.stderr)
  assert.equal(readFileSync(auth, 'utf8'), `{"OPENAI_API_KEY": "${KEY}"}\n`)
  assert.equal(readFileSync(join(home, 'auth.json'), 'utf8'), readFileSync(auth, 'utf8'), 'the folder of Codex links the file')
})

test('without a user named by Harbor the file is readable in the container, and a failed session still removes it', { skip: !python }, () => {
  const r = run({ fail: ['codex exec'] })
  assert.equal(r.error, 'this command failed: codex exec')
  assert.deepEqual(holding(r.lines, KEY), [])
  const commands = r.lines.map(commandOf)
  assert.ok(commands.includes(`chmod 644 ${KEYS_FILE}`))
  assert.ok(!commands.some((c) => c.startsWith('chown')))
  assert.deepEqual(commands.slice(-2), [RESTORE_HOSTS, REMOVE_KEYS])
})

test('a file of keys that cannot be removed never becomes the error of the trial', { skip: !python }, () => {
  // The session ends well and the removal fails: the trial has no error.
  const fine = run({ user: 'agent', fail: [REMOVE_KEYS] })
  assert.equal(fine.error, null)
  assert.match(fine.printed, /Could not remove the file of keys: this command failed/)
  assert.equal(commandOf(fine.lines.at(-1)), REMOVE_KEYS, 'the removal was tried')

  // The session fails, and so do both steps after it: the error of the trial is the session's.
  const failed = run({ user: 'agent', fail: ['codex exec', 'cat /var/tmp/.hosts-before-setup', REMOVE_KEYS] })
  assert.equal(failed.error, 'this command failed: codex exec')
  assert.match(failed.printed, /Could not put back \/etc\/hosts/)
  assert.match(failed.printed, /Could not remove the file of keys/)
  assert.deepEqual(failed.lines.map(commandOf).slice(-2), [RESTORE_HOSTS, REMOVE_KEYS], 'the removal is tried also when /etc/hosts could not be put back')
  assert.deepEqual(holding(failed.lines, KEY), [])
})

/**
 * Checks a session of the Widal.Code setup, on the stand-in or on Harbor's own agent: after Harbor wrote
 * Codex's settings file, the notes start, each command of "beforeSession" runs as the agent's user with
 * Codex's folder and no key, its output goes to the note, and Codex's settings are copied to the other
 * note. Only then is Codex signed in and the session started.
 */
function checkWidal(r) {
  assert.equal(r.error, null)
  assert.equal(r.codexConfig, CONFIG)
  assert.deepEqual(holding(r.lines, KEY), [], 'no command line holds the key')
  const commands = r.lines.map(commandOf)
  const at = (text) => commands.findIndex((c) => c === text)
  const settings = at(`main:${CONFIG}`)
  const notes = at(`: > ${BEFORE_NOTE}`)
  const connect = commands.findIndex((c) => c.startsWith(LOAD_NVM) && c.includes(`( ${CONNECT} ) >> ${BEFORE_NOTE} 2>&1`))
  const check = commands.findIndex((c) => c.startsWith(LOAD_NVM) && c.includes(`( ${CHECK} ) >> ${BEFORE_NOTE} 2>&1`))
  const copy = at(COPY_CONFIG)
  const signIn = commands.findIndex((c) => c.includes('/tmp/codex-secrets/auth.json <<EOF'))
  const session = commands.findIndex((c) => c.includes('codex exec'))
  assert.ok(settings >= 0 && settings < notes && notes < connect && connect < check && check < copy && copy < signIn && signIn < session, JSON.stringify({ settings, notes, connect, check, copy, signIn, session }))
  for (const i of [notes, connect, check, copy]) {
    assert.deepEqual(variablesOf(r.lines[i]), ['CODEX_HOME'], 'Codex\'s folder and nothing else')
    assert.ok(r.lines[i].includes(`CODEX_HOME=${'/installed-agent/codex-home'}`))
    assert.ok(!r.lines[i].includes('root'), "the agent's user runs it")
    assert.ok(!commands[i].startsWith(r.readKeys), 'it does not read the file of keys')
  }
  // The upload of Widal.Code happens at the install, with the setup's other steps.
  assert.ok(commands.indexOf('main:/opt/widal-code') < settings)
}

test('the Widal.Code setup runs "beforeSession" after Codex\'s settings are written and before the session, and notes what the session starts with', { skip: !python }, () => {
  checkWidal(run({ user: 'agent', setup: 'widal' }))
})

test('the baseline gets the two notes too, and no command of "beforeSession"', { skip: !python }, () => {
  const r = run({ user: 'agent' })
  const commands = r.lines.map(commandOf)
  assert.equal(commands.filter((c) => c.includes(BEFORE_NOTE)).length, 1, 'the note is started, and nothing writes to it')
  assert.ok(commands.indexOf(`: > ${BEFORE_NOTE}`) < commands.indexOf(COPY_CONFIG))
  assert.ok(commands.indexOf(COPY_CONFIG) < commands.findIndex((c) => c.includes('codex exec')))
  assert.ok(!commands.includes('main:/opt/widal-code'))
})

test('a command of "beforeSession" that fails ends the trial before Codex is signed in, so it spends nothing', { skip: !python }, () => {
  const r = run({ user: 'agent', setup: 'widal', fail: [CHECK] })
  assert.equal(r.error, `this command failed: ${CHECK}`)
  const commands = r.lines.map(commandOf)
  assert.ok(!commands.some((c) => c.includes('codex exec')), 'no session')
  assert.ok(!commands.some((c) => c.includes('auth.json')), 'no sign-in')
  assert.ok(!commands.includes(COPY_CONFIG))
  assert.deepEqual(commands.slice(-2), [RESTORE_HOSTS, REMOVE_KEYS], '/etc/hosts is put back, and the file of keys is removed (it was never written)')
  assert.ok(!r.uploads.some((u) => u.to === KEYS_FILE))
})

test('a command of "beforeSession" keeps its exit code and its output goes to the note', { skip: !python }, () => {
  const r = run({ functions: true })
  const folder = mkdtempSync(join(dir, 'before-'))
  const note = join(folder, 'before-session.txt')
  const command = r.command.replaceAll(BEFORE_NOTE, note)
  const done = spawnSync('sh', ['-c', command], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: folder } })
  assert.equal(done.status, 3)
  assert.equal(readFileSync(note, 'utf8'), '$ echo hi; exit 3\nhi\n')
})

test('the effort level: "ultra" goes into Codex\'s settings, the others to Harbor\'s option, and the agents refuse what they do not run', { skip: !python }, () => {
  const r = run({ functions: true })
  assert.deepEqual(r.options, {
    codex: { web_search: 'disabled', reasoning_effort: 'low' },
    widal: { web_search: 'disabled', reasoning_effort: 'low' },
    // Harbor 0.27.0 refuses "ultra" as its option, so the agent writes it into config.toml.
    ultra: { web_search: 'disabled' },
  })
  assert.match(r.refused[0], /needs an effort level of high, low, max, medium, ultra, xhigh/)
  assert.match(r.refused[1], /is run by Codex, which does not read settings, budget/)
  assert.match(r.refused[2], /is run by Claude Code, which does not read beforeSession/)
  assert.match(r.refused[3], /needs an effort level of high, low, max, medium, xhigh\.$/, 'Claude Code has no level "ultra"')
  const ultra = run({ user: 'agent', setup: 'ultra' })
  const settings = ultra.uploads.find((u) => u.to === CONFIG)
  assert.match(settings.text, /^model_reasoning_effort = "ultra"$/m)
  const session = ultra.lines.map(commandOf).find((c) => c.includes('codex exec'))
  assert.ok(!session.includes('model_reasoning_effort'), 'no level on the command line that would win over the file')
})

test("the Widal.Code setup and the levels on Harbor's own Codex agent (set HARBOR_PYTHON to run it)", { skip: !harborPython }, () => {
  checkWidal(run({ user: 'agent', setup: 'widal' }, { real: true }))
  const low = run({ user: 'agent' }, { real: true })
  const session = low.lines.map(commandOf).find((c) => c.includes('codex exec'))
  assert.match(session, / -c model_reasoning_effort=low /)
  assert.match(session, / --model gpt-6\.2-sol /)
  const ultra = run({ user: 'agent', setup: 'ultra' }, { real: true })
  assert.match(ultra.uploads.find((u) => u.to === CONFIG).text, /^model_reasoning_effort = "ultra"$/m)
  assert.ok(!ultra.lines.map(commandOf).find((c) => c.includes('codex exec')).includes('model_reasoning_effort'))
  const failed = run({ user: 'agent', setup: 'widal', fail: [CHECK] }, { real: true })
  assert.match(failed.error, /this command failed/)
  assert.ok(!failed.lines.map(commandOf).some((c) => c.includes('codex exec')))
})
