// The starting set of offices (issue 85) on a built release and a real database: an installation that has the old five, a hand-made order, an archived and
// a renamed office, pressing twice and two at once. Needs TEST_DATABASES (see tests/database.test.mjs); each test starts from the Administrator alone.
// Like offices.test.mjs, the race holds the Administrator office's lock from a connection of its own until both requests are waiting for it.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { startApp } from './support/app.mjs'
import { connect, sleep } from './support/backups.mjs'
import { ADMIN_OFFICE, browser, makeAdministrator, ownDatabase, recover } from './support/sign-in.mjs'
import { OLD_FIVE, STARTING_SET } from './support/starting-set.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('offices starting set tests', { skip: 'TEST_DATABASES is not set' }, () => {})
const plain = (text) => text.replaceAll('<!-- -->', '').replaceAll('&#x27;', "'").replaceAll('&amp;', '&')

for (const server of databases) {
  describe(`the starting set of offices on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
    let d, app, a, b
    const count = async (sql, values = []) => Number((await d.q(`select count(*) as n from ${sql}`, values))[0].n)
    const send = async (who, url, label, fields = {}, options = {}) => plain((await who.submit(url, `>${label}</button>`, fields, { refusal: true, ...options })).text)
    const names = async () => (await d.q('select name from offices where archived_at is null order by sort_order, name')).map((r) => r.name)
    const idOf = async (name) => (await d.q('select id from offices where name = ?', [name]))[0].id
    // The installation of the first version of the set: the old five, one after the other, with the permissions they had.
    const oldFive = async () => {
      for (const [i, name] of OLD_FIVE.entries()) await d.q(`insert into offices (id, name, created_at, seats, sort_order) values (?, ?, ${d.ago(0)}, 1, ?)`, [randomUUID(), name, i + 1])
    }
    const reset = async () => {
      await d.q('delete from office_permissions')
      await d.q('delete from office_assignments where office_id <> ?', [ADMIN_OFFICE])
      await d.q('delete from offices where id <> ?', [ADMIN_OFFICE])
      await d.q("delete from audit_entries where action like 'office.%' and action <> 'office.administrator.first'")
    }

    before(async () => {
      d = await ownDatabase(server, 'offices_defaults')
      app = await startApp({ database: d.database })
      assert.equal((await app.act(1)).status, 200, 'the database changes are applied')
      const first = `admin-${Math.random().toString(36).slice(2, 7)}@example.org`, second = `admin-${Math.random().toString(36).slice(2, 7)}@example.org`
      await makeAdministrator(d, first)
      a = browser(app); await recover(app, a, first)
      b = browser(app); await recover(app, b, second) // a second Administrator, in seat 2, for the race
      const user = (await d.q('select id from users where email = ?', [second]))[0].id
      await d.q(`insert into office_assignments (id, office_id, user_id, started_at, active_marker, capacity, seat) values (?, ?, ?, ${d.ago(0)}, 1, 'holder', 2)`, [randomUUID(), ADMIN_OFFICE, user])
    })
    after(async () => { await app?.stop(); await d?.drop() })

    test('the old five get the other seventeen, in the order of the list, and the old ones move into it', async () => {
      await reset(); await oldFive()
      const stale = await a.get('/offices') // the page as it was before: once everything is there the button is no longer drawn, but a form already on screen can still be pressed
      assert.match(await send(a, '/offices', 'Add the usual offices'), /Added 17 offices: /)
      assert.deepEqual(await names(), ['Administrator', ...STARTING_SET])
      assert.equal(await count('offices'), 23)
      assert.equal(await count("office_permissions where permission = 'tasks.manage'"), 17, 'the new ones have it; the old five were made by hand here, without rows')
      assert.match(await send(a, '/offices', 'Add the usual offices', {}, { from: { get: async () => stale } }), /nothing was added/, 'pressed twice')
      assert.equal(await count("audit_entries where action = 'office.defaults.added'"), 1)
    })

    test('after somebody moved an office by hand, nothing is renumbered and the new ones go to the end in their own order', async () => {
      await reset(); await oldFive()
      assert.match(await send(a, '/offices?order=1', 'Move Almoner up'), /The office was moved/)
      const before = await names()
      assert.match(await send(a, '/offices', 'Add the usual offices'), /Added 17 offices: /)
      assert.deepEqual(await names(), [...before, ...STARTING_SET.filter((n) => !OLD_FIVE.includes(n))])
      assert.deepEqual((await names()).slice(0, 6), ['Administrator', 'Worshipful Master', 'Secretary', 'Almoner', 'Treasurer', 'Membership Officer'])
    })

    test('an archived office and a renamed one are not made again, and the order is still the list\'s', async () => {
      await reset(); await oldFive()
      assert.match(await send(a, `/offices/${await idOf('Almoner')}`, 'Archive this office'), /was archived/)
      const treasurer = await idOf('Treasurer')
      assert.match(await send(a, `/offices/${treasurer}`, 'Save the office', { name: 'Lodge Treasurer', description: '', responsibilities: '' }), /The office was saved/)
      assert.match(await send(a, '/offices', 'Add the usual offices'), /Added 17 offices: /)
      assert.equal(await count('offices where lower(name) = ?', ['almoner']), 1, 'the archived one only')
      assert.equal(await count('offices where lower(name) = ? and archived_at is null', ['almoner']), 0)
      assert.equal(await count('offices where name = ?', ['Treasurer']), 0, 'the renamed one is not made again')
      assert.equal(await count('offices'), 1 + 5 + 17)
      const live = await names()
      assert.deepEqual(live.filter((n) => STARTING_SET.includes(n)), STARTING_SET.filter((n) => n !== 'Treasurer' && n !== 'Almoner'))
      assert.ok(live.indexOf('Lodge Treasurer') > live.indexOf('Lodge Preceptor'), 'an office of the lodge\'s own after the set')
    })

    test('two people pressing at once: one adds the set, the other finds it complete, and the history has one entry', async () => {
      await reset(); await oldFive()
      const c = await connect(d.database)
      let n = 0
      const run = (sql, values = []) => { n = 0; return c.query(d.postgres ? sql.replace(/\?/g, () => `$${++n}`) : sql, values) }
      const waiting = async () => d.postgres
        ? Number((await d.q("select count(*) as n from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'"))[0].n)
        : Number((await d.q("select count(*) as n from information_schema.innodb_trx where trx_state = 'LOCK WAIT'"))[0].n)
      await run('begin')
      const started = []
      let answers
      try {
        await run('select id from offices where id = ? for update', [ADMIN_OFFICE])
        started.push(send(a, '/offices', 'Add the usual offices'), send(b, '/offices', 'Add the usual offices'))
        for (let i = 0; i < 130 && (await waiting()) < 2; i++) await sleep(150)
      } finally { await run('commit'); await c.end(); answers = await Promise.all(started) }
      assert.equal(answers.filter((t) => /Added 17 offices/.test(t)).length, 1, answers.map((t) => t.slice(-200)).join(' | '))
      assert.match(answers.find((t) => !/Added 17 offices/.test(t)), /nothing was added|Someone else changed/)
      assert.deepEqual(await names(), ['Administrator', ...STARTING_SET])
      assert.equal(await count("audit_entries where action = 'office.defaults.added'"), 1)
    })
  })
}
