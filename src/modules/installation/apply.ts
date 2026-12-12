import 'server-only'
import { LockMode } from '@mikro-orm/core'
import type { Entry } from '../audit/service'
import { OfficeAssignment } from '../offices/entities'
import { addNotices } from '../notices/service'
import { endAssignmentRow, type After } from '../transfers/complete'
import { refuse } from '../transfers/policy'
import type { Body } from '../offices/permissions'
import { HEAD } from './right'
import { Office } from '../offices/entities'
import { InstallationChair, InstallationItem, InstallationPlan } from './entities'

/**
 * What completion of the Master Elect's plan does besides the handovers, in the same transaction (the `after` of complete.ts; the plan is already `done`): a seat that is
 * kept is renewed (a history entry, and the assignment is remembered to count the years), a seat that is left empty is ended, the chairs are told. Offices are changed only through
 * endAssignmentRow, the engine's own way. Passed by the tick, by "Complete all now" and by the Elect's button; for anything that is not an elect completion it does nothing.
 */
export const afterInstallation: After = async (em, ctx) => {
  if (!ctx.planId) return []
  const plan = await em.findOneOrFail(InstallationPlan, { id: ctx.planId }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
  const items = await em.find(InstallationItem, { planId: plan.id, outcome: { $in: ['kept', 'vacant'] } }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true, orderBy: { id: 'asc' } })
  if (items.some((i) => !ctx.locked.has(i.officeId))) throw refuse(ctx.group ? 'RESTART' : 'CHANGED') // an item changed after the offices were chosen for locking
  const entries: Entry[] = []
  for (const item of items) {
    const office = await em.findOneOrFail(Office, { id: item.officeId }, { fields: ['name'] })
    const holder = await em.findOne(OfficeAssignment, { officeId: item.officeId, capacity: 'holder', seat: item.seat, activeMarker: 1 }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
    if (!holder) continue // the holder went before the day: nothing to renew or to end
    if (item.outcome === 'kept') {
      const earlier = await em.count(InstallationItem, { officeId: item.officeId, outcome: 'kept', appliedAssignmentId: holder.id })
      await em.nativeUpdate(InstallationItem, { id: item.id }, { appliedAssignmentId: holder.id, updatedAt: ctx.now })
      entries.push({ action: 'office.assignment.renewed', recordType: 'office_assignment', recordId: holder.id, officeId: item.officeId, changes: { year: { from: earlier + 1, to: earlier + 2 }, office: { from: office.name, to: office.name } } })
    } else {
      const ended = await endAssignmentRow(em, holder.id, ctx.now, holder.userId)
      if (!ended) throw refuse('HOLDER_CHANGED')
      entries.push(...ended)
      entries.push({ action: 'office.assignment.ended', recordType: 'office_assignment', recordId: holder.id, officeId: item.officeId, changes: { person: { from: holder.userId, to: null }, office: { from: office.name, to: null }, reason: { from: null, to: 'installation' } } })
    }
  }
  // The chairs are told, in the app (no email: the day itself is the news).
  const head = await em.findOne(Office, { body: plan.body, role: HEAD[plan.body as Body], archivedAt: null }, { fields: ['id', 'name'] })
  const chairs = await em.find(InstallationChair, { planId: plan.id })
  if (head) await addNotices(em, chairs.map((c) => c.electUserId), { kind: 'installation.done', officeId: head.id, officeName: head.name, recordType: 'installation_plan', recordId: plan.id })
  return entries
}
