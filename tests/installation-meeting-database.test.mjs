// The Installation follows its meeting (issue 124, step B5 of 90) on a real database, with the real guards and real sessions in worker processes (tests/support/transfers-worker.mjs).
// Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it was written (the one slot for heavy work was taken): if a test fails, read the first failure
// (it carries the answer of the service and the worker's log) before judging the code or the test.
// What it holds to (the owner's decision on Q2): the Installation takes effect by itself at the meeting's planned end; moving the meeting moves the moment of the plan and its group, with a
// history entry and the right people told; cancelling it clears the moment and changes nothing; marking it held applies the Installation at once; a meeting a plan uses stays an Installation
// meeting and cannot be moved once the officers have changed; a plan that is an hour late says so once; cancelling a confirmed plan tells the people who were welcomed that it is off.
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { installationMeeting } from './support/installation-meeting.mjs'
import { ADMIN_OFFICE, world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('installation meeting tests', { skip: 'TEST_DATABASES is not set' }, () => {})

const local = (iso, zone) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]))
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }
}
const shift = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`the Installation follows its meeting on ${where}`, { concurrency: 1 }, () => {
    let w, A, n = 0
    before(async () => {
      w = await world(server, { mail: false })
      await w.openBodies(1, 2)
      A = await w.administrator()
    })
    after(async () => { await w?.close() })

    // A confirmed lodge Installation: the Master (who also makes the calendar), the Senior Warden, the Immediate Past Master, a Secretary who is replaced, a Treasurer; the Master Elect has
    // arranged it on an Installation meeting 50 hours ahead.
    const scene = async () => {
      await w.d.q(`update offices set archived_at = ${w.d.ago(0)}, head_marker = null where body = 'lodge' and id <> ?`, [ADMIN_OFFICE])
      await w.d.q("update installation_plans set state = 'cancelled', open_marker = null where body = 'lodge' and open_marker = 1")
      await w.d.q("delete from meeting_items where meeting_id in (select id from meetings where body = 'lodge')"); await w.d.q("delete from meetings where body = 'lodge'") // the meetings of the scenes before: the same time and kind twice is refused, and every scene plans 50 hours ahead
      const s = { n: ++n }
      s.head = await w.office(`Master ${n}`, { role: 'master', permissions: ['installation.elect', 'meetings.view', 'meetings.edit'] })
      s.second = await w.office(`Senior Warden ${n}`, { role: 'senior-warden' })
      s.third = await w.office(`Immediate Past Master ${n}`, { role: 'immediate-past-master' })
      s.sec = await w.office(`Secretary ${n}`, { role: 'secretary' })
      s.tre = await w.office(`Treasurer ${n}`, { role: 'treasurer' })
      for (const [key, office] of [['H', s.head], ['S', s.second], ['T', s.third], ['C', s.sec], ['R', s.tre]]) s[key] = await w.holder(office)
      s.electEmail = w.email('elect')
      s.plan = (await w.ok(s.H.session, 'setElect', 'lodge', s.head, { choice: 'other', email: s.electEmail, how: 'ballot' })).planId
      s.E = { email: s.electEmail, userId: (await w.d.q('select id from users where email = ?', [s.electEmail]))[0].id }
      s.E.session = await w.session(s.E.userId)
      await w.ok(s.E.session, 'keepAllUndecided', s.plan)
      const seats = (await w.ok(s.E.session, 'planView', 'lodge')).seats
      s.newSec = w.email('secretary')
      await w.ok(s.E.session, 'setItem', s.plan, s.sec, 1, seats.find((r) => r.officeId === s.sec).updatedAt, { outcome: 'person', email: s.newSec })
      s.meeting = await installationMeeting(w, A.userId)
      await w.ok(s.E.session, 'confirm', s.plan, { meeting: s.meeting })
      s.group = (await w.d.q('select group_id from installation_plans where id = ?', [s.plan]))[0].group_id
      return s
    }
    const moment = async (s) => {
      const [p] = await w.d.q('select effective_at from installation_plans where id = ?', [s.plan]), [g] = await w.d.q('select effective_at, status from transfer_groups where id = ?', [s.group]), [m] = await w.d.q('select ends_at from meetings where id = ?', [s.meeting])
      const t = (x) => (x ? new Date(x).getTime() : null)
      return { plan: t(p.effective_at), group: t(g.effective_at), meeting: t(m.ends_at), status: g.status }
    }
    // The meeting's own edit, as the person who makes the calendar does it: the same local times, `days` later, and optionally another kind.
    const edit = async (s, days, extra = {}) => {
      const m = await w.ok(s.H.session, 'getMeeting', s.meeting), a = local(m.startsAt, m.zone), b = local(m.endsAt, m.zone)
      return w.ok(s.H.session, 'editMeeting', s.meeting, m.version, { day: shift(a.day, days), start: a.time, end: b.time, kind: 'installation', ...extra })
    }
    const status = async (s, to) => w.ok(s.H.session, 'setMeetingStatus', s.meeting, to, (await w.ok(s.H.session, 'getMeeting', s.meeting)).version)
    const notices = (kind, userId) => w.count('notices where kind = ? and user_id = ?', [kind, userId])

    test('moving the meeting moves the moment of the plan and the group, writes the history, tells the Master, the Elect and the leaving Secretary, and mails the new Secretary; saving the same again tells nobody twice', async () => {
      const s = await scene()
      const first = await moment(s)
      assert.deepEqual([first.plan, first.group], [first.meeting, first.meeting], 'confirm copied the end of the meeting')
      assert.equal(await edit(s, 1), 'saved')
      const moved = await moment(s)
      assert.ok(moved.meeting > first.meeting, 'the meeting moved')
      assert.deepEqual([moved.plan, moved.group], [moved.meeting, moved.meeting], 'and the Installation with it')
      assert.deepEqual(await w.actions('installation.rescheduled'), ['installation.rescheduled'])
      assert.deepEqual(await w.actions('transfer.group.rescheduled'), ['transfer.group.rescheduled'])
      for (const who of [s.H, s.E, s.C]) assert.equal(await notices('installation.meeting.moved', who.userId), 1, 'told once')
      assert.equal(await w.count("installation_mails where plan_id = ? and kind = 'moved'", [s.plan]), await w.count("installation_mails where plan_id = ? and kind = 'welcome'", [s.plan]), 'everyone who was welcomed is told of the new day, by their address')
      assert.ok(await w.count("installation_mails where plan_id = ? and kind = 'moved' and email = ?", [s.plan, s.newSec]) >= 1, 'the new Secretary at least')
      assert.equal(await edit(s, 1), 'saved') // another real move, a day later again
      const again = await moment(s)
      assert.equal(await edit(s, 0), 'unchanged')
      assert.deepEqual(await moment(s), again, 'nothing changed')
      assert.equal(await notices('installation.meeting.moved', s.H.userId), 2, 'a save that changed nothing told nobody')
    })

    test('moved later while the tick runs at the old time: the date is read under the lock, so nothing completes early', async () => {
      const s = await scene()
      await edit(s, 2)
      await w.enqueueDue()
      await w.run()
      assert.equal((await moment(s)).status, 'open')
      assert.equal(await w.holders(s.sec), 1)
    })

    test('cancelling the meeting clears the moment and changes nothing; the Master and the Elect are told; reinstating restores it', async () => {
      const s = await scene()
      const first = await moment(s)
      await status(s, 'cancelled')
      assert.deepEqual(await moment(s), { plan: null, group: null, meeting: first.meeting, status: 'open' })
      for (const who of [s.H, s.E]) assert.equal(await notices('installation.meeting.cancelled', who.userId), 1)
      assert.equal(await notices('installation.meeting.cancelled', s.C.userId), 0, 'the leaving Secretary is not told: nothing has happened')
      assert.equal(await w.count("office_transfers where group_id = ? and open_marker = 1", [s.group]), 3, 'the handovers are waiting')
      await w.enqueueDue(); await w.run()
      assert.equal(await w.holders(s.sec), 1, 'nothing changed at the old time')
      await status(s, 'planned')
      assert.deepEqual(await moment(s), { plan: first.meeting, group: first.meeting, meeting: first.meeting, status: 'open' }, 'the moment is back')
    })

    test('marking the meeting held applies the Installation at once, with no tick', async () => {
      const s = await scene()
      await status(s, 'held')
      assert.equal((await w.d.q('select state, open_marker from installation_plans where id = ?', [s.plan]))[0].state, 'done')
      assert.equal(await w.count('office_assignments where office_id = ? and active_marker = 1', [s.sec]), 1)
      assert.equal(await w.count('office_assignments o join users u on u.id = o.user_id where o.office_id = ? and o.active_marker = 1 and u.email = ?', [s.sec, s.newSec]), 1, 'the new Secretary holds the office')
      assert.equal(await w.holders(s.head), 1)
      assert.ok((await w.actions('installation.rescheduled')).length >= 1, 'the moment was brought forward to now, in the history')
      assert.equal(await notices('installation.done', s.E.userId), 1)
    })

    test('the meeting a plan uses stays an Installation meeting; a move into the past after its time is refused; after the Installation it cannot be moved or cancelled, but can be marked held', async () => {
      const s = await scene()
      assert.equal(await w.refused(s.H.session, 'editMeeting', s.meeting, (await w.ok(s.H.session, 'getMeeting', s.meeting)).version, { ...await sameTimes(s), kind: 'regular' }), 'HAS_PLAN')
      await w.d.q(`update installation_plans set effective_at = ${w.d.ago(60)} where id = ?`, [s.plan]) // its time has passed and the tick has not yet run
      assert.equal(await w.refused(s.H.session, 'editMeeting', s.meeting, (await w.ok(s.H.session, 'getMeeting', s.meeting)).version, { ...(await sameTimes(s, -10)) }), 'INSTALLATION_PASSED')
      await w.d.q(`update transfer_groups set effective_at = ${w.d.ago(60)} where id = ?`, [s.group]) // make it ready, and let the tick complete it
      await w.d.q(`update installation_plans set effective_at = ${w.d.ago(60)} where id = ?`, [s.plan])
      await w.enqueueDue(); await w.run()
      assert.equal((await w.d.q('select state from installation_plans where id = ?', [s.plan]))[0].state, 'done')
      s.H = s.E // the Elect is the Master now and makes the calendar: the one who was Master holds no seat any more
      assert.equal(await w.refused(s.H.session, 'editMeeting', s.meeting, (await w.ok(s.H.session, 'getMeeting', s.meeting)).version, await sameTimes(s, 1)), 'INSTALLATION_DONE')
      assert.equal(await w.refused(s.H.session, 'setMeetingStatus', s.meeting, 'cancelled', (await w.ok(s.H.session, 'getMeeting', s.meeting)).version), 'INSTALLATION_DONE')
      assert.equal(await status(s, 'held'), 'saved')
    })
    // The meeting's times as the form shows them, `days` later.
    const sameTimes = async (s, days = 0) => {
      const m = await w.ok(s.H.session, 'getMeeting', s.meeting), a = local(m.startsAt, m.zone), b = local(m.endsAt, m.zone)
      return { day: shift(a.day, days), start: a.time, end: b.time, kind: 'installation' }
    }

    test('link another meeting: only a planned Installation meeting of the body to come; a confirmed plan takes its end at once and the people are told it moved', async () => {
      const s = await scene()
      await status(s, 'cancelled')
      const other = await installationMeeting(w, A.userId, 100)
      assert.equal(await w.refused(s.E.session, 'linkMeeting', s.plan, await installationMeeting(w, A.userId, 101, { kind: 'regular' })), 'BAD_MEETING')
      assert.equal(await w.refused(s.E.session, 'linkMeeting', s.plan, await installationMeeting(w, A.userId, 102, { body: 'chapter' })), 'NOT_FOUND')
      assert.equal(await w.refused(s.H.session, 'linkMeeting', s.plan, other), 'FORBIDDEN', 'the Master is not the Elect')
      assert.equal(await w.ok(s.E.session, 'linkMeeting', s.plan, other), 'linked')
      const [p] = await w.d.q('select meeting_id, effective_at from installation_plans where id = ?', [s.plan]), [m] = await w.d.q('select ends_at from meetings where id = ?', [other])
      assert.equal(p.meeting_id, other)
      assert.equal(new Date(p.effective_at).getTime(), new Date(m.ends_at).getTime())
      assert.equal(new Date((await w.d.q('select effective_at from transfer_groups where id = ?', [s.group]))[0].effective_at).getTime(), new Date(m.ends_at).getTime())
      assert.equal(await notices('installation.meeting.moved', s.C.userId), 1)
    })

    test('cancelling a confirmed plan keeps its cancellation email: each person who was welcomed is told it is off, once', async () => {
      const s = await scene()
      assert.equal(await w.ok(s.H.session, 'cancelPlan', s.plan), 'cancelled')
      assert.equal(await w.count("installation_mails where plan_id = ? and kind = 'cancelled'", [s.plan]), await w.count("installation_mails where plan_id = ? and kind = 'welcome'", [s.plan]), 'one for each who was welcomed')
      assert.equal(await w.count("jobs where kind = 'installation.mail'"), await w.count('installation_mails'), 'each mail has its job')
    })

    test('a plan an hour late is told of once to the Master, the Elect and the managers: a handover that is held keeps it from completing', async () => {
      const s = await scene()
      await w.d.q(`update office_transfers set held_at = ${w.d.ago(0)} where group_id = ? and open_marker = 1`, [s.group])
      await w.d.q(`update installation_plans set effective_at = ${w.d.ago(2 * 3600)} where id = ?`, [s.plan])
      await w.d.q(`update transfer_groups set effective_at = ${w.d.ago(2 * 3600)} where id = ?`, [s.group])
      await w.enqueueDue(); await w.run()
      for (const who of [s.H, s.E]) assert.equal(await notices('installation.late', who.userId), 1)
      await w.enqueueDue(); await w.run()
      assert.equal(await notices('installation.late', s.H.userId), 1, 'told once')
      assert.equal((await w.d.q('select state from installation_plans where id = ?', [s.plan]))[0].state, 'confirmed')
    })
  })
}
