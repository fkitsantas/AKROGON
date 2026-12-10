// Updates from a fake download site, with real signed releases. Needs a release in dist/.
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import { chmodSync, cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { after, before, test as nodeTest } from 'node:test'
import { secret, startApp, tickSecret } from './support/app.mjs'
import { connect } from './support/backups.mjs'
import { ownDatabase } from './support/sign-in.mjs'
import { tmpFolder } from './support/tmp.mjs'

// The pilot secret opens the Updates page only when the database can say that nobody is Administrator, so these tests need a database
// (see tests/database.test.mjs): each run makes one of its own on the first server.
const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
const test = (name, fn) => nodeTest(name, databases.length ? {} : { skip: 'TEST_DATABASES is not set' }, fn)

const { version: current } = JSON.parse(readFileSync(path.join(import.meta.dirname, '../package.json'), 'utf8'))
const next = '99.0.0'
let database, own
const ours = generateKeyPairSync('ed25519'), theirs = generateKeyPairSync('ed25519')
const work = tmpFolder('akrogon-updates-')
const hang = path.join(work, 'hang.cjs')
const loader = path.join(import.meta.dirname, 'support/host-loader.cjs')
const files = new Map()
// `redirect`: [path prefix, address to send it to]; the target counts the requests it gets.
let redirect = null
const asked = []
const target = http.createServer((req, res) => { asked.push(req.url); res.writeHead(200); res.end('elsewhere') })
const site = http.createServer((req, res) => {
  if (redirect && req.url.startsWith(redirect[0])) { res.writeHead(302, { location: redirect[1] + req.url }); return res.end() }
  const body = files.get(req.url); res.writeHead(body ? 200 : 404); res.end(body)
})
let url, good, broken, hollow, errors

const trustOurKey = (home) => {
  const release = existsSync(path.join(home, 'server.js')) ? home : path.join(home, 'releases', current)
  writeFileSync(path.join(release, 'release-key.pem'), ours.publicKey.export({ type: 'spki', format: 'pem' }))
}
function makeZip(name, version, change = () => {}) {
  const folder = path.join(work, name), release = path.join(folder, 'akrogon/releases', version)
  cpSync(path.join(import.meta.dirname, '../dist/akrogon/releases', current), release, { recursive: true })
  const file = path.join(release, 'package.json')
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), version }))
  change(release)
  execFileSync('zip', ['-qr', '../' + name + '.zip', 'akrogon'], { cwd: folder })
  return readFileSync(path.join(work, name + '.zip'))
}
function publish(zip, { channel = 'stable', key = ours.privateKey, serve = zip, version = next, ...more } = {}) {
  const signed = JSON.stringify({ version, channel, sha256: createHash('sha256').update(zip).digest('hex'), size: zip.length, node: '22.17.0', migrations: [], notes: 'Better things.', released: '2026-12-07', ...more })
  files.clear()
  files.set('/latest/download/latest.json', JSON.stringify({ signed, signature: sign(null, Buffer.from(signed), key).toString('base64') }))
  files.set(`/download/v${version}/akrogon-${version}.zip`, serve)
}
// The database changes are applied first: while any wait, the page offers them before an update (and an update would close the site).
let migrated = false
const start = async (options = {}) => {
  const app = await startApp({ database, prepare: trustOurKey, ...options, settings: { updates: { url, ...options.updates }, ...options.settings } })
  if (database && !migrated) { assert.equal((await app.act(1)).status, 200); migrated = true }
  return app
}
const health = async (app) => JSON.parse((await app.request('GET', '/api/health')).text)
const page = async (app) => (await app.request('GET', '/updates', { 'x-akrogon-pilot': secret })).text
const tick = (app) => app.request('POST', '/api/internal/tick', { 'x-akrogon-tick': tickSecret })
const state = (app) => { try { return JSON.parse(readFileSync(path.join(app.home, 'update.json'), 'utf8')) } catch { return null } }
// The launcher records the result just after the answer has left.
async function accepted(app) {
  for (let i = 0; i < 400 && state(app).state !== 'done'; i++) await new Promise((r) => setTimeout(r, 50))
  assert.equal(state(app).state, 'done')
}

// Sends a form as a browser without JavaScript does, with the hidden fields that Next puts in it.
async function submit(app, button, extra = {}, headers = { 'x-akrogon-pilot': secret }) {
  const form = (await page(app)).split('<form').find((part) => part.includes(`>${button}</button>`))
  assert.ok(form, `no form with the button ${button}`)
  const unescape = (s) => s.replaceAll('&quot;', '"').replaceAll('&amp;', '&')
  const fields = [...form.matchAll(/<input type="hidden" name="([^"]*)"(?: value="([^"]*)")?/g)].map((m) => [unescape(m[1]), unescape(m[2] ?? '')])
  const body = [...fields, ...Object.entries(extra)].map(([name, value]) => `--x\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`).join('') + '--x--\r\n'
  return app.request('POST', '/updates', { ...headers, origin: 'http://lodge.test', 'content-type': 'multipart/form-data; boundary=x' }, body)
}

