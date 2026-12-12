// Lodge settings and the audit history. Called last by database.test.mjs, so it runs on the same database after the other tests, and removes what it wrote.
import assert from 'node:assert/strict'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { secret, startApp, tickSecret } from './app.mjs'
import { auth, backupAction, backupsFolder, connect, readBackup, row, sleep } from './backups.mjs'
import { good, openForm, save, submit } from './settings.mjs'
import { mailSettings, smtpServer } from './sign-in.mjs'

const fileName = /akrogon-\d{8}T\d{9}Z-[^"]+\.ndjson\.gz/
const saved = /The settings were saved/
const stale = /Someone else changed/

export function settingsTests(databases) {
  for (const database of databases) {
    describe(`lodge settings and audit history on ${database.server}`, () => {
      let db, app
      const count = async (table) => Number((await db.query(`select count(*) as n from ${table}`))[0].n)
      const settingsRow = async () => (await db.query('select * from lodge_settings'))[0]
      const entries = async () => (await db.query('select * from audit_entries order by created_at, id')).map((e) => ({ ...e, changes: typeof e.changes === 'string' ? JSON.parse(e.changes) : e.changes }))
      const noChange = async (before, work) => { await work(); assert.deepEqual([await count('lodge_settings'), await count('audit_entries')], before) }

      before(async () => {
        db = await connect(database)
        app = await startApp({ database })
        await app.act(1)
        await db.query('delete from audit_entries') // the tables made, and what earlier tests did here, are not what these tests count
      })
      after(async () => {
        await app?.stop()
        await db.query('delete from audit_entries')
        await db.query('delete from lodge_settings')
        await db.end()
      })

      test('a stranger can neither read nor change anything', async () => {
        const form = await openForm(app)
        await noChange([0, 0], async () => {
          // With no session the page is not drawn for a browser without script, so the answer is the sign-in notice and nothing is written.
          // (With script the action answers with what was typed and a link to sign in again: that needs a browser.)
          for (const headers of [{}, { 'x-akrogon-pilot': 'wrong' }]) {
            const r = await submit(app, form, good, { headers })
            assert.doesNotMatch(r.text, saved)
            assert.match(r.text, /Sign in first/)
            assert.ok(!app.log().includes(good.lodgeName), 'what was typed is not logged')
          }
          assert.ok((await submit(app, form, good, { origin: 'http://other.test' })).status >= 400, 'a request from another address is refused')
        })
        for (const page of ['/settings', '/settings/checks', '/audit']) {
          const response = await app.request('GET', page)
          assert.match(response.text, /Sign in first/)
          assert.doesNotMatch(response.text, /<form|<table/)
        }
      })

      test('the page is in three groups that say what they are for, and the email and scheduled work are in words', async () => {
        const page = (await app.request('GET', '/settings', auth)).text
        for (const heading of ['The lodge', 'Money and dates', 'Language and time', 'Email', 'Scheduled work']) assert.match(page, new RegExp(`<h2[^>]*>${heading}</h2>`), heading)
        assert.doesNotMatch(page, /Finish setting up/, 'settings is never shown as an unfinished step')
        assert.match(page, /Not seen yet|Running|Stopped\?|Cannot tell/, 'the scheduled work has a state in words')
        assert.match(page, /id="settings-form"/, 'the bar of unsaved changes has a form to follow')
        const checks = await app.request('GET', '/settings/checks', auth)
        assert.equal(checks.status, 200)
        assert.match(checks.text, /Scheduled work/)
        assert.match(checks.text, /Email is not set up|Send a test email/)
      })

      test('the cPanel steps for the scheduled call show only while it is not running (Refs #207)', async () => {
        const how = /How to add the scheduled call in cPanel/
        const before = (await app.request('GET', '/settings', auth)).text
        if (!/>Running</.test(before)) assert.match(before, how, 'no call yet: the steps are there')
        assert.equal((await app.request('POST', '/api/internal/tick', { 'x-akrogon-tick': tickSecret })).status, 200)
        const after = (await app.request('GET', '/settings', auth)).text
        assert.match(after, />Running</)
        assert.doesNotMatch(after, how, 'running: no steps')
        assert.doesNotMatch(after, /Your hosting account has to be told/, 'running: no lead either')
        assert.doesNotMatch((await app.request('GET', '/settings/checks', auth)).text, /How to add it/, 'running: no link to the steps')
      })

      test('values that make no sense are refused, with the fault on its field and what was typed kept', async () => {
        const bad = {
          lodgeName: [{ lodgeName: '' }, { lodgeName: ' '.repeat(5) }, { lodgeName: 'x'.repeat(121) }, { lodgeName: 'a\u0000b' }, { lodgeName: 'a​b' }],
          lodgeNumber: [{ lodgeNumber: '' }, { lodgeNumber: '1'.repeat(17) }],
          jurisdiction: [{ jurisdiction: '' }],
          currency: [{ currency: 'XXY' }, { currency: 'POUNDS' }, { currency: '' }, { currency: '1' }],
          financialYearStartMonth: [{ financialYearStartMonth: '0' }, { financialYearStartMonth: '13' }, { financialYearStartMonth: 'April' }, { financialYearStartMonth: '1.5' }],
          financialYearStartDay: [{ financialYearStartDay: '0' }, { financialYearStartDay: '32' }, { financialYearStartDay: '-1' }, { financialYearStartMonth: '2', financialYearStartDay: '29' }, { financialYearStartMonth: '4', financialYearStartDay: '31' }],
          timezone: [{ timezone: 'Mars/Base' }, { timezone: '+01:00' }, { timezone: 'europe/athens' }, { timezone: '' }],
          dateFormat: [{ dateFormat: 'dd.MM.yy' }],
          language: [{ language: 'fr' }, { language: '' }],
        }
        const form = await openForm(app)
        await noChange([0, 0], async () => {
          for (const [field, cases] of Object.entries(bad)) for (const change of cases) {
            const r = await submit(app, form, { ...good, jurisdiction: 'Μεγάλη Στοά', ...change })
            const text = JSON.stringify(change)
            assert.equal(r.status, 200, text)
            assert.match(r.text, new RegExp(`id="${field}-error"`), `${text} is refused on ${field}`)
            assert.match(r.text, new RegExp(`aria-describedby="${field}-error`), text)
            assert.match(r.message, /Nothing was saved/, text)
            assert.match(r.text, new RegExp(`href="#${field}"`), `${text}: the summary links to ${field}`)
            if (field !== 'jurisdiction') assert.ok(r.text.includes('value="Μεγάλη Στοά"'), `what was typed is kept, ${text}`)
          }
        })
        for (const version of ['-5', 'x', '1.5']) {
          await noChange([0, 0], async () => assert.match((await submit(app, form, good, { version })).message, stale, `version ${version}`))
        }
      })

      test('a failing audit entry takes the change with it', async () => {
        await db.query("alter table audit_entries add constraint audit_forced_failure check (action <> 'lodge.settings.create' and action <> 'lodge.settings.update')")
        try {
          await noChange([0, 0], async () => assert.match((await save(app, good)).message, /could not be saved/))
          assert.equal(await settingsRow(), undefined, 'no settings row without its entry')
        } finally { await db.query('alter table audit_entries drop constraint audit_forced_failure') }
      })

      test('the first save writes the settings and exactly one entry, and Greek text survives', async () => {
        const r = await save(app, good)
        assert.match(r.message, saved)
        const saving = await settingsRow()
        assert.equal(saving.lodge_name, good.lodgeName)
        assert.equal(saving.jurisdiction, good.jurisdiction)
        assert.equal(Number(saving.version), 1)
        assert.equal(saving.timezone, 'Europe/Athens')
        assert.ok(r.text.includes(`value="${good.lodgeName}"`), 'the page shows what was saved')
        const [entry, ...rest] = await entries()
        assert.equal(rest.length, 0)
        assert.equal(entry.action, 'lodge.settings.create')
        assert.equal(entry.actor_kind, 'pilot-administrator')
        assert.equal(entry.actor_name, 'Pilot administrator')
        assert.equal(entry.actor_id, null, 'the person and office are left for sign-in to fill')
        assert.equal(entry.office_id, null)
        assert.equal(entry.office_name, null)
        assert.equal(entry.record_type, 'lodge_settings')
        assert.equal(entry.result, 'success')
        assert.deepEqual(entry.changes.lodgeName, { from: null, to: good.lodgeName })
      })

      test('a change writes one entry that holds only what changed, and a repeat writes none', async () => {
        const r = await save(app, { ...good, lodgeName: 'Στοά Ελπίς', currency: 'gbp', lodgeNumber: ' 77 ' })
        assert.match(r.message, saved)
        const changed = await settingsRow()
        assert.deepEqual([changed.lodge_name, changed.currency, changed.lodge_number, Number(changed.version)], ['Στοά Ελπίς', 'GBP', '77', 2])
        const all = await entries()
        assert.equal(all.length, 2)
        assert.equal(all[1].action, 'lodge.settings.update')
        assert.deepEqual(all[1].changes, { lodgeName: { from: good.lodgeName, to: 'Στοά Ελπίς' }, lodgeNumber: { from: '1234', to: '77' }, currency: { from: 'EUR', to: 'GBP' } })
        const page = (await app.request('GET', '/audit', auth)).text
        for (const line of [`Name of the lodge: ${good.lodgeName} to Στοά Ελπίς`, "Lodge number: 1234 to 77", "Currency: EUR to GBP", `Name of the lodge: was empty, now ${good.lodgeName}`]) assert.ok(page.includes(line), `the history page shows "${line}"`)
        const again = await save(app, { ...good, lodgeName: 'Στοά Ελπίς', currency: 'GBP', lodgeNumber: '77' })
        assert.match(again.message, /Nothing was different/)
        assert.equal(await count('audit_entries'), 2)
        assert.equal(Number((await settingsRow()).version), 2)
      })

      test('an edit made on a stale page is refused and the other person keeps their change', async () => {
        const mine = await openForm(app)
        const theirs = { ...good, lodgeName: 'Στοά Ελπίς', currency: 'GBP', lodgeNumber: '77', jurisdiction: 'Changed by someone else' }
        assert.match((await save(app, theirs)).message, saved)
        const before = (await entries()).length
        const r = await submit(app, mine, { ...theirs, lodgeName: 'My edit', jurisdiction: good.jurisdiction })
        assert.match(r.message, stale)
        assert.equal((await settingsRow()).jurisdiction, 'Changed by someone else')
        assert.equal((await settingsRow()).lodge_name, 'Στοά Ελπίς')
        assert.equal((await entries()).length, before)
        assert.ok(r.text.includes('value="My edit"'), 'what was typed is kept')
        assert.ok(r.text.includes('Changed by someone else'), 'what is saved now is shown')
        const retry = await submit(app, mine, { ...theirs, lodgeName: 'My edit' }, { version: 3 })
        assert.match(retry.message, saved, 'saving again after seeing the change is allowed')
      })

      test('a save that loses the race after it has read is stale, not an error', async () => {
        // Another person's change lands between this save's first read and its update, on every server, every time.
        const form = await openForm(app)
        const before = (await entries()).length
        const other = await connect(database)
        try {
          await other.query('begin')
          await other.query('select * from lodge_settings for update')
          const pending = submit(app, form, { ...good, lodgeName: 'Late edit', currency: 'GBP', lodgeNumber: '77' })
          await sleep(1500) // the save has read the row and is waiting for the lock
          await other.query("update lodge_settings set version = version + 1, lodge_name = 'Theirs'")
          await other.query('commit')
          const r = await pending
          assert.match(r.message, stale, r.message)
          assert.ok(r.text.includes('Theirs'), 'what is saved now is shown')
        } finally { await other.end() }
        assert.equal((await settingsRow()).lodge_name, 'Theirs')
        assert.equal((await entries()).length, before)
        await db.query("update lodge_settings set lodge_name = 'Στοά Ελπίς', version = version + 1")
      })

      test('a saved currency or time zone that this Node does not know does not block other changes', async () => {
        await db.query("update lodge_settings set currency = 'ZZZ', timezone = 'Mars/Base'")
        const same = { ...good, currency: 'ZZZ', timezone: 'Mars/Base', lodgeNumber: '78' }
        assert.match((await save(app, same)).message, saved)
        assert.equal((await settingsRow()).lodge_number, '78')
        assert.match((await save(app, { ...same, currency: 'ZZY' })).message, /Nothing was saved/, 'a changed value is still checked')
        assert.match((await save(app, { ...same, timezone: 'Mars/Other' })).message, /Nothing was saved/)
        assert.match((await save(app, { ...good, lodgeNumber: '78', currency: 'GBP' })).message, saved, 'and can be put right')
      })

      test('three saves from the same page at once: one wins, two are refused', async () => {
        const form = await openForm(app)
        const results = await Promise.all(['A', 'B', 'C'].map((n) => submit(app, form, { ...good, lodgeName: `Race ${n}`, currency: 'GBP' })))
        assert.equal(results.filter((r) => saved.test(r.message)).length, 1, results.map((r) => r.message).join('|'))
        assert.equal(results.filter((r) => stale.test(r.message)).length, 2)
        assert.equal(Number((await settingsRow()).version), form.version + 1)
        assert.equal((await entries()).filter((e) => e.changes?.lodgeName?.to.startsWith('Race')).length, 1)
      })

      test('a first save made by three people at once is stored once', async () => {
        await db.query('delete from audit_entries'); await db.query('delete from lodge_settings')
        const form = await openForm(app)
        assert.equal(form.version, 0)
        const results = await Promise.all([1, 2, 3].map((n) => submit(app, form, { ...good, lodgeName: `First ${n}` })))
        assert.equal(results.filter((r) => saved.test(r.message)).length, 1, results.map((r) => r.message).join('|'))
        assert.equal(await count('lodge_settings'), 1)
        assert.equal(await count('audit_entries'), 1)
      })

      test('the database allows only one lodge', async () => {
        const values = (slot) => `insert into lodge_settings values (${slot}, 1, 'x', '1', 'x', 'GBP', 1, 1, 'UTC', 'dd/MM/yyyy', 'en-GB', '2026-01-01 00:00:00')`
        await assert.rejects(db.query(values(2)), 'a second row')
        await assert.rejects(db.query(values(1)), 'the same row twice')
        await assert.rejects(db.query('update lodge_settings set slot = 2'), 'the one row moved')
        assert.equal(await count('lodge_settings'), 1)
      })

      test('the history shows the entries to the administrator only, and holds no secret', async () => {
        const page = (await app.request('GET', '/audit', auth)).text
        assert.match(page, /lodge\.settings\.create/)
        assert.match(page, /Pilot administrator/)
        assert.match(page, /Ακρογωνιαίος Λίθος|First \d/)
        assert.doesNotMatch((await app.request('GET', '/audit')).text, /lodge\.settings/)
        const stored = JSON.stringify(await entries())
        assert.ok(!stored.includes(secret) && !stored.includes(tickSecret))
      })

      test('both tables are in a backup, with their rows', async () => {
        const r = await backupAction(app)
        const name = r.text.match(fileName)?.[0]
        assert.ok(name, r.text.slice(0, 300))
        const { tables, hashMatches } = readBackup(path.join(backupsFolder(app), name))
        assert.ok(hashMatches)
        assert.equal(tables.lodge_settings.rows.length, 1)
        assert.equal(tables.audit_entries.rows.length, 1)
        assert.ok(row(tables.audit_entries, (await entries())[0].id), 'the entry is in the backup')
        assert.ok(JSON.stringify(tables.lodge_settings.rows).includes('First'))
      })

      test('the pilot secret opens the settings only while nobody holds the Administrator office', async () => {
        const user = 'b7a1c0de-0000-4000-8000-0000000000a1', link = 'b7a1c0de-0000-4000-8000-0000000000a2'
        const sees = async () => (await Promise.all(['/settings', '/settings/checks'].map((page) => app.request('GET', page, auth)))).map((r) => r.text).join('\n')
        assert.match(await sees(), /Scheduled work/, 'with no Administrator the pilot secret still shows the hosting part')
        await db.query(`insert into users (id, email, created_at) values ('${user}', 'held-admin@example.org', now())`)
        await db.query(`insert into office_assignments (id, office_id, user_id, started_at, active_marker, capacity, seat) values ('${link}', 'a3d1c0de-0000-4000-8000-000000000001', '${user}', now(), 1, 'holder', 1)`)
        try {
          const page = await sees()
          assert.match(page, /Sign in first/, 'a visitor with the pilot secret is a stranger once an Administrator exists')
          assert.doesNotMatch(page, /Scheduled work|tick-header|\/shared\/|curl |x-akrogon-tick|<form/, 'no server path, no cron command, no form')
        } finally {
          await db.query(`delete from office_assignments where id = '${link}'`)
          await db.query(`delete from users where id = '${user}'`)
        }
      })

      test('a link to a restore window names its backup, so a newer backup does not change what it opens', async () => {
        const opened = (html) => [...html.matchAll(/<dialog id="(restore-[^"]*)"[^>]*\bopen=""/g)].map((m) => m[1])
        await backupAction(app); await sleep(1100)
        const first = (await app.request('GET', '/backups', auth)).text.match(/data-file="([^"]+)"/)?.[1]
        assert.ok(first, 'a backup is listed')
        const id = `restore-${first.replace(/[^A-Za-z0-9_-]/g, '-')}`
        assert.deepEqual(opened((await app.request('GET', `/backups?dialog=${id}`, auth)).text), [id], 'the link opens its own backup')
        await backupAction(app)
        const later = (await app.request('GET', `/backups?dialog=${id}`, auth)).text
        assert.deepEqual(opened(later), [id], 'after a newer backup the same link still opens the same one, and no other')
        assert.ok([...later.matchAll(/data-file="/g)].length >= 2, 'there are two backups now')
        assert.deepEqual(opened((await app.request('GET', '/backups?dialog=restore-0', auth)).text), [], 'an old link by position opens nothing')
        assert.deepEqual(opened((await app.request('GET', '/backups?dialog=restore-akrogon-gone-0.0.0-ndjson-gz', auth)).text), [], 'a backup that does not exist opens nothing')
      })

      test('the test email is for updates.manage, and one a minute, kept in the database', async () => {
        const decode = (text) => text.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
        const smtp = await smtpServer()
        const mailed = await startApp({ database, settings: await mailSettings(smtp), env: { NODE_EXTRA_CA_CERTS: smtp.certificate } })
        const user = 'b7a1c0de-0000-4000-8000-0000000000b2', link = 'b7a1c0de-0000-4000-8000-0000000000b3'
        try {
          const page = (await mailed.request('GET', '/settings/checks', auth)).text
          const hidden = [...page.matchAll(/<input type="hidden" name="([^"]*)"(?: value="([^"]*)")?\/>/g)].map(([, name, value]) => [name, decode(value ?? '')])
          assert.ok(hidden.some(([name]) => name.startsWith('$ACTION_REF')), 'the test email form is on the page')
          const press = async () => {
            const data = new FormData()
            for (const [name, value] of hidden) data.append(name, value)
            const encoded = new Response(data)
            return (await mailed.request('POST', '/settings/checks', { ...auth, origin: 'http://lodge.test', 'content-type': encoded.headers.get('content-type') }, await encoded.text())).text
          }
          assert.match(await press(), /A test email was sent to t\*\*\*@lodge\.test/, 'the first press sends')
          assert.match(await press(), /sent a moment ago/, 'a second press within the minute is refused by the service, from the database')
          assert.equal(smtp.messages.length, 1, 'only one message left')
          await db.query(`update pilot_events set created_at = ${database.server === 'postgres' ? "created_at - interval '2 minutes'" : 'created_at - interval 2 minute'} where kind = 'settings-test-email'`)
          assert.match(await press(), /A test email was sent to/, 'after the minute it sends again')
          // Once somebody holds the Administrator office the pilot secret is nobody, and settings.edit alone is not enough: the service refuses, not only the page.
          await db.query(`insert into users (id, email, created_at) values ('${user}', 'held-admin2@example.org', now())`)
          await db.query(`insert into office_assignments (id, office_id, user_id, started_at, active_marker, capacity, seat) values ('${link}', 'a3d1c0de-0000-4000-8000-000000000001', '${user}', now(), 1, 'holder', 1)`)
          await db.query(`update pilot_events set created_at = ${database.server === 'postgres' ? "created_at - interval '2 minutes'" : 'created_at - interval 2 minute'} where kind = 'settings-test-email'`)
          assert.equal(smtp.messages.length, 2)
          assert.match(await press(), /Nothing was sent/, 'refused')
          assert.equal(smtp.messages.length, 2, 'and nothing left')
        } finally {
          await db.query(`delete from office_assignments where id = '${link}'`)
          await db.query(`delete from users where id = '${user}'`)
          await db.query("delete from pilot_events where kind = 'settings-test-email'")
          await mailed.stop(); smtp.close()
        }
      })
    })
  }
}
