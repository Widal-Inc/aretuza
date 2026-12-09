// The macOS keychain, for real: the hub's token and an API key are saved with `security`, read back, never written to
// a file, and deleted. It runs only on macOS in GitHub Actions, on a keychain made for the test, which is set as the
// default keychain under a HOME of the test's own (so the real keychain list is never changed), and removed at the end, so a person's own login keychain is never touched. On a
// person's Mac, and on Linux and Windows, it skips with its reason; CI lists the skip as expected (skipped-tests.mjs).
// Run: node --test test/keychain.test.mjs
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

// Three things must all hold: macOS, a machine of GitHub's own (not a self-hosted runner, which may be a person's Mac),
// and ARETUZA_TEST_KEYCHAIN=1, which only the Tests workflow sets.
const onCiMac = process.platform === 'darwin' && process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' && process.env.ARETUZA_TEST_KEYCHAIN === '1'
const skip = !onCiMac && 'keychain test: runs on macOS in GitHub Actions only, on a keychain made for the test'

test('on macOS the hub token and an API key go to the keychain, never to a file, and are deleted again', { skip }, async () => {
  const dir = mkdtempSync(join(tmpdir(), 'aretuza-code-keychain-test-'))
  // `security` keeps its keychain list and default keychain in the preferences under HOME. The test gives it a HOME of
  // its own, so the list and the default it sets are the test's only, and the real ones are never changed.
  const home = join(dir, 'home')
  mkdirSync(join(home, 'Library', 'Preferences'), { recursive: true })
  const sec = (...a) => execFileSync('security', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, HOME: home } }).trim()
  const real = () => execFileSync('security', ['list-keychains', '-d', 'user'], { encoding: 'utf8' })
  const realBefore = real()
  const keychain = join(dir, 'aretuza-test.keychain-db')
  const keep = { ...process.env }
  try {
    sec('create-keychain', '-p', 'aretuza-test', keychain)
    sec('set-keychain-settings', keychain) // no lock after a time
    sec('unlock-keychain', '-p', 'aretuza-test', keychain)
    // Only the test keychain in the list, and as the default: a locked login keychain would make `security` wait for
    // a password that nobody types.
    sec('list-keychains', '-d', 'user', '-s', keychain)
    sec('default-keychain', '-d', 'user', '-s', keychain)
    assert.match(sec('default-keychain', '-d', 'user'), /aretuza-test\.keychain-db/)
    Object.assign(process.env, { ARETUZA_HOME: join(dir, 'aretuza'), HOME: home })
    for (const k of ['ARETUZA_KEY_FILE_STORE', 'ARETUZA_HUB_FILE_STORE', 'WIDAL_KEY_FILE_STORE', 'WIDAL_HUB_FILE_STORE']) delete process.env[k]
    const hub = await import('../src/hub.mjs')
    const keys = await import('../src/keys.mjs')
    const { useKeychain } = await import('../src/keychain.mjs')
    assert.equal(useKeychain(), true)
    const token = 'whub_' + 'k'.repeat(43)
    hub.saveHub('https://hub.example.com', token)
    const saved = JSON.parse(readFileSync(hub.hubFile(), 'utf8'))
    assert.deepEqual([saved.url, saved.store, saved.token], ['https://hub.example.com', 'keychain', undefined], 'the file keeps where it is, not the token')
    assert.equal(hub.readHub().token, token, 'read back from the keychain')
    assert.match(sec('find-generic-password', '-s', 'widal-code-hub', '-a', 'https://hub.example.com', keychain), /widal-code-hub/, 'in the test keychain')
    hub.forgetHub()
    assert.equal(hub.readHub(), null)
    assert.throws(() => sec('find-generic-password', '-s', 'widal-code-hub', '-a', 'https://hub.example.com', keychain), 'deleted from the keychain')

    const key = 'sk-ant-api03-' + 'a'.repeat(80)
    keys.saveKey('anthropic', key)
    assert.equal(keys.readKey('anthropic'), key)
    const files = (d) => (existsSync(d) ? readdirSync(d, { recursive: true }).map((f) => join(d, f)) : [])
    for (const f of files(process.env.ARETUZA_HOME)) { try { assert.ok(!readFileSync(f, 'utf8').includes(key), `${f} has no key`) } catch (e) { if (e.code !== 'EISDIR') throw e } }
    keys.removeKey('anthropic')
    assert.equal(keys.readKey('anthropic'), null)
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in keep)) delete process.env[k]
    Object.assign(process.env, keep)
    try { sec('delete-keychain', keychain) } catch {}
    rmSync(dir, { recursive: true, force: true })
  }
  assert.equal(real(), realBefore, 'the real keychain list is the same as before')
})
