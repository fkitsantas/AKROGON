import 'server-only'
import { entityManager } from '../../platform/db'
import { applied, releaseMigrations, tableExists } from '../../platform/db/restore'
import type { Actor } from '../audit/service'
import { currentPerson, requireRecentCode, type Person } from '../auth/session'
import { pilotSecretValid } from '../pilot/access'
import type { EntityManager, LockMode } from '@mikro-orm/core'
import { Office, OfficeAssignment, OfficePermission } from './entities'
import { ADMIN_OFFICE_ID, ADMIN_OFFICE_NAME, fixedPermissions, isPermission, type Capacity, type Permission } from './permissions'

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
// For what is done on the maintenance page, where nobody is signed in: the maintenance code is the proof, so the history says so.
export const maintenanceActor: Actor = { kind: 'maintenance-code', id: null, name: 'Maintenance code', officeId: null, officeName: null }
// For something done by a person who proved themselves with the recovery file: it gives no office, and the history says how they got in.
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

// What a person holds right now, and what each seat grants: the fixed floor (the Administrator's holder) and the rows of office_permissions.
// Read for every request, so an ended assignment or a changed permission acts at once. Until the offices migration is applied (a restored older
// backup, an update not yet pressed) the new columns and table are not there: then every assignment is a holder's, and only the floor counts, so
// that the Administrator can still reach the page that applies it. `em` may be a transaction's, but only after the migration (a failed query
// ends a PostgreSQL transaction).
export type Holding = { officeId: string; capacity: Capacity; permissions: Permission[] }
/** What a person holds right now: each active seat and what it grants. Read on every call; `lockMode` locks the rows for a write. No check of its own. */
export async function holdings(em: EntityManager, userId: string, lockMode?: LockMode.PESSIMISTIC_READ): Promise<Holding[]> {
  const options = lockMode ? { lockMode, refresh: true } : {}
  let seats: { officeId: string; capacity: Capacity }[], rows: OfficePermission[] = []
  try {
    seats = (await em.find(OfficeAssignment, { userId, activeMarker: 1 }, { fields: ['officeId', 'capacity'], ...options })).map((a) => ({ officeId: a.officeId, capacity: a.capacity as Capacity }))
    if (seats.length) rows = await em.find(OfficePermission, { officeId: { $in: [...new Set(seats.map((s) => s.officeId))] } }, options)
  } catch (error) {
    if (await tableExists('office_permissions')) throw error
    seats = (await em.find(OfficeAssignment, { userId, activeMarker: 1 }, { fields: ['officeId'] })).map((a) => ({ officeId: a.officeId, capacity: 'holder' as const }))
  }
  return seats.map(({ officeId, capacity }) => ({
    officeId, capacity,
    permissions: [...new Set([...fixedPermissions(officeId, capacity), ...rows.filter((r) => r.officeId === officeId && r.capacity === capacity).map((r) => r.permission).filter(isPermission)])],
  }))
}

async function viaSession(permission: Permission): Promise<Actor | null> {
  const person = await currentPerson()
  if (!person) return null
  const em = await entityManager()
  const found = (await holdings(em, person.id)).find((h) => h.permissions.includes(permission))
  if (!found) return null
  const office = await em.findOne(Office, { id: found.officeId }, { fields: ['name'] })
  return personActor(person, found.officeId, office?.name ?? ADMIN_OFFICE_NAME)
}

const attempt = async <T>(work: () => Promise<T>): Promise<T | null> => {
  try { return await work() } catch (error) { console.error('Permission check failed:', (error as { code?: string }).code ?? (error as Error).name); return null }
}

/** The check every service calls. Passes for a signed-in person who holds the permission in an active office, or for the pilot secret while no Administrator exists. Otherwise throws FORBIDDEN. */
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
/** True when the pilot secret is valid. Host checks only: never a person and never an office. */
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

// The permission, held through an active assignment in THAT office (docs/office-and-handover-model.md: tasks and the workspace belong to the office).
// The same permission through another office does not count, and the Administrator office is no exception: its holder has every permission in the
// Administrator office only. What an Administrator may do in an office they do not hold is what offices.manage, offices.view and audit.view say,
// through their own guards, and nothing more: no tasks. They are not walled off: an Administrator may give themselves a seat in the office and the
// permission (offices.manage), and both are recorded in the history and are seen by the office's holders. It is never implied (docs/authentication-and-permissions.md:
// "Administrator does not mean sees everything").
// A person only: the pilot secret never passes. Read from the database on every call, so a holder who has just been replaced is refused at once.
export async function requirePermissionIn(permission: Permission, officeId: string): Promise<Actor> {
  const person = await attempt(async () => {
    const found = await currentPerson()
    if (!found) return null
    const em = await entityManager()
    if (!(await holdings(em, found.id)).some((h) => h.officeId === officeId && h.permissions.includes(permission))) return null
    const office = await em.findOne(Office, { id: officeId }, { fields: ['name'] })
    return personActor(found, officeId, office?.name ?? ADMIN_OFFICE_NAME)
  })
  if (person) return person
  throw forbidden()
}

// System actors: no person and no office, and they hold no permission. They are used only by the tick route, after its secret check.
// The updates actor is the scheduled update (src/modules/updates/scheduled.ts), and the handover actor is the handovers done by date
// (docs/office-and-handover-model.md, "Scheduled transfer"). The authority of a handover was the approvals and the acceptance, which the service
// checks again inside its transaction.
export const updateActor: Actor = { kind: 'schedule', id: null, name: 'Scheduled update', officeId: null, officeName: null }
/** The system actor of the handovers that are done by date. */
export const scheduleActor: Actor = { kind: 'schedule', id: null, name: 'Scheduled handover', officeId: null, officeName: null }

// The signed-in person, and nothing else: no office needed. `fresh` also needs a sign-in within the last 15 minutes (SIGN_IN_AGAIN, as for the first Administrator).
// The pilot secret is never a person. Used for what belongs to the person themself: accepting an invitation, their own notices.
export async function requireSession(fresh = false): Promise<Person> {
  const person = await attempt(() => currentPerson())
  if (!person) throw forbidden()
  return fresh ? requireRecentCode(person) : person
}

// The signed-in person holds, right now, an active assignment in this office (holder or deputy). Read from the database on every call, never from the session.
export async function requireHolder(officeId: string): Promise<Actor> {
  const person = await attempt(() => currentPerson())
  const found = person && (await attempt(async () => (await holdings(await entityManager(), person.id)).find((h) => h.officeId === officeId)))
  if (!person || !found) throw forbidden()
  const office = await (await entityManager()).findOne(Office, { id: officeId }, { fields: ['name'] })
  return personActor(person, officeId, office?.name ?? ADMIN_OFFICE_NAME)
}
