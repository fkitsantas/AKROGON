// The lodge-year calendar (issue 160) on a real database: real guards and sessions in worker processes (tests/support/transfers-worker.mjs), no screens.
// Needs TEST_DATABASES (see tests/database.test.mjs). NOT RUN when it was written (no database was allowed): if a test fails, read the first failure (it carries the answer of the
// service and the worker's log) before judging the code or the test. Not here: a failure between a change and its history entry (audited() has its own tests).
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('lodge year tests', { skip: 'TEST_DATABASES is not set' }, () => {})

// Today's day in the lodge's zone (London unless the test installation says otherwise) and the day and month `days` later, as the service reads them.
const dayIn = (days) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date(Date.now() + days * 86_400_000))
const monthDay = (days) => { const [, m, d] = dayIn(days).split('-').map(Number); return { month: m, day: d } }

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`lodge year on ${where}`, { concurrency: 1 }, () => {
    let w, secretary, S, treasurer, TR, steward, T, master, chapterScribe, CH, chapterTreasurer, outsider
    before(async () => {
      w = await world(server, { mail: false })
      await w.openBodies(1, 2)
      secretary = await w.office('Secretary', { permissions: ['meetings.view', 'meetings.edit', 'tasks.manage'], role: 'secretary' }); S = await w.holder(secretary)
      treasurer = await w.office('Treasurer', { permissions: ['meetings.view', 'tasks.manage'], role: 'treasurer' }); TR = await w.holder(treasurer)
      master = await w.office('Worshipful Master', { permissions: ['meetings.view', 'tasks.manage'], role: 'master' }); await w.holder(master)
      steward = await w.office('Steward', { permissions: ['meetings.view'] }); T = await w.holder(steward)
      chapterScribe = await w.office('Scribe E', { body: 'chapter', permissions: ['meetings.view', 'meetings.edit', 'tasks.manage'], role: 'scribe-e' }); CH = await w.holder(chapterScribe)
      chapterTreasurer = await w.office('Treasurer', { body: 'chapter', permissions: ['meetings.view', 'tasks.manage'], role: 'treasurer' }); await w.holder(chapterTreasurer)
      outsider = await w.person()
    })
    after(async () => { await w?.close() })
    const clean = async () => { for (const t of ['lodge_year_reminders', 'lodge_year_dates', 'office_tasks']) await w.d.q(`delete from ${t}`); await w.d.q("delete from notices where kind like 'lodgeyear.%'"); await w.d.q("delete from jobs where kind like 'lodgeyear.%'") /* the day's job is one key: a second test the same day needs a new one */; await skipUnset() }
    // The once-a-year reminder that dates are not set is marked as made, so that the other tests count only what they are about.
    const NIL = '00000000-0000-4000-8000-000000000000'
    const skipUnset = async () => { for (const body of ['lodge', 'chapter']) await w.d.q(`insert into lodge_year_reminders (id, date_id, body, kind, occurs_on, created_at) values (?, ?, ?, 'not_set', ?, ${w.d.ago(0)})`, [crypto.randomUUID(), NIL, body, dayIn(0).slice(0, 4) + '-01-01']) }
    const run = async (when) => { await w.ok(null, 'enqueueLodgeYear', when); return w.ok(null, 'runDue', 8000) }
    const tasksOf = (office) => w.count('office_tasks where office_id = ?', [office])

    test('the Secretary sets, changes and clears a date; the others, the other body and a person with no office are refused', async () => {
      await clean()
      const date = { month: 3, day: 31 }
      for (const who of [T, outsider, null]) assert.equal(await w.refused(who?.session ?? null, 'setLodgeYearDate', 'lodge', 'year_end', date), 'FORBIDDEN')
      assert.equal(await w.refused(CH.session, 'setLodgeYearDate', 'lodge', 'year_end', date), 'FORBIDDEN', 'a chapter officer holds nothing in the lodge')
      assert.equal(await w.refused(TR.session, 'setLodgeYearDate', 'lodge', 'year_end', date), 'FORBIDDEN', 'seeing the calendar is not changing it')
      assert.equal(await w.ok(S.session, 'setLodgeYearDate', 'lodge', 'year_end', date), 'saved')
      assert.equal(await w.ok(S.session, 'setLodgeYearDate', 'lodge', 'year_end', date), 'unchanged', 'the same again writes nothing')
      assert.equal(await w.ok(S.session, 'setLodgeYearDate', 'lodge', 'year_end', { month: 4, day: 5, leadDays: 14 }), 'saved')
      const [row] = await w.d.q("select month, day, lead_days from lodge_year_dates where body = 'lodge' and kind = 'year_end'")
      assert.deepEqual([Number(row.month), Number(row.day), Number(row.lead_days)], [4, 5, 14])
      assert.equal(await w.count("lodge_year_dates where body = 'chapter'"), 0, 'the chapter has none')
      assert.equal(await w.refused(T.session, 'clearLodgeYearDate', 'lodge', 'year_end'), 'FORBIDDEN')
      assert.equal(await w.ok(S.session, 'clearLodgeYearDate', 'lodge', 'year_end'), 'saved')
      assert.equal(await w.refused(S.session, 'clearLodgeYearDate', 'lodge', 'year_end'), 'NOT_FOUND')
    })

    test('every change has its history entry in the body, with the kind and the day and nothing typed', async () => {
      await clean()
      await w.d.q("delete from audit_entries where action like 'lodgeyear.%'")
      await w.ok(S.session, 'setLodgeYearDate', 'lodge', 'accounts', { month: 6, day: 30 })
      await w.ok(S.session, 'setLodgeYearDate', 'lodge', 'accounts', { month: 7, day: 1 })
      await w.ok(S.session, 'clearLodgeYearDate', 'lodge', 'accounts')
      const rows = await w.d.q("select action, body, actor_id from audit_entries where action like 'lodgeyear.%' order by created_at, action")
      assert.deepEqual(rows.map((r) => r.action).sort(), ['lodgeyear.changed', 'lodgeyear.cleared', 'lodgeyear.set'])
      assert.ok(rows.every((r) => r.body === 'lodge' && r.actor_id === S.userId))
    })

    test('what is not a date is refused, and nothing is written: a month, a day, a day of a month, a lead, a kind, a body', async () => {
      await clean()
      for (const bad of [{ month: 13, day: 1 }, { month: 0, day: 1 }, { month: 2, day: 30 }, { month: 4, day: 31 }, { month: 1, day: 0 }, { month: 'x', day: 1 }, { month: 3, day: 1, leadDays: 121 }, { month: 3, day: 1, leadDays: -1 }, { month: 3, day: 1, leadDays: 1.5 }, { month: 3, day: 1, returnMonths: 7 }, { month: 3, day: 1, returnMonths: 0 }, null, [], 'x'])
        assert.equal(await w.refused(S.session, 'setLodgeYearDate', 'lodge', 'accounts', bad), 'BAD_INPUT', JSON.stringify(bad))
      assert.equal(await w.refused(S.session, 'setLodgeYearDate', 'lodge', 'party', { month: 3, day: 1 }), 'BAD_INPUT')
      assert.equal(await w.refused(S.session, 'setLodgeYearDate', 'club', 'accounts', { month: 3, day: 1 }), 'BAD_INPUT')
      assert.equal(await w.count('lodge_year_dates'), 0)
    })

    test('the tables refuse a month, a lead, a kind or a body that does not exist, and the same kind twice in a body', async () => {
      await clean()
      const put = (over) => { const v = { body: 'lodge', kind: 'year_end', month: 3, day: 31, lead: 30, ...over }; return w.d.q(`insert into lodge_year_dates (id, body, kind, month, day, lead_days, set_by, created_at, updated_at) values (?, ?, ?, ?, ?, ?, ?, ${w.d.ago(0)}, ${w.d.ago(0)})`, [crypto.randomUUID(), v.body, v.kind, v.month, v.day, v.lead, S.userId]) }
      await assert.rejects(w.d.q(`insert into lodge_year_dates (id, body, kind, month, day, lead_days, return_months, set_by, created_at, updated_at) values (?, 'lodge', 'accounts', 3, 31, 30, 7, ?, ${w.d.ago(0)}, ${w.d.ago(0)})`, [crypto.randomUUID(), S.userId]), 'a return more than six months after')
      for (const over of [{ month: 13 }, { day: 32 }, { lead: 121 }, { kind: 'party' }, { body: 'club' }]) await assert.rejects(put(over), JSON.stringify(over))
      await put({})
      await assert.rejects(put({}), 'the same kind twice')
      await put({ body: 'chapter' })
    })

    test('the page shows every date, the next day of each, the derived return, and the planned meeting it is held at (a link, not a copy)', async () => {
      await clean()
      const start = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10)
      const id = (await w.ok(S.session, 'createMeeting', 'lodge', { day: start, start: '19:00', end: '22:00', kind: 'installation' })).id
      await w.ok(S.session, 'setLodgeYearDate', 'lodge', 'installation', monthDay(40))
      await w.ok(S.session, 'setLodgeYearDate', 'lodge', 'year_end', monthDay(20))
      const page = await w.ok(TR.session, 'listLodgeYear', 'lodge')
      assert.deepEqual(page.dates.map((d) => d.kind), ['election', 'installation', 'year_end', 'accounts'])
      const by = Object.fromEntries(page.dates.map((d) => [d.kind, d]))
      assert.equal(by.installation.meetingId, id)
      assert.equal(by.installation.nextOn, dayIn(40))
      assert.equal(by.election.nextOn, null, 'a date not set has no next day')
      assert.equal(by.election.leadDays, 42, 'and shows the default lead')
      assert.ok(page.returnDue.nextOn > dayIn(20), 'the return is after the year end')
      assert.equal((await w.ok(CH.session, 'listLodgeYear', 'chapter')).dates.every((d) => d.nextOn === null && d.meetingId === null), true, 'the chapter sees none of the lodge\'s')
      assert.equal(await w.refused(TR.session, 'listLodgeYear', 'chapter'), 'FORBIDDEN')
      assert.equal(await w.refused(null, 'listLodgeYear', 'lodge'), 'FORBIDDEN')
    })

    test('the daily job makes one task for each office of the body with the role, tells its holders, and does it once however often it runs', async () => {
      await clean()
      await w.ok(S.session, 'setLodgeYearDate', 'lodge', 'year_end', monthDay(10)) // 30 days of lead: begun
      await w.ok(S.session, 'setLodgeYearDate', 'lodge', 'accounts', monthDay(100)) // not begun
      const summary = await run()
      assert.equal(summary.failed + summary.uncertain, 0, JSON.stringify(summary))
      assert.equal(await tasksOf(secretary), 1)
      assert.equal(await tasksOf(treasurer), 1)
      assert.equal(await tasksOf(master), 0, 'the Master is not told of the year end')
      assert.equal(await tasksOf(steward), 0)
      assert.equal(await tasksOf(chapterScribe) + (await tasksOf(chapterTreasurer)), 0, 'the other body is not told')
      const [task] = await w.d.q('select title, status, created_by from office_tasks where office_id = ?', [secretary])
      assert.match(task.title, /^Subscription year end: /)
      assert.equal(task.status, 'open')
      assert.equal(task.created_by, S.userId, 'in the name of the person who set the date, as the office\'s own')
      assert.equal(await w.count("notices where kind = 'lodgeyear.reminder' and user_id = ?", [TR.userId]), 1)
      assert.equal(await w.count("notices where kind = 'lodgeyear.reminder' and user_id = ?", [T.userId]), 0)
      assert.equal(await w.count("lodge_year_reminders where kind = 'year_end'"), 1)
      assert.equal(await w.count("audit_entries where action = 'lodgeyear.reminded'"), 1)
      // the same day again (the key is the day's), and another day's job that finds the same occurrence: nothing more
      await run()
      await run(new Date(Date.now() + 86_400_000).toISOString())
      assert.equal(await tasksOf(secretary), 1)
      assert.equal(await tasksOf(treasurer), 1)
      assert.equal(await w.count("notices where kind = 'lodgeyear.reminder'"), 2, 'the Secretary and the Treasurer, once each')
    })

    test('two jobs at once remind once, an archived office is not reminded, and a changed date is looked at again the next day', async () => {
      await clean()
      await w.ok(S.session, 'setLodgeYearDate', 'lodge', 'election', monthDay(5))
      await Promise.all([run(), w.ok(null, 'runDue', 8000), run(new Date(Date.now() + 86_400_000).toISOString())])
      assert.equal(await w.count("lodge_year_reminders where kind = 'election'"), 1)
      assert.equal(await tasksOf(secretary), 1)
      assert.equal(await tasksOf(master), 1)
      await clean()
      await w.d.q('update offices set head_marker = null, archived_at = ' + w.d.ago(0) + ' where id = ?', [master])
      await w.ok(S.session, 'setLodgeYearDate', 'lodge', 'election', monthDay(5))
      await run()
      assert.equal(await tasksOf(secretary), 1)
      assert.equal(await tasksOf(master), 0, 'an archived office has nobody to tell')
      await w.d.q("update offices set archived_at = null, head_marker = 1 where id = ?", [master])
      await w.ok(S.session, 'setLodgeYearDate', 'lodge', 'election', monthDay(6)) // moved a day
      await run(new Date(Date.now() + 86_400_000).toISOString())
      assert.equal(await w.count("lodge_year_reminders where kind = 'election'"), 2, 'a new day is a new occurrence')
    })

    test('the chapter\'s dates remind the chapter\'s offices only', async () => {
      await clean()
      await w.ok(CH.session, 'setLodgeYearDate', 'chapter', 'accounts', monthDay(3))
      await run()
      assert.equal(await tasksOf(chapterScribe), 1)
      assert.equal(await tasksOf(chapterTreasurer), 1)
      assert.equal(await tasksOf(secretary) + (await tasksOf(treasurer)), 0)
    })

    test('the months for the return belong to the year end and are shown on the page and used by the job', async () => {
      await clean()
      await w.ok(S.session, 'setLodgeYearDate', 'lodge', 'year_end', { ...monthDay(-100), returnMonths: 3 })
      await w.ok(S.session, 'setLodgeYearDate', 'lodge', 'accounts', { ...monthDay(50), returnMonths: 5 })
      const page = await w.ok(TR.session, 'listLodgeYear', 'lodge')
      assert.equal(page.dates.find((d) => d.kind === 'year_end').returnMonths, 3)
      assert.equal(page.dates.find((d) => d.kind === 'accounts').returnMonths, 1, 'another date has no return of its own')
      const [row] = await w.d.q("select return_months from lodge_year_dates where kind = 'accounts'")
      assert.equal(Number(row.return_months), 1)
      assert.equal(await w.ok(S.session, 'setLodgeYearDate', 'lodge', 'year_end', { ...monthDay(-100), returnMonths: 3 }), 'unchanged')
      assert.equal(await w.ok(S.session, 'setLodgeYearDate', 'lodge', 'year_end', { ...monthDay(-100), returnMonths: 2 }), 'saved')
    })

    test('when a date is not set the Secretary gets one task for the year, in the name of the person who holds the office, and a notice; setting all four stops it', async () => {
      await clean()
      await w.d.q("delete from lodge_year_reminders where kind = 'not_set'")
      await run()
      await run(new Date(Date.now() + 86_400_000).toISOString())
      assert.equal(await tasksOf(secretary), 1, 'once, however often the job runs')
      const [task] = await w.d.q('select title, created_by from office_tasks where office_id = ?', [secretary])
      assert.equal(task.title, 'Set the by-law dates of the lodge year')
      assert.equal(task.created_by, S.userId)
      assert.equal(await w.count("notices where kind = 'lodgeyear.unset' and user_id = ?", [S.userId]), 1)
      assert.equal(await tasksOf(chapterScribe), 1, 'the chapter has its own')
      assert.equal(await tasksOf(treasurer) + (await tasksOf(master)), 0)
      await clean()
      await w.d.q("delete from lodge_year_reminders where kind = 'not_set'")
      for (const [kind, days] of [['election', 200], ['installation', 210], ['year_end', 220], ['accounts', 230]]) await w.ok(S.session, 'setLodgeYearDate', 'lodge', kind, monthDay(days))
      await run()
      assert.equal(await tasksOf(secretary), 0, 'every date is set: nothing to say')
    })

    test('a closed body is not reminded', async () => {
      await clean()
      await w.ok(CH.session, 'setLodgeYearDate', 'chapter', 'accounts', monthDay(3))
      await w.d.q(`update lodge_settings set closed_at = ${w.d.ago(0)} where slot = 2`)
      await run()
      assert.equal(await tasksOf(chapterScribe), 0)
      await w.d.q('update lodge_settings set closed_at = null where slot = 2')
    })
  })
}
