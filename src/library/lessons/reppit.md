---
id: reppit
title: Research, propose, plan, then build
minutes: 45
---

## Why it matters

For a small change, a clear request is enough. For a change that crosses many files, the usual way it goes wrong is that the agent starts writing code before it understands the code that is already there. It adds a second helper next to one that exists, copies an old pattern the team moved away from, or misses the second place that calls the function it changed. You find out at the end, with several hundred lines to review and no clear point where it went off course. More fixes on top rarely help then: roll the change back, for example with `/rewind`, and start again from research.

Reviewing a plan is much cheaper than reviewing code. One wrong line in a plan turns into many wrong lines of code, and a wrong line in a plan takes a minute to fix. The method in this lesson puts the agent's understanding and your decisions on paper before any code exists, in short documents that you can read, correct and hand from one session to the next.

Mihail Eric teaches it in his course as RePPIT: Research, Propose, Plan, Implement and Test. The same idea appears in other forms, such as the research, plan and implement workflow in HumanLayer's article on getting AI to work in complex codebases. Both follow one order: understand first, decide on purpose, then build in small checked steps.

## How it works

### Five steps, each one a short document

Each step produces a document that the next step reads. Each document is smaller and more specific than the one before it, which keeps every later session's context small and on topic.

1. **Research** describes the code as it is now: where the relevant code lives, how data moves through it, which patterns it follows, which tests cover it, and the questions that are still open. It suggests nothing.
2. **Propose** offers two or three ways to solve the task that differ in a real way, each with its key changes, its trade offs, how it would be tested and its open questions. You choose one.
3. **Plan** turns the chosen way into small steps. Each step names the files it changes and ends with a check you can run by hand. A section called "Out of scope" lists what the change will not do.
4. **Implement** builds the plan one step at a time.
5. **Test** runs each step's check as you go, and the whole suite and a check by hand at the end.

### Why research suggests nothing

A session that knows what feature you want reads the code looking for support for its idea. A session that does not know the feature describes what is there. So write the research prompt about an area of the code ("how orders are paid and recorded"), not about the feature ("how to add refunds"), and run it in a fresh session. The facts serve the later sessions, which build on them, and you, because you cannot judge proposals for code you have never looked at. Read the open questions at the end with care: one of them is often the detail that would have broken the feature.

### Why you choose

Proposals are where your judgment matters most. The agent can list options and trade offs well, but it does not know what your team values, what support complains about, or which part of the system is about to be replaced. Ask for options that differ in a real way, for example in where the data lives or what depends on an outside service, rather than three versions of the same idea. When you choose, write down why, in the document. Then start the plan in a fresh session or after `/clear`, so the rejected options do not pull at it.

### What makes a good plan

A good plan is detailed enough that building needs one sentence: implement step 1 of the plan. It has these parts:

- **Vertical steps.** Each step delivers a thin slice that works from end to end and can be checked, rather than "all the database work first, then all the API". A plan in layers can leave you with a large amount of code and nothing that runs.
- **A check per step** that a person can run by hand, such as a command, a request with `curl`, or a page to open.
- **Files per step,** so you can see the size of each change.
- **Out of scope,** so the agent does not add what nobody asked for.

### Match the depth to the task

The method has a cost, so use as much of it as the task needs:

- A one line fix or a change of wording: just ask.
- A small feature in a few files you know: ask for a plan first, for example in plan mode.
- A feature across many files, or in code you do not know: research, proposals and a plan.
- A very large change: several rounds of research and planning, split into tickets that each go through the steps on their own.

### The tools

In Claude Code, plan mode reads and plans without changing anything: `Shift+Tab` switches to it, `/plan <task>` enters it with a task, and `claude --permission-mode plan` starts in it. When the plan is ready, Claude presents it and asks you to approve it before it edits anything. For research and proposals that you want saved as files, a normal session with "do not change any other file" works well. When you do not know yet what you want, let the agent ask first: "Ask me one question at a time until you know enough to write the spec, then write it to SPEC.md."

## Walkthrough

The example uses a made-up TypeScript service called shop-api. Every name, output and number below is made up, including its scripts `npm test` and `npm run dev`.

The task: support staff want to refund part of an order, possibly more than once, up to the amount paid. Today shop-api has no refunds at all. The change touches payments, the ledger that records money, the webhooks from the payment provider and the reports, so it is worth the full method.

### Step 1: Research the area in a fresh session

```bash
cd shop-api
claude -n payments-research
```

```text
Research how orders are paid and how money is recorded in this repository today.
Cover: where a payment is created and captured, how the payment provider client
is called, how the ledger records money, how provider webhooks are handled, what
the reports read, and which tests cover these paths. Describe only what exists,
with file paths and function names. Suggest no changes and no solutions. End with
a list of open questions. Write it to docs/research/payments.md and change no
other file.
```

