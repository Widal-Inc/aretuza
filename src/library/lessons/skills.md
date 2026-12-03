---
id: skills
title: Turn a repeated workflow into a skill
minutes: 40
---

## Why it matters

Some jobs come back every week: add an API endpoint the way your team does it, write the release notes, look into a failing CI run. Each time you explain the job to the agent again, and each time it does it a little differently. You correct the same things: it forgot the API documentation, it used the wrong error format, it skipped the test for the "not found" case. The corrections live in old chats that no new session can see.

You could write the whole procedure into the project instruction file, but that file is sent with every request of every session, including the many sessions that never touch this job. A long procedure there costs context all day and pushes out the rules that matter everywhere.

A skill solves both problems. It stores one procedure in a file, and the agent loads the full steps only when a task needs them. Until then it costs one short description. The job comes out the same way each time, your corrections are kept, and the knowledge travels to every teammate who clones the repository. Mihail Eric expects team skills to last the longest: skills that carry a team's own rules, such as how APIs are designed or where service boundaries are, so every session and every review applies them.

## How it works

### What a skill is

A skill is a folder with a file called `SKILL.md`. The file starts with front matter, a short block of YAML between two `---` lines, that holds a `name` and a `description`. Below it comes the procedure in plain Markdown: numbered steps, the rules, and how to know the job is done. The folder can also hold scripts the agent runs and reference files it reads when a step says so.

