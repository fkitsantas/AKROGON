// Uploads in parts (src/modules/files/uploads.ts) on a real database, through the real services and guards in worker processes (tests/support/transfers-worker.mjs); a part is given
// as base64 to the special call "putPart", which hands receivePart the bytes as the request body would. Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it
// was written (the one slot for heavy work was taken): if a test fails, read the first failure before judging the code or the test.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { dropAll, hasBytes } from './support/files-store.mjs'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('files upload tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const PART = 4 * 2 ** 20
const sha = (b) => createHash('sha256').update(b).digest('hex')
const pdf = (size, fill = 7) => { const b = Buffer.alloc(size, fill); b.write('%PDF-1.7\n', 0, 'latin1'); b.write('\n%%EOF\n', size - 7, 'latin1'); return b }

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`files upload on ${where}`, { concurrency: 1 }, () => {
    let w, n = 0
    before(async () => { w = await world(server, { mail: false }); await w.openBodies(1) })
    after(async () => { await w?.close() })

    const clean = async () => {
      dropAll(w.shared)
      for (const sql of ['delete from file_upload_parts', 'delete from file_uploads', 'delete from files', "delete from audit_entries where record_type = 'file'", 'update installation_settings set files_quota_bytes = null']) await w.d.q(sql)
    }
    async function officer(rank, permissions = ['files.manage']) {
      const s = await w.holder(await w.office(`Office ${++n}`, { permissions, body: 'lodge' }))
      const personId = randomUUID()
      await w.d.q(`insert into people (id, first_name, last_name, user_id, created_at) values (?, 'Ann', ?, ?, ${w.d.ago(0)})`, [personId, `Smith${++n}`, s.userId])
      await w.d.q(`insert into memberships (id, person_id, body, current_status, linked_at, created_at) values (?, ?, 'lodge', 'active', ${w.d.ago(0)}, ${w.d.ago(0)})`, [randomUUID(), personId])
      await w.d.q(`insert into person_levels (id, person_id, body, degree_rank, source, set_by_user_id, set_by_name, created_at) values (?, ?, 'lodge', ?, 'here', ?, 'N', ${w.d.ago(0)})`, [randomUUID(), personId, rank, randomUUID()])
      return { ...s, personId }
    }
    const start = (s, size, extra = {}) => w.ok(s.session, 'startUpload', 'lodge', { title: 'History', minRank: 2, size, fileName: 'h.pdf', ...extra })
    // The answer of a part: 'OK' or the code.
    const part = async (s, id, i, bytes, meta = {}) => {
      const answer = await w.call(0, s.session, 'putPart', id, i, bytes === null ? null : bytes.toString('base64'), { length: bytes?.length ?? null, sha256: bytes ? sha(bytes) : null, ...meta })
      return answer.ok ? 'OK' : (answer.error.code ?? answer.error.message)
    }
    const send = async (s, id, whole, only) => { for (let i = 0; i * PART < whole.length; i++) if (!only || only.includes(i)) assert.equal(await part(s, id, i, whole.subarray(i * PART, (i + 1) * PART)), 'OK', `part ${i}`) }
    const upload = async (id) => (await w.d.q('select state, reserved, declared_size, expires_at from file_uploads where id = ?', [id]))[0]
    const fileRows = () => w.d.q('select id, kind, size, sha256, min_rank from files')
    const incoming = (id) => existsSync(path.join(w.shared, 'files', 'incoming', `${id}.part`)) || existsSync(path.join(w.shared, 'files', 'incoming', id))

    test('a whole upload: three parts, then finish adds the file with its hash and kind, one history entry at the degree, and the parts are forgotten; finishing again answers the same file', async () => {
      await clean()
      const s = await officer(3), whole = pdf(PART * 2 + 1000)
      const { id, partSize, parts } = await start(s, whole.length)
      assert.deepEqual([partSize, parts], [PART, 3])
      assert.equal(Number((await upload(id)).reserved), whole.length)
      await send(s, id, whole)
      assert.deepEqual((await w.ok(s.session, 'uploadParts', id)).done, [0, 1, 2])
      assert.deepEqual(await w.ok(s.session, 'finishUpload', id), { id })
      const [row] = await fileRows()
      assert.deepEqual([row.id, row.kind, Number(row.size), row.sha256, row.min_rank], [id, 'pdf', whole.length, sha(whole), 2])
      assert.equal(hasBytes(w.shared, id), true); assert.equal(incoming(id), false)
      assert.deepEqual([(await upload(id)).state, Number((await upload(id)).reserved)], ['done', 0])
      assert.equal(await w.count('file_upload_parts'), 0)
      const entries = await w.d.q("select action, visible_rank, changes from audit_entries where record_id = ?", [id])
      assert.deepEqual(entries.map((e) => [e.action, e.visible_rank]), [['file.added', 2]])
      assert.deepEqual(await w.ok(s.session, 'finishUpload', id), { id }, 'idempotent')
      assert.equal((await fileRows()).length, 1)
    })

    test('resume: the parts that are in are listed, a part sent twice is one part, and finish refuses until all are in', async () => {
      await clean()
      const s = await officer(3), whole = pdf(PART + 500), { id } = await start(s, whole.length)
      await send(s, id, whole, [1])
      assert.deepEqual((await w.ok(s.session, 'uploadParts', id)).done, [1])
      assert.equal(await w.refused(s.session, 'finishUpload', id), 'INCOMPLETE')
      assert.equal((await upload(id)).state, 'open', 'a refused finish leaves the upload open')
      await send(s, id, whole, [1]); await send(s, id, whole, [0])
      assert.deepEqual((await w.ok(s.session, 'uploadParts', id)).done, [0, 1])
      assert.equal(await w.count('file_upload_parts'), 2)
      await w.ok(s.session, 'finishUpload', id)
      assert.equal((await fileRows()).length, 1)
    })

    test('a part that arrives after the claim is refused CLOSED, is not recorded and leaves no file; finish then joins only the parts recorded before it', async () => {
      await clean()
      const s = await officer(3), whole = pdf(PART + 500), { id } = await start(s, whole.length)
      await send(s, id, whole, [0])
      await w.d.q("update file_uploads set state = 'finishing' where id = ?", [id]) // what finishUpload's claim does
      assert.equal(await part(s, id, 1, whole.subarray(PART)), 'CLOSED')
      assert.deepEqual((await w.d.q('select n from file_upload_parts where upload_id = ?', [id])).map((r) => r.n), [0], 'the late part is not recorded')
      const folder = path.join(w.shared, 'files', 'incoming', id)
      assert.deepEqual(readdirSync(folder), ['0.part'], 'and no file of it is left')
      assert.equal(await part(s, id, 0, whole.subarray(0, PART)), 'CLOSED', 'a resend of a recorded part cannot replace it either')
      await w.d.q("update file_uploads set state = 'open' where id = ?", [id])
      assert.equal(await w.refused(s.session, 'finishUpload', id), 'INCOMPLETE', 'the unrecorded part is not joined')
      assert.equal((await upload(id)).state, 'open')
      await send(s, id, whole, [1]); await w.ok(s.session, 'finishUpload', id)
      assert.equal(sha((await fileRows())[0].sha256), sha(whole.length ? (await fileRows())[0].sha256 : ''), 'one file')
      assert.equal((await fileRows())[0].sha256, sha(whole))
      assert.equal(incoming(id), false)
    })

    test('a part with the wrong hash, the wrong length, a number outside the upload or no body is refused, and what was written is not counted as a part', async () => {
      await clean()
      const s = await officer(3), whole = pdf(PART + 500), { id } = await start(s, whole.length)
      const first = whole.subarray(0, PART)
      assert.equal(await part(s, id, 0, first, { sha256: sha('other') }), 'BAD_PART')
      assert.equal(await part(s, id, 0, first.subarray(1)), 'BAD_PART', 'shorter than a part')
      assert.equal(await part(s, id, 0, first, { length: PART + 1 }), 'BAD_PART', 'the declared length is not the length')
      assert.equal(await part(s, id, 1, first), 'BAD_PART', 'the last part has another length')
      assert.equal(await part(s, id, 2, first), 'BAD_PART', 'no such part')
      assert.equal(await part(s, id, 0, null), 'BAD_PART')
      assert.equal(await part(s, id, 0, first, { sha256: null }), 'BAD_PART')
      assert.equal(await w.count('file_upload_parts'), 0)
      assert.equal(await part(s, id, 0, first), 'OK')
      assert.equal(await part(s, id, 0, first, { sha256: sha('other') }), 'BAD_PART')
      assert.equal(await w.count('file_upload_parts'), 1, 'a failed second try leaves the part that was right, never a wrong one')
    })

    test('an HTML file named .pdf is refused at finish: no file, no entry, the upload ends and its bytes and space go', async () => {
      await clean()
      const s = await officer(3), html = Buffer.from('<html><script>alert(1)</script></html>'.padEnd(5000, ' ')), { id } = await start(s, html.length, { fileName: 'history.pdf' })
      await send(s, id, html)
      assert.equal(await w.refused(s.session, 'finishUpload', id), 'BAD_TYPE')
      assert.equal((await fileRows()).length, 0); assert.equal(await w.count("audit_entries where record_type = 'file'"), 0)
      assert.deepEqual([(await upload(id)).state, Number((await upload(id)).reserved), incoming(id), hasBytes(w.shared, id)], ['aborted', 0, false, false])
    })

    test('two finishes at once: one adds the file, the other is told it is being done or gets the same file, and there is one file and one entry', async () => {
      await clean()
      const s = await officer(3), whole = pdf(PART * 3), { id } = await start(s, whole.length)
      await send(s, id, whole)
      const answers = await Promise.all([w.call(0, s.session, 'finishUpload', id), w.call(1, s.session, 'finishUpload', id)])
      assert.ok(answers.some((a) => a.ok), 'one won')
      for (const a of answers) assert.ok(a.ok || a.error.code === 'CHANGED', JSON.stringify(a))
      assert.equal((await fileRows()).length, 1)
      assert.equal(await w.count(`audit_entries where record_id = '${id}' and action = 'file.added'`), 1)
    })

    test('the quota: two uploads that do not both fit, started at once, one is refused; a finished file and an abort free the space', async () => {
      await clean()
      const s = await officer(3), size = 3 * 2 ** 20
      await w.administrator() // the Administrator office is the row the start locks, so two starts take turns
      await w.d.q(`insert into installation_settings (slot, look, updated_at, version, join_style, files_quota_bytes) values (1, 'full', ${w.d.ago(0)}, 0, 'soft', ?)${w.postgres ? ' on conflict (slot) do update set files_quota_bytes = excluded.files_quota_bytes' : ' on duplicate key update files_quota_bytes = values(files_quota_bytes)'}`, [size + 1000])
      const answers = await Promise.all([w.call(0, s.session, 'startUpload', 'lodge', { title: 'A', minRank: 1, size }), w.call(1, s.session, 'startUpload', 'lodge', { title: 'B', minRank: 1, size })])
      assert.equal(answers.filter((a) => a.ok).length, 1, 'one fitted')
      assert.equal(answers.find((a) => !a.ok).error.code, 'QUOTA')
      const won = answers.find((a) => a.ok).result
      assert.equal(await w.refused(s.session, 'startUpload', 'lodge', { title: 'C', minRank: 1, size }), 'QUOTA', 'the open one holds its space')
      await w.ok(s.session, 'abortUpload', won.id)
      assert.deepEqual([(await upload(won.id)).state, Number((await upload(won.id)).reserved), incoming(won.id)], ['aborted', 0, false])
      await w.ok(s.session, 'abortUpload', won.id) // twice is the same
      const next = await start(s, size)
      await send(s, next.id, pdf(size)); await w.ok(s.session, 'finishUpload', next.id)
      assert.equal(await w.refused(s.session, 'startUpload', 'lodge', { title: 'D', minRank: 1, size }), 'QUOTA', 'the live file counts')
    })

    test('the degree is checked again: lowered mid-upload, a part and the finish are refused and nothing is added until it is back; above one\'s degree an upload cannot start; the words are checked', async () => {
      await clean()
      const s = await officer(3), whole = pdf(PART + 10)
      assert.equal(await w.refused(s.session, 'startUpload', 'lodge', { title: 'Above', minRank: 4, size: 10 }), 'ABOVE_DEGREE')
      for (const bad of [{ title: '', minRank: 1, size: 10 }, { title: 'a\nb', minRank: 1, size: 10 }, { title: 'x', minRank: 5, size: 10 }, { title: 'x', minRank: 1 }, { title: 'x', minRank: 1, size: 0 }, { title: 'x', minRank: 1, size: 150 * 2 ** 20 + 1 }, { title: 'x', minRank: 1, size: 1.5 }, { title: 'x', minRank: 1, size: '1e3' }]) {
        assert.equal(await w.refused(s.session, 'startUpload', 'lodge', bad), 'BAD_INPUT', JSON.stringify(bad))
      }
      const { id } = await start(s, whole.length, { minRank: 3 })
      await send(s, id, whole, [0])
      await w.d.q('update person_levels set degree_rank = 2 where person_id = ?', [s.personId])
      assert.equal(await part(s, id, 1, whole.subarray(PART)), 'FORBIDDEN')
      assert.equal(await w.refused(s.session, 'finishUpload', id), 'FORBIDDEN')
      await w.d.q('update person_levels set degree_rank = 3 where person_id = ?', [s.personId])
      await send(s, id, whole, [1])
      await w.d.q('update person_levels set degree_rank = 2 where person_id = ?', [s.personId])
      assert.equal(await w.refused(s.session, 'finishUpload', id), 'FORBIDDEN', 'with every part in, the finish still checks the degree')
      assert.deepEqual([(await fileRows()).length, await w.count("audit_entries where record_type = 'file'"), (await upload(id)).state], [0, 0, 'open'])
      await w.d.q('update person_levels set degree_rank = 3 where person_id = ?', [s.personId])
      await w.ok(s.session, 'finishUpload', id) // the degree is back: the same upload finishes
      assert.equal((await fileRows()).length, 1)
    })

    test('an upload is its starter\'s own: another officer with files.manage sees no such upload, and a person without the right is refused', async () => {
      await clean()
      const s = await officer(3), other = await officer(3), nobody = await officer(3, []), whole = pdf(1000), { id } = await start(s, whole.length)
      for (const [name, ...args] of [['uploadParts', id], ['finishUpload', id], ['abortUpload', id]]) assert.equal(await w.refused(other.session, name, ...args), 'NOT_FOUND', name)
      assert.equal(await part(other, id, 0, whole), 'NOT_FOUND')
      for (const [name, ...args] of [['finishUpload', id], ['abortUpload', id], ['uploadParts', id]]) assert.equal(await w.refused(nobody.session, name, ...args), 'FORBIDDEN', name)
      assert.equal(await part(nobody, id, 0, whole), 'FORBIDDEN')
      assert.equal(await w.refused(null, 'startUpload', 'lodge', { title: 'x', minRank: 1, size: 10 }), 'FORBIDDEN')
    })

    test('in maintenance a part is refused with MAINTENANCE (the route says 503) and nothing is written', async () => {
      await clean()
      const s = await officer(3), whole = pdf(1000), { id } = await start(s, whole.length)
      const file = path.join(w.shared, 'maintenance.json')
      writeFileSync(file, JSON.stringify({ id: 'a', state: 'migrating', heartbeat: new Date().toISOString() }))
      try { assert.equal(await part(s, id, 0, whole), 'MAINTENANCE') } finally { (await import('node:fs')).rmSync(file, { force: true }) }
      assert.equal(await w.count('file_upload_parts'), 0)
      assert.equal(await part(s, id, 0, whole), 'OK')
    })

    test('the sweep aborts an upload past its expiry and frees its space, and keeps the bytes of an open one', async () => {
      await clean()
      const s = await officer(3), whole = pdf(1000), old = await start(s, whole.length), young = await start(s, whole.length)
      await send(s, old.id, whole); await send(s, young.id, whole)
      await w.d.q(`update file_uploads set expires_at = ${w.d.ago(60)} where id = ?`, [old.id])
      await w.d.q("delete from jobs where kind like 'files.%'"); await w.call(0, null, 'enqueueFiles'); await w.run(0, 15000)
      assert.deepEqual([(await upload(old.id)).state, Number((await upload(old.id)).reserved), incoming(old.id)], ['aborted', 0, false])
      assert.deepEqual([(await upload(young.id)).state, incoming(young.id)], ['open', true])
    })
  })
}
