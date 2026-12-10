import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther, entityManager, retrying } from '../../platform/db'
import { enqueue, jobStateByKey } from '../../platform/db/jobs'
import { AuditEntry } from '../audit/entities'
import { audited, type Actor, type Entry } from '../audit/service'
import { User } from '../auth/entities'
import { normaliseEmail } from '../auth/service'
import type { Person } from '../auth/session'
import { createItems } from '../handover/template'
import { addNotices } from '../notices/service'
import type { NoticeKind } from '../notices/words'
import { erasedActors } from '../members/erased'
import { actorShown } from '../members/names'
import { HandoverItem, Invitation, Office, OfficeAssignment, OfficePermission, OfficeTransfer, TransferApproval, TransferGroup } from '../offices/entities'
import { officeByHead, officesOfBody, scopeOf, scopeOfOffice } from '../offices/bodies'
import { forbidden, heldHere, holdings, requireForRecord, requireSession, requirePermission } from '../offices/guard'
import { ADMIN_OFFICE_ID, type Body, type BodyPermission, type RecordScope } from '../offices/permissions'
import { lodgeZone } from '../lodge/zone'
import { dayKey } from '../../platform/zone'
import { holdsEvery, seatNeeds } from './cover'
import { INVITE_DAYS, OPEN, afterSubmit, inviteKey, isOpen, notReady, policyFor, readPolicy, refuse, uuid, when, type Policy, type Status } from './policy'

// The handover engine (docs/office-and-handover-model.md). THE RULES EVERY FUNCTION HERE FOLLOWS:
//  - It checks its own permission before anything else, and again INSIDE the transaction after the locks (mayNow), because a person's office may have
//    ended while they waited.
//  - The first statement of every transaction is a locking read. MariaDB and MySQL run REPEATABLE READ: the first plain read fixes what the whole
//    transaction sees, so nothing is read plainly before the locks are held. LOCK ORDER, everywhere, written only here (the offices service has the same first
//    two steps): the meeting (Installation only), then the Administrator office's row when it is in the set, then the other office rows (ascending id), then the group,
//    then the plan, then transfer rows (ascending id), then the actor's own assignment and permission rows (shared). Completion and the tick never lock the meeting. Cancel, approve, resend, accept and decline lock the transfer row only.
//  - A change is made by a conditional update that names the state it expects, and the row count is checked, so a wrong guess about locks becomes
//    a refusal and never a corrupt state. Managed entities that were locked are only read, never changed and flushed.
//  - The change, its history entries, its notices and its jobs are one transaction (audited()). A refused change leaves nothing.
// Errors have a `code`: FORBIDDEN (no code, message only: the guard's), SIGN_IN_AGAIN, NOT_FOUND, BAD_INPUT, CHANGED ("This handover has just changed. Reload the
// page."), BUSY ("Akrogon is busy. Try again."), OPEN_TRANSFER, ARCHIVED, ALREADY_CANCELLED, CLOSED, NOT_READY, HOLDER_CHANGED, ALREADY_DONE, ALREADY_HOLDS and the others named where they are thrown.

// BODIES: a handover belongs to the body of its office (an Installation to its own, and its members to that body or the Administrator's). Who may manage it is asked in
// that scope, read from the record before the guard is called: an id that does not exist, or that is not an id, is asked as 'any', which only a person who holds
// the permission in some open body passes, and is answered as before; a record of another body is answered as one that does not exist (requireForRecord). A person who holds transfers.manage in the lodge only is refused every record of the chapter, and the
// transaction asks again after the locks with mayNow().
async function scopeOfValue(value: unknown, find: (id: string) => Promise<RecordScope>): Promise<RecordScope> {
  await requireSession() // nobody is signed in: refused before any record is read
  let id: string
  try { id = uuid(value) } catch { return 'any' }
  return find(id)
}
/** The scope for the guard from an office id the caller gave: the office's body, or 'any' when the id is bad or unknown. Needs a signed-in person. */
export const scopeOfOfficeValue = (value: unknown) => scopeOfValue(value, (id) => scopeOfOffice(id))
/** As scopeOfOfficeValue, from the id of a handover. */
export const scopeOfTransfer = (value: unknown) => scopeOfValue(value, async (id) => {
  const t = await (await entityManager()).findOne(OfficeTransfer, { id }, { fields: ['officeId'] })
  return t ? scopeOfOffice(t.officeId) : 'any'
})
/** As scopeOfOfficeValue, from the id of an Installation. */
export const scopeOfGroup = (value: unknown) => scopeOfValue(value, async (id) => (await (await entityManager()).findOne(TransferGroup, { id }, { fields: ['body'] }))?.body as Body | undefined ?? 'any')

