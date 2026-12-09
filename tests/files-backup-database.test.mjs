// The bytes of files in a backup (docs/research/plan-members-and-files.md, section 8): the tables files and file_data, a backup that either holds every
// byte or is refused, and a restore that gives the same bytes back. Needs TEST_DATABASES (see tests/database.test.mjs). No built release is needed:
// worker processes run the source (tests/support/restore-worker.mjs and files-worker.mjs).
//
// RUN IT ALONE, on a server of its own: the tests that follow max_allowed_packet set it for the WHOLE server (set global) and put it back at the end
// and in after(). That is why ci.yml runs this file as a step of its own in the maintenance job, one file at a time. Not run on PostgreSQL where it
// needs a packet: PostgreSQL has none. The units without a database are in tests/files-backup.test.mjs.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { connect, readBackup } from './support/backups.mjs'
import { tmpFolder } from './support/tmp.mjs'

const root = path.resolve(import.meta.dirname, '..')
const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('file backup tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const MiB = 2 ** 20
const migrationNames = readdirSync(path.join(root, 'src/migrations/mysql')).filter((f) => /^Migration.*\.ts$/.test(f)).map((f) => f.slice(0, -3)).sort()
const filesMigration = migrationNames.find((name) => name.endsWith('_files'))

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
// The same bytes every time, so that a failure can be reproduced: blocks of a hash chain.
function pseudo(length, seed) {
  const out = Buffer.alloc(length)
  let block = createHash('sha256').update(`seed ${seed}`).digest()
  for (let at = 0; at < length; at += 32) { block.copy(out, at, 0, Math.min(32, length - at)); block = createHash('sha256').update(block).digest() }
  return out
}
// The files of the tests: the biggest, the smallest, every byte value, and bytes that end and begin with zero (which a text column or a padded binary would lose).
const samples = () => ({
  1: pseudo(3 * MiB, 1),
  2: pseudo(3 * MiB, 2),
  3: Buffer.from([0]),
  4: Buffer.from(Array.from({ length: 512 }, (_, i) => i % 256)),
  5: Buffer.concat([Buffer.alloc(300, 0), Buffer.from('%PDF-1.7 Ακρογωνιαίος 🏛'), Buffer.alloc(300, 0)]),
})

// A worker process (src/ is TypeScript and Node 22.17 strips types only with a flag). Resolves with what it printed.
function run(context, script, command, { tz = 'UTC' } = {}) {
  const flags = ['-r', path.join(root, 'tests/support/die-with-parent.cjs'), '--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs')]
  const child = spawn(process.execPath, [...flags, path.join(root, 'tests/support', script), JSON.stringify(command)], { env: { PATH: process.env.PATH, TZ: tz, AKROGON_SHARED: context.shared, AKROGON_VERSION: '9.9.9' }, cwd: root })
  let out = '', err = ''
  child.stdout.on('data', (d) => (out += d))
  child.stderr.on('data', (d) => (err += d))
  return new Promise((resolve) => child.once('exit', (code) => {
    const result = out.match(/^RESULT (.*)$/m), error = out.match(/^ERROR (.*)$/m)
    resolve({ code, result: result && JSON.parse(result[1]), error: error && JSON.parse(error[1]), err })
  }))
}
const must = async (context, script, command) => {
  const done = await run(context, script, command)
  assert.equal(done.code, 0, JSON.stringify(done.error) + done.err)
  return done.result
}

