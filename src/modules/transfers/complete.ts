import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import { config } from '../../platform/config'
import { runDue } from '../../platform/jobs'
import type { Actor, Entry } from '../audit/service'
import { Session, User } from '../auth/entities'
import { InstallationItem, InstallationPlan } from '../installation/entities'
import { mailHandlers } from '../installation/mail'
import { mayCompleteNow } from '../installation/right'
import { noticeHandlers } from '../notices/jobs'
import { HandoverItem, Office, OfficeAssignment, OfficeTransfer, TransferApproval, TransferGroup } from '../offices/entities'
import { officeByHead, openBodies, scopeOf } from '../offices/bodies'
import { heldHere, holdings } from '../offices/guard'
import { NOT_COVERED, standsBehind } from './cover'
import { ADMIN_OFFICE_ID, type Body } from '../offices/permissions'
import { dateCame, notReady, refuse, uuid } from './policy'
import { inviteHandlers } from './invite'
import { endClientGrantsOfLeavers } from '../mailbox/client-grants'
import { change, holdersOf, lockGroup, lockOffice, lockTransfer, manager, mayNow, notify, scopeOfTransfer, transferEntry } from './service'

// COMPLETION (docs/office-and-handover-model.md, "Completion is one transaction"; specification section 4). One office, or every open member of an
// Installation, in ONE transaction: if any step of any office fails, nothing changes.
//
// What makes it correct on all four servers (MariaDB 10.11 and 11.x, MySQL 8.4 at REPEATABLE READ, PostgreSQL 17 at READ COMMITTED):
//  1. The first statements are locking reads, in the LOCK ORDER written once in service.ts: the offices (the Administrator's first, then ascending id; one statement
//     each), then the Installation's row, then the Master Elect's plan (when it has one), then its open members in ascending id. No plain read comes first, so the snapshot of MariaDB and MySQL opens after the locks, and the rows we hold cannot change under us.
//  2. Everything that decides something (approvals, the outgoing assignment, the seat, the incoming person's assignments) is read with `for update`.
//  3. Every write that matters is also a conditional update that names the state it expects and checks the row count, so a wrong guess about locks
//     becomes a refusal and not a corrupt state. The seat's unique key and the open-marker check are the last backstop.
//  4. The Installation's members are named by a plain read before the transaction, only to know which offices to lock. Under the locks they are read
//     again: if they differ (a handover was added or cancelled meanwhile) the transaction is rolled back and begun again, three times at most.
//  5. Ending and starting an assignment are two statements with the end first and a flush between them: the unit of work is never trusted with the order.
//  6. A person's access is the active assignment, read from the database on every request, so the commit ends the former holder's access to this office at
//     once in every session. The sessions are deleted only of a person who is left holding nothing (and never the session of the person doing this).
//  The new holder has no assignment, and so no access, until step 5 commits. Nothing else makes one for a handover.
//
// Errors (codes): FORBIDDEN, SIGN_IN_AGAIN, NOT_FOUND, IN_INSTALLATION (a member completes only with its Installation), ALREADY_DONE, NOT_READY (detail lists
// each handover that is not ready and why), HOLDER_CHANGED, ALREADY_HOLDS, CHANGED, BUSY.

/** Why the schedule will not complete a handover whose starter no longer manages handovers. */
export const STARTER_GONE = 'The person who started this handover no longer manages handovers, so it will not complete by itself. Someone who does can press Complete now.'
/** What a completion returns: the handovers completed, and the Installation they belong to (null for a single one). */
export type Done = { completed: string[]; groupId: string | null }
/** Who completes: the actor for the history, the person (null for the schedule) and the session that must not be ended. */
export type By = { actor: Actor; userId: string | null; sessionId: string | null }
type Plan = { groupId: string | null; planId: string | null; members: { id: string; officeId: string }[]; officeIds: string[] }
const write = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const

/**
 * The ids in the order every lock is taken: the Administrator's row first, then ascending, in the database's own order (on PostgreSQL it need not be the order of the strings).
 */
export async function lockOrder(em: EntityManager, wanted: string[]): Promise<string[]> {
  const ids = (await em.find(Office, { id: { $in: [...new Set(wanted)] } }, { orderBy: { id: 'asc' }, fields: ['id'] })).map((o) => o.id)
  return [...ids.filter((id) => id === ADMIN_OFFICE_ID), ...ids.filter((id) => id !== ADMIN_OFFICE_ID)]
}
// The offices the Master Elect's plan will touch besides its transfers (a kept or vacant seat is applied by the `after` hook), so that they are locked in step 1.
const itemOffices = async (em: EntityManager, planId: string) => (await em.find(InstallationItem, { planId, outcome: { $in: ['kept', 'vacant'] } }, { fields: ['officeId'] })).map((i) => i.officeId)

