import 'server-only'
import { cache } from 'react'
import { currentPerson } from '../auth/session'
import { bodyName } from '../lodge/identity'
import { sharedSettings } from '../lodge/shared'
import { entityManager } from '../../platform/db'
import { openBodies } from './bodies'
import { memberBodies } from '../members/access'
import { Notice, Office, OfficeAssignment } from './entities'
import { MailboxGrant } from '../mailbox/entities'
import { holdings, pilotMayAdminister, pilotPermitted } from './guard'
import { electWork } from '../installation/mine'
import { ITEMS, menuFor, type Menu } from './menu'
import { ADMIN_OFFICE_ID, ADMIN_OFFICE_NAME, BODIES, PERMISSIONS, type Body, type Capacity, type Permission, type Scope } from './permissions'

// What the menu and the top of the page show. This decides what is SHOWN, never what is ALLOWED: every service still calls requirePermission()
// itself, and every page keeps its own refusal. A layout is not drawn again on every move inside the site, so a link can be stale until a reload
// after an office ends. That is safe, because the service refuses anyway.

/** A seat the person holds, for the menu: the office, its capacity and body, and what it grants. */
export type Held = { id: string; office: string; capacity: Capacity; body: Scope; open: boolean; permissions: readonly Permission[] }
/** Everything the page frame needs: the heading, the person's bodies and colours, who they are, and the menu. */
export type ShellView = {
  lodge: string | null // the heading: the name of the person's one body, or the name for both
  bodies: Body[] // the bodies the person belongs to (the Administrator: every body that is open)
  names: Record<Body, string> // each body's name for a sentence, "the lodge" and "the chapter" until it has a name of its own
  who: 'lodge' | 'chapter' | 'both' // what the colours of the page follow
  person: { email: string; offices: string[] } | null
  pilot: boolean // only the pilot secret: nobody holds the Administrator office yet
  menu: Menu
  unread: number // the badge on the Notices link, drawn on the server so it is there without script
}
const nobody: ShellView = { lodge: null, bodies: [], names: { lodge: 'the lodge', chapter: 'the chapter' }, who: 'lodge', person: null, pilot: false, menu: { groups: [], links: [] }, unread: 0 }

// Every active office the person holds (one assignment each, as holder or deputy), oldest first, with what that seat grants (the same read that the
// guard makes). Several are allowed: the menu is the sum of them. Once per request (the menu and the page both ask), which is safe because it only
// decides what is shown.
export const officesHeld = cache(async (userId: string): Promise<Held[]> => {
  const em = await entityManager()
  const assignments = await em.find(OfficeAssignment, { userId, activeMarker: 1 })
  if (!assignments.length) return []
  const [offices, grants] = await Promise.all([em.find(Office, { id: { $in: assignments.map((a) => a.officeId) } }), holdings(em.fork(), userId)]) // two reads at once: the wait is one round trip, not two
  const names = new Map(offices.map((o) => [o.id, o.name]))
  // The office held longest first; two taken in the same second by name, so the order never changes between pages.
  assignments.sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime() || (names.get(a.officeId) ?? '').localeCompare(names.get(b.officeId) ?? '') || a.officeId.localeCompare(b.officeId))
  return assignments.map((a) => ({
    id: a.officeId,
    office: names.get(a.officeId) ?? (a.officeId === ADMIN_OFFICE_ID ? ADMIN_OFFICE_NAME : 'Office'),
    capacity: a.capacity as Capacity,
    body: grants.find((g) => g.officeId === a.officeId)?.body ?? 'lodge',
    open: grants.find((g) => g.officeId === a.officeId)?.open ?? true,
    permissions: grants.find((g) => g.officeId === a.officeId && g.capacity === a.capacity)?.permissions ?? [],
  }))
})

/**
 * The one source of what the shell and the colours follow: the bodies of a person's active seats, as holder or deputy. The Administrator office counts for none (it belongs to
 * the installation), and a seat of a closed body counts for none. `administrator` is true when the person holds that office. Memberships join this union in a later phase.
 */
export async function bodiesOf(userId: string): Promise<{ bodies: Body[]; administrator: boolean }> {
  const holds = await holdings(await entityManager(), userId)
  return { bodies: BODIES.filter((b) => holds.some((h) => h.body === b && h.open)), administrator: holds.some((h) => h.body === 'installation') }
}
/**
 * What a person is shown of bodies: their own, and for the Administrator every body that is open (the Administrator pages show them all). Display only.
 */
export async function visibleBodies(userId: string): Promise<Body[]> {
  const { bodies, administrator } = await bodiesOf(userId)
  return administrator ? openBodies() : bodies
}
/**
 * Once per request. Anything that fails (a table that is not there yet, a database that is down, a restore) shows nobody, never a crash.
 */
export const shellView = cache(async (): Promise<ShellView> => {
  try {
    const person = await currentPerson().catch(() => null)
    if (person) {
      const held = await officesHeld(person.id)
      const bodies = await visibleBodies(person.id).catch(() => ['lodge' as Body]) // a copy not yet updated has no bodies: it is the one lodge it was, and the menu is still drawn
      const [lodge, chapter, shared] = await Promise.all([bodyName('lodge').catch(() => null), bodyName('chapter').catch(() => null), sharedSettings().catch(() => null)]) // never an error: before an update's migration is applied the table is not there, and the menu is how the Administrator reaches it
      const em = await entityManager()
      const unread = await em.fork().count(Notice, { userId: person.id, readAt: null }).catch(() => 0)
      const members = (await memberBodies(em, [person.id], await openBodies(em)).catch(() => null))?.get(person.id)?.bodies ?? [] // before the members' migration is applied there are no tables: the menu must still be drawn, as it is how the Administrator reaches Updates
      const seated = (await bodiesOf(person.id).catch(() => ({ bodies: bodies }))).bodies, belongs = BODIES.filter((b) => seated.includes(b) || members.includes(b))
      const who = bodies.length > 1 ? 'both' : (bodies[0] ?? 'lodge')
      const live = held.filter((h) => h.open) // a seat of a closed body is no seat for the menu
      const granted = live.length ? new Set((await em.find(MailboxGrant, { officeId: { $in: live.map((h) => h.id) }, activeMarker: 1 }, { fields: ['officeId'] }).catch(() => [])).map((g) => g.officeId)) : new Set<string>() // before the mailboxes migration there is no table: no Mail link
      const mailBodies = BODIES.filter((b) => live.some((h) => h.body === b && granted.has(h.id)))
      return {
        lodge: who === 'chapter' ? chapter : who === 'both' ? (shared?.sharedName ?? lodge) : lodge, bodies, who,
        names: { lodge: lodge ?? 'the lodge', chapter: chapter ?? 'the chapter' },
        person: { email: person.email, offices: [...new Set(held.map((h) => h.office))] }, pilot: false,
        menu: menuFor(live.map((h) => h.permissions), true, ITEMS, live, { mail: mailBodies, scopes: live.map((h) => h.body), open: BODIES.filter((b) => bodies.includes(b) || belongs.includes(b)), belongs }, (await electWork(person.id).catch(() => [])).filter((p) => p.elect).map((p) => p.body)), unread,
      }
    }
    if ((await pilotPermitted()) && (await pilotMayAdminister().catch(() => false))) return { ...nobody, pilot: true, menu: menuFor([PERMISSIONS], false) }
  } catch (error) { console.error('The menu could not be built:', (error as { code?: string }).code ?? (error as Error).name) }
  return nobody
})
