"""Google's Antigravity CLI with one setup of the Widal.Code benchmark, as an agent for Harbor.

The Antigravity CLI (the command `agy`) is Google's coding agent for the Gemini 4 models. Google's older
Gemini CLI says in its README that it is not tuned for Gemini 4 and is not to be used to benchmark
Gemini models (read on 29 Nov 2026), so the benchmark runs Gemini 4 in the Antigravity CLI.

Harbor's own Antigravity agent installs the CLI in the task's container and runs one session. This agent
reads a setup from the same file of setups as setup_agent.py and adds what a session of the Antigravity
CLI can take from it, so that its trial runs under the same rules as a Claude Code trial and a Codex
trial:

- "rootInstall" and "agentInstall": shell commands run once before the session. The benchmark's
  setups use them to block GitHub in the container (the task's repository is public there, and its
  fix with it) and to write a check that the block holds to /logs/agent/network-check.txt;
- "uploads": folders uploaded into the container.

Web access is off, as in the Claude Code setups, whose list of tools has no web tool. The CLI asks its
permission rules before it reads a web page (the action "read_url") or opens one in its browser (the
action "execute_url"). Harbor starts the CLI with every action allowed, and the CLI's documentation says
that a rule in the list "deny" of its settings file comes before that. This agent adds both actions to
that list, for every domain.

The CLI also has a web search (the tool "search_web"), and its permission rules have no action for it.
No setting takes a tool out of the CLI's list: version 1.5.20 lists the same 60 tools at the start of
every session, 25 of them for the web (the search, the reader of a web page and 23 tools of its
browser). So this agent also writes a hooks file for the CLI. The CLI runs a hook of the kind
"PreToolUse" before each call of a tool, and the hook here answers a call of one of those 25 tools with
the decision "deny", which the CLI's documentation describes as "Hard blocks execution immediately".

The list of that first event is not what the model is offered. In the sessions with a real key of
30 Nov 2026 the model wrote down the tools it can call: 15 of them, the same in the main conversation and
in a subagent, with the two deny rules and without them. Of the 25 web tools only "search_web" is among
the 15. A call of it came back refused, in the main conversation and in a subagent. The reader of a web
page and the browser were not offered, so no call of them was seen; the hook names them all the same.

The hooks leave two notes next to the session's output, so that each trial shows what happened:
/logs/agent/web-off-check.txt gets the line HOOKS_LOADED when the CLI starts a session with the hooks
loaded, and /logs/agent/web-refused.txt gets the name of each tool call that was refused.

The thinking level is part of the model's name, as the CLI lists its models (`agy models`):
`gemini-4-neon-medium` is Gemini 4 Neon at the level medium. So a setup for this agent carries no
"effort", and none of the fields that only Claude Code reads ("settings", "allowedTools",
"appendSystemPrompt", "pluginDirs", "budget", "fastMode"), and no "beforeSession", a step that only the
agent for Codex runs. The run would differ from what the file of setups says. The CLI has no limit on the
spend of one session, so the stage's cap is the limit.

A setup can carry "env" with one variable only, AGY_CLI_AUTO_COMPACT_OVERRIDE (AGY_ENV): the CLI reads it
from its environment and compacts a conversation when it reaches that many tokens ("40000", "40K",
"0.5M") or that share of the model's window ("50%"), as the CLI's changelog says. Harbor's agent gives a
command of the CLI only the variables it names itself, so this agent adds the setup's variable to each
command that runs the CLI (`agy models` and the session, AGY_COMMAND). Any other variable is refused: a
key never belongs in a file of setups, and the benchmark's other settings of a session are not variables.
Such a setup also writes /logs/agent/agy-env.txt: a line "SET <name>=<value>" before the session, and a
line "AT_START <name>=<value>" at the start of each session and subagent, written by a hook of the CLI,
which shows the value that the hooks see in their environment ("unset" when they see none).

The version of the CLI must be named. Without one Harbor installs the newest release, and the CLI then
updates itself while a stage runs.

The model is named as Harbor names a model of the Gemini API: "gemini/" and then the name the CLI
lists. Harbor takes the part after "gemini/" as the CLI's model. With any other start (for example
"google/") Harbor gives the CLI the whole text as the model's name and registers it as a model of the
user's own, which is another request path than the CLI's own models take. So this agent refuses it.

    harbor run -d <set> -m gemini/gemini-4-neon-medium \\
      -a bench.harbor.antigravity_setup_agent:AntigravitySetupAgent \\
      --ak setups=<file> --ak setup=neon --ak version=1.5.20

The cost of a trial is worked out by the benchmark from the trial's tokens, at Widal.Code's list prices
(costOf in bench/harbor.mjs). The tokens are the ones the CLI reports itself, in the output of the
session (/logs/agent/antigravity-stream.jsonl): Harbor's agent totals them, with the input read from
the cache counted inside the input, as the benchmark's records count it. Harbor's agent can also count
tokens from a session file of the older Gemini CLI, and it prices tokens with another price list when
that list knows the model. This agent takes neither: a trial has the tokens of the CLI's own output or
none, and no cost from Harbor, so that every trial of a stage is counted and priced in the same way.

The output of a session holds one conversation. A subagent is a conversation of its own, and its requests
to the model are not in that output: the usage of the last event was the sum over the steps of the main
conversation alone (seen on 30 Nov 2026, where the subagent's tokens were about 30% of the session's
cost). The CLI keeps a step record for each conversation, with the tokens of each request
(`~/.gemini/antigravity-cli/brain/<conversation>/.system_generated/logs/transcript_full.jsonl`). After
the session this agent copies each of them to /logs/agent/antigravity-conversations/<conversation>.jsonl,
and a trial's tokens are those of the output plus those of every other conversation's record. The note
/logs/agent/antigravity-tokens.json says what was added, and names a subagent of the output whose record
is missing.

The CLI also keeps a database for each conversation (`~/.gemini/antigravity-cli/conversations/`), with
one row for each request to the model and the number of the model that answered it. Harbor's agent
copies the newest one only. This agent copies all of them, to the same folder as the step records
(<conversation>.db), so that a report can compare the rows of each database with the requests of the
step record and can see a request that the record does not hold. The tokens are not read from them.

The agent also keeps the API key off the command line, as setup_agent.py does and with the same code
(KeysInFile there). Harbor's Antigravity agent finds GEMINI_API_KEY, or else GOOGLE_API_KEY, in the
environment of the Harbor process, and gives it to its commands as the variable GEMINI_API_KEY. This
agent writes that variable to a file in the container instead, and removes the file when the session
ends.

So give the key in the environment of the Harbor command, and never with Harbor's --ae. Harbor adds the
variables of --ae to the command line of every command in the container, after this agent has seen the
command, so a key given that way stays on the command lines.

A setup can also run Widal.Code in the session, with the field "widalCode":

    "uploads": [{"from": "${setups}/../../..", "to": "/opt/widal-code"}],
    "widalCode": {"folder": "/opt/widal-code", "hooks": ["widal-push-gate", "widal-output-cap", "widal-read-cap"]}

"folder" is where the setup uploads Widal.Code's checkout (one of its "uploads"), and "hooks" names the
entries that `widal connect` must add to the CLI's hooks file. Two more fields are optional and set
Widal.Code's caps in the CLI after `widal connect`, as a person sets them: "outputCap", the cap on shell
output in characters (`widal output-cap on --chars <n>`) or false (`widal output-cap off`), and "readCap",
the cap on file reads in lines (`widal read-cap on --lines <n>`) or false (`widal read-cap off`). Without
them the caps are as `widal connect` leaves them. A person sets up Widal.Code for the CLI with `widal
connect`, and the agent does the same in the container:

1. Of that checkout only the files that Widal.Code runs from are uploaded (WIDAL_APP_FILES: cli, src,
   package.json and assets, the same files as APP_FILES in src/app.mjs). The benchmark's own files
   (bench/, with the task lists and the plan), the tests, the notes and .git stay on the runner.
2. Its hooks file gets one more entry, "bench-widal-check". At the start of each session (and of each
   subagent) its hook writes one line to /logs/agent/widal-check.txt: the entries of Widal.Code that the
   hooks file holds then, whether the CLI's settings name Widal.Code's status line, and the two caps as
   Widal.Code's own code reads its settings then (the size of each, or "off"). So each trial shows that
   Widal.Code was connected when the session started, and with which caps.
3. Widal.Code runs on Node WIDAL_NODE_VERSION (a long-term support release), in every trial, whatever Node
   the image has. The agent downloads that build from nodejs.org once into a folder on the runner
   (WIDAL_NODE_CACHE), checks its SHA-256, and uploads the file into each container, where it is
   unpacked into a folder of its own (WIDAL_NODE). The first line of Widal.Code's command names that
   Node. The PATH stays as it is, so the session and the verifier find the image's own Node, or none, as
   in the baseline, and a session that replaces the image's Node does not touch Widal.Code's. The
   container needs only uname, tar and gzip, on x86_64 or aarch64 with glibc: an image with musl
   (Alpine) fails the setup before the session. /logs/agent/widal-setup.txt notes which Node runs
   Widal.Code, and what `widal connect` printed.
4. It runs `widal connect` as the user of the session, after the hooks file is written, so the hooks of
   the web-off and of the check stay next to Widal.Code's. The CLI's folder is made first, as the CLI
   makes it on its first start, because `widal connect` sets up the CLI only when that folder is there.
5. It reads the hooks file and the settings that `widal connect` wrote. The setup fails, before the
   session and before any spend, when one of the named entries or the status line is missing. A setup
   with "outputCap" or "readCap" then runs `widal output-cap` and `widal read-cap`, reads the caps as
   Widal.Code reads them, and fails the same way when one is not as the setup says.
6. Harbor writes the CLI's settings file again just before the session, so the agent adds the status line
   that `widal connect` wrote to those settings. After the session it copies what Widal.Code recorded of
   the session (~/.aretuza/antigravity, or ~/.widal/antigravity before the change of name, with caps.log, the notes of what each cap did) to
   /logs/agent/widal-records/.
"""

