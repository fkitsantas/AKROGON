// Minutes of meetings (issue 145) on a real database: the real services and guards in worker processes (tests/support/transfers-worker.mjs). Needs TEST_DATABASES (see
// tests/database.test.mjs). NOT YET RUN on any server when it was written (the heavy slot was taken): if a test fails, read the first failure before judging the code or the test.
// The cross-body refusals of every function are in tests/bodies-database.test.mjs.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { dropAll, hasBytes } from './support/files-store.mjs'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('minutes tests', { skip: 'TEST_DATABASES is not set' }, () => {})

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`minutes on ${where}`, { concurrency: 1 }, () => {
    let w, n = 0, S, past = 40
    before(async () => { w = await world(server, { mail: false }); await w.openBodies(1, 2) })
    after(async () => { await w?.close() })

    // A signed-in person with an office of `body` holding `permissions`, a linked active member at `rank` (null: no membership).
    async function person(body, rank, permissions = ['minutes.manage']) {
      const s = await w.holder(await w.office(`Office ${++n}`, { permissions, body }))
      if (rank === null) return s
      const personId = randomUUID()
      await w.d.q(`insert into people (id, first_name, last_name, user_id, created_at) values (?, 'Ann', ?, ?, ${w.d.ago(0)})`, [personId, `Smith${++n}`, s.userId])
      const membershipId = randomUUID()
      await w.d.q(`insert into memberships (id, person_id, body, current_status, linked_at, created_at) values (?, ?, ?, 'active', ${w.d.ago(0)}, ${w.d.ago(0)})`, [membershipId, personId, body])
      await w.d.q(`insert into membership_statuses (id, membership_id, status, starts_on, active_marker, set_by_user_id, set_by_name, created_at) values (?, ?, 'active', '2020-01-01', 1, ?, 'N', ${w.d.ago(0)})`, [randomUUID(), membershipId, randomUUID()]) // a member has a status row, which a change of status reads
      if (rank) await w.d.q(`insert into person_levels (id, person_id, body, degree_rank, source, set_by_user_id, set_by_name, created_at) values (?, ?, ?, ?, 'here', ?, 'N', ${w.d.ago(0)})`, [randomUUID(), personId, body, rank, randomUUID()])
      return { ...s, personId }
    }
    // A meeting `days` days ago (larger is older) with a status.
    async function meeting(body, days, status = 'held') {
      const id = randomUUID(), at = (d) => (w.postgres ? `now() - interval '${d} days'` : `now() - interval ${d} day`)
      await w.d.q(`insert into meetings (id, body, kind, status, starts_at, ends_at, zone, created_by, created_at, updated_at) values (?, ?, 'regular', ?, ${at(days)}, ${at(days)} + interval ${w.postgres ? "'3 hours'" : '3 hour'}, 'Europe/London', ?, ${w.d.ago(60)}, ${w.d.ago(60)})`, [id, body, status, randomUUID()])
      return id
    }
    const clean = async () => { await w.d.q('delete from meetings'); dropAll(w.shared); await w.d.q('delete from minutes'); await w.d.q('delete from minutes_versions'); await w.d.q('delete from files'); await w.d.q("delete from audit_entries where record_type in ('minutes', 'file')") }
    const row = async (id) => (await w.d.q('select * from minutes where id = ?', [id]))[0]
    const versions = (id) => w.d.q('select number, reason, text from minutes_versions where minutes_id = ? order by number', [id])
    const TEXT = 'The lodge was opened in due form.\n\nThe minutes were read.'
    const draft = async (s, m, rank = 3) => (await w.ok(s.session, 'draftMinutes', m, { text: TEXT, minRank: rank })).id
    // Confirmed minutes of a held meeting, at `rank`, confirmed by a later meeting with `chair` presiding.
    async function confirmed(s, rank = 3) {
      const m = await meeting('lodge', past--), later = await meeting('lodge', past--), chair = await person('lodge', 4, ['tasks.manage'])
      const id = await draft(s, m, rank)
      await w.ok(s.session, 'confirmMinutes', id, { confirmingMeetingId: later, chairPersonId: chair.personId })
      return id
    }

    test('the Secretary drafts the minutes of a held meeting, saves versions that are all kept, and nothing is written for the text in the history', async () => {
      await clean()
      S = await person('lodge', 4)
      const m = await meeting('lodge', 30), id = await draft(S, m)
      assert.equal((await w.ok(S.session, 'saveMinutes', id, { text: 'Second' })).version, 2)
      assert.deepEqual((await versions(id)).map((v) => [v.number, v.text]), [[1, TEXT], [2, 'Second']])
      assert.equal((await row(id)).status, 'draft')
      const entries = await w.d.q("select action, visible_rank, changes from audit_entries where record_id = ? order by created_at", [id])
      assert.deepEqual(entries.map((e) => [e.action, e.visible_rank]), [['minutes.drafted', 3], ['minutes.saved', 3]])
      assert.ok(entries.every((e) => !JSON.stringify(e).includes('Second')), 'no text in the history')
      assert.equal(await w.refused(S.session, 'draftMinutes', m, { text: 'again', minRank: 3 }), 'EXISTS')
    })

    test('only a held meeting has minutes; a degree above the officer\'s own, empty or long text and bad ids are refused', async () => {
      await clean()
      S = await person('lodge', 3)
      assert.equal(await w.refused(S.session, 'draftMinutes', await meeting('lodge', 20, 'planned'), { text: TEXT, minRank: 3 }), 'NOT_HELD')
      const m = await meeting('lodge', 21)
      assert.equal(await w.refused(S.session, 'draftMinutes', m, { text: TEXT, minRank: 4 }), 'ABOVE_DEGREE')
      for (const text of ['', '   ', 'x'.repeat(15001), 5, 'bell\u0007']) assert.equal(await w.refused(S.session, 'draftMinutes', m, { text, minRank: 3 }), 'BAD_INPUT')
      assert.equal(await w.refused(S.session, 'draftMinutes', 'nope', { text: TEXT, minRank: 3 }), 'NOT_FOUND')
      assert.equal(await w.refused(S.session, 'draftMinutes', randomUUID(), { text: TEXT, minRank: 3 }), 'NOT_FOUND')
      assert.equal(await w.count('minutes'), 0)
    })

    test('writing needs minutes.manage and a degree: another officer, a member without it, an officer who is no member, a suspended one and a seat of the other body are refused', async () => {
      await clean()
      const m = await meeting('lodge', 22)
      const none = await person('lodge', 4, ['meetings.edit', 'files.manage']), member = await person('lodge', 4, ['tasks.manage']), noMember = await person('lodge', null), nodegree = await person('lodge', 0)
      const suspended = await person('lodge', 4); await w.d.q("update memberships set current_status = 'suspended' where person_id = ?", [suspended.personId])
      const chapter = await person('chapter', 4)
      const admin = await w.administrator()
      for (const s of [none, member, noMember, nodegree, suspended, admin]) assert.equal(await w.refused(s.session, 'draftMinutes', m, { text: TEXT, minRank: 1 }), 'FORBIDDEN')
      assert.equal(await w.refused(chapter.session, 'draftMinutes', m, { text: TEXT, minRank: 1 }), 'NOT_FOUND', 'the right held in the other body: as for a meeting that does not exist')
      assert.equal(await w.refused(null, 'draftMinutes', m, { text: TEXT, minRank: 1 }), 'FORBIDDEN')
      assert.equal(await w.count('minutes'), 0)
    })

    test('confirming names the later meeting and the Master; a draft only; the meeting must be later, held and of the same body; the chair a member of the body', async () => {
      await clean()
      S = await person('lodge', 4)
      const m = await meeting('lodge', 50), later = await meeting('lodge', 49), earlier = await meeting('lodge', 60), planned = await meeting('lodge', 1, 'planned'), other = await meeting('chapter', 10)
      const chair = await person('lodge', 4, ['tasks.manage']), stranger = await person('chapter', 4, ['tasks.manage'])
      const id = await draft(S, m)
      for (const input of [{ confirmingMeetingId: m, chairPersonId: chair.personId }, { confirmingMeetingId: earlier, chairPersonId: chair.personId }, { confirmingMeetingId: planned, chairPersonId: chair.personId }, { confirmingMeetingId: other, chairPersonId: chair.personId }, { confirmingMeetingId: later, chairPersonId: stranger.personId }, { confirmingMeetingId: later, chairPersonId: randomUUID() }, {}]) {
        assert.ok(['BAD_INPUT', 'NOT_FOUND'].includes(await w.refused(S.session, 'confirmMinutes', id, input)), JSON.stringify(input))
      }
      assert.equal((await row(id)).status, 'draft')
      await w.ok(S.session, 'confirmMinutes', id, { confirmingMeetingId: later, chairPersonId: chair.personId })
      const r = await row(id)
      assert.deepEqual([r.status, r.confirmed_by_meeting_id, r.chair_person_id], ['confirmed', later, chair.personId])
      assert.equal(await w.refused(S.session, 'confirmMinutes', id, { confirmingMeetingId: later, chairPersonId: chair.personId }), 'NOT_DRAFT')
    })

    test('minutes are confirmed only at the very next held meeting of the body: a later one, one in between that was not held, and one of the other body are told so', async () => {
      await clean()
      S = await person('lodge', 4)
      const m = await meeting('lodge', 50), skipped = await meeting('lodge', 49, 'cancelled'), next = await meeting('lodge', 48), after = await meeting('lodge', 47), chair = await person('lodge', 4, ['tasks.manage'])
      const id = await draft(S, m)
      assert.equal(await w.refused(S.session, 'confirmMinutes', id, { confirmingMeetingId: after, chairPersonId: chair.personId }), 'NOT_NEXT')
      assert.equal((await row(id)).status, 'draft')
      assert.deepEqual((await w.ok(S.session, 'confirmChoices', id)).meetings.map((x) => x.id), [next], 'the screen offers only that meeting')
      await w.ok(S.session, 'confirmMinutes', id, { confirmingMeetingId: next, chairPersonId: chair.personId })
      assert.equal((await row(id)).confirmed_by_meeting_id, next)
      // With no held meeting after it, nothing is offered.
      const lone = await draft(S, after)
      assert.deepEqual((await w.ok(S.session, 'confirmChoices', lone)).meetings, [])
      assert.equal(await w.refused(S.session, 'confirmMinutes', lone, { confirmingMeetingId: skipped, chairPersonId: chair.personId }), 'BAD_INPUT')
    })

    test('confirmed minutes are corrected only by a new version with a reason, and every earlier version stays', async () => {
      await clean()
      S = await person('lodge', 4)
      const id = await confirmed(S)
      assert.equal(await w.refused(S.session, 'saveMinutes', id, { text: 'Changed' }), 'BAD_INPUT', 'a correction says why')
      assert.equal((await w.ok(S.session, 'saveMinutes', id, { text: 'Corrected', reason: 'Name misspelt' })).version, 2)
      assert.deepEqual((await versions(id)).map((v) => [v.number, v.text, v.reason]), [[1, TEXT, null], [2, 'Corrected', 'Name misspelt']])
      assert.equal((await row(id)).status, 'confirmed')
      assert.ok((await w.d.q("select 1 from audit_entries where record_id = ? and action = 'minutes.corrected'", [id])).length)
    })

    test('readers: a member at or above the degree reads confirmed minutes; below it, a draft, an unlinked or suspended person and a stranger get null; the history only the Secretary', async () => {
      await clean()
      S = await person('lodge', 4)
      const id = await confirmed(S, 3), pending = await draft(S, await meeting('lodge', 15), 1)
      const three = await person('lodge', 3, []), two = await person('lodge', 2, []), none = await person('lodge', 0, []), stranger = await person('lodge', null, []), chapter = await person('chapter', 4, [])
      const suspended = await person('lodge', 4, []); await w.d.q("update memberships set current_status = 'suspended' where person_id = ?", [suspended.personId])
      const view = await w.ok(three.session, 'getMinutes', id)
      assert.deepEqual([view.text, view.status, view.canManage, view.versions], [TEXT, 'confirmed', false, []])
      assert.equal(await w.ok(S.session, 'getMinutes', id).then((x) => x.versions.length), 1)
      for (const s of [two, none, stranger, chapter, suspended]) assert.equal(await w.ok(s.session, 'getMinutes', id), null)
      assert.equal(await w.ok(three.session, 'getMinutes', pending), null, 'a draft is not for readers, whatever its degree')
      assert.equal((await w.ok(S.session, 'getMinutes', pending)).status, 'draft')
      assert.equal((await w.ok(three.session, 'getMinutes', id, 1)).text, TEXT, 'version 1 is the current one')
      await w.ok(S.session, 'saveMinutes', id, { text: 'Corrected', reason: 'Fix' })
      assert.equal(await w.ok(three.session, 'getMinutes', id, 1), null, 'earlier versions are for the Secretary')
      assert.equal((await w.ok(S.session, 'getMinutes', id, 1)).text, TEXT)
      assert.equal((await w.ok(three.session, 'getMinutes', id)).text, 'Corrected')
      assert.deepEqual((await w.ok(three.session, 'listMinutes', 'lodge')).map((x) => x.id), [id])
      assert.equal((await w.ok(S.session, 'listMinutes', 'lodge')).length, 2)
      assert.equal(await w.refused(stranger.session, 'listMinutes', 'lodge'), 'FORBIDDEN')
      assert.deepEqual(await w.ok(none.session, 'listMinutes', 'lodge'), [])
    })

    test('managers follow the degree rule too: below the minutes\' degree, or with no degree or membership, they get null and an empty list, drafts included', async () => {
      await clean()
      S = await person('lodge', 4)
      const done = await confirmed(S, 3), pending = await draft(S, await meeting('lodge', 14), 3)
      const low = await person('lodge', 2), nodegree = await person('lodge', 0), noMember = await person('lodge', null)
      for (const s of [low, nodegree, noMember]) for (const id of [done, pending]) assert.equal(await w.ok(s.session, 'getMinutes', id), null)
      assert.deepEqual(await w.ok(low.session, 'listMinutes', 'lodge'), [])
      assert.deepEqual(await w.ok(nodegree.session, 'listMinutes', 'lodge'), [])
      assert.equal(await w.refused(noMember.session, 'listMinutes', 'lodge'), 'FORBIDDEN')
      assert.ok(['NOT_FOUND', 'FORBIDDEN'].includes(await w.refused(low.session, 'saveMinutes', pending, { text: 'x' })))
      assert.equal(await w.refused(low.session, 'setMinutesDegree', done, 1), 'NOT_FOUND')
      assert.equal(await w.count('minutes_versions where minutes_id = \'' + pending + '\''), 1)
    })

    test('erasing the author of a version renames the copy of their name in that body, and the text and number stay', async () => {
      await clean()
      S = await person('lodge', 4)
      const id = await draft(S, await meeting('lodge', 13)), author = await person('lodge', 4)
      await w.d.q('update minutes_versions set author_user_id = ?, author_name = ? where minutes_id = ?', [author.userId, 'Ann Smith', id])
      const keeper = await w.holder(await w.office(`Keeper ${++n}`, { permissions: ['members.view', 'members.status', 'members.delete'] }), { minutes: 1 })
      await w.ok(keeper.session, 'changeStatus', 'lodge', author.personId, 'resigned', {})
      await w.d.q('delete from office_assignments where user_id = ?', [author.userId])
      assert.deepEqual(await w.ok(keeper.session, 'eraseMember', 'lodge', author.personId), { erased: true })
      assert.deepEqual((await versions(id)).map((v) => [v.number, v.text]), [[1, TEXT]])
      assert.equal((await w.d.q('select author_name from minutes_versions where minutes_id = ?', [id]))[0].author_name, 'Former member')
    })

    test('the degree can be changed down or up to the officer\'s own and the PDF in Files follows; above it is refused', async () => {
      await clean()
      S = await person('lodge', 3)
      const id = await confirmed(S, 3), reader = await person('lodge', 2, [])
      assert.equal(await w.ok(reader.session, 'getMinutes', id), null)
      await w.ok(S.session, 'setMinutesDegree', id, 2)
      assert.equal((await w.ok(reader.session, 'getMinutes', id)).minRank, 2)
      assert.equal(await w.refused(S.session, 'setMinutesDegree', id, 4), 'ABOVE_DEGREE')
      assert.equal(await w.refused(S.session, 'setMinutesDegree', id, 2), 'UNCHANGED')
      const { fileId } = await w.ok(S.session, 'issueMinutesPdf', id)
      await w.ok(S.session, 'setMinutesDegree', id, 1)
      assert.equal((await w.d.q('select min_rank from files where id = ?', [fileId]))[0].min_rank, 1)
      const high = await confirmed(await person('lodge', 4), 4)
      assert.equal(await w.refused(S.session, 'setMinutesDegree', high, 2), 'NOT_FOUND', 'minutes above the officer\'s degree are not there for them')
    })

    test('the PDF is made for confirmed minutes only, is stored as a file at the minutes\' degree with its bytes in the store, and a new one replaces the old', async () => {
      await clean()
      S = await person('lodge', 4)
      const open = await draft(S, await meeting('lodge', 18))
      assert.equal(await w.refused(S.session, 'issueMinutesPdf', open), 'NOT_CONFIRMED')
      const id = await confirmed(S, 2), first = (await w.ok(S.session, 'issueMinutesPdf', id)).fileId
      const f = (await w.d.q('select body, min_rank, kind, size, removed_at from files where id = ?', [first]))[0]
      assert.deepEqual([f.body, f.min_rank, f.kind, f.removed_at], ['lodge', 2, 'pdf', null])
      assert.ok(hasBytes(w.shared, first) && Number(f.size) > 500)
      const reader = await person('lodge', 2, [])
      assert.ok((await w.ok(reader.session, 'listFiles', 'lodge')).items.some((x) => x.id === first), 'it is in Files at the minutes\' degree')
      await w.ok(S.session, 'saveMinutes', id, { text: 'Corrected', reason: 'Fix' })
      const second = (await w.ok(S.session, 'issueMinutesPdf', id)).fileId
      assert.notEqual(second, first)
      assert.notEqual((await w.d.q('select removed_at from files where id = ?', [first]))[0].removed_at, null, 'the old one is removed')
      assert.equal((await row(id)).pdf_file_id, second)
      assert.equal(await w.refused((await person('lodge', 4, ['tasks.manage'])).session, 'issueMinutesPdf', id), 'FORBIDDEN')
    })

    test('making the PDF obeys the files quota like an upload: QUOTA when no room is left, nothing stored, and the earlier PDF stays', async () => {
      await clean()
      S = await person('lodge', 4)
      const id = await confirmed(S, 2), first = (await w.ok(S.session, 'issueMinutesPdf', id)).fileId
      const quota = (await w.d.q('select files_quota_bytes as q from installation_settings where slot = 1'))[0]?.q ?? null
      await w.d.q(`insert into installation_settings (slot, look, updated_at, version, join_style, files_quota_bytes) values (1, 'full', ${w.d.ago(0)}, 0, 'soft', 1)${w.postgres ? ' on conflict (slot) do update set files_quota_bytes = excluded.files_quota_bytes' : ' on duplicate key update files_quota_bytes = values(files_quota_bytes)'}`)
      try {
        assert.equal(await w.refused(S.session, 'issueMinutesPdf', id), 'QUOTA')
        assert.equal(await w.count('files'), 1, 'no second file')
        assert.equal((await row(id)).pdf_file_id, first)
        assert.equal((await w.d.q('select removed_at from files where id = ?', [first]))[0].removed_at, null)
      } finally { await w.d.q('update installation_settings set files_quota_bytes = ? where slot = 1', [quota]) } // back to what it was (null: the default)
    })

    test('two saves at once both become versions (numbers 1..n with no gap), and two confirmations make one', async () => {
      await clean()
      S = await person('lodge', 4)
      const id = await draft(S, await meeting('lodge', 17)), later = await meeting('lodge', 16), chair = await person('lodge', 4, ['tasks.manage'])
      const answers = await Promise.all([1, 2, 3].map((i) => w.refused(S.session, 'saveMinutes', id, { text: `Text ${i}` })))
      const done = answers.filter((a) => a === 'OK').length
      assert.ok(done >= 1 && answers.every((a) => ['OK', 'CHANGED'].includes(a)), answers.join())
      assert.deepEqual((await versions(id)).map((v) => v.number), Array.from({ length: done + 1 }, (_, i) => i + 1))
      const both = await Promise.all([1, 2].map(() => w.refused(S.session, 'confirmMinutes', id, { confirmingMeetingId: later, chairPersonId: chair.personId })))
      assert.equal(both.filter((a) => a === 'OK').length, 1, both.join())
    })
  })
}
