---
id: how-agents-work
title: How a coding agent works
minutes: 35
---

## Why it matters

When you start to work with a coding agent, much of what it does can look odd. You ask for one small function and it opens six files first. It stops to ask whether it may run `npm test`, and later it runs the tests a second time after a change you never asked for. After an hour, the same session answers more slowly and seems to have forgotten something you said at the start. Without a picture of what happens inside, you can only guess whether this is normal, a fault in the tool, or something you caused.

That guessing has a price. You approve commands you do not understand, you blame the model for an action that one of your own settings allowed, and you expect a new session to remember the last one. Most advice about agents (ask for one clear thing, keep the context short, answer before the cache runs out) also only makes sense once you know what happens on each step.

The picture you need is small. A coding agent is a language model that runs in a loop, and the program around it, called the harness, does everything that touches your computer. Once you can see those two parts apart, you can read any session step by step and say which part decided, which part acted, and why the session stopped where it did. The other lessons in the Library build on this one.

## How it works

### The model only writes text

A language model (LLM) takes text in and writes text out. It cannot open a file, run a command or look at your screen. Everything it knows about your project at a given moment is the text it received in that one request, which is called its context. When the request is over, the model keeps nothing, so the next request has to carry the whole conversation again.

### Tools turn text into actions

A tool is an action that the program around the model offers, such as reading a file, editing a file, searching the code or running a shell command. Each tool has a name, a short description and a list of the arguments it takes, and that list goes to the model with every request. When the model decides it needs to act, it does not act itself. It writes a tool call, a small structured request that names a tool and gives its arguments. A call to read a file could look like this:

```json
{ "tool": "read_file", "arguments": { "path": "src/lib/discounts.ts" } }
```

The exact format differs between products, but the idea is the same everywhere: the model asks, and another program does the work and reports back.

### The harness runs the loop

The harness is that other program. Claude Code, Codex and Antigravity CLI are each a harness, and each one repeats the same few steps:

1. It sends the conversation so far, together with its instructions and the tool list, to the model.
2. It reads the model's answer and looks for tool calls in it.
3. For each tool call, it checks your permission settings, and then runs the call, asks you first, or refuses it.
4. It adds the result to the conversation: the text of the file, the output of the command, or the reason it refused.
5. It goes back to step 1.