from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import shlex
import urllib.request
import uuid
from pathlib import Path
from typing import Any

from harbor.agents.installed.antigravity_cli import AntigravityCli, AntigravityCliOptions
from pydantic import Field

from bench.harbor.setup_agent import KeysInFile, load_setup

# The fields of a setup that a session of the Antigravity CLI does not read.
NOT_READ = ("settings", "allowedTools", "appendSystemPrompt", "pluginDirs", "budget", "fastMode", "effort", "beforeSession")

# The variables that a setup may set for the CLI ("env"), each with the values it takes. The CLI compacts a
# conversation at that many tokens ("40000", "40K", "0.5M") or at that share of the model's window ("50%").
AGY_ENV = {"AGY_CLI_AUTO_COMPACT_OVERRIDE": re.compile(r"(?:[0-9]+(?:\.[0-9]+)?[KkMm]?|[0-9]+(?:\.[0-9]+)?%)")}

# A command that runs the CLI: its program "agy" as a word of its own, bare or at the end of a path. The
# install's download (agy_cli_linux_x64.tar.gz) and the CLI's folders (~/.gemini/antigravity-cli) are not.
AGY_COMMAND = re.compile(r"(?:^|[\s/;&|(])agy(?:\s|$)")

# The note of a setup with "env", and the entry of the hooks file that adds to it at the start of a session.
AGY_ENV_NOTE = "/logs/agent/agy-env.txt"
AGY_ENV_ENTRY = "bench-agy-env"

