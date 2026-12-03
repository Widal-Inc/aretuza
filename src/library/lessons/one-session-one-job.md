---
id: one-session-one-job
title: One session, one job
minutes: 35
---

## Why it matters

A session is easy to keep open. You start it to fix one bug, and while it is there you ask it to fix a typo, then a question about logging, then a library upgrade, then the start of a new endpoint. Each request is small, and by the end of the day the session holds five jobs.

That has three costs. The first is money: on every turn the harness sends the whole conversation to the model again, so the fifth job pays to re-read the first four on every turn. The second is quality: the model reads all of it each time, and old details pull at new work, so a name from the first job turns up in the fourth, or a decision from one job is applied where it does not fit. The third is lost work: a request you made at turn twelve was never done, and nothing reminds you, because it is buried under everything that came after.

There is a fourth cost for you. A session with five jobs is hard to review, because its changes are one mixed diff, and it is hard to find again, because its name says nothing about what is in it.

Keeping each session on one job fixes all of this. The context stays small and on topic, the diff is one change you can review as one, the name says what the session is for, and when the job is done you close it. Within one job, staying in the same session is often better than starting fresh, because the agent keeps the choices you already made, such as a style or the name of a type. The skill is telling the two apart.

## How it works

### What a session holds

A session is one saved conversation in one folder. The context window is everything the model reads on a turn: its built-in instructions, the project's instruction files, the files it opened, the output of every command, and the whole conversation so far. The harness sends all of it again on every turn. The prompt cache makes the repeated part cheaper while it is warm, but it does not make it free, and it does not make the model pay less attention to it. Run `/context` in Claude Code to see what fills the window, and `/usage` to see what the session cost.

### What one job is

A job is one outcome you can say in one sentence and review as one change, such as one diff or one pull request. "Refunds for paid orders" is one job, even if it takes three files and a whole afternoon. "Fix tax rounding, upgrade zod and add refunds" is three jobs. A follow-up belongs to the current job when it touches the same files or depends on decisions made in this session. It is a new job when you would describe it to a colleague as a separate task.

### The tools for keeping sessions apart

Claude Code gives you a few commands for this. Each one does something different with the conversation:

- `claude -n <name>` starts a session with a name, and `/rename <name>` names the one you are in. `claude --resume <name>` opens it again later, and `claude --continue` reopens the most recent one in this folder.
- `/clear` starts a new, empty conversation in the same terminal. `/clear <name>` gives the conversation you leave a name, so you can return to it with `/resume`.
- `/compact <focus>` replaces the history with a summary, for example `/compact keep the refund decisions and the test commands`. Use it at a natural break inside one long job.
- `/rewind`, or `Esc` twice on an empty prompt, rolls the conversation (and the files Claude edited) back to an earlier prompt. Use it when the session went the wrong way.
- `/branch <name>` copies the conversation so far and switches you into the copy, so you can try another approach without losing the first.
- `/btw <question>` asks a quick side question about the session without adding it to the history.

### Clear, compact, split or stay

These choices answer different situations:

- **Stay** when the next request is part of the same job. The agent remembers your choices.
- **Compact** when one long job has collected old detail you no longer need, such as long test output from an hour ago.
- **Clear** when the next request is a new job and nothing from this conversation matters to it.
- **Split** when a new job has grown inside this session and needs some of what was decided here. You move it out with a hand over note.
- **Close** when the job is done. Do not reuse the session for the next task just because it is open.

### The hand over note

A new session starts with the repository and nothing else. A hand over note is a short written message that gives it what the old conversation knew, without the clutter. It has these parts:

1. **What was asked:** the goal of the job in one or two sentences.
2. **Decisions made:** each choice with its reason, so the new session does not undo it.
3. **What is done:** with the files.
4. **What is left:** as a numbered list.
5. **Files that matter:** the paths to read first.
6. **How to check:** the command or manual test that shows the job works.

Keep it short. A note that pastes the whole conversation brings the clutter with it, and a note that says only "continue where we left off" brings nothing. Save it to a file when the job is big, so any agent can read it, including a different one.

### Two sessions in one folder

When two sessions work in the same folder at the same time, they can edit the same files and undo each other's work. Give a second session its own copy of the repository with a git worktree, which is a second checkout of the same repository in another folder. `claude -w <name>` starts a session in a new worktree. The lesson on running several sessions at once covers this in depth.

## Walkthrough