/** A person who passed the guard for transfers.manage and signed in recently. */
export type Manager = { actor: Actor & { id: string }; person: Person }
/**
 * Who may start, send, resend, cancel and complete, in the scope of the record. The pilot secret passes the guard while nobody is Administrator and is never a person here.
 * byRecord: the scope was read from a record the caller named (all but the making of an Installation).
 */
export async function manager(scope: RecordScope, byRecord = true): Promise<Manager> {
  const actor = byRecord ? await requireForRecord('transfers.manage', scope) : await requirePermission('transfers.manage', scope)
  if (actor.kind !== 'person' || !actor.id) throw forbidden()
  const person = await requireSession(true)
  if (person.id !== actor.id) throw forbidden()
  return { actor: actor as Actor & { id: string }, person }
}
/**
 * The same, for a record the person was not told is another body's: refused for the want of the right in its body, it is answered as a record that does not exist.
 */
export async function mayOrNotFound(em: EntityManager, userId: string, permission: BodyPermission, scope: RecordScope): Promise<void> {
  try { await mayNow(em, userId, permission, scope) } catch (error) { throw (error as Error).message === 'FORBIDDEN' ? refuse('NOT_FOUND') : error }
}
/**
 * After the locks: does the person still hold an office that grants it in this scope? (A shared locking read: it sees the latest committed rows.)
 */
export async function mayNow(em: EntityManager, userId: string, permission: BodyPermission, scope: RecordScope): Promise<void> {
  if (!(await heldHere(em, await holdings(em, userId, LockMode.PESSIMISTIC_READ), scope)).has(permission)) throw forbidden()
}
const lockTimeout = (error: unknown) => { const { errno, code } = (error ?? {}) as { errno?: number; code?: string }; return errno === 1205 || code === 'ER_LOCK_WAIT_TIMEOUT' || code === '55P03' }
/**
 * The one door: a new transaction per attempt (three at most), and "someone else is changing this" is CHANGED, never a failure.
 */
export async function change<T>(actor: Actor, work: (em: EntityManager) => Promise<{ result: T; entry: Entry | Entry[] }>): Promise<T> {
  try { return await retrying(() => audited(actor, work)) } catch (error) {
    if (lockTimeout(error)) throw refuse('CHANGED')
    throw error
  }
}

const lockWrite = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const
/** Locks an office row for writing (NOT_FOUND if missing). Offices come first in the lock order above. */
export async function lockOffice(em: EntityManager, id: string): Promise<Office> {
  const office = await em.findOne(Office, { id }, lockWrite)
  if (!office) throw refuse('NOT_FOUND')
  return office
}
/** Locks an Installation row for writing (NOT_FOUND if missing). */
export async function lockGroup(em: EntityManager, id: string): Promise<TransferGroup> {
  const group = await em.findOne(TransferGroup, { id }, lockWrite)
  if (!group) throw refuse('NOT_FOUND')
  return group
}
/**
 * A handover of the Master Elect's route (route 'installation') belongs to its plan: no one-transfer function may touch it (cancel, resend, approve,
 * complete now, edit, send, accept, decline), only the plan's own path, which locks the plan and reads its state and passes `viaPlan`.
 */
export async function lockTransfer(em: EntityManager, id: string, opts: { viaPlan?: boolean } = {}): Promise<OfficeTransfer> {
  const transfer = await em.findOne(OfficeTransfer, { id }, lockWrite)
  if (!transfer) throw refuse('NOT_FOUND')
  if (transfer.route === 'installation' && !opts.viaPlan) throw refuse('IN_INSTALLATION')
  return transfer
}
/**
 * The office of a transfer, looked up before the transaction (with a manager of its own) only to know what to lock: it is checked again after the lock.
 */
export async function officeOfTransfer(id: string): Promise<string> {
  const found = await (await entityManager()).findOne(OfficeTransfer, { id }, { fields: ['officeId'] })
  if (!found) throw refuse('NOT_FOUND')
  return found.officeId
}

const entry = (action: string, t: { id: string; officeId: string }, changes?: Entry['changes']): Entry => ({ action, recordType: 'office_transfer', recordId: t.id, officeId: t.officeId, ...(changes ? { changes } : {}) })
export { entry as transferEntry }
/** The name of an office, or null. */
export const nameOf = async (em: EntityManager, officeId: string) => (await em.findOne(Office, { id: officeId }, { fields: ['name'] }))?.name ?? null
/** The ids of the people who hold an office now (holders, not deputies). */
export const holdersOf = async (em: EntityManager, officeId: string): Promise<string[]> => (await em.find(OfficeAssignment, { officeId, capacity: 'holder', activeMarker: 1 })).map((a) => a.userId)
/**
 * Everybody who manages handovers of this scope now: holders of the Administrator office and of any office and capacity of that body that has been given transfers.manage.
 */
