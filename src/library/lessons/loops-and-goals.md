---
id: loops-and-goals
title: Loops: let the agent work toward a goal
minutes: 40
---

## Why it matters

In a normal session you are the loop. You type a request, the agent works, it stops and waits, and you type "keep going" or "run the tests again". For a task with a clear finish line, such as moving twenty call sites to a new function until the build is green, most of your messages add nothing. You only keep the agent moving.

A **loop** removes that. You give the agent a goal it can check, and it starts its next turn on its own until the check holds or a limit is reached. Done well, this turns an afternoon of nudging into one instruction and a report at the end, while you do other work.

Done badly, a loop can be one of the most expensive mistakes you make with an agent. Without a clear end it drifts: it "improves" code nobody asked about. Without a check it repeats itself: it tries the same fix again and again. Without a limit it spends: every turn costs money whether or not it helps. Micah Villmow told of a script he left running over a weekend on a project with no open issues or pull requests. By Saturday night agents had opened almost 700 issues and close to 200 pull requests, and his usage had climbed every hour.

So the skill is not "use loops". It is building loops that end: one clear end state, a check the agent can show, a limit on turns, time or money, and a point where it stops and asks you.

## How it works

### Turns and loops

A coding agent already runs in a loop inside each turn: the model asks for a tool, the harness runs it, the result goes back, and this repeats until the model answers without asking for a tool. Then the turn ends and control comes back to you. The **harness** is the program around the model (here, Claude Code) that runs tools, asks for permissions and keeps the conversation. An outer loop is anything that starts the next turn without you.

Claude Code has three ways to start the next turn on its own:

- **`/goal`** starts a new turn after each one ends, until a condition holds. It is for work with a finish line.
- **`/loop`** runs a prompt again on a time interval, such as every ten minutes, while the session stays open. It is for watching something, such as a build or a pull request.
- A **Stop hook** in your settings file runs your own script or prompt each time a turn ends and can tell Claude to keep working. It is for a rule you want in every session.

For work that should run with no session open at all, such as a nightly job, there are cloud scheduled tasks (set up with `/schedule`) and CI jobs. Those belong to the software factory lesson.

### How `/goal` decides it is done

When you run `/goal` with a condition, Claude starts working right away with the condition as its instruction. Each time a turn ends, Claude Code sends the condition and the conversation so far to a small, fast model, the **evaluator**. It returns one of three verdicts: not yet met (Claude keeps working and gets the reason as a hint), met (the goal clears), or impossible (the goal clears and the reason is recorded). Because a fresh model judges the result, the agent doing the work cannot just say it is done.

The evaluator does not run commands or read files. It only reads what Claude has shown in the conversation. That is why the condition must name a check whose output appears there: "`npm test` exits 0" works because Claude runs the tests and the result lands in the transcript. "The code is clean" does not, because nothing shows it.

