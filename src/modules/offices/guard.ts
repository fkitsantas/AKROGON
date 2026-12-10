import 'server-only'
import { entityManager } from '../../platform/db'
import { applied, columnExists, releaseMigrations, tableExists } from '../../platform/db/restore'
import type { Actor } from '../audit/service'
import { currentPerson, requireRecentCode, type Person } from '../auth/session'
import { pilotSecretValid } from '../pilot/access'
import type { EntityManager, LockMode } from '@mikro-orm/core'
import { openBodies, scopesOf } from './bodies'
import { Office, OfficeAssignment, OfficePermission } from './entities'
import { ADMIN_OFFICE_ID, ADMIN_OFFICE_NAME, BODIES, fixedPermissions, heldIn, isInstallationPermission, isPermission, type BodyPermission, type Capacity, type Permission, type RecordScope, type Scope, type ScopeArgs } from './permissions'

// The one guard (docs/authentication-and-permissions.md). Every service function that reads or changes the lodge's records calls
// requirePermission() itself: hiding a button, or a check in the proxy, is not authorisation. Pages use allowed() to choose what to show.
//
// Who passes:
//  1. A person with a valid session who holds, right now, an office that grants the permission. Computed from the database each time. A permission of a body
//     (everything but backups and updates) is held in ONE body, which the caller names: a seat of the lodge grants nothing in the chapter and the reverse. The
//     Administrator's seat belongs to the whole installation and grants in every body that is open. A call that names no body does not compile.
//  2. The pilot secret, ONLY while there is no active Administrator (see pilotMayAdminister). The host checks use requirePilot().
// Nothing else, and never an error: if the database cannot answer, nobody passes.

/** The error every refusal throws: the message is FORBIDDEN and nothing more, so a refusal says nothing about why. */
export const forbidden = () => new Error('FORBIDDEN')
const pilotActor: Actor = { kind: 'pilot-administrator', id: null, name: 'Pilot administrator', officeId: null, officeName: null }

/**
 * Used only here and by the first Administrator's action: the only other place that makes a person's Actor.
 */
export const personActor = (person: { id: string; email: string }, officeId: string | null, officeName: string | null): Actor =>
  ({ kind: 'person', id: person.id, name: person.email.slice(0, 120), officeId, officeName })
/**
 * For what is done on the maintenance page, where nobody is signed in: the maintenance code is the proof, so the history says so.
 */
export const maintenanceActor: Actor = { kind: 'maintenance-code', id: null, name: 'Maintenance code', officeId: null, officeName: null }
/**
 * For the setup wizard's question of what the installation runs: nobody has signed in, the setup code is the proof, so the history says so.
 */
export const setupActor: Actor = { kind: 'setup-code', id: null, name: 'Setup code', officeId: null, officeName: null }
/**
 * For something done by a person who proved themselves with the recovery file: it gives no office, and the history says how they got in.
 */
export const recoveryActor = (person: { id: string; email: string }): Actor => ({ ...personActor(person, null, null), kind: 'recovery-file' })

/**
 * The sign-in migration is named in the migrations table, and read from there: never guessed from an error.
 * Pending: the tables do not exist yet, so nobody can be Administrator, and the update that installs them must be possible.
 * Applied: only a query that succeeds and finds nobody counts as "no Administrator". Anything else, an error included, refuses.
 */
export async function pilotMayAdminister(): Promise<boolean> {
  const name = (await releaseMigrations()).find((n) => n.endsWith('_sign_in'))
  if (!name) return false
  // Pending means the sign-in tables are not there. An emptied or missing migrations table with the tables in place is damage, not "pending".
  if (!(await applied()).includes(name)) return !(await tableExists('office_assignments'))
  return (await (await entityManager()).count(OfficeAssignment, { officeId: ADMIN_OFFICE_ID, activeMarker: 1 })) === 0
}

/**
 * What a person holds right now, and what each seat grants: the fixed floor (the Administrator's holder) and the rows of office_permissions.
 * Read for every request, so an ended assignment or a changed permission acts at once. Until the migration of the bodies is applied (an update not yet pressed) the scope
 * of an office cannot be read: each is then the lodge's, so that the Administrator can still reach the page that applies it. `em` may be a transaction's, but only after
 * that migration (a failed query ends a PostgreSQL transaction).
 * `body` is the scope of the seat's office: its body, or 'installation' for the Administrator's.
 * `open` is false for a seat of a closed body: it grants nothing (permissions is empty) and the person does not hold the office for any purpose.
 */
