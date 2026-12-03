---
id: agent-ready-repo
title: Make your repo agent ready
minutes: 45
---

## Why it matters

You ask an agent to add a refund endpoint. It reads the README and runs `npm run bootstrap`, which no longer exists. It guesses the name of the database variable and guesses wrong. It cannot tell whether its change works, so it runs the whole test suite, waits ten minutes, and gets failures from tests that were already broken. After an hour it says it is done, and you find out it is not.

None of that was the model's fault. A person new to the team would have asked a colleague which command to run and which tests are known to fail. An agent has no colleague. It has only what the repo can tell it and what the repo can check. When nothing in the repo can tell right from wrong, the agent guesses, and guesses add up: a wrong guess in step one becomes the base for step two.

Eno Reyes of Factory, a guest speaker in the course, gives a simple test for this. Give a person the same information, the same tools and the same time as the agent. If the person could have done the task and the agent could not, the gap is in the repo, not in the model. Most of the time, that is where the gap is.

An **agent ready** repo is one where an agent can set up, run and check everything on its own. That is also what lets you trust agents with bigger jobs later. Mihail Eric sees this readiness as the base for everything after it: many agents in parallel on a repo they cannot check only make more wrong guesses, faster. So fix the repo before you add agents.

## How it works

### Guess, then check

An agent works in a loop of tries and checks: the model proposes a change, and the environment says whether it is right. Two things decide how well the loop works. The first is how precise the check is: a type error on line 40 says much more than "something is wrong". The second is how often the agent can check: after every small step, or only at the end.

Speed matters because it decides how often. Take two made-up numbers: a check that takes 5 seconds can run 120 times in the 10 minutes of one CI run. An agent with the fast check corrects itself after every step. An agent with only CI makes several changes blind, then tries to work out which one broke the build.

### What an agent needs from the repo

- **One command to set up.** From a fresh clone to a working project: dependencies, a local database, an environment file. No steps that live only in someone's head or in an old chat thread.
- **One command to start.** The app runs, and the agent can see that it runs, for example in a log file it can read.
- **One fast check.** One command that runs the formatter check, the linter, the type checker and the fast tests, in seconds. The agent runs it after every change.
- **Rules as tools.** Strict linters and type checks. Agents are not good at following a style guide, but they are very good at fixing what a tool says is wrong, and unlike people they do not mind a strict tool.
- **Docs that match the code.** When the README says one thing and the code does another, the agent has two stories and has to pick one. It may pick the wrong one.

### Where the agent learns all this

Each session starts with no memory of your project. It learns the commands from the project instruction file: `AGENTS.md`, which Codex and Antigravity CLI read, or `CLAUDE.md` for Claude Code. Claude Code also reads `AGENTS.md` when the repo has no `CLAUDE.md`, so one file can serve all three. Keep it short: the commands, the few rules that the code does not show, and where to find the rest.

Keep a rule in that file even when a linter enforces it. When the agent knows the rule, it writes the code right the first time instead of writing it, failing the check and fixing it.

### Fast checks and slow checks

Not every check has to be fast. Split them:

- The **fast check** runs after every change: format, lint, types, unit tests. Seconds.
- The **full check** runs before a pull request: all tests, including slow ones that need a database or a browser. Minutes.
- **CI** runs the full check again on a clean machine, where nothing from your own laptop can make a test pass by accident.

## Walkthrough

You work on `shop-api`, a made-up TypeScript service with a Postgres database. Today a new person, or a new agent, needs half a day to get it running. You will fix that, with Claude Code first.

### Step 1: The fresh session test

Clone the repo into a new folder, so nothing from your own setup helps, and start a session there:

```bash
git clone git@github.com:example/shop-api.git /tmp/shop-api-fresh
cd /tmp/shop-api-fresh
claude
```

```text
Set up this repo from scratch and run its tests. Do not ask me anything.
When you get stuck, write down where and why, then go on if you can.
At the end, list every place you got stuck, and do not change any tracked file.
```

The agent works for a while and reports:

```text
Places I got stuck:
1. README says "npm run bootstrap"; package.json has no such script.
2. The app needs DATABASE_URL. It is not documented; I found it in docker-compose.yml.
3. Tests need Postgres running. I found "docker compose up -d db" in the CI file.
4. npm test runs unit and integration tests together and took about 9 minutes.
5. ESLint ignores the test/ folder, so lint errors there are never reported.
```

