// Uploads in parts without a database: the kind read from bytes, the arithmetic of parts, and the parts on disk (a file each, joined in order, adopt into the store).
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import { tmpFolder } from './support/tmp.mjs'
import './support/ts-hooks.mjs'
const { PART_NUMBER, PART_SIZE, expectedPartSize, partsFor, sniffKind } = await import('../src/modules/files/upload-rules.ts')
const { adopt, assemble, incomingSize, incomingSlice, partPath, partWriter, storePath, unlinkIncoming } = await import('../src/platform/filestore.ts')

const dir = tmpFolder('akrogon-upload-')
after(() => rmSync(dir, { recursive: true, force: true }))
const root = path.join(dir, 'files')
const bytes = (...parts) => Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'latin1') : Buffer.from(p))))
const kind = (b, t = b.subarray(Math.max(0, b.length - 1024))) => sniffKind(b.subarray(0, 1024), t)
const zip = (name, data, extra = 0) => { const n = Buffer.from(name), head = Buffer.alloc(30); head.write('PK\x03\x04', 0, 'latin1'); head.writeUInt16LE(n.length, 26); head.writeUInt16LE(extra, 28); return bytes(head, n, Buffer.alloc(extra), data) }

test('a PDF is %PDF- at the start and %%EOF in the last 1 KB', () => {
  assert.equal(kind(bytes('%PDF-1.7\n', Buffer.alloc(5000, 1), '\n%%EOF\n')), 'pdf')
  assert.equal(kind(bytes('%PDF-1.7\n', Buffer.alloc(5000, 1))), null, 'cut off: no %%EOF')
  assert.equal(kind(bytes('%%EOF', Buffer.alloc(3000, 1), '%PDF-')), null)
  assert.equal(kind(bytes('<html><script>alert(1)</script></html>')), null, 'HTML named .pdf')
})
test('an EPUB is a zip whose first entry is mimetype reading application/epub+zip; any other zip is not one', () => {
  assert.equal(kind(zip('mimetype', 'application/epub+zip')), 'epub')
  assert.equal(kind(zip('mimetype', 'application/epub+zip', 4)), 'epub', 'with an extra field')
  assert.equal(kind(zip('mimetype', 'application/zip')), null)
  assert.equal(kind(zip('META-INF/x', 'application/epub+zip')), null)
  assert.equal(kind(bytes('PK\x03\x04')), null, 'a header with nothing after it')
})
test('the others by their first bytes: MOBI, JPEG, PNG, WebP, HEIC', () => {
  assert.equal(kind(bytes(Buffer.alloc(60), 'BOOKMOBI', Buffer.alloc(50))), 'mobi')
  assert.equal(kind(bytes([0xff, 0xd8, 0xff, 0xe0], Buffer.alloc(20))), 'jpeg')
  assert.equal(kind(bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], Buffer.alloc(20))), 'png')
  assert.equal(kind(bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 ')), 'webp')
  assert.equal(kind(bytes('RIFF', [1, 2, 3, 4], 'WAVEfmt ')), null)
  for (const brand of ['heic', 'heix', 'mif1']) assert.equal(kind(bytes([0, 0, 0, 24], 'ftyp', brand, Buffer.alloc(12))), 'heic', brand)
  assert.equal(kind(bytes([0, 0, 0, 24], 'ftypmp42', Buffer.alloc(12))), null, 'a video')
  for (const nothing of [Buffer.alloc(0), Buffer.from('x'), Buffer.alloc(2000)]) assert.equal(kind(nothing), null)
})
test('part arithmetic: every part is 4 MiB but the last, which is what is left; nothing outside', () => {
  assert.equal(PART_SIZE, 4 * 2 ** 20)
  assert.deepEqual([1, PART_SIZE, PART_SIZE + 1, 150 * 2 ** 20].map(partsFor), [1, 1, 2, 38])
  assert.deepEqual([0, 1, 2].map((n) => expectedPartSize(PART_SIZE * 2 + 5, n)), [PART_SIZE, PART_SIZE, 5])
  assert.equal(expectedPartSize(PART_SIZE, 0), PART_SIZE, 'an exact multiple has a full last part')
  for (const n of [-1, 1, 1.5, NaN, '0', null]) assert.equal(expectedPartSize(PART_SIZE, n), null, String(n))
  for (const size of [1, 777, PART_SIZE * 3 + 9]) { let sum = 0; for (let n = 0; n < partsFor(size); n++) sum += expectedPartSize(size, n); assert.equal(sum, size) }
  assert.deepEqual(['0', '37', '123456'].map((v) => PART_NUMBER.test(v)), [true, true, true])
  assert.deepEqual(['', '-1', '01', '1.0', '1234567', ' 1', '1e3'].map((v) => PART_NUMBER.test(v)), [false, false, false, false, false, false, false])
})
test('one write per part and two parts per upload at once; a stale temporary file of a crashed write is reclaimed', () => {
  const id = 'bbbbbbbb-1111-4222-8333-444455556666'
  const a = partWriter(id, 0, root)
  assert.throws(() => partWriter(id, 0, root), { code: 'BUSY' }, 'the same part twice')
  const b = partWriter(id, 1, root)
  assert.throws(() => partWriter(id, 2, root), { code: 'BUSY' }, 'a third part at once')
  a.discard()
  const c = partWriter(id, 2, root)
  b.discard(); c.discard()
  const tmp = path.join(path.dirname(partPath(id, 0, root)), '0.tmp')
  writeFileSync(tmp, 'old')
  assert.throws(() => partWriter(id, 0, root), { code: 'BUSY' }, 'a young leftover still blocks')
  const old = new Date(Date.now() - 3 * 60_000); utimesSync(tmp, old, old)
  const d = partWriter(id, 0, root)
  d.write(Buffer.from('new')); d.discard()
  assert.equal(existsSync(tmp), false)
})
test('parts written to files of their own, one twice, are joined in order into the whole file, which is adopted into the store in one rename', async () => {
  const id = 'aaaaaaaa-1111-4222-8333-444455556666'
  const whole = Buffer.from('0123456789abcdefghij'), part = 8
  const put = (n, bytes, cut = false) => { const w = partWriter(id, n, root); w.write(bytes.subarray(0, 3)); w.write(bytes.subarray(3)); if (cut) { w.discard(); w.discard(); return }; w.done(); w.done(); w.place() }
  put(2, whole.subarray(16)); put(1, whole.subarray(8, 16)); put(0, Buffer.from('wrong!!!')); put(0, whole.subarray(0, 8)); put(1, whole.subarray(8, 16)); put(1, Buffer.from('xxxxxxxx'), true)
  assert.deepEqual(readdirSync(path.dirname(partPath(id, 0, root))).sort(), ['0.part', '1.part', '2.part'], 'a resend replaced the part; a discarded one left nothing')
  const joined = await assemble(id, [0, 1, 2], root)
  assert.deepEqual(joined, { size: whole.length, sha256: createHash('sha256').update(whole).digest('hex') })
  assert.equal(incomingSize(id, root), whole.length)
  assert.equal(incomingSlice(id, 0, 1024, root).toString(), whole.toString())
  assert.equal(incomingSlice(id, 10, 1024, root).toString(), 'abcdefghij', 'a slice stops at the end')
  assert.equal(part * 2 + 4, whole.length)
  assert.equal((await assemble(id, [0, 1], root)).size, 16, 'only the parts named are joined')
  assert.throws(() => partWriter(id, '../x', root), { code: 'BAD_PART' })
  assert.throws(() => partWriter('not-a-uuid', 0, root), { code: 'BAD_ID' })
  await assemble(id, [0, 1, 2], root)
  adopt(id, id, root)
  assert.equal(incomingSize(id, root), null, 'no longer incoming')
  assert.equal(createHash('sha256').update(readFileSync(storePath(id, root))).digest('hex'), createHash('sha256').update(whole).digest('hex'))
  assert.equal(existsSync(storePath(id, root)), true)
  unlinkIncoming(id, root)
  assert.equal(existsSync(path.dirname(partPath(id, 0, root))), false, 'the folder of the parts goes with the upload')
})
