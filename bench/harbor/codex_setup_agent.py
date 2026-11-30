"""OpenAI's Codex with one setup of the Widal.Code benchmark, as an agent for Harbor.

Harbor's own Codex agent installs Codex in the task's container and runs one session. This agent
reads a setup from the same file of setups as setup_agent.py and adds what a Codex session can take
from it, so that a Codex trial runs under the same rules as a Claude Code trial:

- "rootInstall" and "agentInstall": shell commands run once before the session. The benchmark's
  setups use them to block GitHub in the container (the task's repository is public there, and its
  fix with it) and to write a check that the block holds to /logs/agent/network-check.txt;
- "uploads": folders uploaded into the container;
- "env": variables for the session;
- "effort": Codex's reasoning effort: low, medium, high, xhigh, max or ultra (see CODEX_EFFORTS);
- "beforeSession": shell commands run as the agent's user just before the session, after Harbor has
  written Codex's settings file ($CODEX_HOME/config.toml) for it. Harbor writes that file anew at the
  start of each session, so a change to Codex's settings made by "rootInstall" or "agentInstall" would
  be lost. The Widal.Code setups run "widal connect" here, which sets Widal.Code's cap on tool output in
  that file. A command that fails ends the trial before the session starts, so it spends nothing.

Two notes record what a session started with, next to its output: /logs/agent/before-session.txt holds each
command of "beforeSession" and what it printed, and /logs/agent/codex-config-at-start.toml is a copy of
Codex's settings file as the session starts. Both notes are written for every setup, the plain baseline
too, so that a stage can check that the Widal.Code setup had its cap and the baseline did not.

Web search is off, as in the Claude Code setups, whose list of tools has no web tool.

A setup for Codex may not carry a field that only Claude Code reads ("settings", "allowedTools",
"appendSystemPrompt", "pluginDirs", "budget", "fastMode"): the run would then differ from what the
file of setups says. Codex has no limit on the spend of one session, so the stage's cap is the limit.

    harbor run -d <set> -m openai/gpt-6.2-sol \\
      -a bench.harbor.codex_setup_agent:CodexSetupAgent --ak setups=<file> --ak setup=openai-sol

The agent also keeps the API key off the command line, as setup_agent.py does and with the same code
(KeysInFile there). Harbor's Codex agent finds OPENAI_API_KEY, or else CODEX_API_KEY, in the environment
of the Harbor process, and gives it to its commands as a variable. This agent writes that variable to a
file in the container instead, and removes the file when the session ends.

So give the key in the environment of the Harbor command, and never with Harbor's --ae. Harbor adds the
variables of --ae to the command line of every command in the container, after this agent has seen the
command, so a key given that way stays on the command lines.
"""

from __future__ import annotations

import shlex
from pathlib import Path
from typing import Any

from harbor.agents.installed.codex import Codex, CodexOptions
from pydantic import Field

from bench.harbor.setup_agent import EFFORTS, KeysInFile, load_setup

CLAUDE_ONLY = ("settings", "allowedTools", "appendSystemPrompt", "pluginDirs", "budget", "fastMode")

# The effort levels of a Codex setup. Codex 0.171.0 lists six levels for gpt-6.2-sol and gpt-6.2-astra
# (codex-rs/models-manager/models.json): low, which is their default, medium, high, xhigh, max and ultra.
# "ultra" is a level of Codex, not of the API: Codex sends the model's level for work with subagents
# (xhigh for both models) and tells the model that it may hand parts of the task to subagents of its own
# (resolve_reasoning_effort in codex-rs/protocol/src/openai_models/reasoning_effort.rs, and
# codex-rs/core/src/session/multi_agents.rs).
CODEX_EFFORTS = EFFORTS | {"ultra"}

# The levels that Harbor's Codex agent takes as its option "reasoning_effort", which it passes to Codex as
# `-c model_reasoning_effort=<level>`. Harbor 0.27.0 refuses "ultra" there, so this agent writes that level
# into Codex's settings file instead, where Codex reads it in the same way.
HARBOR_EFFORTS = {"low", "medium", "high", "xhigh", "max"}

# Codex's folder in the container, as Harbor's Codex agent makes it for a session (CODEX_HOME), and its
# settings file there.
CODEX_HOME = "/installed-agent/codex-home"
CODEX_CONFIG = f"{CODEX_HOME}/config.toml"

# The two notes on how a session started (see the top of this file).
BEFORE_SESSION_NOTE = "/logs/agent/before-session.txt"
CONFIG_NOTE = "/logs/agent/codex-config-at-start.toml"
COPY_CONFIG = f"cp {CODEX_CONFIG} {CONFIG_NOTE}"

# Harbor's Codex install puts Node.js in nvm's folder, and its session loads it from there first. A command
# of "beforeSession" does the same, so that it finds the same Node.js.
LOAD_NVM = "if [ -s ~/.nvm/nvm.sh ]; then . ~/.nvm/nvm.sh; fi; "


def codex_setup(setups: str | Path, setup: str) -> dict[str, Any]:
    """The setup for a Codex session, checked: no field that only Claude Code or the Antigravity agent reads."""
    spec = load_setup(setups, setup, efforts=CODEX_EFFORTS)
    extra = [key for key in (*CLAUDE_ONLY, "widalCode") if key in spec]
    if extra:
        raise ValueError(f"The setup {setup!r} is run by Codex, which does not read {', '.join(extra)}.")
    return spec


def codex_options_of(spec: dict[str, Any]) -> dict[str, Any]:
    """The options of Harbor's Codex agent that a setup sets."""
    options: dict[str, Any] = {"web_search": "disabled"}
    if spec.get("effort") in HARBOR_EFFORTS:
        options["reasoning_effort"] = spec["effort"]
    return options


