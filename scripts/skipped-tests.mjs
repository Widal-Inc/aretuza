#!/usr/bin/env node
// Reads the TAP output of `node --test` and lists every test that was skipped, with its reason, so CI says which
// tests did not run, and every test marked TODO. It ends with an error when a test was skipped for a reason CI
// should never have, such as tmux or Python missing on the runner, or when a test marked TODO fails. Tests that need a program CI does not install on purpose (Harbor's own
// Python, named by HARBOR_PYTHON), the keychain test off macOS and the contract tests, are listed and allowed.
// Run: node scripts/skipped-tests.mjs [--strict] <file.tap>
import { appendFileSync, readFileSync } from 'node:fs'

// A skipped test whose name or reason matches one of these is expected in CI: the tests that need Harbor's own
// Python; the keychain test, which runs only on macOS in GitHub Actions, so on Linux it skips on purpose; and the
// contract tests, which the Contract workflow runs with the servers they need. With --strict none is.
export const ALLOWED = [/set HARBOR_PYTHON to run it/, /^keychain test: /, /^contract test: /]
export const allowed = (s, list = ALLOWED) => list.some((re) => re.test(s.name) || re.test(s.reason))

// The skipped tests in TAP text: [{ name, reason }]. Nested tests count too.
export function skipsOf(tap) {
  const skips = []
  for (const line of tap.split('\n')) {
    const m = /^\s*ok \d+ - (.*?) # SKIP\s*(.*)$/.exec(line)
    if (m) skips.push({ name: m[1], reason: m[2] })
  }
  return skips
}

// The tests marked TODO in TAP text: [{ name, reason, failed }]. A failing TODO test leaves the run green, so CI
// lists each one and fails on a failing one.
export function todosOf(tap) {
  const todos = []
  for (const line of tap.split('\n')) {
    const m = /^\s*(not ok|ok) \d+ - (.*?) # TODO\s*(.*)$/.exec(line)
    if (m) todos.push({ name: m[2], reason: m[3], failed: m[1] === 'not ok' })
  }
  return todos
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file:').href) {
  const strict = process.argv.includes('--strict')
  const file = process.argv.slice(2).find((a) => a !== '--strict')
  if (!file) {
    console.error('usage: node scripts/skipped-tests.mjs [--strict] <file.tap>')
    process.exit(2)
  }
  const tap = readFileSync(file, 'utf8')
  const skips = skipsOf(tap)
  const todos = todosOf(tap)
  const failedTodos = todos.filter((t) => t.failed)
  const unexpected = skips.filter((s) => !allowed(s, strict ? [] : ALLOWED))
  const lines = [`Skipped tests on ${process.platform}: ${skips.length} (${unexpected.length} not expected)`, '']
  for (const s of skips) lines.push(`- ${unexpected.includes(s) ? 'NOT EXPECTED' : 'expected'}: ${s.name}${s.reason ? ` (${s.reason})` : ''}`)
  if (todos.length) lines.push('', `Tests marked TODO: ${todos.length} (${failedTodos.length} failing)`)
  for (const t of todos) lines.push(`- ${t.failed ? 'FAILING' : 'passing'}: ${t.name}${t.reason ? ` (${t.reason})` : ''}`)
  const text = lines.join('\n') + '\n'
  process.stdout.write(text)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text)
  if (failedTodos.length) console.error('A test marked TODO fails. Fix it, or take it out.')
  if (unexpected.length || failedTodos.length) {
    if (unexpected.length) console.error('Some tests were skipped that CI should run. Install what they need on the runner.')
    process.exit(1)
  }
}