The [goal docs](https://code.claude.com/docs/en/goal) list what a good condition has: one measurable end state, a stated check, and the constraints that must not change on the way. The condition can be up to 4,000 characters. To bound it, write the limit into the condition, such as "or stop after 20 turns"; Claude reports progress against it each turn. A goal also clears on its own after errors only you can fix, such as an expired sign-in or an empty credit balance, and pauses after rate limits.

### Permissions still apply

A goal does not change your permission mode. In Manual mode, Claude still stops and asks before each command your settings do not allow, so a goal left alone just waits on the first prompt. To let a goal run unattended, start it in auto mode, where a classifier model reviews actions in place of you, and keep your deny and ask rules for anything risky. Do not reach for bypass mode to save prompts.

### Every turn costs

Each turn sends the whole conversation to the model again. The **prompt cache** stores the start of that conversation on the provider's side, so repeated content is billed at a lower rate while the cache is warm. A goal keeps the cache warm because its turns follow each other quickly, but each turn still pays for what it reads and writes, and the evaluator's tokens are billed on top. The longer the conversation grows, the more each turn costs. `/usage` shows the session's estimated cost and, on a Claude subscription plan, lists the heaviest loops you ran recently. In print mode, `--max-budget-usd` stops a run once its estimated spend reaches the amount you set.

### What the agent puts off

Agents in a long loop notice problems they do not fix: a flaky test, a function with a confusing name, a missing check. They mention it once and move on. Micah Villmow's habit is to ask, after an automated run, for every problem the agent noticed but put off, and to file each as an issue he then sorts. Without that step those notes are lost in a transcript nobody reads.

## Walkthrough

The example is a made-up TypeScript service called shop-api. The old function `legacyTax()` in `src/tax/legacy.ts` is deprecated, and its replacement `computeTax()` in `src/tax/compute.ts` is ready. There are fourteen calls to `legacyTax()` in `src/`. The project has `npm run typecheck` and `npm test`, and both run in under a minute.

### Step 1: Check the check

Before any loop, run the checks yourself so you know what passing and failing look like:

```bash
npm run typecheck
npm test
grep -rn "legacyTax(" src/
```

Today the type check and tests pass, and `grep` lists fourteen lines. You now know the end state can be shown with three commands, and that each run is fast enough for many tries.

### Step 2: Start in its own worktree, in auto mode

A **git worktree** is a second working folder on its own branch, so the loop's edits stay apart from yours:

```bash
claude -w tax-migration --permission-mode auto
```

### Step 3: Write the goal

```text
/goal Every call to legacyTax() in src/ is replaced by computeTax(),
`grep -rn "legacyTax(" src/` prints nothing, `npm run typecheck`
exits 0 and `npm test` exits 0. Do not edit files under test/ and do
not change computeTax(). After each change, run all three commands and
show their last lines. If the same test still fails after three
different fixes, stop and report what you tried. Or stop after 25 turns.
```

Every part of a good loop is in it. The end state is no calls left and both checks green. The check is three named commands whose output Claude must show. The constraints keep the tests and the new function fixed, so the loop cannot pass by changing what it is graded on. The stop rule handles the case where it is stuck, and the turn clause is the limit.

The goal starts at once, and the status line shows `◎ /goal active` with its running time.

### Step 4: Watch from a distance

Run `/goal` with no argument at any time to see the condition, how long it has run, the turns evaluated, the tokens spent and the evaluator's last reason:

```text
/goal
```

A reason after turn six might read like this:

```text
Not yet met: grep still lists 5 calls (src/checkout/quote.ts and
src/refunds/*.ts); typecheck and tests pass.
```

That is the sign of a healthy loop: the remaining work shrinks and the checks stay green.

### Step 5: Read how it ended

After eleven turns, Claude's last message shows the three checks:

```text
grep -rn "legacyTax(" src/   no output
npm run typecheck            exit 0
npm test                     212 passed, 0 failed
```

The evaluator returns met, and Claude Code records the goal as achieved in the transcript.

Had it hit the stop rule instead, you would see Claude's report of the three fixes it tried and the failing test, and the goal would be cleared for you to decide. Either ending is fine. The bad ending is the one with no report.

### Step 6: Ask for what it put off

```text
List every problem you noticed during this goal but did not fix.
For each: the file, what is wrong, and whether it blocks a release.
Do not fix anything.
```

```text
1. src/refunds/partial.ts rounds tax per line, quote.ts rounds per
   order. Totals can differ by 1 cent. Not blocking, but visible.
2. test/checkout.test.ts has a test that is skipped since March.
3. src/tax/legacy.ts can now be deleted; nothing imports it.
```

You decide: the rounding difference becomes an issue for a person to look at, the old file is deleted now in a small follow-up, and the skipped test goes on next week's list.

### Step 7: Compare the cost

Run `/usage` and read the estimated cost in the Session block. Compare it with what the same work would take in normal turns. In made-up numbers: the goal cost $2.40 in eleven turns, and the last time you did a migration of this size by hand with an agent it took about thirty messages and an afternoon. The point is not the exact figure. It is to know, task by task, whether a loop was worth it.

### Two more loop shapes

To watch something instead of finishing something, use `/loop`. This checks CI every ten minutes while the session stays open:

```text
/loop 10m check whether CI on this branch passed. If it failed, read
the failing job's log and tell me the cause in two lines. Do not push.
```

Ask Claude to cancel it when you are done. A fixed-interval loop does not stop with Esc, and a loop you forget ends only after 30 days, according to the [scheduling docs](https://code.claude.com/docs/en/scheduled-tasks). Watch the interval as well: when it is longer than the cache lifetime (five minutes with an API key, one hour for the main conversation on a subscription, per the [prompt caching docs](https://code.claude.com/docs/en/prompt-caching)), each run reads the whole conversation again at full price.

To run a goal with no terminal open, use print mode with a money cap:

```bash
claude -p --permission-mode auto --max-budget-usd 3 "/goal CHANGELOG.md has an entry for every pull request merged this week"
```

### The same in Codex and Antigravity CLI

Codex has its own `/goal`. Its guidance suggests the form "desired end state, verified by specific evidence, while preserving constraints":

```text
/goal Replace every legacyTax() call in src/ with computeTax(), verified
by `npm run typecheck` and `npm test` exiting 0, while preserving the
files under test/ and computeTax() itself.
```

`/goal` alone shows it, and `/goal pause`, `/goal resume` and `/goal clear` control it. One difference matters: in Codex the working model itself marks the goal complete when it judges the evidence enough, so name the evidence clearly.

Antigravity CLI also has `/goal`. When the agent tries to finish, a stop hook reminds it of the goal, and it checks its work against real output before it declares the goal done. It has no turn cap, so write your limit and stop rule into the goal text, and stop it early by sending a message such as "Stop the current goal." `/tasks` shows the background work it runs.

## Try it on your work

1. Pick one task in your repository with a check that runs in a few minutes or less, such as one failing test, a type error that spreads across files, or a rename with a clear search to prove it is complete. Done: you can write the end state as commands and their expected output.
2. Run those commands yourself once. Done: you know how long they take and what failing looks like.
3. Start a session in a worktree in auto mode and set the goal with all four parts: end state, shown check, a turn limit, and a stop rule after three failed tries. Add one constraint, such as "do not edit the tests". Done: `/goal` shows your condition as active.
4. While it runs, look at the Aretuza.Code sessions board instead of the terminal. A session in a loop stays on the Working floor while its cost today keeps rising, so check its Right now and its cost from time to time: a loop keeps its cache warm, but every turn still costs. If its card says "May be stuck", open it and decide whether to clear the goal. Done: you checked twice and know what it was doing each time.
5. When the goal ends, ask for the problems it noticed but put off, and decide for each: fix now, file an issue, or drop. Done: nothing from the list is left undecided.
6. Compare the cost in `/usage` with your guess for doing it in normal turns. Done: you have written one sentence on whether a loop was worth it for this kind of task.

## Common mistakes

- **A goal with no measurable end.** "Make the checkout faster" lets the loop run forever. Fix: name a number and the command that shows it, such as "the checkout benchmark reports under 200 ms".
- **A check the evaluator cannot see.** "Tests pass" with no command means the evaluator has to trust Claude's word. Fix: name the command and ask Claude to show its last lines after each change.
- **No limit.** A loop with no turn, time or money cap stops only when it succeeds or you notice. Fix: add a turn clause to the condition, and use `--max-budget-usd` in print mode.
- **Grading what the loop may change.** If the loop may edit the tests, it can make them pass by weakening them. Fix: state in the condition which files must not change, and check the diff of `test/` at the end.
- **Loops on code without tests.** With no fast, trusted check there is nothing to steer toward. Fix: start loops only where checks exist; for the rest, write the tests first in normal turns.
- **Forgetting a `/loop`.** A recurring loop fires on its interval, sending the whole conversation each time, even while you are away. Fix: cancel it when the thing you watched is done, and look at the loop rows in `/usage` now and then.

## Checklist

- The end state is one measurable thing.
- The condition names the commands that prove it, and Claude shows their output.
- The condition says what must not change, such as the tests.
- There is a turn limit, and a money cap when it runs unattended.
- There is a stop rule for being stuck, such as three failed tries.
- It runs in a worktree, in auto mode, with your deny and ask rules in place.
- When it ends, you ask for what it put off and decide each item.
- You compare its cost with doing the same work in normal turns.

## Going deeper

- [Keep Claude working toward a goal (Claude Code docs)](https://code.claude.com/docs/en/goal): how `/goal` evaluates a condition, how to bound it, and how it compares with `/loop` and Stop hooks.
- [Run prompts on a schedule (Claude Code docs)](https://code.claude.com/docs/en/scheduled-tasks): `/loop`, its fixed and self-paced forms, how to stop a loop, and when to use cloud or Desktop tasks instead.
- [Using Goals in Codex (OpenAI Cookbook)](https://developers.openai.com/cookbook/examples/codex/using_goals_in_codex): how to write a Codex goal with an outcome, evidence, constraints and a stop condition.
- [Designing agentic loops (Simon Willison)](https://simonwillison.net/2025/Sep/30/designing-agentic-loops/): how to pick problems that suit a loop and how to give the agent tools and limits that keep it safe.
- [Effective harnesses for long-running agents (Anthropic)](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents): a harness that keeps long work on track with a feature list, a progress file and one feature at a time.
- [Antigravity /goal (Antigravity docs)](https://antigravity.google/docs/commands/goal): how Antigravity decides a goal is met and how to stop one.