// Plain reads, before the transaction, only to learn what to lock.
async function plan(target: { transferId: string } | { groupId: string }): Promise<Plan> {
  const em = await entityManager()
  if ('transferId' in target) {
    const t = await em.findOne(OfficeTransfer, { id: target.transferId }, { fields: ['id', 'officeId', 'groupId', 'route'] })
    if (!t) throw refuse('NOT_FOUND')
    if (t.groupId || t.route === 'installation') throw refuse('IN_INSTALLATION') // a handover of the Master Elect completes only with its Installation
    return { groupId: null, planId: null, members: [{ id: t.id, officeId: t.officeId }], officeIds: [t.officeId] }
  }
  if (!(await em.findOne(TransferGroup, { id: target.groupId }, { fields: ['id'] }))) throw refuse('NOT_FOUND')
  const members = await em.find(OfficeTransfer, { groupId: target.groupId, openMarker: 1 }, { orderBy: { id: 'asc' }, fields: ['id', 'officeId', 'route'] })
  const planId = members.some((m) => m.route === 'installation') ? ((await em.findOne(InstallationPlan, { groupId: target.groupId }, { fields: ['id'] }))?.id ?? null) : null
  const officeIds = await lockOrder(em, [...members.map((m) => m.officeId), ...(planId ? await itemOffices(em, planId) : [])])
  return { groupId: target.groupId, planId, members: members.map((m) => ({ id: m.id, officeId: m.officeId })), officeIds }
}

/**
 * `after` is for a route that has more to do in the same transaction, once every seat has changed and before the notices (the Installation of a Master Elect, later). Its entries join the history.
 * `planId` is the plan of an elect completion (null for any other); `locked` the offices this transaction holds, so that the hook can refuse to touch one it does not.
 */
export type After = (em: EntityManager, ctx: { members: OfficeTransfer[]; group: TransferGroup | null; now: Date; planId: string | null; locked: ReadonlySet<string> }) => Promise<Entry[]>
type Options = { ignoreDate: boolean; after?: After }

/**
 * The one way an assignment ends (a handover, a vacant seat at an Installation, ending a seat): the conditional update says which row it expects, and null means somebody else changed it.
 * It also ends the person's leave to use the office's mailbox in their own mail client (#192), so no path can skip that. The entries it returns (history of the ended leaves) go with the caller's own.
 * A person put in the same office again by the same change has no leave either: a new holder is a new grant.
 */
export async function endAssignmentRow(em: EntityManager, assignmentId: string, now: Date, by: string): Promise<Entry[] | null> {
  const row = await em.findOne(OfficeAssignment, { id: assignmentId, activeMarker: 1 }, { fields: ['userId'], refresh: true })
  if (!row || (await em.nativeUpdate(OfficeAssignment, { id: assignmentId, activeMarker: 1 }, { endedAt: now, activeMarker: null })) !== 1) return null
  return endClientGrantsOfLeavers(em, [row.userId], by)
}

// The plan of the Master Elect, locked right after its group (offices, group, plan, transfers): completion needs it confirmed and tied to this group.
async function lockConfirmedPlan(em: EntityManager, planId: string, groupId: string | null): Promise<InstallationPlan> {
  const row = await em.findOne(InstallationPlan, { id: planId }, write)
  if (!row || row.state !== 'confirmed' || row.groupId !== groupId) throw refuse('CHANGED')
  return row
}
// The plan is done. Its open marker goes, so a new plan of the body may be made, and with it the right of the Elect to arrange anything.
async function closePlan(em: EntityManager, planId: string, now: Date): Promise<Entry[]> {
  if ((await em.nativeUpdate(InstallationPlan, { id: planId, state: 'confirmed' }, { state: 'done', openMarker: null, doneAt: now, updatedAt: now })) !== 1) throw refuse('CHANGED')
  const row = await em.findOneOrFail(InstallationPlan, { id: planId }, { refresh: true })
  return [{ action: 'installation.done', recordType: 'installation_plan', recordId: planId, body: row.body as Body, changes: { state: { from: 'confirmed', to: 'done' }, confirmedBy: { from: null, to: row.confirmedBy } } }]
}

/**
 * A confirmed plan that has no handover at all (every office kept or left empty) has no group to complete, so the plan itself is finished when its date has come
 * (effective_at, a copy of the Installation meeting's end). The same locks, the same `after`, the same actor as a completion.
 */
