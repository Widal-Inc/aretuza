#!/usr/bin/env node
// Aretuza.Code: shows the AI coding agents on this machine on one board (aretuza ui), what they spend,
// what the money pays for, and holds a limit. It reads the session logs of Claude Code, of Codex, and of Cowork sessions that
// ran on this computer, and what it records of Antigravity CLI sessions (src/antigravity.mjs). Nothing leaves the machine, unless the person links it to a team board
// ("aretuza board login"): then it sends what it records to that board, never the text of a session.
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { labelOf, readAccounts, setLabel, setPrice, updateAccounts } from '../src/accounts.mjs'
import { analyze } from '../src/analyze.mjs'
import { ROOT, appCommand, appDir, copyApp, fromPlugin, nodeNote, refreshCopy, removeApp, version } from '../src/app.mjs'
import { ACTIONS, actionsStatus, applied, apply, undo } from '../src/actions.mjs'
import { adviseData, adviseReport, allUnusedArgs, measureReport } from '../src/advise.mjs'
import { defaultsReport, defaultsRows, runDefaults, runSince, setDefaults, startDefaults, takeNotes } from '../src/defaults.mjs'
import { billing, billingText, storedLimits } from '../src/billing.mjs'
import { boardCommand, freeText, isFree, readBoard, startBoardSync } from '../src/board.mjs'
import { coldStartHook, config, keepWarmHook, limitHook, limitParts, modelSwitchHook, saveConfig, statusLine } from '../src/claude-code.mjs'
import { DEFAULT_KEEP, compactHintConfig, compactHintSettingsText, compactKeepText, saveCompactKeep } from '../src/compact.mjs'
import { money, table, when } from '../src/format.mjs'
import { branchInRepo, currentBranch } from '../src/git.mjs'
import { hintConfig, hintSettingsText } from '../src/hint.mjs'
import { hudCommand } from '../src/hud.mjs'
import { installStatusLine, installed, refreshText, setHook, setSecurityHooks, uninstall } from '../src/install.mjs'
import { keepWarmReport } from '../src/keep-warm.mjs'
import { ensureOwnLink, firstOnPath, isOwnLink, isThere, linkOf, otherProgram, ownLink, removeLinks, runsThisTool } from '../src/links.mjs'
import { migrate } from '../src/migrate.mjs'
import { nudgeConfig, nudgeSettingsText } from '../src/nudge.mjs'
import { ClaudeParser } from '../src/parse-claude.mjs'
import { PLUGIN_HOOKS, hookPlace, inSettings, pluginHookRuns, setPluginHook } from '../src/plugin.mjs'
import { accountsData, accountsText } from '../src/accounts-report.mjs'
import { MAX_LINES, MIN_LINES, agyThere, connectAgy, disconnectAgy, outputCapConfig, readCapConfig } from '../src/antigravity.mjs'
import { connectCodex, disconnectCodex } from '../src/codex.mjs'
import { CALL_HEAD, CALL_RIGHT, COWORK_NOTE, branch, branches, callLine, callsReport, compactions, findings, models, session, summary, summaryData, tickets } from '../src/report.mjs'
import { KESTREL_NAME, NAME, OLD_NAME, OLD_NAMES, envSetting, home } from '../src/paths.mjs'
import { refreshToday } from '../src/refresh-today.mjs'
import { settingsCommand } from '../src/settings.mjs'
import { load, logFiles } from '../src/store.mjs'
import { top } from '../src/top.mjs'

const USAGE = `aretuza: your AI coding agents on one board, what they spend, and what the money pays for.

  aretuza summary [--days 7]     spend by day, project and model, and what it paid for
  aretuza summary --json         today and the period as data, for the pane in Claude Code
  aretuza session [id] [--days 7]
                                 one session: cache losses, what filled the context
  aretuza calls [id] [-n 30]     one line per model call of a session
  aretuza live                   the same lines, as the calls happen
  aretuza findings [--days 7]    where the money went and what can be done, largest first
  aretuza branches [--days 7]    spend per project folder and git branch
  aretuza branch [name]          one branch (default: the one checked out here), with a line for the pull request
  aretuza tickets [--days 7]     spend per ticket, from the git branch that each call names
  aretuza top [--once]           every agent session on this computer now, drawn again every 2 seconds (q ends it)
  aretuza ui [--no-open]         the sessions board in your browser: what waits for you, each session's tab (--port to change 4777);
                                 its Settings page (/settings) connects the Team dashboard, a hub and Linear, and sets its notifications;
                                 the Library at /library has lessons with a short video, in-depth tutorials, and questions your own Claude Code grades;
                                 /prs, a page of its own, lists your pull requests on GitHub, each with your job (through your own gh);
                                 notifications come from the menu bar app on macOS (scripts/build-macos-app.sh)
  aretuza start <task>           a new session in a new terminal tab with your task: --agent claude (the default), codex or gemini
                                 (Antigravity CLI), with --model (a tier: strongest, everyday or fast, or a model), --effort,
                                 --dir and --account (the name of a saved key, or own for the agent's own sign-in)
  aretuza models tiers [newest|pinned]
                                 what strongest, everyday and fast mean now for each agent, and where that came from;
                                 newest (the default) or pinned sets whether they follow new models
  aretuza keys                   the keys saved for the agents: provider, name, kind, when, last 4 characters, the default
  aretuza keys add claude|openai|gemini [--name <name>]
                                 save a Claude subscription's setup-token (from: claude setup-token) or API key, an OpenAI key
                                 or a Gemini key in your login keychain (pasted, never shown), several per provider, each with
                                 a name; sessions you start with that agent get the default one in their environment only
  aretuza keys default <provider> <name>
                                 the key sessions use when you pick none
  aretuza keys remove <provider> [<name>]
                                 delete a saved key
  aretuza hub connect <address>  show your sessions on a Widal.Factory hub on the board (asks for the token from its Set up page;
                                 or paste the token on the board's Settings page)
  aretuza hub                    whether this computer is connected to a hub; aretuza hub disconnect forgets the token;
                                 on the board, Move to hub hands a session's work to your coder there (its branch and a Linear ticket)
  aretuza top --once --no-names  the same once, without the names of tasks
  aretuza top --once --json      the same once as data, for the pane in Claude Code (tasks only while names are on)
  aretuza refresh-today          work out today's numbers for the status line and "aretuza top" (the status line runs it)
  aretuza accounts [--days 7]    the dollars, the plan's limits and its price per account: Claude, Cowork, Codex, Antigravity CLI
  aretuza accounts --json        the same as JSON
  aretuza accounts label <key> "<label>"   give an account your own name (take it away with: --clear)
  aretuza accounts price <key> <dollars>   the price of an account's plan a month (take it away with: --clear)
  aretuza models [--days 30]     spend by model, effort level and kind of work
  aretuza compactions [--days 30]
                                 the compactions of your sessions: how many, and the context before and after
  aretuza advise [--days 30]     changes that would have saved money, from a replay of your logs
  aretuza advise --json          the same as data, for the pane in Claude Code
  aretuza apply [name] [options]
                                 make one of those changes in Claude Code or Codex (with a backup)
  aretuza undo [name]            take a change back
  aretuza measure [name]         before and after a change
  aretuza defaults               the changes Aretuza.Code makes on its own, after a benchmark proved them
  aretuza defaults off|on        take back what they applied and stop them, or start them again
  aretuza limit --session 50 --day 200 [--action ask|warn|stop]
  aretuza limit --off            remove the limits
  aretuza plan                   how you pay: by subscription, or by the token (usage)
  aretuza plan subscription|usage
                                 set that by hand (take it back with: aretuza plan auto)
  aretuza nudge                  the notification before a session's cache ends, and its settings
  aretuza nudge on [--before 5] [--min 100000]
  aretuza nudge off              turn that notification off
  aretuza compact-keep           the text that says what a summary has to keep, at every compaction
  aretuza compact-keep "<text>"  set your own text (put the default back with: aretuza compact-keep --default)
  aretuza hint                   the hints on the status line (the effort level, a good moment to compact), and their settings
  aretuza hint on|off            turn those hints on or off
  aretuza hud                    the lines of the status line: the settings, and a preview with sample data
  aretuza hud lines [list]       the lines to show, in this order: any of session,plan,work,hint (no list: all four)
  aretuza hud one                one line instead of the lines
  aretuza hud bars on|off        bars for the context and the plan's limits, or numbers only
  aretuza hud names on|off       the names of tasks and agents on the status line, or counts only
  aretuza hud undo               put back the settings from before the last change
  aretuza settings               every setting: the status line, the hints, the security frameworks (a list to change in a terminal)
  aretuza settings --json        the same as data, with the allowed values
  aretuza settings set <key> <value> [--project <folder>]
                                 change one, for example: aretuza settings set security.frameworks.hipaa on
  aretuza settings undo          put back what the last "settings set" changed
  aretuza check [--run] [--json]
                                 the open security findings, the most severe first (--run checks this folder first)
  aretuza check --export <file.csv>   the open and resolved findings with their dates and controls, for an audit
  aretuza apply no-bypass|deny-secret-files|transcript-days [--days 7]   the fixes that the findings name
  aretuza security-run           run the security checks (the hooks start it in the background)
  aretuza cloud-check aws [--profile <name>] [--region <r>] [--minutes 20]
  aretuza cloud-check vercel [--project <name>] [--team <id>]
  aretuza cloud-check github [--repo <owner/name>]
                                 read-only security checks of a cloud account, only when you run them
                                 (aretuza check --cloud <provider> is the same)
  aretuza load                   how busy the computer is now, and the limits for starting a subagent
  aretuza load [--cpu 90] [--memory 90] [--wait 120] [--spacing 5]
                                 change the limits (percent used, and seconds)
  aretuza load on|off            turn the check before a subagent starts on or off
  aretuza output-cap             the cap on shell output in Antigravity CLI: on or off, and its size
  aretuza output-cap on [--chars 10000]
                                 turn it on, with a size from 4000 to 128000 characters
  aretuza output-cap off         turn it off: agy's model gets a command's whole output again
  aretuza read-cap               the cap on file reads in Antigravity CLI: on or off, and its lines
  aretuza read-cap on [--lines 200]
                                 turn it on, with a size from 100 to 2000 lines per read
  aretuza read-cap off           turn it off: agy's model gets every line it asks for again
  aretuza hooks                  the hooks that the plugin carries: whether each runs, and from where
  aretuza hooks off|on <name>    turn one of them off or on
  aretuza connect [--force]      put the command on your PATH and set Claude Code's status line
                                 (and Antigravity CLI's status line, push gate and caps on shell output and file reads, when agy is on this computer)
                                 (and Codex's cap on tool output, when Codex is on this computer: aretuza undo codex-output-cap)
  aretuza connect --refresh 30   the seconds between two runs of the status line (0: only after an answer)
  aretuza disconnect             take both out of Claude Code again
  aretuza migrate                bring an install made under an old name to the name aretuza
  aretuza doctor                 what is installed, and the limits
  aretuza desktop-mcp            the server that the Claude desktop app starts (see docs/desktop.md)
  aretuza board login <address>  link this computer to your team's board, or to your free
                                 account there for the Library, for example:
                                 aretuza board login https://code.widal.com
  aretuza board status           the board, the team or the free account, the last sync, and whether the board still knows this computer
  aretuza board sync [--days 30]
                                 send now what Aretuza.Code recorded (it also runs on its own every 10 minutes)
  aretuza board logout           unlink this computer: Aretuza.Code sends nothing more
  aretuza --version              the version of this tool

The reports read the session logs of Claude Code, of Codex, and of Cowork sessions that ran on this
computer, and what Aretuza.Code records of Antigravity CLI sessions through agy's status line. Dollar figures are list prices per token. For an account that pays by the token they are
spend. On a subscription they are API value: what the same use would cost by the token, not what
you pay. Everything stays on this machine, unless you link it
to a team board with "aretuza board login": then Aretuza.Code sends what it records to that board.
It never sends the text of prompts, answers, tool results or files. The sessions board talks to a hub
and to Linear only once you connect them on its Settings page, and its Library reads a public list of
courses from code.widal.com once a day, with nothing about you. A lesson's video loads from code.widal.com
only when you press play, with nothing about you.`

