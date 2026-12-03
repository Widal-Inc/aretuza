// The runner behind the cap on shell output in Antigravity CLI (agy). The hook
// "antigravity-output-cap" (src/antigravity.mjs) rewrites a shell command of agy into
//
//   <node> <aretuza> run-capped --chars 10000 -- <the command in base64url>
//
// and this file runs that command as it was written. The command travels as base64url (letters,
// digits, "-" and "_" only), so no quote, "$", newline or other sign of it can be read twice by a
// shell.
//
// What the runner does:
//   - It runs the command with the person's shell ($SHELL), in the same folder and with the same
//     environment. Its input is the runner's own input. Without $SHELL it runs the command with bash
//     from the PATH, and with /bin/sh only when the PATH has no bash. agy does the same where $SHELL is
//     not set: in the benchmark's task containers of 30 Nov 2026 (Debian, where /bin/sh is dash, and
//     Docker sets no $SHELL) agy told its model "Shell: bash", and its record of each command named the
//     shell "bash". So a command that uses what only bash has (source, [[ ]], {1..3}, set -o pipefail,
//     echo -e) works with the cap as it works without it.
//   - It notes in ~/.aretuza/antigravity/caps.log that it ran a command, and that it cut an output
//     (noteCap): the time and the event, nothing of the command. So a person, and the benchmark, can
//     see that agy ran the rewritten command.
//   - It passes its output through as it comes, stdout to stdout and stderr to stderr, until the
//     two together reach the limit (10,000 characters unless the hook names another number).
//   - After the limit it shows nothing more while the command runs. It writes the whole output, from
//     the first character, to a file in ~/.aretuza/antigravity/output/ (mode 600), and keeps the last
//     2,000 characters. When the command ends it prints one line that says where the output was cut
//     and where the file is, and then those last characters: the end of a test or a build holds its
//     errors. Files older than 7 days are deleted when a new one is written.
//   - It ends with the command's own exit code. A signal that the runner gets (Ctrl+C, a kill at a
//     timeout) is passed on to the command, and when the command ends by a signal, the runner ends
//     by the same signal.
//
// It writes with writeSync to the descriptors 1 and 2 and never touches process.stdout, so a pipe
// it shares with agy is never made non-blocking, and nothing is lost when it exits.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { accessSync, appendFileSync, closeSync, constants, mkdirSync, openSync, readdirSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { constants as os } from 'node:os'
import { isAbsolute, join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { home } from './paths.mjs'

/** The size of the cap, in characters of stdout and stderr together: the default, and the smallest and largest a person may pick. */
export const DEFAULT_CHARS = 10000
export const MIN_CHARS = 4000
export const MAX_CHARS = 128000
/** How many characters of the end of a longer output are shown after the line that says it was cut. */
export const TAIL_CHARS = 2000
const KEEP_DAYS = 7
/** The signals passed on to the command. */
const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP', 'SIGQUIT']
/** How long the runner waits for the rest of the output after the command ended (a program the command left running can hold the pipe). */
const GRACE = 1000

/**
 * The folder of the files that hold whole outputs. Their names end in .log: the reader of what
 * Aretuza.Code records of agy (store.mjs) takes only the .jsonl files below ~/.aretuza/antigravity.
 */
export const outputDir = () => join(home(), 'antigravity', 'output')

/** A size of the cap as it may be: a whole number from 4,000 to 128,000, else the default. */
export const capChars = (n) => (Number.isInteger(n) && n >= MIN_CHARS && n <= MAX_CHARS ? n : DEFAULT_CHARS)

/** A command as one word of base64url. */
export const encodeCommand = (command) => Buffer.from(command, 'utf8').toString('base64url')

/** The command in a word that encodeCommand made, or undefined for any other word. */
export function decodeCommand(word) {
  if (typeof word !== 'string' || !/^[A-Za-z0-9_-]+$/.test(word)) return undefined
  const command = Buffer.from(word, 'base64url').toString('utf8')
  return encodeCommand(command) === word ? command : undefined
}

/** The words after "run-capped" as `{ chars, command }`: "--chars <n> -- <word>". Undefined when they are not that. */
export function parseRunArgs(args) {
  if (!Array.isArray(args)) return undefined
  const end = args.indexOf('--')
  if (end < 0 || end !== args.length - 2) return undefined
  const command = decodeCommand(args[end + 1])
  if (command === undefined) return undefined
  const i = args.indexOf('--chars')
  const chars = i >= 0 && i < end && /^\d+$/.test(args[i + 1] ?? '') ? capChars(Number(args[i + 1])) : DEFAULT_CHARS
  return { chars, command }
}

/** Whether a path names a file that can run as a program. */
function runs(path) {
  try {
    accessSync(path, constants.X_OK)
    return statSync(path).isFile()
  } catch {
    return false
  }
}

/**
 * The shell that runs a command: the person's shell ($SHELL) when it is a program that can run, else
 * bash from the PATH (as agy runs its commands where $SHELL is not set), else /bin/sh. A folder of the
 * PATH that is not absolute is passed over.
 */
export function shellFor(env = process.env) {
  const s = env.SHELL
  if (typeof s === 'string' && isAbsolute(s) && runs(s)) return s
  for (const folder of String(env.PATH ?? '').split(':')) {
    if (folder && isAbsolute(folder) && runs(join(folder, 'bash'))) return join(folder, 'bash')
  }
  return '/bin/sh'
}

/** The file of notes on what the caps in agy did (see noteCap). It ends in .log, so the reader of the records of agy (store.mjs) passes over it. */
export const capsLog = () => join(home(), 'antigravity', 'caps.log')
/** The events that noteCap writes: a command rewritten by the hook, a command run by the runner, an output cut by it, a read shortened by the hook. */
export const CAP_EVENTS = ['output-cap', 'run', 'cut', 'read-cap']
const CAPS_LOG_MAX = 1024 * 1024

/**
 * Notes one act of a cap in ~/.aretuza/antigravity/caps.log: one line with the time, the conversation id
 * (or "-") and the event (CAP_EVENTS). Nothing of the command or the file is written. At 1 MB the file
 * becomes caps.log.1 and a new one starts. It never fails: a note it cannot write is left out.
 */
export function noteCap(event, { conv, now = Date.now() } = {}) {
  try {
    if (!CAP_EVENTS.includes(event)) return
    const id = typeof conv === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(conv) ? conv : '-'
    const file = capsLog()
    mkdirSync(join(home(), 'antigravity'), { recursive: true })
    try {
      if (statSync(file).size > CAPS_LOG_MAX) renameSync(file, `${file}.1`)
    } catch {
      // No file yet.
    }
    appendFileSync(file, `${new Date(now).toISOString()} ${id} ${event}\n`)
  } catch {
    // The cap acted all the same.
  }
}

const pause = new Int32Array(new SharedArrayBuffer(4))
/**
 * Writes all of a text to a descriptor. A descriptor that is full for a moment (EAGAIN) is tried
 * again. Returns false when the other end is gone (EPIPE and the like): nothing more goes there.
 */
function writeAll(fd, text) {
  const buf = Buffer.from(text, 'utf8')
  let at = 0
  while (at < buf.length) {
    try {
      at += writeSync(fd, buf, at)
    } catch (e) {
      if (e.code !== 'EAGAIN') return false
      Atomics.wait(pause, 0, 0, 2)
    }
  }
  return true
}

const isHigh = (code) => code >= 0xd800 && code <= 0xdbff
const isLow = (code) => code >= 0xdc00 && code <= 0xdfff
/** A number for a person to read, such as 10,000. */
const count = (n) => n.toLocaleString('en-US')

/** Deletes the files of whole outputs that are older than 7 days. Nothing else in the folder is touched. */
export function prune(dir = outputDir(), now = Date.now()) {
  let names = []
  try {
    names = readdirSync(dir)
  } catch {
    return
  }
  for (const name of names) {
    if (!/^\d{8}-\d{6}-\d+-[0-9a-f]{8}\.log$/.test(name)) continue
    try {
      const file = join(dir, name)
      if (now - statSync(file).mtimeMs > KEEP_DAYS * 86400e3) rmSync(file, { force: true })
    } catch {
      // A file that went meanwhile.
    }
  }
}

/** A new file for one whole output, made only for this run (mode 600): `{ fd, file }`. */
function newFile(dir, now) {
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const d = new Date(now)
  const two = (n) => String(n).padStart(2, '0')
  const stamp = `${d.getFullYear()}${two(d.getMonth() + 1)}${two(d.getDate())}-${two(d.getHours())}${two(d.getMinutes())}${two(d.getSeconds())}`
  for (let i = 0; ; i++) {
    const file = join(dir, `${stamp}-${process.pid}-${randomBytes(4).toString('hex')}.log`)
    try {
      return { fd: openSync(file, 'wx', 0o600), file }
    } catch (e) {
      if (e.code !== 'EEXIST' || i >= 5) throw e
    }
  }
}

/**
 * Runs one command with the cap. Resolves when it ended, with `{ code, signal, shown, total, file }`:
 * its exit code or the signal that ended it, how many characters were shown and how many it
 * printed, and the file of its whole output when it was cut.
 */
export function runCapped({ command, chars = DEFAULT_CHARS, env = process.env, dir = outputDir(), now = Date.now(), out = 1, err = 2, grace = GRACE }) {
  return new Promise((resolve) => {
    const limit = capChars(chars)
    const open = { [out]: true, [err]: true }
    let shown = 0
    let total = 0
    let last = '\n'
    let head = [] // everything until the cut, for the file
    let tail = ''
    let cut = false
    let save // { fd, file } once cut
    let saveError
    let done = false

    const show = (fd, text) => {
      if (open[fd] && !writeAll(fd, text)) open[fd] = false
      shown += text.length
      if (text) last = text.at(-1)
    }
    const keep = (text) => {
      if (!save) return
      try {
        writeAll(save.fd, text) || (saveError = 'it could not be written')
      } catch (e) {
        saveError = e.code ?? e.message
      }
    }
    const take = (fd, text) => {
      if (!text || done) return
      total += text.length
      tail = (tail.length + text.length > TAIL_CHARS ? (tail + text).slice(-TAIL_CHARS) : tail + text)
      if (cut) return keep(text)
      head.push(text)
      const room = limit - shown
      if (text.length <= room) return show(fd, text)
      // Up to the limit, never half of a character made of two.
      let part = text.slice(0, room)
      if (part && isHigh(part.charCodeAt(part.length - 1))) part = part.slice(0, -1)
      show(fd, part)
      cut = true
      try {
        prune(dir, now)
        save = newFile(dir, now)
      } catch (e) {
        saveError = e.code ?? e.message
      }
      keep(head.join(''))
      head = undefined
    }

    let child
    try {
      child = spawn(shellFor(env), ['-c', command], { env, stdio: ['inherit', 'pipe', 'pipe'] })
    } catch (e) {
      writeAll(err, `aretuza run-capped: the shell did not start (${e.code ?? e.message}).\n`)
      return resolve({ code: 127, signal: null, shown: 0, total: 0 })
    }
    const decoders = new Map([[out, new StringDecoder('utf8')], [err, new StringDecoder('utf8')]])
    child.stdout.on('data', (b) => take(out, decoders.get(out).write(b)))
    child.stderr.on('data', (b) => take(err, decoders.get(err).write(b)))

    const forward = (signal) => {
      try {
        child.kill(signal)
      } catch {
        // The command ended meanwhile.
      }
    }
    for (const s of SIGNALS) process.on(s, forward)

    const finish = (code, signal) => {
      if (done) return
      for (const [fd, d] of decoders) take(fd, d.end())
      done = true
      for (const s of SIGNALS) process.off(s, forward)
      child.stdout.destroy()
      child.stderr.destroy()
      let file
      if (cut) {
        const rest = Math.min(TAIL_CHARS, total - shown)
        let end = rest > 0 ? tail.slice(-rest) : ''
        if (end && isLow(end.charCodeAt(0))) end = end.slice(1)
        file = save?.file
        const where = file && !saveError ? `The whole output is in ${file} (read parts of it with grep, head or tail).` : `The whole output could not be saved (${saveError ?? 'unknown'}).`
        const line = `${last === '\n' ? '' : '\n'}Aretuza.Code cut this output at ${count(shown)} of ${count(total)} characters. ${where} The last ${count(end.length)} characters follow.\n`
        if (open[out]) writeAll(out, line + end)
        if (save) {
          try {
            closeSync(save.fd)
          } catch {
            // Closed already.
          }
        }
      }
      resolve({ code, signal, shown, total, file })
    }
    // Node also reports a signal it could not pass on (EPERM) as an error: the command runs on then,
    // and only a shell that never started ends the runner here.
    child.on('error', (e) => {
      if (child.pid !== undefined) return
      writeAll(err, `aretuza run-capped: the shell did not start (${e.code ?? e.message}).\n`)
      finish(127, null)
    })
    child.on('close', (code, signal) => finish(code, signal))
    // A program that the command left running can keep the pipes open: the runner ends a moment
    // after the command itself, with what came by then.
    child.on('exit', (code, signal) => setTimeout(() => finish(code, signal), grace).unref())
  })
}

/**
 * "aretuza run-capped --chars <n> -- <word>": runs the command and ends as it ended, with its exit
 * code or by its signal. Words that are not that shape end with exit code 2 and one sentence.
 */
export async function runCappedCommand(args) {
  const parsed = parseRunArgs(args)
  if (!parsed) {
    writeAll(2, 'aretuza run-capped: use "aretuza run-capped --chars <n> -- <the command in base64url>". Aretuza.Code\'s hook for Antigravity CLI writes this for you.\n')
    process.exit(2)
  }
  noteCap('run')
  const { code, signal, shown, total } = await runCapped(parsed)
  if (total > shown) noteCap('cut')
  if (signal) {
    process.kill(process.pid, signal)
    // A signal that does not end this program (SIGPIPE, which Node ignores) gives the shell's number for it.
    setTimeout(() => process.exit(128 + (os.signals[signal] ?? 0)), 500)
    return
  }
  process.exit(code ?? 1)
}