export async function managersOf(em: EntityManager, scope: RecordScope): Promise<string[]> {
  const seats = (await em.find(OfficePermission, { permission: 'transfers.manage' })).map((r) => ({ officeId: r.officeId, capacity: r.capacity }))
  const rows = await em.find(OfficeAssignment, { activeMarker: 1, $or: [{ officeId: ADMIN_OFFICE_ID, capacity: 'holder' }, ...seats] })
  const managers: string[] = []
  // Each candidate is asked by the one rule (heldIn), so a lodge's alone is not told of a handover of the Administrator office when the chapter is open too.
  for (const userId of new Set(rows.map((a) => a.userId))) if ((await heldHere(em, await holdings(em, userId), scope)).has('transfers.manage')) managers.push(userId)
  return managers
}
/** The person who holds the seat a handover replaces, or null for a vacant seat. */
export const outgoingUser = async (em: EntityManager, t: OfficeTransfer): Promise<string | null> => (t.outgoingAssignmentId ? ((await em.findOne(OfficeAssignment, { id: t.outgoingAssignmentId }, { fields: ['userId'] }))?.userId ?? null) : null)
/** The person a handover is for: the account that accepted, else the account with the address, else null. */
export const incomingUser = async (em: EntityManager, t: OfficeTransfer): Promise<string | null> => t.incomingUserId ?? (await em.findOne(User, { email: t.incomingEmail }, { fields: ['id'] }))?.id ?? null

/**
 * Tells people, inside the transaction. `to` may hold nulls and repeats.
 */
export async function notify(em: EntityManager, kind: NoticeKind, to: Iterable<string | null | undefined>, t: { id: string; officeId: string }, officeName: string | null, options: { email?: boolean } = {}) {
  await addNotices(em, to, { kind, officeId: t.officeId, officeName, recordType: 'office_transfer', recordId: t.id }, options)
}
/**
 * Every link not yet used stops working now: a resend, a cancel, a refusal.
 */
export const expireInvitations = (em: EntityManager, transferId: string) => {
  const now = new Date()
  return em.nativeUpdate(Invitation, { purpose: 'office_transfer', subjectId: transferId, usedAt: null, expiresAt: { $gt: now } }, { expiresAt: now })
}
/** Queues the job that makes the link and sends the invitation (key transfer.invite:<transfer>:<send>), in the caller's transaction. */
export const queueInvite = (em: EntityManager, t: { id: string }, seq: number) => enqueue(em, { kind: 'transfer.invite', key: inviteKey(t.id, seq), payload: { transferId: t.id, seq } })

const seatOf = (value: unknown): number => {
  const n = value === undefined || value === null || value === '' ? 1 : typeof value === 'string' && /^\d{1,3}$/.test(value.trim()) ? Number(value) : value
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 20) throw refuse('BAD_INPUT')
  return n
}
const emailOf = (value: unknown): string => {
  const email = normaliseEmail(value)
  if (!email) throw refuse('BAD_INPUT')
  return email
}

// ---- Start (row 1) ----
/** The input of startTransfer, as typed: nothing in it is trusted yet. */
export type StartInput = { officeId: unknown; email: unknown; effectiveAt?: unknown; seat?: unknown; groupId?: unknown }
/** StartInput after validateStart: ids, normalised address, date and seat. */
export type Validated = { officeId: string; email: string; effectiveAt: Date | null; seat: number; groupId: string | null }
/** Checks the input of startTransfer (BAD_INPUT or NOT_FOUND). A plain date begins at midnight in the lodge's zone. */
export const validateStart = (input: StartInput, zone: string): Validated => ({ officeId: uuid(input.officeId), email: emailOf(input.email), effectiveAt: when(input.effectiveAt, zone), seat: seatOf(input.seat), groupId: input.groupId ? uuid(input.groupId) : null })

/**
 * Inside the transaction. The office is locked first, then the group (when it is for an Installation); nothing is read before.
 */
