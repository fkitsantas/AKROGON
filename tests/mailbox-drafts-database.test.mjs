// Drafts, approval and sending (issue 86, steps 5 and 6) on a real database: who may write, submit, approve, return and withdraw; exactly the approved text; the 15-second
// Undo; the claim of the job `mailbox.send` and what it holds back; failures known not to have sent versus not known; the history without any text. The real services and guards in
// worker processes (tests/support/transfers-worker.mjs). Needs TEST_DATABASES (see tests/database.test.mjs). NOT YET RUN on any server when it was written (the heavy slot was
// taken): if a test fails, read the first failure before judging the code or the test. The delivery itself needs a mail server on a public address and is not here.
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { after, before, describe, test } from 'node:test'
import { world } from './support/transfers.mjs'

const databases = JSON.parse(process.env.TEST_DATABASES ?? '[]')
if (!databases.length) test('mailbox draft tests', { skip: 'TEST_DATABASES is not set' }, () => {})

const BODY = 'Dear Brother, the meeting is moved to Thursday. Fraternally'
for (const server of databases) {
  const where = `${server.server} ${server.url.split(':').at(-1).split('/')[0]}`
  describe(`mailbox drafts on ${where}`, { concurrency: 1 }, () => {
    let w, n = 0
    before(async () => { w = await world(server, { mail: false }); await w.openBodies(1, 2) })
    after(async () => { await w?.close() })

    const draft = (extra = {}) => ({ to: 'brother@example.org', subject: `Moved ${++n}`, body: BODY, ...extra })
    const one = async (sql, values = []) => (await w.d.q(sql, values))[0]
    // A mailbox of the Secretary's office (mailbox.send), the Assistant's office with a grant of level 2, and a reader with level 1.
    async function setup() {
      for (const t of ['mail_outbox', 'mail_drafts', 'mailbox_messages', 'mailbox_threads', 'mailbox_folders', 'mailbox_grants', 'mailboxes']) await w.d.q(`delete from ${t}`)
      await w.d.q("delete from jobs where kind in ('mailbox.send', 'notice.email')"); await w.d.q('delete from notices'); await w.d.q('delete from mail_draft_revisions')
      const secretary = await w.office(`Secretary ${++n}`, { permissions: ['mailbox.send', 'mailbox.connect'] }), assistant = await w.office(`Assistant ${++n}`), reader = await w.office(`Reader ${++n}`)
      const SEC = await w.holder(secretary), AS = await w.holder(assistant), RD = await w.holder(reader)
      const { id } = await w.ok(SEC.session, 'connectMailbox', secretary, { address: `sec${n}@lodge.example.org`, imapHost: 'mail.example.org', imapPort: '993', smtpHost: 'mail.example.org', smtpPort: '465', username: 'sec', password: 'Correct-Horse-9 battery' })
      for (const [office, level] of [[assistant, 2], [reader, 1]]) await w.d.q('insert into mailbox_grants (id, mailbox_id, office_id, level, active_marker, granted_by, created_at) values (?, ?, ?, ?, 1, ?, ' + w.d.ago(10) + ')', [randomUUID(), id, office, level, SEC.userId])
      return { secretary, assistant, reader, SEC, AS, RD, id }
    }
    const create = (x, who = x.AS, extra = {}) => w.ok(who.session, 'createDraft', x.id, draft(extra)).then((r) => r.id)
    const row = (id) => one('select * from mail_drafts where id = ?', [id])
    const outboxOf = (id) => one('select * from mail_outbox where draft_id = ?', [id])
    const history = (id) => w.d.q('select action, changes from audit_entries where record_id = ? order by created_at', [id])

    test('the Assistant writes a draft: the text and addresses are sealed, the history holds no text, a reader and a stranger cannot, another office\'s drafts are its own', async () => {
      const x = await setup()
      const id = await create(x)
      const saved = await row(id)
      assert.match(saved.content, /^v1\.1\./); assert.ok(!saved.content.includes('Thursday') && !saved.content.includes('brother'))
      assert.equal(saved.state, 'editing'); assert.equal(Number(saved.revision), 1)
      assert.ok(!JSON.stringify(await history(id)).match(/Thursday|brother|Moved/), 'ids and states only')
      assert.equal(await w.refused(x.RD.session, 'createDraft', x.id, draft()), 'FORBIDDEN', 'level 1 reads only')
      const stranger = await w.holder(await w.office(`Treasurer ${++n}`, { permissions: ['tasks.manage'] }))
      assert.equal(await w.refused(stranger.session, 'createDraft', x.id, draft()), 'NOT_FOUND')
      assert.equal(await w.refused(null, 'createDraft', x.id, draft()), 'FORBIDDEN')
      assert.equal(await w.refused(x.AS.session, 'createDraft', x.id, draft({ to: 'nonsense' })), 'BAD_INPUT')
      assert.equal((await w.ok(x.AS.session, 'listDrafts', x.id)).length, 1)
      const other = await w.holder(await w.office(`Assistant ${++n}`)); await w.d.q('insert into mailbox_grants (id, mailbox_id, office_id, level, active_marker, granted_by, created_at) values (?, ?, ?, 2, 1, ?, ' + w.d.ago(10) + ')', [randomUUID(), x.id, (await one('select office_id from office_assignments where user_id = ?', [other.userId])).office_id, x.SEC.userId])
      assert.deepEqual(await w.ok(other.session, 'listDrafts', x.id), [], 'another office of the same level sees none of it')
      assert.equal(await w.refused(other.session, 'readDraft', id), 'NOT_FOUND')
      assert.equal((await w.ok(x.SEC.session, 'listDrafts', x.id)).length, 1, 'a sender sees every draft')
      assert.equal(await w.refused(x.RD.session, 'listDrafts', x.id), 'FORBIDDEN')
    })

    test('saving names the revision it saw: of two saves at once exactly one wins; an approved or sent draft cannot be edited', async () => {
      const x = await setup()
      const id = await create(x)
      const answers = await Promise.all([0, 1].map((i) => w.call(i, x.AS.session, 'saveDraft', id, { ...draft({ subject: `Save ${i}` }), revision: 1 })))
      assert.deepEqual(answers.map((a) => (a.ok ? 'ok' : a.error.code)).sort(), ['CHANGED', 'ok'])
      assert.equal(Number((await row(id)).revision), 2)
      assert.equal(await w.refused(x.AS.session, 'saveDraft', id, { ...draft(), revision: 1 }), 'CHANGED', 'a stale page changes nothing')
      await w.ok(x.AS.session, 'submitDraft', id, 2)
      assert.equal(await w.refused(x.AS.session, 'saveDraft', id, { ...draft(), revision: 2 }), 'CHANGED', 'frozen once submitted')
      await w.ok(x.SEC.session, 'approveDraft', id, 2)
      assert.equal(await w.refused(x.SEC.session, 'saveDraft', id, { ...draft(), revision: 2 }), 'CHANGED', 'nothing edits approved text in place')
    })

    test('submit, return with a note, edit and submit again; only a sender approves, and only the revision it saw; the Assistant cannot approve', async () => {
      const x = await setup()
      const id = await create(x)
      assert.deepEqual(await w.ok(x.AS.session, 'submitDraft', id, 1), { state: 'submitted' })
      assert.equal(await w.refused(x.AS.session, 'approveDraft', id, 1), 'FORBIDDEN')
      assert.equal(await w.refused(x.AS.session, 'returnDraft', id, 1, 'no'), 'FORBIDDEN')
      assert.equal(await w.refused(x.SEC.session, 'approveDraft', id, 7), 'CHANGED', 'a revision it was not shown')
      await w.ok(x.AS.session, 'recallDraft', id, 1); assert.equal((await row(id)).state, 'editing')
      await w.ok(x.AS.session, 'submitDraft', id, 1)
      await w.ok(x.SEC.session, 'returnDraft', id, 1, 'Please give the date in full.')
      assert.equal((await row(id)).state, 'returned'); assert.ok(!(await row(id)).note.includes('date'), 'the note is sealed')
      assert.equal((await w.ok(x.AS.session, 'readDraft', id)).note, 'Please give the date in full.', 'the author sees the feedback')
      assert.equal(await w.refused(x.SEC.session, 'returnDraft', id, 1, ''), 'BAD_INPUT')
      const { revision } = await w.ok(x.AS.session, 'saveDraft', id, { ...draft(), revision: 1 })
      assert.equal((await row(id)).state, 'editing')
      await w.ok(x.AS.session, 'submitDraft', id, revision)
      assert.equal(await w.count('mail_outbox'), 0, 'nothing is queued before approval')
      await w.ok(x.SEC.session, 'approveDraft', id, revision)
      assert.equal((await row(id)).state, 'approved')
    })

    test('approval queues one outbox row with the hash, a fixed Message-ID on the mailbox\'s domain and a job no sooner than 15 seconds on; the history has ids only', async () => {
      const x = await setup()
      const id = await create(x)
      await w.ok(x.AS.session, 'submitDraft', id, 1); await w.ok(x.SEC.session, 'approveDraft', id, 1)
      const d = await row(id), o = await outboxOf(id)
      assert.equal(o.status, 'queued'); assert.equal(o.content_hash, d.content_hash); assert.equal(o.approved_by, x.SEC.userId); assert.equal(Number(o.active_marker), 1)
      assert.match(o.message_id, /^<[0-9a-f-]{36}@lodge\.example\.org>$/)
      assert.ok(new Date(o.not_before).getTime() - new Date(o.sent_date).getTime() >= 14_000, 'the Undo window')
      const jobs = await w.d.q("select run_at, payload from jobs where kind = 'mailbox.send'")
      assert.equal(jobs.length, 1); assert.ok(new Date(jobs[0].run_at).getTime() >= new Date(o.not_before).getTime() - 1000)
      assert.ok(!JSON.stringify(jobs).match(/Thursday|brother/), 'the job holds an id only')
      assert.deepEqual((await history(id)).map((e) => e.action), ['mail.draft.created', 'mail.draft.submitted', 'mail.draft.approved'])
      assert.ok(!JSON.stringify(await w.d.q('select * from audit_entries')).match(/Thursday|brother@|Moved/))
      assert.equal(await w.refused(x.SEC.session, 'approveDraft', id, 1), 'CHANGED', 'once')
    })

    test('the Secretary\'s own draft needs no approval: it is queued at once, still with the 15 seconds; the Assistant\'s own draft does not skip the queue', async () => {
      const x = await setup()
      const mine = await create(x, x.SEC)
      assert.deepEqual(await w.ok(x.SEC.session, 'submitDraft', mine, 1), { state: 'approved' })
      assert.equal((await outboxOf(mine)).status, 'queued')
      const theirs = await create(x)
      assert.deepEqual(await w.ok(x.AS.session, 'submitDraft', theirs, 1), { state: 'submitted' })
      assert.equal(await outboxOf(theirs), undefined)
    })

    test('Undo: a sender withdraws an approved draft while it is queued, nothing is ever sent, and the job does nothing; the author before approval may withdraw too', async () => {
      const x = await setup()
      const id = await create(x)
      await w.ok(x.AS.session, 'submitDraft', id, 1); await w.ok(x.SEC.session, 'approveDraft', id, 1)
      assert.equal(await w.refused(x.AS.session, 'withdrawDraft', id), 'FORBIDDEN', 'the Assistant cannot take back an approval')
      await w.ok(x.SEC.session, 'withdrawDraft', id)
      assert.equal((await row(id)).state, 'withdrawn'); const o = await outboxOf(id); assert.equal(o.status, 'withdrawn'); assert.equal(o.active_marker, null)
      await w.d.q(`update mail_outbox set not_before = ${w.d.ago(60)} where id = ?`, [o.id])
      await w.ok(null, 'sendOutbox', o.id)
      assert.equal((await outboxOf(id)).status, 'withdrawn', 'the job found nothing to send')
      const early = await create(x); await w.ok(x.AS.session, 'withdrawDraft', early); assert.equal((await row(early)).state, 'withdrawn')
      assert.equal(await w.refused(x.AS.session, 'withdrawDraft', early), 'CHANGED')
    })

    test('a send that fails before anything was handed over is tried again later and then given up, without the server\'s words; one that has begun cannot be withdrawn', async () => {
      const x = await setup()
      await w.d.q("update mailboxes set smtp_host = 'localhost' where id = ?", [x.id]) // refused before connecting: known not to have been sent
      const id = await create(x, x.SEC); await w.ok(x.SEC.session, 'submitDraft', id, 1)
      const due = async () => { await w.d.q(`update mail_outbox set not_before = ${w.d.ago(60)} where draft_id = ?`, [id]); const o = await outboxOf(id); await w.ok(null, 'sendOutbox', o.id); return outboxOf(id) }
      const early = await outboxOf(id); await w.ok(null, 'sendOutbox', early.id); assert.equal((await outboxOf(id)).attempts, 0, 'not due yet: nothing happens')
      let o = await due()
      assert.equal(o.status, 'queued'); assert.equal(Number(o.attempts), 1); assert.equal(o.last_error, 'HOST_PRIVATE'); assert.equal((await row(id)).state, 'approved')
      assert.ok(new Date(o.not_before).getTime() > Date.now() + 60_000 - 5000, 'a longer wait each time')
      assert.equal(await w.count("jobs where kind = 'mailbox.send'"), 2, 'one job for the retry, with its own key')
      for (let i = 0; i < 5; i++) o = await due()
      assert.equal(o.status, 'failed'); assert.equal(o.active_marker, null); assert.equal((await row(id)).state, 'failed')
      assert.ok(!JSON.stringify(await w.d.q('select * from audit_entries')).includes('localhost'), 'no host, address or text in the history')
      const claim = await create(x, x.SEC); await w.ok(x.SEC.session, 'submitDraft', claim, 1)
      const co = await outboxOf(claim); await w.d.q("update mail_outbox set status = 'sending' where id = ?", [co.id]); await w.d.q("update mail_drafts set state = 'sending' where id = ?", [claim])
      assert.equal(await w.refused(x.SEC.session, 'withdrawDraft', claim), 'CHANGED', 'from the claim on it cannot be stopped')
    })

    test('the claim holds the mail back when the text is not what was approved, the approver may no longer send, the mailbox is paused or the office archived; a sender releases it', async () => {
      const cases = [
        ['HASH_MISMATCH', async (x, o) => { await w.d.q("update mail_outbox set content_hash = ? where id = ?", ['b'.repeat(64), o.id]) }],
        ['APPROVER_LEFT', async (x) => { await w.d.q('delete from office_permissions where office_id = ?', [x.secretary]) }],
        ['PAUSED', async (x) => { await w.d.q("update mailboxes set status = 'paused' where id = ?", [x.id]) }],
        ['ARCHIVED', async (x) => { await w.d.q(`update offices set archived_at = ${w.d.ago(5)} where id = ?`, [x.secretary]) }],
      ]
      for (const [reason, tamper] of cases) {
        const x = await setup()
        await w.d.q("update mailboxes set smtp_host = 'localhost' where id = ?", [x.id])
        const id = await create(x, x.SEC); await w.ok(x.SEC.session, 'submitDraft', id, 1)
        const o = await outboxOf(id)
        await tamper(x, o)
        await w.d.q(`update mail_outbox set not_before = ${w.d.ago(60)} where id = ?`, [o.id])
        await w.ok(null, 'sendOutbox', o.id)
        const held = await outboxOf(id)
        assert.equal(held.status, 'held', reason); assert.equal(held.last_error, reason); assert.equal((await row(id)).state, 'held'); assert.equal(Number(held.attempts), 0, 'nothing was tried')
        assert.equal(await w.count("jobs where kind = 'mailbox.send' and status = 'running'"), 0)
        if (reason === 'PAUSED') {
          await w.d.q("update mailboxes set status = 'active' where id = ?", [x.id])
          await w.ok(x.SEC.session, 'releaseDraft', id)
          assert.equal((await outboxOf(id)).status, 'queued'); assert.equal((await row(id)).state, 'approved')
          assert.equal(await w.refused(x.SEC.session, 'releaseDraft', id), 'CHANGED')
        }
        if (reason === 'HASH_MISMATCH') { await w.ok(x.SEC.session, 'withdrawDraft', id); assert.equal((await outboxOf(id)).status, 'withdrawn') }
      }
    })

    test('two runs of the job at once: exactly one claims it, and what is uncertain is never sent again by itself; a sender says what happened', async () => {
      const x = await setup()
      await w.d.q("update mailboxes set smtp_host = 'localhost' where id = ?", [x.id])
      const id = await create(x, x.SEC); await w.ok(x.SEC.session, 'submitDraft', id, 1)
      const o = await outboxOf(id); await w.d.q(`update mail_outbox set not_before = ${w.d.ago(60)} where id = ?`, [o.id])
      await Promise.all([0, 1].map((i) => w.call(i, null, 'sendOutbox', o.id)))
      assert.equal(Number((await outboxOf(id)).attempts), 1, 'one attempt, not two')
      // an outcome not known: set by hand (a kill in the middle of the conversation)
      const u = await create(x, x.SEC); await w.ok(x.SEC.session, 'submitDraft', u, 1)
      const uo = await outboxOf(u); await w.d.q("update mail_outbox set status = 'uncertain' where id = ?", [uo.id]); await w.d.q("update mail_drafts set state = 'uncertain' where id = ?", [u])
      await w.d.q(`update mail_outbox set not_before = ${w.d.ago(60)} where id = ?`, [uo.id]); await w.ok(null, 'sendOutbox', uo.id)
      assert.equal((await outboxOf(u)).status, 'uncertain', 'the job does not touch it')
      assert.equal(await w.refused(x.AS.session, 'resolveUncertain', u, 'delivered'), 'FORBIDDEN')
      assert.equal(await w.refused(x.SEC.session, 'resolveUncertain', u, 'maybe'), 'BAD_INPUT')
      await w.ok(x.SEC.session, 'resolveUncertain', u, 'again')
      const again = await outboxOf(u); assert.equal(again.status, 'queued'); assert.equal(again.message_id, uo.message_id, 'the same Message-ID'); assert.equal((await row(u)).state, 'approved')
      await w.d.q("update mail_outbox set status = 'uncertain' where id = ?", [uo.id]); await w.d.q("update mail_drafts set state = 'uncertain' where id = ?", [u])
      await w.ok(x.SEC.session, 'resolveUncertain', u, 'delivered')
      assert.equal((await outboxOf(u)).status, 'sent'); assert.equal((await row(u)).state, 'sent')
    })

    test('a draft of a private thread is gone for the Assistant and its drafts with it; a reply names the message it answers; an archived office takes no new draft', async () => {
      const x = await setup()
      const thread = randomUUID(), folder = randomUUID()
      await w.d.q('insert into mailbox_folders (id, mailbox_id, path, uid_validity, last_uid, failures) values (?, ?, ?, 1, 1, 0)', [folder, x.id, 'INBOX'])
      await w.d.q(`insert into mailbox_threads (id, mailbox_id, subject, last_message_at, message_count, visibility, status) values (?, ?, 'Question', ${w.d.ago(60)}, 1, 'shared', 'open')`, [thread, x.id])
      await w.d.q(`insert into mailbox_messages (id, mailbox_id, folder_id, thread_id, uid, seq, message_id_hash, message_id, subject, from_address, from_name, to_addresses, sent_at, seen, flagged, size, has_attachments, created_at) values (?, ?, ?, ?, 1, 1, ?, '<q1@example.org>', 'Question', 'brother@example.org', 'A Brother', 'sec@lodge.example.org', ${w.d.ago(60)}, ${w.d.postgres ? 'false' : '0'}, ${w.d.postgres ? 'false' : '0'}, 10, ${w.d.postgres ? 'false' : '0'}, ${w.d.ago(60)})`, [randomUUID(), x.id, folder, thread, 'c'.repeat(64)])
      const id = (await w.ok(x.AS.session, 'createDraft', x.id, draft({ thread }))).id
      assert.equal((await w.ok(x.AS.session, 'readDraft', id)).inReplyTo, true)
      assert.equal(await w.refused(x.AS.session, 'createDraft', x.id, draft({ thread: randomUUID() })), 'NOT_FOUND')
      await w.d.q("update mailbox_threads set visibility = 'private' where id = ?", [thread])
      assert.equal(await w.refused(x.AS.session, 'readDraft', id), 'NOT_FOUND'); assert.deepEqual(await w.ok(x.AS.session, 'listDrafts', x.id), [])
      assert.equal(await w.refused(x.AS.session, 'createDraft', x.id, draft({ thread })), 'NOT_FOUND')
      assert.equal(await w.refused(x.AS.session, 'saveDraft', id, { ...draft(), revision: 1 }), 'NOT_FOUND')
      assert.equal((await w.ok(x.SEC.session, 'listDrafts', x.id)).length, 0, 'a sender (level 3) does not see a draft of a private thread either: that is level 4')
      await w.d.q(`update offices set archived_at = ${w.d.ago(5)} where id = ?`, [x.secretary])
      assert.equal(await w.refused(x.SEC.session, 'createDraft', x.id, draft()), 'ARCHIVED')
    })

    // A conversation with one stored message, for the tests of newer messages.
    async function conversation(x) {
      const thread = randomUUID(), folder = randomUUID(), no = w.d.postgres ? 'false' : '0'
      await w.d.q('insert into mailbox_folders (id, mailbox_id, path, uid_validity, last_uid, failures) values (?, ?, ?, 1, 1, 0)', [folder, x.id, 'INBOX'])
      await w.d.q(`insert into mailbox_threads (id, mailbox_id, subject, last_message_at, message_count, visibility, status) values (?, ?, 'Question', ${w.d.ago(600)}, 1, 'shared', 'open')`, [thread, x.id])
      const add = (seq, automatic = false) => w.d.q(`insert into mailbox_messages (id, mailbox_id, folder_id, thread_id, uid, seq, message_id_hash, message_id, subject, from_address, from_name, to_addresses, sent_at, automatic, seen, flagged, size, has_attachments, preview, created_at) values (?, ?, ?, ?, ?, ?, ?, ?, 'Question', 'brother@example.org', 'A Brother', 'sec@lodge.example.org', ${w.d.ago(600 - seq)}, ${automatic ? (w.d.postgres ? 'true' : '1') : no}, ${no}, ${no}, 10, ${no}, null, ${w.d.ago(600)})`, [randomUUID(), x.id, folder, thread, seq, seq, String(seq).padEnd(64, 'd'), `<m${seq}@example.org>`])
      await add(1)
      return { thread, add }
    }
    const notices = (draft) => w.d.q('select kind, user_id from notices where record_id = ?', [draft])
    const makeDue = async (id) => { await w.d.q(`update mail_outbox set not_before = ${w.d.ago(60)} where draft_id = ?`, [id]); return outboxOf(id) }

    test('a message that comes in after the draft was started must be read before approval; one that comes in after approval holds the mail, and a sender releases it having read it', async () => {
      const x = await setup()
      await w.d.q("update mailboxes set smtp_host = 'localhost' where id = ?", [x.id])
      const c = await conversation(x)
      const id = (await w.ok(x.AS.session, 'createDraft', x.id, draft({ thread: c.thread }))).id
      assert.equal(Number((await row(id)).base_seq), 1)
      await w.ok(x.AS.session, 'submitDraft', id, 1)
      assert.equal((await w.ok(x.SEC.session, 'readDraft', id)).newer, null, 'nothing new yet')
      await c.add(2)
      const view = await w.ok(x.SEC.session, 'readDraft', id)
      assert.equal(view.newer.newest, 2); assert.equal(view.newer.messages.length, 1)
      assert.equal(await w.refused(x.SEC.session, 'approveDraft', id, 1), 'NEW_MESSAGE')
      assert.equal(await w.refused(x.SEC.session, 'approveDraft', id, 1, 1), 'NEW_MESSAGE', 'the wrong number does not count')
      await w.ok(x.SEC.session, 'approveDraft', id, 1, 2)
      assert.equal(Number((await outboxOf(id)).ack_seq), 2)
      await c.add(3) // after approval
      const o = await makeDue(id); await w.ok(null, 'sendOutbox', o.id)
      const held = await outboxOf(id)
      assert.equal(held.status, 'held'); assert.equal(held.last_error, 'NEW_MESSAGE'); assert.equal(Number(held.attempts), 0, 'nothing was tried')
      assert.ok((await notices(id)).some((n) => n.kind === 'mail.held' && n.user_id === x.SEC.userId), 'the Secretary is told')
      assert.equal(await w.count("jobs where kind = 'notice.email'"), 0, 'a held mail is told in Akrogon only')
      assert.equal((await w.ok(x.SEC.session, 'readDraft', id)).newer.messages.length, 1, 'only what came after the approval is shown')
      assert.equal(await w.refused(x.SEC.session, 'releaseDraft', id), 'NEW_MESSAGE')
      await w.ok(x.SEC.session, 'releaseDraft', id, 3)
      const back = await outboxOf(id); assert.equal(back.status, 'queued'); assert.equal(Number(back.ack_seq), 3)
      const own = await w.ok(x.SEC.session, 'createDraft', x.id, draft({ thread: c.thread })); await c.add(4)
      assert.equal(await w.refused(x.SEC.session, 'submitDraft', own.id, 1), 'NEW_MESSAGE', 'the Secretary\'s own draft too')
      assert.deepEqual(await w.ok(x.SEC.session, 'submitDraft', own.id, 1, 4), { state: 'approved' })
    })

    test('a mailbox that has sent 30 in the last hour puts the next one off by ten minutes, and holds nothing', async () => {
      for (const [already, deferred] of [[30, true], [29, false]]) {
        const x = await setup()
        await w.d.q("update mailboxes set smtp_host = 'localhost' where id = ?", [x.id])
        for (let i = 0; i < already; i++) await w.d.q(`insert into mail_outbox (id, draft_id, mailbox_id, status, message_id, sent_date, not_before, content_hash, approved_by, attempts, created_at, updated_at) values (?, ?, ?, 'sent', '<x@lodge.example.org>', ${w.d.ago(60)}, ${w.d.ago(60)}, ?, ?, 1, ${w.d.ago(60)}, ${w.d.ago(60)})`, [randomUUID(), randomUUID(), x.id, 'a'.repeat(64), x.SEC.userId])
        const id = await create(x, x.SEC); await w.ok(x.SEC.session, 'submitDraft', id, 1)
        const o = await makeDue(id); await w.ok(null, 'sendOutbox', o.id)
        const after = await outboxOf(id)
        assert.equal(after.status, 'queued', `${already} already`)
        assert.equal(Number(after.attempts), deferred ? 0 : 1, deferred ? 'not tried' : 'tried, and failed before sending')
        if (deferred) { assert.ok(new Date(after.not_before).getTime() > Date.now() + 9 * 60_000); assert.equal((await row(id)).state, 'approved'); assert.ok((await history(o.id)).some((e) => e.action === 'mail.deferred')) }
      }
    })

    test('a send that is given up tells the Secretary and the approver in Akrogon, without any text of the mail', async () => {
      const x = await setup()
      await w.d.q("update mailboxes set smtp_host = 'localhost' where id = ?", [x.id])
      const id = await create(x); await w.ok(x.AS.session, 'submitDraft', id, 1); await w.ok(x.SEC.session, 'approveDraft', id, 1)
      for (let i = 0; i < 6; i++) { const o = await makeDue(id); await w.ok(null, 'sendOutbox', o.id) }
      assert.equal((await outboxOf(id)).status, 'failed')
      const told = await notices(id)
      assert.ok(told.filter((n) => n.kind === 'mail.failed').map((n) => n.user_id).includes(x.SEC.userId))
      assert.ok(told.filter((n) => n.kind === 'mail.failed').map((n) => n.user_id).includes(x.AS.userId), 'the author too')
      assert.equal(new Set(told.filter((n) => n.kind === 'mail.failed').map((n) => n.user_id)).size, told.filter((n) => n.kind === 'mail.failed').length, 'each person once')
      assert.ok(!JSON.stringify(await w.d.q('select * from notices')).match(/Thursday|brother/))
      assert.equal(await w.count("jobs where kind = 'notice.email'"), 2, 'a given-up mail is also emailed, once to each of the two people told, by the existing notice job')
      assert.ok(!JSON.stringify(await w.d.q("select payload from jobs where kind = 'notice.email'")).match(/Thursday|brother|@/), 'the job holds the notice id only')
    })

    test('the copy in the Sent folder: only for a sent message of an active mailbox; a failure is a code on the outbox and is asked for again for three days', async () => {
      const x = await setup()
      const id = await create(x, x.SEC); await w.ok(x.SEC.session, 'submitDraft', id, 1)
      const o = await outboxOf(id)
      await w.ok(null, 'saveSentCopy', o.id); assert.equal((await outboxOf(id)).copy_error, null, 'not sent yet: nothing to copy')
      await w.d.q("update mail_outbox set status = 'sent', active_marker = null where id = ?", [o.id]); await w.d.q("update mailboxes set imap_host = 'localhost' where id = ?", [x.id])
      await w.ok(null, 'saveSentCopy', o.id)
      let after = await outboxOf(id); assert.equal(after.copy_error, 'HOST_PRIVATE'); assert.equal(after.copied_at, null)
      assert.equal(await w.ok(null, 'retrySentCopies'), 1)
      assert.equal(await w.count("jobs where kind = 'mailbox.append'"), 1)
      await w.d.q("update mail_outbox set copy_error = 'NO_SENT_FOLDER' where id = ?", [o.id]); assert.equal(await w.ok(null, 'retrySentCopies'), 0, 'a mailbox with no Sent folder is not asked again')
      await w.d.q(`update mail_outbox set copy_error = 'HOST_PRIVATE', sent_date = ${w.d.ago(4 * 86400)} where id = ?`, [o.id]); assert.equal(await w.ok(null, 'retrySentCopies'), 0, 'after three days it stops')
      await w.d.q(`update mail_outbox set copied_at = ${w.d.ago(5)}, copy_error = null where id = ?`, [o.id]); await w.ok(null, 'saveSentCopy', o.id)
      assert.equal((await outboxOf(id)).copy_error, null, 'a copy that is made is left alone')
      assert.ok(!JSON.stringify(await w.d.q('select * from audit_entries')).match(/Thursday|brother/))
    })

    test('automatic mail (Auto-Submitted, bulk, a bounce) does not count as a message to read: it neither blocks approval nor holds a mail', async () => {
      const x = await setup()
      await w.d.q("update mailboxes set smtp_host = 'localhost' where id = ?", [x.id])
      const c = await conversation(x)
      const id = (await w.ok(x.AS.session, 'createDraft', x.id, draft({ thread: c.thread }))).id
      await w.ok(x.AS.session, 'submitDraft', id, 1)
      await c.add(2, true)
      assert.equal((await w.ok(x.SEC.session, 'readDraft', id)).newer, null, 'not shown as something to read')
      await w.ok(x.SEC.session, 'approveDraft', id, 1)
      assert.equal(Number((await outboxOf(id)).ack_seq), 1)
      await c.add(3, true)
      const o = await makeDue(id); await w.ok(null, 'sendOutbox', o.id)
      assert.equal((await outboxOf(id)).status, 'queued', 'not held'); assert.equal(Number((await outboxOf(id)).attempts), 1, 'it went on to be tried')
    })

    test('the approver is shown what was changed after the author submitted, word by word, and the author sees it afterwards; the copies are sealed and only added to', async () => {
      const x = await setup()
      const id = await create(x, x.AS, { body: 'Dear Brother, the meeting is on Tuesday. Fraternally' })
      await w.ok(x.AS.session, 'submitDraft', id, 1)
      assert.deepEqual((await w.ok(x.SEC.session, 'readDraft', id)).changes, [], 'nothing changed yet')
      const { revision } = await w.ok(x.SEC.session, 'saveDraft', id, { ...draft({ to: 'brother@example.org', body: 'Dear Brother, the meeting is on Thursday. Fraternally' }), subject: (await w.ok(x.SEC.session, 'readDraft', id)).subject, revision: 1 })
      const view = await w.ok(x.SEC.session, 'readDraft', id)
      const message = view.changes.find((f) => f.field === 'Message')
      assert.ok(message && view.changes.length === 1, 'only the field that changed')
      assert.deepEqual(message.parts.filter((p) => p.op !== 'same').map((p) => [p.op, p.text]), [['del', 'Tuesday.'], ['add', 'Thursday.']])
      await w.ok(x.SEC.session, 'approveDraft', id, revision)
      const theirs = await w.ok(x.AS.session, 'readDraft', id)
      assert.equal(theirs.changes.length, 1, 'the Assistant sees the same afterwards')
      assert.deepEqual(theirs.history.map((h) => h.event), ['submitted', 'edited', 'approved'])
      const shots = await w.d.q('select event, content from mail_draft_revisions where draft_id = ?', [id])
      assert.equal(shots.length, 3); assert.ok(shots.every((r) => /^v1\.1\./.test(r.content) && !r.content.includes('Thursday') && !r.content.includes('Tuesday')))
      assert.ok(!JSON.stringify(await w.d.q('select * from audit_entries')).match(/Thursday|Tuesday/))
      const stranger = await w.holder(await w.office(`Treasurer ${++n}`, { permissions: ['tasks.manage'] }))
      assert.equal(await w.refused(stranger.session, 'readDraft', id), 'NOT_FOUND')
      // sent back by the Secretary: a snapshot with the note
      const back = await create(x); await w.ok(x.AS.session, 'submitDraft', back, 1); await w.ok(x.SEC.session, 'returnDraft', back, 1, 'Please check the date.')
      assert.deepEqual((await w.ok(x.AS.session, 'readDraft', back)).history.map((h) => h.event), ['submitted', 'returned'])
    })

    test('an ended grant ends the Assistant\'s access to drafts at once, while the draft stays with the office', async () => {
      const x = await setup()
      const id = await create(x); await w.ok(x.AS.session, 'submitDraft', id, 1)
      await w.d.q('update mailbox_grants set active_marker = null where mailbox_id = ?', [x.id])
      assert.equal(await w.refused(x.AS.session, 'readDraft', id), 'NOT_FOUND'); assert.equal(await w.refused(x.AS.session, 'listDrafts', x.id), 'NOT_FOUND')
      assert.equal((await w.ok(x.SEC.session, 'readDraft', id)).state, 'submitted', 'it stays in the queue')
    })

    test('a note on submit is sealed, shown to the approver, kept out of the history, and gone once the approver answers or it is submitted again without one', async () => {
      const x = await setup()
      const id = await create(x)
      await w.ok(x.AS.session, 'submitDraft', id, 1, null, 'Please check the date of the meeting.')
      assert.ok(!(await row(id)).note.includes('date of the meeting'), 'sealed')
      assert.equal((await w.ok(x.SEC.session, 'readDraft', id)).note, 'Please check the date of the meeting.')
      assert.ok(!JSON.stringify(await history(id)).includes('date of the meeting'), 'no text in the history')
      await w.ok(x.SEC.session, 'returnDraft', id, 1, 'Add the time.')
      assert.equal((await w.ok(x.AS.session, 'readDraft', id)).note, 'Add the time.')
      await w.ok(x.AS.session, 'submitDraft', id, 1)
      assert.equal((await w.ok(x.SEC.session, 'readDraft', id)).note, null, 'an old note does not follow the draft')
      const other = await create(x)
      assert.equal(await w.refused(x.AS.session, 'submitDraft', other, 1, null, 'x'.repeat(1001)), 'BAD_INPUT')
    })

    test('one editor at a time: a lease of five minutes, renewed by a save, shown to others, taken over only after it has run out; submitting waits for it too', async () => {
      const x = await setup()
      const id = await create(x)
      await w.ok(x.AS.session, 'startEditing', id)
      const view = await w.ok(x.SEC.session, 'readDraft', id)
      assert.equal(view.lease.mine, false); assert.ok(view.lease.office); assert.equal((await w.ok(x.AS.session, 'readDraft', id)).lease.mine, true)
      assert.equal(await w.refused(x.SEC.session, 'startEditing', id), 'EDITING')
      assert.equal(await w.refused(x.SEC.session, 'saveDraft', id, { revision: 1, to: 'a@example.org', subject: 'S', body: 'B' }), 'EDITING')
      const first = new Date((await row(id)).lease_until).getTime()
      await w.d.q(`update mail_drafts set lease_until = ${w.d.ago(-4 * 60)} where id = ?`, [id]) // four minutes left
      await w.ok(x.AS.session, 'saveDraft', id, { revision: 1, to: 'brother@example.org', subject: 'Moved', body: BODY })
      assert.ok(new Date((await row(id)).lease_until).getTime() > first - 1000, 'a save renews it to five minutes from now')
      await w.d.q(`update mail_drafts set lease_until = ${w.d.ago(1)} where id = ?`, [id]) // run out
      assert.equal((await w.ok(x.SEC.session, 'readDraft', id)).lease, null)
      await w.ok(x.SEC.session, 'startEditing', id)
      assert.equal(await w.refused(x.AS.session, 'submitDraft', id, 2), 'EDITING', 'it is not sent for approval under the editor\'s hands')
      await w.d.q('update mail_drafts set lease_until = null where id = ?', [id])
      await w.ok(x.AS.session, 'submitDraft', id, 2)
      assert.equal((await row(id)).editor_user_id, null, 'submitting ends the lease')
    })

    test('a handover of an office that owns a mailbox has a required line for it, with the address and nothing else of the mailbox', async () => {
      const x = await setup()
      const manager = await w.holder(await w.office(`Manager ${++n}`, { permissions: ['transfers.manage'] }))
      const secretary = (await one('select office_id from mailboxes where id = ?', [x.id])).office_id
      const { id } = await w.ok(manager.session, 'startTransfer', { officeId: secretary, email: w.email() })
      const items = await w.d.q('select title, required from handover_items where transfer_id = ? order by sort_order', [id])
      const line = items.find((i) => i.title.startsWith('Mailbox sec'))
      assert.ok(line, 'one line for the mailbox'); assert.ok(line.required === true || Number(line.required) === 1)
      assert.ok(line.title.includes('@lodge.example.org') && !line.title.includes('Correct-Horse'), 'the address, never the password')
      assert.equal(items.filter((i) => i.title.startsWith('Mailbox ')).length, 1)
    })

    test('"Finish editing" ends only one\'s own lease at once', async () => {
      const x = await setup()
      const id = await create(x)
      await w.ok(x.AS.session, 'startEditing', id)
      await w.ok(x.SEC.session, 'finishEditing', id) // not theirs: nothing changes
      assert.equal((await w.ok(x.AS.session, 'readDraft', id)).lease.mine, true)
      await w.ok(x.AS.session, 'finishEditing', id)
      assert.equal((await row(id)).editor_user_id, null)
      await w.ok(x.SEC.session, 'startEditing', id)
    })

    test('a queued sending job whose mailbox was removed returns without error and sends nothing', async () => {
      const x = await setup()
      const id = await create(x)
      await w.ok(x.AS.session, 'submitDraft', id, 1); await w.ok(x.SEC.session, 'approveDraft', id, 1)
      const o = await outboxOf(id)
      assert.equal(await w.count("jobs where kind = 'mailbox.send'"), 1)
      await w.ok(x.SEC.session, 'removeMailbox', x.id)
      assert.equal(await w.count('mail_outbox'), 0)
      await w.ok(null, 'sendOutbox', o.id) // no error
      assert.equal(await w.count('mail_outbox'), 0); assert.equal(await w.count("audit_entries where action in ('mail.sending', 'mail.sent', 'mail.held') and record_id = ?", [id]), 0)
    })
  })
}
