import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import type { Entry } from '../audit/service'
import { scopeOf, scopeOfOffice } from '../offices/bodies'
import { Office, OfficeAssignment, OfficeTransfer, TransferApproval, TransferGroup } from '../offices/entities'
import { forbidden, heldHere, holdings, requireForRecord } from '../offices/guard'
import { ADMIN_OFFICE_ID, isBody, type Body } from '../offices/permissions'
import { completeTransfers, sendNow, type Done } from './complete'
import { afterInstallation } from '../installation/apply'
import { lodgeZone } from '../lodge/zone'
import { notReady, refuse, text, uuid, when } from './policy'
import { applySubmit, cancelLocked, change, lockGroup, lockOffice, lockTransfer, manager, mayNow, mayOrNotFound, nameOf, officeOfTransfer, scopeOfGroup, scopeOfTransfer, startTransfer, type StartInput } from './service'

// An Installation: handovers that are sent, and completed, all together (docs/office-and-handover-model.md: "Installation night"). ALL OR NOTHING.
// Lock order is the one of service.ts: offices, then the Installation, then its handovers in id order. Removing one handover is cancelling it, which
// takes it out of the count. A group of 5 offices is a single transaction in complete.ts, so a failure at the fourth changes none of them.
const write = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const

/**
 * An Installation is of one body: the page's.
 */
export async function createInstallation(body: Body, input: { name: unknown; effectiveAt?: unknown }): Promise<{ id: string }> {
  if (!isBody(body)) throw refuse('BAD_INPUT')
  const who = await manager(body, false)
  const name = text(input.name, 120, true)!, effectiveAt = when(input.effectiveAt, await lodgeZone())
  return change(who.actor, async (em) => {
    await mayNow(em, who.person.id, 'transfers.manage', body)
    const group = em.create(TransferGroup, { name, effectiveAt, body, status: 'open', createdBy: who.actor.id })
    await em.flush()
    return { result: { id: group.id }, entry: { action: 'transfer.group.created', recordType: 'transfer_group', recordId: group.id, body, changes: { name: { from: null, to: name } } } }
  })
}

/**
 * A new handover for the Installation (the same fields as startTransfer), or an existing draft that is not in one yet ({ transferId }).
 */
export async function addToInstallation(groupValue: unknown, input: StartInput | { transferId: unknown }): Promise<{ id: string }> {
  const groupId = uuid(groupValue)
  if (!('transferId' in input)) return startTransfer({ ...input, groupId })
  const who = await manager(await scopeOfTransfer(input.transferId))
  const transferId = uuid(input.transferId)
  const officeId = await officeOfTransfer(transferId)
  return change(who.actor, async (em) => {
    const office = await lockOffice(em, officeId)
    const group = await lockGroup(em, groupId)
    const t = await lockTransfer(em, transferId)
    await mayNow(em, who.person.id, 'transfers.manage', scopeOf(office))
    await mayOrNotFound(em, who.person.id, 'transfers.manage', group.body as Body) // an Installation of another body does not exist for the person
    if (scopeOf(office) !== 'installation' && group.body !== scopeOf(office)) throw refuse('BODY_MISMATCH') // an Installation holds the offices of its own body, and the Administrator's
    if (t.createdBy !== who.person.id || group.createdBy !== who.person.id) throw refuse(t.createdBy !== who.person.id ? 'NOT_YOUR_DRAFT' : 'NOT_YOUR_INSTALLATION') // the Installation's date and company are part of what the starter chose
    if (group.status !== 'open' || t.officeId !== officeId || t.status !== 'draft' || t.groupId || t.heldAt) throw refuse('CHANGED')
    if (await em.count(OfficeTransfer, { groupId, openMarker: 1, route: { $ne: 'invitation' } })) throw refuse('ROUTE_MISMATCH') // a group of the Master Elect's takes no handover of the other route
    if ((await em.nativeUpdate(OfficeTransfer, { id: t.id, status: 'draft', groupId: null }, { groupId, updatedAt: new Date() })) !== 1) throw refuse('CHANGED')
    return { result: { id: t.id }, entry: { action: 'transfer.group.added', recordType: 'transfer_group', recordId: groupId, officeId } }
  })
}

// An Installation holds the Administrator's handover too (a lodge alone uses that today): whoever acts on the group must also be allowed in the scope of each member's office.
async function mayForMembers(em: EntityManager, userId: string, body: Body, members: { officeId: string }[]): Promise<void> {
  await mayNow(em, userId, 'transfers.manage', body)
  for (const officeId of new Set(members.map((m) => m.officeId))) await mayNow(em, userId, 'transfers.manage', await scopeOfOffice(officeId, em))
}

/**
 * "Send all": every draft of the Installation goes (to approval, or straight to its invitation). One of them refusing refuses all.
 */
