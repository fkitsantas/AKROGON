// What a backup of file bytes needs that no database is needed to check (docs/research/plan-members-and-files.md, section 8): the rules in
// src/platform/db/dump-rules.ts, the column type, and the backup checker with a 3 MiB file. The database half is tests/files-backup-database.test.mjs.
// The sources are TypeScript and Node 22.17 strips types only with a flag, so a child process runs them.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { tmpFolder } from './support/tmp.mjs'

const root = path.resolve(import.meta.dirname, '..')
const dir = tmpFolder('akrogon-files-backup-')
after(() => rmSync(dir, { recursive: true, force: true }))

// Runs `body` as a module in a child process and returns what it printed as JSON.
function node(body, ...args) {
  const r = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs'), '--input-type=module', '-e', body, ...args], { encoding: 'utf8', cwd: root })
  assert.equal(r.status, 0, r.stderr)
  return JSON.parse(r.stdout.trim().split('\n').pop())
}
const rules = path.join(root, 'src/platform/db/dump-rules.ts')
const MiB = 2 ** 20

test('a table with bytes is paged by two rows, a plain table by 500, and a table with bytes and no page size is refused', () => {
  const out = node(`import * as r from ${JSON.stringify(rules)}
    const code = (f) => { try { f(); return 'no error' } catch (e) { return e.code } }
    console.log(JSON.stringify({
      files: r.pageSize('file_data', [{ type: 'char' }, { type: 'mediumblob' }]),
      plain: r.pageSize('jobs', [{ type: 'char' }, { type: 'int' }]),
      notListed: ['blob', 'mediumblob', 'longblob', 'varbinary', 'bytea', 'bit'].map((type) => code(() => r.pageSize('some_table', [{ type: 'int' }, { type }]))),
      // A name from Object.prototype is not a listed table.
      proto: code(() => r.pageSize('constructor', [{ type: 'bytea' }])),
      protoPlain: r.pageSize('constructor', [{ type: 'int' }]),
      page: r.PAGE,
    }))`)
  assert.deepEqual(out, { files: 2, plain: 500, notListed: Array(6).fill('BINARY_NEEDS_SMALL_PAGE'), proto: 'BINARY_NEEDS_SMALL_PAGE', protoPlain: 500, page: 500 })
})

test('two rows of the biggest file are one page that is smaller than the longest line the checker accepts', () => {
  const out = node(`import * as r from ${JSON.stringify(rules)}
    import { MAX_LINE } from ${JSON.stringify(path.join(root, 'src/platform/verify-backup.ts'))}
    console.log(JSON.stringify({ page: r.PAGE_BY_TABLE.get('file_data'), fileMax: r.FILE_MAX, maxLine: MAX_LINE }))`)
  const hexOfOne = 2 * out.fileMax, uuid = 36 + '["","]'.length
  assert.equal(out.page, 2)
  assert.equal(out.fileMax, 3 * MiB)
  assert.ok(hexOfOne + uuid < out.maxLine, 'one row is below the longest line')
  assert.ok(out.page * (hexOfOne + uuid) < 13_000_000, 'a page is below 13 MB of text')
})

test('a null where the model requires a value is refused, and a null where it allows one is not', () => {
  const out = node(`import * as r from ${JSON.stringify(rules)}
    const code = (f) => { try { f(); return 'no error' } catch (e) { return e.code } }
    const props = { fileId: { fieldNames: ['file_id'], nullable: false }, data: { fieldNames: ['data'] }, note: { fieldNames: ['note'], nullable: true } }
    const columns = [{ name: 'file_id' }, { name: 'data' }, { name: 'note' }, { name: 'extra' }]
    const required = r.requiredColumns(props, columns)
    console.log(JSON.stringify({
      required,
      bytesNull: code(() => r.refuseNull(required, ['a', null, null, null])),
      keyNull: code(() => r.refuseNull(required, [null, 'aa', null, null])),
      allowed: code(() => r.refuseNull(required, ['a', 'aa', null, null])),
      emptyIsNotNull: code(() => r.refuseNull(required, ['a', '', 'x', 'y'])),
    }))`)
  assert.deepEqual(out, { required: [true, true, false, false], bytesNull: 'NULL_BYTES', keyNull: 'NULL_BYTES', allowed: 'no error', emptyIsNotNull: 'no error' })
})