export async function finishPlan(planId: string, by: By, opts: Options): Promise<void> {
  const pre = await entityManager()
  const known = await pre.findOne(InstallationPlan, { id: uuid(planId) }, { fields: ['id'] })
  if (!known) throw refuse('NOT_FOUND')
  const offices = await lockOrder(pre, await itemOffices(pre, known.id))
  await change(by.actor, async (em) => {
    for (const id of offices) await lockOffice(em, id)
    const row = await lockConfirmedPlan(em, known.id, null)
    const now = new Date()
    if (by.userId) await mayCompleteNow(em, by.userId, row, now)
    if (!row.effectiveAt || (!opts.ignoreDate && !dateCame(row.effectiveAt, now))) throw refuse('NOT_READY', [{ reason: 'Its date has not come.' }])
    return { result: undefined, entry: [...(await closePlan(em, known.id, now)), ...(opts.after ? await opts.after(em, { members: [], group: null, now, planId: known.id, locked: new Set(offices) }) : [])] }
  })
}

/**
 * Completes one handover, or every open one of an Installation, in ONE transaction (see above). A person (`by.userId`) is asked for transfers.manage again after the locks; the schedule is not.
 * Refuses NOT_READY (with the reasons), ALREADY_DONE, HOLDER_CHANGED, ALREADY_HOLDS; CHANGED after three restarts. Returns what was completed.
 */
export async function completeTransfers(target: { transferId: string } | { groupId: string }, by: By, opts: Options): Promise<Done> {
  for (let tries = 1; ; tries++) {
    const known = await plan(target)
    try {
      return await change(by.actor, (em) => run(em, known, by, opts))
    } catch (error) {
      if ((error as { code?: string }).code !== 'RESTART') throw error
      if (tries >= 3) throw refuse('CHANGED') // the Installation kept changing: nothing was done
    }
  }
}