const argv = process.argv.slice(2)
const flag = (name, fallback) => {
  const i = argv.indexOf(name)
  if (i < 0) return fallback
  const v = argv[i + 1]
  argv.splice(i, v === undefined || v.startsWith('--') ? 1 : 2)
  return v === undefined || v.startsWith('--') ? true : v
}
const stdin = () => {
  try {
    return JSON.parse(readFileSync(0, 'utf8'))
  } catch {
    return {}
  }
}
/** The field names of a value, with numbers kept and all text replaced by its length. */
const shape = (v) =>
  Array.isArray(v) ? [`${v.length} items`]
  : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, shape(x)]))
  : typeof v === 'string' ? `text of ${v.length}`
  : v
const self = realpathSync(fileURLToPath(import.meta.url))
// The link that puts the command on the PATH, and the links it had under the tool's old names.
// Claude Code's settings never call these: they call the link in the tool's own folder, made
// with ensureOwnLink or by "connect" and the move. See src/links.mjs.
const LINK = linkOf(NAME)
const OLD_LINKS = OLD_NAMES.map(linkOf)

// The name the command was run under: aretuza, or an old name of the tool. "widal" (and "kestrel"
// and "agent-spend") keep working for one release after the change of name, through cli/widal.mjs,
// cli/kestrel.mjs, cli/agent-spend.mjs or a link of that name. A link keeps its own name in
// process.argv.
const runAs = basename(process.argv[1] ?? '').replace(/\.mjs$/, '')
const OLD_COMMAND = OLD_NAMES.includes(runAs) ? runAs : undefined
// Four commands had other names before the change of name to widal, in the time of kestrel and
// agent-spend. Widal.Factory has a command named widal with commands of the old names, so neither
// "widal" nor "aretuza" takes them. Under the names kestrel and agent-spend they keep working.
const RENAMED = { install: 'connect', uninstall: 'disconnect', status: 'doctor', mcp: 'desktop-mcp' }
const RENAMED_UNDER = OLD_COMMAND === KESTREL_NAME || OLD_COMMAND === OLD_NAME
// The commands that Claude Code, the desktop app and this tool itself run, not a person. They
// print no note about the name and never start the move to the new name.
const NOT_TYPED = new Set(['statusline', 'antigravity-statusline', 'hook', 'run-capped', 'refresh-today', 'security-run', 'desktop-mcp'])

/** The note for a command typed under an old name: the name to type now. On stderr, so that what the command prints stays as it was. */
function nameNote(typed, cmd) {
  const renamed = typed !== cmd ? ` "${OLD_COMMAND} ${typed}" is "${NAME} ${cmd}" now.` : ''
  return `${OLD_COMMAND} is now called ${NAME}: type ${NAME} instead.${renamed} ${OLD_COMMAND} stops working in the next release.\n`
}

/**
 * The move of an install from before the change of name, on its own (see src/migrate.mjs). It
 * runs at every command a person types, and it does nothing once the install is moved, or when
 * the install runs the tool from another folder than this one. What it does goes to stderr, so
 * that what the command prints stays as it was. A move that fails says so and does not stop the
 * command.
 */
function moveOnItsOwn() {
  try {
    migrate({ target: () => target(), root: toolRoot, say: (line) => process.stderr.write(`${NAME}: ${line}\n`), note: () => {}, auto: true })
  } catch (e) {
    process.stderr.write(`${NAME}: the move to the name ${NAME} stopped: ${e.message} Try again with: ${NAME} migrate\n`)
  }
}
/**
 * The command's file that the links point at. From a checkout it is this file. A plugin's folder
 * changes with every update, so from there it is the file in the stable copy of the tool, which
 * is made, or brought to this version, first. `say` gets a sentence when the tool was copied.
 */
function target(say = () => {}) {
  if (!fromPlugin()) return self
  if (version(appDir()) !== version()) {
    copyApp()
    say(`Copied the tool to ${appDir()}, because the plugin's own folder changes with every update.`)
  }
  return appCommand()
}
/** The name and the version, as "aretuza" with no arguments and the end of "connect" show them. */
const nameLine = () => `Aretuza.Code ${version()}`

/** The folder of the tool that the links point into: this checkout, or the stable copy of an install from a plugin. */
const toolRoot = () => (fromPlugin() ? appDir() : ROOT)
const progress = (done, all) => {
  if (!process.stderr.isTTY || all < 5) return
  process.stderr.write(done === all ? '\r\x1b[K' : `\rReading session logs: ${done} of ${all}`)
}

