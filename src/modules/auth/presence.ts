import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import { openBodies } from '../offices/bodies'
import { Office, OfficeAssignment } from '../offices/entities'
import { ADMIN_OFFICE_ID, ADMIN_OFFICE_NAME } from '../offices/permissions'
import { Session, User } from './entities'
import { memberBodies } from '../members/access'
import { styleInputs } from '../levels/rank'
import { erasedActors } from '../members/erased'
import { FORMER, formerLast, styledName } from '../members/names'
import type { Body } from '../offices/permissions'
import { ONLINE_MS, THROTTLE_MS, initialsOf, type Online } from './presence-rules'
import { IDLE_MS, requirePerson } from './session'

// Who is online (#115). Only the last contact of each session is stored, overwritten: there is no history of who was where. Every function takes the person from the
// session cookie itself. Nothing is kept in memory: Next loads modules twice and a host may run several processes, so the database is the only state.
// A person is shown by style and name when linked to a member record, else by the offices they hold: never by their address.
const MAX = 50

type Known = { bodies: Set<Body>; offices: string[]; member?: { personId: string; firstName: string; lastName: string } }
// The bodies each person belongs to, among the open ones: the bodies of the offices they hold now (holder or deputy; the Administrator's office belongs to no body) and the bodies
// where they are an active or honorary member (the one door, members/access.ts). Read from the database each time.
async function knownBy(em: EntityManager, userIds: string[]): Promise<Map<string, Known>> {
  const open = await openBodies(em)
  const out = new Map(userIds.map((id) => [id, { bodies: new Set<Body>(), offices: [] as string[] } as Known]))
  const seats = await em.find(OfficeAssignment, { userId: { $in: userIds }, activeMarker: 1 }, { fields: ['userId', 'officeId', 'startedAt'] })
  const offices = new Map((await em.find(Office, { id: { $in: [...new Set(seats.map((a) => a.officeId))] } }, { fields: ['id', 'name', 'body'] })).map((o) => [o.id, o]))
  for (const seat of seats.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())) {
    const known = out.get(seat.userId)!
    if (seat.officeId === ADMIN_OFFICE_ID) { known.offices.push(ADMIN_OFFICE_NAME); continue }
    const office = offices.get(seat.officeId)
    if (!office || !open.includes(office.body as Body)) continue
    known.bodies.add(office.body as Body)
    known.offices.push(office.body === 'chapter' ? `${office.name} (Chapter)` : office.name)
  }
  for (const [id, m] of await memberBodies(em, userIds, open)) { const known = out.get(id)!; m.bodies.forEach((b) => known.bodies.add(b)); known.member = m }
  return out
}

// Marks this session as in contact now (at most once in THROTTLE_MS, whatever the number of pages and polls) and answers who else is online.
// Who sees whom follows the bodies: a person sees those who share at least one open body with them, and each person is listed once. A person with no body (no seat in an open body, no
// active or honorary membership) sees nothing and is not listed: permissions come only from offices and membership, never from a verified email.
export async function whoIsOnline(): Promise<Online> {
  const person = await requirePerson(false) // a poll is not activity: it must never extend the session's idle time
  const em = await entityManager()
  const mine = (await knownBy(em, [person.id])).get(person.id)!.bodies
  if (!mine.size) throw Object.assign(new Error('FORBIDDEN'), { code: 'NO_BODY' })
  const now = Date.now()
  await em.nativeUpdate(Session, { id: person.sessionId, $or: [{ contactAt: null }, { contactAt: { $lt: new Date(now - THROTTLE_MS) } }] }, { contactAt: new Date(now) })
  const sessions = await em.find(Session, { contactAt: { $gt: new Date(now - ONLINE_MS) }, expiresAt: { $gt: new Date(now) }, lastSeenAt: { $gt: new Date(now - IDLE_MS) }, userId: { $ne: person.id } }, { fields: ['userId'], limit: 500 })
  const ids = [...new Set(sessions.map((s) => s.userId))]
  if (!ids.length) return { people: [] }
  const visible = (await em.find(User, { id: { $in: ids }, appearOffline: false }, { fields: ['id'], limit: MAX })).map((u) => u.id)
  if (!visible.length) return { people: [] }
  const style: Body = mine.has('lodge') ? 'lodge' : 'chapter' // the Craft style for a viewer in the lodge, else the Royal Arch's
  const known = [...(await knownBy(em, visible)).entries()].filter(([, k]) => [...k.bodies].some((b) => mine.has(b)))
  // The style is the one the person has in the viewer's body; a member of the other body only is shown by the plain style of this one.
  const inBody = known.flatMap(([userId, k]) => k.member && k.bodies.has(style) ? [{ id: k.member.personId, userId }] : [])
  const looks = await styleInputs(em, inBody, style)
  const erased = await erasedActors(em, style) // a person this body erased is shown as the body's records show them, though the other body still has the name
  const people = known.map(([userId, k]) => {
    const gone = erased.get(userId)
    if (gone) { const m = { firstName: FORMER, lastName: formerLast(gone) }; return { name: styledName(m, style), initials: initialsOf(`${m.firstName} ${m.lastName}`) } }
    const name = k.member ? styledName({ ...k.member, ...looks.get(k.member.personId) }, style) : k.offices.join(', ') || 'Member' // someone not linked to a member record is shown by their offices
    return { name, initials: initialsOf(k.member ? `${k.member.firstName} ${k.member.lastName}` : k.offices[0] ?? '') }
  })
  return { people: people.sort((a, b) => a.name.localeCompare(b.name)) }
}

// The page was left (or the person signed out of it): this session is no longer in contact. Only the caller's own session, and nothing else, ever changes.
export async function leave(): Promise<void> {
  const person = await requirePerson(false)
  await (await entityManager()).nativeUpdate(Session, { id: person.sessionId }, { contactAt: null })
}