export async function insertTransfer(em: EntityManager, who: Manager, v: Validated): Promise<{ result: { id: string }; entry: Entry[] }> {
  const office = await lockOffice(em, v.officeId)
  const scope = scopeOf(office)
  if (v.groupId) {
    const group = await lockGroup(em, v.groupId)
    await mayOrNotFound(em, who.person.id, 'transfers.manage', group.body as Body) // an Installation of a body the person has no right in does not exist for them
    if (group.status !== 'open') throw refuse('CHANGED')
    if (group.createdBy !== who.person.id) throw refuse('NOT_YOUR_INSTALLATION') // "Only the person who made this Installation can add to it."
    if (scope !== 'installation' && group.body !== scope) throw refuse('BODY_MISMATCH') // an Installation holds the offices of its own body, and the Administrator's
  }
  await mayNow(em, who.person.id, 'transfers.manage', scope)
  if (office.archivedAt) throw refuse('ARCHIVED')
  if (v.seat > office.seats) throw refuse('BAD_INPUT')
  await notInThePast(v.effectiveAt)
  if (await em.count(OfficeTransfer, { officeId: v.officeId, capacity: 'holder', seat: v.seat, openMarker: 1 })) throw refuse('OPEN_TRANSFER')
  return createTransfer(em, v, office, { userId: who.actor.id!, officeId: who.actor.officeId }, { status: 'draft' })
}
/**
 * The insert itself, in the caller's transaction, with the office already locked and every check made: one place for every way a transfer is made.
 * `route` 'installation' is the Master Elect's: arranged, with no approvals (nobody approves, the Installation's record is the authority), in a group of the same route only.
 */
export async function createTransfer(em: EntityManager, v: Validated, office: Office, by: { userId: string; officeId: string | null }, opts: { status: Status; route?: 'invitation' | 'installation' }): Promise<{ result: { id: string }; entry: Entry[] }> {
  const route = opts.route ?? 'invitation'
  if ((route === 'installation') !== (opts.status === 'arranged')) throw refuse('BAD_INPUT')
  if (v.groupId && (await em.count(OfficeTransfer, { groupId: v.groupId, openMarker: 1, route: { $ne: route } }))) throw refuse('ROUTE_MISMATCH') // a group is of one route
  const outgoing = await em.findOne(OfficeAssignment, { officeId: v.officeId, capacity: 'holder', seat: v.seat, activeMarker: 1 })
  const master = await officeByHead(em, scopeOf(office)) // the Master of the same body: a chapter's handover is never sent to the lodge's Master
  const masterOfficeId = master && (await em.count(OfficeAssignment, { officeId: master.id, capacity: 'holder', activeMarker: 1 })) ? master.id : null
  const policy: Policy = route === 'installation' ? { timing: 'before_completion', approvals: [], inviteDays: INVITE_DAYS } : policyFor({ officeId: v.officeId, hasOutgoing: !!outgoing, masterOfficeId, adminOfficeId: ADMIN_OFFICE_ID })
  const t = em.create(OfficeTransfer, {
    officeId: v.officeId, groupId: v.groupId, outgoingAssignmentId: outgoing?.id ?? null, incomingEmail: v.email, incomingUserId: null, capacity: 'holder', seat: v.seat,
    status: opts.status, route, openMarker: 1, policy: { ...policy }, effectiveAt: v.groupId ? null : v.effectiveAt, invitationSeq: 0, invitationRequestedAt: null, acceptedAt: null, heldAt: null,
    createdBy: by.userId, createdByOffice: by.officeId, completedAt: null,
  })
  try { await em.flush() } catch (error) {
    if (changedByOther(error)) throw refuse('OPEN_TRANSFER') // the seat's unique key: someone else started one at the same moment
    throw error
  }
  createItems(em, t.id, office.name)
  await em.flush()
  const entries = [entry('transfer.created', t, { office: { from: null, to: office.name }, incoming: { from: null, to: v.email }, seat: { from: null, to: v.seat }, ...(route === 'installation' ? { route: { from: null, to: route } } : {}) })]
  if (v.groupId) entries.push({ action: 'transfer.group.added', recordType: 'transfer_group', recordId: v.groupId, officeId: v.officeId })
  return { result: { id: t.id }, entry: entries }
}
/**
 * Starts a handover as a draft. Needs transfers.manage in the office's body and a sign-in within 15 minutes; asked again after the locks. Refuses OPEN_TRANSFER, ARCHIVED, PAST_DATE.
 * Audit entry in the same transaction. Returns the new id.
 */
export async function startTransfer(input: StartInput): Promise<{ id: string }> {
  const who = await manager(await scopeOfOfficeValue(input.officeId))
  const v = validateStart(input, await lodgeZone())
  return change(who.actor, (em) => insertTransfer(em, who, v))
}

// ---- Edit a draft ----
// The engine decides, not the page: a planned day that has already passed in the lodge's time zone is refused (empty means as soon as everything is done).
async function notInThePast(effectiveAt: Date | null | undefined): Promise<void> {
  const zone = await lodgeZone()
  if (effectiveAt && dayKey(effectiveAt, zone) < dayKey(new Date(), zone)) throw refuse('PAST_DATE')
}
/**
 * Changes the address or the date of a draft. Only the person who started it (NOT_YOUR_DRAFT), and only while it is an unheld draft (CHANGED). The date of one in an Installation is the Installation's (IN_INSTALLATION).
 * Returns 'saved' or 'unchanged'.
 */
