import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import type { OfficeTransfer, TransferApproval } from '../offices/entities'
import { holdings } from '../offices/guard'
import { holdsAll, seatPermissions } from '../offices/service'
import type { Capacity, Permission } from '../offices/permissions'

// THE RULE OF THE SEAT: a seat is filled only by somebody who somebody else with every permission of that seat stands behind. The offices service says the
// same of an appointment ("you give only what you hold"); a handover must not be a way round it. Whoever stands behind a handover is the person who
// started it, the outgoing holder by their own approval, or any approver, and only while they hold every permission the seat has NOW. The function
// reads people's holdings with a shared lock and the seat's permissions as they are, so it is called under the locks, at the last approval and at
// completion. The one place that says what "covers" means; the policy and the checks use it and nothing else.
export const NOT_COVERED = 'Nobody who holds every permission of this seat stands behind it. An Administrator has to approve.'

export const seatNeeds = (em: EntityManager, officeId: string, capacity: string): Promise<Set<Permission>> => seatPermissions(em, officeId, capacity as Capacity)

// Does this person hold every one of these permissions, across all their offices (as the offices service counts them)?
export async function holdsEvery(em: EntityManager, userId: string | null | undefined, needs: Set<Permission>): Promise<boolean> {
  if (!userId) return false
  const held = new Set((await holdings(em, userId, LockMode.PESSIMISTIC_READ)).flatMap((h) => h.permissions))
  return holdsAll(held, needs)
}

// `approvals`: the rows as they stand now. The starter counts only while they still hold the permissions; the outgoing holder only through their own approval
// (a row that somebody else replaced counts as that somebody's).
export async function standsBehind(em: EntityManager, t: Pick<OfficeTransfer, 'officeId' | 'capacity' | 'createdBy'>, approvals: Pick<TransferApproval, 'decision' | 'decidedBy'>[]): Promise<boolean> {
  const needs = await seatNeeds(em, t.officeId, t.capacity)
  const people = new Set<string>([t.createdBy, ...approvals.filter((a) => a.decision === 'approved' && a.decidedBy).map((a) => a.decidedBy!)])
  for (const id of people) if (await holdsEvery(em, id, needs)) return true
  return false
}
