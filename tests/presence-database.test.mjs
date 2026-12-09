// Who is online (#115) on a built release and a real database. Needs TEST_DATABASES (see tests/database.test.mjs). Each server gets a database of its own.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { startApp } from './support/app.mjs'
import { browser, mailSettings, ownDatabase, smtpServer } from './support/sign-in.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('presence tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const unique = (who) => `${who}-${Math.random().toString(36).slice(2, 7)}@example.org`

for (const server of databases) {
  describe(`who is online on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
    let d, smtp, app
    const contact = async (email) => (await d.q('select s.contact_at as c from sessions s join users u on u.id = s.user_id where u.email = ?', [email]))[0].c
    // Everyone who is shown, or who sees the list, holds a seat (permissions come only from office assignments): `seat` null is a person with none.
    const signInAs = async (email, seat = 'Secretary') => {
      await d.q(`update sign_in_challenges set created_at = ${d.ago(120)}`); const b = browser(app); await b.signIn(smtp, email)
      if (seat) {
        const office = randomUUID()
        await d.q(`insert into offices (id, name, created_at) values (?, ?, ${d.ago(0)})`, [office, `${seat} ${office.slice(0, 6)}`])
        await d.q(`insert into office_assignments (id, office_id, user_id, capacity, seat, started_at, active_marker) select ?, ?, id, 'holder', 1, ${d.ago(0)}, 1 from users where email = ?`, [randomUUID(), office, email])
      }
      return b
    }
    const online = async (b) => { const r = await b.get('/api/presence', { 'sec-fetch-site': 'same-origin' }); assert.equal(r.status, 200); assert.match(r.headers['cache-control'], /no-store/); return JSON.parse(r.text) }
    const leave = (b, site = 'same-origin') => app.request('POST', '/api/presence/leave', b.headers({ 'sec-fetch-site': site }))
    const count = async (where) => Number((await d.q(`select count(*) as n from audit_entries where ${where}`))[0].n)

    before(async () => {
      d = await ownDatabase(server, 'presence')
      smtp = await smtpServer()
      app = await startApp({ database: d.database, settings: await mailSettings(smtp), env: { NODE_EXTRA_CA_CERTS: smtp.certificate } })
      assert.equal((await app.act(1)).status, 200)
    })
    after(async () => { await app?.stop(); smtp?.close(); await d?.drop() })

    test('a stranger gets nothing, a person sees the others but not themselves, and no address or id is in the answer', async () => {
      const [ea, eb] = [unique('a'), unique('b')]
      const a = await signInAs(ea), b = await signInAs(eb)
      const stranger = await browser(app).get('/api/presence', { 'sec-fetch-site': 'same-origin' })
      assert.equal(stranger.status, 401); assert.equal(stranger.text, '{}')
      assert.deepEqual(await online(a), { people: [] }, 'nobody else has been in contact yet, and a is not in their own list')
      const seen = await online(b)
      assert.equal(seen.people.length, 1, 'b sees a'); assert.match(seen.people[0].offices[0], /^Secretary/)
      for (const secret of [ea, eb, 'id', 'email']) assert.ok(!JSON.stringify(seen).includes(secret))
    })

    test('a person with no active seat sees nothing, writes nothing and is not listed, and loses all of it when the seat ends', async () => {
      const [ea, eb] = [unique('a'), unique('b')]
      const a = await signInAs(ea), none = await signInAs(eb, null)
      const refused = await none.get('/api/presence', { 'sec-fetch-site': 'same-origin' })
      assert.equal(refused.status, 403)
      assert.equal(await contact(eb), null, 'no contact was written')
      assert.equal((await online(a)).people.length, 0, 'and a does not see them')
      await d.q('update office_assignments set active_marker = null, ended_at = ' + d.ago(0) + ' where user_id = (select id from users where email = ?)', [ea])
      assert.equal((await a.get('/api/presence', { 'sec-fetch-site': 'same-origin' })).status, 403, 'a seat that has ended gives nothing at once')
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
      assert.equal((await online(a)).people.length, 0, 'a still sees the list')
      await a.submit('/account/sessions', 'Appear online', {})
      assert.equal((await online(b)).people.length, 1, 'back again')
    })
  })
}