The prompt never mentions refunds. Claude writes a file like this (shortened):

```markdown
# Research: payments and money records in shop-api

## Payment flow
- POST /orders (src/routes/orders.ts, createOrder) creates an order in state
  PENDING_PAYMENT and calls payments.charge() in src/payments/client.ts.
- The provider calls POST /webhooks/payments (src/routes/webhooks.ts).
  handlePaymentEvent() moves the order to PAID.
- src/payments/client.ts also has refund(). Nothing calls it.

## Money records
- src/ledger/entries.ts writes one row per money movement, with the types
  CHARGE and FEE. The daily report (src/reports/daily.ts) reads only the ledger.

## Tests
- tests/orders.test.ts and tests/webhooks.test.ts cover the paid path. The
  provider is mocked in tests/mocks/provider.ts.

## Patterns
- Routes call the provider only through src/payments/client.ts, except
  src/legacy/checkout.ts, which calls the provider's API directly.

## Open questions
- Is src/legacy/checkout.ts still reachable? Only scripts/backfill.ts imports it.
- Webhook events are not stored, so a repeated event is processed twice.
```

### Step 2: Answer the open questions

You know the first answer: the legacy checkout is unused. The second question matters for refunds, because a provider can send the same event more than once. You ask the same session to add both facts:

```text
Add to the research: src/legacy/checkout.ts is unused and must not be changed.
Then check whether handlePaymentEvent() would apply the same event twice, and
write down what you find, with the lines that show it.
```

Claude confirms that a repeated event would be applied twice and adds the lines. Now the research holds a fact that no proposal can ignore.

### Step 3: Ask for proposals in a new session

```bash
claude -n refunds-design
```

```text
Read docs/research/payments.md. Task: support staff can refund part of an
order, one or more times, up to the amount paid. Propose two or three ways to
build this that differ in a real way. For each: the key changes, the trade
offs, how we would test it, and open questions. No code. Write it to
docs/specs/partial-refunds-options.md.
```

Claude writes three options and sums them up:

```text
A. Ledger only: a REFUND entry type; the refunded amount is the sum of entries.
   Small change. No record of a refund that the provider has not confirmed yet.
B. A refunds table with a state (pending, succeeded, failed), updated by the
   provider webhook, which writes the ledger entry on success. More code, and
   needs webhook events stored so a repeat is applied once.
C. No local record: ask the provider for refunds whenever we need them.
   Least code. Reports would call the provider, and fail when it is down.
```

### Step 4: Choose and write down why

```text
We take B. Support must see a refund that is still pending when the provider
is slow, which rules out A, and reports must never call the provider, which
rules out C. Add a section Decision with this reason to the options file.
```

### Step 5: Ask for the plan

You clear the context so the rejected options do not pull at the plan. The name labels the conversation you leave, so `/resume` finds it:

```text
/clear refunds-options
```

```text
Read docs/research/payments.md and docs/specs/partial-refunds-options.md.
Write a plan for option B to docs/specs/partial-refunds-plan.md: small steps
that each work from end to end, with the files each step changes and a check I
can run by hand, plus a section Out of scope. No code.
```

Claude writes the plan (shortened):

```markdown
# Plan: partial refunds (option B)

## Steps
1. Store webhook events by id and skip a repeated id.
   Files: src/routes/webhooks.ts, migrations/0042_webhook_events.sql
   Check: npm test -- tests/webhooks.test.ts, including a new test that sends
   the same event twice and sees it applied once.
2. Refunds table and POST /orders/:id/refunds, which creates a pending refund
   and calls payments.refund().
   Files: migrations/0043_refunds.sql, src/refunds/model.ts, src/routes/refunds.ts
   Check: with npm run dev, refund 5.00 on a paid test order with curl; the
   response shows state pending.
3. The provider webhook marks the refund succeeded or failed, and a success
   writes a REFUND ledger entry.
   Files: src/routes/webhooks.ts, src/ledger/entries.ts
   Check: npm test -- tests/refunds.test.ts; the daily report shows the 5.00.
4. Refuse a refund larger than what is left to refund.
   Files: src/routes/refunds.ts
   Check: on a 20.00 order with 5.00 refunded, a refund of 20.00 returns 422.

## Out of scope
- Refunds to a different payment method.
- An email to the customer (separate ticket).
- Any change to src/legacy/checkout.ts.
```

You read the checks most closely. Each one is something you can run, and step 1 fixes the repeated webhook problem before anything depends on it.

### Step 6: Build one step at a time in a fresh session

```bash
claude -n refunds-build "Implement step 1 of docs/specs/partial-refunds-plan.md only. Run its check, show me the output, then stop."
```

