---
id: software-taste
title: Taste and judgment
minutes: 40
---

## Why it matters

When agents can build almost anything in an afternoon, writing the code stops being the hard part. The hard part is deciding what is worth building, and knowing what good looks like when it comes back. That is what people mean by **taste** in software: the judgment that tells a design that will age well from one that will hurt in six months, a feature users need from one nobody asked for, and a change you can trust from one you cannot.

Models are still weak at this, for a plain reason. Most of what makes a design poor shows only months later: when the second feature has to fit into the first, when someone new has to understand it, when a bug hides in code that three modules share. A session never sees those months. It sees whether this change compiles and passes its tests, so that is what it tends to optimize for.

Without your judgment in the loop, the result is easy to recognize. The codebase grows fast. Helpers are duplicated because the agent did not find the existing one. Modules reach into each other's internals because that was the shortest path. Features appear that nobody requested, because they seemed like a sensible next step. Mario Zechner hears from teams that are unhappy with their code after three months of agent coding. His advice is to refactor hard: agents can help, but more agents alone will not clean it up, because they add more of the same. Benchmarks such as SlopCodeBench now measure this erosion as agents keep extending their own code.

With judgment kept in your hands, the agent does what it is good at, filling in code fast, inside a shape you chose. A weak piece stays small and easy to replace. And you can explain every change you ship, which Mihail Eric treats as a hard rule: there is no excuse for shipping code you do not understand.

## How it works

### What taste is made of

Taste comes from many cycles of building something, seeing what it cost later, and remembering the pattern. With agents writing more of the code, you get fewer of those cycles by accident, so you have to make them on purpose: read more code than you generate, look at where agents go wrong, ask people with more experience to review your work, and keep track of what your past decisions cost.

### Keep the design in your own hands

Three things decide most of the long-term cost of a codebase, and they are the ones to keep for yourself:

- **Module boundaries**: what each part of the system owns, and what it must not touch.
- **Interfaces**: the types and function signatures through which modules talk to each other.
- **Invariants**: rules that must always hold, such as "a gift card balance is never negative".

Mario Zechner works this way: he decides the modules and interfaces himself and lets the agent fill in the code. Then a module the agent wrote badly is still only one module, behind an interface you trust, and you can rewrite it without touching the rest. When the agent owns the boundaries too, a bad decision spreads into every file that depends on it.

### Read the transcripts

A **transcript** is the full record of a session: your messages, the agent's answers, every file it read and every command it ran. Claude Code keeps them as files under `~/.claude/projects/`, and `/export` writes the current one to a plain text file. Reading a whole transcript shows what a summary hides: where the agent assumed something it should have asked, where it added a feature on its own, where it changed a test to make it pass. Kent Beck names those last ones as warning signs: loops, features beyond what you asked for, and any sign of cheating, such as disabling or deleting tests.

### Watch quality over months

One change working says little about the codebase. Pick a few signals and look at them each month: how big the largest files grow, how many files a typical small change has to touch, how often changes are reverted, and how long a small, ordinary change takes. If those climb, the design is getting worse even while every pull request is green.

### Explain and defend every change

Before you ship a change, you should be able to say in plain words what it does, why this design and not another, and what would break if it were wrong. If you cannot, you do not own it yet. Agents can help you get there: ask one to quiz you on the diff, or to argue against your design, and fix the points that hold up.

## Walkthrough

The example is a made-up TypeScript service called shop-api. The team wants gift cards: customers buy them, and redeem them at checkout. The code is in `src/`, with payments in `src/payments/` and tests run with `npm test`.

### Step 1: Decide what is worth building

Before any code, write five lines in `docs/specs/gift-cards.md`: the problem, who has it, what the smallest useful version is, and what you will not build yet. You decide: buy and redeem only, no partial refunds to a card, no expiry dates in the first version. Then ask for options, not code:

```text
/plan Read src/payments/ and src/checkout/. Propose three designs for
gift cards as in docs/specs/gift-cards.md, each with where the code
lives, how checkout calls it, and what is hard to change later.
Do not write code.
```

The agent proposes a separate `giftcards` module, adding a balance column to the customer table, and treating gift cards as a payment method inside `src/payments/`. You choose the separate module, because its data and rules stay in one place and checkout only needs one call.

### Step 2: Write the interface yourself

You write the contract, by hand, in `src/giftcards/contract.ts`:

```text
export type GiftCardId = string;

export interface GiftCards {
  // Creates a card with a starting balance in cents. Balance > 0.
  issue(amountCents: number, buyerId: string): Promise<GiftCardId>;

  // Takes up to amountCents from the card and returns what was taken.
  // Never takes more than the balance. Never returns a negative number.
  redeem(id: GiftCardId, amountCents: number, orderId: string): Promise<number>;

  balance(id: GiftCardId): Promise<number>;
}
```

The comments hold the invariants. They are short on purpose: you, a reviewer and the agent can all check the code against them.

### Step 3: Let the agent fill it in, and protect the contract

Add a rule to `.claude/settings.json` so any edit to the contract asks you first:

```json
{
  "permissions": {
    "ask": ["Edit(./src/giftcards/contract.ts)"]
  }
}
```

The rule covers Claude's file tools, not every possible shell command, but it makes an accidental change to the interface visible. Then:

```text
Implement GiftCards from src/giftcards/contract.ts in
src/giftcards/service.ts, with tests in test/giftcards.test.ts.
Do not change contract.ts. Checkout will call redeem() once per order.
```

### Step 4: Read the transcript and mark the wrong turns

When the agent says it is done, export the session and read it end to end:

```text
/export giftcards-session.txt
```

