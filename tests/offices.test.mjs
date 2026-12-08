// Offices (issue 63) on a built release and a real database: the services through the screens' own forms (as a browser without JavaScript posts
// them), the permissions that follow from active assignments, and the races. Needs TEST_DATABASES (see tests/database.test.mjs). Each server gets a
// database of its own, and the file belongs in the CI job that gives each server a runner of its own, because the races hold locks.
// The races hold the office row's lock from this file's own connection, wait until the requests are waiting for it (the database says so), and then let
// go: the order is certain, and nothing depends on how fast a request is.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { startApp } from './support/app.mjs'
import { connect, sleep } from './support/backups.mjs'
import { ADMIN_OFFICE, browser, makeAdministrator, ownDatabase, pilot, recover } from './support/sign-in.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('offices tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const unique = (() => { let n = 0; return (who = 'person') => `${who}${++n}-${Math.random().toString(36).slice(2, 7)}@example.org` })()
const plain = (text) => text.replaceAll('<!-- -->', '').replaceAll('&#x27;', "'").replaceAll('&amp;', '&')
const ENDED = /The assignment was ended/, ASSIGNED = /The person was assigned/

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`

  describe(`offices on ${where}`, { concurrency: 1 }, () => {
    let d, app, A, B
    const count = async (sql, values = []) => Number((await d.q(`select count(*) as n from ${sql}`, values))[0].n)
    const officeId = async (name) => (await d.q('select id from offices where name = ?', [name]))[0]?.id
    const people = new Map() // email -> browser
    // A person who is signed in (through the recovery file, which needs no mail server).
    const person = async (email = unique()) => { const b = browser(app); await recover(app, b, email); people.set(email, b); return { email, b } }
    const send = async (b, url, label, fields = {}) => plain((await b.submit(url, `>${label}</button>`, fields, { refusal: true })).text)
    const assign = (b, office, email, capacity = 'holder', seat = 1) => send(b, `/offices/${office}`, 'Assign', { email, capacity, seat })
    const endOf = async (email, office) => (await d.q('select a.id from office_assignments a join users u on u.id = a.user_id where u.email = ? and a.office_id = ? and a.active_marker = 1', [email, office]))[0]?.id
    const activeHolders = (office) => count("office_assignments where office_id = ? and capacity = 'holder' and active_marker = 1", [office])

    // The database says how many requests are waiting for a lock.
    const waiting = async () => d.postgres
      ? Number((await d.q("select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'"))[0].n)
      : Number((await d.q("select count(*) as n from information_schema.innodb_trx where trx_state = 'LOCK WAIT' and trx_query like '%offices%'"))[0].n)
    const waitFor = async (n) => { for (let i = 0; i < 400; i++) { if ((await waiting()) >= n) return; await sleep(50) } throw new Error(`fewer than ${n} requests are waiting for the lock`) }
    // Holds the lock of one office row from a connection of this file's own while `during` starts requests, waits for them to queue behind it, and lets go.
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

    before(async () => {
      d = await ownDatabase(server, 'offices')
      app = await startApp({ database: d.database })
      assert.equal((await app.act(1)).status, 200, 'the database changes are applied')
      A = unique('admin'); B = unique('admin')
      await makeAdministrator(d, A)
      people.set(A, (await person(A)).b)
    })
    after(async () => { await app?.stop(); await d?.drop() })

    test('the pages need an office that may see them, and the pilot secret opens nothing here', async () => {
      assert.match((await browser(app).get('/offices')).text, /Sign in first/)
      assert.match((await browser(app, { pilotHeader: true }).get('/offices')).text, /Sign in first/)
      const stranger = await person()
      assert.match((await stranger.b.get('/offices')).text, /Sign in first/, 'signed in with no office')
      const text = plain((await people.get(A).get('/offices')).text)
      assert.match(text, /Administrator/)
      assert.match(text, new RegExp(A.replace(/[.+]/g, '\\$&')))
    })

    test('the starting set is added by the button, once, with only permissions that something enforces', async () => {
      assert.equal(await count('offices'), 1, 'no migration made any office but the one the Administrator needed')
      assert.equal(await count('office_permissions'), 0)
      assert.match(await send(people.get(A), '/offices', 'Add the starting set'), /Added: Worshipful Master, Secretary, Treasurer, Almoner, Membership Officer\./)
      assert.equal(await count('offices'), 6)
      assert.match(await send(people.get(A), '/offices', 'Add the starting set'), /already exist, so nothing was added/)
      assert.equal(await count('offices'), 6)
      const granted = (await d.q('select distinct permission from office_permissions')).map((r) => r.permission).sort()
      assert.deepEqual(granted, ['offices.view', 'settings.view'])
      assert.equal(await count("audit_entries where action = 'office.defaults.added'"), 1, 'the second press changed nothing and recorded nothing')
    })

    test('an office is created, renamed, given seats and reordered, and each change is in the history with the office it is about', async () => {
      const a = people.get(A)
      assert.match(await send(a, '/offices', 'Add the office', { name: 'Chaplain', seats: '1', description: 'Prayers' }), /The office was created\./)
      assert.match(await send(a, '/offices', 'Add the office', { name: 'chaplain', seats: '1' }), /already has that name/, 'names differ by more than case')
      assert.match(await send(a, '/offices', 'Add the office', { name: '   ', seats: '1' }), /check what you entered/)
      assert.match(await send(a, '/offices', 'Add the office', { name: 'Stewards', seats: '0' }), /check what you entered/)
      assert.match(await send(a, '/offices', 'Add the office', { name: 'Stewards', seats: '2' }), /The office was created\./)
      const chaplain = await officeId('Chaplain')
      assert.match(await send(a, `/offices/${chaplain}`, 'Save', { name: 'Chaplain', description: 'Prayers and readings', responsibilities: 'Opens the lodge' }), /The office was saved\./)
      assert.match(await send(a, `/offices/${chaplain}`, 'Save', { name: 'Chaplain', description: 'Prayers and readings', responsibilities: 'Opens the lodge' }), /Nothing was different/)
      const before = (await d.q('select name from offices where archived_at is null order by sort_order, name')).map((r) => r.name)
      assert.match(await send(a, '/offices', `Move ${before.at(-1)} up`), /The office was moved\./)
      const after_ = (await d.q('select name from offices where archived_at is null order by sort_order, name')).map((r) => r.name)
      assert.deepEqual(after_, [...before.slice(0, -2), before.at(-1), before.at(-2)])
      assert.ok(await count('audit_entries where action = ? and subject_office_id = ?', ['office.edited', chaplain]) === 1)
      assert.match(await send(a, `/offices/${chaplain}`, 'Save the seats', { seats: '3' }), /seats was saved/)
      assert.equal((await d.q('select seats from offices where id = ?', [chaplain]))[0].seats, 3)
    })

    test('a person is assigned by email to a seat, only once, and only to a seat that exists and is free', async () => {
      const a = people.get(A), secretary = await officeId('Secretary'), stewards = await officeId('Stewards')
      const s1 = unique('secretary'), s2 = unique('secretary')
      assert.match(await assign(a, secretary, s1), ASSIGNED)
      assert.match(await assign(a, secretary, s2), /already held/)
      assert.match(await assign(a, secretary, s1, 'deputy'), /already holds a seat/)
      assert.match(await assign(a, secretary, s2, 'holder', 2), /check what you entered/, 'one seat only')
      assert.match(await assign(a, secretary, 'not an address'), /check what you entered/)
      assert.match(await assign(a, secretary, s2, 'deputy'), ASSIGNED)
      assert.match(await assign(a, stewards, unique(), 'holder', 1), ASSIGNED)
      assert.match(await assign(a, stewards, unique(), 'holder', 2), ASSIGNED)
      assert.match(await send(a, `/offices/${stewards}`, 'Save the seats', { seats: '1' }), /seat above that number/, 'reducing seats below the holders is refused')
      assert.equal((await d.q('select seats from offices where id = ?', [stewards]))[0].seats, 2)
      const row = (await d.q('select capacity, seat, active_marker from office_assignments a join users u on u.id = a.user_id where u.email = ?', [s1]))[0]
      assert.deepEqual([row.capacity, Number(row.seat), Number(row.active_marker)], ['holder', 1, 1])
      assert.match(plain((await a.get(`/offices/${secretary}`)).text), new RegExp(s1.replace(/[.+]/g, '\\$&')))
    })

    test('permissions come from the active assignment alone: they start with it, change with the office, and end with it, at once', async () => {
      const a = people.get(A), secretary = await officeId('Secretary')
      const seated = (await d.q("select u.email from office_assignments a join users u on u.id = a.user_id where a.office_id = ? and a.capacity = 'holder' and a.active_marker = 1", [secretary]))[0].email
      assert.match(await send(a, `/offices/${secretary}`, `End the assignment of ${seated}`), ENDED) // the seat is free for this test's person
      const holder = await person()
      assert.match(await assign(a, secretary, holder.email), ASSIGNED)
      assert.doesNotMatch((await holder.b.get('/settings')).text, /Sign in first/, 'the Secretary may see the settings')
      assert.match((await holder.b.get('/backups')).text, /Sign in first/, 'and nothing else')
      assert.match(await send(a, `/offices/${secretary}`, 'Save the holder permissions', { capacity: 'holder', permission: [] }), /The permissions were saved/)
      assert.match((await holder.b.get('/settings')).text, /Sign in first/, 'taking the permission away acts at once')
      assert.match(await send(a, `/offices/${secretary}`, 'Save the holder permissions', { capacity: 'holder', permission: ['settings.view', 'audit.view'] }), /The permissions were saved/)
      assert.doesNotMatch((await holder.b.get('/audit')).text, /Sign in first/)
      const id = await endOf(holder.email, secretary)
      assert.match(await send(a, `/offices/${secretary}`, `End the assignment of ${holder.email}`), ENDED)
      assert.match((await holder.b.get('/audit')).text, /Sign in first/, 'ending the assignment ends the access at once')
      assert.deepEqual((await d.q('select active_marker, ended_at is not null as ended from office_assignments where id = ?', [id])).map((r) => [r.active_marker, Number(r.ended) === 1 || r.ended === true]), [[null, true]], 'the row stays, as history')
      assert.match(plain((await a.get(`/offices/${secretary}`)).text), /History[^]*to /)
    })

    test('nobody grants or removes a permission, or a seat, that they do not hold themselves', async () => {
      const a = people.get(A), clerkOffice = (await send(a, '/offices', 'Add the office', { name: 'Clerk', seats: '1' }), await officeId('Clerk'))
      const treasurer = await officeId('Treasurer'), secretary = await officeId('Secretary')
      assert.match(await send(a, `/offices/${clerkOffice}`, 'Save the holder permissions', { capacity: 'holder', permission: ['offices.view', 'offices.manage', 'settings.view'] }), /saved/)
      const clerk = await person()
      assert.match(await assign(a, clerkOffice, clerk.email), ASSIGNED)
      const page = plain((await clerk.b.get(`/offices/${treasurer}`)).text)
      assert.match(page, /you do not hold this yourself/)
      assert.match(await send(clerk.b, `/offices/${treasurer}`, 'Save the holder permissions', { capacity: 'holder', permission: ['backups.restore'] }), /only give, or take away, permissions that you hold/)
      assert.match(await send(clerk.b, `/offices/${treasurer}`, 'Save the holder permissions', { capacity: 'holder', permission: ['settings.view'] }), /The permissions were saved/, 'a permission they hold')
      assert.match(await send(clerk.b, `/offices/${treasurer}`, 'Save the holder permissions', { capacity: 'holder', permission: [] }), /The permissions were saved/)
      assert.match(await assign(clerk.b, ADMIN_OFFICE, unique()), /only give, or take away/, 'the Administrator office grants everything')
      const t = unique('treasurer')
      assert.match(await assign(clerk.b, treasurer, t), ASSIGNED, 'a seat that grants nothing the clerk lacks')
      assert.match(await send(a, `/offices/${secretary}`, 'Save the holder permissions', { capacity: 'holder', permission: ['settings.view', 'backups.restore'] }), /saved/)
      assert.match(await assign(clerk.b, secretary, unique()), /only give, or take away/, 'a seat that grants backups.restore')
      assert.equal(await count("office_permissions where permission = 'backups.restore' and office_id = ?", [treasurer]), 0)
      await send(a, `/offices/${secretary}`, 'Save the holder permissions', { capacity: 'holder', permission: ['settings.view'] })
    })

    test('the Administrator office is fixed: no rename, no archive, no loss of its own permissions, and its last holder stays', async () => {
      const a = people.get(A)
      assert.match(await send(a, `/offices/${ADMIN_OFFICE}`, 'Save', { name: 'Chief', description: '', responsibilities: '' }), /fixed/)
      assert.match(plain((await a.get(`/offices/${ADMIN_OFFICE}`)).text), /Back to the offices|Administrator/)
      assert.ok(!(await a.get(`/offices/${ADMIN_OFFICE}`)).text.includes('Archive this office'), 'no archive button')
      assert.match(await send(a, `/offices/${ADMIN_OFFICE}`, 'Save the deputy permissions', { capacity: 'deputy', permission: ['offices.view'] }), /saved/, 'a deputy may be given something')
      assert.equal(await count("office_permissions where office_id = ? and capacity = 'holder'", [ADMIN_OFFICE]), 0, 'the holder set is in code, not in rows')
      const last = await endOf(A, ADMIN_OFFICE)
      assert.match(await send(a, `/offices/${ADMIN_OFFICE}`, `End the assignment of ${A}`), /last Administrator/)
      assert.equal(await activeHolders(ADMIN_OFFICE), 1)
      assert.ok(last)
    })

    test('an office with a holder is not archived; an archived one keeps its history and cannot be changed', async () => {
      const a = people.get(A), chaplain = await officeId('Chaplain')
      const c = unique('chaplain')
      assert.match(await assign(a, chaplain, c), ASSIGNED)
      assert.match(await send(a, `/offices/${chaplain}`, 'Archive this office'), /Someone still holds/)
      assert.match(await send(a, `/offices/${chaplain}`, `End the assignment of ${c}`), ENDED)
      assert.match(await send(a, `/offices/${chaplain}`, 'Archive this office'), /was archived/)
      assert.equal(await count('office_assignments where office_id = ?', [chaplain]), 1, 'the assignment is still there')
      assert.match(plain((await a.get(`/offices/${chaplain}`)).text), /archived/)
      assert.ok(!(await a.get(`/offices/${chaplain}`)).text.includes('>Assign</button>'), 'no form on an archived office')
    })

    test('every change is in the history, and a refused one leaves nothing behind', async () => {
      const before = await count('audit_entries')
      const a = people.get(A)
      assert.match(await send(a, '/offices', 'Add the office', { name: 'Chaplain', seats: '1' }), /already has that name/)
      assert.equal(await count('audit_entries'), before)
      const actions = (await d.q("select distinct action from audit_entries where action like 'office.%'")).map((r) => r.action)
      for (const action of ['office.created', 'office.edited', 'office.moved', 'office.seats.set', 'office.permissions.set', 'office.assignment.started', 'office.assignment.ended', 'office.archived', 'office.defaults.added']) assert.ok(actions.includes(action), action)
      assert.equal(await count("audit_entries where action like 'office.%' and subject_office_id is null and action <> 'office.defaults.added'"), 0)
    })

    test('two Administrators end each other at once, again and again: exactly one is left each time', async () => {
      const a = people.get(A)
      assert.match(await send(a, `/offices/${ADMIN_OFFICE}`, 'Save the seats', { seats: '2' }), /seats was saved/)
      const second = await person(B)
      assert.match(await assign(a, ADMIN_OFFICE, B, 'holder', 2), ASSIGNED)
      const b = second.b
      assert.equal(await activeHolders(ADMIN_OFFICE), 2)
      for (let round = 0; round < 6; round++) {
        const emails = [A, B]
        const ask = () => [send(people.get(A), `/offices/${ADMIN_OFFICE}`, `End the assignment of ${B}`), send(b, `/offices/${ADMIN_OFFICE}`, `End the assignment of ${A}`)]
        // The first round is certain: both are waiting for the lock before either goes on. The others are plain races.
        const answers = round === 0 ? await holding(ADMIN_OFFICE, async (started) => { started.push(...ask()); await waitFor(2) }) : await Promise.all(ask())
        assert.equal(answers.filter((t) => ENDED.test(t)).length, 1, `round ${round}: exactly one wins: ${answers.map((t) => t.slice(-300)).join(' | ')}`)
        assert.match(answers.find((t) => !ENDED.test(t)), /may not do this|last Administrator|Someone else changed/)
        assert.equal(await activeHolders(ADMIN_OFFICE), 1, `round ${round}: one Administrator is left`)
        const left = (await d.q("select u.email from office_assignments a join users u on u.id = a.user_id where a.office_id = ? and a.active_marker = 1", [ADMIN_OFFICE]))[0].email
        const gone = emails.find((e) => e !== left)
        const seat = left === A ? 2 : 1
        assert.match(await assign(people.get(left), ADMIN_OFFICE, gone, 'holder', seat), ASSIGNED, 'the survivor appoints the other again')
      }
    })

    test('a person who loses the office while their request waits for the lock is refused', async () => {
      const clerkOffice = await officeId('Clerk'), treasurer = await officeId('Treasurer')
      const holderOf = async (office) => (await d.q('select u.email, a.id from office_assignments a join users u on u.id = a.user_id where a.office_id = ? and a.active_marker = 1', [office]))[0]
      const manager = (await holderOf(clerkOffice)).email, target = await holderOf(treasurer)
      const answers = await holding(treasurer, async (started, run) => {
        started.push(send(people.get(manager), `/offices/${treasurer}`, `End the assignment of ${target.email}`))
        await waitFor(1)
        // While it waits, the person's own seat in another office ends: a change that the Treasurer office's lock does not protect.
        await run(`update office_assignments set ended_at = ${d.ago(0)}, active_marker = null where office_id = ? and active_marker = 1`, [clerkOffice])
      })
      assert.match(answers[0], /may not do this/)
      assert.equal(await count('office_assignments where id = ? and active_marker = 1', [target.id]), 1, 'nothing was ended')
    })

    test('two assignments to the last free seat at once: one wins, and the seat has one holder', async () => {
      const a = people.get(A), almoner = await officeId('Almoner'), b = people.get(B)
      const x = unique('almoner'), y = unique('almoner')
      const answers = await holding(almoner, async (started) => {
        started.push(assign(a, almoner, x), assign(b, almoner, y))
        await waitFor(2)
      })
      assert.equal(answers.filter((t) => ASSIGNED.test(t)).length, 1, answers.map((t) => t.slice(-200)).join(' | '))
      assert.match(answers.find((t) => !ASSIGNED.test(t)), /already held|Someone else changed/)
      assert.equal(await activeHolders(almoner), 1)
    })

    test('seats cannot be reduced under an assignment that is being made at the same moment', async () => {
      const a = people.get(A), b = people.get(B), stewards = await officeId('Stewards')
      for (const email of (await d.q("select u.email from office_assignments a join users u on u.id = a.user_id where a.office_id = ? and a.active_marker = 1", [stewards])).map((r) => r.email)) await send(a, `/offices/${stewards}`, `End the assignment of ${email}`)
      assert.match(await send(a, `/offices/${stewards}`, 'Save the seats', { seats: '3' }), /saved/)
      const answers = await holding(stewards, async (started) => {
        started.push(assign(a, stewards, unique('steward'), 'holder', 3), send(b, `/offices/${stewards}`, 'Save the seats', { seats: '2' }))
        await waitFor(2)
      })
      const seats = Number((await d.q('select seats from offices where id = ?', [stewards]))[0].seats)
      const top = Number((await d.q("select coalesce(max(seat), 0) as n from office_assignments where office_id = ? and active_marker = 1", [stewards]))[0].n)
      assert.ok(top <= seats, `every active seat exists: seat ${top} of ${seats} (${answers.map((t) => t.slice(-160)).join(' | ')})`)
    })

    test('the Server Actions refuse a person who holds no office', async () => {
      const stranger = await person(), a = people.get(A), secretary = await officeId('Secretary'), email = unique()
      const answer = plain((await stranger.b.submit(`/offices/${secretary}`, '>Assign</button>', { email, capacity: 'holder', seat: 1 }, { refusal: true, from: a })).text)
      assert.match(answer, /may not do this/)
      assert.equal(await count('users where email = ?', [email]), 0, 'not even the user was made')
      assert.match(plain((await stranger.b.submit('/offices', '>Add the starting set</button>', {}, { refusal: true, from: a })).text), /may not do this/)
    })
  })

  // The migration on a database that already has an Administrator, and the Administrator who must still get in while it waits.
  describe(`the offices migration on a copy that has an Administrator, on ${where}`, () => {
    test('the Administrator can still apply it, keeps the office, and the rows have the new columns', async () => {
      const d = await ownDatabase(server, 'officesup')
      const app = await startApp({ database: d.database })
      try {
        assert.equal((await app.act(1)).status, 200)
        const q = (name) => (d.postgres ? `"${name}"` : `\`${name}\``)
        const drop = (sql) => d.q(sql)
        // Back to the state of the sign-in migration: the new tables and columns out, the old key and check back.
        for (const table of ['office_permissions', 'office_transfers', 'transfer_groups', 'transfer_approvals', 'handover_items', 'office_tasks', 'notices', 'invitations']) await drop(`drop table ${q(table)}`)
        await drop(`alter table audit_entries drop column subject_office_id`)
        await drop(`alter table office_assignments drop constraint office_assignments_marker_state`)
        await drop(`alter table office_assignments drop constraint office_assignments_capacity_seat`)
        await drop(d.postgres ? 'alter table office_assignments drop constraint office_assignments_seat_active' : 'alter table office_assignments drop index office_assignments_seat_active')
        await drop(d.postgres ? 'drop index office_assignments_transfer_id_index' : 'alter table office_assignments drop index office_assignments_transfer_id_index')
        await drop('alter table office_assignments drop column capacity, drop column seat, drop column transfer_id')
        await drop(d.postgres ? 'alter table office_assignments add constraint office_assignments_office_id_active_marker_unique unique (office_id, active_marker)' : 'alter table office_assignments add unique office_assignments_office_id_active_marker_unique (office_id, active_marker)')
        await drop('alter table office_assignments add constraint office_assignments_active_marker check ((ended_at is null and active_marker = 1) or (ended_at is not null and active_marker is null))')
        await drop('alter table offices drop constraint offices_seats')
        await drop('alter table offices drop column description, drop column responsibilities, drop column seats, drop column sort_order, drop column archived_at')
        await d.q(`delete from mikro_orm_migrations where name like '%\\_offices'`)
        const admin = unique('admin')
        await makeAdministrator(d, admin)
        const b = browser(app); await recover(app, b, admin)
        // Waiting: the old shape has no capacity column, and the Administrator must still pass the guard.
        const page = (await b.get('/updates')).text
        assert.match(page, /Database changes are waiting/, 'the Administrator reaches the update page on the old tables')
        assert.equal((await app.request('GET', '/api/backups/x.ndjson.gz', pilot)).status, 403, 'the pilot secret is not what lets them in')
        const done = await b.submit('/updates', 'Apply the database changes')
        assert.match(done.text, /done":true/)
        const row = (await d.q('select capacity, seat, active_marker from office_assignments'))[0]
        assert.deepEqual([row.capacity, Number(row.seat), Number(row.active_marker)], ['holder', 1, 1], 'the existing assignment is a holder in seat 1')
        assert.equal(Number((await d.q('select seats from offices where id = ?', [ADMIN_OFFICE]))[0].seats), 1)
        assert.equal(Number((await d.q('select count(*) as n from offices'))[0].n), 1, 'the migration added no row')
        assert.match(plain((await b.get('/offices')).text), /Administrator/, 'and they administer offices')
        // The new key and check are in force.
        await assert.rejects(d.q(`insert into office_assignments (id, office_id, user_id, started_at, active_marker, capacity, seat) values (?, ?, ?, ${d.ago(0)}, 1, 'holder', 1)`, [randomUUID(), ADMIN_OFFICE, randomUUID()]), 'a second active holder in the same seat')
        await d.q(`insert into office_assignments (id, office_id, user_id, started_at, active_marker, capacity, seat) values (?, ?, ?, ${d.ago(0)}, 1, 'deputy', 1)`, [randomUUID(), ADMIN_OFFICE, randomUUID()])
        await assert.rejects(d.q(`insert into office_assignments (id, office_id, user_id, started_at, ended_at, active_marker, capacity, seat) values (?, ?, ?, ${d.ago(0)}, ${d.ago(0)}, 1, 'holder', 2)`, [randomUUID(), ADMIN_OFFICE, randomUUID()]), 'ended but still marked active')
        await assert.rejects(d.q(`insert into office_assignments (id, office_id, user_id, started_at, active_marker, capacity, seat) values (?, ?, ?, ${d.ago(0)}, null, 'holder', 2)`, [randomUUID(), ADMIN_OFFICE, randomUUID()]), 'active but with no marker (the old check let it pass)')
        await assert.rejects(d.q(`insert into office_assignments (id, office_id, user_id, started_at, active_marker, capacity, seat) values (?, ?, ?, ${d.ago(0)}, 1, 'owner', 2)`, [randomUUID(), ADMIN_OFFICE, randomUUID()]), 'an unknown capacity')
      } finally { await app.stop(); await d.drop() }
    })
  })
}