export async function editDraft(id: unknown, input: { email?: unknown; effectiveAt?: unknown }): Promise<'saved' | 'unchanged'> {
  const who = await manager(await scopeOfTransfer(id))
  const transferId = uuid(id)
  const email = input.email === undefined ? undefined : emailOf(input.email)
  const effectiveAt = input.effectiveAt === undefined ? undefined : when(input.effectiveAt, await lodgeZone())
  await notInThePast(effectiveAt)
  try {
    return await change(who.actor, async (em) => {
      const t = await lockTransfer(em, transferId)
      await mayNow(em, who.person.id, 'transfers.manage', await scopeOfOffice(t.officeId, em))
      if (t.status !== 'draft' || t.heldAt) throw refuse('CHANGED')
      // Whoever started it vouches for who it is for: another manager may cancel it and start their own, never change it (NOT_YOUR_DRAFT: "Only the person who started this handover can change it. You can cancel it and start your own.").
      if (t.createdBy !== who.person.id) throw refuse('NOT_YOUR_DRAFT')
      if (t.groupId && effectiveAt !== undefined) throw refuse('IN_INSTALLATION') // the date belongs to the Installation, which nobody can change after it is made
      const changes: Entry['changes'] = {}
      const set: Partial<Pick<OfficeTransfer, 'incomingEmail' | 'effectiveAt' | 'updatedAt'>> = {}
      if (email !== undefined && email !== t.incomingEmail) { changes.incoming = { from: t.incomingEmail, to: email }; set.incomingEmail = email }
      if (effectiveAt !== undefined && effectiveAt?.getTime() !== t.effectiveAt?.getTime()) { changes.effectiveAt = { from: t.effectiveAt?.toISOString() ?? null, to: effectiveAt?.toISOString() ?? null }; set.effectiveAt = effectiveAt }
      if (!Object.keys(changes).length) throw refuse('UNCHANGED')
      if ((await em.nativeUpdate(OfficeTransfer, { id: t.id, status: 'draft', heldAt: null }, { ...set, updatedAt: new Date() })) !== 1) throw refuse('CHANGED')
      return { result: 'saved' as const, entry: entry('transfer.edited', t, changes) }
    })
  } catch (error) { if ((error as { code?: string }).code === 'UNCHANGED') return 'unchanged'; throw error }
}

// ---- Submit (rows 2a and 2b) ----
// For one locked draft: where it goes first, its approval rows, its invitation job, its notices. Shared with "Send all" of an Installation.
export async function applySubmit(em: EntityManager, t: OfficeTransfer, officeName: string | null): Promise<{ entries: Entry[]; next: 'awaiting_approval' | 'invited' }> {
  if (t.status !== 'draft' || t.heldAt) throw refuse('CHANGED')
  // The seat rule, decided now: unless the starter or the outgoing holder (whose own approval is in the policy) holds every permission of the seat, the
  // Administrator's approval is added, because an Administrator holds them all. It is checked again at the last approval and at completion.
  let policy = readPolicy(t.policy)
  const needs = await seatNeeds(em, t.officeId, t.capacity), scope = await scopeOfOffice(t.officeId, em)
  const outgoing = await outgoingUser(em, t)
  const guaranteed = (await holdsEvery(em, t.createdBy, needs, scope)) || (policy.approvals.some((a) => a.kind === 'holder') && (await holdsEvery(em, outgoing, needs, scope)))
  if (!guaranteed && !policy.approvals.some((a) => a.officeId === ADMIN_OFFICE_ID)) policy = { ...policy, approvals: [...policy.approvals, { kind: 'office', officeId: ADMIN_OFFICE_ID }] }
  const next = afterSubmit(policy)
  const now = new Date()
  const seq = t.invitationSeq + 1
  const set = next === 'invited' ? { status: next, policy: { ...policy }, invitationSeq: seq, invitationRequestedAt: now, updatedAt: now } : { status: next, policy: { ...policy }, updatedAt: now }
  if ((await em.nativeUpdate(OfficeTransfer, { id: t.id, status: 'draft', heldAt: null, invitationSeq: t.invitationSeq }, set)) !== 1) throw refuse('CHANGED')
  for (const a of policy.approvals) em.create(TransferApproval, { transferId: t.id, requiredOfficeId: a.officeId, decidedBy: null, decidedOffice: null, decision: null, replaced: false, reason: null, decidedAt: null })
  await em.flush()
  const entries = [entry('transfer.submitted', t, { status: { from: 'draft', to: next } })]
  if (next === 'awaiting_approval') {
    for (const a of policy.approvals) await notify(em, 'approval.requested', await holdersOf(em, a.officeId), t, officeName)
  } else {
    await queueInvite(em, t, seq)
    entries.push(entry('transfer.invitation.queued', t, { sequence: { from: t.invitationSeq, to: seq } }))
    await notify(em, 'handover.started', [outgoing], t, officeName)
  }
  return { entries, next }
}
/** Sends a draft, to approval or straight to its invitation (applySubmit). Needs transfers.manage. Returns the new status. */
export async function submitTransfer(id: unknown): Promise<{ status: string }> {
  const who = await manager(await scopeOfTransfer(id))
  const transferId = uuid(id)
  const officeId = await officeOfTransfer(transferId)
  return change(who.actor, async (em) => {
    const t = await lockTransfer(em, transferId)
    await mayNow(em, who.person.id, 'transfers.manage', await scopeOfOffice(t.officeId, em))
    if (t.officeId !== officeId) throw refuse('CHANGED')
    const { entries, next } = await applySubmit(em, t, await nameOf(em, t.officeId))
    return { result: { status: next }, entry: entries }
  })
}

