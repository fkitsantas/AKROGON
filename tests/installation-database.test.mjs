// The tables of the Master Elect (issue 110, step B1 of #90) and the head key of offices (#108) on a real database. Needs TEST_DATABASES (see
// tests/database.test.mjs). NOT YET RUN on any server when it was written (the one slot for heavy work was taken): if a test fails, read the first failure
// before judging the code or the test.
// What it holds to: a body has at most one open plan, and a closed one does not count; a transfer that is arranged has its open marker and a completed one has
// none; a body has at most one non-archived office with the role master (or first-principal), a role that is not a head is not limited, archiving frees the place;
// and nobody can change an office's role through editOffice (only the starting set and the database give one).
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('installation tables tests', { skip: 'TEST_DATABASES is not set' }, () => {})

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`the Master Elect's tables on ${where}`, { concurrency: 1 }, () => {
    let w, A, n = 0
    before(async () => {
      w = await world(server, { mail: false })
      await w.openBodies(1, 2)
      A = await w.administrator()
    })
    after(async () => { await w?.close() })

    const plan = (body, state, marker) => w.d.q(`insert into installation_plans (id, body, state, open_marker, set_by, created_at, updated_at) values (?, ?, ?, ?, ?, ${w.d.ago(0)}, ${w.d.ago(0)})`, [randomUUID(), body, state, marker, A.userId])
    const transfer = (office, status, marker, route = 'invitation') => w.d.q(`insert into office_transfers (id, office_id, incoming_email, capacity, seat, status, open_marker, route, created_by, created_at, updated_at) values (?, ?, ?, 'holder', 1, ?, ?, ?, ?, ${w.d.ago(0)}, ${w.d.ago(0)})`, [randomUUID(), office, w.email('in'), status, marker, route, A.userId])
    const head = (body, role, marker, name = `Head ${++n}`) => w.d.q(`insert into offices (id, name, body, role, head_marker, seats, sort_order, created_at) values (?, ?, ?, ?, ?, 1, 1, ${w.d.ago(0)})`, [randomUUID(), name, body, role, marker])

    test('the tables are there and a handover made the old way has the route invitation', async () => {
      for (const table of ['installation_plans', 'installation_chairs', 'installation_items', 'installation_mails']) assert.equal(await w.count(table), 0, table)
      const office = await w.office(`Secretary ${++n}`)
      await transfer(office, 'draft', 1)
      assert.deepEqual((await w.d.q('select route from office_transfers where office_id = ?', [office])).map((r) => r.route), ['invitation'])
      assert.equal(await w.count("mikro_orm_migrations where name like '%\\_elect_tables'"), 1)
    })

    test('a second open plan for the same body is refused, a closed one is not, and the other body has its own', async () => {
      await plan('lodge', 'elect', 1)
      await assert.rejects(plan('lodge', 'confirmed', 1), 'two open plans of one body')
      await plan('lodge', 'done', null)
      await plan('lodge', 'done', null)
      await plan('lodge', 'cancelled', null)
      await plan('chapter', 'confirmed', 1)
      assert.equal(await w.count("installation_plans where body = 'lodge'"), 4)
    })

    test('the check ties the plan marker to its state and the body to the two bodies', async () => {
      await assert.rejects(plan('chapter', 'done', 1), 'a closed plan with a marker')
      await assert.rejects(plan('chapter', 'elect', null), 'an open plan with no marker')
      await assert.rejects(plan('abbey', 'done', null), 'no such body')
    })

    test('an arranged transfer with no open marker is refused by the check, and a completed one with a marker is too', async () => {
      const office = await w.office(`Steward ${++n}`)
      await assert.rejects(transfer(office, 'arranged', null, 'installation'))
      await assert.rejects(transfer(office, 'completed', 1, 'installation'))
      await assert.rejects(transfer(office, 'draft', 1, 'sneaky'), 'a route that does not exist')
      await transfer(office, 'arranged', 1, 'installation')
      await assert.rejects(transfer(office, 'draft', 1), 'one open handover for a seat, the new status included')
    })

    test('a body has one head office that is not archived: a second master is refused, a first-principal likewise, other roles and the other body are free', async () => {
      await head('lodge', 'master', 1)
      await assert.rejects(head('lodge', 'master', 1), 'two Masters')
      await head('chapter', 'master', 1) // the chapter's own: the key is per body
      await head('lodge', 'first-principal', 1)
      await assert.rejects(head('lodge', 'first-principal', 1))
      await head('lodge', 'treasurer', null)
      await head('lodge', 'treasurer', null)
      await head('lodge', 'master', null) // one that is not marked is not a head (the check below is what ties the marker to the role)
    })

    test('the check refuses a marker on an office that is no head or is archived', async () => {
      await assert.rejects(head('lodge', 'treasurer', 1), 'a role that is not a head')
      await assert.rejects(head('lodge', null, 1), 'no role')
      await assert.rejects(w.d.q(`insert into offices (id, name, body, role, head_marker, archived_at, seats, sort_order, created_at) values (?, ?, 'lodge', 'master', 1, ${w.d.ago(0)}, 1, 1, ${w.d.ago(0)})`, [randomUUID(), `Old ${++n}`]), 'archived and marked')
    })

    test('archiving the Master\'s office frees the place for another, through the service', async () => {
      const body = 'chapter'
      const first = randomUUID()
      await w.d.q(`insert into offices (id, name, body, role, head_marker, seats, sort_order, created_at) values (?, 'Chapter First Principal', ?, 'first-principal', 1, 1, 1, ${w.d.ago(0)})`, [first, body])
      await assert.rejects(head(body, 'first-principal', 1))
      assert.equal(await w.ok(A.session, 'archiveOffice', first), 'saved')
      assert.equal((await w.d.q('select head_marker from offices where id = ?', [first]))[0].head_marker, null)
      await head(body, 'first-principal', 1)
    })

    test('editOffice ignores the role: a holder of offices.manage cannot change what an office is, and the entry does not name it', async () => {
      const id = randomUUID()
      await w.d.q(`insert into offices (id, name, body, role, head_marker, seats, sort_order, created_at) values (?, 'Edit Master', 'lodge', 'master', null, 1, 1, ${w.d.ago(0)})`, [id])
      assert.equal(await w.ok(A.session, 'editOffice', id, { name: 'Edit Master 2', description: 'x', role: 'treasurer', headMarker: 1, body: 'chapter' }), 'saved')
      const [row] = await w.d.q('select name, role, head_marker, body from offices where id = ?', [id])
      assert.deepEqual([row.name, row.role, row.head_marker, row.body], ['Edit Master 2', 'master', null, 'lodge'])
      const [entry] = await w.d.q("select changes from audit_entries where action = 'office.edited' and record_id = ? order by created_at desc", [id])
      assert.deepEqual(Object.keys(typeof entry.changes === 'string' ? JSON.parse(entry.changes) : entry.changes).sort(), ['description', 'name'])
      assert.equal(await w.ok(A.session, 'editOffice', id, { name: 'Edit Master 2', description: 'x', role: 'treasurer' }), 'unchanged', 'a role alone is no change')
    })
  })
}
