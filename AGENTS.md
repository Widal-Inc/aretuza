# Working on Aretuza.Code

Rules for anyone who changes this repo, people and coding agents alike.

## The names

- The project is **Aretuza.Code**. Its command is `aretuza`, its folder on a computer is `~/.aretuza`
  (`ARETUZA_HOME` sets another one), and its repo is `Widal-Inc/aretuza` on GitHub. Settings from the
  environment start with `ARETUZA_`.
- The tool was called Widal.Code (command `widal`, folder `~/.widal`), and Kestrel before that. The old
  command, folder and `WIDAL_` settings keep working for one release (`cli/widal.mjs`, `cli/kestrel.mjs`,
  `src/migrate.mjs`). Add nothing new under an old name.
- The team's web app at code.widal.com is called the Team dashboard on the board's pages. It and widal.com
  keep their names.

## Plain words

- Write in plain, simple words everywhere: code comments, the board's pages, the help text, the docs and
  commit messages. Short sentences, one idea each. Name a thing by what it is, and say what a technical term
  means the first time.
- No em dashes and no en dashes. Use commas, periods or parentheses. Some tests check for them.
- The pictures are our own pixel art, drawn in code, and the Drawn tower's icons are our own line drawings
  (`src/ui/icons.js`). No names, characters or art from games, books or films, no icon from an icon library or
  font, and no emoji.
- This repo is public. Nothing proprietary, no private notes, and no names or ids of clients. Do not name
  other tools that measure or cut what agents cost, or other coding agents, except the agents the tool
  supports: Claude Code, Codex, Cowork and Antigravity CLI.
- The Library links articles, docs and course pages. It never links a video site such as YouTube or Vimeo.
  The one video it shows is each lesson's own, about a minute, which the page plays from
  `https://code.widal.com/library/videos/<id>.mp4` with its captions in `<id>.vtt` (Nils, 4 Dec 2026). Nothing of it
  loads before the person presses play, and the pages' Content-Security-Policy (`PAGE_CSP` in `src/ui.mjs`) allows
  media from code.widal.com only. The files live in the board's Blob store, not in this repo; each lesson in
  `curriculum.json` names its video's length (`"video": { "seconds" }`).
- A lesson's tutorial (`src/library/lessons/<id>.md`) has a front matter (id, title, minutes) and the seven parts in
  order, and uses only the Markdown the board shows: `##` and `###` headings, paragraphs, `-` and `1.` lists, code
  blocks that name bash, text, json, markdown or yaml, inline code, bold and links to https. Its more questions
  (`<id>.questions.json`) use ids that the lesson's own questions do not. A test reads every file.

## Keep the docs current, in the same pull request

- Every change updates the README, the docs in `docs/` and the help text (`USAGE` in `cli/aretuza.mjs`) in
  the same pull request. Add what is new, change what changed, and take out what is gone.
- Read the top of the README again as a newcomer: the short tour and Install must still be true, with
  commands that exist.
- Say what is not tested, or not built yet, under "What is not tested or not built". Claim no more than is
  built.
- A change to a page of the sessions board makes its pictures in `docs/images/` again in the same pull
  request. Pictures use made-up sessions only, never data from a real computer: no real names, folders,
  repositories, tokens or text of a real session. Look at each picture before you commit it.
- The logo files come from the drawing in `src/ui/logo.js`: `node scripts/logo-png.mjs --assets` writes them
  again.

## The looks of the board

- The sessions board has two looks. The default, for a new install and for one that never chose a look, is the
  Quiet pixel tower (`quiet-a`): a tower of pixel art, with each session as a window with its mage and a plaque of two
  lines beside it. The other is the Drawn tower (`quiet-b`): a tower drawn with one thin line, with each session as a
  card set in its wall like a window, and small line icons. The default is `DEFAULT_LOOK` in `src/ui/look.js`, and the
  Look menus list it first and mark it. The person picks a look under Settings, Board, Look (or Look in the Settings
  menu); the board's server keeps it in `ui.json`, a look the person chose stays when the default changes, and the
  server writes it on the html element of each page (`data-look="quiet-a"` or `"quiet-b"`).
- A look saved by an older version, which had other looks, shows the one of the two closest to it (`OLD_LOOKS` in
  `src/ui/look.js`). Add no third look unless the person asks for one.
