---
id: cost-per-outcome
title: Measure cost per outcome
minutes: 40
---

## Why it matters

Agent work costs real money. Anthropic reports that across enterprise deployments Claude Code averages around $13 per developer per active day, with 90% of users below $30 per active day ([Manage costs](https://code.claude.com/docs/en/costs)). That is enough for someone to ask whether it pays off, and token counts cannot answer that question. A session that used two million tokens may have shipped a feature. A session that used two hundred thousand may have produced nothing anyone kept.

Here is the trap in made-up numbers. Ana spends $40 in a week and merges five pull requests, none reverted. Ben spends $12 and merges one, which is reverted two days later. Look only at spend and Ben looks careful while Ana looks wasteful. Look at cost per merged pull request and Ana pays $8 for work that stayed, while Ben paid $12 for work that did not.

The second reason to measure carefully is that most savings do not come from spending less on useful work. They come from waste the agent creates on its own: a conversation that grew too long, a cache that expired, tools loaded that nobody used, or the largest model doing work a smaller one does as well. That waste is invisible in a total. Teams that skip this step reach for limits, people work around the limits, and the waste stays.

Measuring cost per outcome changes the conversation from "spend less" to "what did each dollar buy, and where did dollars buy nothing".

## How it works

### An outcome and a quality signal

An **outcome** is a unit of finished work that someone wanted: a merged pull request, a fixed bug, a finished review. **Cost per outcome** is the spend over a period divided by the outcomes in that period. Pick one that fits your team and keep it for a while, so the numbers compare week to week.

An outcome alone can mislead, even by accident. Split one change into five pull requests and the cost per pull request drops while nothing improves. So always put a **quality signal** next to it: how often changes are reverted, how many need a follow-up fix within a week, or how many bugs are found later in code that agents wrote. A cheaper change that has to be fixed or reverted later is not a saving.

### Where the money goes

Each time the agent takes a step, the harness sends the model everything again: the system prompt, the tool definitions, your `CLAUDE.md`, and the whole conversation so far, plus the new message. You pay for the tokens it reads (input), the tokens it writes (output, including its thinking), and for storing and reading the cache.

The **prompt cache** keeps the start of that request on the provider's side, so the next request reads it at a lower rate instead of processing it again. The match is exact from the start: anything that changes the beginning, such as switching models, connecting a new tool server, or compacting the conversation, forces a full, more expensive request. The cache also expires after a gap with no requests. According to the [prompt caching docs](https://code.claude.com/docs/en/prompt-caching), Claude Code asks for a one-hour lifetime for the main conversation on a subscription within plan usage, and five minutes with an API key or a cloud provider, unless you set it yourself.

From that, the usual kinds of waste follow:

- **Long context.** A one-line question in a session that has run all day still pays to read the whole day.
- **Missed caches.** The first message after a break longer than the cache lifetime, or after a model switch, pays full price for everything.
- **Too many tools.** Tool definitions sit in every request. Cloudflare measured 52 tools taking about 9,400 tokens of context before any work began, and cut that to about 600 by exposing them through two tools instead ([Cloudflare](https://blog.cloudflare.com/enterprise-mcp)). Claude Code now defers MCP tool definitions by default, but command line tools such as `gh` that the model already knows still cost nothing to list.
- **Too large a model or too much effort.** Renaming a variable does not need the strongest model thinking at its highest effort.
- **Loops and background work.** Scheduled loops, check-ins and subagents each send their own requests, sometimes while you are away.

### Plan with a strong model, build with a cheaper one

A common fix is to split the work by model. Planning, which means reading a lot of code and choosing an approach, benefits from the strongest model. Once a good plan exists, carrying it out (editing files, running tests, fixing small failures) needs less. Dex Horthy makes this point about his own setup. In Claude Code the `opusplan` model setting does it for you: it uses Opus while you are in plan mode and Sonnet once you approve the plan. Each switch starts a fresh cache, so switch at the boundary between planning and building, not back and forth. You can also give a subagent its own smaller model in its definition file.

### Where to see the numbers

- **`/usage`** (also `/cost`) in Claude Code shows the session's estimated cost, tokens by model and a `Prompt cache (main)` line with the share of input read from cache and the number of misses. On subscription plans it also lists what took most of your recent usage, with recommendations; press `f` to have Claude Code apply the ones it can.
- **`/context`** shows what fills the context window right now, as a grid.
- **`claude -p --output-format json`** returns `total_cost_usd` for each scripted run.
- **OpenTelemetry**: with `CLAUDE_CODE_ENABLE_TELEMETRY=1` and an exporter configured, Claude Code exports metrics such as `claude_code.cost.usage`, `claude_code.token.usage` and `claude_code.pull_request.count` to your own dashboards ([Monitoring](https://code.claude.com/docs/en/monitoring-usage)).

On a subscription the dollar figure is an estimate at list price, not your bill. It still works for comparing sessions, people and weeks.

### Fix waste first, and set honest goals

Limits treat the symptom. Remove waste first, then decide whether you still need a limit. Be honest about what to expect, too: Dex Horthy's advice is to reach a steady two to three times more output before you chase ten. And let people see their own spend while they work, in the status line or on a board, so they can change their habits on the spot instead of hearing about it at the end of the month.

## Walkthrough

The example is a made-up team of three working on a TypeScript service called shop-api. All numbers below are made up for the example.

### Step 1: Pick the outcome and count it

The team picks merged pull requests, with reverts as the quality signal. For last week:

```bash
gh pr list --state merged --search "merged:>=2026-11-23" --json number,title,author --limit 100
git log --since=2026-11-23 --oneline --grep="^Revert"
```

The first command lists 14 merged pull requests. The second finds 1 revert.

### Step 2: Get the spend and divide

Each person reads the week's spend from where their account reports it: the Console or plan analytics for the team, or the OpenTelemetry dashboard if you export metrics. The team spent $168. That makes $12 per merged pull request, with 1 revert in 14. Write both numbers down; they are your baseline.

### Step 3: Find the most expensive session and name the reason

One session stands out at $41. You open it and run:

```text
/usage
```

```text
Estimated cost:        $41.20
Prompt cache (main):   212 requests · 71% of input tokens from cache · 19 misses
```

Then `/context` shows the conversation at about 290,000 tokens. Reading the transcript explains it: one session ran from morning to evening across four unrelated tasks, on the strongest model at high effort, and was left idle over lunch and two meetings. So the reasons are long context, cache misses after breaks, and a model larger than renames and small fixes need. Before you change anything, look at what the session produced: two of the week's merged pull requests came from it, so the problem is the waste, not the work.

### Step 4: Remove the waste

The team agrees on four habits:

```text
/rename orders-pagination
/clear
```

Name a session, then clear it when the next task is unrelated, so the old context stops riding along. Run `/compact` at natural breaks in one long task instead of letting it grow. Turn off MCP servers nobody used this week with `/mcp`. And move the long "how we do database migrations" section from `CLAUDE.md` into a skill, so it loads only when needed. On a subscription, `/usage` lists the same kinds of recommendations for your own sessions.

### Step 5: Plan with a strong model, build with a cheaper one

For the next feature, start with:

```text
/model opusplan
/plan add cursor pagination to GET /orders, keeping the response shape
```

Opus reads the code and writes the plan. You read it, correct one step, and approve. From there the work runs on Sonnet. For larger jobs, add a subagent at `.claude/agents/implementer.md` that always uses a cheaper model:

```markdown
---
name: implementer
description: Carries out one approved plan step and runs the tests after it.
tools: Read, Edit, Write, Bash, Grep, Glob
model: sonnet
---
Carry out exactly the plan step you are given. Run `npm test` after the
change. Report the files you changed and the test result. Do not change
the plan; if a step cannot work, stop and say why.
```

### Step 6: Compare one task both ways

Run two similar tasks, one on the strongest model all the way and one with `opusplan`. In made-up numbers: $3.10 against $1.70, and both pull requests merged without changes. That is a saving that kept quality, so the team keeps it.

### Step 7: Check again a week later

The following week: 15 merged pull requests, $135 spent, 1 revert. That is $9 per merged pull request, down from $12, with the same revert rate. Keep every change that cut cost without hurting quality, and drop any that saved money but raised reverts or follow-up fixes.

### The same in Codex and Antigravity CLI

In Codex, `/status` shows the model, approval policy and token usage of the session, and `/usage daily` or `/usage weekly` shows your account's use. `/model` picks the model and, with `--reasoning=<level>`, how hard it thinks, so you can plan at a high level and build at a lower one. `/compact` shortens a long conversation. `codex exec --json` prints a run's events as JSON lines that a script can collect.

In Antigravity CLI, `agy usage` prints your account's quota use (add `--json` for scripts), and `/usage` and `/credits` show it inside a session. `/context` shows what fills the context, `/effort` sets how hard the model thinks, and `agy models` lists the models you can choose.

## Try it on your work

1. Pick one outcome for your team, such as merged pull requests, and one quality signal, such as reverts. Count both for last week with `gh` and `git log`. Done: two numbers written down.
2. Find last week's spend for the same people and divide. Done: a cost per outcome you can compare next week.
3. Open the Aretuza.Code sessions board. Each room shows its cost today, and the details panel shows its model and Context, so find the sessions that spend the most and look at what they produced before you change anything. If the Library shows a practice card for a high cost today, start there. Done: for your most expensive session you can name its main reason: long context, cache misses, model choice or a loop.
4. Fix that reason, not the budget: clear between tasks, compact at breaks, remove unused tools, or lower the model or effort for simple work. Done: the same kind of session costs less the next day, and you can show it in `/usage`.
5. For one task, plan with a strong model and carry it out with a cheaper one. Done: you have the cost of both runs and know whether the cheaper one needed more fixes.
6. Check the outcome numbers again after a week. Done: you kept the changes that cut cost without hurting quality, and dropped the rest.

## Common mistakes

- **Judging by tokens alone.** The session with the biggest bill may be the one that shipped the most. Fix: look at what each expensive session produced before you change it.
- **Counting outcomes without quality.** More, smaller pull requests lower the cost per pull request and change nothing real. Fix: always report a quality signal, such as reverts, next to the cost.
- **Reaching for limits first.** A cap stops work and leaves the waste in place. Fix: remove waste, then decide whether a limit is still needed.
- **Switching models mid-task to save money.** Each switch makes the next request read everything at full price. Fix: switch at a boundary, such as between plan and build, or in a new session.
- **One long session for everything.** Every message pays for all earlier, unrelated work. Fix: one session per job, and `/clear` when the job changes.
- **Comparing people instead of habits.** A ranking of who spends most invites hiding, not learning. Fix: share the reasons sessions got expensive, and let each person see their own spend while they work.

## Checklist

- You have one outcome and one quality signal, counted weekly.
- You know your cost per outcome and how it changed since last week.
- For your most expensive session you know the reason, not only the amount.
- Sessions are cleared between unrelated tasks and compacted at breaks.
- Unused tool servers are off.
- Planning runs on a strong model and building on a cheaper one where quality holds.
- Each person can see their own spend while they work.

## Going deeper

- [Manage costs effectively (Claude Code docs)](https://code.claude.com/docs/en/costs): how to read `/usage`, what makes usage climb in a long session, and the main ways to reduce tokens.
- [How Claude Code uses prompt caching (Claude Code docs)](https://code.claude.com/docs/en/prompt-caching): what the cache stores, how long it lives, and which actions make the next request pay full price.
- [Monitoring (Claude Code docs)](https://code.claude.com/docs/en/monitoring-usage): the OpenTelemetry metrics for cost, tokens, commits and pull requests, and how to turn them on.
- [Scaling MCP adoption in a company (Cloudflare)](https://blog.cloudflare.com/enterprise-mcp): how loading many tools fills the context, and how one company cut it.
- [State of AI-assisted Software Development 2025 (DORA)](https://dora.dev/research/2025/dora-report/): research on how AI changes delivery, and why results depend on the team's practices around the tools.
