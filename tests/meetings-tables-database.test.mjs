// The calendar's tables (issue 109, step A2 of issue 89): what the database itself refuses, whatever a service forgets. Needs TEST_DATABASES and a release in dist/.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { startApp } from './support/app.mjs'
import { downgradeMeetings } from './support/offices-down.mjs'
import { ownDatabase } from './support/sign-in.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('meetings tables', { skip: 'TEST_DATABASES is not set' }, () => {})

for (const server of databases) {
  describe(`the tables of the calendar on ${server.server} ${server.url.split(':').at(-1).split('/')[0]}`, { concurrency: 1 }, () => {
    let d, app
    before(async () => { d = await ownDatabase(server, 'meetings'); app = await startApp({ database: d.database }); assert.equal((await app.act(1)).status, 200) }) // applies every migration
    after(async () => { await app?.stop(); await d?.drop() })

    const at = (hours) => `(${d.postgres ? "timestamptz '2027-03-26 19:00:00+00'" : "timestamp '2027-03-26 19:00:00'"} + interval ${d.postgres ? `'${hours} hours'` : `${hours} hour`})`
    const meeting = (over = {}) => {
      const m = { body: 'lodge', kind: 'regular', status: 'planned', start: 0, ...over }
      m.end ??= m.start + 3 // three hours unless the test says when it ends
      return d.q(`insert into meetings (id, body, kind, status, starts_at, ends_at, zone, created_by, created_at, updated_at) values (?, ?, ?, ?, ${at(m.start)}, ${at(m.end)}, 'Europe/London', ?, ${d.ago(0)}, ${d.ago(0)})`, [randomUUID(), m.body, m.kind, m.status, randomUUID()])
    }
    const refused = (promise, why) => assert.rejects(promise, undefined, why)

    test('the three tables exist and a meeting starts as planned', async () => {
      await meeting({ start: 100 })
      assert.equal((await d.q('select status from meetings')).every((r) => r.status === 'planned'), true)
      for (const table of ['meetings', 'meeting_items', 'meeting_work_types']) assert.equal(Number((await d.q(`select count(*) as n from ${table}`))[0].n) >= 0, true)
    })

    test('a meeting must be of a body, a kind and a state that exist, and end after it starts', async () => {
      await refused(meeting({ body: 'club' }), 'body')
      await refused(meeting({ kind: 'party', start: 1 }), 'kind')
      await refused(meeting({ status: 'maybe', start: 2 }), 'status')
      await refused(meeting({ start: 3, end: 3 }), 'ends when it starts')
      await refused(meeting({ start: 4, end: 2 }), 'ends before it starts')
    })

    test('the same body, time and kind twice is refused, and another kind or body at that time is not', async () => {
      await meeting({ start: 10 })
      await refused(meeting({ start: 10 }), 'a double submit makes no twin')
      await meeting({ start: 10, kind: 'emergency' })
      await meeting({ start: 10, body: 'chapter' })
    })

    test('items of one meeting may share a position (a reorder passes through it), and a type name is unique in its body only', async () => {
      const m = randomUUID()
      for (let i = 0; i < 2; i++) await d.q(`insert into meeting_items (id, meeting_id, position, title, created_at, updated_at) values (?, ?, 1, 'Installation', ${d.ago(0)}, ${d.ago(0)})`, [randomUUID(), m])
      const type = (body, name) => d.q('insert into meeting_work_types (id, body, name, sort_order) values (?, ?, ?, 0)', [randomUUID(), body, name])
      await type('lodge', 'Fellowship supper')
      await type('chapter', 'Fellowship supper')
      await refused(type('lodge', 'Fellowship supper'), 'the same name twice in a body')
      await refused(type('club', 'Other'), 'a body that does not exist')
    })

    test('an instant is stored as UTC and read back unchanged', async () => {
      await meeting({ start: 500, end: 503 })
      const shown = d.postgres ? "to_char(starts_at at time zone 'UTC', 'YYYY-MM-DD\"T\"HH24:MI')" : "date_format(starts_at, '%Y-%m-%dT%H:%i')"
      assert.equal((await d.q(`select ${shown} as s from meetings where starts_at = ${at(500)}`))[0].s, '2027-04-16T15:00')
    })

    test('taking the migration out leaves the other tables, and applying it again brings the three back', async () => {
      await downgradeMeetings((sql) => d.q(sql), d.postgres)
      assert.deepEqual(await d.q("select name from mikro_orm_migrations where name like '%\\_meetings'"), [])
      await app.stop({ keep: true })
      app = await startApp({ database: d.database, base: app.base })
      assert.equal((await app.act(1)).status, 200)
      assert.equal(Number((await d.q('select count(*) as n from meetings'))[0].n), 0)
    })
  })
}
