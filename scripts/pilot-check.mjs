// Runs the pilot checks against a deployed copy and prints a report to paste into docs/pilot.
//   PILOT_SECRET=... [TICK_SECRET=...] npm run pilot:check -- https://pilot.example.org
// Needs a copy that is already deployed and past setup. It presses the pilot buttons, so run it on a pilot or test site, not on a lodge in use.
// The secret is sent only in the x-akrogon-pilot header, over https (or to localhost), and a redirect is refused so it cannot be handed to another site. It is never printed.
const base = process.argv[2]?.replace(/\/$/, '')
const secret = process.env.PILOT_SECRET
if (!base || !secret) throw new Error('Usage: PILOT_SECRET=... npm run pilot:check -- https://host')
const { protocol, hostname } = new URL(base)
if (protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(hostname)) throw new Error('Use https://, or the secret is sent unencrypted')
// Following a redirect could hand the secret to another site.
const fetch = (url, options) => globalThis.fetch(url, { redirect: 'error', ...options })
const auth = { 'x-akrogon-pilot': secret }
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
let failures = 0
const result = (name, ok, detail = '') => { if (!ok) failures++; console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`) }
const note = (name, detail) => console.log(`INFO  ${name}  ${detail}`)
const getReport = async () => (await fetch(`${base}/api/pilot/report`, { headers: auth })).json()

// Action ids change with every build, so read them from the page.
async function act(check) {
  const html = await (await fetch(`${base}/pilot`, { headers: auth })).text()
  const id = html.match(new RegExp(`data-check="${check}"[^]*?\\$ACTION_ID_([0-9a-f]+)`))?.[1]
  if (!id) throw new Error(`Action ${check} not found on the page`)
  return fetch(`${base}/pilot`, { method: 'POST', redirect: 'manual', body: '[]',
    headers: { ...auth, 'next-action': id, origin: new URL(base).origin, 'content-type': 'text/plain;charset=UTF-8' } })
}

const cold = Date.now()
const health = await fetch(`${base}/api/health`)
result('starts', health.ok, `${JSON.stringify(await health.json().catch(() => null))} in ${Date.now() - cold} ms`)
const unauthenticated = await fetch(`${base}/api/pilot/report`)
if (unauthenticated.status === 404) { // a copy with no settings is in setup mode: it answers only /setup and the health check, and has no pilot secret yet
  result('setup is finished', false, 'this copy has no settings yet (setup mode). Open /setup on it, finish the wizard, then run this check with the pilot secret from shared/config.json')
  process.exit(1)
}
result('refuses without the secret', unauthenticated.status === 403)
result('tick refuses without its secret', (await fetch(`${base}/api/internal/tick`, { method: 'POST' })).status === 403)

// Once the site has an Administrator, the pilot secret alone no longer applies database changes: that needs a signed-in Administrator.
// So nothing is pressed when nothing is waiting, and when something is waiting the check fails and says why.
let report = await getReport()
if (report.database?.pendingMigrations?.length === 0) note('migrations apply', 'nothing was waiting, so the button was not pressed')
else {
  const pressed = await act(1)
  result('migrations apply', pressed.ok, pressed.ok ? '' : `status ${pressed.status}: if the site has an Administrator, sign in as the Administrator and apply the database changes on the Updates page`)
  report = await getReport()
}
result('no pending migrations', report.database?.pendingMigrations?.length === 0, JSON.stringify(report.database))
await act(2)
report = await getReport()
result('database write and Greek text', report.events?.some?.((e) => e.kind === 'write' && e.detail.text === 'Ακρογωνιαίος λίθος'))

// The store of files (src/platform/filestore.ts): usable, on the disk of the backups, able to hard-link, with room.
const store = report.fileStore
result('file store is writable', store?.writable === true, store?.path ?? JSON.stringify(store))
result('file store is on the disk of the backups', store?.sameDevice === true, 'backups link every file, which needs one disk')
result('file store can hard-link', store?.link === true)
note('file store free space', store?.freeBytes == null ? 'not known' : `${Math.round(store.freeBytes / 1048576)} MB`)

const cookieTarget = report.process.nextInternalOrigin
result('internal address cannot receive cookies', cookieTarget === 'http://127.0.0.1:1', cookieTarget)
const redirected = await act(4)
result('action redirect still works', redirected.headers.get('x-action-redirect')?.startsWith('/pilot?redirected=1'), `status ${redirected.status}`)

const stream = await fetch(`${base}/api/pilot/stream`, { headers: auth })
const arrivals = []
for await (const _ of stream.body) arrivals.push(Date.now())
const spread = arrivals.at(-1) - arrivals[0]
note('streaming', spread > 1200 ? `works, chunks arrive over ${spread} ms` : `buffered, all chunks within ${spread} ms`)

if (process.env.TICK_SECRET) result('tick', (await fetch(`${base}/api/internal/tick`, { method: 'POST', headers: { 'x-akrogon-tick': process.env.TICK_SECRET } })).ok)

const label = `check-${Date.now()}`
await fetch(`${base}/api/pilot/after?label=${label}`, { method: 'POST', headers: auth })
const before = (await getReport()).process.processId
await act(5)
let after = before
for (let i = 0; i < 20 && after === before; i++) { await sleep(1500); after = (await getReport().catch(() => null))?.process?.processId ?? before }
result('restart.txt starts a new process', after !== before, `${before} -> ${after}`)
await sleep(4000)
report = await getReport()
const kept = report.events?.some?.((e) => e.kind === 'after' && e.detail.label === label)
note('after() work across a restart', kept ? 'survived' : 'lost, as the design assumes')

const { events, ...rest } = report
console.log('\n' + JSON.stringify({ ...rest, processesSeen: [...new Set(events?.map?.((e) => e.processId))] }, null, 2))
console.log(failures ? `\n${failures} check(s) failed` : '\nAll checks passed')
process.exit(failures ? 1 : 0)
