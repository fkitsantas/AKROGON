// Candidates (#144) on a real database, through the real services and guards in worker processes (tests/support/transfers-worker.mjs). Needs TEST_DATABASES (see tests/database.test.mjs).
// NOT YET RUN on any server when it was written (the one slot for heavy work was taken): if a test fails, read the first failure before judging the code or the test.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('candidates tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const REFUSED = ['FORBIDDEN', 'NOT_FOUND']

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`candidates on ${where}`, { concurrency: 1 }, () => {
    let w, lodge, chapter, plain, n = 0, a, b
    before(async () => {
      w = await world(server, { mail: false })
      await w.openBodies(1, 2)
      const officer = async (body, permissions) => w.holder(await w.office(`${body} Secretary ${++n}`, { body, permissions }))
      lodge = await officer('lodge', ['members.view', 'members.create', 'candidates.manage', 'levels.set'])
      chapter = await officer('chapter', ['members.view', 'members.create', 'candidates.manage'])
      plain = await officer('lodge', ['members.view', 'members.create']) // no candidates.manage
      a = (await w.ok(lodge.session, 'addMember', 'lodge', { firstName: 'Pro', lastName: `Poser${++n}` })).id
      b = (await w.ok(lodge.session, 'addMember', 'lodge', { firstName: 'Sec', lastName: `Onder${++n}` })).id
    })
    after(async () => { await w?.close() })
    const add = (s, extra = {}) => w.call(0, s, 'addCandidate', 'lodge', { firstName: 'Can', lastName: `Did${++n}`, email: `c${n}@example.org`, proposerId: a, seconderId: b, ...extra })
    const mk = async () => (await add(lodge.session)).result.id

    test('a candidate needs two different members of the body as proposer and seconder', async () => {
      assert.equal((await add(lodge.session, { seconderId: a })).error.code, 'BAD_INPUT')
      assert.equal((await add(lodge.session, { proposerId: randomUUID() })).error.code, 'BAD_INPUT')
      assert.equal((await add(lodge.session, { meetingId: randomUUID() })).error.code, 'BAD_INPUT')
      assert.ok((await add(lodge.session)).ok)
    })
    test('every function needs candidates.manage in the body; nothing is written for anyone else', async () => {
      const id = await mk(), before_ = await w.count('candidates')
      for (const [who, body] of [[plain, 'lodge'], [chapter, 'lodge'], [lodge, 'chapter'], [null, 'lodge']]) {
        for (const [name, ...args] of [['listCandidates', body], ['recordOutcome', body, id, 'elected'], ['initiate', body, id], ['removeCandidate', body, id]]) assert.ok(REFUSED.includes(await w.refused(who?.session ?? null, name, ...args)), `${name} ${body}`)
      }
      assert.equal((await add(plain.session)).error?.code ?? (await add(plain.session)).error?.message, 'FORBIDDEN')
      assert.equal(await w.count('candidates'), before_)
    })
    test('not elected and withdrawn: the name, address, proposer and seconder are deleted, the outcome and day stay, and the entry names nobody', async () => {
      for (const outcome of ['not_elected', 'withdrawn']) {
        const id = await mk()
        await w.ok(lodge.session, 'recordOutcome', 'lodge', id, outcome)
        const [row] = await w.d.q('select * from candidates where id = ?', [id])
        assert.deepEqual([row.first_name, row.last_name, row.email, row.proposer_id, row.seconder_id, row.outcome], [null, null, null, null, null, outcome])
        assert.ok(row.decided_on)
        const text = JSON.stringify(await w.d.q("select record_id, record_type, action, changes from audit_entries where record_id = ? and action = 'candidate.outcome'", [id])) // not the actor's own address
        assert.ok(!/Did\d|example\.org/.test(text))
        assert.equal(await w.refused(lodge.session, 'recordOutcome', 'lodge', id, 'elected'), 'BAD_STATE', 'the outcome is recorded once')
        assert.equal(await w.refused(lodge.session, 'initiate', 'lodge', id), 'BAD_STATE')
      }
    })
    test('initiate makes a member with an active status and the first degree in one go, once; the candidate row keeps no name', async () => {
      const id = await mk()
      assert.equal(await w.refused(lodge.session, 'initiate', 'lodge', id), 'BAD_STATE', 'not elected yet')
      await w.ok(lodge.session, 'recordOutcome', 'lodge', id, 'elected')
      const { id: person } = await w.ok(lodge.session, 'initiate', 'lodge', id)
      assert.equal(await w.count('person_levels where person_id = ? and degree_rank = 1 and body = ?', [person, 'lodge']), 1)
      assert.equal(await w.count("memberships where person_id = ? and body = 'lodge' and current_status = 'active'", [person]), 1)
      const [row] = await w.d.q('select * from candidates where id = ?', [id])
      assert.deepEqual([row.first_name, row.email, row.person_id], [null, null, person])
      assert.equal(await w.refused(lodge.session, 'initiate', 'lodge', id), 'BAD_STATE', 'only once')
      assert.equal(await w.refused(lodge.session, 'removeCandidate', 'lodge', id), 'BAD_STATE')
    })
    test('an address already on file refuses the initiation and nothing is made', async () => {
      const email = `dup${++n}@example.org`
      await w.ok(lodge.session, 'addMember', 'lodge', { firstName: 'X', lastName: `Y${n}` })
      await w.d.q(`update people set email = ? where last_name = ?`, [email, `Y${n}`])
      const id = (await add(lodge.session, { email })).result.id
      await w.ok(lodge.session, 'recordOutcome', 'lodge', id, 'elected')
      const people = await w.count('people')
      assert.equal(await w.refused(lodge.session, 'initiate', 'lodge', id), 'EMAIL_ON_FILE')
      assert.equal(await w.count('people'), people)
    })
    test('a removed candidate is gone with name and address; removal leaves an entry with no name', async () => {
      const id = await mk()
      await w.ok(lodge.session, 'removeCandidate', 'lodge', id)
      assert.equal(await w.count('candidates where id = ?', [id]), 0)
      assert.ok(!/Did\d|example\.org/.test(JSON.stringify(await w.d.q("select record_id, record_type, action, changes from audit_entries where record_id = ?", [id]))))
    })
  })
}
