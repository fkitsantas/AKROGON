// The files of a backup (src/platform/backup.ts, backup-files.ts), on a real database: every file in every backup, a removed file kept until the backup is replaced, a failed backup that leaves
// the current one, restore into an empty store, and the files part of the pre-update gate. Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it was written
// (the one slot for heavy work was taken): if a test fails, read the first failure before judging the code or the test. No built release is needed: workers run the source.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { connect, readBackup } from './support/backups.mjs'
import { dropAll, dropBytes, putBytes } from './support/files-store.mjs'
import { tmpFolder } from './support/tmp.mjs'

const root = path.resolve(import.meta.dirname, '..')
const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('backup files tests', { skip: 'TEST_DATABASES is not set' }, () => {})

function run(context, command) {
  const flags = ['-r', path.join(root, 'tests/support/die-with-parent.cjs'), '--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs')]
  const child = spawn(process.execPath, [...flags, path.join(root, 'tests/support/restore-worker.mjs'), JSON.stringify(command)], { env: { PATH: process.env.PATH, AKROGON_SHARED: context.shared, AKROGON_VERSION: '9.9.9' }, cwd: root })
  let out = '', err = ''
  child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (err += d))
  return new Promise((resolve) => child.once('exit', (code) => resolve({ code, result: JSON.parse(out.match(/^RESULT (.*)$/m)?.[1] ?? 'null'), error: JSON.parse(out.match(/^ERROR (.*)$/m)?.[1] ?? 'null'), err })))
}
const must = async (context, command) => { const done = await run(context, command); assert.equal(done.code, 0, JSON.stringify(done.error) + done.err); return done.result }

