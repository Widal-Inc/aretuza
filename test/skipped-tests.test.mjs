// Tests for scripts/skipped-tests.mjs, which lists the tests CI skipped and fails on one it should have run.
// Run: node --test
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ALLOWED, allowed, skipsOf, todosOf } from '../scripts/skipped-tests.mjs'

test('the skipped tests are read from TAP, nested ones too, with their reason', () => {
  const tap = ['ok 1 - one # SKIP', 'ok 2 - two # SKIP tmux is not installed', 'ok 3 - three', '    ok 1 - inner # SKIP', 'not ok 4 - four'].join('\n')
  assert.deepEqual(skipsOf(tap), [
    { name: 'one', reason: '' },
    { name: 'two', reason: 'tmux is not installed' },
    { name: 'inner', reason: '' },
  ])
})

test("only the tests CI is meant to skip may be skipped there: Harbor's own Python, the keychain off macOS, and the contract tests", () => {
  assert.ok(allowed({ name: "the same session on Harbor's own agent (set HARBOR_PYTHON to run it)", reason: '' }))
  assert.ok(allowed({ name: 'aretuza hub connect', reason: 'contract test: set ARETUZA_CONTRACT_FACTORY to a checkout of Widal-Inc/factory to run it' }))
  assert.ok(!allowed({ name: 'with the real tmux: a session starts at a shell', reason: 'tmux is not installed' }))
  assert.ok(!allowed({ name: 'aretuza hub connect', reason: 'contract test: x' }, []), 'with --strict none is allowed')
  assert.ok(allowed({ name: 'on macOS the hub token ...', reason: 'keychain test: runs on macOS in GitHub Actions only, on a keychain made for the test' }), 'the keychain test off macOS, by its reason')
  assert.ok(!allowed({ name: 'Settings: connect the hub', reason: 'browser test: Playwright is not installed, run npm ci' }), 'a browser test that skips is not expected')
  assert.equal(ALLOWED.length, 3)
})

test('the tests marked TODO are read too, and a failing one is marked', () => {
  const tap = ['ok 1 - later # TODO not built', 'not ok 2 - broken # TODO', 'ok 3 - plain'].join('\n')
  assert.deepEqual(todosOf(tap), [
    { name: 'later', reason: 'not built', failed: false },
    { name: 'broken', reason: '', failed: true },
  ])
})
