// Restoring from inside the app, with real processes and real databases: needs a built release and TEST_DATABASES (see
// tests/database.test.mjs). Each test gets a database of its own. The way out of `failed` (docs/deployment-strategy.md, "Upgrades"), with
// processes killed at every point of the restore, and restoring a chosen backup on a healthy site.
//
// The "old release" is the release under test with the newest migration taken back out of the database, as a copy of 0.0.6 would have it;
// the "new release" is the same build under the version number 99.0.0, with its newest migration made to fail.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { startApp } from './support/app.mjs'
import { auth, backupAction, backupsFolder, connect, listed, readBackup, sleep } from './support/backups.mjs'
import { Browser, codeFile, readState, stateFile } from './support/maintenance.mjs'
import { accepted, current, next, patchRelease, pointer, submit, updateJson, updateSite } from './support/update-site.mjs'
import { downgradeBodies, downgradePresence } from './support/offices-down.mjs'

const failpoint = path.join(import.meta.dirname, 'support/failpoint.cjs')
const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('recovery database tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const migrationNames = readdirSync('src/migrations/mysql').filter((f) => /^Migration.*\.ts$/.test(f)).map((f) => f.slice(0, -3)).sort()
const jobs = migrationNames.find((n) => n.endsWith('_jobs'))
const signIn = migrationNames.find((n) => n.endsWith('_sign_in')) // newer than jobs: a copy that has not got jobs has not got this either
const offices = migrationNames.find((n) => n.endsWith('_offices')) // newer than sign-in
const look = migrationNames.find((n) => n.endsWith('_installation_settings')) // newer than offices
const bodies = migrationNames.find((n) => n.endsWith('_bodies')) // newer than the look
const files = migrationNames.find((n) => n.endsWith('_files')) // newer than the bodies
const shared = migrationNames.find((n) => n.endsWith('_shared_settings')) // newer than the files
const members = migrationNames.filter((n) => n.includes('_members_')) // newer than the shared settings
const meetings = migrationNames.find((n) => n.endsWith('_meetings')) // newer than the members ones (downgradeBodies takes it out after the elect one)
const elect = migrationNames.find((n) => n.endsWith('_elect_tables')) // newer than the meetings
const presence = migrationNames.find((n) => n.endsWith('_presence'))
const mailClientGrants = migrationNames.find((n) => n.endsWith('_mail_client_grants')) // the newest
const auditRank = migrationNames.find((n) => n.endsWith('_audit_visible_rank'))
const uploads = migrationNames.find((n) => n.endsWith('_files_uploads'))
const erased = migrationNames.find((n) => n.endsWith('_memberships_erased_at'))
const minutes = migrationNames.find((n) => n.endsWith('_minutes'))
const passkeys = migrationNames.find((n) => n.endsWith('_passkeys'))
const candidates = migrationNames.find((n) => n.endsWith('_candidates'))
const contacts = migrationNames.find((n) => n.endsWith('_contacts'))
const summons = migrationNames.find((n) => n.endsWith('_summons'))
const mailboxes = migrationNames.find((n) => n.endsWith('_mailboxes'))
const clearance = migrationNames.find((n) => n.endsWith('_clearance'))
const clearanceDelivery = migrationNames.find((n) => n.endsWith('_clearance_delivery'))
const mailboxMail = migrationNames.find((n) => n.endsWith('_mailbox_mail'))
const lodgeYear = migrationNames.find((n) => n.endsWith('_lodge_year'))
const lodgeYearReturn = migrationNames.find((n) => n.endsWith('_lodge_year_return'))
const mailDrafts = migrationNames.find((n) => n.endsWith('_mail_drafts'))
const mailSafeguards = migrationNames.find((n) => n.endsWith('_mail_safeguards'))
const mailRevisions = migrationNames.find((n) => n.endsWith('_mail_revisions'))
const mailAttachments = migrationNames.find((n) => n.endsWith('_mail_attachments'))
const mailDelete = migrationNames.find((n) => n.endsWith('_mail_delete'))
const mailLease = migrationNames.find((n) => n.endsWith('_mail_lease'))
const site = updateSite()
const aged = (state) => ({ ...state, heartbeat: new Date(Date.now() - 120_000).toISOString() })
before(() => site.open())
after(() => site.close())

describe('restoring', { concurrency: 1 }, () => { for (const server of databases) describe(`restoring on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
  const postgres = server.server === 'postgres'
  let admin
  const fresh = []
  before(async () => { admin = await connect(server) })
  after(async () => {
    for (const d of fresh) { await d.db.end().catch(() => {}); await admin.query(postgres ? `drop database if exists ${d.name} with (force)` : `drop database if exists ${d.name}`).catch(() => {}) }
    await admin.end()
  })

  async function newDatabase() {
    const name = `recov_${randomUUID().replaceAll('-', '').slice(0, 12)}`
    await admin.query(postgres ? `create database ${name}` : `create database ${name} character set utf8mb4 collate utf8mb4_bin`)
    const config = { server: server.server, url: new URL(`/${name}`, server.url).href }
    const d = { name, config, db: await connect(config) }
    fresh.push(d)
    return d
  }
  const q = (name) => (postgres ? `"${name}"` : `\`${name}\``)
  const tables = async (d) => (await d.db.query(postgres ? 'select table_name as name from information_schema.tables where table_schema = current_schema()' : 'select table_name as name from information_schema.tables where table_schema = database()')).map((r) => r.name ?? r.TABLE_NAME)
  // Every row of every table, as text, except the migrations table, whose ids and times a rebuild makes again.
  async function contents(d) {
    const result = {}
    for (const t of (await tables(d)).sort()) {
      if (t === 'mikro_orm_migrations') { result[t] = (await d.db.query(`select name from ${t} order by name`)).map((r) => r.name); continue }
      // The restore's own entry in the history is the one row that the backup did not have (tests/history-database.test.mjs looks at it).
      result[t] = (await d.db.query(`select * from ${q(t)}${t === 'audit_entries' ? " where action <> 'backup.restored'" : ''}`)).map((r) => JSON.stringify(r)).sort()
    }
    return result
  }
  const takeOutJobs = async (d) => {
    await downgradePresence((sql) => d.db.query(sql), postgres) // the newest migration goes first
    await downgradeBodies((sql) => d.db.query(sql), postgres)
    for (const table of ['jobs', 'users', 'sign_in_challenges', 'sessions', 'sign_in_gate', 'offices', 'office_assignments', 'office_permissions', 'office_transfers', 'transfer_approvals', 'handover_items', 'office_tasks', 'invitations', 'transfer_groups', 'notices', 'installation_settings']) await d.db.query(`drop table if exists ${table}${postgres ? ' cascade' : ''}`)
    await d.db.query('alter table audit_entries drop column subject_office_id') // the offices migration is taken out too, so its column goes with it
    for (const name of [jobs, signIn, offices, look, bodies, files, shared, ...members, meetings, elect, auditRank, uploads, erased, minutes, passkeys, candidates, contacts, summons, mailboxes, clearance, clearanceDelivery, mailboxMail, lodgeYear, lodgeYearReturn, mailDrafts, mailSafeguards, mailRevisions, mailAttachments, mailDelete, mailLease, presence, mailClientGrants]) await d.db.query(`delete from mikro_orm_migrations where name = ${postgres ? '$1' : '?'}`, [name])
  }
  const addRecord = (d, kind) => d.db.query(postgres ? "insert into pilot_events (id, kind, process_id, detail, created_at) values (gen_random_uuid(), $1, 'p', '{}', now())" : "insert into pilot_events (id, kind, process_id, detail, created_at) values (uuid(), ?, 'p', '{}', now(3))", [kind])
  const kinds = async (d) => (await d.db.query('select kind from pilot_events')).map((r) => r.kind)

  const start = (d, options = {}) => startApp({ database: d.config, prepare: site.trustOurKey, ...options, settings: { ...options.settings, updates: { url: site.url, ...options.settings?.updates } } })
  const restart = async (d, app, options = {}) => { await app.stop({ keep: true }); return start(d, { ...options, base: app.base }) }
  const admin_ = async (app) => { const b = new Browser(); await b.submit(app, '/maintenance', 'Open', { code: readFileSync(codeFile(app), 'utf8').trim() }); return b }
  const ageHeartbeat = (app) => writeFileSync(stateFile(app), JSON.stringify(aged(readState(app))), { mode: 0o600 })
  const wait = async (check, what) => { for (let i = 0; i < 1200; i++) { const v = await check(); if (v) return v; await sleep(25) } throw new Error('gave up after 30 s waiting for ' + what) }
  const health = async (app) => JSON.parse((await app.request('GET', '/api/health')).text)
  const withFailpoint = (spec) => ({ preload: [failpoint], env: { FAILPOINT: JSON.stringify({ file: 'maintenance.json', action: 'kill', ...spec }) } })
  const dies = async (app, work) => { await work().catch(() => {}); await wait(() => app.exited(), 'the process to die') }

  // The newest migration, made to fail after its first statement (so a MySQL-family server is left half done).
  const failingPatch = postgres
    ? [['create index "jobs_status_run_at_index" on "jobs"', 'create index "jobs_status_run_at_index" on "no_such_table"']]
    : [['alter table `jobs` add index `jobs_status_run_at_index`', 'alter table `no_such_table` add index `jobs_status_run_at_index`']]

  // An installed copy on the old schema with records in it, a new release that fails, and the update pressed and accepted: the state `failed`.
  async function failedUpdate(options = {}) {
    const d = await newDatabase()
    let app = await start(d)
    assert.equal((await app.act(1)).status, 200)
    assert.equal((await app.act(2)).status, 200)
    await takeOutJobs(d)
    const before = await contents(d)
    site.publish(site.makeZip('failing', next, (release) => patchRelease(release, failingPatch)), { migrations: ['Migration20990101000000_new'] })
    await submit(app, 'Check for updates')
    await submit(app, 'Update now')
    const marker = readState(app)
    // Since #171 a failed apply rolls back by itself; the state these tests start from is a rollback that never began: the process dies as it starts.
    app = await restart(d, app, withFailpoint({ match: { state: 'restoring' }, when: 'before' }))
    await accepted(app)
    let b = await admin_(app)
    const applyBody = await b.form(app, '/maintenance', 'Apply the database changes')
    await dies(app, () => b.post(app, '/maintenance', applyBody))
    assert.equal(readState(app).state, 'failed')
    app = await start(d, { ...options, base: app.base })
    b = await admin_(app)
    return { d, app, b, marker, before, applyBody }
  }
  // What a restore must leave, whichever way it got there.
  async function assertRestored({ d, app, marker, before }) {
    assert.ok(!existsSync(stateFile(app)) && !existsSync(codeFile(app)), 'maintenance ended: the marker and the code are gone')
    assert.equal(pointer(app), current, 'the pointer is back on the old release')
    assert.deepEqual([updateJson(app).state, updateJson(app).reason, updateJson(app).to], ['failed', 'restored', next], 'the update is failed with its own reason, so it is not installed again')
    assert.deepEqual(await contents(d), before, 'every table is as the backup has it')
    const backup = readBackup(path.join(backupsFolder(app), marker.backup))
    for (const [name, table] of Object.entries(backup.tables)) assert.equal((await d.db.query(`select count(*) as n from ${q(name)}${name === 'audit_entries' ? " where action <> 'backup.restored'" : ''}`))[0].n.toString(), String(table.rows.length), name)
    assert.ok(existsSync(path.join(backupsFolder(app), marker.backup)), 'the backup is kept')
  }
  async function oldReleaseRuns(d, app) {
    app = await restart(d, app)
    assert.equal((await health(app)).version, current)
    assert.equal((await app.request('GET', '/')).status, 200)
    assert.ok(!(await tables(d)).includes('jobs'))
    assert.equal(updateJson(app).state, 'failed', 'the launcher did not touch it')
    return app
  }

  test('a failed update is restored from the page: every table as the backup, the old release running, and nothing recorded after the backup is kept', async () => {
    const f = await failedUpdate()
    let { app, b } = f
    try {
      await addRecord(f.d, 'after-the-backup')
      const page = (await b.get(app, '/maintenance')).text
      assert.match(page, /data-restore-here/)
      assert.match(page, /Everything recorded after [^<]* is lost/)
      assert.doesNotMatch(page, /comes in the next step/)
      assert.ok((await tables(f.d)).includes('jobs') || postgres, 'the failed migration left its half')
      const done = await b.submit(app, '/maintenance', 'Restore the backup')
      assert.doesNotMatch(done.text, /did not work/)
      await assertRestored(f)
      assert.ok(!(await kinds(f.d)).includes('after-the-backup'))
      assert.equal(existsSync(path.join(app.home, 'tmp', 'restart.txt')), true)
      // This process still runs the release that failed, until the host restarts it: it must not run the migration again.
      await app.act(1)
      assert.ok(!(await tables(f.d)).includes('jobs'), 'the failed migration was not run again by the old process')
      app = await oldReleaseRuns(f.d, app)
    } finally { await app.stop() }
  })

  // The process dies at a point of the restore; later the person presses "Run it again", and the end state is always the same.
  for (const [name, spec, state] of [
    ['when `restoring` is written, before anything is deleted', { match: { state: 'restoring' }, when: 'after' }, { loaded: false }],
    ['after the tables are dropped', { match: { 'restore.phase': 'dropped' }, when: 'after' }, { loaded: false, changed: true }],
    ['during the load', { match: { 'restore.phase': 'loading' }, when: 'after' }, { loaded: false, changed: true }],
    ['after the data is loaded', { match: { 'restore.phase': 'loaded' }, when: 'after' }, { loaded: true, changed: true }],
    ['after the pointer is moved', { file: 'current.txt', when: 'after' }, { loaded: true, changed: true }],
    ['before the marker is removed', { file: 'update.json', match: { state: 'failed' }, when: 'after' }, { loaded: true, changed: true }],
  ]) test(`a restore killed ${name} is offered "Run it again", and ends the same`, async () => {
    const f = await failedUpdate(withFailpoint(spec))
    let { app, b } = f
    try {
      await addRecord(f.d, 'after-the-backup')
      await dies(app, () => b.submit(app, '/maintenance', 'Restore the backup'))
      const killed = readState(f.app)
      assert.equal(killed.state, 'restoring')
      assert.equal(killed.restore.loaded, state.loaded)
      if (state.changed) assert.equal(killed.restore.changed, true)
      const sentinel = state.loaded ? 'after-the-load' : null
      if (sentinel) await addRecord(f.d, sentinel) // the load is over: a second run of the engine would remove it
      app = await start(f.d, { base: app.base })
      assert.equal((await app.request('GET', '/')).status, 503)
      b = await admin_(app)
      // Not offered while the run could still be alive, and nothing starts by itself: not a visitor, a tick, a restart.
      assert.doesNotMatch((await b.get(app, '/maintenance')).text, /Run it again/)
      assert.equal((await app.request('POST', '/api/internal/tick', { 'x-akrogon-tick': 'b'.repeat(64) })).status, 200)
      ageHeartbeat(app)
      await sleep(300)
      const stopped = (await b.get(app, '/maintenance')).text
      assert.match(stopped, /The restore stopped before it finished/)
      assert.match(stopped, /Run it again/)
      assert.equal(readState(app).state, 'restoring', 'a stale restore is not settled by a request')
      if (state.loaded) assert.match(stopped, /only the last steps are left/)
      const result = await b.submit(app, '/maintenance', 'Run it again')
      assert.doesNotMatch(result.text, /did not work/)
      assert.equal((await kinds(f.d)).includes('after-the-backup'), false)
      if (sentinel) {
        assert.ok((await kinds(f.d)).includes(sentinel), 'only the finish was repeated: the engine did not run again')
        await f.d.db.query(`delete from pilot_events where kind = ${postgres ? '$1' : '?'}`, [sentinel])
      }
      await assertRestored(f)
      app = await oldReleaseRuns(f.d, app)
    } finally { await app.stop() }
  })

  test('a restore killed while the lock is held by another connection: a later LOCKED does not reopen the site or go back to failed', async () => {
    const f = await failedUpdate(withFailpoint({ match: { 'restore.phase': 'loading' }, when: 'after' }))
    let { app, b } = f
    const other = await connect(f.d.config)
    try {
      await dies(app, () => b.submit(app, '/maintenance', 'Restore the backup'))
      assert.equal(readState(f.app).restore.changed, true)
      app = await start(f.d, { base: app.base })
      ageHeartbeat(app)
      b = await admin_(app)
      // Tables exist again (rebuilt before the load), so an open transaction on one of them makes the drop wait.
      await other.query(postgres ? 'begin' : 'start transaction')
      await other.query('select count(*) from pilot_events')
      const refused = await b.submit(app, '/maintenance', 'Run it again')
      assert.match(refused.text, /Something else is using the database/)
      const m = readState(app)
      assert.deepEqual([m.state, m.restore.changed, m.restore.active, m.restore.error], ['restoring', true, false, 'LOCKED'])
      assert.equal((await app.request('GET', '/')).status, 503)
      assert.match((await b.get(app, '/maintenance')).text, /may be empty or only partly built/)
      await other.query('rollback')
      await b.submit(app, '/maintenance', 'Run it again')
      await assertRestored(f)
    } finally { await other.end(); await app.stop() }
  })

  test('two presses at once, and a press with another button, run the restore once', async () => {
    const f = await failedUpdate()
    let { app, b } = f
    try {
      const body = await b.form(app, '/maintenance', 'Restore the backup')
      const results = await Promise.all([b.post(app, '/maintenance', body), b.post(app, '/maintenance', body), b.post(app, '/maintenance', f.applyBody)])
      assert.ok(results.some((r) => /Something is already being done/.test(r.text)), 'a second press is refused')
      assert.ok(results.some((r) => /cannot be done in the state/.test(r.text)), 'the other button is refused')
      await wait(() => !existsSync(stateFile(app)), 'the restore to finish')
      await assertRestored(f)
    } finally { await app.stop() }
  })

  test('access is refused without the maintenance code, and nothing is changed', async () => {
    const f = await failedUpdate()
    const { app, b } = f
    try {
      const body = await b.form(app, '/maintenance', 'Restore the backup')
      const frozen = readFileSync(stateFile(app), 'utf8')
      const stranger = new Browser()
      const response = await stranger.post(app, '/maintenance', body)
      assert.doesNotMatch(response.text, /Everything recorded after/)
      assert.equal(readFileSync(stateFile(app), 'utf8'), frozen)
      assert.ok((await tables(f.d)).includes('pilot_events'))
      assert.equal(pointer(app), next)
      const wrong = await stranger.post(app, '/maintenance', body, { cookie: 'akrogon_maintenance=1.deadbeef' })
      assert.doesNotMatch(wrong.text, /Everything recorded after/)
      assert.equal(readFileSync(stateFile(app), 'utf8'), frozen)
    } finally { await app.stop() }
  })

  test('a failed first installation has no backup: only Akrogon\'s own tables are removed, and only then', async () => {
    const d = await newDatabase()
    await d.db.query('create table other_software (id int)')
    const impatient = (home) => patchRelease(path.join(home, 'releases', current), failingPatch)
    let app = await start(d, { prepare: impatient })
    try {
      await app.act(1)
      const m = readState(app)
      assert.deepEqual([m.state, m.backup, m.applied], ['failed', null, []])
      const b = await admin_(app)
      const page = (await b.get(app, '/maintenance')).text
      assert.match(page, /Remove the Akrogon tables and start again/)
      assert.doesNotMatch(page, />Restore the backup</)
      assert.ok((await tables(d)).includes('pilot_events'))
      // Not offered, and refused when forced, when a migration had been applied before.
      const body = await b.form(app, '/maintenance', "Remove the Akrogon tables and start again")
      writeFileSync(stateFile(app), JSON.stringify({ ...m, applied: [migrationNames[0]] }), { mode: 0o600 })
      assert.doesNotMatch((await b.get(app, '/maintenance')).text, /start again/)
      assert.match((await b.post(app, '/maintenance', body)).text, /only possible for a first installation/)
      assert.ok((await tables(d)).includes('pilot_events'), 'nothing was removed')
      writeFileSync(stateFile(app), JSON.stringify({ ...m, backup: 'akrogon-20260101T000000000Z-0.0.6.ndjson.gz' }), { mode: 0o600 })
      assert.match((await b.post(app, '/maintenance', body)).text, /only possible for a first installation/)
      assert.ok((await tables(d)).includes('pilot_events'))
      writeFileSync(stateFile(app), JSON.stringify(m), { mode: 0o600 })

      await b.post(app, '/maintenance', body)
      assert.ok(!existsSync(stateFile(app)) && !existsSync(codeFile(app)))
      assert.deepEqual((await tables(d)).sort(), ['mikro_orm_migrations', 'other_software'])
      assert.equal((await d.db.query('select count(*) as n from mikro_orm_migrations'))[0].n.toString(), '0')
      assert.equal((await app.request('GET', '/')).status, 200)
    } finally { await app.stop() }
  })

  // Part 2: restoring a chosen backup on a healthy site.
  async function healthy(options = {}) {
    const d = await newDatabase()
    let app = await start(d)
    assert.equal((await app.act(1)).status, 200)
    assert.equal((await app.act(2)).status, 200)
    await backupAction(app) // the oldest: the one that gets restored
    const [oldName] = await listed(app), oldData = readFileSync(path.join(backupsFolder(app), oldName))
    await addRecord(d, 'later')
    await sleep(20); await backupAction(app) // only the newest is kept, so the older one goes
    writeFileSync(path.join(backupsFolder(app), oldName), oldData) // and is put back, as a backup the person still holds
    const files = (await listed(app)).sort()
    assert.equal(files.length, 2, "the next backup would prune the oldest, which is why the chosen one must be pinned")
    app = await restart(d, app, options)
    return { d, app }
  }
  const restoreForm = async (app, file, fields = { confirm: 'RESTORE' }, headers = auth) => {
    const html = (await app.request('GET', '/backups', auth)).text
    const form = html.split('<form').find((part) => part.includes(`name="file" value="${file}"`))
    if (!form) throw new Error('no restore form for ' + file)
    const unescape = (v) => v.replaceAll('&quot;', '"').replaceAll('&amp;', '&')
    const hidden = [...form.matchAll(/<input type="hidden" name="([^"]*)"(?: value="([^"]*)")?/g)].map((m) => [unescape(m[1]), unescape(m[2] ?? '')])
    const body = [...hidden, ...Object.entries(fields)].map(([name, value]) => `--x\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`).join('') + '--x--\r\n'
    return app.request('POST', '/backups', { ...headers, origin: 'http://lodge.test', 'content-type': 'multipart/form-data; boundary=x' }, body)
  }
  // The oldest backup is the one with the record `later` missing.
  const oldest = (app) => readdirSync(backupsFolder(app)).filter((n) => n.endsWith('.gz')).sort()[0]
  const hasLater = async (d) => (await kinds(d)).includes('later')

  test('restoring a chosen backup: a word to confirm, access checked, a fresh backup of the present first, then the data and the site open', async () => {
    let { d, app } = await healthy()
    try {
      const chosen = oldest(app)
      const names = readdirSync(backupsFolder(app))
      const before = await contents(d)
      assert.ok(await hasLater(d))
      assert.match((await restoreForm(app, chosen, { confirm: 'please' })).text, /word was not typed as shown/)
      assert.ok((await restoreForm(app, chosen, { confirm: 'RESTORE' }, {})).status >= 400, 'the action checks access itself')
      assert.ok(!existsSync(stateFile(app)) && deepNames(app, names), 'nothing started')
      assert.deepEqual(await contents(d), before)

      const response = await restoreForm(app, chosen, { confirm: ' restore ' })
      assert.doesNotMatch(response.text, /That did not work|The site is closed\.[^<]*<a href="\/maintenance"/)
      assert.ok(!existsSync(stateFile(app)) && !existsSync(codeFile(app)), 'the site is open again')
      assert.ok(!(await hasLater(d)), 'the data is the chosen backup')
      const now = readdirSync(backupsFolder(app))
      const made = now.filter((n) => !names.includes(n))
      assert.equal(made.length, 1, 'one fresh backup of the present state')
      assert.ok(now.includes(chosen), 'the chosen file was not pruned')
      assert.ok(readBackup(path.join(backupsFolder(app), made[0])).tables.pilot_events.rows.some((r) => r.includes('later')), 'the fresh backup has what was there')
      const page = (await app.request('GET', '/backups', auth)).text
      assert.match(page, new RegExp(`The last restore[^]*${chosen}[^]*${made[0]}`))
      assert.equal((await app.request('GET', '/')).status, 200)
    } finally { await app.stop() }
  })
  const deepNames = (app, names) => JSON.stringify(readdirSync(backupsFolder(app)).sort()) === JSON.stringify([...names].sort())

  test('restoring a chosen backup: if the fresh backup cannot be made, nothing is changed and the site opens', async () => {
    let { d, app } = await healthy({ preload: [failpoint], env: { FULL_BACKUP_DISK: '1' } })
    try {
      const chosen = oldest(app), names = readdirSync(backupsFolder(app)), before = await contents(d)
      const response = await restoreForm(app, chosen)
      assert.match(response.text, /not enough free disk space/)
      assert.ok(!existsSync(stateFile(app)) && !existsSync(codeFile(app)))
      assert.deepEqual(await contents(d), before)
      assert.ok(deepNames(app, names))
      assert.equal((await app.request('GET', '/')).status, 200)
    } finally { await app.stop() }
  })

  test('a restore of a chosen backup that dies after the drop leaves the site closed: run it again, or restore the fresh backup instead', async () => {
    let { d, app } = await healthy(withFailpoint({ match: { 'restore.phase': 'loading' }, when: 'after' }))
    try {
      const chosen = oldest(app), before = await contents(d)
      await dies(app, () => restoreForm(app, chosen))
      const m = readState(app)
      assert.deepEqual([m.state, m.backup, m.restore.chosen === chosen, !!m.restore.fresh, m.restore.changed], ['restoring', chosen, true, true, true])
      assert.ok(existsSync(path.join(backupsFolder(app), chosen)) && existsSync(path.join(backupsFolder(app), m.restore.fresh)), 'both files are pinned and still there')
      app = await start(d, { base: app.base })
      ageHeartbeat(app)
      const b = await admin_(app)
      const page = (await b.get(app, '/maintenance')).text
      assert.match(page, /Run it again/)
      assert.match(page, /Restore the backup made just before instead/)
      assert.match(page, new RegExp(`/maintenance/backup/${m.restore.fresh}`))
      await b.submit(app, '/maintenance', 'Restore the backup made just before instead')
      assert.ok(!existsSync(stateFile(app)))
      assert.deepEqual(await contents(d), before, 'the site is as it was before the restore began')
      assert.equal((await app.request('GET', '/')).status, 200)
    } finally { await app.stop() }
  })

  test('a backup from an older release restores that release, and its pending changes wait for the guarded path', async () => {
    const d = await newDatabase()
    let app = await start(d)
    try {
      assert.equal((await app.act(1)).status, 200)
      await takeOutJobs(d)
      app = await restart(d, app)
      await backupAction(app) // made by the release as it was: no `jobs` table
      const [old] = await listed(app)
      assert.equal((await app.act(1)).status, 200) // the guarded path: maintenance, its own backup (which replaces the first: one is kept, and it too holds the older schema), then the change
      assert.ok((await tables(d)).includes('jobs'))
      const [kept] = await listed(app)
      assert.notEqual(kept, old)
      await restoreForm(app, kept)
      assert.ok(!existsSync(stateFile(app)))
      assert.ok(!(await tables(d)).includes('jobs'), 'the older schema is back, and the change was not applied silently')
      const page = (await app.request('GET', '/backups', auth)).text.replaceAll('<!-- -->', '')
      assert.match(page, new RegExp(`${[jobs, signIn, offices, look, bodies, files, shared, ...members, meetings, elect, auditRank, uploads, erased, minutes, passkeys, candidates, contacts, summons, mailboxes, clearance, clearanceDelivery, mailboxMail, lodgeYear, lodgeYearReturn, mailDrafts, mailSafeguards, mailRevisions, mailAttachments, mailDelete, mailLease, presence, mailClientGrants].length} database changes are waiting`), page.match(/The last restore.*?<\/p>/s)?.[0])
      assert.deepEqual((await app.report()).database.pendingMigrations, [jobs, signIn, offices, look, bodies, files, shared, ...members, meetings, elect, auditRank, uploads, erased, minutes, passkeys, candidates, contacts, summons, mailboxes, clearance, clearanceDelivery, mailboxMail, lodgeYear, lodgeYearReturn, mailDrafts, mailSafeguards, mailRevisions, mailAttachments, mailDelete, mailLease, presence, mailClientGrants])
      assert.equal((await app.act(1)).status, 200)
      assert.ok((await tables(d)).includes('jobs'), 'applied only when a person pressed the pilot button')
    } finally { await app.stop() }
  })

  const cookieOf = (response) => [].concat(response.headers['set-cookie'] ?? []).filter((c) => c.startsWith('akrogon_maintenance='))

  test('pilot access gives no maintenance session for a run the person did not start: refused, wrong word, unknown file', async () => {
    let { d, app } = await healthy()
    try {
      const chosen = oldest(app)
      const responses = await Promise.all([
        restoreForm(app, chosen), restoreForm(app, chosen), // two people at once: one is refused
        restoreForm(app, chosen, { confirm: 'nope' }), // a wrong word
        app.request('POST', '/backups', { ...auth, origin: 'http://lodge.test', 'content-type': 'multipart/form-data; boundary=x' }, `--x\r\nContent-Disposition: form-data; name="file"\r\n\r\nakrogon-20200101T000000000Z-0.0.6.ndjson.gz\r\n--x\r\nContent-Disposition: form-data; name="confirm"\r\n\r\nRESTORE\r\n--x--\r\n`),
      ])
      for (const r of responses.filter(Boolean)) assert.deepEqual(cookieOf(r), [], 'only a restore that failed after its own marker exists may get a session')
      await wait(() => !existsSync(stateFile(app)), 'the restore that won to finish')
      assert.ok(!(await hasLater(d)))
    } finally { await app.stop() }
  })

  test('the person whose own restore failed after the first drop gets the maintenance session, and it opens /maintenance', async () => {
    let { app } = await healthy({ preload: [failpoint], env: { FAILPOINT: JSON.stringify({ file: 'maintenance.json', action: 'ENOSPC', match: { 'restore.phase': 'loading' } }) } })
    try {
      const response = await restoreForm(app, oldest(app))
      const [cookie] = cookieOf(response)
      assert.ok(cookie, 'a session for the restore this call started')
      assert.match(cookie, /HttpOnly/i); assert.match(cookie, /Path=\/maintenance/i)
      assert.doesNotMatch(response.text, new RegExp(readState(app).id), 'the attempt id is not sent to the browser')
      const b = new Browser(); b.remember(response.headers)
      assert.match((await b.get(app, '/maintenance')).text, /Restoring/)
    } finally { await app.stop() }
  })

  // A shared database: another program may hold a table with the name of one Akrogon's migrations create. It is never ours to drop.
  const foreignJobs = async (d) => {
    await d.db.query('create table jobs (id int, note varchar(20))')
    await d.db.query("insert into jobs (id, note) values (1, 'foreign'), (2, 'foreign')")
  }
  const foreignIntact = async (d) => {
    assert.deepEqual((await d.db.query('select id, note from jobs order by id')).map((r) => [Number(r.id), r.note]), [[1, 'foreign'], [2, 'foreign']], "the other program's rows are intact")
  }

  test('a first installation refuses a table another program already has, and the table and its rows survive', async () => {
    const d = await newDatabase()
    await foreignJobs(d)
    const app = await start(d)
    try {
      await app.act(1)
      await foreignIntact(d)
      assert.ok(!(await tables(d)).includes('pilot_events'), 'nothing of Akrogon was made')
      assert.ok(!existsSync(stateFile(app)) && !existsSync(codeFile(app)), 'the site is not left closed')
      assert.equal((await app.request('GET', '/')).status, 200)
    } finally { await app.stop() }
  })

  test('an update refuses a table another program already has, before anything is applied, and stays prepared', async () => {
    const d = await newDatabase()
    let app = await start(d)
    try {
      assert.equal((await app.act(1)).status, 200)
      await takeOutJobs(d)
      await foreignJobs(d)
      site.publish(site.makeZip('good', next), { migrations: ['Migration20990101000000_new'] })
      await submit(app, 'Check for updates')
      await submit(app, 'Update now')
      app = await restart(d, app)
      await accepted(app)
      const b = await admin_(app)
      const result = await b.submit(app, '/maintenance', 'Apply the database changes')
      assert.match(result.text, /empty database of its own/)
      assert.equal(readState(app).state, 'prepared')
      await foreignIntact(d)
    } finally { await app.stop() }
  })

  test('a chosen restore refuses a table a pending migration would create and another program has, and changes nothing', async () => {
    const { d, app } = await healthy()
    try {
      await takeOutJobs(d)
      await foreignJobs(d)
      const names = readdirSync(backupsFolder(app))
      const result = await restoreForm(app, oldest(app))
      assert.match(result.text, /empty database of its own/)
      await foreignIntact(d)
      assert.ok((await tables(d)).includes('pilot_events'))
      assert.ok(!existsSync(stateFile(app)) && deepNames(app, names), 'no marker, and no fresh backup was needed')
      assert.equal((await app.request('GET', '/')).status, 200)
    } finally { await app.stop() }
  })

  test('a database whose migrations table was lost but whose tables hold records is refused, and the records stay', async () => {
    const d = await newDatabase()
    const app = await start(d)
    try {
      assert.equal((await app.act(1)).status, 200)
      assert.equal((await app.act(2)).status, 200)
      const count = async () => String((await d.db.query('select count(*) as n from pilot_events'))[0].n)
      const records = await count()
      await d.db.query('drop table mikro_orm_migrations')
      await app.act(1)
      assert.equal(await count(), records)
      assert.ok((await tables(d)).includes('audit_entries'))
      assert.ok(!existsSync(stateFile(app)))
      if ((await tables(d)).includes('mikro_orm_migrations')) assert.equal(String((await d.db.query('select count(*) as n from mikro_orm_migrations'))[0].n), '0', 'no migration was run over the records and recorded')
    } finally { await app.stop() }
  })

  test('a chosen restore is refused while an update is being installed, is not yet accepted, or the pointer names another release', async () => {
    const { d, app } = await healthy()
    try {
      const chosen = oldest(app), before = await contents(d), names = readdirSync(backupsFolder(app))
      const incoming = path.join(app.home, 'releases', '.incoming')
      const cases = [
        [() => mkdirSync(incoming), () => rmSync(incoming, { recursive: true, force: true }), /update is being installed/],
        [() => writeFileSync(path.join(app.home, 'update.json'), JSON.stringify({ state: 'pending', from: null, to: current, startedAt: new Date().toISOString(), starts: 0 })), () => rmSync(path.join(app.home, 'update.json'), { force: true }), /not been accepted/],
        [() => writeFileSync(path.join(app.home, 'current.txt'), '98.0.0'), () => rmSync(path.join(app.home, 'current.txt'), { force: true }), /Restart the app/],
      ]
      for (const [set, unset, message] of cases) {
        set()
        try { assert.match((await restoreForm(app, chosen)).text, message) } finally { unset() }
        assert.ok(!existsSync(stateFile(app)) && deepNames(app, names), 'no marker and no backup')
        assert.deepEqual(await contents(d), before)
      }
    } finally { await app.stop() }
  })

  test('a restore refused before its claim leaves maintenance at once, and the person gets no session', async () => {
    const { d, app } = await healthy(withFailpoint({ action: 'ENOSPC', match: { state: 'restoring' } }))
    try {
      const before = await contents(d)
      const response = await restoreForm(app, oldest(app))
      assert.ok(!existsSync(stateFile(app)) && !existsSync(codeFile(app)), 'the marker did not wait for a stale heartbeat')
      assert.deepEqual(cookieOf(response), [])
      assert.doesNotMatch(response.text, /The site is closed\.[^<]*<a href="\/maintenance"/, 'the state (the link to the maintenance page), not the explanation in the restore window, which always says the site closes while it works')
      assert.deepEqual(await contents(d), before)
      assert.equal((await app.request('GET', '/')).status, 200)
    } finally { await app.stop() }
  })

  test('a restore that undoes an update from a slot (no previous version) is finished after a kill between removing the pointer and recording the update', async () => {
    const f = await failedUpdate(withFailpoint({ file: 'update.json', match: { state: 'failed' }, when: 'before' }))
    let { app, b } = f
    try {
      writeFileSync(stateFile(app), JSON.stringify({ ...readState(app), from: null }), { mode: 0o600 })
      await dies(app, () => b.submit(app, '/maintenance', 'Restore the backup'))
      assert.equal(pointer(app), null, 'the pointer is gone')
      assert.equal(updateJson(app).state, 'done', 'the update is not recorded yet')
      rmSync(path.join(app.home, 'releases', next), { recursive: true, force: true }) // the launcher needs exactly one release without a pointer
      rmSync(path.join(app.home, 'tmp', 'restart.txt'), { force: true })
      app = await start(f.d, { base: app.base })
      ageHeartbeat(app)
      b = await admin_(app)
      await b.submit(app, '/maintenance', 'Run it again')
      assert.ok(!existsSync(stateFile(app)) && !existsSync(codeFile(app)))
      assert.deepEqual([updateJson(app).state, updateJson(app).reason, updateJson(app).to], ['failed', 'restored', next], 'the repeat still records the update')
      assert.ok(existsSync(path.join(app.home, 'tmp', 'restart.txt')), 'and still asks the host to restart')
    } finally { await app.stop() }
  })
}) })
