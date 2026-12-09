// Files by degree, moving, describing and removing (issue 94, step P7; issue 126) on a real database, through the real services and guards in worker processes (tests/support/transfers-worker.mjs).
// Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it was written (the one slot for heavy work was taken): if a test fails, read the first failure
// before judging the code or the test. Adding a file stores no bytes yet (modules/files/storage.ts is a stub that refuses with NOT_READY), so the files here are put in by SQL.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { dropAll, hasBytes, putBytes } from './support/files-store.mjs'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('files write tests', { skip: 'TEST_DATABASES is not set' }, () => {})

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`files write on ${where}`, { concurrency: 1 }, () => {
    let w, n = 0
    before(async () => { w = await world(server, { mail: false }); await w.openBodies(1, 2) })
    after(async () => { await w?.close() })

    const clean = async () => { dropAll(w.shared); await w.d.q('delete from files'); await w.d.q("delete from audit_entries where record_type = 'file'") }
    // A signed-in person who holds an office of `body` with `permissions`, and is a linked, active member of `body` at `rank` (0: no degree recorded; null: not a member).
    async function officer(body, rank, permissions = ['files.manage']) {
      const s = await w.holder(await w.office(`Office ${++n}`, { permissions, body }))
      if (rank === null) return s
      const personId = randomUUID()
      await w.d.q(`insert into people (id, first_name, last_name, user_id, created_at) values (?, 'Ann', ?, ?, ${w.d.ago(0)})`, [personId, `Smith${++n}`, s.userId])
      await w.d.q(`insert into memberships (id, person_id, body, current_status, linked_at, created_at) values (?, ?, ?, 'active', ${w.d.ago(0)}, ${w.d.ago(0)})`, [randomUUID(), personId, body])
      if (rank) await w.d.q(`insert into person_levels (id, person_id, body, degree_rank, source, set_by_user_id, set_by_name, created_at) values (?, ?, ?, ?, 'here', ?, 'N', ${w.d.ago(0)})`, [randomUUID(), personId, body, rank, randomUUID()])
      return { ...s, personId }
    }
    async function file(body, minRank, title, { age = 0 } = {}) {
      const id = randomUUID(), bytes = Buffer.from(`%PDF-1.4 ${title} %%EOF`)
      await w.d.q(`insert into files (id, body, min_rank, title, description, file_name, size, kind, sha256, added_by_user_id, added_by_name, added_by_office, created_at) values (?, ?, ?, ?, null, 'x.pdf', ?, 'pdf', ?, ?, 'N', 'O', ${w.d.ago(age)})`,
        [id, body, minRank, title, bytes.length, createHash('sha256').update(bytes).digest('hex'), randomUUID()])
      putBytes(w.shared, id, bytes)
      return id
    }
    const row = async (id) => (await w.d.q('select min_rank, title, removed_at, removed_by_user_id, delete_after from files where id = ?', [id]))[0]
    const entries = (id) => w.d.q('select action, body, visible_rank, changes, record_id from audit_entries where record_id = ? order by created_at', [id])
    const SAME = 'NOT_FOUND'

    test('an officer at degree 3 cannot move a file up to 4, move or remove or edit a degree 4 file, and each answer is the answer for a file that does not exist', async () => {
      await clean()
      const s = await officer('lodge', 3), high = await file('lodge', 4, 'High'), mine = await file('lodge', 3, 'Mine')
      assert.equal(await w.refused(s.session, 'moveFile', 'lodge', mine, 4), SAME)
      assert.equal(await w.refused(s.session, 'moveFile', 'lodge', high, 2), SAME)
      assert.equal(await w.refused(s.session, 'removeFile', 'lodge', high), SAME)
      assert.equal(await w.refused(s.session, 'editFile', 'lodge', high, { title: 'x' }), SAME)
      for (const [name, ...args] of [['moveFile', 'lodge', randomUUID(), 2], ['removeFile', 'lodge', randomUUID()], ['editFile', 'lodge', randomUUID(), { title: 'x' }]]) assert.equal(await w.refused(s.session, name, ...args), SAME)
      assert.deepEqual([(await row(high)).min_rank, (await row(mine)).min_rank], [4, 3], 'nothing moved')
      assert.equal(await w.count("audit_entries where record_type = 'file'"), 0, 'nothing written for a refusal')
      await w.ok(s.session, 'moveFile', 'lodge', mine, 2)
      assert.equal((await row(mine)).min_rank, 2)
    })

    test('an officer with files.manage and no membership, no degree, a suspended membership or no link manages nothing', async () => {
      await clean()
      const id = await file('lodge', 1, 'Open')
      const none = await officer('lodge', null), nodegree = await officer('lodge', 0), unlinked = await officer('lodge', 4)
      await w.d.q('update memberships set linked_at = null where person_id = ?', [unlinked.personId])
      const suspended = await officer('lodge', 4)
      await w.d.q("update memberships set current_status = 'suspended' where person_id = ?", [suspended.personId])
      for (const s of [none, nodegree, unlinked, suspended]) {
        for (const [name, ...args] of [['addFile', 'lodge', { title: 'x', minRank: 1 }], ['moveFile', 'lodge', id, 1], ['editFile', 'lodge', id, { title: 'x' }], ['removeFile', 'lodge', id]]) assert.equal(await w.refused(s.session, name, ...args), 'FORBIDDEN', name)
        assert.equal(await w.ok(s.session, 'filingView', 'lodge'), null)
      }
      assert.equal((await row(id)).removed_at, null)
    })

    test('files.manage is needed: another officer, the Administrator office alone and an Administrator who is also a member at degree 4 may do nothing', async () => {
      await clean()
      const id = await file('lodge', 1, 'Open')
      const without = await officer('lodge', 4, ['members.view', 'levels.set', 'audit.view'])
      const admin = await w.administrator()
      const dual = await officer('lodge', 4, ['tasks.manage']); await w.assign('a3d1c0de-0000-4000-8000-000000000001', dual.userId)
      for (const s of [without, admin, dual]) for (const [name, ...args] of [['moveFile', 'lodge', id, 2], ['removeFile', 'lodge', id], ['editFile', 'lodge', id, { title: 'x' }], ['addFile', 'lodge', { title: 'x', minRank: 1 }]]) {
        assert.ok(['FORBIDDEN', 'NOT_FOUND'].includes(await w.refused(s.session, name, ...args)), name)
      }
      assert.equal((await row(id)).min_rank, 1)
      assert.equal(await w.ok((await officer('lodge', 2)).session, 'moveFile', 'lodge', id, 2).then(() => 'moved'), 'moved')
    })

    test('an officer of one body manages nothing of the other, whatever their degree there', async () => {
      await clean()
      const lodgeFile = await file('lodge', 1, 'Lodge'), chapterFile = await file('chapter', 1, 'Chapter')
      const s = await officer('chapter', 4)
      assert.ok(['FORBIDDEN', 'NOT_FOUND'].includes(await w.refused(s.session, 'removeFile', 'lodge', lodgeFile)))
      assert.equal(await w.refused(s.session, 'removeFile', 'chapter', lodgeFile), SAME, 'a lodge file by the chapter\'s address')
      await w.ok(s.session, 'removeFile', 'chapter', chapterFile)
      assert.equal((await row(lodgeFile)).removed_at, null)
    })

    test('addFile checks the degree and the words, and then refuses with NOT_READY and writes nothing, because the bytes cannot be stored yet', async () => {
      await clean()
      const s = await officer('lodge', 3)
      assert.equal(await w.refused(s.session, 'addFile', 'lodge', { title: 'Above', minRank: 4 }), 'ABOVE_DEGREE')
      for (const bad of [{ title: '', minRank: 1 }, { title: 'a\nb', minRank: 1 }, { title: 'x'.repeat(151), minRank: 1 }, { title: 'x', minRank: 5 }, { title: 'x', minRank: 0 }, { title: 'x' }, { title: 'x', minRank: 1, description: 'y'.repeat(501) }, { title: 'x‮y', minRank: 1 }]) {
        assert.equal(await w.refused(s.session, 'addFile', 'lodge', bad), 'BAD_INPUT', JSON.stringify(bad).slice(0, 40))
      }
      assert.equal(await w.refused(s.session, 'addFile', 'lodge', { title: 'Fine', description: 'line one\nline two', minRank: 3 }), 'NOT_READY')
      assert.equal(await w.count('files'), 0)
      assert.equal(await w.count("audit_entries where record_type = 'file'"), 0)
    })

    test('removing a file hides it at once, keeps its row and marks its bytes for the sweep an hour later, a removed file is gone from the list and the download, and the entry is in the history without a title', async () => {
      await clean()
      const s = await officer('lodge', 4), id = await file('lodge', 2, 'Secret title')
      const reader = await officer('lodge', 2, [])
      assert.equal((await w.ok(reader.session, 'listFiles', 'lodge')).count, 1)
      await w.ok(s.session, 'removeFile', 'lodge', id)
      const r = await row(id)
      assert.ok(r.removed_at && r.removed_by_user_id === s.userId)
      assert.ok(Math.abs(new Date(r.delete_after) - new Date(r.removed_at) - 3_600_000) < 60_000, 'delete_after is an hour after removed_at')
      assert.equal(hasBytes(w.shared, id), true, 'the sweep, not the removal, unlinks the bytes')
      assert.equal((await w.ok(reader.session, 'listFiles', 'lodge')).count, 0)
      assert.equal(await w.ok(reader.session, 'openFile', id), null)
      assert.equal(await w.refused(s.session, 'removeFile', 'lodge', id), SAME, 'twice')
      const [e] = await entries(id)
      assert.deepEqual([e.action, e.body, Number(e.visible_rank), e.changes], ['file.removed', 'lodge', 2, null])
    })

    test('moving checks the higher of the two degrees, takes effect on the next request, and the entry carries the higher degree; an edit changes the words and writes none of them to the history', async () => {
      await clean()
      const s = await officer('lodge', 4), id = await file('lodge', 1, 'Plain')
      const two = await officer('lodge', 2, []), one = await officer('lodge', 1, [])
      await w.ok(s.session, 'moveFile', 'lodge', id, 3)
      assert.equal((await w.ok(two.session, 'listFiles', 'lodge')).count, 0, 'closed to degree 2 at once')
      assert.equal(await w.ok(one.session, 'openFile', id), null)
      assert.equal(await w.refused(s.session, 'moveFile', 'lodge', id, 3), 'UNCHANGED')
      await w.ok(s.session, 'moveFile', 'lodge', id, 1)
      assert.equal((await w.ok(one.session, 'listFiles', 'lodge')).count, 1, 'opened again')
      await w.ok(s.session, 'editFile', 'lodge', id, { title: 'Renamed', description: 'About it' })
      assert.equal((await row(id)).title, 'Renamed')
      const log = await entries(id)
      assert.deepEqual(log.map((e) => [e.action, Number(e.visible_rank), e.changes]), [['file.moved', 3, null], ['file.moved', 3, null], ['file.edited', 1, null]])
      assert.doesNotMatch(JSON.stringify(log), /Renamed|About it|Plain/)
    })

    test('a lowered degree closes the officer\'s own files to them at the next request', async () => {
      await clean()
      const s = await officer('lodge', 3), id = await file('lodge', 3, 'Masters')
      await w.d.q(`update person_levels set voided_at = ${w.d.ago(0)}, voided_by_user_id = ?, void_reason = 'mistake' where person_id = ?`, [randomUUID(), s.personId])
      assert.equal(await w.refused(s.session, 'removeFile', 'lodge', id), 'FORBIDDEN', 'no degree left')
      assert.equal((await row(id)).removed_at, null)
    })

    test('the history hides entries about a file from people below its degree, from the Administrator office and from a viewer with no membership, and its pages have no gap', async () => {
      await clean()
      const s = await officer('lodge', 4)
      const high = await file('lodge', 4, 'High'), low = await file('lodge', 1, 'Low')
      for (let i = 0; i < 3; i++) { await w.ok(s.session, 'moveFile', 'lodge', high, 3); await w.ok(s.session, 'moveFile', 'lodge', high, 4) }
      await w.ok(s.session, 'editFile', 'lodge', low, { title: 'Low 2' })
      const viewer = (rank, extra = []) => officer('lodge', rank, ['audit.view', ...extra])
      const pages = async (v, size) => { const out = []; let cursor; do { const page = await w.ok(v.session, 'historyPage', 'lodge', { cursor }, size); out.push(...page.entries); cursor = page.next ?? undefined } while (cursor); return out }
      const fileActions = (list) => list.filter((e) => e.recordType === 'file').map((e) => e.recordId)
      const two = await viewer(2), four = await viewer(4), nobody = await viewer(null), admin = await w.administrator()
      assert.deepEqual([...new Set(fileActions(await pages(two, 2)))], [low], 'degree 2 sees only the entry about the degree 1 file')
      assert.equal(fileActions(await pages(four, 2)).filter((id) => id === high).length, 6)
      assert.deepEqual(fileActions(await pages(nobody, 2)), [], 'a viewer with no membership')
      assert.deepEqual(fileActions(await pages(admin, 2)), [], 'the Administrator office alone')
      const everyone = (await pages(two, 100)).map((e) => e.id), paged = (await pages(two, 2)).map((e) => e.id)
      assert.deepEqual(paged, everyone, 'pages of two with no gap and no repeat')
      assert.deepEqual((await w.ok(two.session, 'recentEntries', 'lodge')).filter((e) => e.recordId === high), [])
    })
  })
}