export async function submitInstallation(groupValue: unknown): Promise<{ sent: number }> {
  const who = await manager(await scopeOfGroup(groupValue))
  const groupId = uuid(groupValue)
  return change(who.actor, async (em) => {
    const group = await lockGroup(em, groupId)
    const members = await em.find(OfficeTransfer, { groupId, openMarker: 1 }, { ...write, orderBy: { id: 'asc' } })
    await mayForMembers(em, who.person.id, group.body as Body, members)
    if (group.status !== 'open') throw refuse('CHANGED')
    if (members.some((t) => t.route === 'installation')) throw refuse('IN_INSTALLATION')
    const drafts = members.filter((t) => t.status === 'draft')
    if (!drafts.length) throw refuse('NOTHING_TO_SEND')
    const entries: Entry[] = [{ action: 'transfer.group.submitted', recordType: 'transfer_group', recordId: groupId, body: group.body as Body }]
    for (const t of drafts) entries.push(...(await applySubmit(em, t, await nameOf(em, t.officeId))).entries)
    return { result: { sent: drafts.length }, entry: entries }
  })
}

/** Cancels an Installation and its open handovers together. Needs transfers.manage in its body. Returns how many handovers were cancelled. */
export async function cancelInstallation(groupValue: unknown): Promise<{ cancelled: number }> {
  const who = await manager(await scopeOfGroup(groupValue))
  const groupId = uuid(groupValue)
  return change(who.actor, async (em) => {
    const group = await lockGroup(em, groupId)
    const open = await em.find(OfficeTransfer, { groupId, openMarker: 1 }, { ...write, orderBy: { id: 'asc' } })
    await mayForMembers(em, who.person.id, group.body as Body, open)
    if (open.some((t) => t.route === 'installation')) throw refuse('IN_INSTALLATION') // the plan's own path cancels an Installation of the Master Elect
    const { cancelled, entries } = await cancelGroupLocked(em, group, open)
    return { result: { cancelled }, entry: entries }
  })
}

/**
 * The cancelling itself, after the caller has locked the group and its open members and checked who may: one implementation for every route.
 */
export async function cancelGroupLocked(em: EntityManager, group: TransferGroup, open: OfficeTransfer[]): Promise<{ cancelled: number; entries: Entry[] }> {
  if (group.status !== 'open') throw refuse(group.status === 'cancelled' ? 'ALREADY_CANCELLED' : 'CHANGED')
  const entries: Entry[] = [{ action: 'transfer.group.cancelled', recordType: 'transfer_group', recordId: group.id, body: group.body as Body }]
  for (const t of open) entries.push(await cancelLocked(em, t, await nameOf(em, t.officeId)))
  if ((await em.nativeUpdate(TransferGroup, { id: group.id, status: 'open' }, { status: 'cancelled' })) !== 1) throw refuse('CHANGED')
  return { cancelled: open.length, entries }
}

/**
 * "Complete all now": every open member at once, ignoring the date; nothing at all if one is not ready (the refusal names it).
 */
export async function completeInstallation(groupValue: unknown): Promise<Done> {
  const who = await manager(await scopeOfGroup(groupValue))
  const done = await completeTransfers({ groupId: uuid(groupValue) }, { actor: who.actor, userId: who.person.id, sessionId: who.person.sessionId }, { ignoreDate: true, after: afterInstallation })
  await sendNow()
  return done
}

/** An Installation with its handovers, for its page. Needs transfers.manage in its body (NOT_FOUND for another body's). The Administrator office's handovers show only to who may manage them for the whole installation, or is a party to one. */
export async function installationView(groupValue: unknown) {
  const actor = await requireForRecord('transfers.manage', await scopeOfGroup(groupValue))
  if (actor.kind !== 'person') throw forbidden()
  const groupId = uuid(groupValue)
  const em = await entityManager()
  const group = await em.findOne(TransferGroup, { id: groupId })
  if (!group) throw refuse('NOT_FOUND')
  const members = await em.find(OfficeTransfer, { groupId }, { orderBy: { createdAt: 'asc', id: 'asc' } })
  const names = new Map((await em.find(Office, { id: { $in: members.map((m) => m.officeId) } })).map((o) => [o.id, o.name]))
  const now = new Date()
  // The Administrator office's handovers, with their addresses, only for who may manage them as the whole installation's, or is a party to that handover.
  const manageAll = (await heldHere(em, await holdings(em, actor.id!), 'installation')).has('transfers.manage')
  const outgoing = new Map((await em.find(OfficeAssignment, { id: { $in: members.flatMap((m) => (m.outgoingAssignmentId ? [m.outgoingAssignmentId] : [])) } }, { fields: ['id', 'userId'] })).map((a) => [a.id, a.userId]))
  const shown = members.filter((t) => t.officeId !== ADMIN_OFFICE_ID || manageAll || t.createdBy === actor.id || t.incomingUserId === actor.id || (!!t.outgoingAssignmentId && outgoing.get(t.outgoingAssignmentId) === actor.id))
  return {
    id: group.id, name: group.name, status: group.status, effectiveAt: group.effectiveAt?.toISOString() ?? null,
    members: await Promise.all(shown.map(async (t) => ({
      id: t.id, office: { id: t.officeId, name: names.get(t.officeId) ?? '' }, incomingEmail: t.incomingEmail, status: t.status, held: !!t.heldAt, open: t.openMarker === 1,
      waiting: t.openMarker === 1 ? notReady({ status: t.status, heldAt: t.heldAt, incomingUserId: t.incomingUserId, effectiveAt: null }, (await em.find(TransferApproval, { transferId: t.id })).map((a) => a.decision), { ignoreDate: true, now }) : null,
    }))),
  }
}