One pass through these steps is one turn of the loop. The loop ends when the model answers without asking for any tool, and that plain answer is the message you read as "done". Control then comes back to you. (Claude Code's docs often use "turn" for everything between your message and the final answer; in this lesson a turn is one pass of the loop, so one message from you can lead to many turns.)

Written out as plain steps, the whole loop fits in a few lines:

```text
messages = [instructions and tool list, your request]
repeat:
    reply = ask the model, sending all messages
    add reply to messages
    calls = the tool calls in reply
    if there are no calls:
        show reply, wait for the person, add their next message
        go back to repeat
    for each call:
        if the call is not allowed: result = "refused: " + reason
        else: result = run the tool on this computer
        add result to messages
```

There are really two loops here. The outer loop is you: you type, read the answer and type again. The inner loop is the model and the tools, which can run for one turn or for fifty before it hands control back. If you ask about code the agent has already read, the model may answer in its first reply and the inner loop ends at once. A model can also ask for several tools in one reply, for example two file reads, and the harness then runs them together, which still counts as one turn.

### What the model receives before you type

Your first message is never the first thing in the context. Before it, the harness puts its own system prompt (the instructions its makers wrote), the tool definitions, your project's instructions file such as `CLAUDE.md` or `AGENTS.md`, notes the agent saved in earlier sessions, the descriptions of your skills, and the names of the tools from your MCP servers (MCP, the Model Context Protocol, is a standard way to plug outside tools such as an issue tracker into an agent). All of this takes room in every request, and in Claude Code the `/context` command shows how much.

### Permissions decide what actually runs

The model can ask for anything in its tool list, but the harness decides what runs. In Claude Code you choose a permission mode, and `Shift+Tab` cycles through them. In Manual mode Claude Code asks you before file edits and shell commands. Accept edits lets it change files without asking. Plan mode lets it read and propose a plan but not edit your source files. Auto mode lets a classifier (a second model that judges each action) allow the safe ones and block the risky ones without asking you. When the harness refuses a call, the refusal goes back to the model as the tool result, and the model often tries another way. That is why an agent sometimes "tries something else" after you say no.

### Why the loop is small and the harness is large

Mihail Eric shows in a short article that a working coding agent needs only three tools (read a file, list a folder, edit a file) and about 200 lines of code. A study of Claude Code's design, listed under Going deeper, finds the same shape in a real product: a small loop in the middle, and most of the code around it. Each part around the loop answers a limit of the loop itself:

- The model forgets everything between requests, so the harness saves each session to disk and sends the history again on every turn.
- The history grows with every file and command output, so the harness compacts it, replacing old turns with a summary when the context gets full.
- A tool call can delete a file or push to a server, so the harness has permission modes, allow and deny rules, and checkpoints that undo file edits.
- One context cannot hold everything, so the harness can start subagents: second loops with their own fresh context that each work on one part of the task and send back a short summary.
- Teams repeat the same procedures, so the harness loads extensions such as skills (written procedures), hooks (your own scripts that run at fixed points) and MCP servers.

When something in a session surprises you, ask first which of these parts was involved. Most of the time the answer is a harness feature doing its job, not the model doing something mysterious.

## Walkthrough

The example uses a made-up project called `shop-api`, a small TypeScript service for an online shop. Prices are stored in whole cents, the code that changes prices lives in `src/lib/discounts.ts`, and `npm test` runs the Vitest tests in the `test/` folder. You will give Claude Code one small task and name every step it takes.

### Step 1: Start on a throwaway branch in Manual mode

```bash
cd shop-api
git switch -c try/agent-loop
claude --permission-mode manual
```

A new branch lets you throw the result away. Recent versions of Claude Code start interactive sessions in auto mode, where most calls run without a question, so this walkthrough uses Manual mode on purpose: every edit and command stops and asks, and you see each tool call one at a time.

### Step 2: Look at what is loaded before you type

Type `/context`. Claude Code draws a grid of the context window and lists what fills it: the system prompt, the tool definitions, MCP tools, memory files such as `CLAUDE.md`, skills, and your messages, which are still empty. Write down the total. Every request in this session carries that much before your own words.

### Step 3: Send one small task

Type the whole task as one message:

```text
Add a function percentOff(priceCents, percent) to src/lib/discounts.ts.
It returns the price after the discount, rounded to whole cents, and
throws a RangeError if percent is below 0 or above 100. Add tests in
test/discounts.test.ts that cover 0, 100, a normal case and a half cent,
then run npm test to check.
```

The request names the file, the behavior, the edge cases and the command that proves it works.

### Step 4: Watch each step and name it

A shortened view of what the session shows could look like this. Your terminal shows more detail, and the wording changes between versions:

```text
Read(src/lib/discounts.ts)
Read(test/discounts.test.ts)                  turn 1: reading (two reads in one reply)
Search("Math.round", src/lib)                 turn 2: searching
Update(src/lib/discounts.ts)     Allow? Yes   turn 3: editing
Update(test/discounts.test.ts)   Allow? Yes   turn 4: editing
Bash(npm test)                   Allow? Yes   turn 5: running
  FAIL  test/discounts.test.ts > rounds a half cent up
  expected 1050 to be 1051
Update(src/lib/discounts.ts)     Allow? Yes   turn 6: editing
Bash(npm test)                   Allow? Yes   turn 7: running
  Tests  14 passed (14)
Added percentOff with four tests. It rounds half cents up,
matching applyCoupon in the same file.        turn 8: no tool, the loop ends
```

Go through it once more and say who did what. In turn 1 the model asked for two reads, and the harness ran both and put the two files into the conversation. In turn 2 the model searched for how the file already rounds money, to match its style. In turns 3 to 7, every edit and command stopped at `Allow?` because Manual mode tells the harness to ask you.

Turn 5 is the one to understand. The test failed, and the harness fixed nothing: it only added the failure text to the conversation as the result of the `npm test` call. On the next turn the model read that text, saw that it had rounded a half cent down, and changed the code. Nobody told it to try again. The loop did that by itself, because a tool result is just more context for the next request.

### Step 5: Count the turns

This task took eight turns: seven with tool calls and one final answer with none, where control came back to you. Had it stopped after turn 4, the model would have judged itself done without any check, which is why the request named `npm test`.

### Step 6: Open the detailed view and check the result

Press `Ctrl+O` to open the transcript viewer, which shows each tool call with its full input and output, a timestamp, and the model that wrote each message. Press it again to close it.

The final message is the model's own account of its work, so check the result yourself:

```bash
git diff
npm test
```

To try the task again, for example in another mode, press `Esc` twice on an empty prompt (or type `/rewind`) to open the rewind menu, which can roll back the conversation, the code, or both. Checkpoints do not cover a file that only a shell command changed, so git stays your real safety net.

### The same task in Codex

Codex runs the same loop with different words for the settings:

```bash
codex --sandbox workspace-write --ask-for-approval on-request
```

The sandbox limits what its commands may touch, and `workspace-write` lets them write inside the project folder only. With `on-request`, the model decides when to stop and ask you. `/status` shows the session's settings and token usage, and `/diff` shows the changes, including new files. Codex reads project instructions from `AGENTS.md`.

### The same task in Antigravity CLI

```bash
agy --mode accept-edits
```

In Antigravity CLI, `--mode` sets how much the agent may do without asking (`plan`, `accept-edits` or `auto`). `/context` opens its context usage panel, `Ctrl+C` interrupts the current turn, and `/rewind` rolls the conversation back to an earlier message.

## Try it on your work

1. Pick a task in your own repository that should take a few minutes: one function and its test, or one small bug that a test can show. Make a new branch for it.
2. Start a fresh session in Manual mode (`claude --permission-mode manual`), run `/context`, and write down how many tokens are in use before your first message.
3. Send the task as one message that names the file and the command that checks it.
4. While it works, write one line per turn: reading, searching, editing, running a command, or starting a subagent. Mark each turn where the harness asked you, and any call that was refused.
5. Open the Aretuza.Code sessions board (`aretuza ui`) and click the session: it is on the Working floor while it runs, and on Needs you while it waits for your approval. Read Right now and the Steps tab in the details panel: each line is one step of the loop, with its kind (such as Reading, Editing, Running, Searching or Subagent), the file or command, and the time. Compare it with your notes.
6. When the agent hands control back, count the turns and check the result yourself with `git diff` and the test command.
7. If you code and have an hour, build a small loop yourself with Mihail Eric's article: a list of messages, three tools, and a loop that runs the tool the model asks for and sends back the result.

You are done when you have a list of the steps, the number of turns and the token count from before your first message, and you can say for every step whether the model or the harness did it. With Summaries turned on in the board's Settings menu, the Library's practice cards can also suggest one thing to try in a running session.

## Common mistakes

- **Thinking the model ran the command.** It feels like "the agent deleted my file", but the model only asked; the harness ran the command because your permission mode or an allow rule let it. Choose the mode on purpose, and add deny rules for commands that must never run.
- **Approving every question without reading it.** After ten questions in a row, people press Yes by habit. Read what each command does, and allow the ones you trust (for example `npm test`) once in your settings, so the questions that remain are worth reading.
- **Expecting a new session to remember the old one.** Each session starts with an empty conversation. Put lasting rules in a file the harness loads, such as `CLAUDE.md` or `AGENTS.md`, not in a chat message.
- **Treating "the loop stopped" as "the work is correct".** The loop stops when the model writes an answer without a tool call, which only means it believes it is done. Give it a check to run, then read the diff and run the check yourself.
- **Letting a wrong start run on.** Every later turn builds on the first few, so press `Esc` as soon as the session heads somewhere you did not mean, and steer.

## Checklist

- I can say in one sentence what the model does and what the harness does.
- I can name the steps of one turn: send the conversation, read the tool calls, check permission, run the tool, add the result.
- I know the loop ends when the model answers without a tool call.
- I have run `/context` in a fresh session and know what is loaded before I type.
- I know which permission mode my sessions start in and how to change it.
- I check the diff and run the test myself instead of trusting the final message.
- I can read a session's Steps tab on the board and name the kind of each step.

## Going deeper

- [How Claude Code works](https://code.claude.com/docs/en/how-claude-code-works): the official explanation of the agentic loop, the tool categories, sessions, checkpoints and permission modes.
- [How to code Claude Code in 200 lines of code](https://www.mihaileric.com/The-Emperor-Has-No-Clothes/): Mihail Eric builds a working agent with three tools, step by step, which is the best way to see the loop with your own eyes.
- [Dive into Claude Code: the design space of today's and future AI agent systems](https://arxiv.org/abs/2604.14228): a study of Claude Code's design that finds a small loop in the middle and most of the code in permissions, compaction, extensions, subagents and session storage.
- [Building effective agents](https://www.anthropic.com/engineering/building-effective-agents): Anthropic's short guide to the few patterns behind most agents, from one call with tools to a loop that plans, acts and checks.
- [CS146S: The Modern Software Developer](https://themodernsoftware.dev): Mihail Eric's Stanford course, whose first week covers the internals of coding agents; the syllabus and readings are public.
