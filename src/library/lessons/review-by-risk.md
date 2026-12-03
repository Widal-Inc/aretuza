---
id: review-by-risk
title: Review by risk, not line by line
minutes: 40
---

## Why it matters

When agents write most of the code, the work that used to take the longest, writing it, now takes minutes. Reading it does not. Two sessions can open more pull requests in a morning than you can read with care in a day, and every one of them waits for you.

There are two easy ways out, and both go wrong. The first is to keep reading every line of every change. You become the slowest step, and since attention runs out, the hundredth line of the fifth diff gets a worse read than the first. The second is to stop reading and merge whatever passes the checks. That works until something breaks at night in code that nobody on the team has ever read. Dex Horthy's team tried the second way: for months they read only the tests of agent code, not the code itself, and then had to rebuild much of it.

The way between is to decide, for each change, how much reading it needs. A typo fix in the docs and a change to how refunds are calculated are both "a pull request", but they do not deserve the same attention. This lesson shows how to sort changes by risk, what each level gets, and how to set up an AI reviewer that helps instead of adding noise.

## How it works

### The three jobs of a review

Tomas Reimers of Graphite sees three jobs in a code review:

- **Proofreading**: does the code do what was meant? Is there a bug, a missed case, a wrong result? Agents and checks can take most of this job.
- **Sharing knowledge**: after the review, more than one person understands how this part of the system works. If only the agent knows, nobody does.
- **Checking fit**: does the change match what the team agreed, the design, the plan, the way this part of the system is meant to grow?

The last two stay with people. When you hand proofreading to tools, you free your attention for them.

### What makes a change risky

**Risk** here means two things together: how bad it is if the change is wrong, and how likely the checks are to miss it. A wrong word in the docs is cheap and easy to see. A rounding error in refunds costs money, may not show in tests, and may not show for weeks.

Sort changes into three levels, mostly by which paths they touch:

- **Low**: docs, comments, copy text, test-only changes, small settings with no effect at runtime, internal tools only you use.
- **Medium**: ordinary feature code with tests, in parts of the system where a bug is visible and easy to undo.
- **High**: sign in and permissions, payments, personal data, database migrations, security code, CI and deploy settings, new or upgraded dependencies, and anything hard to roll back.

Size matters too, but less than place. A three-line change to a permission check is high risk. Cloudflare's review system works this way: small diffs get fewer reviewers, but changes to sensitive paths always get the full review, whatever their size.

### What each level gets

- **Low**: checks green, an AI review, and a quick skim by you for red flags: large generated files, build output committed by mistake, a lock file that changed when no dependency should have.
- **Medium**: an AI review, then you read the intent, the tests and the riskiest parts. You do not need to read every line of a test helper.
- **High**: a careful human read in a fixed order. First the **design**: is this the right approach at all? Then the **risks**: what happens with bad input, a retry, a partial failure, a rollback? Then the **details**, line by line. For the riskiest paths, a second person.

Write the levels down, by path, so you do not decide again for each change.

### Rules for an AI reviewer

An AI reviewer is a model that reads the diff and reports problems. It is good at proofreading, and it never gets tired. To make it useful:

- **Use another model than the one that wrote the code.** A model tends to share the blind spots of its own writing. At the least, use a fresh context that did not see the reasoning behind the change.
- **Tell it what not to report.** A reviewer asked to find problems will always find something. Cloudflare's team writes that the real value of their reviewer prompts lies in telling the model what not to do. Skip what CI already checks, style, generated files and unlikely theory.
- **Ask for evidence.** Each finding names a file and a line, and says what goes wrong with which input.
- **Stop after about three rounds.** A writer agent and a reviewer agent can go back and forth for a long time, each round finding something new. After about three rounds, a person decides: are the remaining findings real, or is the approach itself wrong? After the first round, review only the new changes.
- **Measure it.** Count how often its comments lead to a change in the code. Turn off the kinds of comment that never do.

And never stop reading altogether. Even on low risk changes, read now and then, so you keep knowing your own code.

## Walkthrough

You work on `shop-api`, a made-up TypeScript service. Four pull requests from agent sessions wait for you:

- `docs-setup`: fixes the setup steps in README.md.
- `coupons`: adds a coupon route, with tests.
- `refund-rounding`: changes how partial refunds are rounded in `src/payments/`.
- `jwt-upgrade`: upgrades the library that signs login tokens.