# The two actions of the CLI that reach the web, denied for every domain.
WEB_DENIED = ("read_url(*)", "execute_url(*)")

# The CLI's tools that reach the web by themselves, as a pattern for the name of a tool: the web search,
# the reader of a web page, and every tool of the CLI's browser. The CLI's documentation says that a
# pattern "browser_.*" matches any tool that starts with "browser_", so a pattern stands for the whole
# name. This one names the same tools when the CLI looks for it anywhere in the name.
WEB_TOOLS = "search_web|read_url_content|.*browser.*"

# The notes of the hooks, next to the session's output in the trial's files.
HOOKS_LOADED = "/logs/agent/web-off-check.txt"
WEB_REFUSED = "/logs/agent/web-refused.txt"

# What a refused call gets back. It names no benchmark, as the task's own text names none.
REFUSAL = {"decision": "deny", "reason": "Web access is turned off in this environment."}

# The hook of a refused call. The CLI gives it the call as JSON on its input. It reads all of that
# input, notes the tool's name, and then prints the decision. The decision is printed also when the
# note cannot be written.
REFUSE = (
    f"""input=$(cat); printf %s "$input" | grep -o -E '"name" *: *"[A-Za-z_]+"' | head -n 1 >> {WEB_REFUSED}; """
    f"printf %s {shlex.quote(json.dumps(REFUSAL))}"
)

HOOKS_FILE = "~/.gemini/config/hooks.json"
SETTINGS_FILE = "~/.gemini/antigravity-cli/settings.json"

# The note of a session's start in a setup with Widal.Code (see the top of this file), the entry of the
# hooks file that writes it, and the line it writes:
#   WIDAL_AT_START hooks=widal-output-cap,widal-push-gate,widal-read-cap statusline=yes outputcap=10000 readcap=200
# Both files are written with two spaces of indent (here and by `widal connect`), so an entry of the
# hooks file is a line that starts with two spaces and its name in quotes. The caps are the size of each
# (characters, lines) or "off", as caps_now prints them, and "unknown" when they could not be read.
WIDAL_CHECK = "/logs/agent/widal-check.txt"
WIDAL_CHECK_ENTRY = "bench-widal-check"


def caps_now(folder: str) -> str:
    """The command that prints Widal.Code's two caps in the CLI, as "outputcap=<characters or off> readcap=<lines or off>".

    It runs Widal.Code's own code with the pinned Node (outputCapConfig and readCapConfig in
    src/antigravity.mjs), so that a cap the settings do not name has Widal.Code's own default, and it reads
    the settings of the user that runs it, as the hooks of the caps do at each call.
    """
    module = json.dumps(f"{folder}/src/antigravity.mjs")
    script = (
        f"import {{ outputCapConfig, readCapConfig }} from {module}; "
        "const o = outputCapConfig(); const r = readCapConfig(); "
        "process.stdout.write('outputcap=' + (o.on ? o.chars : 'off') + ' readcap=' + (r.on ? r.lines : 'off'))"
    )
    return f"{WIDAL_NODE}/bin/node --input-type=module -e {shlex.quote(script)}"


def widal_at_start(folder: str) -> str:
    """The hook at the start of a session that writes the line WIDAL_AT_START, for the Widal.Code in folder."""
    return (
        "h=$HOME/.gemini/config/hooks.json; s=$HOME/.gemini/antigravity-cli/settings.json; "
        """found=$(grep -oE '^  "widal-[A-Za-z0-9_-]+"' "$h" 2>/dev/null | tr -d ' "' | sort | paste -sd, -); """
        """if grep -q 'antigravity-statusline' "$s" 2>/dev/null; then line=yes; else line=no; fi; """
        f"caps=$({caps_now(folder)} 2>/dev/null) || caps=''; "
        """case "$caps" in "outputcap="*" readcap="*) ;; *) caps='outputcap=unknown readcap=unknown' ;; esac; """
        f'echo "WIDAL_AT_START hooks=${{found:-none}} statusline=$line $caps" >> {WIDAL_CHECK}; '
        "printf %s '{}'"
    )


def agy_env_at_start(env: dict[str, str]) -> str:
    """The hook at the start of a session that notes the value of each variable of the setup that the hooks see."""
    seen = " ".join(f"{name}=${{{name}-unset}}" for name in sorted(env))
    return f"""echo "AT_START {seen}" >> {AGY_ENV_NOTE}; printf %s '{{}}'"""


def note_agy_env(env: dict[str, str]) -> str:
    """The command that writes what a setup sets for the commands of the CLI into its note, before the session."""
    text = "".join(f"SET {name}={value}\n" for name, value in sorted(env.items()))
    return f"printf %s {shlex.quote(text)} > {AGY_ENV_NOTE}"


