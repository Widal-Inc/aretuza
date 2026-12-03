---
id: cache-and-cost
title: Cache and cost
minutes: 35
---

## Why it matters

Take two sessions that each hold a conversation of the same size and each wait for one word from you. You answer the first after three minutes and the second after a long lunch. You type the same word in both, but the next turn of the second one can cost many times as much as the first. Nothing about the work changed. The only difference is whether the provider still had a cached copy of the conversation when your answer arrived.

The same thing happens in ways that are easy to miss. You switch to a cheaper model halfway through a task to save money, and the next turn reads the whole conversation at the full price on the new model. You leave six sessions waiting while you are in a meeting, and each one pays the full price again when you come back. On a Claude subscription you do not pay per token, but the same tokens count against your plan's limits, so you reach them sooner.

Once you know how the cache works, a few habits keep most of your turns cheap: pick the model and tools at the start, answer waiting sessions before their cache runs out, compact before a break, and close sessions that are done.

## How it works

### Why a cache is possible

A model keeps nothing between requests, so each turn of the loop sends the whole conversation again: the system prompt and tool definitions, your project's instructions, every earlier message and tool result, and the new message at the end. Because new content is only ever added at the end, most of each request is exactly the same as the one before it.

Providers use that. When a request arrives, they compare its start, called the prefix, with what they processed recently. If the prefix matches, they reuse the work already done and only process the new part at the end. That reuse is the prompt cache. A request that finds its prefix is a cache hit, and one that does not is a cache miss.

### What a hit and a miss cost

Anthropic's prompt caching docs (under Going deeper) give the prices as multiples of a model's normal input price. Reading from the cache costs 0.1 times the normal input price on most models, and less on some newer ones (0.05 times on Opus 5.5 and Sonnet 5.5, and 0.025 times on Fable 5.1 and 5.2). Writing a prefix into the cache costs 1.25 times the normal price for a five-minute cache and 2 times for a one-hour cache.

A worked example shows what that means. Say a conversation holds 150,000 tokens before your new message (a made-up size, but a normal one for an hour of work):

- **Warm cache.** The 150,000 tokens are read from the cache at 0.1 times the price, which costs as much as 15,000 tokens at the normal price.
- **Cold cache.** The 150,000 tokens are processed again and written back into the cache, at 1.25 times the price (as much as 187,500 normal tokens) on a five-minute cache, or 2 times (as much as 300,000) on a one-hour cache.

So on most models the input of a cold turn costs about 12 to 20 times as much as the input of a warm turn of the same conversation, and the gap is bigger on models with a cheaper cache read. The output the model writes costs the same either way. After a miss, the new prefix is cached again, so only that one turn is expensive.

### The match is exact, and the order matters

The prefix match is exact. A change anywhere in the prefix means everything after that point has to be processed again. There is no caching per file or per message. Claude Code orders each request so the parts that rarely change come first:

1. The system prompt and the tool definitions, which change only when the set of tools changes.
2. The project context: `CLAUDE.md`, the agent's saved notes and your rules, which are read at the start and again after `/clear` or `/compact`.
3. The conversation, which grows every turn.

A new message at the end keeps everything before it cached. A change at the top, such as a different set of tool definitions, makes the whole request a miss.

### How long the cache lasts

A cache entry expires after a stretch with no requests. That stretch is called the time to live (TTL), and every hit resets the timer, so the cache stays warm as long as you keep working. Claude Code uses one of two TTLs. On a Claude subscription, within your plan's usage, the main conversation gets a one-hour cache. With an API key, a cloud provider, or once you draw on usage credits, it gets five minutes. Subagents and most other side requests get five minutes in both cases unless you change it. The `promptCacheTtl` setting lets you choose `5m` or `1h` for the main conversation yourself. These rules come from Claude Code's prompt caching page, which is the place to check for your setup.

On the one-hour cache, Claude Code may compact a long idle conversation shortly before the cache runs out, so that after a long break you continue from a summary instead of paying to read the whole history cold. The `idleCompaction` setting turns that off.

### What breaks the cache in the middle of a session

Each of these makes the next turn a full or partial miss:

