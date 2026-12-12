// The way into the handover services for the tests, with no screen: a process that reads one JSON request a line from its input and answers one line each.
//   {"id":1,"session":"<token or null>","call":"completeNow","args":["<transfer id>"]}
//   -> OUT {"id":1,"ok":true,"result":...}   or   OUT {"id":1,"error":{"code":"NOT_READY","message":"NOT_READY","detail":...}}
// The call runs with the real guards: `session` is the token of a row in `sessions` (see transfers-hooks.mjs). Calls run side by side in this one process,
// as requests do in the app. AKROGON_SHARED names a folder with config.json. Started by the test with
//   node --experimental-strip-types --no-warnings --import ./transfers-hooks.mjs transfers-worker.mjs
// Special calls: "putPart" (a part of an upload, bytes as base64); "exports" lists the functions each module of this file exports; "runDue" (args [budgetMs]) runs the handover and notice jobs that are due; "enqueueDue" queues the due job if there is something to do; "holders" (args [{ permission } or { officeId }]) is noticeHolders.
import { AsyncLocalStorage } from 'node:async_hooks'
import readline from 'node:readline'

const als = (globalThis.__akrogonSession ??= new AsyncLocalStorage())
const src = (name) => import(new URL(`../../src/${name}`, import.meta.url).href)
const files = ['modules/lodgeyear/service.ts', 'modules/lodgeyear/jobs.ts', 'modules/transfers/service.ts', 'modules/transfers/approvals.ts', 'modules/transfers/invite.ts', 'modules/transfers/complete.ts', 'modules/transfers/groups.ts', 'modules/transfers/jobs.ts', 'modules/files/jobs.ts', 'modules/files/quota.ts', 'modules/installation/service.ts', 'modules/installation/arrange.ts', 'modules/installation/right.ts', 'modules/installation/apply.ts', 'modules/installation/mine.ts', 'modules/installation/mail.ts', 'modules/handover/service.ts', 'modules/notices/service.ts', 'modules/offices/guard.ts', 'modules/offices/service.ts', 'modules/lodge/bodies-admin.ts',
  'modules/transfers/choices.ts', 'modules/tasks/service.ts', 'modules/workspace/service.ts', 'modules/audit/service.ts', 'modules/lodge/service.ts', 'modules/lodge/shared.ts', 'modules/lodge/zone.ts', 'modules/offices/colour.ts', 'modules/lodge/identity.ts', 'modules/offices/shell.ts',
  'modules/members/service.ts', 'modules/members/status.ts', 'modules/members/link.ts', 'modules/members/personal.ts', 'modules/members/import.ts', 'modules/members/candidates.ts', 'modules/members/contacts.ts', 'modules/members/export.ts', 'modules/members/access.ts', 'modules/levels/service.ts', 'modules/levels/rank.ts', 'modules/files/access.ts', 'modules/files/service.ts', 'modules/files/uploads.ts', 'modules/meetings/service.ts', 'modules/meetings/summons.ts', 'modules/meetings/door.ts', 'modules/minutes/service.ts', 'modules/clearance/service.ts', 'modules/mailbox/service.ts', 'modules/mailbox/access.ts', 'modules/mailbox/grants.ts', 'modules/mailbox/client-grants.ts', 'modules/mailbox/store.ts', 'modules/mailbox/sync.ts', 'modules/mailbox/drafts.ts', 'modules/mailbox/send.ts', 'modules/mailbox/sent-copy.ts', 'modules/mailbox/delete.ts']
const modules = await Promise.all(files.map(src))
const functions = Object.assign({}, ...modules)
const { runDue } = await src('platform/jobs.ts')
const { entityManager } = await src('platform/db.ts')
const { enqueue } = await src('platform/db/jobs.ts')
const say = (value) => console.log('OUT ' + JSON.stringify(value))

async function serve({ id, session, call, args = [] }) {
  try {
    if (call === 'runDue') return say({ id, ok: true, result: await runDue({ ...functions.transferHandlers, ...functions.linkHandlers, ...functions.fileHandlers, ...functions.lodgeYearHandlers }, args[0] ?? 5000) })
    if (call === 'enqueueDue') { // what the tick route does
      const due = await functions.transfersDue()
      if (due) await (await entityManager()).transactional((tx) => enqueue(tx, { kind: 'transfers.due', key: `transfers.due:${new Date().toISOString().slice(0, 16)}` }))
      return say({ id, ok: true, result: due })
    }
    if (call === 'enqueueLodgeYear') { await (await entityManager()).transactional((tx) => functions.enqueueLodgeYear(tx, args[0] ? new Date(args[0]) : undefined)); return say({ id, ok: true, result: null }) } // the daily reminders, as the tick route does
    if (call === 'enqueueFiles') { await (await entityManager()).transactional((tx) => functions.enqueueDaily(tx)); return say({ id, ok: true, result: null }) } // the daily file jobs, as the tick route does
    if (call === 'putPart') { // a part's bytes come as base64 (args: upload id, n, base64 or null, { length, sha256 }) and are given to receivePart as the request's body would be
      const [uploadId, n, base64, meta] = args
      const result = await als.run(session ?? undefined, () => functions.receivePart(uploadId, n, base64 === null ? null : (async function* () { yield Buffer.from(base64, 'base64') })(), meta))
      return say({ id, ok: true, result })
    }
    if (call === 'exports') return say({ id, ok: true, result: Object.fromEntries(files.map((file, i) => [file, Object.keys(modules[i]).filter((name) => typeof modules[i][name] === 'function')])) }) // for the test that every service function has a case of its own
    if (call === 'holders') return say({ id, ok: true, result: await functions.noticeHolders(await entityManager(), args[0]) }) // who a notice would go to, by permission or office
    if (typeof functions[call] !== 'function') throw new Error(`no such call: ${call}`)
    const given = args.map((a) => (a && typeof a === 'object' && typeof a.$base64 === 'string' ? Buffer.from(a.$base64, 'base64') : a)) // file bytes come as { $base64 }
    const result = await als.run(session ?? undefined, () => functions[call](...given))
    say({ id, ok: true, result: result ?? null })
  } catch (error) {
    say({ id, ok: false, error: { code: error?.code, message: String(error?.message).slice(0, 200), detail: error?.detail } })
  }
}
readline.createInterface({ input: process.stdin }).on('line', (line) => { if (line.trim()) serve(JSON.parse(line)) })
console.log('READY')
