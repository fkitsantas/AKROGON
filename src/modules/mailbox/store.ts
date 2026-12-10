import 'server-only'
import { entityManager } from '../../platform/db'
import { enqueue } from '../../platform/db/jobs'
import { unseal } from '../../platform/credentials'
import { requireMailbox, type Access } from './access'
import { Mailbox, MailboxFolder, MailboxMessage, MailboxThread } from './entities'
import { MANAGE, READ } from './levels'
import { refuse, uuid } from './schemas'

// What the screens may read of a mailbox's mail (docs/research/plan-mailboxes.md, step 4). Every function needs mailbox.view (level 1) in this mailbox, from the person's own
// office or a grant, checked here on every call (access.ts); a person with no level is told NOT_FOUND, as for a mailbox that does not exist. The Administrator office has none.
// A thread marked private is seen only at level 4 (the owner office's manage right): `visibleThreads` is the one place that says so, and every read below goes through it.
// Nothing returned is a password, a credential or a server's words; a preview is opened here and goes to the screen only.
const visibleThreads = (access: Access) => ({ mailboxId: access.mailbox.id, ...(access.level >= MANAGE ? {} : { visibility: 'shared' }) })

export const PAGE = 50
export type ThreadRow = { id: string; subject: string; lastMessageAt: string; messageCount: number; status: string; fromName: string; fromAddress: string; unread: boolean }
export type Cursor = { at: string; id: string } // the time as text, so it can go to a screen and come back

// Newest first, 50 at a time, by keyset (the last row's time and id): no offset and no total count. `after` is what the previous page returned as `next`.
export async function listThreads(mailboxId: unknown, after?: unknown): Promise<{ threads: ThreadRow[]; next: Cursor | null }> {
  const access = await requireMailbox(mailboxId, READ)
  const cursor = after == null ? null : cursorOf(after)
  const em = await entityManager()
  const rows = await em.find(MailboxThread, {
    ...visibleThreads(access),
    ...(cursor ? { $or: [{ lastMessageAt: { $lt: new Date(cursor.at) } }, { lastMessageAt: new Date(cursor.at), id: { $lt: cursor.id } }] } : {}),
  }, { orderBy: { lastMessageAt: 'desc', id: 'desc' }, limit: PAGE + 1, refresh: true })
  const page = rows.slice(0, PAGE)
  const latest = new Map<string, MailboxMessage>() // the newest message of each thread says who wrote last and whether anything is unread
  const unread = new Set<string>()
  if (page.length) for (const m of await em.find(MailboxMessage, { mailboxId: access.mailbox.id, threadId: { $in: page.map((t) => t.id) } }, { orderBy: { sentAt: 'desc', id: 'desc' }, refresh: true })) {
    if (!latest.has(m.threadId)) latest.set(m.threadId, m)
    if (!m.seen) unread.add(m.threadId)
  }
  const last = page.at(-1)
  return {
    threads: page.map((t) => ({ id: t.id, subject: t.subject, lastMessageAt: t.lastMessageAt.toISOString(), messageCount: t.messageCount, status: t.status, fromName: latest.get(t.id)?.fromName ?? '', fromAddress: latest.get(t.id)?.fromAddress ?? '', unread: unread.has(t.id) })),
    next: rows.length > PAGE && last ? { at: last.lastMessageAt.toISOString(), id: last.id } : null,
  }
}
function cursorOf(value: unknown): Cursor {
  const { at, id } = (value ?? {}) as { at?: unknown; id?: unknown }
  const date = typeof at === 'string' ? new Date(at) : null
  if (!date || Number.isNaN(date.getTime())) throw refuse('BAD_INPUT')
  return { at: date.toISOString(), id: uuid(id) }
}

export type MessageRow = { id: string; subject: string; fromName: string; fromAddress: string; to: string; sentAt: string; seen: boolean; flagged: boolean; size: number; hasAttachments: boolean; preview: string | null }
// One thread, oldest message first (at most 200). A thread of another mailbox, or a private one at level 1 to 3, is NOT_FOUND.
export async function readThread(mailboxId: unknown, threadId: unknown): Promise<{ id: string; subject: string; messages: MessageRow[] }> {
  const access = await requireMailbox(mailboxId, READ)
  const em = await entityManager()
  const thread = await em.findOne(MailboxThread, { ...visibleThreads(access), id: uuid(threadId) }, { refresh: true })
  if (!thread) throw refuse('NOT_FOUND')
  const rows = await em.find(MailboxMessage, { mailboxId: access.mailbox.id, threadId: thread.id }, { orderBy: { sentAt: 'asc', id: 'asc' }, limit: 200, refresh: true })
  const open = (m: MailboxMessage) => { try { return m.preview ? unseal(`mailbox_messages:${m.id}:preview`, m.preview) : null } catch { return null } } // keys changed: no preview, not an error
  return {
    id: thread.id, subject: thread.subject,
    messages: rows.map((m) => ({ id: m.id, subject: m.subject, fromName: m.fromName, fromAddress: m.fromAddress, to: m.toAddresses, sentAt: m.sentAt.toISOString(), seen: m.seen, flagged: m.flagged, size: m.size, hasAttachments: m.hasAttachments, preview: open(m) })),
  }
}

// When the mailbox was last checked, and whether the last runs failed: a count only, never the server's words ("the mail server is not answering").
export async function syncState(mailboxId: unknown): Promise<{ checkedAt: string | null; failures: number; paused: boolean }> {
  const access = await requireMailbox(mailboxId, READ)
  const em = await entityManager()
  const [folder, box] = await Promise.all([em.findOne(MailboxFolder, { mailboxId: access.mailbox.id }, { refresh: true }), em.findOne(Mailbox, { id: access.mailbox.id }, { refresh: true, fields: ['status'] })])
  return { checkedAt: folder?.syncedAt?.toISOString() ?? null, failures: folder?.failures ?? 0, paused: box?.status === 'paused' }
}

// "Check now": queues one sync job (at most one a minute for a mailbox, however many people ask). The job runs at the next tick; nothing is fetched in this request.
export async function requestSync(mailboxId: unknown): Promise<void> {
  const access = await requireMailbox(mailboxId, READ)
  const em = await entityManager()
  const box = await em.findOne(Mailbox, { id: access.mailbox.id }, { refresh: true, fields: ['status'] })
  if (box?.status !== 'active') throw refuse('PAUSED')
  await em.transactional((tx) => enqueue(tx, { kind: 'mailbox.sync', key: `mailbox.sync:${access.mailbox.id}:now:${Math.floor(Date.now() / 60_000)}`, payload: { mailboxId: access.mailbox.id } }))
}
