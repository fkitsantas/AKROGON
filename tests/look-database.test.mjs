// The look of the whole installation (issue 97) on a built release with real databases. Needs TEST_DATABASES (see tests/database.test.mjs) and a release in dist/.
// Every request is made as a browser without JavaScript does. NOT RUN when this file was written: the Mac that wrote it had no build and no database.
import assert from 'node:assert/strict'
import { after, before, describe, test } from 'node:test'
import { startApp } from './support/app.mjs'
import { randomUUID } from 'node:crypto'
import { ADMIN_OFFICE, browser, makeAdministrator, ownDatabase, recover } from './support/sign-in.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('look tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const ADMIN = 'look-admin@example.org'
const OTHER = 'look-other@example.org'
const lookOf = (html) => html.match(/<html[^>]*\sdata-look="([^"]*)"/)?.[1]

for (const server of databases) describe(`look on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
  let d, app, a, anyone
  const entries = () => d.q("select actor_name, changes from audit_entries where action = 'lodge.look.set' order by created_at, id")
  const rows = () => d.q('select slot, look from installation_settings')
  before(async () => {
    d = await ownDatabase(server, 'look')
    app = await startApp({ database: d.database })
    anyone = browser(app)
    // Before the database changes are applied there is no table to read: the page still comes, in Full colour.
    const early = await anyone.get('/sign-in')
    assert.ok(early.status < 500, 'the page comes')
    assert.ok([undefined, 'full'].includes(lookOf(early.text)), 'and is in Full colour (a page the proxy answers by itself has no look at all)')
    assert.equal((await app.act(1)).status, 200, 'the pilot button applies the migrations')
    // The page before the tables existed could not read the look, so for a few seconds every page is Full colour without a new read (look.ts). Wait that out.
    await new Promise((resolve) => setTimeout(resolve, 5200))
    await makeAdministrator(d, ADMIN)
    a = browser(app)
    await recover(app, a, ADMIN)
  })
  after(async () => { await app?.stop(); await d?.drop() })

  test('the default is Full colour, in the first HTML of every kind of page', async () => {
    assert.deepEqual(await rows(), [])
    for (const [who, url] of [[anyone, '/sign-in'], [a, '/home'], [a, '/settings'], [a, '/no-such-page']]) assert.equal(lookOf((await who.get(url)).text), 'full', url)
  })

  test('the Administrator sees both pictures as a radio group, with the present look chosen', async () => {
    const html = (await a.get('/settings')).text
    assert.equal([...html.matchAll(/<input[^>]*type="radio"[^>]*name="look"/g)].length, 2)
    assert.match(html, /<input[^>]*value="full"[^>]*checked|<input[^>]*checked[^>]*value="full"/)
    assert.match(html, /data-look="original"[^>]*aria-hidden="true"|aria-hidden="true"[^>]*data-look="original"/, 'the small picture of the second look is drawn from its own colours')
  })

  test('saving Original changes every page at once, for people who are signed out too, and writes one entry', async () => {
    const saved = await a.submit('/settings', 'Save the look', { look: 'original' })
    assert.ok(saved.status < 400)
    assert.equal(lookOf(saved.text), 'original', 'without script, the page that comes back after the form is sent is already in the new look')
    assert.deepEqual((await rows()).map((r) => [Number(r.slot), r.look]), [[1, 'original']])
    const made = await entries()
    assert.equal(made.length, 1)
    assert.equal(made[0].actor_name, ADMIN)
    const changes = typeof made[0].changes === 'string' ? JSON.parse(made[0].changes) : made[0].changes
    assert.deepEqual(changes, { look: { from: 'full', to: 'original' } })
    for (const [who, url] of [[anyone, '/sign-in'], [a, '/home'], [a, '/settings'], [a, '/audit']]) assert.equal(lookOf((await who.get(url)).text), 'original', url)
    assert.match((await a.get('/audit')).text, /changed the look of the pages to Original/)
  })

  test('saving the same look again changes nothing and writes nothing', async () => {
    await a.submit('/settings', 'Save the look', { look: 'original' })
    assert.equal((await entries()).length, 1)
  })

  test('a value that is not one of the two looks is refused: nothing is stored and nothing is written', async () => {
    for (const look of ['red', '', 'original; background:red', 'Original']) {
      await a.submit('/settings', 'Save the look', { look }, { refusal: true })
      assert.deepEqual((await rows()).map((r) => r.look), ['original'])
    }
    assert.equal((await entries()).length, 1)
  })

  test('a person who may not change settings is refused by the service, even with the form of the Administrator in their hands', async () => {
    await d.q(`insert into users (id, email, created_at) values ('00000000-0000-4000-8000-0000000000aa', ?, ${d.ago(0)})`, [OTHER])
    const b = browser(app)
    await recover(app, b, OTHER)
    // Their own settings page shows them nothing to press.
    assert.doesNotMatch((await b.get('/settings')).text, /Save the look/)
    await b.submit('/settings', 'Save the look', { look: 'full' }, { from: a, refusal: true })
    assert.deepEqual((await rows()).map((r) => r.look), ['original'])
    assert.equal((await entries()).length, 1)
  })

  test('the look can be changed back, and a database that cannot be read gives Full colour and a page that still comes', async () => {
    await a.submit('/settings', 'Save the look', { look: 'full' })
    assert.equal(lookOf((await anyone.get('/sign-in')).text), 'full')
    assert.equal((await entries()).length, 2)
    await a.submit('/settings', 'Save the look', { look: 'original' })
    assert.equal(lookOf((await anyone.get('/sign-in')).text), 'original')
    await d.q('alter table installation_settings rename to installation_settings_away')
    try {
      const page = await anyone.get('/sign-in')
      assert.equal(page.status, 200)
      assert.equal(lookOf(page.text), 'full', 'no table, no look, and no failure')
    } finally { await d.q('alter table installation_settings_away rename to installation_settings') }
  })

  test('two people saving the first look at once: one saves, the other is told it changed, nothing is half done, and no one meets an error page', async () => {
    await d.q('delete from installation_settings')
    const before = (await entries()).length
    const b = browser(app); await recover(app, b, 'look-admin2@example.org') // a second Administrator, in seat 2
    const user = (await d.q('select id from users where email = ?', ['look-admin2@example.org']))[0].id
    await d.q(`insert into office_assignments (id, office_id, user_id, started_at, active_marker, capacity, seat) values (?, ?, ?, ${d.ago(0)}, 1, 'holder', 2)`, [randomUUID(), ADMIN_OFFICE, user])
    const answers = await Promise.all([a, b].map((who) => who.submit('/settings', 'Save the look', { look: 'original' }, { refusal: true })))
    assert.ok(answers.every((r) => r.status < 500), answers.map((r) => r.status).join(' '))
    assert.deepEqual((await rows()).map((r) => r.look), ['original'], 'one row')
    assert.equal((await entries()).length, before + 1, 'one entry')
    const texts = answers.map((r) => r.text.replaceAll('<!-- -->', ''))
    assert.ok(texts.every((t) => !/could not be done/.test(t)), 'nobody reads "Nothing was changed. Please try again."')
    assert.ok(texts.some((t) => /The look was saved/.test(t)), 'the winner')
    // The loser is either told that someone else saved at the same moment, or came second in line and saw the look already in use.
    assert.ok(texts.some((t) => /at the same moment|already in use/.test(t)), 'the other')
  })
})