async function main() {
  const typed = !argv.length ? undefined : argv[0] && !argv[0].startsWith('-') ? argv.shift() : 'summary'
  if (Object.hasOwn(RENAMED, typed ?? '') && !RENAMED_UNDER) {
    console.error(`Unknown command "${typed}". Aretuza.Code calls it "${NAME} ${RENAMED[typed]}".`)
    process.exitCode = 2
    return
  }
  const cmd = RENAMED_UNDER && Object.hasOwn(RENAMED, typed ?? '') ? RENAMED[typed] : typed
  // A command that a person typed: the note about the name, and the move of an install from
  // before the change of name. "migrate" and "connect" run the move themselves, and print what it did.
  if (!NOT_TYPED.has(cmd) && !argv.includes('--quiet')) {
    if (OLD_COMMAND) process.stderr.write(nameNote(typed, cmd))
    if (cmd !== 'migrate' && cmd !== 'connect') moveOnItsOwn()
  }
  // The runner of a shell command of Antigravity CLI, which the cap on shell output wrote. It comes
  // before every option is read: the words after it are its own. It ends as the command ended. See
  // src/run-capped.mjs.
  if (cmd === 'run-capped') return (await import('../src/run-capped.mjs')).runCappedCommand(argv)
  // With no arguments at all: the name, and below it every command.
  if (cmd === undefined) return console.log(`${nameLine()}\n\n${USAGE}`)
  if (cmd === 'help' || flag('--help') || flag('-h')) return console.log(USAGE)
  if (flag('--version')) return console.log(version())

  // The two commands Claude Code runs. They never fail and never print an error.
  if (cmd === 'statusline') {
    try {
      const input = stdin()
      // For checking what Claude Code really sends: while the file "debug" is in this tool's folder,
      // the names of the fields (not their text) are saved next to it.
      if (existsSync(join(home(), 'debug'))) writeFileSync(join(home(), 'statusline-fields.json'), JSON.stringify(shape(input), null, 2))
      process.stdout.write(statusLine(input))
    } catch {
      // Print nothing: a broken status line must not disturb the session.
    }
    return
  }
  // The status line command of Antigravity CLI: it records the session's tokens, and prints what
  // the person's own status line command prints, if they had one. It never fails. See
  // src/antigravity.mjs.
  if (cmd === 'antigravity-statusline') {
    try {
      const { statusLineCommand } = await import('../src/antigravity.mjs')
      process.stdout.write(statusLineCommand(readFileSync(0, 'utf8')))
    } catch {
      // Print nothing: a broken status line must not disturb the session.
    }
    return
  }
  if (cmd === 'hook') {
    // A hook that the plugin carries has the word --plugin after its name. It does nothing while
    // Claude Code's settings hold the same hook, or while the person has turned it off. See
    // src/plugin.mjs.
    const plugin = flag('--plugin') === true
    try {
      // For checking what Claude Code gives a hook: while the file "debug" is in this tool's folder,
      // the names of its CLAUDE environment variables are saved, with the value of the entry point only.
      if (existsSync(join(home(), 'debug'))) {
        const names = Object.keys(process.env).filter((k) => k.startsWith('CLAUDE')).sort()
        writeFileSync(join(home(), 'hook-env.json'), JSON.stringify({ names, entrypoint: process.env.CLAUDE_CODE_ENTRYPOINT ?? null }, null, 2))
      }
      // The plugin's hook at the start of a session brings an install from before the change of
      // name to the new name (see src/migrate.mjs), and keeps the stable copy at the plugin's
      // version. It prints nothing: what a hook prints at a session's start goes to the model.
      if (argv[0] === 'refresh-copy') {
        try {
          migrate({ target: () => target(), root: toolRoot, auto: true })
        } catch {
          // The next start, or the next command a person types, tries again.
        }
        refreshCopy()
        return
      }
      // The hooks at the start of a session and at the end of a turn also start a sync with the
      // team board in the background, when this computer is linked and the last sync is 10
      // minutes old. That is not a part of the security checks, so it runs also while their hook
      // is off. It never waits and prints nothing. See src/board.mjs.
      if (argv[0] === 'check-settings' || argv[0] === 'check-turn') startBoardSync(Date.now())
      // The hook at the start of a session also starts the run of the default changes in the
      // background, once a day, and tells the person once what the last run did. That is not a part
      // of the security checks either, so it runs also while their hook is off, and only once when
      // both the plugin and the settings hold the hook. The words go to the person as a message, not
      // to the model. See src/defaults.mjs.
      if (argv[0] === 'check-settings' && !(plugin && inSettings('check-settings'))) {
        startDefaults(Date.now())
        const notes = takeNotes()
        if (notes) process.stdout.write(JSON.stringify({ systemMessage: `aretuza: ${notes}` }))
      }
      // The gate before a push in Antigravity CLI. agy reads a decision from every hook: "allow"
      // leaves the call to agy's own rules. See src/antigravity.mjs.
      if (argv[0] === 'antigravity-push-gate') {
        const { agyGateHook } = await import('../src/antigravity.mjs')
        process.stdout.write(JSON.stringify((await agyGateHook(stdin())) ?? { decision: 'allow' }))
        return
      }
      // The cap on shell output in Antigravity CLI: "allow", with the command rewritten so that
      // Aretuza.Code's runner cuts a long output, or with nothing changed.
      // Each change is noted in ~/.aretuza/antigravity/caps.log after the answer is printed.
      if (argv[0] === 'antigravity-output-cap') {
        const { agyOutputCapHook, noteCap } = await import('../src/antigravity.mjs')
        const input = stdin()
        const answer = agyOutputCapHook(input)
        process.stdout.write(JSON.stringify(answer ?? { decision: 'allow' }))
        if (answer) noteCap('output-cap', { conv: input?.conversationId })
        return
      }
      // The cap on file reads in Antigravity CLI: "allow", with a long read shortened to its first
      // lines, or with nothing changed.
      if (argv[0] === 'antigravity-read-cap') {
        const { agyReadCapHook, noteCap } = await import('../src/antigravity.mjs')
        const input = stdin()
        const answer = agyReadCapHook(input)
        process.stdout.write(JSON.stringify(answer ?? { decision: 'allow' }))
        if (answer) noteCap('read-cap', { conv: input?.conversationId })
        return
      }
      if (plugin && !pluginHookRuns(argv[0])) return
      // The hooks of the security checks. The two at the start of a session and at the end of a
      // turn start the checks in the background and print nothing. The gate before a shell command
      // prints its question, or nothing. See src/security.mjs.
      if (argv[0] === 'check-settings' || argv[0] === 'check-turn' || argv[0] === 'push-gate') {
        const security = await import('../src/security.mjs')
        const input = stdin()
        if (argv[0] === 'check-settings') security.sessionStartHook(input)
        else if (argv[0] === 'check-turn') security.stopHook(input)
        else {
          const answer = security.gateHook(input)
          if (answer) process.stdout.write(JSON.stringify(answer))
        }
        return
      }
      // The keep-warm hook waits in the background. To wake the idle session it writes its words
      // to stderr and ends with exit code 2. In every other case it prints nothing and exits 0.
      if (argv[0] === 'keep-warm') {
        const wake = await keepWarmHook(stdin())
        if (wake) {
          process.stderr.write(wake)
          process.exitCode = 2
        }
        return
      }
      // The hook before a compaction prints the text that says what the summary has to keep,
      // the same for an automatic compaction and for one by hand. Claude Code adds it to the
      // instructions for the summary. The hook reads nothing of what Claude Code hands it. When
      // the text cannot be read, the catch below prints nothing.
      if (argv[0] === 'compact-keep') {
        process.stdout.write(compactKeepText())
        return
      }
      // The check before a subagent starts waits while the computer is busy, and refuses the start
      // when it stays busy. See src/load-gate.mjs.
      if (argv[0] === 'load-gate') {
        const answer = await (await import('../src/load-gate.mjs')).loadGateHook(stdin())
        if (answer) process.stdout.write(JSON.stringify(answer))
        return
      }
      const answer = argv[0] === 'model-switch' ? modelSwitchHook(stdin()) : argv[0] === 'cold-start' ? coldStartHook(stdin()) : limitHook(stdin())
      if (answer) process.stdout.write(JSON.stringify(answer))
    } catch {
      // No decision: a broken hook must not stop a tool call. The plugin's hook before a
      // compaction is the one exception. It prints the default text then, also when this
      // tool's config is broken: the plugin carries the hook for every person who installs it,
      // also one who never set a text, and the default is what they asked for.
      if (plugin && argv[0] === 'compact-keep') process.stdout.write(DEFAULT_KEEP)
      if (['antigravity-push-gate', 'antigravity-output-cap', 'antigravity-read-cap'].includes(argv[0])) process.stdout.write(JSON.stringify({ decision: 'allow' }))
    }
    return
  }

  // The server that the Claude desktop app starts. It runs until the app closes its input.
  if (cmd === 'desktop-mcp') return (await import('../src/mcp.mjs')).serve()

  // Today's numbers. The status line starts this in the background: it prints nothing, and on any
  // error it writes nothing and ends with exit code 0.
  if (cmd === 'refresh-today') {
    try {
      await refreshToday()
    } catch {
      // Nothing: the next start tries again.
    }
    return
  }
  // The security checks that the hooks start in the background. It prints nothing, and on any error
  // it writes nothing more and ends with exit code 0.
  if (cmd === 'security-run') {
    try {
      const what = flag('--what')
      const cwd = flag('--cwd')
      const session = flag('--session')
      const transcript = flag('--transcript')
      ;(await import('../src/security.mjs')).securityRun({ what, cwd, session, transcript })
    } catch {
      // Nothing: the next start tries again.
    }
    return
  }
  // The run of the default changes that the hook at the start of a session starts in the background.
  // It prints nothing, and on any error it writes nothing more and ends with exit code 0.
  if (cmd === 'defaults' && argv[0] === 'run') {
    try {
      const { records } = await load({ since: runSince() })
      runDefaults(records, { bin: ownLink() })
    } catch {
      // Nothing: the next day's start tries again.
    }
    return
  }
  if (cmd === 'defaults') {
    if (argv[0] === 'off' || argv[0] === 'on') return console.log(setDefaults(argv[0] === 'on', ownLink()).join('\n'))
    if (argv[0] !== undefined) throw new Error('aretuza defaults takes nothing, "on" or "off".')
    return console.log(defaultsReport())
  }
  // "aretuza check --cloud <provider>" is the same as "aretuza cloud-check <provider>". Reading an
  // option takes it out of the list, so it is read once.
  const cloudProvider = cmd === 'check' ? flag('--cloud') : undefined
  if (typeof cloudProvider === 'string') {
    const flags = Object.fromEntries(['profile', 'region', 'minutes', 'project', 'team', 'repo'].map((name) => [name, flag(`--${name}`)]))
    return console.log(await (await import('../src/cloud.mjs')).cloudCommand([cloudProvider], flags))
  }
  if (cmd === 'check') {
    const { checkCommand } = await import('../src/security.mjs')
    return console.log(checkCommand({ json: flag('--json') === true, run: flag('--run') === true, exportFile: flag('--export') }))
  }
  if (cmd === 'start') {
    const model = flag('--model'), effort = flag('--effort'), dir = flag('--dir'), agent = flag('--agent'), account = flag('--account')
    for (const [name, v] of [['--model', model], ['--effort', effort], ['--dir', dir], ['--agent', agent], ['--account', account]]) if (v === true) throw new Error(`${name} needs a value.`)
    const { startAgent } = await import('../src/ui.mjs')
    const { resolve } = await import('node:path')
    const task = argv.join(' ').trim() || null
    const r = await startAgent({ agent: agent || 'claude', cwd: typeof dir === 'string' ? resolve(dir) : process.cwd(), model: model || null, effort: effort || null, prompt: task, account: account || null })
    if (r.command) console.log(r.command)
    console.log(`Started a new ${r.agentName} session in ${r.app}${task ? ' with your task' : ''}${r.model ? `, on ${r.model}${r.tier ? ` (the newest ${r.tier} model)` : ''}` : ''}${r.effort ? `, ${r.effort} effort` : ''}${r.keyed ? `, with your saved key "${r.account}"` : ''}.`)
    if (r.note) console.log(r.note)
    return
  }
  if (cmd === 'models' && argv[0] === 'tiers') return tiersCommand(argv.slice(1))
  if (cmd === 'keys') return keysCommand(argv)
  if (cmd === 'hub') return hubCommand(argv)
  if (cmd === 'ui') {
    const port = flag('--port')
    if (port !== undefined && !/^\d+$/.test(String(port))) throw new Error('--port takes a number, for example --port 4777')
    return (await import('../src/ui.mjs')).startUi({ port: port === undefined ? 4777 : Number(port), open: flag('--no-open') !== true })
  }
  if (cmd === 'top') return top({ once: flag('--once') === true, json: flag('--json') === true, names: flag('--no-names') === true ? false : undefined })
  if (cmd === 'settings') {
    const json = flag('--json') === true
    const project = flag('--project')
    const out = await settingsCommand(argv, { json, project })
    if (out !== undefined) console.log(out)
    return
  }
  if (cmd === 'cloud-check') {
    const flags = Object.fromEntries(['profile', 'region', 'minutes', 'project', 'team', 'repo'].map((name) => [name, flag(`--${name}`)]))
    return console.log(await (await import('../src/cloud.mjs')).cloudCommand(argv, flags))
  }

  // The team board, before the reports' own --days is read: "board sync --days 30" takes it as its own.
  if (cmd === 'board') {
    const out = await boardCommand(argv, { days: flag('--days'), quiet: flag('--quiet') === true })
    if (out !== undefined) console.log(out)
    return
  }
  // Before the reports' own --days is read: "apply transcript-days --days 14" takes that option as its own.
  if (cmd === 'apply' || cmd === 'undo') {
    if (!argv[0]) {
      console.log(`The changes this tool can make:\n`)
      for (const [id, a] of Object.entries(ACTIONS)) console.log(`  ${id}\n    ${a.what}\n`)
      return console.log(`Make one: aretuza apply <name>. Take it back: aretuza undo <name>.`)
    }
    let args = argv.slice(1)
    // "apply tools-unused --all-unused": every tool it can leave out that none of the sessions of the
    // last 30 days called, proven or not yet proven. For the benchmark, which applies the whole set in one command.
    if (cmd === 'apply' && argv[0] === 'tools-unused' && args.includes('--all-unused')) {
      if (args.length !== 1) throw new Error('--all-unused takes no other option. Name the tools yourself with --tools instead.')
      args = allUnusedArgs((await load({ since: Date.now() - 30 * 86400e3, sources: ['claude'], progress })).records)
    }
    return console.log((cmd === 'apply' ? apply(argv[0], ensureOwnLink(target()), Date.now(), args) : undo(argv[0], ownLink())).join('\n'))
  }
  const days = Number(flag('--days', 7))
  const since = Date.now() - days * 86400e3
  if (cmd === 'accounts') return accounts(days, since)
  if (cmd === 'summary') {
    const json = flag('--json') === true
    const { records } = await load({ since, progress })
    return console.log(json ? JSON.stringify(summaryData(records, { days, now: Date.now() })) : summary(records, { days }))
  }
  if (cmd === 'findings') return console.log(findings((await load({ since, progress })).records, { days }))
  if (cmd === 'session') {
    const { records, metas } = await load({ since, progress })
    return console.log(session(records, { id: argv[0], metas }))
  }
  if (cmd === 'calls') {
    const n = Number(flag('-n', 30))
    return console.log(callsReport((await load({ since, progress })).records, { id: argv[0], n }))
  }
  if (cmd === 'branches') return console.log(branches((await load({ since, progress })).records, { days, inRepo: branchInRepo }))
  if (cmd === 'tickets') return console.log(tickets((await load({ since, progress })).records, { days }))
  if (cmd === 'branch') {
    // Without a name: the branch that is checked out in this folder.
    const name = argv[0] ?? currentBranch()
    if (!name) throw new Error('This folder is not a git repository. Give a branch name: aretuza branch <name>')
    return console.log(branch((await load({ since, progress })).records, { days, name, inRepo: branchInRepo }))
  }
  if (cmd === 'models') {
    // This report looks at 30 days unless --days says otherwise. The flag itself was read above.
    const modelsDays = process.argv.includes('--days') ? days : 30
    return console.log(models((await load({ since: Date.now() - modelsDays * 86400e3, progress })).records, { days: modelsDays }))
  }
  if (cmd === 'compactions') {
    // The same as for "models": 30 days unless --days says otherwise. Only Claude Code's logs
    // name a compaction. The calls of the 5 minutes before the period are read too: they say
    // whether a compaction at its start came in the middle of work.
    const compactDays = process.argv.includes('--days') ? days : 30
    const from = Date.now() - compactDays * 86400e3
    const { records, metas } = await load({ since: from - 5 * 60e3, sources: ['claude'], progress })
    return console.log(compactions(records, metas, { days: compactDays, since: from }))
  }
  if (cmd === 'advise') {
    // The same as for "models": 30 days unless --days says otherwise.
    const adviseDays = process.argv.includes('--days') ? days : 30
    const json = flag('--json') === true
    const { records } = await load({ since: Date.now() - adviseDays * 86400e3, progress })
    const options = { days: adviseDays, applied: applied() }
    return console.log(json ? JSON.stringify(adviseData(records, options)) : adviseReport(records, options))
  }
  if (cmd === 'measure') {
    const id = argv[0] ?? 'subagent-cache-1h'
    // Keep-warm is measured from its own record of the wakes, not from the logs.
    if (id === 'keep-warm') return console.log(keepWarmReport({ mode: billing({}).mode }))
    const state = applied()[id]
    if (!state && !ACTIONS[id]) throw new Error(`There is no change "${id}". The changes are: ${Object.keys(ACTIONS).join(', ')}`)
    if (!state) return console.log(`${id} is not applied. Apply it with: aretuza apply ${id}`)
    const from = Math.min(state.at - 14 * 86400e3, since)
    const { records, metas } = await load({ since: from, progress })
    return console.log(measureReport(records, { id, at: state.at, before: state.before, metas }))
  }
  if (cmd === 'live') return live()
  if (cmd === 'limit') return limit()
  if (cmd === 'plan') return plan()
  if (cmd === 'nudge') return nudge()
  if (cmd === 'compact-keep') return compactKeep()
  if (cmd === 'hint') return hint()
  if (cmd === 'hud') return console.log(hudCommand(argv, { tty: process.stdout.isTTY }))
  if (cmd === 'hooks') return hooks()
  if (cmd === 'load') return loadCommand()
  if (cmd === 'output-cap') return outputCap()
  if (cmd === 'read-cap') return readCap()
  if (cmd === 'connect') return connect()
  if (cmd === 'migrate') {
    // Each thing the move does is printed as it is done, so that a later step that fails hides nothing.
    if (!migrate({ target: () => target(console.log), say: console.log })) console.log('Nothing was left to do.')
    return
  }
  if (cmd === 'disconnect') return disconnect()
  if (cmd === 'doctor') return doctor()
  console.error(`Unknown command "${cmd}".\n\n${USAGE}`)
  process.exitCode = 2
}

