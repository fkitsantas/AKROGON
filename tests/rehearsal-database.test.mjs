// The whole handover of an office, the way the people do it, on a built release with a real database (issue 75). Every request is made as a browser without
// JavaScript does: the Administrator starts it, the present Secretary and the Administrator approve, the invitation is emailed by the scheduled call, the
// new Secretary signs in with a code and accepts, and the Administrator completes it. Then the new Secretary sees the office, its tasks and its history,
// and the former Secretary is refused at once and has no office in the menu. A second handover has a planned date in the future (midnight in the lodge's
// zone, across the change of the clocks) and is completed only by the scheduled call once the date has come. Needs TEST_DATABASES and a release in dist/.
// The second part, "Installation rehearsal" (issue 90, step B8), needs no release: it runs the real services in worker processes (tests/support/transfers-worker.mjs)
// and the real restore engine. NOT YET RUN on any server when it was written (the one slot for heavy work was taken): read the first failure before judging the code or the test.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { startApp, tickSecret } from './support/app.mjs'
import { installationMeeting } from './support/installation-meeting.mjs'
import { world } from './support/transfers.mjs'
import { browser, mailSettings, makeAdministrator, ownDatabase, smtpServer } from './support/sign-in.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('rehearsal', { skip: 'TEST_DATABASES is not set' }, () => {})
const plain = (text) => text.replaceAll('<!-- -->', '').replaceAll('&#x27;', "'").replaceAll('&amp;', '&')
const menu = (html) => [...(html.match(/<nav class="wide"[^>]*>([^]*?)<\/nav>/)?.[1] ?? '').matchAll(/href="([^"]+)"/g)].map((m) => m[1])

