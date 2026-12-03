---
id: write-a-spec
title: Write a spec the agent can follow
minutes: 35
---

## Why it matters

Picture a one line request to an agent: "Add discount codes to checkout." The agent will build something, and it has to make many choices on the way. Does a code take off a percent or a fixed amount? Does it apply before or after shipping? Is `SAVE10` the same code as `save10`? Can one customer use a code twice? What happens when a code expires while the customer is still paying? You did not say, so the agent picks. A language model picks what it has seen most often, which is the common case in public code, not the rule your shop follows. You find out at review, after several hundred lines, and then you argue with finished code instead of with a short plan.

A spec moves those choices to the start. A spec is a short document that says what to build and how you will know it is right. When the agent works from one, its questions come before the code exists. Your review checks the result against written criteria instead of against your memory. A second session, or a second agent such as Codex, can pick up the same work and build the same thing.

There is a second reason. A session remembers nothing from another session. What you explained in chat last week is gone, and in a long session even today's chat is summarized away when the context fills up. A spec in a file is read fresh by every session that needs it, and by every person who reviews the work.

## How it works

### The four parts that matter most

A spec for an agent needs four parts. Everything else is optional.

- **Goal.** One or two sentences: what changes, for whom, and why. The goal lets the agent make sensible small choices that you did not foresee.
- **Acceptance criteria.** Statements that are true when the work is done. Each one can be checked by a test, a command or something you can see on the screen. "Checkout is easy to use" cannot be checked. "A cart of 50.00 with code `SAVE10` shows a total of 45.00" can.
- **Limits.** What the agent must respect: files or modules it must not change, libraries to use or avoid, data formats, security rules, and what must keep working for existing callers.
- **Out of scope.** What not to do now, even if it looks helpful. Without this line, agents add admin screens, refactor the code next door and rename things.

On larger work two more parts help. **Context** points to the code to read and the patterns to copy. **Checkpoints** name the points where the agent stops and waits for your answer before it builds on top of a decision.

### Why you must be exact where it matters

A model fills every gap in your request with the most likely code. In most places that is fine, because you do not care what a local variable is called. In some places the likely code is wrong for you and costly to change later: how money is stored and rounded, what goes into the database, the shape of an API other teams call, what happens on errors, and anything about security. Be exact there and leave the rest open.

A simple test helps. If two reasonable developers could build a part in two ways, and you would reject one of them, write down which one you want.

### Spec, plan and code are different things

A spec says what to build and how to check it. A plan says how to build it: which files change, in which order. The code is the result. Keep them apart. You write or approve the spec, and the agent can write the plan from it. In Claude Code's plan mode, the agent reads files and proposes a plan but does not edit your code until you approve.

When the result is wrong, look at the spec first. Either it said the wrong thing, or it said nothing and the agent guessed. Fix the spec, then fix the code. A fix made only in the code is lost the next time a session works from the same spec.

### Where the spec lives

The spec must live where every session can read it. A file in the repository, such as `docs/specs/discount-codes.md`, is the simplest choice: any agent reads it with its normal file tools, it goes through review with the code, and git keeps its history. An issue in your tracker also works when the agent can read the tracker.

Keep it current. When the plan changes during the work, change the spec in the same pull request. Mihail Eric's team writes each pull request description as a short spec of what changed and where, so the newest description of each part of the code sits next to the change itself.

### Size the spec to the work

A copy change needs no spec. A small change in one file needs one clear request, as the lesson on asking for one clear thing shows. A feature that touches several files needs a one page spec. A large or unclear project needs research and proposals before a spec, which the lesson "Research, propose, plan, then build" covers. A spec that is longer than the code it describes is a warning sign: you are writing the code in prose.

## Walkthrough

The example uses a made-up TypeScript service called shop-api. It has routes under `src/routes/` and a Postgres database with migrations in `db/migrations/`. It uses pnpm, and one script, `pnpm check`, runs the linter, the type checker and the tests. Nothing here comes from a real project.

### Step 1: Write the first draft

You create `docs/specs/discount-codes.md` and keep it to one page.

