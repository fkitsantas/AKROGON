// Home, the history and the start page on a built release with real databases (issue 75). Needs TEST_DATABASES (see tests/database.test.mjs) and a release in dist/.
// Every request is made as a browser without JavaScript does. NOT RUN when this file was written: the Mac that wrote it has no database.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { startApp } from './support/app.mjs'
import { downgradeOffices } from './support/offices-down.mjs'
import { browser, makeAdministrator, ownDatabase, recover } from './support/sign-in.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('home tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const ADMIN = 'home-admin@example.org'

for (const server of databases) describe(`home and history on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
  let d, app, a, admin
  before(async () => {
    d = await ownDatabase(server, 'home')
    app = await startApp({ database: d.database })
    assert.equal((await app.act(1)).status, 200, 'the pilot button applies the migrations')
    admin = await makeAdministrator(d, ADMIN)
    a = browser(app)
    await recover(app, a, ADMIN)
  })
  after(async () => { await app?.stop(); await d?.drop() })

  // The Administrator also holds an office with tasks, put in the tables directly.
  const officeWithTasks = async (name) => {
    const office = randomUUID()
    await d.q(`insert into offices (id, name, created_at) values (?, ?, ${d.ago(0)})`, [office, name])
    await d.q('insert into office_permissions (id, office_id, capacity, permission) values (?, ?, ?, ?)', [randomUUID(), office, 'holder', 'tasks.manage'])
    await d.q(`insert into office_assignments (id, office_id, user_id, started_at, active_marker, capacity, seat) values (?, ?, ?, ${d.ago(0)}, 1, 'holder', 1)`, [randomUUID(), office, admin])
    return office
  }
  const task = async (office, title, dueDaysAgo) => {
    const id = randomUUID()
    await d.q(`insert into office_tasks (id, office_id, title, due_at, status, created_by, created_at, updated_at) values (?, ?, ?, ${dueDaysAgo === null ? 'null' : d.ago(dueDaysAgo * 86400)}, 'open', ?, ${d.ago(0)}, ${d.ago(0)})`, [id, office, title, admin])
    return id
  }

  test('a person who holds an office sees its overdue task, ticks it as a plain form, and has a way back on the page', async () => {
    const office = await officeWithTasks('Home Test Office')
    const late = await task(office, 'Order the wreaths', 3), later = await task(office, 'Book the hall', null)
    const home = (await a.get('/home')).text
    assert.match(home, /1 task is overdue in Home Test Office/)
    assert.match(home, /Order the wreaths/); assert.match(home, /Book the hall/)
    assert.match(home, /Needs attention/, 'the Administrator rows are there too (no backup yet)')
    await a.submit('/home', `value="${late}"`)
    assert.equal((await d.q('select status from office_tasks where id = ?', [late]))[0].status, 'done')
    assert.equal((await d.q('select status from office_tasks where id = ?', [later]))[0].status, 'open')
    const after = (await a.get('/home')).text
    assert.match(after, /Done recently/); assert.match(after, /Reopen/)
    assert.doesNotMatch(after, /task is overdue/)
    await a.submit('/home', `value="${late}"`)
    assert.equal((await d.q('select status from office_tasks where id = ?', [late]))[0].status, 'open', 'Reopen is the way back')
  })

  test('an Administrator opens Home when the offices change has not been applied: every other part says so, and the waiting change is the first thing shown', async () => {
    await downgradeOffices((sql) => d.q(sql), server.server === 'postgres')
    const home = await a.get('/home')
    assert.equal(home.status, 200)
    assert.doesNotMatch(home.text, /Application error|Internal Server Error/)
    assert.match(home.text, /Not available now|Could not be read/, 'what could not be read is said, never left out as if well')
    assert.doesNotMatch(home.text, /Nothing needs doing/, 'a page that could not look at everything does not say all is well')
    assert.match(home.text, /bringing up to date/, 'the Administrator rows do not depend on the offices tables')
    assert.equal((await a.get('/audit')).status, 200, 'the history reads only columns an older copy has')
    assert.equal((await a.get('/audit?kind=tasks&person=x')).status, 200)
  })

  test('the history is narrowed on the server, and a value that makes no sense is ignored', async () => {
    for (let i = 0; i < 35; i++) await d.q(`insert into audit_entries (id, actor_kind, actor_name, office_name, action, record_type, record_id, result, created_at) values (?, 'person', ?, 'Secretary', ?, 'office_task', ?, 'success', ${d.ago(i + 1)})`, [randomUUID(), i % 2 ? 'odd@example.org' : 'even@example.org', i % 5 ? 'task.added' : 'backup.created', String(i)])
    const all = (await a.get('/audit')).text
    assert.match(all, /added a task/); assert.match(all, /Show older changes/, '35 entries do not fit in one page of 30')
    assert.doesNotMatch(all, /<b>[^<]*task\.added/, 'the sentence, not the code, is what is shown first')
    const mine = (await a.get('/audit?person=odd%40example')).text
    assert.match(mine, /odd@example\.org/); assert.doesNotMatch(mine, /<b>even@example\.org/)
    assert.doesNotMatch((await a.get('/audit?kind=backups')).text, /<b>[^<]*added a task/)
    for (const bad of ['?kind=%27%3B--&from=nope&to=2026-13-45&cursor=zzz', '?person=%25&office=_&person=a&person=b']) assert.equal((await a.get(`/audit${bad}`)).status, 200, bad)
    const next = /href="(\/audit\?cursor=[^"]+)"/.exec(all)?.[1].replaceAll('&amp;', '&')
    assert.ok(next, 'a link to the older ones')
    assert.doesNotMatch((await a.get(next)).text, /Show older changes/, 'the second page is the last')
    assert.match((await browser(app).get('/audit')).text, /Sign in first/, 'a stranger gets no history')
  })

  test('the start page names the lodge, or Akrogon, and never fails; a missing page leads home', async () => {
    const start = await browser(app).get('/')
    assert.equal(start.status, 200)
    assert.match(start.text, /Sign in to the lodge/)
    assert.doesNotMatch(start.text, /hosting test|Akrogon pilot/)
    const missing = await browser(app).get('/no-such-page-here')
    assert.equal(missing.status, 404)
    assert.match(missing.text, /Page not found/); assert.match(missing.text, /Go to the start page/)
    assert.match((await a.get('/no-such-page-here')).text, /Go to Home/, 'a signed-in person keeps their menu and a way back')
  })
})