// ---- Cancel (row 9) ----
// For one locked transfer, any open state, held or not. The checklist rows stay.
export async function cancelLocked(em: EntityManager, t: OfficeTransfer, officeName: string | null): Promise<Entry> {
  if (!isOpen(t.status)) throw refuse(t.status === 'cancelled' ? 'ALREADY_CANCELLED' : 'CLOSED')
  if ((await em.nativeUpdate(OfficeTransfer, { id: t.id, status: { $in: [...OPEN] } }, { status: 'cancelled', openMarker: null, updatedAt: new Date() })) !== 1) throw refuse('CHANGED')
  await expireInvitations(em, t.id)
  // A draft was never shown to the holder or the new person, so its cancelling is told to nobody else.
  await notify(em, 'transfer.cancelled', t.status === 'draft' ? [t.createdBy] : [t.createdBy, await outgoingUser(em, t), await incomingUser(em, t)], t, officeName)
  return entry('transfer.cancelled', t, { status: { from: t.status, to: 'cancelled' } })
}
/** Cancels an open handover in any state. Needs transfers.manage. The links die and the people concerned are told. */
export async function cancelTransfer(id: unknown): Promise<'cancelled'> {
  const who = await manager(await scopeOfTransfer(id))
  const transferId = uuid(id)
  return change(who.actor, async (em) => {
    const t = await lockTransfer(em, transferId)
    await mayNow(em, who.person.id, 'transfers.manage', await scopeOfOffice(t.officeId, em))
    return { result: 'cancelled' as const, entry: await cancelLocked(em, t, await nameOf(em, t.officeId)) }
  })
}

// ---- Continue after a restore (row 12) ----
// Nothing moved while it was held. The people who still have to approve are asked again: what they approved after the backup was lost.

/** After a restore: lets a held handover go on, and asks those who still have to approve again. Needs transfers.manage. */
export async function continueHeld(id: unknown): Promise<'continued'> {
  const who = await manager(await scopeOfTransfer(id))
  const transferId = uuid(id)
  return change(who.actor, async (em) => {
    const t = await lockTransfer(em, transferId, { viaPlan: true }) // a restore holds the Installation's handovers too, and only this lets them go on; it changes nothing else of them
    await mayNow(em, who.person.id, 'transfers.manage', await scopeOfOffice(t.officeId, em))
    if (!t.heldAt || !isOpen(t.status)) throw refuse('CHANGED')
    if ((await em.nativeUpdate(OfficeTransfer, { id: t.id, heldAt: { $ne: null }, openMarker: 1 }, { heldAt: null, updatedAt: new Date() })) !== 1) throw refuse('CHANGED')
    const name = await nameOf(em, t.officeId)
    if (['awaiting_approval', 'invited', 'expired', 'accepted'].includes(t.status)) {
      for (const a of await em.find(TransferApproval, { transferId: t.id, decision: null })) await notify(em, 'approval.requested', await holdersOf(em, a.requiredOfficeId), t, name)
    }
    return { result: 'continued' as const, entry: entry('transfer.continued', t, { held: { from: true, to: false } }) }
  })
}