async function run(em: EntityManager, known: Plan, by: By, opts: Options): Promise<{ result: Done; entry: Entry[] }> {
  // 1. The offices, in id order, one statement each.
  const offices = new Map<string, Office>()
  for (const id of known.officeIds) offices.set(id, await lockOffice(em, id))
  // 2. The Installation, then its members; or the one transfer.
  let group: TransferGroup | null = null
  let members: OfficeTransfer[]
  if (known.groupId) {
    group = await lockGroup(em, known.groupId)
    if (group.status !== 'open') throw refuse(group.status === 'completed' ? 'ALREADY_DONE' : 'CHANGED')
    if (known.planId) await lockConfirmedPlan(em, known.planId, group.id)
    members = await em.find(OfficeTransfer, { groupId: known.groupId, openMarker: 1 }, { ...write, orderBy: { id: 'asc' } })
    if (members.map((m) => `${m.id}/${m.officeId}`).join() !== known.members.map((m) => `${m.id}/${m.officeId}`).join()) throw refuse('RESTART')
    if (members.some((m) => (m.route === 'installation') !== !!known.planId)) throw refuse('RESTART') // a group is of one route, and an elect group has its plan
    if (!members.length) throw refuse('NOT_READY', [{ reason: 'The Installation has no handovers.' }])
  } else members = [await lockTransfer(em, known.members[0]!.id)]
  const elect = !!known.planId // the Master Elect's route: the plan's record is the authority and the seat rule is not applied (cover.ts)
  // The person may have lost the permission while they waited. An Installation is asked in its own body, one transfer in its office's (the scope of each office is the locked row's).
  const open = await openBodies(em)
  for (const officeId of new Set(members.map((m) => m.officeId))) { const scope = scopeOf(offices.get(officeId)!); if (scope !== 'installation' && !open.includes(scope)) throw refuse('CHANGED') } // a closed body completes nothing, the schedule included
  const now = new Date()
  if (by.userId && known.planId) await mayCompleteNow(em, by.userId, (await em.findOneOrFail(InstallationPlan, { id: known.planId }, write)), now) // the Elect's button, or a manager of handovers (installation/right.ts)
  else if (by.userId) {
    if (group) await mayNow(em, by.userId, 'transfers.manage', group.body as Body)
    for (const officeId of new Set(members.map((m) => m.officeId))) await mayNow(em, by.userId, 'transfers.manage', scopeOf(offices.get(officeId)!)) // an Installation may hold the Administrator's handover
  }

  // 3. Is every one ready, in the locked state? One that is not stops all of them.
  const problems: { transferId: string; office: string; reason: string }[] = []
  for (const t of members) {
    if (!group && t.status === 'completed') throw refuse('ALREADY_DONE')
    const approvals = await em.find(TransferApproval, { transferId: t.id }, write)
    const reason = notReady({ status: t.status, heldAt: t.heldAt, incomingUserId: t.incomingUserId, effectiveAt: group ? group.effectiveAt : t.effectiveAt }, approvals.map((a) => a.decision), { ignoreDate: opts.ignoreDate, now })
    const office = offices.get(t.officeId)!
    // The office may have been archived or have lost seats since the handover began; the seat rule is looked at with the seat's permissions as they are now.
    // By the schedule, the starter must still manage handovers: read now, before anything of this transaction is ended (an Installation may end the starter's own seat).
    const starterGone = !elect && !by.userId && !(await heldHere(em, await holdings(em, t.createdBy, LockMode.PESSIMISTIC_READ), scopeOf(office))).has('transfers.manage')
    const why = reason ?? (starterGone ? STARTER_GONE : office.archivedAt ? 'The office has been archived.' : t.seat > office.seats ? 'The office no longer has that seat.' : !elect && !(await standsBehind(em, t, approvals)) ? NOT_COVERED : null)
    if (why) problems.push({ transferId: t.id, office: office.name, reason: why })
  }
  if (problems.length) throw refuse('NOT_READY', problems)

  const entries: Entry[] = []
  const left = new Set<string>()
  const leaving = new Map<string, string | null>() // transfer -> the person who held the seat
  const mastersOf = new Map<string, string[]>() // the Master of each body the handovers are in: a chapter's are told to nobody of the lodge's
  for (const scope of new Set(members.map((t) => scopeOf(offices.get(t.officeId)!)))) { const master = await officeByHead(em, scope); mastersOf.set(scope, master ? await holdersOf(em, master.id) : []) }
  // Two passes, so that people who exchange seats of one office (or any chain of them) do not meet their own old seat: first every outgoing assignment is locked,
  // checked and ended, then every incoming one is checked and started. All in this one transaction, so the order shows to nobody.
  const outgoingOf = new Map<string, OfficeAssignment | null>()
  const outgoingEnded = new Set<string>() // elect route: the holder had already gone
  const incomingOf = new Map<string, string>() // transfer -> the person who takes the seat
  for (const t of members) {
    // 4. The outgoing assignment is still the active one (or the vacant seat is still vacant).
    let outgoing: OfficeAssignment | null = null
    if (t.outgoingAssignmentId) {
      outgoing = await em.findOne(OfficeAssignment, { id: t.outgoingAssignmentId }, write)
      if (!outgoing || outgoing.officeId !== t.officeId) throw refuse('HOLDER_CHANGED')
      if (outgoing.activeMarker !== 1) {
        // The holder was ended after the handover was arranged (a death, an Administrator): on the elect route that is a vacant seat, unless somebody else was put in it.
        if (!elect || (await em.find(OfficeAssignment, { officeId: t.officeId, capacity: t.capacity, seat: t.seat, activeMarker: 1 }, write)).length) throw refuse('HOLDER_CHANGED')
        outgoing = null
        outgoingEnded.add(t.id)
      }
    } else if ((await em.find(OfficeAssignment, { officeId: t.officeId, capacity: t.capacity, seat: t.seat, activeMarker: 1 }, write)).length) throw refuse('HOLDER_CHANGED')
    outgoingOf.set(t.id, outgoing)
    // 5. No separate last-Administrator check: the successor is made in the same transaction (second pass), so the office is never empty at a commit.
    // 6. End the outgoing assignment (all of them, then one flush).
    if (outgoing) {
      const ended = await endAssignmentRow(em, outgoing.id, now, by.userId ?? outgoing.userId)
      if (!ended) throw refuse('HOLDER_CHANGED')
      entries.push(...ended)
      left.add(outgoing.userId)
      leaving.set(t.id, outgoing.userId)
    }
  }
  await em.flush()
  for (const t of members) {
    const office = offices.get(t.officeId)!
    const outgoing = outgoingOf.get(t.id) ?? null
    // A person the elect route named by address only gets an account now, in this transaction, as assignPerson does (no access comes from it but this seat).
    let incomingId = t.incomingUserId
    if (!incomingId) {
      if (!elect) throw refuse('CHANGED')
      const user = (await em.findOne(User, { email: t.incomingEmail }, write)) ?? em.create(User, { email: t.incomingEmail })
      await em.flush()
      incomingId = user.id
      if ((await em.nativeUpdate(OfficeTransfer, { id: t.id, incomingUserId: null }, { incomingUserId: incomingId })) !== 1) throw refuse('CHANGED')
    }
    incomingOf.set(t.id, incomingId)
    if ((await em.find(OfficeAssignment, { officeId: t.officeId, userId: incomingId, activeMarker: 1 }, write)).length) throw refuse('ALREADY_HOLDS') // not both capacities, not two seats
    // 7. Then, the incoming ones: the new assignment, then flush. A person appointed again has no gap: both are in this one commit.
    const started = em.create(OfficeAssignment, { officeId: t.officeId, userId: incomingId, capacity: t.capacity, seat: t.seat, startedAt: now, endedAt: null, activeMarker: 1, transferId: t.id })
    await em.flush()
    // 8. The handover itself.
    if ((await em.nativeUpdate(OfficeTransfer, { id: t.id, status: { $in: ['accepted', 'arranged'] } }, { status: 'completed', completedAt: now, openMarker: null, updatedAt: now })) !== 1) throw refuse('CHANGED')
    entries.push(
      transferEntry('transfer.completed', t, { holder: { from: outgoing?.userId ?? null, to: incomingId }, office: { from: office.name, to: office.name }, ...(outgoingEnded.has(t.id) ? { outgoingEnded: { from: false, to: true } } : {}) }),
      ...(outgoing ? [{ action: 'office.assignment.ended', recordType: 'office_assignment', recordId: outgoing.id, officeId: t.officeId, changes: { person: { from: outgoing.userId, to: null }, office: { from: office.name, to: null } } }] : []),
      { action: 'office.assignment.started', recordType: 'office_assignment', recordId: started.id, officeId: t.officeId, changes: { person: { from: null, to: incomingId }, office: { from: null, to: office.name } } },
    )
  }
  // 9. Sessions: only of a person who now holds nothing at all, never the one of the person doing this.
  for (const userId of left) {
    if ((await em.find(OfficeAssignment, { userId, activeMarker: 1 }, { lockMode: LockMode.PESSIMISTIC_READ, refresh: true })).length) continue
    await em.nativeDelete(Session, { userId, ...(by.sessionId ? { id: { $ne: by.sessionId } } : {}) })
  }
  // 10. The Installation.
  if (group) {
    if ((await em.nativeUpdate(TransferGroup, { id: group.id, status: 'open' }, { status: 'completed' })) !== 1) throw refuse('CHANGED')
    entries.push({ action: 'transfer.group.completed', recordType: 'transfer_group', recordId: group.id, body: group.body as Body })
  }
  if (known.planId) { // the Installation of the Master Elect is done: the chairs' right to arrange ends with the plan's open state
    entries.push(...(await closePlan(em, known.planId, now)))
  }
  if (opts.after) entries.push(...(await opts.after(em, { members, group, now, planId: known.planId, locked: new Set(known.officeIds) })))
  // 11. Notices and their emails, in this same transaction.
  for (const t of members) {
    const name = offices.get(t.officeId)!.name
    const outgoingUser = leaving.get(t.id), incomingUser = incomingOf.get(t.id)!, masterHolders = mastersOf.get(scopeOf(offices.get(t.officeId)!)) ?? []
    await notify(em, 'transfer.completed.former', outgoingUser && outgoingUser !== incomingUser ? [outgoingUser] : [], t, name, { email: true })
    await notify(em, 'transfer.completed.self', [incomingUser], t, name)
    await notify(em, 'transfer.completed', [t.createdBy, ...masterHolders].filter((id) => id !== outgoingUser && id !== incomingUser), t, name, { email: false })
    if (await em.count(HandoverItem, { transferId: t.id, required: true, completedAt: null, acceptedRiskBy: null })) await notify(em, 'handover.open', [incomingUser, ...masterHolders], t, name)
  }
  return { result: { completed: members.map((m) => m.id), groupId: group?.id ?? null }, entry: entries }
}

/**
 * After a commit: the emails go now and not at the next tick. Best effort and nothing depends on it. With no mail server set up there is nothing to send.
 */
export async function sendNow(): Promise<void> {
  if (!config().smtp) return
  try { await runDue({ ...noticeHandlers, ...inviteHandlers, ...mailHandlers }, 5000) } catch (error) { console.error('Sending after a handover failed:', (error as { code?: string }).code ?? (error as Error).name) }
}

/**
 * "Complete now": ignores the planned date. The person needs transfers.manage and a sign-in within the last 15 minutes.
 */
export async function completeNow(id: unknown): Promise<Done> {
  const who = await manager(await scopeOfTransfer(id))
  const done = await completeTransfers({ transferId: uuid(id) }, { actor: who.actor, userId: who.person.id, sessionId: who.person.sessionId }, { ignoreDate: true })
  await sendNow()
  return done
}
