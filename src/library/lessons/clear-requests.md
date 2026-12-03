---
id: clear-requests
title: Ask for one clear thing
minutes: 30
---

## Why it matters

A coding agent can act on two things only: what you write, and what it can find by reading your repository. Everything else it has to guess. Take a request such as "clean up the discount code". The agent cannot know whether you mean a bug, a rename, a style change or a rewrite, so it reads widely to work out what you might want, picks one meaning, and acts on it. You come back to a diff of a few hundred lines that renames functions, reformats files and removes a helper it thought was unused, while the bug you had in mind is still there. A smaller model may even read "clean up" as "delete".

Each part of that costs you something. The agent spends tokens reading files it did not need, its wrong first try stays in the conversation and pulls on every later turn, and you spend your own time reviewing changes you never wanted and then explaining again. The work also gets harder to check, because without a stated result you cannot say whether it is done.

A clear request changes all three. The agent reads the few files that matter, makes one change, runs a check that proves it, and hands you a small diff that you can review in minutes. Clear does not mean long: a good request is often one short paragraph.

## How it works

### What the agent can find, and what it cannot

Current models are good at reading code. An agent finds your folder layout, naming style, test framework and how similar code is built, so you do not need to describe any of that.

What it cannot find is everything that was never written into the repository. That includes a decision your team made in a meeting, the reason a strange piece of code exists, which of two reasonable approaches you prefer, which parts must not change because another system depends on them, and how much you were hoping for. Claude Code's best practices give a simple test before you write something down for the agent: could it find this by reading the code, and would it actually go and look? If both answers are yes, leave it out. If either is no, say it.

### The parts of a clear request

A clear request has a few parts, and each one answers a question the agent would otherwise guess:

- **The goal.** What should be true when the work is done, written as behavior: "orders with a coupon and ten or more items get the right total", not "look at the discounts".
- **Where to look.** The file, folder or function, or an existing piece of code to copy the pattern from. In Claude Code you can type `@` and a path to put a file's contents straight into your message.
- **How to tell it is done.** A command and the result you expect, such as a test to write first and then `npm test` passing. Without a check, the agent stops when it believes it is done, which is not the same thing.
- **What must not change.** Public function signatures, files that other teams own, "no new libraries". The agent cannot see these limits unless you name them.
- **Why it matters.** One or two sentences on the reason. This is the part people skip most, and it is the one that lets the agent make good choices you did not spell out, such as keeping a fix small because it has to ship today.

OpenAI's Codex guide names almost the same parts (goal, context, constraints, done when), so the habit carries over between agents.

### Why one message beats several

Every turn of the loop sends the whole conversation to the model again. When you send half a request, the agent starts at once: it reads files, makes a plan and often edits. When you then add "oh, and keep the old function name", the first attempt does not disappear. It stays in the conversation, and on every later turn the model reads both your first version and your correction, together with its own work built on the first one. Drew Breunig calls this context clash, where newer information contradicts what is already in the context. A study described in the article "How long contexts fail" (under Going deeper) gave models the same tasks either in one message or split over several turns, and the split versions scored about 39% lower on average, mostly because the models guessed early and those guesses stayed in the conversation.

So collect the details before you press Enter. If you forgot something important and the agent has already gone the wrong way, it is often better to rewind to before your request (`Esc` twice on an empty prompt, or `/rewind`), fix the message, and send it again, so the wrong attempt is gone from the conversation.

### Paste the evidence instead of describing it

"The checkout crashes" makes the agent search for a crash, while the full error text, with the stack trace, the failing test and the line number, tells it where to look. Paste the whole output of the failing command, a screenshot, or the log lines. From a shell you can pipe output straight in, for example `cat error.log | claude -p "what is going wrong here?"`.

### Side questions can turn into changes

A question in the middle of a task reads like a request. If the agent is working on the discount bug and you ask "why does applyCoupon round half cents up?", it may decide the rounding is wrong and change it. When you only want an answer, say so: add "question only, do not change anything yet". Claude Code also has `/btw` for this. It answers from what is already in the conversation, cannot use tools, and its question and answer never enter the conversation history, so the main task does not see them. Codex has `/side`, which starts a side conversation in a temporary copy of the session, and Antigravity CLI has `/btw` too.

### For a big task, ask for a plan first

When a change touches many files, or you are not sure of the approach yourself, ask for a plan before any code. In plan mode the agent reads and proposes but does not edit your source files. In Claude Code, `Shift+Tab` cycles into plan mode, or you type `/plan` with the task; Codex and Antigravity CLI both have `/plan` too. When you do not yet know what you want, ask the agent to interview you until it could write the spec, then build from that spec in a fresh session.

