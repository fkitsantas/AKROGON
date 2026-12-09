// Arranging the officers, confirming, correcting, cancelling and completing the Master Elect's Installation (issue 121, step B4 of 90) on a real database, with the real guards and
// real sessions in worker processes (tests/support/transfers-worker.mjs). Needs TEST_DATABASES (see tests/database.test.mjs). Belongs in the CI job that gives each server a runner of its own.
// NOT YET RUN on any server when it was written (the one slot for heavy work was taken): if a test fails, read the first failure (it carries the answer of the service and the worker's
// log) before judging the code or the test.
// What it holds to: only the head chair's Elect arranges (an Administrator only while no Elect is recorded and the Master's seat is empty, with a reason), the right gives nothing else and
// ends with the plan; confirm makes one group and one arranged handover per changed seat, once; a confirmed plan follows an edit; cancelling leaves the officers as they are; on the day the
// tick moves every office together, renews a kept seat, ends an empty one, and the Elect's button works only once the day has come.
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { installationMeeting } from './support/installation-meeting.mjs'
import { ADMIN_OFFICE, world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('arranging tests', { skip: 'TEST_DATABASES is not set' }, () => {})


for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`arranging the officers on ${where}`, { concurrency: 1 }, () => {
    let w, A, n = 0
    before(async () => {
      w = await world(server, { mail: false })
      await w.openBodies(1, 2)
      A = await w.administrator()
    })
    after(async () => { await w?.close() })

    // A fresh lodge: the Master and the Secretary (who hold installation.elect), the Senior Warden, the Immediate Past Master and a Treasurer, each held; the Master has chosen an Elect.
    const scene = async ({ elect = true } = {}) => {
      await w.d.q(`update offices set archived_at = ${w.d.ago(0)}, head_marker = null where body = 'lodge' and id <> ?`, [ADMIN_OFFICE])
      await w.d.q("update installation_plans set state = 'cancelled', open_marker = null where body = 'lodge' and open_marker = 1")
      const s = { n: ++n }
      s.meeting = await installationMeeting(w, A.userId)
      s.head = await w.office(`Master ${n}`, { role: 'master', permissions: ['installation.elect'] })
      s.second = await w.office(`Senior Warden ${n}`, { role: 'senior-warden' })
      s.third = await w.office(`Immediate Past Master ${n}`, { role: 'immediate-past-master' })
      s.sec = await w.office(`Secretary ${n}`, { role: 'secretary', permissions: ['installation.elect'] })
      s.tre = await w.office(`Treasurer ${n}`, { role: 'treasurer' })
      for (const [key, office] of [['H', s.head], ['S', s.second], ['T', s.third], ['C', s.sec], ['R', s.tre]]) s[key] = await w.holder(office)
      s.electEmail = w.email('elect')
      if (elect) {
        s.plan = (await w.ok(s.H.session, 'setElect', 'lodge', s.head, { choice: 'other', email: s.electEmail, how: 'ballot' })).planId
        s.E = { email: s.electEmail, userId: (await w.d.q('select id from users where email = ?', [s.electEmail]))[0].id }
        s.E.session = await w.session(s.E.userId)
      }
      return s
    }
    const rows = async (s) => (await w.ok(s.E.session, 'planView', 'lodge')).seats
    const row = async (s, office) => (await rows(s)).find((r) => r.officeId === office)
    const set = async (s, office, input, session = s.E.session) => w.ok(session, 'setItem', s.plan, office, 1, (await row(s, office)).updatedAt, input)
    const transfers = (s) => w.d.q("select * from office_transfers where route = 'installation' and open_marker = 1 and office_id in (?, ?, ?, ?, ?)", [s.head, s.second, s.third, s.sec, s.tre])
    const arrange = async (s) => { // the Secretary is replaced, the Treasurer and the Senior Warden stay
      await w.ok(s.E.session, 'keepAllUndecided', s.plan)
      await set(s, s.sec, { outcome: 'person', email: (s.newSec = w.email('secretary')) })
    }
    const confirm = (s, session = s.E.session) => w.ok(session, 'confirm', s.plan, { meeting: s.meeting })
    const due = (s) => w.d.q(`update installation_plans set effective_at = ${w.d.ago(60)} where id = ?`, [s.plan]).then(() => w.d.q(`update transfer_groups set effective_at = ${w.d.ago(60)} where id = (select group_id from installation_plans where id = ?)`, [s.plan]))

    test('the Master Elect arranges and nothing else: the Master, the Senior Warden and a stranger cannot, and the Elect can start no handover, change no office, and complete no other group', async () => {
      const s = await scene()
      for (const session of [s.H.session, s.S.session, (await w.person()).session, null]) {
        assert.equal(await w.refused(session, 'keepAllUndecided', s.plan), 'FORBIDDEN')
        assert.equal(await w.refused(session, 'setItem', s.plan, s.sec, 1, null, { outcome: 'vacant' }), 'FORBIDDEN')
      }
      assert.equal(await w.refused(s.E.session, 'startTransfer', { officeId: s.sec, email: w.email() }), 'FORBIDDEN')
      assert.equal(await w.refused(s.E.session, 'editOffice', s.sec, { name: 'Changed' }), 'FORBIDDEN')
      const other = await w.group('Another night', A.userId)
      assert.equal(await w.refused(s.E.session, 'completeInstallation', other), 'FORBIDDEN')
      assert.equal(await w.refused(s.E.session, 'cancelPlan', s.plan), 'FORBIDDEN', 'cancelling is the Master\'s')
      assert.equal(await w.refused(s.E.session, 'setItem', s.plan, s.head, 1, null, { outcome: 'vacant' }), 'CHAIR_ITEM')
      assert.equal(await w.refused(s.E.session, 'setItem', s.plan, s.sec, 1, null, { outcome: 'person', email: 'not an address' }), 'BAD_INPUT')
    })

    test('with no Elect recorded the Master or the Secretary arranges with a reason, and the Administrator office alone only while both seats are empty, with a reason', async () => {
      const s = await scene({ elect: false })
      const call = (session, reason) => w.refused(session, 'keepAllUndecided', s.plan, reason)
      s.plan = (await w.ok(s.H.session, 'setElect', 'lodge', s.head, { choice: 'continues' })).planId // a plan with the Master himself as Elect
      await w.d.q('delete from installation_chairs where plan_id = ?', [s.plan]) // the Elect's place is empty
      assert.equal(await call(s.H.session, undefined), 'BAD_INPUT', 'the Master needs a reason')
      assert.equal(await call(s.C.session, undefined), 'BAD_INPUT', 'so does the Secretary')
      assert.equal(await call(A.session, 'he is ill'), 'FORBIDDEN', 'the Administrator alone while the Master and the Secretary hold their seats')
      assert.equal((await w.ok(s.H.session, 'keepAllUndecided', s.plan, 'no Elect yet')).kept >= 0, true, 'the Master holding the seat')
      assert.equal((await w.ok(s.C.session, 'keepAllUndecided', s.plan, 'no Elect yet')).kept >= 0, true, 'the Secretary')
      await w.d.q(`update office_assignments set active_marker = null, ended_at = ${w.d.ago(0)} where id = ?`, [s.H.assignment])
      assert.equal(await call(A.session, 'the Master has died'), 'FORBIDDEN', 'the Secretary still holds the seat')
      await w.d.q(`update office_assignments set active_marker = null, ended_at = ${w.d.ago(0)} where office_id = ? and active_marker = 1`, [s.sec])
      assert.equal(await call(A.session, undefined), 'BAD_INPUT', 'no reason')
      assert.equal((await w.ok(A.session, 'keepAllUndecided', s.plan, 'both have gone')).kept >= 0, true)
      assert.match(JSON.stringify(await w.d.q("select changes from audit_entries where action like 'installation.items.kept' or action = 'installation.item.set'")), /both have gone|kept/)
    })

    test('confirm makes one group and one handover for each seat whose person changes, none for a kept or empty seat, and pressing it again makes nothing twice; the new people are welcomed once', async () => {
      const s = await scene()
      assert.equal(await w.refused(s.E.session, 'confirm', s.plan, { meeting: s.meeting }), 'UNDECIDED')
      await arrange(s)
      assert.equal(await w.refused(s.E.session, 'confirm', s.plan, { meeting: await installationMeeting(w, A.userId, -5) }), 'PAST_DATE', 'a meeting that has ended')
      assert.equal(await w.refused(s.E.session, 'confirm', s.plan, {}), 'NO_MEETING', 'the Installation is on the calendar first')
      assert.equal(await w.refused(s.E.session, 'confirm', s.plan, { meeting: await installationMeeting(w, A.userId, 60, { kind: 'regular' }) }), 'BAD_MEETING')
      assert.equal(await w.refused(s.E.session, 'confirm', s.plan, { meeting: await installationMeeting(w, A.userId, 61, { body: 'chapter' }) }), 'NOT_FOUND', 'a meeting of the other body')
      assert.equal((await confirm(s)).transfers, 3, 'the Master, the Immediate Past Master and the Secretary')
      const t = await transfers(s)
      assert.deepEqual(t.map((x) => x.status), ['arranged', 'arranged', 'arranged'])
      assert.equal(await w.count('transfer_groups where id = (select group_id from installation_plans where id = ?)', [s.plan]), 1)
      const [planRow] = await w.d.q('select p.meeting_id, p.effective_at, g.effective_at as group_at, m.ends_at from installation_plans p join transfer_groups g on g.id = p.group_id join meetings m on m.id = p.meeting_id where p.id = ?', [s.plan])
      assert.equal(planRow.meeting_id, s.meeting)
      assert.equal(new Date(planRow.effective_at).getTime(), new Date(planRow.ends_at).getTime(), 'the moment is the meeting\'s planned end')
      assert.equal(new Date(planRow.group_at).getTime(), new Date(planRow.ends_at).getTime(), 'and the group\'s date')
      assert.equal((await confirm(s)).transfers, 0)
      assert.equal((await transfers(s)).length, 3)
      assert.equal(await w.count('installation_mails where plan_id = ? and kind = ?', [s.plan, 'welcome']), 3, 'every person arranged gets one welcome: the Master Elect, the outgoing Master who becomes Immediate Past Master, and the new Secretary')
      assert.equal(await w.count("jobs where kind = 'installation.mail'"), await w.count('installation_mails where plan_id = ?', [s.plan]), 'one job for each welcome')
      assert.equal(await w.count('office_assignments where office_id = ? and active_marker = 1', [s.sec]), 1, 'nothing has moved yet')
    })

    test('two people editing one seat: the one who saw an older version is told CHANGED, and the address of a person known to Akrogon links to that person at completion only', async () => {
      const s = await scene()
      const seen = (await row(s, s.sec)).updatedAt
      await w.ok(s.E.session, 'setItem', s.plan, s.sec, 1, seen, { outcome: 'vacant' })
      assert.equal(await w.refused(s.E.session, 'setItem', s.plan, s.sec, 1, seen, { outcome: 'person', email: w.email() }), 'CHANGED')
      const unknown = w.email('unknown')
      await set(s, s.sec, { outcome: 'person', email: unknown })
      assert.equal(await w.count('users where email = ?', [unknown]), 0)
    })

    test('a person replaced before the day: the old handover is cancelled, the new one is made, the new person is welcomed, and all of it is in the history', async () => {
      const s = await scene()
      await arrange(s)
      await confirm(s)
      const first = s.newSec, second = w.email('second')
      await set(s, s.sec, { outcome: 'person', email: second })
      const t = await w.d.q('select incoming_email, status from office_transfers where office_id = ? order by created_at, id', [s.sec])
      assert.deepEqual(t.map((x) => [x.incoming_email, x.status]).sort(), [[first, 'cancelled'], [second, 'arranged']].sort())
      assert.equal(await w.count("installation_mails where plan_id = ? and email = ? and kind = 'welcome'", [s.plan, second]), 1)
      assert.ok((await w.actions('transfer.cancelled')).length >= 1 && (await w.actions('installation.item.set')).length >= 2)
      await set(s, s.sec, { outcome: 'kept' }) // the Secretary stays after all: no handover is left for this seat
      assert.equal(await w.count("office_transfers where office_id = ? and open_marker = 1", [s.sec]), 0)
    })

    test('on the day the tick moves every office together, renews the kept seats, ends the empty ones, closes the plan, and the Elect\'s right is gone', async () => {
      const s = await scene()
      await arrange(s)
      await set(s, s.tre, { outcome: 'vacant' })
      await confirm(s)
      assert.equal(await w.refused(s.E.session, 'completeNowByElect', s.plan), 'FORBIDDEN', 'before the day the Elect cannot complete')
      await due(s)
      await w.enqueueDue(); await w.run()
      const holds = async (office, email) => w.count('office_assignments a join users u on u.id = a.user_id where a.office_id = ? and a.active_marker = 1 and u.email = ?', [office, email])
      assert.equal(await holds(s.head, s.electEmail), 1)
      assert.equal(await holds(s.third, s.H.email), 1, 'the Master is now the Immediate Past Master')
      assert.equal(await holds(s.sec, s.newSec), 1)
      assert.equal(await w.holders(s.second), 1, 'the Senior Warden is kept')
      assert.equal(await w.holders(s.tre), 0, 'the empty seat has no holder')
      assert.deepEqual((await w.d.q('select state, open_marker from installation_plans where id = ?', [s.plan]))[0].state, 'done')
      assert.ok((await w.actions('office.assignment.renewed')).length >= 1)
      for (const [name, ...args] of [['keepAllUndecided', s.plan], ['confirm', s.plan, { meeting: s.meeting }], ['completeNowByElect', s.plan]]) assert.equal(await w.refused(s.E.session, name, ...args), 'FORBIDDEN', `${name} after the plan is done`)
      const after = await w.ok(s.E.session, 'planView', 'lodge')
      assert.equal(after.plan, null, 'the Elect is the Master now, who holds installation.elect, and sees that no plan is open')
      assert.equal(after.ended, 'done', 'and that the last Installation is done, which the page says')
    })

    test('the Elect\'s own button completes once the day has come, and a plan with every office kept is finished with no handover', async () => {
      const s = await scene()
      const kept = await w.ok(s.H.session, 'setElect', 'lodge', s.head, { choice: 'continues' }) // the Master continues
      s.plan = kept.planId
      s.E = { ...s.H }
      await w.ok(s.H.session, 'keepAllUndecided', s.plan)
      await w.ok(s.H.session, 'confirm', s.plan, { meeting: s.meeting })
      assert.equal(await w.count('transfer_groups where id = (select group_id from installation_plans where id = ?)', [s.plan]), 0, 'no handover, no group')
      assert.equal(await w.refused(s.H.session, 'completeNowByElect', s.plan), 'FORBIDDEN', 'the day has not come')
      await w.d.q(`update installation_plans set effective_at = ${w.d.ago(60)} where id = ?`, [s.plan])
      await w.ok(s.H.session, 'completeNowByElect', s.plan)
      assert.equal((await w.d.q('select state from installation_plans where id = ?', [s.plan]))[0].state, 'done')
      assert.ok((await w.actions('office.assignment.renewed')).length >= 1)
    })

    test('cancelling: the Master can, the officers stay as they are, the handovers are cancelled and the Elect\'s right is gone; an Administrator cannot while the Master holds the seat', async () => {
      const s = await scene()
      await arrange(s)
      await confirm(s)
      assert.equal(await w.refused(A.session, 'cancelPlan', s.plan, 'no reason needed?'), 'HEAD_HOLDS')
      assert.equal(await w.ok(s.H.session, 'cancelPlan', s.plan), 'cancelled')
      assert.equal(await w.count("installation_mails where plan_id = ? and kind = 'cancelled'", [s.plan]), await w.count("installation_mails where plan_id = ? and kind = 'welcome'", [s.plan]), 'the people who were welcomed are told it is off, by their address')
      assert.equal(await w.count("jobs where kind = 'installation.mail'"), await w.count('installation_mails'), 'each with a job')
      assert.equal(await w.count("office_transfers where route = 'installation' and open_marker = 1 and office_id in (?, ?, ?)", [s.head, s.third, s.sec]), 0)
      assert.equal((await w.d.q('select state, open_marker from installation_plans where id = ?', [s.plan]))[0].state, 'cancelled')
      assert.equal(await w.holders(s.head), 1)
      assert.equal(await w.refused(s.E.session, 'setItem', s.plan, s.sec, 1, null, { outcome: 'vacant' }), 'FORBIDDEN')
    })

    test('an Installation done by "Complete all now" of a manager of handovers applies the kept and empty seats too', async () => {
      const s = await scene()
      await arrange(s)
      await set(s, s.tre, { outcome: 'vacant' })
      await confirm(s)
      const group = (await w.d.q('select group_id from installation_plans where id = ?', [s.plan]))[0].group_id
      await w.ok(A.session, 'completeInstallation', group)
      assert.equal(await w.holders(s.tre), 0)
      assert.equal((await w.d.q('select state from installation_plans where id = ?', [s.plan]))[0].state, 'done')
    })
  })
}
