import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import { enqueue } from '../../platform/db/jobs'
import type { Entry } from '../audit/service'
import { Meeting } from '../meetings/entities'
import type { MeetingState } from '../meetings/hooks'
import { addNotices } from '../notices/service'
import { Notice, Office, OfficeAssignment, TransferGroup } from '../offices/entities'
import { openBodies } from '../offices/bodies'
import { scheduleActor } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { completeTransfers, finishPlan, sendNow } from '../transfers/complete'
import { momentOf, refuse } from '../transfers/policy'
import { change, lockGroup, managersOf } from '../transfers/service'
import { afterInstallation } from './apply'
import { InstallationChair, InstallationItem, InstallationMail, InstallationPlan } from './entities'
import { HEAD } from './right'

// The Installation follows its meeting (issue 90 step B5, issue 124). THE MOMENT is the one date the plan and its group carry (effective_at, and dateCame in transfers/policy.ts asks it):
// the meeting's planned end; the time the meeting was marked held, when that is earlier; none while the meeting is cancelled (so that the tick skips it, and the officers do not change).
// The owner's decision on Q2: the Installation takes effect by itself at the planned end; the Secretary marking the meeting held applies it at once; moving the meeting moves the moment.
// LOCK ORDER: the meeting first (when the change starts from it, as here, or from a plan that names it), then the offices, the group, the plan, the transfers (transfers/service.ts).
// The hook asks for no office: it changes no seat. KNOWN LIMIT: the calendar's own door (meetings/service.ts mutate) share-locks the editor's seat rows before this runs, and a completion
// write-locks them after the group, so an edit by an officer who is leaving can meet a completion in a deadlock. One of them is the victim and is run again (retrying, three times, then BUSY): nothing is half done.
const write = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const
const iso = (d: Date | null | undefined) => d?.toISOString() ?? null
const log = (what: string, error: unknown) => console.error(`${what} failed:`, (error as { code?: string }).code ?? (error as Error).name)

/**
 * The meeting of a plan, locked first (before any office). Only the lock is taken here: whether the person may, and whether the meeting is fit, is asked after the other locks
 * (checkInstallationMeeting), so that nobody who may not learns anything about a meeting.
 */
export const lockMeeting = (em: EntityManager, meetingId: string) => em.findOne(Meeting, { id: meetingId }, write)
/**
 * Fit to carry the Installation: of the plan's body (else it does not exist), an Installation, planned, and still to come. `check` false: a confirmed plan pressed again, whose meeting
 * may be held or past by now.
 */
export function checkInstallationMeeting(meeting: Meeting | null, body: string, now: Date, check = true): Meeting {
  if (!meeting || meeting.body !== body) throw refuse('NOT_FOUND')
  if (!check) return meeting
  if (meeting.kind !== 'installation' || meeting.status !== 'planned') throw refuse('BAD_MEETING')
  if (meeting.endsAt.getTime() <= now.getTime()) throw refuse('PAST_DATE')
  return meeting
}

// Who is told, read inside the transaction.
async function audience(em: EntityManager, plan: InstallationPlan) {
  const head = await em.findOne(Office, { body: plan.body, role: HEAD[plan.body as Body], archivedAt: null }, { fields: ['id', 'name'] })
  const masters = head ? (await em.find(OfficeAssignment, { officeId: head.id, capacity: 'holder', activeMarker: 1 })).map((a) => a.userId) : []
  const chairs = (await em.find(InstallationChair, { planId: plan.id })).map((c) => c.electUserId)
  const items = await em.find(InstallationItem, { planId: plan.id, outcome: { $in: ['person', 'vacant'] } })
  const leavers: string[] = []
  for (const item of items) { const holder = await em.findOne(OfficeAssignment, { officeId: item.officeId, capacity: 'holder', seat: item.seat, activeMarker: 1 }, { fields: ['userId'] }); if (holder) leavers.push(holder.userId) }
  return { head, masters, chairs, leavers, items }
}