This list is your work plan. Keep it in a file, such as `docs/agent-gaps.md`, so you can run the test again later and compare.

### Step 2: One command to set up, one to start

Turn what the agent had to dig for into scripts in `package.json`:

```json
{
  "scripts": {
    "setup": "npm ci && (test -f .env || cp .env.example .env) && docker compose up -d --wait db && npm run db:migrate",
    "dev": "tsx watch src/server.ts",
    "db:migrate": "node scripts/migrate.mjs"
  }
}
```

Add `.env.example` with every variable the app reads, and safe local values, so nobody has to guess a name:

```text
DATABASE_URL=postgres://shop:shop@localhost:5432/shop_dev
PORT=3000
PAYMENTS_API_KEY=test-key-only
```

### Step 3: One fast check

Split the tests so the fast ones can run alone, and add to the same `scripts` one command that runs everything an agent needs after a change:

```json
{
  "scripts": {
    "check": "prettier --check . && eslint . && tsc --noEmit && vitest run test/unit",
    "test:all": "vitest run"
  }
}
```

Time it with `time npm run check`. If it takes more than a few seconds, find the slow part: often it is one test that talks to a real service, which belongs in `test:all`.

### Step 4: Put the commands where every session reads them

Write `AGENTS.md` at the root:

```markdown
# Commands
- Set up from a fresh clone: `npm run setup` (needs Docker running)
- Start the API: `npm run dev` (port from PORT in .env)
- After every change: `npm run check`
- Before a pull request: `npm run test:all`

# Rules
- Money is integer cents, never floats.
- Do not import from src/legacy/; use src/lib/payments/ instead.
- New routes go in src/routes/ with a test in test/unit/routes/.

# Where things are
- How payments work: docs/payments.md
```

Claude Code reads it when the repo has no `CLAUDE.md`. If you already have a `CLAUDE.md`, add a line `@AGENTS.md` to it so it pulls the file in.

### Step 5: Turn style rules into linter rules

Look at the review comments you keep writing. Each one you can describe exactly can become a linter rule. In `eslint.config.js`, ESLint's built-in `no-restricted-imports` rule covers the legacy rule above, with a message that tells the agent how to fix the problem, not only that there is one, and `no-console` stops stray debug output:

```text
rules: {
  "no-restricted-imports": ["error", {
    patterns: [{
      group: ["**/legacy/*"],
      message: "Do not import from src/legacy. Use src/lib/payments instead."
    }]
  }],
  "no-console": "error"
}
```

Turn on TypeScript's strict mode as well, so the type checker catches what loose types let through:

```json
{
  "compilerOptions": {
    "strict": true,
    "noUncheckedIndexedAccess": true
  }
}
```

When you turn a rule on, the linter will report every old violation. Ask an agent to fix them in a branch of their own, with `npm run check` as its test of done.

### Step 6: Make the docs tell one story

Ask a session to compare the docs with the code, without changing anything:

```text
Compare README.md and docs/ with package.json, .env.example and .github/workflows/.
List every command, script or variable the docs name that does not exist in the code,
and every script in package.json that the docs never mention. Do not edit files.
```

```text
- README.md:14 names "npm run bootstrap"; no such script. Replace with "npm run setup".
- docs/payments.md:8 names STRIPE_KEY; the code reads PAYMENTS_API_KEY.
- docs/deploy-2024.md describes a server that no longer exists.
- package.json script "db:migrate" is not mentioned in any doc.
```

Fix the current docs. Move old plans and records, like that deploy note, into a `docs/history/` folder, so an agent can tell today's truth from what was once intended.

### Step 7: Run the fresh session test again

Delete `/tmp/shop-api-fresh`, clone again and give the same prompt. Done looks like this: the agent runs `npm run setup`, then `npm run check`, both pass, and its list of stuck places is empty or shorter. Add any new gap to `docs/agent-gaps.md`.

### In Codex and Antigravity CLI

Both read `AGENTS.md`, so the file from Step 4 works as it is. Antigravity CLI also reads `GEMINI.md` and rules in `.agents/rules/`. In Codex, `/init` writes a first `AGENTS.md` for you; in Claude Code, `/init` writes a first `CLAUDE.md`. Either way, read what it wrote and delete every line the agent could have learned from the code.