def web_off_hooks(widal_folder: str | None = None, agy_env: dict[str, str] | None = None) -> dict[str, Any]:
    """The CLI's hooks file: a note when a session starts, and every call of a web tool refused.

    With widal_folder, also the note of Widal.Code's entries and caps at the start of each session; with
    agy_env, the note of the setup's variables there.
    """
    hooks: dict[str, Any] = {
        "web-off": {
            "SessionStart": [{"type": "command", "command": f"echo HOOKS_LOADED >> {HOOKS_LOADED}; printf %s '{{}}'", "timeout": 10}],
            "PreToolUse": [{"matcher": WEB_TOOLS, "hooks": [{"type": "command", "command": REFUSE, "timeout": 10}]}],
        }
    }
    if widal_folder is not None:
        hooks[WIDAL_CHECK_ENTRY] = {"SessionStart": [{"type": "command", "command": widal_at_start(widal_folder), "timeout": 10}]}
    if agy_env:
        hooks[AGY_ENV_ENTRY] = {"SessionStart": [{"type": "command", "command": agy_env_at_start(agy_env), "timeout": 10}]}
    return hooks


def write_hooks(widal_folder: str | None = None, agy_env: dict[str, str] | None = None) -> str:
    """The command that writes the hooks file where the CLI reads it, for the user that runs the session."""
    return f"mkdir -p ~/.gemini/config && printf %s {shlex.quote(json.dumps(web_off_hooks(widal_folder, agy_env), indent=2))} > {HOOKS_FILE}"


WRITE_HOOKS = write_hooks()

# Widal.Code's Node: a long-term support release from nodejs.org, with the SHA-256 of each build from its
# SHASUMS256.txt (the build for x64 was also downloaded and summed on 30 Nov 2026). It goes into a folder of
# its own and is not put on the PATH.
WIDAL_NODE_VERSION = "24.22.3"
WIDAL_NODE_SUMS = {
    "x64": "061ec3e3062115705b56b51fa9cc330ab50d34b6969387d4e4b1a50c6809acc2",
    "arm64": "261af2af250dfd7e9f25cf151d1b2713a0adf8f10a9ad116c4947f68627affe8",
}
NODE_DIST = "https://nodejs.org/dist"
# The folder on the runner that keeps the downloaded builds, so that each is downloaded once and not once
# per trial.
WIDAL_NODE_CACHE = os.environ.get("WIDAL_CODE_NODE_CACHE") or str(Path.home() / ".cache" / "widal-code-node")
NODE_DOWNLOADS = 3
WIDAL_NODE = "/opt/widal-code-node"
WIDAL_NODE_UPLOAD = "/tmp/widal-code-node.tar.gz"
WIDAL_SETUP_NOTE = "/logs/agent/widal-setup.txt"
# The files of a checkout that Widal.Code runs from: the same as APP_FILES in src/app.mjs.
WIDAL_APP_FILES = ("cli", "src", "package.json", "assets")
# What Widal.Code recorded of the session, copied next to the session's output.
WIDAL_RECORDS = "widal-records"
# The tool's folder is ~/.aretuza since the change of name of 3 Dec 2026, and ~/.widal before it.
COPY_WIDAL_RECORDS = f"for d in ~/.aretuza/antigravity ~/.widal/antigravity; do if [ -d $d ]; then mkdir -p /logs/agent/{WIDAL_RECORDS} && cp -R $d/. /logs/agent/{WIDAL_RECORDS}/; break; fi; done; true"

# The command, as root, that names the build of Node for the container (x64 or arm64) on its last line, or
# fails when the container cannot run it.
NODE_ARCH = (
    "case $(uname -m) in x86_64) arch=x64;; aarch64|arm64) arch=arm64;; "
    """*) echo "Widal.Code's Node has no build for $(uname -m)" >&2; exit 1;; esac; """
    """case "$(ldd --version 2>&1 || true)" in *[Mm][Uu][Ss][Ll]*) libc=musl;; *) libc=glibc;; esac; """
    """if [ -f /etc/alpine-release ] || [ "$libc" = musl ]; then echo "Widal.Code's Node is a build for glibc, and this image uses musl" >&2; exit 1; fi; """
    """for p in tar gzip; do command -v $p > /dev/null || { echo "Widal.Code's Node needs $p in the image" >&2; exit 1; }; done; """
    'echo "WIDAL_NODE_ARCH=$arch"'
)


def node_file(arch: str) -> str:
    """The name of the pinned build of Node for arch, as nodejs.org names it."""
    return f"node-v{WIDAL_NODE_VERSION}-linux-{arch}.tar.gz"


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as file:
        for part in iter(lambda: file.read(1 << 20), b""):
            digest.update(part)
    return digest.hexdigest()


def cached_node(arch: str) -> Path:
    """The pinned build of Node for arch in the runner's cache (WIDAL_NODE_CACHE), checked by its SHA-256.

    A build that is not there, or whose checksum differs, is downloaded from NODE_DIST, at most NODE_DOWNLOADS
    times, into a file of its own that takes the place of the old one only when its checksum is right. So
    trials that start at the same time never read half a file. Raises RuntimeError when no download gives
    the right checksum.
    """
    if arch not in WIDAL_NODE_SUMS:
        raise RuntimeError(f"Widal.Code's Node has no build for {arch}.")
    folder = Path(WIDAL_NODE_CACHE)
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / node_file(arch)
    want = WIDAL_NODE_SUMS[arch]
    if target.is_file() and sha256_of(target) == want:
        return target
    url = f"{NODE_DIST}/v{WIDAL_NODE_VERSION}/{node_file(arch)}"
    why = "no download"
    for _ in range(NODE_DOWNLOADS):
        part = folder / f".{target.name}.{uuid.uuid4().hex}.part"
        try:
            with urllib.request.urlopen(url, timeout=300) as answer, part.open("wb") as out:
                for chunk in iter(lambda: answer.read(1 << 20), b""):
                    out.write(chunk)
            got = sha256_of(part)
            if got == want:
                os.replace(part, target)
                return target
            why = f"the file had the checksum {got}"
        except OSError as error:
            why = str(error)
        finally:
            part.unlink(missing_ok=True)
    raise RuntimeError(f"Widal.Code's Node could not be downloaded from {url} with the checksum {want}: {why}.")


