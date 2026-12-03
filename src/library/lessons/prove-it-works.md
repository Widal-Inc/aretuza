---
id: prove-it-works
title: Make the agent prove its work
minutes: 40
---

## Why it matters

An agent stops when the work looks done. If it has nothing to run that says whether the work is done, "looks done" is all it has to go on, and then you become the test suite: every mistake waits until you happen to notice it.

This shows up in a few familiar ways. The agent writes "all tests pass" after running no tests, or after running a different file than the one it changed. It fixes the bug in one function while the same bug sits in a second caller. It makes a failing test pass by changing what the test expects. It reports a page change as finished without ever opening the page. None of this is the agent lying in a human sense. The model predicts a likely next step, and without a check, a confident summary is a likely next step.

A check changes that. When the agent can run something that comes back pass or fail, it can close the loop itself: change the code, run the check, read the result, fix what broke, and run it again. Eno Reyes of Factory sums the idea up as: if you can check it, an agent can solve it. Your job moves from finding mistakes to giving the agent a way to find them, and then reading its evidence.

## How it works

### A guess and a check

An agent works as a loop of tries. The model proposes a change, and the environment says whether it was right. A check is anything in that environment that answers with pass or fail in a form the agent can read:

- a test file or a single test;
- the exit code of a build or a type checker;
- a linter;
- a script that compares output with an expected file;
- a request with `curl` against the running server;
- a screenshot of a page next to the design.

Two properties make a check useful. The first is how precise it is: a test that asserts the exact total says more than "the server started". The second is how often you run it. Both matter.

### Why checking often matters

Mistakes add up over many steps, because each step builds on the ones before it. Here is the arithmetic with made-up numbers. Say a task has 20 steps, and each step goes right 9 times out of 10. If nobody checks until the end, all 20 steps must go right:

```text
Checked only at the end:    0.9 ^ 20              = about 0.12
Checked after every step:   (1 - 0.1 ^ 3) ^ 20    = 0.999 ^ 20 = about 0.98
```

The second line assumes a check after each step and up to three tries per step, so a step fails only when all three tries fail (0.1 x 0.1 x 0.1 = 0.001). The course works through the same example. Real numbers are less kind, because mistakes are not independent: an agent that misread the task will repeat the same mistake on every try. So treat the second line as a ceiling, and the point as the direction: a check after each step catches a mistake before later steps build on it.

Speed matters for the same reason. A check that takes 5 seconds can run 720 times an hour, and one that takes 10 minutes can run 6 times. An agent with only a slow CI run either waits or skips the check, so give it a fast local command and keep CI as the last word.

### Evidence, not claims

The agent's summary is a claim. The command it ran and that command's output are evidence. Ask for the evidence: "run npm test and paste the last 20 lines of the output". When you read it, look for the name of the test you care about, the number that passed and failed, and warning signs such as "0 tests", "skipped" or a focused test that silences all the others.

Read the list of changed files as well (`git status` and `git diff --stat`, or `/diff` in Claude Code). It shows whether the agent touched a test it should not have touched, and whether it changed files you did not expect.

### Write the test first

