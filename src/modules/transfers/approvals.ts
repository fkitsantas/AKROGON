import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import type { Entry } from '../audit/service'
import type { Person } from '../auth/session'
import { OfficeAssignment, OfficeTransfer, TransferApproval } from '../offices/entities'
import { openBodies, scopeOfOffice } from '../offices/bodies'
import { forbidden, holdings, requireHolder, requireSession } from '../offices/guard'
import { ADMIN_OFFICE_ID } from '../offices/permissions'
import { NOT_COVERED, holdsEvery, seatNeeds, standsBehind } from './cover'
import { REASON_MAX, refuse, text, uuid } from './policy'
import { change, expireInvitations, holdersOf, lockTransfer, nameOf, notify, outgoingUser, queueInvite, transferEntry } from './service'

// Approvals (docs/office-and-handover-model.md, step 3; transitions 3, 4 and 11 of the specification). Approving is not a permission string: it is holding
// the office the policy names (or being the outgoing holder, for the holder's row), and the service checks that itself, after the lock.
// The person who started the handover, and the person it is for, may not give an approval. One exception, written in the history as soleApprover:
// the starter holds the required office and nobody else does, so a one-person lodge is not stuck.
const DECIDING = ['awaiting_approval', 'invited', 'expired', 'accepted']
const shared = { lockMode: LockMode.PESSIMISTIC_READ, refresh: true } as const

// Returns true when the starter is the sole approver. Throws SELF_APPROVAL when the person is the incoming one, or the starter with others able to approve.
async function selfRule(em: EntityManager, t: OfficeTransfer, person: Person, decidingOfficeId: string): Promise<boolean> {
  if (person.id === t.incomingUserId || person.email === t.incomingEmail) throw refuse('SELF_APPROVAL')
  if (person.id !== t.createdBy) return false
  const others = await em.find(OfficeAssignment, { officeId: decidingOfficeId, capacity: 'holder', activeMarker: 1, userId: { $ne: person.id } }, shared)
  if (others.length) throw refuse('SELF_APPROVAL')
  return true
}