// ---- Reading ----
// Who may look at a handover: a person who manages handovers; a holder (not a deputy) of the office it is about; a holder of an office that has to approve it
// (they read what they approve, but not the checklist's notes). A person who is none of these is told nothing, not even whether it exists.
async function looking() {
  const person = await requireSession()
  const held = await holdings(await entityManager(), person.id)
  return { person, held, holder: held.filter((h) => h.capacity === 'holder').map((h) => h.officeId) }
}
const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null)

/** One handover, for its page. Seen by those who manage handovers, the holder of its office and the holders of offices that approve it. To anyone else it does not exist (NOT_FOUND, or FORBIDDEN when they could see no handover at all). */
export async function transferView(id: unknown) {
  const transferId = uuid(id)
  const looked = await looking()
  const em = await entityManager()
  const t = await em.findOne(OfficeTransfer, { id: transferId })
  // Whether the person manages handovers is asked in the scope of this handover's office (a handover that does not exist is asked of every seat, and answered as before).
  const manage = (await heldHere(em, looked.held, t ? await scopeOfOffice(t.officeId, em) : 'any')).has('transfers.manage')
  const seen = { ...looked, manage }
  const managesAnywhere = manage || (await heldHere(em, looked.held, 'any')).has('transfers.manage') // refused for the want of the body: told as of a handover that does not exist
  const approvals = t ? await em.find(TransferApproval, { transferId }) : []
  const ofOffice = !!t && seen.holder.includes(t.officeId)
  // A draft is for those who manage handovers only: to everybody else it does not exist (the holder learns of it when it is sent).
  if (!seen.manage && (t?.status === 'draft' || (!ofOffice && !approvals.some((a) => seen.holder.includes(a.requiredOfficeId))))) throw managesAnywhere ? refuse('NOT_FOUND') : forbidden()
  if (!t) throw refuse('NOT_FOUND')
  const office = await em.findOne(Office, { id: t.officeId })
  const group = t.groupId ? await em.findOne(TransferGroup, { id: t.groupId }) : null
  const outgoing = await outgoingUser(em, t)
  const items = await em.find(HandoverItem, { transferId }, { orderBy: { sortOrder: 'asc' } })
  const invitations = await em.find(Invitation, { purpose: 'office_transfer', subjectId: transferId }, { orderBy: { createdAt: 'desc' } })
  const people = new Map((await em.find(User, { id: { $in: [...new Set([t.createdBy, t.incomingUserId, outgoing, ...approvals.map((a) => a.decidedBy), ...items.flatMap((i) => [i.completedBy, i.acceptedRiskBy])].filter((x): x is string => !!x))] } })).map((u) => [u.id, u.email]))
  const offices = new Map((await em.find(Office, { id: { $in: approvals.map((a) => a.requiredOfficeId) } })).map((o) => [o.id, o.name]))
  // An approval whose office has nobody in it cannot be given: the page says so, and an Administrator can replace it or cancel.
  const holdersByOffice = new Map<string, string[]>()
  for (const a of approvals) if (!a.decision) holdersByOffice.set(a.requiredOfficeId, a.requiredOfficeId === t.officeId && t.outgoingAssignmentId ? (outgoing ? [outgoing] : []) : await holdersOf(em, a.requiredOfficeId))
  const now = Date.now()
  const live = invitations.some((i) => !i.usedAt && i.expiresAt.getTime() > now)
  const current = invitations.some((i) => t.invitationRequestedAt && i.createdAt.getTime() >= t.invitationRequestedAt.getTime())
  const displayStatus = t.status === 'invited' && current && !live ? 'expired' : t.status
  const sinceSend = t.invitationRequestedAt ? now - t.invitationRequestedAt.getTime() : Infinity
  const resendInSeconds = Math.max(0, Math.ceil((60_000 - sinceSend) / 1000))
  const endAction = ({ cancelled: 'transfer.cancelled', rejected: 'transfer.rejected', declined: 'transfer.declined', completed: 'transfer.completed' } as Record<string, string>)[t.status]
  const endedRow = endAction ? await em.findOne(AuditEntry, { recordType: 'office_transfer', recordId: t.id, action: endAction }, { orderBy: { createdAt: 'desc' } }) : null
  const openRequired = items.filter((i) => i.required && !i.completedAt && !i.acceptedRiskBy).length
  // effectiveAt is the date that will be used: an Installation's member has the Installation's. (No trailing comments in these lines: they swallow the fields after them.)
  return {
    zone: await lodgeZone(), id: t.id, status: t.status, route: t.route, displayStatus, held: !!t.heldAt, office: { id: t.officeId, name: office?.name ?? '', scope: office ? scopeOf(office) : ('installation' as const) }, seat: t.seat, incomingEmail: t.incomingEmail, outgoingEmail: outgoing ? (people.get(outgoing) ?? null) : null, groupId: t.groupId,
    effectiveAt: iso(group ? group.effectiveAt : t.effectiveAt), createdAt: t.createdAt.toISOString(), createdBy: people.get(t.createdBy) ?? null, acceptedAt: iso(t.acceptedAt), completedAt: iso(t.completedAt),
    approvals: approvals.map((a) => ({ requiredOfficeId: a.requiredOfficeId, office: offices.get(a.requiredOfficeId) ?? '', holder: a.requiredOfficeId === t.officeId && !!t.outgoingAssignmentId, nobodyToDecide: !a.decision && !(holdersByOffice.get(a.requiredOfficeId)?.length), decision: a.decision, decidedBy: a.decidedBy ? (people.get(a.decidedBy) ?? null) : null, decidedAt: iso(a.decidedAt), replaced: a.replaced, reason: a.reason })),
    // The number of sends and the state of the mail are for those who manage handovers; the others are told only that and when it was sent.
    invitation: { sequence: t.invitationSeq, invitedAt: iso(t.invitationRequestedAt), mail: seen.manage && t.invitationSeq ? await jobStateByKey(inviteKey(t.id, t.invitationSeq)) : null, live, resendInSeconds: seen.manage ? resendInSeconds : 0, sendsLeft: seen.manage ? Math.max(0, 6 - t.invitationSeq) : 0 },
    items: items.map((i) => ({ id: i.id, title: i.title, required: i.required, done: !!i.completedAt, doneBy: i.completedBy ? (people.get(i.completedBy) ?? null) : null, doneAt: iso(i.completedAt), riskAcceptedBy: i.acceptedRiskBy ? (people.get(i.acceptedRiskBy) ?? null) : null, note: seen.manage || ofOffice ? i.note : null })),
    ended: endedRow ? { by: endedRow.actorKind === 'person' ? actorShown(await erasedActors(em, office ? scopeOf(office) : null), endedRow.actorId, endedRow.actorName) : null, at: endedRow.createdAt.toISOString() } : null,
    handoverFinished: openRequired === 0, openRequired,
    waiting: notReady({ status: t.status, heldAt: t.heldAt, incomingUserId: t.incomingUserId, effectiveAt: group ? group.effectiveAt : t.effectiveAt }, approvals.map((a) => a.decision), { ignoreDate: true, now: new Date() }),
  }
}