When you can, write the test before the fix and watch it fail. A failing test proves that it tests the bug. If it passes before any fix, it tests something else. Commit the failing test before you ask for the fix: then any later change to the test shows up in `git diff`, and you can tell the agent plainly not to edit it. Kent Beck, who wrote Test Driven Development: By Example, lists the warning signs to watch for in agent work: loops, features nobody asked for, and tests that are disabled or deleted ([Augmented Coding: Beyond the Vibes](https://newsletter.kentbeck.com/p/augmented-coding-beyond-the-vibes)).

For a hard bug, ask for the likely causes and a way to test each one before you ask for a fix. That turns a guess into a short list of checks.

### Ways to make the check stick

You can ask for a check in four ways, from a request to a rule the harness enforces:

1. **In the prompt:** "run the tests in tests/pricing and keep going until they pass". It needs no setup, but the model itself decides when it is done.
2. **As a goal:** `/goal all tests in tests/pricing.test.ts pass and npm run lint is clean`. A separate model checks the condition after every turn and sends the agent back until it holds.
3. **As a Stop hook:** a hook is a command of yours that Claude Code runs at a fixed moment. A `Stop` hook runs whenever Claude tries to end its turn, and if the command exits with code 2, Claude gets its error output and keeps working. If the hook blocks eight stops in a row with no tool call between them, Claude Code ends the turn anyway ([Best practices for Claude Code](https://code.claude.com/docs/en/best-practices)).
4. **By someone who did not write the code:** `/code-review` hands the diff to a new subagent that has not seen your conversation, so the reasoning behind the code cannot sway it, and `/verify` has Claude build the app, run it and look at the result.

### A check can be wrong

A green check only proves what it checks. A test can mock the very function it should test, a type check says nothing about the total on the receipt, and a screenshot can show the wrong page. So after the agent shows its evidence, try the result yourself once, the way a user would.

## Walkthrough

The example uses a made-up service called shop-api, written in TypeScript with npm. Every name, output and number below is made up, and the project's own scripts (`npm test`, `npm run dev`, `npm run lint`) belong to that made-up project.

### Step 1: Reproduce the bug with a failing test

Users report that an order with a large discount shows a negative total. You start a session and ask for a test only:

```bash
cd shop-api
claude -n negative-total
```

```text
Users report a negative order total when a discount is larger than the cart.
Do not fix anything yet. Add one test to tests/pricing.test.ts that reproduces
it: a cart of 20.00 with a 25.00 discount must total 0.00. Run only that test
and show me the output. It should fail.
```

Claude adds the test, runs it and shows:

```text
FAIL  tests/pricing.test.ts
  orderTotal
    x never goes below zero
      Expected: 0
      Received: -5
Tests: 1 failed, 14 passed, 15 total
```

The test fails for the right reason, so it tests the bug. You commit it:

```bash
git add tests/pricing.test.ts
git commit -m "Test: order total never goes below zero"
```

### Step 2: Ask for the fix and the evidence

```text
Now fix it in src/pricing/total.ts. Do not edit any test. Then run npm test
and paste the last 20 lines of the output.
```

Claude changes one line and pastes:

```text
PASS  tests/pricing.test.ts
PASS  tests/orders.test.ts
PASS  tests/refunds.test.ts
Tests: 15 passed, 15 total
```

### Step 3: Read the evidence and the changed files

The output names the file you care about, the count is the same 15 as before, and nothing is skipped. Now the files:

```bash
git diff --stat
```

```text
 src/pricing/total.ts | 2 +-
 1 file changed, 1 insertion(+), 1 deletion(-)
```

Only the fix changed. If `tests/pricing.test.ts` had shown up here, the agent would have changed the test to pass, and you would ask it to restore the test and fix the code instead.

### Step 4: Try it yourself

You start the server with `npm run dev` in a second terminal and leave it running. Then you place the order users described, one mug at 20.00 with the 25.00 code BIG25:

```bash
curl -s -X POST localhost:3000/orders \
  -H 'content-type: application/json' \
  -d '{"items":[{"sku":"MUG-01","qty":1}],"discountCode":"BIG25"}'
```

```text
{"id":"ord_481","total":"0.00","discount":"20.00"}
```

The total is zero, and the discount shows what was really taken off. That matches what support expects to see.

### Step 5: Check each step of a bigger change

The next task is larger: show the discount on the cart page, in the order API and in the confirmation email. You ask for it in steps, with a check after each one:

```text
Do this in three steps: the order API, then the cart page, then the email.
After each step run npm test and npm run lint, show me the output, and stop
if anything fails. For the cart page, also take a screenshot before and after.
```

A mistake in the API step now shows up before the page and the email are built on top of it.

### Step 6: Make the check automatic

You add the commands to `CLAUDE.md` so every session knows how to check its work:

```markdown
## Checks
- All tests: npm test
- One file: npm test -- tests/pricing.test.ts
- Types: npx tsc --noEmit
- Lint: npm run lint
```

Then you add a `Stop` hook to `.claude/settings.json`, so a turn cannot end while the types are broken. The type check is fast enough to run at every stop. The compiler errors are sent to stderr, the error output, because that is what Claude reads when the hook blocks:

```json
{
  "hooks": {
    "Stop": [
      {
        "hooks": [
          { "type": "command", "command": "npx tsc --noEmit 1>&2 || exit 2" }
        ]
      }
    ]
  }
}
```

To test the hook, ask for a small change that leaves a type error. Claude tries to stop, reads the errors the hook sends back, and fixes them before the turn ends.

### The same in Codex and Antigravity CLI

**Codex.** Put the check commands and a "Done when" line in `AGENTS.md`, which Codex loads into every session, for example "Done when npm test passes and npm run lint is clean". In a session, `/diff` shows the changes, including new files, and `/review` asks Codex to review the working tree for behavior changes and missing tests. The prompts in this walkthrough work the same way.

**Antigravity CLI.** Its best practices give the same advice: give the agent a check it can run locally, such as the tests or the build, and if there are no tests, have it write a test first. For a visual bug you can paste a screenshot into the prompt with `Ctrl+V`, and `/rewind` (also `/undo`) rolls the conversation back when a change broke the check and you want to start that step again.

## Try it on your work

1. Find the one command that checks your repository fast, such as the tests, the type check or the lint. If there are several, make one script that runs them. Done when you can type one command and get pass or fail within a minute or so.
2. Put that command in `CLAUDE.md` or `AGENTS.md`. Done when a fresh session runs it without being told.
3. For your next bug, ask for a failing test first, read the failure, commit the test, then ask for the fix without edits to tests. Done when the test failed before the fix and passes after it, and the fix commit does not touch the test.
4. For one week, end every request with "run the check and show me the output". When the agent says it is done, read the output and `git diff --stat` before you accept. Done when you have caught at least one claim that the output did not support, or you trust the claims because you have read the output each time.
5. For one long task, set a goal with `/goal` or add a `Stop` hook with a fast check. Done when the agent keeps working after a failing check without you telling it to.
6. On the Aretuza.Code sessions board, the Steps tab of a session's details shows whether it really ran the check it talks about, and a command opens to show all of it. The Files tab lists every file it changed, so you can hold its claim against what it did. Summon a Tester when you want a second session that writes and runs tests for another session's change and lists what is not covered. The Library's practice cards point at a session whose branch fails in CI, and Did I do it? looks for a check command such as `npm test` that passed after the session's last change.

Done for the whole exercise looks like this: every task ends with output you have read, a fast check runs after each step, and no test changes in a commit that was meant to fix code.

## Common mistakes

- **Taking "all tests pass" on trust.** The summary says green, and the next morning CI is red. The fix: ask for the command and its output, and read the count and the file names.
- **A test that was changed to pass.** The expected value moved from 0 to -5, a test was skipped, or a test was deleted. The fix: commit the failing test first, say "do not edit any test", and read the diff of the test files.
- **Checking only at the end.** A long task fails, and you cannot tell which of twenty steps went wrong. The fix: a check after each step, and stop at the first failure.
- **A check that is too slow.** The agent skips a CI run that takes many minutes, or waits for it and wastes the session's time. The fix: one fast local command for each step, and CI at the end.
- **A green check that does not cover the change.** The test mocks the function it should test, so it passes whatever the code does. The fix: see the test fail first, and try the result yourself once.
- **Judging a page by its code.** The agent reads its own CSS and says the button is aligned. The fix: a screenshot before and after, or `/verify`, which runs the app and looks.

## Checklist

- Every request says how the agent will know the work is done.
- You asked for the output of the check, not only a summary.
- The output names the tests you care about and shows nothing skipped.
- You read the list of changed files.
- A bug fix starts with a test that failed for the right reason.
- Big tasks have a check after each step.
- Your repository has one fast check command, written in the instruction file.
- You tried the result yourself once before you called it done.

## Going deeper

- [Best practices for Claude Code](https://code.claude.com/docs/en/best-practices): the section on giving Claude a check to run, from a line in the prompt to a `Stop` hook, and why to ask for evidence.
- [Automate actions with hooks](https://code.claude.com/docs/en/hooks-guide): how to write hooks that run after every edit or before a turn ends.
- [Keep Claude working toward a goal](https://code.claude.com/docs/en/goal): how `/goal` keeps a session going until a condition you can check holds, and how to word that condition.
- [Augmented Coding: Beyond the Vibes](https://newsletter.kentbeck.com/p/augmented-coding-beyond-the-vibes): Kent Beck builds a real library with an agent, one test at a time, and lists the signs that the agent is going off track.
- [Codex best practices](https://learn.chatgpt.com/guides/best-practices): how to tell Codex what done looks like and ask it to run tests, lint and type checks.
- [Vibe engineering](https://simonwillison.net/2025/Oct/7/vibe-engineering/): Simon Willison on why good results from agents need more testing and review skill, not less.
