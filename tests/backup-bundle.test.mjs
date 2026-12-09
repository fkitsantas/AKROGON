// The whole-backup tar (src/platform/backup-bundle.ts) and scripts/verify-bundle.mjs: header bytes, exact size, ranges, and a check of a bundle that is made and then damaged.
// Temporary folders only; no database, no release. The route's permission and entry need a database: tests/history-database.test.mjs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import { gzipSync } from 'node:zlib'
import { verifyBundle } from '../scripts/verify-bundle.mjs'
import { tmpFolder } from './support/tmp.mjs'
import './support/ts-hooks.mjs'
const { bundleStream, etagOf, header, parseRange, plan, totalSize } = await import('../src/platform/backup-bundle.ts')

const dir = tmpFolder('akrogon-bundle-')
after(() => rmSync(dir, { recursive: true, force: true }))
const collect = async (stream) => Buffer.concat(await Array.fromAsync(stream))
const sha = (b) => createHash('sha256').update(b).digest('hex')

// A backup of three files (one empty, one exactly a block, one of odd size) and a dump whose files table names them.
const NAME = 'akrogon-20260101T000000000Z-0.0.8.ndjson.gz'
const contents = [Buffer.alloc(0), Buffer.alloc(512, 7), Buffer.from('hello, lodge')]
const ids = contents.map(() => randomUUID()).sort()
function makeBackup(root, lines = null) {
  mkdirSync(path.join(root, `${NAME}.files`), { recursive: true })
  ids.forEach((id, i) => writeFileSync(path.join(root, `${NAME}.files`, id), contents[i]))
  const rows = lines ?? [
    JSON.stringify({ table: 'files', columns: ['id', 'size', 'sha256', 'removed_at'].map((name) => ({ name })) }),
    ...ids.map((id, i) => JSON.stringify([id, String(contents[i].length), sha(contents[i]), null])),
    JSON.stringify([randomUUID(), '5', 'f'.repeat(64), '2026-01-01T00:00:00Z']), // a removed file: not in the folder, not needed
  ]
  writeFileSync(path.join(root, NAME), gzipSync(rows.join('\n') + '\n'))
  return plan(path.join(root, NAME), path.join(root, `${NAME}.files`))
}
const entries = makeBackup(dir)
const full = await collect(bundleStream(entries))

test('a header is a ustar header: name, mode 0600, octal size, fixed mtime, a checksum that adds up', () => {
  const h = header('akrogon-backup/files/x', 1234)
  assert.equal(h.length, 512)
  assert.equal(h.toString('latin1', 0, 22), 'akrogon-backup/files/x')
  assert.equal(h.toString('latin1', 100, 107), '0000600')
  assert.equal(h.toString('latin1', 124, 135), '00000002322')
  assert.equal(h.toString('latin1', 136, 147), '00000000000')
  assert.equal(h.toString('latin1', 257, 265), 'ustar\x0000')
  assert.equal(parseInt(h.toString('latin1', 148, 154), 8), h.reduce((s, b, i) => s + (i >= 148 && i < 156 ? 32 : b), 0))
  assert.deepEqual(header('a', 1), header('a', 1))
  assert.throws(() => header('x'.repeat(101), 1), { code: 'NAME_TOO_LONG' })
  assert.throws(() => header('a', 8 ** 11), { code: 'TOO_BIG' })
})

test('the total is exact, and the tar is the one a real tar reads: dump, then files in sorted order', () => {
  assert.equal(totalSize(entries), full.length)
  assert.equal(full.length % 512, 0)
  assert.deepEqual(entries.map((e) => e.name.split('/').pop()), [NAME, ...ids])
  assert.deepEqual(full.subarray(-1024), Buffer.alloc(1024))
  const tar = path.join(dir, 'out.tar'); writeFileSync(tar, full)
  assert.deepEqual(execFileSync('tar', ['-tf', tar], { encoding: 'utf8' }).trim().split('\n'), [`akrogon-backup/${NAME}`, ...ids.map((id) => `akrogon-backup/files/${id}`)])
  const out = path.join(dir, 'extracted'); mkdirSync(out)
  execFileSync('tar', ['-xf', tar, '-C', out])
  assert.deepEqual(readFileSync(path.join(out, 'akrogon-backup/files', ids[2])), contents[2])
})