for (const server of databases) {
  describe(`the rehearsal of a handover on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
    let d, smtp, app
    const ADMIN = 'rehearsal-admin@example.org', OLD = 'old.secretary@example.org', NEW = 'new.secretary@example.org', OLD2 = 'old.treasurer@example.org', NEW2 = 'new.treasurer@example.org'
    const tick = async () => assert.equal((await app.request('POST', '/api/internal/tick', { 'x-akrogon-tick': tickSecret })).status, 200)
    const signInAs = async (email) => { await d.q(`update sign_in_challenges set created_at = ${d.ago(120)}`); const b = browser(app); await b.signIn(smtp, email); return b }
    const person = async (email) => { const id = randomUUID(); await d.q(`insert into users (id, email, created_at) values (?, ?, ${d.ago(0)})`, [id, email]); return id }
    const office = async (name, holderEmail) => {
      const id = randomUUID(), user = await person(holderEmail)
      await d.q(`insert into offices (id, name, seats, sort_order, created_at) values (?, ?, 1, 1, ${d.ago(0)})`, [id, name])
      await d.q('insert into office_permissions (id, office_id, capacity, permission) values (?, ?, ?, ?)', [randomUUID(), id, 'holder', 'tasks.manage'])
      await d.q(`insert into office_assignments (id, office_id, user_id, started_at, active_marker, capacity, seat) values (?, ?, ?, ${d.ago(5000)}, 1, 'holder', 1)`, [randomUUID(), id, user])
      await d.q(`insert into office_tasks (id, office_id, title, status, created_by, created_at, updated_at) values (?, ?, ?, 'open', ?, ${d.ago(100)}, ${d.ago(100)})`, [randomUUID(), id, `Task of ${name}`, user])
      return id
    }
    const statusOf = async (id) => (await d.q('select status from office_transfers where id = ?', [id]))[0].status
    // Starts it as the Administrator and has both approvals given; returns the handover's id.
    async function approved(admin, olds, officeId, officeName, email, fields = {}) {
      const answer = plain((await admin.submit('/handovers/new', '>Start the handover and ask for approval</button>', { office: officeId, seat: 1, email, when: fields.date ? 'date' : 'now', ...fields })).text)
      const id = answer.match(/\/handovers\/([0-9a-f-]{36})/)?.[1]
      assert.ok(id, `the answer names the handover: ${answer.slice(0, 300)}`)
      assert.equal(await statusOf(id), 'awaiting_approval')
      await admin.submit(`/handovers/${id}`, `>Approve the handover of ${officeName}</button>`)
      assert.equal(await statusOf(id), 'awaiting_approval', 'one approval is not enough')
      await olds.submit(`/handovers/${id}`, `>Approve the handover of ${officeName}</button>`)
      assert.equal(await statusOf(id), 'invited', 'both approvals: the invitation is asked for')
      return id
    }
    // The invitation arrives by email when the scheduled call has run; the new person signs in with a code and accepts.
    async function accepted(id, email, officeName) {
      await tick()
      const mail = smtp.messages.filter((m) => m.to.includes(email)).at(-1)
      const link = mail?.body.replace(/=\r?\n/g, '').match(/\/invite\/([A-Za-z0-9_-]+)/)?.[0]
      assert.ok(link, 'the invitation was emailed')
      const person = await signInAs(email)
      const page = plain((await person.get(link)).text)
      assert.match(page, new RegExp(`Accept the office of ${officeName}`))
      await person.submit(link, 'Accept the office of')
      assert.equal(await statusOf(id), 'accepted')
      assert.match(plain((await person.get(`/offices/${(await d.q('select office_id from office_transfers where id = ?', [id]))[0].office_id}`)).text), /Sign in first/, 'accepting gives no access yet')
      return person
    }

    before(async () => {
      d = await ownDatabase(server, 'rehearsal')
      smtp = await smtpServer()
      app = await startApp({ database: d.database, settings: await mailSettings(smtp), env: { NODE_EXTRA_CA_CERTS: smtp.certificate } })
      assert.equal((await app.act(1)).status, 200, 'the pilot button applies the migrations')
      await makeAdministrator(d, ADMIN)
    })
    after(async () => { await app?.stop(); smtp?.close(); await d?.drop() })

    test('start, approve, invite by email, accept, complete: the new Secretary has the office, the former one has nothing, at once', async () => {
      const secretary = await office('Secretary', OLD)
      const admin = await signInAs(ADMIN), old = await signInAs(OLD)
      assert.match(plain((await old.get(`/offices/${secretary}`)).text), /Task of Secretary/, 'before: the holder has the office')
      const id = await approved(admin, old, secretary, 'Secretary', NEW)
      const incoming = await accepted(id, NEW, 'Secretary')
      assert.equal(await statusOf(id), 'accepted')
      assert.match(plain((await admin.get(`/handovers/${id}`)).text), /Complete now/)
      await admin.submit(`/handovers/${id}`, '>Complete the handover now</button>')
      assert.equal(await statusOf(id), 'completed')
      // the new Secretary
      const home = plain((await incoming.get('/home')).text)
      assert.match(home, /Secretary/); assert.match(home, /Task of Secretary/)
      const office_ = plain((await incoming.get(`/offices/${secretary}`)).text)
      assert.match(office_, /Task of Secretary/)
      assert.match(plain((await incoming.get(`/offices/${secretary}?tab=history`)).text), /handover/i, 'the history of the office shows the handover')
      assert.ok(menu((await incoming.get('/home')).text).includes(`/offices/${secretary}`), 'the menu has the office')
      // the former Secretary: refused at once
      assert.match(plain((await old.get(`/offices/${secretary}`)).text), /Sign in first/)
      assert.ok(!menu((await old.get('/home')).text).includes(`/offices/${secretary}`), 'and the menu has no office')
      assert.doesNotMatch(plain((await old.get('/home')).text), /Task of Secretary/)
    })

    test('a handover with a planned date waits for it, begins at midnight of the lodge day across the change of the clocks, and is completed by the scheduled call', async () => {
      const treasurer = await office('Treasurer', OLD2)
      const admin = await signInAs(ADMIN), old = await signInAs(OLD2)
      // 2027-03-29 is the day after the clocks went forward in London (2027-03-28): its midnight is 23:00 UTC on the 28th.
      const id = await approved(admin, old, treasurer, 'Treasurer', NEW2, { date: '2027-03-29' })
      const raw = (await d.q(`select ${server.server === 'postgres' ? "to_char(effective_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI:SS')" : 'cast(effective_at as char)'} as raw from office_transfers where id = ?`, [id]))[0].raw // as stored, UTC, not as a driver turns it into a date
      assert.match(raw, /^2027-03-28 23:00:00/, 'midnight of 29 March in London, after the clocks went forward on the 28th')
      await accepted(id, NEW2, 'Treasurer')
      await tick()
      assert.equal(await statusOf(id), 'accepted', 'the date has not come: the scheduled call does not complete it')
      assert.match(plain((await admin.get(`/handovers/${id}`)).text), /29 March 2027/, 'the page names the lodge day')
      await d.q(`update office_transfers set effective_at = ${d.ago(3600)} where id = ?`, [id])
      await tick()
      assert.equal(await statusOf(id), 'completed', 'the date has come: the scheduled call completes it')
      const incoming = browser(app); await d.q(`update sign_in_challenges set created_at = ${d.ago(120)}`); await incoming.signIn(smtp, NEW2)
      assert.match(plain((await incoming.get(`/offices/${treasurer}`)).text), /Task of Treasurer/)
      assert.match(plain((await old.get(`/offices/${treasurer}`)).text), /Sign in first/)
    })

    test('a date that has passed is refused in words, and nothing is started', async () => {
      const mason = await office('Almoner', 'old.almoner@example.org')
      const admin = await signInAs(ADMIN)
      const before = Number((await d.q('select count(*) as n from office_transfers'))[0].n)
      const answer = plain((await admin.submit('/handovers/new', '>Start the handover and ask for approval</button>', { office: mason, seat: 1, email: 'x.almoner@example.org', when: 'date', date: '2020-01-01' }, { refusal: true })).text)
      assert.match(answer, /That date has passed/)
      assert.equal(Number((await d.q('select count(*) as n from office_transfers'))[0].n), before)
    })
  })
}

// ---- Installation rehearsal (issue 90, step B8) ----
const root = path.resolve(import.meta.dirname, '..')
// One command of the restore worker (tests/support/restore-worker.mjs), run to its end.
async function command(shared, body) {
  const child = spawn(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs'), path.join(root, 'tests/support/restore-worker.mjs'), JSON.stringify(body)], { env: { PATH: process.env.PATH, AKROGON_SHARED: shared, AKROGON_VERSION: '9.9.9' }, cwd: root })
  let out = '', err = ''
  child.stdout.on('data', (d) => (out += d)); child.stderr.on('data', (d) => (err += d))
  const code = await new Promise((resolve) => child.once('exit', resolve))
  assert.equal(code, 0, `${out}${err}`)
  return JSON.parse(out.match(/^RESULT (.*)$/m)[1])
}
const localTime = (iso, zone) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]))
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` }
}
const shiftDay = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)