### Step 1: Write the risk map

Create `docs/review-policy.md`:

```markdown
# High risk: a person reads design, then risks, then every line
- src/auth/, src/payments/, src/db/migrations/
- .github/workflows/, Dockerfile, deploy/
- package.json and package-lock.json when a dependency is added or upgraded
- Any code that reads or writes customer personal data

# Medium risk: AI review, then a person reads intent, tests and risky parts
- Everything else under src/

# Low risk: checks green and an AI review; a person skims
- docs/, *.md, comments, changes under test/ only
```

To make sure high risk paths cannot merge without the right person, add a `CODEOWNERS` file in `.github/` and turn on "Require review from Code Owners" in the branch protection settings on GitHub:

```text
/src/auth/            @shop-team/backend-leads
/src/payments/        @shop-team/backend-leads
/.github/workflows/   @shop-team/platform
```

### Step 2: Tell the reviewer what not to report

Put review rules where both your agents read them. Codex's GitHub review reads `AGENTS.md` sections headed `## Code Review Rules`, and Claude Code's `/code-review` follows your project instructions: `CLAUDE.md`, or `AGENTS.md` when the repo has no `CLAUDE.md` (otherwise import it with a line `@AGENTS.md`). Add a section with that heading to `AGENTS.md`, with these lines:

```markdown
- Report only problems that change behavior, leak data or block a rollback.
- Do not report: formatting, lint or type errors (CI checks them), naming,
  files under src/gen/, *.lock files, risks that need unlikely conditions.
- Each finding names file:line and the input that shows the problem.
- Under src/payments/: money stays in integer cents, and a refund never
  exceeds what was charged, even when the request is retried.
```

The last rule is a team rule that a general reviewer cannot know. Add the few rules like it that matter most in your code.

### Step 3: Sort the four changes

For each branch, look at what it touched:

```bash
git diff --stat main...refund-rounding
```

```text
 src/payments/refunds.ts           | 24 +++++++++++++-----
 test/unit/payments/refunds.test.ts | 41 +++++++++++++++++++++++++++++++
 2 files changed, 58 insertions(+), 7 deletions(-)
```

Hold each one against the map. `docs-setup` touches only `README.md`: low. `coupons` adds `src/routes/coupons.ts` and tests: medium. `refund-rounding` touches `src/payments/`: high, even though it is small. `jwt-upgrade` changes `package.json` for a library used in sign in: high.

### Step 4: Run the AI review on another model

The `coupons` branch was written by Claude Code, so review it with Codex, from that branch:

```bash
codex review --base main
```

```text
src/routes/coupons.ts:52: an expired coupon is accepted when expires_at is null;
the check treats null as "never expires", but the spec says null means "not active yet".
```

The `refund-rounding` branch was written by Codex, so review it in Claude Code:

```text
/code-review main...refund-rounding
```

The review runs as a subagent with its own context, so it does not see the reasoning that produced the code, and it reports back into your session. In Codex you can also set `review_model` in `config.toml`, so its reviews always use a model other than the one you write with.

For `docs-setup`, the AI review and green checks are enough. You skim the diff for anything that is not docs, and merge.

### Step 5: Read the high risk change in order

For `refund-rounding`, start with the design. Ask a session to explain the change before you read it:

```text
Explain this diff for a reviewer: what changed in the refund flow and why,
what could go wrong, and which test covers each risk. Point to file:line for each claim.
```

```text
Design: partial refunds now round half-cents down instead of to nearest
(src/payments/refunds.ts:31), so the sum of partial refunds can never exceed the charge.
Risks: a retried request could refund twice; the idempotency key check is unchanged (:58).
Tests: refunds.test.ts:12 sums three partial refunds; nothing tests a retried request.
```

Now you know what to look for. The design is sound. The risk of a retried request has no test, so you ask for one, and for its output:

```text
Add a test that sends the same partial refund twice with the same idempotency key
and checks that only one refund is made. Show me the test output.
```

Only then read the details, line by line, against what the explanation claimed. An explanation can be wrong, so check its file:line references, not only its words.

### Step 6: Stop the loop at three rounds

On `coupons`, the writer session fixed the finding, the reviewer found a new one, the writer fixed that, and a third review found a third. Stop there. Read the three findings yourself: are they real bugs, or is the reviewer reaching? If they keep coming in the same area, the approach may be wrong, and a short design talk beats a fourth round. When a round does follow, review only what changed since the last one, here the writer's last commit:

```text
/code-review HEAD~1..HEAD
```

### Step 7: Keep score and turn comments into rules

For two weeks, mark each AI comment: did it lead to a change in the code? If a kind of comment never does, such as remarks on naming, add it to the "Do not report" list. And when you write the same comment yourself for the second time, turn it into a rule in the instruction file, or better, a linter rule or a test.

### In Codex and Antigravity CLI

In Codex, `/review` inside a session opens review presets: against a base branch, uncommitted changes, one commit, or your own instructions. On GitHub, a comment `@codex review` on a pull request asks for a review that follows the `## Code Review Rules` in your `AGENTS.md`.

Antigravity CLI has no review command in its help. Start `agy` in the branch's folder and ask for the review in plain words, with the same rules, or define a subagent in `.agents/agents/` whose tools only read, as in the lesson on hooks and subagents.

## Try it on your work

1. Write your risk map: which paths in your repo are low, medium and high risk. Done when it is a file in the repo and high risk paths have owners who must approve.
2. Add review rules to your instruction file, with a "Do not report" list and two or three team rules a general reviewer cannot know.
3. On your next three pull requests, sort each one by the map before you open the diff, and give it the review its level asks for.
4. Run the AI review on a different model than the one that wrote the code. On the Aretuza.Code board, the pull requests page lets you summon a Judge for a pull request: a class that reviews on another model than the one that wrote the change (on Codex, when the author ran on Claude and Codex is installed), at most three rounds per branch, and changes nothing. A Warden reviews a change for security problems.
5. For one high risk change, read in order: design, then risks, then details. Ask for an explanation with file:line, and for test output as evidence.
6. Before you merge any session's work, open its Files tab in the board's details panel to see what it changed, and decide how much review it needs: a change to sign in, payments or data gets the full review.
7. After two weeks, count which AI comments led to a change, and turn off the kinds that never did.

## Common mistakes

- **The writer reviews itself.** You ask the session that wrote the code whether it is correct, and it agrees with its own reasoning. Review with another model, or at least a fresh session.
- **A reviewer with no limits.** It reports naming, style and unlikely theory, so people stop reading its comments, including the one that mattered. Give it a "Do not report" list and ask for file:line evidence.
- **Risk by size alone.** A three-line change to a permission check passes on a quick skim because it is small. Sort by the paths a change touches first, size second.
- **An endless loop.** Writer and reviewer agents trade fixes and findings all night. Stop after about three rounds and let a person decide.
- **Green checks as approval.** A high risk change merges because CI is green. Checks prove what they test, nothing more; for high risk code, ask what the checks would miss before you approve.
- **No reading at all.** Every change passes on AI review, and a few months later nobody knows the payment code. Keep reading the high risk changes, and skim the rest now and then.

## Checklist

- Every change gets a risk level before its review starts.
- The risk map is written down by path, and high risk paths have required owners.
- Sign in, payments, personal data, migrations, CI and dependencies always get a careful human read.
- The AI reviewer runs on another model or a fresh context, and has a "Do not report" list.
- Each finding comes with file:line and the input that shows it.
- Writer and reviewer loops stop after about three rounds.
- You count which AI comments lead to changes and prune the rest.
- Comments you write twice become rules, linter rules or tests.

## Going deeper

- [Orchestrating AI Code Review at scale](https://blog.cloudflare.com/ai-code-review): how Cloudflare sizes the review to the change, always sends sensitive paths to the full review, and tells each reviewer what to skip.
- [Review locally with /code-review](https://code.claude.com/docs/en/code-review-local): what Claude Code's review command reads, how to point it at a branch, a range or a pull request, and its effort levels.
- [Customize Code Review](https://code.claude.com/docs/en/code-review-customize): how a `REVIEW.md` file sets severity, "do not report" lists and team checks for Claude's review of GitHub pull requests.
- [Codex code review](https://learn.chatgpt.com/docs/code-review): reviewing local changes and pull requests with Codex.
- [AI-assisted assessment of coding practices in modern code review](https://arxiv.org/abs/2405.13565): a Google paper on an AI reviewer for coding practices, and how it was evaluated and adopted in daily use.
- [The Modern Software Developer](https://themodernsoftware.dev): Mihail Eric's Stanford course CS146S, whose week on agentic code review this lesson follows.
