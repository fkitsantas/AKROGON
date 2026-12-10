import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import type { Handlers } from '../../platform/jobs'
import { noticeHandlers } from '../notices/jobs'
import { InstallationPlan } from '../installation/entities'
import { Invitation, Notice, OfficeAssignment, OfficeTransfer, TransferApproval, TransferGroup } from '../offices/entities'
import { openBodies, scopeOfOffice } from '../offices/bodies'
import type { Body } from '../offices/permissions'
import { heldHere, holdings, scheduleActor } from '../offices/guard'
import { completeTransfers, finishPlan } from './complete'
import { afterInstallation } from '../installation/apply'
import { mailHandlers } from '../installation/mail'
import { LATE_MS, lateOne } from '../installation/meeting'
import { inviteHandlers } from './invite'
import { summonsHandlers } from '../meetings/summons-mail'
import { dateCame, refuse } from './policy'
import { change, lockTransfer, managersOf, nameOf, notify, transferEntry } from './service'

// What the tick does for handovers (docs/office-and-handover-model.md: "Scheduled transfer and late cron"). It only makes true what the data already
// says: nothing here is the authority for anything. The invitation's expiry is decided by its own row (accepting tests expires_at), so a late tick
// changes only a label. A completion by date is the same function as "Complete now", run with the schedule as actor: it checks the approvals and
// the acceptance again inside its transaction, and a refusal leaves everything as it was.
/** What the tick found, as ids: invitations to expire, handovers and Installations to complete, handovers stalled (the starter lost the right), plans to finish and late Installations to tell of. */
export type Due = { expire: string[]; single: string[]; groups: string[]; stalled: string[]; plans: string[]; late: string[] }

// Does the person who started it still manage handovers, in the body of the office? (The schedule completes nothing otherwise.)
const starterManages = async (em: EntityManager, t: OfficeTransfer) => (await heldHere(em, await holdings(em, t.createdBy), await scopeOfOffice(t.officeId, em))).has('transfers.manage')
const alreadyTold = async (em: EntityManager, id: string) => (await em.count(Notice, { kind: 'transfer.stalled', recordId: id })) > 0
async function ready(em: EntityManager, t: OfficeTransfer): Promise<boolean> {
  const scope = await scopeOfOffice(t.officeId, em) // a handover of a closed body is held: nothing is completed, nobody is told, until the body is open again
  if (scope !== 'installation' && !(await openBodies(em)).includes(scope)) return false
  if ((t.status !== 'accepted' && t.status !== 'arranged') || t.heldAt) return false
  if (t.status === 'accepted') { // an arranged one has no acceptance and no approval
    if (!t.incomingUserId) return false
    if ((await em.find(TransferApproval, { transferId: t.id })).some((a) => a.decision !== 'approved')) return false
  }
  const seatRow = { officeId: t.officeId, capacity: t.capacity, seat: t.seat, activeMarker: 1 }
  if (!t.outgoingAssignmentId) return (await em.count(OfficeAssignment, seatRow)) === 0
  if ((await em.count(OfficeAssignment, { id: t.outgoingAssignmentId, activeMarker: 1 })) === 1) return true
  // The elect route: a holder who was ended after the handover was arranged leaves a vacant seat, which the new person takes (complete.ts); somebody else in it is not ready.
  return t.route === 'installation' && (await em.count(OfficeAssignment, seatRow)) === 0
}

