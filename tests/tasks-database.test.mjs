// Office tasks and the reading side of an office's page (issue 74) on a built release and a real database: the services through the page's own forms (as a
// browser without JavaScript posts them), what each kind of seat may see and do, forged ids, two people at once, and the history's cursor.
// Needs TEST_DATABASES (see tests/database.test.mjs). Each server gets a database of its own, and the file belongs in the CI job that gives each server a
// runner of its own, because the races hold locks. Written without a database to run it on here: every assertion carries a message that names the case.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { startApp } from './support/app.mjs'
import { connect, sleep } from './support/backups.mjs'
import { ADMIN_OFFICE, browser, makeAdministrator, ownDatabase, recover } from './support/sign-in.mjs'
import { alone } from './support/one-poller.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('tasks tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const unique = (() => { let n = 0; return (who = 'person') => `${who}${++n}-${Math.random().toString(36).slice(2, 7)}@example.org` })()
const plain = (text) => text.replaceAll('<!-- -->', '').replaceAll('&#x27;', "'").replaceAll('&amp;', '&')
const ADDED = /The task was added/, DONE = /marked done/, REOPENED = /was reopened/, SAVED = /The task was saved/, ASSIGNED = /The person was assigned/
const REFUSED = /You may not do this/, MISSING = /does not exist in this office/, CHANGED = /Someone else changed/, BAD = /check what you entered/

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`

  describe(`office tasks on ${where}`, { concurrency: 1 }, () => {
    let d, app, A
    const people = new Map()
    const count = async (sql, values = []) => Number((await d.q(`select count(*) as n from ${sql}`, values))[0].n)
    const officeId = async (name) => (await d.q('select id from offices where name = ?', [name]))[0]?.id
    const userId = async (email) => (await d.q('select id from users where email = ?', [email]))[0]?.id
    const task = async (title) => (await d.q('select * from office_tasks where title = ?', [title]))[0]
    const person = async (email = unique()) => { const b = browser(app); await recover(app, b, email); people.set(email, b); return { email, b } }
    const send = async (b, url, label, fields = {}, options = {}) => plain((await b.submit(url, `>${label}</button>`, fields, { refusal: true, ...options })).text)
    const page = async (b, url) => plain((await b.get(url)).text)
    const assign = (b, office, email, capacity = 'holder') => send(b, `/offices/${office}`, 'Assign', { email, capacity, seat: 1 })
    const add = (b, office, title, extra = {}, options = {}) => send(b, `/offices/${office}`, 'Add the task', { office, title, ...extra }, options)
    const shows = (text, title) => text.includes(`<strong>${title}</strong>`)
    // The version in the form of one task, found the way the browser helper finds a form: the part of the page that holds the button.
    const version = (text, title) => text.split('<form').find((f) => f.includes(`>Save: ${title}</button>`)).match(/name="version" value="([^"]+)"/)[1]
    const makeOffice = async (name, { seats = 1, holder = ['tasks.manage'], deputy = [] } = {}) => {
      assert.match(await send(people.get(A), '/offices', 'Add the office', { name, seats: String(seats) }), /The office was created/)
      const id = await officeId(name)
      if (holder.length) assert.match(await send(people.get(A), `/offices/${id}?tab=permissions`, 'Save the holder permissions', { capacity: 'holder', permission: holder }), /saved/)
      if (deputy.length) assert.match(await send(people.get(A), `/offices/${id}?tab=permissions`, 'Save the deputy permissions', { capacity: 'deputy', permission: deputy }), /saved/)
      return id
    }
    // The database says how many requests are waiting for a lock; a lock on the office row is held while the requests start and queue behind it.
    const waiting = async () => d.postgres
      ? Number((await d.q("select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'"))[0].n)
      : Number((await d.q("select count(*) as n from information_schema.innodb_trx t join information_schema.processlist p on p.id = t.trx_mysql_thread_id where t.trx_state = 'LOCK WAIT' and p.db = database()"))[0].n)
    // 150 ms, not less: see waitFor in offices.test.mjs.
    const waitFor = async (n) => { if (await alone(async () => { for (let i = 0; i < 130; i++) { if ((await waiting()) >= n) return true; await sleep(150) } return false })) return; throw new Error(`fewer than ${n} requests are waiting for the lock`) }
    async function holding(office, during) {
      const c = await connect(d.database)
      let n = 0
      const run = (sql, values = []) => { n = 0; return c.query(d.postgres ? sql.replace(/\?/g, () => `$${++n}`) : sql, values) }
      await run('begin')
      const started = []
      try {
        await run('select id from offices where id = ? for update', [office])
        await during(started, run)
      } finally { await run('commit'); await c.end() }
      return Promise.all(started)
    }

    let one, two, stewards, deputyOffice, plainOffice, extra
    let q, p // the holders of One and Two
    let s1, s2 // the two holders of the Stewards

    before(async () => {
      d = await ownDatabase(server, 'tasks')
      app = await startApp({ database: d.database })
      assert.equal((await app.act(1)).status, 200, 'the database changes are applied')
      A = unique('admin')
      await makeAdministrator(d, A)
      people.set(A, (await person(A)).b)
      one = await makeOffice('Task One'); two = await makeOffice('Task Two'); stewards = await makeOffice('Task Stewards', { seats: 2 })
      deputyOffice = await makeOffice('Task Deputy'); plainOffice = await makeOffice('Task Plain', { holder: [] }); extra = await makeOffice('Task Extra')
      q = await person(); p = await person()
      assert.match(await assign(people.get(A), one, q.email), ASSIGNED)
      assert.match(await assign(people.get(A), two, p.email), ASSIGNED)
    })
    after(async () => { await app?.stop(); await d?.drop() })

    test('a holder adds, edits, completes and reopens a task; who did each thing is kept; the history holds no title and no note', async () => {
      assert.match(await add(q.b, one, 'Secret title xyz', { notes: 'secret note abc', due: '2027-03-12' }), ADDED)
      let row = await task('Secret title xyz')
      assert.equal(row.created_by, await userId(q.email), 'the person who added it')
      assert.equal(row.created_by_office, one, 'the office it was added in')
      assert.equal(row.office_id, one)
      assert.equal(row.status, 'open')
      let text = await page(q.b, `/offices/${one}`)
      assert.ok(shows(text, 'Secret title xyz'), 'listed')
      assert.match(text, /Due 12 Mar 2027/, 'the due day is a calendar day whatever the time zone')
      assert.match(await send(q.b, `/offices/${one}`, 'Mark done: Secret title xyz', { office: one, task: row.id }), DONE)
      row = await task('Secret title xyz')
      assert.equal(row.status, 'done'); assert.equal(row.completed_by, await userId(q.email)); assert.ok(row.completed_at)
      text = await page(q.b, `/offices/${one}`)
      assert.match(text, /Done on /)
      assert.match(await send(q.b, `/offices/${one}`, 'Reopen: Secret title xyz', { office: one, task: row.id }), REOPENED)
      row = await task('Secret title xyz')
      assert.equal(row.status, 'open'); assert.equal(row.completed_by, null); assert.equal(row.completed_at, null)
      const v = version(await page(q.b, `/offices/${one}`), 'Secret title xyz')
      assert.match(await send(q.b, `/offices/${one}`, 'Save: Secret title xyz', { office: one, task: row.id, version: v, title: 'Secret title two', notes: '', due: '' }), SAVED)
      assert.match(await send(q.b, `/offices/${one}`, 'Save: Secret title two', { office: one, task: row.id, version: version(await page(q.b, `/offices/${one}`), 'Secret title two'), title: 'Secret title two', notes: '', due: '' }), /Nothing was different/)
      assert.equal((await task('Secret title two')).due_at, null, 'the date was taken off')

      const entries = await d.q('select * from audit_entries where record_id = ? order by created_at, id', [row.id])
      assert.deepEqual(entries.map((e) => e.action).sort(), ['task.added', 'task.completed', 'task.edited', 'task.reopened'], 'one entry per change, none for the change that changed nothing')
      for (const e of entries) {
        assert.equal(e.actor_id, await userId(q.email), 'who did it'); assert.equal(e.office_id, one, 'the office they acted in'); assert.equal(e.subject_office_id, one, 'the office it is about')
        assert.equal(e.result, 'success'); assert.equal(e.record_type, 'office_task')
        assert.doesNotMatch(JSON.stringify(e), /secret/i, 'neither title nor note is in the history')
      }
      assert.equal(await count("office_tasks where office_id = ?", [one]), 1)
    })

    test('titles, notes and dates are limited text: nothing else is stored', async () => {
      const before = await count('office_tasks')
      for (const fields of [{ title: '' }, { title: '   ' }, { title: 'x'.repeat(201) }, { title: 'bell\u0007' }, { title: 'ok', notes: 'n'.repeat(2001) }, { title: 'ok', notes: 'a\u0007b' }, { title: 'ok', due: '2027-02-30' }, { title: 'ok', due: '12/03/2027' }, { title: 'ok', due: '1999-01-01' }]) {
        assert.match(await add(q.b, one, fields.title, fields), BAD, JSON.stringify(fields).slice(0, 60))
      }
      assert.equal(await count('office_tasks'), before, 'nothing was stored')
      assert.match(await add(q.b, one, 'x'.repeat(200), { notes: 'line one\r\nline two\tend' }), ADDED, 'the limits are inclusive, and notes may have lines')
      assert.equal((await task('x'.repeat(200))).notes, 'line one\nline two\tend')
      assert.match(await add(q.b, one, '  two   words  '), ADDED)
      assert.ok(await task('two words'), 'blanks are tidied')
    })

    test('a task of another office, by a forged id, is not found and not changed; a post for another office is refused', async () => {
      assert.match(await add(p.b, two, 'Two task'), ADDED)
      assert.match(await add(p.b, two, 'Two done'), ADDED)
      assert.match(await send(p.b, `/offices/${two}`, 'Mark done: Two done', { office: two, task: (await task('Two done')).id }), DONE)
      const mine = await task('Two task'), theirs = await task('Secret title two')
      const snapshot = async () => JSON.stringify(await d.q('select id, title, notes, status, completed_by, updated_at from office_tasks order by id'))
      const before = await snapshot(), entries = await count('audit_entries')
      // The office is the person's own, the task is not.
      assert.match(await send(p.b, `/offices/${two}`, 'Mark done: Two task', { office: two, task: theirs.id }), MISSING)
      assert.match(await send(p.b, `/offices/${two}`, 'Reopen: Two done', { office: two, task: theirs.id }), MISSING)
      assert.match(await send(p.b, `/offices/${two}`, 'Save: Two task', { office: two, task: theirs.id, version: '2027-01-01T00:00:00.000Z', title: 'taken', notes: '', due: '' }), MISSING)
      // The task is the person's own, the office is not.
      assert.match(await send(p.b, `/offices/${two}`, 'Mark done: Two task', { office: one, task: mine.id }), REFUSED)
      assert.match(await send(p.b, `/offices/${two}`, 'Mark done: Two task', { office: one, task: theirs.id }), REFUSED)
      assert.match(await add(p.b, two, 'forged', { office: one }), REFUSED)
      // Not an id at all.
      assert.match(await send(p.b, `/offices/${two}`, 'Mark done: Two task', { office: two, task: "x' or '1'='1" }), MISSING)
      assert.match(await send(p.b, `/offices/${two}`, 'Mark done: Two task', { office: 'not-a-uuid', task: mine.id }), MISSING)
      assert.equal(await snapshot(), before, 'no task changed')
      assert.equal(await count('audit_entries'), entries, 'and nothing was recorded')
      assert.equal(await count("office_tasks where title = 'forged'"), 0)
    })

    test('an Administrator who does not hold an office sees its page and nothing of its tasks, and cannot add one', async () => {
      const a = people.get(A)
      const text = await page(a, `/offices/${one}`)
      assert.match(text, /<h1>Task One<\/h1>/, 'the administration page is still theirs')
      assert.match(text, /Tasks and history belong to the office/)
      assert.ok(!shows(text, 'Secret title two') && !text.includes('>Add the task</button>'), 'no task, no form')
      const before = await count('office_tasks')
      assert.match(await add(a, ADMIN_OFFICE, 'forged by administrator', { office: one }), REFUSED, 'the Administrator office is no way into another office')
      assert.equal(await count('office_tasks'), before)
      assert.match(await add(a, ADMIN_OFFICE, 'Administrator task'), ADDED, 'but its own office is theirs')
      assert.equal((await task('Administrator task')).office_id, ADMIN_OFFICE)
    })

    test('a holder opens the page of their own office and of no other; a stranger and a signed-out visitor open none', async () => {
      assert.match(await page(q.b, `/offices/${one}`), /<h1>Task One<\/h1>/)
      assert.match(await page(q.b, `/offices/${two}`), /Sign in first/, 'not their office')
      assert.match(await page(q.b, `/offices/${randomUUID()}`), /Sign in first/, 'an id that is nobody\'s tells them nothing')
      assert.match(await page(browser(app), `/offices/${one}`), /Sign in first/)
      const stranger = await person()
      assert.match(await page(stranger.b, `/offices/${one}`), /Sign in first/)
      assert.match(await page(people.get(A), `/offices/${randomUUID()}`), /There is no such office/)
      assert.match(await page(people.get(A), '/offices/not-an-id'), /There is no such office/)
    })

    test('a former holder is refused at once and the new holder sees the same tasks', async () => {
      const a = people.get(A), old = await person(), next = await person()
      assert.match(await assign(a, extra, old.email), ASSIGNED)
      assert.match(await add(old.b, extra, 'Kept for the next holder'), ADDED)
      const before = await task('Kept for the next holder')
      assert.match(await send(a, `/offices/${extra}`, `End the assignment of ${old.email}`), /The assignment was ended/)
      assert.match(await assign(a, extra, next.email), ASSIGNED)
      // The session is still alive: only the assignment ended. The form is taken from the new holder's page, as the old holder's own page no longer has one.
      assert.match(await page(old.b, `/offices/${extra}`), /Sign in first/, 'the page, at once')
      assert.match(await add(old.b, extra, 'too late', {}, { from: next.b }), REFUSED, 'the action, at once')
      assert.match(await send(old.b, `/offices/${extra}`, 'Mark done: Kept for the next holder', { office: extra, task: before.id }, { from: next.b }), REFUSED)
      assert.equal(await count("office_tasks where title = 'too late'"), 0)
      assert.equal((await task('Kept for the next holder')).status, 'open')
      const text = await page(next.b, `/offices/${extra}`)
      assert.ok(shows(text, 'Kept for the next holder'), 'the new holder sees the same task')
      const after = await task('Kept for the next holder')
      assert.equal(after.id, before.id, 'the same row'); assert.equal(after.created_by, await userId(old.email), 'still the person who added it'); assert.equal(after.office_id, extra)
      assert.match(await send(next.b, `/offices/${extra}`, 'Mark done: Kept for the next holder', { office: extra, task: before.id }), DONE)
      assert.equal((await task('Kept for the next holder')).completed_by, await userId(next.email), 'who did it is the one who did it')
      assert.equal((await task('Kept for the next holder')).created_by, await userId(old.email), 'and the first is not rewritten')
    })

    test('a deputy has only what the deputy\'s set gives; a holder whose set lacks tasks has none', async () => {
      const a = people.get(A), holder = await person(), deputy = await person()
      assert.match(await assign(a, deputyOffice, holder.email), ASSIGNED)
      assert.match(await assign(a, deputyOffice, deputy.email, 'deputy'), ASSIGNED)
      assert.match(await add(holder.b, deputyOffice, 'Holder task'), ADDED)
      const text = await page(deputy.b, `/offices/${deputyOffice}`)
      assert.match(text, /<h1>Task Deputy<\/h1>/, 'a deputy opens the office\'s page')
      assert.ok(!shows(text, 'Holder task') && !text.includes('>Add the task</button>') && !text.includes('id="of-tasks"'), 'no tasks without the right')
      assert.ok(!text.includes('History of this office') && !text.includes(holder.email), 'no history and no addresses for a deputy')
      const mine = await task('Holder task')
      assert.match(await add(deputy.b, deputyOffice, 'by deputy', {}, { from: holder.b }), REFUSED)
      assert.match(await send(deputy.b, `/offices/${deputyOffice}`, 'Mark done: Holder task', { office: deputyOffice, task: mine.id }, { from: holder.b }), REFUSED)
      assert.equal(await count("office_tasks where title = 'by deputy'"), 0)
      // The holder sees the history and the address; the deputy's set is then given the right and no more.
      const holderText = await page(holder.b, `/offices/${deputyOffice}?tab=history`)
      assert.match(holderText, /History of this office/); assert.ok(holderText.includes(holder.email))
      assert.match(await send(a, `/offices/${deputyOffice}?tab=permissions`, 'Save the deputy permissions', { capacity: 'deputy', permission: ['tasks.manage'] }), /saved/)
      assert.match(await add(deputy.b, deputyOffice, 'by deputy'), ADDED, 'at once')
      const after = await page(deputy.b, `/offices/${deputyOffice}`)
      assert.ok(shows(after, 'Holder task') && !after.includes('History of this office'), 'tasks, still no history')
      assert.match(await send(a, `/offices/${deputyOffice}?tab=permissions`, 'Save the holder permissions', { capacity: 'holder', permission: ['settings.view'] }), /saved/)
      assert.match(await add(holder.b, deputyOffice, 'holder without the right', {}, { from: deputy.b }), REFUSED, 'taking the right away acts at once')
      assert.ok(!(await page(holder.b, `/offices/${deputyOffice}`)).includes('>Add the task</button>'))
      assert.equal(await count("office_tasks where title = 'holder without the right'"), 0)
    })

    test('two holders marking one task done at once: one wins and the other is told; two editing from one version: the second is told', async () => {
      const a = people.get(A)
      s1 = await person(); s2 = await person()
      assert.match(await assign(a, stewards, s1.email), ASSIGNED)
      assert.match(await send(a, `/offices/${stewards}`, 'Assign', { email: s2.email, capacity: 'holder', seat: 2 }), ASSIGNED)
      assert.match(await add(s1.b, stewards, 'Race'), ADDED)
      const row = await task('Race')
      const answers = await holding(stewards, async (started) => {
        started.push(send(s1.b, `/offices/${stewards}`, 'Mark done: Race', { office: stewards, task: row.id }), send(s2.b, `/offices/${stewards}`, 'Mark done: Race', { office: stewards, task: row.id }))
        await waitFor(2)
      })
      assert.equal(answers.filter((t) => DONE.test(t)).length, 1, answers.map((t) => t.slice(-300)).join(' | '))
      assert.match(answers.find((t) => !DONE.test(t)), CHANGED)
      assert.equal(await count("audit_entries where action = 'task.completed' and record_id = ?", [row.id]), 1, 'one entry, for the one change')
      assert.match(await send(s1.b, `/offices/${stewards}`, 'Reopen: Race', { office: stewards, task: row.id }), REOPENED)
      // Two forms made from the same version.
      const seen = version(await page(s1.b, `/offices/${stewards}`), 'Race')
      assert.equal(version(await page(s2.b, `/offices/${stewards}`), 'Race'), seen)
      assert.match(await send(s1.b, `/offices/${stewards}`, 'Save: Race', { office: stewards, task: row.id, version: seen, title: 'Race by one', notes: '', due: '' }), SAVED)
      assert.match(await send(s2.b, `/offices/${stewards}`, 'Save: Race by one', { office: stewards, task: row.id, version: seen, title: 'Race by two', notes: 'x', due: '' }), CHANGED)
      assert.equal((await task('Race by one')).notes, null, 'the first change is still there')
      assert.equal(await count("office_tasks where title = 'Race by two'"), 0, 'the second wrote nothing')
      assert.match(await send(s2.b, `/offices/${stewards}`, 'Save: Race by one', { office: stewards, task: row.id, version: version(await page(s2.b, `/offices/${stewards}`), 'Race by one'), title: 'Race by two', notes: 'x', due: '' }), SAVED, 'from what is there now it works')
    })

    test('a right taken away while the request waits for the office lock is refused by the second check', async () => {
      const a = people.get(A), lockrace = await makeOffice('Task Lockrace'), h = await person()
      assert.match(await assign(a, lockrace, h.email), ASSIGNED)
      assert.match(await add(h.b, lockrace, 'Before'), ADDED)
      const answers = await holding(lockrace, async (started, run) => {
        started.push(add(h.b, lockrace, 'While waiting'))
        await waitFor(1) // the first check has passed: the request is in the queue for the office row
        await run('delete from office_permissions where office_id = ? and capacity = ? and permission = ?', [lockrace, 'holder', 'tasks.manage'])
      })
      assert.match(answers[0], REFUSED)
      assert.equal(await count("office_tasks where title = 'While waiting'"), 0, 'nothing was written')
    })

    test('the pilot secret, a signed-out visitor and a person with no office get nothing from the page or the actions', async () => {
      const pilotBrowser = browser(app, { pilotHeader: true }), nobody = await person(), out = browser(app)
      const target = await task('Secret title two')
      assert.match(await page(pilotBrowser, `/offices/${one}`), /Sign in first/)
      for (const who of [pilotBrowser, nobody.b, out]) {
        assert.match(await add(who, one, 'by nobody', {}, { from: q.b }), REFUSED)
        assert.match(await send(who, `/offices/${one}`, 'Mark done: Secret title two', { office: one, task: target.id }, { from: q.b }), REFUSED)
        assert.match(await send(who, `/offices/${one}`, 'Save: Secret title two', { office: one, task: target.id, version: 'x', title: 'by nobody', notes: '', due: '' }, { from: q.b }), REFUSED)
      }
      assert.equal(await count("office_tasks where title = 'by nobody'"), 0)
      assert.equal((await task('Secret title two')).status, 'open')
    })

    test('a field sent twice counts once, the first; a line break is one character at the limit of the notes', async () => {
      const before = await count("office_tasks where office_id = ?", [two])
      assert.match(await add(q.b, one, 'x', { office: [one, two], title: ['First of two', 'Second of two'] }), ADDED)
      assert.ok(await task('First of two')); assert.equal(await count("office_tasks where title = 'Second of two'"), 0)
      assert.equal(await count("office_tasks where office_id = ?", [two]), before, 'the first office field counted, not the second')
      assert.match(await add(q.b, one, 'x', { office: [two, one], title: 'Forged by order' }), REFUSED, 'the first office field is the one judged')
      assert.equal(await count("office_tasks where title = 'Forged by order'"), 0)
      const limit = 'abc\r\n'.repeat(499) + 'abcd' // 2000 characters once the line breaks count one each
      assert.match(await add(q.b, one, 'Notes at the limit', { notes: limit }), ADDED)
      assert.equal((await task('Notes at the limit')).notes.length, 2000)
      assert.match(await add(q.b, one, 'Notes over the limit', { notes: limit + 'e' }), BAD)
      assert.equal(await count("office_tasks where title = 'Notes over the limit'"), 0)
    })

    test('a stale complete or reopen after somebody edited works on what is there now, and every change makes a later version', async () => {
      const a = people.get(A), stale = await makeOffice('Task Stale', { seats: 2 }), u1 = await person(), u2 = await person()
      assert.match(await assign(a, stale, u1.email), ASSIGNED)
      assert.match(await send(a, `/offices/${stale}`, 'Assign', { email: u2.email, capacity: 'holder', seat: 2 }), ASSIGNED)
      assert.match(await add(u1.b, stale, 'Stale'), ADDED)
      const id = (await task('Stale')).id
      const stamps = [(await task('Stale')).updated_at.getTime()]
      const next = async (title) => { const t = (await task(title)).updated_at.getTime(); assert.ok(t > stamps.at(-1), 'the version always grows'); stamps.push(t) }
      const seen = version(await page(u1.b, `/offices/${stale}`), 'Stale')
      assert.match(await send(u2.b, `/offices/${stale}`, 'Save: Stale', { office: stale, task: id, version: seen, title: 'Stale edited', notes: 'by two', due: '' }), SAVED)
      await next('Stale edited')
      assert.match(await send(u1.b, `/offices/${stale}`, 'Mark done: Stale edited', { office: stale, task: id }), DONE, 'complete does not depend on the version')
      await next('Stale edited')
      assert.deepEqual([(await task('Stale edited')).notes, (await task('Stale edited')).completed_by], ['by two', await userId(u1.email)], 'the edit is still there')
      assert.match(await send(u2.b, `/offices/${stale}`, 'Save: Stale edited', { office: stale, task: id, version: version(await page(u2.b, `/offices/${stale}`), 'Stale edited'), title: 'Stale edited again', notes: 'by two', due: '' }), SAVED)
      await next('Stale edited again')
      assert.match(await send(u1.b, `/offices/${stale}`, 'Reopen: Stale edited again', { office: stale, task: id }), REOPENED)
      await next('Stale edited again')
      assert.equal((await task('Stale edited again')).status, 'open')
      assert.match(await send(u1.b, `/offices/${stale}`, 'Save: Stale edited again', { office: stale, task: id, version: seen, title: 'from the old form', notes: '', due: '' }), CHANGED, 'the form of before all this is stale')
      assert.match(await send(u1.b, `/offices/${stale}`, 'Save: Stale edited again', { office: stale, task: id, version: seen, title: 'from the old form', notes: 'kept words', due: '' }), /What you wrote was: “from the old form”/, 'what was typed is said back')
      assert.equal(await count("office_tasks where title = 'from the old form'"), 0)
    })

    test('an archived office refuses every change', async () => {
      const a = people.get(A), spare = await makeOffice('Task Spare')
      assert.match(await assign(a, spare, s1.email), ASSIGNED)
      assert.match(await add(s1.b, spare, 'Spare task'), ADDED)
      const raced = await task('Race by two')
      // Archiving needs an empty office, so a copy made by hand is what has holders and an archive date at once.
      await d.q(`update offices set archived_at = ${d.ago(0)} where id = ?`, [stewards])
      const text = await page(s1.b, `/offices/${stewards}`)
      assert.match(text, /archived/); assert.ok(shows(text, 'Race by two'), 'the task is listed') // it is open, so a form would be Mark done
      assert.ok(!text.includes('>Add the task</button>') && !text.includes('>Mark done: ') && !text.includes('>Reopen: ') && !text.includes('>Save: '), 'no form of any kind')
      const before = await count('audit_entries')
      // Forms from a page that has them, posted for the archived office.
      assert.match(await add(s1.b, spare, 'into the archive', { office: stewards }), /archived/)
      assert.match(await send(s1.b, `/offices/${spare}`, 'Mark done: Spare task', { office: stewards, task: raced.id }), /archived/)
      assert.match(await send(s1.b, `/offices/${spare}`, 'Save: Spare task', { office: stewards, task: raced.id, version: '2027-01-01T00:00:00.000Z', title: 'renamed', notes: '', due: '' }), /archived/)
      assert.equal(await count("office_tasks where title in ('into the archive', 'renamed')"), 0)
      assert.equal((await task('Race by two')).status, raced.status, 'unchanged')
      assert.equal(await count('audit_entries'), before, 'nothing recorded for a refusal')
    })

    test('the page reads, newest first, 20 at a time, by a cursor that belongs to its office', async () => {
      const a = people.get(A), h = await person(), auditor = await person()
      const history = await makeOffice('History Office')
      assert.match(await assign(a, history, h.email), ASSIGNED)
      const auditOffice = await makeOffice('Audit Only', { holder: ['audit.view'] })
      assert.match(await assign(a, auditOffice, auditor.email), ASSIGNED)
      // 45 entries about this office, three at a time with the same time (the id breaks the tie), and 5 about another office.
      // One statement for each three, so that the three have the same time and a page boundary can fall inside them.
      for (let g = 0; g < 15; g++) {
        const rows = [0, 1, 2].map(() => `(?, 'person', 'Seed', ?, 'office', ?, 'success', ${d.ago(1000 - g)}, ?)`).join(', ')
        const values = [0, 1, 2].flatMap((k) => [randomUUID(), `seed.${String(g * 3 + k).padStart(2, '0')}`, history, history])
        await d.q(`insert into audit_entries (id, actor_kind, actor_name, action, record_type, record_id, result, created_at, subject_office_id) values ${rows}`, values)
      }
      for (let i = 0; i < 5; i++) {
        await d.q(`insert into audit_entries (id, actor_kind, actor_name, action, record_type, record_id, result, created_at, subject_office_id) values (?, 'person', 'Seed', ?, 'office', ?, 'success', ${d.ago(1000 - i)}, ?)`, [randomUUID(), `foreign.${i}`, two, two])
      }
      const expected = (await d.q('select action from audit_entries where subject_office_id = ? order by created_at desc, id desc', [history])).map((r) => r.action)
      assert.ok(expected.length >= 45 + 3, 'and the real entries: created, its permissions, the holder')
      const actions = (text) => [...text.matchAll(/data-action="([^"]+)"/g)].map((m) => m[1])
      const seen = []
      let url = `/offices/${history}?tab=history`, pages = 0
      while (url) {
        const text = await page(h.b, url)
        const found = actions(text)
        assert.ok(found.length <= 20, 'at most 20 on a page')
        seen.push(...found)
        assert.ok(!text.includes('foreign.'), 'nothing of another office')
        if (pages++ > 0) assert.match(text, /Back to the newest/)
        url = text.match(/href="(\/offices\/[^"?]+\?history=[^"#]+)"/)?.[1]
        assert.ok(pages <= 4, 'it ends')
      }
      assert.equal(pages, Math.ceil(expected.length / 20), 'a page for every 20')
      assert.deepEqual(seen, expected, 'every entry once, newest first, ties kept in order')
      // The cursor of this office, used on another: the other office's own newest entries, never this one's.
      const cursor = (await page(h.b, `/offices/${history}?tab=history`)).match(/\?history=([^"#]+)"/)[1]
      const forged = await page(p.b, `/offices/${two}?history=${cursor}`)
      assert.match(forged, /History of this office/); assert.ok(!forged.includes('seed.'), 'nothing of the first office')
      // Without the check of the office the cursor would be a position in Two's own list, and the newest entries would be missing: the page must be its first page.
      assert.deepEqual(actions(forged), actions(await page(p.b, `/offices/${two}?tab=history`)), 'a cursor of another office is no cursor')
      assert.ok(actions(forged).includes('foreign.4'), 'its own newest entries')
      assert.ok(actions(forged).includes('task.added'), 'and the newest of all')
      assert.ok(!(await page(h.b, `/offices/${history}?history=not-a-cursor`)).includes('Sign in first'), 'a garbage cursor is the first page')
      assert.ok(actions(await page(h.b, `/offices/${history}?history=not-a-cursor`)).length > 0)
      // Somebody who may read history in general (audit.view) reads it without the tasks or the addresses; a person with neither reads nothing.
      const read = await page(auditor.b, `/offices/${history}?tab=history`)
      assert.ok(actions(read).length > 0 && !read.includes('id="of-tasks"'), 'the history, and no tasks')
      assert.match(await page(auditor.b, `/offices/${history}?history=${cursor}`), /History of this office/)
      const stranger = await person()
      assert.match(await page(stranger.b, `/offices/${history}?history=${cursor}`), /Sign in first/)
    })

    test('past and open handovers are shown to the office, and their addresses only to its holder', async () => {
      const a = people.get(A), holder = await person(), deputy = await person(), gone = await person()
      assert.match(await assign(a, plainOffice, gone.email), ASSIGNED)
      const leaving = await d.q('select id from office_assignments where office_id = ? and active_marker = 1', [plainOffice])
      assert.match(await send(a, `/offices/${plainOffice}`, `End the assignment of ${gone.email}`), /ended/)
      assert.match(await assign(a, plainOffice, holder.email), ASSIGNED)
      assert.match(await assign(a, plainOffice, deputy.email, 'deputy'), ASSIGNED)
      await d.q(`insert into office_transfers (id, office_id, outgoing_assignment_id, incoming_email, status, open_marker, created_by, created_at, updated_at, completed_at) values (?, ?, ?, ?, 'completed', null, ?, ${d.ago(90)}, ${d.ago(60)}, ${d.ago(60)})`, [randomUUID(), plainOffice, leaving[0].id, holder.email, await userId(A)])
      const open = randomUUID()
      await d.q(`insert into office_transfers (id, office_id, incoming_email, status, open_marker, created_by, created_at, updated_at) values (?, ?, ?, 'draft', 1, ?, ${d.ago(5)}, ${d.ago(5)})`, [open, plainOffice, unique('next'), await userId(A)])
      const text = await page(holder.b, `/offices/${plainOffice}`)
      assert.match(text, /Past handovers/); assert.ok(text.includes(`${gone.email} to ${holder.email}`), 'who left and who joined')
      assert.doesNotMatch(text, /Draft: nothing has been sent/, 'a draft does not exist for the holder: it is shown when it is sent'); assert.ok(!text.includes(open), 'and its id is nowhere on the page')
      assert.doesNotMatch(await page(holder.b, `/offices/${plainOffice}`), /A handover is open/)
      // The history of the office, for the present holder: a handover that was never sent leaves nothing there, a cancelled draft stays hidden, a sent one shows.
      const mark = unique('draftmark')
      const itemId = randomUUID(), groupId = randomUUID()
      await d.q('update office_transfers set group_id = ? where id = ?', [groupId, open])
      await d.q('insert into handover_items (id, transfer_id, title, required, sort_order) values (?, ?, ?, ?, 1)', [itemId, open, mark, true])
      const entry = (action, type, id, ago) => d.q(`insert into audit_entries (id, actor_kind, actor_name, subject_office_id, action, record_type, record_id, changes, result, created_at) values (?, 'person', ?, ?, ?, ?, ?, ?, 'success', ${d.ago(ago)})`, [randomUUID(), mark, plainOffice, action, type, id, JSON.stringify({ incoming: { from: null, to: mark } })])
      await entry('transfer.created', 'office_transfer', open, 5); await entry('handover.item.done', 'handover_item', itemId, 4); await entry('transfer.group.added', 'transfer_group', groupId, 4)
      const seenBy = async (who) => (await page(who.b ?? who, `/offices/${plainOffice}`)) + (await page(who.b ?? who, `/offices/${plainOffice}?history=${Buffer.from(JSON.stringify([plainOffice, Date.now() + 1000, 'ffffffff-ffff-4fff-8fff-ffffffffffff'])).toString('base64url')}`))
      assert.ok(!(await seenBy(holder)).includes(mark), 'the holder sees nothing of a draft in the history: no address, no entry')
      assert.ok((await seenBy(a)).includes(mark), 'the Administrator sees it')
      await d.q("update office_transfers set status = 'cancelled', open_marker = null where id = ?", [open])
      assert.ok(!(await seenBy(holder)).includes(mark), 'cancelled as a draft it stays hidden')
      await entry('transfer.submitted', 'office_transfer', open, 3)
      assert.ok((await seenBy(holder)).includes(mark), 'once it was sent, all of it is there, as before')
      await d.q("update office_transfers set status = 'draft', open_marker = 1 where id = ?", [open])
      await d.q("delete from audit_entries where record_id = ? and action = 'transfer.submitted'", [open])
      const managerText = await page(a, `/offices/${plainOffice}`)
      assert.match(managerText, /Draft: nothing has been sent/, 'the Administrator sees it'); assert.ok(managerText.includes(`href="/handovers/${open}"`), 'and the link goes to /handovers/<id>')
      assert.match(text, /Tasks and history belong to the office/)
      assert.ok(!text.includes('id="of-tasks"'), 'this holder\'s set has no tasks')
      const seen = await page(deputy.b, `/offices/${plainOffice}`)
      assert.match(seen, /Past handovers/); assert.ok(!seen.includes(gone.email) && !seen.includes(holder.email), 'no address for a deputy')
      assert.doesNotMatch(seen, /Draft: nothing has been sent/)
      assert.ok(!seen.includes('The new holder will be'))
    })

    test('every change has its history entry, and none of them holds a title or a note', async () => {
      assert.equal(await count("audit_entries where action = 'task.added'"), await count('office_tasks'), 'one entry for each task added')
      assert.equal(await count("audit_entries where action like 'task.%' and (subject_office_id is null or office_id is null or actor_id is null)"), 0)
      const text = JSON.stringify(await d.q("select changes, action, record_id, actor_name from audit_entries where action like 'task.%'"))
      const rows = await d.q('select title, notes from office_tasks')
      assert.ok(rows.length > 10)
      for (const { title, notes } of rows) {
        if (title.length >= 4) assert.ok(!text.includes(JSON.stringify(title).slice(1, -1)), `title ${title.slice(0, 30)} is not in the history`)
        if (notes && notes.length >= 5) assert.ok(!text.includes(JSON.stringify(notes).slice(1, -1).slice(0, 40)), 'a note is not in the history')
      }
    })
  })
}
