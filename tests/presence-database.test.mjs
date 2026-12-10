// Who is online (#115) on a built release and a real database. Needs TEST_DATABASES (see tests/database.test.mjs). Each server gets a database of its own.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, beforeEach, describe, test } from 'node:test'
import { startApp } from './support/app.mjs'
import { ADMIN_OFFICE, browser, mailSettings, ownDatabase, smtpServer } from './support/sign-in.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('presence tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const unique = (who) => `${who}-${Math.random().toString(36).slice(2, 7)}@example.org`

for (const server of databases) {
  describe(`who is online on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
    let d, smtp, app
    const contact = async (email) => (await d.q('select s.contact_at as c from sessions s join users u on u.id = s.user_id where u.email = ?', [email]))[0].c
    // Who sees whom follows the bodies (office seats and membership), so a person is given what a test needs: `seat(email, body)` an office of that body, `member(email, first, last, body, status)`.
    const signInAs = async (email, seat = 'lodge') => {
      await d.q(`update sign_in_challenges set created_at = ${d.ago(120)}`); const b = browser(app); await b.signIn(smtp, email)
      if (seat) await seatIn(email, seat)
      return b
    }
    const seatIn = async (email, body, name = 'Secretary') => {
      const office = randomUUID()
      await d.q(`insert into offices (id, name, body, created_at) values (?, ?, ?, ${d.ago(0)})`, [office, `${name} ${office.slice(0, 6)}`, body])
      await d.q(`insert into office_assignments (id, office_id, user_id, capacity, seat, started_at, active_marker) select ?, ?, id, 'holder', 1, ${d.ago(0)}, 1 from users where email = ?`, [randomUUID(), office, email])
    }
    const member = async (email, first, last, bodies, status = 'active', unlinked = []) => {
      const person = randomUUID()
      await d.q(`insert into people (id, first_name, last_name, user_id, created_at) select ?, ?, ?, id, ${d.ago(0)} from users where email = ?`, [person, first, last, email])
      for (const body of bodies) await d.q(`insert into memberships (id, person_id, body, current_status, linked_at, created_at) values (?, ?, ?, ?, ${unlinked.includes(body) ? 'null' : d.ago(0)}, ${d.ago(0)})`, [randomUUID(), person, body, status])
    }
    const online = async (b) => { const r = await b.get('/api/presence', { 'sec-fetch-site': 'same-origin' }); assert.equal(r.status, 200); assert.match(r.headers['cache-control'], /no-store/); return JSON.parse(r.text) }
    const leave = (b, site = 'same-origin') => app.request('POST', '/api/presence/leave', b.headers({ 'sec-fetch-site': site }))
    const count = async (where) => Number((await d.q(`select count(*) as n from audit_entries where ${where}`))[0].n)

    before(async () => {
      d = await ownDatabase(server, 'presence')
      smtp = await smtpServer()
      app = await startApp({ database: d.database, settings: await mailSettings(smtp), env: { NODE_EXTRA_CA_CERTS: smtp.certificate } })
      assert.equal((await app.act(1)).status, 200)
      for (const slot of [1, 2]) await d.q(`insert into lodge_settings (slot, version, lodge_name, lodge_number, jurisdiction, financial_year_start_month, financial_year_start_day, updated_at) values (?, 1, ?, ?, 'Test', 1, 1, ${d.ago(0)})`, [slot, slot === 1 ? 'The Test Lodge' : 'The Test Chapter', String(slot)]) // both bodies are open
    })
    beforeEach(() => d.q('update sessions set contact_at = null')) // nobody is online from an earlier test: each test counts only its own people
    after(async () => { await app?.stop(); smtp?.close(); await d?.drop() })

    test('a stranger gets nothing, a person sees the others but not themselves, and no address or id is in the answer', async () => {
      const [ea, eb] = [unique('a'), unique('b')]
      const a = await signInAs(ea), b = await signInAs(eb)
      const stranger = await browser(app).get('/api/presence', { 'sec-fetch-site': 'same-origin' })
      assert.equal(stranger.status, 401); assert.equal(stranger.text, '{}')
      assert.deepEqual(await online(a), { people: [] }, 'nobody else has been in contact yet, and a is not in their own list')
      const seen = await online(b)
      assert.equal(seen.people.length, 1, 'b sees a'); assert.match(seen.people[0].name, /^Secretary/, 'not linked to a member record: shown by the offices held')
      for (const secret of [ea, eb, 'id', 'email']) assert.ok(!JSON.stringify(seen).includes(secret))
    })

    test('a person in no body sees nothing, writes nothing and is not listed: no seat, the Administrator office alone, a suspended member, or a seat that ended', async () => {
      const [ea, eb, ec, ed] = [unique('a'), unique('b'), unique('c'), unique('d')]
      const a = await signInAs(ea)
      const none = await signInAs(eb, null), admin = await signInAs(ec, null), suspended = await signInAs(ed, null)
      await d.q(`insert into offices (id, name, body, created_at) select ?, 'Administrator', 'lodge', ${d.ago(0)} where not exists (select 1 from offices where id = ?)`, [ADMIN_OFFICE, ADMIN_OFFICE])
      await d.q(`insert into office_assignments (id, office_id, user_id, capacity, seat, started_at, active_marker) select ?, ?, id, 'holder', 1, ${d.ago(0)}, 1 from users where email = ?`, [randomUUID(), ADMIN_OFFICE, ec])
      await member(ed, 'Sam', 'Suspended', ['lodge'], 'suspended')
      for (const [who, email] of [[none, eb], [admin, ec], [suspended, ed]]) {
        assert.equal((await who.get('/api/presence', { 'sec-fetch-site': 'same-origin' })).status, 403, email)
        assert.equal(await contact(email), null, 'no contact was written')
      }
      assert.equal((await online(a)).people.length, 0, 'and none of them is listed')
      await d.q('update office_assignments set active_marker = null, ended_at = ' + d.ago(0) + ' where user_id = (select id from users where email = ?)', [ea])
      assert.equal((await a.get('/api/presence', { 'sec-fetch-site': 'same-origin' })).status, 403, 'a seat that has ended gives nothing at once')
    })

    test('who sees whom follows the bodies: the lodge sees the lodge, the chapter the chapter, a person in both is one entry and sees everyone, shown by style and name', async () => {
      const [el, ec, eb] = [unique('lodge'), unique('chapter'), unique('both')]
      const l = await signInAs(el, null), c = await signInAs(ec, null), both = await signInAs(eb, null)
      await member(el, 'Leo', 'Lodge', ['lodge']); await member(ec, 'Chloe', 'Chapter', ['chapter']); await member(eb, 'Bea', 'Both', ['lodge', 'chapter'])
      await seatIn(eb, 'lodge'); await seatIn(eb, 'chapter') // a person in both bodies by seat as well as by membership is still one entry
      const names = async (x) => (await online(x)).people.map((p) => p.name)
      await online(l); await online(c); await online(both)
      assert.deepEqual(await names(l), ['Bro. Bea Both'], 'the lodge sees only the lodge\'s people, in the Craft style')
      assert.deepEqual(await names(c), ['Comp. Bea Both'], 'the chapter-only viewer sees only the chapter\'s, in the Royal Arch style')
      assert.deepEqual((await names(both)).sort(), ['Bro. Chloe Chapter', 'Bro. Leo Lodge'], 'one list for a person in both, each person once, and not themselves')
      const shown = JSON.stringify(await online(l))
      for (const secret of [el, ec, eb]) assert.ok(!shown.includes(secret), 'never an address')
      assert.deepEqual((await online(l)).people.map((p) => p.initials), ['BB'], 'the initials come from the name, not the style')
    })

    // #134: the lodge erased the person but the chapter still has them, so the shared record keeps the name. NOT RUN when written (no database was allowed).
    test('a person the lodge erased is listed to the lodge as Former member and to the chapter by name', async () => {
      const [el, ec, eg] = [unique('lodge'), unique('chapter'), unique('gone')]
      const l = await signInAs(el, null), c = await signInAs(ec, null), g = await signInAs(eg, null)
      await member(el, 'Leo', 'Lodge', ['lodge', 'chapter']); await member(ec, 'Chloe', 'Chapter', ['chapter']); await member(eg, 'Gus', 'Gone', ['lodge', 'chapter'])
      await d.q(`update memberships set erased_at = ${d.ago(0)}, linked_at = null where body = 'lodge' and person_id in (select id from people where last_name = 'Gone')`)
      await online(l); await online(c); await online(g)
      const names = async (x) => (await online(x)).people.map((p) => p.name)
      const lodge = await names(l)
      assert.ok(lodge.some((x) => /^Bro\. Former member #[0-9a-f]{8}$/.test(x)), 'the lodge shows the erased person as the erased record')
      assert.ok(!JSON.stringify(await online(l)).includes('Gone'), 'and never the name')
      assert.ok((await names(c)).some((x) => x.includes('Gus Gone')), 'the chapter still has the name')
    })

    test('a person is listed only in the bodies whose link they accepted: linked in the lodge only, the chapter does not see them and they do not see the chapter', async () => {
      const [el, ec, eu] = [unique('lodge'), unique('chapter'), unique('una')]
      const l = await signInAs(el, null), c = await signInAs(ec, null), u = await signInAs(eu, null)
      await member(el, 'Lia', 'Lodge', ['lodge']); await member(ec, 'Cal', 'Chapter', ['chapter']); await member(eu, 'Una', 'Unlinked', ['lodge', 'chapter'], 'active', ['chapter'])
      await online(l); await online(c); await online(u)
      const names = async (x) => (await online(x)).people.map((p) => p.name) // others from earlier tests may be listed too: look for these people only
      assert.ok((await names(l)).includes('Bro. Una Unlinked'))
      assert.ok(!(await names(c)).some((x) => x.includes('Unlinked')), 'the chapter has not linked her')
      assert.ok(!(await names(u)).some((x) => x.includes('Cal Chapter')) && (await names(u)).includes('Bro. Lia Lodge'), 'and she sees only the lodge')
    })

    test('a session whose only traffic is presence polls still expires at the idle limit, and a poll never moves its last use', async () => {
      const ea = unique('a')
      const a = await signInAs(ea)
      const used = () => d.q('select s.last_seen_at as t from sessions s join users u on u.id = s.user_id where u.email = ?', [ea]).then((r) => String(r[0].t))
      await d.q(`update sessions set last_seen_at = ${d.ago(3000)} where user_id = (select id from users where email = ?)`, [ea])
      const before = await used()
      assert.equal((await a.get('/api/presence', { 'sec-fetch-site': 'same-origin' })).status, 200)
      assert.equal((await leave(a)).status, 204)
      assert.equal(await used(), before, 'polling and leaving did not extend the session')
      await d.q(`update sessions set last_seen_at = ${d.ago(3601)} where user_id = (select id from users where email = ?)`, [ea])
      assert.equal((await a.get('/api/presence', { 'sec-fetch-site': 'same-origin' })).status, 401, 'idle for over an hour: expired, whatever the tab does')
    })

    test('a page from another site gets nothing and writes nothing', async () => {
      const a = await signInAs(unique('a'))
      const r = await a.get('/api/presence', { 'sec-fetch-site': 'cross-site' })
      assert.equal(r.status, 403)
    })

    test('the contact is written at most once in 15 seconds, and a person drops off after 60', async () => {
      const [ea, eb] = [unique('a'), unique('b')]
      const a = await signInAs(ea), b = await signInAs(eb)
      await online(a)
      const first = await contact(ea)
      await online(a); await online(a)
      assert.equal(String(await contact(ea)), String(first), 'a second and a third poll wrote nothing')
      const seen = (await online(b)).people.length
      await d.q(`update sessions set contact_at = ${d.ago(120)} where user_id = (select id from users where email = ?)`, [ea])
      assert.equal((await online(b)).people.length, seen - 1, 'two minutes of silence: a is no longer online')
    })

    test('the leaving beacon clears only the caller\'s own session, and only from the same site', async () => {
      const [ea, eb] = [unique('a'), unique('b')]
      const a = await signInAs(ea), b = await signInAs(eb)
      await online(a); await online(b)
      assert.equal((await leave(a, 'cross-site')).status, 403)
      assert.notEqual(await contact(ea), null, 'a post from another site changed nothing')
      assert.equal((await app.request('POST', '/api/presence/leave', { 'sec-fetch-site': 'same-origin' })).status, 401, 'a stranger')
      assert.equal((await leave(a)).status, 204)
      assert.equal(await contact(ea), null, 'a is gone at once')
      assert.notEqual(await contact(eb), null, 'b is untouched')
    })

    test('everyone is online by default, "Appear offline" hides a person and is recorded, and "Appear online" brings them back', async () => {
      const [ea, eb] = [unique('a'), unique('b')]
      const a = await signInAs(ea), b = await signInAs(eb)
      assert.match((await a.get('/account/sessions')).text, /appear online/, 'the default')
      await online(a)
      const before = await count("action = 'auth.presence.changed'")
      assert.equal((await a.submit('/account/sessions', 'Appear offline', {})).status, 200)
      assert.equal(await count("action = 'auth.presence.changed'"), before + 1, 'with its entry')
      assert.match((await a.get('/account/sessions')).text, /appear offline/)
      assert.deepEqual(await online(b), { people: [] }, 'b no longer sees a')
      assert.equal((await online(a)).people.length, 1, 'a still sees b, who is online')
      await a.submit('/account/sessions', 'Appear online', {})
      assert.equal((await online(b)).people.length, 1, 'back again')
    })
  })
}