before(async () => {
  if (databases.length) { own = await ownDatabase(databases[0], 'updates'); database = own.database }
  writeFileSync(hang, "require('node:http').Server.prototype.listen = function () { setInterval(() => {}, 1000) }")
  await new Promise((resolve) => site.listen(0, '127.0.0.1', resolve))
  await new Promise((resolve) => target.listen(0, '127.0.0.1', resolve))
  url = `http://127.0.0.1:${site.address().port}`
  good = makeZip('good', next)
  broken = makeZip('broken', next, (release) => writeFileSync(path.join(release, 'server.js'), "throw new Error('broken release')"))
  errors = makeZip('errors', next, (release) => writeFileSync(path.join(release, 'server.js'), "require('node:http').createServer((q, r) => { r.statusCode = 500; r.end() }).listen(1)"))
  hollow = makeZip('hollow', next, (release) => rmSync(path.join(release, 'server.js')))
})
after(async () => { site.close(); target.close(); rmSync(work, { recursive: true, force: true }); await own?.drop() })

test('an Administrator checks, updates and gets the new version', async () => {
  publish(good)
  let app = await start()
  try {
    await submit(app, 'Check for updates')
    assert.match(await page(app), /Akrogon (<!-- -->)?99\.0\.0(<!-- -->)? is ready/)
    await submit(app, 'Update now')
    assert.equal(state(app).state, 'pending')
    assert.equal((await health(app)).version, current) // the old process keeps running until the host restarts it
    assert.equal(state(app).state, 'pending')
    await app.stop({ keep: true })
    app = await start({ base: app.base })
    assert.equal((await app.request('GET', '/')).status, 200) // any page is proof enough
    assert.equal((await health(app)).version, next)
    await accepted(app)
    assert.deepEqual(readdirSync(path.join(app.home, 'releases')).sort(), [current, next].sort())
    assert.ok(existsSync(path.join(app.shared, 'config.json')))
  } finally { await app.stop() }
})

test('a version that cannot start is replaced by the previous one', async () => {
  publish(broken)
  let app = await start()
  try {
    await submit(app, 'Check for updates')
    await submit(app, 'Update now')
    await app.stop({ keep: true })
    await assert.rejects(start({ base: app.base }), /broken release/)
    app = await start({ base: app.base })
    assert.equal((await health(app)).version, current)
    assert.match(await page(app), /did not work on this site, so the previous version was put back/)
  } finally { await app.stop() }
})

test('a version that answers only with errors is replaced by the previous one', async () => {
  publish(errors)
  let app = await start()
  try {
    await submit(app, 'Check for updates')
    await submit(app, 'Update now')
    await app.stop({ keep: true })
    await assert.rejects(start({ base: app.base }), /answered only with errors/)
    assert.ok(existsSync(path.join(app.home, 'tmp/restart.txt')))
    app = await start({ base: app.base })
    assert.equal((await health(app)).version, current)
  } finally { await app.stop() }
})

test('a version that finds no list of web addresses in the configuration is replaced by the previous one', async () => {
  publish(good)
  let app = await start()
  try {
    await submit(app, 'Check for updates')
    await submit(app, 'Update now')
    await app.stop({ keep: true })
    // An installed copy updating itself into this version: its configuration has no "hosts" yet.
    await assert.rejects(start({ base: app.base, settings: { hosts: undefined } }), /answered only with errors/)
    assert.equal(state(app).state, 'failed')
    assert.ok(existsSync(path.join(app.home, 'tmp/restart.txt')))
    // Back on the previous version, which asks nothing of the configuration (here it is the same code, so the helper gives it the list again).
    app = await start({ base: app.base })
    assert.equal(readFileSync(path.join(app.home, 'current.txt'), 'utf8'), current)
  } finally { await app.stop() }
})

test('a version that cannot read the keys is replaced by the previous one, and the log shows nothing of them', async () => {
  publish(good)
  const app = await start()
  try {
    await submit(app, 'Check for updates')
    await submit(app, 'Update now')
    await app.stop({ keep: true })
    writeFileSync(path.join(app.shared, 'keys.json'), 'SECRETKEY')
    await assert.rejects(start({ base: app.base }), (error) => /answered only with errors/.test(error.message) && /keys.json is not valid JSON/.test(error.message) && !error.message.includes('SECRETKEY'))
    assert.equal(state(app).state, 'failed')
    assert.equal(readFileSync(path.join(app.shared, 'keys.json'), 'utf8'), 'SECRETKEY')
  } finally { await app.stop() }
})

