import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { OfficeAssignment } from '../offices/entities'
import { forbidden, heldHere, holdings } from '../offices/guard'
import { ADMIN_OFFICE_ID, type Body } from '../offices/permissions'
import { Office } from '../offices/entities'
import { dateCame, refuse } from '../transfers/policy'
import { InstallationChair, type InstallationPlan } from './entities'

// Who may act on the Master Elect's plan, written once (docs/research/plan-calendar-and-master-elect.md, sections 3 and 4). No import of the transfers service or of
// completion: both import this file.
/** The chairs a body elects each year: the Master in a lodge, the three Principals in a chapter. */
export const CHAIRS: Record<Body, readonly string[]> = { lodge: ['master'], chapter: ['first-principal', 'second-principal', 'third-principal'] }
/** The head office of each body, found by its role and never by its name. */
export const HEAD: Record<Body, string> = { lodge: 'master', chapter: 'first-principal' }

const heldNow = (em: EntityManager, officeId: string) => em.count(OfficeAssignment, { officeId, capacity: 'holder', activeMarker: 1 })

/** The Secretary's role in each body (Scribe E. in a chapter), who may also set the Elect. */
export const SECRETARY: Record<Body, string> = { lodge: 'secretary', chapter: 'scribe-e' }
/** The body's Secretary office that is not archived, or null. The caller locks it. */
export const secretaryOf = (em: EntityManager, body: Body) => em.findOne(Office, { body, role: SECRETARY[body], archivedAt: null }, { orderBy: { id: 'asc' } })
/**
 * The Elect is set by either of the two officers who hold installation.elect by default: the Master (First Principal) or the Secretary (Scribe E.), owner's decision of 9 December 2026.
 * The Administrator office alone may set it only while BOTH of those seats are empty (a death), with a reason. Called after the locks (the Secretary's office is locked by the caller,
 * secretaryOf). Returns whether it was one of the lodge's officers (true) or the Administrator with a reason (false).
 */
export async function mayElectNow(em: EntityManager, userId: string, body: Body, headId: string, reason: string | null): Promise<boolean> {
  const holds = await holdings(em, userId, LockMode.PESSIMISTIC_READ)
  if (!(await heldHere(em, holds, body)).has('installation.elect')) throw forbidden()
  if (holds.some((h) => h.open && h.body === body && h.officeId !== ADMIN_OFFICE_ID && h.permissions.includes('installation.elect'))) return true // an officer of the body who holds the right
  const secretary = await secretaryOf(em, body)
  if ((await heldNow(em, headId)) || (secretary && (await heldNow(em, secretary.id)))) throw refuse('HEAD_HOLDS') // the Administrator, while the Master or the Secretary holds the seat
  if (!reason) throw refuse('BAD_INPUT')
  return false
}

/**
 * The narrow right to arrange the officers (the plan must be the locked, fresh row). It is the head chair's Elect (the Master Elect; the First Principal Elect), while the plan is open,
 * and it gives nothing else. With no Elect recorded for the head chair: the Master or the Secretary (a holder of installation.elect through an office of the body that is not the
 * Administrator's) may, with a reason; the Administrator office alone only while BOTH of their seats are empty, with a reason (owner's decision of 9 December 2026, #119). Returns who acted, 'elect' or 'admin'.
 */
export async function mayArrange(em: EntityManager, plan: InstallationPlan, userId: string, reason: string | null): Promise<'elect' | 'admin'> {
  if (plan.openMarker !== 1) throw forbidden()
  const body = plan.body as Body
  const head = await em.findOne(Office, { body, role: HEAD[body], archivedAt: null })
  if (!head) throw forbidden()
  const chair = await em.findOne(InstallationChair, { planId: plan.id, officeId: head.id }, { lockMode: LockMode.PESSIMISTIC_READ, refresh: true })
  if (chair) { if (chair.electUserId === userId) return 'elect'; throw forbidden() }
  const holds = await holdings(em, userId, LockMode.PESSIMISTIC_READ)
  if (!(await heldHere(em, holds, body)).has('installation.elect')) throw forbidden()
  if (!holds.some((h) => h.open && h.body === body && h.officeId !== ADMIN_OFFICE_ID && h.permissions.includes('installation.elect'))) { // the Administrator office alone
    const secretary = await secretaryOf(em, body)
    if ((await heldNow(em, head.id)) || (secretary && (await heldNow(em, secretary.id)))) throw forbidden()
  }
  if (!reason) throw refuse('BAD_INPUT')
  return 'admin'
}

/**
 * "Complete all now" for an Installation of the Master Elect: a manager of handovers of the body, or the Elect once the date has come (or the meeting is held: later).
 */
export async function mayCompleteNow(em: EntityManager, userId: string, plan: InstallationPlan, now: Date): Promise<void> {
  if ((await heldHere(em, await holdings(em, userId, LockMode.PESSIMISTIC_READ), plan.body as Body)).has('transfers.manage')) return
  if (dateCame(plan.effectiveAt, now) && (await mayArrange(em, plan, userId, null).catch(() => null)) === 'elect') return
  throw forbidden()
}