def tool_script(folder: str) -> str:
    """The tool's command file in the folder, quoted for the shell: cli/aretuza.mjs since the change of name of
    3 Dec 2026. cli/widal.mjs is a small file that runs it under the old name, and prints a note when it does."""
    return shlex.quote(f"{folder}/cli/aretuza.mjs")


def install_node(folder: str) -> str:
    """The command, as root, that unpacks the pinned Node uploaded to WIDAL_NODE_UPLOAD and notes it.

    The build goes into WIDAL_NODE, and the first line of Widal.Code's command names it, so that every command
    of Widal.Code (its status line, its hooks, and the commands its cap rewrites) runs on it while the PATH
    stays as the image has it.
    """
    script = tool_script(folder)
    return (
        "set -eu; "
        # The user of the session adds what `widal connect` printed to the same note.
        f'note={WIDAL_SETUP_NOTE}; touch "$note"; chmod 666 "$note"; '
        "found=$(command -v node 2>/dev/null || true); "
        f"mkdir -p {WIDAL_NODE}; "
        f"tar -xzf {WIDAL_NODE_UPLOAD} -C {WIDAL_NODE} --strip-components=1; rm -f {WIDAL_NODE_UPLOAD}; "
        # The first line is replaced through a copy that is written back with cat, so that the file keeps its
        # owner and its mode.
        "tmp=$(mktemp -d); "
        f'{{ echo "#!{WIDAL_NODE}/bin/node"; tail -n +2 {script}; }} > "$tmp/first"; cat "$tmp/first" > {script}; rm -rf "$tmp"; '
        f'echo "NODE {WIDAL_NODE}/bin/node $({WIDAL_NODE}/bin/node --version), the pinned build for Widal.Code; the PATH has ${{found:-no Node}}" >> "$note"'
    )


def set_caps(folder: str, widal: dict[str, Any]) -> str | None:
    """The command, as the user of the session, that sets the caps a setup names ("outputCap", "readCap"), or None.

    It runs `widal output-cap` and `widal read-cap` with the pinned Node, as a person turns them on or off,
    and adds what they printed to the note of the setup.
    """
    script = tool_script(folder)
    steps = []
    if "outputCap" in widal:
        steps.append("output-cap off" if widal["outputCap"] is False else f"output-cap on --chars {int(widal['outputCap'])}")
    if "readCap" in widal:
        steps.append("read-cap off" if widal["readCap"] is False else f"read-cap on --lines {int(widal['readCap'])}")
    if not steps:
        return None
    return "set -eu; " + "; ".join(f'echo "== widal {step}" >> {WIDAL_SETUP_NOTE}; {WIDAL_NODE}/bin/node {script} {step} >> {WIDAL_SETUP_NOTE} 2>&1' for step in steps)


def caps_wanted(widal: dict[str, Any]) -> dict[str, str]:
    """The caps that a setup names, as the line WIDAL_AT_START states them, for example {"outputcap": "4000", "readcap": "off"}."""
    out = {}
    for field, word in (("outputCap", "outputcap"), ("readCap", "readcap")):
        if field in widal:
            out[word] = "off" if widal[field] is False else str(int(widal[field]))
    return out


def check_caps(text: str, widal: dict[str, Any]) -> str:
    """The caps that caps_now printed, after a check that each cap the setup names is as it says.

    Raises RuntimeError when one differs, or when the text names no caps.
    """
    found = dict(part.split("=", 1) for part in (text or "").split() if "=" in part)
    wrong = [f"{word} is {found.get(word, 'not stated')}, not {want}" for word, want in caps_wanted(widal).items() if found.get(word) != want]
    if wrong:
        raise RuntimeError(f"Widal.Code's setup failed: after `widal output-cap` and `widal read-cap` {'; '.join(wrong)} ({(text or '').strip()!r}).")
    return (text or "").strip()


def connect_widal(folder: str) -> str:
    """The command, as the user of the session, that runs `widal connect` with the pinned Node."""
    script = tool_script(folder)
    return (
        "set -eu; "
        "mkdir -p ~/.gemini/antigravity-cli; "
        f'echo "== widal connect" >> {WIDAL_SETUP_NOTE}; '
        f"{WIDAL_NODE}/bin/node {script} connect >> {WIDAL_SETUP_NOTE} 2>&1"
    )


def arch_of(output: str) -> str:
    """The build of Node that NODE_ARCH named on its last line."""
    lines = [line.strip() for line in (output or "").splitlines() if line.strip()]
    arch = lines[-1].removeprefix("WIDAL_NODE_ARCH=") if lines and lines[-1].startswith("WIDAL_NODE_ARCH=") else ""
    if arch not in WIDAL_NODE_SUMS:
        raise RuntimeError(f"Widal.Code's setup failed: the container named no build of Node ({output!r}).")
    return arch


def widal_code_of(spec: dict[str, Any]) -> dict[str, Any] | None:
    """The field "widalCode" of a setup (load_setup in setup_agent.py checks its shape), or None."""
    return spec.get("widalCode")