### Say how much you want

Agents tend to read a request narrowly and build the smallest thing that satisfies it, because they cannot see how much you hoped for. If you want the fuller version with error handling and tests, say so, and if you want only the fix with no tidying of nearby code, say that too.

## Walkthrough

The example uses the made-up `shop-api` project: a small TypeScript service for an online shop with prices in whole cents. The route `POST /orders` in `src/routes/orders.ts` computes an order's total with `applyBulkDiscount` and `applyCoupon` from `src/lib/discounts.ts`, and `npm test` runs the Vitest tests. A support ticket says some large orders are charged too little.

### Step 1: The vague version

Run each try in its own git worktree, so the two attempts do not touch each other's files:

```bash
cd shop-api
claude --worktree vague-try
```

Then type what many people would type first:

```text
the discount stuff in orders is broken, can you fix it
```

A shortened view of what can happen next:

```text
Read(src/routes/orders.ts)
Read(src/lib/discounts.ts)
Read(src/lib/coupons.ts)
Read(src/routes/products.ts)
Search("discount", src)
Bash(npm test)
  Tests  31 passed (31)
Update(src/lib/discounts.ts)
Update(src/routes/orders.ts)
Update(src/lib/coupons.ts)
I cleaned up the discount logic: merged applyBulkDiscount into
applyCoupon, removed the unused bulkRate helper, and renamed totals
for clarity. All tests pass.
```

The tests passed before the agent changed anything, so they could not tell it what "broken" meant. It found things to improve, improved them and stopped. The real bug may or may not be fixed, and `applyBulkDiscount`, which an admin script in another repository imports, no longer exists.

### Step 2: Collect what the agent cannot see

Before the second request, gather the facts that are not in the code. The ticket's example: 12 items at 500 cents with coupon SAVE10 came to 4874 cents. Ten or more items get 5% off and SAVE10 takes 10% after that, so the right total is 5130 cents (6000, then 5700, then 5130). You also know two things the agent cannot read anywhere: an admin script in another repository imports `applyBulkDiscount` and `applyCoupon`, so their signatures must stay, and finance wants the fix today.

### Step 3: Write the whole request in one message

Start a second worktree with a fresh session:

```bash
claude --worktree clear-try
```

Then send the request as one message:

```text
Fix the order total when an order gets both the bulk discount and a
coupon: the bulk discount is applied twice. Example: 12 items at 500
cents with coupon SAVE10 should total 5130 cents (5% bulk, then 10%
coupon), but POST /orders returns 4874.

The total is computed in @src/routes/orders.ts, which calls
applyBulkDiscount and applyCoupon from @src/lib/discounts.ts.

Done when: a new test in test/orders.test.ts reproduces the example
and fails before your change, and npm test passes after it.

Do not change the signatures of applyBulkDiscount or applyCoupon (an
admin script in another repo imports them), and add no libraries.

Why: large orders are undercharged and finance wants the fix today,
so keep the change as small as you can.
```

The goal is a behavior with an exact example, and the `@` mentions put both files into the message so the agent does not have to search. The check is a test that must fail first, which proves the test really catches the bug, and the limits and the reason are things the agent could never have found.

### Step 4: Watch what the agent does now

```text
Write(test/orders.test.ts)
Bash(npm test -- test/orders.test.ts)
  FAIL  bulk discount and coupon > 12 items with SAVE10
  expected 4874 to be 5130
Update(src/routes/orders.ts)
Bash(npm test)
  Tests  32 passed (32)
The route called applyBulkDiscount, and then passed the already
discounted subtotal to a second applyBulkDiscount call before
applyCoupon. I removed the second call. One test added, one line
changed in src/routes/orders.ts.
```

It did not need to read either file, because the `@` mentions had already put them in the conversation. It wrote the failing test first, the failure shows the exact numbers from the ticket, and the fix is one line.

### Step 5: Compare the two tries

In each session, type `/usage` and look at the Session block, which lists the tokens used and an estimated cost (on a subscription the dollar figure is not your bill, but the tokens still count against your plan). Also compare how many files each try read, how many steps it took, and the size of each diff with `git diff --stat`. The vague try spends its steps working out what you meant, and the clear one spends them on the task.

### Step 6: Ask a side question without changing the task

You notice that `applyCoupon` rounds half cents up and want to know why. Ask on the side:

```text
/btw why does applyCoupon round half cents up instead of to the nearest even cent?
```

The answer appears in an overlay, comes only from what is already in the conversation, and never enters the history, so the main task does not see it. Without `/btw`, start a plain message with "Question only, do not change anything yet:".

### Step 7: Plan first when the task grows

