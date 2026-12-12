// The main database file: migrations, writes and the tick, backups, and (through tests/support/settings-cases.mjs) the settings and history, on each server in TEST_DATABASES.
// Also needs a release in dist/ (npm run release): it starts the built app. Without TEST_DATABASES every test is skipped.
// Needs EMPTY throwaway databases: TEST_DATABASES='[{"server":"mariadb","url":"mysql://..."}]'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { gunzipSync } from 'node:zlib'
import { setTimeout as sleep } from 'node:timers/promises'
import { after, before, describe, test } from 'node:test'
import mysql from 'mysql2/promise'
import pg from 'pg'
import { startApp, tickSecret } from './support/app.mjs'
import { tmpFolder } from './support/tmp.mjs'
import { Browser, clear, codeFile, mark, readState } from './support/maintenance.mjs'
import { settingsTests } from './support/settings-cases.mjs'
import { auth, backupAction, backupsFolder, connect, download, killBackup, listed, lockHolder, patchServer, readBackup, row, waitForData } from './support/backups.mjs'

// Every migration the release carries, in order: tests expect the whole list, so a new migration needs no change here.
const migrationNames = readdirSync('src/migrations/mysql').filter((f) => /^Migration.*\.ts$/.test(f)).map((f) => f.slice(0, -3)).sort()
const jobsMigration = migrationNames.find((n) => n.endsWith('_jobs')) // the one these tests take back out
const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('database tests', { skip: 'TEST_DATABASES is not set' }, () => {})

// Holds the migration lock the way a second running update would.
async function holdLock({ server, url }) {
  if (server === 'postgres') {
    const client = new pg.Client(url); await client.connect()
    await client.query('select pg_advisory_lock(4711001)')
    return () => client.end()
  }
  const client = await mysql.createConnection(url)
  const [[row]] = await client.query("select get_lock(left(concat('akrogon:', database()), 64), 0) as ok")
  assert.equal(Number(row.ok), 1)
  return () => client.end()
}

for (const database of databases) {
  test(`migrations, writes and tick on ${database.server}`, async () => {
    const apps = [await startApp({ database }), await startApp({ database })]
    try {
      const release = await holdLock(database)
      assert.ok((await apps[0].act(1)).status >= 500, 'refused while another update holds the lock')
      assert.equal((await apps[0].report()).database.pendingMigrations.length, migrationNames.length, 'nothing was applied')
      await release()

      await Promise.all(apps.map((app) => app.act(1)))
      let report = await apps[0].report()
      assert.deepEqual(report.database.pendingMigrations, [])
      const applied = report.events.filter((e) => e.kind === 'migrate').flatMap((e) => e.detail.applied)
      assert.deepEqual(applied.sort(), migrationNames, 'two updates at once apply each migration once')

      assert.equal((await apps[1].act(2)).status, 200)
      assert.equal((await apps[1].request('POST', '/api/internal/tick', { 'x-akrogon-tick': tickSecret })).status, 200)
      report = await apps[0].report()
      assert.equal(report.events.find((e) => e.kind === 'write').detail.text, 'Ακρογωνιαίος λίθος')
      assert.ok(report.events.some((e) => e.kind === 'tick'))
    } finally { await Promise.all(apps.map((app) => app.stop())) }
  })
}

