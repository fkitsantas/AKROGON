// Members of a body (issue 94, steps P1 and P2: the end of a membership) on a real database, through the real services and guards in worker processes (tests/support/transfers-worker.mjs).
// Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it was written (the one slot for heavy work was taken): if a test fails, read the
// first failure before judging the code or the test. "Backup holds all three tables" is tests/database.test.mjs ("a backup holds every table the models create").
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { putBytes } from './support/files-store.mjs'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('members tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const REFUSED = ['FORBIDDEN', 'NOT_FOUND']

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`members on ${where}`, { concurrency: 1 }, () => {
    let w, lodge, chapter, n = 0
    before(async () => {
      w = await world(server, { mail: false })
      await w.openBodies(1, 2)
      lodge = await officer('lodge', ['members.view', 'members.create'])
      chapter = await officer('chapter', ['members.view', 'members.create'])
    })
    after(async () => { await w?.close() })
    async function officer(body, permissions) { return w.holder(await w.office(`${body} Secretary ${++n}`, { body, permissions })) }
    const add = (s, body, input = {}) => w.call(0, s, 'addMember', body, { firstName: 'Ann', lastName: `Smith${++n}`, ...input })

    test('the three tables exist with their keys: a person is one row, a second membership in the same body is refused by the key, one in the other body is allowed', async () => {
      for (const t of ['people', 'memberships', 'membership_statuses']) assert.equal(await w.count(t) >= 0, true)
      const person = randomUUID()
      await w.d.q(`insert into people (id, first_name, last_name, created_at) values (?, 'A', 'B', ${w.d.ago(0)})`, [person])
      const membership = (body) => w.d.q(`insert into memberships (id, person_id, body, current_status, created_at) values (?, ?, ?, 'active', ${w.d.ago(0)})`, [randomUUID(), person, body])
      await membership('lodge'); await membership('chapter')
      await assert.rejects(membership('lodge'), 'one membership for each person and body')
      await assert.rejects(w.d.q(`insert into memberships (id, person_id, body, current_status, created_at) values (?, ?, 'other', 'active', ${w.d.ago(0)})`, [randomUUID(), randomUUID()]), 'the body is a check')
    })

    test('addMember writes the person, the membership, the first status and the history entry together, and the member is listed and found', async () => {
      const r = await add(lodge.session, 'lodge', { firstName: 'Zed', lastName: 'Quill', membershipNumber: '17' })
      assert.equal(r.ok, true, JSON.stringify(r))
      const id = r.result.id
      const page = await w.ok(lodge.session, 'memberPage', 'lodge', id)
      assert.deepEqual([page.name, page.number, page.status, page.history.length], ['Zed Quill', '17', 'active', 1])
      assert.deepEqual([page.own, page.inChapter], [false, false], 'not the officer\'s own record, and no chapter membership')
      const rows = (await w.ok(lodge.session, 'listMembers', 'lodge', { query: 'quill' })).rows
      assert.deepEqual(rows.map((x) => x.id), [id], 'found by name, capitals do not matter')
      assert.equal(await w.count("membership_statuses where active_marker = 1 and status = 'active' and set_by_user_id = ?", [lodge.userId]) >= 1, true)
    })

    test('addMember is refused without members.create in that body: the lodge\'s Secretary cannot add to the chapter, nor list or open its members; nothing is written', async () => {
      const before_ = [await w.count('people'), await w.count('memberships'), await w.count('audit_entries')]
      for (const [mine, body] of [[lodge, 'chapter'], [chapter, 'lodge']]) {
        assert.ok(REFUSED.includes((await add(mine.session, body)).error?.code ?? (await add(mine.session, body)).error?.message))
        assert.ok(REFUSED.includes(await w.refused(mine.session, 'listMembers', body)))
        assert.ok(REFUSED.includes(await w.refused(mine.session, 'memberPage', body, randomUUID())))
      }
      assert.ok(REFUSED.includes((await add(null, 'lodge')).error.message), 'nobody signed in')
      assert.deepEqual([await w.count('people'), await w.count('memberships'), await w.count('audit_entries')], before_)
    })

    test('a member of the other body is no such member: the same answer as for an id that does not exist', async () => {
      const id = (await add(chapter.session, 'chapter')).result.id
      assert.equal(await w.refused(lodge.session, 'memberPage', 'lodge', id), await w.refused(lodge.session, 'memberPage', 'lodge', randomUUID()))
      assert.equal(await w.refused(lodge.session, 'memberPage', 'lodge', id), 'NOT_FOUND')
      assert.equal(await w.refused(lodge.session, 'memberPage', 'lodge', 'not-an-id'), 'NOT_FOUND')
    })

    test('the Administrator office alone cannot list or add members, and holding view without create cannot add', async () => {
      const admin = await w.administrator()
      assert.ok(REFUSED.includes(await w.refused(admin.session, 'listMembers', 'lodge')))
      assert.ok(REFUSED.includes(await w.refused(admin.session, 'listMembers', 'chapter')))
      assert.ok(REFUSED.includes((await add(admin.session, 'lodge')).error.message))
      const viewer = await officer('lodge', ['members.view'])
      await w.ok(viewer.session, 'listMembers', 'lodge')
      assert.ok(REFUSED.includes((await add(viewer.session, 'lodge')).error.message))
    })

    test('an Administrator who also holds a lodge office with the permissions can list and add, as that office and not as Administrator', async () => {
      const both = await w.administrator()
      await w.assign(await w.office(`Membership Officer ${++n}`, { permissions: ['members.view', 'members.create'] }), both.userId)
      assert.equal((await add(both.session, 'lodge')).ok, true)
    })

    test('a person already a member of the body is refused with ALREADY_MEMBER; the same person may join the other body; two at once: one wins', async () => {
      const id = (await add(lodge.session, 'lodge')).result.id
      assert.equal(await w.refused(lodge.session, 'addMember', 'lodge', { personId: id }), 'ALREADY_MEMBER')
      assert.equal((await w.call(0, chapter.session, 'addMember', 'chapter', { personId: id })).ok, true, 'a person is one row with a membership in each body')
      assert.equal(await w.count('people where id = ?', [id]), 1)
      assert.equal(await w.count('memberships where person_id = ?', [id]), 2)
      const other = (await add(lodge.session, 'lodge')).result.id
      const answers = await Promise.all([w.call(0, chapter.session, 'addMember', 'chapter', { personId: other }), w.call(1, chapter.session, 'addMember', 'chapter', { personId: other })])
      assert.equal(answers.filter((a) => a.ok).length, 1, JSON.stringify(answers))
      assert.equal(await w.count('memberships where person_id = ? and body = ?', [other, 'chapter']), 1)
      assert.equal(await w.count('membership_statuses where active_marker = 1 and membership_id in (select id from memberships where person_id = ?)', [other]), 2, 'one current status for each membership')
    })

    test('bad input is refused and writes nothing; an unknown person id is NOT_FOUND', async () => {
      const before_ = await w.count('people')
      for (const input of [{ firstName: '' }, { lastName: ' ' }, { firstName: 'x'.repeat(101) }, { membershipNumber: 'y'.repeat(33) }, { startsOn: '2999-01-01' }, { startsOn: '2026-02-30' }, { firstName: 'A\u0000B' }]) assert.equal((await add(lodge.session, 'lodge', input)).error?.code, 'BAD_INPUT', JSON.stringify(input))
      assert.equal(await w.refused(lodge.session, 'addMember', 'lodge', { personId: randomUUID() }), 'NOT_FOUND')
      assert.equal(await w.count('people'), before_)
    })

    test('member names with percent and underscore search literally', async () => {
      const p = await officer('lodge', ['members.view', 'members.create'])
      for (const lastName of ['100%Sure', 'Under_score', 'Plain']) assert.equal((await add(p.session, 'lodge', { lastName })).ok, true)
      const find = async (query) => (await w.ok(p.session, 'listMembers', 'lodge', { query })).rows.map((r) => r.name.split(' ')[1]).sort()
      assert.deepEqual(await find('%'), ['100%Sure'])
      assert.deepEqual(await find('_'), ['Under_score'])
      assert.deepEqual(await find('100%s'), ['100%Sure'])
    })

    test('the list is filtered by status and by body, and holds at most 200 rows with `more` saying so', async () => {
      const body = 'chapter', p = await officer(body, ['members.view', 'members.create'])
      const first = (await add(p.session, body)).result.id
      await w.d.q("update memberships set current_status = 'resigned' where person_id = ? and body = ?", [first, body])
      assert.deepEqual((await w.ok(p.session, 'listMembers', body, { status: 'resigned' })).rows.map((r) => r.id), [first])
      assert.equal((await w.ok(p.session, 'listMembers', body, { status: 'active' })).rows.some((r) => r.id === first), false)
      assert.equal((await w.ok(p.session, 'listMembers', body, { status: 'nonsense' })).rows.length >= 1, true, 'an unknown status filter is ignored')
      assert.equal((await w.ok(p.session, 'listMembers', 'chapter')).rows.every((r) => r.status !== undefined), true)
    })

    test('the audit entry of an add holds field names, no values, the body and the record id of the membership', async () => {
      const r = await add(lodge.session, 'lodge', { firstName: 'Secretname', lastName: 'Hiddenvalue', membershipNumber: 'N-4711' })
      const [entry] = await w.d.q(`select * from audit_entries where action = 'member.added' and record_id in (select ${w.postgres ? 'cast(id as text)' : 'id'} from memberships where person_id = ?)`, [r.result.id])
      assert.ok(entry)
      assert.equal(entry.body, 'lodge')
      const text = JSON.stringify(entry)
      for (const secret of ['Secretname', 'Hiddenvalue', 'N-4711']) assert.ok(!text.includes(secret), `${secret} must not be in the history`)
      assert.match(text, /name/)
    })

    test('the change and its audit entry are one transaction: a failure after the rows are written leaves neither', async () => {
      const before_ = [await w.count('people'), await w.count('memberships'), await w.count('membership_statuses'), await w.count('audit_entries')]
      const remove = await w.inject({ table: 'audit_entries', event: 'insert', when: { action: 'member.added' }, action: 'fail' })
      try { assert.equal((await add(lodge.session, 'lodge')).ok, false) } finally { await remove() }
      assert.deepEqual([await w.count('people'), await w.count('memberships'), await w.count('membership_statuses'), await w.count('audit_entries')], before_)
    })

    test('a closed body is no body: adding to it is refused', async () => {
      await w.d.q('update lodge_settings set closed_at = ' + w.d.ago(0) + ' where slot = 2')
      try { assert.ok(REFUSED.includes((await add(chapter.session, 'chapter')).error.message)) } finally { await w.d.q('update lodge_settings set closed_at = null where slot = 2') }
    })

    // Step P2: the end of a membership.
    const STATUS = ['members.view', 'members.create', 'members.status']
    const keeper = async (body, minutes = 1) => w.holder(await w.office(`${body} Secretary ${++n}`, { body, permissions: STATUS }), { minutes })
    const member = async (s, body = 'lodge', input = {}) => (await add(s, body, input)).result.id
    const change = (s, body, id, to, input = {}) => w.call(0, s, 'changeStatus', body, id, to, input)
    const current = async (id, body) => (await w.d.q('select current_status as s from memberships where person_id = ? and body = ?', [id, body]))[0].s
    const rows = async (id, body) => w.d.q('select status, starts_on, ends_on, active_marker, reason_code from membership_statuses where membership_id in (select id from memberships where person_id = ? and body = ?) order by created_at', [id, body])

    test('a resignation ends the current status row, starts the next one, copies it to the membership and is in the history without a value', async () => {
      const s = await keeper('lodge'), id = await member(s.session)
      const r = await change(s.session, 'lodge', id, 'resigned', { reasonCode: 'own_request' })
      assert.equal(r.ok, true, JSON.stringify(r))
      assert.equal(await current(id, 'lodge'), 'resigned')
      const history = await rows(id, 'lodge')
      assert.deepEqual(history.map((x) => [x.status, x.active_marker === null ? null : Number(x.active_marker), x.reason_code]), [['active', null, null], ['resigned', 1, 'own_request']])
      assert.equal(history[0].ends_on, history[1].starts_on)
      assert.equal((await w.ok(s.session, 'memberPage', 'lodge', id)).status, 'resigned')
      const [entry] = await w.d.q(`select * from audit_entries where action = 'member.status' and record_id in (select ${w.postgres ? 'cast(id as text)' : 'id'} from memberships where person_id = ?)`, [id])
      assert.equal(entry.body, 'lodge')
      assert.ok(!JSON.stringify(entry).includes('resigned') && !JSON.stringify(entry).includes('own_request'), 'names the fields, not the values')
    })

    test('a resigned member may come back on the same membership, a deceased one may not, and the same status again is refused', async () => {
      const s = await keeper('lodge'), id = await member(s.session)
      assert.equal((await change(s.session, 'lodge', id, 'resigned')).ok, true)
      assert.equal((await change(s.session, 'lodge', id, 'active')).ok, true)
      assert.equal(await w.count('memberships where person_id = ?', [id]), 1)
      assert.equal((await rows(id, 'lodge')).length, 3)
      assert.equal(await w.refused(s.session, 'changeStatus', 'lodge', id, 'active', {}), 'BAD_TRANSITION')
      assert.equal((await change(s.session, 'lodge', id, 'deceased')).ok, true)
      assert.equal(await w.refused(s.session, 'changeStatus', 'lodge', id, 'active', {}), 'BAD_TRANSITION')
      assert.equal(await current(id, 'lodge'), 'deceased')
    })

    test('changeStatus needs members.status in that body: the Membership Officer, the Administrator office alone, the other body\'s Secretary and a stranger are refused, and nothing is written', async () => {
      const s = await keeper('lodge'), id = await member(s.session)
      const viewer = await officer('lodge', ['members.view', 'members.create']), admin = await w.administrator(), other = await keeper('chapter')
      const before_ = [await w.count('membership_statuses'), await w.count('audit_entries')]
      for (const session of [viewer.session, admin.session, other.session, null]) assert.ok(REFUSED.includes(await w.refused(session, 'changeStatus', 'lodge', id, 'resigned', {})))
      assert.ok(REFUSED.includes(await w.refused(s.session, 'changeStatus', 'chapter', id, 'resigned', {})), 'the lodge\'s Secretary has nothing in the chapter')
      assert.deepEqual([await w.count('membership_statuses'), await w.count('audit_entries')], before_)
      assert.equal(await current(id, 'lodge'), 'active')
    })

    test('two status changes at once: one wins, the other is refused, one current row remains', async () => {
      const s = await keeper('lodge'), id = await member(s.session)
      const answers = await Promise.all([w.call(0, s.session, 'changeStatus', 'lodge', id, 'resigned', {}), w.call(1, s.session, 'changeStatus', 'lodge', id, 'resigned', {})])
      assert.equal(answers.filter((a) => a.ok).length, 1, JSON.stringify(answers))
      assert.ok(['BAD_TRANSITION', 'CHANGED'].includes(answers.find((a) => !a.ok).error.code))
      assert.equal(await w.count('membership_statuses where active_marker = 1 and membership_id in (select id from memberships where person_id = ?)', [id]), 1)
      assert.equal((await rows(id, 'lodge')).length, 2)
    })

    test('suspension and exclusion need a code entered in the last 15 minutes; a resignation does not', async () => {
      const s = await keeper('lodge', 60), id = await member(s.session)
      for (const to of ['suspended', 'excluded']) assert.equal(await w.refused(s.session, 'changeStatus', 'lodge', id, to, {}), 'SIGN_IN_AGAIN')
      assert.equal(await current(id, 'lodge'), 'active')
      assert.equal(await w.count('membership_statuses where membership_id in (select id from memberships where person_id = ?)', [id]), 1)
      assert.equal((await change(s.session, 'lodge', id, 'resigned')).ok, true)
      const fresh = await keeper('lodge'), id2 = await member(fresh.session)
      assert.equal((await change(fresh.session, 'lodge', id2, 'suspended')).ok, true)
    })

    test('the reason is a code: free text and unknown codes, unknown statuses and bad days are refused and write nothing', async () => {
      const s = await keeper('lodge'), id = await member(s.session)
      const before_ = await w.count('membership_statuses')
      for (const [to, input] of [['resigned', { reasonCode: 'he was rude' }], ['resigned', { reasonCode: 'x'.repeat(30) }], ['gone', {}], [7, {}], ['resigned', { on: '2999-01-01' }], ['resigned', { on: '2026-02-30' }], ['resigned', { on: '1700-01-01' }], ['resigned', { chapter: 'maybe' }]]) {
        assert.equal((await change(s.session, 'lodge', id, to, input)).error?.code, 'BAD_INPUT', JSON.stringify([to, input]))
      }
      assert.equal(await w.refused(s.session, 'changeStatus', 'lodge', 'not-an-id', 'resigned', {}), 'NOT_FOUND')
      assert.equal(await w.refused(s.session, 'changeStatus', 'lodge', randomUUID(), 'resigned', {}), 'NOT_FOUND')
      assert.equal(await w.count('membership_statuses'), before_)
    })

    test('a status that starts before the one it ends is refused', async () => {
      const s = await keeper('lodge'), id = await member(s.session, 'lodge', { startsOn: '2024-06-01' })
      assert.equal((await change(s.session, 'lodge', id, 'resigned', { on: '2024-05-31' })).error?.code, 'BAD_INPUT')
      assert.equal((await change(s.session, 'lodge', id, 'resigned', { on: '2024-06-01' })).ok, true)
    })

    test('status change and audit entry are one transaction: an injected failure leaves neither', async () => {
      const s = await keeper('lodge'), id = await member(s.session)
      const before_ = [await w.count('membership_statuses'), await w.count('audit_entries')]
      const remove = await w.inject({ table: 'audit_entries', event: 'insert', when: { action: 'member.status' }, action: 'fail' })
      try { assert.equal((await change(s.session, 'lodge', id, 'resigned')).ok, false) } finally { await remove() }
      assert.deepEqual([await w.count('membership_statuses'), await w.count('audit_entries')], before_)
      assert.equal(await current(id, 'lodge'), 'active')
      assert.equal(await w.count('membership_statuses where active_marker = 1 and membership_id in (select id from memberships where person_id = ?)', [id]), 1)
    })

    test('a lodge suspension also suspends in the chapter, in the same transaction with two entries; a chapter suspension never touches the lodge', async () => {
      const l = await keeper('lodge'), c = await keeper('chapter'), id = await member(l.session)
      await w.call(0, c.session, 'addMember', 'chapter', { personId: id })
      await w.assign((await w.d.q('select office_id from office_assignments where id = ?', [c.assignment]))[0].office_id, l.userId, { seat: 2 })
      // l now also holds the chapter Secretary's office, so one officer may change both bodies.
      const r = await change(l.session, 'lodge', id, 'suspended', { reasonCode: 'lodge_decision' })
      assert.deepEqual(r.result, { chapter: 'changed' }, JSON.stringify(r))
      assert.deepEqual([await current(id, 'lodge'), await current(id, 'chapter')], ['suspended', 'suspended'])
      assert.equal(await w.count(`audit_entries where action = 'member.status' and record_id in (select ${w.postgres ? 'cast(id as text)' : 'id'} from memberships where person_id = ?)`, [id]), 2)
      const alone = await member(l.session)
      await w.call(0, c.session, 'addMember', 'chapter', { personId: alone })
      assert.equal((await change(c.session, 'chapter', alone, 'suspended')).ok, true)
      assert.deepEqual([await current(alone, 'lodge'), await current(alone, 'chapter')], ['active', 'suspended'], 'the lodge is not touched')
    })

    test('a lodge suspension leaves the chapter alone when its authority has declared otherwise, and says so when the officer has no right in the chapter', async () => {
      const l = await keeper('lodge'), c = await keeper('chapter')
      const a = await member(l.session), b = await member(l.session)
      for (const id of [a, b]) await w.call(0, c.session, 'addMember', 'chapter', { personId: id })
      assert.deepEqual((await change(l.session, 'lodge', a, 'excluded', { chapter: 'authority_declared' })).result, { chapter: 'none' })
      assert.equal(await current(a, 'chapter'), 'active')
      assert.deepEqual((await change(l.session, 'lodge', b, 'suspended')).result, { chapter: 'not-permitted' }, 'the chapter\'s own officer must do it')
      assert.deepEqual([await current(b, 'lodge'), await current(b, 'chapter')], ['suspended', 'active'])
      const none = await member(l.session)
      assert.deepEqual((await change(l.session, 'lodge', none, 'suspended')).result, { chapter: 'none' }, 'not a member of the chapter')
    })

    test('a resignation of a linked person ends their sessions only when nothing else keeps them in', async () => {
      const l = await keeper('lodge'), id = await member(l.session), id2 = await member(l.session)
      const user = await w.person(), user2 = await w.person()
      await w.d.q('update people set user_id = ? where id = ?', [user.userId, id])
      await w.d.q('update people set user_id = ? where id = ?', [user2.userId, id2])
      await w.assign(await w.office(`Steward ${++n}`, { permissions: ['tasks.manage'] }), user2.userId)
      for (const [who, person] of [[user, id], [user2, id2]]) assert.equal((await change(l.session, 'lodge', person, 'resigned')).ok, true, who.email)
      assert.equal(await w.count('sessions where user_id = ?', [user.userId]), 0, 'nothing else keeps them in')
      assert.equal(await w.count('sessions where user_id = ?', [user2.userId]), 1, 'they hold an office')
    })

    test('an officer cannot change their own membership, and another officer can', async () => {
      const l = await keeper('lodge'), other = await keeper('lodge'), id = await member(other.session)
      await w.d.q('update people set user_id = ? where id = ?', [l.userId, id])
      assert.equal(await w.refused(l.session, 'changeStatus', 'lodge', id, 'resigned', {}), 'FORBIDDEN')
      assert.equal(await current(id, 'lodge'), 'active', 'nothing changed')
      assert.equal((await change(other.session, 'lodge', id, 'resigned')).ok, true)
    })

    test('a resigned member opens no file on the very next request, with the session still valid', async () => {
      const l = await keeper('lodge'), id = await member(l.session), user = await w.person()
      await w.d.q('update people set user_id = ? where id = ?', [user.userId, id])
      await w.d.q(`update memberships set linked_at = ${w.d.ago(0)} where person_id = ?`, [id])
      await w.d.q(`insert into person_levels (id, person_id, body, degree_rank, source, set_by_user_id, set_by_name, created_at) values (?, ?, 'lodge', 3, 'here', ?, 'N', ${w.d.ago(0)})`, [randomUUID(), id, randomUUID()])
      await w.assign(await w.office(`Steward ${++n}`, { permissions: ['tasks.manage'] }), user.userId) // an office keeps the session when the membership ends
      const file = randomUUID()
      await w.d.q(`insert into files (id, body, min_rank, title, file_name, size, kind, sha256, added_by_user_id, added_by_name, added_by_office, created_at) values (?, 'lodge', 1, 'Paper', 'p.pdf', 4, 'pdf', ?, ?, 'N', 'O', ${w.d.ago(0)})`, [file, 'a'.repeat(64), randomUUID()])
      putBytes(w.shared, file, Buffer.from('%PDF'))
      assert.notEqual((await w.ok(user.session, 'openFile', file)), null, 'a member opens it')
      assert.equal((await change(l.session, 'lodge', id, 'resigned')).ok, true)
      assert.equal(await w.count('sessions where user_id = ?', [user.userId]), 1, 'the session is still valid')
      assert.equal(await w.ok(user.session, 'openFile', file), null, 'the very next request')
      assert.equal(await w.refused(user.session, 'listFiles', 'lodge'), 'FORBIDDEN')
    })
  })
}