test('the upload limit leaves room for the hex of a file in one packet, at most 3 MiB', () => {
  const out = node(`import { uploadLimit } from ${JSON.stringify(rules)}
    console.log(JSON.stringify([16 * 1048576, 64 * 1048576, 8 * 1048576, 7340032, 4 * 1048576, 4000000, 2 * 1048576, 1048576, 1048575, 0, -5, NaN, Infinity].map((p) => uploadLimit(p))))`)
  assert.deepEqual(out, [3 * MiB, 3 * MiB, 3 * MiB, 3 * MiB, 1.5 * MiB, 1475712, 524288, 0, 0, 0, 0, 0, 3 * MiB])
  // The reason for the formula: the hex of the biggest file the limit allows, plus the statement's own margin, is below the packet.
  for (const packet of [2 * MiB, 3 * MiB, 4 * MiB, 4000000, 5 * MiB, 7 * MiB, 8 * MiB, 16 * MiB]) {
    const limit = node(`import { uploadLimit } from ${JSON.stringify(rules)}; console.log(uploadLimit(${packet}))`)
    assert.ok(2 * limit + 64 * 1024 <= packet, `a file of ${limit} bytes in a packet of ${packet}`)
  }
})

test('the column for bytes holds 3 MiB on MariaDB, MySQL and PostgreSQL', () => {
  const out = node(`import { MySqlPlatform } from '@mikro-orm/mysql'
    import { MariaDbPlatform } from '@mikro-orm/mariadb'
    import { PostgreSqlPlatform } from '@mikro-orm/postgresql'
    import { BlobType } from '@mikro-orm/core'
    import { MediumBlobType } from ${JSON.stringify(path.join(root, 'src/modules/files/blob-type.ts'))}
    const own = new MediumBlobType(), plain = new BlobType()
    console.log(JSON.stringify(Object.fromEntries([['mysql', new MySqlPlatform()], ['mariadb', new MariaDbPlatform()], ['postgres', new PostgreSqlPlatform()]].map(([name, platform]) => [name, [own.getColumnType({}, platform), plain.getColumnType({}, platform)]]))))`)
  // [ours, MikroORM's own]: the own blob of MySQL is 65 535 bytes, and PostgreSQL's is already unlimited.
  assert.deepEqual(out, { mysql: ['mediumblob', 'blob'], mariadb: ['mediumblob', 'blob'], postgres: ['bytea', 'bytea'] })
})

// --- The backup checker with the biggest file ------------------------------------------------------------------------------------------
const header = '{"format":1,"version":"1.0.0","database":"mysql","migrations":[],"createdAt":"2026-01-01T00:00:00.000Z"}'
const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const hashOf = (parts) => createHash('sha256').update(parts.map((l) => l + '\n').join('')).digest('hex')
function check(name, rows, hashRows = rows) {
  const lines = [header, '{"table":"file_data","columns":[{"name":"file_id","type":"char"},{"name":"data","type":"mediumblob"}]}', ...rows.map((r) => JSON.stringify(r))]
  const file = path.join(dir, name)
  writeFileSync(file, gzipSync([...lines, JSON.stringify({ trailer: { rows: { file_data: rows.length }, sha256: hashOf([header, lines[1], ...hashRows.map((r) => JSON.stringify(r))]) } })].map((l) => l + '\n').join('')))
  const started = Date.now()
  const out = node(`import { verifyBackup } from ${JSON.stringify(path.join(root, 'src/platform/verify-backup.ts'))}
    try { const r = await verifyBackup(process.argv[1]); console.log(JSON.stringify({ rows: r.rows })) } catch (e) { console.log(JSON.stringify({ error: e.code })) }`, file)
  return { out, ms: Date.now() - started }
}

test('the checker accepts a page of two 3 MiB files, and many such lines, and refuses one that was cut', (t) => {
  const big = Buffer.alloc(3 * MiB, 0xab).toString('hex'), all = Buffer.from(Array.from({ length: 3 * MiB }, (_, i) => i % 256)).toString('hex')
  const one = check('two.gz', [[uuid(1), big], [uuid(2), all]])
  assert.deepEqual(one.out, { rows: { file_data: 2 } })
  const forty = check('forty.gz', Array.from({ length: 14 }, (_, i) => [uuid(i), i % 2 ? big : all])) // 14 x 3 MiB = 42 MiB, the size of a full store of files
  assert.deepEqual(forty.out, { rows: { file_data: 14 } })
  t.diagnostic(`verifying 2 rows of 3 MiB: ${one.ms} ms; 14 rows (42 MiB of bytes, 84 MB of hex): ${forty.ms} ms (this computer, including starting Node)`)
  // A file with the bytes of a row cut short, under the hash of the whole one, is not accepted: the sha256 line is what catches it.
  const cut = check('cut.gz', [[uuid(1), big.slice(0, -2)]], [[uuid(1), big]])
  assert.deepEqual(cut.out, { error: 'BAD_BACKUP' })
})
