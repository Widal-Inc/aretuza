#!/usr/bin/env node
// Reads the TAP output of `node --test` and lists every test that was skipped, with its reason, so CI says which
// tests did not run. It ends with an error when a test was skipped for a reason CI should never have, such as
// tmux or Python missing on the runner. Tests that need a program CI does not install on purpose (Harbor's own
// Python, named by HARBOR_PYTHON) are listed and allowed.
// Run: node scripts/skipped-tests.mjs <file.tap>
import { appendFileSync, readFileSync } from 'node:fs'

// A skipped test whose name matches one of these is expected in CI.
export const ALLOWED = [/set HARBOR_PYTHON to run it/]

// The skipped tests in TAP text: [{ name, reason }]. Nested tests count too.
export function skipsOf(tap) {
  const skips = []
  for (const line of tap.split('\n')) {
    const m = /^\s*ok \d+ - (.*?) # SKIP\s*(.*)$/.exec(line)
    if (m) skips.push({ name: m[1], reason: m[2] })
  }
  return skips
}

if (process.argv[1] && import.meta.url === new URL(process.argv[1], 'file:').href) {
  const file = process.argv[2]
  if (!file) {
    console.error('usage: node scripts/skipped-tests.mjs <file.tap>')
    process.exit(2)
  }
  const skips = skipsOf(readFileSync(file, 'utf8'))
  const unexpected = skips.filter((s) => !ALLOWED.some((re) => re.test(s.name)))
  const lines = [`Skipped tests on ${process.platform}: ${skips.length} (${unexpected.length} not expected)`, '']
  for (const s of skips) lines.push(`- ${unexpected.includes(s) ? 'NOT EXPECTED' : 'expected'}: ${s.name}${s.reason ? ` (${s.reason})` : ''}`)
  const text = lines.join('\n') + '\n'
  process.stdout.write(text)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text)
  if (unexpected.length) {
    console.error('Some tests were skipped that CI should run. Install what they need on the runner.')
    process.exit(1)
  }
}
