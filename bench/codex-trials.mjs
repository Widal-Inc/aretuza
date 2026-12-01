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
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { topValue } from '../src/codex-toml.mjs'

/** How Codex marks a tool output that it cut. */
export const CUT = /\d+ (tokens|chars) truncated|truncated output \(original token count/

/** Codex counts about 4 bytes as one token (approx_token_count in codex-rs/utils/string/src/truncate.rs). */
export const BYTES_PER_TOKEN = 4

/**
 * An output is "longer than the cap" when it has more than 1.2 times the cap's bytes. The margin leaves
 * room for the lines Codex puts above an output (the time it took, its exit code), so that such an
 * output would have been cut under the cap for sure.
 */
export const LONG_MARGIN = 1.2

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
 *   efforts: string[], outputs: number, cut: number, long: number, longest: number}}
 *   `ranSession`: the trial holds a rollout, so a session started. `spent`: a rollout counted tokens of an
 *   answer of the model (a line "token_count"). `priced`: Harbor's result.json gives the trial a cost or
 *   its tokens, from which the harness prices it. `config`: what the note of Codex's settings says about
 *   `tool_output_token_limit` (null when the note is missing; `cap` null when the key is not set).
 *   `efforts`: the effort levels of the main thread's turns. `outputs`, `cut`, `long`: the tool outputs of
 *   every thread, those Codex cut, and those longer than the cap. `longest`: the bytes of the longest
 *   output.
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
  const found = { ranSession: false, spent: false, priced, config, efforts: [], outputs: 0, cut: 0, long: 0, longest: 0 }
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
      else if (event.type === 'turn_context' && !subagent && typeof p.effort === 'string') efforts.add(p.effort)
      else if (event.type === 'response_item' && (p.type === 'function_call_output' || p.type === 'custom_tool_call_output')) {
        const text = outputText(p.output)
        const bytes = Buffer.byteLength(text)
        found.outputs++
        if (CUT.test(text)) found.cut++
        if (bytes > long) found.long++
        if (bytes > found.longest) found.longest = bytes
      }
    }
  }
  found.efforts = [...efforts].sort()
  return found
}