When the check passes, you commit and ask for step 2 in the same session, since it is the same job. In step 3 the agent finds that the provider sends the refund id in a field the plan did not name. Instead of letting the code drift from the plan, you tell it to stop, update step 3 in the plan file, and then continue.

### Step 7: Test the whole and explain it back

After step 4, you run the whole suite, refund a test order by hand twice, and check the daily report. Then you close the files and explain the change in your own words: what is stored, who changes a refund's state, and why a repeated webhook does no harm. Where you cannot, you read that part again.

### The same in Codex and Antigravity CLI

**Codex.** `/plan` switches Codex to plan mode (`Shift+Tab` works too), where it gathers context and asks questions before it changes anything. For long work, Codex's best practices suggest keeping the plan in a file such as `PLANS.md`. Use `/new` between the research, proposal and build steps to start each one with a fresh context.

**Antigravity CLI.** `/plan <task>` explores the code, asks about the requirements and drafts an implementation plan you can review before any edit. `--mode plan` starts a session in plan mode.

The documents are plain files, so the steps can run on different agents: one agent can write the research, and another can build from the plan.

## Try it on your work

1. Pick a change that touches more than a few files, of the kind you would normally just ask for. Done when you can say it in one sentence.
2. In a fresh session, ask for research on the area, not the feature: facts only, file paths, open questions, written to `docs/research/<area>.md`. Read it and answer the open questions. Done when no open question is left that would change the design.
3. In a new session, ask for two or three proposals that differ in a real way, each with trade offs and a way to test it. Choose one and write the reason into the file. Done when the reason would convince a colleague.
4. After `/clear` or in a new session, ask for a plan with small steps from end to end, files per step, a check per step you can run by hand, and an Out of scope section. Done when every step has a check you understand.
5. Build one step at a time. Run each step's check, read the output and commit. When a step shows the plan is wrong, update the plan before the code. Done when every step is a commit with a passing check.
6. Explain the change in your own words without opening the files. Done when you can, or when you have read again the parts you could not explain.
7. On the Aretuza.Code sessions board, keep research, planning and building as separate threads or sessions, and follow their state in the Requests tab, so a plan never turns into code before you picked it. Summon can start each step with a fixed role: a Scout finds out how something works today and reports facts with sources, an Enricher turns a request into a spec through research, two options, your choice and a plan in small slices, and a Builder builds one slice, runs its check after each step and commits.

Done for the whole exercise looks like this: three short documents (research, options with your decision, plan), one commit per plan step with its check, and a change you can explain without the code in front of you.

## Common mistakes

- **Research that proposes.** The research file ends with "we should add a refunds table". The fix: ask about the area, not the feature, in a session that has not heard of the feature, and delete suggestions from the file.
- **Three proposals that are one idea.** The options differ only in names. The fix: ask for options that differ in where the data lives, what depends on an outside service, or how much code changes.
- **Letting the agent choose.** You reply "go with your recommendation" without reading the trade offs. The fix: choose yourself and write the reason into the document.
- **A plan in layers.** Step 1 is all the tables, step 2 all the routes, and nothing runs until the end. The fix: steps that each work from end to end, each with a check you can run.
- **No Out of scope section.** The agent adds a customer email and a new admin page. The fix: list what the change will not do.
- **The full method for a small fix.** A wording change gets research and three proposals. The fix: match the depth to the size of the task.

## Checklist

- The research was written by a session that did not know the feature.
- The research has file paths, no suggestions, and answered open questions.
- You chose among options that differ in a real way, and wrote down why.
- Every plan step works from end to end and has a check you can run by hand.
- The plan has an Out of scope section.
- Each step was built, checked and committed before the next began.
- When the plan was wrong, the plan was fixed before the code.
- You can explain the finished change in your own words.

## Going deeper

- [Getting AI to Work in Complex Codebases](https://github.com/humanlayer/advanced-context-engineering-for-coding-agents/blob/main/ace-fca.md): HumanLayer's account of research, plan and implement in a large existing codebase, with the context kept small at each step.
- [CS146S: The Modern Software Developer](https://themodernsoftware.dev): the Stanford course by Mihail Eric that this lesson follows, with its readings and assignments.
- [Choose a permission mode](https://code.claude.com/docs/en/permission-modes): how plan mode in Claude Code reads and plans without changing anything, and how you approve the plan.
- [Spec Kit](https://github.com/github/spec-kit): an open toolkit from GitHub that walks an agent through spec, plan and tasks before code.
- [Codex best practices](https://learn.chatgpt.com/guides/best-practices): when to plan first in Codex, with plan mode or a plan file.
- [Antigravity CLI best practices](https://antigravity.google/docs/cli/best-practices): explore, plan, then execute, with an implementation plan you approve before any edit.
