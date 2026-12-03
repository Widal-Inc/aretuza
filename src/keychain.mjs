// Secrets the person gives the board, such as the hub's personal token and their Linear API key, kept in the
// macOS login keychain. `security` reads its commands from standard input in its interactive mode, so a
// secret never appears in a list of processes. Elsewhere, and in the tests, the caller keeps the secret in a
// file in the tool's folder that only the person can read: ARETUZA_KEY_FILE_STORE=1 (or ARETUZA_HUB_FILE_STORE=1,
// which the hub's token used first) asks for that on macOS too.
import { execFileSync, spawnSync } from 'node:child_process'
import { envSetting } from './paths.mjs'

/** Whether secrets go to the keychain: on macOS, unless a file store is asked for. */
export const useKeychain = () => process.platform === 'darwin' && envSetting('KEY_FILE_STORE') !== '1' && envSetting('HUB_FILE_STORE') !== '1'

// A service and an account name are plain words, and a secret is letters, digits, "_" and "-", so the line
// that `security -i` reads cannot be split or quoted in a way that changes what it does.
const PLAIN = /^[A-Za-z0-9_.:/@-]{1,200}$/

/** The secret saved for a service and account, or null. */
export function keychainRead(service, account) {
  if (!PLAIN.test(service) || !PLAIN.test(account)) return null
  try { return execFileSync('security', ['find-generic-password', '-s', service, '-a', account, '-w'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 5000 }).trim() || null } catch { return null }
}
/** Saves a secret, in place of one saved before. Throws when the keychain refuses. */
export function keychainWrite(service, account, secret) {
  if (!PLAIN.test(service) || !PLAIN.test(account) || !/^[A-Za-z0-9_-]{8,400}$/.test(String(secret))) throw new Error('That cannot be saved in the keychain.')
  const r = spawnSync('security', ['-i'], { input: `add-generic-password -U -s ${service} -a ${account} -w ${secret}\n`, encoding: 'utf8', timeout: 5000 })
  if (r.status !== 0 || /error/i.test(r.stderr || '')) throw new Error('The secret could not be saved in the keychain.')
}
/** Deletes a secret; nothing happens when there is none. */
export function keychainDelete(service, account) {
  if (!PLAIN.test(service) || !PLAIN.test(account)) return
  try { execFileSync('security', ['delete-generic-password', '-s', service, '-a', account], { stdio: 'ignore', timeout: 5000 }) } catch {}
}
