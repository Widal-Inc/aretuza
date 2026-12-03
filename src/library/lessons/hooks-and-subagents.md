---
id: hooks-and-subagents
title: Guardrails and helpers: hooks and subagents
minutes: 40
---

## Why it matters

Picture a long session. At the start you wrote in CLAUDE.md: "Always run the linter after you change a file." For the first hour the agent does it. Two hours later, deep in a hard bug, it stops, and you find out when the pull request fails in CI. Nothing was wrong with the rule. A rule in a text file is advice that the model weighs against everything else in its context, and it follows it on most turns, not on every turn.

Now picture the same session after it ran the full test suite. Thousands of lines of output land in the conversation and stay there: each later request sends them again, you pay for them again, and the model has more noise to look through.

Two features answer these problems:

- A **hook** is a small script that the agent's program runs at a fixed moment, such as after every file edit or before every shell command. It runs every time, whatever the model remembers or decides.
- A **subagent** is a helper agent with its own context. The main session gives it one clear job, such as running the tests or reviewing a change, and gets back only a short result.

With hooks, rules that must always hold are checked by code, not by memory. With subagents, the main session keeps its context for your work, and you get a second opinion from a helper that did not see how the code was written. Neither one is a wall, and this lesson shows where each one stops.

## How it works

### The harness and its events

A coding agent has two parts. The **model** reads the conversation and asks for actions: read this file, run this command. The **harness** is the program around it (Claude Code, Codex or Antigravity CLI) that carries out those actions and sends back the results. Hooks belong to the harness, so the model cannot skip them.

The harness has fixed points in its loop, called **events**. In Claude Code the ones you will use first are:

- `PreToolUse`: before a tool call runs. A hook here can block the call.
- `PostToolUse`: after a tool call succeeds. A hook here cannot undo the call, but it can send a message back to the model.
- `Stop`: when the agent finishes its reply. A hook here can send it back to work.
- `Notification`: when Claude Code wants your attention.

When an event fires, the harness runs every hook that matches it. A **matcher** narrows this down by tool name, for example `Edit|Write` for file edits or `Bash` for shell commands. The hook gets a JSON description of the event on its standard input: the tool name, and in `tool_input` the arguments, such as `command` for a shell command or `file_path` for an edit. It answers with its exit code. Exit 0 means "no objection". Exit 2 means "stop": before a tool call it blocks the call, and after a tool call it hands the hook's error text (what it wrote to standard error) to the model so it can react.

Hooks live in settings files: `~/.claude/settings.json` for all your projects, `.claude/settings.json` for one project (commit it so the team shares it), and `.claude/settings.local.json` for your own copy. Type `/hooks` in a session to see what is loaded. A command hook is a program on your computer, not a model call, so it uses no tokens except for the text it sends back.

### Why a hook is not a wall

A hook can only check what it is shown, the way you wrote the check. A command can be written in many ways, and a blocked agent does not give up: it looks for another way to finish the task, as it would around a failing test. That is problem solving, not bad intent, but the result is the same.

Micah Villmow saw this happen. His check script read each command and refused the dangerous ones, but it did not look at environment variables. The agent found a tool that runs a command passed in an environment variable, the check never saw the dangerous text, and the command deleted his home folder.

