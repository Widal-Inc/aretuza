---
id: software-factory
title: The software factory
minutes: 45
---

## Why it matters

Most teams start with agents one person at a time. Each developer has their own prompts, their own habits and their own idea of done. The results vary from person to person and day to day, the same mistakes come back every week, and nobody can say what the agents did last month or whether it was worth it.

A **software factory** is one way to fix that. It runs most routine software work through agents along one fixed path, while people set the goals and the rules. Mihail Eric calls it the machine that builds the machine. In his view people keep two jobs on purpose: deciding what to build, and reviewing what comes out. Everything between those two points is a path that work flows along, the same way each time.

Without that path, teams tend to fail in one of two ways. Some never automate anything, because each attempt is a one-off. Others let agents loose with no gate, and the code grows faster than anyone reads it. Dex Horthy describes where that ends: an alert fires at night, an agent tries a fix and fails, a stronger agent fails too, and now a person must step in on code nobody has read for months. Mario Zechner warns that a hundred agents can damage a codebase in three months more than a hundred engineers could, because they write so much more code.

With a factory, a chore such as fixing a failing check becomes a known routine: it starts from a known trigger, runs in a safe place, comes back as a pull request, passes the same checks as any human change, and gets a human yes or no. When something goes wrong, the cause becomes part of the factory, so the same mistake gets rarer. Expect this to be gradual. Even the companies that build and sell factories say only about a third of their code is made fully by agents ([Mihail Eric on Latent Space](https://latent.space/p/cs146s/)).

## How it works

A factory has a few parts. None of them is new; what is new is putting them in one line with an agent in the middle.

### Intake: where work comes from

A **trigger** is the event that starts a job. Common triggers are an issue with a certain label, a message in team chat, an alert from monitoring, a failing check, or a schedule such as every night at two. In practice many "event" triggers are a scheduled job that looks for events, or a webhook, which is a message one system sends another when something happens.

### The chore card

A **chore** is a task the team does again and again: fix a failing test, update a dependency, add a missing translation, write the changelog. Before an agent can do a chore well, someone writes down how it is done: where it starts, what done means, which checks must pass, what the agent may change and what it must not touch. This written card is the most important part of the factory, because it turns your team's habits into something every run follows.

### A separate, safe place

Each job runs in its own workspace, so it cannot disturb your work or another job's. That can be a git worktree on your machine, a container, a cloud session or a CI runner. The safe part comes from the security lesson: limited network access, no long-lived secrets, and permissions that allow the chore and little else.

### The same gate for everyone

The agent hands back a **pull request**, small and with evidence, such as the test output, and a link to the trigger. Then it goes through the same gate as any change from a person: the same required checks, set with branch protection so that nothing merges while a check fails, and the same rule for review. A factory that lets agent changes skip checks "because they are only chores" stops being trustworthy the first time one breaks production.

### People at two points

People decide what goes into the factory: which chores, written how. And people review what comes out. Review does not have to mean reading every line of every change. It means someone with judgment decides, using the evidence, and reads closely where the risk is high, such as sign in, payments and stored data.

### The feedback rule

When a mistake gets through, do not only fix it in your reply to the agent. Put the cause into the repository: a line in `CLAUDE.md` or `AGENTS.md` (the files agents read at the start of each session), a skill, a permission rule or hook, or a test that fails when the mistake comes back. Each of these makes every later run better, not only the next one. This is what makes a factory improve instead of repeat.

### Public examples

Stripe runs coding agents it calls Minions: a run usually starts from a chat thread or an automatic ticket about a flaky test, works in an isolated, pre-warmed development machine, runs lint and selected CI tests with at most two rounds of CI, and opens a pull request that an engineer then reviews ([Stripe](https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents)). An OpenAI team built a product where agents wrote all the code, and spent their own time on the environment instead: a short `AGENTS.md` that points to docs in the repository, custom linters that enforce the architecture, and recurring agents that open small cleanup pull requests ([OpenAI](https://openai.com/index/harness-engineering/)).

## Walkthrough

The example is a made-up TypeScript service called shop-api, with tests that run with `npm test` and a CI job named `checks`. Tests that fail now and then (called **flaky** tests) keep blocking merges, and fixing them is a chore the team does every week.

### Step 1: List the chores and pick one

You list what the team did more than twice last month: fix a flaky test, bump a patch version, update the changelog, answer "where is X configured". You pick the flaky test, because it has a clear start (a test that failed on main), a clear check (the test passes many runs in a row) and a small blast radius.

### Step 2: Write the chore card

Create `docs/chores/fix-flaky-test.md`:

```markdown
# Chore: fix a flaky test

Starts when: an issue names a test that failed on main but passes on retry.

Done means:
- The cause is named in one or two sentences in the pull request.
- The test passes 20 runs in a row: `npm test -- --repeat 20 <file>`.
- `npm test` passes in full.

You may change: the test file, and the code it tests.
You must not: raise a timeout, add a retry, or skip the test.
Hand back: a pull request that links the issue and shows the 20 runs.
```

The `--repeat` option is a made-up option of shop-api's own test script. Use whatever your test runner offers to run one file many times.

### Step 3: Run it once by hand

Before you automate a chore, run it once and watch. Start a session in its own worktree:

```bash
claude -w flaky-refund-test
```

```text
Follow docs/chores/fix-flaky-test.md for issue 57: "refund is
idempotent" in test/refunds.test.ts fails about one run in ten on main.
```

The agent reads the card, runs the test twenty times and sees two failures, and finds that two refunds in the test share one in-memory store that a previous test does not reset. It adds a reset in `beforeEach`, runs the test twenty times with no failure, runs the full suite, and opens a pull request. You learn two things: the card was clear enough, and the run took about ten minutes.

### Step 4: Connect a trigger

Now let the chore start from the issue itself. In Claude Code, run `/install-github-app`. It installs the Claude GitHub App, stores a secret, and prepares a pull request with a workflow that answers when someone mentions `@claude` in an issue or pull request. The workflow looks like this:

```yaml
name: Claude Code
on:
  issue_comment:
    types: [created]
  pull_request_review_comment:
    types: [created]
jobs:
  claude:
    if: contains(github.event.comment.body, '@claude')
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
      issues: write
      id-token: write
      actions: read
    steps:
      - uses: actions/checkout@v6
        with:
          fetch-depth: 1
      - uses: anthropics/claude-code-action@v1
        with:
          anthropic_api_key: ${{ secrets.ANTHROPIC_API_KEY }}
```

Add one line to `CLAUDE.md` so every run finds the card: "To fix a flaky test, follow docs/chores/fix-flaky-test.md." From now on, a teammate who triages issue 63 writes a comment: "@claude this is a flaky test, please fix it." The job runs on a fresh GitHub runner, which is the separate, safe place, works on its own branch, and replies on the issue with what it changed. Only people with write access to the repository can start it this way.

### Step 5: Make the gate the same for everyone

In the repository's branch protection for `main`, require the `checks` job to pass and require one approving review before merge. Add a `CODEOWNERS` file so that changes to the riskiest folder always need its owners:

```text
/src/payments/ @shop-api/payments-reviewers
```

Agent pull requests and human pull requests now meet exactly the same rules, and nobody has to remember them.

### Step 6: Review what comes back

The pull request for issue 63 is green. The diff, though, shows this:

```text
-  }, 2000);
+  }, 30000);
```

The agent made the test pass by giving it fifteen times longer to finish. That hides the problem instead of fixing it, and the card forbids it. You request changes with a short note, and the next run finds the real cause: a missing `await` on a database write.

### Step 7: Turn the mistake into a rule and a test

A note in a review fixes one pull request. A test fixes every later one. Add `scripts/check-test-timeouts.sh`:

```bash
#!/bin/bash
# Fails when a test sets a timeout of 10 seconds or more.
if grep -rnE "\}, [0-9]{5,}\);" test/; then
  echo "A test raises its timeout to 10 seconds or more. Find the cause instead." >&2
  exit 1
fi
```

Run it in the `checks` job with a step `- run: bash scripts/check-test-timeouts.sh`. Now the gate itself rejects the shortcut, for agents and people alike, and the card's rule is backed by a check instead of hope.

### Step 8: Count what merges without changes

Label the chore's pull requests `agent-fix`, and once a week list the merged ones:

```bash
gh pr list --state merged --search "label:agent-fix" --json number,title,mergedAt --limit 50
```

For each, note whether it merged as the agent wrote it or needed changes. In made-up numbers: in the first week two of five merged without changes; after the timeout check and two more lines in the card, the fourth week had seven of eight. That ratio tells you whether the chore is ready for less of your attention, and the misses tell you what to add to the card next.

### The same in Codex and Antigravity CLI

Codex runs a chore without a terminal session through `codex exec`, and can give it a fresh worktree and its sandbox:

```bash
codex exec --worktree --sandbox workspace-write "Follow docs/chores/fix-flaky-test.md for issue 57."
```

Codex reads `AGENTS.md`, so put the pointer to the card there too. `codex review --base main` reviews the result before a person looks.

Antigravity CLI runs one prompt with no interaction in print mode:

```bash
agy --mode accept-edits --sandbox -p "Follow docs/chores/fix-flaky-test.md for issue 57."
```

`--sandbox` keeps its commands inside the terminal sandbox, and `--remote-agent` runs the conversation on remote agents instead of your machine.

## Try it on your work

1. List the chores your team did more than twice in the last month. Done: a list of at least five, each with how often it happens.
2. Pick one with a clear start, a clear check and a small blast radius, and write its card in `docs/chores/`: where it starts, what done means, which checks must pass, what it may and must not change, and what it hands back. Done: a teammate who never did the chore could follow the card.
3. Run it once by hand in a worktree, from the card alone. If you use the Aretuza.Code sessions board, the session shows on the tower while it runs, and the CI and deploys floor shows whether its change passes and ships. Done: the run ended in a pull request, or you know exactly where the card was unclear.
4. Check that this pull request meets the same required checks and review rule as a person's. Done: branch protection requires them, and nothing in the path skips them.
5. When a run goes wrong, put the fix into the repository as a card line, a rule or a test, not only into your reply. Done: the next run cannot repeat the same mistake without a check failing.
6. After a few runs, count how many of these pull requests merged without changes. If your team runs sessions on a Widal.Factory hub, they show in the same tower in their own robe color next to your local ones. Done: you have the ratio, and you know the most common reason for changes.

## Common mistakes

- **Automating before doing it by hand.** A chore you never ran with an agent hides surprises. Fix: run it once by hand from the card, then add the trigger.
- **A softer gate for agents.** Skipping checks or review for "small" agent changes is how a factory breaks production. Fix: the same branch protection and the same review rule for every change.
- **Fixing mistakes only in chat.** Telling the agent "do not do that" fixes one run. Fix: add the cause to the card, `CLAUDE.md`, a hook or a test, so every run gets it.
- **Starting with a risky chore.** Payments migrations make poor first chores. Fix: begin with chores that have a clear check and a small blast radius, and widen from there.
- **Too many triggers at once.** Ten chores going live together give you a flood of pull requests and no time to learn from any. Fix: one chore at a time, until it merges without changes most of the time.
- **Nobody reads the code anymore.** A factory where people only press merge leaves no one who can fix it at night. Fix: keep reading the changes in risky areas, and rotate who reviews, so knowledge of the code stays with people.

## Checklist

- Each automated chore has a written card in the repository.
- Each chore was run by hand at least once before it got a trigger.
- Jobs run in a separate place with limited network and no long-lived secrets.
- Every change, from an agent or a person, passes the same required checks.
- A person decides every merge, and reads closely in risky areas.
- Every mistake that got through became a card line, rule, hook or test.
- You count how many agent pull requests merge without changes.

## Going deeper

- [CS146S: The Modern Software Developer](https://themodernsoftware.dev): the Stanford course whose topics and order these lessons follow, with the software factory as one of its themes.
- [The Factory Model (Addy Osmani)](https://addyosmani.com/blog/factory-model/): why the work moves from writing code to building and checking the system that writes it.
- [Minions: Stripe's one-shot, end-to-end coding agents (Stripe)](https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents): a real factory in detail, from trigger to isolated machine to reviewed pull request.
- [Harness engineering (OpenAI)](https://openai.com/index/harness-engineering/): what a team did instead of writing code, so that agents could write all of it.
- [Effective harnesses for long-running agents (Anthropic)](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents): how a feature list, a progress file and small steps keep long agent work on track.
- [Claude Code GitHub Actions (Claude Code docs)](https://code.claude.com/docs/en/github-actions): how to run Claude Code from issues, pull requests and schedules in your repository.