test('visitors cannot undo an update by causing errors', async () => {
  publish(errors)
  let app = await start()
  try {
    await submit(app, 'Check for updates')
    await submit(app, 'Update now')
    await app.stop({ keep: true })
    app = await start({ base: app.base, ready: 500 })
    for (let i = 0; i < 15; i++) assert.equal((await app.request('POST', '/api/health?x')).status, 500)
    await new Promise((r) => setTimeout(r, 200))
    assert.equal(state(app).state, 'pending')
  } finally { await app.stop() }
})

// The watchdog waits 45 seconds. These copies of the launcher wait 2.
const impatient = (home) => { trustOurKey(home); for (const file of [path.join(home, 'app.js'), path.join(home, 'releases', current, 'launcher.js')]) writeFileSync(file, readFileSync(file, 'utf8').replace('45_000', '2_000')) }
for (const [name, code] of [
  ['listens but never answers', "require('node:http').createServer(() => {}).listen(1)"],
  ['never listens', 'setInterval(() => {}, 1000)'],
  ['blocks its process', "require('node:http').createServer(() => { for (;;); }).listen(1)"],
]) test(`a version that ${name} is stopped and replaced`, async () => {
  publish(makeZip('stuck', next, (release) => writeFileSync(path.join(release, 'server.js'), code)))
  let app = await start({ prepare: impatient })
  try {
    await submit(app, 'Check for updates')
    await submit(app, 'Update now')
    await app.stop({ keep: true })
    const stuck = spawnSync(process.execPath, ['-r', loader, path.join(app.home, 'app.js')], { timeout: 20_000, env: { PATH: process.env.PATH, TEST_SOCKET: path.join(app.base, 't') } })
    assert.equal(stuck.signal, 'SIGKILL')
    assert.equal(stuck.error, undefined, 'it stopped by itself')
    assert.equal(state(app).reason, 'did not answer')
    app = await start({ base: app.base })
    assert.equal((await health(app)).version, current)
  } finally { await app.stop() }
})

test('a healthy version is accepted without visitors, although several copies start at once', async () => {
  publish(good)
  const app = await start()
  const copies = []
  try {
    await submit(app, 'Check for updates')
    await submit(app, 'Update now')
    await app.stop({ keep: true })
    for (let i = 0; i < 6; i++) copies.push(spawn(process.execPath, ['-r', loader, path.join(app.home, 'app.js')], { stdio: 'ignore', env: { PATH: process.env.PATH, TEST_SOCKET: path.join(app.base, `c${i}`) } }))
    await accepted(app)
    assert.equal(readFileSync(path.join(app.home, 'current.txt'), 'utf8'), next)
    // The same when three others were first, a moment ago.
    writeFileSync(path.join(app.home, 'update.json'), JSON.stringify({ ...state(app), state: 'pending', starts: 3, firstStart: Date.now() }))
    copies.push(spawn(process.execPath, ['-r', loader, path.join(app.home, 'app.js')], { stdio: 'ignore', env: { PATH: process.env.PATH, TEST_SOCKET: path.join(app.base, 'c9') } }))
    await accepted(app)
  } finally { for (const copy of copies) copy.kill('SIGKILL'); await app.stop() }
})

test('an update also replaces the launcher', async () => {
  publish(good)
  const app = await start({ prepare: (home) => { trustOurKey(home); writeFileSync(path.join(home, 'app.js'), '// old\n' + readFileSync(path.join(home, 'app.js'), 'utf8')) } })
  try {
    await submit(app, 'Check for updates')
    await submit(app, 'Update now')
    assert.equal(readFileSync(path.join(app.home, 'app.js'), 'utf8'), readFileSync(path.join(app.home, 'releases', current, 'launcher.js'), 'utf8'))
  } finally { await app.stop() }
})

test('a second press cannot damage the version just installed, and a full disk does not stop the app', async () => {
  publish(good)
  let app = await start({ slot: true })
  try {
    await submit(app, 'Check for updates')
    await submit(app, 'Update now')
    assert.match((await submit(app, 'Update now')).text, /waiting for the app to restart/)
    assert.ok(existsSync(path.join(app.home, 'releases', next, 'server.js')))
    await app.stop({ keep: true })
    chmodSync(app.home, 0o500) // nothing can be written beside the launcher
    app = await start({ slot: true, base: app.base })
    assert.equal((await health(app)).version, next)
    chmodSync(app.home, 0o700)
    await health(app)
    await accepted(app)
  } finally { chmodSync(app.home, 0o700); await app.stop() }
})

