// Reading a mailbox's mail (issue 86, step 4) on a real database: what sync stores (ingestBatch and its neighbours, which need no mail server), retention, a changed UIDVALIDITY,
// the read services and mailbox.view, and the job that records a failure. The real services and guards in worker processes (tests/support/transfers-worker.mjs).
// Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it was written (the heavy slot was taken): if a test fails, read the first failure before
// judging the code or the test. The IMAP conversation itself is not here: it needs a mail server (scripts/imap-speed.mjs measures a real one).
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('mailbox mail tests', { skip: 'TEST_DATABASES is not set' }, () => {})

const DAY = 86_400_000
for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`mailbox mail on ${where}`, { concurrency: 1 }, () => {
    let w, n = 0
    before(async () => { w = await world(server, { mail: false }); await w.openBodies(1, 2) })
    after(async () => { await w?.close() })

    const form = () => ({ address: `box${++n}@lodge.example.org`, imapHost: 'mail.example.org', imapPort: '993', smtpHost: 'mail.example.org', smtpPort: '465', username: 'secretary', password: 'Correct-Horse-9 battery' })
    // A mailbox of an office that holds mailbox.view, mailbox.manage and mailbox.connect (level 4), a folder, and a holder of that office.
    async function box(permissions = ['mailbox.manage', 'mailbox.connect']) {
      await w.d.q('delete from mailbox_messages'); await w.d.q('delete from mailbox_threads'); await w.d.q('delete from mailbox_folders'); await w.d.q('delete from mailbox_grants'); await w.d.q('delete from mailboxes'); await w.d.q("delete from jobs where kind = 'mailbox.sync'")
      const office = await w.office(`Secretary ${++n}`, { permissions }), S = await w.holder(office)
      const { id } = await w.ok(S.session, 'connectMailbox', office, form())
      const folder = randomUUID()
      await w.d.q('insert into mailbox_folders (id, mailbox_id, path, uid_validity, last_uid, failures) values (?, ?, ?, ?, 0, 0)', [folder, id, 'INBOX', 111])
      return { office, S, id, folder }
    }
    const incoming = (uid, extra = {}) => ({ uid, idHash: `id-${uid}`.padEnd(64, '0'), replyHash: null, referenceHashes: [], subject: `Subject ${uid}`, fromAddress: 'brother@example.org', fromName: 'A Brother', to: 'sec@lodge.example.org',
      sentAt: new Date(Date.now() - (1000 - uid) * 60_000).toISOString(), seen: false, flagged: false, size: 500, hasAttachments: false, textPart: '1', preview: `Preview of ${uid}`, ...extra })
    const thread = (mailbox, subject, { visibility = 'shared', ago = 0, id = randomUUID() } = {}) => w.d.q(`insert into mailbox_threads (id, mailbox_id, subject, last_message_at, message_count, visibility, status) values (?, ?, ?, ${w.d.ago(ago)}, 1, ?, 'open')`, [id, mailbox, subject, visibility]).then(() => id)
    const hash = (name) => name.padEnd(64, '0')
    const messages = (id) => w.d.q('select * from mailbox_messages where mailbox_id = ? order by seq', [id])
    const ingest = (b, from, last, list) => w.ok(null, 'ingestBatch', b.id, b.folder, from, last, list)
    const lastUid = async (b) => Number((await w.d.q('select last_uid from mailbox_folders where id = ?', [b.folder]))[0].last_uid)

    test('a batch is stored with headers, a sealed preview, threads by In-Reply-To and References, a growing seq, and the cursor moves; the same batch again changes nothing', async () => {
      const b = await box()
      const list = [incoming(1, { idHash: hash('root') }), incoming(2, { idHash: hash('reply'), replyHash: hash('root') }), incoming(3, { idHash: hash('late'), referenceHashes: [hash('nothing'), hash('reply')] }), incoming(4)]
      assert.equal(await ingest(b, 0, 4, list), 'ok')
      const rows = await messages(b.id)
      assert.deepEqual(rows.map((r) => Number(r.seq)), [1, 2, 3, 4])
      assert.equal(new Set(rows.slice(0, 3).map((r) => r.thread_id)).size, 1, 'a reply and a message that refers to the thread are in it')
      assert.notEqual(rows[3].thread_id, rows[0].thread_id)
      assert.ok(rows.every((r) => r.preview?.startsWith('v1.') && !r.preview.includes('Preview')), 'the preview is sealed')
      assert.equal(await w.count('mailbox_threads where mailbox_id = ?', [b.id]), 2)
      assert.equal(Number((await w.d.q('select message_count from mailbox_threads where id = ?', [rows[0].thread_id]))[0].message_count), 3)
      assert.equal(await lastUid(b), 4)
      assert.equal(await ingest(b, 0, 4, list), 'stale', 'a second reader that started at the same place is told it is late')
      assert.equal(await ingest(b, 4, 6, [incoming(5, { idHash: hash('root') }), incoming(6)]), 'ok')
      assert.equal(await w.count('mailbox_messages where mailbox_id = ?', [b.id]), 5, 'a copy of a known message is not stored twice')
      assert.equal(await lastUid(b), 6)
    })

    test('concurrent readers of the same place: one stores, the other is told it is late, nothing is doubled', async () => {
      const b = await box()
      const answers = await Promise.all([0, 1].map((i) => w.call(i, null, 'ingestBatch', b.id, b.folder, 0, 2, [incoming(1), incoming(2)])))
      assert.deepEqual(answers.map((a) => a.result).sort(), ['ok', 'stale'])
      assert.equal(await w.count('mailbox_messages where mailbox_id = ?', [b.id]), 2)
    })

    test('a paused or removed mailbox stores nothing', async () => {
      const b = await box()
      await w.ok(b.S.session, 'setMailboxPaused', b.id, true)
      assert.equal(await ingest(b, 0, 1, [incoming(1)]), 'stale')
      assert.equal(await w.count('mailbox_messages where mailbox_id = ?', [b.id]), 0)
      await w.ok(b.S.session, 'setMailboxPaused', b.id, false)
      await ingest(b, 0, 1, [incoming(1)])
      await w.ok(b.S.session, 'removeMailbox', b.id)
      assert.equal(await w.count('mailbox_messages where mailbox_id = ?', [b.id]) + await w.count('mailbox_threads where mailbox_id = ?', [b.id]) + await w.count('mailbox_folders where mailbox_id = ?', [b.id]), 0, 'the copy of the mail goes with the connection')
    })

    test('retention: mail older than two years is not stored; the oldest go beyond the cap; threads left empty go, the others are counted again', async () => {
      const b = await box()
      const old = new Date(Date.now() - 800 * DAY).toISOString()
      await ingest(b, 0, 3, [incoming(1, { sentAt: old }), incoming(2), incoming(3, { idHash: hash('b'), replyHash: hash('a') })])
      assert.equal(await w.count('mailbox_messages where mailbox_id = ?', [b.id]), 2, 'the old one was skipped, and the cursor passed it')
      assert.equal(await lastUid(b), 3)
      // rows that grew old while stored
      await w.d.q(`update mailbox_messages set sent_at = ${w.d.ago(800 * 86400)} where mailbox_id = ? and uid = 2`, [b.id])
      assert.equal(await w.ok(null, 'pruneMailbox', b.id), 1)
      assert.equal(await w.count('mailbox_threads where mailbox_id = ?', [b.id]), 1, 'the thread of the removed message is gone')
      // the cap
      await ingest(b, 3, 9, [4, 5, 6, 7, 8, 9].map((u) => incoming(u, { idHash: hash(`cap${u}`), replyHash: u > 4 ? hash('cap4') : null })))
      assert.equal(await w.ok(null, 'pruneMailbox', b.id, { max: 4 }), 3, '7 messages, cap 4')
      const left = await messages(b.id)
      assert.equal(left.length, 4)
      assert.ok(left.every((r) => Number(r.uid) >= 3), 'the oldest were taken, the newest stay')
      for (const t of await w.d.q('select id, message_count from mailbox_threads where mailbox_id = ?', [b.id])) assert.equal(Number(t.message_count), await w.count('mailbox_messages where thread_id = ?', [t.id]))
      assert.equal(await w.ok(null, 'pruneMailbox', b.id, { max: 4 }), 0, 'nothing more to do')
    })

    test('a changed UIDVALIDITY keeps the rows, their threads and seq; messages found again get their UID back; the rest go when the pass ends', async () => {
      const b = await box()
      await ingest(b, 0, 3, [incoming(1, { idHash: hash('one') }), incoming(2, { idHash: hash('two'), replyHash: hash('one') }), incoming(3, { idHash: hash('three') })])
      const before_ = await messages(b.id)
      await w.ok(null, 'resetFolder', b.id, b.folder, 222)
      assert.ok((await messages(b.id)).every((r) => r.uid === null), 'no UID means nothing')
      assert.equal(await lastUid(b), 0)
      await w.ok(null, 'resetFolder', b.id, b.folder, 222) // again: nothing to do
      assert.equal(await ingest(b, 0, 50, [incoming(41, { idHash: hash('one') }), incoming(42, { idHash: hash('two'), replyHash: hash('one') })]), 'ok')
      const after_ = await messages(b.id)
      assert.deepEqual(after_.map((r) => r.id).sort(), before_.map((r) => r.id).sort(), 'the same rows')
      assert.deepEqual(after_.filter((r) => r.uid !== null).map((r) => Number(r.uid)).sort(), [41, 42])
      assert.equal(after_.find((r) => r.message_id_hash === hash('one')).thread_id, before_.find((r) => r.message_id_hash === hash('one')).thread_id)
      await w.ok(null, 'dropUnmatched', b.id, b.folder)
      assert.equal(await w.count('mailbox_messages where mailbox_id = ?', [b.id]), 2, 'the message the server no longer has is gone')
      assert.equal(await w.count('mailbox_threads where mailbox_id = ?', [b.id]), 1)
    })

    test('flags changed elsewhere are read again', async () => {
      const b = await box()
      await ingest(b, 0, 2, [incoming(1), incoming(2)])
      await w.ok(null, 'applyFlags', b.id, b.folder, [{ uid: 1, seen: true, flagged: true }, { uid: 99, seen: true, flagged: false }])
      const rows = await messages(b.id)
      assert.deepEqual(rows.map((r) => [!!r.seen, !!r.flagged]), [[true, true], [false, false]])
    })

    test('mailbox.view: the owner office, and a grantee office, read the shared threads and nobody else does; a private thread is seen only at level 4; the Administrator reads nothing', async () => {
      const b = await box(['mailbox.manage', 'mailbox.connect', 'mailbox.view'])
      await ingest(b, 0, 2, [incoming(1), incoming(2)])
      const [first] = await messages(b.id)
      const hidden = await thread(b.id, 'Welfare matter', { visibility: 'private' })
      const manager = await w.ok(b.S.session, 'listThreads', b.id)
      assert.equal(manager.threads.length, 3, 'level 4 sees the private thread too')
      const assistant = await w.office(`Assistant ${++n}`), reader = await w.holder(assistant), g = (level) => w.ok(b.S.session, 'grantMailbox', b.id, { office: assistant, level })
      assert.equal(await w.refused(reader.session, 'listThreads', b.id), 'NOT_FOUND', 'no level yet: the same words as for no such mailbox')
      await g(1)
      for (const level of [1, 2, 3]) {
        if (level > 1) await g(level)
        const list = await w.ok(reader.session, 'listThreads', b.id)
        assert.equal(list.threads.length, 2, `level ${level}: the shared threads only`)
        assert.ok(!JSON.stringify(list).includes('Welfare'), 'no trace of the private one, not even a count')
        assert.equal(await w.refused(reader.session, 'readThread', b.id, hidden), 'NOT_FOUND')
        assert.equal((await w.ok(reader.session, 'readThread', b.id, first.thread_id)).messages[0].preview, 'Preview of 1', 'the preview is opened for the screen')
        assert.deepEqual(Object.keys(await w.ok(reader.session, 'syncState', b.id)).sort(), ['checkedAt', 'failures', 'level', 'paused'])
      }
      assert.equal((await w.ok(b.S.session, 'readThread', b.id, hidden)).subject, 'Welfare matter')
      // someone with no level, the Administrator, and nobody signed in
      const stranger = await w.holder(await w.office(`Treasurer ${++n}`, { permissions: ['tasks.manage'] }))
      for (const call of ['listThreads', 'syncState', 'requestSync']) {
        assert.equal(await w.refused(stranger.session, call, b.id), 'NOT_FOUND', call)
        assert.equal(await w.refused(null, call, b.id), 'FORBIDDEN', call)
      }
      assert.equal(await w.refused(stranger.session, 'readThread', b.id, first.thread_id), 'NOT_FOUND')
      const A = await w.administrator()
      for (const call of ['listThreads', 'syncState', 'requestSync']) assert.ok(['NOT_FOUND', 'FORBIDDEN'].includes(await w.refused(A.session, call, b.id)), `the Administrator, ${call}`)
      // the grant ends: the access ends at once
      await w.ok(b.S.session, 'endGrant', b.id, assistant)
      assert.equal(await w.refused(reader.session, 'listThreads', b.id), 'NOT_FOUND')
    })

    test('a thread of another mailbox is not found, even for a person who may read this one; a bad id and a bad cursor are refused', async () => {
      const b = await box(['mailbox.manage', 'mailbox.connect', 'mailbox.view'])
      const other = await w.office(`Other ${++n}`, { permissions: ['mailbox.connect'] }); const { id: otherId } = await w.ok(await w.administrator().then((a) => a.session), 'connectMailbox', other, form())
      const foreign = await thread(otherId, 'Not yours')
      assert.equal(await w.refused(b.S.session, 'readThread', b.id, foreign), 'NOT_FOUND')
      assert.equal(await w.refused(b.S.session, 'readThread', b.id, 'nonsense'), 'NOT_FOUND')
      assert.equal(await w.refused(b.S.session, 'listThreads', b.id, { at: 'yesterday', id: foreign }), 'BAD_INPUT')
      assert.equal(await w.refused(b.S.session, 'listThreads', b.id, { at: '2026-12-10T10:00:00.000Z', id: 'x' }), 'NOT_FOUND')
    })

    test('lists load 50 at a time by keyset with no gap and no repeat, even when threads share a time', async () => {
      const b = await box(['mailbox.manage', 'mailbox.connect'])
      const stamp = (await w.d.q(`select ${w.d.ago(3600)} as t`))[0].t // one moment for sixty threads
      for (let i = 0; i < 120; i++) {
        if (i < 60) await w.d.q("insert into mailbox_threads (id, mailbox_id, subject, last_message_at, message_count, visibility, status) values (?, ?, ?, ?, 1, 'shared', 'open')", [randomUUID(), b.id, `T${i}`, stamp])
        else await thread(b.id, `T${i}`, { ago: i * 60 })
      }
      const seen = []
      let next
      for (let page = 0; page < 5; page++) {
        const got = await w.ok(b.S.session, 'listThreads', b.id, next)
        seen.push(...got.threads.map((t) => t.id))
        if (!got.next) break
        next = got.next
      }
      assert.equal(seen.length, 120); assert.equal(new Set(seen).size, 120)
      assert.equal((await w.ok(b.S.session, 'listThreads', b.id)).threads.length, 50)
    })

    test('"Check now" queues one job a minute for a mailbox, only for a mailbox that is not paused, and the job holds only the mailbox id', async () => {
      const b = await box(['mailbox.manage', 'mailbox.connect'])
      await w.ok(b.S.session, 'requestSync', b.id); await w.ok(b.S.session, 'requestSync', b.id)
      const jobs = await w.d.q("select payload from jobs where kind = 'mailbox.sync'")
      assert.equal(jobs.length, 1)
      assert.deepEqual(JSON.parse(typeof jobs[0].payload === 'string' ? jobs[0].payload : JSON.stringify(jobs[0].payload)), { mailboxId: b.id })
      await w.ok(b.S.session, 'setMailboxPaused', b.id, true)
      assert.equal(await w.refused(b.S.session, 'requestSync', b.id), 'PAUSED')
    })

    test('the schedule queues one job for each active mailbox in an interval, none for a paused one, and a failing mailbox is asked less often', async () => {
      const b = await box(['mailbox.manage', 'mailbox.connect'])
      const second = await w.ok(b.S.session, 'connectMailbox', b.office, form())
      await w.ok(b.S.session, 'setMailboxPaused', second.id, true)
      await w.ok(null, 'enqueueSyncs'); await w.ok(null, 'enqueueSyncs')
      assert.equal(await w.count("jobs where kind = 'mailbox.sync'"), 1)
      await w.d.q('update mailbox_folders set failures = 3 where id = ?', [b.folder])
      await w.ok(null, 'enqueueSyncs')
      assert.equal(await w.count("jobs where kind = 'mailbox.sync'"), 2, 'after three failures the key is the 15-minute one')
    })

    test('the person\'s own list holds the mailboxes they may read: their office\'s, and those shared with their office; nothing for a stranger; a refusal for nobody', async () => {
      const b = await box(['mailbox.manage', 'mailbox.connect', 'mailbox.view'])
      const assistant = await w.office(`Assistant ${++n}`), reader = await w.holder(assistant)
      const stranger = await w.holder(await w.office(`Treasurer ${++n}`, { permissions: ['tasks.manage'] }))
      assert.deepEqual((await w.ok(reader.session, 'readableMailboxes')), [], 'no grant yet')
      await w.ok(b.S.session, 'grantMailbox', b.id, { office: assistant, level: 1 })
      const mine = await w.ok(b.S.session, 'readableMailboxes'), theirs = await w.ok(reader.session, 'readableMailboxes')
      assert.deepEqual([mine.map((m) => [m.id, m.level, m.body]), theirs.map((m) => [m.id, m.level, m.body])], [[[b.id, 4, 'lodge']], [[b.id, 1, 'lodge']]])
      assert.ok(!JSON.stringify(theirs).includes('Correct-Horse') && !JSON.stringify(theirs).includes('v1.'), 'no password, sealed or not')
      assert.deepEqual(await w.ok(stranger.session, 'readableMailboxes'), [])
      assert.equal(await w.refused(null, 'readableMailboxes'), 'FORBIDDEN')
      const chapter = await w.holder(await w.office(`Scribe ${++n}`, { body: 'chapter', permissions: ['mailbox.view', 'mailbox.manage'] }))
      assert.deepEqual(await w.ok(chapter.session, 'readableMailboxes'), [], 'the chapter\'s officer has nothing in the lodge\'s mailbox')
    })

    test('an archived office\'s mailbox is not synced, not asked, not stored into and not listed; when the office is restored it resumes', async () => {
      const b = await box(['mailbox.manage', 'mailbox.connect', 'mailbox.view'])
      await w.d.q("update mailboxes set imap_host = 'localhost' where id = ?", [b.id]) // a sync that runs fails at once, which counts
      await w.d.q(`update offices set archived_at = ${w.d.ago(0)} where id = ?`, [b.office])
      await w.ok(null, 'syncMailbox', b.id)
      await w.ok(null, 'enqueueSyncs')
      assert.equal(Number((await w.d.q('select failures from mailbox_folders where id = ?', [b.folder]))[0].failures), 0, 'not tried')
      assert.equal(await w.count("jobs where kind = 'mailbox.sync'"), 0, 'not queued')
      assert.equal(await ingest(b, 0, 1, [incoming(1)]), 'stale')
      assert.deepEqual(await w.ok(b.S.session, 'readableMailboxes').catch(() => []), [])
      assert.ok(['ARCHIVED', 'NOT_FOUND', 'FORBIDDEN'].includes(await w.refused(b.S.session, 'requestSync', b.id)))
      await w.d.q('update offices set archived_at = null where id = ?', [b.office])
      await w.ok(null, 'syncMailbox', b.id)
      await w.ok(null, 'enqueueSyncs')
      assert.equal(Number((await w.d.q('select failures from mailbox_folders where id = ?', [b.folder]))[0].failures), 1, 'tried again')
      assert.equal(await w.count("jobs where kind = 'mailbox.sync'"), 1)
      assert.equal(await ingest(b, 0, 1, [incoming(1)]), 'ok')
    })

    test('a sync that cannot connect ends normally, counts the failure and keeps nothing of the server\'s words, the password or the address', async () => {
      const b = await box(['mailbox.manage', 'mailbox.connect'])
      await w.d.q("update mailboxes set imap_host = 'localhost' where id = ?", [b.id]) // a form never allows it; the connection refuses it
      await w.ok(null, 'syncMailbox', b.id)
      await w.ok(null, 'syncMailbox', b.id)
      const [folder] = await w.d.q('select failures, synced_at from mailbox_folders where id = ?', [b.folder])
      assert.equal(Number(folder.failures), 2); assert.equal(folder.synced_at, null)
      const jobs = JSON.stringify(await w.d.q('select * from jobs'))
      assert.ok(!jobs.includes('Correct-Horse') && !jobs.includes('lodge.example.org'))
      await w.ok(b.S.session, 'setMailboxPaused', b.id, true)
      await w.ok(null, 'syncMailbox', b.id)
      assert.equal(Number((await w.d.q('select failures from mailbox_folders where id = ?', [b.folder]))[0].failures), 2, 'a paused mailbox is not tried')
      await w.ok(null, 'syncMailbox', randomUUID()) // no such mailbox: nothing
    })
  })
}
