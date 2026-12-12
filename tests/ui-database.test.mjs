// The members' shell on a built release (issue 75): what a stranger, a person without an office, an Administrator and a person with two offices
// are shown, and that a database that is down gives a page and not a crash. A hidden link is not an authorisation, so every case also asks the
// page behind the link. Needs TEST_DATABASES (see tests/database.test.mjs) for the first part and a release in dist/ for both.
// Every request is made as a browser without JavaScript does. A failure names the step.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { startApp } from './support/app.mjs'
import { ADMIN_OFFICE, SESSION, browser, mailSettings, makeAdministrator, ownDatabase, smtpServer } from './support/sign-in.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('shell tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const unique = (who) => `${who}-${Math.random().toString(36).slice(2, 7)}@example.org`
const PAGES = ['/home', '/notices', '/settings', '/handovers', '/audit', '/backups', '/updates', '/account/sessions', '/offices']
// The menu for a wide screen: the first nav of the page. Its links, in order.
const menu = (html) => [...(html.match(/<nav class="wide"[^>]*>([^]*?)<\/nav>/)?.[1] ?? '').matchAll(/href="([^"]+)"/g)].map((m) => m[1])

for (const server of databases) {
  describe(`the members' shell on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
    let d, smtp, app
    const noOffices = () => d.q('delete from office_assignments') // one active Administrator at a time: each test starts with nobody holding an office
    const signInAs = async (email) => { await d.q(`update sign_in_challenges set created_at = ${d.ago(120)}`); const b = browser(app); await b.signIn(smtp, email); return b }

    before(async () => {
      d = await ownDatabase(server, 'shell')
      smtp = await smtpServer()
      app = await startApp({ database: d.database, settings: await mailSettings(smtp), env: { NODE_EXTRA_CA_CERTS: smtp.certificate } })
      assert.equal((await app.act(1)).status, 200, 'the pilot button applies the migrations')
    })
    after(async () => { await app?.stop(); smtp?.close(); await d?.drop() })

    // Issue 101: Cloudflare's Email Address Obfuscation rewrites addresses in a page into a script unless the page says no-transform.
    test('a page with addresses is sent with no-transform and no-store, and a static file keeps its own header', async () => {
      const admin = unique('admin')
      await noOffices()
      await makeAdministrator(d, admin)
      const b = await signInAs(admin)
      for (const url of ['/offices', '/audit', '/handovers', '/sign-in']) {
        const r = await b.get(url)
        assert.equal(r.status, 200, url)
        const cache = r.headers['cache-control'] ?? ''
        assert.match(cache, /(^|, )no-transform(,|$)/, url)
        assert.match(cache, /(^|, )no-store(,|$)/, url)
      }
      assert.match((await b.get('/offices')).text, new RegExp(admin.replace(/[.+]/g, '\\$&')), 'the page does show an address')
      const html = (await b.get('/sign-in')).text
      const sheet = html.match(/href="(\/_next\/static\/[^"?]+\.css)/)?.[1]
      assert.ok(sheet, 'the page names its stylesheet: ' + (html.match(/<link[^>]*>/g) ?? []).join(' '))
      const file = await app.request('GET', sheet)
      assert.equal(file.status, 200)
      assert.doesNotMatch(file.headers['cache-control'] ?? '', /no-transform|no-store/, 'a static file keeps the header Next gives it')
      assert.match(file.headers['cache-control'] ?? '', /immutable/)
    })

    test('the invitation page is never stored, never indexed and sends no referrer, whatever the token', async () => {
      for (const url of ['/invite/not-a-token', '/invite/' + 'a'.repeat(43)]) {
        const r = await app.request('GET', url)
        assert.equal(r.headers['referrer-policy'], 'no-referrer', url)
        assert.match(r.headers['x-robots-tag'] ?? '', /noindex/, url)
        assert.match(r.headers['cache-control'] ?? '', /no-store/, url)
      }
    })

    test('a stranger sees no name of a person, no office and no menu, and each page says what to do', async () => {
      const admin = unique('admin')
      await noOffices()
      await makeAdministrator(d, admin)
      for (const url of PAGES) {
        const { status, text } = await browser(app).get(url)
        assert.equal(status, 200, url)
        assert.match(text, /Sign in first/, `${url}: the refusal text`)
        assert.doesNotMatch(text, /@example\.org|Administrator/, `${url}: no name of a person, no office`)
        assert.deepEqual(menu(text), [], `${url}: no menu`)
        assert.doesNotMatch(text, /class="more"/, `${url}: no More menu for a stranger, a Sign in link instead`)
        assert.doesNotMatch(text, /href="\/(settings|audit|backups|updates|account\/sessions|home)"/, `${url}: no link to the members' area`)
        assert.doesNotMatch(text, /<form/, `${url}: no form for somebody who is not signed in`)
        assert.match(text, /<title>[^<]*-\s*Akrogon<\/title>/, `${url}: the title carries a name, and for a stranger it is only Akrogon`)
      }
    })

    test('a person with no office sees Home, Notices and Where you are signed in only (Handovers needs a seat), and every other page still refuses them', async () => {
      const email = unique('nobody')
      const b = await signInAs(email)
      const home = (await b.get('/home')).text
      assert.deepEqual(menu(home), ['/home', '/notices', '/account/sessions'])
      assert.match(home, /No office yet/)
      assert.ok(home.includes(`<strong>${email}</strong>`) || home.includes(email))
      for (const url of ['/settings', '/audit', '/backups', '/updates']) assert.match((await b.get(url)).text, /Sign in first/, `${url}: hiding the link is not the refusal`)
      assert.match((await b.get('/account/sessions')).text, /This browser/)
    })

    test('an Administrator sees every link once, in the same order on every page, with the office named and a way to sign out', async () => {
      const email = unique('admin')
      await noOffices()
      await makeAdministrator(d, email)
      const b = await signInAs(email)
      const wanted = ['/home', '/notices', '/settings', '/offices', '/handovers', '/audit', `/offices/${ADMIN_OFFICE}`, '/backups', '/updates', '/account/sessions']
      for (const url of PAGES) {
        const { status, text } = await b.get(url)
        assert.equal(status, 200, url)
        assert.deepEqual(menu(text), wanted, `${url}: the same menu, each link once, in the same order`)
        assert.match(text, /<title>[^<]+<\/title>/)
        assert.match(text, /Administrator/, `${url}: the office is named`)
        assert.match(text, />Sign out<\/button>/, `${url}: sign-out`)
        assert.doesNotMatch(text, /Sign in first/, url)
        assert.equal((text.match(/<h1[ >]/g) ?? []).length, 1, `${url}: one h1`)
      }
      assert.match((await b.get('/settings')).text, /aria-current="page"[^>]*>[^]*?Settings/)
    })

    test('a person with two offices sees the links of both once and both names; when one ends only its links go', async () => {
      const email = unique('two')
      await noOffices()
      const user = await makeAdministrator(d, email)
      const second = randomUUID()
      await d.q(`insert into offices (id, name, created_at) values (?, 'Membership Officer', ${d.ago(0)})`, [second]) // no permissions are defined for it yet: the menu cannot grow, the names do
      await d.q(`insert into office_assignments (id, office_id, user_id, started_at, active_marker) values (?, ?, ?, ${d.ago(0)}, 1)`, [randomUUID(), second, user])
      const b = await signInAs(email)
      const home = (await b.get('/home')).text
      assert.match(home, /Administrator and Membership Officer/, 'every office is named, the first is not all')
      assert.equal((home.slice(home.indexOf('id="your-offices"')).match(/<li><span><b>(Administrator|Membership Officer)<\/b>/g) ?? []).length, 2, 'one row for each office in Your offices on Home')
      assert.deepEqual(menu(home), ['/home', '/notices', '/settings', '/files', '/minutes', '/offices', '/meetings/mine', '/installation', '/handovers', '/audit', `/offices/${ADMIN_OFFICE}`, '/backups', '/updates', '/account/sessions'])
      // The Administrator's assignment ends: its links go, the other office's name stays, the services refuse.
      await d.q(`update office_assignments set active_marker = null, ended_at = ${d.ago(0)} where user_id = ? and office_id = ?`, [user, ADMIN_OFFICE])
      const after = (await b.get('/home')).text
      assert.deepEqual(menu(after), ['/home', '/notices', '/files', '/minutes', '/meetings/mine', '/handovers', '/account/sessions'], 'still holds an office, so Files and Handovers stay')
      assert.match(after, /Membership Officer/)
      assert.doesNotMatch(after, /Administrator/)
      assert.match((await b.get('/settings')).text, /Sign in first/)
    })

    // Offices made directly in the tables, with the permissions of their holder and of their deputy.
    const makeOffice = async (name, holder, deputy = []) => {
      const id = randomUUID()
      await d.q(`insert into offices (id, name, created_at) values (?, ?, ${d.ago(0)})`, [id, name])
      for (const [capacity, list] of [['holder', holder], ['deputy', deputy]]) for (const permission of list) await d.q('insert into office_permissions (id, office_id, capacity, permission) values (?, ?, ?, ?)', [randomUUID(), id, capacity, permission])
      return id
    }
    const seat = async (userId, officeId, capacity = 'holder', seatNo = 1, ago = 0) => d.q(`insert into office_assignments (id, office_id, user_id, started_at, active_marker, capacity, seat) values (?, ?, ?, ${d.ago(ago)}, 1, ?, ?)`, [randomUUID(), officeId, userId, capacity, seatNo])
    const person = async (email) => { const id = randomUUID(); await d.q(`insert into users (id, email, created_at) values (?, ?, ${d.ago(0)})`, [id, email]); return id }

    test('one person in several offices gets the union of their permissions, each link once, and a link for each office with tasks', async () => {
      const email = unique('several')
      await noOffices()
      const user = await person(email)
      const first = await makeOffice('First Test Office', ['settings.view', 'tasks.manage'])
      const second = await makeOffice('Second Test Office', ['settings.view', 'tasks.manage'], ['audit.view'])
      const third = await makeOffice('Third Test Office', ['audit.view'])
      await seat(user, first, 'holder', 1, 30); await seat(user, second, 'holder', 1, 20); await seat(user, third, 'holder', 1, 10)
      const b = await signInAs(email)
      for (const url of ['/home', '/notices', '/settings', '/audit']) assert.deepEqual(menu((await b.get(url)).text), ['/home', '/notices', '/settings', '/files', '/minutes', '/meetings/mine', '/handovers', '/audit', `/offices/${first}`, `/offices/${second}`, '/account/sessions'], url)
      const home = (await b.get('/home')).text
      for (const name of ['First Test Office', 'Second Test Office', 'Third Test Office']) assert.match(home, new RegExp(name))
      assert.match((await b.get('/offices')).text, /Sign in first/, 'no office may see the offices: the link is not shown and the page refuses')
      assert.equal((await b.get(`/offices/${first}`)).status, 200)
      await d.q(`update office_assignments set active_marker = null, ended_at = ${d.ago(0)} where user_id = ? and office_id = ?`, [user, second])
      assert.deepEqual(menu((await b.get('/home')).text), ['/home', '/notices', '/settings', '/files', '/minutes', '/meetings/mine', '/handovers', '/audit', `/offices/${first}`, '/account/sessions'], 'when one office ends only what it alone gave goes')
    })

    test('the switch for automatic updates needs updates.manage and database.apply: a holder of the first alone is not shown it and is refused', async () => {
      await noOffices()
      const admin = unique('admin'); await makeAdministrator(d, admin)
      const manager = unique('manager'); const user = await person(manager)
      await seat(user, await makeOffice('Updates Only Office', ['updates.manage']), 'holder', 1, 5)
      const holder = await signInAs(admin), only = await signInAs(manager)
      assert.match((await holder.get('/updates')).text, /Install updates automatically/)
      assert.equal((await only.get('/updates')).status, 200)
      assert.doesNotMatch((await only.get('/updates')).text, /Install updates automatically/, 'the switch is not shown')
      // The form, as the person who holds both gets it, posted by the person who holds one: the service judges, not the page.
      const response = await only.submit('/updates', 'Switch on', {}, { from: holder, refusal: true })
      assert.ok(response.status >= 400 || /FORBIDDEN|not allowed|Sign in/i.test(response.text), 'refused')
      const config = JSON.parse(readFileSync(path.join(app.shared, 'config.json'), 'utf8'))
      assert.notEqual(config.updates?.automatic, true, 'nothing was written')
    })

    test('a deputy is shown only what the deputy seat gives, and a person who holds the same office twice has its link once', async () => {
      const email = unique('deputy')
      await noOffices()
      const user = await person(email)
      const wide = await makeOffice('Wide Test Office', ['settings.view', 'audit.view', 'tasks.manage'], ['audit.view'])
      const tasks = await makeOffice('Tasks Test Office', ['audit.view'], ['tasks.manage'])
      await seat(user, wide, 'deputy', 1, 30)
      const b = await signInAs(email)
      assert.deepEqual(menu((await b.get('/home')).text), ['/home', '/notices', '/files', '/minutes', '/meetings/mine', '/handovers', '/audit', '/account/sessions'], 'the deputy seat gives history and nothing the holder alone has')
      assert.match((await b.get('/settings')).text, /Sign in first/)
      await seat(user, tasks, 'deputy', 1, 20); await seat(user, tasks, 'deputy', 2, 10)
      const links = menu((await b.get('/home')).text)
      assert.deepEqual(links, ['/home', '/notices', '/files', '/minutes', '/meetings/mine', '/handovers', '/audit', `/offices/${tasks}`, '/account/sessions'], 'two seats in one office, one link')
    })
  })
}

test('a database that is down gives the stranger\'s page with a name and no menu, not a crash', async () => {
  const down = await startApp({ database: { server: 'mariadb', url: 'mysql://nobody:nothing@127.0.0.1:1/none' } })
  try {
    const b = browser(down)
    b.set(SESSION, 'a'.repeat(64)) // a well-formed token: the lookup needs the database, and cannot have it
    for (const url of PAGES) {
      const { status, text } = await b.get(url)
      assert.equal(status, 200, `${url}: ${text.slice(0, 200)}`)
      assert.match(text, /Sign in first/, url)
      assert.deepEqual(menu(text), [], url)
      assert.doesNotMatch(text, /Application error|Internal Server Error/, url)
    }
  } finally { await down.stop() }
})
