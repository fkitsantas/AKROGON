// Clearance requests (issue 155) on a real database: the real services and guards in worker processes (tests/support/transfers-worker.mjs). Needs TEST_DATABASES (see
// tests/database.test.mjs). NOT YET RUN on any server when it was written (the heavy slot was taken): if a test fails, read the first failure before judging the code or the test.
// The cross-body refusals of every function are in tests/bodies-database.test.mjs.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('clearance tests', { skip: 'TEST_DATABASES is not set' }, () => {})

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`clearance on ${where}`, { concurrency: 1 }, () => {
    let w, n = 0
    before(async () => { w = await world(server, { mail: false }); await w.openBodies(1, 2) })
    after(async () => { await w?.close() })

    // A signed-in person with an office of `body` holding `permissions`, and (when `status` is given) their own membership of the body.
    async function officer(body, permissions, status = null) {
      const s = await w.holder(await w.office(`Office ${++n}`, { permissions, body }))
      return status ? { ...s, ...(await member(body, status, s.userId)) } : s
    }
    // A member of `body` whose current status is `status` since 2020-01-01 (an earlier active row, if the status is not active), optionally with a sign-in.
    async function member(body, status = 'active', userId = null) {
      const personId = randomUUID(), membershipId = randomUUID(), last = `Smith${++n}`
      await w.d.q(`insert into people (id, first_name, last_name, user_id, created_at) values (?, 'Ann', ?, ?, ${w.d.ago(0)})`, [personId, last, userId])
      await w.d.q(`insert into memberships (id, person_id, body, membership_number, current_status, linked_at, created_at) values (?, ?, ?, ?, ?, ${w.d.ago(0)}, ${w.d.ago(0)})`, [membershipId, personId, body, String(n), status])
      const row = (st, from, to, marker) => w.d.q(`insert into membership_statuses (id, membership_id, status, starts_on, ends_on, active_marker, set_by_user_id, set_by_name, created_at) values (?, ?, ?, ?, ?, ?, ?, 'N', ${w.d.ago(0)})`, [randomUUID(), membershipId, st, from, to, marker, randomUUID()])
      if (status === 'active') await row('active', '2010-01-01', null, 1)
      else { await row('active', '2010-01-01', '2020-01-01', null); await row(status, '2020-01-01', null, 1) }
      return { personId, membershipId, last }
    }
    const clean = async () => { await w.d.q('delete from clearance_requests'); await w.d.q('delete from files') }
    const rows = (personId) => w.d.q('select * from clearance_requests where person_id = ? order by created_at', [personId])
    const entries = (id) => w.d.q('select action, body, changes from audit_entries where record_id = ? order by created_at', [id])
    const MANAGE = ['clearance.manage'], STATE = ['clearance.state']

    test('the Secretary opens a request for a member, with the audit entry in the same change, and the person has one open request at a time', async () => {
      await clean()
      const S = await officer('lodge', MANAGE), m = await member('lodge')
      const { id } = await w.ok(S.session, 'openRequest', 'lodge', m.personId, { channel: 'letter' })
      const [r] = await rows(m.personId)
      assert.deepEqual([r.id, r.body, r.status, Number(r.open_marker), r.channel], [id, 'lodge', 'open', 1, 'letter'])
      assert.deepEqual((await entries(id)).map((e) => [e.action, e.body]), [['clearance.opened', 'lodge']])
      assert.equal(await w.refused(S.session, 'openRequest', 'lodge', m.personId, { channel: 'email' }), 'EXISTS')
      const both = await Promise.all([0, 1].map(async (i) => w.call(i, (await officer('lodge', MANAGE)).session, 'openRequest', 'lodge', (await member('lodge')).personId, { channel: 'letter' })))
      assert.equal(both.filter((a) => a.ok).length, 2, 'two different members: both open')
      const same = (await member('lodge')).personId, T = await officer('lodge', MANAGE)
      const raced = await Promise.all([0, 1].map((i) => w.call(i, T.session, 'openRequest', 'lodge', same, { channel: 'letter' })))
      assert.deepEqual(raced.map((a) => (a.ok ? 'OK' : a.error.code)).sort(), ['EXISTS', 'OK'], 'two at once: one wins')
      assert.equal(await w.count('clearance_requests where person_id = ?', [same]), 1)
    })

    test('refused: no such member, a deceased member, a bad channel or day, a day in the future; nothing is written', async () => {
      await clean()
      const S = await officer('lodge', MANAGE), dead = await member('lodge', 'deceased'), chapterOnly = await member('chapter')
      assert.equal(await w.refused(S.session, 'openRequest', 'lodge', dead.personId, { channel: 'letter' }), 'DECEASED')
      assert.equal(await w.refused(S.session, 'openRequest', 'lodge', randomUUID(), { channel: 'letter' }), 'NOT_FOUND')
      assert.equal(await w.refused(S.session, 'openRequest', 'lodge', chapterOnly.personId, { channel: 'letter' }), 'NOT_FOUND', 'a member of the chapter only is nobody to the lodge')
      const live = await member('lodge')
      for (const input of [{}, { channel: 'phone' }, { channel: 'letter', requestedOn: '2999-01-01' }, { channel: 'letter', requestedOn: 'x' }]) assert.equal(await w.refused(S.session, 'openRequest', 'lodge', live.personId, input), 'BAD_INPUT')
      assert.equal(await w.refused(S.session, 'openRequest', 'lodge', 'nope', { channel: 'letter' }), 'NOT_FOUND')
      assert.equal(await w.count('clearance_requests'), 0)
    })

    test('the Treasurer states the standing; the Secretary cannot, the Treasurer cannot open; the statement may be made again while open, and the history holds no values', async () => {
      await clean()
      const S = await officer('lodge', MANAGE), T = await officer('lodge', STATE), m = await member('lodge')
      const { id } = await w.ok(S.session, 'openRequest', 'lodge', m.personId, { channel: 'in_person' })
      assert.equal(await w.refused(S.session, 'stateStanding', id, { indebted: false }), 'FORBIDDEN')
      assert.equal(await w.refused(T.session, 'openRequest', 'lodge', (await member('lodge')).personId, { channel: 'letter' }), 'FORBIDDEN')
      await w.ok(T.session, 'stateStanding', id, { indebted: true, clearTo: '2024-12-31', dischargedOn: '2025-02-01' })
      let [r] = await rows(m.personId)
      assert.deepEqual([r.indebted === true || Number(r.indebted) === 1, r.clear_to, r.discharged_on, r.stated_by_user_id], [true, '2024-12-31', '2025-02-01', T.userId])
      await w.ok(T.session, 'stateStanding', id, { indebted: 'no' });
      [r] = await rows(m.personId)
      assert.deepEqual([r.indebted === true || Number(r.indebted) === 1, r.clear_to, r.discharged_on], [false, null, null], 'stated again: the new statement replaces the old')
      const history = await entries(id)
      assert.deepEqual(history.map((e) => e.action), ['clearance.opened', 'clearance.stated', 'clearance.stated'])
      assert.ok(history.every((e) => !JSON.stringify(e.changes).includes('2024') && !JSON.stringify(e.changes).includes('true')), 'the statement is not in the history')
    })

    test('a statement is refused when it is not a yes or no, when a debt is discharged that there was not, for a day in the future, and for the officer\'s own record', async () => {
      await clean()
      const S = await officer('lodge', MANAGE), T = await officer('lodge', STATE, 'active')
      const { id } = await w.ok(S.session, 'openRequest', 'lodge', (await member('lodge')).personId, { channel: 'letter' })
      for (const input of [{}, { indebted: 'maybe' }, { indebted: false, dischargedOn: '2025-01-01' }, { indebted: true, clearTo: '2999-01-01' }, { indebted: true, dischargedOn: 'x' }]) assert.equal(await w.refused(T.session, 'stateStanding', id, input), 'BAD_INPUT')
      const own = await w.ok(S.session, 'openRequest', 'lodge', T.personId, { channel: 'letter' })
      assert.equal(await w.refused(T.session, 'stateStanding', own.id, { indebted: false }), 'FORBIDDEN', 'nobody states his own standing')
      assert.equal(await w.count('clearance_requests where indebted is not null'), 0)
    })

    test('withdrawing ends the request: it cannot be stated, another may be opened, and a withdrawn one cannot be withdrawn again', async () => {
      await clean()
      const S = await officer('lodge', MANAGE), T = await officer('lodge', STATE), m = await member('lodge')
      const { id } = await w.ok(S.session, 'openRequest', 'lodge', m.personId, { channel: 'email' })
      assert.equal(await w.refused(T.session, 'withdrawRequest', id), 'FORBIDDEN')
      await w.ok(S.session, 'withdrawRequest', id)
      assert.equal(await w.refused(S.session, 'withdrawRequest', id), 'NOT_OPEN')
      assert.equal(await w.refused(T.session, 'stateStanding', id, { indebted: false }), 'NOT_OPEN')
      const [r] = await rows(m.personId)
      assert.deepEqual([r.status, r.open_marker], ['withdrawn', null])
      assert.ok((await w.ok(S.session, 'openRequest', 'lodge', m.personId, { channel: 'email' })).id, 'a new one may be opened')
      assert.deepEqual((await entries(id)).map((e) => e.action), ['clearance.opened', 'clearance.withdrawn'])
    })

    test('either permission reads: the case, the history in words and the statement; neither is refused; a former member has the cause and the day; an erased member is a former member', async () => {
      await clean()
      const S = await officer('lodge', MANAGE), T = await officer('lodge', STATE), nobody = await officer('lodge', ['tasks.manage'])
      const m = await member('lodge', 'resigned'), erased = await member('lodge')
      const a = (await w.ok(S.session, 'openRequest', 'lodge', m.personId, { channel: 'letter' })).id
      const b = (await w.ok(S.session, 'openRequest', 'lodge', erased.personId, { channel: 'letter' })).id
      await w.ok(T.session, 'stateStanding', a, { indebted: true, clearTo: '2021-12-31' })
      for (const who of [S, T]) {
        const v = await w.ok(who.session, 'getRequest', a)
        assert.deepEqual([v.case.kind, v.case.cause, v.case.leftOn, v.statement.indebted, v.statement.clearTo, v.statement.statedBy === '' ? 'no name' : 'name'], ['former', 'resigned', '2020-01-01', true, '2021-12-31', 'name'])
        assert.equal(v.name, `Ann ${m.last}`)
      }
      assert.deepEqual([(await w.ok(S.session, 'getRequest', a)).canManage, (await w.ok(S.session, 'getRequest', a)).canState], [true, false])
      assert.deepEqual([(await w.ok(T.session, 'getRequest', a)).canManage, (await w.ok(T.session, 'getRequest', a)).canState], [false, true])
      assert.equal(await w.refused(nobody.session, 'getRequest', a), 'FORBIDDEN')
      assert.equal(await w.refused(nobody.session, 'listRequests', 'lodge'), 'FORBIDDEN')
      await w.d.q('update memberships set erased_at = ' + w.d.ago(0) + ' where id = ?', [erased.membershipId])
      const list = await w.ok(T.session, 'listRequests', 'lodge')
      assert.equal(list.length, 2)
      assert.equal(list.find((x) => x.id === b).name, 'Former member')
      assert.equal(await w.refused(S.session, 'getRequest', randomUUID()), 'NOT_FOUND')
      assert.equal(await w.refused(S.session, 'getRequest', 'nope'), 'NOT_FOUND')
    })

    test('the Treasurer is shown by name, never by address; the tables keep only ids; once erased the name is gone from the screen and was never in the tables', async () => {
      await clean()
      const S = await officer('lodge', MANAGE), T = await officer('lodge', STATE, 'active')
      const { id } = await w.ok(S.session, 'openRequest', 'lodge', (await member('lodge')).personId, { channel: 'letter' })
      await w.ok(T.session, 'stateStanding', id, { indebted: false })
      await w.d.q('update people set email = ? where id = ?', [T.email, T.personId])
      assert.equal((await w.ok(S.session, 'getRequest', id)).statement.statedBy, `Ann ${T.last}`)
      const dump = JSON.stringify(await w.d.q('select * from clearance_requests'))
      assert.ok(!dump.includes(T.email) && !dump.includes(T.last), 'no address or name in the table')
      assert.ok(!JSON.stringify(await entries(id)).includes(T.email), 'nor in the history')
      await w.d.q('update memberships set erased_at = ' + w.d.ago(0) + ' where id = ?', [T.membershipId])
      const shown = (await w.ok(S.session, 'getRequest', id)).statement.statedBy
      assert.equal(shown, `Former member #${T.personId.slice(0, 8)}`)
      assert.ok(!JSON.stringify(await w.ok(S.session, 'listRequests', 'lodge')).includes(T.email))
    })

    test('the Secretary makes the certificate once the Treasurer has stated: the request is issued with the case recorded, nothing is put in Files, and the history says so', async () => {
      await clean()
      const S = await officer('lodge', MANAGE), T = await officer('lodge', STATE), m = await member('lodge', 'resigned')
      const { id } = await w.ok(S.session, 'openRequest', 'lodge', m.personId, { channel: 'letter' })
      assert.equal(await w.refused(S.session, 'issueCertificate', id), 'NOT_STATED', 'never before the Treasurer has said')
      assert.equal(await w.refused(S.session, 'certificatePdf', id), 'NOT_OPEN', 'nothing to download before it is made')
      await w.ok(T.session, 'stateStanding', id, { indebted: true })
      assert.equal(await w.refused(T.session, 'issueCertificate', id), 'FORBIDDEN', 'the Treasurer does not make it')
      assert.equal((await w.ok(S.session, 'getRequest', id)).canIssue, true, 'arrears do not stop it')
      await w.ok(S.session, 'issueCertificate', id)
      const [r] = await rows(m.personId)
      assert.deepEqual([r.status, r.open_marker, Number(r.template_version), r.issued_by_user_id], ['issued', null, 1, S.userId])
      assert.deepEqual(JSON.parse(r.issued_case), { kind: 'former', cause: 'resigned', leftOn: '2020-01-01', suspensions: [] })
      assert.ok(!r.issued_case.includes(m.last), 'no name in the recorded case')
      assert.equal(await w.count('files'), 0, 'nothing is kept in Files')
      assert.deepEqual((await entries(id)).map((e) => e.action), ['clearance.opened', 'clearance.stated', 'clearance.issued'])
      assert.equal(await w.refused(S.session, 'issueCertificate', id), 'NOT_OPEN', 'only once')
      assert.equal(await w.refused(T.session, 'stateStanding', id, { indebted: false }), 'NOT_OPEN')
      assert.equal(await w.refused(S.session, 'withdrawRequest', id), 'NOT_OPEN')
      assert.ok((await w.ok(S.session, 'getRequest', id)).issued.at)
    })

    test('the certificate is made on demand for either right, as a PDF with the name read now; a person without the right, or of the other body, is told NOT_FOUND or FORBIDDEN and nothing is written', async () => {
      await clean()
      const S = await officer('lodge', MANAGE), T = await officer('lodge', STATE), nobody = await officer('lodge', ['tasks.manage']), C = await officer('chapter', [...MANAGE, ...STATE])
      const m = await member('lodge')
      const { id } = await w.ok(S.session, 'openRequest', 'lodge', m.personId, { channel: 'letter' })
      await w.ok(T.session, 'stateStanding', id, { indebted: false })
      await w.ok(S.session, 'issueCertificate', id)
      for (const who of [S, T]) {
        const pdf = await w.ok(who.session, 'certificatePdf', id)
        assert.ok(pdf.fileName.startsWith('clearance-certificate-') && !pdf.fileName.includes(m.last), 'no name in the file name')
        assert.ok(pdf.bytes, 'the bytes come back')
      }
      assert.equal(await w.refused(nobody.session, 'certificatePdf', id), 'FORBIDDEN')
      assert.equal(await w.refused(null, 'certificatePdf', id), 'FORBIDDEN')
      assert.equal(await w.refused(C.session, 'certificatePdf', id), 'NOT_FOUND', 'another body\'s officer: as for a request that does not exist')
      assert.equal(await w.refused(S.session, 'certificatePdf', randomUUID()), 'NOT_FOUND')
      assert.equal(await w.count('files'), 0)
    })

    test('the Secretary records how the certificate was given: only once it is made, only handed or posted, a reference only for posting, a day not in the future or before it was made; correcting it is audited without values', async () => {
      await clean()
      const S = await officer('lodge', MANAGE), T = await officer('lodge', STATE), m = await member('lodge')
      const { id } = await w.ok(S.session, 'openRequest', 'lodge', m.personId, { channel: 'letter' })
      assert.equal(await w.refused(S.session, 'recordDelivery', id, { how: 'handed' }), 'NOT_ISSUED', 'nothing to deliver before it is made')
      await w.ok(T.session, 'stateStanding', id, { indebted: false })
      await w.ok(S.session, 'issueCertificate', id)
      assert.equal(await w.refused(T.session, 'recordDelivery', id, { how: 'handed' }), 'FORBIDDEN', 'the Treasurer does not record it')
      for (const input of [{}, { how: 'courier' }, { how: 'handed', reference: 'RM123' }, { how: 'posted', reference: 'x'.repeat(61) }, { how: 'posted', on: '2999-01-01' }, { how: 'posted', on: '2000-01-01' }, { how: 'posted', on: 'x' }]) assert.equal(await w.refused(S.session, 'recordDelivery', id, input), 'BAD_INPUT')
      assert.equal(await w.count('clearance_requests where delivered_how is not null'), 0, 'nothing written by a refusal')
      await w.ok(S.session, 'recordDelivery', id, { how: 'posted', reference: ' RM123456789GB ' })
      let [r] = await rows(m.personId)
      assert.deepEqual([r.delivered_how, r.post_reference, r.delivered_by_user_id, r.status], ['posted', 'RM123456789GB', S.userId, 'issued'])
      assert.ok(r.delivered_on && r.delivered_at)
      await w.ok(S.session, 'recordDelivery', id, { how: 'handed' });
      [r] = await rows(m.personId)
      assert.deepEqual([r.delivered_how, r.post_reference], ['handed', null], 'corrected: the new record replaces the old')
      const v = await w.ok(T.session, 'getRequest', id)
      assert.deepEqual([v.delivery.how, v.canDeliver, (await w.ok(S.session, 'getRequest', id)).canDeliver], ['handed', false, true])
      const history = await entries(id)
      assert.deepEqual(history.map((e) => e.action), ['clearance.opened', 'clearance.stated', 'clearance.issued', 'clearance.delivered', 'clearance.delivered'])
      assert.ok(history.every((e) => !JSON.stringify(e.changes).includes('RM1234') && !JSON.stringify(e.changes).includes('posted')), 'no value in the history')
      assert.equal(await w.count('files'), 0, 'nothing kept')
    })

    test('delivery is not recorded for the officer\'s own record, for a withdrawn request or for another body\'s', async () => {
      await clean()
      const S = await officer('lodge', MANAGE, 'active'), T = await officer('lodge', STATE), Other = await officer('lodge', MANAGE), C = await officer('chapter', [...MANAGE, ...STATE])
      const mine = (await w.ok(S.session, 'openRequest', 'lodge', S.personId, { channel: 'letter' })).id
      await w.ok(T.session, 'stateStanding', mine, { indebted: false })
      await w.ok(Other.session, 'issueCertificate', mine)
      assert.equal(await w.refused(S.session, 'recordDelivery', mine, { how: 'handed' }), 'FORBIDDEN', 'his own record: another officer records it')
      assert.equal(await w.refused(C.session, 'recordDelivery', mine, { how: 'handed' }), 'NOT_FOUND')
      await w.ok(Other.session, 'recordDelivery', mine, { how: 'handed' })
      const gone = (await w.ok(S.session, 'openRequest', 'lodge', (await member('lodge')).personId, { channel: 'letter' })).id
      await w.ok(S.session, 'withdrawRequest', gone)
      assert.equal(await w.refused(S.session, 'recordDelivery', gone, { how: 'handed' }), 'NOT_ISSUED')
    })

    test('the cover sheet is made on demand for either right and only once the certificate is made; no name in the file name; the other body and a person without the right are refused; nothing is written', async () => {
      await clean()
      const S = await officer('lodge', MANAGE), T = await officer('lodge', STATE), nobody = await officer('lodge', ['tasks.manage']), C = await officer('chapter', [...MANAGE, ...STATE])
      const m = await member('lodge')
      const { id } = await w.ok(S.session, 'openRequest', 'lodge', m.personId, { channel: 'letter' })
      assert.equal(await w.refused(S.session, 'envelopePdf', id), 'NOT_OPEN')
      await w.ok(T.session, 'stateStanding', id, { indebted: true })
      await w.ok(S.session, 'issueCertificate', id)
      for (const who of [S, T]) {
        const pdf = await w.ok(who.session, 'envelopePdf', id)
        assert.ok(pdf.fileName.startsWith('clearance-envelope-') && !pdf.fileName.includes(m.last), 'no name in the file name')
        assert.ok(pdf.bytes)
      }
      assert.equal(await w.refused(nobody.session, 'envelopePdf', id), 'FORBIDDEN')
      assert.equal(await w.refused(null, 'envelopePdf', id), 'FORBIDDEN')
      assert.equal(await w.refused(C.session, 'envelopePdf', id), 'NOT_FOUND')
      assert.equal(await w.refused(S.session, 'envelopePdf', randomUUID()), 'NOT_FOUND')
      assert.equal(await w.count('files'), 0)
    })

    test('the certificate is refused for the officer\'s own record, and an officer needs no degree of his own to make one', async () => {
      await clean()
      const S = await officer('lodge', MANAGE, 'active'), T = await officer('lodge', STATE), Other = await officer('lodge', MANAGE)
      const mine = (await w.ok(S.session, 'openRequest', 'lodge', S.personId, { channel: 'letter' })).id
      await w.ok(T.session, 'stateStanding', mine, { indebted: false })
      assert.equal((await w.ok(S.session, 'getRequest', mine)).canIssue, false)
      assert.equal(await w.refused(S.session, 'issueCertificate', mine), 'FORBIDDEN', 'his own record: another officer makes it')
      await w.ok(Other.session, 'issueCertificate', mine)
      assert.equal((await rows(S.personId))[0].status, 'issued')
    })

    test('the lodge\'s officers see and change nothing of the chapter\'s requests, and the reverse, in the words of a request that does not exist', async () => {
      await clean()
      const L = await officer('lodge', [...MANAGE, ...STATE]), C = await officer('chapter', [...MANAGE, ...STATE])
      const lm = await member('lodge'), cm = await member('chapter')
      const a = (await w.ok(L.session, 'openRequest', 'lodge', lm.personId, { channel: 'letter' })).id, b = (await w.ok(C.session, 'openRequest', 'chapter', cm.personId, { channel: 'letter' })).id
      assert.equal(await w.refused(C.session, 'openRequest', 'lodge', (await member('lodge')).personId, { channel: 'letter' }), 'FORBIDDEN')
      for (const [s, id] of [[L.session, b], [C.session, a]]) {
        for (const call of ['getRequest', 'withdrawRequest']) assert.equal(await w.refused(s, call, id), 'NOT_FOUND', call)
        assert.equal(await w.refused(s, 'stateStanding', id, { indebted: false }), 'NOT_FOUND')
      }
      assert.deepEqual((await w.ok(L.session, 'listRequests', 'lodge')).map((x) => x.id), [a])
      assert.equal(await w.refused(L.session, 'listRequests', 'chapter'), 'FORBIDDEN')
      // One person who is the lodge's Secretary and the chapter's Treasurer acts in each body by what that body gives, and reads in both.
      const both = await w.holder(await w.office(`Lodge Secretary ${++n}`, { permissions: MANAGE, body: 'lodge' })), chapterSeat = await w.office(`Chapter Treasurer ${++n}`, { permissions: STATE, body: 'chapter' })
      await w.assign(chapterSeat, both.userId)
      assert.equal((await w.ok(both.session, 'getRequest', b)).id, b, 'reads the chapter\'s request by the chapter\'s right')
      assert.equal(await w.refused(both.session, 'withdrawRequest', b), 'NOT_FOUND', 'but cannot withdraw it: the right to manage is the lodge\'s, so the chapter\'s record is not found for it, as in every record service')
      assert.equal(await w.refused(both.session, 'stateStanding', a, { indebted: false }), 'NOT_FOUND', 'and cannot state for the lodge')
      assert.equal(await w.count("clearance_requests where status = 'open'"), 2)
    })
  })
}
