import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import { enqueue } from '../../platform/db/jobs'
import { Session, User } from '../auth/entities'
import { currentPerson, IDLE_MS } from '../auth/session'
import { requireSession } from '../offices/guard'
import { Notice, OfficeAssignment, OfficePermission } from '../offices/entities'
import { ADMIN_OFFICE_ID, fixedPermissions, type Permission } from '../offices/permissions'
import { wake } from './wake'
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
  wake()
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

// Who is told, by what they hold NOW: the active holders of an office, or everybody whose active seat grants a permission (the Administrator's holder
// floor and the rows of office_permissions). Read inside the caller's transaction, so the list and the change agree. Never from an email address.
export async function noticeHolders(em: EntityManager, by: { permission: Permission } | { officeId: string }): Promise<string[]> {
  let seats: { officeId: string; capacity: string }[]
  if ('officeId' in by) seats = [{ officeId: by.officeId, capacity: 'holder' }]
  else {
    seats = (await em.find(OfficePermission, { permission: by.permission })).map((r) => ({ officeId: r.officeId, capacity: r.capacity }))
    if (fixedPermissions(ADMIN_OFFICE_ID, 'holder').includes(by.permission)) seats.push({ officeId: ADMIN_OFFICE_ID, capacity: 'holder' })
  }
  if (!seats.length) return []
  return [...new Set((await em.find(OfficeAssignment, { activeMarker: 1, $or: seats })).map((a) => a.userId))]
}

// Live notices (#190), for the poll and for the stream: what is new for the signed-in person after a cursor, as kind, words and link only (the linked page checks
// permission itself). The session is read WITHOUT moving its idle time. The cursor is a notice's own time, so a skewed browser clock cannot hide or repeat any.
export type LiveItem = { id: string; kind: string; text: string; href: string; at: string }
const CURSOR = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/
export const parseCursor = (value: unknown): Date | null => (typeof value === 'string' && CURSOR.test(value) && !Number.isNaN(Date.parse(value)) ? new Date(value) : null)
/** Null when nobody is signed in. `after` reads the person's own unread notices newer than the cursor, one indexed query (user, unread, time), oldest first. */
export async function liveReader() {
  const person = await currentPerson(false)
  if (!person) return null
  const em = await entityManager()
  return {
    // Still the same signed-in person: the session row exists and is inside its absolute and idle limits, and the person exists. Read only, never moves the idle time.
    // A stream calls it on every check, so a sign-out, an ended session or an expiry stops the delivery within a second.
    // Two counts, never findOne: a long-lived EntityManager may answer a find from its identity map, which would call a deleted session alive.
    alive: async () => {
      const now = Date.now()
      return (await em.count(Session, { id: person.sessionId, userId: person.id, expiresAt: { $gt: new Date(now) }, lastSeenAt: { $gt: new Date(now - IDLE_MS) } })) === 1 && (await em.count(User, { id: person.id })) === 1
    },
    unread: () => em.count(Notice, { userId: person.id, readAt: null }),
    after: async (cursor: Date, limit = 20): Promise<LiveItem[]> => (await em.find(Notice, { userId: person.id, readAt: null, createdAt: { $gt: cursor } }, { orderBy: { createdAt: 'asc' }, limit }))
      .map((n) => ({ id: n.id, kind: n.kind, text: noticeText(n.kind, n.officeName), href: `/notices#n-${n.id}`, at: n.createdAt.toISOString() })),
  }
}
/** The poll: without a cursor nothing is announced and the answer gives the server's clock to ask with next. A full page of five continues from its last one. */
export async function liveNotices(since: unknown) {
  const reader = await liveReader()
  if (!reader) return null
  const after = parseCursor(since)
  const latest = after ? await reader.after(after, 5) : []
  return { unread: await reader.unread(), latest, cursor: latest.length === 5 ? latest[4]!.at : new Date().toISOString() }
}