The format is an open standard called [Agent Skills](https://agentskills.io/specification), so the same folder works in Claude Code, Codex and Antigravity CLI. Each agent adds a few options of its own.

### Three levels of loading

Skills load in steps, which the standard calls progressive disclosure.

1. **At session start**, the agent puts only the name and description of each skill into the context, as a short list. Your body text costs nothing yet.
2. **When a task matches** a description, or you call the skill by name, the agent loads the whole `SKILL.md` body into the conversation. In Claude Code this is added as a message, so it does not break the prompt cache.
3. **Files the steps point to** load only when a step needs them. A script runs, and only its output enters the context, not its code.

Each agent limits the first level so that many skills do not fill the window. [Claude Code](https://code.claude.com/docs/en/skills) cuts each description at 1,536 characters in the list, [Codex](https://learn.chatgpt.com/docs/build-skills) gives the whole list a budget of 2 percent of the context window by default, and [Antigravity](https://antigravity.google/docs/skills) recommends descriptions of at most 1,024 characters.

### How the agent picks a skill

On every turn the model reads the list of descriptions and decides whether one fits the task. So the description is the trigger, and it must say two things: what the skill does, and when to use it, in the words people actually type. A line on when not to use it helps too.

Skills fail in two directions. A loose description, such as "helps with the API", makes the skill fire in tasks where you never wanted it, and an imported skill written for someone else's project can fire in yours. The other failure is a skill that never fires because the model believes it already knows how to do the job. Mihail Eric showed this in a live demo: for a simple request the agent ignored the skill until he asked for it by name. For a job you care about, call the skill by name: `/add-endpoint` in Claude Code and Antigravity CLI, `$add-endpoint` in Codex.

For a skill with side effects, such as a deploy, Claude Code lets you add `disable-model-invocation: true` to the front matter. Then only you can start it, and its description leaves the context entirely.

### Skill, instruction file, script or tool

Four places hold knowledge for an agent, and each fits a different kind.

- **The instruction file** (`CLAUDE.md` or `AGENTS.md`) holds facts needed in nearly every session: commands, the map of the code, rules that are always true.
- **A skill** holds a procedure needed sometimes: steps, choices and how to know it is done.
- **A script** holds a step that must be exact every time, such as comparing two lists or formatting a release number. The skill tells the agent to run it.
- **A tool over MCP** gives access to an outside service, such as an issue tracker. That is the next lesson.

### Where the best skills come from

The best skills come from your own work: a job you explained three times, or the places where you had to correct the agent. You do not need to write the first draft yourself. At the end of a session where you did the job together, ask the agent to turn what happened and your corrections into a skill, then cut it down.

Keep each skill to one job and keep the file short. The standard recommends keeping `SKILL.md` under 500 lines, and a good team skill is often far shorter. Put the most important steps at the top: when a long Claude Code session is compacted, it keeps only the start of each skill it loaded.

### Where skills live

- **Claude Code**: `.claude/skills/<name>/SKILL.md` in the repository for the team, and `~/.claude/skills/<name>/SKILL.md` for you alone. A skill folder there may be a symbolic link to a folder elsewhere.
- **Codex**: `.agents/skills/<name>/` in any folder from where you start up to the repository root, and `~/.agents/skills/` for you alone.
- **Antigravity CLI**: `.agents/skills/<name>/` in the workspace, and `~/.gemini/config/skills/` for you alone.

So a team that uses several agents can keep its skills in `.agents/skills/` and link each one into `.claude/skills/`.

## Walkthrough

The example uses a made-up TypeScript service called shop-api, with routes in `src/routes/`, an API description in `openapi.yaml`, and one check, `pnpm check`, that runs the linter, the type checker and the tests. Nothing here comes from a real project.

### Step 1: Find the job that keeps coming back

Over two weeks you added three endpoints with an agent. Each time you gave the same corrections:

```text
- You forgot to add the route to openapi.yaml.
- Errors must use { error: { code, message } }.
- Add a test for the 404 case, not only the happy path.
- Register the route in src/routes/index.ts.
```

That list is the core of your next skill.

### Step 2: Ask the agent to draft it

At the end of the session where you added the third endpoint, you type:

```text
We just added GET /orders/:id/receipt together. Write a skill for
adding an endpoint to shop-api, based on what we did and on every
correction I gave you in this session. Put it in
.agents/skills/add-endpoint/SKILL.md. Steps only, no explanation of
Express. Keep it under 50 lines.
```

```text
Created .agents/skills/add-endpoint/SKILL.md (46 lines, 8 steps).
It includes your four corrections: the openapi.yaml entry, the error
format, the 404 test and the route registration.
```

### Step 3: Cut it and sharpen the description

The draft explains why each step matters and repeats rules from `AGENTS.md`. You remove both, because the agent already has the instruction file. You rewrite the description so it says what, when and when not. The result:

```markdown
---
name: add-endpoint
description: Adds or changes an HTTP endpoint in shop-api the team's way (route, validation, error format, OpenAPI entry, tests). Use when asked to add, change or remove a route under src/routes. Not for database-only changes; use the migration rules for those.
---

# Add an endpoint

1. Read docs/api-style.md before you write code.
2. Put the handler in src/routes/<resource>.ts and the logic in
   src/services/<resource>.ts. No database calls in the route.
3. Validate the input with the schema helpers in src/lib/validate.ts.
4. Errors: { error: { code, message } }, code in UPPER_SNAKE.
5. Register the route in src/routes/index.ts.
6. Add or update the path in openapi.yaml.
7. Tests in test/<resource>.test.ts: the happy path, invalid input
   (400), not found (404).
8. Run node .agents/skills/add-endpoint/scripts/check-openapi.mjs
   and fix every route it reports.
9. Run pnpm check. Done when both pass.
```

Every line is something the agent got wrong before, or a fact it cannot guess.

### Step 4: Put the exact step in a script

In the draft, step 8 was a sentence: "make sure every route is in openapi.yaml". Agents did it by eye and missed routes. Comparing two lists is a job for a script, so you ask the agent to write `scripts/check-openapi.mjs` in the skill folder, the script that step 8 now runs. It reads the registered routes and the paths in `openapi.yaml`, prints the ones that are missing, and exits with an error code when any are. A run looks like this:

```text
Routes missing from openapi.yaml:
  DELETE /cart/:id/discount
1 problem found.
```

The script gives the same answer every time, and only its few lines of output enter the context.

### Step 5: Let Claude Code see the skill

Codex and Antigravity CLI read `.agents/skills/` directly. For Claude Code you link the folder into `.claude/skills/`:

```bash
mkdir -p .claude/skills
ln -s ../../.agents/skills/add-endpoint .claude/skills/add-endpoint
```

In a running session, `/reload-skills` picks up the new skill, and `/skills` lists it. A new session finds it on its own.

### Step 6: Use it in a new session and fix the steps

You start `claude` and give a task in your normal words:

```text
Add DELETE /cart/:id/discount to remove the discount code from a cart.
```

The agent loads the add-endpoint skill and follows it. It adds the route, the OpenAPI path and three tests, runs the script and `pnpm check`, and both pass. On a second try with another task, it puts a database call in the route. Step 2 holds two rules in one line, and the second one is easy to skip. You split it into its own step, "No database calls in a route; put them in the service", and the next run follows it.

If the skill does not load for a task where it should, call it by name: type `/add-endpoint` at the start of your message, followed by the task. Text after the name reaches the skill as its arguments, and a Claude Code skill can place them in its body with `$ARGUMENTS`.

### Step 7: Prune what you do not use

Every few weeks you look at your skills. In Claude Code, `/skill-doctor` shows what each skill costs in context and how often it is used, and in `/skills` you can press `t` to sort by token count. A skill nobody used in a month gets deleted, and a skill that fired in the wrong places gets a narrower description.

### The same with Codex and Antigravity CLI

Codex reads `.agents/skills/` with no extra step. In Codex, `/skills` lists and uses skills, and typing `$` lets you mention one by name, such as `$add-endpoint`. Codex also has a built-in skill called `$skill-creator` that asks what the skill should do and when it should trigger, and writes a first draft.

Antigravity CLI reads the same folder and turns each skill into a slash command, so `/add-endpoint` works there too. `/skills` lists the skills it found, and after you add one mid-session, `/skills reload` refreshes the list. Its docs suggest writing the description in the third person with clear keywords, and adding a "Don't use for..." line to prevent false matches.

## Try it on your work

1. Pick one job you have explained to an agent more than twice. On the Aretuza.Code sessions board, look across the Requests tabs of your sessions for the same kind of job coming up again and again: that job is your next skill. Done when you can name the job and list the corrections you gave for it.
2. At the end of a session where you did that job with an agent, ask it to draft a skill from what you did and every correction you gave. Done when `SKILL.md` exists in `.agents/skills/<name>/` or `.claude/skills/<name>/`.
3. Cut the draft to the steps and rules the agent cannot guess, and rewrite the description to say what it does, when to use it and when not. Done when the file is short enough to read in a minute.
4. Move any step that must be exact into a script in the skill folder, and make the skill run it. Done when the script prints a clear result and fails loudly on a problem.
5. Use the skill in a new session with a real task in your normal words, and fix each step where the agent went wrong. Done when two runs in a row need no correction.
6. Put a reminder in your calendar for a month from now to delete or narrow the skills you did not use. Done when the reminder exists.

## Common mistakes

- **A big pile of imported skills.** You install a large collection from the internet, and skills written for other projects fire in yours with steps that do not fit. Fix: write skills from your own repeated work, and read any skill you import before you keep it.
- **A loose description.** "Helps with backend work" matches almost every task, so the skill loads where it does not belong. Fix: name the exact job, the words people use for it, and one case where not to use it.
- **A description that says what but not when.** "Adds endpoints" never tells the model which requests should load it, so it rarely fires. Fix: add "Use when asked to..." with the phrases people really type, and call the skill by name for important jobs.
- **A manual inside SKILL.md.** The skill explains the framework, the history and every edge case, and the important step is on line 300. Fix: keep the steps short, put reference material in a separate file the steps point to, and put the most important steps first.
- **Exact steps written as prose.** "Make sure all routes are documented" is done by eye and done differently each time. Fix: turn the step into a script that gives the same answer every time.
- **Skills that never leave.** Old skills pile up, cost context in every session through their descriptions, and fire by accident. Fix: prune every few weeks with `/skill-doctor` or by hand.

## Checklist

- The skill does one job.
- The description says what it does, when to use it and when not.
- The steps hold only what the agent cannot guess, most important first.
- Every step that must be exact is a script.
- The skill says how to know the job is done.
- It worked in a new session without extra explanation.
- A skill with side effects can only be started by you.
- You have a date to prune unused skills.

## Going deeper

- [Extend Claude with skills](https://code.claude.com/docs/en/skills): where Claude Code skills live, every front matter field, arguments, scripts, and what to do when a skill does not trigger or triggers too often.
- [Agent Skills specification](https://agentskills.io/specification): the open format behind skills in many agents, with the rules for names and descriptions and the three levels of loading.
- [anthropics/skills](https://github.com/anthropics/skills): real example skills from Anthropic to read and copy the shape of.
- [Skill authoring best practices](https://platform.claude.com/docs/en/agents-and-tools/agent-skills/best-practices): Anthropic's guidance on writing short, testable skills that work across Claude products.
- [Build skills](https://learn.chatgpt.com/docs/build-skills) in the Codex docs: where Codex finds skills, how it picks one, how to call one with `$`, and the list budget.
- [Skills](https://antigravity.google/docs/skills) in the Antigravity docs: the folder layout, how the agent decides to load a skill, and advice on descriptions and scripts.
