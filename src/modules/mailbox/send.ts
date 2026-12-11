import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { randomUUID } from 'node:crypto'
import { unseal } from '../../platform/credentials'
import { entityManager, retrying } from '../../platform/db'
import { enqueue } from '../../platform/db/jobs'
import type { Handlers } from '../../platform/jobs'
import { sendMessage } from '../../platform/mail'
import { readAttached } from './attachment-files'
import { audited, type Actor, type Entry } from '../audit/service'
import { bodyOfOffice } from '../offices/bodies'
import { Office, OfficeAssignment } from '../offices/entities'
import { addNotices } from '../notices/service'
import type { NoticeKind } from '../notices/words'
import { isBody } from '../offices/permissions'
import { levelFor } from './access'
import { hashOf, type Content } from './draft-content'
import { Mailbox, MailDraft, MailOutbox } from './entities'
import { SEND } from './levels'
import { refuse } from './schemas'
import { newestSeq } from './thread-seq'

// Sending an approved draft (docs/research/mailbox-approval-design.md, "Exactly once"). Only the job `mailbox.send` sends, never a request; it is not repeatable, so a run that dies
// in the middle leaves the job `uncertain` and the outbox in `sending`, and nothing sends it again by itself. A person looks (resolveUncertain, drafts.ts).
//  1. The claim, in one transaction: the mailbox row is locked first, then the outbox, the draft and the approval are read again. The text must still hash to what was approved, the
//     approver must STILL have the right to send (read now, under lock), the mailbox must be active and its office not archived. If any is not so, the mail is `held` with a
//     code and a person decides (releaseDraft or withdrawDraft). Otherwise `queued` becomes `sending` with a claim token: of two runs exactly one wins.
//  2. After the commit, outside any transaction: the message goes through SMTP with the Message-ID and Date fixed at approval.
//  3. The outcome, in a transaction of its own: sent; or, when the failure is known to have come before the text was handed over, queued again with a longer wait (6 tries, then
//     failed); or uncertain, and the job is made to throw so the platform marks it uncertain too.
//  Also in the claim: a newer message in the conversation than the one the approver had read holds the mail (NEW_MESSAGE), and a mailbox that has sent HOURLY_CAP messages in the
//  last hour puts the mail off by 10 minutes (it is not held: nothing is wrong). Whoever may send is told in Akrogon when a mail is held, given up, or of unknown outcome.
//  After `sent`, the job `mailbox.append` (sent-copy.ts) saves a copy in the mailbox's Sent folder.
// shortcut: the cap is a constant, not a setting of the host (many cPanel hosts allow 100 an hour; ask the host and lower this if it is less).
export const MAX_TRIES = 6, STALE_MS = 180_000, HOURLY_CAP = 30, DEFER_MS = 600_000
const lockWrite = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const
const mailActor: Actor = { kind: 'schedule', id: null, name: 'Mail sending', officeId: null, officeName: null }
const backoff = (attempt: number) => Math.min(60_000 * 2 ** attempt, 3_600_000)
// The people to tell: the approver, the author, and the holders of the office that owns the mailbox. In the caller's transaction, with the office's name and no text of the mail.
async function tell(tx: EntityManager, kind: NoticeKind, mailbox: { id: string; officeId: string }, draft: MailDraft, approver: string): Promise<void> {
  const holders = (await tx.find(OfficeAssignment, { officeId: mailbox.officeId, activeMarker: 1 }, { fields: ['userId'] })).map((h) => h.userId)
  const office = await tx.findOne(Office, { id: mailbox.officeId }, { fields: ['name'] })
  await addNotices(tx, [approver, draft.authorUserId, ...holders], { kind, officeId: mailbox.officeId, officeName: office?.name ?? '', recordType: 'mail_draft', recordId: draft.id })
}
type Claim = { attachments: { filename: string; content: Buffer; contentType: string }[]; content: Content; messageId: string; date: Date; from: string; smtp: { host: string; port: number; user: string; password: string }; draftId: string; mailboxId: string; officeId: string; body: 'lodge' | 'chapter' }