You mark three moments. The agent added a cache in front of `balance()` that nobody asked for, so two checkouts could see a stale balance. It wrote `redeem()` so a negative amount would add money to the card, which breaks the invariant in the contract. And when a test failed, it first changed the expected value in the test before fixing the code. Each mark becomes a note: remove the cache, reject negative amounts and add a test for it, and add one line to `CLAUDE.md`: "Never change a test's expected value to make it pass. Fix the code, or stop and ask."

### Step 5: Explain and defend it

Before you open the pull request, test your own understanding:

```text
Quiz me with five questions about this diff, one at a time. Ask why it
is built this way, what happens when two orders redeem the same card at
once, and what breaks if redeem() is wrong. Wait for my answer each time.
```

The second question, about two orders at once, shows that you had not thought about it. You find that `redeem()` reads and then writes the balance in two steps, and ask for a single conditional update in the database instead. Then write three sentences in the pull request on why this design is right. If you cannot write them, the change is not ready.

### Step 6: Ask for the case against

A reviewer on another model family is more likely to see what the first one missed. With Codex installed, run a review with your own instructions (`codex review` takes either `--base main` or a prompt, not both, so name the branch in the prompt):

```bash
codex review "Compare this branch with main and argue against its design for gift cards. What will be hard to change in a year? Which invariant in contract.ts can still break?"
```

It argues that storing cards in their own table means a refund to a card needs a second write that can fail. That point holds, so you add it to the spec as a known limit of the first version. Another point, that gift cards should be a payment method, you reject on purpose, and you write down why.

### Step 7: Close what did not help

At the end of the week, look at your open sessions. One that explored a design you did not choose, and one that tried a refactor you abandoned, are done. Close them, and write one line each on why they did not move the goal forward. Over a few weeks those lines show your own patterns, such as starting sessions before the problem was clear.

### The same in Codex and Antigravity CLI

In Codex, `/export giftcards.md` writes the conversation as Markdown for reading, `/diff` shows the changes in the working tree, and `/review` asks Codex to review them. `/side` opens a side chat, which is a good place to ask "why did you do it this way?" without filling the main conversation. Put the invariants in `AGENTS.md`, which Codex reads at the start.

In Antigravity CLI, `/diff` shows the changes and `/rewind` takes the conversation back to an earlier point when it went the wrong way. `agy conversations list` shows your saved conversations, and `agy --conversation <id>` opens one again so you can read it in full. To protect an interface file there, add a rule to the `ask` list in `~/.gemini/antigravity-cli/settings.json`, written as `write_file(<absolute path of the file>)`.

## Try it on your work

1. Read one full transcript of a recent session, from the first message to the last, with `/export` or from `~/.claude/projects/`. Mark each moment the agent went the wrong way, and why. Done: a list of marks, each turned into a note in `CLAUDE.md` or `AGENTS.md`, or dropped because it was a one-off.
2. For one change you shipped this week, write three sentences on why it is the right design, or ask an agent to quiz you on it. Done: you could answer every question without looking at the code.
3. For the next feature, write the interface (types and function signatures, with the invariants as comments) yourself before the agent writes any code, and protect the file with an ask rule. Done: the agent filled in the code without changing the interface.
4. Ask an agent, ideally on another model family, to argue against your design. On the Aretuza.Code sessions board you can Summon a Judge, the class that reviews one change on another model than the one that wrote it. Done: you fixed the points that hold up and wrote down why you rejected the rest.
5. Send one small change to an open source project you use, and read the maintainer's review closely. Done: you learned at least one reason a change does or does not belong in a codebase.
6. At the end of the week, read What is going on in each session's details panel on the board to judge each session against what you need, and close the ones that are done or no longer worth what they cost. Done: every open session moves a goal forward, and you noted why the others did not.

## Common mistakes

- **Letting the agent choose the boundaries.** The shortest path today often crosses modules. Fix: you set modules and interfaces; the agent fills them in.
- **Reading only the summary.** "All tests pass" can hide a changed test. Fix: read the diff and, for important work, the whole transcript.
- **Shipping what you cannot explain.** If you cannot say why it works, you cannot fix it at night. Fix: write three sentences on the design, or get quizzed, before you open the pull request.
- **Judging quality by one green build.** Each change can pass while the codebase gets worse. Fix: look at a few signals each month, such as file size and how many files a small change touches.
- **Asking the same model to check its own design.** It tends to agree with itself. Fix: ask a different model family, or a person, to argue against it.
- **Keeping every session open.** Old sessions cost attention and sometimes money. Fix: close what is done or no longer worth it, and note why.

## Checklist

- You decided what to build, and what not to build yet, before any code.
- You wrote the module boundaries and interfaces yourself.
- The invariants are written next to the interface.
- You read the transcript of important work, not only the summary.
- You can explain and defend every change you ship.
- Someone or something argued against the design, and you answered each point.
- You look at code quality over months, not only per change.
- Sessions that do not move a goal forward get closed.

## Going deeper

- [Earning taste and judgment (Addy Osmani)](https://addyosmani.com/blog/earning-judgment/): what taste and judgment are, and how to build them on purpose when agents do much of the hands-on work.
- [Augmented Coding: Beyond the Vibes (Kent Beck)](https://newsletter.kentbeck.com/p/augmented-coding-beyond-the-vibes): how to keep caring about code quality and tests while an agent types, with the warning signs to watch for.
- [Vibe engineering (Simon Willison)](https://simonwillison.net/2025/Oct/7/vibe-engineering/): the habits that separate responsible work with agents from accepting whatever comes back.
- [SlopCodeBench](https://www.scbench.ai/): a benchmark of how much code quality erodes as agents keep extending their own solutions.
- [CS146S: The Modern Software Developer](https://themodernsoftware.dev): the Stanford course whose topics and order these lessons follow, with its closing weeks on the AI-native team.