/**
 * The program that the PATH runs for "aretuza", when it is another program than this tool: its
 * path, else undefined. Another program with the name can be on the machine, and its folder can
 * come first on the PATH.
 */
function otherFirst() {
  const first = firstOnPath(NAME)
  return first && !runsThisTool(first) ? first : undefined
}

/** "aretuza connect": sets up this tool in Claude Code, and puts the command on the PATH. */
function connect() {
  const refresh = flag('--refresh', 30)
  if (refresh === true || !Number.isInteger(Number(refresh)) || Number(refresh) < 0) throw new Error('--refresh is a whole number of seconds, or 0 for no timer.')
  const old = nodeNote()
  if (old) console.log(old)
  // An install from before the change of name is brought to the new name first. The same steps
  // make the link in the tool's own folder and the link on the PATH, to this file or, from a
  // plugin, to the stable copy. Anything of another program on the PATH stays, and the steps say so.
  migrate({ target: () => target(console.log), say: console.log, make: true })
  const onPath = isOwnLink(LINK)
  const other = otherFirst()
  if (onPath) console.log(`The command is at ${LINK}.`)
  if (onPath && other) console.log(`But another program named aretuza comes first on your PATH, at ${other}. Type ${ownLink()} to run this tool, or put ${dirname(LINK)} before ${dirname(other)} in your PATH.`)
  // Claude Code's settings call the link in the tool's own folder, never the one on the PATH.
  console.log(installStatusLine(ownLink(), { force: !!flag('--force'), refresh: Number(refresh) }))
  if (config().limits) setHook(ownLink(), true)
  // The hooks of the security checks: the settings when a session starts, the actions and the code
  // when a turn ends, and the question before a push while a high risk is open.
  console.log(setSecurityHooks(ownLink(), true)
    ? 'Added the hooks of the security checks to Claude Code: at the start of a session, at the end of a turn, and before a push. See the findings with: aretuza check'
    : 'The hooks of the security checks were already set. See the findings with: aretuza check')
  // Codex: its logs need no setup, and the cap on tool output is set in its config.toml, when Codex
  // is on this computer. See src/codex.mjs.
  for (const line of connectCodex(ownLink())) console.log(line)
  // Antigravity CLI, when it is on this computer: the status line command that records its tokens,
  // the gate before a push, and the caps on shell output and on file reads. See src/antigravity.mjs.
  const agy = connectAgy(ownLink())
  for (const line of agy) console.log(line)
  if (!agyThere()) console.log('Antigravity CLI is not on this computer. Run aretuza connect again after its first start to count its sessions.')
  const name = onPath && !other ? NAME : ownLink()
  console.log(`Try: ${name} summary, ${name} session, ${name} findings, ${name} live`)
  console.log(`\n${nameLine()}`)
}

