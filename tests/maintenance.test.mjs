// Maintenance mode without a database: the state is a file, so none of this needs one. Needs a release in dist/.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, test } from 'node:test'
import { actionId, secret, startApp, tickSecret } from './support/app.mjs'
import { Browser, backupName, clear, code, codeFile, exists, fakeBackup, mark, mode, readState, stateFile } from './support/maintenance.mjs'

const database = { server: 'mariadb', url: 'mysql://nobody:nothing@127.0.0.1:1/none' } // unreachable on purpose
let app
before(async () => { app = await startApp({ database }) })
after(() => app.stop())
const pilot = { 'x-akrogon-pilot': secret }
const tick = () => app.request('POST', '/api/internal/tick', { 'x-akrogon-tick': tickSecret })
const old = () => new Date(Date.now() - 120_000).toISOString()

test('visitors get a plain 503 page without scripts, assets or details, and the health check still answers', async () => {
  mark(app)
  for (const [method, url] of [['GET', '/'], ['GET', '/pilot'], ['GET', '/updates'], ['GET', '/backups'], ['GET', '/settings'], ['GET', '/audit'], ['GET', `/api/backups/${backupName}`], ['GET', '/api/pilot/report'], ['POST', '/updates'], ['GET', '/_next/image?url=x&w=64&q=75']]) {
    const response = await app.request(method, url, pilot) // even the pilot's secret is no way in
    assert.equal(response.status, 503, url)
    assert.equal(response.headers['retry-after'], '900', 'one retry-after in every state')
    assert.doesNotMatch(response.text, /minutes|stopped|failed/i, 'a stranger is told neither a few minutes nor that an update stopped')
    assert.equal(response.headers['cache-control'], 'no-store, no-transform')
    assert.match(response.headers['content-type'], /^text\/html/)
    assert.doesNotMatch(response.text, /<script|<img|src=|Migration1_secretname|ER_SECRETCODE|0\.0\.7/i)
    // The only file the page names is the stylesheet, from the static folder that stays open while the site is closed.
    assert.deepEqual(response.text.match(/<link[^>]*>/g)?.map((l) => l.replace(/[\w.-]+\.css/, 'NAME.css')), ['<link rel="stylesheet" href="/_next/static/chunks/NAME.css">'], url)
    assert.match(response.text, /<html lang="en-GB">[^]*<h1>Back soon<\/h1>/)
  }
  const sheet = (await app.request('GET', '/')).text.match(/href="(\/_next\/static\/[^"]+\.css)"/)?.[1]
  const served = await app.request('GET', sheet)
  assert.equal(served.status, 200, 'the stylesheet is served while the site is closed')
  assert.match(served.headers['content-type'], /text\/css/)
  const health = await app.request('GET', '/api/health')
  assert.equal(health.status, 200)
  assert.equal(JSON.parse(health.text).ok, true)
  // The address check still comes first: an unknown host is refused as before, not shown the maintenance page.
  assert.equal((await app.request('GET', '/', { host: 'evil.test' })).status, 400)
})

test('a tick does nothing in maintenance and does not need the database', async () => {
  mark(app, { state: 'prepared' })
  const response = await tick()
  assert.equal(response.status, 200)
  assert.deepEqual(JSON.parse(response.text), { ok: true, maintenance: true })
  assert.equal((await app.request('POST', '/api/internal/tick')).status, 403) // still needs its secret
  clear(app)
  assert.doesNotMatch((await tick()).text, /maintenance/) // outside maintenance it goes on to the database, which is unreachable here
})

