// The restore engine (src/platform/restore.ts), with real databases and real processes. Needs TEST_DATABASES (see tests/database.test.mjs).
// Each server gets a database of its own here, so this file can run beside the others. No built release is needed: a worker process
// (tests/support/restore-worker.mjs) runs the source, so that a test can kill it with SIGKILL at a chosen moment.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { gunzipSync, gzipSync } from 'node:zlib'
import { connect, killBackup, readBackup, sleep } from './support/backups.mjs'
import { tmpFolder } from './support/tmp.mjs'

const root = path.resolve(import.meta.dirname, '..')
const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('restore tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const mysqlFamily = (server) => server !== 'postgres'
const migrationNames = readdirSync(path.join(root, 'src/migrations/mysql')).filter((f) => /^Migration.*\.ts$/.test(f)).map((f) => f.slice(0, -3)).sort()

// A worker process. Resolves with everything it printed; `phase()` waits until it has reported a phase, and kill() sends SIGKILL.
function worker(context, command, { heapMb, tz = 'Asia/Kolkata' } = {}) {
  const flags = ['-r', path.join(root, 'tests/support/die-with-parent.cjs'), '--experimental-strip-types', '--no-warnings', ...(heapMb ? [`--max-old-space-size=${heapMb}`] : []), '--import', path.join(root, 'tests/support/ts-hooks.mjs')]
  const child = spawn(process.execPath, [...flags, path.join(root, 'tests/support/restore-worker.mjs'), JSON.stringify(command)], {
    env: { PATH: process.env.PATH, TZ: tz, AKROGON_SHARED: context.shared, AKROGON_VERSION: '9.9.9' }, cwd: root,
  })
  let out = '', err = ''
  const phases = []
  child.stdout.on('data', (d) => { out += d; for (const m of out.matchAll(/^PHASE (.*)$/gm)) if (!phases.some((p) => p.at === m.index)) phases.push({ at: m.index, ...JSON.parse(m[1]) }) })
  child.stderr.on('data', (d) => (err += d))
  const finished = new Promise((resolve) => child.once('exit', (code, signal) => {
    const result = out.match(/^RESULT (.*)$/m), error = out.match(/^ERROR (.*)$/m)
    resolve({ code, signal, result: result && JSON.parse(result[1]), error: error && JSON.parse(error[1]), phases: phases.map((p) => ({ phase: p.phase, table: p.table, rows: p.rows })), err })
  }))
  return {
    finished,
    kill: () => child.kill('SIGKILL'),
    async phase(name, table) {
      for (let i = 0; i < 6000; i++) {
        if (phases.some((p) => p.phase === name && (!table || p.table === table))) return
        if (child.exitCode !== null) throw new Error(`the worker ended before ${name}: ${out}${err}`)
        await sleep(10)
      }
      throw new Error(`no phase ${name}`)
    },
  }
}
const run = (context, command, options) => worker(context, command, options).finished
const must = async (context, command, options) => {
  const done = await run(context, command, options)
  assert.equal(done.code, 0, JSON.stringify(done.error) + done.err)
  return done.result
}

// The same moment of each table as text, and the same table in two backups.
const jsonColumns = new Set(['detail', 'payload', 'changes'])
function comparable(table, normalize) {
  const names = table.columns.map((c) => c.name)
  return table.rows.map((row) => row.map((v, i) => (normalize && jsonColumns.has(names[i]) && v !== null ? JSON.parse(v) : v)))
}
function sameData(a, b, { except = [], normalize = false } = {}) {
  assert.deepEqual(Object.keys(a.tables), Object.keys(b.tables))
  for (const name of Object.keys(a.tables)) {
    if (except.includes(name)) continue
    assert.deepEqual(a.tables[name].columns.map((c) => c.name), b.tables[name].columns.map((c) => c.name), name)
    assert.deepEqual(comparable(a.tables[name], normalize), comparable(b.tables[name], normalize), name)
  }
}

// Changes a backup file the way an attacker or a damaged disk might, then makes it internally consistent again unless told not to.
function forge(from, to, edit, { rehash = true, trailer } = {}) {
  const lines = gunzipSync(readFileSync(from)).toString('utf8').split('\n')
  lines.pop()
  const old = JSON.parse(lines.pop())
  const body = edit?.(lines) ?? lines
  const rows = {}
  let table
  for (const line of body.slice(1)) { if (line[0] === '{') rows[(table = JSON.parse(line).table)] = 0; else if (table) rows[table]++ }
  const sha256 = createHash('sha256').update(body.map((l) => l + '\n').join('')).digest('hex')
  const tail = rehash ? { rows, sha256 } : old.trailer
  writeFileSync(to, gzipSync(body.map((l) => l + '\n').join('') + JSON.stringify({ trailer: { ...tail, ...trailer } }) + '\n'))
  return to
}
function withoutJobs(lines) { // the table line of jobs and its rows
  const i = lines.findIndex((x) => x.startsWith('{"table":"jobs"'))
  return [...lines.slice(0, i), ...lines.slice(blockEnd(lines, i))]
}
// "Newest" is every migration from the sign-in one on: the release before it had only the pilot, the lodge's settings and audit, and the jobs. A backup of that release has none of their tables and columns.
const NEWEST = migrationNames.length - migrationNames.findIndex((n) => n.endsWith('_sign_in'))
const NEWEST_TABLES = ['users', 'sign_in_challenges', 'sessions', 'sign_in_gate', 'offices', 'office_assignments', 'office_permissions', 'office_transfers', 'transfer_approvals', 'handover_items', 'office_tasks', 'invitations', 'transfer_groups', 'notices', 'installation_settings', 'files', 'people', 'memberships', 'membership_statuses', 'candidates', 'person_levels', 'person_titles', 'file_uploads', 'file_upload_parts', 'meetings', 'meeting_items', 'meeting_work_types', 'minutes', 'minutes_versions', 'installation_plans', 'installation_chairs', 'installation_items', 'installation_mails', 'passkeys', 'passkey_challenges', 'lodge_year_dates', 'lodge_year_reminders', 'clearance_requests', 'meeting_summons', 'meeting_recipients', 'meeting_replies', 'meeting_attendance', 'mailboxes', 'mailbox_grants', 'mailbox_folders', 'mailbox_threads', 'mailbox_messages', 'mail_drafts', 'mail_draft_revisions', 'mail_attachments', 'mail_outbox']
function withoutNewest(lines) {
  let out = lines
  for (const table of NEWEST_TABLES) {
    const i = out.findIndex((x) => x.startsWith(`{"table":"${table}"`))
    if (i >= 0) out = [...out.slice(0, i), ...out.slice(blockEnd(out, i))]
  }
  // The tables that older releases had gain columns in the newest migrations: an older backup has none of them.
  for (const [table, names] of Object.entries(NEWEST_COLUMNS)) {
    const i = out.findIndex((x) => x.startsWith(`{"table":"${table}"`))
    if (i < 0) continue
    const head = JSON.parse(out[i]), keep = head.columns.map((c) => !names.includes(c.name)), end = blockEnd(out, i)
    out = [...out.slice(0, i), JSON.stringify({ ...head, columns: head.columns.filter((_, k) => keep[k]) }), ...out.slice(i + 1, end).map((r) => JSON.stringify(JSON.parse(r).filter((_, k) => keep[k]))), ...out.slice(end)]
  }
  // The settings of a release before the shared settings moved: the four shared columns were in the lodge's row, in this order.
  const at = out.findIndex((x) => x.startsWith('{"table":"lodge_settings"'))
  if (at >= 0) {
    const head = JSON.parse(out[at]), end = blockEnd(out, at), shared = { currency: 'GBP', timezone: 'Europe/London', date_format: 'd MMMM yyyy', language: 'en-GB' }
    const order = ['slot', 'version', 'lodge_name', 'lodge_number', 'jurisdiction', 'currency', 'financial_year_start_month', 'financial_year_start_day', 'timezone', 'date_format', 'language', 'updated_at']
    const type = (name) => head.columns.find((c) => c.name === name)?.type ?? 'varchar'
    const pick = (row) => order.map((name) => (name in shared ? shared[name] : row[head.columns.findIndex((c) => c.name === name)]))
    out = [...out.slice(0, at), JSON.stringify({ ...head, columns: order.map((name) => ({ name, type: type(name) })) }), ...out.slice(at + 1, end).map((r) => JSON.stringify(pick(JSON.parse(r)))), ...out.slice(end)]
  }
  return out
}
const NEWEST_COLUMNS = {
  offices: ['description', 'responsibilities', 'seats', 'sort_order', 'archived_at', 'body', 'role'],
  lodge_settings: ['closed_at'],
  office_assignments: ['capacity', 'seat', 'transfer_id'],
  audit_entries: ['subject_office_id', 'body', 'visible_rank'],
  users: ['appear_offline'],
  sessions: ['contact_at', 'method'],
  installation_settings: ['files_quota_bytes', 'contacts_lodge', 'contacts_chapter'],
}
const blockEnd = (lines, i) => { const end = lines.findIndex((x, j) => j > i && x[0] === '{'); return end < 0 ? lines.length : end }
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const headerOf = (lines) => JSON.parse(lines[0])
const withHeader = (lines, change) => [JSON.stringify({ ...headerOf(lines), ...change }), ...lines.slice(1)]

async function seedData(query, postgres) {
  const zone = postgres ? '+00' : ''
      const at = `2026-01-02 03:04:05.678${zone}`
      const event = (id, kind, process, detail) => query('insert into pilot_events (id, kind, process_id, detail, created_at) values (?, ?, ?, ?, ?)', [id, kind, process, detail, at])
      await event(uuid(1), 'Ακρογωνιαίος 🏛', '', JSON.stringify({ a: [1, { b: 'Ακρογωνιαίος 🏛' }], n: null, s: 'back\\slash "q" \'x\' ?' }))
      await event(uuid(2), 'bk', "a\\b'c\"d?e\\", 'null')
      await event(uuid(3), '', 'p', '"text"')
      await query('insert into audit_entries (id, actor_kind, actor_id, actor_name, office_id, office_name, action, record_type, record_id, changes, result, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [uuid(10), 'person', null, '', null, null, 'x.y', 't', '1', null, 'ok', at])
      await query('insert into audit_entries (id, actor_kind, actor_id, actor_name, office_id, office_name, action, record_type, record_id, changes, result, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [uuid(11), 'person', uuid(5), 'Ναύαρχος', uuid(6), '', 'x.z', 't', '2', '{"a":"b"}', 'ok', at])
      await query('insert into lodge_settings (slot, version, lodge_name, lodge_number, jurisdiction, financial_year_start_month, financial_year_start_day, updated_at) values (1, 3, ?, ?, ?, 4, 1, ?)',
        ['Ακρογωνιαίος λίθος 🏛', '', 'Ελλάδα', at])
      await query('insert into installation_settings (slot, look, updated_at, currency, timezone, date_format, language) values (1, ?, ?, ?, ?, ?, ?)', ['original', at, 'EUR', 'Europe/Athens', 'dd/mm/yyyy', 'el']) // the look travels in a backup
      const job = (n, status, extra = {}) => {
        const values = { id: uuid(100 + n), kind: 'k', payload: JSON.stringify({ n, text: 'Ακρο 🏛' }), idempotency_key: `key-${n}`, status, run_at: at, attempts: n, created_at: at, ...extra }
        return query(`insert into jobs (${Object.keys(values)}) values (${Object.keys(values).map(() => '?')})`, Object.values(values))
      }
      await job(1, 'queued')
      await job(2, 'running', { lease_token: uuid(900), lease_until: at })
      await job(3, 'done', { finished_at: at })
      await job(4, 'failed', { error: 'BOOM', finished_at: at })
      await job(5, 'uncertain', { error: 'SENT', finished_at: at })
    }

// A new empty database on the server, with a folder and config for a worker, and a connection of the test's own.
async function fresh(server) {
  const admin = await connect(server)
  const name = `restore_${randomUUID().replaceAll('-', '').slice(0, 12)}`
  await admin.query(server.server === 'postgres' ? `create database ${name}` : `create database ${name} character set utf8mb4 collate utf8mb4_bin`)
  const url = new URL(`/${name}`, server.url).href
  const db = await connect({ server: server.server, url })
  const shared = tmpFolder('akrogon-restore-')
  writeFileSync(path.join(shared, 'config.json'), JSON.stringify({ pilotSecret: 'a'.repeat(64), tickSecret: 'b'.repeat(64), hosts: ['lodge.test'], database: { server: server.server, url } }))
  const context = { shared, server: server.server, url }
  return { context, db, folder: path.join(shared, 'backups'), query: (text, values = []) => { let n = 0; return db.query(server.server === 'postgres' ? text.replace(/\?/g, () => `$${++n}`) : text, values) },
    async drop() { await db.end(); rmSync(shared, { recursive: true, force: true }); await admin.query(`drop database if exists ${name}`); await admin.end() } }
}

for (const server of databases) {
  describe(`restore on ${server.server}`, () => {
    const postgres = server.server === 'postgres'
    let admin, db, name, context, folder
    const sql = (text) => { let n = 0; return postgres ? text.replace(/\?/g, () => `$${++n}`) : text }
    const query = (text, values = []) => db.query(sql(text), values)
    const zone = postgres ? '+00' : ''
    const q = (id) => (postgres ? `"${id}"` : `\`${id}\``)
    const tablesNow = async () => (await query(`select table_name as n from information_schema.tables where table_schema = ${postgres ? 'current_schema()' : 'database()'} order by 1`)).map((r) => r.n ?? r.N)
    // Everything in the database, as the driver returns it, to see that nothing changed.
    const fingerprint = async () => {
      const out = { tables: await tablesNow(), rows: {}, indexes: await query(postgres ? 'select indexname as n from pg_indexes where schemaname = current_schema() order by 1' : 'select table_name as t, index_name as n, column_name as c from information_schema.statistics where table_schema = database() order by 1, 2, seq_in_index') }
      // The migrations table also says when each ran, which is the one thing that is different each time.
      for (const t of out.tables) out.rows[t] = await query(`select ${t === 'mikro_orm_migrations' ? 'id, name' : '*'} from ${q(t)} order by 1`)
      return out
    }
    const columnsOf = async (table) => (await query(`select column_name as n from information_schema.columns where table_schema = ${postgres ? 'current_schema()' : 'database()'} and table_name = ? order by ordinal_position`, [table])).map((r) => r.n ?? r.N)
    const backup = async () => path.join(folder, await must(context, { action: 'backup' }))
    const restore = (file, extra = {}) => run(context, { action: 'restore', file, ...extra })
    // A lock still held by a process that was just killed is let go by the database as soon as it sees the connection close.
    const restoreUntilFree = async (file) => {
      for (let i = 0; i < 100; i++) {
        const done = await restore(file)
        if (done.error?.code !== 'BUSY') return done
        await sleep(100)
      }
      throw new Error('the lock was never released')
    }
    const snapshotData = async (file) => readBackup(file)

    const seed = () => seedData(query, postgres)
    // What a failed migration, a half-finished upgrade and an unrelated program can leave.
    async function damage() {
      await query('delete from pilot_events')
      await query("insert into pilot_events (id, kind, process_id, detail, created_at) values (?, 'junk', 'j', '{}', ?)", [uuid(50), `2026-02-02 00:00:00.000${zone}`])
      await query("update lodge_settings set lodge_name = 'changed'")
      await query("update jobs set status = 'done', error = null")
      await query(`alter table pilot_events add column ${q('half')} int null`)
      await query(postgres ? 'drop index jobs_status_run_at_index' : 'alter table jobs drop index jobs_status_run_at_index')
      await query('drop table audit_entries')
    }

    before(async () => {
      admin = await connect(server)
      name = `restore_${randomUUID().replaceAll('-', '').slice(0, 12)}`
      await admin.query(postgres ? `create database ${name}` : `create database ${name} character set utf8mb4 collate utf8mb4_bin`)
      const url = new URL(`/${name}`, server.url).href
      db = await connect({ server: server.server, url })
      const shared = tmpFolder('akrogon-restore-')
      writeFileSync(path.join(shared, 'config.json'), JSON.stringify({ pilotSecret: 'a'.repeat(64), tickSecret: 'b'.repeat(64), hosts: ['lodge.test'], database: { server: server.server, url } }))
      context = { shared, server: server.server, url }
      folder = path.join(shared, 'backups')
      assert.deepEqual(await must(context, { action: 'migrate' }), migrationNames)
      await query('create table other_app (id int primary key, note text)')
      await query("insert into other_app values (1, 'not ours')")
      await seed()
    })
    after(async () => {
      await db?.end()
      if (admin) { await admin.query(`drop database if exists ${name}`); await admin.end() }
      if (context) rmSync(context.shared, { recursive: true, force: true })
    })

    let first, afterFirst // the backup the others use, and what the database looks like after the first restore of it

    test('a restore gives back exactly the backed up data and schema, and a second backup is the same as the first', async () => {
      first = await backup()
      copyFileSync(first, path.join(context.shared, 'first.gz')) // only the newest backup is kept, and later tests need this one
      rmSync(first)
      first = path.join(context.shared, 'first.gz')
      const one = await snapshotData(first)
      await damage()
      assert.ok((await columnsOf('pilot_events')).includes('half'))
      const done = await restore(first)
      assert.equal(done.code, 0, JSON.stringify(done.error) + done.err)
      assert.deepEqual(done.phases.map((p) => p.phase).filter((p, i, all) => all.indexOf(p) === i), ['checked', 'dropping', 'dropped', 'rebuilt', 'loading', 'loaded'])
      assert.deepEqual(done.result.migrations, migrationNames)
      assert.deepEqual(done.result.pending, [])
      assert.equal(done.result.version, '9.9.9')

      assert.deepEqual(await columnsOf('pilot_events'), ['id', 'kind', 'process_id', 'detail', 'created_at'], 'the extra column is gone')
      assert.ok(JSON.stringify((await fingerprint()).indexes).includes('jobs_status_run_at_index'), 'the dropped index is back')
      assert.deepEqual((await query('select note from other_app')).map((r) => r.note), ['not ours'], 'a table that is not Akrogon\'s is left alone')
      const two = await snapshotData(await backup())
      sameData(one, two, { except: ['jobs'] })
      // Jobs: unfinished ones need a person, finished ones are history.
      const names = one.tables.jobs.columns.map((c) => c.name)
      const pick = (data, key) => Object.fromEntries(data.tables.jobs.rows.find((r) => r[names.indexOf('idempotency_key')] === key).map((v, i) => [names[i], v]))
      for (const key of ['key-1', 'key-2']) assert.deepEqual([pick(two, key).status, pick(two, key).error, pick(two, key).lease_token, pick(two, key).lease_until], ['uncertain', 'RESTORED', null, null], key)
      for (const key of ['key-3', 'key-4', 'key-5']) assert.deepEqual(pick(two, key), pick(one, key), `${key} is history and stays as it was`)
      assert.equal(pick(two, 'key-2').attempts, pick(one, 'key-2').attempts)
      assert.equal(two.tables.jobs.rows.length, one.tables.jobs.rows.length)
      afterFirst = await fingerprint()
    })

    test('an invitation that was unused in the backup and used afterwards is expired by the restore, and its row is kept', async () => {
      const ids = [uuid(700), uuid(701)], future = `2099-01-01 00:00:00.000${zone}`
      const insert = (id, n) => query('insert into invitations (id, token_hash, email, purpose, subject_id, expires_at, used_at, created_by, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [id, `${n}`.repeat(64), 'new@example.org', 'office_transfer', null, future, null, uuid(5), `2026-01-02 03:04:05.678${zone}`])
      try {
        for (const [i, id] of ids.entries()) await insert(id, i)
        const file = await backup()
        await query('update invitations set used_at = ? where id = ?', [`2026-06-01 00:00:00.000${zone}`, ids[0]]) // used after the backup
        const done = await restore(file)
        assert.equal(done.code, 0, JSON.stringify(done.error) + done.err)
        const rows = await query(`select id, used_at, ${postgres ? "expires_at <= now()" : 'expires_at <= utc_timestamp(3)'} as expired from invitations where id in (?, ?) order by id`, ids)
        assert.equal(rows.length, 2, 'the rows are kept')
        assert.ok(rows.every((r) => r.used_at === null && (r.expired === true || Number(r.expired) === 1)), 'neither can be used again')
      } finally {
        await query('delete from invitations where id in (?, ?)', ids)
        assert.equal((await restore(first)).code, 0)
      }
    })

    test('values survive: null is not empty,JSON null is not SQL null, Greek, emoji, backslashes and milliseconds', async () => {
      const one = await snapshotData(first)
      const events = Object.fromEntries(one.tables.pilot_events.rows.map((r) => [r[0], r]))
      assert.equal(events[uuid(1)][2], '') // an empty string
      const text = postgres ? "to_char(created_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS.MS')" : 'cast(created_at as char)'
      const rows = await query(`select id, kind, process_id, detail, ${text} as created_at, ${postgres ? 'jsonb_typeof(detail)' : 'json_type(detail)'} as type from pilot_events order by id`)
      assert.equal(rows[0].kind, 'Ακρογωνιαίος 🏛')
      assert.equal(rows[0].process_id, '')
      assert.deepEqual(typeof rows[0].detail === 'string' ? JSON.parse(rows[0].detail) : rows[0].detail, { a: [1, { b: 'Ακρογωνιαίος 🏛' }], n: null, s: 'back\\slash "q" \'x\' ?' })
      assert.equal(rows[1].process_id, "a\\b'c\"d?e\\")
      assert.equal(rows[1].type.toLowerCase(), 'null', 'the JSON value null is not an SQL null')
      assert.equal(rows[0].created_at, '2026-01-02 03:04:05.678')
      const audit = await query('select actor_id, actor_name, office_name, changes from audit_entries order by id')
      assert.deepEqual([audit[0].actor_id, audit[0].actor_name, audit[0].office_name, audit[0].changes], [null, '', null, null], 'null and empty are different')
      assert.equal(audit[1].office_name, '')
    })

    test('a backup that is damaged, forged or not for this server is refused before anything is deleted', async () => {
      const files = path.join(context.shared, 'forged')
      mkdirSync(files, { recursive: true })
      const f = (n) => path.join(files, n)
      const hostile = '`; drop table jobs; -- "'
      const wrongWidth = (lines) => lines.map((l, i) => (i === lines.findIndex((x) => x[0] === '[') ? l.replace(/^\[/, '["extra",') : l))
      const cases = {
        // The hash is stale, as after damage on a disk.
        'tampered row': [forge(first, f('t1'), (l) => l.map((x, i) => (i === l.findIndex((y) => y[0] === '[') ? x.replace('"', '"Z') : x)), { rehash: false }), 'BAD_BACKUP'],
        'wrong count': [forge(first, f('t2'), undefined, { trailer: { rows: { pilot_events: 99 } } }), 'BAD_BACKUP'],
        'truncated': [(() => { writeFileSync(f('t3'), readFileSync(first).subarray(0, 200)); return f('t3') })(), 'BAD_BACKUP'],
        'not a backup': [(() => { writeFileSync(f('t4'), 'hello'); return f('t4') })(), 'BAD_BACKUP'],
        // The rest are consistent files: only what they say is wrong.
        'a table this release does not have, with a name made for SQL': [forge(first, f('t5'), (l) => l.map((x) => (x.startsWith('{"table":"jobs"') ? JSON.stringify({ table: hostile, columns: JSON.parse(x).columns }) : x))), 'UNKNOWN_SCHEMA'],
        'a table of another program in the same database': [forge(first, f('t6'), (l) => l.map((x) => (x.startsWith('{"table":"jobs"') ? JSON.stringify({ table: 'other_app', columns: JSON.parse(x).columns }) : x))), 'UNKNOWN_SCHEMA'],
        'a column with a name made for SQL': [forge(first, f('t7'), (l) => l.map((x) => (x.startsWith('{"table":"jobs"') ? JSON.stringify({ table: 'jobs', columns: [...JSON.parse(x).columns, { name: hostile, type: 'text' }] }) : x))), 'UNKNOWN_SCHEMA'],
        'a table line with something extra': [forge(first, f('t8'), (l) => l.map((x) => (x.startsWith('{"table":"jobs"') ? JSON.stringify({ ...JSON.parse(x), drop: 'x' }) : x))), 'BAD_BACKUP'],
        'a row of the wrong width': [forge(first, f('t9'), wrongWidth), 'BAD_BACKUP'],
        'a number where text belongs': [forge(first, f('t10'), (l) => l.map((x, i) => (i === l.findIndex((y) => y[0] === '[') ? JSON.stringify(JSON.parse(x).map((v, j) => (j === 0 ? 5 : v))) : x))), 'BAD_BACKUP'],
        'a row before any table': [forge(first, f('t11'), (l) => [l[0], '["1"]', ...l.slice(1)]), 'BAD_BACKUP'],
        'the same table twice': [forge(first, f('t12'), (l) => [...l, l.find((x) => x.startsWith('{"table":"jobs"'))]), 'BAD_BACKUP'],
        'a table missing from a backup of this release': [forge(first, f('t13'), withoutJobs), 'UNKNOWN_SCHEMA'],
        'a newer release': [forge(first, f('t14'), (l) => withHeader(l, { migrations: [...headerOf(l).migrations, 'Migration29990101000000_future'] })), 'NEWER_BACKUP'],
        'migrations out of order': [forge(first, f('t15'), (l) => withHeader(l, { migrations: headerOf(l).migrations.slice().reverse() })), 'BAD_BACKUP'],
        'a migration missing in the middle': [forge(first, f('t16'), (l) => withHeader(l, { migrations: headerOf(l).migrations.filter((_, i) => i !== 1) })), 'BAD_BACKUP'],
        'the other database family': [forge(first, f('t17'), (l) => withHeader(l, { database: postgres ? 'mysql' : 'postgres' })), 'CROSS_FAMILY'],
        'an unknown database family': [forge(first, f('t18'), (l) => withHeader(l, { database: 'oracle' })), 'BAD_BACKUP'],
        'a row that is too long': [forge(first, f('t19'), (l) => l.map((x, i) => (i === l.findIndex((y) => y[0] === '[') ? JSON.stringify([JSON.parse(x)[0], 'x'.repeat(17 * 2 ** 20)]) : x))), 'BAD_BACKUP'],
      }
      const before = await fingerprint()
      const results = await Promise.all(Object.entries(cases).map(async ([label, [file, code]]) => [label, code, await restore(file)]))
      for (const [label, code, done] of results) {
        assert.equal(done.error?.code, code, `${label}: ${JSON.stringify(done.error)} ${done.err.slice(0, 300)}`)
        assert.equal(done.error.changed, false, label)
      }
      const late = await restore(first, { deadline: Date.now() - 1000 })
      assert.equal(late.error?.code, 'TOO_SLOW')
      assert.equal(late.error.changed, false)
      assert.equal(JSON.stringify(await fingerprint()), JSON.stringify(before), 'nothing was deleted, changed or added')
    })

    test('a restore is refused while a migration or backup holds the lock, and nothing changes', async () => {
      const before = await fingerprint()
      const release = await holdLock(server, name)
      try { const busy = await restore(first); assert.deepEqual([busy.error?.code, busy.error?.changed], ['BUSY', false]) } finally { await release() }
      assert.equal(JSON.stringify(await fingerprint()), JSON.stringify(before))
    })

    for (const phase of ['dropped', 'rebuilt', 'loading', 'loaded']) {
      test(`killed with SIGKILL at "${phase}", a restore can be started again and gives the same result`, async () => {
        await damage().catch(() => {}) // the database is again unlike the backup
        const running = worker(context, { action: 'restore', file: first, stallAt: phase })
        await running.phase(phase, phase === 'loading' ? undefined : undefined)
        running.kill()
        assert.equal((await running.finished).signal, 'SIGKILL')
        const tables = await tablesNow()
        assert.ok(tables.includes('other_app'))
        if (phase === 'dropped') assert.ok(!tables.includes('pilot_events') && !tables.includes('jobs'), 'the site tables are gone')
        if (phase === 'rebuilt') assert.ok(tables.includes('jobs') && tables.includes('pilot_events'))
        if (phase === 'loaded') assert.equal((await query('select count(*) as n from pilot_events'))[0].n.toString(), '3', 'the data was committed')
        if (phase === 'loading') {
          assert.equal((await running.finished).phases.at(-1).table, 'audit_entries', 'the kill came after the first table was written')
          // The transaction is undone by the database once it sees the connection close: all the data or none of it, never half.
          let n
          for (let i = 0; i < 200; i++) { n = (await query('select (select count(*) from audit_entries) + (select count(*) from pilot_events) + (select count(*) from jobs) + (select count(*) from lodge_settings) as n'))[0].n.toString(); if (n === '0') break; await sleep(50) }
          assert.equal(n, '0')
        }
        const done = await restoreUntilFree(first)
        assert.equal(done.code, 0, JSON.stringify(done.error) + done.err)
        assert.equal(JSON.stringify(await fingerprint()), JSON.stringify(afterFirst), 'the same as after an uninterrupted restore')
      })
    }

    test('an older backup restores that release\'s schema, and the remaining migrations then apply', async () => {
      const older = forge(first, path.join(context.shared, 'older.gz'), (lines) => {
        return withHeader(withoutNewest(lines), { migrations: headerOf(lines).migrations.slice(0, -NEWEST) })
      })
      const done = await restore(older)
      assert.equal(done.code, 0, JSON.stringify(done.error) + done.err)
      assert.deepEqual(done.result.pending, migrationNames.slice(-NEWEST))
      assert.ok(!(await tablesNow()).includes('users') && (await tablesNow()).includes('jobs'))
      assert.deepEqual(await must(context, { action: 'pending' }), migrationNames.slice(-NEWEST))
      assert.equal((await query('select count(*) as n from pilot_events'))[0].n.toString(), '3')
      assert.deepEqual(await must(context, { action: 'migrate' }), migrationNames.slice(-NEWEST))
      assert.ok((await tablesNow()).includes('users'))
      assert.equal((await query('select count(*) as n from installation_settings'))[0].n.toString(), '0', 'an older backup has no look: no row, and the pages use Lodge room')
      assert.equal((await restore(first)).code, 0) // and the newest backup puts it all back
      assert.equal(JSON.stringify(await fingerprint()), JSON.stringify(afterFirst))
    })

    test('a file that passes the check but does not fit the rebuilt schema says the database was changed, and a restore of a good file repairs it', async () => {
      const odd = forge(first, path.join(context.shared, 'odd.gz'), (lines) => withHeader(lines, { migrations: headerOf(lines).migrations.slice(0, -1) })) // still has the meetings tables
      const done = await restore(odd)
      assert.deepEqual([done.error?.code, done.error?.changed], ['SCHEMA_MISMATCH', true])
      assert.ok(!(await tablesNow()).includes('pilot_events') || (await query('select count(*) as n from pilot_events'))[0].n.toString() === '0', 'nothing was loaded')
      assert.equal((await restore(first)).code, 0)
      assert.equal(JSON.stringify(await fingerprint()), JSON.stringify(afterFirst))
    })

    test('into a database that never had Akrogon in it', async () => {
      const empty = `restore_${randomUUID().replaceAll('-', '').slice(0, 12)}`
      await admin.query(postgres ? `create database ${empty}` : `create database ${empty} character set utf8mb4 collate utf8mb4_bin`)
      const url = new URL(`/${empty}`, server.url).href
      const shared = tmpFolder('akrogon-restore-')
      writeFileSync(path.join(shared, 'config.json'), JSON.stringify({ pilotSecret: 'a'.repeat(64), tickSecret: 'b'.repeat(64), hosts: ['lodge.test'], database: { server: server.server, url } }))
      try {
        const target = { shared, server: server.server, url }
        const done = await run(target, { action: 'restore', file: first })
        assert.equal(done.code, 0, JSON.stringify(done.error) + done.err)
        sameData(await snapshotData(first), await snapshotData(path.join(shared, 'backups', await must(target, { action: 'backup' }))), { except: ['jobs'] })
      } finally { rmSync(shared, { recursive: true, force: true }); await admin.query(`drop database if exists ${empty}`) }
    })

    test('a large file is read in pieces: 60 000 rows load in a process with a small heap', async () => {
      const big = path.join(context.shared, 'big.gz')
      const rows = 60_000
      forge(first, big, (lines) => {
        const i = lines.findIndex((x) => x.startsWith('{"table":"pilot_events"')), end = blockEnd(lines, i)
        const many = Array.from({ length: rows }, (_, n) => JSON.stringify([`10000000-0000-4000-8000-${String(n).padStart(12, '0')}`, 'bulk', 'p'.repeat(40), `{"n":${n},"text":"${'Ακρο 🏛'.repeat(10)}"}`, '2026-01-02 03:04:05.678' + zone]))
        return [...lines.slice(0, i + 1), ...many, ...lines.slice(end)]
      })
      const done = await run(context, { action: 'restore', file: big }, { heapMb: 96 })
      assert.equal(done.code, 0, JSON.stringify(done.error) + done.err)
      assert.equal((await query('select count(*) as n from pilot_events'))[0].n.toString(), String(rows))
      assert.equal((await restore(first)).code, 0)
    })

    test('the migrator\'s `to` option runs everything for a name it does not know, which is why a restore names every migration instead', async () => {
      const one = await fresh(server), two = await fresh(server)
      try {
        assert.deepEqual(await must(one.context, { action: 'migrate-upto', to: migrationNames[1] }), migrationNames.slice(0, 2))
        assert.deepEqual(await must(two.context, { action: 'migrate-upto', to: 'Migration29990101000000_nothing' }), migrationNames)
      } finally { await one.drop(); await two.drop() }
    })

    // The release has no table with a float, a decimal, bytes, bits, a point or an interval, but the backup format has all of them. A table
    // of the test's own goes through the same loader: the values are read the way the backup does, loaded, and read again.
    const typeSpec = postgres
      ? {
        create: 'create table restore_types (id text primary key, t_big bigint, t_dec numeric(30,10), t_json jsonb, t_jsonl json, t_bool boolean, t_bin bytea, t_ts timestamptz(3), t_tsn timestamp(3), t_date date, t_time time(3), t_int interval, t_txt text, t_chr char(3), t_dbl double precision, t_flt real, t_uuid uuid, t_inet inet, t_arr int[], t_small smallint)',
        rows: [
          ["insert into restore_types values ('a', 9223372036854775807, 12345678901234567890.1234567891, ?, ?, true, '\\x00ff10', '2026-03-01 12:00:00.123+02', '2026-03-01 12:00:00.123', '2026-12-07', '12:34:56.789', '1 year 2 mons 3 days 04:05:06', ?, 'ab', 0.1, 123456.789, '00000000-0000-4000-8000-000000000001', '10.0.0.1/8', '{1,NULL,3}', -32768)", [JSON.stringify({ a: [1, { b: 'Ακρογωνιαίος 🏛' }], n: null }), JSON.stringify({ z: 1 }), "Ακρογωνιαίος λίθος 🏛 \\ ' \" ?"]],
          ["insert into restore_types (id) values ('b')", []],
          ["insert into restore_types (id, t_txt, t_json, t_bin, t_chr, t_bool) values ('c', '', 'null', '\\x', '', false)", []],
        ],
      }
      : {
        create: "create table restore_types (id varchar(36) primary key, t_big bigint, t_ubig bigint unsigned, t_dec decimal(30,10), t_json json, t_bool tinyint(1), t_bin varbinary(16), t_blob blob, t_bit bit(8), t_ts timestamp(3) null, t_dt datetime(3), t_date date, t_time time(3), t_year year, t_txt text, t_chr char(3), t_dbl double, t_flt float, t_enum enum('a','b'), t_mint mediumint, t_pt point) character set utf8mb4 collate utf8mb4_bin",
        rows: [
          ["insert into restore_types values ('a', 9223372036854775807, 18446744073709551615, 12345678901234567890.1234567891, ?, 1, X'00ff10', X'00ff', b'10100101', '2026-03-01 12:00:00.123', '2026-03-01 12:00:00.123', '2026-12-07', '-12:34:56.789', 2026, ?, 'ab', 0.1, 123456.789, 'b', -8388608, ST_GeomFromText('POINT(1 2)'))", [JSON.stringify({ a: [1, { b: 'Ακρογωνιαίος 🏛' }], n: null }), "Ακρογωνιαίος λίθος 🏛 \\ ' \" ?"]],
          ["insert into restore_types (id) values ('b')", []],
          ["insert into restore_types (id, t_txt, t_json, t_bin, t_chr, t_blob) values ('c', '', 'null', X'', '', X'')", []],
        ],
      }
    async function typesRoundTrip(hooks = {}) {
      const types = await connect({ server: server.server, url: context.url })
      const binary = /^(binary|varbinary|tinyblob|blob|mediumblob|longblob|bit|bytea|geometry\w*|point|linestring|polygon)$/
      try {
        await types.query('drop table if exists restore_types')
        await types.query(typeSpec.create)
        // Written in another time zone than UTC, to see that the text is of UTC.
        await types.query(postgres ? "set time zone '+02'" : "set time_zone = '+02:00'")
        for (const [text, values] of typeSpec.rows) await types.query(sql(text), values)
        const native = await types.query('select * from restore_types order by id')
        if (postgres) for (const setting of ["time zone 'UTC'", "datestyle = 'ISO, YMD'", "intervalstyle = 'iso_8601'", 'extra_float_digits = 1', "bytea_output = 'hex'"]) await types.query(`set ${setting}`)
        else await types.query("set time_zone = '+00:00'")
        const columns = await types.query(`select column_name as name, data_type as type from information_schema.columns where table_schema = ${postgres ? 'current_schema()' : 'database()'} and table_name = 'restore_types' order by ordinal_position`)
        const expression = (c) => (binary.test(c.type) ? (postgres ? `encode(${c.name}, 'hex')` : `lower(hex(${c.name}))`) : !postgres && c.type === 'float' ? `cast(${c.name} + 0e0 as char)` : postgres ? `${c.name}::text` : `cast(${c.name} as char)`)
        const texts = async () => (await types.query(`select ${columns.map((c, i) => `${expression(c)} as c${i}`)} from restore_types order by id`)).map((r) => columns.map((_, i) => r['c' + i]))
        const before = await texts()
        assert.equal(before[0][0 + 1], '9223372036854775807')
        assert.deepEqual(before[1].slice(1), columns.slice(1).map(() => null), 'a row of nulls')
        await types.query('delete from restore_types')
        await hooks.beforeLoad?.()
        await must(context, { action: 'load', live: { restore_types: columns }, expected: { restore_types: 3 }, rows: [['restore_types', before]] })
        assert.deepEqual(await texts(), before, 'the text of every value is as it was')
        if (postgres) for (const setting of ['datestyle', 'intervalstyle', 'extra_float_digits']) await types.query(`reset ${setting}`) // the driver reads the server's usual text
        await types.query(postgres ? "set time zone '+02'" : "set time_zone = '+02:00'")
        assert.deepEqual(await types.query('select * from restore_types order by id'), native, 'and so is every value as the driver reads it')
        assert.equal(before[2][columns.findIndex((c) => c.name === 't_txt')], '', 'an empty string is not a null')
      } finally { await types.query('drop table if exists restore_types'); await types.end() }
    }
    test('every column type the backup format holds is loaded back exactly', () => typesRoundTrip())

    test('the models and the migrations agree, no migration makes a table a restore would leave behind, and no foreign key exists yet', async () => {
      const known = await must(context, { action: 'known' })
      assert.deepEqual(known.migrations, migrationNames)
      assert.deepEqual(Object.keys(known.tables).sort(), (await tablesNow()).filter((t) => !['mikro_orm_migrations', 'other_app'].includes(t)).sort())
      for (const [table, columns] of Object.entries(known.tables)) assert.deepEqual(await columnsOf(table), columns, table)
      const folderOf = path.join(root, 'src/migrations', postgres ? 'postgres' : 'mysql')
      for (const file of readdirSync(folderOf)) {
        for (const [, table] of readFileSync(path.join(folderOf, file), 'utf8').matchAll(/create table [`"]?(\w+)/gi)) assert.ok(table in known.tables || known.retired.includes(table), `${file} makes ${table}: a restore would leave it behind`)
      }
      const keys = await query(`select count(*) as n from information_schema.table_constraints where constraint_type = 'FOREIGN KEY' and table_schema = ${postgres ? 'current_schema()' : 'database()'}`)
      assert.equal(keys[0].n.toString(), '0', 'A foreign key exists. Restore must now load parent tables first (and drop in one statement): see the shortcut in src/platform/db/restore.ts')
    })

    // This changes the server for everyone, so a developer asks for it, on a server of their own. (NO_BACKSLASH_ESCAPES is tests/quoting.mjs.)
    // A small max_allowed_packet is tested here as well: it forces the batches to be small, and a row that cannot fit to be refused first.
    test('with another time zone and a small max_allowed_packet set on the server', { skip: !process.env.RESTORE_TEST_GLOBAL || postgres ? 'set RESTORE_TEST_GLOBAL=1 (changes the server\'s global settings)' : false }, async () => {
      const old = (await admin.query('select @@global.time_zone as z, @@global.max_allowed_packet as p'))[0]
      const set = async () => { await admin.query("set global time_zone = '+05:00'"); await admin.query('set global max_allowed_packet = 1048576') }
      const reset = async () => { await admin.query('set global time_zone = ?', [old.z]); await admin.query('set global max_allowed_packet = ?', [old.p]) }
      try {
        await set()
        assert.equal((await restore(first)).code, 0)
        assert.equal(JSON.stringify(await fingerprint()), JSON.stringify(afterFirst))
        // Rows full of characters that are written twice (backslashes) and of 3-byte text: 5 of about 0.5 MB each cannot go in one statement.
        const many = forge(first, path.join(context.shared, 'packet.gz'), (lines) => {
          const i = lines.findIndex((x) => x.startsWith('{"table":"jobs"')), names = JSON.parse(lines[i]).columns.map((c) => c.name)
          const model = JSON.parse(lines[i + 1])
          const rows = Array.from({ length: 5 }, (_, n) => model.map((v, j) => (names[j] === 'id' ? uuid(700 + n) : names[j] === 'idempotency_key' ? `big-${n}` : names[j] === 'payload' ? JSON.stringify({ x: '\\'.repeat(100_000) + 'Ακρογωνιαίος'.repeat(8000) }) : v)))
          return [...lines.slice(0, i + 1), ...rows.map((r) => JSON.stringify(r)), ...lines.slice(blockEnd(lines, i))]
        })
        const done = await restore(many)
        assert.equal(done.code, 0, JSON.stringify(done.error) + done.err)
        assert.equal((await query("select count(*) as n from jobs where idempotency_key like 'big-%'"))[0].n.toString(), '5')
        // One row that cannot fit in a statement at all is refused while the database is still untouched.
        const huge = forge(first, path.join(context.shared, 'huge.gz'), (lines) => {
          const i = lines.findIndex((x) => x.startsWith('{"table":"jobs"')), names = JSON.parse(lines[i]).columns.map((c) => c.name)
          return lines.map((x, j) => (j === i + 1 ? JSON.stringify(JSON.parse(x).map((v, k) => (names[k] === 'payload' ? JSON.stringify({ x: '\\'.repeat(600_000) }) : v))) : x))
        })
        const before = await fingerprint()
        const refused = await restore(huge)
        assert.deepEqual([refused.error?.code, refused.error?.changed], ['ROW_TOO_LARGE', false])
        assert.equal(JSON.stringify(await fingerprint()), JSON.stringify(before))
        await reset()
        await typesRoundTrip({ beforeLoad: set }) // timestamp(3) under another zone
      } finally { await reset() }
      assert.equal((await restore(first)).code, 0)
    })

    test('a valid backup from a database upgraded by ALTER TABLE, with a column order that differs from the models, restores', async () => {
      const turned = forge(first, path.join(context.shared, 'turned.gz'), (lines) => {
        const i = lines.findIndex((x) => x.startsWith('{"table":"pilot_events"')), end = blockEnd(lines, i)
        const turn = (list) => [...list.slice(1), list[0]]
        return [...lines.slice(0, i), JSON.stringify({ ...JSON.parse(lines[i]), columns: turn(JSON.parse(lines[i]).columns) }), ...lines.slice(i + 1, end).map((r) => JSON.stringify(turn(JSON.parse(r)))), ...lines.slice(end)]
      })
      const done = await restore(turned)
      assert.equal(done.code, 0, JSON.stringify(done.error) + done.err)
      sameData(await snapshotData(first), await snapshotData(await backup()), { except: ['jobs'] })
      assert.equal(JSON.stringify(await fingerprint()), JSON.stringify(afterFirst))
    })

    test('another valid backup with the same counts, put in the place of the file between the two readings, loads nothing', async () => {
      const other = forge(first, path.join(context.shared, 'other.gz'), (lines) => lines.map((x) => (x.includes('Ακρογωνιαίος 🏛') && x[0] === '[' ? x.replace('Ακρογωνιαίος 🏛', 'Άλλο 🏛') : x)))
      const copy = path.join(context.shared, 'swapped.gz')
      writeFileSync(copy, readFileSync(first))
      const done = await run(context, { action: 'restore', file: copy, swap: { phase: 'rebuilt', from: other } })
      assert.deepEqual([done.error?.code, done.error?.changed], ['BAD_BACKUP', true])
      assert.equal((await query('select count(*) as n from pilot_events'))[0].n.toString(), '0', 'not a single row of either file')
      assert.equal((await restore(first)).code, 0)
    })

    for (const [phase, expect] of [['dropping', 'nothing dropped'], ['dropped', 'tables, no rows'], ['rebuilt', 'tables, no rows'], ['loading', 'tables, no rows']]) {
      test(`a restore whose lock is lost after "${phase}" stops at the next proof of the lock`, async () => {
        const go = path.join(context.shared, `go-${phase}`)
        const intact = await fingerprint()
        const running = worker(context, { action: 'restore', file: first, pauseAt: phase, go })
        await running.phase(phase)
        await killBackup(db) // the connection that holds the lock
        writeFileSync(go, '')
        const done = await running.finished
        assert.deepEqual([done.error?.code, done.error?.changed], ['FAILED', true], done.err.slice(0, 300))
        const next = { dropping: 'dropped', dropped: 'rebuilt', rebuilt: 'loading', loading: 'loaded' }[phase]
        assert.ok(!done.phases.some((p) => p.phase === next), `it stopped before ${next}`)
        const tables = await tablesNow()
        if (expect === 'nothing dropped') assert.equal(JSON.stringify(await fingerprint()), JSON.stringify(intact), 'a process that wakes after losing the lock drops nothing: the drop needs the lock itself')
        else {
          assert.ok(tables.includes('pilot_events'))
          let n
          for (let i = 0; i < 200; i++) { n = (await query('select (select count(*) from audit_entries) + (select count(*) from pilot_events) + (select count(*) from jobs) as n'))[0].n.toString(); if (n === '0') break; await sleep(50) }
          assert.equal(n, '0')
        }
        assert.equal((await restoreUntilFree(first)).code, 0)
      })
    }

    test('the way out of a first installation loses the lock at "dropping": nothing is dropped, and another program\'s table is never touched', async () => {
      await query('create table other_software (id int)')
      try {
        const intact = await fingerprint()
        const go = path.join(context.shared, 'go-clear')
        const running = worker(context, { action: 'clear', pauseAt: 'dropping', go })
        await running.phase('dropping')
        await killBackup(db)
        writeFileSync(go, '')
        const done = await running.finished
        assert.deepEqual([done.error?.code, done.error?.changed], ['FAILED', true], done.err.slice(0, 300))
        assert.equal(JSON.stringify(await fingerprint()), JSON.stringify(intact))
        for (let i = 0; i < 100 && (await restore(first)).error?.code === 'BUSY'; i++) await sleep(100)
        const cleared = await run(context, { action: 'clear' })
        assert.equal(cleared.code, 0, JSON.stringify(cleared.error))
        const left = await tablesNow()
        assert.ok(left.includes('other_software') && left.includes('mikro_orm_migrations') && !left.includes('pilot_events') && !left.includes('jobs'), "Akrogon's tables are gone and another program's table is not: " + left)
      } finally { await query('drop table if exists other_software') }
      assert.equal((await restoreUntilFree(first)).code, 0)
    })

    test('pruning keeps every file the marker names, however it names them', async () => {
      // The marker names the file being restored (`backup`), the one a person chose and the fresh backup: all three are pinned.
      const kept = readdirSync(folder).map((n) => [n, readFileSync(path.join(folder, n))]) // the backup made here prunes the others: they are put back afterwards
      for (const [n] of kept) rmSync(path.join(folder, n))
      const old = (day) => path.join(folder, `akrogon-2020010${day}T000000000Z-0.0.6.ndjson.gz`)
      const names = [1, 2, 3, 4, 5, 6].map(old)
      for (const file of names) writeFileSync(file, 'x')
      const [target, chosen, fresh] = [names[5], names[0], names[1]]
      const now = new Date().toISOString()
      writeFileSync(path.join(context.shared, 'maintenance.json'), JSON.stringify({ id: 'a', state: 'restoring', from: null, to: '9.9.9', backup: path.basename(target), applied: [], migration: null, completed: [], failure: null, startedAt: now, heartbeat: now, restore: { kind: 'backup', run: 'r', active: false, changed: true, loaded: false, update: false, phase: null, error: null, chosen: path.basename(chosen), fresh: path.basename(fresh) } }))
      try {
        await must(context, { action: 'backup' })
        const left = readdirSync(folder).filter((n) => n.startsWith('akrogon-2020'))
        for (const file of [target, chosen, fresh]) assert.ok(left.includes(path.basename(file)), `${path.basename(file)} is pinned and was pruned`)
        assert.ok(!left.includes(path.basename(names[2])), 'an unpinned old file does go')
      } finally { rmSync(path.join(context.shared, 'maintenance.json'), { force: true }); for (const n of readdirSync(folder)) rmSync(path.join(folder, n)); for (const [n, data] of kept) writeFileSync(path.join(folder, n), data) }
    })

    test('a table held by another connection ends in LOCKED, and nothing was dropped', async () => {
      const holder = await connect({ server: server.server, url: context.url })
      const before = await fingerprint()
      try {
        await holder.query(postgres ? 'begin' : 'start transaction')
        await holder.query('select count(*) from audit_entries') // a shared lock on the table until the transaction ends
        const started = Date.now()
        const done = await run(context, { action: 'restore', file: first, lockWaitSeconds: 2 })
        assert.deepEqual([done.error?.code, done.error?.changed], ['LOCKED', false], done.err.slice(0, 300))
        assert.ok(Date.now() - started < 30_000)
      } finally { await holder.query('rollback'); await holder.end() }
      assert.equal(JSON.stringify(await fingerprint()), JSON.stringify(before))
      assert.equal((await restore(first)).code, 0)
    })

    test('a database that has had a newer release\'s migration is refused, and nothing is dropped', async () => {
      await query("insert into mikro_orm_migrations (name) values ('Migration29990101000000_future')")
      try {
        const before = await fingerprint()
        const done = await restore(first)
        assert.deepEqual([done.error?.code, done.error?.changed], ['NEWER_DATABASE', false])
        assert.equal(JSON.stringify(await fingerprint()), JSON.stringify(before))
      } finally { await query("delete from mikro_orm_migrations where name = 'Migration29990101000000_future'") }
      assert.equal((await restore(first)).code, 0)
    })
  })
}

// Between servers: a backup is restored by a different server than the one that made it, into a database that never had Akrogon.
describe('between servers', () => {
  const family = databases.filter((d) => mysqlFamily(d.server))
  const pg = databases.find((d) => d.server === 'postgres')
  const source = async (server) => {
    const s = await fresh(server)
    await must(s.context, { action: 'migrate' })
    await seedData(s.query, server.server === 'postgres')
    s.file = path.join(s.folder, await must(s.context, { action: 'backup' }))
    return s
  }
  const label = (a, b) => `${a.server} ${new URL(a.url).port} into ${b.server} ${new URL(b.url).port}`
  family.forEach((from, i) => {
    const to = family[(i + 1) % family.length]
    if (from === to) return
    test(`a backup from ${label(from, to)} keeps every value`, async () => {
      const a = await source(from), b = await fresh(to)
      try {
        const done = await run(b.context, { action: 'restore', file: a.file })
        assert.equal(done.code, 0, JSON.stringify(done.error) + done.err)
        const there = readBackup(path.join(b.folder, await must(b.context, { action: 'backup' })))
        // Both are MySQL family: the text of a JSON value may differ in spaces, so JSON columns are compared as JSON.
        sameData(readBackup(a.file), there, { except: ['jobs'], normalize: true })
        assert.equal(there.tables.jobs.rows.length, readBackup(a.file).tables.jobs.rows.length)
      } finally { await a.drop(); await b.drop() }
    })
  })
  for (const [from, to] of [[family[0], pg], [pg, family[0]]]) {
    if (!from || !to) continue
    test(`a backup from ${label(from, to)} is refused, and nothing is deleted`, async () => {
      const a = await source(from), b = await source(to)
      try {
        const before = JSON.stringify(await b.query('select * from lodge_settings'))
        const done = await run(b.context, { action: 'restore', file: a.file })
        assert.equal(done.error?.code, 'CROSS_FAMILY')
        assert.deepEqual(done.phases, [])
        assert.equal(JSON.stringify(await b.query('select * from lodge_settings')), before)
        assert.equal((await b.query('select count(*) as n from jobs'))[0].n.toString(), '5')
      } finally { await a.drop(); await b.drop() }
    })
  }
})

// Holds the migration lock the way a running update or backup would, in the named database.
async function holdLock({ server, url }, name) {
  const target = new URL(`/${name}`, url).href
  const client = await connect({ server, url: target })
  const [lock] = await client.query(server === 'postgres' ? 'select pg_try_advisory_lock(4711001) as ok' : "select get_lock(left(concat('akrogon:', database()), 64), 0) as ok")
  assert.ok(lock.ok === true || Number(lock.ok) === 1)
  return () => client.end()
}
