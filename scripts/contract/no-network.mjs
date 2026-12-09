// Refuses every network connection that leaves this computer, and notes each try, for the contract tests without a
// hub (test/contract-offline.test.mjs). Load it first in a process (import it, or node --import it): from then on a
// connection to an address other than this computer's fails at once, and so does a name lookup of any other name
// and every query of a name server.
// Each try is kept in `tries` and, when ARETUZA_CONTRACT_NET_LOG names a file, added to it as one line.
import { appendFileSync } from 'node:fs'
import dns from 'node:dns'
import net from 'node:net'

export const tries = []
const LOCAL = new Set(['localhost', '127.0.0.1', '::1', '::ffff:127.0.0.1', '0.0.0.0'])
const local = (host) => host === undefined || host === null || host === '' || LOCAL.has(String(host).toLowerCase()) || (net.isIPv4(String(host)) && /^127\./.test(String(host)))

function note(what) {
  tries.push(what)
  if (process.env.ARETUZA_CONTRACT_NET_LOG) appendFileSync(process.env.ARETUZA_CONTRACT_NET_LOG, `${what}\n`)
}
const refused = (what) => Object.assign(new Error(`no network in this test: ${what}`), { code: 'ECONNREFUSED' })

const connect = net.Socket.prototype.connect
net.Socket.prototype.connect = function (...args) {
  const first = Array.isArray(args[0]) ? args[0][0] : args[0]
  const options = typeof first === 'object' && first !== null ? first : { port: first, host: typeof args[1] === 'string' ? args[1] : undefined }
  if (options.path === undefined && !local(options.host)) {
    const what = `connect ${options.host}:${options.port}`
    note(what)
    process.nextTick(() => this.destroy(refused(what)))
    return this
  }
  return connect.apply(this, args)
}

const lookup = dns.lookup
dns.lookup = function (host, ...rest) {
  if (local(host)) return lookup.call(this, host, ...rest)
  note(`lookup ${host}`)
  const cb = rest.find((a) => typeof a === 'function')
  process.nextTick(() => cb?.(refused(`lookup ${host}`)))
  return {}
}
const lookupPromise = dns.promises.lookup
dns.promises.lookup = function (host, ...rest) {
  if (local(host)) return lookupPromise.call(this, host, ...rest)
  note(`lookup ${host}`)
  return Promise.reject(refused(`lookup ${host}`))
}

// The resolver's own queries (dns.resolve*, and a Resolver of one's own) go to a name server: none of them may.
const RESOLVE = ['resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCaa', 'resolveCname', 'resolveMx', 'resolveNaptr', 'resolveNs', 'resolvePtr', 'resolveSoa', 'resolveSrv', 'resolveTxt', 'reverse']
for (const name of RESOLVE) {
  for (const target of [dns, dns.Resolver.prototype]) {
    if (typeof target[name] !== 'function') continue
    target[name] = function (host, ...rest) {
      note(`${name} ${host}`)
      const cb = rest.find((a) => typeof a === 'function')
      process.nextTick(() => cb?.(refused(`${name} ${host}`)))
      return undefined
    }
  }
  for (const target of [dns.promises, dns.promises.Resolver.prototype]) {
    if (typeof target[name] !== 'function') continue
    target[name] = function (host) {
      note(`${name} ${host}`)
      return Promise.reject(refused(`${name} ${host}`))
    }
  }
}