/**
 * "aretuza disconnect": takes this tool out of Claude Code's settings, and takes out its links and
 * its stable copy: the links in its own folder, each link on the PATH that is this tool's own, and
 * the copy of an install from a plugin. A link whose target is gone is still a link to take out.
 * Anything of another program on the PATH stays, and one sentence says so.
 */
function disconnect() {
  if (disconnectAgy()) console.log('Removed the status line command, the gate before a push and the caps on shell output and file reads from Antigravity CLI.')
  for (const line of disconnectCodex(ownLink())) console.log(line)
  const changed = uninstall()
  // The links are looked at before the copy goes: a link to the copy is this tool's own only while the copy is there.
  const others = removeLinks()
  const copy = removeApp()
  // This file can be one of the copy's, and then gone: the sentence names no path then.
  for (const [name, file] of others) console.log(otherProgram(name, file, existsSync(self) ? self : undefined))
  if (copy) console.log(`Removed the copy of the tool in ${appDir()}.`)
  // The PATH has no command of this tool left, unless another program has the name.
  if (others.some(([name]) => name === NAME)) return console.log(changed ? 'Removed the status line and the hook from Claude Code.' : 'Nothing of Aretuza.Code was in Claude Code\'s settings.')
  console.log(changed ? 'Removed the status line and the hook from Claude Code, and the command from your PATH.' : 'Nothing of Aretuza.Code was in Claude Code\'s settings. The command is removed from your PATH.')
}

function limit() {
  if (flag('--off')) {
    const c = config()
    delete c.limits
    saveConfig(c)
    setHook(ownLink(), false)
    return console.log('The limits are removed, and the hook is out of Claude Code.')
  }
  const sessionLimit = flag('--session')
  const dayLimit = flag('--day')
  const action = flag('--action', 'ask')
  if (!sessionLimit && !dayLimit) return doctor()
  if (!['ask', 'warn', 'stop'].includes(action)) throw new Error('--action is one of ask, warn, stop')
  const limits = { action }
  if (sessionLimit) limits.session = Number(sessionLimit)
  if (dayLimit) limits.day = Number(dayLimit)
  if (Object.values(limits).some((v) => typeof v === 'number' && !(v > 0))) throw new Error('A limit is a number of dollars above 0.')
  saveConfig({ ...config(), limits })
  setHook(ensureOwnLink(target()), true)
  const what = { ask: 'Claude Code asks you before the next tool call', warn: 'Claude Code shows a warning', stop: 'the agent stops' }[action]
  console.log(`Limits set:${limits.session ? ` ${money(limits.session)} per session` : ''}${limits.day ? ` ${money(limits.day)} per day` : ''}. At a limit, ${what}.`)
  if (!installed().statusLine) console.log('Note: the limit uses the figures the status line saves. Run "aretuza connect" first.')
}

/**
 * "aretuza accounts": the spend and the plan's limits of each account of the last `days` days, as
 * a table or, with --json, as one object. "aretuza accounts label" sets a label.
 */
async function accounts(days, since) {
  if (argv[0] === 'label') return accountsLabel()
  if (argv[0] === 'price') return accountsPrice()
  if (!Number.isInteger(days) || days < 1) throw new Error('--days is a whole number of days, 1 or more.')
  const json = flag('--json') === true
  if (argv.length) throw new Error(`"aretuza accounts" takes --days, --json, label or price, and "${argv[0]}" was given.`)
  const { records, metas } = await load({ since, progress })
  const now = Date.now()
  const data = accountsData(records.filter((r) => r.ts >= since), { days, now, metas })
  console.log(json ? JSON.stringify(data, null, 2) : accountsText(data, now))
}

/**
 * "aretuza accounts label <key> <label>" sets the person's own name for an account, and
 * "aretuza accounts label <key> --clear" takes it away. The key can be the short form that
 * "aretuza accounts" prints.
 */
function accountsLabel() {
  const clear = flag('--clear') === true
  const [, key, label, ...more] = argv
  const how = 'Use "aretuza accounts label <key> "<label>"", or "aretuza accounts label <key> --clear".'
  if (!key || more.length || (clear ? label !== undefined : label === undefined)) throw new Error(how)
  console.log(setLabel(key, clear ? undefined : label))
}

/**
 * "aretuza accounts price <key> <dollars a month>" sets the price of an account's plan, and
 * "aretuza accounts price <key> --clear" takes it away. A price the person set wins over the
 * table of plans that Aretuza.Code knows. The key can be the short form that "aretuza accounts" prints.
 */
function accountsPrice() {
  const clear = flag('--clear') === true
  const [, key, dollars, ...more] = argv
  const how = 'Use "aretuza accounts price <key> <dollars a month>", or "aretuza accounts price <key> --clear".'
  if (!key || more.length || (clear ? dollars !== undefined : dollars === undefined)) throw new Error(how)
  console.log(setPrice(key, clear ? undefined : dollars))
}

/** Shows how the person pays, or sets it by hand. */
function plan() {
  const to = argv[0]
  if (to === undefined) {
    console.log(`Billing: ${billingText(billing({}))}`)
    return console.log('Set it by hand with "aretuza plan subscription" or "aretuza plan usage". Take that back with "aretuza plan auto".')
  }
  if (!['subscription', 'usage', 'auto'].includes(to)) throw new Error('The plan is one of subscription, usage, auto.')
  const c = config()
  if (to === 'auto') delete c.plan
  else c.plan = to
  saveConfig(c)
  console.log(`${to === 'auto' ? 'The plan is no longer set by hand.' : 'The plan is saved.'} Billing: ${billingText(billing({}))}`)
}

