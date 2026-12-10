// Also needs a release in dist/ (npm run release): it starts the built app. Skipped when TEST_DATABASES is not set.
// The recovery file, restoring a backup, and updating a site that has data (issue 56). Needs TEST_DATABASES (see tests/database.test.mjs).
// No mail server is configured here: the lodge site has none either.
import assert from 'node:assert/strict'
import { existsSync, lstatSync, readFileSync, readdirSync, symlinkSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { startApp } from './support/app.mjs'
import { ADMIN_OFFICE, SESSION, browser, makeAdministrator, ownDatabase, pilot, recover } from './support/sign-in.mjs'
import { downgradeBodies, downgradePresence } from './support/offices-down.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('recovery tests', { skip: 'TEST_DATABASES is not set' }, () => {})

for (const server of databases) {
  describe(`recovery, restore and upgrade on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
    let d, app
    const count = async (table, where = '1 = 1', values = []) => Number((await d.q(`select count(*) as n from ${table} where ${where}`, values))[0].n)
    const sees = async (b, url = '/settings') => !/Sign in first/.test((await b.get(url)).text)
    const codeFile = () => path.join(app.shared, 'recover-code')
    const admin = 'admin@example.org'

    before(async () => {
      d = await ownDatabase(server, 'recover')
      app = await startApp({ database: d.database })
      assert.equal((await app.act(1)).status, 200)
      await makeAdministrator(d, admin)
    })
    after(async () => { await app?.stop(); await d?.drop() })

    test('without a mail server, the page still works and asks for no code that cannot be sent', async () => {
      const b = browser(app)
      assert.match((await b.ask('someone@example.org')).text, /a code is on its way/)
      assert.match((await b.get('/sign-in')).text, /If email does not work/)
    })

    test('the recovery file signs in the address on its first line, once, and gives nobody an office', async () => {
      const b = browser(app)
      const code = await recover(app, b, admin)
      assert.ok(b.signedIn())
      assert.equal(await sees(b), true, 'the Administrator keeps what the office gives')
      assert.equal(existsSync(path.join(app.shared, 'recover')), false, 'the file is used up')
      assert.equal(existsSync(codeFile()), false, 'and so is the code')
      assert.equal(await count('audit_entries', "action = 'auth.recovery.used' and actor_kind = 'recovery-file'"), 1)
      assert.ok(!app.log().includes(code), 'the code is in no log line')
      const again = browser(app)
      writeFileSync(codeFile(), `${code}\n${admin}\n`, { mode: 0o600 })
      await again.submit('/sign-in', 'Use the recovery code', { code: code.replaceAll('-', '').toLowerCase() })
      assert.ok(again.signedIn(), 'it was a valid code, written back for the test (dashes and case do not matter)')
      // someone with no office
      const nobody = browser(app); await recover(app, nobody, 'nobody@example.org')
      assert.ok(nobody.signedIn()); assert.equal(await sees(nobody), false)
    })

    test('the code file is private, is made with an exclusive create and follows no link', async () => {
      const b = browser(app)
      writeFileSync(path.join(app.shared, 'recover'), `${admin}\n`)
      await b.submit('/sign-in', 'I made the file')
      assert.equal(lstatSync(codeFile()).mode & 0o777, 0o600)
      const text = readFileSync(codeFile(), 'utf8').split('\n')
      assert.match(text[0], /^([A-Z2-9]{4}-){5}[A-Z2-9]{4}$/, '120 random bits')
      assert.equal(text[1], admin)
      // pressing again while the code is valid changes nothing, and does not use a new file
      writeFileSync(path.join(app.shared, 'recover'), 'other@example.org\n')
      await browser(app).submit('/sign-in', 'I made the file')
      assert.equal(readFileSync(codeFile(), 'utf8').split('\n')[0], text[0])
      assert.ok(existsSync(path.join(app.shared, 'recover')), 'the stranger-proof rule: a press that changes nothing leaves the file as it was')
      assert.match((await b.submit('/sign-in', 'I made the file')).text, /If the file recover was there/)
      // expired: the 16th minute
      const old = (Date.now() - 16 * 60_000) / 1000
      utimesSync(codeFile(), old, old)
      await b.submit('/sign-in', 'Use the recovery code', { code: text[0] })
      assert.ok(!b.signedIn(), 'an expired code fails')
      assert.equal(existsSync(codeFile()), false, 'and is removed')
      // the file is a link: not followed, and the target is left alone
      const target = path.join(app.shared, 'target.txt'); writeFileSync(target, `${admin}\n`)
      for (const name of ['recover', 'recover-code']) { try { unlinkSync(path.join(app.shared, name)) } catch {} }
      symlinkSync(target, path.join(app.shared, 'recover'))
      await b.submit('/sign-in', 'I made the file')
      assert.equal(existsSync(codeFile()), false, 'no code is made from a link')
      assert.ok(existsSync(target))
      const clean = readdirSync(app.shared).filter((f) => f.startsWith('recover'))
      assert.deepEqual(clean, [], 'nothing is left of it')
    })

    test('no file gives the same message and no code; a bad first line gives nothing', async () => {
      const b = browser(app)
      const none = await b.submit('/sign-in', 'I made the file')
      writeFileSync(path.join(app.shared, 'recover'), 'not an address\n')
      const bad = await b.submit('/sign-in', 'I made the file')
      assert.equal(existsSync(codeFile()), false)
      const strip = (r) => r.text.replace(/\$ACTION_[A-Z_]*[0-9a-f:]*/g, '')
      assert.equal(strip(none), strip(bad))
    })

    test('eight presses at once make one code, and eight uses of it give one session', async () => {
      writeFileSync(path.join(app.shared, 'recover'), `${admin}\n`)
      const presses = Array.from({ length: 8 }, () => browser(app))
      await Promise.all(presses.map((b) => b.submit('/sign-in', 'I made the file')))
      assert.ok(existsSync(codeFile()))
      assert.equal(existsSync(path.join(app.shared, 'recover')), false)
      assert.equal(readdirSync(app.shared).filter((f) => f.startsWith('recover')).length, 1, 'one code file and nothing else')
      const code = readFileSync(codeFile(), 'utf8').split('\n')[0]
      const before = await count('sessions')
      await Promise.all(presses.map((b) => b.submit('/sign-in', 'Use the recovery code', { code })))
      assert.equal(presses.filter((b) => b.signedIn()).length, 1)
      assert.equal(await count('sessions'), before + 1)
    })

    test('a restore removes every session and code, also one that was revoked after the backup, and tells the person', async () => {
      const a = browser(app), r = browser(app)
      await recover(app, r, admin); await recover(app, a, admin)
      const revoked = r.cookie(SESSION)
      await a.submit('/backups', 'Make a backup now')
      const file = (await a.get('/backups')).text.match(/data-file="([^"]+)"/)?.[1]
      assert.ok(file, 'a backup was made')
      assert.equal(await sees(r), true)
      await r.submit('/sign-in', 'Sign out</button>')
      assert.equal(await sees(r), false, 'revoked after the backup')
      await d.q(`insert into sign_in_challenges (id, email, code_hash, browser_hash, attempts_left, counted, expires_at, created_at) values (?, 'x@example.org', 'h', 'b', 5, ${d.postgres ? 'true' : '1'}, ${d.ago(-600)}, ${d.ago(0)})`, ['11111111-1111-4111-8111-111111111111'])
      const done = await a.submit('/backups', `value="${file}"`, { confirm: 'RESTORE' })
      assert.ok(done.status < 500, done.text.slice(0, 300))
      assert.equal(await count('sessions'), 0, 'every sign-in ended with the restore')
      assert.equal(await count('sign_in_challenges'), 0)
      const old = browser(app); old.set(SESSION, revoked)
      assert.equal(await sees(old), false, 'the revoked session did not come back')
      assert.equal(await sees(a), false, 'the person who restored is signed out too')
      assert.match((await a.get('/backups')).text, /every sign-in ended with it, yours too/, 'and the page says so')
      assert.equal(await count('office_assignments', 'active_marker = 1'), 1, 'the Administrator is back as the backup had it')
      const again = browser(app); await recover(app, again, admin)
      assert.equal(await sees(again), true)
    })

    test('restoring a backup from before the first Administrator opens the pilot secret again, which is how somebody can get in', async () => {
      const a = browser(app); await recover(app, a, admin)
      await d.q('delete from office_assignments'); await d.q('delete from offices'); await d.q('delete from users')
      assert.notEqual((await app.request('GET', '/api/backups/x.ndjson.gz', pilot)).status, 403, 'nobody holds the office')
      await app.request('GET', '/api/pilot/report', pilot)
      await d.q('delete from sessions')
      const made = await browser(app, { pilotHeader: true }).submit('/backups', 'Make a backup now')
      assert.ok(made.status < 500)
      const early = readdirSync(path.join(app.shared, 'backups')).sort().at(-1)
      await makeAdministrator(d, admin)
      assert.equal((await app.request('GET', '/api/backups/x.ndjson.gz', pilot)).status, 403)
      const b = browser(app); await recover(app, b, admin)
      await b.submit('/backups', `value="${early}"`, { confirm: 'RESTORE' })
      assert.equal(await count('office_assignments'), 0)
      assert.notEqual((await app.request('GET', '/api/backups/x.ndjson.gz', pilot)).status, 403)
      await makeAdministrator(d, admin).catch(() => {})
    })
  })

  describe(`updating a site that has data on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, () => {
    test('the pilot secret applies the sign-in tables, the data stays, and the pilot holder can then create the Administrator', async () => {
      const d = await ownDatabase(server, 'upgrade')
      const app = await startApp({ database: d.database })
      try {
        assert.equal((await app.act(1)).status, 200)
        // The state of the present Development branch: everything but the sign-in migration, with records in it.
        await d.q(`insert into pilot_events (id, kind, process_id, detail, created_at) values (?, 'data', 'p', ?, ${d.ago(0)})`, ['22222222-2222-4222-8222-222222222222', '{"x":1}'])
        await downgradePresence((sql) => d.q(sql), d.postgres) // the newest change goes first
        await downgradeBodies((sql) => d.q(sql), d.postgres)
        await d.q(`insert into lodge_settings (slot, version, lodge_name, lodge_number, jurisdiction, currency, financial_year_start_month, financial_year_start_day, timezone, date_format, language, updated_at) values (1, 1, 'Test', '1', 'J', 'GBP', 4, 1, 'Europe/London', 'dd/mm/yyyy', 'en-GB', ${d.ago(0)})`)
        const q = (name) => (d.postgres ? `"${name}"` : `\`${name}\``)
        for (const table of ['users', 'sign_in_challenges', 'sessions', 'sign_in_gate', 'offices', 'office_assignments', 'office_permissions', 'office_transfers', 'transfer_approvals', 'handover_items', 'office_tasks', 'invitations', 'transfer_groups', 'notices', 'installation_settings', 'presence']) await d.q(`drop table ${q(table)}${d.postgres ? ' cascade' : ''}`)
        await d.q('alter table audit_entries drop column subject_office_id') // the offices migration is taken out too, so its column goes with it
        await d.q(`delete from mikro_orm_migrations where name like '%_sign_in' or name like '%_offices' or name like '%_installation_settings' or name like '%_bodies' or name like '%_presence'`)
        assert.notEqual((await app.request('GET', '/api/backups/x.ndjson.gz', pilot)).status, 403, 'the migration is pending: the pilot secret can still work')
        const before = JSON.stringify(await d.q('select * from pilot_events order by id'))
        assert.equal((await app.act(1)).status, 200, 'applied through applyDatabaseChanges()')
        assert.equal(await Number((await d.q("select count(*) as n from mikro_orm_migrations where name like '%_sign_in'"))[0].n), 1)
        assert.ok(JSON.parse(before).length >= 1)
        assert.equal(Number((await d.q("select count(*) as n from pilot_events where kind = 'data'"))[0].n), 1, 'the records are still there')
        assert.equal(Number((await d.q('select count(*) as n from lodge_settings'))[0].n), 1)
        assert.ok(readdirSync(path.join(app.shared, 'backups')).length >= 1, 'a backup was made first')
        const b = browser(app, { pilotHeader: true })
        await recover(app, b, 'first@example.org')
        assert.match((await b.get('/sign-in')).text, /Nobody holds the office of Administrator yet/)
        await b.submit('/sign-in', 'Administrator</button>', { email: 'first@example.org' })
        assert.equal(Number((await d.q('select count(*) as n from office_assignments where active_marker = 1'))[0].n), 1)
        assert.equal(Number((await d.q('select count(*) as n from offices where id = ?', [ADMIN_OFFICE]))[0].n), 1)
      } finally { await app.stop(); await d.drop() }
    })
  })
}
