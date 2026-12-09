// Setting the Master Elect and the Principals Elect (issue 90, step B3; see the issue opened for it) on a real database, with the real guards and real sessions in worker
// processes (tests/support/transfers-worker.mjs). Needs TEST_DATABASES (see tests/database.test.mjs). Belongs in the CI job that gives each server a runner of its own.
// NOT YET RUN on any server when it was written (the one slot for heavy work was taken): if a test fails, read the first failure (it carries the answer of the service and
// the worker's log) before judging the code or the test.
// What it holds to: the head of the body or the Secretary (any holder of installation.elect), either, sets the elect; the Administrator office alone may only while both seats are empty and with a reason; the acting
// Senior Warden is a suggestion whose address comes from the office; anyone may be chosen, the present holder may continue, nobody chooses themself; a confirmed plan
// whose chair changes goes back to a draft; the Elect is welcomed by one email and nothing else is emailed; no one-transfer function touches a handover of the elect route.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { ADMIN_OFFICE, world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('elect setting tests', { skip: 'TEST_DATABASES is not set' }, () => {})

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`setting the Master Elect on ${where}`, { concurrency: 1 }, () => {
    let w, A, n = 0
    before(async () => {
      w = await world(server, { mail: false })
      await w.openBodies(1, 2)
      A = await w.administrator()
    })
    after(async () => { await w?.close() })

    const json = (v) => (typeof v === 'string' ? JSON.parse(v) : v)
    // A fresh body: what the tests before left is put away (offices archived, the open plan cancelled), then the offices of the head and the next two, each held.
    const scene = async (body = 'lodge', { permissions = ['installation.elect'], masterSeat = true, secretary = false } = {}) => {
      await w.d.q(`update offices set archived_at = ${w.d.ago(0)}, head_marker = null where body = ? and id <> ?`, [body, ADMIN_OFFICE])
      await w.d.q("update installation_plans set state = 'cancelled', open_marker = null where body = ? and open_marker = 1", [body])
      const roles = body === 'lodge' ? ['master', 'senior-warden', 'immediate-past-master'] : ['first-principal', 'second-principal', 'third-principal']
      const s = { body, roles }
      s.head = await w.office(`${body} Head ${++n}`, { body, role: roles[0], permissions })
      s.second = await w.office(`${body} Second ${n}`, { body, role: roles[1] })
      s.third = await w.office(`${body} Third ${n}`, { body, role: roles[2] })
      if (secretary) { s.sec = await w.office(`${body} Secretary ${n}`, { body, role: body === 'lodge' ? 'secretary' : 'scribe-e', permissions: ['installation.elect'] }); s.C = await w.holder(s.sec) }
      if (masterSeat) s.H = await w.holder(s.head)
      s.S = await w.holder(s.second)
      s.T = await w.holder(s.third)
      return s
    }
    const set = (session, s, office, input) => w.ok(session, 'setElect', s.body, office, input)
    const refused = (session, s, office, input) => w.refused(session, 'setElect', s.body, office, input)
    const chair = async (plan, office) => (await w.d.q('select * from installation_chairs where plan_id = ? and office_id = ?', [plan, office]))[0]
    const item = async (plan, office) => (await w.d.q('select * from installation_items where plan_id = ? and office_id = ?', [plan, office]))[0]
    const welcomes = () => w.count("jobs where kind = 'notice.email'")
    const BALLOT = { how: 'ballot' }

    test('only a holder of installation.elect in that body can set: the Senior Warden, the person chosen and a stranger are refused, and nothing is written', async () => {
      const s = await scene()
      const before_ = [await w.count('installation_plans'), await w.count('installation_chairs'), await w.count('installation_items'), await w.count('audit_entries')]
      for (const session of [s.S.session, s.T.session, (await w.person()).session, null]) assert.equal(await refused(session, s, s.head, { choice: 'other', email: w.email(), ...BALLOT }), 'FORBIDDEN')
      assert.deepEqual([await w.count('installation_plans'), await w.count('installation_chairs'), await w.count('installation_items'), await w.count('audit_entries')], before_)
    })

    test('the Senior Warden is a suggestion: another person and the present Master can be chosen, and a vacant Senior Warden suggests nobody but an address can still be typed', async () => {
      const s = await scene()
      const view = await w.ok(s.H.session, 'electView', 'lodge')
      assert.deepEqual([view.chairs[0].suggestion, view.chairs[0].holder, view.plan], [s.S.email, s.H.email, null])
      const other = w.email('other')
      const r = await set(s.H.session, s, s.head, { choice: 'other', email: other, ...BALLOT })
      assert.equal((await chair(r.planId, s.head)).elect_email, other)
      await set(s.H.session, s, s.head, { choice: 'suggested', ...BALLOT })
      assert.equal((await chair(r.planId, s.head)).elect_email, s.S.email)
      await w.d.q('update office_assignments set active_marker = null, ended_at = ' + w.d.ago(0) + ' where id = ?', [s.S.assignment])
      assert.equal(await refused(s.H.session, s, s.head, { choice: 'suggested', ...BALLOT }), 'NO_SUGGESTION')
      assert.equal((await set(s.H.session, s, s.head, { choice: 'other', email: other, how: 'sole_nominee' })).planId, r.planId)
      assert.equal((await chair(r.planId, s.head)).elected_how, 'sole_nominee')
    })

    test('the suggested address is taken from the office: an address in the form is ignored', async () => {
      const s = await scene()
      const r = await set(s.H.session, s, s.head, { choice: 'suggested', email: w.email('forged'), ...BALLOT })
      assert.equal((await chair(r.planId, s.head)).elect_email, s.S.email)
      assert.equal((await chair(r.planId, s.head)).elect_user_id, s.S.userId)
    })

    test('a person unknown before gets an account with no seat and no permission; a known person keeps their user', async () => {
      const s = await scene()
      const email = w.email('new')
      assert.equal(await w.count('users where email = ?', [email]), 0)
      await set(s.H.session, s, s.head, { choice: 'other', email, ...BALLOT })
      assert.equal(await w.count('users where email = ?', [email]), 1)
      assert.equal(await w.count('office_assignments where user_id = (select id from users where email = ?)', [email]), 0)
      const known = await w.person()
      const r = await set(s.H.session, s, s.head, { choice: 'other', email: known.email.toUpperCase(), ...BALLOT })
      assert.equal((await chair(r.planId, s.head)).elect_user_id, known.userId)
    })

    test('the Master may be chosen again; the same address typed as another person is the same thing; no handover is made for the Master or the Immediate Past Master', async () => {
      const s = await scene()
      const r = await set(s.H.session, s, s.head, { choice: 'continues' })
      assert.deepEqual([(await chair(r.planId, s.head)).choice, (await chair(r.planId, s.head)).elect_user_id], ['continues', s.H.userId])
      assert.equal((await item(r.planId, s.head)).outcome, 'kept')
      assert.equal(await item(r.planId, s.third), undefined, 'the Immediate Past Master does not change by itself')
      const again = await set(s.H.session, s, s.head, { choice: 'other', email: s.H.email, ...BALLOT })
      assert.equal(again.planId, r.planId)
      assert.equal((await chair(r.planId, s.head)).choice, 'continues')
      assert.equal(await w.count('office_transfers where office_id in (?, ?)', [s.head, s.third]), 0)
    })

    test('a Master who is replaced: the Elect takes the chair in the list and the present Master takes the Immediate Past Master; continuing afterwards takes the second away again', async () => {
      const s = await scene()
      const email = w.email('elect')
      const r = await set(s.H.session, s, s.head, { choice: 'other', email, ...BALLOT })
      const [c, i] = [await item(r.planId, s.head), await item(r.planId, s.third)]
      assert.deepEqual([c.outcome, c.email, i.outcome, i.email], ['person', email, 'person', s.H.email])
      const next = w.email('elect2')
      await set(s.H.session, s, s.head, { choice: 'other', email: next, ...BALLOT })
      assert.deepEqual([(await item(r.planId, s.head)).email, (await item(r.planId, s.head)).revision], [next, 1], 'a new address is a new revision')
      await set(s.H.session, s, s.head, { choice: 'continues' })
      assert.equal(await item(r.planId, s.third), undefined)
      assert.deepEqual([(await item(r.planId, s.head)).outcome, (await item(r.planId, s.head)).email], ['kept', null])
    })

    test('the Administrator can set only while the Master\'s seat is empty, only with a reason, and both are in the history; while the Master holds it the answer is HEAD_HOLDS', async () => {
      const s = await scene()
      const email = w.email('elect')
      assert.equal(await refused(A.session, s, s.head, { choice: 'other', email, ...BALLOT, reason: 'The Master is unwell' }), 'HEAD_HOLDS')
      await w.d.q('update office_assignments set active_marker = null, ended_at = ' + w.d.ago(0) + ' where id = ?', [s.H.assignment])
      assert.equal(await refused(A.session, s, s.head, { choice: 'other', email, ...BALLOT }), 'BAD_INPUT', 'no reason')
      assert.equal(await refused(A.session, s, s.head, { choice: 'continues', reason: 'He has died' }), 'NO_HOLDER', 'nobody holds the chair to continue')
      assert.equal(await refused(A.session, s, s.head, { choice: 'other', email: A.email, ...BALLOT, reason: 'He has died' }), 'SELF', 'nobody chooses themself')
      const r = await set(A.session, s, s.head, { choice: 'other', email, ...BALLOT, reason: 'The Master has died' })
      assert.equal((await w.d.q('select reason from installation_plans where id = ?', [r.planId]))[0].reason, 'The Master has died')
      const [entry] = await w.d.q("select changes, actor_name from audit_entries where action = 'installation.elect.set' and record_id = ?", [r.planId])
      assert.equal(json(entry.changes).reason.to, 'The Master has died')
      assert.equal(entry.actor_name, A.email)
      assert.equal((await item(r.planId, s.third)).outcome, null, 'with no Master to take it, the Immediate Past Master\'s seat is left to the arrangers')
    })

    test('the Secretary sets the Master Elect as freely as the Master, with no reason; nobody chooses themself, and the Administrator is refused while the Secretary or the Master holds the seat', async () => {
      const s = await scene('lodge', { secretary: true })
      const email = w.email('chosen')
      assert.equal(await refused(s.C.session, s, s.head, { choice: 'other', email: s.C.email, ...BALLOT }), 'SELF', 'the Secretary does not make himself the Master Elect')
      const r = await set(s.C.session, s, s.head, { choice: 'other', email, ...BALLOT })
      assert.equal((await w.d.q('select reason from installation_plans where id = ?', [r.planId]))[0].reason, null, 'no reason is asked of an officer')
      assert.equal((await chair(r.planId, s.head)).elect_email, email)
      assert.equal(await refused(s.H.session, s, s.head, { choice: 'other', email: s.H.email, ...BALLOT }), 'SELF', 'nor does the Master, unless he continues')
      await w.d.q('update office_assignments set active_marker = null, ended_at = ' + w.d.ago(0) + ' where id = ?', [s.H.assignment])
      assert.equal(await refused(A.session, s, s.head, { choice: 'other', email: w.email(), ...BALLOT, reason: 'The Master has died' }), 'HEAD_HOLDS', 'the Secretary still holds his seat')
      await w.d.q('update office_assignments set active_marker = null, ended_at = ' + w.d.ago(0) + ' where id = ?', [s.C.assignment])
      assert.ok((await set(A.session, s, s.head, { choice: 'other', email: w.email(), ...BALLOT, reason: 'Both have died' })).planId, 'both seats empty: the Administrator may, with a reason')
    })

    test('a Secretary with no right, and a holder of another office with no right, are refused', async () => {
      const s = await scene('lodge', { secretary: true })
      await w.d.q("delete from office_permissions where office_id = ? and permission = 'installation.elect'", [s.sec])
      assert.equal(await refused(s.C.session, s, s.head, { choice: 'other', email: w.email(), ...BALLOT }), 'FORBIDDEN')
      assert.equal(await w.count('installation_plans where open_marker = 1'), 0)
    })

    test('a body whose head has no role says so and does nothing', async () => {
      const s = await scene()
      await w.d.q('update offices set role = null, head_marker = null where id = ?', [s.head])
      assert.equal(await refused(A.session, s, s.head, { choice: 'other', email: w.email(), ...BALLOT, reason: 'x' }), 'NOT_FOUND')
    })

    test('the Elect is welcomed by one email, the one replaced is told in the app only, and a Master who continues tells nobody', async () => {
      const s = await scene()
      const [a, b] = [await w.person(), await w.person()]
      const mails = await welcomes()
      await set(s.H.session, s, s.head, { choice: 'continues' })
      assert.equal(await w.count("notices where kind like 'installation.%'"), 0)
      const r = await set(s.H.session, s, s.head, { choice: 'other', email: a.email, ...BALLOT })
      assert.equal(await w.count("notices where kind = 'installation.elect.set' and user_id = ? and record_id = ?", [a.userId, r.planId]), 1)
      assert.equal(await welcomes(), mails + 1)
      await set(s.H.session, s, s.head, { choice: 'other', email: a.email, how: 'sole_nominee' })
      assert.equal(await welcomes(), mails + 1, 'the same person again is not welcomed again')
      await set(s.H.session, s, s.head, { choice: 'other', email: b.email, ...BALLOT })
      assert.equal(await w.count("notices where kind = 'installation.elect.removed' and user_id = ?", [a.userId]), 1)
      assert.equal(await welcomes(), mails + 2, 'one welcome for the new Elect, none for the one removed')
    })

    // A confirmed plan, as the arranging step will leave it: a group and an arranged handover of the Master's seat, the list pointing at it.
    const confirmed = async (s, email) => {
      const r = await set(s.H.session, s, s.head, { choice: 'other', email, ...BALLOT })
      const group = await w.group('Installation', A.userId)
      const transfer = randomUUID()
      await w.d.q(
        `insert into office_transfers (id, office_id, group_id, outgoing_assignment_id, incoming_email, capacity, seat, status, open_marker, route, policy, invitation_seq, created_by, created_at, updated_at)
         values (?, ?, ?, ?, ?, 'holder', 1, 'arranged', 1, 'installation', ?, 0, ?, ${w.d.ago(120)}, ${w.d.ago(120)})`,
        [transfer, s.head, group, s.H.assignment, email, JSON.stringify({ timing: 'before_completion', approvals: [], inviteDays: 14 }), A.userId],
      )
      await w.d.q("update installation_plans set state = 'confirmed', group_id = ?, confirmed_by = ? where id = ?", [group, A.userId, r.planId])
      await w.d.q('update installation_items set transfer_id = ? where plan_id = ? and office_id = ?', [transfer, r.planId, s.head])
      return { ...r, group, transfer }
    }

    test('changing the Elect after confirmation cancels the group and its handovers, keeps the list as a draft and tells both Elects', async () => {
      const s = await scene()
      const [a, b] = [await w.person(), await w.person()]
      const c = await confirmed(s, a.email)
      await set(s.H.session, s, s.head, { choice: 'other', email: b.email, ...BALLOT })
      assert.equal(await w.status(c.transfer), 'cancelled')
      assert.equal((await w.d.q('select status from transfer_groups where id = ?', [c.group]))[0].status, 'cancelled')
      const plan = (await w.d.q('select state, open_marker, group_id, confirmed_by from installation_plans where id = ?', [c.planId]))[0]
      assert.deepEqual([plan.state, plan.open_marker, plan.group_id, plan.confirmed_by], ['elect', 1, null, null])
      const i = await item(c.planId, s.head)
      assert.deepEqual([i.email, i.transfer_id], [b.email, null], 'the list keeps its people, its link to a handover is gone')
      assert.equal(await w.count("notices where kind = 'installation.elect.removed' and user_id = ?", [a.userId]), 1)
      assert.equal(await w.count("notices where kind = 'installation.elect.set' and user_id = ?", [b.userId]), 1)
      assert.equal(await w.count("audit_entries where action = 'transfer.group.cancelled' and record_id = ?", [c.group]), 1)
    })

    test('setting the same person again, with only a new note, leaves a confirmed Installation as it is', async () => {
      const s = await scene()
      const a = await w.person()
      const c = await confirmed(s, a.email)
      await set(s.H.session, s, s.head, { choice: 'other', email: a.email, how: 'sole_nominee', dispensationNote: 'Dispensation of the Provincial Grand Master' })
      assert.equal(await w.status(c.transfer), 'arranged')
      assert.equal((await w.d.q('select state from installation_plans where id = ?', [c.planId]))[0].state, 'confirmed')
      assert.equal((await item(c.planId, s.head)).transfer_id, c.transfer)
    })

    test('a failure after the change leaves nothing: no plan, no chair, no account, no notice and no entry', async () => {
      const s = await scene()
      const email = w.email('failing')
      const remove = await w.inject({ table: 'audit_entries', event: 'insert' })
      try { assert.notEqual(await refused(s.H.session, s, s.head, { choice: 'other', email, ...BALLOT }), 'OK') } finally { await remove() }
      assert.deepEqual([await w.count('installation_plans where body = ?', ['lodge']), await w.count('users where email = ?', [email]), await w.count('installation_chairs'), await w.count("notices where kind like 'installation.%'")], [0, 0, 0, 0])
    })

    test('two settings at once: one plan, and the last word is one of the two, whole', async () => {
      const s = await scene()
      const [a, b] = [w.email('a'), w.email('b')]
      const answers = await Promise.all([w.call(0, s.H.session, 'setElect', 'lodge', s.head, { choice: 'other', email: a, ...BALLOT }), w.call(1, s.H.session, 'setElect', 'lodge', s.head, { choice: 'other', email: b, ...BALLOT })])
      assert.ok(answers.some((x) => x.ok), JSON.stringify(answers))
      assert.equal(await w.count('installation_plans where body = ? and open_marker = 1', ['lodge']), 1)
      const row = await w.d.q('select c.elect_email, i.email from installation_chairs c join installation_items i on i.plan_id = c.plan_id and i.office_id = c.office_id')
      assert.equal(row.length, 1); assert.equal(row[0].elect_email, row[0].email, 'the chair and the list agree')
    })

    test('a chapter: the First Principal sets each of the three Principals Elect, the Senior Warden of the lodge is nobody here, and the suggestions are Second for First and Third for Second', async () => {
      const s = await scene('chapter')
      const view = await w.ok(s.H.session, 'electView', 'chapter')
      assert.deepEqual(view.chairs.map((c) => [c.role, c.suggestion]), [['first-principal', s.S.email], ['second-principal', s.T.email], ['third-principal', null]])
      const y = w.email('y')
      const r = await set(s.H.session, s, s.head, { choice: 'suggested', ...BALLOT })
      await set(s.H.session, s, s.second, { choice: 'suggested', ...BALLOT })
      await set(s.H.session, s, s.third, { choice: 'other', email: y, how: 'sole_nominee' })
      assert.equal(await refused(s.H.session, s, s.third, { choice: 'suggested', ...BALLOT }), 'NO_SUGGESTION', 'the Third Principal has no one to follow from')
      assert.deepEqual((await w.d.q('select office_id, elect_email from installation_chairs where plan_id = ? order by elect_email', [r.planId])).length, 3)
      assert.equal((await chair(r.planId, s.second)).elect_email, s.T.email)
      assert.equal(await w.count('installation_items where plan_id = ?', [r.planId]), 3, 'the outgoing First Principal gets no office and no item')
    })

    test('cross-body: a lodge Master cannot set a chapter plan or read it, and a chapter\'s First Principal cannot set the lodge\'s', async () => {
      const l = await scene('lodge'), c = await scene('chapter')
      for (const [mine, theirs] of [[l, c], [c, l]]) {
        assert.equal(await w.refused(mine.H.session, 'setElect', theirs.body, theirs.head, { choice: 'continues' }), 'FORBIDDEN')
        assert.equal(await w.refused(mine.H.session, 'electView', theirs.body), 'FORBIDDEN')
        assert.equal(await w.refused(mine.H.session, 'setElect', mine.body, theirs.head, { choice: 'continues' }), 'NOT_FOUND', 'an office of the other body is no chair of this one')
      }
      assert.equal(await w.count('installation_plans where open_marker = 1'), 0)
    })

    test('the Administrator of a chapter whose First Principal has gone can set, and the lodge\'s Master cannot be set by the Administrator while he holds the seat', async () => {
      const l = await scene('lodge'), c = await scene('chapter', { masterSeat: false })
      assert.equal(await w.refused(A.session, 'setElect', 'lodge', l.head, { choice: 'other', email: w.email(), ...BALLOT, reason: 'x' }), 'HEAD_HOLDS')
      assert.ok((await w.ok(A.session, 'setElect', 'chapter', c.head, { choice: 'other', email: w.email(), ...BALLOT, reason: 'The First Principal has died' })).planId)
    })

    test('warnings: no year as Master or Warden asks for a dispensation, a third year says so, and neither refuses', async () => {
      const s = await scene()
      const r = await set(s.H.session, s, s.head, { choice: 'other', email: w.email('green'), ...BALLOT })
      assert.deepEqual(r.warnings.map((x) => x.code), ['A_YEAR_AS_MASTER_OR_WARDEN'])
      const noted = await set(s.H.session, s, s.head, { choice: 'other', email: w.email('green'), ...BALLOT, dispensationNote: 'Dispensation granted' })
      assert.deepEqual(noted.warnings, [])
      await w.d.q(`update office_assignments set started_at = ${w.d.ago(400 * 86400)} where id = ?`, [s.S.assignment])
      assert.deepEqual((await set(s.H.session, s, s.head, { choice: 'suggested', ...BALLOT })).warnings, [], 'the Senior Warden has served a year')
      // One earlier Installation renewed the Master: its list row names his assignment, so continuing would be his third year.
      await w.d.q(`insert into installation_items (id, plan_id, office_id, seat, outcome, revision, record_only, applied_assignment_id, updated_by, updated_at) values (?, ?, ?, 1, 'kept', 0, ${w.postgres ? 'false' : '0'}, ?, ?, ${w.d.ago(0)})`, [randomUUID(), randomUUID(), s.head, s.H.assignment, A.userId])
      assert.deepEqual((await set(s.H.session, s, s.head, { choice: 'continues' })).warnings.map((x) => x.code), ['THIRD_YEAR_AS_MASTER'], 'it warns and does not refuse')
    })

    test('bad input: a choice that does not exist, no result of the vote, a note too long and an address that is not one are refused before anything is read', async () => {
      const s = await scene()
      for (const input of [{ choice: 'sure' }, { choice: 'other', email: w.email() }, { choice: 'other', email: 'nobody', ...BALLOT }, { choice: 'other', email: w.email(), how: 'shouting' }, { choice: 'other', email: w.email(), ...BALLOT, dispensationNote: 'x'.repeat(301) }, null])
        assert.equal(await refused(s.H.session, s, s.head, input), 'BAD_INPUT', JSON.stringify(input))
      assert.equal(await refused(s.H.session, s, 'not-an-id', { choice: 'continues' }), 'NOT_FOUND')
      assert.equal(await w.refused(s.H.session, 'setElect', 'abbey', s.head, { choice: 'continues' }), 'BAD_INPUT')
    })

    // ---- the one-transfer functions and a handover of the elect route (the review of step B2) ----
    test('every function that works on one handover or on an Installation refuses a handover of the elect route with IN_INSTALLATION, and changes nothing', async () => {
      await scene()
      const [P, incoming] = [await w.holder(await w.office(`Target ${++n}`)), await w.person()]
      const target = (await w.d.q('select office_id from office_assignments where id = ?', [P.assignment]))[0].office_id
      const group = await w.group('Elect night', A.userId)
      const transfer = randomUUID()
      await w.d.q(
        `insert into office_transfers (id, office_id, group_id, outgoing_assignment_id, incoming_email, capacity, seat, status, open_marker, route, policy, invitation_seq, created_by, created_at, updated_at)
         values (?, ?, ?, ?, ?, 'holder', 1, 'arranged', 1, 'installation', ?, 0, ?, ${w.d.ago(120)}, ${w.d.ago(120)})`,
        [transfer, target, group, P.assignment, incoming.email, JSON.stringify({ timing: 'before_completion', approvals: [], inviteDays: 14 }), A.userId],
      )
      const row = async () => (await w.d.q('select status, open_marker, group_id, held_at, incoming_email, invitation_seq from office_transfers where id = ?', [transfer]))[0]
      const before_ = [await row(), await w.count('audit_entries'), await w.count('notices'), await w.count('jobs'), await w.count('invitations')]
      const calls = [
        ['cancelTransfer', transfer], ['editDraft', transfer, { email: w.email() }], ['submitTransfer', transfer], ['continueHeld', transfer], ['resendInvitation', transfer],
        ['approve', transfer, target], ['refuseApproval', transfer, target, 'no'], ['replaceHolderApproval', transfer, 'cannot act'], ['completeNow', transfer],
        ['addToInstallation', group, { transferId: transfer }], ['submitInstallation', group], ['cancelInstallation', group],
      ]
      for (const [name, ...args] of calls) {
        const session = name === 'approve' || name === 'refuseApproval' ? P.session : A.session
        const answer = await w.refused(session, name, ...args)
        assert.equal(answer, 'IN_INSTALLATION', `${name}: ${answer}`)
      }
      assert.deepEqual([await row(), await w.count('audit_entries'), await w.count('notices'), await w.count('jobs'), await w.count('invitations')], before_)
    })
  })
}
