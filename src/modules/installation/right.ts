import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { OfficeAssignment } from '../offices/entities'
import { forbidden, heldHere, holdings } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { Office } from '../offices/entities'
import { dateCame, refuse } from '../transfers/policy'
import { InstallationChair, type InstallationPlan } from './entities'

// Who may act on the Master Elect's plan, written once (docs/research/plan-calendar-and-master-elect.md, sections 3 and 4). No import of the transfers service or of
// completion: both import this file.
export const CHAIRS: Record<Body, readonly string[]> = { lodge: ['master'], chapter: ['first-principal', 'second-principal', 'third-principal'] }
export const HEAD: Record<Body, string> = { lodge: 'master', chapter: 'first-principal' }

const heldNow = (em: EntityManager, officeId: string) => em.count(OfficeAssignment, { officeId, capacity: 'holder', activeMarker: 1 })

// The head sets the Elect; when the head's seat is empty (a death) whoever else holds installation.elect, an Administrator, may, with a reason; never while the head holds it.
// Called after the locks. Returns whether the person is the head.
export async function mayElectNow(em: EntityManager, userId: string, body: Body, headId: string, reason: string | null): Promise<boolean> {
  if (!(await heldHere(em, await holdings(em, userId, LockMode.PESSIMISTIC_READ), body)).has('installation.elect')) throw forbidden()
  if (await em.count(OfficeAssignment, { officeId: headId, userId, capacity: 'holder', activeMarker: 1 })) return true
  if (await heldNow(em, headId)) throw refuse('HEAD_HOLDS')
  if (!reason) throw refuse('BAD_INPUT')
  return false
}

// The narrow right to arrange the officers (the plan must be the locked, fresh row). It is the head chair's Elect (the Master Elect; the First Principal Elect), while the plan is open,
// and it gives nothing else. Nobody else, except that a holder of installation.elect may, with a reason, when no Elect has been recorded for the head chair and the head's seat is empty:
// the same condition as setting the Elect (an owner question: is that what "the Master Elect's place is empty" means?). Returns who acted, 'elect' or 'admin'.
export async function mayArrange(em: EntityManager, plan: InstallationPlan, userId: string, reason: string | null): Promise<'elect' | 'admin'> {
  if (plan.openMarker !== 1) throw forbidden()
  const body = plan.body as Body
  const head = await em.findOne(Office, { body, role: HEAD[body], archivedAt: null })
  if (!head) throw forbidden()
  const chair = await em.findOne(InstallationChair, { planId: plan.id, officeId: head.id }, { lockMode: LockMode.PESSIMISTIC_READ, refresh: true })
  if (chair) { if (chair.electUserId === userId) return 'elect'; throw forbidden() }
  if (!(await heldHere(em, await holdings(em, userId, LockMode.PESSIMISTIC_READ), body)).has('installation.elect') || (await heldNow(em, head.id))) throw forbidden()
  if (!reason) throw refuse('BAD_INPUT')
  return 'admin'
}

// "Complete all now" for an Installation of the Master Elect: a manager of handovers of the body, or the Elect once the date has come (or the meeting is held: later).
export async function mayCompleteNow(em: EntityManager, userId: string, plan: InstallationPlan, now: Date): Promise<void> {
  if ((await heldHere(em, await holdings(em, userId, LockMode.PESSIMISTIC_READ), plan.body as Body)).has('transfers.manage')) return
  if (dateCame(plan.effectiveAt, now) && (await mayArrange(em, plan, userId, null).catch(() => null)) === 'elect') return
  throw forbidden()
}