test('a stranger sees only the code box, and cannot use an action, download the backup or end the maintenance', async () => {
  fakeBackup(app)
  mark(app, { state: 'prepared', backup: backupName, from: '0.0.6', to: '0.0.7' })
  const admin = new Browser(), stranger = new Browser()
  const strangerPage = (await stranger.get(app, '/maintenance', pilot)).text
  assert.match(strangerPage, /Maintenance code/)
  assert.doesNotMatch(strangerPage, /Apply the database changes|Migration1_secretname|ER_SECRETCODE|akrogon-2026/)

  assert.match((await admin.submit(app, '/maintenance', 'Open', { code: 'wrong' })).text, /not right/)
  assert.equal(admin.cookies.size, 0)
  await admin.submit(app, '/maintenance', 'Open', { code: code.toUpperCase().replace(/(.{4})/g, '$1-') }) // as typed in groups
  const cookie = admin.cookies.get('akrogon_maintenance')
  assert.ok(cookie, 'the right code gives a session')
  assert.deepEqual([cookie.path, cookie.attributes.httponly, cookie.attributes.secure, cookie.attributes.samesite], ['/maintenance', true, true, 'strict'])
  assert.ok(!cookie.value.includes(code), 'the cookie does not contain the code')

  const page = (await admin.get(app, '/maintenance')).text
  assert.match(page, /Apply the database changes/)
  const download = await admin.download(app, `/maintenance/backup/${backupName}`) // the cookie's Path must cover the download
  assert.equal(download.status, 200)
  assert.equal(download.body.toString(), 'not really gzip')
  assert.equal(download.headers['content-type'], 'application/gzip')

  // A stranger who knows the addresses and the forms' fields gets nothing.
  assert.equal((await stranger.download(app, `/maintenance/backup/${backupName}`)).status, 403)
  assert.equal((await stranger.download(app, '/maintenance/backup/akrogon-20260101T000000000Z-0.0.1.ndjson.gz')).status, 403)
  assert.equal((await admin.download(app, '/maintenance/backup/akrogon-20260101T000000000Z-0.0.1.ndjson.gz')).status, 404) // only the pinned one
  assert.equal((await admin.download(app, '/maintenance/backup/..%2f..%2fconfig.json')).status, 404)
  const before = readFileSync(stateFile(app), 'utf8')
  const forms = (await admin.get(app, '/maintenance')).text.split('<form').slice(1)
  for (const form of forms) {
    const button = form.match(/<button[^>]*>([^<]*)<\/button>/)?.[1]
    const hidden = [...form.matchAll(/<input type="hidden" name="([^"]*)"(?: value="([^"]*)")?/g)].map((m) => [m[1], (m[2] ?? '').replaceAll('&quot;', '"').replaceAll('&amp;', '&')])
    const body = hidden.map(([name, value]) => `--x\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`).join('') + '--x--\r\n'
    for (const who of [stranger, new Browser()]) {
      const response = await who.post(app, '/maintenance', body, pilot)
      assert.doesNotMatch(response.text, /Apply|finished/, button)
      assert.notEqual(response.status, 0)
    }
  }
  assert.equal(readFileSync(stateFile(app), 'utf8'), before, 'the stranger changed nothing')
  assert.ok(exists(codeFile(app)))
  assert.equal(JSON.parse(readFileSync(stateFile(app), 'utf8')).state, 'prepared')
})

test('a new code ends every earlier session, and the code and the state go when maintenance ends by itself', async () => {
  mark(app, { state: 'failed' })
  const admin = new Browser()
  await admin.submit(app, '/maintenance', 'Open', { code })
  assert.match((await admin.get(app, '/maintenance')).text, /Migration1_secretname/)
  writeFileSync(codeFile(app), 'c'.repeat(32) + '\n', { mode: 0o600 })
  assert.doesNotMatch((await admin.get(app, '/maintenance')).text, /Migration1_secretname/)
  // Stale `preparing`: nothing was changed, so the next request lets the site back in and removes the files.
  mark(app, { state: 'preparing', heartbeat: old() })
  assert.equal((await app.request('GET', '/')).status, 200)
  assert.ok(!exists(stateFile(app)) && !exists(codeFile(app)))
  assert.doesNotMatch((await admin.get(app, '/maintenance')).text, /Migration1_secretname/)
})

test('a migration whose process stopped becomes failed, and a damaged file keeps the site closed', async () => {
  mark(app, { state: 'migrating', heartbeat: old(), migration: 'Migration2_x' })
  assert.equal((await app.request('GET', '/')).status, 503)
  assert.deepEqual([readState(app).state, readState(app).failure, readState(app).migration], ['failed', 'STOPPED', 'Migration2_x'])
  mark(app, { state: 'migrating' }) // a live heartbeat stays as it is
  assert.equal((await app.request('GET', '/')).status, 503)
  assert.equal(readState(app).state, 'migrating')
  writeFileSync(stateFile(app), '{ not json')
  for (const url of ['/', '/pilot']) assert.equal((await app.request('GET', url)).status, 503)
  assert.equal((await tick()).status, 200)
  assert.equal(JSON.parse((await tick()).text).maintenance, true)
})

test('the failed page names the change, offers the backup and the restore, and says what is lost', async () => {
  fakeBackup(app)
  mark(app, { state: 'failed', backup: backupName })
  const admin = new Browser()
  await admin.submit(app, '/maintenance', 'Open', { code })
  const text = (await admin.get(app, '/maintenance')).text
  assert.match(text, /Migration1_secretname/)
  assert.match(text, new RegExp(`/maintenance/backup/${backupName}`))
  assert.match(text, /data-restore-here/)
  assert.match(text, /Everything recorded after [^<]* is lost/)
  assert.match(text, />Restore the backup</)
  assert.doesNotMatch(text, /Apply the database changes/) // no retry
  assert.equal(mode(codeFile(app)), 0o600)
  assert.doesNotMatch(app.log(), new RegExp(code))
  clear(app)
})

