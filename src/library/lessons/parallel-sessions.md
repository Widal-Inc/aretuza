---
id: parallel-sessions
title: Run several sessions at once
minutes: 40
---

## Why it matters

A session that runs a long test suite or works through a plan can take minutes without you. If you sit and watch it, those minutes are lost. A second session on a second job can use them. That is the reason to run sessions in parallel: while one agent works, you answer another, and two pieces of work move forward at once.

This goes wrong in two ways. The first is files. Two sessions in the same folder see each other's half-finished edits. One runs the tests, finds them broken by the other's change, and "fixes" them by undoing it. Micah Villmow saw his safety check stop exactly this: one agent was not in its own worktree, noticed files another agent had changed, and tried to revert them in the middle of the other agent's work.

The second is you. Every session asks questions, needs decisions and produces work to review. A session that waits twenty minutes for your answer makes no progress in those minutes, and a pile of unreviewed changes is not progress either. Tomas Reimers, asked how many sessions he can run, said the limit is his own thinking, not the tools.

So parallel work needs two things: each session gets its own copy of the code, and you add sessions only as fast as you can keep up with them.

## How it works

### What sessions share

Each session has its own context and its own process. It does not see the other sessions' conversations. But on one computer, sessions share more than you might think:

- **The folder.** Sessions started in the same folder edit the same files.
- **The git state.** The current branch and the staging area belong to the folder. If one session switches branches, the other is suddenly on a different branch too.
- **Ports and services.** Two dev servers cannot both listen on port 3000, and two test runs against one local database step on each other's data.
- **Your attention and your limits.** Every session draws on the same plan limits and the same person.

### Git worktrees

A **git worktree** is a second working folder of the same repository, with its own files and its own branch, sharing the history with your main checkout. A change in one worktree does not appear in the other until you commit and merge it. That makes it the usual way to keep sessions apart.

You can create one by hand with `git worktree add`, or let the agent do it. In Claude Code, `claude --worktree <name>` creates a worktree under `.claude/worktrees/<name>/` on a new branch named `worktree-<name>`, and starts the session in it. When you leave a worktree with changes in it, Claude Code asks whether to keep or remove it.

A worktree is a fresh checkout, so two things are missing at first: installed dependencies and ignored files such as `.env`. A `.worktreeinclude` file at the repository root lists ignored files to copy into each new worktree. For dependencies, keep the install command in your instruction file so the agent runs it.

Worktrees separate files, not everything else. A database, a port, a cache or an outside service is still shared, so give each worktree its own port and, where tests write data, its own database.

Other ways work too. Simon Willison uses separate fresh checkouts in different folders. Mario Zechner skips worktrees and gives each session a separate package of his code, with a rule that an agent never touches another agent's files. That needs code with clear module lines and careful job choices; worktrees are the safer default.

### Your work changes

With several sessions, you type less code and do three other things: choose tasks, answer questions and check results.

- **Choose well bounded jobs.** Each job should be separate from the others: different files, no shared decisions, a clear check for done. Two halves of one tightly linked change belong in one session, or they come back with two different ideas of the same interface.
- **Keep one first in line.** Dex Horthy works on no more than two hard tasks at a time, with one of them first in line: when it needs him, it gets him. The second gets his time while the first one runs.
- **Look in when a session needs you, not on a timer.** Cycling through tabs every few minutes costs attention and still misses the moment a session asks. Turn on a notice that tells you when a session needs you.
- **Redirect early.** If a session seems to head the wrong way, give it a minute or two, then interrupt it and redirect. Waiting until it is done costs more.

### How fast to grow

Mihail Eric's advice is to get very good with one agent first, then add a second only for a separate, well bounded change, and a third only when you are sure of the first two. Copying someone who runs many sessions at once skips the part where you learn to choose jobs and review fast. Your repo matters too: if a session cannot check its own work (see the lesson on agent-ready repos), more sessions only bring more to review.

The measure is simple: how long did each session wait for you? While the waits stay short, you can add one more.

## Walkthrough

You work on `shop-api`, a made-up TypeScript service. Two jobs are on your list: add coupon codes to checkout (hard, first in line) and fix the currency format in invoice emails (small). You run them side by side in Claude Code.

