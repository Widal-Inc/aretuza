// The agent of a setup that Codex runs (bench/harbor/codex_setup_agent.py): the API key reaches the
// container in a file and is in no command line, as with the agent for Claude Code and with the same
// code. Harbor is not installed here: the test runs the agent with Python on a small stand-in for
// Harbor's Codex agent, which passes a command and its variables on as Harbor does, and on a made-up
// container that notes each command line. No container and no session is started.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const python = spawnSync('python3', ['--version']).status === 0
const dir = mkdtempSync(join(tmpdir(), 'widal-code-bench-codex-agent-test-'))

// A made-up key with a space and a dollar sign, which the file of keys must keep as they are.
const KEY = 'sk-made-up-key with a space and $HOME'

/**
 * The stand-in for Harbor's Codex agent. As Harbor's agent does, it reads the key from the environment
 * of the Harbor process, gives it to three commands of a session among their variables, and empties the
 * variable of the key that is not in use. One of the commands writes the key into Codex's sign-in file.
 */
const HARBOR = `
import os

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
        env = {**home, "OPENAI_API_KEY": os.environ["OPENAI_API_KEY"], "CODEX_API_KEY": ""}
        await self.exec_as_agent(environment, command=SIGN_IN, env=env)
        try:
            await self.exec_as_agent(environment, command="CODEX_API_KEY= codex exec -- " + instruction, env=env)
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

from harbor.agents.installed.codex import Codex
from bench.harbor.codex_setup_agent import CodexSetupAgent
from bench.harbor.setup_agent import KEYS_FILE, READ_KEYS, KeysInFile, SetupAgent


class Container:
    """Notes each command line as Harbor's Docker environment starts it: variables as -e NAME=value."""

    def __init__(self, default_user, fail):
        self.default_user = default_user
        self.fail = fail
        self.lines = []
        self.uploads = []

    async def exec(self, command, env=None, user=None, cwd=None, timeout_sec=None):
        line = ["docker", "compose", "exec"]
        for name, value in (env or {}).items():
            line += ["-e", f"{name}={value}"]
        if user is not None:
            line += ["-u", str(user)]
        self.lines.append(line + ["main", "bash", "-c", command])
        for text in self.fail:
            if text in command:
                raise RuntimeError(f"this command failed: {text}")

    async def upload_file(self, source, target):
        self.lines.append(["docker", "compose", "cp", str(source), f"main:{target}"])
        self.uploads.append({"to": str(target), "text": Path(source).read_text(), "mode": oct(Path(source).stat().st_mode & 0o777)})

    async def upload_dir(self, source, target):
        self.lines.append(["docker", "compose", "cp", str(source), f"main:{target}"])


async def main(case):
    container = Container(case.get("user"), case.get("fail", []))
    if case.get("harbor_alone"):
        agent = Codex(Path("."))
    else:
        agent = CodexSetupAgent(Path("."), setups=case["setups"], setup="codex")
    error = None
    printed = io.StringIO()
    with contextlib.redirect_stdout(printed):
        await agent.install(container)
        try:
            await agent.run("task", container, None)
        except RuntimeError as exc:
            error = str(exc)
    print(json.dumps({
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
writeFileSync(setups, JSON.stringify({ setups: [{ id: 'codex', effort: 'low', rootInstall: ['echo 0.0.0.0 example.org >> /etc/hosts'], agentInstall: ['echo ready'] }] }))

/** Runs one case and gives what the made-up container noted. */
function run(more = {}) {
  const r = spawnSync('python3', [join(dir, 'driver.py'), JSON.stringify({ setups, ...more })], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, PYTHONPATH: `${standIn}:${ROOT}`, PYTHONDONTWRITEBYTECODE: '1', OPENAI_API_KEY: KEY },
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
const REMOVE_KEYS = `rm -f ${KEYS_FILE}`
const RESTORE_HOSTS = 'if [ -f /var/tmp/.hosts-before-setup ]; then cat /var/tmp/.hosts-before-setup > /etc/hosts && rm -f /var/tmp/.hosts-before-setup; fi'

test('the stand-in passes the key on the command line, as Harbor does without this agent', { skip: !python }, () => {
  const r = run({ harbor_alone: true })
  assert.equal(holding(r.lines, KEY).length, 3, 'three commands of a session show the key')
  assert.equal(r.uploads.length, 0)
})

test('the key of a Codex session is in no command line: it reaches the container in a file that each command reads', { skip: !python }, () => {
  const r = run({ user: 'agent' })
  assert.deepEqual(holding(r.lines, KEY), [], 'no command line holds the key')
  assert.equal(r.error, null)

  // The file: uploaded once for the three commands, with the key only, readable by its owner only.
  assert.equal(r.uploads.length, 1)
  assert.equal(r.uploads[0].to, KEYS_FILE)
  assert.equal(r.keysFile, KEYS_FILE)
  assert.equal(r.uploads[0].mode, '0o600')
  assert.match(r.uploads[0].text, /^export OPENAI_API_KEY=.*\n$/)
  assert.equal(r.uploads[0].text.trim().split('\n').length, 1, 'the emptied key variable and the folder of Codex stay out of the file')

  // The three commands with the key read the file first, and still get their other variables with -e.
  const session = r.lines.filter((l) => commandOf(l).startsWith(r.readKeys))
  assert.deepEqual(session.map((l) => commandOf(l).slice(r.readKeys.length).split('\n')[0]), ['cat > /tmp/codex-secrets/auth.json <<EOF', 'CODEX_API_KEY= codex exec -- task', 'cp -R "$CODEX_HOME/sessions" /logs/agent/sessions'])
  assert.equal(r.readKeys, `. ${KEYS_FILE} || exit 1; `, 'a command that cannot read the keys stops')
  for (const line of session) assert.deepEqual(variablesOf(line), ['CODEX_HOME', 'CODEX_API_KEY'])
  assert.deepEqual(holding(session, 'CODEX_API_KEY=').map((l) => /-e CODEX_API_KEY=(\S*)/.exec(l)[1]), ['', '', ''], 'the variable that Harbor empties stays empty')

  // The file belongs to the user of the agent's commands. It is uploaded just before the first command
  // that has the key, and removed last, after /etc/hosts is put back.
  const commands = r.lines.map(commandOf)
  const upload = commands.findIndex((c) => c === `main:${KEYS_FILE}`)
  assert.equal(commands[upload - 1], 'mkdir -p "$CODEX_HOME" /tmp/codex-secrets', 'a command without a key is passed on as it is')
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

  writeFileSync(keys, r.uploads[0].text)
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