```markdown
# Discount codes at checkout

## Goal
Customers can enter one discount code at checkout so that marketing
can run campaigns without code changes.

## Acceptance criteria
1. POST /cart/:id/discount with a valid code returns the cart with
   the discount line and the new total.
2. A cart of 50.00 with SAVE10 (10 percent off) has a total of 45.00.
3. An unknown or expired code returns 422 with error code
   DISCOUNT_INVALID and leaves the cart unchanged.
4. Codes are created by inserting rows; no admin screen.

## Limits
- Do not change the payment flow in src/payments/.
- Store money as integer cents, as the rest of the code does.

## Out of scope
- An admin screen for codes.
- More than one code per cart.
```

### Step 2: Ask the agent for the gaps before any code

You start Claude Code in the repository with `claude` and type:

```text
Read docs/specs/discount-codes.md and the code it mentions.
Do not write any code yet. List the gaps and open questions in the
spec, most important first. For each one, say what you would choose
if I do not answer.
```

A typical answer:

```text
1. Before or after shipping? The spec does not say. I would apply
   the discount to the item subtotal only, before shipping.
2. Fixed amount codes: are there any? The table needs to know.
   I would support percent and fixed cents.
3. Case: is "save10" valid? I would match without case.
4. A code that expires between applying it and paying: keep it or
   drop it at payment? I would check again at payment.
5. Can one customer use the same code on many orders? I would
   allow it, since the spec has no limit.
```

Every one of these would have been a silent guess.

### Step 3: Put the answers in the spec, not only in the chat

Your answers go into the file, because the next session will not see this chat. You add three criteria and two limits:

```markdown
5. The discount applies to the item subtotal, before shipping.
6. Codes match without case: save10 and SAVE10 are the same code.
7. At payment the code is checked again; if it expired, payment
   fails with DISCOUNT_EXPIRED and the cart keeps its items.

- A code takes off either a percent or a fixed amount in cents.
- A code can be used once per customer. Track use per customer id.
```

You commit the spec. The fifth question changed your mind: you do want a limit, so you wrote it as a limit instead of leaving the agent's default.

### Step 4: Plan, with a checkpoint on the data model

You press `Shift+Tab` until the mode shows plan, or start the session with `claude --permission-mode plan`. Then:

```text
Make a plan for docs/specs/discount-codes.md.
Start with the data model and the migration only. Show them to me
and wait for my answer before you plan anything that builds on them.
```

The agent proposes a `discount_codes` table with `percent_off numeric(5,2)` and `amount_off numeric(10,2)`. That breaks your limit on integer cents, and it is exactly the kind of choice that is expensive to change once three files use it. You answer:

```text
amount_off must be integer cents like the rest of the schema.
percent_off as an integer from 1 to 100. Then plan the rest.
```

The agent updates the model and plans the routes, the service and the tests. You approve the plan.

### Step 5: Build, then check every criterion with evidence

After the build, you ask for proof instead of a summary:

```text
Go through each acceptance criterion in docs/specs/discount-codes.md.
For each one, name the test or command that proves it and show its
result. Say plainly if a criterion is not met.
```

```text
1. Met: test "applies a valid code" in test/discount.test.ts passes.
2. Met: test "SAVE10 on 50.00 gives 45.00" passes.
3. Met: tests for unknown and expired codes pass, 422 DISCOUNT_INVALID.
4. Met: no admin route added (git diff --stat shows no admin files).
5. Met: test "discount before shipping" passes.
6. Met: test "code matches without case" passes.
7. Not met: payment does not check the code again. src/payments/ is
   out of bounds in the limits, so I did not change it.
```

Criterion 7 and a limit contradict each other. That is a spec problem, not a code problem. You decide to allow one small change in `src/payments/charge.ts`, write that into the limits, and ask the agent to finish criterion 7.

### Step 6: Write the pull request description as a short spec

```markdown
## What changed
Customers can apply one discount code per cart (docs/specs/discount-codes.md).

## Where
- db/migrations/0042_discount_codes.sql: new table, integer cents
- src/routes/cart.ts: POST /cart/:id/discount
- src/payments/charge.ts: checks the code again at payment
- test/discount.test.ts: one test per acceptance criterion

## Not in this change
Admin screen, several codes per cart.
```

### The same with Codex and Antigravity CLI