### Step 1: Check that the jobs do not overlap

Ask a quick question in your main checkout first:

```text
Do not change any file. Which files would each of these two changes touch?
1. Coupon codes at checkout.
2. Show the currency symbol in invoice emails.
```

```text
1. Coupons: src/routes/checkout.ts, src/pricing.ts, src/db/coupons.ts, a new migration,
   test/unit/pricing.test.ts
2. Invoice emails: src/emails/invoice.ts, src/lib/money.ts, test/unit/money.test.ts
Shared: src/pricing.ts imports formatMoney from src/lib/money.ts.
```

One shared point. You decide that the invoice job owns `src/lib/money.ts`, and the coupons job must not change it.

### Step 2: Prepare worktrees once

Add two lines to your repo, once:

```bash
echo ".claude/worktrees/" >> .gitignore
printf ".env\n" > .worktreeinclude
```

And make sure your instruction file says how to set up a fresh checkout, for example "Set up: `npm run setup`". Each new worktree then gets `.env` copied in, and the agent knows to install.

### Step 3: Start each job in its own worktree

In one terminal:

```bash
cd ~/code/shop-api
claude --worktree coupons -n coupons
```

```text
Add coupon codes to checkout, as described in docs/specs/coupons.md.
Run npm run setup first. Use PORT=3001 and the database shop_coupons for anything you start.
Do not change src/lib/money.ts; another session owns it.
Run npm run check after each step. When you need a decision, ask and stop.
```

In a second terminal:

```bash
cd ~/code/shop-api
claude --worktree invoice-currency -n invoice-currency
```

```text
In invoice emails, show the currency symbol before the amount (src/emails/invoice.ts).
Run npm run setup first. Use PORT=3002 and the database shop_invoice for anything you start.
Add a test in test/unit/money.test.ts. Run npm run check before you say you are done.
```

Each session now has its own folder under `.claude/worktrees/`, its own branch, its own port and its own database. The `-n` name shows on the prompt bar and in the `/resume` picker, so you can tell them apart.

### Step 4: Get a notice when a session needs you

Add a `Notification` hook to `~/.claude/settings.json`, so your Mac tells you when a session waits:

```json
{
  "hooks": {
    "Notification": [
      {
        "matcher": "",
        "hooks": [
          {
            "type": "command",
            "command": "osascript -e 'display notification \"A session needs you\" with title \"Claude Code\"'"
          }
        ]
      }
    ]
  }
}
```

Now stop switching tabs to check. Work on something else, or review, until a notice comes.

### Step 5: Work the queue

A notice comes from `coupons`:

```text
Should a coupon apply before or after shipping costs? The spec does not say.
I stopped here and changed nothing else.
```

Answer it first, because coupons is first in line: "Before shipping. Add that to the spec." Then look at `invoice-currency`. It says it is done; you read its test output and its diff before you believe it.

Later you notice coupons writing a new pricing engine instead of adding a step to the existing one. You give it a minute, then press `Esc` to interrupt and redirect:

```text
Stop. Do not replace the pricing code. Add the coupon as one more step in
applyDiscounts() in src/pricing.ts, and keep the existing tests passing.
```

### Step 6: Bring the work back

When a job is done, its session commits on its own branch and you open a pull request from it, the same as for any branch. `git worktree list` shows every worktree and its branch. When you exit the session, Claude Code asks whether to keep or remove its worktree; remove it once the branch is pushed.

If both branches touched nearby code, the second one to merge may conflict. Ask its session to rebase on the main branch and run `npm run check` again, rather than fixing the conflict by hand.

### Step 7: Count the waits

At the end of the day, write down for each session how often it waited for you and for how long. Made-up example: coupons waited three times, the longest for twenty-five minutes while you read the invoice diff. That long wait is the signal: you were not keeping up with two. Add a third session only on a day when the waits stay short.

### In Codex

Codex can start a session in its own managed worktree with `codex --worktree`, and inside a session `/worktree` starts or continues a chat in one. In Codex 0.154 managed worktrees are an experimental feature that is off by default (`codex features list` shows it), so turn it on with `/experimental` or start with `codex --enable worktrees --worktree`. Codex's docs describe the same `.worktreeinclude` file for the managed worktrees of its desktop app. For notices, turn on the terminal app's notifications in `~/.codex/config.toml`:

```text
[tui]
notifications = true
```

### In Antigravity CLI

The help of `agy` shows no worktree option, so create the worktree yourself and start the agent inside it:

```bash
git worktree add ../shop-api-invoice -b invoice-currency
cd ../shop-api-invoice
agy
```

Remove it with `git worktree remove ../shop-api-invoice` when the branch is merged.

## Try it on your work

1. Pick two jobs for today that touch different files. Ask a session which files each would change, without changing anything, and settle any shared file. Done when each shared file has one owner.
2. Start each job in its own worktree, with its own port and database if it runs the app. Done when `git worktree list` shows both and neither session sees the other's changes.
3. Turn on a notice for when a session needs you, and stop checking tabs by hand. Done when you got through an hour without cycling tabs.
4. When a session heads the wrong way, wait a minute or two, then interrupt and redirect. Done when you redirected once instead of waiting for a wrong result.
5. At the end of the day, write down how long each session waited for you. Add a third session only if those waits stay short.
6. On the Aretuza.Code sessions board (`aretuza ui`), the tower shows all your sessions at once, sorted by what they need: press `n` to jump to the next one that needs you, and start the Aretuza.Code menu bar app to get a notification when one does. When two sessions change the same file, a Shared files line names them; a practice card in the Library then says what to do, and its Did I do it? button says yes once the session made a git worktree, or no longer shares a folder, a branch or files with another session. If one session holds two jobs, Split off in its Requests tab moves one into a session of its own.

## Common mistakes

- **Two sessions in one folder.** You give each its own branch but start both in the same folder, so one switches branches under the other. Give each session its own worktree or clone, not only its own branch.
- **A worktree with nothing in it.** The new worktree has no dependencies and no `.env`, and the agent spends its first turns guessing. Use `.worktreeinclude` for ignored files, and put the setup command in the instruction file.
- **Shared ports and databases.** Both sessions start the app on the same port, or run tests against the same database, and get each other's errors. Give each session its own port and its own database.
- **Watching tabs on a timer.** You check every tab every few minutes, lose focus each time and still miss the moment a session asks. Use notices, and answer the session that is first in line first.
- **Adding sessions faster than you review.** Five sessions finish, and five diffs wait for a careful read. Add a session only while you keep up with the questions and reviews of the ones you have.
- **Splitting one change across sessions.** Two sessions build two halves of one feature and come back with two different data formats. Keep tightly linked work in one session, and split only jobs that are separate.

## Checklist

- Single sessions go well before you add a second.
- Each job is well bounded, with its own files and its own check for done.
- Each session has its own worktree or clone, not only its own branch.
- New worktrees get their ignored files and run the setup command.
- Sessions that run the app have their own port and database.
- A notice tells you when a session needs you, and one job is first in line.
- You redirect a stray session after a minute or two, not at the end.
- You add a session only while the waits stay short.

## Going deeper

- [Run parallel sessions with worktrees](https://code.claude.com/docs/en/worktrees): Claude Code's guide to `--worktree`, `.worktreeinclude`, cleanup and subagents in their own worktrees.
- [Git worktrees in Codex](https://learn.chatgpt.com/docs/environments/git-worktrees): how the Codex desktop app creates managed worktrees, hands work back to your local checkout and cleans up.
- [git-worktree](https://git-scm.com/docs/git-worktree): the full reference for `git worktree add`, `list` and `remove`.
- [Embracing the parallel coding agent lifestyle](https://simonwillison.net/2025/Oct/5/parallel-coding-agents/): Simon Willison on which jobs he runs in parallel, how he keeps them apart, and why review speed is the real limit.
- [Minions: Stripe's one-shot, end-to-end coding agents](https://stripe.dev/blog/minions-stripes-one-shot-end-to-end-coding-agents): how one company runs many unattended agents at once, each in its own isolated machine, from a task to a pull request that a person reviews.
- [My AI Adoption Journey](https://mitchellh.com/writing/my-ai-adoption-journey): Mitchell Hashimoto's path from chat to one background agent that takes well understood tasks while he does deeper work, and why he keeps it to one for now.
