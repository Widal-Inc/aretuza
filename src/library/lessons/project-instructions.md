---
id: project-instructions
title: Teach the repo: CLAUDE.md and AGENTS.md
minutes: 35
---

## Why it matters

Every session starts with no memory of your project. It does not know that you use `pnpm` and not `npm`, that money is stored in cents, that migrations which already ran must never be edited, or that one command checks everything before a commit. So you tell it, again, in every session. When you forget to tell it, it guesses, and it guesses the common way, which is often not your way.

A project instruction file fixes this. It is a short Markdown file at the root of the repository that the agent reads at the start of every session: `CLAUDE.md` for Claude Code, and `AGENTS.md` for Codex, Antigravity CLI and many other agents. Write a correction there once and every session, and every teammate's session, starts with it.

The file has a cost, and a bloated file fails in its own way. Every line is sent to the model in every request of every session, so a long file costs tokens all day. Worse, a model follows only so many instructions well, so a file of several hundred lines of advice gets partly ignored, and you cannot tell which part. The work is to keep the file short, exact and true.

## How it works

### Which file each agent reads

- **Claude Code** reads `CLAUDE.md` (or `.claude/CLAUDE.md`) from the folder where you start it and every folder above it, at launch. A `CLAUDE.md` in a subfolder loads later, when the agent first reads or edits a file in that folder. Your personal file `~/.claude/CLAUDE.md` applies to all your projects, and `CLAUDE.local.md` holds your private notes for one project (add it to `.gitignore`). Recent versions also read `AGENTS.md` when the repository has no `CLAUDE.md`.
- **Codex** reads `~/.codex/AGENTS.md` for you, then an `AGENTS.md` in each folder from the project root down to where you started it. Files closer to your folder come later, so they win. It stops adding files at a size limit set by `project_doc_max_bytes` (the [Codex docs](https://learn.chatgpt.com/docs/agent-configuration/agents-md) give the default as 32 KiB).
- **Antigravity CLI** reads `AGENTS.md` and `GEMINI.md` in the workspace and its parent folders, rule files in `.agents/rules/`, and global rules under `~/.gemini/`. It combines all of them.

If your team uses more than one agent, keep one source. Write the rules in `AGENTS.md`, and put a `CLAUDE.md` next to it that holds a single line, `@AGENTS.md`. In Claude Code, `@path` imports a file: its text loads as if it were written there.

### How the file reaches the model

At the start of a session the agent puts the file's text into the context, next to its own built-in instructions and before your first message. It stays there for the whole session and is sent again with every request. The prompt cache makes the repeated part cheap, but it still takes room in the context window, and it is still something the model must weigh on every turn.

Two practical results follow. First, an edit to `CLAUDE.md` does not change a session that is already running: Claude Code reads the file at session start and again after `/clear` or `/compact`. To test a change, start a new session. Second, the project root file survives compaction: when a long session is summarized, Claude Code reads the root `CLAUDE.md` from disk again, so rules there are not lost the way chat instructions are.

### Why short wins

A model can follow only a limited number of separate instructions well. HumanLayer's article on [writing a good CLAUDE.md](https://www.hlyr.dev/blog/writing-a-good-claude-md) estimates that frontier models follow about 150 to 200 instructions with reasonable consistency, and counts about 50 already in Claude Code's own system prompt. Anthropic's [memory docs](https://code.claude.com/docs/en/memory) advise a target of under 200 lines per `CLAUDE.md`, because longer files use more context and are followed less well. Imports organize a long file but do not make it cheaper, because imported files load in full.

So the file is a map, not a manual. It holds what the agent needs in nearly every session and points to the rest. Detail that matters only for one part of the code goes into a file the agent reads when it works there: a subfolder `CLAUDE.md`, or in Claude Code a rule in `.claude/rules/` with a `paths:` field, which loads only when the agent touches a matching file.

### What belongs in the file

- **A short map.** One or two lines on what the project is, and where the main parts live.
- **Exact commands.** How to install, run, test, and the one check to run after every change. Write the real command, such as `pnpm check`, not "run the tests".
- **Rules that differ from the default.** The things an agent gets wrong in your code, such as money in integer cents, or a logger instead of `console.log`.
- **Pointers.** Where the longer docs are, each with one line on when to read it.
- **Safety lines.** Never commit secrets, never edit applied migrations. These also need enforcement, see below.

Leave out what a formatter or linter fixes on its own, general advice such as "write clean code", code snippets (they go stale), and notes for one task. One exception from practice: a rule that a linter already enforces can still earn a line if the agent breaks it often, because following it the first time saves a failed check and a retry.

### Instructions are context, not enforcement

The Claude Code docs say it directly: `CLAUDE.md` is context, not enforced configuration. In a long session the model can drift from what the file says, and a confused model can still run a command the file forbids. A rule that must never break needs a second layer that the agent cannot argue with: a permission rule that denies the action, or a hook, a script that Claude Code runs before a tool call and that can block it. Keep the line in the file too, so the agent does not waste a turn trying.

## Walkthrough

The example uses a made-up TypeScript service called shop-api. Nothing here comes from a real project.

### Step 1: See what loads today

In a fresh session in the repository, run `/memory` to see the instruction files and open them, and `/context all` to see which ones loaded (under Memory files) and how much of the context window they and everything else take before you type a word. Today shop-api has a 340 line `CLAUDE.md` that someone generated months ago. Half of it explains Express routing in general.

### Step 2: Collect the corrections you keep repeating

Look back over a week of sessions and write down every correction you gave twice. For shop-api the list is:

```text
- Use pnpm, not npm.
- Run pnpm check before you say you are done.
- Money is integer cents. Never floats.
- Never edit a migration that already ran; add a new one.
- Use src/lib/log.ts, not console.log.
- API errors use { error: { code, message } }.
```

These six lines carry more value than the 340 lines you have now.

### Step 3: Write AGENTS.md and point CLAUDE.md at it

```markdown
# shop-api

Order and cart API for the web shop. TypeScript, Express, Postgres.

## Commands
- Install: pnpm install
- Run locally: pnpm dev (needs Docker for Postgres: pnpm db:up)
- After every change: pnpm check (lint, types, tests)
- One test file: pnpm test test/cart.test.ts

## Map
- src/routes/: HTTP routes, one file per resource
- src/services/: business logic, no HTTP here
- db/migrations/: SQL migrations, applied in order

## Rules
- Money is integer cents everywhere. Never floats or decimals.
- Log with src/lib/log.ts, never console.log.
- API errors use { error: { code, message } }; codes are UPPER_SNAKE.
- Never edit a migration that already ran. Add a new one.
- Never commit .env or any key.
- Never push. A person pushes after review.

## More
- docs/api-style.md: read before adding or changing a route.
- docs/specs/: one spec per feature; read the one for your task.
- docs/testing.md: test data and the local database.
```

Then `CLAUDE.md` holds one line:

```markdown
@AGENTS.md
```

The file has 27 lines. It states the commands exactly, says only what differs from the common default, and points to three longer documents instead of copying them.

### Step 4: Move part-specific rules out of the root

The rules about writing SQL matter only when the agent works on migrations, so they move to `.claude/rules/migrations.md`:

```markdown
---
paths:
  - "db/migrations/**"
---

- File names: NNNN_short_name.sql, next free number.
- Every migration has a matching down section.
- Add an index for every new foreign key.
```

This rule loads only when the agent reads or edits a file under `db/migrations/`. Only Claude Code reads `.claude/rules/`. Antigravity CLI has its own form, a file in `.agents/rules/` with `trigger: glob`. Codex has no rule that loads per file, so for Codex you add one pointer line to `AGENTS.md`: "Before you change db/migrations/, read .claude/rules/migrations.md."

### Step 5: Enforce the rules that must never break

Two rules must hold even if the model drifts: the agent never reads the keys in `.env`, and it never pushes. You add them to `.claude/settings.json`, the project settings file that the team shares through git:

```json
{
  "permissions": {
    "deny": [
      "Read(./.env)",
      "Bash(git push *)"
    ]
  }
}
```

Claude Code checks deny rules before anything else, so the agent can no longer read `.env` with its file tools or run `git push`. A rule matches the command as it is written, so a push written another way, such as `git -C . push`, still needs a hook. For the rule on applied migrations, a `PreToolUse` hook is the better tool: a small script that runs before every edit and blocks one to an applied migration, with a message that tells the agent to add a new migration instead. The lesson on hooks and subagents shows how to write and test a blocking hook.

### Step 6: Test it in a new session

The running session still has the old file, so you start a new one with `claude` and give a task that touches the rules:

```text
Add an optional note field to orders, up to 500 characters.
```

You watch for three things: does it add a new migration instead of editing an old one, does it use the error format from the file, and does it run `pnpm check` before it says it is done. It does all three. Then you ask a question that only the file can answer:

```text
Where do API style rules live, and when should you read them?
```

```text
In docs/api-style.md. AGENTS.md says to read it before adding or
changing a route.
```

To find rules that contradict each other or name commands that no longer exist, you can also run `/doctor prompt-audit`, which reports problems and changes nothing until you ask.

### The same with Codex and Antigravity CLI

Codex reads the same `AGENTS.md` without any extra file. To check what it loaded, the Codex docs suggest a one-shot run:

```bash
codex --ask-for-approval never "Summarize the current instructions."
```

Inside Codex, `/init` writes a first `AGENTS.md` for a project that has none, and `/status` shows the session settings and token use. Antigravity CLI reads `AGENTS.md` too, so `agy` needs nothing more. Its own rule files go in `.agents/rules/`, and each one starts with front matter that says when it applies (always, for matching files, by the model's choice, or by hand, which the CLI does not support); the [Antigravity rules page](https://antigravity.google/docs/rules) lists the exact values.

A note on generated files: Claude Code's `/init` and Codex's `/init` both write a first draft from your code. A draft can help you start, but read every line and cut what the agent could find by itself. A generated file that nobody read is how shop-api got its 340 lines.

## Try it on your work

1. Open the instruction file of one repository you work in every day, or create one. Name one person who owns it and deletes rules. Done when the file has an owner and is under 200 lines.
2. Add the exact commands to install, run and test the project, and the one check to run after every change. Done when a new teammate could run them by copying.
3. Watch the decision board on the Aretuza.Code sessions board over a week: a question that comes back across sessions belongs in the repository's instruction file. The decision log keeps every answer you gave, so you can read back which ones repeat. Done when the repeated answers are rules in the file.
4. Cut every line that makes no difference to how the agent works, and replace long sections with a pointer to a doc. Done when each remaining line is something you have seen an agent get wrong, or a command it needs.
5. Pick the one rule that must never break and enforce it with a permission rule or a hook. Done when the agent is blocked if it tries.
6. Start a new session and give it a task that touches your rules, without repeating them. Done when it follows them without being told.

## Common mistakes

- **The manual.** The file explains the framework, the history of the project and every style choice, and runs to hundreds of lines. Rules get skipped, and you pay for every line in every request. Fix: keep what the agent needs nearly every session, and move the rest into docs that the file points to.
- **A generated file nobody read.** `/init` wrote it, it was committed as it was, and half of it repeats what the agent finds by reading the code. Fix: read every line; keep only commands, rules that differ from the default, and pointers.
- **"Never" only in the file.** The file says "never push to main", and one evening a long session pushes anyway. Fix: enforce it with a deny rule or a hook, and keep the line in the file as well.
- **Two files that disagree.** `CLAUDE.md` says `npm` and `AGENTS.md` says `pnpm`, and the agent picks one. Fix: one source of truth, `AGENTS.md`, with `@AGENTS.md` in `CLAUDE.md`.
- **Personal taste in the team file.** "Answer briefly" or your own test database URL sits in the shared file. Fix: personal preferences go into `~/.claude/CLAUDE.md`, and private project notes into `CLAUDE.local.md`.
- **Stale commands.** The test command changed months ago, and every session runs the old one first, fails, and works around it. Fix: give the file an owner, and update it in the same pull request that changes a command.

## Checklist

- The file is under 200 lines and has a named owner.
- It lists the exact commands to install, run and test, and the one check after every change.
- Each rule is something an agent got wrong at least once.
- Long detail lives in docs, and the file points to them with one line each.
- One source of truth: `AGENTS.md`, imported by `CLAUDE.md` if you use both.
- Rules that must never break are also enforced by a permission rule or a hook.
- A new session follows the rules without being reminded.

## Going deeper

- [How Claude remembers your project](https://code.claude.com/docs/en/memory): where `CLAUDE.md` files load from, imports, `.claude/rules/` with `paths:`, how `AGENTS.md` is read, and how to write instructions that are followed.
- [AGENTS.md](https://agents.md): the open format that many coding agents read, with examples of what to put in the file.
- [Writing a good CLAUDE.md](https://www.hlyr.dev/blog/writing-a-good-claude-md) by HumanLayer: why fewer instructions work better, the instruction budget, and keeping task detail in separate files.
- [Custom instructions with AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md) in the Codex docs: the order in which Codex finds and combines files, overrides, and the size limit.
- [Configure permissions](https://code.claude.com/docs/en/permissions): the allow, ask and deny rules that enforce what an instruction file can only ask for.
- [Effective context engineering for AI agents](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) by Anthropic: why the context window is a limited budget and how standing instructions fit into it.