def status_line_of(hooks_text: str, settings_text: str, hooks: list[str], agy_env: bool = False) -> dict[str, Any]:
    """The status line that `widal connect` wrote, after a check that it added every named entry of hooks.

    Raises RuntimeError when the hooks file lacks one of them, when the web-off (or, with agy_env, the note
    of the setup's variables) is gone from it, or when the settings name no status line of Widal.Code.
    """
    try:
        found = json.loads(hooks_text)
    except json.JSONDecodeError:
        found = None
    try:
        settings = json.loads(settings_text)
    except json.JSONDecodeError:
        settings = None
    if not isinstance(found, dict):
        raise RuntimeError("Widal.Code's setup failed: the CLI's hooks file is not a JSON object after `widal connect`.")
    missing = [name for name in ["web-off", WIDAL_CHECK_ENTRY, *([AGY_ENV_ENTRY] if agy_env else []), *hooks] if name not in found]
    if missing:
        raise RuntimeError(f"Widal.Code's setup failed: after `widal connect` the CLI's hooks file has no entry {', '.join(missing)} (it has {', '.join(found) or 'none'}).")
    line = settings.get("statusLine") if isinstance(settings, dict) else None
    if not (isinstance(line, dict) and str(line.get("command", "")).endswith(" antigravity-statusline")):
        raise RuntimeError("Widal.Code's setup failed: after `widal connect` the CLI's settings name no status line of Widal.Code.")
    return line


def antigravity_setup(setups: str | Path, setup: str) -> dict[str, Any]:
    """The setup for a session of the Antigravity CLI, checked: no field that the session does not read, and
    in "env" only the variables of AGY_ENV, each with a value it takes."""
    spec = load_setup(setups, setup)
    extra = [key for key in NOT_READ if key in spec]
    if extra:
        raise ValueError(f"The setup {setup!r} is run by the Antigravity CLI, which does not read {', '.join(extra)}.")
    other = sorted(name for name in spec.get("env", {}) if name not in AGY_ENV)
    if other:
        raise ValueError(f"The setup {setup!r} is run by the Antigravity CLI, whose \"env\" takes only {', '.join(AGY_ENV)}, and it has {', '.join(other)}.")
    for name, value in spec.get("env", {}).items():
        if not AGY_ENV[name].fullmatch(value):
            raise ValueError(f"The setup {setup!r} sets {name} to {value!r}, which is not a number of tokens (40000, 40K, 0.5M) or a share of the window (50%).")
    return spec


def model_of(name: str | None) -> str | None:
    """The CLI's model in a model name "gemini/<model>", or None when the name is not written that way."""
    start, _, model = str(name or "").partition("/")
    return model if start == "gemini" and model and "/" not in model else None


def deny_web(config: dict[str, Any]) -> dict[str, Any]:
    """The CLI's settings with the web actions in the list "deny", next to what that list holds already."""
    permissions = dict(config.get("permissions") or {})
    denied = list(permissions.get("deny") or [])
    permissions["deny"] = denied + [rule for rule in WEB_DENIED if rule not in denied]
    return {**config, "permissions": permissions}


# The step record and the database of each conversation of a session, copied next to the session's
# output: two files per conversation, named by its id (<id>.jsonl and <id>.db). The CLI writes them while
# the session runs, so the copy is made after it, also when the session failed or ran out of time.
CONVERSATIONS = "antigravity-conversations"
COPY_CONVERSATIONS = (
    f"mkdir -p /logs/agent/{CONVERSATIONS}; "
    "for f in ~/.gemini/antigravity-cli/brain/*/.system_generated/logs/transcript_full.jsonl; do "
    '[ -f "$f" ] || continue; d=${f%/.system_generated/logs/transcript_full.jsonl}; '
    f'cp -- "$f" "/logs/agent/{CONVERSATIONS}/${{d##*/}}.jsonl"; done; '
    "for f in ~/.gemini/antigravity-cli/conversations/*.db; do "
    f'[ -f "$f" ] || continue; cp -- "$f" "/logs/agent/{CONVERSATIONS}/"; done; true'
)

# The note on a trial's tokens, next to the session's output.
TOKENS_NOTE = "antigravity-tokens.json"


def _count(value: Any) -> int:
    return int(value) if isinstance(value, (int, float)) and not isinstance(value, bool) else 0


def record_tokens(path: Path) -> tuple[int, int, int]:
    """The tokens of one conversation's step record, as (input with the cache read, output, cache read).

    A record of a request to the model carries "input_tokens", "output_tokens" and "cache_read_tokens",
    counted as in the session's output: the cache read apart from the input. A step that the file holds
    more than once counts once, with the largest of its numbers.
    """
    steps: dict[Any, tuple[int, int, int]] = {}
    for number, line in enumerate(path.read_text(encoding="utf-8", errors="replace").splitlines()):
        try:
            record = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(record, dict) or "input_tokens" not in record:
            continue
        cache = _count(record.get("cache_read_tokens"))
        tokens = (_count(record.get("input_tokens")) + cache, _count(record.get("output_tokens")), cache)
        index = record.get("step_index")
        key = index if isinstance(index, int) and not isinstance(index, bool) else f"line {number}"
        seen = steps.get(key, (0, 0, 0))
        steps[key] = (max(seen[0], tokens[0]), max(seen[1], tokens[1]), max(seen[2], tokens[2]))
    return (sum(t[0] for t in steps.values()), sum(t[1] for t in steps.values()), sum(t[2] for t in steps.values()))


