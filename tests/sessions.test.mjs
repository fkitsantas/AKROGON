// A person's own sessions (issue 64) and the known browser that may ask for a code when strangers have used up the limit (issue 57),
// on a built release and a real database. Needs TEST_DATABASES (see tests/database.test.mjs). Each server gets a database of its own.
// A failure names the step, so the log says which rule broke. Every request is made as a browser without JavaScript does.
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { startApp } from './support/app.mjs'
import { SESSION, browser, mailSettings, ownDatabase, smtpServer } from './support/sign-in.mjs'

const KNOWN = '__Host-akrogon_known'
const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('session tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const unique = (() => { let n = 0; return (who = 'user') => `${who}${++n}-${Math.random().toString(36).slice(2, 7)}@example.org` })()
const forge = (key, email, expires) => `${expires}.${createHmac('sha256', key).update(`known-browser\n${email}\n${expires}`).digest('hex')}`

for (const server of databases) {
  describe(`sessions and known browsers on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
    let d, smtp, app
    const settings = async () => ({ database: d.database, settings: await mailSettings(smtp), env: { NODE_EXTRA_CA_CERTS: smtp.certificate } })
    const count = async (table, where = '1 = 1', values = []) => Number((await d.q(`select count(*) as n from ${table} where ${where}`, values))[0].n)
    const person = () => browser(app)
    const backdate = () => d.q(`update sign_in_challenges set created_at = ${d.ago(120)}`) // under the hour, over the 60 seconds
    const rows = (email) => count('sign_in_challenges', 'email = ?', [email])
    const mine = (email) => d.q('select s.id as id from sessions s join users u on u.id = s.user_id where u.email = ? order by s.created_at', [email]).then((r) => r.map((x) => x.id))
    const signInAs = async (email) => { await backdate(); const b = person(); await b.signIn(smtp, email); return b }
    const alive = async (b) => {
      const { status, text } = await b.get('/account/sessions')
      assert.equal(status, 200); assert.match(text, /This browser|Sign in first/, 'one of the two pages, never an error page')
      return /This browser/.test(text)
    }

    before(async () => {
      d = await ownDatabase(server, 'sessions')
      smtp = await smtpServer()
      app = await startApp(await settings())
      assert.equal((await app.act(1)).status, 200, 'the pilot button applies the migrations')
    })
    after(async () => { await app?.stop(); smtp?.close(); await d?.drop() })

    test('a person sees only their own sessions, with the row id and no token, hash or browser detail', async () => {
      const [ea, eb] = [unique('a'), unique('b')]
      const a1 = await signInAs(ea), a2 = await signInAs(ea)
      await signInAs(eb)
      const page = (await a1.get('/account/sessions')).text
      assert.match(page, /This browser/); assert.match(page, /Another device or browser/)
      assert.equal((page.match(/Sign out of this browser/g) ?? []).length, 1, 'a button for the other session only')
      assert.match(page, /Started .*(GMT|BST|UTC)/); assert.match(page, /Last used .*(GMT|BST|UTC)/)
      const [, idA2] = await mine(ea), [idB1] = await mine(eb)
      assert.ok(page.includes(idA2), 'the row id of the other session is in its form')
      assert.ok(!page.includes(idB1), 'nobody else\'s id')
      const hashes = (await d.q('select token_hash as h from sessions')).map((r) => r.h)
      for (const secret of [a1.cookie(SESSION), a2.cookie(SESSION), ...hashes]) assert.ok(!page.includes(secret), 'neither token nor hash is on the page')
      assert.ok(page.includes(`<strong>${ea}</strong>`) && !page.includes(eb), 'only their own address')
      assert.match(await person().get('/account/sessions').then((r) => r.text), /Sign in first/, 'a stranger gets no list')
    })

    test('ending one session ends that one, only the person\'s own can be ended, and a wrong id changes nothing', async () => {
      const [ea, eb] = [unique('a'), unique('b')]
      const a1 = await signInAs(ea), a2 = await signInAs(ea), b1 = await signInAs(eb)
      const [, idA2] = await mine(ea), [idB1] = await mine(eb)
      const before = await count('audit_entries', "action = 'auth.session.ended'")
      // b presses a button copied from a's page: the id is a's, the session is b's.
      await b1.submit('/account/sessions', 'Sign out of this browser', { id: idA2 }, { from: a1 })
      assert.equal((await mine(ea)).length, 2, 'b cannot end a\'s session')
      assert.ok(await alive(a2), 'it still works')
      for (const bad of ['x', '', "' or 1=1 --", '00000000-0000-4000-8000-000000000000', idB1]) await a1.submit('/account/sessions', 'Sign out of this browser', { id: bad })
      assert.equal((await mine(eb)).length, 1, 'a cannot end b\'s session either')
      assert.equal((await mine(ea)).length, 2)
      assert.equal(await count('audit_entries', "action = 'auth.session.ended'"), before, 'nothing was changed, so nothing is recorded')
      const answered = await a1.submit('/account/sessions', 'Sign out of this browser', { id: idA2 })
      assert.match(answered.text, /Signed out of that browser/, 'without JavaScript the page that comes back says what happened, though the row is gone')
      assert.equal((await mine(ea)).length, 1)
      assert.ok(!(await alive(a2)), 'the ended session is dead at once')
      assert.ok(await alive(a1))
      assert.equal(await count('audit_entries', "action = 'auth.session.ended'"), before + 1)
      const entry = JSON.stringify(await d.q("select * from audit_entries where action = 'auth.session.ended'"))
      assert.ok(!entry.includes(a2.cookie(SESSION)) && !entry.includes(a1.cookie(SESSION)), 'no token in the history')
      assert.ok(!app.log().includes(a2.cookie(SESSION)), 'no token in the log')
    })

    test('ending the session of this very browser clears its cookie', async () => {
      const email = unique('a')
      await signInAs(email)
      const a2 = await signInAs(email) // the page offers a button for the other session only, so its form is used with this browser's own id
      const [, id2] = await mine(email)
      await a2.submit('/account/sessions', 'Sign out of this browser', { id: id2 })
      assert.ok(!(await mine(email)).includes(id2), 'the row is gone')
      assert.equal(a2.signedIn(), false, 'the browser forgot the cookie')
    })

    test('"end all the other sessions" keeps this one and the other people\'s, and two at once never leave more than one', async () => {
      const [ea, eb] = [unique('a'), unique('b')]
      const a1 = await signInAs(ea), a2 = await signInAs(ea), a3 = await signInAs(ea), b1 = await signInAs(eb)
      const [idA1] = await mine(ea)
      await Promise.all(Array.from({ length: 6 }, () => a1.submit('/account/sessions', 'Sign out of the other browsers').catch(() => null))) // a press that loads the page after another has landed finds no form
      assert.deepEqual(await mine(ea), [idA1], 'only this one is left')
      assert.ok(await alive(a1), 'this one is kept, whatever the number of presses')
      assert.ok(!(await alive(a2)) && !(await alive(a3)))
      assert.ok(await alive(b1), 'another person\'s session is untouched')
      assert.ok((await a1.get('/account/sessions')).text.includes('No other browser is signed in'))
      const [{ id: userA }] = await d.q('select id from users where email = ?', [ea])
      assert.equal(await count('audit_entries', "action = 'auth.sessions.others.ended' and record_id = ?", [userA]), 1, 'six presses, one change, one history entry')
      // Two at once may end each other: that fails safe (none, never more than one).
      const c1 = await signInAs(ea), c2 = await signInAs(ea)
      await Promise.all([c1, c2].map((c) => c.submit('/account/sessions', 'Sign out of the other browsers').catch(() => null)))
      assert.ok((await mine(ea)).length <= 1, `at most one left: ${(await mine(ea)).length}`)
      assert.ok(await alive(b1))
    })

    test('an expired or idle session is not listed', async () => {
      const email = unique('a')
      const a1 = await signInAs(email), a2 = await signInAs(email)
      const [, id2] = await mine(email)
      await d.q(`update sessions set last_seen_at = ${d.ago(3601)} where id = ?`, [id2])
      assert.equal(((await a1.get('/account/sessions')).text.match(/Another browser/g) ?? []).length, 0)
      await d.q(`update sessions set last_seen_at = ${d.ago(1)}, expires_at = ${d.ago(1)} where id = ?`, [id2])
      assert.equal(((await a1.get('/account/sessions')).text.match(/Another browser/g) ?? []).length, 0)
      void a2
    })

    test('a browser that has signed in may ask for 3 more codes when strangers have used up the 5, and no one else may', async () => {
      await d.q('delete from sign_in_challenges')
      const email = unique('known'), other = unique('other')
      const known = person()
      const entered = await (async () => { await known.ask(email); return known.enter(smtp.codeFor(email)) })()
      assert.ok(known.signedIn() && known.cookie(KNOWN), 'signing in with a code gives the cookie')
      const line = [].concat(entered.headers['set-cookie']).find((c) => c.startsWith(KNOWN))
      assert.match(line, /Secure/i); assert.match(line, /HttpOnly/i); assert.match(line, /SameSite=lax/i); assert.doesNotMatch(line, /Domain/i); assert.match(line, /Max-Age=2592000/i)
      assert.ok(!line.includes(email) && !decodeURIComponent(line).includes(email) && !line.includes('example.org'), 'the address is not in the cookie')
      const value = known.cookie(KNOWN)
      const asked = async (b, to = email) => { await backdate(); return b.ask(to) }
      const withKnown = (v) => { const b = person(); b.set(KNOWN, v); return b }
      assert.match((await withKnown(value).get('/account/sessions')).text, /Sign in first/, 'the cookie is not a session')
      for (let i = 0; i < 4; i++) await asked(person()) // strangers: now 5
      assert.equal(await rows(email), 5)
      await asked(person()); assert.equal(await rows(email), 5, 'a stranger gets nothing more')

      const key = JSON.parse(readFileSync(path.join(app.shared, 'keys.json'), 'utf8')).loginCodes[0].key
      const [expires, mac] = value.split('.')
      const soon = Math.floor(Date.now() / 1000) + 3600
      const forged = {
        'a flipped last character': `${expires}.${mac.slice(0, -1)}${mac.endsWith('0') ? '1' : '0'}`,
        'a longer expiry': `${Number(expires) + 86400}.${mac}`,
        'an expiry in the past': forge(key, email, Math.floor(Date.now() / 1000) - 10),
        'another key': forge('d'.repeat(64), email, soon),
        'the right key, another address': forge(key, other, soon),
        'junk': 'not-a-cookie',
      }
      for (const [what, cookie] of Object.entries(forged)) { await asked(withKnown(cookie)); assert.equal(await rows(email), 5, `${what} gets no more codes`) }
      assert.equal(await rows(email), 5)
      // A cookie of another address does not help for this one (made by a real sign-in, not forged).
      const strange = person(); await strange.ask(other); await strange.enter(smtp.codeFor(other))
      await asked(withKnown(strange.cookie(KNOWN))); assert.equal(await rows(email), 5, 'the cookie of another address is no use here')

      // The same answer for every case, and the cookie never set or cleared by asking.
      const plain = await asked(person()), good = await asked(withKnown(value))
      const strip = (r) => r.text.replace(/\$ACTION_[A-Z_]*[0-9a-f:]*/g, '')
      assert.equal(strip(plain), strip(good)); assert.equal(plain.status, good.status)
      for (const r of [plain, good]) assert.ok(!String(r.headers['set-cookie']).includes(KNOWN), 'asking never touches the known cookie')
      assert.equal(await rows(email), 6, 'only the valid cookie was sent a code: the sixth')

      // Exactly 3 more in all, even with ten requests at once, each time.
      for (const expected of [7, 8, 8, 8]) {
        await backdate()
        await Promise.all(Array.from({ length: 10 }, () => withKnown(value).ask(email)))
        assert.equal(await rows(email), expected, `ten at once: the limit of 8 holds (wanted ${expected})`)
      }
      const before = smtp.sentTo(email)
      await asked(withKnown(value))
      assert.equal(smtp.sentTo(email), before, 'and no mail is sent beyond it')
      // The code is still needed: the cookie alone is no session, and a new code still has to be entered.
      const holder = withKnown(value)
      assert.ok(!holder.signedIn())
      assert.ok(!(await holder.enter('12345678')).headers['set-cookie']?.toString().includes(SESSION), 'the cookie signs nobody in')
      assert.ok(!app.log().includes(email) && !app.log().includes(value), 'no address and no cookie in the log')
    })

    test('after a key change the old cookie is worth nothing', async () => {
      await d.q('delete from sign_in_challenges')
      const email = unique('known'), known = person()
      await known.ask(email); await known.enter(smtp.codeFor(email))
      const value = known.cookie(KNOWN)
      const keysFile = path.join(app.shared, 'keys.json')
      const keys = JSON.parse(readFileSync(keysFile, 'utf8'))
      const withKnown = (v) => { const b = person(); b.set(KNOWN, v); return b }
      for (let i = 0; i < 4; i++) { await backdate(); await person().ask(email) }
      await backdate(); await withKnown(value).ask(email)
      assert.equal(await rows(email), 6, 'before the change the cookie works')
      keys.loginCodes.unshift({ id: keys.loginCodes[0].id + 1, key: 'c'.repeat(64) }) // the old key stays listed for codes, but not for this cookie
      await app.stop({ keep: true })
      writeFileSync(keysFile, JSON.stringify(keys), { mode: 0o600 })
      app = await startApp({ ...(await settings()), base: app.base })
      await backdate(); await withKnown(value).ask(email)
      assert.equal(await rows(email), 6, 'after the change it gets nothing more')
      const fresh = unique('fresh'), c = person()
      await c.ask(fresh); await c.enter(smtp.codeFor(fresh))
      assert.ok(c.signedIn(), 'signing in with a code still works after the change')
    })
  })
}
