// What the files of a Codex trial show about Widal.Code's cap on tool output and the effort level, so that
// the stage runner can check each block of a Codex stage without anyone reading the files by hand
// (bench/PREREGISTRATION.md, correction of 30 Nov 2026 to change 16).
//
// A Codex trial's folder holds, under "agent":
// - codex-config-at-start.toml: a copy of Codex's settings file as the session started
//   (bench/harbor/codex_setup_agent.py);
// - sessions/<year>/<month>/<day>/rollout-*.jsonl: Codex's own record of each thread of the session, the
//   main thread and each subagent, one JSON line per event, which Harbor copies out of the container.
//
// In a rollout, a line "session_meta" says whether the thread is a subagent, a line "turn_context" names
// the effort level of a turn, and a line "response_item" of the type "function_call_output" or
// "custom_tool_call_output" holds a tool's output.
//
// What such a line holds in Codex 0.171.0 (its source, read on 30 Nov 2026; correction of 30 Nov 2026 to
// change 16, "a cap of 1,000 tokens"):
// - the output as the tool gave it, before Codex cut it for the model's context. Codex cuts only the copy
//   that it keeps for the context ("Tool output truncation applies only to live history, preserving full
//   rollout payloads": record_annotated_items in codex-rs/core/src/context_manager/history.rs, called from
//   record_prepared_conversation_items in codex-rs/core/src/session/mod.rs). So the size of an output in a
//   rollout does not show what the model got, and a cut marker in it ("…N tokens truncated…", "…N chars
//   truncated…", or "truncated output (original token count: N)") is the tool's own cut: in code mode, the
//   budget of an exec call, which the model may set in its first line (`// @exec: {"max_output_tokens":
//   N}`, 10,000 tokens by default, codex-rs/code-mode-protocol/src/description.rs);
// - next to the output, the limit that Codex cut the context's copy to, in tokens:
//   `"metadata": {"fallback_token_limit_override": N}` (codex-rs/history/src/lib.rs). N is the model's limit
//   on tool output, which is tool_output_token_limit when that is set, times 1.2, rounded up
//   (with_serialization_allowance in codex-rs/utils/output-truncation/src/lib.rs): 1,200 under Widal.Code's
//   cap of 1,000 tokens, 12,000 under the 10,000 tokens of the list of models built into Codex 0.171.0. An
//   output longer than N tokens, at 4 bytes a token, reached the model cut to N.
//
// Codex 0.154.0 wrote no "metadata" on these lines (a real rollout of 22 Nov 2026 with no cap set).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { topValue } from '../src/codex-toml.mjs'

/** How Codex marks a tool output that it cut. In a rollout of Codex 0.171.0 it is the tool's own cut. */
export const CUT = /\d+ (tokens|chars) truncated|truncated output \(original token count/

/** Codex counts about 4 bytes as one token (approx_token_count in codex-rs/utils/string/src/truncate.rs). */
export const BYTES_PER_TOKEN = 4

/** Codex's count of the tokens of a text: its bytes divided by 4, rounded up (approx_token_count). */
export const tokensOf = (bytes) => Math.ceil(bytes / BYTES_PER_TOKEN)

/**
 * The limit, in tokens, that Codex records next to each tool output when tool_output_token_limit is `cap`:
 * the cap times 1.2, rounded up, as Codex 0.171.0 computes it in floating point (with_serialization_allowance,
 * and `Mul<f64>` for TruncationPolicy in codex-rs/protocol/src/protocol.rs). The same as codexKeeps in
 * src/actions.mjs, which says what the cap keeps.
 */
export const limitOf = (cap) => Math.ceil(cap * 1.2)

/** Every rollout file under a folder, at any depth. */
function rollouts(dir) {
  if (!existsSync(dir)) return []
  const out = []
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) out.push(...rollouts(path))
    else if (name.endsWith('.jsonl')) out.push(path)
  }
  return out
}

/** The text of a tool's output in a rollout: a string, or a list of parts with text. */
export function outputText(output) {
  if (typeof output === 'string') return output
  if (Array.isArray(output)) return output.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('\n')
  if (typeof output?.content === 'string') return output.content
  return ''
}

