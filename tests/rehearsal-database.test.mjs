// The whole handover of an office, the way the people do it, on a built release with a real database (issue 75). Every request is made as a browser without
// JavaScript does: the Administrator starts it, the present Secretary and the Administrator approve, the invitation is emailed by the scheduled call, the
// new Secretary signs in with a code and accepts, and the Administrator completes it. Then the new Secretary sees the office, its tasks and its history,
// and the former Secretary is refused at once and has no office in the menu. A second handover has a planned date in the future (midnight in the lodge's
// zone, across the change of the clocks) and is completed only by the scheduled call once the date has come. Needs TEST_DATABASES and a release in dist/.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { startApp, tickSecret } from './support/app.mjs'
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