- Both looks keep the same features. A new floor, card, line, button or dialog works and shows in both, from the
  same markup (`src/ui/quiet.js` for the cards and the roof). The details panel, the dialogs, the Library, the pull
  requests and Settings share one style in both looks (`src/ui/pages.css`); only the small pictures differ. The
  tower's shared rules are in `src/ui/quiet.css`, and each look's own in `src/ui/quiet-pixel.css` and
  `src/ui/drawn.css`. Line icons come from `lineIcon()`, which draws nothing in the Quiet pixel tower, and
  `quiet-pixel.css` hides any other line icon there.
- What moves, with the Motion setting at its default (Working sessions and new needs): in the Quiet pixel tower the
  window of a session that works (its mage writes, the sign of its step glows) or waits on its own work (an hourglass),
  on one timer in `src/ui/tower.js` that runs only while such a window is on screen; in the Drawn tower a small dot on
  the card of a session that works, a CSS animation in `drawn.css`; and in both, a card that starts to need the person
  fades once. Only new needs keeps that fade alone, and Off stops all of it, as does the system's reduced motion
  setting. While the page is hidden, nothing moves: the page marks itself once when it starts (`markHidden` in
  `src/ui/look.js`), and both looks read that mark. Nothing else moves: no other animation loop and no other timer that
  draws. A test checks this.
- A new meaning that the Drawn tower shows as an icon gets its own icon in `src/ui/icons.js`, with a label.

## Safety rules of the sessions board

- **No typing into a tab without a confirm.** The board types into a terminal tab only after the person
  confirmed it in the board's own dialog, which shows the exact text: a message the person wrote, a quick
  reply, a decision, Let it choose, Tell it now. A quick reply only fills the message box. Resume asks first
  too. It types only into the tab of a session on the board, only while the agent is the program in front in
  that tab, never into a shell, and one line of at most 2,000 characters. Where it cannot type, one plain
  line says why, never a button that does nothing. The keys that answer decisions (`src/ui/board-keys.js`) only
  open a form or go to a button: a key alone never answers, logs or types, Shift Enter goes through the same
  confirm, and the confirm takes a fresh Enter, never a held one.
- **Allow once presses one key, 1, and nothing else.** It answers a permission prompt of Claude Code ("1. Yes")
  after the board's own confirm with the exact command, and only when, read again right before it types, the
  session still waits on a permission prompt (its session file), the call that waits (the first open call of its
  newest message in its log) is the one the person saw, and the agent is in front of its tab. Never another key: the
  prompt's other choices change settings ("don't ask again", "switch to auto mode") or ask for words
  (`allowOnce` in `src/ui.mjs`, `src/ui/permission.js`).
- **Summon makes a new worktree only for the class it starts, and only beside the project.** It fetches the default
  branch and runs `git worktree add -b <new branch>` into a folder that is not there yet; it never changes another
  folder or branch (`makeWorktree` in `src/ui.mjs`).
- **Move to hub never commits, pushes or closes by itself.** It checks a session's folder with git commands that
  change nothing (`src/move.mjs`), asks the session to commit and push only through the same confirm as a message,
  with the exact text, makes a Linear ticket only after a confirm that shows its title and text, and after the hub
  picked the work up it offers Close with Close's own confirm. A session is moved once (`ui-moves.json`).
- **No windows of the browser.** No `alert`, `confirm` or `prompt`: every question before an action is the
  board's own dialog (`src/ui/confirm.js`). A test fails when one is left in `src/ui`.
- **Class sessions load no settings files.** Summon starts a class with `--setting-sources ""`, so neither
  the person's settings, nor the project's, nor the local ones load in its session, and the class's own
  rules are the only allow rules. Only the sign-in values of the person's own user settings (an
  `apiKeyHelper`, `awsAuthRefresh`, `awsCredentialExport` and the `env` variables for Bedrock, Vertex AI or
  Foundry, listed in `src/agents.mjs`) pass, with `--settings` and a file readable by the person only. Never
  permissions, hooks or any other setting, and never values from a repository's settings. A file can add deny rules and never take one away. A repository's own
  class files are used only after the person trusts them, and the board asks again when a file changes.
