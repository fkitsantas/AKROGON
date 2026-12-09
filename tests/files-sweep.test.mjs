// The walk of the store and the time slices of the sweep and the scrub (src/modules/files/sweep.ts), with a temporary folder and no database.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, test } from 'node:test'
import { tmpFolder } from './support/tmp.mjs'
import './support/ts-hooks.mjs'
const { put, storePath, incomingPath, partsFolder, partWriter, walk, ensureStore } = await import('../src/platform/filestore.ts')
const { GRACE_MS, scrubSlice, sweepSlice } = await import('../src/modules/files/sweep.ts')

const dir = tmpFolder('akrogon-sweep-')
after(() => rmSync(dir, { recursive: true, force: true }))
let n = 0
const fresh = () => { const root = path.join(dir, `r${n++}`, 'files'); ensureStore(root); return root }
const old = (file) => { const t = (Date.now() - GRACE_MS - 60_000) / 1000; utimesSync(file, t, t) }
const sha = (text) => createHash('sha256').update(text).digest('hex')
const far = () => Date.now() + 60_000
const idle = { rowsOf: async () => new Set(), incomingInUse: async () => new Set(), removedDue: async () => [] }

test('walk lists uuid-named regular files in order, resumes after a key, and never follows a link', async () => {
  const root = fresh()
  const ids = Array.from({ length: 7 }, () => randomUUID()).sort()
  for (const id of ids) await put(id, Buffer.from('x'), root)
  writeFileSync(path.join(root, 'store', ids[0].slice(0, 2), 'not-a-uuid'), 'x')
  mkdirSync(path.join(root, 'store', 'zz'))
  symlinkSync(storePath(ids[0], root), path.join(root, 'store', ids[0].slice(0, 2), ids[0].slice(0, 2) + randomUUID().slice(2)))
  const seen = []
  for (let after = null, done = false; !done;) { const r = walk('store', after, 3, root); assert.ok(r.entries.length <= 3); seen.push(...r.entries); done = r.done; after = r.entries.at(-1)?.key ?? after }
  assert.deepEqual(seen.map((e) => e.id).sort(), ids)
  assert.deepEqual(seen.map((e) => e.key), seen.map((e) => e.key).sort())
  assert.deepEqual(walk('store', null, 10, path.join(dir, 'nowhere')), { entries: [], done: true })
})

test('sweep: a store entry with no row goes after 24 hours, one with a row, or a young one, stays', async () => {
  const root = fresh()
  const [orphan, kept, young] = [randomUUID(), randomUUID(), randomUUID()]
  for (const id of [orphan, kept, young]) await put(id, Buffer.from('x'), root)
  old(storePath(orphan, root)); old(storePath(kept, root))
  const r = await sweepSlice({ ...idle, rowsOf: async (ids) => new Set(ids.filter((id) => id === kept)) }, { phase: 'store', after: null }, far(), Date.now(), root)
  assert.equal(r.next, null)
  assert.deepEqual([orphan, kept, young].map((id) => existsSync(storePath(id, root))), [false, true, true])
})

test('sweep: removed files due are unlinked by name (a second run changes nothing), unfinished uploads older than 24 hours go unless in use', async () => {
  const root = fresh()
  const [gone, stays, part, use, youngPart] = [randomUUID(), randomUUID(), randomUUID(), randomUUID(), randomUUID()]
  await put(gone, Buffer.from('x'), root); await put(stays, Buffer.from('x'), root)
  for (const id of [part, use, youngPart]) writeFileSync(incomingPath(id, root), 'x')
  old(incomingPath(part, root)); old(incomingPath(use, root))
  const deps = { rowsOf: async () => new Set([gone, stays]), incomingInUse: async () => new Set([use]), removedDue: async (after) => (after ? [] : [gone]) }
  for (let i = 0; i < 2; i++) assert.equal((await sweepSlice(deps, { phase: 'store', after: null }, far(), Date.now(), root)).next, null)
  assert.deepEqual([gone, stays].map((id) => existsSync(storePath(id, root))), [false, true])
  assert.deepEqual([part, use, youngPart].map((id) => existsSync(incomingPath(id, root))), [false, true, true])
})

test('sweep: the folder of parts of an unfinished upload goes when old and not in use, with everything in it', async () => {
  const root = fresh()
  const [lapsed, use, young] = [randomUUID(), randomUUID(), randomUUID()]
  for (const id of [lapsed, use, young]) { const w = partWriter(id, 0, root); w.write(Buffer.from('x')); w.done(); w.place() }
  old(partsFolder(lapsed, root)); old(partsFolder(use, root))
  const deps = { ...idle, incomingInUse: async (ids) => new Set(ids.filter((id) => id === use)) }
  assert.equal((await sweepSlice(deps, { phase: 'incoming', after: null }, far(), Date.now(), root)).next, null)
  assert.deepEqual([lapsed, use, young].map((id) => existsSync(partsFolder(id, root))), [false, true, true])
})

test('sweep: out of time it returns a cursor, and going on from it finishes the work', async () => {
  const root = fresh()
  const ids = Array.from({ length: 450 }, () => randomUUID())
  for (const id of ids) { await put(id, Buffer.from('x'), root); old(storePath(id, root)) }
  assert.deepEqual(await sweepSlice(idle, { phase: 'store', after: null }, Date.now() - 1, Date.now(), root), { next: { phase: 'store', after: null }, unlinked: 0 })
  const slow = { ...idle, rowsOf: async () => { await new Promise((r) => setTimeout(r, 5)); return new Set() } } // each batch outlasts the 1 ms deadline, so a call does one
  let cursor = { phase: 'store', after: null }, rounds = 0, total = 0
  while (cursor) { const r = await sweepSlice(slow, cursor, Date.now() + 1, Date.now(), root); cursor = r.next; total += r.unlinked; assert.ok(++rounds < 100) }
  assert.ok(rounds > 2, 'it took several slices')
  assert.equal(total, 450)
  assert.deepEqual(ids.filter((id) => existsSync(storePath(id, root))), [])
})

test('scrub: a match is verified, a wrong or missing file is reported once and left out, and time and the failure cap stop it', async () => {
  const root = fresh()
  const [good, wrong, missing, last] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()]
  await put(good, Buffer.from('good'), root); await put(wrong, Buffer.from('changed'), root); await put(last, Buffer.from('last'), root)
  const files = [{ id: good, sha256: sha('good') }, { id: wrong, sha256: sha('original') }, { id: missing, sha256: sha('gone') }, { id: last, sha256: sha('last') }]
  const verified = [], failed = []
  const deps = { next: async (bad) => files.find((f) => !verified.includes(f.id) && !bad.includes(f.id)) ?? null, verified: async (id) => { verified.push(id) }, failed: async (id) => { failed.push(id) } }
  const r = await scrubSlice(deps, [], far(), root)
  assert.deepEqual(verified, [good, last])
  assert.deepEqual(failed, [wrong, missing])
  assert.deepEqual(r, { failed: [wrong, missing], more: false })
  assert.deepEqual(await scrubSlice({ ...deps, next: async () => assert.fail('no time: nothing is read') }, [], Date.now() - 1, root), { failed: [], more: true })
  const cap = await scrubSlice({ next: async () => ({ id: missing, sha256: sha('gone') }), verified: async () => {}, failed: async () => {} }, [], far(), root)
  assert.deepEqual([cap.more, cap.failed.length], [false, 500])
})