/**
 * A mail for an address that was told (a welcome exists for this revision of the item): one row and one job, never the same twice (seq counts them).
 * `item` may be a copy of the row as it was (withdrawn: the address and revision that were told, taken before the row changed).
 */
export async function queueMail(em: EntityManager, plan: InstallationPlan, item: Pick<InstallationItem, 'id' | 'outcome' | 'email' | 'revision'>, kind: 'moved' | 'cancelled' | 'withdrawn') {
  if (item.outcome !== 'person' || !item.email || !(await em.count(InstallationMail, { itemId: item.id, kind: 'welcome', revision: item.revision }))) return
  const seq = (await em.count(InstallationMail, { itemId: item.id, kind, revision: item.revision })) + 1
  const mail = em.create(InstallationMail, { planId: plan.id, itemId: item.id, kind, email: item.email, revision: item.revision, seq })
  await em.flush()
  await enqueue(em, { kind: 'installation.mail', key: `installation.mail:${mail.id}`, payload: { mailId: mail.id } })
}

/**
 * The moment of a confirmed plan (and of its group) changes: both dates, the history, the notices and the mails, in the transaction that decided it. The group and the plan are
 * locked by the caller, in that order. `why`: moved (a new time, or the meeting is back), cancelled (the meeting is off), held (the Secretary says it is done: nobody is told, it takes effect).
 */
export async function setMoment(em: EntityManager, plan: InstallationPlan, group: TransferGroup | null, to: Date | null, why: 'moved' | 'cancelled' | 'held' | 'linked', now: Date): Promise<Entry[]> {
  const from = plan.effectiveAt
  if (iso(from) === iso(to)) return []
  if ((await em.nativeUpdate(InstallationPlan, { id: plan.id, state: 'confirmed' }, { effectiveAt: to, updatedAt: now })) !== 1) throw refuse('CHANGED')
  plan.effectiveAt = to
  const body = plan.body as Body
  const entries: Entry[] = [{ action: 'installation.rescheduled', recordType: 'installation_plan', recordId: plan.id, body, changes: { effectiveAt: { from: iso(from), to: iso(to) } } }]
  if (group) {
    if ((await em.nativeUpdate(TransferGroup, { id: group.id, status: 'open' }, { effectiveAt: to })) !== 1) throw refuse('CHANGED')
    entries.push({ action: 'transfer.group.rescheduled', recordType: 'transfer_group', recordId: group.id, body, changes: { effectiveAt: { from: iso(from), to: iso(to) } } })
  }
  if (why === 'held') return entries
  const { head, masters, chairs, leavers, items } = await audience(em, plan)
  if (head) {
    const about = { officeId: head.id, officeName: head.name, recordType: 'installation_plan', recordId: plan.id }
    if (why === 'cancelled') await addNotices(em, [...masters, ...chairs], { kind: 'installation.meeting.cancelled', ...about })
    else await addNotices(em, [...masters, ...chairs, ...leavers], { kind: 'installation.meeting.moved', ...about })
  }
  if (why !== 'cancelled') for (const item of items) await queueMail(em, plan, item, 'moved') // people with no account are told by the address they gave
  return entries
}

/**
 * Runs inside the meeting's transaction, after its row is locked and flushed, for a meeting that was made, moved, cancelled, marked held or changed in kind. Returns history entries.
 */
