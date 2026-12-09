// The sweep and the scrub of the file store (src/modules/files/jobs.ts) on a real database, run as the jobs do, in a worker (tests/support/transfers-worker.mjs).
// Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it was written (the one slot for heavy work was taken): if a test fails, read the first failure
// before judging the code or the test.
import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, utimesSync, writeFileSync, mkdirSync } from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { dropAll, dropBytes, hasBytes, putBytes } from './support/files-store.mjs'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('files sweep tests', { skip: 'TEST_DATABASES is not set' }, () => {})

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`files sweep and scrub on ${where}`, { concurrency: 1 }, () => {
    let w
    before(async () => { w = await world(server, { mail: false }); await w.openBodies(1) })
    after(async () => { await w?.close() })

    const clean = async () => {
      dropAll(w.shared)
      for (const sql of ['delete from files', "delete from audit_entries where record_type = 'file'", "delete from notices where kind = 'file.damaged'", "delete from jobs where kind like 'files.%'"]) await w.d.q(sql)
    }
    const aged = (file) => { const t = (Date.now() - 25 * 3600_000) / 1000; utimesSync(file, t, t) }
    const bytesPath = (id) => path.join(w.shared, 'files', 'store', id.slice(0, 2), id)
    const sha = (b) => createHash('sha256').update(b).digest('hex')
    async function file(title, { removed = false, deleteAfterSeconds = null, verified = null, minRank = 2, claim } = {}) {
      const id = randomUUID(), bytes = Buffer.from(`%PDF-1.4 ${title} %%EOF`)
      await w.d.q(`insert into files (id, body, min_rank, title, file_name, size, kind, sha256, added_by_user_id, added_by_name, added_by_office, created_at, removed_at, delete_after, verified_at) values (?, 'lodge', ?, ?, 'x.pdf', ?, 'pdf', ?, ?, 'N', 'O', ${w.d.ago(10)}, ${removed ? w.d.ago(10) : 'null'}, ${deleteAfterSeconds === null ? 'null' : w.d.ago(deleteAfterSeconds)}, ${verified === null ? 'null' : w.d.ago(verified)})`,
        [id, minRank, title, bytes.length, claim ?? sha(bytes), randomUUID()])
      putBytes(w.shared, id, bytes)
      return id
    }
    // The tick enqueues the two jobs once a day (the same key twice is one job); a finished one is removed first, as a new day would.
    const runJobs = async () => { await w.d.q("delete from jobs where kind like 'files.%' and status <> 'queued'"); await w.call(0, null, 'enqueueFiles'); return w.run(0, 15000) }
    const row = async (id) => (await w.d.q('select verified_at, removed_at from files where id = ?', [id]))[0]

    test('the sweep unlinks an orphan older than 24 hours, the bytes of a removed file whose time has passed (row kept), and an old unfinished upload; it keeps the rest', async () => {
      await clean()
      const live = await file('Live'), due = await file('Due', { removed: true, deleteAfterSeconds: 60 }), notYet = await file('Not yet', { removed: true, deleteAfterSeconds: -3600 })
      const orphan = randomUUID(), youngOrphan = randomUUID(), oldPart = randomUUID(), youngPart = randomUUID()
      putBytes(w.shared, orphan, 'x'); putBytes(w.shared, youngOrphan, 'x'); aged(bytesPath(orphan))
      mkdirSync(path.join(w.shared, 'files', 'incoming'), { recursive: true })
      for (const id of [oldPart, youngPart]) writeFileSync(path.join(w.shared, 'files', 'incoming', `${id}.part`), 'x')
      aged(path.join(w.shared, 'files', 'incoming', `${oldPart}.part`))
      const summary = await runJobs()
      assert.equal(summary.failed + summary.uncertain, 0, JSON.stringify(summary))
      assert.deepEqual([live, due, notYet, orphan, youngOrphan].map(hasBytes.bind(null, w.shared)), [true, false, true, false, true])
      assert.ok(await row(due), 'the row of a removed file stays')
      const part = (id) => existsSync(path.join(w.shared, 'files', 'incoming', `${id}.part`))
      assert.deepEqual([oldPart, youngPart].map(part), [false, true])
    })

    test('the scrub sets verified_at on a match and reports a changed or a missing file once: an entry at the degree of the file and a notice to the Administrator, neither naming the file', async () => {
      await clean()
      const admin = await w.administrator()
      const good = await file('Good'), changed = await file('Changed', { claim: sha('other bytes'), minRank: 3 }), missing = await file('Missing', { minRank: 4 })
      dropBytes(w.shared, missing)
      await runJobs()
      assert.ok((await row(good)).verified_at, 'a match is verified')
      assert.equal((await row(changed)).verified_at, null)
      assert.equal((await row(missing)).verified_at, null)
      const entries = await w.d.q("select record_id, visible_rank, body, changes, actor_name from audit_entries where action = 'file.damaged' order by visible_rank")
      assert.deepEqual(entries.map((e) => [e.record_id, Number(e.visible_rank), e.body]), [[changed, 3, 'lodge'], [missing, 4, 'lodge']])
      assert.ok(entries.every((e) => !JSON.stringify(e).includes('Changed') && !JSON.stringify(e).includes('Missing')))
      const notices = await w.d.q("select user_id, record_id, office_name from notices where kind = 'file.damaged'")
      assert.equal(notices.length, 2)
      assert.ok(notices.every((n) => n.user_id === admin.userId && n.record_id === null && n.office_name === 'Administrator'))
      await runJobs() // the next day: nothing new is said about the same failure
      assert.equal((await w.d.q("select count(*) as n from audit_entries where action = 'file.damaged'"))[0].n.toString(), '2')
      assert.equal((await w.d.q("select count(*) as n from notices where kind = 'file.damaged'"))[0].n.toString(), '2')
    })

    test('the scrub verifies every live file, never checked or checked long ago, and leaves removed files alone', async () => {
      await clean()
      const never = await file('Never'), older = await file('Older', { verified: 5000 }), newer = await file('Newer', { verified: 100 }), removed = await file('Removed', { removed: true, deleteAfterSeconds: -3600 })
      await runJobs()
      const [a, b, c] = await Promise.all([never, older, newer].map(row))
      assert.ok(a.verified_at && b.verified_at && c.verified_at)
      assert.equal((await row(removed)).verified_at, null)
    })
  })
}
