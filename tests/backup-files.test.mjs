// The files of a backup (src/platform/backup-files.ts): the manifest read from a dump, hard links with their sizes checked, links put back before a restore, and the space only a backup holds.
// Temporary folders only; no database. The order of the rename and the leftovers of createBackup need a database: tests/backup-files-database.test.mjs.
import assert from 'node:assert/strict'
import { existsSync, lstatSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import { tmpFolder } from './support/tmp.mjs'
import './support/ts-hooks.mjs'
const { checkLinks, filesFolder, heldBytes, linkInto, manifest, relink } = await import('../src/platform/backup-files.ts')
const { put, storePath } = await import('../src/platform/filestore.ts')

const dir = tmpFolder('akrogon-backup-files-')
after(() => rmSync(dir, { recursive: true, force: true }))
const code = (f) => { try { f(); return 'no error' } catch (e) { return e.code } }
let n = 0
const id = () => `0a1b2c3d-1111-4222-8333-${String(++n).padStart(12, '0')}`
const fresh = () => { const root = path.join(dir, `store-${++n}`); return { root, out: path.join(dir, `out-${n}`) } }
const add = async (root, bytes) => { const x = id(); await put(x, Buffer.from(bytes), root); return x }

test('the manifest lists the live rows of the files table only, in any column order, and nothing from other tables', () => {
  const live = id(), gone = id(), other = id()
  const m = manifest()
  for (const line of [
    '{"table":"jobs","columns":[{"name":"id","type":"char"},{"name":"removed_at","type":"datetime"}]}', JSON.stringify([other, null]),
    '{"table":"files","columns":[{"name":"removed_at","type":"datetime"},{"name":"sha256","type":"char"},{"name":"id","type":"char"},{"name":"size","type":"bigint"}]}',
    JSON.stringify([null, 'ab', live, '12']), JSON.stringify(['2026-01-01 00:00:00.000', 'cd', gone, '5']),
  ]) m.onLine(line)
  assert.deepEqual(m.entries, [{ id: live, size: 12, sha256: 'ab' }])
})

test('a row that names a path, a bad size or leaves out a column is BAD_BACKUP', () => {
  const head = '{"table":"files","columns":[{"name":"id","type":"char"},{"name":"size","type":"bigint"},{"name":"sha256","type":"char"},{"name":"removed_at","type":"datetime"}]}'
  for (const row of [['../x', '1', 'a', null], [id(), 'x', 'a', null], [id(), '-1', 'a', null], [id(), '1.5', 'a', null]]) {
    const m = manifest(); m.onLine(head)
    assert.equal(code(() => m.onLine(JSON.stringify(row))), 'BAD_BACKUP', JSON.stringify(row))
  }
  assert.equal(code(() => manifest().onLine('{"table":"files","columns":[{"name":"id","type":"char"}]}')), 'BAD_BACKUP')
})

test('linkInto makes a hard link of each file with the same bytes and inode, and keeps them after the store entry goes', async () => {
  const { root, out } = fresh(), a = await add(root, 'alpha'), b = await add(root, 'bravo!')
  linkInto([{ id: a, size: 5, sha256: '' }, { id: b, size: 6, sha256: '' }], out, Infinity, root)
  assert.equal(statSync(path.join(out, a)).ino, statSync(storePath(a, root)).ino)
  assert.equal(statSync(path.join(out, a)).nlink, 2)
  rmSync(storePath(a, root))
  assert.equal(readFileSync(path.join(out, a), 'utf8'), 'alpha', 'a removed file keeps its bytes in the backup')
  assert.equal(heldBytes(out), 5, 'only the file gone from the store is held only by the backup')
})

test('linkInto: a missing file, a size other than the row, and a deadline that has passed each refuse with their own code', async () => {
  const one = fresh(), a = await add(one.root, 'alpha')
  assert.equal(code(() => linkInto([{ id: id(), size: 1, sha256: '' }], one.out, Infinity, one.root)), 'FILE_MISSING')
  const two = fresh(); await put(a, Buffer.from('alpha'), two.root)
  assert.equal(code(() => linkInto([{ id: a, size: 4, sha256: '' }], two.out, Infinity, two.root)), 'FILE_CHANGED')
  const three = fresh(), many = []
  for (let i = 0; i < 300; i++) many.push({ id: await add(three.root, 'x'), size: 1, sha256: '' })
  assert.equal(code(() => linkInto(many, three.out, Date.now() - 1, three.root)), 'TOO_SLOW')
})

test('checkLinks refuses a missing link, a link of another size, and a link that is a symlink', async () => {
  const { root, out } = fresh(), a = await add(root, 'alpha'), b = await add(root, 'bravo')
  linkInto([{ id: a, size: 5, sha256: '' }], out, Infinity, root)
  assert.equal(code(() => checkLinks([{ id: a, size: 5, sha256: '' }], out)), 'no error')
  assert.equal(code(() => checkLinks([{ id: a, size: 6, sha256: '' }], out)), 'FILES_MISSING')
  assert.equal(code(() => checkLinks([{ id: b, size: 5, sha256: '' }], out)), 'FILES_MISSING')
  rmSync(path.join(out, a)); symlinkSync(storePath(a, root), path.join(out, a))
  assert.equal(code(() => checkLinks([{ id: a, size: 5, sha256: '' }], out)), 'FILES_MISSING')
})

test('relink puts back a file the store lacks, leaves one that is there, and a second run changes nothing', async () => {
  const { root, out } = fresh(), a = await add(root, 'alpha'), b = await add(root, 'bravo')
  const entries = [{ id: a, size: 5, sha256: '' }, { id: b, size: 5, sha256: '' }]
  linkInto(entries, out, Infinity, root)
  rmSync(storePath(a, root)); writeFileSync(storePath(b, root), 'other') // a is gone, b is there (and is not replaced)
  relink(entries, out, root)
  assert.equal(readFileSync(storePath(a, root), 'utf8'), 'alpha')
  assert.equal(statSync(storePath(a, root)).ino, statSync(path.join(out, a)).ino)
  assert.equal(readFileSync(storePath(b, root), 'utf8'), 'other')
  relink(entries, out, root)
  assert.equal(lstatSync(storePath(a, root)).nlink, 2)
})

test('relink into an empty store works, and refuses before changing anything when the folder lacks a file', async () => {
  const { root, out } = fresh(), a = await add(root, 'alpha'), lost = id()
  linkInto([{ id: a, size: 5, sha256: '' }], out, Infinity, root)
  const empty = path.join(dir, `empty-${++n}`)
  const entries = [{ id: a, size: 5, sha256: '' }, { id: lost, size: 3, sha256: '' }]
  assert.equal(code(() => relink(entries, out, empty)), 'FILES_MISSING')
  assert.equal(existsSync(storePath(a, empty)), false, 'nothing was linked')
  relink(entries.slice(0, 1), out, empty)
  assert.equal(readFileSync(storePath(a, empty), 'utf8'), 'alpha')
})

test('the folder of a backup is named after it', () => assert.equal(filesFolder('x.ndjson.gz'), 'x.ndjson.gz.files'))

test('the manifest also lists every row of mail_attachments (they have no removed_at: a removed file has no row)', () => {
  const kept = id()
  const m = manifest()
  m.onLine('{"table":"mail_attachments","columns":[{"name":"id","type":"char"},{"name":"mailbox_id","type":"char"},{"name":"size","type":"bigint"},{"name":"sha256","type":"char"}]}')
  m.onLine(JSON.stringify([kept, id(), '40', 'ef']))
  assert.deepEqual(m.entries, [{ id: kept, size: 40, sha256: 'ef' }])
  assert.throws(() => manifest().onLine('{"table":"mail_attachments","columns":[{"name":"id","type":"char"}]}'), (e) => e.code === 'BAD_BACKUP', 'a table that leaves out a column is refused')
})
