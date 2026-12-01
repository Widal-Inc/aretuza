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
// "custom_tool_call_output" holds a tool's output as it went into the model's context. When Codex cut an
// output, the text says so: "…N tokens truncated…" or "…N chars truncated…" in place of the middle
// (codex-rs/utils/string/src/truncate.rs), or "truncated output (original token count: N)" in older
// versions.
//
// Codex cuts long outputs on its own too: without Widal.Code's setting it keeps 10,000 tokens of each
// output, about 40,000 bytes. So a cut output alone does not show that Widal.Code's cap of 2,500 tokens
// acted. The size of the cut output does: Codex keeps the cap's bytes (4 bytes a token) of the start and
// the end, so an output cut at 2,500 tokens has about 10,000 bytes, and one cut at Codex's default about
// 40,000. A real rollout of Codex 0.154.0 with no cap set (22 Nov 2026) holds three cut outputs, of 40,156
// and 40,157 bytes, each with 10,000 tokens kept by its own count ("original token count" minus the
// tokens cut).
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { topValue } from '../src/codex-toml.mjs'

/** How Codex marks a tool output that it cut. */
export const CUT = /\d+ (tokens|chars) truncated|truncated output \(original token count/

/** Codex counts about 4 bytes as one token (approx_token_count in codex-rs/utils/string/src/truncate.rs). */
export const BYTES_PER_TOKEN = 4

/**
 * An output is "longer than the cap" when it has more than 1.2 times the cap's bytes. The margin leaves
 * room for the lines Codex puts above an output (the time it took, its exit code, the number of lines)
 * and for the marker of the cut, so that such an output would have been cut under the cap for sure, and
 * an output that Codex cut at the cap is never longer than it. Those lines and the marker came to about
 * 160 bytes in the real rollout of 22 Nov 2026; the margin is 2,000 bytes at a cap of 2,500 tokens.
 */
export const LONG_MARGIN = 1.2

/**
 * An output that Codex cut is "cut at the cap" when it has between 0.8 and 1.2 times the cap's bytes: what
 * Codex keeps of an output cut at the cap, with the lines above it. An output cut at Codex's default of
 * 10,000 tokens has four times the bytes of one cut at 2,500 tokens, so it is never cut at that cap.
 */
export const AT_CAP_LOW = 0.8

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
 *   longer than the cap.
 * @returns {{ranSession: boolean, spent: boolean, priced: boolean, config: null | {cap: number | null, text: string | null},
 *   efforts: string[], turns: number, noEffort: number, outputs: number, cut: number, atCap: number, long: number,
 *   longest: number, largestCut: number}}
 *   `ranSession`: the trial holds a rollout, so a session started. `spent`: a rollout counted tokens of an
 *   answer of the model (a line "token_count"). `priced`: Harbor's result.json gives the trial a cost or
 *   its tokens, from which the harness prices it. `config`: what the note of Codex's settings says about
 *   `tool_output_token_limit` (null when the note is missing; `cap` null when the key is not set).
 *   `efforts`: the effort levels of the main thread's turns. `turns`: the main thread's turns (lines
 *   "turn_context"), and `noEffort` those of them that name no effort level. `outputs`, `cut`, `atCap`,
 *   `long`: the tool outputs of every thread, those Codex cut, those of them cut at the cap (between
 *   AT_CAP_LOW and LONG_MARGIN times its bytes), and those longer than the cap. `longest`: the bytes of the
 *   longest output, and `largestCut` of the longest one that Codex cut.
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
  const long = capTokens ? LONG_MARGIN * capTokens * BYTES_PER_TOKEN : Infinity
  const low = capTokens ? AT_CAP_LOW * capTokens * BYTES_PER_TOKEN : Infinity
  const found = { ranSession: false, spent: false, priced, config, efforts: [], turns: 0, noEffort: 0, outputs: 0, cut: 0, atCap: 0, long: 0, longest: 0, largestCut: 0 }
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
          if (bytes >= low && bytes <= long) found.atCap++
          if (bytes > found.largestCut) found.largestCut = bytes
        }
        if (bytes > long) found.long++
        if (bytes > found.longest) found.longest = bytes
      }
    }
  }
  found.efforts = [...efforts].sort()
  return found
}