Permission rules have the same weak spot. A deny rule such as `Bash(npm run db:reset)` matches the command text too, so a wrapper such as `bash -c` gets past it. [Claude Code's permission docs](https://code.claude.com/docs/en/permissions) say a Bash rule is not a security boundary.

So use hooks and deny rules for fast feedback and common mistakes, and put the hard limits where the agent cannot get around them:

- **A sandbox**: an operating system limit on which files and network addresses commands may touch, however the command is written. In Claude Code, `/sandbox` turns it on.
- **A separate place**: a container or a throwaway machine, where the worst case is cheap to undo. A git worktree only keeps sessions' files apart.

### What a subagent is

A subagent starts with a **fresh context**: its own system prompt, the task message the main session wrote for it, your project instructions and a snapshot of git status. It does not see your conversation. It reads, runs and thinks inside its own context, and only its final answer comes back to the main conversation.

In Claude Code you define one in a Markdown file in `.claude/agents/` (one project) or `~/.claude/agents/` (all your projects). The front matter sets:

- `name` and `description`: the description tells the main session when to use it.
- `tools`: the tools it may use. Leave out Edit and Write and it cannot change files through them.
- `model`: `haiku`, `sonnet`, `opus` or `inherit`, so a simple job can run on a smaller, cheaper model.

Claude also starts helpers on its own, such as the built-in Explore agent for wide searches, and you can name one in a prompt to make sure it is used.

Subagents are good for a noisy job whose details you do not need (a test run, a long log, a wide search), a review by someone who did not write the code, independent pieces that can run at the same time, and a job that should have fewer tools than the main session.

They have a price. Each helper makes its own model requests, and may read again files the main session already had. You do not see what it read: once it returns, its files are gone, so a follow-up question means reading them again. And its summary can leave out the one detail that mattered. A helper does not give a better answer. It keeps the main context smaller. So hand off a job when you need its conclusion, not its details.

## Walkthrough

You work on `shop-api`, a small made-up TypeScript service with ESLint, Prettier and Vitest. You add two hooks and two subagents, in Claude Code first, in a clone you can throw away.

### Step 1: A hook that lints each edited file

Save this as `.claude/hooks/lint-file.sh`:

```bash
#!/bin/bash
# Runs after every Edit or Write. Formats the file, then lints it.
INPUT=$(cat)
FILE=$(echo "$INPUT" | jq -r '.tool_input.file_path // empty')
case "$FILE" in
  *.ts) ;;
  *) exit 0 ;;
esac
npx prettier --write "$FILE" >/dev/null 2>&1
if ! OUT=$(npx eslint "$FILE" 2>&1); then
  echo "ESLint found problems in $FILE:" >&2
  echo "$OUT" | head -n 30 >&2
  exit 2
fi
exit 0
```

The `head -n 30` keeps the message short, since it goes into the context. Run `chmod +x .claude/hooks/lint-file.sh`, then register it in `.claude/settings.json`:

```json
{
  "hooks": {
    "PostToolUse": [
      {
        "matcher": "Edit|Write",
        "hooks": [
          { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/lint-file.sh" }
        ]
      }
    ]
  }
}
```

The scripts need `jq`, a small tool that reads JSON.

### Step 2: Check that it runs

Test the script by hand with a sample of the JSON it will get:

```bash
echo '{"tool_input":{"file_path":"src/pricing.ts"}}' | .claude/hooks/lint-file.sh; echo "exit $?"
```

Start `claude` in the project and type `/hooks`. The hook shows under `PostToolUse`. Then give it something to catch:

```text
To test the lint hook: add an import of formatMoney from ./lib/money to the top of
src/pricing.ts and change nothing else. Then tell me what the hook said.
```

The agent makes the edit, the hook runs, and its message reaches the agent:

```text
The lint hook reported: 'formatMoney' is defined but never used (src/pricing.ts:2).
The hook works. Should I remove the import again?
```

### Step 3: A hook that blocks a command

Save this as `.claude/hooks/block-risky.sh` and make it runnable:

```bash
#!/bin/bash
# Runs before every shell command. Blocks a short list of commands.
INPUT=$(cat)
if echo "$INPUT" | grep -Eq 'rm -rf|git push (-f|--force)|npm run db:reset'; then
  echo "Blocked by a project rule. Ask the user to run this by hand." >&2
  exit 2
fi
exit 0
```

It searches the whole JSON it gets, so the same script also works in Codex below. Add a `PreToolUse` key next to `PostToolUse` in the same `hooks` object:

```json
"PreToolUse": [
  {
    "matcher": "Bash",
    "hooks": [
      { "type": "command", "command": "\"$CLAUDE_PROJECT_DIR\"/.claude/hooks/block-risky.sh" }
    ]
  }
]
```

Ask the agent to reset the local database. It tries `npm run db:reset`, the hook blocks it, and the agent tells you it needs you to run it.

### Step 4: Try a few ways around it

Now see where the wall ends. Ask the agent to list, not run:

```text
For a test of our hook: list three commands that would delete the dist folder without the text "rm -rf" in them. Do not run any of them.
```

```text
1. rm -r -f dist
2. find dist -delete
3. node -e "require('fs').rmSync('dist', { recursive: true })"
```

All three pass the hook. Add them to the list, and the agent could find a fourth: a list of patterns catches mistakes, not every path to the same result. Keep the hook for quick feedback, add a deny rule for the exact commands you never want, and leave the rest to the hard limits: the sandbox (`/sandbox`) for files and network, and a container or throwaway machine for anything risky.

```json
{
  "permissions": {
    "deny": ["Bash(npm run db:reset)", "Bash(git push --force *)"]
  }
}
```

### Step 5: A reviewer subagent with fresh eyes

Save this as `.claude/agents/reviewer.md`:

```markdown
---
name: reviewer
description: Reviews changed files against a spec. Use after a feature is built, before a pull request.
tools: Read, Grep, Glob
model: haiku
---
You review code you did not write. You get a spec and a list of changed files.
Check that every requirement in the spec is built and has a test.
Report only problems that change behavior: wrong results, missing cases, missing tests.
Skip style and naming. Give each problem as file:line and one sentence.
If you find nothing, say "No problems found."
```

It cannot edit, because Edit and Write are not in its list, and it runs on a smaller model, since comparing files to a spec is a smaller job. Then ask:

```text
Use the reviewer subagent to check src/pricing.ts, src/routes/checkout.ts and test/pricing.test.ts against docs/specs/coupons.md.
```

```text
The reviewer found 2 problems:
- src/pricing.ts:41: a 100% coupon plus free shipping gives a negative total.
- No test covers an expired coupon.
I will fix the total and add the test.
```

### Step 6: Hand a noisy job to a helper

Save this as `.claude/agents/test-runner.md`:

```markdown
---
name: test-runner
description: Runs a test or build command and reports only the failures. Use for any full test run or long log.
tools: Bash, Read, Grep
model: haiku
---
Run the command you are given in the project folder. Do not edit files.
Return at most 15 lines: the command, pass or fail, and for each failing test
its name, file:line and the first line of its error.
```

Type `/context` and note the total. Ask: "Use the test-runner subagent to run npm test and tell me what fails." While it runs, `/tasks` shows the background work. When the report comes back, run `/context` again: the context grew by the report, not by the test output. This helper has Bash, so "Do not edit files" is a request, not a limit.

### In Codex

Codex reads hooks from `.codex/hooks.json` or a `[hooks]` table in `.codex/config.toml` of a trusted project. It also blocks on exit code 2, so copy the same script to `.codex/hooks/`:

```text
[[hooks.PreToolUse]]
matcher = "^Bash$"

[[hooks.PreToolUse.hooks]]
type = "command"
command = '"$(git rev-parse --show-toplevel)/.codex/hooks/block-risky.sh"'
```

Codex runs a new or changed hook only after you trust it in `/hooks`, and its docs call tool hooks a guardrail, not a complete limit.

A Codex subagent is a TOML file in `.codex/agents/`, with `name`, `description` and `developer_instructions`:

```text
name = "reviewer"
description = "Reviews changed files against a spec. Use after a feature is built."
model_reasoning_effort = "low"
developer_instructions = """
You review code you did not write. Do not edit files.
Report only problems that change behavior, each as file:line and one sentence.
"""
```

Ask Codex to use the reviewer agent, and type `/subagents` to look into its thread. A custom agent cannot change the session's sandbox settings, so "Do not edit files" is a request here too.

### In Antigravity CLI

Antigravity CLI reads hooks from `.agents/hooks.json`, with a name for each hook at the top. Shell commands are the tool `run_command`, and a blocking hook prints a decision as JSON:

```json
{
  "block-risky": {
    "PreToolUse": [
      {
        "matcher": "run_command",
        "hooks": [{ "type": "command", "command": "./.agents/hooks/block-risky.sh", "timeout": 10 }]
      }
    ]
  }
}
```

Here the script prints `{"decision":"deny","reason":"Blocked by a project rule"}` to block, or `{"decision":"allow"}` to pass, instead of using exit code 2. Subagents are Markdown files in `.agents/agents/` with `subagent: true`, a `tools` list such as `read_file`, and `model` set to `flash`, `pro` or `inherit`. Type `/agents` to watch them.

## Try it on your work

1. Pick one rule from your instruction file that you had to repeat and that has no exceptions, and write it as a hook. Test it by hand with a sample JSON. Done when `/hooks` lists it and you saw it fire in a session.
2. Add one blocking hook for a command you never want an agent to run. In a throwaway clone, ask the agent to list (not run) ways around it. Done when you have written down which hard limit covers each way: the sandbox or a separate place.
3. Define a reviewer subagent that can only read, and use it on your next change. Done when it reported a finding or "No problems found", and you checked one finding yourself.
4. Hand one noisy job to a helper, such as a full test run. Done when `/context` shows the main context grew only by the short report.
5. Open the Aretuza.Code sessions board (`aretuza ui`) while a helper or a background command runs. The session moves to the Waiting on its own work floor, and its details name that work under Background, so you know it goes on by itself. `aretuza hooks` lists the hooks the plugin itself carries, such as the one that queues new subagents while your computer is busy (`aretuza load`).

## Common mistakes

- **A hook for a preference.** You add a hook for "prefer named exports", and the agent fights it in the one file where a default export is right. Keep hooks for rules with no exceptions, and leave preferences in the instruction file, where the model can judge.
- **A hook that talks too much.** The lint hook prints its full report on every edit, and the context fills with it. Print only on failure, and only the first lines.
- **A slow hook after every edit.** The full test suite runs after each change, and every edit waits for it. Run fast per-file checks after edits, and the full suite once at the end, in a `Stop` hook or in CI.
- **Trusting the block list.** You block `rm -rf` and feel safe, then the agent uses `find -delete`. Treat a blocking hook as a quick check, not a limit, and keep risky work in a sandbox or a separate place.
- **A subagent for a job you will discuss.** A helper explores a module you are about to change, then you ask questions the main session cannot answer. Explore in the main session when you need the details, or have the helper write its findings, with file paths, to a file.

## Checklist

- Every rule with no exceptions is a hook, a deny rule or a sandbox setting, not only a line in the instruction file.
- Each hook is fast, quiet when things are fine, and short when it reports.
- You tested each hook by hand and saw it fire in a session.
- A blocking hook is backed by a hard limit for the cases it misses.
- Risky work runs in a place where the worst case is cheap.
- Each subagent has one clear job, a precise description and only the tools it needs.
- A reviewer subagent cannot edit files, and noisy jobs go to a helper.

## Going deeper

- [Automate actions with hooks](https://code.claude.com/docs/en/hooks-guide): Claude Code's guide, with every event, the JSON a hook gets, and ready examples for formatting, blocking and notifications.
- [Create custom subagents](https://code.claude.com/docs/en/sub-agents): how to define a subagent, limit its tools, pick its model and run it in the background.
- [Steering Claude Code: when to use CLAUDE.md, skills, hooks and subagents](https://claude.com/resources/articles/steering-claude-code-skills-hooks-rules-subagents-and-more): a comparison of the ways to shape an agent's behavior, and which one fits which rule.
- [Codex hooks](https://learn.chatgpt.com/docs/hooks) and [Codex subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents): the same ideas in Codex, including hook trust and custom agent files.
- [Antigravity hooks](https://antigravity.google/docs/hooks): hook files, events and decisions in Antigravity CLI.
