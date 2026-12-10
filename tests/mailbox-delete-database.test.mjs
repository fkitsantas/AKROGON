// Deleting mail (issue 86, the owner's rule): a person with level 3 deletes a message or a conversation in Akrogon; it is hidden at once, one job carries it to the server, and a read of
// the server never brings it back. Reading is read-only and retention removes only Akrogon's own copies. The services and guards in worker processes (tests/support/transfers-worker.mjs).
// Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it was written: if a test fails, read the first failure before judging the code or the test.
// The IMAP conversation itself (Trash, UID EXPUNGE, UIDVALIDITY) needs a mail server: its decisions are in tests/mailbox-delete-units.test.mjs.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('mailbox delete tests', { skip: 'TEST_DATABASES is not set' }, () => {})

for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`mailbox delete on ${where}`, { concurrency: 1 }, () => {
    let w, n = 0
    before(async () => { w = await world(server, { mail: false }); await w.openBodies(1, 2) })
    after(async () => { await w?.close() })

    const one = async (sql, values = []) => (await w.d.q(sql, values))[0]
    const hash = (name) => name.padEnd(64, '0')
    const incoming = (uid, extra = {}) => ({ uid, idHash: hash(`id-${uid}`), replyHash: null, referenceHashes: [], subject: `Subject ${uid}`, fromAddress: 'brother@example.org', fromName: 'A Brother', to: 'sec@lodge.example.org',
      sentAt: new Date(Date.now() - (1000 - uid) * 60_000).toISOString(), seen: false, flagged: false, size: 500, hasAttachments: false, textPart: '1', preview: `Preview ${uid}`, ...extra })
    // A mailbox of the Secretary's office (level 3), an Assistant with a grant of level 2 and a reader with level 1; a folder; a conversation of three messages and one more.
    async function setup() {
      for (const t of ['mail_outbox', 'mail_drafts', 'mailbox_messages', 'mailbox_threads', 'mailbox_folders', 'mailbox_grants', 'mailboxes']) await w.d.q(`delete from ${t}`)
      await w.d.q("delete from jobs where kind in ('mailbox.delete', 'notice.email')"); await w.d.q('delete from notices')
      const secretary = await w.office(`Secretary ${++n}`, { permissions: ['mailbox.send', 'mailbox.connect'] }), assistant = await w.office(`Assistant ${++n}`), reader = await w.office(`Reader ${++n}`)
      const SEC = await w.holder(secretary), AS = await w.holder(assistant), RD = await w.holder(reader)
      const { id } = await w.ok(SEC.session, 'connectMailbox', secretary, { address: `sec${n}@lodge.example.org`, imapHost: 'mail.example.org', imapPort: '993', smtpHost: 'mail.example.org', smtpPort: '465', username: 'sec', password: 'Correct-Horse-9 battery' })
      for (const [office, level] of [[assistant, 2], [reader, 1]]) await w.d.q('insert into mailbox_grants (id, mailbox_id, office_id, level, active_marker, granted_by, created_at) values (?, ?, ?, ?, 1, ?, ' + w.d.ago(10) + ')', [randomUUID(), id, office, level, SEC.userId])
      const folder = randomUUID()
      await w.d.q('insert into mailbox_folders (id, mailbox_id, path, uid_validity, last_uid, failures) values (?, ?, ?, ?, 0, 0)', [folder, id, 'INBOX', 111])
      assert.equal(await w.ok(null, 'ingestBatch', id, folder, 0, 4, [incoming(1, { idHash: hash('root') }), incoming(2, { idHash: hash('reply'), replyHash: hash('root') }), incoming(3, { idHash: hash('third'), replyHash: hash('reply') }), incoming(4)]), 'ok')
      const rows = await w.d.q('select id, thread_id, uid from mailbox_messages where mailbox_id = ? order by seq', [id])
      return { SEC, AS, RD, id, folder, rows, threadA: rows[0].thread_id, threadB: rows[3].thread_id }
    }
    const state = (id) => one('select deleted_at, delete_state, delete_tries, delete_error, delete_by from mailbox_messages where id = ?', [id])
    const jobs = () => w.count("jobs where kind = 'mailbox.delete'")

    test('level 3 deletes one message: hidden at once, pending, one job, one history entry with ids only; the others stay', async () => {
      const x = await setup()
      await w.ok(x.SEC.session, 'deleteMessage', x.id, x.rows[1].id)
      const s = await state(x.rows[1].id)
      assert.ok(s.deleted_at); assert.equal(s.delete_state, 'pending'); assert.equal(Number(s.delete_tries), 0); assert.equal(s.delete_by, x.SEC.userId)
      const thread = await w.ok(x.SEC.session, 'readThread', x.id, x.threadA)
      assert.deepEqual(thread.messages.map((m) => m.id), [x.rows[0].id, x.rows[2].id])
      assert.equal(Number((await one('select message_count from mailbox_threads where id = ?', [x.threadA])).message_count), 2)
      assert.equal(await jobs(), 1)
      const entry = await one("select action, record_type, changes from audit_entries where record_id = ? and action = 'mail.message.deleted'", [x.rows[1].id])
      assert.ok(entry); assert.ok(!JSON.stringify(entry).includes('Subject'), 'no subject or text in the history')
      assert.equal(await w.refused(x.SEC.session, 'deleteMessage', x.id, x.rows[1].id), 'NOT_FOUND', 'already deleted')
    })

    test('a whole conversation is deleted with one entry and a count; it is no longer listed; the other stays', async () => {
      const x = await setup()
      await w.ok(x.SEC.session, 'deleteThread', x.id, x.threadA)
      assert.equal(await w.count("mailbox_messages where thread_id = ? and delete_state = 'pending'", [x.threadA]), 3)
      const listed = await w.ok(x.SEC.session, 'listThreads', x.id)
      assert.deepEqual(listed.threads.map((t) => t.id), [x.threadB])
      assert.equal(await w.refused(x.SEC.session, 'readThread', x.id, x.threadA), 'NOT_FOUND', 'a conversation with nothing left is not there')
      assert.equal(await w.count("audit_entries where record_id = ? and action = 'mail.thread.deleted'", [x.threadA]), 1)
    })

    test('the right is level 3: the Assistant (2) and a reader (1) are refused, a stranger is told there is no such mailbox; nothing changes', async () => {
      const x = await setup()
      for (const who of [x.AS, x.RD]) {
        assert.equal(await w.refused(who.session, 'deleteMessage', x.id, x.rows[0].id), 'FORBIDDEN')
        assert.equal(await w.refused(who.session, 'deleteThread', x.id, x.threadA), 'FORBIDDEN')
        assert.equal(await w.refused(who.session, 'retryDeletes', x.id), 'FORBIDDEN')
      }
      assert.equal(await w.refused(null, 'deleteMessage', x.id, x.rows[0].id), 'FORBIDDEN')
      assert.equal(await w.count("mailbox_messages where delete_state is not null"), 0); assert.equal(await jobs(), 0)
    })

    test('a private conversation can be deleted by level 4 only; a message of another mailbox is not found', async () => {
      const x = await setup()
      await w.d.q("update mailbox_threads set visibility = 'private' where id = ?", [x.threadB])
      assert.equal(await w.refused(x.SEC.session, 'deleteThread', x.id, x.threadB), 'NOT_FOUND')
      assert.equal(await w.refused(x.SEC.session, 'deleteMessage', x.id, x.rows[3].id), 'NOT_FOUND')
      assert.equal(await w.refused(x.SEC.session, 'deleteMessage', x.id, randomUUID()), 'NOT_FOUND')
    })

    test('a read of the server never brings a deleted message back: after the folder is rebuilt the same Message-ID gets its UID again and stays deleted', async () => {
      const x = await setup()
      await w.ok(x.SEC.session, 'deleteMessage', x.id, x.rows[0].id)
      assert.equal(await w.ok(null, 'ingestBatch', x.id, x.folder, 4, 5, [incoming(5, { idHash: hash('root') })]), 'ok', 'the same Message-ID again (a copy)')
      assert.equal(await w.count('mailbox_messages where mailbox_id = ?', [x.id]), 4, 'no second row')
      await w.ok(null, 'resetFolder', x.id, x.folder, 222)
      await w.ok(null, 'ingestBatch', x.id, x.folder, 0, 1, [incoming(1, { idHash: hash('root') })])
      const s = await state(x.rows[0].id)
      assert.ok(s.deleted_at, 'still deleted'); assert.equal(s.delete_state, 'pending')
      assert.deepEqual((await w.ok(x.SEC.session, 'readThread', x.id, x.threadA)).messages.map((m) => m.id), [x.rows[1].id, x.rows[2].id])
    })

    test('the job leaves a paused mailbox alone, and retention removes only Akrogon\'s own copies', async () => {
      const x = await setup()
      await w.ok(x.SEC.session, 'deleteMessage', x.id, x.rows[2].id)
      await w.ok(x.SEC.session, 'setMailboxPaused', x.id, true)
      await w.ok(null, 'removeFromServer', x.id) // paused: nothing is asked of the server, nothing changes
      assert.equal((await state(x.rows[2].id)).delete_state, 'pending')
      await w.ok(null, 'pruneMailbox', x.id, { max: 1 })
      assert.equal(await w.count('mailbox_messages where mailbox_id = ?', [x.id]), 1)
    })

    test('a message is not looked at on the server without a UID: the job waits for the next read to give it one', async () => {
      const x = await setup()
      await w.ok(x.SEC.session, 'deleteMessage', x.id, x.rows[0].id)
      await w.d.q('update mailbox_messages set uid = null where id = ?', [x.rows[0].id])
      await w.ok(null, 'removeFromServer', x.id)
      const s = await state(x.rows[0].id)
      assert.equal(s.delete_state, 'pending'); assert.equal(Number(s.delete_tries), 0)
    })

    test('the tick asks again for deletions still pending, one job a mailbox in each ten minutes; given up ones are counted and can be tried again by level 3', async () => {
      const x = await setup()
      await w.ok(x.SEC.session, 'deleteMessage', x.id, x.rows[0].id); await w.ok(x.SEC.session, 'deleteMessage', x.id, x.rows[1].id)
      await w.d.q("delete from jobs where kind = 'mailbox.delete'")
      const now = new Date()
      await w.ok(null, 'enqueueDeletes', now); await w.ok(null, 'enqueueDeletes', now)
      assert.equal(await jobs(), 1, 'one job for the mailbox, however often the tick comes')
      await w.d.q("update mailbox_messages set delete_state = 'failed', delete_error = 'NO_SAFE_DELETE', delete_tries = 6 where id = ?", [x.rows[0].id])
      assert.deepEqual(await w.ok(x.RD.session, 'deletionState', x.id), { pending: 1, failed: 1 })
      assert.equal(await w.refused(x.RD.session, 'retryDeletes', x.id), 'FORBIDDEN')
      await w.ok(x.SEC.session, 'retryDeletes', x.id)
      const s = await state(x.rows[0].id)
      assert.equal(s.delete_state, 'pending'); assert.equal(Number(s.delete_tries), 0); assert.equal(s.delete_error, null)
      assert.equal(await w.refused(x.SEC.session, 'retryDeletes', x.id), 'CHANGED', 'nothing is given up now')
    })

    test('a deleted message no longer holds a draft back as a newer message', async () => {
      const x = await setup()
      const draft = await w.ok(x.SEC.session, 'createDraft', x.id, { thread: x.threadA, to: 'brother@example.org', subject: 'Re', body: 'Yes.' })
      await w.ok(null, 'ingestBatch', x.id, x.folder, 4, 5, [incoming(5, { replyHash: hash('third'), idHash: hash('late') })])
      const late = await one("select id from mailbox_messages where message_id_hash = ?", [hash('late')])
      await w.ok(x.SEC.session, 'deleteMessage', x.id, late.id)
      const view = await w.ok(x.SEC.session, 'readDraft', draft.id)
      assert.equal(view.newer, null)
    })
  })
}