// After a decision that approved: when it was the last one, the invitation goes out (transition 3). Rows are read with a lock, in the same transaction.
async function afterApproval(em: EntityManager, t: OfficeTransfer, officeName: string | null, entries: Entry[]) {
  if (t.status !== 'awaiting_approval') return
  const rows = await em.find(TransferApproval, { transferId: t.id }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
  if (!rows.every((r) => r.decision === 'approved')) return
  // The seat rule, under the locks and with this decision counted: refused here, the decision is not recorded and another holder may decide.
  if (!(await standsBehind(em, t, rows))) {
    // Not covered any more (the starter lost an office, or the seat gained permissions): the decision stays, and the Administrator's approval is asked for,
    // so the handover can still be finished. When the Administrator's row is already there and does not cover it, there is nothing more to add.
    if (rows.some((r) => r.requiredOfficeId === ADMIN_OFFICE_ID)) throw refuse('NOT_READY', [{ transferId: t.id, office: officeName ?? '', reason: NOT_COVERED }])
    em.create(TransferApproval, { transferId: t.id, requiredOfficeId: ADMIN_OFFICE_ID, decidedBy: null, decidedOffice: null, decision: null, replaced: false, reason: null, decidedAt: null })
    await em.flush()
    entries.push(transferEntry('transfer.approval.added', t, { office: { from: null, to: 'Administrator' } }))
    await notify(em, 'approval.requested', await holdersOf(em, ADMIN_OFFICE_ID), t, officeName)
    return
  }
  const now = new Date(), seq = t.invitationSeq + 1
  if ((await em.nativeUpdate(OfficeTransfer, { id: t.id, status: 'awaiting_approval', heldAt: null }, { status: 'invited', invitationSeq: seq, invitationRequestedAt: now, updatedAt: now })) !== 1) throw refuse('CHANGED')
  await queueInvite(em, t, seq)
  entries.push(transferEntry('transfer.approved', t, { status: { from: 'awaiting_approval', to: 'invited' } }), transferEntry('transfer.invitation.queued', t, { sequence: { from: t.invitationSeq, to: seq } }))
  await notify(em, 'transfer.approved', [t.createdBy], t, officeName)
}

// SAME_PERSON, in words for the screen. The refusal says what is possible, so the handover is not stuck without a word.
const SAME_PERSON_WORDS = 'One person cannot give two approvals of the same handover. Another Administrator can replace the holder\'s approval, or the handover can be cancelled and an Administrator who may manage offices can change the seat directly (the history records that).'

// One person does not give two approvals of one handover, unless nobody else holds the office of this row: then it is recorded as the sole one.
async function onePerson(em: EntityManager, t: OfficeTransfer, person: Person, requiredOfficeId: string): Promise<boolean> {
  const done = await em.find(TransferApproval, { transferId: t.id, decidedBy: person.id, decision: { $ne: null } }, shared)
  if (!done.length) return false
  // A replacement counts for good, in either order: whoever stood in for the holder gives no other approval, sole holder or not.
  if (done.some((r) => r.replaced) || (await em.find(OfficeAssignment, { officeId: requiredOfficeId, capacity: 'holder', activeMarker: 1, userId: { $ne: person.id } }, shared)).length) throw refuse('SAME_PERSON', SAME_PERSON_WORDS)
  return true
}

async function decide(verb: 'approved' | 'refused', id: unknown, requiredOffice: unknown, reasonValue: unknown): Promise<'approved' | 'refused'> {
  const transferId = uuid(id), requiredOfficeId = uuid(requiredOffice)
  const reason = verb === 'refused' ? text(reasonValue, REASON_MAX, true) : null
  const actor = await requireHolder(requiredOfficeId)
  const person = await requireSession(true)
  return change(actor, async (em) => {
    const t = await lockTransfer(em, transferId)
    const mine = await em.find(OfficeAssignment, { userId: person.id, officeId: requiredOfficeId, capacity: 'holder', activeMarker: 1 }, shared)
    if (!mine.length) throw forbidden()
    // The office that approves is of the handover's own body, or the Administrator's: a chapter handover is never decided by a lodge office.
    const [of, by] = [await scopeOfOffice(t.officeId, em), await scopeOfOffice(requiredOfficeId, em)]
    if (of !== 'installation' && by !== 'installation' && of !== by) throw refuse('NOT_FOUND') // another body's handover does not exist for this person
    const open = await openBodies(em)
    if ([of, by].some((scope) => scope !== 'installation' && !(open as readonly string[]).includes(scope))) throw refuse('CHANGED') // a closed body decides nothing
    if (!DECIDING.includes(t.status) || t.heldAt) throw refuse('CHANGED')
    const row = await em.findOne(TransferApproval, { transferId, requiredOfficeId }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
    if (!row) throw refuse('NOT_FOUND')
    if (row.decision) throw refuse('CHANGED')
    // The holder's own row belongs to the outgoing holder and nobody else.
    if (requiredOfficeId === t.officeId && t.outgoingAssignmentId && !mine.some((a) => a.id === t.outgoingAssignmentId)) throw forbidden() // (a vacant seat has no such row: a holder of the office decides)
    const sole = (await selfRule(em, t, person, requiredOfficeId)) || (await onePerson(em, t, person, requiredOfficeId))
    const now = new Date()
    if ((await em.nativeUpdate(TransferApproval, { id: row.id, decision: null }, { decision: verb, decidedBy: person.id, decidedOffice: requiredOfficeId, decidedAt: now, reason })) !== 1) throw refuse('CHANGED')
    const name = await nameOf(em, t.officeId)
    const changes = { decision: { from: null, to: verb }, ...(sole ? { soleApprover: { from: null, to: true } } : {}) }
    const entries = [transferEntry(verb === 'approved' ? 'transfer.approval.given' : 'transfer.approval.refused', t, changes)]
    if (verb === 'approved') await afterApproval(em, t, name, entries)
    else {
      if ((await em.nativeUpdate(OfficeTransfer, { id: t.id, status: { $in: DECIDING }, heldAt: null }, { status: 'rejected', openMarker: null, updatedAt: now })) !== 1) throw refuse('CHANGED')
      await expireInvitations(em, t.id)
      entries.push(transferEntry('transfer.rejected', t, { status: { from: t.status, to: 'rejected' } }))
      await notify(em, 'transfer.rejected', [t.createdBy, await outgoingUser(em, t)], t, name)
    }
    return { result: verb, entry: entries }
  })
}
/**
 * Approves a handover for `requiredOfficeId`. The signed-in holder of that office (signed in within 15 minutes) decides; the checks are repeated after the lock.
 * Refuses SELF_APPROVAL, SAME_PERSON, CHANGED, NOT_FOUND, FORBIDDEN. The last approval sends the invitation, in the same transaction.
 */
export const approve = (transferId: unknown, requiredOfficeId: unknown) => decide('approved', transferId, requiredOfficeId, null) as Promise<'approved'>
/** Refuses a handover with a reason. The handover is rejected, its links die and the starter and the outgoing holder are told. */
export const refuseApproval = (transferId: unknown, requiredOfficeId: unknown, reason: unknown) => decide('refused', transferId, requiredOfficeId, reason) as Promise<'refused'>

/**
 * When the holder cannot act (docs: "Holder has died or cannot act"): ONLY an active holder of the Administrator office who has offices.manage (they could end the
 * seat in the offices service anyway) gives the holder's approval, with a reason, and the history says so under the office they acted in. The outgoing holder is
 * told at once. The starter, the new person and anybody who already gave another approval of this handover cannot do it, and no sole-holder exception applies.
 */
export async function replaceHolderApproval(id: unknown, reasonValue: unknown): Promise<'approved'> {
  const transferId = uuid(id)
  const reason = text(reasonValue, REASON_MAX, true)
  const actor = await requireHolder(ADMIN_OFFICE_ID)
  const person = await requireSession(true)
  return change(actor, async (em) => {
    const t = await lockTransfer(em, transferId)
    const held = await holdings(em, person.id, LockMode.PESSIMISTIC_READ)
    if (!held.some((h) => h.officeId === ADMIN_OFFICE_ID && h.capacity === 'holder' && h.permissions.includes('offices.manage'))) throw forbidden()
    if (!DECIDING.includes(t.status) || t.heldAt) throw refuse('CHANGED')
    const row = await em.findOne(TransferApproval, { transferId, requiredOfficeId: t.officeId }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
    if (!row) throw refuse('NOT_FOUND')
    if (row.decision) throw refuse('CHANGED')
    if (!t.outgoingAssignmentId) throw refuse('NOT_FOUND') // a vacant seat has no holder's approval to replace
    if (person.id === t.createdBy || person.id === t.incomingUserId || person.email === t.incomingEmail) throw refuse('SELF_APPROVAL')
    if ((await em.count(TransferApproval, { transferId, decidedBy: person.id, decision: { $ne: null } })) > 0) throw refuse('SAME_PERSON', SAME_PERSON_WORDS)
    if (!(await holdsEvery(em, person.id, await seatNeeds(em, t.officeId, t.capacity), await scopeOfOffice(t.officeId, em)))) throw refuse('NOT_GRANTABLE') // whoever stands in for the holder holds every permission of the seat
    const now = new Date()
    if ((await em.nativeUpdate(TransferApproval, { id: row.id, decision: null }, { decision: 'approved', decidedBy: person.id, decidedOffice: ADMIN_OFFICE_ID, decidedAt: now, replaced: true, reason })) !== 1) throw refuse('CHANGED')
    const name = await nameOf(em, t.officeId)
    const entries = [transferEntry('transfer.approval.replaced', t, { decision: { from: null, to: 'approved' }, replaced: { from: null, to: true }, actedIn: { from: null, to: actor.officeName ?? 'Administrator' }, reason: { from: null, to: reason } })]
    await notify(em, 'approval.replaced', [await outgoingUser(em, t)], t, name, { email: true })
    await afterApproval(em, t, name, entries)
    return { result: 'approved' as const, entry: entries }
  })
}