/**
 * The open handovers of one body, and the last 20 that ended. A person who only holds offices sees those of their own offices. The Administrator office's handovers are in
 * the list of every body.
 */
export async function listTransfers(body: Body) {
  const { held, holder: holding } = await looking()
  const em = await entityManager()
  const manage = (await heldHere(em, held, body)).has('transfers.manage')
  const manageAll = (await heldHere(em, held, 'installation')).has('transfers.manage') // the Administrator office's handovers, drafts included, only for this
  const inBody = new Set((await officesOfBody(em, body)).map((o) => o.id))
  const holder = holding.filter((id) => inBody.has(id) || id === ADMIN_OFFICE_ID)
  if (!manage && !holder.length) throw forbidden()
  const approving = manageAll ? [] : (await em.find(TransferApproval, { requiredOfficeId: { $in: holder } }, { fields: ['transferId'] })).map((a) => a.transferId)
  const restricted = { $and: [{ $or: [{ officeId: { $in: holder } }, { id: { $in: approving } }] }, { status: { $ne: 'draft' as const } }] } // drafts are not shown to those who do not manage handovers
  const mine = { officeId: { $in: [...inBody] } }, admin = { officeId: ADMIN_OFFICE_ID }
  const scope = manageAll ? { officeId: { $in: [...inBody, ADMIN_OFFICE_ID] } } : manage ? { $or: [mine, { $and: [admin, restricted] }] } : { $and: [{ $or: [mine, admin] }, restricted] }
  const rows = [...(await em.find(OfficeTransfer, { ...scope, openMarker: 1 }, { orderBy: { createdAt: 'desc', id: 'asc' } })), ...(await em.find(OfficeTransfer, { ...scope, openMarker: null }, { orderBy: { createdAt: 'desc', id: 'asc' }, limit: 20 }))]
  const names = new Map((await em.find(Office, { id: { $in: [...new Set(rows.map((r) => r.officeId))] } })).map((o) => [o.id, o.name]))
  return rows.map((t) => ({ id: t.id, office: { id: t.officeId, name: names.get(t.officeId) ?? '' }, incomingEmail: t.incomingEmail, status: t.status, route: t.route, held: !!t.heldAt, effectiveAt: iso(t.effectiveAt), groupId: t.groupId, open: t.openMarker === 1 }))
}