test('a deploy slot installs automatically, and goes back to the slot after repeated failed starts', async () => {
  publish(good)
  let app = await start({ slot: true, updates: { automatic: true } })
  try {
    await tick(app)
    assert.equal(state(app).state, 'pending')
    assert.equal(state(app).from, null)
    await app.stop({ keep: true })
    // The host stops it before it can answer.
    for (let i = 1; i <= 2; i++) {
      spawnSync(process.execPath, ['-r', hang, path.join(app.home, 'app.cjs')], { timeout: 300, killSignal: 'SIGKILL', env: { PATH: process.env.PATH } })
      assert.equal(state(app).starts, i)
    }
    writeFileSync(path.join(app.home, 'update.json'), JSON.stringify({ ...state(app), firstStart: Date.now() - 61_000 }))
    app = await start({ slot: true, base: app.base, updates: { automatic: true } })
    assert.equal((await health(app)).version, current)
    assert.equal(state(app).state, 'failed')
    rmSync(path.join(app.shared, 'update-check.json'))
    await tick(app) // the same version is not tried again by itself
    assert.equal(state(app).state, 'failed')
  } finally { await app.stop() }
})

// The whole update of a release that changes the database, with a backup and maintenance, is in tests/maintenance-database.test.mjs.
test('an automatic update of a release that changes the database makes no maintenance behind it when the database cannot be backed up', async () => {
  publish(good, { migrations: ['Migration20990101000000_new'] })
  const app = await start({ updates: { automatic: true } })
  assert.equal((await app.act(1)).status, 200) // tables exist, so a backup is needed (an empty database needs none)
  const holder = await connect(database) // holds the lock a backup needs, so none can be made
  try {
    await (database.server === 'postgres' ? holder.query('select pg_advisory_lock(4711001)') : holder.query("select get_lock(left(concat('akrogon:', database()), 64), 0)"))
    await tick(app)
    assert.equal(state(app), null)
    assert.match((await submit(app, 'Update now')).text, /already being made/) // another run holds the lock, so there can be no backup
    assert.equal(state(app), null)
    assert.ok(!existsSync(path.join(app.shared, 'maintenance.json')), 'a refused update leaves no maintenance behind')
    assert.deepEqual(readdirSync(path.join(app.home, 'releases')), [current])
  } finally { await holder.end(); await app.stop() }
})

test('altered, unsigned, older and unsuitable releases are refused', async () => {
  publish(good)
  const app = await start()
  try {
    const altered = Buffer.from(good); altered[1000] ^= 1
    await submit(app, 'Check for updates')
    for (const [options, message] of [
      [{ serve: altered }, /damaged or altered/],
      [{ serve: Buffer.concat([good, good]) }, /larger than expected/],
      [{ key: theirs.privateKey }, /not signed by the Akrogon project/],
      [{ channel: 'preview' }, /not signed by the Akrogon project/],
      [{ node: '99.0.0' }, /needs a newer Node.js/],
      [{ size: 1e15 }, /not enough free disk space/],
      [{ version: '98.0.0' }, /available version has changed/],
      [{ version: '0.0.1' }, /available version has changed/],
    ]) {
      publish(good, options)
      assert.match((await submit(app, 'Update now')).text, message)
    }
    publish(hollow)
    assert.match((await submit(app, 'Update now')).text, /damaged or altered/)
    files.clear()
    assert.match((await submit(app, 'Update now')).text, /available version has changed/)
    assert.equal(state(app), null)
    assert.deepEqual(readdirSync(path.join(app.home, 'releases')), [current])

    publish(good)
    await submit(app, 'Update now', {}, {}) // not signed in
    assert.equal(state(app), null)
    publish(good, { version: '0.0.1' })
    await submit(app, 'Check for updates')
    assert.match(await page(app), /Akrogon is up to date/)
  } finally { await app.stop() }
})

test('a redirect from the download site is refused, and its target is never asked', async () => {
  publish(good)
  const app = await start()
  try {
    const elsewhere = `http://127.0.0.1:${target.address().port}`
    for (const [prefix, button] of [['/latest/', 'Check for updates'], ['/download/', 'Update now']]) {
      if (button === 'Update now') await submit(app, 'Check for updates') // the list is served; only the zip is redirected
      redirect = [prefix, elsewhere]
      assert.match((await submit(app, button)).text, /sent the request somewhere else/)
      assert.deepEqual(asked, [])
      redirect = null
    }
    assert.equal(state(app), null)
    assert.deepEqual(readdirSync(path.join(app.home, 'releases')), [current])
  } finally { redirect = null; await app.stop() }
})

test('updates can be switched off', async () => {
  publish(good)
  const app = await start({ updates: { channel: 'off', automatic: true } })
  try {
    await tick(app)
    assert.equal(state(app), null)
    assert.ok(!existsSync(path.join(app.shared, 'update-check.json')))
    assert.match(await page(app), /switched off/)
  } finally { await app.stop() }
})
