// Starts the real Widal.Factory hub from a checkout of Widal-Inc/factory, for the contract tests of
// test/contract-hub.test.mjs. Run with Node 24 or newer (the hub is TypeScript that Node runs as it is):
//   node scripts/contract/hub-server.mjs <factory checkout> <state file>
// The hub is the real one: its routes, its personal tokens and their checks, its list of a person's sessions and its
// chat transcript. Only what is in front of it and behind it is stood in, with the hub's own test sign-in (a header
// names the person, as the load balancer would) and a small stand-in for Gas City's API that lists the sessions and
// transcripts in the state file, read again at each call. Nothing leaves this computer.
// It prints one line of JSON, { url, token, person }, once the hub listens, and runs until it is stopped.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [factory, stateFile] = process.argv.slice(2).map((p) => p && resolve(p))
if (!factory || !stateFile) {
  console.error('usage: node scripts/contract/hub-server.mjs <factory checkout> <state file>')
  process.exit(2)
}
const load = (path) => import(pathToFileURL(join(factory, path)).href)
const { Registry } = await load('hub/src/registry.ts')
const { createHub } = await load('hub/src/server.ts')
const { GcSessions } = await load('hub/src/gc-sessions.ts')
const { GcChat } = await load('hub/src/gc-chat.ts')
const { testSignIn, listen } = await load('hub/test/signed-in.ts')

export const CITY = 'contract'
const PERSON = 'ada@example.com'

// The stand-in for Gas City's API: the sessions and transcripts in the state file, { sessions: [row], transcripts: { id: [frame] } }.
const state = () => JSON.parse(readFileSync(stateFile, 'utf8'))
const gc = createServer((req, res) => {
  const send = (status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)) }
  const url = new URL(req.url, 'http://gc')
  const prefix = `/v0/city/${CITY}`
  if (req.method !== 'GET' || !url.pathname.startsWith(prefix)) return send(404, { error: 'not found' })
  const path = url.pathname.slice(prefix.length)
  const s = state()
  if (path === '/sessions') return send(200, { items: s.sessions })
  if (path === '/beads') return send(200, { items: [] })
  const one = /^\/session\/([^/]+)(\/transcript)?$/.exec(path)
  if (one) {
    const id = decodeURIComponent(one[1])
    const row = s.sessions.find((r) => r.id === id)
    if (!row) return send(404, { error: 'no such session' })
    return one[2] ? send(200, { messages: s.transcripts?.[id] ?? [] }) : send(200, row)
  }
  return send(404, { error: 'not found' })
})
await new Promise((ok) => gc.listen(0, '127.0.0.1', ok))
const gcUrl = `http://127.0.0.1:${gc.address().port}`

const registryDir = mkdtempSync(join(tmpdir(), 'aretuza-contract-hub-'))
const registry = new Registry(join(registryDir, 'registry.sqlite'))
registry.setRole(PERSON, 'engineer')
const person = registry.assignPersonId(PERSON)
const sessions = new GcSessions({ url: gcUrl, city: CITY, listKeepMs: 0 })
const chat = new GcChat({ url: gcUrl, city: CITY, sessions })
const { server } = createHub({ registry, signIn: testSignIn, sessions, chat, terminalSweepMs: 0, log: (line) => console.error(line) })
const client = await listen(server)

// A personal token, made as the person does on the hub's Set up page.
const made = await client.send('POST', '/api/app/my/tokens', PERSON, { name: 'aretuza contract test' })
const body = await made.json()
if (!made.ok || typeof body?.value !== 'string') {
  console.error(`the hub made no personal token: it answered ${made.status}`)
  process.exit(1)
}
console.log(JSON.stringify({ url: client.base, token: body.value, person }))
const stop = () => { server.close(); gc.close(); rmSync(registryDir, { recursive: true, force: true }); process.exit(0) }
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