To run the fresh session test as a script you can repeat each week, use each tool's non-interactive mode, from inside the fresh clone:

```bash
claude -p "Set up this repo from scratch and run its tests. List every place you got stuck."
codex exec --sandbox workspace-write "Set up this repo from scratch and run its tests. List every place you got stuck."
agy -p "Set up this repo from scratch and run its tests. List every place you got stuck."
```

Codex's `exec` runs in a read-only sandbox by default, so the line above lets it write in the project folder. A non-interactive run also cannot stop to ask you, so commands that need your approval may be refused. That is useful too: each refusal names a step that any fully automatic run would also miss.

## Try it on your work

1. Run the fresh session test on your own repo: a new clone, a new session, the prompt from Step 1. Done when you have a written list of every place it got stuck.
2. Add one command for setup and one fast check that runs the formatter, the linter, the type checker and the fast tests. Done when `time` shows the check finishing in seconds and both commands are in your instruction file.
3. Pick the review comment you write most often and turn it into a linter rule with a message that says how to fix it. Done when the linter catches a sample violation.
4. Ask a session to compare your docs with your code, as in Step 6. On the Aretuza.Code board you can summon a Scribe for the fixes, a class that may change Markdown files only. Done when every mismatch is fixed or moved to a history folder.
5. Fix one gap from your list each week, then rerun the fresh session test. Done when the agent sets up and checks the repo with no stops.
6. Watch the Aretuza.Code sessions board (`aretuza ui`) for a week. The same setup question coming back on the Needs you floor, and red runs on the CI and deploys floor, point to the gaps that keep your repo from being agent ready. When CI fails on a session's branch, the Library shows a practice card for it (from the lesson on proving that work works); its Did I do it? button says yes once a check command such as `npm test` passed after the session's last change.

## Common mistakes

- **A check that is too slow.** The only check is the full suite or CI, so the agent waits minutes per try, or skips checking. Split out a fast check that runs in seconds and keep the slow tests for before a pull request.
- **A check that passes when the code is wrong.** Tests without real asserts, a linter that skips folders, a type checker in loose mode. A false pass lets the agent do the wrong thing faster. Check your checks: break something on purpose and see that the check fails.
- **Docs with two stories.** The README and the code disagree, and the agent follows the README. Make the code the source of truth, fix the docs, and move old plans to a history folder.
- **Setup that lives in someone's head.** A step that is only in a chat thread or a person's memory will be guessed by every agent. If you had to explain it twice, it belongs in a script or in the instruction file.
- **An instruction file that is a manual.** Hundreds of lines on architecture the agent can read from the code. Keep the commands, the rules the code does not show, and pointers to the rest.
- **More agents before readiness.** Parallel agents on a repo that cannot check itself multiply wrong guesses and the reviews you have to do. Make one session succeed on its own first.

## Checklist

- A fresh clone sets up with one command, and the app starts with one more.
- Every environment variable is listed in an example file with safe local values.
- One fast check runs format, lint, types and unit tests in seconds.
- The full test suite and CI run the same checks on a clean machine.
- The rules you care about are linter or type rules, with messages that say how to fix them.
- The instruction file lists the commands and points to the rest.
- The docs match the code, and old plans live in a history folder.
- A fresh session can set up and check the repo without asking you anything.

## Going deeper

- [Best practices for Claude Code](https://code.claude.com/docs/en/best-practices): see the part on giving Claude a check to run, and what belongs in a short `CLAUDE.md`.
- [Introducing Agent Readiness](https://factory.com/news/agent-readiness): Factory's model of readiness, with areas such as style and validation, build, testing, docs and dev environment, and levels to grow through.
- [AGENTS.md](https://agents.md): the shared format for an instruction file that many coding agents read.
- [Harness engineering (OpenAI)](https://openai.com/index/harness-engineering/): how one team at OpenAI keeps a short `AGENTS.md` as a map to its docs, and enforces its architecture with custom linters whose messages tell the agent how to fix a problem.
- [Agentic Coding Recommendations](https://lucumr.pocoo.org/2025/6/12/agentic-coding/): Armin Ronacher's practical advice: key commands in a Makefile, fast tools that fail clearly, and logs written to files the agent can read.
- [The Modern Software Developer](https://themodernsoftware.dev): Mihail Eric's Stanford course CS146S, whose week on agent-ready codebases this lesson follows.
