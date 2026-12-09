// The file store on disk (src/platform/filestore.ts): where a path can go, a put that is whole or not there, a range, and the checks the readiness screen reports. No database.
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import { tmpFolder } from './support/tmp.mjs'
import './support/ts-hooks.mjs' // resolves 'server-only' and extensionless imports, as for a worker
const { assertSafeRoot, incomingPath, linkProbe, open, put, readiness, sameDevice, stat, storePath, unlink } = await import('../src/platform/filestore.ts')

const dir = tmpFolder('akrogon-filestore-')
after(() => rmSync(dir, { recursive: true, force: true }))
const root = path.join(dir, 'files')
const ID = '0a1b2c3d-1111-4222-8333-444455556666'
const read = async (stream) => { const out = []; for await (const c of stream) out.push(c); return Buffer.concat(out).toString() }
const code = (f) => { try { f(); return 'no error' } catch (e) { return e.code } }

test('a path is built from a lowercase uuid only, and lands in store/<first two>/<id>', () => {
  assert.equal(storePath(ID, root), path.join(root, 'store', '0a', ID))
  assert.equal(incomingPath(ID, root), path.join(root, 'incoming', `${ID}.part`))
  for (const bad of ['../../etc/passwd', `${ID}/../x`, `${ID}\0`, ID.toUpperCase(), ID + 'a', ` ${ID}`, '', '..', null, undefined, 5, {}, [ID]]) {
    assert.equal(code(() => storePath(bad, root)), 'BAD_ID', String(bad))
    assert.equal(code(() => incomingPath(bad, root)), 'BAD_ID', String(bad))
  }
})

test('a root inside a release slot or the web root is refused, also through a link', () => {
  for (const bad of ['public_html/files', 'web/slot-a/shared/files', 'web/current/files', 'app/releases/1.0.0/files']) assert.equal(code(() => assertSafeRoot(path.join(dir, bad))), 'STORE_UNSAFE', bad)
  assert.equal(code(() => assertSafeRoot(root)), 'no error')
  mkdirSync(path.join(dir, 'public_html'))
  symlinkSync(path.join(dir, 'public_html'), path.join(dir, 'looks-fine'))
  assert.equal(code(() => assertSafeRoot(path.join(dir, 'looks-fine', 'files'))), 'STORE_UNSAFE')
})

test('a put is whole or not there: bytes, size, no leftover, and a stream that fails leaves nothing', async () => {
  assert.equal(await put(ID, Buffer.from('hello world'), root), 11)
  assert.equal(readFileSync(storePath(ID, root), 'utf8'), 'hello world')
  assert.equal(statSync(storePath(ID, root)).mode & 0o777, 0o600)
  assert.deepEqual(readdirSync(path.join(root, 'incoming')), [])
  const other = '0a1b2c3d-1111-4222-8333-444455557777'
  async function* broken() { yield Buffer.from('half'); throw new Error('network') }
  await assert.rejects(put(other, broken(), root), /network/)
  assert.equal(existsSync(storePath(other, root)), false)
  assert.deepEqual(readdirSync(path.join(root, 'incoming')), [])
  async function* parts() { yield Buffer.from('ab'); yield Buffer.from('cd') }
  assert.equal(await put(other, parts(), root), 4)
  assert.equal(readFileSync(storePath(other, root), 'utf8'), 'abcd')
})

test('open gives the whole file or a byte range, refuses a range outside it, and a missing or linked file is null', async () => {
  const file = open(ID, undefined, root)
  assert.deepEqual([file.size, file.start, file.end, await read(file.stream)], [11, 0, 10, 'hello world'])
  const part = open(ID, { start: 6, end: 10 }, root)
  assert.equal(await read(part.stream), 'world')
  assert.equal(await read(open(ID, { start: 3, end: 3 }, root).stream), 'l')
  for (const bad of [{ start: 5, end: 11 }, { start: -1, end: 2 }, { start: 4, end: 3 }, { start: 0.5, end: 2 }, { start: NaN, end: 2 }]) assert.equal(code(() => open(ID, bad, root)), 'BAD_RANGE', JSON.stringify(bad))
  assert.equal(open('0a1b2c3d-1111-4222-8333-000000000000', undefined, root), null)
  assert.deepEqual(stat(ID, root), { path: storePath(ID, root), size: 11 })
  const linked = '0a1b2c3d-1111-4222-8333-999999999999'
  mkdirSync(path.dirname(storePath(linked, root)), { recursive: true })
  symlinkSync(storePath(ID, root), storePath(linked, root))
  assert.equal(stat(linked, root), null)
  assert.equal(open(linked, undefined, root), null)
})

test('unlink removes the bytes and does not mind a file that is not there', () => {
  unlink(ID, root)
  unlink(ID, root)
  assert.equal(stat(ID, root), null)
})

test('the link probe and the readiness report: same disk, link works, free space, and nothing left behind', () => {
  const backups = path.join(dir, 'backups')
  assert.equal(sameDevice(backups, root), true)
  assert.equal(linkProbe(backups, root), true)
  assert.deepEqual(readdirSync(backups), [])
  assert.deepEqual(readdirSync(path.join(root, 'incoming')), [])
  const r = readiness(root, backups)
  assert.deepEqual([r.path, r.writable, r.sameDevice, r.link], [root, true, true, true])
  assert.ok(r.freeBytes > 0)
  writeFileSync(path.join(dir, 'a-file'), '')
  const broken = readiness(path.join(dir, 'a-file', 'files'), backups)
  assert.deepEqual([broken.writable, broken.link], [false, false])
})

test('nothing under src/modules/files touches the disk except through the file store', () => {
  const folder = path.join(import.meta.dirname, '..', 'src', 'modules', 'files')
  for (const name of readdirSync(folder)) assert.doesNotMatch(readFileSync(path.join(folder, name), 'utf8'), /from '(node:)?(fs|fs\/promises)'/, name)
})