for (const server of databases) {
  describe(`file bytes in backups on ${server.server}`, () => {
    const postgres = server.server === 'postgres'
    // The tests that set the packet change the whole server: they run only when this file is started by itself, as ci.yml and test:all do, never inside `node --test` beside other files.
    const needsPacket = postgres ? 'PostgreSQL has no max_allowed_packet' : process.env.NODE_TEST_CONTEXT ? 'changes max_allowed_packet of the whole server: run `node tests/files-backup-database.test.mjs` by itself' : false
    const databasesMade = []
    let admin, original

    // A new empty database on the server, with a folder and config for the workers, and a connection of the test's own.
    async function fresh({ migrate = true } = {}) {
      const name = `files_${randomUUID().replaceAll('-', '').slice(0, 12)}`
      await admin.query(postgres ? `create database ${name}` : `create database ${name} character set utf8mb4 collate utf8mb4_bin`)
      const url = new URL(`/${name}`, server.url).href
      const db = await connect({ server: server.server, url })
      const shared = tmpFolder('akrogon-files-')
      writeFileSync(path.join(shared, 'config.json'), JSON.stringify({ pilotSecret: 'a'.repeat(64), tickSecret: 'b'.repeat(64), hosts: ['lodge.test'], database: { server: server.server, url } }))
      const context = { shared, folder: path.join(shared, 'backups') }
      const query = (text, values = []) => { let n = 0; return db.query(postgres ? text.replace(/\?/g, () => `$${++n}`) : text, values) }
      const made = { context, query, async drop() { await db.end(); rmSync(shared, { recursive: true, force: true }); await admin.query(`drop database if exists ${name}`) } }
      databasesMade.push(made)
      if (migrate) await must(context, 'restore-worker.mjs', { action: 'migrate' })
      return made
    }
    const schema = postgres ? 'current_schema()' : 'database()'
    const when = `2026-01-02 03:04:05.678${postgres ? '+00' : ''}`
    async function addFile({ query }, n, bytes, extra = {}) {
      await query('insert into files (id, body, min_rank, title, description, file_name, size, sha256, added_by_user_id, added_by_name, added_by_office, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [uuid(n), extra.body ?? 'lodge', extra.rank ?? 1, `Τίτλος ${n} 🏛`, null, `file-${n}.pdf`, bytes.length, sha(bytes), uuid(900), 'A. Secretary', 'Secretary', when])
      await query('insert into file_data (file_id, data) values (?, ?)', [uuid(n), bytes])
    }
    const seed = async (d, wanted = [1, 2, 3, 4, 5]) => { for (const [n, bytes] of Object.entries(samples())) if (wanted.includes(Number(n))) await addFile(d, Number(n), bytes) }
    const wipe = async ({ query }) => { await query('delete from file_data'); await query('delete from files') }
    // Everything about the files in the database, as the database sees it, to compare before and after.
    const state = async ({ query }) => JSON.stringify({
      files: await query('select id, size, sha256, removed_at from files order by id'),
      data: await query('select file_id, md5(data) as m, octet_length(data) as n from file_data order by file_id'),
    })
    // The bytes as the database holds them, in Node: the hash of what is stored must be the hash that was stored beside it.
    async function bytesHeld({ query }) {
      const out = {}
      for (const row of await query('select f.id as id, f.sha256 as digest, d.data as data from files f join file_data d on d.file_id = f.id order by f.id')) {
        assert.equal(sha(row.data), row.digest, `the bytes of ${row.id} are the bytes that were saved`)
        out[row.id] = sha(row.data)
      }
      return out
    }
    const backup = (d) => must(d.context, 'restore-worker.mjs', { action: 'backup' }).then((name) => path.join(d.context.folder, name))
    const backups = (d) => (existsSync(d.context.folder) ? readdirSync(d.context.folder) : [])
    const restore = (d, file) => run(d.context, 'restore-worker.mjs', { action: 'restore', file })
    // The packet of the whole server: only connections made afterwards see it, so the test's own connection (made earlier) is unaffected.
    async function withPacket(bytes, work) {
      await admin.query(`set global max_allowed_packet = ${Number(bytes)}`)
      try { return await work() } finally { await admin.query(`set global max_allowed_packet = ${Number(original)}`) }
    }

    before(async () => {
      admin = await connect(server)
      if (!postgres) original = (await admin.query('select @@global.max_allowed_packet as p'))[0].p
    })
    after(async () => {
      if (!postgres && admin) await admin.query(`set global max_allowed_packet = ${Number(original)}`).catch(() => {})
      for (const made of databasesMade) await made.drop().catch(() => {})
      await admin?.end()
    })

    test('the column holds 3 MiB, a file of 1 byte and the limits of the table are kept by the database', async () => {
      const d = await fresh()
      const type = (await d.query(`select data_type as t from information_schema.columns where table_schema = ${schema} and table_name = 'file_data' and column_name = 'data'`))[0].t
      assert.equal(type, postgres ? 'bytea' : 'mediumblob', 'a plain blob of MySQL and MariaDB would cut a file at 65 535 bytes')
      await seed(d)
      const held = await d.query('select file_id as id, octet_length(data) as n from file_data order by file_id')
      assert.deepEqual(held.map((r) => [r.id, Number(r.n)]), Object.entries(samples()).map(([n, bytes]) => [uuid(Number(n)), bytes.length]))
      assert.equal(Object.keys(await bytesHeld(d)).length, 5)
      // The checks of the table: a size of 0 or above 3 MiB, a rank or a body that does not exist.
      const row = (over) => ({ id: uuid(70), body: 'lodge', rank: 1, size: 10, ...over })
      for (const bad of [{ size: 0 }, { size: 3 * MiB + 1 }, { rank: 0 }, { rank: 5 }, { body: 'other' }]) {
        const r = row(bad)
        await assert.rejects(d.query('insert into files (id, body, min_rank, title, description, file_name, size, sha256, added_by_user_id, added_by_name, added_by_office, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [r.id, r.body, r.rank, 't', null, 'f.pdf', r.size, sha(Buffer.alloc(1)), uuid(900), 'A', 'S', when]), undefined, JSON.stringify(bad))
      }
    })

    test('a backup holds every byte exactly, restore gives the same sha256, and every table is in the backup', async (t) => {
      const d = await fresh()
      await seed(d)
      const before = await state(d), held = await bytesHeld(d)
      const started = Date.now()
      const file = await backup(d)
      const made = Date.now() - started
      const data = readBackup(file)
      assert.ok(data.hashMatches)
      // The backup's own text, read by a reader that shares no code with the app: the hex of every file is the hex of its bytes.
      const names = data.tables.file_data.columns.map((c) => c.name)
      assert.deepEqual(data.tables.file_data.rows.map((r) => r[names.indexOf('file_id')]), [1, 2, 3, 4, 5].map(uuid))
      for (const r of data.tables.file_data.rows) {
        const id = r[names.indexOf('file_id')], hex = r[names.indexOf('data')]
        assert.equal(typeof hex, 'string', 'not null')
        assert.equal(sha(Buffer.from(hex, 'hex')), held[id], `the backup holds the bytes of ${id}`)
        assert.equal(hex, hex.toLowerCase())
      }
      assert.equal(data.tables.files.rows.length, 5)
      // Every table of the models is in the backup, files and file_data with them.
      const snapshot = JSON.parse(readFileSync(path.join(root, 'src/migrations', postgres ? 'postgres' : 'mysql', '.snapshot.json'), 'utf8'))
      assert.deepEqual(Object.keys(data.tables).sort(), snapshot.tables.map((x) => x.name).sort())
      assert.ok('files' in data.tables && 'file_data' in data.tables)
      // The upload limit at this server's packet (the default is above 7 MiB on every server of the matrix).
      assert.equal((await must(d.context, 'files-worker.mjs', { action: 'limit' })).limit, 3 * MiB)

      await wipe(d)
      const restoreStarted = Date.now()
      const done = await restore(d, file)
      assert.equal(done.code, 0, JSON.stringify(done.error) + done.err)
      const restored = Date.now() - restoreStarted
      assert.deepEqual(done.result.rows.file_data, 5)
      assert.deepEqual(await bytesHeld(d), held, 'the same sha256 for every file')
      assert.equal(await state(d), before, 'rows, sizes and the md5 of every file are as they were')
      t.diagnostic(`backup of 5 files (6 MiB of bytes in 2 files of 3 MiB, and 3 small ones): ${made} ms; restore: ${restored} ms (this computer and server, not the host)`)
    })

    test('file_data is read two rows at a time: no page above 13 MB, and an exact multiple of the page size ends cleanly', async () => {
      const d = await fresh()
      await seed(d)
      const five = await must(d.context, 'files-worker.mjs', { action: 'pages' })
      assert.deepEqual(five.pages.map((p) => p.rows), [2, 2, 1])
      assert.ok(five.pages.every((p) => p.chars <= 13_000_000), `no page above 13 MB: ${JSON.stringify(five.pages)}`)
      assert.ok(five.pages[0].chars > 12_000_000, 'and a page of two 3 MiB files is the page that was meant')
      assert.equal(five.counts.file_data, 5)
      await d.query('delete from file_data where file_id = ?', [uuid(3)]) // the file of one byte: the two of 3 MiB stay together in the first page
      await d.query('delete from files where id = ?', [uuid(3)])
      const four = await must(d.context, 'files-worker.mjs', { action: 'pages' })
      assert.deepEqual(four.pages.map((p) => p.rows), [2, 2, 0], 'the last page is empty, and the table ends')
      assert.equal(four.counts.file_data, 4)
      await wipe(d)
      assert.deepEqual((await must(d.context, 'files-worker.mjs', { action: 'pages' })).pages.map((p) => p.rows), [0], 'an empty table is one empty page')
    })

    test('a restore into a lower max_allowed_packet is refused with ROW_TOO_LARGE and leaves the database as it was', { skip: needsPacket }, async () => {
      const d = await fresh()
      await seed(d)
      const file = await backup(d)
      const before = await state(d)
      await withPacket(4 * MiB, async () => {
        assert.equal((await must(d.context, 'files-worker.mjs', { action: 'limit' })).limit, 1.5 * MiB, 'the packet is the lowered one for the worker')
        const refused = await restore(d, file)
        assert.deepEqual([refused.error?.code, refused.error?.changed], ['ROW_TOO_LARGE', false], refused.err)
      })
      assert.equal(await state(d), before, 'nothing was dropped, nothing was loaded')
      assert.equal((await d.query('select count(*) as n from mikro_orm_migrations'))[0].n.toString(), String(migrationNames.length))
      const done = await restore(d, file) // and at the normal packet the same file restores
      assert.equal(done.code, 0, JSON.stringify(done.error) + done.err)
      assert.equal(await state(d), before)
    })

    test('a dump with max_allowed_packet below the hex of a file never saves a backup with missing bytes, and the upload limit keeps files inside it', { skip: needsPacket }, async (t) => {
      const d = await fresh()
      await seed(d) // the files of 3 MiB are 6 MiB as hex: more than a packet of 4 MiB
      const held = await bytesHeld(d)
      await withPacket(4 * MiB, async () => {
        const done = await run(d.context, 'restore-worker.mjs', { action: 'backup' })
        if (done.code === 0) { // a server that returns the whole hex anyway: then the backup must hold every byte
          t.diagnostic('this server returned hex() above its packet: the backup was made, and its bytes are checked')
          const data = readBackup(path.join(d.context.folder, done.result))
          const names = data.tables.file_data.columns.map((c) => c.name)
          for (const r of data.tables.file_data.rows) assert.equal(sha(Buffer.from(r[names.indexOf('data')], 'hex')), held[r[names.indexOf('file_id')]])
        } else {
          t.diagnostic('this server gave null for hex() above its packet: the backup was refused')
          assert.equal(done.error?.code, 'NULL_BYTES', JSON.stringify(done.error) + done.err)
          assert.deepEqual(backups(d), [], 'no backup file, and no temporary file, is left')
        }
      })
      // The limit that the packet gives is a file whose hex fits: a backup is made and restores, at that same packet.
      await wipe(d)
      await withPacket(4 * MiB, async () => {
        const { packet, limit } = await must(d.context, 'files-worker.mjs', { action: 'limit' })
        assert.deepEqual([packet, limit], [String(4 * MiB), 1.5 * MiB])
        const bytes = pseudo(limit, 77)
        await addFile(d, 77, bytes)
        const file = await backup(d)
        assert.equal(readBackup(file).tables.file_data.rows.length, 1)
        await wipe(d)
        const restored = await restore(d, file)
        assert.equal(restored.code, 0, JSON.stringify(restored.error) + restored.err)
        assert.deepEqual(await bytesHeld(d), { [uuid(77)]: sha(bytes) })
      })
    })

    test('a null where the model requires bytes refuses the backup on every server, and writes no backup', async () => {
      const d = await fresh()
      // The column is NOT NULL: this makes it nullable the way a failed hex() would show it, to see that the dump does not let it through.
      await d.query(postgres ? 'alter table file_data alter column data drop not null' : 'alter table file_data modify data mediumblob null')
      await seed(d, [3])
      await d.query('insert into file_data (file_id, data) values (?, ?)', [uuid(4), null])
      const done = await run(d.context, 'restore-worker.mjs', { action: 'backup' })
      assert.equal(done.error?.code, 'NULL_BYTES', JSON.stringify(done.error) + done.err)
      assert.deepEqual(backups(d), [])
      // A null in a column the model allows is saved as it is: the same database backs up once the bytes are there.
      await d.query('update file_data set data = ? where file_id = ?', [Buffer.from('x'), uuid(4)])
      assert.equal((await run(d.context, 'restore-worker.mjs', { action: 'backup' })).code, 0)
    })

    test('a table with a binary column that has no page size makes the dump refuse', async () => {
      const d = await fresh()
      await seed(d, [3])
      await d.query(`alter table pilot_events add column junk ${postgres ? 'bytea' : 'mediumblob'} null`)
      const done = await run(d.context, 'restore-worker.mjs', { action: 'backup' })
      assert.equal(done.error?.code, 'BINARY_NEEDS_SMALL_PAGE', JSON.stringify(done.error) + done.err)
      assert.deepEqual(backups(d), [], 'no backup, and no temporary file')
      await d.query('alter table pilot_events drop column junk')
      assert.equal((await run(d.context, 'restore-worker.mjs', { action: 'backup' })).code, 0, 'without the column the same database backs up')
    })

    // The update path makes this backup itself: it is made while the files migration is still to come (src/platform/migration.ts, a verified backup
    // before the migrations), and a failed update restores it. So this is not only for earlier development versions, and it stays.
    test('a backup made before the files migration restores, and the migration then gives empty tables for files', async () => {
      const at = migrationNames.indexOf(filesMigration)
      assert.ok(at > 0, 'the files migration exists and is not the first')
      const d = await fresh({ migrate: false })
      assert.deepEqual(await must(d.context, 'restore-worker.mjs', { action: 'migrate-upto', to: migrationNames[at - 1] }), migrationNames.slice(0, at))
      assert.ok((await must(d.context, 'restore-worker.mjs', { action: 'pending' })).includes(filesMigration))
      await d.query("insert into pilot_events (id, kind, process_id, detail, created_at) values (?, 'old', 'p', '{}', ?)", [uuid(1), when])
      const file = await backup(d) // the tables of a pending migration are not there yet, and are left out
      const data = readBackup(file)
      assert.ok(!('files' in data.tables) && !('file_data' in data.tables))
      assert.ok(!data.header.migrations.includes(filesMigration))
      const done = await restore(d, file)
      assert.equal(done.code, 0, JSON.stringify(done.error) + done.err)
      assert.ok(done.result.pending.includes(filesMigration))
      assert.deepEqual(await must(d.context, 'restore-worker.mjs', { action: 'migrate' }), migrationNames.slice(at))
      assert.equal((await d.query('select count(*) as n from files'))[0].n.toString(), '0')
      assert.equal((await d.query('select count(*) as n from file_data'))[0].n.toString(), '0')
      assert.equal((await d.query('select count(*) as n from pilot_events'))[0].n.toString(), '1', 'what the backup held is back')
    })
  })
}