// Backups. These run after the test above, on the same database, and put it back as they found it.
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
// No binary column in these: a backup refuses a table with a binary column (dump-rules.ts), and files keep their bytes on disk, not in a table.
const last = 'ffffffff-ffff-4fff-8fff-ffffffffffff'
const types = {
  mysql: {
    add: ['t_big bigint null', 't_ubig bigint unsigned null', 't_dec decimal(30,10) null', 't_json json null', 't_bool tinyint(1) null', 't_ts timestamp(3) null', 't_dt datetime(3) null', 't_txt text null', 't_dbl double null', 't_flt float null'],
    a: { t_big: '9223372036854775807', t_ubig: '18446744073709551615', t_dec: '12345678901234567890.1234567891', t_bool: 1, t_ts: '2026-03-01 12:00:00.123', t_dt: '2026-03-01 12:00:00.123', t_dbl: 0.1, t_flt: 123456.789 },
    expected: { t_big: '9223372036854775807', t_ubig: '18446744073709551615', t_dec: '12345678901234567890.1234567891', t_bool: '1', t_ts: '2026-03-01 10:00:00.123', t_dt: '2026-03-01 12:00:00.123', t_dbl: '0.1', t_flt: '123456.7890625' },
  },
  postgres: {
    add: ['t_big bigint', 't_dec numeric(30,10)', 't_json jsonb', 't_bool boolean', 't_ts timestamptz(3)', 't_txt text', 't_dbl double precision', 't_flt real', 't_date date', 't_int interval'],
    a: { t_big: '9223372036854775807', t_dec: '12345678901234567890.1234567891', t_bool: true, t_ts: '2026-03-01 12:00:00.123+02', t_dbl: 0.1, t_flt: 123456.789, t_date: '2026-12-07', t_int: '1 year 2 mons 3 days 04:05:06' },
    expected: { t_big: '9223372036854775807', t_dec: '12345678901234567890.1234567891', t_bool: 'true', t_ts: '2026-03-01 10:00:00.123+00', t_dbl: '0.1', t_flt: '123456.79', t_date: '2026-12-07', t_int: 'P1Y2M3DT4H5M6S' },
  },
}
const json = { a: [1, 2, { b: 'Ακρογωνιαίος 🏛' }], n: null }
const greek = 'Ακρογωνιαίος λίθος 🏛'
const heapMB = Number(process.env.BACKUP_TEST_HEAP_MB ?? 64)
const fileName = /akrogon-\d{8}T\d{9}Z-[^"]+\.ndjson\.gz/

for (const database of databases) {
  const spec = types[database.server === 'postgres' ? 'postgres' : 'mysql']
  describe(`backups on ${database.server}`, () => {
    let db, app, folder, oldZone, dbName
    const names = () => (existsSync(folder) ? readdirSync(folder) : []).sort()
    const backup = async () => { const r = await backupAction(app); assert.match(r.text, fileName, r.text.slice(0, 300)); return r.text.match(fileName)[0] }
    const insert = (id, kind, extra = {}) => {
      const values = { id, kind, process_id: 'p', detail: '{"x":1}', created_at: db.postgres ? '2026-01-02 03:04:05.678+00' : '2026-01-02 03:04:05.678', ...extra }
      const marks = Object.keys(values).map((_, i) => (db.postgres ? `$${i + 1}` : '?'))
      return db.query(`insert into pilot_events (${Object.keys(values).join(', ')}) values (${marks})`, Object.values(values))
    }

    before(async () => {
      db = await connect(database)
      // The text of dates and intervals depends on these settings, so the database's defaults are made as unlike ISO as possible.
      if (db.postgres) { dbName = (await db.query('select current_database() as n'))[0].n; await db.query(`alter database "${dbName}" set datestyle = 'SQL, DMY'`); await db.query(`alter database "${dbName}" set intervalstyle = 'sql_standard'`) }
      if (!db.postgres) { oldZone = (await db.query('select @@global.time_zone as z'))[0].z; await db.query("set global time_zone = '+05:00'") } // a pooled connection must not keep local time
      app = await startApp({ database })
      await app.act(1)
      folder = backupsFolder(app)
      await db.query(`alter table pilot_events ${spec.add.map((c) => `add column ${c}`)}`)
      await db.query(db.postgres ? "set time zone '+02'" : "set time_zone = '+02:00'")
      await insert(uuid(1), 'bk-typed', { ...spec.a, t_json: JSON.stringify(json), t_txt: greek })
      await insert(uuid(2), 'bk-typed', { t_json: 'null', t_txt: '' })
      await insert(uuid(3), 'bk-typed')
    })
    after(async () => {
      await app?.stop()
      if (db.postgres) { await db.query(`alter database "${dbName}" reset datestyle`); await db.query(`alter database "${dbName}" reset intervalstyle`) }
      await db.query("delete from pilot_events where kind like 'bk-%'")
      await db.query(`alter table pilot_events ${spec.add.map((c) => `drop column ${c.split(' ')[0]}`)}`)
      if (!db.postgres) await db.query(`set global time_zone = '${oldZone}'`)
      await db.end()
    })

    test('a stranger, or another website, cannot make a backup, and an old folder is made private', async () => {
      assert.ok((await backupAction(app, {})).status >= 400, 'the action checks access itself')
      assert.ok((await backupAction(app, auth, 'http://other.test')).status >= 400, 'a request from another address is refused')
      assert.deepEqual(names(), [], 'nothing was made') // the page itself makes the folder, to test that files can be linked into it
      mkdirSync(folder, { recursive: true }); chmodSync(folder, 0o755)
    })

    test('a backup keeps every value exactly, in a private file that can be downloaded', async () => {
      assert.deepEqual(await listed(app), [])
      const name = await backup()
      assert.equal(statSync(folder).mode & 0o777, 0o700)
      assert.equal(statSync(path.join(folder, name)).mode & 0o777, 0o600)
      assert.deepEqual(names(), [name], 'no temporary file is left')
      assert.deepEqual(await listed(app), [name])

      const { header, tables, trailer, hashMatches } = readBackup(path.join(folder, name))
      assert.equal(header.format, 1)
      assert.equal(header.version, JSON.parse(readFileSync('package.json', 'utf8')).version)
      assert.equal(header.database, db.postgres ? 'postgres' : 'mysql')
      assert.deepEqual(header.migrations, migrationNames)
      assert.ok(Math.abs(Date.parse(header.createdAt) - Date.now()) < 60_000)
      assert.ok(hashMatches, 'the trailer hash covers everything before it')
      const events = tables.pilot_events
      assert.equal(trailer.rows.pilot_events, events.rows.length)
      assert.equal(trailer.rows.jobs, tables.jobs.rows.length)
      assert.ok(tables.jobs.rows.length > 0, 'the tick left a job, and it is in the backup')
      assert.ok(events.columns.some((c) => c.name === 't_big' && typeof c.type === 'string'))

      const a = row(events, uuid(1))
      for (const [column, value] of Object.entries(spec.expected)) assert.equal(a[column], value, column)
      assert.deepEqual(JSON.parse(a.t_json), json)
      assert.equal(a.t_txt, greek)
      assert.equal(a.created_at.slice(0, 23), '2026-01-02 03:04:05.678')
      const b = row(events, uuid(2))
      assert.equal(b.t_json, 'null', 'a JSON null is the text null')
      assert.equal(b.t_txt, '', 'an empty string is not a missing value')
      const c = row(events, uuid(3))
      assert.equal(c.t_json, null, 'an SQL null is null')
      assert.equal(c.t_txt, null)
      assert.equal(c.t_big, null)

      const downloaded = await download(app, name)
      assert.equal(downloaded.status, 200)
      assert.deepEqual(downloaded.body, readFileSync(path.join(folder, name)), 'the download is the file')
      assert.equal(downloaded.headers['content-type'], 'application/gzip')
      assert.equal(downloaded.headers['content-disposition'], `attachment; filename="${name}"`)
      assert.equal(downloaded.headers['cache-control'], 'no-store, private')
      assert.equal(downloaded.headers['x-content-type-options'], 'nosniff')
    })

    test('strangers get nothing and names that are not backups are refused', async () => {
      const [name] = await listed(app)
      assert.equal((await app.request('GET', `/api/backups/${name}`)).status, 403)
      assert.equal((await app.request('GET', `/api/backups/${name}`, { 'x-akrogon-pilot': 'wrong' })).status, 403)
      assert.doesNotMatch((await app.request('GET', '/backups')).text, /akrogon-\d{8}T/)
      for (const bad of ['config.json', '..%2Fconfig.json', '%2e%2e%2f%2e%2e%2fshared%2fconfig.json', 'akrogon-20200101T000000000Z-0.0.6.ndjson.gz', '.akrogon-backup-1.tmp', `${name}%00`, `${name}%2f..`]) {
        const response = await app.request('GET', `/api/backups/${bad}`, auth)
        assert.ok([400, 404].includes(response.status), `${bad} gave ${response.status}`)
        assert.doesNotMatch(response.text, /pilotSecret/)
      }
    })

    test('a link that looks like a backup is not followed', async () => {
      const link = path.join(folder, 'akrogon-29990101T000000000Z-0.0.6.ndjson.gz')
      symlinkSync(path.join(app.shared, 'config.json'), link)
      try {
        const response = await download(app, path.basename(link))
        assert.equal(response.status, 404)
        assert.doesNotMatch(response.body.toString(), /pilotSecret/)
      } finally { rmSync(link, { force: true }) }
    })

    test('a backup holds every table the models create', async () => {
      const [name] = await listed(app)
      const snapshot = JSON.parse(readFileSync(`src/migrations/${db.postgres ? 'postgres' : 'mysql'}/.snapshot.json`, 'utf8'))
      const tables = Object.keys(readBackup(path.join(folder, name)).tables).sort()
      assert.deepEqual(tables, snapshot.tables.map((t) => t.name).sort())
      assert.ok(tables.includes('jobs'), 'the job queue is in the backup')
    })

    test('only the newest backup is kept: the new one replaces the old once it is checked, and a pinned one stays', async () => {
      const old = (await listed(app))[0]
      const made = await backup()
      assert.notEqual(made, old)
      assert.deepEqual(names(), [made], 'the old one went when the new one was checked')
      assert.deepEqual(await listed(app), [made])
      // While an update waits on `made` the site is closed and the Backups page is not there: the maintenance page makes the newer one, and `made` is pinned until that is done.
      mark(app, { state: 'prepared', from: null, to: JSON.parse(readFileSync('package.json', 'utf8')).version, backup: made, migration: null, failure: null })
      try {
        const b = new Browser(); await b.submit(app, '/maintenance', 'Open', { code: readFileSync(codeFile(app), 'utf8').trim() })
        await b.submit(app, '/maintenance', 'Make a new backup first')
        const newer = readState(app).backup
        assert.notEqual(newer, made)
        assert.deepEqual(names(), [made, newer].sort(), 'the pinned backup survives a newer one')
      } finally { clear(app) }
      const last = await backup()
      assert.deepEqual(names(), [last], 'once nothing is pinned, only the newest remains')
    })

    test('leftovers of a killed backup are removed by the next one', async () => {
      const stale = path.join(folder, '.akrogon-backup-00000000-0000-4000-8000-000000000000.tmp')
      writeFileSync(stale, 'half a backup')
      const name = await backup()
      assert.equal(existsSync(stale), false)
      assert.ok(names().includes(name))
    })

    test('a backup is refused when the disk is too full, and leaves nothing', async () => {
      const full = await startApp({ database, prepare: (home) => patchServer(home, [['0x3200000', '0x7fffffffffffff']]) })
      try {
        assert.match((await backupAction(full)).text, /not enough free disk space/)
        assert.deepEqual(readdirSync(backupsFolder(full)), [])
      } finally { await full.stop() }
    })

    describe('with 100,000 rows', () => {
      const N = 100_000
      before(async () => {
        if (db.postgres) await db.query("insert into pilot_events (id, kind, process_id, detail, created_at) select gen_random_uuid(), 'bk-bulk', 'p', jsonb_build_object('p', repeat('x', 1000)), now() from generate_series(1, $1)", [N])
        else for (let i = 0; i < N; i += 500) {
          const rows = Array.from({ length: 500 }, () => [randomUUID(), 'bk-bulk', 'p', JSON.stringify({ p: 'x'.repeat(1000) }), '2026-01-02 03:04:05.678'])
          await db.query(`insert into pilot_events (id, kind, process_id, detail, created_at) values ${rows.map(() => '(?,?,?,?,?)').join(',')}`, rows.flat())
        }
      })

      test('rows written during a backup are left out, two at once are refused', async () => {
        const total = Number((await db.query('select count(*) as n from pilot_events'))[0].n)
        // A migration must be pending, or there is nothing for the button to run: the jobs migration is taken back out, as an older copy has it.
        await db.query(db.postgres ? 'drop table if exists jobs cascade' : 'drop table if exists jobs')
        await db.query(`delete from mikro_orm_migrations where name = ${db.postgres ? '$1' : '?'}`, [jobsMigration])
        const running = backupAction(app)
        await waitForData(folder)
        await insert(last, 'bk-marker') // sorts after every other row, so a reader without a snapshot would find it
        const second = await backupAction(app)
        assert.match(second.text, /already being made/)
        // A pending migration neither runs during the backup nor appears in it. The button waits about two seconds and tries the lock once, so
        // if the backup takes longer the migration is refused and nothing runs: that is right, so the effect is what is checked, and the button is
        // pressed again after both requests have ended.
        const jobsTable = `select 1 as n from information_schema.tables where table_name = 'jobs' and table_schema = ${db.postgres ? 'current_schema()' : 'database()'}`
        let first, copy
        let migrating
        try {
          assert.notEqual(await lockHolder(db), undefined, 'the backup holds the lock')
          migrating = app.act(1)
          await sleep(500) // long enough for a migration that ignored the lock to have written its job
          assert.equal((await db.query(jobsTable)).length, 0, 'the migration did not run during the backup')
        } finally {
          first = await running
          // Copied at once: the update the button runs makes a backup of its own, which replaces this one when it is complete (one backup is kept).
          const name = first.text.match(fileName)?.[0]
          if (name) copyFileSync(path.join(folder, name), (copy = path.join(tmpFolder('akrogon-copy-'), name)))
          await migrating?.catch(() => {})
        }
        assert.ok(copy, first.text.slice(0, 300))
        const { tables, hashMatches } = readBackup(copy)
        rmSync(path.dirname(copy), { recursive: true, force: true })
        assert.equal(row(tables.pilot_events, last), undefined, 'the row written during the backup is absent')
        assert.equal(tables.pilot_events.rows.length, total)
        assert.ok(!tables.jobs, 'the table the migration made is not in the backup')
        await app.act(1) // harmless if the first press already ran it
        assert.equal((await db.query(jobsTable)).length, 1, 'the migration ran once the backup was done')
        assert.ok(hashMatches)
        // A lock held from outside: the same kind of migration is refused, and applies nothing.
        await db.query(db.postgres ? 'drop table if exists jobs cascade' : 'drop table if exists jobs')
        await db.query(`delete from mikro_orm_migrations where name = ${db.postgres ? '$1' : '?'}`, [jobsMigration])
        const release = await holdLock(database)
        try {
          await app.act(1)
          assert.equal((await db.query(jobsTable)).length, 0, 'nothing was applied while another run holds the lock')
        } finally { await release() }
        await app.act(1)
        assert.equal((await db.query(jobsTable)).length, 1, 'and once the lock is free the same migration runs')
      })

      test('a connection lost halfway leaves no file and the next backup works', async () => {
        const before = names()
        assert.equal(before.length, 1, 'there is a backup to keep')
        const running = backupAction(app)
        await waitForData(folder)
        await killBackup(db)
        assert.match((await running).text, /could not be made/)
        assert.deepEqual(names(), before, 'the current backup is untouched and nothing partial is left')
        assert.equal((await download(app, before[0])).status, 200, 'and it can still be downloaded')
        assert.equal(await lockHolder(db), undefined, 'the lock is free')
        assert.ok(await backup())
      })

      test('a backup of about 100 MB of records fits in a small memory limit', async () => {
        // A copy that held the rows in memory would run out of memory here: the backup is about 110 MB before compression.
        // This test is about memory, not speed: the 25 s request limit is raised so a slow machine cannot fail it with TOO_SLOW.
        const small = await startApp({ database, env: { NODE_OPTIONS: `--max-old-space-size=${heapMB}` }, prepare: (home) => patchServer(home, [['=25e3){let ', '=6e5){let ']]) })
        try {
          const r = await backupAction(small)
          const name = r.text.match(fileName)?.[0]
          assert.ok(name, r.text.slice(0, 300) + small.log().slice(-500))
          assert.ok(statSync(path.join(backupsFolder(small), name)).size > 0)
          assert.ok(gunzipSync(readFileSync(path.join(backupsFolder(small), name))).length > 100 * 2 ** 20, 'the backup really is that large')
          assert.equal((await listed(small)).length, 1)
        } finally { await small.stop() }
      })

      test('a backup that takes too long is stopped and leaves nothing', async () => {
        const slow = await startApp({ database, prepare: (home) => patchServer(home, [['=25e3){let ', '=300){let ']]) })
        try {
          assert.match((await backupAction(slow)).text, /took too long/)
          assert.deepEqual(existsSync(backupsFolder(slow)) ? readdirSync(backupsFolder(slow)) : [], [])
          assert.equal(await lockHolder(db), undefined, 'the lock is free')
        } finally { await slow.stop() }
      })
    })
  })
}

settingsTests(databases)