/** Reads what the tick has to do and lists the ids by kind. A handover that cannot be completed now (the holder changed, an approval missing) is not listed, so it does not fill the queue every minute. Read only. */
export async function findDue(em: EntityManager): Promise<Due> {
  const now = new Date()
  const due: Due = { expire: [], single: [], groups: [], stalled: [], plans: [], late: [] }
  for (const t of await em.find(OfficeTransfer, { status: 'invited', heldAt: null })) {
    // Only when an invitation was made for the current send and none of its links can be used any more. A send that is still queued has no row yet.
    const rows = await em.find(Invitation, { purpose: 'office_transfer', subjectId: t.id })
    const current = rows.filter((i) => t.invitationRequestedAt && i.createdAt.getTime() >= t.invitationRequestedAt.getTime())
    if (current.length && !rows.some((i) => !i.usedAt && i.expiresAt.getTime() > now.getTime()) && !rows.some((i) => i.usedAt)) due.expire.push(t.id)
  }
  for (const t of await em.find(OfficeTransfer, { status: 'accepted', heldAt: null, groupId: null })) {
    if ((!t.effectiveAt || t.effectiveAt.getTime() <= now.getTime()) && (await ready(em, t))) {
      if (await starterManages(em, t)) due.single.push(t.id)
      else if (!(await alreadyTold(em, t.id))) due.stalled.push(t.id)
    }
  }
  for (const g of await em.find(TransferGroup, { status: 'open', effectiveAt: { $ne: null } })) {
    if (!dateCame(g.effectiveAt, now)) continue
    const members = await em.find(OfficeTransfer, { groupId: g.id, openMarker: 1 })
    if (members.length && (await Promise.all(members.map((m) => ready(em, m)))).every(Boolean)) {
      const elect = members.some((m) => m.route === 'installation') // no starter to check: the plan's record is the authority (complete.ts)
      if (elect && !(await em.count(InstallationPlan, { groupId: g.id, state: 'confirmed' }))) continue
      const stuck: OfficeTransfer[] = []
      if (!elect) for (const m of members) if (!(await starterManages(em, m))) stuck.push(m)
      if (!stuck.length) due.groups.push(g.id)
      else for (const m of stuck) if (!(await alreadyTold(em, m.id))) due.stalled.push(m.id)
    }
  }
  const open = await openBodies(em)
  for (const plan of await em.find(InstallationPlan, { state: 'confirmed', groupId: null, effectiveAt: { $ne: null } })) if (dateCame(plan.effectiveAt, now) && open.includes(plan.body as Body)) due.plans.push(plan.id)
  // A confirmed Installation an hour past its time that has not taken effect: told once (meeting.ts). Found after the others, which are run first, so only one that is stuck is late.
  for (const plan of await em.find(InstallationPlan, { state: 'confirmed', effectiveAt: { $ne: null, $lte: new Date(now.getTime() - LATE_MS) } })) if (open.includes(plan.body as Body) && !(await em.count(Notice, { kind: 'installation.late', recordId: plan.id }))) due.late.push(plan.id)
  return due
}
/** The cheap question: is there anything to do? The tick makes a job only when there is. */
export async function transfersDue(): Promise<boolean> {
  const due = await findDue(await entityManager())
  return !!(due.expire.length || due.single.length || due.groups.length || due.stalled.length || due.plans.length || due.late.length)
}

// Row 7: invited to expired, by the system.
async function expireOne(id: string) {
  await change(scheduleActor, async (em) => {
    const t = await lockTransfer(em, id)
    if (t.status !== 'invited' || t.heldAt) throw refuse('CHANGED')
    const rows = await em.find(Invitation, { purpose: 'office_transfer', subjectId: t.id })
    const now = Date.now()
    const current = rows.some((i) => t.invitationRequestedAt && i.createdAt.getTime() >= t.invitationRequestedAt.getTime())
    if (!current || rows.some((i) => i.usedAt || (!i.usedAt && i.expiresAt.getTime() > now))) throw refuse('CHANGED')
    if ((await em.nativeUpdate(OfficeTransfer, { id: t.id, status: 'invited', heldAt: null }, { status: 'expired', updatedAt: new Date() })) !== 1) throw refuse('CHANGED')
    await notify(em, 'transfer.expired', [t.createdBy], t, await nameOf(em, t.officeId))
    return { result: null, entry: transferEntry('transfer.expired', t, { status: { from: 'invited', to: 'expired' } }) }
  })
}

// The managers are told once that a handover waits for a person (the starter lost the permission); nothing else changes.
async function stallOne(id: string) {
  await change(scheduleActor, async (em) => {
    const t = await lockTransfer(em, id)
    if (t.status !== 'accepted' || t.heldAt || (await starterManages(em, t)) || (await alreadyTold(em, id))) throw refuse('CHANGED')
    await notify(em, 'transfer.stalled', await managersOf(em, await scopeOfOffice(t.officeId, em)), t, await nameOf(em, t.officeId))
    return { result: null, entry: transferEntry('transfer.stalled', t) }
  })
}

const log = (what: string, error: unknown) => console.error(`${what} failed:`, (error as { code?: string }).code ?? (error as Error).name)
const by = { actor: scheduleActor, userId: null, sessionId: null }
// Safe to run twice: every step is a conditional update, or a completion that refuses when it is done. One failing leaves the others, and the next tick tries again.
const due = {
  repeatable: true,
  run: async () => {
    const found = await findDue(await entityManager())
    for (const id of found.stalled) await stallOne(id).catch((error) => log('Telling the managers', error))
    for (const id of found.expire) await expireOne(id).catch((error) => log('Expiring an invitation', error))
    for (const id of found.single) await completeTransfers({ transferId: id }, by, { ignoreDate: false }).catch((error) => log('A scheduled handover', error))
    for (const id of found.plans) await finishPlan(id, by, { ignoreDate: false, after: afterInstallation }).catch((error) => log('A scheduled plan', error))
    for (const id of found.groups) await completeTransfers({ groupId: id }, by, { ignoreDate: false, after: afterInstallation }).catch((error) => log('A scheduled Installation', error))
    for (const id of found.late) await lateOne(id).catch((error) => log('Telling of a late Installation', error)) // refuses (CHANGED) when the completions above took effect
  },
}
/** The job handlers for handovers: invitations, notices, Installation and summons mail, and 'transfers.due', the tick's work. */
export const transferHandlers: Handlers = { ...inviteHandlers, ...noticeHandlers, ...mailHandlers, ...summonsHandlers, 'transfers.due': due }