- **Switching the model.** Each model has its own cache, so the next request reads the whole conversation again even though nothing in it changed. While the cache is warm, Claude Code's `/model` asks you to confirm the switch.
- **Changing the effort level** on most models. With an API key or a subscription, Claude Code keeps the cache on Fable 5.1 and later, Opus 5.5, Sonnet 5.5 and Haiku 5.5.
- **Turning fast mode on or off**, because the two speeds keep separate caches.
- **Changing the tool set.** In Claude Code, MCP tools are loaded on demand by default on supported models, and then connecting or removing a server mid-session keeps the cache. When tools are loaded up front instead, adding or removing one changes the top of the prefix and breaks the cache, and in that setup so does a rule that denies a whole tool.
- **Compacting**, on purpose: the summary replaces the history, so the next turn builds a new, much shorter cache.
- **A long break**, longer than the TTL.

These keep the cache: editing files in your repository, editing `CLAUDE.md` during a session (Claude Code does not reload it until `/clear`, `/compact` or a restart), changing the permission mode, using skills and commands, `/btw` side questions, `/recap`, `/rewind` (which goes back to a prefix that is already cached), and subagents, which build caches of their own and leave the main one alone.

### Compaction costs the most after a break

`/compact` sends one extra request that contains the whole conversation, to write the summary. While the cache is warm, that request reads the history cheaply from the cache. After the cache has expired, it reads the whole history at the full price. So compact a long session before you step away, not when you come back. `/clear` costs nothing, because it starts a new, empty conversation.

### How to see it

In Claude Code, `/usage` shows a Session block for the current session. After the first answer it includes a line named `Prompt cache (main)` with the number of requests, the share of input tokens that came from the cache, the number of misses with the likely cause of the last one when Claude Code can tell, and whether the cache is warm right now, with its TTL. The same numbers are available to a status line script. On a subscription, the dollar estimate in that block is not your bill, but the token counts and cache figures still tell you how fast you use your plan.

### Codex and Antigravity CLI

The same idea applies to the other agents, with their own numbers. OpenAI's prompt caching guide describes the same exact prefix match, discounts on cached input of up to 95%, and cache lifetimes that depend on the model, from minutes to hours. In Codex, `/status` shows the session's token usage. Google's Gemini models cache repeated prefixes automatically (Google calls it implicit caching, and it is on by default for Gemini 2.5 and newer), and in Antigravity CLI `/usage` shows how much of your model quota you have used. Because every provider matches on the start of the request, the habits below help with all three agents.

## Walkthrough

The example uses the made-up `shop-api` project, with Claude Code on a Claude subscription (a one-hour cache for the main conversation). It is 11:50 and you plan to leave for lunch at noon. Two sessions are open:

- Session A is building a CSV export of orders. Its conversation holds about 140,000 tokens, and it is waiting for your answer to one question: should refunded orders be in the export?
- Session B fixed a typo in the README twenty minutes ago and has nothing left to do.

### Step 1: Check the state of the cache

In session A, type `/usage` and read the `Prompt cache (main)` line. With made-up numbers it could say:

```text
Prompt cache (main):   38 requests · 93% of input tokens from cache · 2 misses (last 41m ago, 96.0k tokens re-cached) · warm (1h TTL, last activity 4m ago)
```

The cache is warm and was last used four minutes ago, so this is the cheapest moment to answer.

### Step 2: Answer the expensive session first

Session A holds the most tokens, so it gains the most from an answer while its cache is warm. Answer it now, in one clear message:

```text
Include refunded orders, with a status column (paid or refunded) after
total in cents. Refunds keep their original total; do not subtract them.
Add one refunded order to the test.
```

If you use the Aretuza.Code sessions board, it shows the same thing without opening each session. In the Pixel art look, the candle on each mage's desk burns down with the minutes its cache stays warm, and each room shows its cost today, so a waiting session with a short candle is the one to answer first if you want to keep it cheap. In the quiet looks, the default, a waiting card shows a short Cache flag with the minutes left once its cache ends within ten minutes, and the full view of a session's question says how many minutes you have to answer and keep the cache.

### Step 3: Close what is finished

Session B is done. Close it (type `/exit`, or press `Ctrl+D` twice). A finished session costs nothing while it sits there, but it invites you to drop an unrelated task into it later, where that task would pay for the old conversation on every turn, often with a cold cache.

### Step 4: Compact before the break, not after

Session A will sit idle through lunch, past its one-hour cache. When you come back, a `/compact` would have to read all 140,000 tokens at the full price. Do it now, while the cache is warm, and say what to keep:

```text
/compact Keep the CSV columns and their order, the refund rule (status
column, original totals), the files we created and the test command.
```

The summary request reads the history from the warm cache, and after lunch the first turn only has to rebuild the cache for the short summary. If you will not come back to this work at all, there is an even cheaper choice: ask for a short handoff note, close the session, and start fresh from the note later.

