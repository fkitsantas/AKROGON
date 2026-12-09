// The history of backups, downloads, restores and database changes (issue 59), with real processes and real databases. Needs a built release
// and TEST_DATABASES (see tests/database.test.mjs). Every test has a database and an app of its own. Run it also with TZ=Asia/Kolkata:
// the times in the entries are UTC whatever the computer's zone is.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'
import { startApp } from './support/app.mjs'
import { backupAction, backupsFolder, sleep } from './support/backups.mjs'
import { Browser, code as maintenanceCode, codeFile, mark, readState, stateFile } from './support/maintenance.mjs'
import { putBytes } from './support/files-store.mjs'
import { downgradeOffices } from './support/offices-down.mjs'
import { browser, makeAdministrator, ownDatabase, recover } from './support/sign-in.mjs'
import { current } from './support/update-site.mjs'

const failpoint = path.join(import.meta.dirname, 'support/failpoint.cjs')
const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('history tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const migrationNames = readdirSync('src/migrations/mysql').filter((f) => /^Migration.*\.ts$/.test(f)).map((f) => f.slice(0, -3)).sort()
const ADMIN = 'first@example.org'

for (const server of databases) describe(`history on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
  const postgres = server.server === 'postgres'
  const json = (value) => (typeof value === 'string' ? JSON.parse(value) : value)
  const entries = async (d, where = '1 = 1') => (await d.q(`select action, actor_kind, actor_id, actor_name, office_name, record_type, record_id, changes, result from audit_entries where ${where} order by created_at, id`))
    .map((r) => ({ ...r, changes: r.changes === null ? null : json(r.changes) }))
  const count = async (d, where = '1 = 1') => Number((await d.q(`select count(*) as n from audit_entries where ${where}`))[0].n)
  const ageSeconds = (d, where) => d.q(`select ${postgres ? 'extract(epoch from (now() - created_at))' : 'timestampdiff(second, created_at, utc_timestamp(3))'} as s from audit_entries where ${where}`).then((rows) => Number(rows[0].s))
  const files = (app) => readdirSync(backupsFolder(app)).filter((n) => n.endsWith('.gz')).sort()
  // A rule that makes one kind of entry impossible to write while the table stays: the history is there but cannot take this entry.
  const forbid = (d, action) => d.q(`alter table audit_entries add constraint no_${action.replace('.', '_')} check (action <> '${action}')`)
  const allow = (d, action) => d.q(`alter table audit_entries drop constraint no_${action.replace('.', '_')}`)

  // A healthy site with an Administrator who is signed in.
  async function fresh(options = {}) {
    const d = await ownDatabase(server, 'hist')
    const app = await startApp({ database: d.database, ...options })
    assert.equal((await app.act(1)).status, 200)
    const user = await makeAdministrator(d, ADMIN)
    const a = browser(app); await recover(app, a, ADMIN)
    return { d, app, a, user }
  }
  const restart = async (d, app, options = {}) => { await app.stop({ keep: true }); return startApp({ database: d.database, base: app.base, ...options }) }
  const wait = async (check, what) => { for (let i = 0; i < 1200; i++) { const v = await check(); if (v) return v; await sleep(25) } throw new Error('gave up after 30 s waiting for ' + what) }
  const maintenanceBrowser = async (app) => { const b = new Browser(); await b.submit(app, '/maintenance', 'Open', { code: readFileSync(codeFile(app), 'utf8').trim() }); return b }
  const ageHeartbeat = (app) => writeFileSync(stateFile(app), JSON.stringify({ ...readState(app), heartbeat: new Date(Date.now() - 120_000).toISOString() }), { mode: 0o600 })

  test('making a backup is recorded with the person, and a backup that failed is not', async () => {
    const { d, app, a } = await fresh()
    let broken
    try {
      await a.submit('/backups', 'Make a backup now')
      const [file] = files(app)
      assert.ok(file, 'the backup was made')
      const made = await entries(d, "action = 'backup.created'")
      assert.equal(made.length, 1)
      assert.deepEqual([made[0].actor_kind, made[0].actor_name, made[0].office_name, made[0].record_type, made[0].record_id, made[0].result], ['person', ADMIN, 'Administrator', 'backup', file, 'success'])
      assert.ok(await ageSeconds(d, "action = 'backup.created'") < 120, 'the time is now, in UTC')
      assert.ok(!JSON.stringify(made).includes('ndjson') || made[0].record_id === file, 'only the name of our own file')

      // The disk is full: no backup, and no entry that says there was one.
      broken = await startApp({ database: d.database, preload: [failpoint], env: { FULL_BACKUP_DISK: '1' } })
      const b = browser(broken); await recover(broken, b, ADMIN)
      assert.match((await b.submit('/backups', 'Make a backup now')).text, /not enough free disk space/)
      assert.equal(await count(d, "action = 'backup.created'"), 1)
    } finally { await broken?.stop(); await app.stop(); await d.drop() }
  })

  test('a download is recorded before the first byte; if that cannot be done nothing is sent; an unknown name writes nothing', async () => {
    const { d, app, a } = await fresh()
    try {
      await a.submit('/backups', 'Make a backup now')
      const [file] = files(app)
      await forbid(d, 'backup.downloaded')
      const refused = await a.get(`/api/backups/${file}`)
      assert.ok(refused.status >= 500, 'refused')
      assert.equal(refused.headers['content-disposition'], undefined, 'no file was offered')
      assert.ok(!refused.text.startsWith('\u001f'), 'no byte of the backup was sent')
      assert.equal(await count(d, "action = 'backup.downloaded'"), 0)
      await allow(d, 'backup.downloaded')

      const got = await a.get(`/api/backups/${file}`)
      assert.equal(got.status, 200, 'it works again once the entry can be written')
      assert.match(got.headers['content-disposition'], new RegExp(file))
      const downloaded = await entries(d, "action = 'backup.downloaded'")
      assert.equal(downloaded.length, 1)
      assert.deepEqual([downloaded[0].actor_name, downloaded[0].record_id], [ADMIN, file])

      assert.equal((await a.get('/api/backups/akrogon-20200101T000000000Z-0.0.6.ndjson.gz')).status, 404)
      assert.ok((await browser(app).get(`/api/backups/${file}`)).status >= 400, 'a stranger gets nothing')
      assert.equal(await count(d, "action = 'backup.downloaded'"), 1, 'neither of those wrote an entry')
    } finally { await app.stop(); await d.drop() }
  })

  // NOT YET RUN (written with the code, no database was started): the whole-backup download has the same permission and entry as the database-only one.
  test('the whole-backup download: a stranger gets nothing, each allowed request writes one entry, a range answers 206, an unknown name writes nothing', async () => {
    const { d, app, a } = await fresh()
    try {
      const id = randomUUID(), bytes = Buffer.from('%PDF-1.4 a file in the whole backup')
      putBytes(app.shared, id, bytes) // a backup with no file has no bundle: its database part is all there is
      await d.q(`insert into files (id, body, min_rank, title, file_name, size, kind, sha256, added_by_user_id, added_by_name, added_by_office, created_at) values (?, 'lodge', 1, 't', 'f.pdf', ?, 'pdf', ?, ?, 'x', 'Secretary', ${d.ago(0)})`, [id, bytes.length, 'a'.repeat(64), randomUUID()])
      await a.submit('/backups', 'Make a backup now')
      const [file] = files(app)
      const url = `/api/backups/${file}/bundle`
      assert.ok((await browser(app).get(url, { range: 'bytes=0-9' })).status >= 400, 'a stranger gets nothing, even with a Range')
      assert.equal(await count(d, "action = 'backup.downloaded'"), 0)
      const whole = await a.get(url)
      assert.equal(whole.status, 200)
      assert.equal(whole.headers['content-type'], 'application/x-tar')
      // The exact length is sent (#142: Next drops Content-Length itself, so the route names it and src/instrumentation.ts sets it); it is the one in the tag, and a range gets its slice's.
      const total = Number(/-(\d+)"$/.exec(whole.headers.etag)[1])
      assert.equal(total % 512, 0)
      assert.equal(whole.headers['content-length'], String(total))
      assert.equal(whole.headers['transfer-encoding'], undefined)
      assert.equal(whole.headers['x-akrogon-length'], undefined)
      const part = await a.get(url, { range: 'bytes=512-1023' })
      assert.equal(part.status, 206)
      assert.equal(part.headers['content-length'], '512')
      assert.equal(part.headers['content-range'], `bytes 512-1023/${total}`)
      assert.equal((await a.get(url, { range: 'bytes=99999999999-' })).status, 416)
      assert.equal((await a.get(`/api/backups/akrogon-20200101T000000000Z-0.0.6.ndjson.gz/bundle`)).status, 404)
      const downloaded = await entries(d, "action = 'backup.downloaded'")
      assert.deepEqual(downloaded.map((e) => [e.actor_name, e.record_id]), [[ADMIN, file], [ADMIN, file], [ADMIN, file]], 'whole, ranged and unsatisfiable: one entry each; the unknown name none')
    } finally { await app.stop(); await d.drop() }
  })

  test('a restore replaces the history, then writes one entry: the person (who is not in the restored data), the file and the time', async () => {
    const { d, app, a, user } = await fresh()
    try {
      await a.submit('/backups', 'Make a backup now')
      const [file] = files(app)
      // A second Administrator takes over: not in the backup. The first one's sign-in is in it.
      await d.q(`update office_assignments set ended_at = ${d.ago(0)}, active_marker = null where user_id = ?`, [user])
      const second = await makeAdministrator(d, 'second@example.org')
      const b = browser(app); await recover(app, b, 'second@example.org')
      const kept = readFileSync(path.join(backupsFolder(app), file))
      await b.submit('/backups', 'Make a backup now') // after the file: the restore takes it away again; one backup is kept, so the first is put back as it was
      assert.equal(await count(d, "action = 'backup.created'"), 2)
      writeFileSync(path.join(backupsFolder(app), file), kept, { mode: 0o600 })

      const known = files(app)
      const done = await b.submit('/backups', `value="${file}"`, { confirm: 'RESTORE' })
      assert.ok(done.status < 500, done.text.slice(0, 300))
      assert.ok(!existsSync(stateFile(app)) && !existsSync(codeFile(app)), 'the site is open')
      assert.equal(Number((await d.q('select count(*) as n from users where id = ?', [second]))[0].n), 0, 'the person is not in the restored data')
      const restored = await entries(d, "action = 'backup.restored'")
      assert.equal(restored.length, 1)
      assert.deepEqual([restored[0].actor_kind, restored[0].actor_name, restored[0].office_name, restored[0].record_type, restored[0].record_id, restored[0].result], ['person', 'second@example.org', 'Administrator', 'backup', file, 'success'])
      assert.equal((await d.q("select actor_id from audit_entries where action = 'backup.restored'"))[0].actor_id, second)
      assert.ok(Math.abs(await ageSeconds(d, "action = 'backup.restored'")) < 120, 'the time is now, in UTC')
      assert.equal(restored[0].changes.freshBackup.to, files(app).find((n) => !known.includes(n)), 'the backup made just before is named')
      // The history is the backup's own (the tables made, and the first sign-in), and the restore. The second person's own entries are gone.
      assert.deepEqual((await entries(d)).map((e) => [e.action, e.actor_name]), [['database.applied', 'Pilot administrator'], ['auth.recovery.used', ADMIN], ['backup.restored', 'second@example.org']])
      assert.match((await browser(app).get('/audit')).text, /Sign in first/)
    } finally { await app.stop(); await d.drop() }
  })

  // The finish of a restore is run again after a kill: the entry is the attempt's own, so it is there once.
  for (const [when, spec, before] of [
    ['after the data is committed and before the entry', { file: 'maintenance.json', match: { 'restore.loaded': true }, when: 'after', action: 'kill' }, 0],
    ['after the entry and before the site opens', { file: 'last-restore.json', when: 'before', action: 'kill' }, 1],
  ]) {
    test(`a restore killed ${when}, and run again, leaves exactly one entry`, async () => {
      const { d, app: first, a } = await fresh({ preload: [failpoint], env: { FAILPOINT: JSON.stringify(spec) } })
      let app = first
      try {
        await a.submit('/backups', 'Make a backup now')
        const [file] = files(app)
        await a.submit('/backups', `value="${file}"`, { confirm: 'RESTORE' }).catch(() => {})
        await wait(() => app.exited(), 'the process to be killed')
        assert.ok(existsSync(stateFile(app)), 'the site is still closed')
        assert.equal(await count(d, "action = 'backup.restored'"), before)
        app = await restart(d, app)
        ageHeartbeat(app)
        const b = await maintenanceBrowser(app)
        assert.match((await b.get(app, '/maintenance')).text, /Run it again/)
        await b.submit(app, '/maintenance', 'Run it again')
        assert.ok(!existsSync(stateFile(app)), 'the site is open')
        const restored = await entries(d, "action = 'backup.restored'")
        assert.equal(restored.length, 1, 'not two and not none')
        assert.deepEqual([restored[0].actor_name, restored[0].record_id], [ADMIN, file], 'the person who started it, whoever pressed the button again')
        // And once more: nothing is added by a second finish.
        assert.equal(await count(d, "action = 'backup.restored'"), 1)
      } finally { await app.stop(); await d.drop() }
    })
  }

  test('a backup from before the history table restores, and the database changes applied later are recorded', async () => {
    const d = await ownDatabase(server, 'hist')
    let app = await startApp({ database: d.database })
    try {
      assert.equal((await app.act(1)).status, 200)
      // The schema of a copy that had none of the newer changes (the history and settings, jobs, sign-in).
      await downgradeOffices((sql) => d.q(sql), postgres) // (it takes the look's table out too) a copy older than the sign-in change is older than the offices change too
      const gone = ['_offices', '_sign_in', '_jobs', '_lodge_settings_audit', '_installation_settings', '_bodies', '_shared_settings', '_files', '_members_people', '_members_memberships', '_members_statuses', '_members_levels', '_members_linked', '_presence', '_meetings', '_elect_tables'].map((end) => migrationNames.find((n) => n.endsWith(end)))
      const tables = ['users', 'sign_in_challenges', 'sessions', 'sign_in_gate', 'offices', 'office_assignments', 'jobs', 'audit_entries', 'lodge_settings']
      for (const table of tables) await d.q(`drop table ${table}${postgres ? ' cascade' : ''}`)
      for (const name of gone) await d.q('delete from mikro_orm_migrations where name = ?', [name])
      const present = new Set((await d.q('select name from mikro_orm_migrations')).map((r) => r.name)), pending = migrationNames.filter((n) => !present.has(n)) // the helpers above took out the newer ones too
      app = await restart(d, app)
      await backupAction(app) // by the pilot secret: nobody can be an Administrator yet
      const [old] = files(app)
      assert.ok(old)
      assert.equal((await app.act(1)).status, 200, 'the changes are applied through the guarded path')
      const applied = await entries(d, "action = 'database.applied'")
      assert.equal(applied.length, 1)
      assert.deepEqual([applied[0].actor_kind, applied[0].actor_name, applied[0].record_type], ['pilot-administrator', 'Pilot administrator', 'migration'])
      assert.deepEqual([...applied[0].changes.applied.to].sort(), [...pending].sort(), 'every change that was applied is named')

      await makeAdministrator(d, ADMIN)
      const a = browser(app); await recover(app, a, ADMIN)
      const [before] = files(app) // the update made a backup of the old schema before it changed anything, and kept only that one
      assert.notEqual(before, old)
      const done = await a.submit('/backups', `value="${before}"`, { confirm: 'RESTORE' })
      assert.ok(done.status < 500, done.text.slice(0, 300))
      assert.ok(!existsSync(stateFile(app)), 'the restore finished and the site is open')
      assert.equal(Number((await d.q(`select count(*) as n from information_schema.tables where table_name = 'audit_entries' and table_schema = ${postgres ? 'current_schema()' : 'database()'}`))[0].n), 0, 'the old schema is back: no history table to add an entry to')
      assert.equal((await app.request('GET', '/')).status, 200)
      assert.equal((await app.act(1)).status, 200, 'the waiting changes are applied again, by a person pressing the button')
      assert.deepEqual((await entries(d)).map((e) => e.action), ['database.applied'], 'the new history starts with that')
    } finally { await app.stop(); await d.drop() }
  })

  test('on the maintenance page the maintenance code is the actor: a pinned download (even when it cannot be recorded) and a restore', async () => {
    const { d, app, a } = await fresh()
    try {
      await a.submit('/backups', 'Make a backup now')
      const [file] = files(app)
      mark(app, { state: 'failed', from: null, to: current, backup: file, applied: migrationNames, migration: null, failure: null })
      const b = new Browser()
      await b.submit(app, '/maintenance', 'Open', { code: maintenanceCode })
      // The page is where the backup is got out when the database may be what is broken: it is sent even if the entry cannot be written.
      await forbid(d, 'backup.downloaded')
      assert.equal((await b.download(app, `/maintenance/backup/${file}`)).status, 200)
      assert.equal(await count(d, "action = 'backup.downloaded'"), 0)
      await allow(d, 'backup.downloaded')
      const got = await b.download(app, `/maintenance/backup/${file}`)
      assert.equal(got.status, 200)
      assert.equal((await b.download(app, '/maintenance/backup/akrogon-20200101T000000000Z-0.0.6.ndjson.gz')).status >= 400, true)
      const downloaded = await entries(d, "action = 'backup.downloaded'")
      assert.deepEqual(downloaded.map((e) => [e.actor_kind, e.actor_name, e.actor_id, e.office_name, e.record_id]), [['maintenance-code', 'Maintenance code', null, null, file]])

      const pressed = await b.submit(app, '/maintenance', 'Restore the backup')
      assert.ok(!existsSync(stateFile(app)), `the site is open: ${JSON.stringify(readState(app)?.restore)} ${pressed.text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').slice(0, 400)} ${app.log().slice(-600)}`)
      const restored = await entries(d, "action = 'backup.restored'")
      assert.deepEqual(restored.map((e) => [e.actor_kind, e.actor_name, e.actor_id, e.record_id]), [['maintenance-code', 'Maintenance code', null, file]])
    } finally { await app.stop(); await d.drop() }
  })
})