for (const server of databases) {
  describe(`Installation rehearsal on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
    let w
    before(async () => { w = await world(server); await w.openBodies(1, 2) })
    after(async () => { await w?.close() })
    const utc = (iso) => (w.postgres ? `timestamptz '${iso}'` : `'${iso.slice(0, 23).replace('T', ' ')}'`)
    const plainMail = (m) => m.body.replace(/=\r?\n/g, '')
    const mailsTo = (address) => w.smtp.messages.filter((m) => m.to.includes(address)).map(plainMail)
    const holder = async (office, seat = 1) => (await w.d.q('select u.email from office_assignments a join users u on u.id = a.user_id where a.office_id = ? and a.seat = ? and a.active_marker = 1', [office, seat]))[0]?.email ?? null
    // Every row of every table as text, in an order that does not matter, without what a restore itself changes: the sign-in rows it ends, the history entries about backups,
    // the expiry of invitations, the pause mark on handovers and the state of jobs that were still waiting (all four are tested by tests/transfers-restore.test.mjs).
    const contents = async () => {
      const names = (await w.d.q(`select table_name as name from information_schema.tables where table_schema = ${w.postgres ? 'current_schema()' : 'database()'}`)).map((r) => r.name ?? r.TABLE_NAME).sort()
      const out = {}
      for (const t of names) {
        if (['mikro_orm_migrations', 'sessions', 'sign_in_challenges', 'passkey_challenges'].includes(t)) continue
        const quoted = w.postgres ? `"${t}"` : `\`${t}\``
        const rows = await w.d.q(`select * from ${quoted}${t === 'audit_entries' ? " where action not like 'backup.%'" : ''}`)
        out[t] = rows.map((r) => {
          const row = { ...r }
          if (t === 'invitations') delete row.expires_at
          if (t === 'office_transfers') delete row.held_at
          if (t === 'jobs') for (const c of ['status', 'error', 'lease_token', 'lease_until']) delete row[c]
          return JSON.stringify(row)
        }).sort()
      }
      return out
    }

    test('a Master Elect from the Senior Warden arranges nine officers, two Stewards swap, one new address and one corrected address, the meeting moves once, a late tick at the end of summer time hands the offices over, and a restore gives back every table', async () => {
      const A = await w.administrator()
      // ---- a populated lodge: nine people in eight offices, each office with work, and a meeting of another kind in the calendar ----
      const o = {}
      o.head = await w.office('Master', { role: 'master', permissions: ['installation.elect', 'meetings.view', 'meetings.edit'] })
      o.sw = await w.office('Senior Warden', { role: 'senior-warden' })
      o.jw = await w.office('Junior Warden', { role: 'junior-warden' })
      o.ipm = await w.office('Immediate Past Master', { role: 'immediate-past-master' })
      o.sec = await w.office('Secretary', { role: 'secretary' })
      o.tre = await w.office('Treasurer', { role: 'treasurer' })
      o.stw = await w.office('Steward', { role: 'steward', seats: 2 })
      o.dc = await w.office('Director of Ceremonies', { role: 'director-of-ceremonies' })
      await w.holder(o.ipm)
      const H = await w.holder(o.head), SW = await w.holder(o.sw), JW = await w.holder(o.jw), C = await w.holder(o.sec), R = await w.holder(o.tre), D = await w.holder(o.dc)
      const T1 = await w.holder(o.stw), T2 = await w.person(); await w.assign(o.stw, T2.userId, { seat: 2 })
      for (const [name, id, who] of [['Master', o.head, H], ['Treasurer', o.tre, R], ['Secretary', o.sec, C]]) await w.d.q(`insert into office_tasks (id, office_id, title, status, created_by, created_at, updated_at) values (?, ?, ?, 'open', ?, ${w.d.ago(100)}, ${w.d.ago(100)})`, [randomUUID(), id, `Task of ${name}`, who.userId])
      await installationMeeting(w, A.userId, 24 * 20, { kind: 'regular' })
      const ELECT = SW // the Master Elect is the Senior Warden

      // ---- the Master Elect: the Senior Warden is suggested and chosen, the election is recorded; the Elect holds the one narrow right ----
      const plan = (await w.ok(H.session, 'setElect', 'lodge', o.head, { choice: 'suggested', how: 'ballot' })).planId
      const E = { ...ELECT, session: await w.session(ELECT.userId) }
      assert.equal(await w.refused(E.session, 'startTransfer', { officeId: o.sec, email: w.email() }), 'FORBIDDEN', 'the Elect starts no handover of their own')
      await w.ok(E.session, 'keepAllUndecided', plan)
      const row = async (office, seat = 1) => (await w.ok(E.session, 'planView', 'lodge')).seats.find((r) => r.officeId === office && r.seat === seat)
      const set = async (office, seat, input) => w.ok(E.session, 'setItem', plan, office, seat, (await row(office, seat)).updatedAt, input)
      // the Senior Warden's seat goes to the Junior Warden (a known person), the Junior Warden's to a new address, the two Stewards swap seats
      const NEW_JW = w.email('new-junior-warden'), WRONG = 'new.secretary@exmaple.org', RIGHT = 'new.secretary@example.org'
      await set(o.sw, 1, { outcome: 'person', email: JW.email })
      await set(o.jw, 1, { outcome: 'person', email: NEW_JW })
      await set(o.stw, 1, { outcome: 'person', email: T2.email })
      await set(o.stw, 2, { outcome: 'person', email: T1.email })
      await set(o.sec, 1, { outcome: 'person', email: WRONG })
      const kept = (await w.ok(E.session, 'planView', 'lodge')).seats.filter((r) => r.outcome === 'kept').map((r) => r.office).sort()
      assert.deepEqual(kept, ['Director of Ceremonies', 'Treasurer'], 'the Treasurer and the Director of Ceremonies stay')
      assert.equal(await w.count('users where email = ?', [WRONG]), 0, 'an address that is not known creates no account before the day')

      // ---- confirm: the meeting is on the calendar, one group, one handover for each of the seven seats that change hands ----
      const meeting = await installationMeeting(w, A.userId, 50)
      const confirmed = await w.ok(E.session, 'confirm', plan, { meeting })
      assert.equal(confirmed.transfers, 7, 'Master, Immediate Past Master, Senior Warden, Junior Warden, Secretary and the two Steward seats, and the Treasurer and the Director of Ceremonies stay')
      const group = (await w.d.q('select group_id from installation_plans where id = ?', [plan]))[0].group_id
      await w.run()
      assert.equal(mailsTo(WRONG).filter((m) => /Nothing is granted before that day/.test(m)).length, 1, 'the address as typed was welcomed')
      assert.equal(mailsTo(NEW_JW).length, 1, 'the new address was welcomed')

      // ---- the corrected address: the wrong one is told it is off, the right one is welcomed, one handover remains for the seat ----
      await set(o.sec, 1, { outcome: 'person', email: RIGHT })
      await w.run()
      assert.equal(mailsTo(WRONG).filter((m) => /not to take over/.test(m)).length, 1, 'the wrong address is told it is off')
      assert.equal(mailsTo(RIGHT).filter((m) => /Nothing is granted before that day/.test(m)).length, 1)
      assert.equal(await w.count("office_transfers where office_id = ? and group_id = ? and open_marker = 1", [o.sec, group]), 1)
      assert.equal(await w.count('office_transfers where group_id = ? and open_marker = 1', [group]), 7)

      // ---- the meeting moves once (a day later, the same local times): the group's day follows and the people are told ----
      const m = await w.ok(H.session, 'getMeeting', meeting), a = localTime(m.startsAt, m.zone), b = localTime(m.endsAt, m.zone)
      assert.equal(await w.ok(H.session, 'editMeeting', meeting, m.version, { day: shiftDay(a.day, 1), start: a.time, end: b.time, kind: 'installation' }), 'saved')
      const [moved] = await w.d.q('select p.effective_at as plan_at, g.effective_at as group_at, m.ends_at from installation_plans p join transfer_groups g on g.id = p.group_id join meetings m on m.id = p.meeting_id where p.id = ?', [plan])
      assert.deepEqual([new Date(moved.plan_at).getTime(), new Date(moved.group_at).getTime()], [new Date(moved.ends_at).getTime(), new Date(moved.ends_at).getTime()], 'the plan and the group follow the meeting')
      assert.ok(new Date(moved.ends_at).getTime() > new Date(m.endsAt).getTime(), 'the meeting moved later')
      assert.equal(await w.actions('transfer.group.rescheduled').then((x) => x.length), 1, 'the move is in the history once')
      await w.run()
      assert.equal(await holder(o.sec), C.email, 'nothing has changed before the day')

      // ---- the late tick, at the end of summer time: the meeting is made to have ended at 01:30 on 25 October 2026 in London, the first 01:30 (00:30 UTC), and the tick comes
      // long after (nothing in the engine takes a clock, so the moments are written as the services leave them) ----
      for (const [table, column, id] of [['meetings', 'ends_at', meeting], ['installation_plans', 'effective_at', plan], ['transfer_groups', 'effective_at', group]]) await w.d.q(`update ${table} set ${column} = ${utc('2026-10-25T00:30:00.000Z')} where id = ?`, [id])
      await w.d.q(`update meetings set starts_at = ${utc('2026-10-24T21:30:00.000Z')} where id = ?`, [meeting])
      assert.deepEqual(localTime('2026-10-25T00:30:00.000Z', 'Europe/London'), { day: '2026-10-25', time: '01:30' }, 'the first 01:30 of the night the clocks go back')
      await w.enqueueDue(); await w.run()

      // ---- the day: every office is as arranged, together ----
      assert.equal(await holder(o.head), ELECT.email, 'the Senior Warden is the Master')
      assert.equal(await holder(o.ipm), H.email, 'the Master is the Immediate Past Master')
      assert.equal(await holder(o.sw), JW.email, 'the Junior Warden is the Senior Warden')
      assert.equal(await holder(o.jw), NEW_JW, 'the new address holds the office, and now has an account')
      assert.equal(await holder(o.sec), RIGHT, 'the corrected address holds the Secretary')
      assert.equal(await holder(o.stw, 1), T2.email, 'the Stewards have swapped'); assert.equal(await holder(o.stw, 2), T1.email)
      assert.equal(await holder(o.tre), R.email); assert.equal(await holder(o.dc), D.email)
      assert.equal(await w.count('users where email = ?', [WRONG]), 0, 'the wrong address never became a person')
      for (const office of Object.values(o)) assert.ok(await w.count('office_assignments where office_id = ? and active_marker = 1', [office]) >= 1, 'no office is left empty or twice held beyond its seats')
      assert.equal(await w.count('office_assignments where office_id = ? and active_marker = 1', [o.stw]), 2)
      const [done] = await w.d.q('select state, open_marker from installation_plans where id = ?', [plan])
      assert.deepEqual([done.state, done.open_marker], ['done', null])
      assert.equal(await w.refused(E.session, 'keepAllUndecided', plan), 'FORBIDDEN', 'the Elect\'s right ended with the plan')
      assert.equal(await w.count("notices where kind = 'installation.done' and user_id = ?", [ELECT.userId]), 1, 'the Master Elect was told it is done')

      // ---- the backup and the restore: everything done after the backup is lost, and every table is as the backup had it ----
      await w.run() // the mail and notice jobs that follow the day
      const before = await contents()
      const file = path.join(w.shared, 'backups', await command(w.shared, { action: 'backup' }))
      await w.user(w.email('after-the-backup'))
      await w.d.q(`insert into office_tasks (id, office_id, title, status, created_by, created_at, updated_at) values (?, ?, 'After the backup', 'open', ?, ${w.d.ago(1)}, ${w.d.ago(1)})`, [randomUUID(), o.sec, A.userId])
      assert.notDeepEqual(await contents(), before, 'something changed after the backup')
      await command(w.shared, { action: 'restore', file })
      assert.deepEqual(await contents(), before, 'every table is as it was when the backup was made')
      assert.equal(await w.count('sessions'), 0, 'every sign-in ended')
      assert.equal(await holder(o.head), ELECT.email, 'the officers are as the Installation left them')
    })
  })
}
