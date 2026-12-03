---
id: context-window
title: What the agent can see: the context window
minutes: 40
---

## Why it matters

Picture a session that has been open all morning. You started by fixing a discount bug, then asked about the base image in the Dockerfile, then began a CSV export of orders, and now you are back on discounts. The answers come more slowly than at nine o'clock. The agent opens files it read an hour ago, suggests a fix you already rejected, and puts back a line you asked it to remove, as if part of the morning had never happened. Each new message also costs more than the one before, even when it is a one-line question.

None of this is bad luck. Everything the model knows in a session sits in one place, the context window, and every turn sends all of it to the model again. A long, mixed session therefore costs more per message, and the model has to find what matters among a lot of old detail that no longer does. The answers get worse well before the window is full.

Once you know what fills the window and how to empty it, you can keep each session short and focused. You clear between unrelated tasks, compact at natural breaks, rewind a wrong turn, and start fresh from a short written note when a session has gone off course. The answers get better and each message gets cheaper.

## How it works

### Tokens and the window

Models read and price text in tokens. A token is a piece of text, often a short word or part of a longer one, and code tends to use more tokens than plain prose of the same length. The context window is the largest number of tokens a model can take in one request. Windows have grown fast, and many current Claude models offer a window of one million tokens, according to Claude Code's context window guide (under Going deeper). Codex shows how much of its window is left as a percentage while you work, and Antigravity CLI has a panel for it.

### What fills it

Before you type, the harness has already put its own instructions in the window: the system prompt, the definitions of its tools, your project's instructions file (`CLAUDE.md` or `AGENTS.md`), the notes the agent saved in earlier sessions, the short descriptions of your skills and the names of your MCP tools. Then the session adds to it with every turn: your messages, each file the agent reads, the output of each command it runs, and its own replies. In the example session in Claude Code's guide, one file read adds roughly one to two and a half thousand tokens and one test run about twelve hundred; the guide says these numbers are only illustrations, but they show how quickly an hour of reading and testing adds up.

### All of it is sent on every turn

The model keeps nothing between requests, so each turn sends the whole window again. That means the tenth message in a session pays for the nine before it, and a quick question in a session that has been open all day still pays for the whole day. A prompt cache makes the repeated part much cheaper while it is warm (the next lesson, "Cache and cost", explains it), but it is never free, and the cache does not help with quality at all.

### Answers get worse long before the window is full

A model does not give equal attention to everything in a long context. Chroma's research on context rot tested 18 models on simple tasks and found that they get less reliable as the input grows, even when the task itself stays just as easy. Drew Breunig's article on how long contexts fail names four ways it goes wrong:

- **Poisoning.** An early mistake, such as a wrong guess about how a function works, stays in the context and the model keeps building on it.
- **Distraction.** In a very long context, the model leans on its own history and repeats past actions instead of thinking afresh.
- **Confusion.** Material that does not belong to the task, such as unused tool definitions or files from another task, pulls the answers off course.
- **Clash.** Newer information contradicts older information in the same context, such as a correction that conflicts with the first request.

Dex Horthy of HumanLayer calls the late part of a long session the dumb zone: the stretch where the model loses track of what matters, repeats old steps or keeps building on an early mistake. Claude Code's own best practices agree on the conclusion, even though running out of room is now rare: clearing between tasks is still worth it, because a focused context gives better answers and costs less.

### The controls you have

Claude Code gives you a small set of commands for the window, and the other agents have close matches:

- `/context` shows what fills the window right now, as a grid with a breakdown by category and suggestions.
- `/clear` starts a new conversation with an empty context, at no cost. Add a name, as in `/clear dockerfile-question`, to label the conversation you leave so you can find it again with `/resume`.
- `/compact` replaces the conversation with a summary. Add a focus, as in `/compact keep the CSV column order and the test command`, to say what the summary must keep. Afterwards Claude Code loads `CLAUDE.md` and the agent's notes again from disk and reads up to five of the files it worked on most recently, but details from early in the conversation can be lost.
- Automatic compaction does the same when the context gets close to a threshold, so a long session does not end. `/autocompact` changes how full the window gets before it runs, and a section titled "Compact Instructions" in `CLAUDE.md` tells every compaction what to keep.
- `/rewind`, or `Esc` twice on an empty prompt, goes back to an earlier message and drops everything after it. From the same menu you can also summarize the conversation from a chosen message, or up to it.
- A subagent does a large search or read in its own separate context and sends back only a short summary, so the file contents never enter yours.

### Which one to use when

The choice follows from what is in the window and whether you still need it:

- The next task has nothing to do with the last one: `/clear`. The old history would only cost money and distract.
- Same task, natural break (tests pass, a part is done), and lots of exploration you no longer need: `/compact` with a focus.
- The last few turns went the wrong way, but what came before was good: `/rewind` to the last good message.
- The session keeps repeating a mistake after two corrections: ask for a short written handoff note, then start a fresh session from it. A third correction mostly adds a third failed attempt for the model to read.
- A second, unrelated request crept into the session: move it into its own session.

The handoff note is the most useful of these and the least known. Ask the agent to write down the goal, what is done, what it learned, which files to read first and which to change, and the command that checks the work. A fresh session that starts from that note has all the useful knowledge and none of the failed attempts.

## Walkthrough

The example uses the made-up `shop-api` project: a TypeScript service for an online shop, with prices in whole cents and tests that run with `npm test`. One Claude Code session has been open since the morning. It fixed a discount bug, answered a question about the Dockerfile, and has just started a new feature: a CSV export of orders in `src/reports/orders-csv.ts`.

### Step 1: See what fills the window

Type `/context`. A shortened view, with made-up numbers, could look like this (the labels and layout change between versions):

```text
Context usage: 182k tokens
  System prompt and tools        14k
  MCP tools                       3k
  Memory files (CLAUDE.md)        4k
  Skills                          1k
  Messages                      160k
  Free space                    ...
```

Almost all of it is messages: the discount work, the Dockerfile answer, and the CSV work so far, with every file read and every test output from all three. If you use the Aretuza.Code sessions board, the details panel shows the same figure as Context in thousands of tokens for each session. When one session sits far above the others, it is a candidate for `/compact`, `/clear` or a split.

### Step 2: Clear before an unrelated task

The Dockerfile question and the discount fix are done and have nothing to do with the CSV export. The best move would have been to clear after each of them. Since the CSV work has only just started, it is cheaper to start it again cleanly than to carry the morning along. Clear and label the old conversation:

```text
/clear morning-discounts-and-docker
```

Then send the CSV request again, as one clear message:

```text
Add a CSV export of orders in src/reports/orders-csv.ts, following
the pattern of src/reports/products-csv.ts. Columns: order id, created
at (ISO 8601), customer email, item count, total in cents. Amounts stay
in whole cents, with no currency symbol, because finance imports the
file into a sheet that expects integers. Done when a test in
test/orders-csv.test.ts checks two sample orders and npm test passes.
```

If you need the old conversation later, type `/resume` and pick it by that name.

### Step 3: Compact at a natural break

The agent writes the export and the test, and the tests pass. The next part is a download endpoint, `GET /reports/orders.csv`. Along the way the agent read several old report files to learn the pattern, and you no longer need any of that. This is a natural break, so compact with a focus:

```text
/compact Keep: the CSV columns and their order, amounts in cents with no
currency symbol and why, the files we created, and the test command.
Drop: the reading of the old report files.
```

The summary replaces the history and keeps what you named, so the next part starts from a small, focused context.

### Step 4: When the session goes the wrong way

While adding the endpoint, the agent formats the total as "$51.30" in the CSV. You say amounts stay in cents. Two turns later it adds the dollar sign again, now in a helper function, and after a second correction it does it once more in the test. The idea of a currency symbol is now in the context three times, together with two corrections, and every turn reads all of it.

You have two good ways out. If the wrong turn is recent, press `Esc` twice on an empty prompt (or type `/rewind`), pick the message before the dollar sign first appeared, and send a clearer version of that message. If the problem runs through the whole session, stop arguing and ask for a handoff note instead:

```text
Stop changing code. Write notes/handoff-orders-csv.md with: the goal,
what is done and tested, what we learned (amounts are whole cents with
no currency symbol, and why), what is still open, the files to read
first, the files to change, and the command that checks the work.
Keep it under 40 lines.
```

The note could look like this:

```markdown
# Handoff: orders CSV export

Goal: finance downloads all orders as CSV from GET /reports/orders.csv.

Done and tested: src/reports/orders-csv.ts builds the rows;
test/orders-csv.test.ts checks two sample orders.

Learned: amounts are whole cents with no currency symbol, because
finance imports the file into a sheet that expects integers.

Open: the GET /reports/orders.csv route, and a test for it.

Read first: src/reports/orders-csv.ts, src/routes/reports.ts
Change: src/routes/reports.ts, test/reports.test.ts
Check: npm test
```

Read the note yourself and fix anything wrong in it, because the next session will trust it. Then type `/clear` on its own, and send this as the first message of the fresh conversation:

```text
Read @notes/handoff-orders-csv.md and do the first open item.
```

The fresh session knows everything useful from the old one and has no failed attempts to repeat.