export type Holding = { officeId: string; capacity: Capacity; body: Scope; open: boolean; permissions: Permission[] }
/** Every active seat the person holds, with what it grants, read from the database each time. `lockMode` takes shared locks, for a read inside a transaction after the office lock. */
export async function holdings(em: EntityManager, userId: string, lockMode?: LockMode.PESSIMISTIC_READ): Promise<Holding[]> {
  const options = lockMode ? { lockMode, refresh: true } : {}
  let seats: { officeId: string; capacity: Capacity }[], rows: OfficePermission[] = [], scopes = new Map<string, Scope>()
  try {
    seats = (await em.find(OfficeAssignment, { userId, activeMarker: 1 }, { fields: ['officeId', 'capacity'], ...options })).map((a) => ({ officeId: a.officeId, capacity: a.capacity as Capacity }))
    if (seats.length) {
      const ids = [...new Set(seats.map((s) => s.officeId))]
      rows = await em.find(OfficePermission, { officeId: { $in: ids } }, options)
      try { scopes = await scopesOf(em, ids) } catch (error) {
        // After an update and before the migration of the bodies is applied, the column is not there: every office is the lodge's and the Administrator's is known by its id, so the
        // update screens can be reached. The seats, capacities and permissions are the real ones. With the column in place an error is an error.
        if (await columnExists('offices', 'body')) throw error
      }
    }
  } catch (error) {
    // Before the offices migration the seats have no capacity and there are no permissions: every seat is a holder's, and the fixed floor gives the Administrator the update screens.
    if (await tableExists('office_permissions')) throw error
    seats = (await em.find(OfficeAssignment, { userId, activeMarker: 1 }, { fields: ['officeId'] })).map((a) => ({ officeId: a.officeId, capacity: 'holder' as const }))
  }
  // An office the read did not find (a copy made by hand) is the lodge's: it can only be less than the Administrator's, which is known by its id.
  // A closed body gives no right: if the open bodies cannot be read, only the Administrator's seat counts.
  const open: readonly string[] = seats.length ? await openBodies(em).catch(() => []) : []
  return seats.map(({ officeId, capacity }) => {
    const body: Scope = officeId === ADMIN_OFFICE_ID ? 'installation' : (scopes.get(officeId) ?? 'lodge')
    const live = body === 'installation' || open.includes(body)
    return {
      officeId, capacity, body, open: live,
      permissions: live ? [...new Set([...fixedPermissions(officeId, capacity), ...rows.filter((r) => r.officeId === officeId && r.capacity === capacity).map((r) => r.permission).filter(isPermission)])] : [],
    }
  })
}

/**
 * What the seats grant in a scope, given the bodies that are open NOW (permissions.ts, heldIn, has the rule). An error in reading them is an error, never a yes.
 */
export const heldHere = async (em: EntityManager, holds: readonly Holding[], scope: RecordScope): Promise<Set<Permission>> => heldIn(holds, scope, await openBodies(em))

// The seat that grants the permission in the scope, and so is named in the history: the Administrator's when it grants, else the first by office id, always the same
// for the same seats. An installation permission never looks at bodies here: any seat that grants it will do (a closed body's seat grants nothing already), so the update screen opens through the Administrator's seat.
async function seatFor(em: EntityManager, holds: Holding[], permission: Permission, scope: RecordScope | undefined): Promise<Holding | undefined> {
  const grants = holds.filter((h) => h.permissions.includes(permission)).sort((a, b) => Number(b.body === 'installation') - Number(a.body === 'installation') || a.officeId.localeCompare(b.officeId))
  if (isInstallationPermission(permission)) return grants[0]
  if (!scope || !(await heldHere(em, holds, scope)).has(permission)) return undefined
  return grants.find((h) => h.body === 'installation') ?? grants.find((h) => (scope === 'lodge' || scope === 'chapter' ? h.body === scope : true))
}

async function viaSession(permission: Permission, scope?: RecordScope): Promise<Actor | null> {
  const person = await currentPerson()
  if (!person) return null
  const em = await entityManager()
  const found = await seatFor(em, await holdings(em, person.id), permission, scope)
  if (!found) return null
  const office = await em.findOne(Office, { id: found.officeId }, { fields: ['name'] })
  return personActor(person, found.officeId, office?.name ?? ADMIN_OFFICE_NAME)
}

const attempt = async <T>(work: () => Promise<T>): Promise<T | null> => {
  try { return await work() } catch (error) { console.error('Permission check failed:', (error as { code?: string }).code ?? (error as Error).name); return null }
}

/**
 * The guard that every service calls first. Returns the Actor (the person and the seat that grants it) or throws FORBIDDEN.
 * `scope` names the body; an installation permission takes none. The pilot secret passes only while nobody is the Administrator. A database failure refuses, never allows.
 */
