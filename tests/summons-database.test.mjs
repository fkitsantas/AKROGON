// The summons, the replies, the dining numbers and attendance (issue 146) on a real database: real guards and sessions in worker processes (tests/support/transfers-worker.mjs), no screens.
// Needs TEST_DATABASES (see tests/database.test.mjs). NOT RUN when it was written (no database was allowed): if a test fails, read the first failure (it carries the answer of the service and the
// worker's log) before judging the code or the test. Not here: a failure between a change and its history entry (audited() has its own tests); the backup comparing every table (tests/database.test.mjs).
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('summons tests', { skip: 'TEST_DATABASES is not set' }, () => {})

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`summons on ${where}`, { concurrency: 1 }, () => {
    let w, secretary, S, dc, D, steward, T, chapterScribe, CH, tyler, Y, chapterDoor, CD, outsider, n = 0
    before(async () => {
      w = await world(server)
      await w.openBodies(1, 2)
      secretary = await w.office('Secretary', { permissions: ['meetings.view', 'meetings.edit', 'meetings.summon', 'meetings.attend'], role: 'secretary' }); S = await w.holder(secretary)
      dc = await w.office('Director of Ceremonies', { permissions: ['meetings.view', 'meetings.attend'] }); D = await w.holder(dc)
      steward = await w.office('Steward', { permissions: ['meetings.view', 'meetings.edit'] }); T = await w.holder(steward)
      chapterScribe = await w.office('Scribe E', { body: 'chapter', permissions: ['meetings.view', 'meetings.edit', 'meetings.summon', 'meetings.attend'] }); CH = await w.holder(chapterScribe)
      outsider = await w.person()
      tyler = await w.office('Tyler', { permissions: ['meetings.view', 'meetings.door'], role: 'tyler' }); Y = await w.holder(tyler)
      chapterDoor = await w.office('Janitor', { body: 'chapter', permissions: ['meetings.view', 'meetings.door'] }); CD = await w.holder(chapterDoor)
    })
    after(async () => { await w?.close() })

    // A member: a person record with a membership of the body; `linked` gives them a sign-in linked for the body (and an address of their own), otherwise only an address on the record (or none).
    const member = async (body = 'lodge', { linked = false, email = `m${++n}@example.org`, status = 'active', last = `Member${n}` } = {}) => {
      const id = randomUUID(), person = linked ? await w.person() : null
      await w.d.q(`insert into people (id, first_name, last_name, email, user_id, created_at) values (?, 'Ann', ?, ?, ?, ${w.d.ago(0)})`, [id, last, linked ? person.email : email, person?.userId ?? null])
      await w.d.q(`insert into memberships (id, person_id, body, current_status, created_at, linked_at) values (?, ?, ?, ?, ${w.d.ago(0)}, ${linked ? w.d.ago(0) : 'null'})`, [randomUUID(), id, body, status])
      return { id, person, email: linked ? person.email : email }
    }
    const meeting = async (s, day, body = 'lodge') => (await w.ok(s.session, 'createMeeting', body, { day, start: '19:00', end: '22:00' })).id
    const BY = '2030-12-31' // before every meeting here (2031), after today
    const dinner = { replyBy: BY, business: 'Minutes. Ballot.', diningOffered: true, diningDetails: 'Three courses', diningPrice: 3250 }
    const reply = (id, over = {}) => ({ attending: 'yes', dining: 'yes', guests: 1, guestNote: 'Bro. Guest', ...over })

    test('only the Secretary prepares and sends; the Director of Ceremonies, a Steward who edits the calendar and an outsider are refused, and so is the other body', async () => {
      const id = await meeting(S, '2031-02-01')
      for (const who of [D, T, outsider, null]) {
        const s = who?.session ?? null
        assert.equal(await w.refused(s, 'saveSummons', id, dinner), 'FORBIDDEN')
        assert.equal(await w.refused(s, 'sendSummons', id), 'FORBIDDEN')
        assert.equal(await w.refused(s, 'getSummons', id), 'FORBIDDEN')
      }
      assert.equal(await w.refused(CH.session, 'saveSummons', id, dinner), 'NOT_FOUND', 'a chapter Scribe has nothing to do with a lodge meeting')
      assert.equal(await w.refused(S.session, 'saveSummons', '00000000-0000-4000-8000-000000000000', dinner), 'NOT_FOUND')
      assert.equal(await w.ok(S.session, 'saveSummons', id, dinner), 'saved')
      assert.equal((await w.ok(S.session, 'getSummons', id)).diningPrice, 3250)
      assert.equal(await w.ok(S.session, 'saveSummons', id, dinner), 'unchanged')
      const rows = await w.d.q("select changes from audit_entries where record_id = ? and action = 'meeting.summons.saved'", [id])
      assert.ok(!JSON.stringify(rows).includes('Minutes') && !JSON.stringify(rows).includes('courses'), 'the history names fields, never the text')
    })

    test('a bad price, a price without a dinner and a summons for a cancelled meeting', async () => {
      const id = await meeting(S, '2031-02-08')
      for (const price of [-1, 12.5, '1e3', 10 ** 9]) assert.equal(await w.refused(S.session, 'saveSummons', id, { ...dinner, diningPrice: price }), 'BAD_INPUT', String(price))
      assert.equal(await w.ok(S.session, 'saveSummons', id, { replyBy: BY, business: 'x', diningOffered: false, diningPrice: 500, diningDetails: 'ignored' }), 'saved')
      const view = await w.ok(S.session, 'getSummons', id)
      assert.equal(view.diningPrice, null); assert.equal(view.diningDetails, null)
      const m = await w.ok(S.session, 'getMeeting', id)
      await w.ok(S.session, 'setMeetingStatus', id, 'cancelled', m.version)
      assert.equal(await w.refused(S.session, 'saveSummons', id, dinner), 'CLOSED')
      assert.equal(await w.refused(S.session, 'sendSummons', id), 'CLOSED')
    })

    test('sending queues one job for each member of the body who has an address, none for the chapter, resigned or erased, and pressing it again sends nothing twice', async () => {
      const id = await meeting(S, '2031-03-01')
      assert.equal(await w.refused(S.session, 'sendSummons', id), 'NO_SUMMONS')
      await w.ok(S.session, 'saveSummons', id, dinner)
      const a = await member('lodge', { linked: true }), b = await member('lodge'), c = await member('lodge', { email: '' }), gone = await member('lodge', { status: 'resigned' }), other = await member('chapter')
      await w.d.q('update people set email = null where id = ?', [c.id])
      const before_ = (await w.d.q("select count(*) as n from jobs where kind = 'summons.mail'"))[0].n
      const sent = await w.ok(S.session, 'sendSummons', id)
      assert.ok(sent.queued >= 2 && sent.noAddress >= 1, JSON.stringify(sent))
      const queued = Number((await w.d.q("select count(*) as n from jobs where kind = 'summons.mail'"))[0].n) - Number(before_)
      assert.equal(queued, sent.queued)
      const again = await w.ok(S.session, 'sendSummons', id)
      assert.equal(again.queued, 0, 'nobody is sent it twice')
      for (const m of [gone, other]) assert.equal((await w.d.q('select 1 as n from meeting_recipients where meeting_id = ? and person_id = ?', [id, m.id])).length, 0)
      await w.run()
      assert.equal(w.smtp.sentTo(a.email), 1); assert.equal(w.smtp.sentTo(b.email), 1)
      assert.equal(w.smtp.sentTo(other.email), 0, 'a member of the chapter is not written to about a lodge meeting')
      const token = w.linkFor(a.email, 'reply')
      assert.match(token, /^[0-9a-f]{64}$/)
      const rows = await w.d.q('select token_hash from meeting_recipients where meeting_id = ? and person_id = ?', [id, a.id])
      assert.notEqual(rows[0].token_hash, token); assert.equal(rows[0].token_hash.length, 64)
      assert.ok(!JSON.stringify(await w.d.q("select payload from jobs where kind = 'summons.mail'")).includes(token), 'the token is not in the jobs table')
      assert.ok(!JSON.stringify(await w.d.q('select changes from audit_entries')).includes(token), 'nor in the history')
    })

    test('the reply link records a reply and signs nobody in; opening it changes nothing; a second reply replaces the first; the dinner needs an answer', async () => {
      const id = await meeting(S, '2031-04-01')
      await w.ok(S.session, 'saveSummons', id, dinner)
      const m = await member('lodge', { linked: true })
      await w.ok(S.session, 'sendSummons', id); await w.run()
      const token = w.linkFor(m.email, 'reply')
      const page = await w.ok(null, 'replyLinkFor', token)
      assert.equal(page.id, id); assert.equal(page.reply, null)
      assert.equal((await w.d.q('select count(*) as n from meeting_replies where meeting_id = ?', [id]))[0].n.toString(), '0', 'opening changes nothing')
      assert.equal(await w.refused(null, 'replyByLink', token, { attending: 'yes' }), 'BAD_INPUT', 'a dinner is offered: silence about it is not a no')
      const sessions = (await w.d.q('select count(*) as n from sessions')).at(0).n.toString()
      assert.equal(await w.ok(null, 'replyByLink', token, reply(id)), 'saved')
      assert.equal((await w.d.q('select count(*) as n from sessions')).at(0).n.toString(), sessions, 'no sign-in')
      assert.equal(await w.ok(null, 'replyByLink', token, reply(id, { attending: 'no' })), 'saved')
      const rows = await w.d.q('select attending, dining, guests, via from meeting_replies where meeting_id = ? and person_id = ?', [id, m.id])
      assert.equal(rows.length, 1); assert.equal(rows[0].attending, 'no'); assert.equal(Number(rows[0].guests), 0); assert.equal(rows[0].via, 'link')
      assert.equal(await w.refused(null, 'replyLinkFor', 'f'.repeat(64)), 'REPLY_LINK'); assert.equal(await w.refused(null, 'replyByLink', 'nonsense', reply(id)), 'REPLY_LINK'); assert.equal(await w.refused(null, 'replyByLink', 'f'.repeat(64), reply(id)), 'REPLY_LINK')
      const entries = await w.d.q("select changes, actor_kind from audit_entries where action = 'meeting.reply' and record_id = ?", [id])
      assert.equal(entries.length, 2); assert.ok(!JSON.stringify(entries).includes(token) && !JSON.stringify(entries).includes('Bro. Guest'))
      assert.equal(entries[0].actor_kind, 'reply-link')
    })

    test('the link stops working when the meeting is over, cancelled, or the person is no longer a member; another meeting\'s link never answers this one', async () => {
      const id = await meeting(S, '2031-05-01'), other = await meeting(S, '2031-05-08')
      for (const x of [id, other]) await w.ok(S.session, 'saveSummons', x, { replyBy: BY, business: 'x', diningOffered: false })
      const m = await member('lodge', { linked: true })
      for (const x of [id, other]) await w.ok(S.session, 'sendSummons', x)
      await w.run()
      const tokens = (await w.d.q('select meeting_id, token_hash from meeting_recipients where person_id = ?', [m.id])).length
      assert.equal(tokens, 2)
      const link = w.linkFor(m.email, 'reply') // the newest mail: the link of `other`
      assert.equal(await w.ok(null, 'replyByLink', link, { attending: 'yes' }), 'saved')
      assert.equal((await w.d.q('select count(*) as n from meeting_replies where meeting_id = ? and person_id = ?', [other, m.id]))[0].n.toString(), '1')
      assert.equal((await w.d.q('select count(*) as n from meeting_replies where meeting_id = ? and person_id = ?', [id, m.id]))[0].n.toString(), '0', 'the link answers only its own meeting')
      await w.d.q('update memberships set current_status = ? where person_id = ?', ['resigned', m.id])
      assert.equal(await w.refused(null, 'replyByLink', link, { attending: 'no' }), 'REPLY_LINK', 'a member who resigned cannot change it')
      await w.d.q('update memberships set current_status = ? where person_id = ?', ['active', m.id])
      await w.d.q(`update meetings set status = 'cancelled' where id = ?`, [other])
      assert.equal(await w.refused(null, 'replyByLink', link, { attending: 'no' }), 'REPLY_LINK')
      assert.equal(await w.refused(null, 'replyLinkFor', link), 'REPLY_LINK')
      await w.d.q(`update meetings set status = 'planned', ends_at = ${w.d.ago(60)}, starts_at = ${w.d.ago(7200)} where id = ?`, [other])
      assert.equal(await w.refused(null, 'replyByLink', link, { attending: 'no' }), 'REPLY_LINK', 'over')
    })

    test('a member replies in the members\' area, sees only their own body\'s meetings, and a member of the chapter cannot answer a lodge summons', async () => {
      const id = await meeting(S, '2031-06-01'), unsent = await meeting(S, '2031-06-08'), chapterId = await meeting(CH, '2031-06-02', 'chapter')
      await w.ok(S.session, 'saveSummons', id, dinner); await w.ok(S.session, 'saveSummons', unsent, dinner); await w.ok(CH.session, 'saveSummons', chapterId, dinner)
      const m = await member('lodge', { linked: true }), c = await member('chapter', { linked: true })
      await w.ok(S.session, 'sendSummons', id); await w.ok(CH.session, 'sendSummons', chapterId)
      const list = await w.ok(m.person.session, 'myMeetings', 'lodge')
      assert.ok(list.some((x) => x.id === id) && !list.some((x) => x.id === unsent || x.id === chapterId), 'sent and the body\'s own only')
      assert.equal(await w.refused(m.person.session, 'myMeetings', 'chapter'), 'FORBIDDEN')
      assert.equal(await w.refused(outsider.session, 'myMeetings', 'lodge'), 'FORBIDDEN')
      assert.equal(await w.refused(c.person.session, 'replyInApp', id, reply(id)), 'FORBIDDEN', 'a member of the chapter only')
      assert.equal(await w.refused(outsider.session, 'replyInApp', id, reply(id)), 'FORBIDDEN')
      assert.equal(await w.refused(m.person.session, 'replyInApp', '00000000-0000-4000-8000-000000000000', reply(id)), 'FORBIDDEN')
      assert.equal(await w.refused(m.person.session, 'replyInApp', unsent, reply(id)), 'NOT_FOUND', 'not sent yet')
      assert.equal(await w.ok(m.person.session, 'replyInApp', id, reply(id, { guests: 3 })), 'saved')
      assert.equal((await w.ok(m.person.session, 'myMeetings', 'lodge')).find((x) => x.id === id).reply.guests, 3)
      assert.equal((await w.d.q('select via from meeting_replies where meeting_id = ?', [id]))[0].via, 'app')
    })

    test('the Secretary and the Director of Ceremonies see the replies and the dinner numbers; a Steward and the chapter do not', async () => {
      const id = await meeting(S, '2031-07-01')
      await w.ok(S.session, 'saveSummons', id, dinner)
      const a = await member('lodge', { linked: true, last: 'Zorbin' }), b = await member('lodge', { linked: true }), _c = await member('lodge', { linked: true })
      await w.ok(S.session, 'sendSummons', id)
      await w.ok(a.person.session, 'replyInApp', id, reply(id, { guests: 2 }))
      await w.ok(b.person.session, 'replyInApp', id, { attending: 'no' })
      for (const who of [S, D]) {
        const r = await w.ok(who.session, 'repliesOf', id)
        assert.equal(r.numbers.attending, 1); assert.equal(r.numbers.notAttending, 1); assert.equal(r.numbers.dining, 3); assert.equal(r.numbers.guests, 2)
        assert.equal(r.numbers.noReply, r.numbers.asked - 2); assert.equal(r.rows.length, 2); assert.ok(r.noReply.length >= 1)
        assert.ok(r.rows.every((x) => x.name.includes('Ann Member') || x.name.includes('Ann Zorbin')), JSON.stringify(r.rows))
      }
      for (const who of [T, outsider, null]) assert.equal(await w.refused(who?.session ?? null, 'repliesOf', id), 'FORBIDDEN')
      assert.equal(await w.refused(CH.session, 'repliesOf', id), 'NOT_FOUND')
      await w.d.q(`update memberships set erased_at = ${w.d.ago(0)}, linked_at = null where person_id = ? and body = 'lodge'`, [a.id])
      assert.ok((await w.ok(S.session, 'repliesOf', id)).rows.some((x) => /^Former member #[0-9a-f]{8}$/.test(x.name)), 'an erased member is shown as Former member')
      assert.ok(!JSON.stringify(await w.ok(S.session, 'repliesOf', id)).includes('Zorbin'), 'no real name of the erased person')
    })

    test('attendance: only after the meeting begins, only by the Secretary or the Director of Ceremonies, members of this body and named visitors, replaced as a whole, counts only in the history', async () => {
      const id = await meeting(S, '2031-08-01')
      const a = await member('lodge'), b = await member('lodge'), other = await member('chapter')
      const attendance = { present: [a.id, b.id], visitors: [{ name: 'W.Bro. J. Smith', lodge: 'Lodge of Peace No. 7' }] }
      assert.equal(await w.refused(S.session, 'recordAttendance', id, attendance), 'NOT_STARTED')
      await w.d.q(`update meetings set starts_at = ${w.d.ago(7200)}, ends_at = ${w.d.ago(60)} where id = ?`, [id])
      for (const who of [T, outsider, null]) assert.equal(await w.refused(who?.session ?? null, 'recordAttendance', id, attendance), 'FORBIDDEN')
      assert.equal(await w.refused(CH.session, 'recordAttendance', id, attendance), 'NOT_FOUND')
      assert.equal(await w.refused(S.session, 'recordAttendance', id, { present: [other.id] }), 'BAD_INPUT', 'a member of the other body was not at this meeting as a member')
      assert.equal(await w.refused(S.session, 'recordAttendance', id, { present: [randomUUID()] }), 'BAD_INPUT')
      assert.equal(await w.refused(S.session, 'recordAttendance', id, { visitors: [{ name: '' }] }), 'BAD_INPUT')
      assert.equal(await w.refused(S.session, 'recordAttendance', id, { present: 'x' }), 'BAD_INPUT')
      assert.equal((await w.d.q('select count(*) as n from meeting_attendance where meeting_id = ?', [id]))[0].n.toString(), '0', 'refusals wrote nothing')
      assert.equal(await w.ok(D.session, 'recordAttendance', id, attendance), 'saved')
      let roll = await w.ok(S.session, 'attendanceOf', id)
      assert.equal(roll.recorded, true); assert.equal(roll.roll.filter((r) => r.present).length, 2); assert.deepEqual(roll.visitors, [{ name: 'W.Bro. J. Smith', lodge: 'Lodge of Peace No. 7' }])
      assert.equal(await w.ok(S.session, 'recordAttendance', id, { present: [a.id, a.id] }), 'saved', 'the same person twice is once')
      roll = await w.ok(S.session, 'attendanceOf', id)
      assert.equal(roll.roll.filter((r) => r.present).length, 1); assert.deepEqual(roll.visitors, [], 'the second list replaced the first')
      const rows = await w.d.q("select changes from audit_entries where action = 'meeting.attendance.recorded' and record_id = ?", [id])
      assert.equal(rows.length, 2); assert.ok(!JSON.stringify(rows).includes('Smith') && !JSON.stringify(rows).includes('Peace'), 'the history holds counts, never the names')
      const cancelled = await meeting(S, '2031-08-08')
      await w.d.q(`update meetings set starts_at = ${w.d.ago(7200)}, ends_at = ${w.d.ago(60)}, status = 'cancelled' where id = ?`, [cancelled])
      assert.equal(await w.refused(S.session, 'recordAttendance', cancelled, { present: [] }), 'CLOSED')
    })

    test('a member who resigns loses the reply link and the page behind it, and comes back with it', async () => {
      const id = await meeting(S, '2031-10-01')
      await w.ok(S.session, 'saveSummons', id, dinner)
      const m = await member('lodge', { linked: true }), keep = await member('lodge', { linked: true })
      await w.ok(S.session, 'sendSummons', id); await w.run()
      const link = w.linkFor(m.email, 'reply'), other = w.linkFor(keep.email, 'reply')
      await w.ok(null, 'replyByLink', link, reply(id)); await w.ok(null, 'replyByLink', other, reply(id))
      await w.d.q(`update meetings set starts_at = ${w.d.ago(7200)} where id = ?`, [id])
      await w.ok(S.session, 'recordAttendance', id, { present: [m.id] })
      await w.d.q(`update memberships set current_status = 'resigned' where person_id = ?`, [keep.id])
      await w.d.q(`update meetings set starts_at = ${w.d.ago(-86400)} where id = ?`, [id])
      assert.equal(await w.refused(null, 'replyLinkFor', other), 'REPLY_LINK', 'a resigned member reads nothing')
      await w.d.q(`update memberships set current_status = 'active' where person_id = ?`, [keep.id])
      assert.equal((await w.ok(null, 'replyLinkFor', other)).id, id, 'back in good standing, the same link works')
    })

    test('Send again retries a send that failed or is uncertain with a new job and a new link, and includes a member who came back after resigning', async () => {
      const id = await meeting(S, '2031-11-01')
      await w.ok(S.session, 'saveSummons', id, dinner)
      const a = await member('lodge', { linked: true }), b = await member('lodge', { linked: true })
      await w.ok(S.session, 'sendSummons', id)
      const key = w.postgres ? "'summons.mail:' || id || ':1'" : "concat('summons.mail:', id, ':1')"
      await w.d.q(`update jobs set status = 'uncertain' where idempotency_key in (select ${key} from meeting_recipients where person_id = ?)`, [a.id])
      const again = await w.ok(S.session, 'sendSummons', id)
      assert.equal(again.retried, 1, JSON.stringify(again))
      assert.equal(Number((await w.d.q('select send_seq from meeting_recipients where meeting_id = ? and person_id = ?', [id, a.id]))[0].send_seq), 2)
      assert.equal((await w.ok(S.session, 'sendSummons', id)).retried, 0, 'the new job is queued: not again')
      await w.run()
      assert.equal(w.smtp.sentTo(a.email), 1, 'one email, from the new job'); assert.equal(w.smtp.sentTo(b.email), 1)
      await w.d.q(`update memberships set current_status = 'resigned' where person_id = ?`, [b.id])
      await w.d.q('delete from meeting_recipients where person_id = ?', [b.id]) // what ending the membership through changeStatus does (tested in members-erase-database)
      await w.d.q(`update memberships set current_status = 'active' where person_id = ?`, [b.id])
      assert.equal((await w.ok(S.session, 'sendSummons', id)).queued, 1, 'the member who came back is sent it again')
      await w.run()
      assert.equal(w.smtp.sentTo(b.email), 2)
    })

    test('the date to reply by: needed to send, today or later, before the meeting; replies close after it; officers may still record one; a meeting moved earlier needs a new date', async () => {
      const id = await meeting(S, '2031-12-05')
      assert.equal(await w.refused(S.session, 'saveSummons', id, { ...dinner, replyBy: '2020-01-01' }), 'REPLY_BY', 'past')
      assert.equal(await w.refused(S.session, 'saveSummons', id, { ...dinner, replyBy: '2031-12-05' }), 'REPLY_BY', 'the meeting day ends after the meeting starts')
      assert.equal(await w.refused(S.session, 'saveSummons', id, { ...dinner, replyBy: 'tomorrow' }), 'BAD_INPUT')
      await w.ok(S.session, 'saveSummons', id, { ...dinner, replyBy: undefined })
      assert.equal(await w.refused(S.session, 'sendSummons', id), 'NO_REPLY_BY')
      assert.equal(await w.ok(S.session, 'saveSummons', id, { ...dinner, replyBy: '2031-12-04' }), 'saved')
      assert.equal((await w.ok(S.session, 'getSummons', id)).replyBy.slice(0, 10) >= '2031-12-04', true, 'the end of that day in London, as an instant')
      const m = await member('lodge', { linked: true })
      await w.ok(S.session, 'sendSummons', id); await w.run()
      assert.ok(w.smtp.messages.find((x) => x.to.includes(m.email)).body.includes('Please reply by'))
      const token = w.linkFor(m.email, 'reply')
      await w.d.q(`update meeting_summons set reply_by = ${w.d.ago(60)} where meeting_id = ?`, [id])
      assert.equal(await w.refused(null, 'replyByLink', token, reply(id)), 'REPLIES_CLOSED')
      assert.equal(await w.refused(m.person.session, 'replyInApp', id, reply(id)), 'REPLIES_CLOSED')
      const page = await w.ok(null, 'replyLinkFor', token)
      assert.equal(page.closed, true); assert.ok(page.replyBy)
      assert.equal((await w.d.q('select count(*) as n from meeting_replies where meeting_id = ?', [id]))[0].n.toString(), '0')
      for (const who of [T, outsider, null, CH]) assert.ok(['FORBIDDEN', 'NOT_FOUND'].includes(await w.refused(who?.session ?? null, 'recordReplyFor', id, m.id, reply(id))))
      assert.equal(await w.ok(D.session, 'recordReplyFor', id, m.id, reply(id)), 'saved', 'the Director of Ceremonies records it')
      const row = (await w.d.q('select via, attending from meeting_replies where meeting_id = ? and person_id = ?', [id, m.id]))[0]
      assert.deepEqual([row.via, row.attending], ['office', 'yes'])
      assert.equal(await w.refused(D.session, 'recordReplyFor', id, randomUUID(), reply(id)), 'NOT_FOUND', 'not a member of this body')
      assert.equal((await w.d.q("select actor_kind from audit_entries where action = 'meeting.reply' and record_id = ?", [id])).length, 1)
      // a meeting moved earlier than the date needs a new date before any resend
      await w.d.q(`update meeting_summons set reply_by = ${w.d.ago(-86400 * 3000)} where meeting_id = ?`, [id])
      await w.d.q(`update meetings set starts_at = ${w.d.ago(-86400 * 2000)}, ends_at = ${w.d.ago(-86400 * 2000 - 3600)} where id = ?`, [id])
      assert.equal(await w.refused(S.session, 'sendSummons', id), 'NO_REPLY_BY')
    })

    test('changing a sent summons emails everyone it went to once, with a new link and their reply; a double save and an unchanged save send nothing more', async () => {
      const id = await meeting(S, '2031-12-12')
      await w.ok(S.session, 'saveSummons', id, dinner)
      const a = await member('lodge', { linked: true }), b = await member('lodge', { linked: true })
      await w.ok(S.session, 'sendSummons', id); await w.run()
      const first = w.linkFor(a.email, 'reply')
      await w.ok(null, 'replyByLink', first, reply(id, { guests: 2 }))
      const sent = () => w.smtp.sentTo(a.email)
      assert.equal(sent(), 1)
      assert.equal(await w.ok(S.session, 'saveSummons', id, dinner), 'unchanged'); await w.run(); assert.equal(sent(), 1, 'unchanged: nothing sent')
      assert.equal(await w.ok(S.session, 'saveSummons', id, { ...dinner, business: 'A new item' }), 'saved')
      assert.equal(await w.ok(S.session, 'saveSummons', id, { ...dinner, business: 'A new item' }), 'unchanged', 'a double save is one change')
      await w.run()
      assert.equal(sent(), 2); assert.equal(w.smtp.sentTo(b.email), 2)
      const mail = [...w.smtp.messages].reverse().find((x) => x.to.includes(a.email))
      assert.match(mail.body, /^Subject: Summons changed/m); assert.ok(mail.body.includes('The summons has changed') && mail.body.includes('A new item') && mail.body.includes('Your reply so far: you will come and dine, with 2 guests'))
      const second = w.linkFor(a.email, 'reply')
      assert.notEqual(second, first)
      assert.equal(await w.refused(null, 'replyLinkFor', first), 'REPLY_LINK', 'the old link is replaced')
      assert.equal((await w.ok(null, 'replyLinkFor', second)).reply.guests, 2)
      assert.ok(!JSON.stringify(await w.d.q('select payload from jobs')).includes(second), 'the new token is not in the jobs table')
      // a member not sent the summons (no address then) is not written to by a change
      const late = await member('lodge', { linked: true })
      assert.equal(await w.ok(S.session, 'saveSummons', id, { ...dinner, business: 'Another' }), 'saved'); await w.run()
      assert.equal(w.smtp.sentTo(late.email), 0); assert.equal(sent(), 3)
    })

    test('two replies at once from one member end as one row', async () => {
      const id = await meeting(S, '2031-09-01')
      await w.ok(S.session, 'saveSummons', id, dinner)
      const m = await member('lodge', { linked: true })
      await w.ok(S.session, 'sendSummons', id)
      const results = await Promise.all([1, 2, 3, 4].map((i) => w.call(i % 2, m.person.session, 'replyInApp', id, reply(id, { guests: i }))))
      assert.ok(results.every((r) => r.ok || ['CHANGED'].includes(r.error.code)), JSON.stringify(results))
      assert.equal((await w.d.q('select count(*) as n from meeting_replies where meeting_id = ? and person_id = ?', [id, m.id]))[0].n.toString(), '1')
    })

    // The door sheet (issue 159): written, not run.
    test('the door sheet: names only for the Tyler, the Secretary and the Director of Ceremonies; a Steward, the other body and an outsider are refused; no contacts, no price, a cancelled meeting is closed', async () => {
      const id = await meeting(S, '2031-10-01')
      await w.ok(S.session, 'saveSummons', id, dinner)
      const a = await member('lodge', { linked: true, last: 'Aaronson' }), b = await member('lodge', { linked: true, last: 'Bellamy' }), _c = await member('lodge', { linked: true, last: 'Cooper' })
      await w.ok(S.session, 'sendSummons', id)
      await w.ok(a.person.session, 'replyInApp', id, reply(id, { guests: 2, guestNote: 'Bro. Visitor' }))
      await w.ok(b.person.session, 'replyInApp', id, { attending: 'no' })
      for (const who of [Y, S, D]) {
        const sheet = await w.ok(who.session, 'doorSheetOf', id)
        assert.equal(sheet.expected.length, 1); assert.match(sheet.expected[0].name, /Aaronson/)
        assert.equal(sheet.guests, 2); assert.equal(sheet.dining, 3)
        assert.equal(sheet.apologies.length, 1); assert.match(sheet.apologies[0], /Bellamy/)
        assert.ok(sheet.noReply.some((x) => x.includes('Cooper')))
        const text = JSON.stringify(sheet)
        assert.ok(!text.includes('@') && !text.includes('3250') && !text.includes('Minutes') && !text.includes('courses'), 'no address, price or business on the sheet')
      }
      for (const who of [T, outsider, null]) assert.equal(await w.refused(who?.session ?? null, 'doorSheetOf', id), 'FORBIDDEN', 'a Steward has meetings.edit only')
      assert.equal(await w.refused(CD.session, 'doorSheetOf', id), 'NOT_FOUND', 'a chapter door officer sees nothing of a lodge meeting')
      assert.equal(await w.refused(Y.session, 'doorSheetOf', '00000000-0000-4000-8000-000000000000'), 'NOT_FOUND')
      assert.equal((await w.d.q("select count(*) as n from audit_entries where action like 'meeting.door%'"))[0].n.toString(), '0', 'reading changes nothing')
      assert.ok(!(await w.ok(Y.session, 'doorSheetOf', id)).visitors.length)
      const bytes = await w.ok(Y.session, 'doorPdfOf', id)
      assert.ok(JSON.stringify(bytes).length > 100)
      const m = await w.ok(S.session, 'getMeeting', id)
      await w.ok(S.session, 'setMeetingStatus', id, 'cancelled', m.version)
      assert.equal(await w.refused(Y.session, 'doorSheetOf', id), 'CLOSED')
    })
  })
}
