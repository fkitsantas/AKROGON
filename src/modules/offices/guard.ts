import 'server-only'
import { entityManager } from '../../platform/db'
import { applied, releaseMigrations, tableExists } from '../../platform/db/restore'
import type { Actor } from '../audit/service'
import { currentPerson } from '../auth/session'
import { pilotSecretValid } from '../pilot/access'
import { Office, OfficeAssignment } from './entities'
import { ADMIN_OFFICE_ID, ADMIN_OFFICE_NAME, permissionsOf, type Permission } from './permissions'

// The one guard (docs/authentication-and-permissions.md). Every service function that reads or changes the lodge's records calls
// requirePermission() itself: hiding a button, or a check in the proxy, is not authorisation. Pages use allowed() to choose what to show.
//
// Who passes:
//  1. A person with a valid session who holds, right now, an office that grants the permission. Computed from the database each time.
//  2. The pilot secret, ONLY while there is no active Administrator (see pilotMayAdminister). The host checks use requirePilot().
// Nothing else, and never an error: if the database cannot answer, nobody passes.
export const forbidden = () => new Error('FORBIDDEN')
const pilotActor: Actor = { kind: 'pilot-administrator', id: null, name: 'Pilot administrator', officeId: null, officeName: null }

// Used only here and by the first Administrator's action: the only other place that makes a person's Actor.
export const personActor = (person: { id: string; email: string }, officeId: string | null, officeName: string | null): Actor =>
  ({ kind: 'person', id: person.id, name: person.email.slice(0, 120), officeId, officeName })
// For something done by a person who proved themselves with the recovery file: it gives no office, and the history says how they got in.
// For what is done on the maintenance page, where nobody is signed in: the maintenance code is the proof, so the history says so.
export const maintenanceActor: Actor = { kind: 'maintenance-code', id: null, name: 'Maintenance code', officeId: null, officeName: null }
export const recoveryActor = (person: { id: string; email: string }): Actor => ({ ...personActor(person, null, null), kind: 'recovery-file' })

// The sign-in migration is named in the migrations table, and read from there: never guessed from an error.
// Pending: the tables do not exist yet, so nobody can be Administrator, and the update that installs them must be possible.
// Applied: only a query that succeeds and finds nobody counts as "no Administrator". Anything else, an error included, refuses.
export async function pilotMayAdminister(): Promise<boolean> {
  const name = (await releaseMigrations()).find((n) => n.endsWith('_sign_in'))
  if (!name) return false
  // Pending means the sign-in tables are not there. An emptied or missing migrations table with the tables in place is damage, not "pending".
  if (!(await applied()).includes(name)) return !(await tableExists('office_assignments'))
  return (await (await entityManager()).count(OfficeAssignment, { officeId: ADMIN_OFFICE_ID, activeMarker: 1 })) === 0
}

async function viaSession(permission: Permission): Promise<Actor | null> {
  const person = await currentPerson()
  if (!person) return null
  const em = await entityManager()
  for (const assignment of await em.find(OfficeAssignment, { userId: person.id, activeMarker: 1 })) {
    if (!permissionsOf(assignment.officeId).includes(permission)) continue
    const office = await em.findOne(Office, { id: assignment.officeId })
    return personActor(person, assignment.officeId, office?.name ?? ADMIN_OFFICE_NAME)
  }
  return null
}

const attempt = async <T>(work: () => Promise<T>): Promise<T | null> => {
  try { return await work() } catch (error) { console.error('Permission check failed:', (error as { code?: string }).code ?? (error as Error).name); return null }
}

export async function requirePermission(permission: Permission): Promise<Actor> {
  const person = await attempt(() => viaSession(permission))
  if (person) return person
  if ((await pilotSecretValid()) && (await attempt(pilotMayAdminister))) return pilotActor
  throw forbidden()
}

// The host checks (pilot page, test row, test email, restart, redirect probe, report, stream, after, jobs of the pilot's own kinds).
// They read nothing of the lodge's and change nothing of it, so they keep working after the first Administrator exists.
export async function requirePilot(): Promise<void> {
  if (!(await pilotSecretValid())) throw forbidden()
}
export const pilotPermitted = () => pilotSecretValid()

// Whether the signed-in person themself holds an office that grants it (never the pilot secret): for the sign-in page.
export const personMay = async (permission: Permission): Promise<boolean> => !!(await attempt(() => viaSession(permission)))

// For pages: refusal is an answer, anything else is a real failure.
export async function allowed(permission: Permission): Promise<boolean> {
  try { await requirePermission(permission); return true } catch (error) {
    if ((error as Error).message === 'FORBIDDEN') return false
    throw error
  }
}