/** Shows the settings of the notification before a session's cache ends, or changes them. */
function nudge() {
  const before = flag('--before')
  const min = flag('--min')
  const to = argv[0]
  const n = nudgeConfig()
  if (to === undefined && before === undefined && min === undefined) {
    console.log(`Notification before a session's cache ends: ${nudgeSettingsText(n)}.`)
    console.log('It is a notification of the operating system, on macOS and on Linux (with notify-send). A cache that lasts 5 minutes gets it 1 minute before its end.')
    return console.log('Turn it on with "aretuza nudge on [--before <minutes>] [--min <tokens>]", and off with "aretuza nudge off".')
  }
  if (to !== 'on' && to !== 'off') throw new Error('Use "aretuza nudge on [--before 5] [--min 100000]" or "aretuza nudge off".')
  // A number is taken only when it is written in digits alone. Both are checked before anything is saved.
  if (before !== undefined) {
    if (before === true || !/^\d+$/.test(before) || Number(before) < 1 || Number(before) > 30) throw new Error('--before is a whole number of minutes from 1 to 30.')
    n.before = Number(before)
  }
  if (min !== undefined) {
    if (min === true || !/^\d+$/.test(min) || Number(min) < 1 || !Number.isSafeInteger(Number(min))) throw new Error('--min is a whole number of tokens, 1 or more.')
    n.min = Number(min)
  }
  n.on = to === 'on'
  saveConfig({ ...config(), nudge: n })
  console.log(`Notification before a session's cache ends: ${nudgeSettingsText(n)}.`)
  // The status line shows the notification. In an idle session Claude Code runs it only on a timer.
  if (n.on && !(installed().refresh > 0)) console.log('Note: the notification comes from the status line, and that has to run on a timer. Run "aretuza connect".')
}

/** The words for the cap on shell output in Antigravity CLI as it is set. */
const outputCapText = (c) => (c.on ? `on, at ${c.chars.toLocaleString('en-US')} characters` : 'off')

/**
 * "aretuza output-cap": shows the cap on shell output in Antigravity CLI, or turns it on (with a
 * size) or off. It is kept in Aretuza.Code's settings, and the hook reads it at every command, so a
 * change counts from agy's next command. See src/antigravity.mjs.
 */
function outputCap() {
  const chars = flag('--chars')
  const to = argv[0]
  const c = outputCapConfig()
  if (to === undefined && chars === undefined) {
    console.log(`The cap on shell output in Antigravity CLI: ${outputCapText(c)}.`)
    console.log('agy\'s model gets that many characters of a command\'s output as it comes. A longer output goes to a file in ~/.aretuza/antigravity/output/, and the model gets one line with its place and the last 2,000 characters. The exit code stays the same.')
    return console.log('Change the size with "aretuza output-cap on --chars <4000 to 128000>", and turn it off with "aretuza output-cap off".')
  }
  if ((to !== 'on' && to !== 'off') || argv.length > 1) throw new Error('Use "aretuza output-cap on [--chars 10000]" or "aretuza output-cap off".')
  // A number is taken only when it is written in digits alone, and it is checked before anything is saved.
  if (chars !== undefined) {
    if (chars === true || !/^\d+$/.test(chars) || Number(chars) < 4000 || Number(chars) > 128000) throw new Error('--chars is a whole number of characters from 4000 to 128000.')
    c.chars = Number(chars)
  }
  c.on = to === 'on'
  saveConfig({ ...config(), agyOutputCap: c })
  console.log(`The cap on shell output in Antigravity CLI: ${outputCapText(c)}. It counts from agy's next command.`)
  // The hook is what rewrites agy's commands. Without it the setting does nothing.
  if (c.on && !agyThere()) console.log('Note: Antigravity CLI is not on this computer. Run aretuza connect after its first start.')
}

/** The words for the cap on file reads in Antigravity CLI as it is set. */
const readCapText = (c) => (c.on ? `on, at ${c.lines.toLocaleString('en-US')} lines per read` : 'off')

/**
 * "aretuza read-cap": shows the cap on file reads in Antigravity CLI, or turns it on (with a number of
 * lines) or off. It is kept in Aretuza.Code's settings, and the hook reads it at every read, so a
 * change counts from agy's next read. See src/antigravity.mjs.
 */
function readCap() {
  const lines = flag('--lines')
  const to = argv[0]
  const c = readCapConfig()
  if (to === undefined && lines === undefined) {
    console.log(`The cap on file reads in Antigravity CLI: ${readCapText(c)}.`)
    console.log('A read of more lines, or of a whole file, brings agy\'s model that many lines from where the read starts. agy shows the model a notice that the range was changed, so it can ask for the next lines.')
    return console.log(`Change the size with "aretuza read-cap on --lines <${MIN_LINES} to ${MAX_LINES}>", and turn it off with "aretuza read-cap off".`)
  }
  if ((to !== 'on' && to !== 'off') || argv.length > 1) throw new Error('Use "aretuza read-cap on [--lines 200]" or "aretuza read-cap off".')
  // A number is taken only when it is written in digits alone, and it is checked before anything is saved.
  if (lines !== undefined) {
    if (lines === true || !/^\d+$/.test(lines) || Number(lines) < MIN_LINES || Number(lines) > MAX_LINES) throw new Error(`--lines is a whole number of lines from ${MIN_LINES} to ${MAX_LINES}.`)
    c.lines = Number(lines)
  }
  c.on = to === 'on'
  saveConfig({ ...config(), agyReadCap: c })
  console.log(`The cap on file reads in Antigravity CLI: ${readCapText(c)}. It counts from agy's next read.`)
  if (c.on && !agyThere()) console.log('Note: Antigravity CLI is not on this computer. Run aretuza connect after its first start.')
}

/** Shows the text that says what a summary has to keep at every compaction, sets it, or puts the default back. */
function compactKeep() {
  const toDefault = flag('--default')
  const how = 'Use "aretuza compact-keep", "aretuza compact-keep --default", or "aretuza compact-keep" with your text as one argument, in quotes.'
  if (argv.length > 1 || (toDefault !== undefined && (toDefault !== true || argv.length))) throw new Error(how)
  // Claude Code gets the text from a hook. Until that is applied, the text does nothing.
  const hook = applied()['compact-keep'] ? [] : ['Claude Code is not given the text yet. Add the hook for that with: aretuza apply compact-keep']
  if (toDefault || argv.length) {
    saveCompactKeep(toDefault ? undefined : argv[0])
    return console.log([toDefault ? 'The default text is back.' : 'The text is saved.', ...hook].join('\n'))
  }
  const text = compactKeepText()
  console.log([
    `What a summary has to keep, at every compaction (${text === DEFAULT_KEEP ? 'the default text' : 'your own text'}):`,
    text,
    'Set your own with: aretuza compact-keep "<text>". Put the default back with: aretuza compact-keep --default',
    ...hook,
  ].join('\n'))
}

/**
 * Shows the settings of the two hints at the end of the status line, or turns both on or off:
 * the hint about the effort level, and the hint to compact.
 */
function hint() {
  const to = argv[0]
  const h = hintConfig()
  const c = compactHintConfig()
  if (to === undefined) {
    console.log(`Effort hint on the status line: ${hintSettingsText(h)}.`)
    console.log('Simple work is reading and searching, running commands, and thinking and answering. The hint names the /effort command for one level down or up. A change of the effort level keeps the cache. You type the command: nothing changes on its own.')
    console.log(`Compaction hint on the status line: ${compactHintSettingsText(c)}.`)
    console.log('A break in the work is 60 seconds without a model call. The hint names /compact, comes at most once in 30 minutes per session, and stays while the session is idle. You type the command: nothing changes on its own.')
    return console.log('Turn both off with "aretuza hint off", and on with "aretuza hint on".')
  }
  if (to !== 'on' && to !== 'off') throw new Error('Use "aretuza hint on" or "aretuza hint off".')
  h.on = to === 'on'
  c.on = h.on
  saveConfig({ ...config(), hint: h, compactHint: c })
  console.log(`Effort hint on the status line: ${hintSettingsText(h)}.`)
  console.log(`Compaction hint on the status line: ${compactHintSettingsText(c)}.`)
  // A hint is a part of the status line. Without that there is nowhere to show it. The hint to
  // compact also needs the timer: a break in the work is seen only by a run after the last answer.
  if (h.on && !installed().statusLine) console.log('Note: the hint is shown on the status line. Run "aretuza connect" first.')
  else if (h.on && !(installed().refresh > 0)) console.log('Note: the hint to compact comes at a break in the work, and only a status line that runs on a timer sees one. Run "aretuza connect".')
}

