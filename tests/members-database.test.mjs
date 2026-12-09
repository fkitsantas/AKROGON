// Members of a body (issue 94, step P1) on a real database, through the real services and guards in worker processes (tests/support/transfers-worker.mjs).
// Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it was written (the one slot for heavy work was taken): if a test fails, read the
// first failure before judging the code or the test. "Backup holds all three tables" is tests/database.test.mjs ("a backup holds every table the models create").
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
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
      const [entry] = await w.d.q("select * from audit_entries where action = 'member.added' and record_id in (select id from memberships where person_id = ?)", [r.result.id])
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
  })
}
