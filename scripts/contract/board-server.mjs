// Starts the real team board of code.widal.com from a checkout of Widal-Inc/kestrel-board, for the contract tests
// of test/contract-board.test.mjs. Run with Node 24 or newer:
//   node scripts/contract/board-server.mjs <kestrel-board checkout>
// The board is the real one (its routes, the device flow, the ingest, the Library and the courses feed), started by
// its own test helper: on this computer only, with a database in memory and its test sign-in, which it allows only
// there. Nothing leaves this computer: GitHub, Maven and Stripe are never called by the flows the tests run.
// It prints one line of JSON, { url }, once the board listens, and runs until it is stopped.
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const dir = process.argv[2] && resolve(process.argv[2])
if (!dir) {
  console.error('usage: node scripts/contract/board-server.mjs <kestrel-board checkout>')
  process.exit(2)
}
const { startBoard } = await import(pathToFileURL(join(dir, 'test/helpers.mjs')).href)
// GitHub and Maven point at a closed port, so a call that should not happen fails at once instead of going out.
const closed = 'http://127.0.0.1:9'
const board = await startBoard({ env: { GITHUB_API: closed, GITHUB_WEB: closed, MAVEN_WEB: closed }, log: (line) => console.error(line) })
console.log(JSON.stringify({ url: board.url }))
const stop = async () => { await board.close(); process.exit(0) }
process.on('SIGTERM', stop)
process.on('SIGINT', stop)
