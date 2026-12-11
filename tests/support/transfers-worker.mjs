// The way into the handover services for the tests, with no screen: a process that reads one JSON request a line from its input and answers one line each.
//   {"id":1,"session":"<token or null>","call":"completeNow","args":["<transfer id>"]}
//   -> OUT {"id":1,"ok":true,"result":...}   or   OUT {"id":1,"error":{"code":"NOT_READY","message":"NOT_READY","detail":...}}
// The call runs with the real guards: `session` is the token of a row in `sessions` (see transfers-hooks.mjs). Calls run side by side in this one process,
// as requests do in the app. AKROGON_SHARED names a folder with config.json. Started by the test with
//   node --experimental-strip-types --no-warnings --import ./transfers-hooks.mjs transfers-worker.mjs
// Special calls: "runDue" (args [budgetMs]) runs the handover and notice jobs that are due; "enqueueDue" queues the due job if there is something to do; "holders" (args [{ permission } or { officeId }]) is noticeHolders.
import { AsyncLocalStorage } from 'node:async_hooks'
import readline from 'node:readline'

const als = (globalThis.__akrogonSession ??= new AsyncLocalStorage())
const src = (name) => import(new URL(`../../src/${name}`, import.meta.url).href)
const files = ['modules/transfers/service.ts', 'modules/transfers/approvals.ts', 'modules/transfers/invite.ts', 'modules/transfers/complete.ts', 'modules/transfers/groups.ts', 'modules/transfers/jobs.ts', 'modules/handover/service.ts', 'modules/notices/service.ts', 'modules/offices/guard.ts', 'modules/offices/service.ts']
const functions = Object.assign({}, ...(await Promise.all(files.map(src))))
const { runDue } = await src('platform/jobs.ts')
const { entityManager } = await src('platform/db.ts')
const { enqueue } = await src('platform/db/jobs.ts')
const say = (value) => console.log('OUT ' + JSON.stringify(value))

async function serve({ id, session, call, args = [] }) {
  try {
    if (call === 'runDue') return say({ id, ok: true, result: await runDue(functions.transferHandlers, args[0] ?? 5000) })
    if (call === 'enqueueDue') { // what the tick route does
      const due = await functions.transfersDue()
      if (due) await (await entityManager()).transactional((tx) => enqueue(tx, { kind: 'transfers.due', key: `transfers.due:${new Date().toISOString().slice(0, 16)}` }))
      return say({ id, ok: true, result: due })
    }
    if (call === 'holders') return say({ id, ok: true, result: await functions.noticeHolders(await entityManager(), args[0]) }) // who a notice would go to, by permission or office
    if (typeof functions[call] !== 'function') throw new Error(`no such call: ${call}`)
    const result = await als.run(session ?? undefined, () => functions[call](...args))
    say({ id, ok: true, result: result ?? null })
  } catch (error) {
    say({ id, ok: false, error: { code: error?.code, message: String(error?.message).slice(0, 200), detail: error?.detail } })
  }
}
readline.createInterface({ input: process.stdin }).on('line', (line) => { if (line.trim()) serve(JSON.parse(line)) })
console.log('READY')
