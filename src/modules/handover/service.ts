import 'server-only'
import { LockMode } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import { HandoverItem, OfficeAssignment } from '../offices/entities'
import { scopeOfOffice } from '../offices/bodies'
import { forbidden, heldHere, holdings, personActor, requireSession } from '../offices/guard'
import { NOTE_MAX, isOpen, refuse, text, uuid } from '../transfers/policy'
import { change, lockTransfer, manager, mayNow, officeOfTransfer, scopeOfTransfer } from '../transfers/service'

// The handover checklist (docs/office-and-handover-model.md). It NEVER delays the transfer of access: completion does not look at it. "Finished" is
// derived: every required item is done, or its risk was accepted by name. Who may tick is decided here, after the lock, and not by the page:
// the outgoing holder while the handover is open, the incoming holder once it is complete, and anybody who manages handovers at any time.
const shared = { lockMode: LockMode.PESSIMISTIC_READ, refresh: true } as const
const ofItem = async (id: string) => {
  const item = await (await entityManager()).findOne(HandoverItem, { id }, { fields: ['transferId'] })
  if (!item) throw refuse('NOT_FOUND')
  return item.transferId
}

// Asked before the item is read, in the scope of the handover it belongs to; an item that does not exist is asked of every body, and answered NOT_FOUND after.
const scopeOfItem = async (id: string) => {
  await requireSession()
  const item = await (await entityManager()).findOne(HandoverItem, { id }, { fields: ['transferId'] })
  return item ? scopeOfTransfer(item.transferId) : 'any'
}

// done: true ticks, false opens it again. Ticking an item already ticked, or opening one that is open, is CHANGED (someone else got there first).
export async function tickItem(itemValue: unknown, done: unknown, noteValue?: unknown): Promise<'done' | 'reopened'> {
  const itemId = uuid(itemValue)
  if (typeof done !== 'boolean') throw refuse('BAD_INPUT')
  const note = text(noteValue, NOTE_MAX, false)
  const person = await requireSession()
  const transferId = await ofItem(itemId)
  const officeId = await officeOfTransfer(transferId)
  const acting = (await holdings(await entityManager(), person.id)).find((h) => h.officeId === officeId)
  return change(personActor(person, acting ? officeId : null, null), async (em) => {
    const t = await lockTransfer(em, transferId)
    const item = await em.findOne(HandoverItem, { id: itemId }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
    if (!item || item.transferId !== t.id) throw refuse('NOT_FOUND')
    const held = await holdings(em, person.id, LockMode.PESSIMISTIC_READ)
    const manages = (await heldHere(em, held, await scopeOfOffice(t.officeId, em))).has('transfers.manage') // in the body of the handover's office
    const outgoing = !!t.outgoingAssignmentId && isOpen(t.status) && t.status !== 'draft' && !!(await em.findOne(OfficeAssignment, { id: t.outgoingAssignmentId, userId: person.id, activeMarker: 1 }, shared))
    const incoming = t.status === 'completed' && t.incomingUserId === person.id && held.some((h) => h.officeId === t.officeId)
    // A person who manages handovers somewhere, refused for the want of the body, is told what is told for an item that does not exist.
    if (!manages && !outgoing && !incoming) throw (await heldHere(em, held, 'any')).has('transfers.manage') ? refuse('NOT_FOUND') : forbidden()
    // Opening an item again is allowed only while the handover is not finished.
    if (!done && (await em.find(HandoverItem, { transferId: t.id, required: true }, shared)).every((i) => i.completedAt || i.acceptedRiskBy)) throw refuse('FINISHED')
    const now = new Date()
    const changed = done
      ? await em.nativeUpdate(HandoverItem, { id: itemId, completedAt: null }, { completedBy: person.id, completedAt: now, note })
      : await em.nativeUpdate(HandoverItem, { id: itemId, completedAt: { $ne: null } }, { completedBy: null, completedAt: null, note })
    if (changed !== 1) throw refuse('CHANGED')
    return {
      result: done ? ('done' as const) : ('reopened' as const),
      entry: { action: done ? 'handover.item.done' : 'handover.item.reopened', recordType: 'handover_item', recordId: itemId, officeId: t.officeId, changes: { item: { from: item.title, to: item.title }, done: { from: !done, to: done } } },
    }
  })
}

// A required item that will not be finished: a person who manages handovers accepts the risk BY NAME, with a note. It then counts as done for "finished"
// and the page shows who accepted it (docs/security-model.md: the mailbox password).
export async function acceptHandoverRisk(itemValue: unknown, noteValue: unknown): Promise<'accepted'> {
  const itemId = uuid(itemValue)
  const who = await manager(await scopeOfItem(itemId))
  const note = text(noteValue, NOTE_MAX, true)
  const transferId = await ofItem(itemId)
  return change(who.actor, async (em) => {
    const t = await lockTransfer(em, transferId)
    await mayNow(em, who.person.id, 'transfers.manage', await scopeOfOffice(t.officeId, em))
    const item = await em.findOne(HandoverItem, { id: itemId }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
    if (!item || item.transferId !== t.id) throw refuse('NOT_FOUND')
    if (!item.required) throw refuse('BAD_INPUT')
    if ((await em.nativeUpdate(HandoverItem, { id: itemId, completedAt: null, acceptedRiskBy: null }, { acceptedRiskBy: who.person.id, note })) !== 1) throw refuse('CHANGED')
    return { result: 'accepted' as const, entry: { action: 'handover.risk.accepted', recordType: 'handover_item', recordId: itemId, officeId: t.officeId, changes: { item: { from: null, to: item.title } } } }
  })
}
