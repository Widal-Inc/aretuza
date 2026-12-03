// What "aretuza connect" sets up in Codex, and what "aretuza disconnect" takes out again.
//
// Codex's session logs need no setup: Aretuza.Code reads them as they are (parse-codex.mjs). What
// connect adds is one saving, the cap on tool output: the change "codex-output-cap" (actions.mjs),
// which sets tool_output_token_limit in Codex's config.toml to 1,000 tokens, so that Codex keeps
// at most about 4,800 characters of each output. It is the counterpart of "bash-output-cap" in
// Claude Code. The setting replaces the model's own limit, so it must be below it to save
// (CODEX_CAP_TOKENS in actions.mjs says why 1,000).
//
// Why a setting and not a hook. Codex has a hook before a tool call (PreToolUse) whose answer can
// rewrite a shell command ("updatedInput"), so a hook could run every command through a program of
// Aretuza.Code that cuts its output. That was not built, for three reasons found in Codex's source
// (rust-v0.171.0): Codex checks its approval rules and its sandbox against the command after the
// rewrite, so a rule for "git push" would no longer see "git push", and a command that Codex
// approves on its own would ask the person; a hook that is not managed runs only after the person
// reviewed it in /hooks; and in the sandbox "workspace-write" a command cannot write to ~/.aretuza.
// The setting needs none of that: Codex itself cuts each output before it enters the context.
//
// Connect keeps what the person chose: a value of their own in config.toml stays, a value they
// changed after Aretuza.Code set it stays, a size they named with --tokens stays, and after "aretuza
// undo codex-output-cap" connect leaves the cap off until they apply it again. A size that an
// earlier version of Aretuza.Code set by default (2,500 tokens) becomes the current one.
import { ACTIONS, CODEX_CAP_KEY, CODEX_CAP_TOKENS, applied, apply, codexCapToRenew, codexKeeps, undo } from './actions.mjs'
import { codexConfigFile, codexThere, codexValue } from './codex-toml.mjs'
import { config, saveConfig } from './config.mjs'
import { shortPath } from './paths.mjs'

const ID = 'codex-output-cap'

/**
 * Sets up Codex: the cap on tool output, when Codex is on this computer. Returns the sentences to
 * print. It never fails: what it could not do is one sentence.
 */
export function connectCodex(bin) {
  if (!codexThere()) return ['Codex is not on this computer. Its session logs are read once it is. Run aretuza connect again after its first start, to cap its tool output.']
  const out = ['Codex: its session logs are read as they are.']
  const file = shortPath(codexConfigFile())
  try {
    if (config().codexOutputCap?.on === false) return [...out, `Codex: the cap on tool output stays off, because you took it back. Turn it on again with: aretuza apply ${ID}`]
    const state = applied()[ID]
    const now = codexValue(CODEX_CAP_KEY)
    const keeps = `Codex keeps at most about ${codexKeeps(CODEX_CAP_TOKENS).chars.toLocaleString('en-US')} characters of each tool's output in the context, the start and the end.`
    if (state) {
      if (codexCapToRenew(state.before)) {
        const was = state.before.tokens
        apply(ID, bin)
        return [...out, `Codex: set ${CODEX_CAP_KEY} to ${CODEX_CAP_TOKENS} in ${file}, in place of the ${was} that an earlier version of Aretuza.Code set. ${keeps} Take it back with: aretuza undo ${ID}`]
      }
      if (ACTIONS[ID].inPlace(undefined, state.before)) return [...out, `Codex: the cap on tool output was already set (${CODEX_CAP_KEY} = ${state.before.tokens} in ${file}).`]
      return [...out, `Codex: ${CODEX_CAP_KEY} is ${now.found ? now.text : 'not set'} in ${file} now, not the ${state.before.tokens} that Aretuza.Code set. That was kept.`]
    }
    if (now.found) return [...out, `Codex: ${file} sets ${CODEX_CAP_KEY} to ${now.text} already. Your value was kept. Set Aretuza.Code's cap of ${CODEX_CAP_TOKENS} with: aretuza apply ${ID}`]
    apply(ID, bin)
    return [...out, `Codex: set ${CODEX_CAP_KEY} to ${CODEX_CAP_TOKENS} in ${file}. ${keeps} Take it back with: aretuza undo ${ID}`]
  } catch (e) {
    return [...out, `Codex: the cap on tool output was not set. ${e.message}`]
  }
}

/**
 * Takes out what connect set up in Codex: the cap on tool output, when this tool applied it. A later
 * connect sets it up again, also after an undo. Returns the sentences to print, none when there was
 * nothing to take out.
 */
export function disconnectCodex(bin) {
  let out = []
  try {
    if (applied()[ID]) out = undo(ID, bin).map((line) => line.replace(/ aretuza connect leaves the cap off until you apply it again\.$/, ''))
  } catch (e) {
    out = [`Codex: the cap on tool output was not taken back. ${e.message}`]
  }
  const c = config()
  if (c.codexOutputCap) {
    delete c.codexOutputCap
    saveConfig(c)
  }
  return out
}
