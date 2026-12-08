import 'server-only'
import { cache } from 'react'
import { currentPerson } from '../auth/session'
import { lodgeName } from '../lodge/identity'
import { entityManager } from '../../platform/db'
import { Office, OfficeAssignment } from './entities'
import { pilotMayAdminister, pilotPermitted } from './guard'
import { menuFor, type Menu } from './menu'
import { ADMIN_OFFICE_ID, ADMIN_OFFICE_NAME, PERMISSIONS, permissionsOf, type Permission } from './permissions'

// What the menu and the top of the page show. This decides what is SHOWN, never what is ALLOWED: every service still calls requirePermission()
// itself, and every page keeps its own refusal. A layout is not drawn again on every move inside the site, so a link can be stale until a reload
// after an office ends. That is safe, because the service refuses anyway.
export type Held = { office: string; permissions: readonly Permission[] }
export type ShellView = {
  lodge: string | null
  person: { email: string; offices: string[] } | null
  pilot: boolean // only the pilot secret: nobody holds the Administrator office yet
  menu: Menu
}
const nobody: ShellView = { lodge: null, person: null, pilot: false, menu: { groups: [], links: [] } }

// Every active office the person holds (one assignment each), oldest first. Several are allowed: the menu is the sum of them.
export async function officesHeld(userId: string): Promise<Held[]> {
  const em = await entityManager()
  const assignments = (await em.find(OfficeAssignment, { userId, activeMarker: 1 })).sort((a, b) => a.startedAt.getTime() - b.startedAt.getTime())
  if (!assignments.length) return []
  const names = new Map((await em.find(Office, { id: { $in: assignments.map((a) => a.officeId) } })).map((o) => [o.id, o.name]))
  return assignments.map((a) => ({ office: names.get(a.officeId) ?? (a.officeId === ADMIN_OFFICE_ID ? ADMIN_OFFICE_NAME : 'Office'), permissions: permissionsOf(a.officeId) }))
}

// Once per request. Anything that fails (a table that is not there yet, a database that is down, a restore) shows nobody, never a crash.
export const shellView = cache(async (): Promise<ShellView> => {
  try {
    const person = await currentPerson().catch(() => null)
    if (person) {
      const held = await officesHeld(person.id)
      return { lodge: await lodgeName(), person: { email: person.email, offices: held.map((h) => h.office) }, pilot: false, menu: menuFor(held.map((h) => h.permissions), true) }
    }
    if ((await pilotPermitted()) && (await pilotMayAdminister().catch(() => false))) return { ...nobody, pilot: true, menu: menuFor([PERMISSIONS], false) }
  } catch (error) { console.error('The menu could not be built:', (error as { code?: string }).code ?? (error as Error).name) }
  return nobody
})
