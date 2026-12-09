// The emails of the Master Elect's route, what the page of the officers reads and the answer to "marked held" (issue 128, steps B6 and B7 of 90), on a real database, with the real guards and
// real sessions in worker processes (tests/support/transfers-worker.mjs) and the test mail server. Needs TEST_DATABASES (see tests/database.test.mjs).
// NOT YET RUN on any server when it was written (the one slot for heavy work was taken): if a test fails, read the first failure (it carries the answer of the service and the worker's
// log) before judging the code or the test.
// What it holds to: the welcome says the office, the lodge, the day in the lodge's zone and no secret; a replaced address is never welcomed, and is told it is off; a failed welcome shows beside
// the name and is sent again by the Elect only (three times at most, a minute apart); the page reads the state of each address; marking the meeting held says whether the officers changed.
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { installationMeeting } from './support/installation-meeting.mjs'
import { ADMIN_OFFICE, world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('installation mail tests', { skip: 'TEST_DATABASES is not set' }, () => {})

// The plain-text part of a message (the HTML part is drawn from the same words and has colours with digits in them), quoted-printable undone.
const plain = (m) => {
  const raw = m.body.replace(/=\r?\n/g, ''), at = raw.search(/Content-Type: text\/plain/i), rest = at < 0 ? raw : raw.slice(at), end = rest.search(/\r?\n--[^\r\n]+/)
  return (end < 0 ? rest : rest.slice(0, end)).replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)))
}

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`the emails of the Installation on ${where}`, { concurrency: 1 }, () => {
    let w, A, n = 0
    before(async () => {
      w = await world(server, { mail: true })
      await w.openBodies(1, 2)
      A = await w.administrator()
    })
    after(async () => { await w?.close() })

    // A lodge with an Elect who has arranged: the Secretary is replaced by a new address, the others stay. Not yet confirmed unless `confirmed`.
    const scene = async ({ confirmed = true } = {}) => {
      await w.d.q(`update offices set archived_at = ${w.d.ago(0)}, head_marker = null where body = 'lodge' and id <> ?`, [ADMIN_OFFICE])
      await w.d.q("update installation_plans set state = 'cancelled', open_marker = null where body = 'lodge' and open_marker = 1")
      const s = { n: ++n }
      s.head = await w.office(`Master ${n}`, { role: 'master', permissions: ['installation.elect', 'meetings.view', 'meetings.edit'] })
      s.second = await w.office(`Senior Warden ${n}`, { role: 'senior-warden' })
      s.third = await w.office(`Immediate Past Master ${n}`, { role: 'immediate-past-master' })
      s.sec = await w.office(`Secretary ${n}`, { role: 'secretary' })
      for (const [key, office] of [['H', s.head], ['S', s.second], ['T', s.third], ['C', s.sec]]) s[key] = await w.holder(office)
      s.electEmail = w.email('elect')
      s.plan = (await w.ok(s.H.session, 'setElect', 'lodge', s.head, { choice: 'other', email: s.electEmail, how: 'ballot' })).planId
      s.E = { email: s.electEmail, userId: (await w.d.q('select id from users where email = ?', [s.electEmail]))[0].id }
      s.E.session = await w.session(s.E.userId)
      await w.ok(s.E.session, 'keepAllUndecided', s.plan)
      s.newSec = w.email('secretary')
      await set(s, s.sec, { outcome: 'person', email: s.newSec })
      s.meeting = await installationMeeting(w, A.userId)
      if (confirmed) await w.ok(s.E.session, 'confirm', s.plan, { meeting: s.meeting })
      return s
    }
    const view = async (s) => w.ok(s.E.session, 'planView', 'lodge')
    const row = async (s, office) => (await view(s)).seats.find((r) => r.officeId === office)
    const set = async (s, office, input) => w.ok(s.E.session, 'setItem', s.plan, office, 1, (await row(s, office)).updatedAt, input)
    const mailsTo = (address) => w.smtp.messages.filter((m) => m.to.includes(address)).map(plain)
    const jobOf = async (s, office) => { const item = (await w.d.q('select id, revision from installation_items where plan_id = ? and office_id = ?', [s.plan, office]))[0]; return (await w.d.q('select * from installation_mails where item_id = ? and kind = ? and revision = ? order by seq desc', [item.id, 'welcome', item.revision]))[0] }
    const setJob = (mail, status) => w.d.q('update jobs set status = ? where idempotency_key = ?', [status, `installation.mail:${mail.id}`])
    const aged = (mail) => w.d.q(`update installation_mails set created_at = ${w.d.ago(120)} where id = ?`, [mail.id])

    test('the welcome says the office, the lodge, the day and how to sign in, with the address alone on its line, and no code, token or name', async () => {
      const s = await scene()
      await w.run()
      const [mail] = mailsTo(s.newSec)
      assert.ok(mail, 'a welcome was sent')
      assert.match(mail, new RegExp(`Secretary ${s.n}`)); assert.match(mail, /on \d{1,2} \w+ \d{4}/); assert.match(mail, /no reply is needed/i); assert.match(mail, /Nothing is granted before that day/)
      assert.match(mail, /\nhttps:\/\/lodge\.test\/sign-in\s*\n/, 'the sign-in address is alone on its line, so it is drawn as a button')
      assert.doesNotMatch(mail, /\b\d{6,10}\b/, 'no code'); assert.doesNotMatch(mail, /invite\/|token/i)
      assert.doesNotMatch(mail, new RegExp(`${s.S.email}|${s.C.email}|${s.H.email}`), 'no other person is named')
    })

    test('an address replaced before the welcome went out is never welcomed, and is told that it is off; the new address is welcomed', async () => {
      const s = await scene()
      const second = w.email('second-secretary')
      await set(s, s.sec, { outcome: 'person', email: second })
      await w.run()
      assert.deepEqual(mailsTo(s.newSec).filter((m) => /Nothing is granted before that day/.test(m)), [], 'the replaced address got no welcome')
      assert.equal(mailsTo(s.newSec).filter((m) => /not to take over/.test(m)).length, 1, 'and is told once that it is off')
      assert.equal(mailsTo(second).filter((m) => /You are to take over/.test(m)).length, 1)
    })

    test('a person welcomed and then replaced is told once that it is off; the seat given back to its holder tells the same', async () => {
      const s = await scene()
      await w.run()
      assert.equal(mailsTo(s.newSec).length, 1)
      await set(s, s.sec, { outcome: 'kept' })
      await w.run()
      assert.equal(mailsTo(s.newSec).filter((m) => /not to take over/.test(m)).length, 1)
      assert.equal(await w.count("installation_mails where kind = 'withdrawn' and plan_id = ?", [s.plan]), 1)
    })

    test('a failed welcome shows beside the name, does not stop the Installation, and only the Elect sends it again: three sends at most, a minute apart, never one that was sent', async () => {
      const s = await scene()
      let mail = await jobOf(s, s.sec)
      assert.equal((await row(s, s.sec)).welcome, 'queued')
      await setJob(mail, 'failed')
      const seat = await row(s, s.sec)
      assert.equal(seat.welcome, 'failed'); assert.equal(seat.sends, 1); assert.equal(seat.known, false, 'an address Akrogon does not know is marked')
      for (const session of [s.H.session, s.S.session, (await w.person()).session, null]) assert.equal(await w.refused(session, 'resendMail', seat.itemId), 'FORBIDDEN')
      assert.equal(await w.refused(s.E.session, 'resendMail', seat.itemId), 'TOO_SOON', 'a minute apart')
      await aged(mail)
      assert.equal((await w.ok(s.E.session, 'resendMail', seat.itemId)).sequence, 2)
      mail = await jobOf(s, s.sec); assert.equal(mail.seq, 2)
      assert.equal(await w.refused(s.E.session, 'resendMail', seat.itemId), 'NOTHING_TO_SEND', 'the second is queued, not failed')
      await setJob(mail, 'uncertain'); await aged(mail)
      assert.equal((await w.ok(s.E.session, 'resendMail', seat.itemId)).sequence, 3)
      mail = await jobOf(s, s.sec); await setJob(mail, 'failed'); await aged(mail)
      assert.equal(await w.refused(s.E.session, 'resendMail', seat.itemId), 'LIMIT')
      assert.equal(await w.count("audit_entries where action = 'installation.mail.resent'"), 2)
      await w.run()
      const group = (await w.d.q('select group_id from installation_plans where id = ?', [s.plan]))[0].group_id
      assert.equal((await w.d.q('select status from transfer_groups where id = ?', [group]))[0].status, 'open', 'the Installation is not held up')
    })

    test('a welcome that was handed to the mail server is not sent again, and neither is one before the list is confirmed', async () => {
      const s = await scene()
      const mail = await jobOf(s, s.sec)
      await w.run(); await aged(mail)
      assert.equal((await row(s, s.sec)).welcome, 'done')
      assert.equal(await w.refused(s.E.session, 'resendMail', (await row(s, s.sec)).itemId), 'NOTHING_TO_SEND')
      const d = await scene({ confirmed: false })
      assert.equal((await row(d, d.sec)).welcome, null, 'nothing queued before confirming')
      assert.equal(await w.refused(d.E.session, 'resendMail', (await row(d, d.sec)).itemId), 'CHANGED')
    })

    test('the page of the officers reads the linked meeting, the meetings that could be linked, who is known, and who may do what', async () => {
      const s = await scene({ confirmed: false })
      const before_ = await view(s)
      assert.equal(before_.viewer, 'elect'); assert.equal(before_.canElect, false); assert.equal(before_.meeting, null)
      assert.ok(before_.meetings.some((m) => m.id === s.meeting), 'the Elect holds no right to read the calendar, so the plan page carries the meetings that could be linked')
      assert.ok(before_.chairs.some((c) => c.email === s.electEmail))
      await w.ok(s.E.session, 'confirm', s.plan, { meeting: s.meeting })
      const after_ = await view(s)
      assert.equal(after_.meeting.id, s.meeting); assert.equal(after_.plan.dateCame, false)
      const manager = await w.ok(s.H.session, 'planView', 'lodge')
      assert.equal(manager.viewer, 'manager'); assert.equal(manager.canElect, true)
      assert.equal(await w.refused((await w.person()).session, 'planView', 'lodge'), 'FORBIDDEN')
      assert.equal(after_.seats.find((r) => r.officeId === s.sec).known, false)
    })

    test('marking the meeting held says that the officers changed; a meeting no Installation hangs on says only that it is saved', async () => {
      const s = await scene()
      const done = await w.ok(s.H.session, 'setMeetingStatus', s.meeting, 'held', (await w.ok(s.H.session, 'getMeeting', s.meeting)).version)
      assert.equal(done, 'applied')
      assert.equal((await w.d.q('select state from installation_plans where id = ?', [s.plan]))[0].state, 'done')
      s.H = s.E // the Elect is the Master now and makes the calendar
      const other = await installationMeeting(w, A.userId, 80)
      assert.equal(await w.ok(s.H.session, 'setMeetingStatus', other, 'held', (await w.ok(s.H.session, 'getMeeting', other)).version), 'saved')
    })
  })
}