def conversations_of(stream: Path) -> tuple[str | None, list[str]]:
    """The conversation of a session's output, and the subagents that the output names."""
    main, subagents = None, []
    if not stream.exists():
        return main, subagents
    for line in stream.read_text(encoding="utf-8", errors="replace").splitlines():
        try:
            event = json.loads(line)
        except json.JSONDecodeError:
            continue
        if not isinstance(event, dict):
            continue
        step = event.get("step_update") if isinstance(event.get("step_update"), dict) else {}
        result = event.get("result") if isinstance(event.get("result"), dict) else {}
        main = main or event.get("conversation_id") or step.get("conversation_id") or result.get("conversation_id")
        info = step.get("subagent_info") if isinstance(step.get("subagent_info"), dict) else {}
        for subagent in info.get("subagents") or []:
            found = subagent.get("conversation_id") if isinstance(subagent, dict) else None
            if found and found not in subagents:
                subagents.append(found)
    return main, subagents


class AntigravitySetupAgentOptions(AntigravityCliOptions):
    """Harbor checks every agent option against this schema before it starts a trial."""

    setups: str | None = Field(default=None, description="The file of setups.")
    setup: str | None = Field(default=None, description="The id of the setup in that file.")


# Some task images (SWE-bench Pro) block GitHub in /etc/hosts when the container starts, so that the
# agent cannot fetch the task's fix. Harbor's install fetches the CLI from its releases on GitHub, so
# it fails there. The block is taken out for the install only and put back right after it, before the
# session starts (and the setup's own block of GitHub runs after that). The same steps as in
# codex_setup_agent.py, which stays as it ran in the stages of Codex.
HOSTS_SAVED = "/var/tmp/.hosts-of-task"
GITHUB_UNBLOCK = (
    "if grep -qE '^0\\.0\\.0\\.0[[:space:]]+([a-z.]+\\.)?github(usercontent)?\\.com' /etc/hosts; then"
    f" cp /etc/hosts {HOSTS_SAVED} &&"
    f" grep -vE '^0\\.0\\.0\\.0[[:space:]]+([a-z.]+\\.)?github(usercontent)?\\.com' {HOSTS_SAVED} > /etc/hosts || true; fi"
)
GITHUB_REBLOCK = f"if [ -f {HOSTS_SAVED} ]; then cat {HOSTS_SAVED} > /etc/hosts && rm -f {HOSTS_SAVED}; fi"

# The setups block GitHub (a rootInstall step) for the session only. /etc/hosts as it was before that
# block is saved, and put back after the session, before Harbor's verifier runs in the same container:
# some verifiers download their tools from GitHub (Terminal-Bench's tests/test.sh installs uv from it).
# The file is written in place, because Docker mounts it into the container.
HOSTS_BEFORE_SETUP = "/var/tmp/.hosts-before-setup"
SAVE_HOSTS = f"cp /etc/hosts {HOSTS_BEFORE_SETUP}"
RESTORE_HOSTS = f"if [ -f {HOSTS_BEFORE_SETUP} ]; then cat {HOSTS_BEFORE_SETUP} > /etc/hosts && rm -f {HOSTS_BEFORE_SETUP}; fi"


