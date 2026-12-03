---
id: tools-and-mcp
title: Give the agent tools with MCP
minutes: 40
---

## Why it matters

Out of the box, a coding agent sees your repository and what you paste into the chat. Much of what it needs lives elsewhere: the bug report in the issue tracker, the stack trace in the error tracker, the order in the database. So you copy and paste, which is slow, and what you paste is often cut short or out of date.

MCP lets the agent fetch these things itself. But every tool you connect has a cost. The model has to read each tool's description to know it exists, and Anthropic [measured](https://www.anthropic.com/research/advanced-tool-use) that five common servers with 58 tools took about 55,000 tokens before a conversation even started. Many similar tools also make the model pick the wrong one. And a badly designed tool wastes turns: it answers with pages of raw data, or needs four calls for what should be one.

So this lesson teaches two things. First, connect only what the task needs, and use a command line tool the model already knows when one exists. Second, when you build a tool yourself, design it so the agent can use it well.

## How it works

### A tool in the agent loop

A tool is a function that the harness (the program around the model) offers to the model. Each tool has a name, a description and an input schema, which is a JSON description of the arguments it takes. On each turn the model can ask for a tool call with some arguments. The harness runs the call and puts the result into the conversation as text, and the model reads it on its next turn.

Your agent already has built-in tools: read a file, edit a file, run a shell command. MCP adds tools from outside.

### What MCP is

MCP, the Model Context Protocol, is an open standard for connecting an agent to outside tools and data. It has three parts.

- **The host** is the agent program you use: Claude Code, Codex or Antigravity CLI.
- **The client** lives inside the host and keeps one connection to one server.
- **The server** is a small program or web service that wraps one service, such as an error tracker or a database, and offers its tools.

A server runs in one of two ways. A local server is a program the agent starts on your computer and talks to through standard input and output (called stdio). A remote server is a web address the agent connects to over HTTP. Because the protocol is shared, one server works with every agent that speaks MCP.

### The sign-in stays out of the conversation

The model only asks for tool calls; the agent program and the server handle the keys. For a remote server you usually sign in once in your browser; the agent program keeps the token and sends it to the server, and the model never sees it. A local server gets its key through an environment variable when the agent starts it. Either way the agent can use the service without your keys appearing in the conversation, where they could end up in a log or a summary.

That does not make every server safe. A tool that reads content written by other people, such as public issues or web pages, can bring in text that tries to give the agent instructions. This is called prompt injection. Connect only servers you trust, and give them the least access that does the job, such as a read-only database user.

### What a connected server costs

