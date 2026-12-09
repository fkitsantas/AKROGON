import 'server-only'
import { entityManager } from '../../platform/db'
import { openBodies } from '../offices/bodies'
import { Office, OfficeAssignment } from '../offices/entities'
import { ADMIN_OFFICE_ID, ADMIN_OFFICE_NAME } from '../offices/permissions'
import { Session, User } from './entities'
import { ONLINE_MS, THROTTLE_MS, type Online } from './presence-rules'
import { IDLE_MS, requirePerson } from './session'

// Who is online (#115). Only the last contact of each session is stored, overwritten: there is no history of who was where. Every function takes the person from the
// session cookie itself. Nothing is kept in memory: Next loads modules twice and a host may run several processes, so the database is the only state.
// There is no display name in the model yet, so a person is shown by the offices they hold, never by their address.
const MAX = 50

const holdsSeat = async (em: Awaited<ReturnType<typeof entityManager>>, userId: string) => (await em.count(OfficeAssignment, { userId, activeMarker: 1 })) > 0

// Marks this session as in contact now (at most once in THROTTLE_MS, whatever the number of pages and polls) and answers who else is online.
export async function whoIsOnline(): Promise<Online> {
  const person = await requirePerson(false) // a poll is not activity: it must never extend the session's idle time
  const em = await entityManager()
  // Permissions come only from office assignments, never from a verified email: no active seat, no list, and no place in it. An active membership will count too once members are linked (#94 P3).
  if (!(await holdsSeat(em, person.id))) throw Object.assign(new Error('FORBIDDEN'), { code: 'NO_SEAT' })
  const now = Date.now()
  await em.nativeUpdate(Session, { id: person.sessionId, $or: [{ contactAt: null }, { contactAt: { $lt: new Date(now - THROTTLE_MS) } }] }, { contactAt: new Date(now) })
  const sessions = await em.find(Session, { contactAt: { $gt: new Date(now - ONLINE_MS) }, expiresAt: { $gt: new Date(now) }, lastSeenAt: { $gt: new Date(now - IDLE_MS) }, userId: { $ne: person.id } }, { fields: ['userId'], limit: 500 })
  const ids = [...new Set(sessions.map((s) => s.userId))]
  if (!ids.length) return { people: [] }
  const visible = (await em.find(User, { id: { $in: ids }, appearOffline: false }, { fields: ['id'], limit: MAX })).map((u) => u.id)
  const seats = visible.length ? await em.find(OfficeAssignment, { userId: { $in: visible }, activeMarker: 1 }, { fields: ['userId', 'officeId', 'startedAt'] }) : []
  const shown = visible.filter((id) => seats.some((a) => a.userId === id)) // a person with no seat is not listed
  if (!shown.length) return { people: [] }
  const offices = new Map((await em.find(Office, { id: { $in: [...new Set(seats.map((a) => a.officeId))] } }, { fields: ['id', 'name', 'body'] })).map((o) => [o.id, o]))
  const open = await openBodies(em)
  const label = (officeId: string) => {
    if (officeId === ADMIN_OFFICE_ID) return ADMIN_OFFICE_NAME
    const office = offices.get(officeId)
    return office && (open as string[]).includes(office.body) ? (office.body === 'chapter' ? `${office.name} (Chapter)` : office.name) : null
  }
  const people = shown.map((id) => ({ offices: seats.filter((a) => a.userId === id).sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime()).map((a) => label(a.officeId)).filter((n): n is string => n !== null) }))
  return { people: people.sort((a, b) => (a.offices.join() || '~').localeCompare(b.offices.join() || '~')) }
}

// The page was left (or the person signed out of it): this session is no longer in contact. Only the caller's own session, and nothing else, ever changes.
export async function leave(): Promise<void> {
  const person = await requirePerson(false)
  await (await entityManager()).nativeUpdate(Session, { id: person.sessionId }, { contactAt: null })
}