The spec file works the same for every agent, because each one reads files from the repository. In Codex, start `codex` in the repository and type `/plan` followed by the same request; `/mention` attaches the spec file to the chat. In Antigravity CLI, start with `agy --mode plan` and give the same prompt. Both read `AGENTS.md`, so one line there, such as "Specs for features live in docs/specs/", tells every agent where to look.

## Try it on your work

1. Pick the next feature in your repository that touches more than one file. Write `docs/specs/<feature>.md` with a goal, acceptance criteria, limits and out of scope. Done when it fits on one page and every criterion can be checked by a test, a command or something you can see.
2. In a new session, ask the agent for gaps and open questions with its default for each, and tell it not to write code yet. Done when you have a list and have answered every item in the spec file, not in the chat.
3. Add one checkpoint for the riskiest decision, such as the data model or a public API, and ask the agent to stop there. Done when it stopped and waited, and you either approved or corrected it.
4. While it builds, watch the decision board on the Aretuza.Code sessions board. When it fills with questions about what you meant, the spec is missing an answer: add it to the spec, not only to your reply. If you start from a vague request, you can Summon an Enricher, the class that turns a vague request into a spec under `docs/specs` through research, two options, your choice and a plan in small slices. Done when every question the session asked has its answer in the spec file.
5. At the end, ask for evidence for each acceptance criterion. Done when every criterion has a passing test or a command output, or a plain "not met" that you then fix in the spec or the code.
6. Write the pull request description as a short spec: what changed, where, and what is not in it. Done when a reviewer can read it without opening the chat.

## Common mistakes

- **A wish list instead of criteria.** The spec says "fast", "clean" or "user friendly". The agent cannot check any of it and neither can you. Fix: rewrite each line as a statement that a test, a command or a look at the screen can prove true or false.
- **Answers that stay in the chat.** You answer the agent's questions in the conversation, the session ends, and the next session asks the same questions or guesses differently. Fix: every answer goes into the spec file, and you commit it.
- **No out of scope.** The agent adds an admin page, a settings screen or a refactor you never asked for, and the pull request doubles in size. Fix: list what not to do, especially the things a helpful developer would be tempted to add.
- **Exact everywhere, or exact nowhere.** A spec that names every variable hides the goal and goes stale at once; a spec that names nothing leaves money, data and errors to chance. Fix: be exact about stored data, money, public interfaces, errors and security, and leave the rest to the agent.
- **Fixing the code but not the spec.** The result is wrong, you patch the code by hand, and the spec still says the old thing. Fix: change the spec first, then the code, in the same pull request.
- **A spec that goes stale.** The plan changed halfway, the spec did not, and three weeks later a new session builds the old idea again. Fix: update the spec when the plan changes, and write each pull request description as a short spec.

## Checklist

- The spec has a goal of one or two sentences.
- Every acceptance criterion can be checked by a test, a command or something you can see.
- The limits name what must not change and the formats that must be kept.
- Out of scope lists what a helpful agent would be tempted to add.
- The agent listed gaps before it wrote code, and the answers are in the file.
- The riskiest decision had a checkpoint.
- At the end, each criterion has evidence or a plain "not met".
- The pull request description says what changed and where.

## Going deeper

- [Understanding Spec-Driven-Development: Kiro, spec-kit, and Tessl](https://martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html) by Birgitta Böckeler: a careful look at spec tools for agents, with a warning that heavy spec workflows can add review work and a false sense of control.
- [Getting AI to Work in Complex Codebases](https://github.com/humanlayer/advanced-context-engineering-for-coding-agents/blob/main/ace-fca.md) by Dex Horthy: how a small team uses research, a written plan and then the build in a large existing codebase, with the context kept small at each step.
- [Spec Kit](https://github.com/github/spec-kit) from GitHub: an open toolkit that walks an agent through spec, plan, tasks and code, useful to try once on a small feature.
- [OpenSpec](https://openspec.dev): a light spec framework where each change is proposed, applied and then archived, and archiving updates the specs, so they do not go stale.
- [Best practices for Claude Code](https://code.claude.com/docs/en/best-practices): the official advice on writing a specific prompt, letting Claude interview you until it can write a spec, and giving it a check to run and a spec to review against.
- [The Modern Software Developer](https://themodernsoftware.dev): the course site of Mihail Eric's Stanford course CS146S, which covers spec-driven development among its topics.