/**
 * Shows, for each hook that the plugin carries, whether it runs and from where: Claude Code's
 * settings, the plugin, or nowhere (off). Or turns one plugin hook off or on.
 */
function hooks() {
  const [to, name] = argv
  const names = Object.keys(PLUGIN_HOOKS)
  const where = { settings: 'runs from Claude Code\'s settings', plugin: 'runs from the plugin', off: 'off' }
  if (to === undefined) {
    console.log('The hooks that the plugin carries:\n')
    console.log(table(names.map((n) => [`  ${n}`, PLUGIN_HOOKS[n].when, where[hookPlace(n)]])))
    console.log('\nA hook in Claude Code\'s settings is in charge: the plugin\'s hook for the same event then does nothing. A hook runs from the plugin only where the plugin is installed.')
    return console.log('Turn a plugin hook off with "aretuza hooks off <name>", and on with "aretuza hooks on <name>".')
  }
  if ((to !== 'on' && to !== 'off') || !Object.hasOwn(PLUGIN_HOOKS, name) || argv.length > 2) throw new Error(`Use "aretuza hooks", "aretuza hooks off <name>" or "aretuza hooks on <name>". The names are: ${names.join(', ')}.`)
  setPluginHook(name, to === 'on')
  console.log(`The plugin's hook ${name} is ${to}.`)
  // The same hook in the settings runs whatever the plugin's hook does.
  if (inSettings(name)) console.log(`Claude Code's settings hold this hook too, and it runs from there. Take it out of the settings with: ${PLUGIN_HOOKS[name].undo ?? `aretuza undo ${PLUGIN_HOOKS[name].change}`}`)
}

/** "aretuza load": how busy the computer is, and the limits of the check before a subagent starts. Or a change of them. */
async function loadCommand() {
  const gate = await import('../src/load-gate.mjs')
  const [word] = argv
  const change = {}
  if (word === 'on' || word === 'off') change.on = word === 'on'
  else if (word !== undefined && !word.startsWith('--')) throw new Error('Use "aretuza load", "aretuza load on|off" or "aretuza load --cpu 90 --memory 90 --wait 120 --spacing 5".')
  const ranges = { cpu: [1, 100], memory: [1, 100], wait: [0, gate.MAX_WAIT], spacing: [0, 600] }
  for (const [key, [lo, hi]] of Object.entries(ranges)) {
    const v = flag(`--${key}`)
    if (v === undefined) continue
    const n = Number(v)
    if (v === true || !Number.isFinite(n) || n < lo || n > hi) throw new Error(`--${key} takes a number from ${lo} to ${hi}.`)
    change[key] = n
  }
  if (Object.keys(change).length) gate.saveGateSettings(change)
  const s = gate.gateSettings()
  const now = await gate.measure()
  console.log(`Now: CPU ${now.cpu}% busy, memory ${now.memory}% used.`)
  if (!s.on) return console.log('The check before a subagent starts is off. Turn it on with: aretuza load on')
  console.log(`A subagent starts while CPU is below ${s.cpu}% and memory below ${s.memory}%. Otherwise it waits in a queue for up to ${s.wait}s, and is refused if the computer is still busy then.`)
  console.log(`Two subagents start at least ${s.spacing}s apart, so that each one measures the computer after the one before it.`)
  if (hookPlace('load-gate') === 'off') console.log('The plugin\'s hook for this is off. Turn it on with: aretuza hooks on load-gate')
  const over = gate.overWords(now, s)
  if (over) console.log(`A subagent would wait now: ${over}.`)
}

/** "aretuza doctor": what is set up, how the person pays, the limits, and the changes that are applied. */
function doctor() {
  // The name of the account signed in now, from Claude Code's file .claude.json.
  updateAccounts({ signedIn: true })
  const i = installed()
  const l = config().limits
  const logs = logFiles()
  const found = (source) => logs.filter((f) => f.source === source).length
  // The command on the PATH is this tool's own link, under the new name or an old one. Another
  // program can have the name, at that path or earlier on the PATH: then the row says so.
  const onPath = [LINK, ...OLD_LINKS].find(isOwnLink)
  const other = otherFirst()
  const pathRow = !onPath ? (isThere(LINK) ? `no: another program named aretuza is at ${LINK}` : 'no (run: aretuza connect)')
    : other ? `${onPath}, but another program named aretuza comes first on your PATH, at ${other}. Type ${ownLink()} instead`
    : onPath
  console.log(table([
    ['Command on PATH', pathRow],
    ['Command for Claude Code', existsSync(ownLink()) ? ownLink() : 'not made yet (run: aretuza connect)'],
    ['Claude Code status line', i.statusLine ? `set, with ${refreshText(i.refresh)}` : i.otherStatusLine ? `another tool's: ${i.otherStatusLine}` : 'not set'],
    ['Claude Code limit hook', i.hook ? 'set' : 'not set (it is only added while a limit is set)'],
    ['Limits', l ? `${l.session ? `${money(l.session)} per session ` : ''}${l.day ? `${money(l.day)} per day ` : ''}then ${l.action}` : 'none'],
    ['Billing', billingText(billing({}))],
    ...limitRows(Date.now()),
    ['Cache end notification', nudgeSettingsText(nudgeConfig())],
    ['Effort hint', hintSettingsText(hintConfig())],
    ['Compaction hint', compactHintSettingsText(compactHintConfig())],
    ...actionsStatus().map(([id, state]) => [`Change: ${id}`, state]),
    ...defaultsRows().map(([id, state]) => [`Default: ${id}`, state]),
    ['Team board', boardRow()],
    ['Session logs found', `${found('claude')} of Claude Code, ${found('codex')} of Codex, ${found('cowork')} of Cowork, ${found('antigravity')} of Antigravity CLI`],
  ]))
  if (found('cowork')) console.log(COWORK_NOTE)
}

/** The row about the team board in "aretuza doctor": linked or not, and the last sync. "aretuza board status" says more. */
function boardRow() {
  const b = readBoard()
  if (!b) return 'not linked (link with: aretuza board login <address>)'
  // A free account has no team board: no usage data is sent, so there is no sync to show.
  if (isFree(b)) return `${freeText(b.url)}. See: aretuza board status`
  const last = Number.isFinite(b.lastSyncAt) ? `last sync ${when(b.lastSyncAt)}` : 'no sync yet'
  return `linked to ${b.url}${b.team ? ` (${b.team})` : ''}, ${last}${b.stopped ? ', background sync off: the board refused the token' : ''}. See: aretuza board status`
}

/**
 * One row for each account that has a reading of the plan's limits: the parts as the status line
 * words them, or when the last reading was, when its windows have ended.
 */
function limitRows(now) {
  const state = readAccounts()
  return [...storedLimits()].map(([key, readings]) => {
    const open = Object.fromEntries(Object.entries(readings).filter(([, r]) => r.resetsAt > now))
    const last = Math.max(...Object.values(readings).map((r) => r.at))
    const text = Object.keys(open).length ? limitParts(open, now).map(([part]) => part).join('; ') : `no window that is open now (the last reading is from ${when(last)})`
    return [`Plan limits of ${labelOf(key, state)}`, text]
  })
}

/** Prints each model call of the Claude Code sessions that are running, as it happens. */
async function live() {
  console.log('Waiting for model calls of running Claude Code sessions. Stop with Ctrl-C.\n')
  console.log(table([CALL_HEAD]))
  const open = new Map() // file -> { parser, offset, rest, printed }
  for (;;) {
    for (const { file, source } of logFiles()) {
      if (source !== 'claude') continue
      let st
      try {
        st = statSync(file)
      } catch {
        continue
      }
      let o = open.get(file)
      if (!o) {
        if (Date.now() - st.mtimeMs > 120e3) continue
        // A session that is already running: read what is there, and print only what comes after.
        o = { parser: new ClaudeParser(file), offset: 0, rest: '', printed: -1 }
        open.set(file, o)
      }
      // Nothing new and nothing left to print: the next file. A call held back as the newest is printed once the
      // file stays still for 1.5 seconds, also when no later line comes.
      if (st.size <= o.offset && !(o.calls && o.printed < o.calls.length)) continue
      if (st.size > o.offset) {
        const { openSync, readSync, closeSync } = await import('node:fs')
        const fd = openSync(file, 'r')
        const buf = Buffer.alloc(st.size - o.offset)
        readSync(fd, buf, 0, buf.length, o.offset)
        closeSync(fd)
        o.offset = st.size
        const lines = (o.rest + buf.toString('utf8')).split('\n')
        o.rest = lines.pop()
        for (const line of lines) o.parser.feed(line)
        o.calls = analyze(o.parser.records).calls
      }
      const calls = o.calls
      if (o.printed < 0) o.printed = calls.length
      // The newest call can still be growing: it is printed once a later line has closed it.
      const settled = Date.now() - st.mtimeMs > 1500 ? calls.length : calls.length - 1
      for (let k = o.printed; k < settled; k++) console.log(callLine(calls[k]).join('  '))
      o.printed = Math.max(o.printed, settled)
    }
    await new Promise((r) => setTimeout(r, 1000))
  }
}