### Step 5: Notice the difference

Compare the first answers in the fresh session with the last answers in the old one. They should be shorter, more on point and quicker, and `/context` now shows a small fraction of the old total.

### The same in Codex

Codex shows the share of its context window that is left as a percentage, and `/status` shows the session's settings and token usage. `/compact` summarizes the conversation to free room, and Codex also compacts on its own when the window fills. `/new` starts a new chat without leaving Codex, and `/clear` clears the terminal and starts a new chat. When the message box is empty, `Esc` steps back so you can edit your last message, which works much like a rewind. `/fork` copies the current chat into a new one, so you can try a different direction and keep the original.

### The same in Antigravity CLI

In Antigravity CLI, `/context` opens a panel with a grid of the model's context window, a breakdown by category and the compaction checkpoints so far. `/compact` summarizes the conversation into a checkpoint, and you can add a message to continue with. `/clear` (also `/new`) resets the conversation, and `/rewind` (also `/undo`) rolls it back to an earlier message.

## Try it on your work

1. Pick the session you have had open longest today and type `/context`. Write down the total and the biggest category.
2. On the Aretuza.Code sessions board, open each running session and read Context in the details panel. Note which ones sit far above the others; those are your candidates for `/compact`, `/clear` or a split.
3. For each candidate, decide: is the next task unrelated (clear it, with a name), the same task at a natural break (compact it, with a focus), or has it gone wrong (rewind, or write a handoff note)? Do it.
4. For one session that keeps repeating a mistake, ask for a handoff note under 40 lines with the goal, what is done, what was learned, the files to read and change, and the check. Read and correct the note, then start a fresh session from it.
5. If one session has collected two unrelated requests, open its Requests tab on the board and use Split off on the second one, so it continues in a new session of its own.
6. Compare the answers in the short, focused sessions with what you got before, and write one sentence about the difference.

You are done when no session of yours mixes unrelated tasks, your largest session is either compacted or replaced by a fresh one, and you have written and used one handoff note.

## Common mistakes

- **One session for the whole day.** Every new task inherits every old one, so each message costs more and the old detail distracts the model. Clear between unrelated tasks; give the old conversation a name if you might come back to it.
- **Arguing a session back on track.** After two failed corrections, a third one adds a third failed attempt to the context. Rewind to before the wrong turn, or write a handoff note and start fresh.
- **Trusting a compaction to keep your early rules.** A summary keeps your requests and key code, but detailed instructions from early in the conversation can be lost. Put rules that must last in `CLAUDE.md` or `AGENTS.md`, which are loaded again after every compaction.
- **Compacting at a bad moment, or never.** Automatic compaction may run in the middle of a task and keep the wrong things. Compact yourself at natural breaks, with a focus that names what to keep.
- **Pulling huge outputs into the main session.** A full log or a long test run fills the window with lines you will never need. Ask for only the failing lines, or let a subagent read the large files and report back a summary.
- **Starting fresh without writing anything down.** A plain `/clear` throws away what the session learned. When the knowledge matters, get a short handoff note first and start from it.

## Checklist

- I know what fills the window before I type, and I have looked with `/context`.
- I clear between unrelated tasks and name the conversation I leave.
- I compact at natural breaks with a focus, not only when the agent does it for me.
- After two failed corrections, I rewind or start fresh instead of correcting a third time.
- I keep rules that must last in `CLAUDE.md` or `AGENTS.md`, not in chat.
- I know how to write and use a handoff note.
- I check the board's Context figures and act on the session that sits far above the others.

## Going deeper

- [Explore the context window](https://code.claude.com/docs/en/context-window): Claude Code's own walk through one session, showing what loads before you type, what each step adds, and what survives compaction.
- [How long contexts fail](https://www.dbreunig.com/2025/06/22/how-contexts-fail-and-how-to-fix-them.html): Drew Breunig's short explanation of poisoning, distraction, confusion and clash, with the research behind each.
- [Context rot](https://www.trychroma.com/research/context-rot): Chroma's study of 18 models, which found that they get less reliable as the input grows, even on simple tasks.
- [Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents): Anthropic's guide to keeping an agent's context small and useful, including compaction, notes and subagents.
- [Getting AI to work in complex codebases](https://github.com/humanlayer/advanced-context-engineering-for-coding-agents/blob/main/ace-fca.md): HumanLayer's write-up of keeping each session's context small by moving research and plans into short documents and starting new sessions from them.
- [When should a coding agent compact?](https://langwatch.ai/blog/context-tax-when-to-compact): one engineer's analysis of his own Claude Code sessions, measuring how cost grows with context and how decisions change after a compaction.
