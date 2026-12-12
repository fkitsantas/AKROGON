import 'server-only'
import { cache } from 'react'
import { currentPerson } from '../auth/session'
import { lodgeName } from '../lodge/identity'
import { entityManager } from '../../platform/db'
import { Notice, Office, OfficeAssignment } from './entities'
import { holdings, pilotMayAdminister, pilotPermitted } from './guard'
import { ITEMS, menuFor, type Menu } from './menu'
import { ADMIN_OFFICE_ID, ADMIN_OFFICE_NAME, PERMISSIONS, type Capacity, type Permission } from './permissions'

// What the menu and the top of the page show. This decides what is SHOWN, never what is ALLOWED: every service still calls requirePermission()
// itself, and every page keeps its own refusal. A layout is not drawn again on every move inside the site, so a link can be stale until a reload
// after an office ends. That is safe, because the service refuses anyway.
export type Held = { id: string; office: string; capacity: Capacity; permissions: readonly Permission[] }
export type ShellView = {
  lodge: string | null
  person: { email: string; offices: string[] } | null
  pilot: boolean // only the pilot secret: nobody holds the Administrator office yet
  menu: Menu
  unread: number // the badge on the Notices link, drawn on the server so it is there without script
}
const nobody: ShellView = { lodge: null, person: null, pilot: false, menu: { groups: [], links: [] }, unread: 0 }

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
    permissions: grants.find((g) => g.officeId === a.officeId && g.capacity === a.capacity)?.permissions ?? [],
  }))
})

// Once per request. Anything that fails (a table that is not there yet, a database that is down, a restore) shows nobody, never a crash.
export const shellView = cache(async (): Promise<ShellView> => {
  try {
    const person = await currentPerson().catch(() => null)
    if (person) {
      const em = await entityManager()
      const [held, lodge, unread] = await Promise.all([officesHeld(person.id), lodgeName(), em.fork().count(Notice, { userId: person.id, readAt: null }).catch(() => 0)])
      return { lodge, person: { email: person.email, offices: [...new Set(held.map((h) => h.office))] }, pilot: false, menu: menuFor(held.map((h) => h.permissions), true, ITEMS, held), unread }
    }
    if ((await pilotPermitted()) && (await pilotMayAdminister().catch(() => false))) return { ...nobody, pilot: true, menu: menuFor([PERMISSIONS], false) }
  } catch (error) { console.error('The menu could not be built:', (error as { code?: string }).code ?? (error as Error).name) }
  return nobody
})
