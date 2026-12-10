import 'server-only'
import { entityManager } from '../../platform/db'
import { audited } from '../audit/service'
import { personActor } from '../offices/guard'
import { Session, User } from './entities'
import { IDLE_MS, requirePerson } from './session'

// A person's own sessions (docs/authentication-and-permissions.md, Sessions). Every function takes the person from the session cookie itself and
// touches only rows of that person: the id on the page is the row's id, never the token or its hash, and another person's id changes nothing.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/**
 * One of the person's own sessions, as the Sessions page shows it. `id` is the row id, never the token.
 */
export type OwnSession = { id: string; startedAt: Date; lastUsedAt: Date; current: boolean }

/**
 * The person's own live sessions, newest first (at most 100). Needs a session.
 */
export async function listOwnSessions(): Promise<OwnSession[]> {
  const person = await requirePerson()
  const now = Date.now()
  const rows = await (await entityManager()).find(Session, { userId: person.id, expiresAt: { $gt: new Date(now) }, lastSeenAt: { $gt: new Date(now - IDLE_MS) } }, { orderBy: { createdAt: 'desc' }, limit: 100 })
  return rows.map((row) => ({ id: row.id, startedAt: row.createdAt, lastUsedAt: row.lastSeenAt, current: row.id === person.sessionId }))
}

// Nothing changed, so no history entry either: otherwise anyone who can sign in could fill the history by pressing a button.
const none = () => Object.assign(new Error('NONE'), { code: 'NONE' })
const unlessNone = (error: unknown) => { if ((error as { code?: string }).code !== 'NONE') throw error }

// The same answer whether or not a row matched. `current` says that it was this browser's own session, so that the action clears the cookie too.
export async function endOwnSession(id: unknown): Promise<{ current: boolean }> {
  const person = await requirePerson()
  if (typeof id !== 'string' || !UUID.test(id)) return { current: false }
  const entry = { action: 'auth.session.ended', recordType: 'session', recordId: id }
  await audited(personActor(person, null, null), async (em) => {
    if ((await em.nativeDelete(Session, { id, userId: person.id })) !== 1) throw none()
    return { result: null, entry }
  }).catch(unlessNone)
  return { current: id === person.sessionId }
}

// Two sessions pressing this at once may end each other and leave none: that fails safe, and the person signs in again.
export async function endOtherSessions(): Promise<void> {
  const person = await requirePerson()
  await audited(personActor(person, null, null), async (em) => {
    if ((await em.nativeDelete(Session, { userId: person.id, id: { $ne: person.sessionId } })) === 0) throw none()
    return { result: null, entry: { action: 'auth.sessions.others.ended', recordType: 'user', recordId: person.id } }
  }).catch(unlessNone)
}

// "Appear offline" (#115): by default everyone shows in the list of who is online, and each person may turn that off for themselves. Only their own row changes,
// and a press that changes nothing leaves no entry.
export async function appearsOffline(): Promise<boolean> {
  const person = await requirePerson()
  return (await (await entityManager()).findOne(User, { id: person.id }, { fields: ['id', 'appearOffline'] }))?.appearOffline === true
}
/**
 * Sets the person's own "appear offline" choice (INVALID unless a boolean). Audit entry auth.presence.changed, only on a real change.
 */
export async function setAppearOffline(value: unknown): Promise<void> {
  const person = await requirePerson()
  if (typeof value !== 'boolean') throw Object.assign(new Error('INVALID'), { code: 'INVALID' })
  await audited(personActor(person, null, null), async (em) => {
    if ((await em.nativeUpdate(User, { id: person.id, appearOffline: !value }, { appearOffline: value })) !== 1) throw none()
    return { result: null, entry: { action: 'auth.presence.changed', recordType: 'user', recordId: person.id, changes: { appearOffline: { from: !value, to: value } } } }
  }).catch(unlessNone)
}