Say finance now also wants the discount rules moved into a config file so they can change them without a release. That touches several files and has more than one reasonable design, so ask for a plan first:

```text
/plan Move the bulk discount threshold and rate, and the coupon list,
from src/lib/discounts.ts into a config file that finance can edit
without a code change. Propose two options with their trade-offs,
list the files each one touches, and say how we would test it.
```

Read the plan, pick an option, correct what is wrong, and only then let it build.

### The same in Codex

Codex takes the same request text. Its guide names the parts goal, context, constraints and done when, which match the ones above. To attach a file, use `/mention`. Type `/plan` to switch to plan mode before a large change, and `/side` to start a side conversation in a temporary fork when you have a question that should not touch the main task. `codex --worktree` starts a session in a new git worktree once you turn on the experimental worktrees feature in `/experimental`.

### The same in Antigravity CLI

In Antigravity CLI, `/plan` explores the code and drafts a plan you can review before any edits, and `/btw` followed by your question answers it in the background without adding it to the agent's history. You can also start the session in plan mode with `agy --mode plan`.

## Try it on your work

1. Find a vague request you sent this week. In Claude Code, `claude --resume` opens a picker of your past sessions. On the Aretuza.Code sessions board, the Requests tab in a session's details panel lists what you asked that session, grouped by its summary.
2. Rewrite it with the five parts: the goal as a behavior, where to look, how to tell it is done, what must not change, and one or two sentences of why. Write the exact command that proves it works.
3. Send it as one message in a fresh session on a throwaway branch or worktree. If anything fails, paste the full error text instead of describing it.
4. If you have time, send the old vague version in a second worktree and compare the steps, the files read, the diff size and what `/usage` reports.
5. On the board, compare what you asked with the goal line of the session's summary (turn on Summaries in the Settings menu of the top bar if you have not). When the goal reads differently from what you meant, the request was not clear enough; rewrite it and note what was missing.
6. If one session has picked up a second, unrelated request along the way, use Split off next to that request on the Requests tab to move it into a new session of its own, so each session works on one clear thing.

You are done when you have one rewritten request with all five parts, a session whose summary goal matches what you meant, and a diff that touches only what you named.

## Common mistakes

- **Vague verbs.** "Clean up", "improve", "look into" and "fix the stuff" leave the meaning to the agent. Name the result you want instead, such as "the total for 12 items with SAVE10 is 5130 cents".
- **Details in drips.** You send the task, then a correction, then a limit you forgot. Each early wrong try stays in the conversation and pulls against what you say later. Collect everything first and send it once, or rewind and resend the whole request.
- **Describing an error instead of pasting it.** "It crashes on checkout" sends the agent searching. Paste the full error, stack trace or failing test output, so it starts at the right line.
- **A side question that becomes an edit.** Asking "why does this round up?" mid-task can lead to a change you did not want. Use `/btw` (or `/side` in Codex), or start with "question only, do not change anything yet".
- **No check.** Without a test or command to run, the agent stops when it believes it is done. Name the command and the expected result, and ask for a failing test first when you fix a bug.
- **Dictating steps you guessed.** When you are not sure how the code works, a list of guessed steps can push the agent the wrong way. Give the goal, the limits and the check, ask for a plan, and let the agent find the files.

## Checklist

- My request states the goal as a behavior, with an example when there are numbers.
- It names the files or the pattern to follow.
- It says how to tell it is done, with a command and the expected result.
- It names what must not change.
- It gives one or two sentences of why.
- I send it as one message, with full error text pasted in.
- I ask side questions with `/btw` or "do not change anything yet".
- For a large or unclear task, I ask for a plan before code.

## Going deeper

- [Best practices for Claude Code](https://code.claude.com/docs/en/best-practices): how to write a specific prompt, what to tell the agent that it cannot see, how to brainstorm a spec with it, and how to steer a session.
- [Codex best practices](https://learn.chatgpt.com/guides/best-practices): the same advice from the Codex side, with a prompt built from goal, context, constraints and done when, and plan mode for hard tasks.
- [How long contexts fail](https://www.dbreunig.com/2025/06/22/how-contexts-fail-and-how-to-fix-them.html): explains context clash and the study in which tasks split over several turns scored about 39% lower on average than the same tasks sent at once.
- [Interactive mode in Claude Code](https://code.claude.com/docs/en/interactive-mode): how `/btw` side questions work, plus the keys to stop, steer and rewind a session.
- [Beyond Vibe Coding](https://beyond.addy.ie/): Addy Osmani's practical guide to working with AI coding tools, with sections on writing prompts, with good and bad examples, and on writing a short spec before you build.
