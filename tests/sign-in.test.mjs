// Administrator sign-in on a built release and a real database (issue 56): codes, limits, sessions, the guard, the pilot secret, the first
// Administrator. Needs TEST_DATABASES (see tests/database.test.mjs). Each server gets a database of its own.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { actionId, secret, startApp } from './support/app.mjs'
import { CHALLENGE, SESSION, browser, mailSettings, makeAdministrator, ownDatabase, pilot, smtpServer } from './support/sign-in.mjs'
import { assertStartingPermissions } from './support/starting-set.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('sign-in tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const unique = (() => { let n = 0; return (who = 'user') => `${who}${++n}-${Math.random().toString(36).slice(2, 7)}@example.org` })()
const ADMIN_OFFICE = 'a3d1c0de-0000-4000-8000-000000000001'

for (const server of databases) {
  describe(`sign-in on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
    let d, smtp, app
    const count = async (table, where = '1 = 1', values = []) => Number((await d.q(`select count(*) as n from ${table} where ${where}`, values))[0].n)
    const clearChallenges = () => d.q('delete from sign_in_challenges')
    const person = () => browser(app)
    // The same session without the pilot secret: what the guard says about the person alone.
    const plain = (b) => { const c = browser(app); c.set(SESSION, b.cookie(SESSION)); return c }
    // A signed-in person, found through the pages and routes that need permission.
    const sees = async (b, url = '/settings') => !/Sign in first/.test((await b.get(url)).text)

    before(async () => {
      d = await ownDatabase(server, 'signin')
      smtp = await smtpServer()
      app = await startApp({ database: d.database, settings: await mailSettings(smtp), env: { NODE_EXTRA_CA_CERTS: smtp.certificate } })
    })
    after(async () => { await app?.stop(); smtp?.close(); await d?.drop() })

    test('before the sign-in tables exist, the pilot secret can still install them, and a stranger cannot', async () => {
      assert.equal((await app.request('GET', '/api/backups/x.ndjson.gz')).status, 403)
      assert.notEqual((await app.request('GET', '/api/backups/x.ndjson.gz', pilot)).status, 403, 'the migration is pending: the pilot secret passes')
      assert.equal((await app.act(1)).status, 200)
      assert.equal(await count('mikro_orm_migrations', "name like '%sign_in'"), 1)
    })

    test('sign-in is one step at a time: the address first, then the code, the same for a known and an unknown address, and a reload keeps the step', async () => {
      const known = unique(), strange = unique(), b = person(), c = person()
      await person().signIn(smtp, known); await clearChallenges() // a user with this address exists now, with no office
      const first = (await b.get('/sign-in')).text
      assert.match(first, /Send me a code/)
      assert.doesNotMatch(first, /Your eight-digit code/, 'no code box on the first step')
      assert.doesNotMatch(first, /Check your email/)
      const step = async (browser, email) => {
        const asked = (await browser.ask(email)).text
        assert.match(asked, /Check your email/); assert.match(asked, /Your eight-digit code/); assert.match(asked, /If <strong>.*?<\/strong> can be used, a code is on its way\./)
        assert.doesNotMatch(asked, /name="email"[^>]*type="email"|type="email"[^>]*name="email"/, 'the address box is gone')
        const reloaded = (await browser.get('/sign-in')).text
        assert.match(reloaded, /Check your email/, 'a reload keeps the second step'); assert.doesNotMatch(reloaded, /Send me a code/)
        assert.ok(!reloaded.includes(encodeURIComponent(email)) && !(browser.headers().cookie ?? '').includes(encodeURIComponent(email)), 'the address is in no URL and no cookie')
        // <script> holds Next's flight data, whose chunk order is a race inside Next between the action's answer and the page (issue 180): the same code runs for both addresses, so only the visible HTML is compared.
        const strip = (html) => html.replace(/<script\b[^]*?<\/script>/g, '').replaceAll(email, 'ADDRESS').replace(/\$ACTION_ID_[0-9a-f]+/g, '').replace(/name="email" value="[^"]*"/g, '')
        return strip(asked)
      }
      const one = await step(b, known), two = await step(c, strange)
      if (one !== two) { let i = 0; while (one[i] === two[i]) i++; assert.fail(`differs at ${i}: ${one.slice(i - 80, i + 120)} || ${two.slice(i - 80, i + 120)}`) }
      assert.equal(one, two, 'the second step reads the same for an address that is known and one that is not')
      const back = await b.submit('/sign-in', 'Change address')
      assert.match(back.text, /Send me a code/); assert.doesNotMatch(back.text, /Your eight-digit code/)
      assert.equal(b.cookie(CHALLENGE), undefined, 'the challenge is gone')
      assert.match((await b.get('/sign-in')).text, /Send me a code/, 'and a reload shows the first step')
      assert.match((await person().ask(strange)).text, />Send a new code<\/button>/, 'the answer offers a new code, and another address')
      const wrong = await c.enter('00000000')
      assert.match(wrong.text, /That code did not work/); assert.match(wrong.text, /Check your email/, 'a wrong code stays on the second step')
      assert.match(wrong.text, /aria-invalid="true"/); assert.match(wrong.text, /aria-describedby="[^"]*?([^ "]*-state)"[^]*?id="\1"[^>]*>(<b class="sr">Problem: <\/b>)?That code did not work[^<]*Press Sign in to try again\./, 'with the error at the box, tied to it, and the way on')
      assert.match(wrong.text, /aria-describedby="([^ "]*-sent) /); assert.match(wrong.text, /It works once, for 10 minutes\./, 'the sentence is tied to the box and says how long a code lives')
    })

    test('a code is sent by email, works once in the browser that asked, and starts a session of this browser only', async () => {
      const email = unique(), b = person()
      const asked = await b.ask(email)
      assert.match(asked.text, /a code is on its way/)
      assert.ok(b.cookie(CHALLENGE), 'the browser has the other half')
      assert.equal(smtp.sentTo(email), 1)
      assert.ok(smtp.messages.every((m) => m.secure), 'only over TLS')
      const code = smtp.codeFor(email)
      assert.match(code, /^\d{8}$/)
      const stored = JSON.stringify(await d.q('select * from sign_in_challenges where email = ?', [email]))
      assert.ok(!stored.includes(code), 'only a keyed hash is stored')
      const other = person()
      assert.ok(!(await other.enter(code)).headers['set-cookie']?.toString().includes(SESSION), 'another browser cannot use it')
      const entered = await b.enter(code)
      assert.ok(b.signedIn(), 'the session cookie is set')
      for (const [where, text] of [['the answer to the request', asked.text + JSON.stringify(asked.headers)], ['the answer to the code', entered.text + JSON.stringify(entered.headers)], ['the log', app.log()]]) assert.ok(!text.includes(code), `the code is not in ${where}`)
      const cookie = (await d.q('select count(*) as n from sessions'))[0].n
      assert.ok(Number(cookie) >= 1)
      const reuse = person(); reuse.set(CHALLENGE, b.cookie(CHALLENGE) ?? 'x')
      assert.ok(!(await b.get('/sign-in')).text.includes('Send me a code'), 'signed in')
      assert.ok(!(await reuse.enter(code)).headers['set-cookie']?.toString().includes(SESSION), 'a used code is dead')
      const flags = (await app.request('POST', '/sign-in', {})).headers
      assert.equal(flags['set-cookie'], undefined)
    })

    test('the cookies are __Host-, Secure, HttpOnly and Lax, and the session token is stored only as a hash', async () => {
      const email = unique(), b = person()
      const asked = await b.ask(email)
      const challengeCookie = [].concat(asked.headers['set-cookie']).find((c) => c.startsWith(CHALLENGE))
      assert.match(challengeCookie, /Secure/i); assert.match(challengeCookie, /HttpOnly/i); assert.match(challengeCookie, /SameSite=lax/i); assert.match(challengeCookie, /Path=\//); assert.doesNotMatch(challengeCookie, /Domain/i)
      const done = await b.enter(smtp.codeFor(email))
      const sessionCookie = [].concat(done.headers['set-cookie']).find((c) => c.startsWith(SESSION))
      assert.match(sessionCookie, /Secure/i); assert.match(sessionCookie, /HttpOnly/i); assert.match(sessionCookie, /SameSite=lax/i); assert.doesNotMatch(sessionCookie, /Domain/i)
      const token = sessionCookie.split(';')[0].split('=')[1]
      assert.equal(await count('sessions', 'token_hash = ?', [token]), 0, 'the token itself is not stored')
      assert.equal(await count('sessions', 'token_hash <> ?', [token]) >= 1, true)
    })

    test('20 wrong guesses at once use at most 5 attempts, and the right code then fails', async () => {
      await clearChallenges()
      const email = unique(), b = person()
      await b.ask(email)
      const code = smtp.codeFor(email), wrong = code === '00000000' ? '11111111' : '00000000'
      await Promise.all(Array.from({ length: 20 }, () => b.enter(wrong)))
      assert.equal(Number((await d.q('select attempts_left as n from sign_in_challenges where email = ?', [email]))[0].n), 0, 'exactly the five were used')
      await b.enter(code)
      assert.ok(!b.signedIn(), 'the code is of no use once the attempts are gone')
    })

    test('two correct codes at once give one session', async () => {
      await clearChallenges()
      const email = unique(), b = person()
      await b.ask(email)
      const code = smtp.codeFor(email)
      const before = await count('sessions')
      const answers = await Promise.all([b.enter(code), b.enter(code), b.enter(code)])
      assert.equal(answers.filter((a) => [].concat(a.headers['set-cookie'] ?? []).some((c) => c.startsWith(SESSION))).length, 1)
      assert.equal(await count('sessions'), before + 1)
    })

    test('a wrong or missing browser touches no row and costs no attempt; expired and replaced codes fail', async () => {
      await clearChallenges()
      const email = unique(), b = person()
      await b.ask(email)
      const left = async () => Number((await d.q('select attempts_left as n from sign_in_challenges where email = ? order by created_at desc', [email]))[0].n)
      const code = smtp.codeFor(email)
      await person().enter(code); await Promise.all(Array.from({ length: 8 }, () => person().enter('00000001')))
      const stranger = person(); stranger.set(CHALLENGE, 'a'.repeat(64)); await stranger.enter('12345678')
      assert.equal(await left(), 5, 'nobody else can use up the attempts')
      // replaced: a second request in this browser cancels the first code
      await d.q(`update sign_in_challenges set created_at = ${d.ago(120)} where email = ?`, [email])
      await b.ask(email)
      const fresh = smtp.codeFor(email)
      assert.notEqual(fresh, code)
      await b.enter(code)
      assert.ok(!b.signedIn(), 'the replaced code fails')
      // expired
      await d.q(`update sign_in_challenges set expires_at = ${d.ago(1)} where email = ?`, [email])
      await b.enter(fresh)
      assert.ok(!b.signedIn(), 'an expired code fails')
    })

    test('a request from another browser cancels nothing', async () => {
      await clearChallenges()
      const email = unique(), a = person(), b = person()
      await a.ask(email)
      const first = smtp.codeFor(email)
      await d.q(`update sign_in_challenges set created_at = ${d.ago(120)} where email = ?`, [email])
      await b.ask(email)
      await a.enter(first)
      assert.ok(a.signedIn(), 'the first browser still has its code')
    })

    test('known and unknown addresses, and sent and not sent, get the same answer', async () => {
      await clearChallenges()
      const a = person(), b = person(), c = person()
      const known = unique('known'), strange = unique('strange')
      const make = person(); await make.signIn(smtp, known) // a user now exists
      await d.q(`update sign_in_challenges set created_at = ${d.ago(120)}`)
      const [one, two, three] = [await a.ask(known), await b.ask(strange), await c.ask(known) /* within 60 seconds of the first: not sent */]
      // Only the visible HTML: the order of Next's flight data in <script> is a race inside Next under load (issues 104, 180).
      const strip = (r) => r.text.replace(/<script\b[^]*?<\/script>/g, '').replaceAll(known, 'ADDRESS').replaceAll(strange, 'ADDRESS').replace(/\$ACTION_[A-Z_]*[0-9a-f:]*/g, '')
      assert.equal(strip(one), strip(two)); assert.equal(strip(one), strip(three))
      assert.equal(one.status, two.status)
      assert.equal(smtp.sentTo(strange), 1)
    })

    test('invalid addresses are refused before anything is stored or sent', async () => {
      await clearChallenges()
      const sent = smtp.messages.length
      for (const bad of ['', 'nobody', 'a@b', 'a b@example.org', 'a@example.org\r\nBcc: x@example.org', 'a@example.org,b@example.org', '"a"@example.org', 'a@@example.org', `${'a'.repeat(130)}@example.org`, 'a@exa mple.org', '.a@example.org', 'a..b@example.org', 'a%b@example.org', 'a!b@example.org', 'a|b@example.org', 'a/b@example.org', 'a?b@example.org', 'a$b@example.org', 'a{b@example.org', 'a}b@example.org', 'a`b@example.org', 'a*b@example.org', 'a#b@example.org', 'a^b@example.org', 'a~b@example.org']) {
        const r = await person().ask(bad)
        assert.match(r.text, /does not look like an email address/, JSON.stringify(bad))
      }
      assert.equal(smtp.messages.length, sent)
      assert.equal(await count('sign_in_challenges'), 0)
      assert.equal(await count('users', "email like 'a@%'"), 0)
    })

    test('limits: 60 seconds between sends, 5 an hour for an address, 30 an hour for the installation, all under parallel requests', async () => {
      await clearChallenges()
      const email = unique()
      await Promise.all(Array.from({ length: 10 }, () => person().ask(email)))
      assert.equal(await count('sign_in_challenges', 'email = ?', [email]), 1, 'ten browsers at once: one send')
      for (let i = 0; i < 6; i++) { await d.q(`update sign_in_challenges set created_at = ${d.ago(600 + i * 60)}, consumed_at = ${d.ago(1)} where email = ?`, [email]); await person().ask(email) }
      assert.equal(await count('sign_in_challenges', 'email = ?', [email]), 5, 'five in an hour, and no more')
      await d.q(`update sign_in_challenges set created_at = ${d.ago(3601)} where id in (select id from (select id from sign_in_challenges where email = ? order by created_at asc limit 1) oldest)`, [email])
      await person().ask(email)
      assert.equal(await count('sign_in_challenges', `email = ? and created_at > ${d.ago(3600)}`, [email]), 5, 'rows older than an hour no longer count, and the full hour is counted')

      await clearChallenges()
      const before = smtp.messages.length
      await Promise.all(Array.from({ length: 45 }, () => person().ask(unique('flood'))))
      assert.equal(await count('sign_in_challenges', 'counted = ?', [true]), 30, 'the installation limit holds under parallel requests')
      assert.equal(smtp.messages.length - before, 30)
    })

    test('the first Administrator: sign-in alone gives no access, the button names the address, two at once give one', async () => {
      await clearChallenges()
      const [first, second] = [unique('first'), unique('second')]
      const a = browser(app, { pilotHeader: true }), b = browser(app, { pilotHeader: true })
      await a.signIn(smtp, first); await d.q(`update sign_in_challenges set created_at = ${d.ago(120)}`); await b.signIn(smtp, second)
      assert.ok(a.signedIn() && b.signedIn())
      assert.equal(await sees(person()), false)
      assert.match((await a.get('/sign-in')).text, /Nobody holds the office of Administrator yet/)
      // the button works only with the pilot secret in the same browser, and only for the address on the page
      const without = browser(app); without.set(SESSION, a.cookie(SESSION))
      assert.doesNotMatch((await without.get('/sign-in')).text, /First Administrator/)
      const other = await a.submit('/sign-in', 'Administrator</button>', { email: second })
      assert.equal(await count('office_assignments'), 0, 'a button naming another address promotes nobody')
      assert.ok(other.status < 500)
      const foreign = await a.submit('/sign-in', 'Administrator</button>', { email: first }, { origin: 'http://evil.test', refusal: true })
      assert.ok(foreign.status >= 400, 'another Origin is refused')
      assert.equal(await count('office_assignments'), 0)
      // a sign-in older than 15 minutes cannot do it, however valid the rest is
      await d.q(`update sessions set created_at = ${d.ago(16 * 60)} where user_id = (select id from users where email = ?)`, [first])
      await a.submit('/sign-in', 'Administrator</button>', { email: first })
      assert.equal(await count('office_assignments'), 0, 'a sign-in of 16 minutes ago is refused')
      await d.q(`update sessions set created_at = ${d.ago(60)} where user_id = (select id from users where email = ?)`, [first])
      await Promise.all([a.submit('/sign-in', 'Administrator</button>', { email: first }), b.submit('/sign-in', 'Administrator</button>', { email: second })])
      assert.equal(await count('offices'), 23, 'the Administrator office and the 22 of the starting set, added once by the one who won'); assert.equal(await count('offices', 'id = ?', [ADMIN_OFFICE]), 1)
      assert.equal(await count('audit_entries', "action = 'office.defaults.added'"), 1)
      await assertStartingPermissions(assert, d) // and nothing twice
      assert.equal(await count('office_assignments'), 1, 'the one who lost left no seat')
      assert.equal(await count('audit_entries', "action like 'office.%'"), 2, 'one entry for the first Administrator and one for the offices, none from the loser')
      assert.equal(await count('office_assignments', 'active_marker = 1'), 1)
      assert.equal(await count('audit_entries', "action = 'office.administrator.first'"), 1)
      const winner = (await d.q('select u.email as email from office_assignments a join users u on u.id = a.user_id'))[0].email
      const [win, lose] = winner === first ? [a, b] : [b, a]
      assert.equal(await sees(win), true); assert.equal(await sees(lose), false)
      assert.match((await win.get('/audit')).text.replaceAll('<!-- -->', ''), new RegExp(`${winner.replace(/[.+]/g, '\\$&')}, Administrator`))
      app.winner = win; app.loser = lose
    })

    test('the installation limit never blocks an address that holds an office', async () => {
      await clearChallenges()
      await Promise.all(Array.from({ length: 35 }, () => person().ask(unique('flood'))))
      assert.equal(await count('sign_in_challenges', 'counted = ?', [true]), 30, 'the limit is full')
      const stranger = unique('late'); await person().ask(stranger)
      assert.equal(smtp.sentTo(stranger), 0, 'a stranger gets nothing more')
      const holder = (await d.q('select u.email as email from office_assignments a join users u on u.id = a.user_id'))[0].email
      await person().ask(holder)
      assert.equal(smtp.sentTo(holder) >= 1, true, 'the Administrator still gets a code')
      assert.equal(await count('sign_in_challenges', 'counted = ? and email = ?', [true, holder]), 0, 'and it does not use the installation limit')
    })

    test('a late press is refused whoever presses it, because the office is taken', async () => {
      // the office is taken now, so a late press is refused whoever presses it
      await clearChallenges()
      const late = browser(app, { pilotHeader: true }); const email = unique('late'); await late.signIn(smtp, email)
      await d.q('update sessions set created_at = ' + d.ago(16 * 60) + ' where user_id = (select id from users where email = ?)', [email])
      assert.doesNotMatch((await late.get('/sign-in')).text, /Make .* the Administrator/)
    })

    test('after the first Administrator the pilot secret opens only the host checks', async () => {
      assert.equal((await app.request('GET', '/api/pilot/report', pilot)).status, 200)
      assert.equal((await app.request('GET', '/api/backups/x.ndjson.gz', pilot)).status, 403)
      assert.match((await app.request('GET', '/backups', pilot)).text, /Sign in first/)
      assert.match((await app.request('GET', '/updates', pilot)).text, /Sign in first/)
      assert.match((await app.request('GET', '/settings', pilot)).text, /Sign in first/)
      assert.match((await app.request('GET', '/audit', pilot)).text, /Sign in first/)
      const migrations = await count('mikro_orm_migrations')
      const events = async () => Number((await d.q("select count(*) as n from pilot_events where kind = 'migrate'"))[0].n)
      const recorded = await events()
      await app.act(1) // the pilot button for database changes: refused, so it records nothing
      assert.equal(await events(), recorded)
      assert.equal(await count('mikro_orm_migrations'), migrations)
      assert.equal((await app.act(2)).status, 200, 'a host check still works')
      const jobs = await app.request('POST', '/api/pilot/jobs', { ...pilot, 'content-type': 'application/json' }, JSON.stringify({ jobs: [{ kind: 'jobs.cleanup', key: 'x' }] }))
      assert.equal(jobs.status, 400, 'only the pilot kinds')
    })

    test('a signed-in person without an office is refused by every guarded page, route and action', async () => {
      await clearChallenges()
      const nobody = browser(app); await nobody.signIn(smtp, unique('nobody'))
      assert.ok(nobody.signedIn())
      for (const url of ['/backups', '/updates', '/settings', '/audit']) assert.match((await nobody.get(url)).text, /Sign in first/, url)
      assert.equal((await nobody.get('/api/backups/x.ndjson.gz')).status, 403)
      assert.equal((await nobody.get('/api/pilot/report')).status, 403)
      // The actions, with the forms the Administrator's pages show: the same body is sent by a person without an office, which changes nothing,
      // and by the Administrator, which does. Whatever else is guarded is covered by tests/guards.test.mjs.
      const { winner } = app
      const settings = { lodgeName: 'Test Lodge', lodgeNumber: '1', jurisdiction: 'Test', currency: 'GBP', financialYearStartMonth: '1', financialYearStartDay: '1', timezone: 'Europe/London', dateFormat: 'd MMMM yyyy', language: 'en-GB' }
      const attempts = [['/backups', 'Make a backup now', {}], ['/updates', 'Check for updates', {}], ['/settings', 'Save the settings', settings]]
      const changed = async () => [existsSync(path.join(app.shared, 'update-check.json')), readdirOf(app.shared, 'backups').length, await count('lodge_settings'), await count('audit_entries', "action like 'lodge.settings%'")]
      const before = await changed()
      for (const [url, needle, fields] of attempts) await nobody.submit(url, needle, fields, { from: winner, refusal: true })
      assert.deepEqual(await changed(), before, 'a person without an office changed nothing')
      for (const [url, needle, fields] of attempts) await winner.submit(url, needle, fields)
      assert.deepEqual(await changed(), [true, 1, 1, 1], 'the same requests from the Administrator did their work, so the refusal above was the guard')
      assert.equal(Number((await d.q("select count(*) as n from audit_entries where action = 'lodge.settings.create' and actor_kind = 'person' and office_name = 'Administrator'"))[0].n), 1, 'and the entry names the person and the office')
      assert.equal(await count('mikro_orm_migrations', "name like '%sign_in'"), 1)
      const listed = (await d.q("select count(*) as n from information_schema.tables where table_name = 'sessions'"))[0].n
      assert.ok(Number(listed) >= 1)
    })

    test('an ended assignment is refused at once', async () => {
      const winner = plain(app.winner)
      assert.equal(await sees(winner), true)
      await d.q('update office_assignments set ended_at = ' + d.ago(1) + ', active_marker = null')
      assert.equal(await sees(winner), false)
      assert.equal((await winner.get('/api/backups/x.ndjson.gz')).status, 403)
      await d.q('update office_assignments set ended_at = null, active_marker = 1')
      assert.equal(await sees(winner), true)
    })

    test('a session ends after 12 hours, after 1 hour without use, and when the person signs out', async () => {
      const winner = plain(app.winner)
      const mine = (await d.q('select s.id as id from sessions s join office_assignments a on a.user_id = s.user_id'))[0].id
      await d.q('update sessions set last_seen_at = ' + d.ago(3601) + ' where id = ?', [mine])
      assert.equal(await sees(winner), false, 'idle for more than an hour')
      await d.q('update sessions set last_seen_at = ' + d.ago(1) + ' where id = ?', [mine])
      assert.equal(await sees(winner), true)
      await d.q('update sessions set expires_at = ' + d.ago(1) + ' where id = ?', [mine])
      assert.equal(await sees(winner), false, 'more than 12 hours')
      await d.q('update sessions set expires_at = (' + d.ago(0) + ') + interval ' + (d.postgres ? "'11 hours'" : '11 hour') + ' where id = ?', [mine])
      assert.equal(await sees(winner), true)
      const token = winner.cookie(SESSION)
      await winner.submit('/sign-in', 'Sign out</button>')
      assert.equal(winner.signedIn(), false)
      const old = browser(app); old.set(SESSION, token)
      assert.equal(await sees(old), false, 'the old token is dead')
      await winner.signIn(smtp, (await d.q('select u.email as email from office_assignments a join users u on u.id = a.user_id'))[0].email).catch(() => {})
    })

    test('a stopped database refuses the pilot secret, and a damaged table is never read as "no Administrator"', async () => {
      const dead = await startApp({ database: { server: d.database.server, url: d.database.url.replace(/:\d+\//, ':1/') } })
      try {
        assert.equal((await dead.request('GET', '/api/backups/x.ndjson.gz', pilot)).status, 403)
        assert.equal((await dead.request('GET', '/api/pilot/report', pilot)).status, 200, 'the host checks need no database')
      } finally { await dead.stop() }
      await d.q('update office_assignments set ended_at = ' + d.ago(1) + ', active_marker = null')
      assert.notEqual((await app.request('GET', '/api/backups/x.ndjson.gz', pilot)).status, 403, 'with nobody holding the office, the pilot secret passes (the bootstrap)')
      await d.q('update office_assignments set ended_at = null, active_marker = 1')
      assert.equal((await app.request('GET', '/api/backups/x.ndjson.gz', pilot)).status, 403)
      await d.q('alter table office_assignments rename to office_assignments_renamed')
      try { assert.equal((await app.request('GET', '/api/backups/x.ndjson.gz', pilot)).status, 403, 'a query that fails is not "nobody holds it"') } finally { await d.q('alter table office_assignments_renamed rename to office_assignments') }
    })

    const UNAVAILABLE = /Sign-in does not work at the moment\. If Akrogon was just installed or updated, its database changes must be applied first\./
    const CODE_FILE = 'ABCD-EFGH-JKLM-NPQR-STUV-WXYZ'
    const plainText = (text) => text.replaceAll('<!-- -->', '')

    // A site whose sign-in tables are missing (migration pending) and a site whose database cannot be reached answer every sign-in action with the same plain message.
    for (const [situation, make] of [
      ['the sign-in migration is pending', async () => { const own = await ownDatabase(server, 'pending'); return { own, app: await startApp({ database: own.database }) } }],
      ['the database cannot be reached', async () => ({ app: await startApp({ database: { server: d.database.server, url: d.database.url.replace(/:\d+\//, ':1/') } }) })],
    ]) {
      test(`when ${situation}, no sign-in action ends in a 500, the code file is not used up, and signing out still clears the cookie`, async () => {
        const { own, app: site } = await make()
        try {
          const b = browser(site, { pilotHeader: true })
          const answers = [
            ['ask', await b.submit('/sign-in', 'Send me a code', { email: 'someone@example.org' }, { bare: true })],
            ['code', await (() => { b.set(CHALLENGE, 'a'.repeat(64)); return b.submit('/sign-in', 'Your eight-digit code', { code: '12345678' }) })()],
          ]
          writeFileSync(path.join(site.shared, 'recover-code'), `${CODE_FILE}\nsomeone@example.org\n`, { mode: 0o600 })
          answers.push(['recovery', await b.submit('/sign-in', 'Use the recovery code', { code: CODE_FILE })])
          assert.ok(existsSync(path.join(site.shared, 'recover-code')), 'the right code was not burnt by the failure')
          for (const [name, answer] of answers) { assert.equal(answer.status, 200, name); assert.match(plainText(answer.text), UNAVAILABLE, name) }
          // sign out, with a session cookie that looks real: the cookie is cleared whatever the database says
          const out = await site.request('POST', '/sign-in', { ...pilot, host: 'lodge.test', origin: 'http://lodge.test', 'next-action': actionId(site.home, 'src/app/sign-in/actions.ts', 'signOut'), 'content-type': 'text/plain;charset=UTF-8', cookie: `${SESSION}=${'a'.repeat(64)}` }, '[]')
          assert.ok(out.status < 500, `sign out answered ${out.status}`)
          assert.match([].concat(out.headers['set-cookie'] ?? []).find((c) => c.startsWith(SESSION)) ?? '', /Max-Age=0|Expires=Thu, 01 Jan 1970/i, 'the session cookie is cleared')
          const log = site.log()
          assert.match(log, /Sign-in failed: \S+/)
          assert.ok(!log.includes(CODE_FILE) && !log.includes('someone@example.org'), 'the log holds the error code only')
          if (own) { // the database is back (the tables are there): the same code now works, once
            assert.equal((await site.act(1)).status, 200)
            await b.submit('/sign-in', 'Use the recovery code', { code: CODE_FILE })
            assert.ok(b.signedIn(), 'the same code signs in')
            assert.equal(existsSync(path.join(site.shared, 'recover-code')), false, 'and is used up')
            const again = browser(site, { pilotHeader: true })
            await again.submit('/sign-in', 'Use the recovery code', { code: CODE_FILE })
            assert.equal(again.signedIn(), false, 'a second time it does nothing')
          }
        } finally { await site.stop(); await own?.drop() }
      })
    }

    test('the characters that are allowed before the @ are accepted', async () => {
      await clearChallenges()
      const address = `o'brien.x+y_z-1&a=b${Math.random().toString(36).slice(2, 6)}@example.org`
      await person().ask(address)
      assert.equal(smtp.sentTo(address), 1)
    })

    test('a code is bound to its challenge id and address, and an older key still verifies after a new one is put first', async () => {
      await clearChallenges()
      const email = unique(), b = person()
      await b.ask(email)
      const code = smtp.codeFor(email)
      const [row] = await d.q('select id from sign_in_challenges where email = ?', [email])
      const other = unique()
      await d.q('update sign_in_challenges set email = ? where id = ?', [other, row.id])
      assert.equal((await b.enter(code)).headers['set-cookie']?.toString().includes(SESSION) ?? false, false, 'the hash does not verify for another address')
      await d.q('update sign_in_challenges set email = ? where id = ?', [email, row.id])
      await d.q('update sign_in_challenges set id = ? where id = ?', ['00000000-0000-4000-8000-000000000042', row.id])
      assert.equal((await b.enter(code)).headers['set-cookie']?.toString().includes(SESSION) ?? false, false, 'nor for another challenge id')
      await d.q('update sign_in_challenges set id = ?, attempts_left = 5 where id = ?', [row.id, '00000000-0000-4000-8000-000000000042'])

      // A new key goes first and the old one stays listed: the restarted server still accepts the code that was signed with the old one.
      const keysFile = path.join(app.shared, 'keys.json')
      const keys = JSON.parse(readFileSync(keysFile, 'utf8'))
      keys.loginCodes.unshift({ id: keys.loginCodes[0].id + 1, key: 'c'.repeat(64) })
      await app.stop({ keep: true })
      writeFileSync(keysFile, JSON.stringify(keys), { mode: 0o600 })
      app = await startApp({ database: d.database, settings: await mailSettings(smtp), env: { NODE_EXTRA_CA_CERTS: smtp.certificate }, base: app.base })
      const again = browser(app); again.set(CHALLENGE, b.cookie(CHALLENGE))
      await again.enter(code)
      assert.ok(again.signedIn(), 'a code signed with the older key works')
      const fresh = unique(), c = person()
      await c.ask(fresh)
      await c.enter(smtp.codeFor(fresh))
      assert.ok(c.signedIn(), 'and a code signed with the new first key works too')
    })

    test('with an Administrator in place, an emptied or a missing migrations table does not open the pilot secret', async () => {
      const own = await ownDatabase(server, 'drift')
      const site = await startApp({ database: own.database })
      try {
        assert.equal((await site.act(1)).status, 200) // the tables
        await makeAdministrator(own, unique())
        const table = 'mikro_orm_migrations'
        const refused = async () => (await site.request('GET', '/api/backups/x.ndjson.gz', pilot)).status
        assert.equal(await refused(), 403, 'control: with an Administrator the pilot secret is refused')
        await own.q(`delete from ${table}`)
        assert.equal(await refused(), 403, 'migrations table emptied')
        await own.q(`drop table ${table}`)
        assert.equal(await refused(), 403, 'migrations table dropped')
      } finally { await site.stop(); await own.drop() }
    })

    test('a wrong recovery code touches nothing, and the pilot check still gives a useful result with only the pilot secret', async () => {
      const files = () => readdirSync(app.shared).filter((f) => f.startsWith('recover')).sort()
      writeFileSync(path.join(app.shared, 'recover-code'), `${CODE_FILE}\nsomeone@example.org\n`, { mode: 0o600 })
      const before = files(), users = await count('users')
      await person().submit('/sign-in', 'Use the recovery code', { code: 'ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ' })
      assert.deepEqual(files(), before); assert.equal(await count('users'), users)
      writeFileSync(path.join(app.shared, 'recover-code'), '')
      // scripts/pilot-check.mjs talks TCP; the test app listens on a socket, so a small relay stands between them
      const relay = http.createServer((req, res) => {
        const upstream = http.request({ socketPath: path.join(app.base, 's'), method: req.method, path: req.url, headers: { ...req.headers, host: 'lodge.test', ...(req.headers.origin && { origin: 'http://lodge.test' }) } }, (answer) => { res.writeHead(answer.statusCode, answer.headers); answer.pipe(res) })
        upstream.on('error', () => res.destroy()); req.pipe(upstream)
      })
      await new Promise((resolve) => relay.listen(0, '127.0.0.1', resolve))
      try {
        assert.equal(await count('office_assignments', 'active_marker = 1'), 1, 'the site has an Administrator')
        const run = await new Promise((resolve) => { // asynchronous: the relay lives in this process
          const child = spawn(process.execPath, [path.join(import.meta.dirname, '../scripts/pilot-check.mjs'), `http://127.0.0.1:${relay.address().port}`], { env: { ...process.env, PILOT_SECRET: secret } })
          let stdout = '', stderr = ''
          child.stdout.on('data', (c) => { stdout += c }); child.stderr.on('data', (c) => { stderr += c })
          child.on('close', (status) => resolve({ status, stdout, stderr }))
        })
        // Only the restart check fails here: Passenger, which restarts on restart.txt, is not part of this test server.
        assert.deepEqual(run.stdout.split('\n').filter((line) => line.startsWith('FAIL')).map((line) => line.split('  ')[1]), ['restart.txt starts a new process'], run.stdout + run.stderr)
        assert.match(run.stdout, /INFO  migrations apply  nothing was waiting/)
        for (const line of ['no pending migrations', 'database write and Greek text', 'action redirect still works']) assert.ok(run.stdout.includes(`PASS  ${line}`), run.stdout)
      } finally { relay.close() }
    })
  })
}

function readdirOf(shared, name) { try { return readdirSync(path.join(shared, name)) } catch { return [] } }