def before_session_command(command: str) -> str:
    """A command of "beforeSession" as it runs: with nvm's Node.js, noted with its output, and with its own exit code."""
    return f"{LOAD_NVM}printf '%s\\n' {shlex.quote('$ ' + command)} >> {BEFORE_SESSION_NOTE}; ( {command} ) >> {BEFORE_SESSION_NOTE} 2>&1"


class CodexSetupAgentOptions(CodexOptions):
    """Harbor checks every agent option against this schema before it starts a trial."""

    setups: str | None = Field(default=None, description="The file of setups.")
    setup: str | None = Field(default=None, description="The id of the setup in that file.")


NVM_LINK = (
    'if [ -n "${XDG_CONFIG_HOME:-}" ] && [ ! -e "$HOME/.nvm" ]; then'
    ' mkdir -p "$XDG_CONFIG_HOME/nvm" && ln -s "$XDG_CONFIG_HOME/nvm" "$HOME/.nvm"; fi'
)

# Some task images (SWE-bench Pro) block GitHub in /etc/hosts when the container starts, so that the
# agent cannot fetch the task's fix. Harbor's Codex install fetches nvm from GitHub, so it fails there.
# The block is taken out for the install only and put back right after it, before the session starts
# (and the setup's own block of GitHub runs after that).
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
# The image's own block (SWE-bench Pro) stays, as in the oracle check. The file is written in place,
# because Docker mounts it into the container and `sed -i` cannot replace it.
HOSTS_BEFORE_SETUP = "/var/tmp/.hosts-before-setup"
SAVE_HOSTS = f"cp /etc/hosts {HOSTS_BEFORE_SETUP}"
RESTORE_HOSTS = f"if [ -f {HOSTS_BEFORE_SETUP} ]; then cat {HOSTS_BEFORE_SETUP} > /etc/hosts && rm -f {HOSTS_BEFORE_SETUP}; fi"


class CodexSetupAgent(KeysInFile, Codex):
    """Harbor's Codex agent with one setup of the benchmark on top."""

    options_model = CodexSetupAgentOptions

    def __init__(self, *args: Any, **kwargs: Any):
        setups, setup = kwargs.get("setups"), kwargs.get("setup")
        if not setups or not setup:
            raise ValueError("CodexSetupAgent needs --ak setups=<file of setups> and --ak setup=<id>.")
        self._spec = codex_setup(setups, setup)
        for key, value in codex_options_of(self._spec).items():
            kwargs.setdefault(key, value)
        super().__init__(*args, **kwargs)
        self._resolved_env_vars.update(self._spec.get("env", {}))

    async def install(self, environment) -> None:
        # Harbor's Codex install loads nvm from $HOME/.nvm, but nvm's installer puts it in
        # $XDG_CONFIG_HOME/nvm when that is set, as in some task images: the install then fails before
        # the agent starts. A link from $HOME/.nvm to that folder makes both agree.
        await self.exec_as_agent(environment, command=NVM_LINK)
        await self.exec_as_root(environment, command=GITHUB_UNBLOCK)
        try:
            await super().install(environment)
        finally:
            await self.exec_as_root(environment, command=GITHUB_REBLOCK)
        await self.exec_as_root(environment, command=SAVE_HOSTS)
        for item in self._spec.get("uploads", []):
            await environment.upload_dir(item["from"], item["to"])
        for command in self._spec.get("rootInstall", []):
            await self.exec_as_root(environment, command=command)
        for command in self._spec.get("agentInstall", []):
            await self.exec_as_agent(environment, command=command)

    def _build_effective_config(self, openai_base_url: str | None = None) -> dict[str, Any]:
        """Harbor's settings for Codex, with the effort level "ultra" written in when the setup asks for it."""
        config = super()._build_effective_config(openai_base_url)
        if self._spec.get("effort") == "ultra":
            config["model_reasoning_effort"] = "ultra"
        return config

    async def _upload_effective_config(self, environment, config: dict[str, Any], remote_path: str) -> None:
        """Harbor writes Codex's settings file for the session. Then the setup's "beforeSession" runs, and the notes are written.

        Harbor's Codex agent calls this in run(), after it made Codex's folder and before it signs Codex in
        and starts the session. The commands get Codex's folder as CODEX_HOME, and no key.
        """
        await super()._upload_effective_config(environment, config, remote_path)
        if remote_path != CODEX_CONFIG:
            return
        home = {"CODEX_HOME": CODEX_HOME}
        await self.exec_as_agent(environment, command=f": > {BEFORE_SESSION_NOTE}", env=home)
        for command in self._spec.get("beforeSession", []):
            await self.exec_as_agent(environment, command=before_session_command(command), env=home)
        await self.exec_as_agent(environment, command=COPY_CONFIG, env=home)

    async def run(self, instruction: str, environment, context) -> None:
        """Runs the session, then puts back /etc/hosts as it was before the setup's block of GitHub.

        The file of keys (KEYS_FILE in setup_agent.py) is removed then too, so the verifier's container
        does not hold it. Both run also when the session fails or runs out of time, and a failure here
        never becomes the trial's error.
        """
        try:
            await super().run(instruction=instruction, environment=environment, context=context)
        finally:
            try:
                await self.exec_as_root(environment, command=RESTORE_HOSTS, timeout_sec=60)
            except Exception as error:  # the verifier then reports the failed download, as before
                print(f"Could not put back /etc/hosts: {error}")
            await self.remove_keys(environment)
