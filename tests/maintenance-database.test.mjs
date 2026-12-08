// Updates and migrations in maintenance mode, with real processes and real databases: needs a built release and TEST_DATABASES
// (see tests/database.test.mjs). Each test gets a database of its own, so this file can run beside the others.
//
// The "old release" is the release under test with the last migration or two taken back out of the database, as a copy of 0.0.6 would
// have it; the "new release" is the same build under the version number 99.0.0.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chmodSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { startApp, tickSecret } from './support/app.mjs'
import { backupsFolder, connect, killBackup, lockHolder, readBackup, sleep, waitForData } from './support/backups.mjs'
import { Browser, code, codeFile, mode, readState, stateFile } from './support/maintenance.mjs'
import { accepted, current, next, patchRelease, pointer, submit, updateJson, updateSite } from './support/update-site.mjs'

const failpoint = path.join(import.meta.dirname, 'support/failpoint.cjs')
const loader = path.join(import.meta.dirname, 'support/host-loader.cjs')
const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('maintenance database tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const migrationNames = readdirSync('src/migrations/mysql').filter((f) => /^Migration.*\.ts$/.test(f)).map((f) => f.slice(0, -3)).sort()
const [jobs, settingsAudit] = [migrationNames.at(-1), migrationNames.at(-2)] // the two newest, which the tests take back out
const site = updateSite()
const aged = (state) => ({ ...state, heartbeat: new Date(Date.now() - 120_000).toISOString() }) // what a stopped process leaves: nobody has beaten for two minutes
before(() => site.open())
after(() => site.close())

for (const server of databases) describe(`maintenance on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, () => {
  const postgres = server.server === 'postgres'
  let admin
  const fresh = []
  before(async () => { admin = await connect(server) })
  after(async () => {
    for (const d of fresh) { await d.db.end().catch(() => {}); await admin.query(postgres ? `drop database if exists ${d.name} with (force)` : `drop database if exists ${d.name}`).catch(() => {}) }
    await admin.end()
  })

  async function newDatabase() {
    const name = `maint_${randomUUID().replaceAll('-', '').slice(0, 12)}`
    await admin.query(postgres ? `create database ${name}` : `create database ${name} character set utf8mb4 collate utf8mb4_bin`)
    const config = { server: server.server, url: new URL(`/${name}`, server.url).href }
    const d = { name, config, db: await connect(config) }
    fresh.push(d)
    return d
  }
  const tables = async (d) => (await d.db.query(postgres ? 'select table_name as name from information_schema.tables where table_schema = current_schema()' : 'select table_name as name from information_schema.tables where table_schema = database()')).map((r) => r.name ?? r.TABLE_NAME)
  // Takes the newest migrations back out of the database, as a copy that has not been updated yet would have it.
  async function takeOut(d, count) {
    const out = [[jobs, ['jobs']], [settingsAudit, ['audit_entries', 'lodge_settings']]].slice(0, count)
    if (!postgres) await d.db.query('set foreign_key_checks = 0')
    for (const [name, names] of out) {
      for (const table of names) await d.db.query(`drop table if exists ${table}${postgres ? ' cascade' : ''}`)
      await d.db.query(`delete from mikro_orm_migrations where name = ${postgres ? '$1' : '?'}`, [name])
    }
  }
  const start = (d, options = {}) => startApp({ database: d.config, prepare: site.trustOurKey, ...options, settings: { updates: { url: site.url }, ...options.settings } })
  // An installed copy on the old schema, with a record in it, and a new release published that changes the database.
  async function oldCopy({ pending = 1, zip = site.makeZip('good', next), options = {} } = {}) {
    const d = await newDatabase()
    let app = await start(d, options)
    assert.equal((await app.act(1)).status, 200) // an empty database needs no backup: the pilot button applies everything
    assert.equal((await app.act(2)).status, 200) // a record to lose
    assert.ok(!existsSync(stateFile(app)) && !existsSync(codeFile(app)), 'a run that went well leaves nothing behind')
    await takeOut(d, pending)
    site.publish(zip, { migrations: ['Migration20990101000000_new'] })
    await submit(app, 'Check for updates')
    return { d, app }
  }
  const restart = async (d, app, options = {}) => { await app.stop({ keep: true }); return start(d, { ...options, base: app.base }) }
  const health = async (app) => JSON.parse((await app.request('GET', '/api/health')).text)
  const admin_ = async (app) => { const b = new Browser(); await b.submit(app, '/maintenance', 'Open', { code: readFileSync(codeFile(app), 'utf8').trim() }); return b }
  const apply = (b, app) => b.submit(app, '/maintenance', 'Apply the database changes')
  const tick = (app) => app.request('POST', '/api/internal/tick', { 'x-akrogon-tick': tickSecret })
  const ageHeartbeat = (app) => writeFileSync(stateFile(app), JSON.stringify(aged(readState(app))), { mode: 0o600 })
  const pendingNow = async (app) => (await app.report()).database.pendingMigrations

  test('an update that changes the database: checked backup, maintenance, then the changes, then the site is back', async () => {
    let { d, app } = await oldCopy()
    try {
      const response = await submit(app, 'Update now') // the old release makes the backup, while its tables match the database
      assert.doesNotMatch(response.text, /could not be installed|already running/)
      const marker = readState(app)
      assert.deepEqual([marker.state, marker.from, marker.to, marker.migration], ['prepared', current, next, null])
      assert.equal(marker.applied.length, migrationNames.length - 1, 'the backup saw the schema as it was')
      assert.equal(mode(stateFile(app)), 0o600)
      assert.equal(mode(codeFile(app)), 0o600)
      assert.equal(updateJson(app).state, 'pending')
      const backup = readBackup(path.join(backupsFolder(app), marker.backup))
      assert.ok(backup.hashMatches)
      assert.deepEqual(backup.header.migrations, marker.applied)
      assert.ok(!('jobs' in backup.tables) && backup.tables.pilot_events.rows.length >= 1, 'the table that does not exist yet is left out, and the records are in')
      assert.equal((await app.request('GET', '/')).status, 503, 'the old process already closes the site')

      app = await restart(d, app) // the host starts the new release
      assert.equal((await health(app)).version, next)
      await accepted(app)
      assert.equal((await app.request('GET', '/', { 'x-akrogon-pilot': 'x' })).status, 503)
      assert.deepEqual(await pendingNow(app).catch(() => 'closed'), 'closed') // the report is behind the same gate
      const b = await admin_(app)
      const shown = (await b.get(app, '/maintenance')).text
      assert.match(shown, /Ready to apply the database changes/)
      assert.match(shown, new RegExp(`/maintenance/backup/${marker.backup}`))
      assert.equal(mode(stateFile(app)), 0o600)

      const done = await apply(b, app)
      assert.doesNotMatch(done.text, /did not work/)
      assert.ok((await tables(d)).includes('jobs'), done.text.slice(0, 1500) + JSON.stringify(readState(app)) + app.log().slice(-1500))
      assert.ok(!existsSync(stateFile(app)) && !existsSync(codeFile(app)), 'maintenance ended: the state and the code are gone')
      assert.equal((await app.request('GET', '/')).status, 200)
      assert.equal(updateJson(app).state, 'done')
      assert.ok(existsSync(path.join(backupsFolder(app), marker.backup)), 'the backup stays')
      assert.deepEqual(await pendingNow(app), [])
    } finally { await app.stop() }
  })
})
