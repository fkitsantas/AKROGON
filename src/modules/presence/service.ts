import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import { audited } from '../audit/service'
import { Presence } from '../auth/entities'
import { currentPerson, requirePerson, type Person } from '../auth/session'
import { styleInputs } from '../levels/rank'
import { erasedActors } from '../members/erased'
import { memberBodies } from '../members/access'
import { FORMER, formerLast, styledName } from '../members/names'
import { openBodies } from '../offices/bodies'
import { forbidden, personActor } from '../offices/guard'
import { Office, OfficeAssignment } from '../offices/entities'
import { ADMIN_OFFICE_ID, type Body } from '../offices/permissions'
import { ONLINE_MS, WRITE_MS, initialsOf, shown, type Online } from './names'

// Who is online (#115). Who sees whom follows the bodies: a person sees those who share at least one open body with them (an office of that body, or a membership that
// is active or honorary, the one door of members/access.ts), and each person is listed once, even when they are in both. A person in no body, such as one who holds only the
// Administrator office (it belongs to the whole installation), sees nothing and is not listed: permissions come only from offices and membership. Each function takes the
// person from the session itself. Nothing here returns an address, only what `shown` or a member's style and name make.

type Known = { bodies: Set<Body>; offices: string[]; member?: { personId: string; firstName: string; lastName: string } }
// The bodies each person belongs to, among the open ones, and the offices they hold now (the Administrator office has no body). Read from the database each time.
async function knownBy(em: EntityManager, userIds: string[]): Promise<Map<string, Known>> {
  const open = await openBodies(em)
  const out = new Map(userIds.map((id) => [id, { bodies: new Set<Body>(), offices: [] as string[] } as Known]))
  const seats = await em.find(OfficeAssignment, { userId: { $in: userIds }, activeMarker: 1, officeId: { $ne: ADMIN_OFFICE_ID } }, { fields: ['userId', 'officeId', 'startedAt'] })
  const offices = new Map((await em.find(Office, { id: { $in: [...new Set(seats.map((a) => a.officeId))] } }, { fields: ['id', 'name', 'body'] })).map((o) => [o.id, o]))
  for (const seat of seats.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())) {
    const known = out.get(seat.userId)!
    const office = offices.get(seat.officeId)
    if (!office || !open.includes(office.body as Body)) continue
    known.bodies.add(office.body as Body)
    known.offices.push(office.body === 'chapter' ? `${office.name} (Chapter)` : office.name)
  }
  for (const [id, m] of await memberBodies(em, userIds, open)) { const known = out.get(id)!; m.bodies.forEach((b) => known.bodies.add(b)); known.member = m }
  return out
}

// A person in at least one body, or FORBIDDEN. Returns the person and their bodies. `touch`: false for the poll, which is not the person's activity, so an open tab with only the poll still goes idle (#191).
async function viewer(touch = true): Promise<{ person: Person; mine: Set<Body> }> {
  const person = touch ? await requirePerson() : await currentPerson(false)
  if (!person) throw forbidden()
  const mine = (await knownBy(await entityManager(), [person.id])).get(person.id)!.bodies
  if (!mine.size) throw forbidden()
  return { person, mine }
}

/** Everyone else online now who shares a body with the caller, each once, never the caller and never a person who chose to appear offline. */
export async function listOnline(touch = true): Promise<Online[]> {
  const { person, mine } = await viewer(touch)
  const em = await entityManager()
  const rows = await em.find(Presence, { seenAt: { $gt: new Date(Date.now() - ONLINE_MS) }, appearOffline: false, userId: { $ne: person.id } }, { limit: 200 })
  if (!rows.length) return []
  const style: Body = mine.has('lodge') ? 'lodge' : 'chapter' // the Craft style for a viewer in the lodge, else the Royal Arch's
  const known = [...(await knownBy(em, rows.map((r) => r.userId))).entries()].filter(([, k]) => [...k.bodies].some((b) => mine.has(b)))
  // The style is the one the person has in the viewer's body; a member of the other body only is shown by the plain style of this one.
  const inBody = known.flatMap(([userId, k]) => k.member && k.bodies.has(style) ? [{ id: k.member.personId, userId }] : [])
  const looks = await styleInputs(em, inBody, style)
  const erased = await erasedActors(em, style) // a person this body erased is shown as the body's records show them, though the other body still has the name
  const people = known.map(([userId, k]): Online => {
    const gone = erased.get(userId)
    if (gone) { const m = { firstName: FORMER, lastName: formerLast(gone) }; return { name: styledName(m, style), initials: initialsOf(`${m.firstName} ${m.lastName}`) } }
    if (!k.member) return shown(k.offices) // not linked to a member record: by the offices they hold
    return { name: styledName({ ...k.member, ...looks.get(k.member.personId) }, style), initials: initialsOf(`${k.member.firstName} ${k.member.lastName}`) }
  })
  return people.sort((a, b) => a.name.localeCompare(b.name, 'en-GB')).slice(0, 50)
}

/** The poll: writes the caller's last contact (at most once every 10 seconds, skipped for a person who appears offline), then lists. */
export async function beat(): Promise<Online[]> {
  const { person } = await viewer(false)
  const em = await entityManager()
  const now = Date.now()
  const changed = await em.nativeUpdate(Presence, { userId: person.id, appearOffline: false, $or: [{ seenAt: null }, { seenAt: { $lt: new Date(now - WRITE_MS) } }] }, { seenAt: new Date(now) })
  if (!changed && !(await em.count(Presence, { userId: person.id }))) {
    try { em.create(Presence, { userId: person.id, seenAt: new Date(now), appearOffline: false }); await em.flush() } catch { /* two first beats at once: the other made the row */ }
  }
  return listOnline(false)
}

/** The person closed the page or signed out: they drop from the list at once instead of after a minute. */
export async function leave(): Promise<void> {
  const person = await currentPerson(false) // closing a page is not activity: it does not revive an idle session
  if (!person) throw forbidden()
  await (await entityManager()).nativeUpdate(Presence, { userId: person.id }, { seenAt: null })
}

// Whether the signed-in person chose to appear offline.
export async function appearsOffline(): Promise<boolean> {
  const person = await requirePerson()
  return !!(await (await entityManager()).findOne(Presence, { userId: person.id }))?.appearOffline
}

/** The person's own choice. Written with its history entry only when it changes, so pressing the button cannot fill the history. */
export async function setAppearOffline(value: boolean): Promise<void> {
  const person = await requirePerson()
  await audited(personActor(person, null, null), async (em) => {
    const row = await em.findOne(Presence, { userId: person.id })
    const none = () => Object.assign(new Error('NONE'), { code: 'NONE' })
    if (!row) { if (!value) throw none(); em.create(Presence, { userId: person.id, seenAt: null, appearOffline: value }) }
    else { if (row.appearOffline === value) throw none(); row.appearOffline = value; row.seenAt = null }
    return { result: undefined, entry: { action: value ? 'auth.presence.hidden' : 'auth.presence.shown', recordType: 'user', recordId: person.id } }
  }).catch((error) => { if ((error as { code?: string }).code !== 'NONE') throw error }) // nothing changed: no entry
}