export async function requirePermission<P extends Permission>(permission: P, ...scope: ScopeArgs<P>): Promise<Actor> {
  const person = await attempt(() => viaSession(permission, scope[0]))
  if (person) return person
  if ((await pilotSecretValid()) && (await attempt(pilotMayAdminister))) return pilotActor
  throw forbidden()
}

/**
 * For a record the caller named by its id: the scope came from reading the record (or is 'any' when there is none). Refused for the body of the record, the person
 * who holds the permission somewhere else is told NOT_FOUND, exactly as for an id that does not exist, so nothing is learnt about the other body's records.
 */
export async function requireForRecord(permission: BodyPermission, scope: RecordScope): Promise<Actor> {
  try { return await requirePermission(permission, scope) } catch (error) {
    if ((error as Error).message === 'FORBIDDEN' && scope !== 'any' && (await personMay(permission, 'any'))) throw Object.assign(new Error('NOT_FOUND'), { code: 'NOT_FOUND' })
    throw error
  }
}

/**
 * The host checks (pilot page, test row, test email, restart, redirect probe, report, stream, after, jobs of the pilot's own kinds).
 * They read nothing of the lodge's and change nothing of it, so they keep working after the first Administrator exists.
 */
export async function requirePilot(): Promise<void> {
  if (!(await pilotSecretValid())) throw forbidden()
}
/** True when the pilot secret is valid. Host checks only: never a person and never an office. */
export const pilotPermitted = () => pilotSecretValid()

/**
 * Whether the signed-in person themself holds an office that grants it (never the pilot secret): for the sign-in page.
 */
export const personMay = async <P extends Permission>(permission: P, ...scope: ScopeArgs<P>): Promise<boolean> => !!(await attempt(() => viaSession(permission, scope[0])))

/**
 * For pages: refusal is an answer, anything else is a real failure.
 */
export async function allowed<P extends Permission>(permission: P, ...scope: ScopeArgs<P>): Promise<boolean> {
  try { await requirePermission(permission, ...scope); return true } catch (error) {
    if ((error as Error).message === 'FORBIDDEN') return false
    throw error
  }
}

/**
 * For a page that asks about no body in particular (the sign-in page, "has anyone set this up", the home page's first line): does the person hold it in ANY open body?
 * For what is shown, never for what is allowed: no service uses these.
 */
export const personMayAnywhere = async (permission: BodyPermission): Promise<boolean> => (await Promise.all(BODIES.map((body) => personMay(permission, body)))).some(Boolean)
/** As personMayAnywhere, but through requirePermission (so the pilot secret counts while nobody is the Administrator). For what is shown only. */
export const allowedAnywhere = async (permission: BodyPermission): Promise<boolean> => (await Promise.all(BODIES.map((body) => allowed(permission, body)))).some(Boolean)

/**
 * The permission, held through an active assignment in THAT office (docs/office-and-handover-model.md: tasks and the workspace belong to the office).
 * The same permission through another office does not count, and the Administrator office is no exception: its holder has every permission in the
 * Administrator office only. What an Administrator may do in an office they do not hold is what offices.manage, offices.view and audit.view say,
 * through their own guards, and nothing more: no tasks. They are not walled off: an Administrator may give themselves a seat in the office and the
 * permission (offices.manage), and both are recorded in the history and are seen by the office's holders. It is never implied (docs/authentication-and-permissions.md:
 * "Administrator does not mean sees everything").
 * A person only: the pilot secret never passes. Read from the database on every call, so a holder who has just been replaced is refused at once.
 */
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

/**
 * The signed-in person, and nothing else: no office needed. `fresh` also needs a sign-in within the last 15 minutes (SIGN_IN_AGAIN, as for the first Administrator).
 * The pilot secret is never a person. Used for what belongs to the person themself: accepting an invitation, their own notices.
 */
export async function requireSession(fresh = false): Promise<Person> {
  const person = await attempt(() => currentPerson())
  if (!person) throw forbidden()
  return fresh ? requireRecentCode(person) : person
}

/**
 * The signed-in person holds, right now, an active assignment in this office (holder or deputy). Read from the database on every call, never from the session.
 */
export async function requireHolder(officeId: string): Promise<Actor> {
  const person = await attempt(() => currentPerson())
  const found = person && (await attempt(async () => (await holdings(await entityManager(), person.id)).find((h) => h.officeId === officeId && h.open)))
  if (!person || !found) throw forbidden()
  const office = await (await entityManager()).findOne(Office, { id: officeId }, { fields: ['name'] })
  return personActor(person, officeId, office?.name ?? ADMIN_OFFICE_NAME)
}
