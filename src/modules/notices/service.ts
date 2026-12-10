import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import { enqueue } from '../../platform/db/jobs'
import { requireSession } from '../offices/guard'
import { Notice } from '../offices/entities'
import { NOTICE_KINDS, noticeText, type NoticeKind } from './words'

// In-app notices, with an email for a few kinds. addNotice() is called INSIDE the transaction of the change it tells about, so the notice and its
// email job exist if and only if the change does. The job's key holds the notice's fresh uuid, so it never meets another key.
export type NewNotice = { userId: string; kind: NoticeKind; officeId: string | null; officeName: string | null; recordType?: string; recordId?: string }
/**
 * Adds one in-app notice and, when its kind says so (or `options.email`), queues the email job. Call inside the change's own transaction. No permission check: it is not reachable from a page.
 */
export async function addNotice(em: EntityManager, notice: NewNotice, options: { email?: boolean } = {}): Promise<void> {
  const row = em.create(Notice, { userId: notice.userId, kind: notice.kind, officeId: notice.officeId, officeName: notice.officeName, recordType: notice.recordType ?? null, recordId: notice.recordId ?? null, readAt: null })
  await em.flush()
  if (options.email ?? NOTICE_KINDS[notice.kind].email) await enqueue(em, { kind: 'notice.email', key: `notice.email:${row.id}`, payload: { noticeId: row.id } })
}
// The same notice for each person once, whatever the list holds (a person may be the starter and the outgoing holder).
export const addNotices = async (em: EntityManager, userIds: Iterable<string | null | undefined>, notice: Omit<NewNotice, 'userId'>, options: { email?: boolean } = {}) => {
  for (const userId of new Set([...userIds].filter((id): id is string => !!id))) await addNotice(em, { ...notice, userId }, options)
}

// A person's own notices, newest first. Another person's id gives nothing: every query names the signed-in person.
export async function noticesFor(limit = 100) {
  const person = await requireSession()
  const rows = await (await entityManager()).find(Notice, { userId: person.id }, { orderBy: { createdAt: 'desc', id: 'desc' }, limit: Math.min(Math.max(1, Math.trunc(limit) || 100), 200) })
  return rows.map((n) => ({ id: n.id, kind: n.kind, text: noticeText(n.kind, n.officeName), officeId: n.officeId, recordType: n.recordType, recordId: n.recordId, at: n.createdAt.toISOString(), read: !!n.readAt }))
}
/**
 * How many unread notices the signed-in person has.
 */
export async function unreadCount(): Promise<number> {
  const person = await requireSession()
  return (await entityManager()).count(Notice, { userId: person.id, readAt: null })
}
// Reading is the person's own state, not a change to the lodge's records, so it has no audit entry. Only unread ones are touched, so it is safe to repeat.
export async function markNoticeRead(id: unknown): Promise<boolean> {
  const person = await requireSession()
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/.test(id)) return false
  return (await (await entityManager()).nativeUpdate(Notice, { id, userId: person.id, readAt: null }, { readAt: new Date() })) === 1
}
/**
 * Marks all of the person's own notices read. Returns how many.
 */
export async function markAllRead(): Promise<number> {
  const person = await requireSession()
  return (await entityManager()).nativeUpdate(Notice, { userId: person.id, readAt: null }, { readAt: new Date() })
}