for (const server of databases) {
  describe(`backup files on ${server.server}`, { concurrency: 1 }, () => {
    const postgres = server.server === 'postgres'
    let admin, db, name, context, folder
    const query = (text, values = []) => { let n = 0; return db.query(postgres ? text.replace(/\?/g, () => `$${++n}`) : text, values) }
    const at = `2026-01-02 03:04:05.678${postgres ? '+00' : ''}`
    const backup = async () => must(context, { action: 'backup' })
    const links = (backupName) => path.join(folder, `${backupName}.files`)
    const entries = () => readdirSync(folder).sort()
    async function file(bytes, { removed = false } = {}) {
      const id = randomUUID()
      await query(`insert into files (id, body, min_rank, title, file_name, size, kind, sha256, added_by_user_id, added_by_name, added_by_office, created_at, removed_at) values (?, 'lodge', 2, 'T', 'x.pdf', ?, 'pdf', ?, ?, 'N', 'O', ?, ?)`,
        [id, Buffer.byteLength(bytes), 'a'.repeat(64), randomUUID(), at, removed ? at : null])
      putBytes(context.shared, id, bytes)
      return id
    }
    const clean = async () => {
      dropAll(context.shared)
      await query('delete from files'); await query("delete from audit_entries where record_type = 'file'")
      rmSync(folder, { recursive: true, force: true })
    }

    before(async () => {
      admin = await connect(server)
      name = `bkfiles_${randomUUID().replaceAll('-', '').slice(0, 12)}`
      await admin.query(postgres ? `create database ${name}` : `create database ${name} character set utf8mb4 collate utf8mb4_bin`)
      const url = new URL(`/${name}`, server.url).href
      db = await connect({ server: server.server, url })
      const shared = tmpFolder('akrogon-bkfiles-')
      writeFileSync(path.join(shared, 'config.json'), JSON.stringify({ pilotSecret: 'a'.repeat(64), tickSecret: 'b'.repeat(64), hosts: ['lodge.test'], database: { server: server.server, url } }))
      context = { shared, server: server.server, url }
      folder = path.join(shared, 'backups')
      await must(context, { action: 'migrate' })
    })
    after(async () => {
      await db?.end()
      if (admin) { await admin.query(`drop database if exists ${name}`); await admin.end() }
      if (context) rmSync(context.shared, { recursive: true, force: true })
    })

    test('every live file is in the backup as a link to the same bytes, a removed file is not, and a backup of no files has no folder', async () => {
      await clean()
      const empty = await backup()
      assert.deepEqual(entries(), [empty], 'no files: no folder')
      const a = await file('alpha'), b = await file('bravo'), gone = await file('charlie', { removed: true })
      const made = await backup()
      assert.deepEqual(entries(), [made, `${made}.files`], 'the new one replaced the old one, and its folder is beside it')
      assert.deepEqual(readdirSync(links(made)).sort(), [a, b].sort())
      assert.equal(readFileSync(path.join(links(made), a), 'utf8'), 'alpha')
      assert.equal(statSync(path.join(links(made), a)).ino, statSync(path.join(context.shared, 'files', 'store', a.slice(0, 2), a)).ino)
      assert.equal(existsSync(path.join(links(made), gone)), false)
      assert.equal(statSync(links(made)).mode & 0o777, 0o700)
    })

    test('a file removed afterwards stays in the backup, and goes only when the backup is replaced', async () => {
      await clean()
      const a = await file('alpha'), b = await file('bravo')
      const first = await backup()
      await query('update files set removed_at = ? where id = ?', [at, b]); dropBytes(context.shared, b) // removed, and the sweep has unlinked it
      assert.equal(readFileSync(path.join(links(first), b), 'utf8'), 'bravo', 'the backup still holds it')
      const second = await backup()
      assert.deepEqual(entries(), [second, `${second}.files`], 'the old backup and its folder went together')
      assert.deepEqual(readdirSync(links(second)), [a])
      assert.equal(readBackup(path.join(folder, second)).tables.files.rows.length, 2, 'the row of a removed file is still in the dump')
    })

    test('a failed backup leaves the current one and its files untouched, and no temporary file or folder', async () => {
      await clean()
      const a = await file('alpha')
      const current = await backup()
      const before = readFileSync(path.join(folder, current))
      const missing = await file('bravo'); dropBytes(context.shared, missing) // a live row with no bytes
      const done = await run(context, { action: 'backup' })
      assert.equal(done.error?.code, 'FILE_MISSING', done.err.slice(0, 300))
      assert.deepEqual(entries(), [current, `${current}.files`])
      assert.deepEqual(readFileSync(path.join(folder, current)), before)
      assert.equal(readFileSync(path.join(links(current), a), 'utf8'), 'alpha')
    })

    test('leftovers of a killed backup, a folder of links and a folder whose backup never appeared, are removed by the next one', async () => {
      await clean()
      await file('alpha')
      mkdirSync(folder, { recursive: true })
      const half = path.join(folder, `.akrogon-backup-${randomUUID()}.tmp.files.tmp`), dead = path.join(folder, 'akrogon-20200101T000000000Z-0.0.1.ndjson.gz.files')
      for (const d of [half, dead]) { mkdirSync(d); writeFileSync(path.join(d, randomUUID()), 'x') }
      const made = await backup()
      assert.deepEqual(entries(), [made, `${made}.files`])
    })

    test('a restore into an empty store links every file back from the backup, and a second restore changes nothing', async () => {
      await clean()
      const a = await file('alpha'), b = await file('bravo')
      const made = await backup()
      dropAll(context.shared); await query('delete from files')
      const done = await must(context, { action: 'restore', file: path.join(folder, made) })
      assert.ok(done)
      for (const [id, text] of [[a, 'alpha'], [b, 'bravo']]) assert.equal(readFileSync(path.join(context.shared, 'files', 'store', id.slice(0, 2), id), 'utf8'), text)
      assert.equal((await query('select count(*) as n from files'))[0].n.toString(), '2')
      await must(context, { action: 'restore', file: path.join(folder, made) })
      assert.equal(readFileSync(path.join(context.shared, 'files', 'store', a.slice(0, 2), a), 'utf8'), 'alpha')
    })

    test('a restore whose backup lacks a file refuses before the database is touched', async () => {
      await clean()
      const a = await file('alpha'), made = await backup()
      dropAll(context.shared); rmSync(path.join(links(made), a))
      await query("update files set title = 'kept as it is'")
      const done = await run(context, { action: 'restore', file: path.join(folder, made) })
      assert.deepEqual([done.error?.code, done.error?.changed], ['FILES_MISSING', false])
      assert.equal((await query('select title from files'))[0].title, 'kept as it is')
    })

    test('the pre-update gate accepts a backup with every link, and refuses a missing link, a link of another size and a damaged file until the file is checked again', async () => {
      await clean()
      const a = await file('alpha'), made = await backup()
      const gate = () => run(context, { action: 'files-gate', file: path.join(folder, made) })
      assert.equal((await gate()).result, 1)
      const link = path.join(links(made), a)
      const keep = readFileSync(link)
      rmSync(link); assert.equal((await gate()).error?.code, 'NO_BACKUP', 'a missing link')
      writeFileSync(link, 'alp'); assert.equal((await gate()).error?.code, 'NO_BACKUP', 'a link of another size')
      rmSync(link); writeFileSync(link, keep)
      assert.equal((await gate()).result, 1)
      const entry = (when) => query("insert into audit_entries (id, actor_kind, actor_id, actor_name, office_id, office_name, action, record_type, record_id, changes, result, created_at) values (?, 'schedule', null, 'Scheduled file check', null, null, 'file.damaged', 'file', ?, null, 'ok', ?)", [randomUUID(), a, when])
      await entry(at)
      assert.equal((await gate()).error?.code, 'FILE_DAMAGED', 'never verified, and an entry')
      await query(`update files set verified_at = ?`, [`2026-01-03 00:00:00.000${postgres ? '+00' : ''}`])
      assert.equal((await gate()).result, 1, 'a later check that found the file whole lifts it')
      await entry(`2026-01-04 00:00:00.000${postgres ? '+00' : ''}`)
      assert.equal((await gate()).error?.code, 'FILE_DAMAGED', 'an entry newer than the check')
    })
  })
}
