// Files by degree, the read path (issue 94, step P6; issue 125) on a real database, through the real services and guards in worker processes (tests/support/transfers-worker.mjs).
// Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it was written (the one slot for heavy work was taken): if a test fails, read the first failure
// before judging the code or the test. The headers of the download are tests/files-download.test.mjs; the route and the proxy need a release (tests/files-http.test.mjs, not written yet).
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { dropAll, dropBytes, putBytes } from './support/files-store.mjs'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('files access tests', { skip: 'TEST_DATABASES is not set' }, () => {})

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`files access on ${where}`, { concurrency: 1 }, () => {
    let w, n = 0
    before(async () => { w = await world(server, { mail: false }); await w.openBodies(1, 2) })
    after(async () => { await w?.close() })

    const clean = async () => { dropAll(w.shared); await w.d.q('delete from files') }
    // A person, signed in, linked to their record in `body` as an active member at `rank` (0: no degree recorded).
    async function member(body, rank, { status = 'active', linked = true } = {}) {
      const { userId, session } = await w.person(), personId = randomUUID()
      await w.d.q(`insert into people (id, first_name, last_name, user_id, created_at) values (?, 'Ann', ?, ?, ${w.d.ago(0)})`, [personId, `Smith${++n}`, userId])
      await w.d.q(`insert into memberships (id, person_id, body, current_status, linked_at, created_at) values (?, ?, ?, ?, ${linked ? w.d.ago(0) : 'null'}, ${w.d.ago(0)})`, [randomUUID(), personId, body, status])
      let level = null
      if (rank) { level = randomUUID(); await w.d.q(`insert into person_levels (id, person_id, body, degree_rank, source, set_by_user_id, set_by_name, created_at) values (?, ?, ?, ?, 'here', ?, 'N', ${w.d.ago(0)})`, [level, personId, body, rank, randomUUID()]) }
      return { userId, session, personId, level }
    }
    // A file of the body at a minimum degree, `age` seconds old, with bytes.
    async function file(body, minRank, title, { age = 0, description = null, removed = false } = {}) {
      const id = randomUUID(), bytes = Buffer.from(`%PDF-1.4 ${title} %%EOF`)
      await w.d.q(`insert into files (id, body, min_rank, title, description, file_name, size, kind, sha256, added_by_user_id, added_by_name, added_by_office, created_at, removed_at) values (?, ?, ?, ?, ?, ?, ?, 'pdf', ?, ?, 'N', 'O', ${w.d.ago(age)}, ${removed ? w.d.ago(0) : 'null'})`,
        [id, body, minRank, title, description, 'x.pdf', bytes.length, createHash('sha256').update(bytes).digest('hex'), randomUUID()])
      if (!removed) putBytes(w.shared, id, bytes)
      return id
    }
    const list = (s, body, filter = {}) => w.ok(s.session, 'listFiles', body, filter)
    const open = async (s, id) => (await w.ok(s?.session ?? null, 'openFile', id))
    const seedLadder = async (body) => { const ids = {}; for (const r of [1, 2, 3, 4]) for (const i of [0, 1]) ids[`${r}-${i}`] = await file(body, r, `Paper ${r}-${i} ${['alpha', 'beta', 'gamma', 'delta'][r - 1]}`, { age: 1000 - r * 10 - i }); return ids }

    test('the tables are the only place the bytes are: a person at rank 2 lists files of rank 1 and 2 only, with the count, search and cursor paging of a hand-filtered list', async () => {
      await clean()
      const ids = await seedLadder('lodge')
      for (let i = 0; i < 70; i++) await file('chapter', 1, `Chapter note ${i}`, { age: 2000 - i }) // paging
      await file('chapter', 4, 'Chapter secret', { age: 100 })
      const two = await member('lodge', 2)
      const all = await list(two, 'lodge')
      assert.deepEqual(all.items.map((x) => x.id), [ids['2-1'], ids['2-0'], ids['1-1'], ids['1-0']], 'newest first')
      assert.equal(all.count, 4)
      assert.ok(all.items.every((x) => x.minRank <= 2))
      const found = await list(two, 'lodge', { query: 'BETA' })
      assert.deepEqual(found.items.map((x) => x.title).sort(), ['Paper 2-0 beta', 'Paper 2-1 beta'])
      assert.equal(found.count, 2)
      const one = await member('chapter', 1)
      const pages = []
      let cursor
      do { const page = await list(one, 'chapter', { cursor }); pages.push(page); cursor = page.next ?? undefined } while (cursor)
      assert.deepEqual(pages.map((p) => p.items.length), [30, 30, 10])
      assert.ok(pages.every((p) => p.count === 70), 'the count is of all the files she may open, not of the page')
      assert.equal(new Set(pages.flatMap((p) => p.items.map((x) => x.id))).size, 70, 'no file twice, none missed')
    })

    test('a search for a word that is only in the title or the description of a rank 4 file finds nothing for rank 2, and the same as a word that exists nowhere', async () => {
      await clean()
      await file('lodge', 4, 'Installation ritual zebra', { description: 'giraffe' })
      await file('lodge', 1, 'Open notice')
      const two = await member('lodge', 2)
      const nowhere = await list(two, 'lodge', { query: 'qqqqq' })
      for (const word of ['zebra', 'giraffe', 'Installation']) assert.deepEqual(await list(two, 'lodge', { query: word }), nowhere, word)
      assert.deepEqual([nowhere.items.length, nowhere.count, nowhere.next], [0, 0, null])
      assert.equal((await list(await member('lodge', 4), 'lodge', { query: 'giraffe' })).count, 1, 'rank 4 finds it')
    })

    test('nothing listFiles returns for rank 0 to 4 differs from a database from which the hidden files were deleted', async () => {
      const strip = (pages) => pages.map((p) => ({ ...p, items: p.items.map((i) => [i.title, i.size, i.minRank]) }))
      const run = async (s) => strip([await list(s, 'lodge'), await list(s, 'lodge', { query: 'a' }), await list(s, 'lodge', { query: 'delta' })])
      const people = []
      for (const r of [0, 1, 2, 3, 4]) people.push([r, await member('lodge', r)])
      await clean(); await seedLadder('lodge')
      const full = new Map()
      for (const [r, s] of people) full.set(r, await run(s))
      for (const [r, s] of people) {
        await clean()
        for (const rank of [1, 2, 3, 4]) for (const i of [0, 1]) if (rank <= r) await file('lodge', rank, `Paper ${rank}-${i} ${['alpha', 'beta', 'gamma', 'delta'][rank - 1]}`, { age: 1000 - rank * 10 - i })
        assert.deepEqual(await run(s), full.get(r), `rank ${r}`)
      }
    })

    test('a direct download of a file above the rank, of the other body, a removed file, an unknown id, a bad id and with no session: the same answer, and the right person gets the bytes', async () => {
      await clean()
      const mine = await file('lodge', 2, 'Mine'), high = await file('lodge', 4, 'High'), other = await file('chapter', 1, 'Chapter'), gone = await file('lodge', 1, 'Gone', { removed: true })
      const two = await member('lodge', 2)
      const got = await open(two, mine)
      assert.deepEqual({ ...got, id: undefined, sha256: undefined }, { id: undefined, name: 'x.pdf', size: 19, sha256: undefined, kind: 'pdf' })
      assert.equal(got.sha256, createHash('sha256').update('%PDF-1.4 Mine %%EOF').digest('hex'))
      assert.equal(got.data, undefined, 'only metadata: the route streams the bytes after the commit')
      for (const id of [high, other, gone, randomUUID(), 'not-an-id']) assert.equal(await open(two, id), null, id)
      assert.equal(await open(null, mine), null, 'no session')
      assert.equal(await open(await member('lodge', 0), mine), null, 'no degree')
      assert.equal(await open(await member('lodge', 3, { linked: false }), mine), null, 'not linked')
    })

    test('a membership that is suspended, resigned, ceased, excluded, deceased, transferred out or anonymised opens and lists nothing on the very next request, with the session valid', async () => {
      await clean()
      const id = await file('lodge', 1, 'Open')
      for (const status of ['suspended', 'resigned', 'ceased', 'excluded', 'deceased', 'transferred_out']) {
        const s = await member('lodge', 4)
        assert.notEqual(await open(s, id), null, 'a member opens it')
        await w.d.q('update memberships set current_status = ? where person_id = ?', [status, s.personId])
        assert.equal(await open(s, id), null, status)
        assert.equal(await w.refused(s.session, 'listFiles', 'lodge'), 'FORBIDDEN', status)
        await w.d.q("update memberships set current_status = 'honorary' where person_id = ?", [s.personId])
        assert.notEqual(await open(s, id), null, 'honorary opens it')
      }
      const gone = await member('lodge', 4)
      await w.d.q(`update people set anonymised_at = ${w.d.ago(0)} where id = ?`, [gone.personId])
      assert.equal(await open(gone, id), null, 'anonymised')
    })

    test('a lowered degree closes a file at the next request and a raised one opens it', async () => {
      await clean()
      const id = await file('lodge', 3, 'Masters')
      const s = await member('lodge', 2)
      assert.equal(await open(s, id), null)
      await w.d.q(`insert into person_levels (id, person_id, body, degree_rank, source, set_by_user_id, set_by_name, created_at) values (?, ?, 'lodge', 3, 'here', ?, 'N', ${w.d.ago(0)})`, [randomUUID(), s.personId, randomUUID()])
      assert.notEqual(await open(s, id), null, 'raised')
      assert.equal((await list(s, 'lodge')).count, 1)
      await w.d.q(`update person_levels set voided_at = ${w.d.ago(0)}, voided_by_user_id = ?, void_reason = 'test' where person_id = ? and degree_rank = 3`, [randomUUID(), s.personId])
      assert.equal(await open(s, id), null, 'lowered')
      assert.equal((await list(s, 'lodge')).count, 0)
    })

    test('a member of both bodies opens a chapter file by its own address with the chapter degree, not the lodge degree, and a lodge degree opens no chapter file', async () => {
      await clean()
      const chapterFile = await file('chapter', 2, 'Chapter paper'), lodgeFile = await file('lodge', 1, 'Lodge paper')
      const s = await member('lodge', 4)
      await w.d.q(`insert into memberships (id, person_id, body, current_status, linked_at, created_at) values (?, ?, 'chapter', 'active', ${w.d.ago(0)}, ${w.d.ago(0)})`, [randomUUID(), s.personId])
      assert.equal(await open(s, chapterFile), null, 'a chapter member with no chapter degree')
      await w.d.q(`insert into person_levels (id, person_id, body, degree_rank, source, set_by_user_id, set_by_name, created_at) values (?, ?, 'chapter', 2, 'here', ?, 'N', ${w.d.ago(0)})`, [randomUUID(), s.personId, randomUUID()])
      assert.notEqual(await open(s, chapterFile), null)
      assert.notEqual(await open(s, lodgeFile), null)
      assert.deepEqual([(await list(s, 'chapter')).count, (await list(s, 'lodge')).count], [1, 1])
      const lodgeOnly = await member('lodge', 4)
      assert.equal(await open(lodgeOnly, chapterFile), null)
      assert.equal(await w.refused(lodgeOnly.session, 'listFiles', 'chapter'), 'FORBIDDEN')
    })

    test('an officer, the Administrator office and the Worshipful Master with no membership or no degree open nothing, list nothing and count nothing', async () => {
      await clean()
      const id = await file('lodge', 1, 'Open')
      const admin = await w.administrator()
      const master = await w.holder(await w.office(`Master ${++n}`, { permissions: ['members.view', 'levels.set', 'files.manage', 'audit.view'] }))
      for (const s of [admin, master]) {
        assert.equal(await open(s, id), null)
        assert.equal(await w.refused(s.session, 'listFiles', 'lodge'), 'FORBIDDEN')
      }
      const nodegree = await member('lodge', 0)
      assert.deepEqual(await list(nodegree, 'lodge'), { items: [], next: null, count: 0 }, 'a member with no degree sees the empty list')
    })

    // The route calls openFile before it looks at the Range header, so a Range changes nothing about a refusal: these are the five refusals it answers with the one 404.
    // The suspended member is refused on the next request, which is the next call here. The route itself (206, 416, If-Range, abort) needs a release: tests/files-http.test.mjs, not written yet.
    test('a member suspended between two range requests is refused on the second, and the five refusals are all null', async () => {
      await clean()
      const mine = await file('lodge', 1, 'Mine'), high = await file('lodge', 4, 'High'), gone = await file('lodge', 1, 'Gone', { removed: true })
      const s = await member('lodge', 2)
      assert.notEqual(await open(s, mine), null, 'first piece')
      for (const id of [high, gone, randomUUID(), 'not-an-id']) assert.equal(await open(s, id), null, id)
      assert.equal(await open(null, mine), null)
      await w.d.q('update memberships set current_status = ? where person_id = ?', ['suspended', s.personId])
      assert.equal(await open(s, mine), null, 'next piece')
    })

    test('a degree set by the person\'s own sign-in opens nothing', async () => {
      await clean()
      const id = await file('lodge', 1, 'Open')
      const s = await member('lodge', 0)
      await w.d.q(`insert into person_levels (id, person_id, body, degree_rank, source, set_by_user_id, set_by_name, created_at) values (?, ?, 'lodge', 4, 'here', ?, 'N', ${w.d.ago(0)})`, [randomUUID(), s.personId, s.userId])
      assert.equal(await open(s, id), null)
    })

    test('a call made before the check of the degree reads nothing: a body that is not one is FORBIDDEN and a file whose bytes are gone is null', async () => {
      await clean()
      const s = await member('lodge', 4), id = await file('lodge', 1, 'Open')
      assert.equal(await w.refused(s.session, 'listFiles', 'cellar'), 'FORBIDDEN')
      dropBytes(w.shared, id)
      assert.equal(await open(s, id), null)
    })
  })
}