test('a ranged read is the same slice of the full stream, at every boundary', async () => {
  const total = full.length
  for (const [a, b] of [[0, 0], [0, 511], [511, 512], [512, 1023], [100, total - 1], [total - 1025, total - 1], [total - 1, total - 1], [600, 600], [0, total - 1]]) {
    assert.deepEqual(await collect(bundleStream(entries, a, b)), full.subarray(a, b + 1), `bytes ${a}-${b}`)
  }
})

test('a file that grew or shrank after listing ends the stream with an error, not a wrong body', async () => {
  const gone = [{ ...entries[2], size: entries[2].size + 5 }]
  await assert.rejects(collect(bundleStream(gone)), { code: 'FILE_CHANGED' })
})

test('Range: one range, a suffix, an open end; anything else is the whole body; If-Range must match the etag', () => {
  const tag = etagOf('x', 1000)
  const r = (range, ifRange = null) => parseRange(range, ifRange, 1000, tag)
  assert.deepEqual(r('bytes=0-99'), { start: 0, end: 99 })
  assert.deepEqual(r('bytes=900-'), { start: 900, end: 999 })
  assert.deepEqual(r('bytes=-100'), { start: 900, end: 999 })
  assert.deepEqual(r('bytes=990-5000'), { start: 990, end: 999 }, 'an end past the body is cut')
  assert.deepEqual(r('bytes=-5000'), { start: 0, end: 999 })
  assert.equal(r('bytes=1000-'), 'unsatisfiable')
  assert.equal(r('bytes=-0'), 'unsatisfiable')
  assert.equal(r('bytes=50-10'), 'unsatisfiable')
  for (const odd of [null, 'bytes=0-1,5-6', 'items=0-1', 'bytes=-', 'bytes=a-b', '']) assert.equal(r(odd), null, String(odd))
  assert.deepEqual(r('bytes=0-9', tag), { start: 0, end: 9 })
  assert.equal(r('bytes=0-9', '"other"'), null)
  assert.equal(etagOf('a', 1) === etagOf('a', 2), false)
})

test('verify-bundle accepts a good bundle and names each kind of damage', async () => {
  const good = path.join(dir, 'good.tar'); writeFileSync(good, full)
  assert.deepEqual(await verifyBundle(good), [])
  const damaged = (name, change) => { const f = path.join(dir, name); const b = Buffer.from(full); change(b); writeFileSync(f, b); return verifyBundle(f) }
  const lastFile = full.length - 1024 - 512 // the data block of the last file starts after its header: "hello, lodge" is in the last 512 data block
  assert.match((await damaged('flip.tar', (b) => { b[lastFile] ^= 1 })).join(), /do not match/)
  assert.match((await damaged('head.tar', (b) => { b[2 * 512 + 3] ^= 1 })).join(), /header is damaged/)
  const short = path.join(dir, 'short.tar'); writeFileSync(short, full.subarray(0, full.length - 1024 - 600))
  assert.ok((await verifyBundle(short)).length > 0, 'a tar that ends early')
  const noEnd = path.join(dir, 'noend.tar'); writeFileSync(noEnd, full.subarray(0, full.length - 1024))
  assert.match((await verifyBundle(noEnd)).join(), /before its closing blocks/)
  // The dump names a file the tar lacks.
  const other = tmpFolder('akrogon-bundle-b-'); const extra = randomUUID()
  const lines = [JSON.stringify({ table: 'files', columns: ['id', 'size', 'sha256', 'removed_at'].map((name) => ({ name })) }), ...ids.map((id, i) => JSON.stringify([id, String(contents[i].length), sha(contents[i]), null])), JSON.stringify([extra, '1', 'a'.repeat(64), null])]
  const withMissing = makeBackup(other, lines)
  const f = path.join(other, 'missing.tar'); writeFileSync(f, await collect(bundleStream(withMissing)))
  assert.match((await verifyBundle(f)).join(), new RegExp(`${extra}: in the dump, missing from the tar`))
  rmSync(other, { recursive: true, force: true })
})
