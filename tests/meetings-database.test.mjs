// The calendar's services (issue 114, step A3 of issue 89) on a real database: the real guards and real sessions, in worker processes (tests/support/transfers-worker.mjs),
// no screens. Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it was written (the one slot for heavy work was taken): if a test fails,
// read the first failure (it carries the answer of the service and the worker's log) before judging the code or the test. The worker's computer is in Asia/Kolkata, so
// nothing here can depend on the computer's zone; the installation's zone is the default, Europe/London.
// Not here: a failure placed between the change and its history entry (the one transaction is audited(), which has its own tests); the backup comparing every table
// (tests/database.test.mjs reads the tables the models create, and the calendar's are among them).
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('meetings tests', { skip: 'TEST_DATABASES is not set' }, () => {})

const FRIDAY = 5
const season = (over = {}) => ({ nth: 3, weekday: FRIDAY, months: [9, 11, 1, 3], startYear: 2030, firstMonth: 9, start: '19:00', end: '22:00', ...over })
const meeting = (day, over = {}) => ({ day, start: '19:00', end: '22:00', ...over })

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`meetings on ${where}`, { concurrency: 1 }, () => {
    let w, secretary, S, clerk, C, viewer, V, chapterSeat, CH, nobody, admin
    before(async () => {
      w = await world(server, { mail: false })
      await w.openBodies(1, 2)
      admin = await w.administrator() // holds no seat of a body: the Administrator's floor has no meetings
      secretary = await w.office('Secretary', { permissions: ['meetings.view', 'meetings.edit'], role: 'secretary' })
      S = await w.holder(secretary)
      clerk = await w.office('Director of Ceremonies', { permissions: ['meetings.view', 'meetings.edit'] })
      C = await w.holder(clerk)
      viewer = await w.office('Steward', { permissions: ['meetings.view'] })
      V = await w.holder(viewer)
      chapterSeat = await w.office('Scribe E', { body: 'chapter', permissions: ['meetings.view', 'meetings.edit'] })
      CH = await w.holder(chapterSeat)
      nobody = await w.person()
    })
    after(async () => { await w?.close() })

    const make = (session, day, over = {}, body = 'lodge') => w.ok(session, 'createMeeting', body, meeting(day, over)).then((r) => r.id)
    const audit = (like = 'meeting.%') => w.actions(like)

    test('a person with no seat, a viewer who edits, and the Administrator who holds no seat of the body are refused; a viewer reads', async () => {
      const id = await make(S.session, '2030-02-01')
      for (const who of [nobody, admin, null]) {
        assert.equal(await w.refused(who?.session ?? null, 'listMeetings', 'lodge'), 'FORBIDDEN')
        assert.equal(await w.refused(who?.session ?? null, 'createMeeting', 'lodge', meeting('2030-02-08')), 'FORBIDDEN')
      }
      assert.equal((await w.ok(V.session, 'getMeeting', id)).id, id)
      assert.ok((await w.ok(V.session, 'listMeetings', 'lodge')).some((m) => m.id === id))
      assert.equal(await w.refused(V.session, 'createMeeting', 'lodge', meeting('2030-02-08')), 'FORBIDDEN')
      assert.equal(await w.refused(V.session, 'setMeetingStatus', id, 'held', (await w.ok(V.session, 'getMeeting', id)).version), 'FORBIDDEN')
      assert.equal(await w.refused(V.session, 'addItem', id, { title: 'Other' }), 'FORBIDDEN')
    })

    test('a Secretary of the lodge cannot read or change a chapter meeting, and is told what is told for one that does not exist', async () => {
      const id = await make(CH.session, '2030-02-02', {}, 'chapter')
      assert.equal(await w.refused(S.session, 'listMeetings', 'chapter'), 'FORBIDDEN')
      for (const [name, ...args] of [['getMeeting', id], ['editMeeting', id, 'x', meeting('2030-02-02')], ['addItem', id, { title: 'x' }], ['setMeetingStatus', id, 'held', 'x']]) {
        assert.equal(await w.refused(S.session, name, ...args), 'NOT_FOUND', name)
      }
      assert.equal(await w.refused(S.session, 'getMeeting', '00000000-0000-4000-8000-000000000000'), 'NOT_FOUND')
      assert.equal((await w.ok(S.session, 'listMeetings', 'lodge')).some((m) => m.id === id), false)
    })

    test('create, edit, cancel and reinstate each write one history entry, and a refused change writes none', async () => {
      const before_ = (await audit()).length
      const id = await make(S.session, '2030-03-01', { title: 'Regular meeting' })
      let m = await w.ok(S.session, 'getMeeting', id)
      assert.equal(m.status, 'planned'); assert.equal(m.zone, 'Europe/London')
      assert.equal(await w.ok(S.session, 'editMeeting', id, m.version, meeting('2030-03-01', { title: 'Regular meeting', place: 'The Temple' })), 'saved')
      m = await w.ok(S.session, 'getMeeting', id)
      assert.equal(m.place, 'The Temple')
      assert.equal(await w.ok(S.session, 'editMeeting', id, m.version, meeting('2030-03-01', { title: 'Regular meeting', place: 'The Temple' })), 'unchanged', 'nothing to change')
      assert.equal(await w.ok(S.session, 'setMeetingStatus', id, 'cancelled', m.version), 'saved')
      m = await w.ok(S.session, 'getMeeting', id); assert.equal(m.status, 'cancelled')
      assert.equal(await w.refused(S.session, 'setMeetingStatus', id, 'held', m.version), 'BAD_INPUT', 'cancelled is not held')
      assert.equal(await w.ok(S.session, 'setMeetingStatus', id, 'planned', m.version), 'saved')
      assert.deepEqual((await audit()).slice(before_), ['meeting.created', 'meeting.edited', 'meeting.status', 'meeting.status'])
      assert.equal(await w.refused(S.session, 'createMeeting', 'lodge', meeting('2030-03-01', { title: 'Regular meeting' })), 'EXISTS', 'the same slot twice')
      assert.equal(await w.refused(S.session, 'createMeeting', 'lodge', meeting('2030-03-01', { start: '19:00', end: '22:00', kind: 'party' })), 'BAD_INPUT')
      assert.equal(await w.refused(S.session, 'createMeeting', 'lodge', { day: '2030-03-05', start: '19:00' }), 'BAD_INPUT')
      assert.equal((await audit()).length, before_ + 4, 'refusals wrote nothing')
    })

    test('the history never holds the notes', async () => {
      const id = await make(S.session, '2030-03-08', { notes: 'A SECRET NOTE' })
      const rows = await w.d.q('select changes from audit_entries where record_id = ?', [id])
      assert.ok(rows.length > 0 && !JSON.stringify(rows).includes('SECRET'))
    })

    test('two edits made from the same version: one wins, the other is told CHANGED, and the first one stands', async () => {
      const id = await make(S.session, '2030-04-05')
      const { version } = await w.ok(S.session, 'getMeeting', id)
      const answers = await Promise.all([
        w.call(0, S.session, 'editMeeting', id, version, meeting('2030-04-05', { place: 'One' })),
        w.call(1, C.session, 'editMeeting', id, version, meeting('2030-04-05', { place: 'Two' })),
      ])
      assert.deepEqual(answers.map((a) => (a.ok ? 'saved' : a.error.code)).sort(), ['CHANGED', 'saved'])
      const winner = answers.findIndex((a) => a.ok)
      assert.equal((await w.ok(S.session, 'getMeeting', id)).place, winner === 0 ? 'One' : 'Two')
      assert.equal(await w.refused(S.session, 'editMeeting', id, version, meeting('2030-04-05', { place: 'Three' })), 'CHANGED', 'a stale form')
    })

    test('a season by pattern: the months before its first month are in the next year, a repeat makes no twins, unticked days are skipped, and the server limits the pattern', async () => {
      const list = await w.ok(S.session, 'previewPattern', 'lodge', season())
      assert.deepEqual(list.map((o) => o.day), ['2030-09-20', '2030-11-15', '2031-01-17', '2031-03-21'])
      assert.ok(list.every((o) => o.exists === false && o.problems.length === 0))
      assert.deepEqual(await w.ok(S.session, 'createFromPattern', 'lodge', season(), ['2030-11-15']), { created: 3, skipped: 1 })
      assert.deepEqual(await w.ok(S.session, 'createFromPattern', 'lodge', season(), []), { created: 1, skipped: 3 }, 'the unticked day now; the others are there')
      assert.deepEqual(await w.ok(S.session, 'createFromPattern', 'lodge', season(), []), { created: 0, skipped: 4 })
      assert.deepEqual((await w.ok(S.session, 'previewPattern', 'lodge', season())).map((o) => o.exists), [true, true, true, true])
      assert.equal(await w.count('meetings where body = ? and starts_at >= ? and starts_at < ?', ['lodge', '2030-09-01', '2031-04-01']), 4)
      // 80 months, a bad month, a fifth-weekday month that does not exist, and a time the clocks skip
      assert.equal(await w.refused(S.session, 'createFromPattern', 'lodge', season({ months: Array.from({ length: 80 }, (_, i) => (i % 12) + 1) }), []), 'BAD_INPUT')
      assert.equal(await w.refused(S.session, 'createFromPattern', 'lodge', season({ months: [13] }), []), 'BAD_INPUT')
      assert.equal(await w.refused(S.session, 'previewPattern', 'lodge', season({ firstMonth: 0 })), 'BAD_INPUT')
      assert.deepEqual(await w.ok(S.session, 'createFromPattern', 'lodge', season({ nth: 5, months: [2] }), []), { created: 0, skipped: 0 }, 'no fifth Friday of February is invented')
      assert.equal(await w.refused(S.session, 'createFromPattern', 'lodge', season({ nth: 'last', weekday: 0, months: [3], startYear: 2032, firstMonth: 1, start: '01:30', end: '02:30' }), []), 'BAD_INPUT', 'last Sunday of March 2032: 01:30 does not exist in London')
      assert.equal(await w.refused(V.session, 'createFromPattern', 'lodge', season(), []), 'FORBIDDEN')
    })

    test('the same pattern sent twice at once makes each meeting once', async () => {
      const pattern = season({ months: [10, 12], startYear: 2040 })
      const answers = await Promise.all([w.call(0, S.session, 'createFromPattern', 'lodge', pattern, []), w.call(1, C.session, 'createFromPattern', 'lodge', pattern, [])])
      assert.ok(answers.every((a) => a.ok), JSON.stringify(answers))
      assert.equal(answers.reduce((sum, a) => sum + a.result.created, 0), 2)
      assert.equal(await w.count('meetings where body = ? and starts_at >= ? and starts_at < ?', ['lodge', '2040-09-01', '2041-01-01']), 2)
    })

    test('times are stored as UTC and read back in the lodge\'s zone either side of the clocks going forward; a time the clocks skip is refused', async () => {
      const winter = await make(S.session, '2027-03-26'), summer = await make(S.session, '2027-04-23')
      assert.equal((await w.ok(S.session, 'getMeeting', winter)).startsAt, '2027-03-26T19:00:00.000Z') // GMT
      assert.equal((await w.ok(S.session, 'getMeeting', summer)).startsAt, '2027-04-23T18:00:00.000Z') // BST
      assert.equal((await w.ok(S.session, 'getMeeting', summer)).endsAt, '2027-04-23T21:00:00.000Z')
      const autumn = await make(S.session, '2027-10-29', { start: '23:00', end: '01:00' }) // ends the next local day (30 October, still BST)
      assert.equal((await w.ok(S.session, 'getMeeting', autumn)).endsAt, '2027-10-30T00:00:00.000Z')
      assert.equal(await w.refused(S.session, 'createMeeting', 'lodge', meeting('2027-03-28', { start: '01:30', end: '03:00' })), 'BAD_INPUT')
      // the 19:00 meeting is still 19:00 when it is edited without touching the time, and moves with the clocks when its day changes
      const { version } = await w.ok(S.session, 'getMeeting', winter)
      assert.equal(await w.ok(S.session, 'editMeeting', winter, version, meeting('2027-04-02', { title: 'Moved' })), 'saved')
      assert.equal((await w.ok(S.session, 'getMeeting', winter)).startsAt, '2027-04-02T18:00:00.000Z')
    })

    test('the work keeps its order after add, move and remove, and two moves at once end with positions 1 to n and no gap', async () => {
      const id = await make(S.session, '2030-05-03')
      const ids = []
      for (const title of ['First Degree Ceremony', 'Lecture or talk', 'Other']) ids.push((await w.ok(S.session, 'addItem', id, { title })).id)
      const order = async () => (await w.ok(S.session, 'getMeeting', id)).items.map((i) => [i.position, i.title])
      assert.deepEqual(await order(), [[1, 'First Degree Ceremony'], [2, 'Lecture or talk'], [3, 'Other']])
      assert.equal(await w.ok(S.session, 'moveItem', id, ids[2], 'up'), 'saved')
      assert.equal(await w.ok(S.session, 'moveItem', id, ids[0], 'up'), 'unchanged', 'already first')
      assert.deepEqual(await order(), [[1, 'First Degree Ceremony'], [2, 'Other'], [3, 'Lecture or talk']])
      assert.equal(await w.ok(S.session, 'removeItem', id, ids[1]), 'saved')
      assert.deepEqual(await order(), [[1, 'First Degree Ceremony'], [2, 'Other']])
      assert.equal(await w.refused(S.session, 'removeItem', id, ids[1]), 'NOT_FOUND')
      assert.equal(await w.ok(S.session, 'editItem', id, ids[0], { title: 'Double First Degree Ceremony', detail: 'Two candidates' }), 'saved')
      for (const title of ['Ballot for a candidate', 'Installation']) ids.push((await w.ok(S.session, 'addItem', id, { title })).id)
      await Promise.all([w.call(0, S.session, 'moveItem', id, ids[3], 'up'), w.call(1, C.session, 'moveItem', id, ids[4], 'up'), w.call(0, S.session, 'moveItem', id, ids[0], 'down')])
      const positions = (await w.ok(S.session, 'getMeeting', id)).items.map((i) => i.position)
      assert.deepEqual(positions, [1, 2, 3, 4])
      assert.equal(await w.refused(V.session, 'moveItem', id, ids[0], 'down'), 'FORBIDDEN')
    })

    test('an item cannot name an office of the other body, and may name one of its own', async () => {
      const id = await make(S.session, '2030-05-10')
      assert.equal(await w.refused(S.session, 'addItem', id, { title: 'Other', officeId: chapterSeat }), 'BAD_INPUT')
      assert.ok((await w.ok(S.session, 'addItem', id, { title: 'Other', officeId: clerk })).id)
      assert.equal((await w.ok(S.session, 'getMeeting', id)).items[0].officeId, clerk)
      const item = (await w.ok(S.session, 'getMeeting', id)).items[0].id
      assert.equal(await w.refused(S.session, 'editItem', id, item, { title: 'Other', officeId: chapterSeat }), 'BAD_INPUT')
    })

    test('an emergency meeting warns until its dispensation is noted, and a Sunday names its rule', async () => {
      const id = await make(S.session, '2030-06-05', { kind: 'emergency' })
      let m = await w.ok(S.session, 'getMeeting', id)
      assert.deepEqual(m.warnings.map((x) => x.code), ['EMERGENCY_NO_DISPENSATION'])
      assert.equal(await w.ok(S.session, 'editMeeting', id, m.version, meeting('2030-06-05', { kind: 'emergency', dispensationNote: 'Granted' })), 'saved')
      assert.deepEqual((await w.ok(S.session, 'getMeeting', id)).warnings, [])
      const sunday = await make(S.session, '2030-06-09')
      assert.deepEqual((await w.ok(S.session, 'getMeeting', sunday)).warnings.map((x) => [x.code, x.rule]), [['SUNDAY', 'Rule 139']])
      const chapterSunday = await make(CH.session, '2030-06-09', {}, 'chapter')
      assert.deepEqual((await w.ok(CH.session, 'getMeeting', chapterSunday)).warnings, [], 'the chapter has none written yet, and the lodge\'s meeting that day is not its second')
    })

    test('the lodge adds to the list of work, a name is unique in its body, an archived type cannot be used and comes back when added again', async () => {
      const id = await make(S.session, '2030-07-05')
      const { id: type } = await w.ok(S.session, 'addWorkType', 'lodge', 'Fellowship supper')
      assert.equal(await w.refused(S.session, 'addWorkType', 'lodge', 'Fellowship supper'), 'EXISTS')
      assert.equal(await w.refused(S.session, 'addWorkType', 'lodge', 'first degree ceremony'), 'EXISTS', 'one of the standard list')
      assert.ok((await w.ok(CH.session, 'addWorkType', 'chapter', 'Fellowship supper')).id, 'the same name in the other body')
      assert.deepEqual((await w.ok(V.session, 'listWorkTypes', 'lodge')).own.map((t) => t.name), ['Fellowship supper'])
      assert.equal((await w.ok(V.session, 'listWorkTypes', 'lodge')).standard[0], 'First Degree Ceremony')
      const item = await w.ok(S.session, 'addItem', id, { typeId: type })
      assert.equal((await w.ok(S.session, 'getMeeting', id)).items.find((i) => i.id === item.id).title, 'Fellowship supper')
      assert.equal(await w.ok(S.session, 'archiveWorkType', type), 'saved')
      assert.equal(await w.refused(S.session, 'archiveWorkType', type), 'ALREADY_ARCHIVED')
      assert.equal(await w.refused(S.session, 'addItem', id, { typeId: type }), 'BAD_INPUT')
      assert.equal((await w.ok(S.session, 'getMeeting', id)).items.length, 1, 'history keeps its title')
      assert.equal((await w.ok(S.session, 'addWorkType', 'lodge', 'Fellowship supper')).id, type, 'it comes back')
      assert.equal(await w.refused(V.session, 'addWorkType', 'lodge', 'Another'), 'FORBIDDEN')
      assert.equal(await w.refused(S.session, 'archiveWorkType', (await w.ok(CH.session, 'listWorkTypes', 'chapter')).own[0].id), 'NOT_FOUND')
    })

    test('a list covers a window of days in the lodge\'s zone, soonest first', async () => {
      await make(S.session, '2031-08-01'); await make(S.session, '2031-08-15'); await make(S.session, '2031-09-01')
      const list = await w.ok(V.session, 'listMeetings', 'lodge', { from: '2031-08-01', to: '2031-09-01' })
      assert.deepEqual(list.map((m) => m.startsAt.slice(0, 10)), ['2031-08-01', '2031-08-15'])
      assert.equal(await w.refused(V.session, 'listMeetings', 'lodge', { from: 'yesterday' }), 'BAD_INPUT')
    })
  })
}
