// Who is online (#115) on a built release and a real database. NOT YET RUN when written. Needs TEST_DATABASES (see tests/database.test.mjs).
// Rules: a person with an ordinary office sees the others by office and never by address; not themselves; the Administrator office alone sees nothing;
// "Appear offline" hides a person (and writes one history entry only when it changes); the last contact is written at most once in 10 seconds; a person
// drops out after a minute or when they leave; a stranger and a request from another origin are refused.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { startApp } from './support/app.mjs'
import { browser, makeAdministrator, ownDatabase, recover } from './support/sign-in.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('presence tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const emails = { admin: 'presence-admin@example.org', sec: 'presence-sec@example.org', tre: 'presence-tre@example.org' }

for (const server of databases) describe(`who is online on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
  let d, app, ids, admin, sec, tre
  const same = { 'sec-fetch-site': 'same-origin' }
  const poll = (b, extra = same, query = '') => app.request('POST', `/api/presence${query}`, b.headers(extra))
  const online = async (b) => JSON.parse((await poll(b)).text).online
  const seen = async (user) => (await d.q('select seen_at as s from presence where user_id = ?', [user]))[0]?.s ?? null
  const officeFor = async (user, name) => {
    const office = randomUUID()
    await d.q(`insert into offices (id, name, created_at) values (?, ?, ${d.ago(0)})`, [office, name])
    await d.q(`insert into office_assignments (id, office_id, user_id, started_at, active_marker, capacity, seat) values (?, ?, ?, ${d.ago(0)}, 1, 'holder', 1)`, [randomUUID(), office, user])
  }
  before(async () => {
    d = await ownDatabase(server, 'presence')
    app = await startApp({ database: d.database })
    assert.equal((await app.act(1)).status, 200, 'the pilot button applies the migrations')
    ids = { admin: await makeAdministrator(d, emails.admin) }
    for (const [key, name] of [['sec', 'Secretary'], ['tre', 'Treasurer']]) {
      ids[key] = randomUUID()
      await d.q(`insert into users (id, email, created_at) values (?, ?, ${d.ago(0)})`, [ids[key], emails[key]])
      await officeFor(ids[key], name)
    }
    ;[admin, sec, tre] = [browser(app), browser(app), browser(app)]
    await recover(app, admin, emails.admin); await recover(app, sec, emails.sec); await recover(app, tre, emails.tre)
  })
  after(async () => { await app?.stop(); await d?.drop() })

  test('the others are listed by office, never by address, and never the caller', async () => {
    await online(tre)
    const seenBySec = await online(sec)
    assert.deepEqual(seenBySec.map((p) => p.name), ['Treasurer'])
    assert.equal(seenBySec[0].initials, 'T')
    assert.ok(!(await poll(sec)).text.includes('@'), 'no address in the answer')
    assert.ok(!(await online(tre)).some((p) => p.name === 'Treasurer'), 'not themselves')
    const page = (await sec.get('/online')).text
    assert.match(page, /Treasurer/); assert.ok(!page.includes(emails.tre))
  })

  test('the Administrator office alone is shown no list and is not in one; a stranger and another origin are refused', async () => {
    assert.equal((await poll(admin)).status, 403)
    assert.ok(!(await online(sec)).some((p) => p.name === 'Administrator'))
    assert.equal((await poll(browser(app))).status, 403, 'a stranger')
    assert.equal((await poll(sec, { 'sec-fetch-site': 'cross-site' })).status, 403, 'another site')
    assert.equal((await poll(sec, {})).status, 403, 'neither a fetch-site header nor an Origin')
    assert.match((await sec.get('/online')).text, /online/)
    assert.match((await admin.get('/online')).text, /Not signed in, or not allowed/)
  })

  test('the last contact is written at most once in 10 seconds, and only the last contact is kept', async () => {
    await online(sec)
    const first = await seen(ids.sec)
    await online(sec); await online(sec)
    assert.equal(String(await seen(ids.sec)), String(first), 'a second beat inside 10 seconds writes nothing')
    await d.q(`update presence set seen_at = ${d.ago(11)} where user_id = ?`, [ids.sec])
    await online(sec)
    assert.ok(new Date(await seen(ids.sec)) > new Date(Date.now() - 5000), 'after 10 seconds it is written again')
    assert.equal((await d.q('select count(*) as n from presence where user_id = ?', [ids.sec]))[0].n.toString(), '1', 'one row, overwritten')
  })

  test('a person drops out after about a minute, or at once when they leave', async () => {
    await online(tre)
    assert.equal((await online(sec)).length, 1)
    await d.q(`update presence set seen_at = ${d.ago(61)} where user_id = ?`, [ids.tre])
    assert.equal((await online(sec)).length, 0, 'over a minute: dropped')
    await online(tre)
    assert.equal((await poll(tre, same, '?leave')).status, 204)
    assert.equal((await online(sec)).length, 0, 'left at once')
  })

  test('Appear offline hides a person, writes one history entry only when it changes, and can be undone', async () => {
    const before = async () => Number((await d.q("select count(*) as n from audit_entries where action like 'auth.presence.%'"))[0].n)
    const start = await before()
    await tre.submit('/account/sessions', 'Appear offline', { what: 'presence', to: 'offline' })
    assert.equal(await before(), start + 1)
    await tre.submit('/account/sessions', 'Show me as online', { what: 'presence', to: 'offline' })
    assert.equal(await before(), start + 1, 'pressing it again changes nothing, so nothing is recorded')
    await online(tre)
    assert.equal(await seen(ids.tre), null, 'an offline person writes no contact')
    assert.equal((await online(sec)).length, 0)
    await tre.submit('/account/sessions', 'Show me as online', { what: 'presence', to: 'online' })
    await online(tre)
    assert.equal((await online(sec)).length, 1)
    assert.equal(await before(), start + 2)
  })

  test('the poll is not the person\'s activity: it does not move the session\'s last-used time, so an open tab with only the poll goes idle (#191)', async () => {
    const lastSeen = async () => String((await d.q('select last_seen_at as t from sessions where user_id = ?', [ids.sec]))[0].t)
    await d.q(`update sessions set last_seen_at = ${d.ago(600)} where user_id = ?`, [ids.sec])
    const start = await lastSeen()
    await online(sec); await online(sec)
    assert.equal(await lastSeen(), start, 'two polls leave the last-used time as it was')
    assert.equal((await poll(sec, same, '?leave')).status, 204)
    assert.equal(await lastSeen(), start, 'and so does leaving')
    await d.q(`update sessions set last_seen_at = ${d.ago(61 * 60)} where user_id = ?`, [ids.sec])
    assert.equal((await poll(sec)).status, 403, 'past the idle limit the poll does not bring the session back')
    await d.q(`update sessions set last_seen_at = ${d.ago(0)} where user_id = ?`, [ids.sec])
  })

  test('signing out drops the person from the list at once', async () => {
    await online(tre)
    assert.equal((await online(sec)).length, 1)
    await tre.submit('/home', 'Sign out', {}) // the menu's own button, as a browser without script presses it
    assert.equal((await online(sec)).length, 0)
  })
})