test('an action of another page, posted to /maintenance while the site is closed, does not run', async () => {
  clear(app)
  rmSync(path.join(app.shared, 'update-check.json'), { force: true }) // an earlier tick may have written it
  const pilotPage = (await app.request('GET', '/pilot', pilot)).text
  const probe = pilotPage.match(/data-check="4"[^]*?\$ACTION_ID_([0-9a-f]+)/)?.[1]
  const check = actionId(app.home, 'src/app/(members)/updates/actions.ts', 'checkNow') // the Updates page needs the database to say who may see it; the id is in the build
  assert.ok(probe && check, 'the actions were found')
  // The control: with the site open, the probe (it redirects) answers with its redirect, so the same answer missing below means it did not run.
  const control = await new Browser().post(app, '/pilot', '[]', { ...pilot, 'next-action': probe, 'content-type': 'text/plain;charset=UTF-8' })
  assert.ok(control.headers['x-action-redirect'], 'the probe runs on its own page while the site is open')
  mark(app, { state: 'prepared' })
  const admin = new Browser()
  await admin.submit(app, '/maintenance', 'Open', { code })
  for (const [id, body] of [[probe, '[]'], [check, '[]']]) {
    for (const who of [new Browser(), admin]) { // the second has the maintenance session, and both carry the pilot's own secret
      const response = await who.post(app, '/maintenance', body, { ...pilot, 'next-action': id, 'content-type': 'text/plain;charset=UTF-8' })
      assert.equal(response.headers['x-action-redirect'], undefined, `action ${id} did not run`)
      assert.ok(!exists(path.join(app.shared, 'update-check.json')), `action ${id} did not run`)
    }
  }
  clear(app)
})

test('going back is refused while the database cannot be reached and the attempt is alive, and allowed once nobody has beaten it for 90 seconds', async () => {
  const pointerFile = path.join(app.home, 'current.txt')
  writeFileSync(pointerFile, '0.0.7')
  try {
    mark(app, { state: 'prepared', from: '0.0.6', to: '0.0.7' })
    const admin = new Browser()
    await admin.submit(app, '/maintenance', 'Open', { code })
    const goBack = await admin.form(app, '/maintenance', 'Go back to version 0.0.6')
    assert.match((await admin.post(app, '/maintenance', goBack)).text, /database cannot be reached/)
    assert.equal(readFileSync(pointerFile, 'utf8'), '0.0.7')
    assert.ok(exists(stateFile(app)))
    mark(app, { state: 'prepared', from: '0.0.6', to: '0.0.7', heartbeat: new Date(Date.now() - 120_000).toISOString() })
    await admin.post(app, '/maintenance', goBack)
    assert.equal(readFileSync(pointerFile, 'utf8'), '0.0.6')
    assert.ok(!exists(stateFile(app)) && !exists(codeFile(app)))
  } finally { rmSync(pointerFile, { force: true }); clear(app) }
})

// A backup reads what each migration creates by calling its up() without a database (src/platform/db/dump.ts). One that runs SQL itself cannot be read.
test('every migration only collects its SQL with addSql', () => {
  const root = path.join(import.meta.dirname, '..', 'src', 'migrations')
  const files = ['mysql', 'postgres'].flatMap((family) => readdirSync(path.join(root, family)).filter((name) => name.endsWith('.ts')).map((name) => path.join(root, family, name)))
  assert.ok(files.length >= 6)
  for (const file of files) assert.doesNotMatch(readFileSync(file, 'utf8'), /\bexecute\(|getEntityManager|\.driver\b/, file)
})

test('the status address follows a run for the person with the code, says only a phase and a count, and tells everyone else "look again"', async () => {
  const status = (who, at) => who.get(app, `/maintenance/status?at=${at}`).then((r) => JSON.parse(r.text))
  mark(app, { state: 'migrating', completed: ['M1', 'M2'], migration: 'Migration1_secretname' })
  const admin = new Browser(), stranger = new Browser()
  await admin.submit(app, '/maintenance', 'Open', { code })
  assert.deepEqual(await status(stranger, 'migrating'), { done: true, phase: 'Moving on to the next step…' }, 'a stranger learns nothing, not even that a run is going')
  const running = await status(admin, 'migrating')
  assert.deepEqual(running, { phase: 'Applying the database changes. 2 finished.' })
  assert.doesNotMatch(JSON.stringify(running), /Migration1_secretname|M1/)
  assert.equal((await status(admin, 'preparing')).done, true, 'the page was drawn in another state: it should be drawn again')
  assert.equal((await status(admin, 'nonsense')).done, true)
  mark(app, { state: 'migrating', heartbeat: old() })
  assert.equal((await status(admin, 'migrating')).done, true, 'a stopped run is no longer followed')
  clear(app)
  assert.equal((await status(admin, 'migrating')).done, true, 'maintenance ended')
})

test('a stranger gets the same words and the same retry-after in every state, on the visitors\' page and before the code', async () => {
  const seen = new Set()
  for (const state of ['preparing', 'prepared', 'migrating', 'failed']) {
    mark(app, { state, heartbeat: new Date().toISOString() })
    for (const url of ['/', '/maintenance']) {
      const response = await app.request('GET', url)
      assert.equal(response.status, url === '/' ? 503 : 200, `${state} ${url}`)
      if (url === '/') assert.equal(response.headers['retry-after'], '900')
      seen.add(`${url}|${response.text.replace(/<link[^>]*>/g, '').replace(/id="[^"]*"/g, '')}`)
    }
  }
  assert.equal(seen.size, 2, 'one page for / and one for /maintenance, whatever the state')
  clear(app)
})