class AntigravitySetupAgent(KeysInFile, AntigravityCli):
    """Harbor's Antigravity agent with one setup of the benchmark on top."""

    options_model = AntigravitySetupAgentOptions
    _agy_env: dict[str, str] = {}

    def __init__(self, *args: Any, **kwargs: Any):
        setups, setup = kwargs.get("setups"), kwargs.get("setup")
        if not setups or not setup:
            raise ValueError("AntigravitySetupAgent needs --ak setups=<file of setups> and --ak setup=<id>.")
        if not kwargs.get("version"):
            raise ValueError("AntigravitySetupAgent needs --ak version=<version of the Antigravity CLI>: without one the newest release is installed, and it updates itself.")
        self._spec = antigravity_setup(setups, setup)
        self._widal = widal_code_of(self._spec)
        # The variables that the setup sets for each command of the CLI (AGY_ENV).
        self._agy_env: dict[str, str] = dict(self._spec.get("env", {}))
        # The status line that `widal connect` wrote into the CLI's settings, read after it ran.
        self._status_line: dict[str, Any] | None = None
        super().__init__(*args, **kwargs)
        if not model_of(self.model_name):
            raise ValueError(f"AntigravitySetupAgent needs the model as gemini/<name the CLI lists>, for example gemini/gemini-4-neon-medium, and got {self.model_name!r}.")

    def _build_settings_config(self, model: str | None = None, register_model: bool = True) -> dict[str, Any]:
        """Harbor's settings file for the session, with web access denied, and Widal.Code's status line in a setup with Widal.Code.

        Harbor writes this file just before the session, in place of the one that `widal connect` wrote.
        """
        config = deny_web(super()._build_settings_config(model, register_model=register_model))
        if self._status_line is not None:
            config["statusLine"] = self._status_line
        return config

    async def exec_as_agent(self, environment, command: str, env: dict[str, str] | None = None, cwd: str | None = None, timeout_sec: int | None = None) -> Any:
        """A command as the agent's user. A command that runs the CLI (AGY_COMMAND) gets the setup's variables too.

        The keys still go into the file of keys (KeysInFile, next in the order of the classes).
        """
        if self._agy_env and AGY_COMMAND.search(command or ""):
            env = {**(env or {}), **self._agy_env}
        return await super().exec_as_agent(environment, command, env=env, cwd=cwd, timeout_sec=timeout_sec)

    async def install(self, environment) -> None:
        await self.exec_as_root(environment, command=GITHUB_UNBLOCK)
        try:
            await super().install(environment)
        finally:
            await self.exec_as_root(environment, command=GITHUB_REBLOCK)
        await self.exec_as_agent(environment, command=write_hooks(self._widal["folder"] if self._widal is not None else None, self._agy_env or None))
        if self._agy_env:
            await self.exec_as_agent(environment, command=note_agy_env(self._agy_env))
        await self.exec_as_root(environment, command=SAVE_HOSTS)
        for item in self._spec.get("uploads", []):
            if self._widal is not None and item["to"] == self._widal["folder"]:
                await self._upload_widal(environment, item["from"], item["to"])
            else:
                await environment.upload_dir(item["from"], item["to"])
        for command in self._spec.get("rootInstall", []):
            await self.exec_as_root(environment, command=command)
        for command in self._spec.get("agentInstall", []):
            await self.exec_as_agent(environment, command=command)
        if self._widal is not None:
            await self._connect_widal(environment)

    async def _upload_widal(self, environment, source: str, target: str) -> None:
        """Uploads the files of Widal.Code's checkout that it runs from (WIDAL_APP_FILES), and nothing else of it."""
        await self.exec_as_root(environment, command=f"mkdir -p {shlex.quote(target)}")
        for name in WIDAL_APP_FILES:
            path = Path(source) / name
            if path.is_dir():
                await environment.upload_dir(str(path), f"{target}/{name}")
            elif path.is_file():
                await environment.upload_file(str(path), f"{target}/{name}")

    async def _connect_widal(self, environment) -> None:
        """Sets up Widal.Code in the CLI as `widal connect` does for a person, and checks what it wrote."""
        folder = self._widal["folder"]
        found = await self.exec_as_root(environment, command=NODE_ARCH)
        build = await asyncio.to_thread(cached_node, arch_of(found.stdout or ""))
        await environment.upload_file(str(build), WIDAL_NODE_UPLOAD)
        await self.exec_as_root(environment, command=install_node(folder))
        await self.exec_as_agent(environment, command=connect_widal(folder))
        hooks = await self.exec_as_agent(environment, command=f"cat {HOOKS_FILE}")
        settings = await self.exec_as_agent(environment, command=f"cat {SETTINGS_FILE}")
        self._status_line = status_line_of(hooks.stdout or "", settings.stdout or "", self._widal["hooks"], agy_env=bool(self._agy_env))
        caps = set_caps(folder, self._widal)
        if caps is not None:
            await self.exec_as_agent(environment, command=caps)
            found = await self.exec_as_agent(environment, command=caps_now(folder))
            check_caps(found.stdout or "", self._widal)

    async def run(self, instruction: str, environment, context) -> None:
        """Runs the session, then puts back /etc/hosts as it was before the setup's block of GitHub.

        The step record of each conversation is copied first (COPY_CONVERSATIONS), in a setup with
        Widal.Code also what Widal.Code recorded (COPY_WIDAL_RECORDS), and the file of keys (KEYS_FILE in
        setup_agent.py) is removed, so the verifier's container does not hold it. Each of these runs also
        when the session fails or runs out of time, and a failure here never becomes the trial's error.
        """
        try:
            await super().run(instruction=instruction, environment=environment, context=context)
        finally:
            try:
                await self.exec_as_agent(environment, command=COPY_CONVERSATIONS, timeout_sec=60)
            except Exception as error:  # the note on the trial's tokens then names the missing record
                print(f"Could not copy the records of the conversations: {error}")
            if self._widal is not None:
                try:
                    await self.exec_as_agent(environment, command=COPY_WIDAL_RECORDS, timeout_sec=60)
                except Exception as error:  # what Widal.Code recorded is a note only, and counts in no number
                    print(f"Could not copy what Widal.Code recorded: {error}")
            try:
                await self.exec_as_root(environment, command=RESTORE_HOSTS, timeout_sec=60)
            except Exception as error:  # the verifier then reports the failed download, as before
                print(f"Could not put back /etc/hosts: {error}")
            await self.remove_keys(environment)

    def _compute_cost_from_pricing(self, prompt_tokens, completion_tokens, cached_tokens) -> None:
        """No cost from Harbor's price list: the benchmark prices the tokens itself."""
        return None

    def populate_context_post_run(self, context) -> None:
        """The session's tokens as the CLI reports them itself, or none, and no cost.

        The tokens of the main conversation are those of the session's output. The tokens of every other
        conversation of the session (a subagent) are added from its own step record. A trial whose output
        has no tokens has none.
        """
        super().populate_context_post_run(context)
        totals = self._stream_usage_totals()
        main, subagents = conversations_of(self.logs_dir / self._STREAM_LOG_FILENAME)
        folder = self.logs_dir / CONVERSATIONS
        records = sorted(folder.glob("*.jsonl")) if folder.is_dir() else []
        others = {path.stem: record_tokens(path) for path in records if path.stem != main}
        note = {
            "conversation": main,
            "output": list(totals) if totals else None,
            "others": {name: list(tokens) for name, tokens in others.items()},
            "subagentsWithoutRecord": [name for name in subagents if name not in others],
            "order": ["input with the cache read", "output", "cache read"],
        }
        if totals:
            totals = tuple(totals[i] + sum(tokens[i] for tokens in others.values()) for i in range(3))
        note["trial"] = list(totals) if totals else None
        (self.logs_dir / TOKENS_NOTE).write_text(json.dumps(note, indent=2) + "\n")
        prompt, completion, cached = totals or (None, None, None)
        context.n_input_tokens = prompt
        context.n_output_tokens = completion
        context.n_cache_tokens = cached
        context.cost_usd = None