- The page answers only under 127.0.0.1 or localhost, and refuses calls from other web pages. What a session
  wrote is shown as text, never run as part of the page.
- A key or a token (the team board's, the hub's, the Linear key, the agents' keys) is never shown again and
  never printed in full, and goes only to the service it belongs to. On macOS the board keeps the hub's
  token, the Linear key and the agents' keys in the login keychain. An agent's key reaches only the sessions
  that run on it (one saved key per session, its account), read from the keychain by the command of the new
  tab, never on a command line. The board's server reads a saved OpenAI key in one case only: to ask OpenAI
  which models that key may use (`src/model-tiers.mjs`).
- **Other agents never get looser.** Codex never runs a class with `danger-full-access` or a bypass, and a
  class that reads only runs there in the read-only sandbox. Antigravity CLI never runs in `auto` mode or
  with a bypass, and never runs a class that reads only, because it has no read-only mode the board can set.
- The tool keeps no text of prompts, answers, tool results or files. The board's model calls go through the
  person's own `claude -p` with Claude Haiku and no tools, one at a time and with a limit per hour. The
  Library sends the person's answer or question to `claude -p` on its standard input, never as an argument of
  the command, since other programs can read a command's arguments.
- **The board's server sends no notification.** The native ones come from the Aretuza.Code menu bar app
  (`macos/`), which keeps its own settings, and the browser's own from the board's pages while one is open
  (`src/ui/notices.js`). No script notification (`osascript`) and no background loop for notices.

## Models

- A built-in class, and every default, names a tier (`strongest`, `everyday` or `fast`), never a fixed model.
  At a start the tier becomes the newest model the agent can use with how it signs in (`src/model-tiers.mjs`).
- Never offer a model the sign-in refuses. Update the built-in list in `src/model-tiers.mjs` (`TABLE`, with its
  date) with each release: it is used when an agent's own list cannot be read.

## Tests

- The tool has no dependencies: Node 22 or newer and its standard library. The one development package is
  `playwright-core`, for the browser tests only (`npm ci` once). Never add a runtime dependency.
- A change to a flow of the board's pages (a button, a dialog, what a result shows) updates or adds its test in
  `test/browser.test.mjs`, which clicks through the board in a real Chrome against stand-ins.
- `npm test` runs every test (`node --test`). CI runs it on Linux and macOS for each pull request and each push to
  main, and `swift test` in `macos/` on macOS (`.github/workflows/tests.yml`; README, "How CI runs the tests").
  A pull request is merged only with those checks green. A test that skips itself when a program is missing
  fails CI instead, unless `scripts/skipped-tests.mjs` allows it: install the program in the workflow rather
  than allowing the skip. Run `npm test` once, alone, before a pull request. While you work, run
  the files you touched: `node --test --test-concurrency=2 test/<name>.test.mjs`.
- Tests never touch a real install. They set `ARETUZA_HOME`, `HOME` and `CLAUDE_CONFIG_DIR` to temp folders,
  and they call no real model, hub, Linear, OpenAI or code.widal.com: a stand-in takes its place (a small `claude`
  program first on the PATH, or a small web server on this computer).
- The contract tests (`test/contract-*.test.mjs`) are the one exception: they start the real hub and the real team
  board on this computer, from checkouts named by `ARETUZA_CONTRACT_FACTORY` and `ARETUZA_CONTRACT_BOARD`, with Node
  24, and skip without them. The Contract workflow runs them (README, "How CI runs the tests"). When Aretuza.Code
  changes a request to the hub or code.widal.com, add or change its contract test in the same pull request, and
  move `.github/contract-pins.json` when a newer server is needed.
- To look at the board, run it from your checkout on made-up sessions, never against the person's own
  board, folders or terminal tabs: `node cli/aretuza.mjs ui --port <a free port> --no-open`, with
  `ARETUZA_HOME`, `HOME` and `CLAUDE_CONFIG_DIR` in a temp folder, and `ARETUZA_UI_CI=0`,
  `ARETUZA_UI_SUMMARIES_PER_HOUR=0`, `ARETUZA_UI_COURSES=0`, `ARETUZA_UI_TERMINALS=0` (reads no Terminal or iTerm2 tab) and `ARETUZA_KEY_FILE_STORE=1`. Stop the
  board and every made-up process when you are done.