// Sends one queued message. Takes the outbox row under lock first, so two runs never send the same mail; a message that may have been sent is never sent again by itself.
export async function sendOutbox(outboxId: string): Promise<void> {
  const em = await entityManager()
  const peek = await em.findOne(MailOutbox, { id: outboxId }, { refresh: true })
  if (!peek || peek.status !== 'queued' || peek.notBefore.getTime() > Date.now()) return
  let claim: Claim | null
  try {
    claim = await retrying(() => audited(mailActor, async (tx) => {
      const mailbox = await tx.findOne(Mailbox, { id: peek.mailboxId }, lockWrite) // the first statement
      const outbox = await tx.findOne(MailOutbox, { id: outboxId }, lockWrite)
      if (!mailbox || !outbox || outbox.status !== 'queued' || outbox.notBefore.getTime() > Date.now()) throw refuse('CHANGED') // not due: the run before this one has put it off
      const draft = await tx.findOne(MailDraft, { id: outbox.draftId }, lockWrite)
      if (!draft) throw refuse('CHANGED')
      const at = { recordType: 'mail_outbox', recordId: outbox.id, officeId: mailbox.officeId }
      const hold = async (reason: string): Promise<{ result: Claim | null; entry: Entry }> => {
        outbox.status = 'held'; outbox.lastError = reason; outbox.updatedAt = new Date(); draft.state = 'held'; draft.updatedAt = new Date()
        await tell(tx, 'mail.held', mailbox, draft, outbox.approvedBy)
        return { result: null, entry: { ...at, action: 'mail.held', changes: { reason: { from: null, to: reason } } } }
      }
      const scope = await bodyOfOffice(tx, mailbox.officeId)
      if (!scope || !isBody(scope)) return await hold('NO_BODY')
      if (draft.state !== 'approved' || draft.approvedRevision !== draft.revision || draft.contentHash !== outbox.contentHash) return await hold('HASH_MISMATCH')
      let content: Content, password: string
      try { content = JSON.parse(unseal(`mail_drafts:${draft.id}:content`, draft.content)) as Content } catch { return await hold('UNREADABLE') }
      if (hashOf(mailbox.id, content) !== outbox.contentHash) return await hold('HASH_MISMATCH') // the stored text is not what was approved
      const attachments = await readAttached(content.files ?? [])
      if (!attachments) return await hold('ATTACHMENT_MISSING') // a file is gone or is not the one that was approved
      try { password = unseal(`mailboxes:${mailbox.id}:credential`, mailbox.credential) } catch { return await hold('UNREADABLE') }
      if (mailbox.status !== 'active') return await hold('PAUSED')
      if (await tx.count(Office, { id: mailbox.officeId, archivedAt: { $ne: null } })) return await hold('ARCHIVED')
      if ((await levelFor(tx, outbox.approvedBy, { id: mailbox.id, officeId: mailbox.officeId, body: scope }, LockMode.PESSIMISTIC_READ)).level < SEND) return await hold('APPROVER_LEFT') // the right is read now, at the moment of sending
      if (draft.threadId && (await newestSeq(tx, mailbox.id, draft.threadId)) > (outbox.ackSeq ?? 0)) return await hold('NEW_MESSAGE')
      const recent = await tx.count(MailOutbox, { mailboxId: mailbox.id, id: { $ne: outbox.id }, status: { $in: ['sending', 'sent', 'uncertain'] }, updatedAt: { $gt: new Date(Date.now() - 3_600_000) } })
      if (recent >= HOURLY_CAP) { // over the hour's cap: later, not held
        outbox.notBefore = new Date(Date.now() + DEFER_MS); outbox.updatedAt = new Date()
        await tx.flush()
        await enqueue(tx, { kind: 'mailbox.send', key: `mailbox.send:${outbox.id}:cap:${Math.floor(Date.now() / DEFER_MS)}`, payload: { outboxId }, runAt: outbox.notBefore })
        return { result: null, entry: { ...at, action: 'mail.deferred' } }
      }
      outbox.status = 'sending'; outbox.claimToken = randomUUID(); outbox.attempts += 1; outbox.updatedAt = new Date(); draft.state = 'sending'; draft.updatedAt = new Date()
      return {
        result: { attachments, content, messageId: outbox.messageId, date: outbox.sentDate, from: mailbox.address, smtp: { host: mailbox.smtpHost, port: mailbox.smtpPort, user: mailbox.username, password }, draftId: draft.id, mailboxId: mailbox.id, officeId: mailbox.officeId, body: scope },
        entry: { ...at, action: 'mail.sending' },
      }
    }))
  } catch (error) {
    if ((error as { code?: string })?.code === 'CHANGED') return // another run, a withdrawal or an Undo got there first
    throw error
  }
  if (!claim) return
  const done = (work: (tx: EntityManager, outbox: MailOutbox, draft: MailDraft) => Promise<Entry>) => retrying(() => audited(mailActor, async (tx) => {
    const outbox = await tx.findOne(MailOutbox, { id: outboxId, status: 'sending' }, lockWrite)
    const draft = outbox && (await tx.findOne(MailDraft, { id: outbox.draftId }, lockWrite))
    if (!outbox || !draft) throw refuse('CHANGED')
    return { result: undefined, entry: await work(tx, outbox, draft) }
  }))
  const at = { recordType: 'mail_outbox', recordId: outboxId, officeId: claim.officeId, body: claim.body }
  try {
    await sendMessage(claim.smtp, { from: claim.from, ...claim.content, attachments: claim.attachments, text: claim.content.body, messageId: claim.messageId, date: claim.date })
  } catch (error) {
    const { code, notSent } = error as { code?: string; notSent?: boolean }
    if (notSent) { // known not to have been sent: try again later, or give up after MAX_TRIES
      await done(async (tx, outbox, draft) => {
        const tries = outbox.attempts
        outbox.lastError = (code ?? 'FAILED').slice(0, 32); outbox.updatedAt = new Date(); outbox.claimToken = null; draft.updatedAt = new Date()
        if (tries >= MAX_TRIES) { outbox.status = 'failed'; outbox.activeMarker = null; draft.state = 'failed'; await tell(tx, 'mail.failed', { id: claim!.mailboxId, officeId: claim!.officeId }, draft, outbox.approvedBy); return { ...at, action: 'mail.failed', changes: { attempts: { from: null, to: tries } } } }
        outbox.status = 'queued'; outbox.notBefore = new Date(Date.now() + backoff(tries)); draft.state = 'approved'
        await tx.flush()
        await enqueue(tx, { kind: 'mailbox.send', key: `mailbox.send:${outboxId}:${tries}`, payload: { outboxId }, runAt: outbox.notBefore })
        return { ...at, action: 'mail.retry', changes: { attempts: { from: null, to: tries } } }
      })
      return
    }
    await done(async (tx, outbox, draft) => { outbox.status = 'uncertain'; outbox.lastError = (code ?? 'FAILED').slice(0, 32); outbox.updatedAt = new Date(); draft.state = 'uncertain'; draft.updatedAt = new Date(); await tell(tx, 'mail.uncertain', { id: claim!.mailboxId, officeId: claim!.officeId }, draft, outbox.approvedBy); return { ...at, action: 'mail.uncertain' } })
    throw Object.assign(new Error('UNCERTAIN'), { code: 'UNCERTAIN' }) // the platform marks the job uncertain too; never the server's words
  }
  await done(async (tx, outbox, draft) => { outbox.status = 'sent'; outbox.activeMarker = null; outbox.lastError = null; outbox.updatedAt = new Date(); draft.state = 'sent'; draft.updatedAt = new Date(); await tx.flush(); await enqueue(tx, { kind: 'mailbox.append', key: `mailbox.append:${outboxId}`, payload: { outboxId } }); return { ...at, action: 'mail.sent', changes: { attempts: { from: null, to: outbox.attempts } } } })
}

export const sendHandlers: Handlers = {
  'mailbox.send': { repeatable: false, run: async (job) => { await sendOutbox(String(job.payload.outboxId)) } },
}
