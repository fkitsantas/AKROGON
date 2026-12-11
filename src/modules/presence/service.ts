import 'server-only'
import { entityManager } from '../../platform/db'
import { audited } from '../audit/service'
import { Presence } from '../auth/entities'
import { currentPerson, requirePerson, type Person } from '../auth/session'
import { forbidden, personActor } from '../offices/guard'
import { Office, OfficeAssignment } from '../offices/entities'
import { ADMIN_OFFICE_ID } from '../offices/permissions'
import { ONLINE_MS, WRITE_MS, shown, type Online } from './names'

// Who is online (#115). A person may use any of this only while they hold an active office other than Administrator: that office alone belongs to no
// body and sees no list. Each function takes the person from the session itself. Nothing here returns an address, only what `shown` makes.
// shortcut: no bodies or members exist yet, so the list is every person with an ordinary office; sees-by-body (#115 owner's call) comes with #113.

const held = async (userIds: string[]) => {
  const em = await entityManager()
  const seats = await em.find(OfficeAssignment, { userId: { $in: userIds }, activeMarker: 1, officeId: { $ne: ADMIN_OFFICE_ID } }, { orderBy: { startedAt: 'asc' } })
  const offices = new Map((await em.find(Office, { id: { $in: [...new Set(seats.map((s) => s.officeId))] } })).map((o) => [o.id, o.name]))
  const by = new Map<string, string[]>()
  for (const s of seats) by.set(s.userId, [...(by.get(s.userId) ?? []), offices.get(s.officeId) ?? 'Office'])
  return by
}

// A person with an ordinary office, or FORBIDDEN. `touch`: false for the poll, which is not the person's activity, so an open tab with only the poll still goes idle (#191).
async function viewer(touch = true): Promise<Person> {
  const person = touch ? await requirePerson() : await currentPerson(false)
  if (!person) throw forbidden()
  if (!(await held([person.id])).has(person.id)) throw forbidden()
  return person
}

/** Everyone else online now, by office, never the caller and never a person who chose to appear offline. */
export async function listOnline(touch = true): Promise<Online[]> {
  const person = await viewer(touch)
  const em = await entityManager()
  const rows = await em.find(Presence, { seenAt: { $gt: new Date(Date.now() - ONLINE_MS) }, appearOffline: false, userId: { $ne: person.id } }, { limit: 200 })
  const offices = await held(rows.map((r) => r.userId))
  return rows.flatMap((r) => offices.has(r.userId) ? [shown(offices.get(r.userId)!)] : []).sort((a, b) => a.name.localeCompare(b.name, 'en-GB')).slice(0, 50)
}

/** The poll: writes the caller's last contact (at most once every 10 seconds, skipped for a person who appears offline), then lists. */
export async function beat(): Promise<Online[]> {
  const person = await viewer(false)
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
