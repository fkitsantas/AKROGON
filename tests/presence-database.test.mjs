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
  // Who sees whom follows the bodies (#115, owner's rule): `fresh()` is a new person who has signed in, `seatIn` an office of a body, `member` a member record linked to them.
  const fresh = async () => {
    const email = `presence-${randomUUID().slice(0, 8)}@example.org`, id = randomUUID(), b = browser(app)
    await d.q(`insert into users (id, email, created_at) values (?, ?, ${d.ago(0)})`, [id, email])
    await recover(app, b, email)
    return { id, email, b }
  }
  const seatIn = async (user, body) => {
    const office = randomUUID()
    await d.q(`insert into offices (id, name, body, created_at) values (?, ?, ?, ${d.ago(0)})`, [office, `Steward ${office.slice(0, 6)}`, body])
    const seat = randomUUID()
    await d.q(`insert into office_assignments (id, office_id, user_id, capacity, seat, started_at, active_marker) values (?, ?, ?, 'holder', 1, ${d.ago(0)}, 1)`, [seat, office, user])
    return seat
  }
  const member = async (user, first, last, bodies, status = 'active', unlinked = []) => {
    const person = randomUUID()
    await d.q(`insert into people (id, first_name, last_name, user_id, created_at) values (?, ?, ?, ?, ${d.ago(0)})`, [person, first, last, user])
    for (const body of bodies) await d.q(`insert into memberships (id, person_id, body, current_status, linked_at, created_at) values (?, ?, ?, ?, ${unlinked.includes(body) ? 'null' : d.ago(0)}, ${d.ago(0)})`, [randomUUID(), person, body, status])
  }
  const named = async (b) => (await online(b)).map((p) => p.name).filter((n) => !/^(Secretary|Treasurer)/.test(n)) // others from earlier tests may be listed too
  before(async () => {
    d = await ownDatabase(server, 'presence')
    app = await startApp({ database: d.database })
    assert.equal((await app.act(1)).status, 200, 'the pilot button applies the migrations')
    for (const slot of [1, 2]) await d.q(`insert into lodge_settings (slot, version, lodge_name, lodge_number, jurisdiction, financial_year_start_month, financial_year_start_day, updated_at) values (?, 1, ?, ?, 'Test', 1, 1, ${d.ago(0)})`, [slot, slot === 1 ? 'The Test Lodge' : 'The Test Chapter', String(slot)]) // both bodies are open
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

  test('a person in no body sees nothing and is not listed: no seat, the Administrator office alone, a suspended member, or a seat that ended', async () => {
    const [a, none, suspended] = [await fresh(), await fresh(), await fresh()]
    const seat = await seatIn(a.id, 'lodge')
    await member(suspended.id, 'Sam', 'Suspended', ['lodge'], 'suspended')
    await online(a.b)
    for (const who of [none, suspended, admin]) assert.equal((await poll(who.b ?? who)).status, 403)
    assert.equal(await seen(none.id), null, 'no contact was written')
    assert.ok(!(await named(a.b)).some((n) => /Suspended/.test(n)), 'and none of them is listed')
    await d.q(`update office_assignments set active_marker = null, ended_at = ${d.ago(0)} where id = ?`, [seat])
    assert.equal((await poll(a.b)).status, 403, 'a seat that has ended gives nothing at once')
  })

  test('who sees whom follows the bodies: the lodge sees the lodge, the chapter the chapter, a person in both is one entry and sees everyone, shown by style and name', async () => {
    const [l, c, both] = [await fresh(), await fresh(), await fresh()]
    await member(l.id, 'Leo', 'Lodge', ['lodge']); await member(c.id, 'Chloe', 'Chapter', ['chapter']); await member(both.id, 'Bea', 'Both', ['lodge', 'chapter'])
    await seatIn(both.id, 'lodge'); await seatIn(both.id, 'chapter') // in both bodies by seat as well as by membership: still one entry
    await online(l.b); await online(c.b); await online(both.b)
    const lodge = await named(l.b), chapter = await named(c.b)
    assert.deepEqual(lodge.filter((n) => /Bea|Chloe/.test(n)), ['Bro. Bea Both'], "the lodge sees only the lodge's people, in the Craft style")
    assert.deepEqual(chapter.filter((n) => /Bea|Leo/.test(n)), ['Comp. Bea Both'], "the chapter-only viewer sees only the chapter's, in the Royal Arch style")
    assert.deepEqual((await named(both.b)).filter((n) => /Chloe|Leo|Bea/.test(n)).sort(), ['Bro. Chloe Chapter', 'Bro. Leo Lodge'], 'one list for a person in both: each person once, and not themselves')
    const text = JSON.stringify(await online(l.b))
    for (const secret of [l.email, c.email, both.email]) assert.ok(!text.includes(secret), 'never an address')
    assert.ok((await online(l.b)).some((p) => p.name === 'Bro. Bea Both' && p.initials === 'BB'), 'the initials come from the name, not the style')
  })

  // #134: the lodge erased the person but the chapter still has them, so the shared record keeps the name.
  test('a person the lodge erased is listed to the lodge as Former member and to the chapter by name', async () => {
    const [l, c, g] = [await fresh(), await fresh(), await fresh()]
    await member(l.id, 'Lex', 'Lodge', ['lodge', 'chapter']); await member(c.id, 'Cat', 'Chapter', ['chapter']); await member(g.id, 'Gus', 'Gone', ['lodge', 'chapter'])
    await d.q(`update memberships set erased_at = ${d.ago(0)}, linked_at = null where body = 'lodge' and person_id in (select id from people where last_name = 'Gone')`)
    await online(l.b); await online(c.b); await online(g.b)
    assert.ok((await named(l.b)).some((x) => /^Bro\. Former member #[0-9a-f]{8}$/.test(x)), 'the lodge shows the erased person as the erased record')
    assert.ok(!JSON.stringify(await online(l.b)).includes('Gone'), 'and never the name')
    assert.ok((await named(c.b)).some((x) => x.includes('Gus Gone')), 'the chapter still has the name')
  })

  test('a person is listed only in the bodies whose link they accepted: linked in the lodge only, the chapter does not see them and they do not see the chapter', async () => {
    const [l, c, u] = [await fresh(), await fresh(), await fresh()]
    await member(l.id, 'Lia', 'Lodgeford', ['lodge']); await member(c.id, 'Cal', 'Chapterford', ['chapter']); await member(u.id, 'Una', 'Unlinked', ['lodge', 'chapter'], 'active', ['chapter'])
    await online(l.b); await online(c.b); await online(u.b)
    assert.ok((await named(l.b)).includes('Bro. Una Unlinked'))
    assert.ok(!(await named(c.b)).some((x) => x.includes('Unlinked')), 'the chapter has not linked her')
    const hers = await named(u.b)
    assert.ok(!hers.some((x) => x.includes('Cal Chapterford')) && hers.includes('Bro. Lia Lodgeford'), 'and she sees only the lodge')
  })
})