/**
 * What one Codex trial's files show.
 * @param {string} folder The trial's folder (the one with result.json).
 * @param {{capTokens?: number}} [options] The cap on tool output in tokens, for the count of outputs
 *   longer than the limit that the cap gives (limitOf).
 * @returns {{ranSession: boolean, spent: boolean, priced: boolean, config: null | {cap: number | null, text: string | null},
 *   efforts: string[], turns: number, noEffort: number, outputs: number, cut: number, long: number, longest: number,
 *   largestCut: number, limits: Record<string, number>, noLimit: number}}
 *   `ranSession`: the trial holds a rollout, so a session started. `spent`: a rollout counted tokens of an
 *   answer of the model (a line "token_count"). `priced`: Harbor's result.json gives the trial a cost or
 *   its tokens, from which the harness prices it. `config`: what the note of Codex's settings says about
 *   `tool_output_token_limit` (null when the note is missing; `cap` null when the key is not set).
 *   `efforts`: the effort levels of the main thread's turns. `turns`: the main thread's turns (lines
 *   "turn_context"), and `noEffort` those of them that name no effort level. `outputs`: the tool outputs of
 *   every thread. `cut`: those that hold a marker of a cut (the tool's own cut). `long`: those longer than
 *   the cap's limit, which the cap cuts in the context. `longest`: the bytes of the longest output, and
 *   `largestCut` of the longest one with a marker. `limits`: how many outputs Codex recorded with each limit
 *   (in tokens, "fallback_token_limit_override"), and `noLimit`: the outputs with none.
 */
export function codexTrial(folder, { capTokens = null } = {}) {
  const agent = join(folder, 'agent')
  const note = join(agent, 'codex-config-at-start.toml')
  let config = null
  if (existsSync(note)) {
    try {
      const v = topValue(readFileSync(note, 'utf8'), 'tool_output_token_limit')
      config = v.found ? { cap: v.value ?? null, text: v.text } : { cap: null, text: null }
    } catch (error) {
      // The key is written twice: Codex does not read such a file, and neither does this check.
      config = { cap: null, text: `unreadable (${error.message})` }
    }
  }
  let priced = false
  try {
    const a = JSON.parse(readFileSync(join(folder, 'result.json'), 'utf8')).agent_result ?? {}
    priced = typeof a.cost_usd === 'number' || (typeof a.n_input_tokens === 'number' && typeof a.n_output_tokens === 'number')
  } catch {
    // No result.json yet, or half of one: nothing is priced.
  }
  const capLimit = capTokens ? limitOf(capTokens) : Infinity
  const found = { ranSession: false, spent: false, priced, config, efforts: [], turns: 0, noEffort: 0, outputs: 0, cut: 0, long: 0, longest: 0, largestCut: 0, limits: {}, noLimit: 0 }
  const efforts = new Set()
  for (const file of rollouts(join(agent, 'sessions'))) {
    found.ranSession = true
    let subagent = false
    for (const line of readFileSync(file, 'utf8').split('\n')) {
      if (!line.startsWith('{')) continue
      let event
      try {
        event = JSON.parse(line)
      } catch {
        continue
      }
      const p = event.payload ?? {}
      if (event.type === 'session_meta') subagent = Boolean(p.source?.subagent)
      else if (event.type === 'event_msg' && p.type === 'token_count' && p.info?.total_token_usage) found.spent = true
      else if (event.type === 'turn_context' && !subagent) {
        // A turn that names no level is counted, so that the check of the level cannot pass on nothing.
        found.turns++
        if (typeof p.effort === 'string' && p.effort) efforts.add(p.effort)
        else found.noEffort++
      } else if (event.type === 'response_item' && (p.type === 'function_call_output' || p.type === 'custom_tool_call_output')) {
        const text = outputText(p.output)
        const bytes = Buffer.byteLength(text)
        found.outputs++
        if (CUT.test(text)) {
          found.cut++
          if (bytes > found.largestCut) found.largestCut = bytes
        }
        if (tokensOf(bytes) > capLimit) found.long++
        if (bytes > found.longest) found.longest = bytes
        const limit = event.metadata?.fallback_token_limit_override
        if (Number.isInteger(limit) && limit > 0) found.limits[limit] = (found.limits[limit] ?? 0) + 1
        else found.noLimit++
      }
    }
  }
  found.efforts = [...efforts].sort()
  return found
}