The example uses a made-up service called shop-api, written in TypeScript with npm. Every name, output and number below is made up, and the project's own scripts (`npm test`, `npm run dev`) belong to that made-up project.

### Step 1: Notice that the session holds several jobs

This morning you started a session to fix tax rounding in `src/pricing/tax.ts`. It is now mid afternoon, the session has run for hours, and its answers about a new refund endpoint mention tax rules that have nothing to do with refunds. You ask it to take stock, and you tell it not to change anything:

```text
Do not change any file. List every separate request I made in this session,
one line each, with its state: done, in progress, not started or dropped.
```

Claude answers:

```text
1. Fix tax rounding in src/pricing/tax.ts: done, tests pass.
2. Fix the typo in README.md: done.
3. Question about pino log levels: answered.
4. Upgrade zod to the next major version: not started.
5. Add POST /orders/:id/refund: in progress. Route and handler exist, no tests.
```

Request 4 got lost, and request 5 is a new job that grew inside a session made for something else.

### Step 2: Decide what stays and what moves

The session's own job, tax rounding, is done. The refund endpoint is a new job, and it needs a few decisions made here, such as which orders can be refunded. The zod upgrade has not started and needs nothing from this conversation. So the refund work moves out with a hand over, the zod upgrade gets its own session later, and this session closes.

### Step 3: Ask for the hand over

```text
Write a hand over for the refund endpoint to docs/handover/refund.md, for a new
session that has not seen this conversation. Sections: What was asked,
Decisions made, What is done, What is left, Files that matter, How to check.
At most 40 lines. Do not change any other file.
```

Claude writes the file:

```markdown
# Hand over: refund endpoint

## What was asked
Add POST /orders/:id/refund so support staff can refund a whole order.

## Decisions made
- Only orders in state PAID or SHIPPED can be refunded. Others return 409
  ORDER_NOT_REFUNDABLE, because a pending order has no payment to return.
- Errors use the helpers in src/lib/errors.ts, like every other route.
- The refund goes through payments.refund() in src/payments/client.ts, never
  straight to the provider, so retries and logging stay in one place.

## What is done
- Route and handler in src/routes/refunds.ts, registered in src/routes/index.ts.
- The happy path works by hand.

## What is left
1. Tests in tests/refunds.test.ts: refund works, wrong state gives 409,
   unknown order gives 404.
2. Write a ledger entry for the refund (src/ledger/entries.ts).

## Files that matter
src/routes/refunds.ts, src/routes/index.ts, src/payments/client.ts,
src/ledger/entries.ts, src/lib/errors.ts

## How to check
npm test, then with npm run dev running:
curl -X POST localhost:3000/orders/ord_123/refund
```

You read it once. The decisions are right, and "What is left" matches what you expect.

### Step 4: Start the new session from the note

In a new terminal tab you start a named session with the note as its first prompt:

```bash
claude -n refund-endpoint "Read docs/handover/refund.md and the files it lists. Then do the first item under What is left. Run npm test after the change and show me the output."
```

The new session starts with a small context: the instruction files, the note and the five files it names. It writes the tests, runs them and shows the output.

### Step 5: Stay for the follow-up that belongs to the same job

An hour later you want a second route, `POST /refunds/:id/cancel`, which cancels a refund that has not gone through yet. It uses the same states, the same error helpers and the same payments client, so it belongs to the same job. You ask for it in the same session, and the agent reuses the error codes and naming it already chose without being told.

In the middle of that work you wonder which log level the payments client uses. That is a side question, so you ask it without adding it to the history:

```text
/btw which log level does src/payments/client.ts use for failed calls?
```

### Step 6: Close the old session and keep it findable

Back in the first session, you give it a name that says what it did, and you leave:

```text
/rename tax-rounding
/exit
```

If you ever need it, `claude --resume tax-rounding` opens it again. The zod upgrade goes on your list, and when you start it, it gets its own session: `claude -n zod-upgrade`.

### The same in Codex and Antigravity CLI

**Codex.** `/new` starts a fresh chat in the same Codex window and can take a name, as in `/new zod upgrade`. `/rename` names the current chat, `/fork` copies it into a new chat and leaves the original as it was, `/side` (also `/btw`) asks a side question without adding it to the main chat, and `/compact` summarizes a long chat. `/status` shows the token use. From the shell, `codex resume` opens a saved session (`--last` takes the most recent one) and `codex fork` copies one. A new Codex session can take the same hand over file as its first prompt:

```bash
codex "Read docs/handover/refund.md and the files it lists, then do the first item under What is left."
```

**Antigravity CLI.** `/clear` (also `/new`) starts over, `/rename <name>` names the conversation, `/fork` copies it into a parallel session, `/resume` opens an earlier one, `/compact` summarizes it and `/context` shows what fills the window. From the shell, `agy --continue` reopens the most recent conversation and `agy -i "<prompt>"` starts one with a first prompt, such as the same hand over line.

Because the note is a plain file in the repository, the session that picks up the job does not have to be the same agent that started it.

## Try it on your work

1. Pick your longest running session and ask it, without changing anything, to list every request you made with its state. Done when you have the list.
2. Mark each request: same job (stay), new job (move), done (close), or dropped. Done when every line has a mark.
3. Move one job out. Ask the agent for a hand over note with the six parts, read it, correct the decisions if needed, and start a new named session from it. Done when the new session continues the job without asking you about anything the note covers.
4. Name every session you keep with `/rename`, so that its name says its one job. Done when `claude --resume` shows names you understand at a glance.
5. Close the sessions whose job is done instead of reusing them. Done when no open session waits for a task it was not made for.
6. For one week, start each new job in a new session, and when a new topic comes up mid session, note it or start a session for it instead of asking there. Done when, at the end of the week, no session's list of requests holds two jobs.
7. On the Aretuza.Code sessions board, the Requests tab of a session's details groups what you asked it into threads, each with its state (in progress, waits for you, not started, dropped or done), so a lost request shows up without asking the agent. Split off moves one thread into a new session in a new terminal tab, with the hand over written for you: what you asked, its state, what is left, the files the first session changed and its pull requests. Close session ends a session whose job is done. A practice card in the Library points at a session that seems stuck while it holds three or more jobs and suggests Split off, and Did I do it? tells you when it no longer seems stuck.

Done for the whole exercise looks like this: every running session has a name that says one job, its list of requests shows one thread (or several threads of the same job), and nothing you asked for is lost.

## Common mistakes

- **Reusing a finished session.** The job is done, the session is open, so the next task goes in there too. The fix: `/clear <name>` for the old conversation, or a new session with its own name.
- **Splitting too eagerly.** Every follow-up gets a new session, and each new one asks again which style, which names and which error format to use. The fix: stay in the session while the work is part of the same job.
- **A hand over that says nothing.** "Continue the refund work" leaves the new session to rediscover everything, and the full pasted transcript brings all the clutter back. The fix: the six short parts, with file paths.
- **A hand over without decisions.** The new session builds the refund for pending orders too, because nobody told it why that was ruled out. The fix: write each decision with its reason.
- **Two sessions editing the same files.** One session's edit disappears under the other's. The fix: give the second session its own worktree with `claude -w <name>`, or keep one session per area of the code.
- **Sessions without names.** You need yesterday's work and find ten sessions called after their first prompt. The fix: `claude -n` at the start or `/rename` once the job is clear.

## Checklist

- You can say each open session's job in one sentence.
- A request on a new topic goes to a new session or onto a list, not into the current one.
- Follow-ups that belong to the same job stay in the same session.
- Every session you keep has a name that says its job.
- A job that moves out goes with a hand over: asked, decisions, done, left, files, check.
- A finished session is closed, not reused.
- Two sessions that work at the same time never edit the same folder without a worktree.

## Going deeper

- [Manage sessions](https://code.claude.com/docs/en/sessions): naming, resuming, branching and clearing sessions in Claude Code, with every command and flag.
- [Best practices for Claude Code](https://code.claude.com/docs/en/best-practices): why a session with several unrelated tasks re-reads all of them on every turn, and how to steer a session with `Esc`, `/rewind` and `/clear`.
- [Manage costs effectively](https://code.claude.com/docs/en/costs): where the cost of a long session comes from and how to see it with `/usage`.
- [Codex best practices](https://learn.chatgpt.com/guides/best-practices): the same advice from the Codex side, one chat per coherent unit of work, with `/fork` and `/compact`.
- [Antigravity CLI best practices](https://antigravity.google/docs/cli/best-practices): how to keep a long conversation manageable with `/rewind`, `/compact` and `/fork`.
- [My AI Adoption Journey](https://mitchellh.com/writing/my-ai-adoption-journey): an engineer's account of handing well understood tasks to agents one at a time while doing other work.