### Step 5: Pick the model and the effort at the start

After lunch you start a new session for the download endpoint, which is routine work. Choose the model and effort level when you start, not halfway through:

```bash
claude --model sonnet --effort medium
```

If you decide in the middle of a task that you need a different model, finish or compact first, or start a new session on the other model, instead of switching in place. Do the same with MCP servers and plugins: connect or remove them between sessions.

### Step 6: Compare a warm and a cold turn

To see the effect once, answer one waiting session within a few minutes and leave another for more than an hour (more than five minutes on an API key). Before you answer, run `/usage` in both: the line shows the first as warm and the second as cold, with how long it has been idle. Then send each a short message, run `/usage` again, and compare the misses and the tokens re-cached.

### The same in Codex

Type `/status` before and after an answer to see the session's token usage. The habits are the same: choose the model with `--model` when you start, answer waiting chats soon, and `/compact` before a long pause.

### The same in Antigravity CLI

In Antigravity CLI, `/usage` (also `/quota`) shows how much of your model quota you have used, and `/model` sets the model for your sessions. Pick it at the start, and use `/compact` before a long pause, as above.

## Try it on your work

1. Look at the sessions board, or at your open terminals, and note how long your sessions usually wait for you before you answer. Write the typical number of minutes down.
2. Answer one waiting session within a few minutes, and leave another that you do not need soon for more than an hour. Then send each a short message and compare the `Prompt cache (main)` line in `/usage` for both.
3. When you start your next session, pick the model, the effort and the MCP servers first. Write down one case this week where you would have switched mid-session, and what you did instead.
4. Before your next long break, compact the sessions you will come back to (with a focus), and close the ones that are done.
5. On the board, use the cache signs to choose which waiting session to answer first: the short candle in the Pixel art look, or the Cache flag on a card in the quiet looks. Answer the largest session with the least time left first, and check the decision board for the asks that block your sessions.

You are done when you know your typical waiting time, have seen a warm and a cold turn side by side in `/usage`, and have gone through one break with every session either answered, compacted or closed.

## Common mistakes

- **Switching to a cheaper model in the middle of a task.** It looks like a saving, but the next turn reads the whole conversation at the full price on the new model. Pick the model at the start, or start a new session on the cheaper model with a short note.
- **Leaving many sessions waiting over a break.** Each one pays the full price for its whole conversation on its next turn. Before you go, answer the large ones, compact the ones you will come back to, and close the finished ones.
- **Compacting after the break instead of before.** After the cache has expired, `/compact` reads the whole history at the full price. Compact while the cache is warm, or clear and start fresh from a note.
- **Changing tools or speed mid-session.** Turning fast mode on or off, or adding and removing tools in a setup where they load up front, breaks the cache. Make those changes between sessions.
- **Expecting subagents to share the main cache.** A subagent builds its own cache, with a five-minute TTL by default, so many short subagents each pay to warm their own. Use them when the separate context is worth that cost.
- **Treating a slow first turn after a break as a fault.** It is the cache being rebuilt. Look at the `Prompt cache (main)` line in `/usage`, which names the likely cause of the last miss.

## Checklist

- I know whether my sessions get a five-minute or a one-hour cache.
- I pick the model, effort and tools at the start of a session.
- I answer large waiting sessions before their cache runs out.
- I compact before a break, not after it.
- I close sessions whose job is done, and start new tasks in new sessions.
- I can read the `Prompt cache (main)` line in `/usage`.
- I use the board's cache signs to choose which session to answer first.

## Going deeper

- [How Claude Code uses prompt caching](https://code.claude.com/docs/en/prompt-caching): the full list of actions that break or keep the cache, the TTL rules for each kind of account, and how to check your hit rate.
- [Manage costs effectively](https://code.claude.com/docs/en/costs): how to read `/usage`, why usage climbs in a long session, and the main ways to cut token use.
- [Prompt caching in the Claude API](https://platform.claude.com/docs/en/build-with-claude/prompt-caching): the underlying mechanism, the order of the prefix, and the price multipliers for cache reads and writes used in this lesson.
- [Lessons from building Claude Code: prompt caching is everything](https://claude.com/blog/lessons-from-building-claude-code-prompt-caching-is-everything): why Claude Code's design, from plan mode to on-demand tools and compaction, is shaped around keeping the cache warm.
- [OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching): how caching works for the models behind Codex, with the discounts and cache lifetimes per model.
- [Gemini API caching](https://aistudio.google.com/docs/caching): how implicit caching works for Gemini models, and why stable content should come first in a request.
