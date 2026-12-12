// Updates and migrations in maintenance mode, with real processes and real databases: needs a built release and TEST_DATABASES
// (see tests/database.test.mjs). Each test gets a database of its own, so this file can run beside the others.
//
// The "old release" is the release under test with the last migration or two taken back out of the database, as an earlier copy would
// have it; the "new release" is the same build under the version number 99.0.0.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { startApp, tickSecret } from './support/app.mjs'
import { backupAction, backupsFolder, connect, killBackup, lockHolder, readBackup, sleep, waitForData } from './support/backups.mjs'
import { Browser, codeFile, mark, mode, readState, stateFile } from './support/maintenance.mjs'
import { downgradeOffices, downgradeSignIn } from './support/offices-down.mjs'
import { accepted, current, next, patchRelease, pointer, submit, updateJson, updateSite } from './support/update-site.mjs'

const failpoint = path.join(import.meta.dirname, 'support/failpoint.cjs')
const loader = path.join(import.meta.dirname, 'support/host-loader.cjs')
const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('maintenance database tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const migrationNames = readdirSync('src/migrations/mysql').filter((f) => /^Migration.*\.ts$/.test(f)).map((f) => f.slice(0, -3)).sort()
const [jobs, settingsAudit] = ['_jobs', '_lodge_settings_audit'].map((end) => migrationNames.find((n) => n.endsWith(end))) // the two the tests take back out
const site = updateSite()
const aged = (state) => ({ ...state, heartbeat: new Date(Date.now() - 120_000).toISOString() }) // what a stopped process leaves: nobody has beaten for two minutes
before(() => site.open())
after(() => site.close())

// The servers run side by side: each has its own databases, and the file would take too long one after another.
describe('maintenance mode', { concurrency: 1 }, () => { for (const server of databases) describe(`maintenance on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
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
  // Takes the newest migrations back out of the database, as a copy that has not been updated yet would have it. A real older copy lacks every
  // migration after the ones it lacks, so the offices and sign-in migrations (newer than jobs) always go too, newest first.
  async function takeOut(d, count) {
    const run = (sql) => d.db.query(sql)
    await downgradeOffices(run, postgres)
    await downgradeSignIn(run, postgres)
    const out = [[jobs, ['jobs']], [settingsAudit, ['audit_entries', 'lodge_settings']]].slice(0, count)
    if (!postgres) await d.db.query('set foreign_key_checks = 0')
    for (const [name, names] of out) {
      for (const table of names) await d.db.query(`drop table if exists ${table}${postgres ? ' cascade' : ''}`)
      await d.db.query(`delete from mikro_orm_migrations where name = ${postgres ? '$1' : '?'}`, [name])
    }
  }
  const start = (d, options = {}) => startApp({ database: d.config, prepare: site.trustOurKey, ...options, settings: { ...options.settings, updates: { url: site.url, ...options.settings?.updates } } })
  // An installed copy on the old schema, with a record in it, and a new release published that changes the database.
  async function oldCopy({ pending = 1, zip = site.makeZip('good', next), options = {} } = {}) {
    const d = await newDatabase()
    let app = await start(d, options)
    try { // a failure here must not leave the app running: its process would keep the whole file from ending
      assert.equal((await app.act(1)).status, 200) // an empty database needs no backup: the pilot button applies everything
      assert.equal((await app.act(2)).status, 200) // a record to lose
      assert.ok(!existsSync(stateFile(app)) && !existsSync(codeFile(app)), 'a run that went well leaves nothing behind')
      await takeOut(d, pending)
      site.publish(zip, { migrations: ['Migration20990101000000_new'] })
      await submit(app, 'Check for updates')
    } catch (error) { await app.stop(); throw error }
    return { d, app }
  }
  const restart = async (d, app, options = {}) => { await app.stop({ keep: true }); return start(d, { ...options, base: app.base }) }
  const health = async (app) => JSON.parse((await app.request('GET', '/api/health')).text)
  const admin_ = async (app) => { const b = new Browser(); await b.submit(app, '/maintenance', 'Open', { code: readFileSync(codeFile(app), 'utf8').trim() }); return b }
  const apply = (b, app) => b.submit(app, '/maintenance', 'Apply the database changes')
  const tick = (app) => app.request('POST', '/api/internal/tick', { 'x-akrogon-tick': tickSecret })
  const ageHeartbeat = (app) => writeFileSync(stateFile(app), JSON.stringify(aged(readState(app))), { mode: 0o600 })
  const pendingNow = async (app) => (await app.report()).database.pendingMigrations

  // The newest migration, made to fail after its first statement (so a MySQL-family server is left half done), or to run for 25 seconds first.
  const failing = () => site.makeZip('failing', next, (release) => patchRelease(release, postgres
    ? [['create index "jobs_status_run_at_index" on "jobs"', 'create index "jobs_status_run_at_index" on "no_such_table"']]
    : [['alter table `jobs` add index `jobs_status_run_at_index`', 'alter table `no_such_table` add index `jobs_status_run_at_index`']]))
  const slow = () => site.makeZip('slow', next, (release) => patchRelease(release, postgres
    ? [['\'create table "jobs" (', '\'select pg_sleep(25)\'),this.addSql(\'create table "jobs" (']]
    : [['"create table `jobs` (', '"select sleep(25)"),this.addSql("create table `jobs` (']]))
  // Starts the new release and signs in, as the Administrator does after the update.
  async function updated(d, app, options) {
    await submit(app, 'Update now')
    const marker = readState(app)
    app = await restart(d, app, options)
    await accepted(app)
    return { app, marker, b: await admin_(app) }
  }
  const noSuchTable = async (d) => { // everything a re-run of the failed migration would need, so a re-run could only succeed if something ran it
    await d.db.query(`drop table if exists jobs`)
    await d.db.query('create table no_such_table (status int, run_at int)')
  }
  const wait = async (check, what) => { for (let i = 0; i < 1200; i++) { const v = await check(); if (v) return v; await sleep(25) } throw new Error('gave up after 30 s waiting for ' + what) }

  test('an update that changes the database: checked backup, maintenance, then the changes, then the site is back', async () => {
    let { d, app } = await oldCopy()
    try {
      const response = await submit(app, 'Update now') // the old release makes the backup, while its tables match the database
      assert.doesNotMatch(response.text, /could not be installed|already running/)
      const marker = readState(app)
      assert.deepEqual([marker.state, marker.from, marker.to, marker.migration], ['prepared', current, next, null])
      assert.equal(marker.applied.length, migrationNames.indexOf(jobs), 'the backup saw the schema as it was (the migrations before the jobs one)')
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
      assert.match(shown, /ready for the database changes/)
      assert.match(shown, new RegExp(`/maintenance/backup/${marker.backup}`))
      assert.equal(mode(stateFile(app)), 0o600)

      assert.equal((await b.download(app, `/maintenance/backup/${marker.backup}`)).status, 200) // recorded in the history, which must not stop the changes being applied
      const done = await apply(b, app)
      assert.doesNotMatch(done.text, /did not work/)
      assert.ok((await tables(d)).includes('jobs'), done.text.slice(0, 1500) + JSON.stringify(readState(app)) + app.log().slice(-1500))
      assert.ok(!existsSync(stateFile(app)) && !existsSync(codeFile(app)), 'maintenance ended: the state and the code are gone')
      assert.equal((await app.request('GET', '/')).status, 200)
      assert.equal(updateJson(app).state, 'done')
      assert.ok(existsSync(path.join(backupsFolder(app), marker.backup)), 'the backup stays')
      assert.deepEqual(await pendingNow(app), [])
      // The history: the first tables (pilot access), the update that was started (by the old release), and the changes applied on the maintenance page.
      const history = await d.db.query("select action, actor_kind, actor_name, record_type, record_id, result from audit_entries order by created_at, id")
      assert.deepEqual(history.map((e) => [e.action, e.actor_kind, e.record_type, e.record_id]), [
        ['database.applied', 'pilot-administrator', 'migration', migrationNames.at(-1)],
        ['update.started', 'pilot-administrator', 'release', next],
        ['backup.downloaded', 'maintenance-code', 'backup', marker.backup],
        ['database.applied', 'maintenance-code', 'migration', migrationNames.at(-1)], // the newest of the ones taken out: the entry names the last applied
      ])
      assert.equal(history[3].actor_name, 'Maintenance code')
      assert.deepEqual(history.map((e) => e.result), ['success', 'started', 'success', 'success'], 'an update that has started has not succeeded')
    } finally { await app.stop() }
  })

  const restoredBy = async (d) => (await d.db.query("select actor_name from audit_entries where action = 'backup.restored'")).map((r) => r.actor_name)
  const appliedCount = async (d) => (await d.db.query('select name from mikro_orm_migrations')).length

  // Owner's decision (10 December 2026, #171): like a code-first Entity Framework app, a failed change undoes itself. On MariaDB and MySQL that is
  // the checked backup made just before; on PostgreSQL the batch is one transaction, and the same path then puts the same backup back.
  test('a migration that fails is rolled back by itself: data and tables as before, the previous release back, the site open, one history entry, and nothing runs it again', async () => {
    let { d, app } = await oldCopy({ zip: failing() })
    try {
      let b, marker
      ;({ app, marker, b } = await updated(d, app))
      const result = await apply(b, app)
      assert.match(result.text, /rolled back/i)
      assert.match(result.text, /nothing was lost/i)
      assert.ok(!existsSync(stateFile(app)) && !existsSync(codeFile(app)), 'maintenance ended')
      assert.equal(pointer(app), current, 'the previous release is back')
      assert.equal(updateJson(app).state, 'failed', 'and the schedule never installs it again')
      assert.ok(existsSync(path.join(app.home, 'tmp/restart.txt')))
      assert.ok(!(await tables(d)).includes('jobs'), 'the half-done migration is gone')
      assert.equal(await appliedCount(d), marker.applied.length, 'the list of applied migrations is the one the backup saw')
      assert.deepEqual(await restoredBy(d), ['Maintenance code'])
      assert.equal((await app.request('GET', '/')).status, 200, 'the site is open')
      assert.doesNotMatch(app.log(), /Rollback failed/)
      // Nothing may run the migration again: a re-run could only succeed now.
      await noSuchTable(d)
      for (let i = 0; i < 2; i++) assert.equal((await tick(app)).text.includes('"apply"'), false) // the schedule does not try it either
      assert.ok(!(await tables(d)).includes('jobs'), 'nothing ran')
      app = await restart(d, app) // the host starts the previous release
      assert.equal((await health(app)).version, current)
      assert.ok((await d.db.query('select count(*) as n from pilot_events')).some((r) => Number(r.n) >= 1), 'the records are back')
    } finally { await app.stop() }
  })

  const withFailpoint = (spec, more = {}) => ({ preload: [failpoint], env: { FAILPOINT: JSON.stringify({ file: 'maintenance.json', action: 'kill', ...spec }), ...more } })
  const dies = async (app, work) => { await work().catch(() => {}); await wait(() => app.exited(), 'the process to die') }

  test('a process killed during a migration leaves a failed state and a free lock, and nothing runs the migration again', async () => {
    let { d, app } = await oldCopy({ zip: slow() })
    try {
      let b
      ;({ app, b } = await updated(d, app))
      const again = await b.form(app, '/maintenance', 'Apply the database changes')
      const running = b.post(app, '/maintenance', again).catch(() => null)
      await wait(() => readState(app)?.state === 'migrating' && readState(app).migration === jobs, 'the migration to start')
      await sleep(500) // inside the sleeping statement
      await app.stop({ keep: true }); await running
      // The database server only notices a dead client when its statement ends. Ending it releases the lock, which is what a real stop does.
      if (await lockHolder(d.db) !== undefined) await killBackup(d.db)
      await wait(async () => (await lockHolder(d.db)) === undefined, 'the lock to be free')
      ageHeartbeat(app)
      app = await start(d, { base: app.base })
      assert.equal((await app.request('GET', '/')).status, 503)
      assert.deepEqual([readState(app).state, readState(app).failure, readState(app).migration], ['failed', 'STOPPED', jobs])
      b = await admin_(app)
      const frozen = readFileSync(stateFile(app), 'utf8')
      await b.post(app, '/maintenance', again)
      assert.equal(readFileSync(stateFile(app), 'utf8'), frozen)
      assert.ok(!(await tables(d)).includes('jobs'), 'nothing ran again')
    } finally { await app.stop() }
  })

  test('a process killed between two migrations is failed too, and the second never starts', async () => {
    let { d, app } = await oldCopy({ pending: 2 })
    try {
      let b
      ;({ app, b } = await updated(d, app, withFailpoint({ match: { migration: jobs, completedLength: 1 }, when: 'before' })))
      const again = await b.form(app, '/maintenance', 'Apply the database changes')
      await dies(app, () => b.post(app, '/maintenance', again))
      assert.deepEqual([readState(app).migration, readState(app).completed], [settingsAudit, [settingsAudit]])
      assert.ok((await tables(d)).includes('audit_entries') && !(await tables(d)).includes('jobs'), 'the first is applied, the second never began')
      ageHeartbeat(app)
      app = await start(d, { base: app.base })
      assert.equal((await app.request('GET', '/')).status, 503)
      assert.equal(readState(app).state, 'failed')
      await b.post(app, '/maintenance', again).catch(() => {})
      b = await admin_(app)
      await b.post(app, '/maintenance', again)
      assert.ok(!(await tables(d)).includes('jobs'), 'the second migration is not run: any killed update ends in a restore')
    } finally { await app.stop() }
  })

  test('a rollback that cannot finish leaves the site closed on /maintenance exactly as before, with the way back', async () => {
    let { d, app } = await oldCopy({ zip: failing() })
    try {
      let b, marker
      ;({ app, marker, b } = await updated(d, app, withFailpoint({ match: { state: 'restoring' }, when: 'before' }))) // the process dies as the rollback begins
      const again = await b.form(app, '/maintenance', 'Apply the database changes')
      await dies(app, () => b.post(app, '/maintenance', again))
      assert.deepEqual([readState(app).state, readState(app).migration, readState(app).backup], ['failed', jobs, marker.backup])
      app = await start(d, { base: app.base })
      assert.equal((await app.request('GET', '/')).status, 503)
      b = await admin_(app)
      assert.match((await b.get(app, '/maintenance')).text, /Restore the backup/)
      assert.equal(pointer(app), next, 'the previous release is not back until the restore finishes')
      assert.deepEqual(await restoredBy(d), [])
    } finally { await app.stop() }
  })

  // Every state write of an update, killed just before and just after it is put in place.
  for (const [name, spec, outcome] of [
    ['before the maintenance file exists', { match: { state: 'preparing' }, when: 'before' }, 'clears'],
    ['just after the maintenance file exists', { match: { state: 'preparing' }, when: 'after' }, 'clears'],
    ['before the backup is recorded', { match: { state: 'preparing' }, skip: 1, when: 'before' }, 'clears'],
    ['after the backup is recorded', { match: { state: 'preparing' }, skip: 1, when: 'after' }, 'clears'],
    ['before the file says prepared', { match: { state: 'prepared' }, when: 'before' }, 'clears'],
    ['after the file says prepared', { match: { state: 'prepared' }, when: 'after' }, 'clears'],
    ['before the update is recorded', { file: 'update.json', when: 'before' }, 'clears'],
    ['after the update is recorded', { file: 'update.json', when: 'after' }, 'clears'],
    ['before the pointer is switched', { file: 'current.txt', skip: 1, when: 'before' }, 'clears'],
    ['after the pointer is switched', { file: 'current.txt', skip: 1, when: 'after' }, 'goes on'],
  ]) test(`the old release killed ${name} leaves a state a person can leave`, async () => {
    let { d, app } = await oldCopy()
    try {
      app = await restart(d, app, withFailpoint(spec))
      await dies(app, () => submit(app, 'Update now'))
      app = await start(d, { base: app.base })
      if (outcome === 'goes on') { // the new release is what starts now, and it is in maintenance, waiting
        assert.equal(pointer(app), next)
        assert.equal(readState(app).state, 'prepared')
        await accepted(app)
        await apply(await admin_(app), app)
        assert.ok((await tables(d)).includes('jobs'))
        return
      }
      if (existsSync(stateFile(app))) { assert.equal((await app.request('GET', '/')).status, 503, 'closed while the dead run might still be alive'); ageHeartbeat(app) }
      assert.equal((await app.request('GET', '/')).status, 200, 'the site opens by itself once the dead run is recognised')
      assert.ok(!existsSync(stateFile(app)))
      const orphan = existsSync(codeFile(app)) ? (await new Browser().submit(app, '/maintenance', 'Open', { code: readFileSync(codeFile(app), 'utf8').trim() }).catch(() => ({ status: 0 }))).text : ''
      assert.doesNotMatch(orphan ?? '', /Apply the database changes/, 'a code without a state gives no access')
      assert.ok([null, current].includes(pointer(app)), 'the launcher is still on the old release')
      assert.ok(!(await tables(d)).includes('jobs'), 'the database was not touched')
      assert.equal(readState(app), null)
      // The folder that stops two downloads at once is stale after 15 minutes, which is what a killed run leaves.
      const lock = path.join(app.home, 'releases', '.incoming')
      if (existsSync(lock)) utimesSync(lock, new Date(Date.now() - 20 * 60_000), new Date(Date.now() - 20 * 60_000))
      await submit(app, 'Check for updates')
      await submit(app, 'Update now') // and a retry works
      assert.equal(readState(app)?.state, 'prepared')
    } finally { await app.stop() }
  })

  test('a full disk stops an update before anything changes, and stops the first migration before it starts', async () => {
    let { d, app } = await oldCopy()
    try {
      for (const [more, what] of [
        [withFailpoint({ action: 'ENOSPC', match: { state: 'preparing' } }), 'the maintenance file'],
        [{ preload: [failpoint], env: { FULL_BACKUP_DISK: '1' } }, 'the backup'],
      ]) {
        app = await restart(d, app, more)
        assert.match((await submit(app, 'Update now')).text, /not enough free disk space/, what)
        assert.ok(!existsSync(stateFile(app)), `${what}: no maintenance file is left`)
        assert.equal(updateJson(app), null)
        assert.deepEqual(readdirSync(path.join(app.home, 'releases')).filter((name) => name !== '.incoming'), [current])
        assert.ok(!(await tables(d)).includes('jobs'))
        assert.equal((await app.request('GET', '/')).status, 200)
      }
      // The new release cannot write `migrating`: refused, nothing runs, and the marker still says prepared.
      app = await restart(d, app)
      let b
      ;({ app, b } = await updated(d, app, withFailpoint({ action: 'ENOSPC', match: { state: 'migrating' } })))
      const before = readFileSync(stateFile(app), 'utf8')
      assert.match((await apply(b, app)).text, /not enough free disk space/)
      assert.equal(readFileSync(stateFile(app), 'utf8'), before)
      assert.ok(!(await tables(d)).includes('jobs'))
      app = await restart(d, app) // the disk has room again
      await apply(await admin_(app), app)
      assert.ok((await tables(d)).includes('jobs'))
      assert.ok(!existsSync(stateFile(app)))
    } finally { await app.stop() }
  })

  test('a new version that never answers is replaced by the old one, which lets the site back in with the database untouched', async () => {
    const hang = site.makeZip('hang', next, (release) => writeFileSync(path.join(release, 'server.js'), "require('node:http').createServer(() => {}).listen(1)"))
    const impatient = (home) => { site.trustOurKey(home); for (const file of [path.join(home, 'app.js'), path.join(home, 'releases', current, 'launcher.js')]) writeFileSync(file, readFileSync(file, 'utf8').replace('45_000', '2_000')) }
    let { d, app } = await oldCopy({ zip: hang, options: { prepare: impatient } })
    try {
      await submit(app, 'Update now')
      const marker = readState(app)
      await app.stop({ keep: true })
      const stuck = spawnSync(process.execPath, ['-r', loader, path.join(app.home, 'app.js')], { timeout: 20_000, env: { PATH: process.env.PATH, TEST_SOCKET: path.join(app.base, 't') } })
      assert.equal(stuck.signal, 'SIGKILL')
      assert.equal(updateJson(app).reason, 'did not answer')
      assert.equal(pointer(app), current)
      app = await start(d, { base: app.base })
      assert.equal((await app.request('GET', '/')).status, 503, 'still closed until the old release is sure nothing was switched')
      ageHeartbeat(app)
      assert.equal((await app.request('GET', '/')).status, 200)
      assert.ok(!existsSync(stateFile(app)) && !existsSync(codeFile(app)))
      assert.ok(existsSync(path.join(backupsFolder(app), marker.backup)), 'the backup is kept')
      assert.ok(!(await tables(d)).includes('jobs'), 'the database was never touched')
    } finally { await app.stop() }
  })

  test('a copy without an update marker makes its own checked backup before it migrates (FTPS)', async () => {
    const d = await newDatabase()
    let app = await start(d)
    try {
      assert.equal((await app.act(1)).status, 200)
      await app.act(2)
      await takeOut(d, 2) // a database of an earlier release: two migrations are new to this release, and their tables do not exist
      app = await restart(d, app)
      assert.equal((await app.act(1)).status, 200) // the pilot button
      assert.deepEqual((await app.report()).database.pendingMigrations, [])
      assert.ok(!existsSync(stateFile(app)) && !existsSync(codeFile(app)))
      const [file] = readdirSync(backupsFolder(app))
      const backup = readBackup(path.join(backupsFolder(app), file))
      assert.ok(backup.hashMatches)
      assert.deepEqual(backup.header.migrations, migrationNames.filter((n) => n !== jobs && n !== settingsAudit && !n.endsWith('_sign_in') && !n.endsWith('_offices') && !n.endsWith('_installation_settings') && !n.endsWith('_bodies') && !n.endsWith('_shared_settings') && !n.endsWith('_files') && !n.includes('_members_') && !n.endsWith('_presence') && !n.endsWith('_audit_visible_rank') && !n.endsWith('_files_uploads') && !n.endsWith('_memberships_erased_at') && !n.endsWith('_passkeys') && !n.endsWith('_candidates') && !n.endsWith('_contacts') && !n.endsWith('_summons') && !n.endsWith('_mailboxes') && !n.endsWith('_mailbox_mail') && !n.endsWith('_mail_drafts') && !n.endsWith('_mail_safeguards') && !n.endsWith('_mail_revisions') && !n.endsWith('_mail_attachments') && !n.endsWith('_mail_delete') && !n.endsWith('_mail_lease') && !n.endsWith('_clearance') && !n.endsWith('_clearance_delivery') && !n.endsWith('_lodge_year') && !n.endsWith('_lodge_year_return') && !n.endsWith('_minutes') && !n.endsWith('_meetings') && !n.endsWith('_elect_tables') && !n.endsWith('_mail_client_grants')), 'it saw the database as it was before')
      assert.ok(backup.tables.pilot_events.rows.length >= 1 && !('jobs' in backup.tables) && !('audit_entries' in backup.tables))
      assert.equal(readdirSync(backupsFolder(app)).length, 1)
      assert.equal((await app.act(1)).status, 200) // nothing pending: no second backup, no maintenance
      assert.equal(readdirSync(backupsFolder(app)).length, 1)
    } finally { await app.stop() }
  })

  test('a copy killed while it makes its own backup is not left closed, and no migration ran', async () => {
    const d = await newDatabase()
    let app = await start(d)
    try {
      assert.equal((await app.act(1)).status, 200)
      if (postgres) await d.db.query("insert into pilot_events (id, kind, process_id, detail, created_at) select gen_random_uuid(), 'bulk', 'p', jsonb_build_object('p', repeat('x', 1000)), now() from generate_series(1, 60000)")
      else for (let i = 0; i < 60000; i += 500) await d.db.query('insert into pilot_events (id, kind, process_id, detail, created_at) values ' + Array.from({ length: 500 }, () => `('${randomUUID()}', 'bulk', 'p', '{"p":"${'x'.repeat(1000)}"}', '2026-01-02 03:04:05.678')`).join(','))
      await takeOut(d, 1)
      const running = app.act(1).catch(() => null)
      await waitForData(backupsFolder(app))
      assert.equal(readState(app).state, 'preparing')
      await app.stop({ keep: true }); await running
      if (await lockHolder(d.db) !== undefined) await killBackup(d.db)
      app = await start(d, { base: app.base })
      assert.equal((await app.request('GET', '/')).status, 503)
      ageHeartbeat(app)
      assert.equal((await app.request('GET', '/')).status, 200)
      assert.ok(!existsSync(stateFile(app)))
      assert.ok(!(await tables(d)).includes('jobs'))
      assert.equal((await app.act(1)).status, 200, 'and the button works again')
      assert.ok((await tables(d)).includes('jobs'))
      assert.ok(!readdirSync(backupsFolder(app)).some((name) => name.endsWith('.tmp')), 'the unfinished file is gone')
    } finally { await app.stop() }
  })

  test('the new release refuses to migrate until the launcher has accepted it', async () => {
    let { d, app } = await oldCopy({ zip: slow() })
    try {
      let b
      ;({ app, b } = await updated(d, app))
      const again = await b.form(app, '/maintenance', 'Apply the database changes')
      const pending = { ...updateJson(app), state: 'pending' }
      writeFileSync(path.join(app.home, 'update.json'), JSON.stringify(pending))
      assert.match((await b.post(app, '/maintenance', again)).text, /has not been accepted yet/)
      assert.equal(readState(app).state, 'prepared')
      assert.ok(!(await tables(d)).includes('jobs'))
      writeFileSync(path.join(app.home, 'update.json'), JSON.stringify({ ...pending, state: 'done' }))

      const running = b.post(app, '/maintenance', again).catch(() => null)
      await wait(() => readState(app)?.state === 'migrating', 'the migration to start')
      await app.stop({ keep: true }); await running
      if (await lockHolder(d.db) !== undefined) await killBackup(d.db)
    } finally { await app.stop() }
  })

  test('records written after the backup are noticed, a new backup fixes it, and cancelling puts the old release back', async () => {
    let { d, app } = await oldCopy()
    try {
      let b, marker
      ;({ app, marker, b } = await updated(d, app))
      const again = await b.form(app, '/maintenance', 'Apply the database changes')
      const newer = await b.form(app, '/maintenance', 'Make a new backup first')
      const cancel = await b.form(app, '/maintenance', `Go back to version ${current}`)
      // An entry in the history that is not about the update itself counts like any record (the ones about backups and the update are left out: see the first test).
      const entry = (action) => d.db.query(`insert into audit_entries (id, actor_kind, actor_name, action, record_type, record_id, result, created_at) values (${postgres ? 'gen_random_uuid()' : `'${randomUUID()}'`}, 'person', 'x', '${action}', 'lodge', '1', 'success', ${postgres ? 'now()' : "'2026-01-02 03:04:05.678'"})`)
      await entry('lodge.settings.update')
      assert.match((await b.post(app, '/maintenance', again)).text, /Records changed after the backup was made/)
      await d.db.query("delete from audit_entries where action = 'lodge.settings.update'")
      await d.db.query(postgres ? "insert into pilot_events (id, kind, process_id, detail, created_at) values (gen_random_uuid(), 'late', 'p', '{}', now())" : `insert into pilot_events (id, kind, process_id, detail, created_at) values ('${randomUUID()}', 'late', 'p', '{}', '2026-01-02 03:04:05.678')`)
      assert.match((await b.post(app, '/maintenance', again)).text, /Records changed after the backup was made/)
      assert.equal(readState(app).state, 'prepared')
      assert.ok(!(await tables(d)).includes('jobs'), 'nothing ran')
      await b.post(app, '/maintenance', newer)
      const second = readState(app)
      assert.notEqual(second.backup, marker.backup)
      assert.ok(readBackup(path.join(backupsFolder(app), second.backup)).tables.pilot_events.rows.some((r) => r.includes('late')))
      // Cancel: before any migration, the previous release comes back and the site opens.
      await b.post(app, '/maintenance', cancel)
      assert.equal(pointer(app), current)
      assert.equal(updateJson(app).state, 'failed')
      assert.ok(!existsSync(stateFile(app)) && !existsSync(codeFile(app)))
      assert.ok(existsSync(path.join(app.home, 'tmp/restart.txt')))
      app = await restart(d, app)
      assert.equal((await health(app)).version, current)
      assert.equal((await app.request('GET', '/')).status, 200)
    } finally { await app.stop() }
  })

  // The schedule installs a release that changes the database, then applies it from the tick of the new release (docs/deployment-strategy.md, "Automatic updates").
  const scheduledInstall = async (app) => {
    rmSync(path.join(app.shared, 'update-check.json')) // the check made just now would answer 'checked recently'
    assert.equal(JSON.parse((await tick(app)).text).update, 'installing')
    return readState(app)
  }
  // The first entry is the old copy's own setup (the pilot button applied everything on the empty database).
  const audited = async (d) => (await d.db.query("select action, actor_name from audit_entries where action in ('update.started', 'database.applied') order by created_at")).map((r) => `${r.action}:${r.actor_name}`)

  const auto = { settings: { updates: { automatic: true } } }
  test('an automatic update installs a release that changes the database and the tick applies it, as the schedule', async () => {
    let { d, app } = await oldCopy({ options: { settings: { updates: { automatic: true } } } })
    try {
      const marker = await scheduledInstall(app)
      assert.deepEqual([marker.state, marker.automatic, marker.to], ['prepared', true, next])
      assert.ok(marker.backup, 'a checked backup was made first')
      app = await restart(d, app, auto) // a real host keeps its config.json; the test's start writes a fresh one
      await accepted(app)
      const tickApplied = async () => { const r = JSON.parse((await tick(app)).text); return r.apply === 'applied' ? r : null }
      await wait(tickApplied, 'the tick to apply the changes')
      assert.ok((await tables(d)).includes('jobs'))
      assert.ok(!existsSync(stateFile(app)) && !existsSync(codeFile(app)), 'maintenance ended')
      assert.equal((await app.request('GET', '/')).status, 200)
      assert.deepEqual(await audited(d), ['database.applied:Pilot administrator', 'update.started:Scheduled update', 'database.applied:Scheduled update'])
    } finally { await app.stop() }
  })

  test('with the switch off the tick never applies a release that is waiting, and one a person started is left to the person', async () => {
    let { d, app } = await oldCopy({ options: { settings: { updates: { automatic: true } } } })
    try {
      await scheduledInstall(app)
      app = await restart(d, app, { settings: { updates: { automatic: false } } })
      await accepted(app)
      assert.equal(JSON.parse((await tick(app)).text).apply, undefined) // nothing for the schedule to do
      assert.equal(readState(app).state, 'prepared')
      assert.ok(!(await tables(d)).includes('jobs'), 'nothing ran')
    } finally { await app.stop() }
  })

  test('an automatic update whose migration fails is rolled back by the tick, as the schedule, and never tried again', async () => {
    let { d, app } = await oldCopy({ zip: failing(), options: { settings: { updates: { automatic: true } } } })
    try {
      const marker = await scheduledInstall(app)
      app = await restart(d, app, auto)
      await accepted(app)
      const answers = []
      await wait(async () => { answers.push(JSON.parse((await tick(app)).text).apply); return !existsSync(stateFile(app)) }, 'the tick to run the migration and roll it back')
      assert.ok(answers.includes('ROLLED_BACK'), 'the tick says so, by code only')
      assert.equal(pointer(app), current)
      assert.equal(updateJson(app).state, 'failed')
      assert.ok(!(await tables(d)).includes('jobs'))
      assert.equal(await appliedCount(d), marker.applied.length)
      assert.equal((await app.request('GET', '/')).status, 200)
      assert.deepEqual(await restoredBy(d), ['Scheduled update'])
      await noSuchTable(d) // everything a re-run would need: only a re-run could succeed now
      for (let i = 0; i < 3; i++) assert.equal(JSON.parse((await tick(app)).text).apply, undefined) // nothing for the schedule to do
      assert.ok(!existsSync(stateFile(app)))
      // A restore brings back the history as the backup held it, which was made before 'update.started' was written.
      assert.deepEqual(await audited(d), ['database.applied:Pilot administrator'])
    } finally { await app.stop() }
  })

  test('apply opens the site when nothing is left to apply, and leaves the marker of another process alone', async () => {
    const d = await newDatabase()
    const app = await start(d)
    try {
      assert.equal((await app.act(1)).status, 200)
      mark(app, { state: 'prepared', from: null, to: current, migration: null, failure: null }) // no pointer and no `from`: a run of this site itself
      assert.match((await apply(await admin_(app), app)).text, /already being done/)
      assert.equal(readState(app)?.state, 'prepared', 'the other process still has its marker')
      mark(app, { state: 'prepared', from: '0.0.5', to: current, migration: null, failure: null }) // an update was switched to
      await apply(await admin_(app), app)
      assert.equal(readState(app), null)
      assert.equal((await app.request('GET', '/')).status, 200)
    } finally { await app.stop() }
  })

  test('cancel and apply exclude each other: a cancel pressed while apply checks the backup is refused, and nothing is left half done', async () => {
    let { d, app } = await oldCopy()
    try {
      let b
      ;({ app, b } = await updated(d, app))
      const apply1 = await b.form(app, '/maintenance', 'Apply the database changes')
      const cancel = await b.form(app, '/maintenance', `Go back to version ${current}`)
      const running = b.post(app, '/maintenance', apply1)
      await wait(async () => (await lockHolder(d.db)) !== undefined, 'apply to hold the lock') // it holds it while it checks the backup, and then sleeps a second
      assert.equal(readState(app).state, 'prepared')
      const refused = await b.post(app, '/maintenance', cancel)
      assert.match(refused.text, /Another run holds the database/)
      await running
      assert.equal(pointer(app), next, 'the pointer did not move')
      assert.ok((await tables(d)).includes('jobs'), 'the migration ran')
      assert.ok(!existsSync(stateFile(app)) && !existsSync(codeFile(app)), 'and ended maintenance, which a cancel must not have done for it')
      assert.equal(updateJson(app).state, 'done')
    } finally { await app.stop() }
  })

  test('a process that was marked failed while it was frozen starts no further migration and does not reopen the site', async () => {
    const firstIsSlow = site.makeZip('slowfirst', next, (release) => patchRelease(release, postgres
      ? [['\'create table "audit_entries" (', '\'select pg_sleep(12)\'),this.addSql(\'create table "audit_entries" (']]
      : [['"create table `audit_entries` (', '"select sleep(12)"),this.addSql("create table `audit_entries` (']]))
    let { d, app } = await oldCopy({ pending: 2, zip: firstIsSlow })
    try {
      let b
      ;({ app, b } = await updated(d, app))
      const running = b.submit(app, '/maintenance', 'Apply the database changes').catch(() => null)
      await wait(() => readState(app)?.state === 'migrating' && readState(app).migration === settingsAudit, 'the first migration')
      // As if the process had been frozen for two minutes. The running process is not really frozen and beats every 5 seconds, so the
      // ageing is repeated if a beat came between it and the visit.
      for (let i = 0; i < 5 && readState(app).state !== 'failed'; i++) { ageHeartbeat(app); assert.equal((await app.request('GET', '/')).status, 503) }
      assert.deepEqual([readState(app).state, readState(app).failure], ['failed', 'STOPPED'])
      await running // it wakes up: the first migration ends, and it must go no further
      assert.ok(!(await tables(d)).includes('jobs'), 'the second migration never started')
      assert.equal(readState(app).state, 'failed')
      assert.equal((await app.request('GET', '/')).status, 503, 'the site stays closed')
      assert.ok(existsSync(codeFile(app)))
    } finally { await app.stop() }
  })

  test('a backup is refused when a table is missing that no pending migration creates, and when an applied migration made a table the models no longer name', async () => {
    const d = await newDatabase()
    let app = await start(d)
    try {
      assert.equal((await app.act(1)).status, 200)
      const files = () => readdirSync(backupsFolder(app)).length
      await takeOut(d, 2) // two migrations pending: their tables are legitimately missing
      assert.match((await backupAction(app)).text, /"made":"akrogon-/)
      const made = files()
      await d.db.query(`drop table if exists jobs`) // ... but jobs belongs to an applied migration: lost by accident, or dropped by a later migration
      await d.db.query(`insert into mikro_orm_migrations (name, executed_at) values (${postgres ? '$1' : '?'}, ${postgres ? 'now()' : 'now()'})`, [jobs])
      assert.match((await backupAction(app)).text, /not set up/)
      assert.equal(files(), made, 'no backup was written')
      // The models call the table something else now, and the database still holds the one an applied migration made.
      await app.stop({ keep: true })
      await d.db.query(postgres ? 'create table jobs (id uuid primary key)' : 'create table jobs (id varchar(36) primary key)')
      patchRelease(path.join(app.home, 'releases', current), [['tableName:"jobs"', 'tableName:"jobs_x"']])
      app = await start(d, { base: app.base })
      assert.match((await backupAction(app)).text, /no longer names/)
      assert.match(app.log(), /Backup failed: UNKNOWN_TABLE/)
      assert.equal(files(), made)
    } finally { await app.stop() }
  })
}) })
