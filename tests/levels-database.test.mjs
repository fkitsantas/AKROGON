// Degrees (levels) and titles of members (issue 120, step P4 of 94) on a real database, through the real services and guards in worker processes (tests/support/transfers-worker.mjs).
// Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it was written (the one slot for heavy work was taken): if a test fails, read the first
// failure before judging the code or the test. The cross-body refusal of every function is in tests/bodies-database.test.mjs.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { ADMIN_OFFICE, world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('levels tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const REFUSED = ['FORBIDDEN', 'NOT_FOUND']
const SET = ['members.view', 'members.create', 'levels.set']

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`levels on ${where}`, { concurrency: 1 }, () => {
    let w, n = 0
    before(async () => { w = await world(server, { mail: false }); await w.openBodies(1, 2) })
    after(async () => { await w?.close() })
    const keeper = async (body, permissions = SET, minutes = 1) => w.holder(await w.office(`${body} Secretary ${++n}`, { body, permissions }), { minutes })
    const member = async (s, body = 'lodge') => (await w.ok(s.session, 'addMember', body, { firstName: 'Ann', lastName: `Smith${++n}` })).id
    const link = async (id, userId) => { await w.d.q('update people set user_id = ? where id = ?', [userId, id]); await w.d.q(`update memberships set linked_at = ${w.d.ago(0)} where person_id = ?`, [id]) } // linked for every body the person is in
    const setLevel = (s, id, rank, input = {}, body = 'lodge') => w.call(0, s.session, 'setLevel', body, id, rank, input)
    const rankOf = async (id, body = 'lodge') => (await w.ok((await keeper(body, ['members.view'])).session, 'memberDegree', body, id)).rank
    const rows = (id) => w.d.q('select * from person_levels where person_id = ? order by created_at', [id])

    test('the tables exist with their checks: a rank is 1 to 4, a body and a source are from the list, a row is void with all three marks or with none', async () => {
      const id = randomUUID()
      const insert = (body, rank, source, voided) => w.d.q(`insert into person_levels (id, person_id, body, degree_rank, source, set_by_user_id, set_by_name, created_at, voided_at, voided_by_user_id, void_reason) values (?, ?, ?, ?, ?, ?, 'N', ${w.d.ago(0)}, ${voided ? w.d.ago(0) : 'null'}, null, null)`, [randomUUID(), id, body, rank, source, randomUUID()])
      await assert.rejects(insert('lodge', 0, 'here'), 'rank 0')
      await assert.rejects(insert('lodge', 5, 'here'), 'rank 5')
      await assert.rejects(insert('other', 1, 'here'), 'body')
      await assert.rejects(insert('lodge', 1, 'dream'), 'source')
      await assert.rejects(insert('lodge', 1, 'here', true), 'voided with no one who voided it and no reason')
      await insert('lodge', 1, 'here')
      const title = (override) => w.d.q(`insert into person_titles (id, person_id, body, override, set_by_user_id, set_at) values (?, ?, 'lodge', ?, ?, ${w.d.ago(0)})`, [randomUUID(), id, override, randomUUID()])
      await title('W.Bro.')
      await assert.rejects(title('V.W.Bro.'), 'one title for each person and body')
    })

    test('setLevel writes the row and a history entry that names fields and no value; the person then has that rank, and the page says it in words', async () => {
      const s = await keeper('lodge'), id = await member(s)
      const r = await setLevel(s, id, 3, { onDate: '2020-01-02' })
      assert.equal(r.ok, true, JSON.stringify(r))
      const [row] = await rows(id)
      assert.deepEqual([Number(row.degree_rank), row.body, row.source, row.on_date, row.set_by_user_id, row.voided_at], [3, 'lodge', 'here', '2020-01-02', s.userId, null])
      const page = await w.ok(s.session, 'memberDegree', 'lodge', id)
      assert.deepEqual([page.rank, page.degree, page.style, page.history.length], [3, 'Master Mason', 'Bro.', 1])
      const [entry] = await w.d.q("select * from audit_entries where action = 'member.level.set' and record_id = ?", [row.id])
      assert.equal(entry.body, 'lodge')
      const changes = JSON.stringify(entry.changes)
      assert.ok(!/Master Mason|3|2020/.test(changes), 'the history holds no degree and no date')
      assert.ok(changes.includes('degree'), 'it names the fields')
    })

    test('setLevel, voidLevel and setTitle need levels.set in that body: the Membership Officer without it, the Administrator office alone, the other body\'s Secretary and a stranger are refused, and nothing is written', async () => {
      const s = await keeper('lodge'), id = await member(s), lvl = (await w.ok(s.session, 'setLevel', 'lodge', id, 2)).id
      const viewer = await keeper('lodge', ['members.view', 'members.create']), admin = await w.administrator(), other = await keeper('chapter')
      const count = async () => [await w.count('person_levels'), await w.count('person_titles'), await w.count('audit_entries'), await w.count('person_levels where voided_at is not null')]
      const before_ = await count()
      for (const session of [viewer.session, admin.session, other.session, null]) {
        assert.ok(REFUSED.includes(await w.refused(session, 'setLevel', 'lodge', id, 3, {})))
        assert.ok(REFUSED.includes(await w.refused(session, 'voidLevel', 'lodge', lvl, 'mistake')))
        assert.ok(REFUSED.includes(await w.refused(session, 'setTitle', 'lodge', id, 'W.Bro.')))
      }
      assert.ok(REFUSED.includes(await w.refused(s.session, 'setLevel', 'chapter', id, 3, {})), 'the lodge\'s Secretary has nothing in the chapter')
      assert.ok(REFUSED.includes(await w.refused(other.session, 'voidLevel', 'chapter', lvl, 'mistake')), 'a row of the lodge is no row of the chapter')
      assert.deepEqual(await count(), before_)
    })

    test('the highest row that is not voided is the degree; voiding it lowers to the next; voiding a row twice changes nothing', async () => {
      const s = await keeper('lodge'), id = await member(s)
      assert.equal(await rankOf(id), 0, 'no degree opens nothing')
      await w.ok(s.session, 'setLevel', 'lodge', id, 1)
      const b = (await w.ok(s.session, 'setLevel', 'lodge', id, 3)).id
      assert.equal(await rankOf(id), 3)
      await w.ok(s.session, 'voidLevel', 'lodge', b, 'mistake')
      assert.equal(await rankOf(id), 1)
      assert.equal(await w.refused(s.session, 'voidLevel', 'lodge', b, 'other'), 'CHANGED')
      assert.equal(await w.count('person_levels where person_id = ? and voided_at is not null', [id]), 1)
      assert.equal(await w.count('person_levels where person_id = ?', [id]), 2, 'rows are never deleted')
      assert.equal(await w.refused(s.session, 'voidLevel', 'lodge', b, 'not a code'), 'BAD_INPUT')
    })

    test('the top degree needs a tick, a rank outside 1 to 4 and a bad date or source are refused, and a code from the last 15 minutes is needed', async () => {
      const s = await keeper('lodge'), id = await member(s)
      assert.equal(await w.refused(s.session, 'setLevel', 'lodge', id, 4, {}), 'CONFIRM')
      for (const rank of [0, 5, '3x', null, 2.5]) assert.equal(await w.refused(s.session, 'setLevel', 'lodge', id, rank, {}), 'BAD_INPUT')
      assert.equal(await w.refused(s.session, 'setLevel', 'lodge', id, 2, { onDate: '2999-01-01' }), 'BAD_INPUT')
      assert.equal(await w.refused(s.session, 'setLevel', 'lodge', id, 2, { source: 'dream' }), 'BAD_INPUT')
      assert.equal((await setLevel(s, id, 4, { confirm: 'yes' })).ok, true)
      const old = await keeper('lodge', SET, 60), id2 = await member(old)
      assert.equal(await w.refused(old.session, 'setLevel', 'lodge', id2, 2, {}), 'SIGN_IN_AGAIN')
      assert.equal(await w.count('person_levels where person_id = ?', [id2]), 0)
    })

    test('nobody sets, voids or retitles their own degree, through any office, even a holder of every permission, and may set one above their own', async () => {
      const s = await keeper('lodge', ['members.view', 'members.create', 'members.status', 'members.invite', 'levels.set', 'offices.manage', 'settings.edit'])
      const own = await member(s); await link(own, s.userId)
      const other = await member(s)
      assert.equal(await w.refused(s.session, 'setLevel', 'lodge', own, 1, {}), 'FORBIDDEN')
      assert.equal(await w.refused(s.session, 'setTitle', 'lodge', own, 'W.Bro.'), 'FORBIDDEN')
      assert.equal(await w.count('person_levels where person_id = ?', [own]), 0)
      assert.equal((await setLevel(s, other, 4, { confirm: 'yes' })).ok, true, 'a degree above the officer\'s own is allowed: the officer has none')
      const second = await keeper('lodge')
      const ownRow = (await w.ok(second.session, 'setLevel', 'lodge', own, 2)).id // another officer sets it
      assert.equal(await w.refused(s.session, 'voidLevel', 'lodge', ownRow, 'mistake'), 'FORBIDDEN')
      assert.equal(await w.count('person_levels where id = ? and voided_at is null', [ownRow]), 1)
    })

    test('the Administrator office alone cannot set a degree; an Administrator who is also the Secretary can, but not their own', async () => {
      const admin = await w.administrator()
      const id = await member(await keeper('lodge'))
      assert.ok(REFUSED.includes(await w.refused(admin.session, 'setLevel', 'lodge', id, 1, {})))
      const dual = await keeper('lodge'); await w.assign(ADMIN_OFFICE, dual.userId)
      const own = await member(dual); await link(own, dual.userId)
      assert.equal((await setLevel(dual, id, 2)).ok, true)
      assert.equal(await w.refused(dual.session, 'setLevel', 'lodge', own, 2, {}), 'FORBIDDEN')
    })

    test('memberAccess returns the rank on the very next request: set, lowered by a void, and 0 for a person who is no longer in good standing or has none', async () => {
      const s = await keeper('lodge'), id = await member(s)
      const user = await keeper('lodge', ['tasks.manage']); await link(id, user.userId)
      const access = async () => (await w.ok(user.session, 'requireMemberOf', 'lodge')).access
      assert.equal((await access()).rank, 0)
      const row = (await w.ok(s.session, 'setLevel', 'lodge', id, 3)).id
      assert.equal((await access()).rank, 3)
      await w.ok(s.session, 'voidLevel', 'lodge', row, 'mistake')
      assert.equal((await access()).rank, 0)
      await w.ok(s.session, 'setLevel', 'lodge', id, 2)
      await w.d.q("update memberships set current_status = 'resigned' where person_id = ?", [id])
      assert.equal(await w.refused(user.session, 'requireMemberOf', 'lodge'), 'FORBIDDEN', 'a resigned member has no access whatever the degree')
    })

    test('a degree is in one body only: a Craft degree gives nothing in the chapter, and the chapter\'s own ranks are separate', async () => {
      const l = await keeper('lodge'), c = await keeper('chapter'), id = await member(l)
      await w.ok(c.session, 'addMember', 'chapter', { personId: id })
      const user = await keeper('lodge', ['tasks.manage']); await link(id, user.userId)
      await w.ok(l.session, 'setLevel', 'lodge', id, 3)
      assert.equal(await rankOf(id, 'chapter'), 0)
      await w.ok(c.session, 'setLevel', 'chapter', id, 2)
      assert.equal(await rankOf(id, 'chapter'), 2)
      assert.equal(await rankOf(id, 'lodge'), 3)
      assert.equal((await w.ok(user.session, 'requireMemberOf', 'chapter')).access.rank, 2)
    })

    test('a degree set on an unlinked record by the user who later links to it counts for nothing, and neither does unlinking and linking again', async () => {
      const s = await keeper('lodge'), own = await member(s)
      await w.ok(s.session, 'setLevel', 'lodge', own, 3) // the record is not linked yet: the service cannot know it is the officer's own
      await link(own, s.userId)
      assert.equal((await w.ok(s.session, 'requireMemberOf', 'lodge')).access.rank, 0)
      await w.d.q('update people set user_id = null where id = ?', [own]); await link(own, s.userId)
      assert.equal((await w.ok(s.session, 'requireMemberOf', 'lodge')).access.rank, 0)
      const second = await keeper('lodge'); await w.ok(second.session, 'setLevel', 'lodge', own, 2)
      assert.equal((await w.ok(s.session, 'requireMemberOf', 'lodge')).access.rank, 2, 'what another officer sets counts')
    })

    test('two officers set a degree at once: both rows exist, the highest counts, no error', async () => {
      const a = await keeper('lodge'), b = await keeper('lodge'), id = await member(a)
      const answers = await Promise.all([w.call(0, a.session, 'setLevel', 'lodge', id, 1, {}), w.call(1, b.session, 'setLevel', 'lodge', id, 2, {})])
      assert.deepEqual(answers.map((x) => x.ok), [true, true], JSON.stringify(answers))
      assert.equal(await w.count('person_levels where person_id = ?', [id]), 2)
      assert.equal(await rankOf(id), 2)
    })

    test('the change and its audit entry are one transaction: a failure after the row is written leaves neither', async () => {
      const s = await keeper('lodge'), id = await member(s), row = (await w.ok(s.session, 'setLevel', 'lodge', id, 1)).id
      const before_ = [await w.count('person_levels'), await w.count('audit_entries'), await w.count('person_levels where voided_at is not null')]
      let remove = await w.inject({ table: 'audit_entries', event: 'insert', when: { action: 'member.level.set' }, action: 'fail' })
      try { assert.equal((await setLevel(s, id, 2)).ok, false) } finally { await remove() }
      remove = await w.inject({ table: 'audit_entries', event: 'insert', when: { action: 'member.level.voided' }, action: 'fail' })
      try { assert.equal((await w.call(0, s.session, 'voidLevel', 'lodge', row, 'mistake')).ok, false) } finally { await remove() }
      assert.deepEqual([await w.count('person_levels'), await w.count('audit_entries'), await w.count('person_levels where voided_at is not null')], before_)
    })

    test('a title is chosen from the list of its body, shown instead of the suggestion, cleared again, and never changes the degree; the history names no title', async () => {
      const s = await keeper('lodge'), id = await member(s)
      await w.ok(s.session, 'setLevel', 'lodge', id, 4, { confirm: 'yes' })
      const page = () => w.ok(s.session, 'memberDegree', 'lodge', id)
      assert.deepEqual([(await page()).style, (await page()).chosenStyle], ['W.Bro.', null], 'the Installed Master is W.Bro. by suggestion')
      assert.equal(await w.refused(s.session, 'setTitle', 'lodge', id, 'E.Comp.'), 'BAD_INPUT', 'a title of the other body')
      assert.equal(await w.refused(s.session, 'setTitle', 'lodge', id, 'Sir'), 'BAD_INPUT')
      await w.ok(s.session, 'setTitle', 'lodge', id, 'V.W.Bro.')
      await w.ok(s.session, 'setTitle', 'lodge', id, 'R.W.Bro.')
      const shown = await page()
      assert.deepEqual([shown.style, shown.chosenStyle, shown.rank], ['R.W.Bro.', 'R.W.Bro.', 4])
      assert.equal(await w.count('person_titles where person_id = ?', [id]), 1)
      assert.ok(!JSON.stringify(await w.d.q("select * from audit_entries where action = 'member.title.set'")).includes('W.Bro.'), 'the history names no title')
      await w.ok(s.session, 'setTitle', 'lodge', id, null)
      assert.deepEqual([(await page()).style, await w.count('person_titles where person_id = ?', [id])], ['W.Bro.', 0])
    })

    test('withdrawn rows are shown, struck through, only to those who may set degrees', async () => {
      const s = await keeper('lodge'), viewer = await keeper('lodge', ['members.view']), id = await member(s)
      const row = (await w.ok(s.session, 'setLevel', 'lodge', id, 2)).id
      await w.ok(s.session, 'voidLevel', 'lodge', row, 'mistake')
      assert.deepEqual((await w.ok(s.session, 'memberDegree', 'lodge', id)).history.map((h) => h.voided), [true])
      assert.deepEqual((await w.ok(viewer.session, 'memberDegree', 'lodge', id)).history, [])
      assert.ok(REFUSED.includes(await w.refused((await keeper('lodge', ['tasks.manage'])).session, 'memberDegree', 'lodge', id)))
    })

    test('an Installed Master linked to a sign-in has rank 4 at once', async () => {
      const s = await keeper('lodge'), id = await member(s)
      await w.ok(s.session, 'setLevel', 'lodge', id, 4, { confirm: 'yes' })
      const user = await keeper('lodge', ['tasks.manage']); await link(id, user.userId)
      assert.equal((await w.ok(user.session, 'requireMemberOf', 'lodge')).access.rank, 4)
    })
  })
}
