// Attachments of drafts (issue 86): the file store, the approval hash that covers the files, who may add, remove and download, the 10 MB limit, the backup list and the hold when a file
// is not what was approved. The real services in worker processes (tests/support/transfers-worker.mjs; file bytes go to the worker as { $base64 }).
// Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it was written: if a test fails, read the first failure before judging the code or the test.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { after, before, describe, test } from 'node:test'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('mailbox attachment tests', { skip: 'TEST_DATABASES is not set' }, () => {})

const PDF = Buffer.from('%PDF-1.7\nthe minutes of the last meeting\n')
const b64 = (bytes) => ({ $base64: Buffer.from(bytes).toString('base64') })
for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`mailbox attachments on ${where}`, { concurrency: 1 }, () => {
    let w, n = 0
    before(async () => { w = await world(server, { mail: false }); await w.openBodies(1, 2) })
    after(async () => { await w?.close() })

    const one = async (sql, values = []) => (await w.d.q(sql, values))[0]
    const stored = (id) => path.join(w.shared, 'files', 'store', id.slice(0, 2), id)
    // The Secretary's mailbox (level 3), an Assistant and another Assistant office (grants of level 2) and a reader (level 1).
    async function setup() {
      for (const t of ['mail_attachments', 'mail_outbox', 'mail_drafts', 'mailbox_messages', 'mailbox_threads', 'mailbox_folders', 'mailbox_grants', 'mailboxes']) await w.d.q(`delete from ${t}`)
      await w.d.q("delete from jobs where kind in ('mailbox.send', 'notice.email')"); await w.d.q('delete from notices'); await w.d.q('delete from mail_draft_revisions')
      const secretary = await w.office(`Secretary ${++n}`, { permissions: ['mailbox.send', 'mailbox.connect'] }), assistant = await w.office(`Assistant ${++n}`), other = await w.office(`Other ${++n}`), reader = await w.office(`Reader ${++n}`)
      const SEC = await w.holder(secretary), AS = await w.holder(assistant), OT = await w.holder(other), RD = await w.holder(reader)
      const { id } = await w.ok(SEC.session, 'connectMailbox', secretary, { address: `sec${n}@lodge.example.org`, imapHost: 'mail.example.org', imapPort: '993', smtpHost: 'mail.example.org', smtpPort: '465', username: 'sec', password: 'Correct-Horse-9 battery' })
      for (const [office, level] of [[assistant, 2], [other, 2], [reader, 1]]) await w.d.q('insert into mailbox_grants (id, mailbox_id, office_id, level, active_marker, granted_by, created_at) values (?, ?, ?, ?, 1, ?, ' + w.d.ago(10) + ')', [randomUUID(), id, office, level, SEC.userId])
      const draft = (await w.ok(AS.session, 'createDraft', id, { to: 'brother@example.org', subject: `Minutes ${++n}`, body: 'Dear Brother, the minutes are attached. Fraternally' })).id
      return { SEC, AS, OT, RD, id, draft }
    }
    const row = (id) => one('select * from mail_drafts where id = ?', [id])
    const attach = (x, who = x.AS, revision = 1, name = 'Minutes.pdf', bytes = PDF) => w.ok(who.session, 'addAttachment', x.draft, revision, name, b64(bytes))

    test('a file is attached: its bytes are in the file store, its row has the size and hash only, the name is only in the sealed content, the history has counts, the revision grows and the hash changes', async () => {
      const x = await setup()
      const before = await row(x.draft)
      assert.deepEqual(await attach(x), { revision: 2 })
      const files = (await w.ok(x.AS.session, 'readDraft', x.draft)).files
      assert.equal(files.length, 1); assert.equal(files[0].name, 'Minutes.pdf'); assert.equal(files[0].size, PDF.length)
      assert.ok(readFileSync(stored(files[0].id)).equals(PDF)); assert.equal(statSync(stored(files[0].id)).mode & 0o077, 0, 'the file is private to the program')
      const a = await one('select * from mail_attachments where id = ?', [files[0].id])
      assert.equal(a.draft_id, x.draft); assert.equal(Number(a.size), PDF.length); assert.equal(a.sha256.length, 64)
      assert.ok(!JSON.stringify(a).includes('Minutes'), 'no name in the table')
      const after = await row(x.draft)
      assert.notEqual(after.content_hash, before.content_hash); assert.equal(after.revision, 2); assert.ok(!after.content.includes('Minutes'))
      const entry = await one("select changes from audit_entries where record_id = ? and action = 'mail.draft.attached'", [x.draft])
      assert.ok(entry); assert.ok(!JSON.stringify(entry).includes('Minutes'), 'no file name in the history')
      assert.equal(await w.refused(x.AS.session, 'addAttachment', x.draft, 1, 'Again.pdf', b64(PDF)), 'CHANGED', 'the page showed an old version')
    })

    test('the kind is checked from the name and the first bytes; size and count are limited; nothing is left on disk or in the table for a refusal', async () => {
      const x = await setup()
      for (const [name, bytes, code] of [['run.exe', Buffer.from('MZ\0\0'), 'BAD_TYPE'], ['page.html', Buffer.from('<html>'), 'BAD_TYPE'], ['fake.pdf', Buffer.from('<script>alert(1)</script>'), 'BAD_TYPE'], ['empty.pdf', Buffer.alloc(0), 'BAD_INPUT'], ['big.pdf', Buffer.concat([PDF, Buffer.alloc(10 * 1024 * 1024)]), 'TOO_BIG']]) {
        assert.equal(await w.refused(x.AS.session, 'addAttachment', x.draft, 1, name, b64(bytes)), code, name)
      }
      assert.equal(await w.count('mail_attachments'), 0); assert.equal((await row(x.draft)).revision, 1)
      let revision = 1
      for (let i = 0; i < 10; i++) revision = (await attach(x, x.AS, revision, `File ${i}.pdf`)).revision
      assert.equal(await w.refused(x.AS.session, 'addAttachment', x.draft, revision, 'Eleven.pdf', b64(PDF)), 'TOO_MANY')
    })

    test('ten megabytes in all for one draft', async () => {
      const x = await setup()
      const half = Buffer.concat([PDF, Buffer.alloc(6 * 1024 * 1024, 65)])
      const { revision } = await attach(x, x.AS, 1, 'One.pdf', half)
      assert.equal(await w.refused(x.AS.session, 'addAttachment', x.draft, revision, 'Two.pdf', b64(half)), 'TOO_BIG')
      assert.equal(await w.count('mail_attachments'), 1)
    })

    test('who may: the author office (level 2) adds and removes; another office, a reader and a stranger cannot; the Secretary may on a submitted draft, which then needs approving again', async () => {
      const x = await setup()
      assert.equal(await w.refused(x.RD.session, 'addAttachment', x.draft, 1, 'a.pdf', b64(PDF)), 'FORBIDDEN')
      assert.equal(await w.refused(x.OT.session, 'addAttachment', x.draft, 1, 'a.pdf', b64(PDF)), 'NOT_FOUND', 'another office\'s drafts are its own')
      assert.equal(await w.refused(null, 'addAttachment', x.draft, 1, 'a.pdf', b64(PDF)), 'FORBIDDEN')
      const { revision } = await attach(x)
      const [file] = (await w.ok(x.AS.session, 'readDraft', x.draft)).files
      assert.equal(await w.refused(x.OT.session, 'removeAttachment', x.draft, file.id, revision), 'NOT_FOUND')
      await w.ok(x.AS.session, 'submitDraft', x.draft, revision)
      assert.equal(await w.refused(x.AS.session, 'removeAttachment', x.draft, file.id, revision), 'CHANGED', 'a submitted draft is not the author\'s to change')
      const next = await w.ok(x.SEC.session, 'removeAttachment', x.draft, file.id, revision)
      assert.equal((await w.ok(x.SEC.session, 'readDraft', x.draft)).files.length, 0)
      assert.equal(await w.count('mail_attachments'), 0, 'the row goes; the sweep removes the bytes')
      assert.equal(await w.refused(x.SEC.session, 'approveDraft', x.draft, revision), 'CHANGED', 'the approval of an older version cannot be given')
      assert.ok(next.revision > revision)
    })

    test('a download is checked each time: the author office, a sender and a manager may; another office and a reader may not; the other draft\'s file id is not found', async () => {
      const x = await setup()
      await attach(x)
      const [file] = (await w.ok(x.AS.session, 'readDraft', x.draft)).files
      for (const who of [x.AS, x.SEC]) assert.equal((await w.ok(who.session, 'attachmentOf', x.draft, file.id)).sha256, (await one('select sha256 from mail_attachments where id = ?', [file.id])).sha256)
      assert.equal(await w.refused(x.OT.session, 'attachmentOf', x.draft, file.id), 'NOT_FOUND')
      assert.equal(await w.refused(x.RD.session, 'attachmentOf', x.draft, file.id), 'FORBIDDEN')
      assert.equal(await w.refused(null, 'attachmentOf', x.draft, file.id), 'FORBIDDEN')
      assert.equal(await w.refused(x.AS.session, 'attachmentOf', x.draft, randomUUID()), 'NOT_FOUND')
      const private_ = randomUUID()
      await w.d.q(`insert into mailbox_threads (id, mailbox_id, subject, last_message_at, message_count, visibility, status) values (?, ?, 's', ${w.d.ago(5)}, 1, 'private', 'open')`, [private_, x.id])
      await w.d.q('update mail_drafts set thread_id = ? where id = ?', [private_, x.draft])
      assert.equal(await w.refused(x.SEC.session, 'attachmentOf', x.draft, file.id), 'NOT_FOUND', 'a private conversation\'s drafts are for level 4')
    })

    test('the daily sweep keeps its bytes while a stray file with no row goes', async () => {
      const x = await setup()
      await attach(x)
      const [file] = (await w.ok(x.AS.session, 'readDraft', x.draft)).files
      const stray = randomUUID()
      mkdirSync(path.dirname(stored(stray)), { recursive: true }); writeFileSync(stored(stray), PDF)
      const old = new Date(Date.now() - 3 * 86_400_000); utimesSync(stored(stray), old, old); utimesSync(stored(file.id), old, old) // both older than the sweep's grace period
      await w.ok(null, 'enqueueFiles'); await w.ok(null, 'runDue')
      assert.ok(existsSync(stored(file.id)), 'the file of a draft is not a stray')
      assert.ok(!existsSync(stored(stray)), 'a file with no row of either kind goes')
    })

    test('the approved mail is held, not sent, if a file is missing or is not the file that was approved', async () => {
      const x = await setup()
      const { revision } = await attach(x)
      const [file] = (await w.ok(x.AS.session, 'readDraft', x.draft)).files
      await w.ok(x.AS.session, 'submitDraft', x.draft, revision); await w.ok(x.SEC.session, 'approveDraft', x.draft, revision)
      assert.ok((await w.ok(x.SEC.session, 'readDraft', x.draft)).cautions.some((c) => c.includes('attached file')), 'the approver is told to open the file')
      writeFileSync(stored(file.id), Buffer.concat([PDF, Buffer.from('changed')]))
      const outbox = await one('select id from mail_outbox where draft_id = ?', [x.draft])
      await w.d.q(`update mail_outbox set not_before = ${w.d.ago(60)} where id = ?`, [outbox.id])
      await w.ok(null, 'sendOutbox', outbox.id)
      const o = await one('select status, last_error from mail_outbox where id = ?', [outbox.id])
      assert.equal(o.status, 'held'); assert.equal(o.last_error, 'ATTACHMENT_MISSING')
    })

    test('removing the mailbox removes its drafts, outbox, revisions and the rows of the attached files, with one history entry', async () => {
      const x = await setup()
      await attach(x)
      assert.equal(await w.count('mail_attachments'), 1)
      await w.ok(x.AS.session, 'submitDraft', x.draft, 2); await w.ok(x.SEC.session, 'approveDraft', x.draft, 2) // an outbox and revisions exist too
      assert.ok(await w.count('mail_outbox') > 0 && await w.count('mail_draft_revisions') > 0)
      await w.ok(x.SEC.session, 'removeMailbox', x.id)
      for (const t of ['mail_attachments', 'mail_drafts', 'mail_outbox', 'mail_draft_revisions']) assert.equal(await w.count(t), 0, t)
      assert.equal(await w.count("audit_entries where record_id = ? and action = 'mailbox.removed'", [x.id]), 1)
    })
  })
}