- **Tool definitions.** Without help, every request carries the name, description and schema of every connected tool. Claude Code now defers them by default on supported models with a feature called tool search: only tool names load at the start, and the model looks up a full definition when it needs that tool. This cuts the cost a lot, but names still take room, each definition the model loads then stays, and other agents or settings may load everything up front. In Claude Code, `ENABLE_TOOL_SEARCH=false` turns the deferral off.
- **Tool results.** Every result enters the context and is read again on every later turn. The [Claude Code MCP docs](https://code.claude.com/docs/en/mcp) say it warns when one MCP result passes 10,000 tokens and, by default, saves results over 25,000 tokens to a file instead (`MAX_MCP_OUTPUT_TOKENS` changes that limit).
- **The prompt cache.** The cache reuses the unchanged start of each request. When tool definitions are loaded up front, connecting or removing a server mid-session changes that start and the next turn is read uncached. With deferred tools, Claude Code keeps the tool list from the first request, so this does not happen. Either way, set up your servers before you start the work.

### A command line tool or an MCP server?

If a command line tool exists that the model already knows well, such as `gh`, `git`, `psql` or `kubectl`, the agent can call it through its shell tool. It needs no tool definitions, and the model knows the flags from its training. Mario Zechner, who builds the Pi coding agent, made this point about the GitHub MCP server: the `gh` command costs nothing extra in context.

An MCP server is the better choice when no good command line tool exists, when the sign-in is a browser login that a command line tool handles badly, when you want to offer a narrow and safe set of actions, or when the provider runs an official server. Pick the cheapest way that does the job safely. Permission rules cover both: `Bash(gh issue view *)` allows one command, and `mcp__shop-db__find_order` names one MCP tool (`mcp__` plus the server name, two underscores, then the tool name).

### What makes a good tool

- **It does a whole job in one call.** One `find_order` tool that takes an order number is better than separate tools to list customers, get a customer, list their orders and get one order. Fewer calls mean fewer chances to fail and less text in the context.
- **It returns short answers with readable names.** "Order 10422, Ana Ruiz, 3 items, paid" is better than a raw database row full of long ids. Long ids are easy for a model to copy wrongly, and raw rows fill the context.
- **It lets the agent ask for more.** An optional argument such as `detail: "full"` keeps the normal answer short.
- **Its errors say what to try instead.** "No order 10422x. Order numbers have 5 digits, such as 10422. To search by email, use find_orders_by_email." is better than "Error 400".
- **Its description says what it does and when to use it**, and what each argument means, because the model decides from the description alone.
- **There are few tools, with names that cannot be confused.**

## Walkthrough

The example uses a made-up TypeScript service called shop-api, with a Postgres database. The error tracker in this example is a made-up service at `errors.example.com`. Nothing here comes from a real project.

A customer reports in issue 212 that their discount code did not apply to order 10422. You want the agent to find out why.

### Step 1: See what is connected and what it costs

In your terminal, `claude mcp list` shows every configured server and whether it connects. In a session, `/mcp` shows the same with each server's status, and `/context` shows how much of the context window the MCP tools take next to everything else. You find four servers left over from experiments. Two of them have nothing to do with shop-api, so you turn them off in `/mcp`, or with `/mcp disable` followed by the server's name. They stay configured and come back when you enable them.

### Step 2: Use the command line tool the model already knows

The issue is on GitHub and `gh` is signed in, so no server is needed:

```text
Read GitHub issue 212 with gh, including the comments, and tell me
in three sentences what the customer reports.
```

The agent runs `gh issue view 212 --comments` and answers:

```text
The customer applied SAVE10 to cart 88123 and saw the discount in the
cart. After paying, order 10422 was charged the full price of 50.00.
They used the code once before, in October.
```

The command asked for your permission. Since you will allow it often, you add the rule `Bash(gh issue view *)` with `/permissions`.

### Step 3: Connect the error tracker as a remote server

The error tracker has no command line tool, and it signs in through the browser, so a remote MCP server fits. You add it at project scope, so the whole team gets it:

```bash
claude mcp add --transport http --scope project errors https://errors.example.com/mcp
```

Project scope writes `.mcp.json` at the root of the repository, which you commit. Then, in a session, you open `/mcp`, pick the errors server and sign in in your browser. The token stays with Claude Code, not in the repository and not in the conversation. Claude Code asks each teammate to approve a project server before it uses it.

```text
Find the newest error for order 10422 in the error tracker and tell me
where it was thrown.
```

```text
One error at payment for order 10422: DISCOUNT_ALREADY_USED, thrown
in src/payments/charge.ts line 58. The cart accepted the code, but
the payment step rejected it and charged the full price.
```

### Step 4: Design a small tool of your own

To confirm, the agent needs the order and the customer's past use of the code. With only a shell it would have to learn the schema of six tables and write SQL, and the answer would be raw rows. Instead you build a small local server, shop-db, with one tool that does the whole job. You write the definition first, in `tools/shop-db/find_order.json`, because it is what the model reads:

```json
{
  "name": "find_order",
  "description": "Look up one shop order by its 5-digit order number. Returns the customer, items, totals, discount code and payment state in a few lines. Use it for any question about a single order. To search by email, use find_orders_by_email.",
  "inputSchema": {
    "type": "object",
    "properties": {
      "order_number": { "type": "string", "description": "5 digits, such as 10422" },
      "detail": { "type": "string", "enum": ["short", "full"], "description": "short by default; full adds every line item and event" }
    },
    "required": ["order_number"]
  }
}
```

A normal answer, and an error that tells the agent what to do next:

```text
Order 10422, Ana Ruiz (customer 5531), placed 2 Dec.
3 items, subtotal 50.00, discount SAVE10 rejected at payment
(already used on order 9871, 14 Oct), charged 50.00.
```

```text
No order "10422x". Order numbers have 5 digits, such as 10422.
To search by the customer's email, use find_orders_by_email.
```

Then you ask the agent to build it:

```text
Build an MCP server in tools/shop-db with the official TypeScript SDK,
following the build guide on modelcontextprotocol.io. One tool,
find_order, exactly as defined in tools/shop-db/find_order.json.
Read the database URL from the SHOP_DB_URL environment variable.
Never write to stdout except protocol messages; log to stderr.
```

The last line matters: a stdio server talks to the agent over standard output, so any other text printed there breaks the connection.

### Step 5: Connect it, keeping the key out of the repository

You add the local server to the same `.mcp.json`. The `${...}` form tells Claude Code to fill in an environment variable when it starts the server, so the connection string never lands in git:

```json
{
  "mcpServers": {
    "errors": {
      "type": "http",
      "url": "https://errors.example.com/mcp"
    },
    "shop-db": {
      "type": "stdio",
      "command": "node",
      "args": ["tools/shop-db/build/index.js"],
      "env": { "SHOP_DB_URL": "${SHOP_DB_READONLY_URL}" }
    }
  }
}
```

`SHOP_DB_READONLY_URL` points to a database user that can only read. Even if a tool result carries injected instructions, the server cannot change data.

### Step 6: Use it and check the cost

In a new session, you approve the shop-db server and ask:

```text
Why did the discount not apply on order 10422? Check the order and
the customer's earlier use of SAVE10.
```

The agent calls `find_order` once and answers: the code was used on order 9871 in October, and the payment step enforces one use per customer while the cart does not. That is the real bug. You run `/context` again: the MCP tools take a small part of the window, and the tool result was four lines instead of hundreds of raw rows.

### The same with Codex and Antigravity CLI

Codex keeps servers in `~/.codex/config.toml`. You add them with `codex mcp add`:

```bash
codex mcp add errors --url https://errors.example.com/mcp
codex mcp login errors
codex mcp add shop-db --env SHOP_DB_URL="$SHOP_DB_READONLY_URL" -- node tools/shop-db/build/index.js
```

Your shell fills in the database URL when you run the command, and Codex stores it in your own config file, outside the repository. Each server becomes a `[mcp_servers.<name>]` table in that file. There you can set `enabled = false` to turn a server off without deleting it, and `enabled_tools` or `disabled_tools` to expose only some of its tools:

```text
[mcp_servers.shop-db]
command = "node"
args = ["tools/shop-db/build/index.js"]
enabled_tools = ["find_order"]
```

Inside Codex, `/mcp` lists the configured MCP tools.

Antigravity CLI has the same commands under `agy mcp`. It finds out from the address that a server is remote:

```bash
agy mcp add errors https://errors.example.com/mcp
agy mcp add --env SHOP_DB_URL="$SHOP_DB_READONLY_URL" shop-db node tools/shop-db/build/index.js
agy mcp list
agy mcp disable errors
```

Flags such as `--env` must come before the server's name.

It keeps servers in `mcp_config.json`, in `.agents/` for the workspace or in `~/.gemini/config/` for all projects, and `/mcp` inside a session opens its MCP Servers panel.

## Try it on your work

1. List your connected MCP servers with `claude mcp list` or `/mcp`, and turn off the ones this repository does not use. Done when every server left is one you used this week.
2. Run `/context` in a fresh session and note how much room the tool definitions take. Done when you know the number for your setup.
3. For one service you copy from by hand, decide between a command line tool the model already knows and an MCP server. Connect it and give the agent a real task that needs it. On the Aretuza.Code sessions board, the Steps tab shows each tool a session called; a session that calls many tools with long results shows it in its Context and its cost today. Done when the agent fetched the data itself and you read which tools it called.
4. If you write a tool of your own, write its definition first: one whole job, a short answer with readable names, and an error that says what to try instead. Done when the agent uses it correctly in a new session without your help.
5. Keep every key out of the repository: use the agent's browser sign-in, or an environment variable that the config refers to. Done when `git grep` finds no key or connection string.

## Common mistakes

- **Connecting everything just in case.** Ten servers stay connected for months, their tools fill the context and the model sometimes picks the wrong one. Fix: connect what this repository needs, turn the rest off, and check `/context` once in a while.
- **An MCP server where a known command does the job.** A large GitHub server is connected while `gh` sits unused. Fix: let the agent use the command line tool it knows, and allow the commands you use often with a permission rule.
- **Tools that copy the API one endpoint at a time.** The agent needs five calls and three ids to answer one question. Fix: design tools around the jobs people ask for, such as "find this order", not around the endpoints of the service.
- **Raw results.** A tool returns every column of every row, with long ids, and one call fills a large part of the context. Fix: return a few readable lines by default, and offer an argument for more detail.
- **Errors that say only "failed".** The agent retries the same call or gives up. Fix: say what was wrong and what to try instead, in one or two plain sentences.
- **Too much trust and too much access.** A server with write access reads content written by strangers. Fix: connect only servers you trust, and give each one the least access that does the job, such as a read-only database user.

## Checklist

- Every connected server is one this work needs.
- You know how much context your tools take, from `/context`.
- A command line tool the model knows is used where one exists.
- Each tool you wrote does a whole job in one call.
- Tool results are short and use readable names, with more detail on request.
- Error messages say what to try instead.
- No key or connection string is in the repository.
- Servers that read outside content have the least access possible.

## Going deeper

- [Connect Claude Code to tools via MCP](https://code.claude.com/docs/en/mcp): adding servers, scopes and `.mcp.json`, signing in, tool search and the output limits.
- [What is the Model Context Protocol (MCP)?](https://modelcontextprotocol.io/docs/getting-started/intro): the official starting point, with what hosts, clients and servers are, and links to the guide for building a server.
- [Writing effective tools for AI agents](https://www.anthropic.com/research/writing-tools-for-agents) by Anthropic: how to choose tools, name them, write their descriptions, keep their results short and test them with the agent itself.
- [APIs don't make good MCP tools](https://www.reillywood.com/blog/apis-dont-make-good-mcp-tools/) by Reilly Wood: why a tool that copies an API endpoint by endpoint works poorly for an agent.
- [Introducing advanced tool use](https://www.anthropic.com/research/advanced-tool-use) by Anthropic: the measured cost of tool definitions and how tool search cuts it.
- [Model Context Protocol in Codex](https://learn.chatgpt.com/docs/extend/mcp?surface=cli): how Codex adds servers, the keys of its config table, and how to limit which tools it exposes.