main().catch((e) => {
  console.error(`aretuza: ${e.message}`)
  process.exitCode = 1
})

/** `aretuza hub connect <address>`, `aretuza hub disconnect` and `aretuza hub`: the board's link to a person's Widal.Factory hub. */
async function hubCommand(args) {
  const hub = await import('../src/hub.mjs')
  const sub = args[0]
  if (sub === 'disconnect') {
    const h = hub.readHub()
    hub.forgetHub()
    return console.log(h ? `Forgot the token for ${h.url}. The board no longer shows your Factory sessions. To make the token useless, revoke it on the hub's Set up page.` : 'This computer is not connected to a hub.')
  }
  if (sub === 'connect') {
    const url = hub.hubAddress(args[1])
    const token = (envSetting('HUB_TOKEN') || (process.stdin.isTTY ? await hiddenPrompt('Paste the token from the hub\'s Set up page (it is not shown): ') : await readStdin())).trim()
    if (!hub.HUB_TOKEN.test(token)) throw new Error('That is not a token of the hub: it starts with whub_. Make one on the hub\'s Set up page.')
    const list = await hub.fetchHubSessions({ url, token })
    hub.saveHub(url, token)
    return console.log(`Connected to ${url}: ${list.length} ${list.length === 1 ? 'session' : 'sessions'} of yours there now. The board (aretuza ui) shows them. The token is kept in ${hub.tokenPlace()}.`)
  }
  if (sub && sub !== 'status') throw new Error('aretuza hub takes connect <address>, disconnect, or nothing.')
  const h = hub.readHub()
  if (!h) return console.log('This computer is not connected to a Widal.Factory hub. Make a token on the hub\'s Set up page, then run aretuza hub connect <the hub\'s address>, or paste it under Hub on the board\'s Settings page (aretuza ui, then Settings, All settings).')
  try {
    const list = await hub.fetchHubSessions(h)
    console.log(`Connected to ${h.url} since ${new Date(h.savedAt).toLocaleDateString()}: ${list.length} ${list.length === 1 ? 'session' : 'sessions'} of yours there now.`)
  } catch (e) { console.log(`Connected to ${h.url}, but: ${e.message}`) }
}
/**
 * `aretuza keys`, `aretuza keys add <provider> [--name <name>]`, `aretuza keys default <provider> <name>` and
 * `aretuza keys remove <provider> [<name>]`: the agents' keys, several per provider, never printed.
 */
async function keysCommand(args) {
  const keys = await import('../src/keys.mjs')
  const sub = args[0]
  const when = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
  const provider = (verb) => {
    const p = keys.PROVIDERS[args[1]]
    if (!p) throw new Error(`aretuza keys ${verb} takes ${keys.PROVIDER_IDS.join(', ')}.`)
    return p
  }
  if (sub === 'add') {
    // The flag is read first: reading it takes it out of the list, so the provider is the word after "add".
    const name = flag('--name')
    if (name === true) throw new Error('--name needs a value, such as --name work.')
    const p = provider('add')
    const had = keys.keyNames(p.id)
    const key = (process.stdin.isTTY ? await hiddenPrompt(`Paste ${p.what} (it is not shown): `) : await readStdin()).trim()
    const e = keys.saveKey(p.id, key, { name: name || keys.DEFAULT_NAME })
    const again = had.includes(e.name)
    return console.log(`${again ? 'Replaced' : 'Saved'} the ${p.name} key "${e.name}" (${keys.kindWords(e.kind)}), ending in ${e.last4}, in ${keys.keysPlace()}.${e.default ? ` It is the default: sessions you start with ${p.agentName} (aretuza start, Summon, Split off) get it as ${e.env}, in their environment only.` : ` Start a session on it with --account ${e.name}, or make it the default with: aretuza keys default ${p.id} ${e.name}`}`)
  }
  if (sub === 'default') {
    const p = provider('default')
    if (!args[2]) throw new Error(`Name the key: aretuza keys default ${p.id} <name>. The saved ones: ${keys.keyNames(p.id).join(', ') || 'none'}.`)
    keys.setDefaultKey(p.id, args[2])
    return console.log(`The ${p.name} key "${args[2]}" is the default now: sessions you start with ${p.agentName} without --account run on it.`)
  }
  if (sub === 'remove') {
    const p = provider('remove')
    const left = () => keys.keyEntry(p.id)
    if (!keys.removeKey(p.id, args[2] || null)) return console.log(args[2] ? `There is no ${p.name} key named "${args[2]}".` : `No ${p.name} key was saved.`)
    const d = left()
    return console.log(`Deleted the ${p.name} key${args[2] ? ` "${args[2]}"` : ''}. ${d ? `Sessions you start with ${p.agentName} use the key "${d.name}" now.` : `${p.agentName} signs in its own way again.`}`)
  }
  if (sub !== undefined && sub !== 'list') throw new Error('aretuza keys takes nothing, add <provider> [--name <name>], default <provider> <name> or remove <provider> [<name>].')
  console.log(`Keys for the agents, kept in ${keys.keysPlace()}:`)
  for (const k of keys.listKeys()) {
    if (!k.saved) { console.log(`  ${k.provider.padEnd(7)} none saved: ${k.agentName} signs in its own way`); continue }
    for (const x of k.keys) console.log(`  ${k.provider.padEnd(7)} ${x.name}${x.default ? ' (default)' : ''}: ${keys.kindWords(x.kind)}, ending in ${x.last4}, saved ${when(x.savedAt)}, for ${k.agentName} as ${x.env}`)
  }
  console.log('Save one with: aretuza keys add claude|openai|gemini --name <name>. For a Claude subscription, run claude setup-token and sign in with that subscription\'s account, then paste the token it prints.')
}
/** `aretuza models tiers [newest|pinned] [--fresh] [--json]`: what each tier means now for each agent, and where that came from. */
async function tiersCommand(args) {
  const fresh = flag('--fresh') === true, json = flag('--json') === true
  const mode = args.find((a) => a === 'newest' || a === 'pinned')
  const other = args.find((a) => a !== 'newest' && a !== 'pinned' && !a.startsWith('--'))
  if (other) throw new Error('aretuza models tiers takes newest, pinned or nothing.')
  const { setModelMode, TIERS, TIER_NAMES } = await import('../src/model-tiers.mjs')
  if (mode) setModelMode(mode)
  const { modelsView } = await import('../src/ui.mjs')
  const v = await modelsView({ fresh })
  if (json) return console.log(JSON.stringify(v, null, 2))
  if (mode) console.log(mode === 'pinned' ? 'Pinned: each tier keeps the model it means at its next start.' : 'Always the newest: each tier follows the newest model again.')
  console.log(`Models: ${v.mode === 'pinned' ? 'pinned' : 'always the newest (the default)'}. Change it with: aretuza models tiers ${v.mode === 'pinned' ? 'newest' : 'pinned'}`)
  for (const l of v.lanes) {
    console.log('')
    if (l.error) { console.log(`${l.agentName}: ${l.error}`); continue }
    console.log(`${l.agentName}${l.account && l.account !== 'own' ? ` with your OpenAI key "${l.account}"` : ''}, ${v.mode === 'pinned' ? 'pinned' : l.words}:`)
    for (const tier of TIERS) {
      const t = l.tiers.find((x) => x.tier === tier)
      if (t) console.log(`  ${TIER_NAMES[tier].padEnd(10)} ${String(t.model).padEnd(18)} ${t.name}${t.note ? `. ${t.note}` : ''}`)
    }
  }
  for (const line of v.newer) console.log(`\n${line}`)
  console.log(`\nThe built-in list (${v.date}) is used when an agent's own list cannot be read.`)
}
function readStdin() {
  return new Promise((ok) => { let d = ''; process.stdin.on('data', (c) => (d += c)); process.stdin.on('end', () => ok(d)) })
}
/** Asks for a line without showing what is typed. */
function hiddenPrompt(question) {
  return new Promise((ok) => {
    process.stdout.write(question)
    const stdin = process.stdin
    let text = ''
    stdin.setRawMode(true); stdin.resume(); stdin.setEncoding('utf8')
    const done = () => { stdin.setRawMode(false); stdin.pause(); stdin.removeListener('data', onData); process.stdout.write('\n'); ok(text) }
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') return done()
        if (ch === '\u0003') { process.stdout.write('\n'); process.exit(130) }
        if (ch === '\u007f') text = text.slice(0, -1)
        else text += ch
      }
    }
    stdin.on('data', onData)
  })
}