export async function followMeeting(em: EntityManager, before: MeetingState | null, after: MeetingState): Promise<Entry[]> {
  if (!before) return []
  const plans = await em.find(InstallationPlan, { meetingId: after.id, state: { $in: ['elect', 'confirmed', 'done'] } }, { fields: ['id', 'groupId', 'openMarker', 'state'] })
  if (!plans.length) return []
  if (before.kind === 'installation' && after.kind !== 'installation') throw refuse('HAS_PLAN') // an Installation meeting that a plan uses stays one
  const timeChanged = before.startsAt.getTime() !== after.startsAt.getTime() || before.endsAt.getTime() !== after.endsAt.getTime()
  if (plans.some((p) => p.state === 'done') && (timeChanged || after.status === 'cancelled')) throw refuse('INSTALLATION_DONE') // the officers have changed: it cannot be moved back or called off
  const open = plans.find((p) => p.openMarker === 1)
  if (!open || open.state !== 'confirmed') return [] // a plan not yet confirmed has no date to keep
  const group = open.groupId ? await lockGroup(em, open.groupId) : null
  const plan = await em.findOne(InstallationPlan, { id: open.id }, write)
  if (!plan || plan.meetingId !== after.id || plan.state !== 'confirmed' || (plan.groupId ?? null) !== (open.groupId ?? null)) throw refuse('CHANGED')
  const now = new Date(), to = momentOf(after, now)
  if (to && after.status === 'planned' && to.getTime() <= now.getTime() && plan.effectiveAt && plan.effectiveAt.getTime() <= now.getTime() && iso(to) !== iso(plan.effectiveAt)) throw refuse('INSTALLATION_PASSED') // the old time has passed: not moved into the past
  return setMoment(em, plan, group, to, after.status === 'cancelled' ? 'cancelled' : after.status === 'held' && before.status !== 'held' ? 'held' : 'moved', now)
}

/**
 * Says what happened, for the Secretary who pressed the button: null (no Installation hangs on this meeting), 'applied' (the officers changed now), 'waiting' (not yet: the next scheduled run
 * tries again, and the managers are told when it is late).
 */
export type Applied = 'applied' | 'waiting' | null
/**
 * After the commit of "marked held": the confirmed Installation of that meeting takes effect now, by the same completion the tick runs (the moment is already now or earlier).
 * Best effort: when it cannot (a handover not ready), the tick tries again and tells the managers when it is late. Nothing here decides anything.
 */
export async function applyHeldInstallation(meetingId: string): Promise<Applied> {
  const plan = await (await entityManager()).findOne(InstallationPlan, { meetingId, state: 'confirmed' }, { fields: ['id', 'groupId'] })
  if (!plan) return null
  const by = { actor: scheduleActor, userId: null, sessionId: null }
  try {
    if (plan.groupId) await completeTransfers({ groupId: plan.groupId }, by, { ignoreDate: false, after: afterInstallation })
    else await finishPlan(plan.id, by, { ignoreDate: false, after: afterInstallation })
    await sendNow()
    return 'applied'
  } catch (error) {
    if ((error as { code?: string }).code === 'ALREADY_DONE') return 'applied'
    log('Applying the Installation of a held meeting', error)
    return 'waiting'
  }
}

/** How long after its moment a confirmed Installation may wait before the managers are told: one hour. */
export const LATE_MS = 3_600_000
/**
 * A confirmed plan whose moment passed an hour ago and which has not taken effect: the Master, the chairs and the managers are told once, with where to look.
 */
export async function lateOne(planId: string): Promise<void> {
  const known = await (await entityManager()).findOne(InstallationPlan, { id: planId }, { fields: ['groupId'] }) // read before the transaction, only to know what to lock
  await change(scheduleActor, async (em) => {
    if (known?.groupId) await lockGroup(em, known.groupId)
    const plan = await em.findOne(InstallationPlan, { id: planId }, write) // a locking read first: what is read after it is as the last committer left it
    const now = Date.now()
    if (!plan || plan.state !== 'confirmed' || (plan.groupId ?? null) !== (known?.groupId ?? null) || !plan.effectiveAt || plan.effectiveAt.getTime() + LATE_MS > now) throw refuse('CHANGED')
    if (!(await openBodies(em)).includes(plan.body as Body) || (await em.count(Notice, { kind: 'installation.late', recordId: plan.id }))) throw refuse('CHANGED') // a closed body is told nothing; once only
    const { head, masters, chairs } = await audience(em, plan)
    await addNotices(em, [...masters, ...chairs, ...(await managersOf(em, plan.body as Body))], { kind: 'installation.late', officeId: head?.id ?? null, officeName: head?.name ?? null, recordType: 'installation_plan', recordId: plan.id })
    return { result: null, entry: { action: 'installation.late', recordType: 'installation_plan', recordId: plan.id, body: plan.body as Body } }
  })
}
