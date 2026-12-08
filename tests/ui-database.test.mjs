// The members' shell on a built release (issue 75): what a stranger, a person without an office, an Administrator and a person with two offices
// are shown, and that a database that is down gives a page and not a crash. A hidden link is not an authorisation, so every case also asks the
// page behind the link. Needs TEST_DATABASES (see tests/database.test.mjs) for the first part and a release in dist/ for both.
// Every request is made as a browser without JavaScript does. A failure names the step.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { startApp } from './support/app.mjs'
import { ADMIN_OFFICE, SESSION, browser, mailSettings, makeAdministrator, ownDatabase, smtpServer } from './support/sign-in.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('shell tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const unique = (who) => `${who}-${Math.random().toString(36).slice(2, 7)}@example.org`
const PAGES = ['/home', '/settings', '/audit', '/backups', '/updates', '/account/sessions']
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

    test('a person with no office sees Home and Your sessions only, and every other page still refuses them', async () => {
      const email = unique('nobody')
      const b = await signInAs(email)
      const home = (await b.get('/home')).text
      assert.deepEqual(menu(home), ['/home', '/account/sessions'])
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
      const wanted = ['/home', '/settings', '/audit', '/backups', '/updates', '/account/sessions']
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
      assert.equal((home.match(/<h2 id="office-\d">/g) ?? []).length, 2, 'one part for each office on Home')
      assert.deepEqual(menu(home), ['/home', '/settings', '/audit', '/backups', '/updates', '/account/sessions'])
      // The Administrator's assignment ends: its links go, the other office's name stays, the services refuse.
      await d.q(`update office_assignments set active_marker = null, ended_at = ${d.ago(0)} where user_id = ? and office_id = ?`, [user, ADMIN_OFFICE])
      const after = (await b.get('/home')).text
      assert.deepEqual(menu(after), ['/home', '/account/sessions'])
      assert.match(after, /Membership Officer/)
      assert.doesNotMatch(after, /Administrator/)
      assert.match((await b.get('/settings')).text, /Sign in first/)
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
