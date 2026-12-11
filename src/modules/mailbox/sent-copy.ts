import 'server-only'
import { unseal } from '../../platform/credentials'
import { entityManager } from '../../platform/db'
import { withImap } from '../../platform/imap'
import type { Handlers } from '../../platform/jobs'
import { composeMessage } from '../../platform/mail'
import { readAttached } from './attachment-files'
import type { Content } from './draft-content'
import { Mailbox, MailDraft, MailOutbox } from './entities'

// The copy of a sent message in the mailbox's own Sent folder (docs/research/mailbox-approval-design.md), so the Secretary sees it in a mail program too. A job of its own, queued
// when the message is `sent`; safe to run again: it first looks for the Message-ID in the folder and only adds the message if it is not there (a host that files sent mail itself is
// not copied twice, provided its copy has arrived by then). The Sent folder is the one the server names as such, else a common name; with none, nothing is made up: the outbox says
// NO_SENT_FOLDER. Expected failures (server down, login) end the run normally with a code on the outbox, and the next check asks again for a few days (the job is queued by the
// outbox, not by retries: see `retrySentCopies`). The message text is rebuilt from the sealed draft; nothing of it is logged.
const COMMON = /^(sent|sent items|sent messages|inbox\.sent|inbox\/sent)$/i
const KNOWN = ['CONNECT_FAILED', 'TLS_FAILED', 'LOGIN_FAILED', 'HOST_PRIVATE', 'DNS_FAILED', 'FAILED', 'SEAL_BAD', 'ATTACHMENT_MISSING']

export async function saveSentCopy(outboxId: string): Promise<void> {
  const em = await entityManager()
  const outbox = await em.findOne(MailOutbox, { id: outboxId }, { refresh: true })
  if (!outbox || outbox.status !== 'sent' || outbox.copiedAt) return
  const [mailbox, draft] = await Promise.all([em.findOne(Mailbox, { id: outbox.mailboxId }, { refresh: true }), em.findOne(MailDraft, { id: outbox.draftId }, { refresh: true })])
  if (!mailbox || !draft || mailbox.status !== 'active') return
  const note = (changes: { copiedAt?: Date | null; copyError?: string | null }) => em.nativeUpdate(MailOutbox, { id: outbox.id }, { ...changes, updatedAt: new Date() })
  try {
    const password = unseal(`mailboxes:${mailbox.id}:credential`, mailbox.credential)
    const content = JSON.parse(unseal(`mail_drafts:${draft.id}:content`, draft.content)) as Content
    const attachments = await readAttached(content.files ?? [])
    if (!attachments) throw Object.assign(new Error('ATTACHMENT_MISSING'), { code: 'ATTACHMENT_MISSING' }) // the copy is not made from other bytes than were sent
    const raw = await composeMessage({ attachments, from: mailbox.address, to: content.to, cc: content.cc, subject: content.subject, text: content.body, messageId: outbox.messageId, date: outbox.sentDate, inReplyTo: content.inReplyTo })
    const result = await withImap({ host: mailbox.imapHost, port: mailbox.imapPort, user: mailbox.username, password }, async (client) => {
      const folders = await client.list()
      const sent = folders.find((f) => f.specialUse === '\\Sent') ?? folders.find((f) => COMMON.test(f.path))
      if (!sent) return 'NO_SENT_FOLDER'
      const lock = await client.getMailboxLock(sent.path)
      try {
        const found = await client.search({ header: { 'message-id': outbox.messageId } }, { uid: true })
        if (!found || !found.length) await client.append(sent.path, raw, ['\\Seen'], outbox.sentDate)
      } finally { lock.release() }
      return null
    })
    await note({ copiedAt: result ? null : new Date(), copyError: result })
  } catch (error) {
    const code = (error as { code?: string })?.code ?? 'FAILED'
    if (!KNOWN.includes(code)) throw error
    await note({ copyError: code.slice(0, 32) })
  }
}

// Called by the tick: a copy that has not been saved (the server was down) is asked for again, for 3 days after the message was sent, one job an hour for each.
export const COPY_DAYS = 3
export const sentCopyHandlers: Handlers = {
  'mailbox.append': { repeatable: true, run: async (job) => { await saveSentCopy(String(job.payload.outboxId)) } },
}
// Queues another try for the sent copies that failed, at most once an hour each. Returns how many are still open.
export async function retrySentCopies(now = new Date()): Promise<number> {
  const { enqueue } = await import('../../platform/db/jobs')
  const em = await entityManager()
  const open = await em.find(MailOutbox, { status: 'sent', copiedAt: null, copyError: { $nin: ['NO_SENT_FOLDER'] }, sentDate: { $gt: new Date(now.getTime() - COPY_DAYS * 86_400_000) } }, { fields: ['id', 'copyError'], limit: 50 })
  for (const o of open) if (o.copyError) await em.transactional((tx) => enqueue(tx, { kind: 'mailbox.append', key: `mailbox.append:${o.id}:${Math.floor(now.getTime() / 3_600_000)}`, payload: { outboxId: o.id } }))
  return open.length
}
