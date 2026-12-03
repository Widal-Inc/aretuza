---
id: answer-asks
title: Answer what the agent asks
minutes: 35
---

## Why it matters

A coding agent works on its own until it needs something from you, and then it stops. It stops in one of three ways: it asks you a question, it asks for permission to run a command or edit a file, or it finishes its turn and waits for your next message. Nothing moves until you come back, and when you run several sessions at once, these stops pile up faster than you can read them.

How you answer decides what happens next. A short reply such as "yes" or "2" settles this one question, but the agent cannot tell why you chose it. The next similar case brings the same question back, or the agent guesses, and the guess is often wrong. A reply that gives the decision and the reason settles this question and every case like it.

Permission prompts have a problem of their own. When you approve the same harmless command for the tenth time, you stop reading. Anthropic reports that people accept 93 percent of the permission prompts Claude Code shows them ([How we built Claude Code auto mode](https://www.anthropic.com/research/claude-code-auto-mode)). A prompt you approve by habit protects nothing, and the one risky command of the day looks just like the routine ones around it.

Waiting also costs money. A session that sits for hours before you answer pays more for its next turn than one you answer within minutes, for reasons the next section explains.

When you handle stops well, routine commands run without asking, the few prompts left are the ones you want to read, each question gets one clear answer, and answers that come back often move into the repository, where every new session finds them.

## How it works

### Who is asking

Two different parts of the agent can stop you. The model is the language model that reads the conversation and decides what to do. The harness is the program around it, such as Claude Code, Codex or Antigravity CLI (`agy`): it runs the tools the model asks for, keeps the conversation and asks you for permission.

- **A question comes from the model.** It writes the question at the end of its turn, or it uses a question tool. Claude Code has one called `AskUserQuestion`, which shows multiple choice answers and stays open until you answer.
- **A permission prompt comes from the harness.** The model asks for a tool, for example to run `npm test`. Before it runs, the harness checks its rules and its mode. If nothing decides, it asks you.
- **An end of turn is the model handing back control.** It has done what it could and waits for your next message, often with a question or an offer at the end.

The two sources need different fixes. A question means the agent lacks information, so you give it that information in your answer, in your next request, or in the project's instructions. A permission prompt means no rule covers the action, so you write a rule.

### Permission rules

In Claude Code a rule is a tool name with a pattern: `Bash(npm test *)` matches a shell command, `Read(./.env)` matches reading one file, and `Edit` alone matches every edit. Rules come in three lists:

- `allow`: run without asking.
- `ask`: always ask, even in modes that would not.
- `deny`: never run.

Claude Code checks deny first, then ask, then allow, and the first match wins. An allow rule cannot make an exception inside a deny rule. A `*` matches any text, and where you put it matters: `Bash(git diff *)` allows only `git diff` commands, while `Bash(git *)` allows every git command, including `git push` and `git reset --hard`. For a command joined with `&&` or `;`, every part must be allowed on its own.

Rules live in settings files. `.claude/settings.json` in the repository is shared with your team once you commit it. `.claude/settings.local.json` is yours for this repository, and `~/.claude/settings.json` is yours for every project. When a prompt offers "Yes, and don't ask again" and you pick it, Claude Code saves a rule to the local file. The `/permissions` command shows every rule by scope and lets you add or remove them, and `/fewer-permission-prompts` scans your recent sessions for read-only commands you approve often and adds an allow list for them to `.claude/settings.json`.

### Permission modes

A mode changes which actions ask at all. You switch with `Shift+Tab` in a session or start with `claude --permission-mode <mode>`.

- **Manual** (`default` in settings): asks for every edit and every command that is not read-only.
- `acceptEdits`: file edits and common file commands in your working folders run without asking.
- `plan`: reads and plans, changes nothing.
- `auto`: a separate model, called the classifier, reviews each action and blocks the risky ones, such as a force push or a production deploy. Recent versions start new terminal sessions in auto mode when the session can use it. After several blocks it pauses and asks you again (three in a row or twenty in total, per [Choose a permission mode](https://code.claude.com/docs/en/permission-modes)).
- `dontAsk`: refuses anything that would ask. It is meant for scripts and CI.
- `bypassPermissions`: skips the prompts and safety checks. Use it only in a throwaway container or virtual machine.

Deny rules hold in every mode, and an ask rule on a command forces a prompt even in auto mode. So rules still matter when prompts are rare: they are how you say "never" and "always check with me".

### Why waiting costs money

On every turn the harness sends the whole conversation to the model again. To make that cheaper, the provider keeps a prompt cache: the part of the request that has not changed since the last turn is read from the cache and billed at a lower rate. The cache expires after a period with no requests. For Claude Code the main conversation gets about an hour on a subscription within its included usage, and five minutes on an API key, a cloud provider or usage credits ([How Claude Code uses prompt caching](https://code.claude.com/docs/en/prompt-caching)). If you answer after that, the next turn reads the whole conversation at the full rate. For a short conversation this hardly matters. For a long one it is a costly turn. On the one-hour cache, Claude Code may instead compact a long idle session before the cache expires, so you come back to a summary.

### What a good answer contains

A good answer has up to four parts:

1. **The decision.** Which option, or what to do.
2. **The reason, in one sentence.** It lets the agent handle cases you did not list.
3. **The scope.** Only this case, this feature, or always in this repository.
4. **The next step,** when it is not obvious.

The scope also tells you where the answer belongs. An answer that holds "always in this repository" should not live only in one conversation, because each new session starts with no memory of the last one. It belongs in the instruction file that every session reads at the start: `CLAUDE.md` for Claude Code, `AGENTS.md` for Codex and many other agents, and `AGENTS.md` or `GEMINI.md` for Antigravity CLI.

Some questions should not reach you at all. If the agent asks which command runs the tests, tell it where to look this time and add the command to the instruction file, so it never has to ask again.

## Walkthrough

The example uses a made-up TypeScript service called shop-api. Every name, output and number below is made up, including its scripts `npm test` and `npm run lint`.

### Step 1: Start a named session with a clear request

You start Claude Code with a name, so you can find the session later.

```bash
cd shop-api
claude -n discount-codes
```

Then you type the request in one message, with the goal, the files and how to tell when it is done.

```text
Add an optional discountCode field to POST /orders in src/routes/orders.ts.
Valid codes are in the discounts table (src/db/discounts.ts).
Done when the new tests in tests/orders.test.ts pass with npm test.
```

### Step 2: Answer the question with a decision, a reason and a scope

After reading the code, Claude stops with a multiple choice question. It looks roughly like this:

```text
An unknown discount code was sent. What should POST /orders do?
  1. Reject the order with status 400
  2. Ignore the code and charge the full price
```

You could press 1. Instead you pick the row for your own text and type an answer the agent can reuse:

```text
Reject with 400 and the error code INVALID_DISCOUNT. Reason: the checkout page
shows the error next to the field, and charging full price without telling the
customer caused support tickets before. This holds for every endpoint that
takes a discount code, including expired codes.
```

Because you gave the reason and the scope, Claude also treats an expired code as an error without asking a second question, and it uses the same error code in the cart preview endpoint it touches later.

### Step 3: Read the permission prompts and sort them

Your session runs in Manual mode, so Claude Code asks before it runs commands. Over the next minutes it asks to run these:

```text
npm test -- tests/orders.test.ts
npx tsc --noEmit
npm run lint
psql "$DATABASE_URL" -c "DELETE FROM discounts WHERE code LIKE 'TEST%'"
```

The first three are routine checks that you will approve every time. For `npm test` you pick "Yes, and don't ask again", and Claude Code writes a rule to `.claude/settings.local.json`. The fourth one is different: it deletes rows in a database that other people use. You say no and type what to do instead:

```text
No. Never change the shared database by hand. Load test codes from
tests/fixtures/discounts.sql, which the test setup already reads.
```

### Step 4: Write the rules down

After a day you know which prompts are routine. You run `/permissions` to see what "don't ask again" saved, and with your team you write the shared rules into `.claude/settings.json`:

```json
{
  "permissions": {
    "allow": [
      "Bash(npm test *)",
      "Bash(npm run lint)",
      "Bash(npx tsc --noEmit)",
      "Bash(npm run build)"
    ],
    "ask": [
      "Bash(git push *)"
    ],
    "deny": [
      "Bash(psql *)",
      "Read(./.env)"
    ]
  }
}
```

A rule matches the command text that Claude writes, not every way to reach the same program, so the deny rule stops the usual case and is not a wall. For a real wall, keep the database password out of the agent's reach or turn on the sandbox with `/sandbox`.

### Step 5: Answer the end of the turn

Claude finishes and ends its turn with an offer:

```text
Done. The tests pass (output above). Should I also show the discount on the
order confirmation email?
```

Leaving this open means the session waits, and its cache runs out. You answer at once, with a decision and a place to keep the idea:

```text
Not in this change. Add it as one line under "Later" in TODO.md and stop.
```

### Step 6: Move the repeated answer into the repository

The next week, a new session working on gift cards asks the same question about unknown codes. That is your signal. You add the decision to `CLAUDE.md` at the root of the repository, where every session reads it:

```markdown
## Decisions
- An unknown or expired discount or gift card code is an error: respond 400
  with INVALID_DISCOUNT or INVALID_GIFT_CARD. Never charge the full price
  without telling the customer.
- Never change the shared database by hand. Test data comes from tests/fixtures/.
```

From then on, no session asks this question again.

### The same in Codex and Antigravity CLI

**Codex.** `/permissions` in a Codex session chooses what Codex may do without asking, for example the Auto or Read Only preset. From the command line, `--ask-for-approval on-request` lets the model decide when to ask, and `--sandbox workspace-write` lets commands write only inside the project folder. Command rules live in `.rules` files, for example `~/.codex/rules/default.rules`, and adding a command to the allow list in Codex writes there:

```text
prefix_rule(
    pattern = ["npm", "test"],
    decision = "allow",
)
```

An `allow` rule runs the command without asking, even outside the sandbox, so keep it to commands you trust. `decision = "prompt"` asks every time and `decision = "forbidden"` blocks. `codex execpolicy check --pretty --rules ~/.codex/rules/default.rules -- npm test` shows which rule a command matches. Decisions go into `AGENTS.md`.

**Antigravity CLI.** `/permissions` opens the permission manager, and `Shift+Tab` or `--mode` switches between modes such as `accept-edits`, `auto` and `plan`. Rules go into `~/.gemini/antigravity-cli/settings.json` under `permissions`, with `allow`, `ask` and `deny` lists. Deny wins over ask, and ask wins over allow.

```json
{
  "permissions": {
    "allow": ["command(npm test)"]
  }
}
```

Outside auto mode, the `toolPermission` setting picks the baseline: `request-review` (the default) asks before writes, commands, web and MCP tools unless an allow rule covers them, `proceed-in-sandbox` runs sandboxed commands without asking, and `strict` asks before every action, reads included. Decisions go into `AGENTS.md` or `GEMINI.md`.

## Try it on your work

1. Open your last three sessions (`claude --resume` lists them) and write down every question the agent asked you. Mark the ones it could have answered from the repository or from your request. Done when you have the list and know which answers were missing from where.
2. Answer the next question you get with the decision, one sentence of reason and the scope. Done when the agent goes on without asking a follow-up about the same point.
3. For one working day, keep a tally of the permission prompts you approve without reading. Done when you have a list of commands with a count for each.
4. Turn the list into rules: allow the routine commands, add `ask` for anything that pushes, deploys or deletes, and `deny` for what must never run. Use `/permissions` to check them. Done when the next day brings fewer prompts, and the ones left are commands you want to read.
5. Write down every answer you give twice, and add each one to `CLAUDE.md` or `AGENTS.md` as one line with its reason. Done when a fresh session does not ask it.
6. On the Aretuza.Code sessions board, sessions that ask you something stand on the Needs you floor, and the decision board above them lists each thing they need, the most urgent first. Answer from there: Decide opens a small form where you write what you decided, with its reason, and "Log and tell the session" types it into the session's tab after you confirm the text. The decision log keeps every answer, so a question that comes back across sessions is easy to spot, and that question belongs in the instruction file. The Library's practice cards also point at a session with many open asks, and Did I do it? checks whether you answered it or closed it.

Done for the whole exercise looks like this: fewer prompts than last week, no prompt you approve without reading, and an instruction file that answers the questions you used to get.

## Common mistakes

- **One-word answers.** You reply "yes" or "2", and the agent asks again the next time the case changes a little. The fix: add the reason and the scope, one sentence each.
- **Approving by reflex.** You press Enter on every prompt, and one day it is a `git push --force` or a delete. The fix: allow the routine commands with rules, so the prompts that remain are rare enough to read.
- **Rules that are too broad.** `Bash(git *)` or `Bash(npm *)` stops the prompts but also allows `git reset --hard` and `npm publish`. The fix: put the `*` after the subcommand, as in `Bash(git diff *)` or `Bash(npm test *)`, and keep an `ask` rule for push.
- **Answers that stay in the chat.** You explain the same decision in every new session. The fix: one line in `CLAUDE.md` or `AGENTS.md`, with the reason.
- **Turning off all checks to stop the prompts.** You start every session with `--dangerously-skip-permissions` on your own laptop. The fix: use auto mode or allow rules for routine work, and keep bypass for a throwaway container.
- **Leaving a waiting session for hours.** You come back after lunch, and the first turn of a long session pays the full rate because the cache expired, or the session was compacted while it waited. The fix: check waiting sessions in short rounds, and close the ones whose job is done.

## Checklist

- Every answer you give has a decision and a reason.
- You say whether an answer holds for this case only or always.
- Routine checks such as tests, lint and type checks run without a prompt.
- Push, deploy and delete commands still ask, or are denied.
- No allow rule uses a bare `*` on a whole program such as git or npm.
- An answer you gave twice is now a line in the instruction file.
- No session waits for you longer than you meant it to.

## Going deeper

- [Choose a permission mode](https://code.claude.com/docs/en/permission-modes): what each Claude Code mode allows, how auto mode decides, and when it goes back to asking.
- [Configure permissions](https://code.claude.com/docs/en/permissions): the exact rule syntax, where the `*` goes, and how compound commands are matched.
- [How we built Claude Code auto mode](https://www.anthropic.com/research/claude-code-auto-mode): why prompts that people approve by habit protect little, and how a classifier can take over the routine ones.
- [Codex rules](https://learn.chatgpt.com/docs/agent-configuration/rules): how Codex allows, asks for or forbids commands with `prefix_rule`, and how to test a rule.
- [Antigravity agent permissions](https://antigravity.google/docs/permissions): the allow, ask and deny lists and the `toolPermission` presets of Antigravity CLI.
- [Best practices for Claude Code](https://code.claude.com/docs/en/best-practices): when a rule belongs in `CLAUDE.md`, in a permission rule or in a hook.
