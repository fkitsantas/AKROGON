import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import { enqueue, jobStateByKey } from '../../platform/db/jobs'
import { dayKey } from '../../platform/zone'
import { personActor, forbidden, heldHere, holdings, requirePermission, requireSession } from '../offices/guard'
import type { Actor, Entry } from '../audit/service'
import { User } from '../auth/entities'
import { normaliseEmail } from '../auth/service'
import { lodgeZone } from '../lodge/zone'
import { addNotices } from '../notices/service'
import { Meeting } from '../meetings/entities'
import { Office, OfficeAssignment, OfficeTransfer, TransferGroup } from '../offices/entities'
import { officesOfBody, scopeOf } from '../offices/bodies'
import { ADMIN_OFFICE_ID, isBody, type Body } from '../offices/permissions'
import { completeTransfers, finishPlan, lockOrder, sendNow, type Done } from '../transfers/complete'
import { cancelGroupLocked } from '../transfers/groups'
import { RESEND_GAP_MS, dateCame, refuse, text, uuid } from '../transfers/policy'
import { cancelLocked, change, createTransfer, lockGroup, lockOffice, lockTransfer } from '../transfers/service'
import { afterInstallation } from './apply'
import { checkInstallationMeeting, lockMeeting, queueMail, setMoment } from './meeting'
import { InstallationChair, InstallationItem, InstallationMail, InstallationPlan } from './entities'
import { CHAIRS, HEAD, mayArrange, mayCompleteNow, mayElectNow, secretaryOf } from './right'

// Arranging the officers, confirming, correcting and cancelling, step B4 of #90 (docs/research/plan-calendar-and-master-elect.md, sections 3, 4, 6). The owner's rules:
//  - The Master Elect (the First Principal Elect in a chapter) arranges each officer's handover after speaking to the person himself: there is no acceptance and no validation. The
//    person gets one welcome email saying they take over on the day of the Installation, and everything takes effect together on that day (the engine, complete.ts).
//  - Only the head chair's Elect arranges (mayArrange, right.ts), and it gives nothing else. When the Elect's place is empty an Administrator may, with a reason.
//  - A Master who continues is still the Master Elect, and his own seat is `kept`.
// Every function here asks for the signed-in person (within 15 minutes) and asks the right again after the locks. LOCK ORDER (transfers/service.ts): the offices of the body ascending
// (the Administrator's first, which no body holds), then the group, then the plan, then the transfers in id order.
// The day of the Installation is the end of its meeting (B5, issue 124): confirm takes the meeting, and meeting.ts keeps the date in step. Left out: the emails for a changed arrangement (the owner
// asked for the welcome only; a cancelled plan keeps its cancellation email); the warning of too many offices for one person (question Q5 of the plan); no "keep every office" button for the chair seats.
const write = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const
const OUTCOMES = ['person', 'kept', 'vacant']
const seatOf = (value: unknown): number => {
  const n = value === undefined || value === null || value === '' ? 1 : typeof value === 'string' && /^\d{1,2}$/.test(value.trim()) ? Number(value) : value
  if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > 20) throw refuse('BAD_INPUT')
  return n
}
// The election, not the Master Elect, chose these: the screen records the result (Treasurer and Tyler of a lodge; in a chapter the Principals, the Treasurer and, unless the
// chapter has resolved that the Principals appoint, every other office).
const recordOnlyFor = (body: Body, role: string | null, appoint: boolean) => body === 'lodge' ? role === 'treasurer' || role === 'tyler' : !appoint || (!!role && ['first-principal', 'second-principal', 'third-principal', 'treasurer'].includes(role))
const holderAt = (em: EntityManager, officeId: string, seat: number) => em.findOne(OfficeAssignment, { officeId, capacity: 'holder', seat, activeMarker: 1 }, write)
const emailOfUser = async (em: EntityManager, userId: string) => (await em.findOneOrFail(User, { id: userId }, { fields: ['email'] })).email

type Ctx = { em: EntityManager; plan: InstallationPlan; group: TransferGroup | null; offices: Map<string, Office>; items: InstallationItem[]; via: 'elect' | 'admin'; actor: Actor & { id: string }; now: Date; reason: string | null }
const viaChange = (c: Ctx): Entry['changes'] => (c.via === 'admin' ? { reason: { from: null, to: c.reason } } : {})

// The skeleton of every change: the person, the locks in order, the plan re-read, the right asked again, the items read under the plan's lock.
// `meetingValue`, when a change names a meeting, is locked FIRST (before the offices): the meeting's own changes start from that lock, so both go in the same order.
// A press that changes nothing (the seats are all decided already, the handovers are all made, the meeting is the one linked) has nothing to put in the history: the transaction is
// ended with its answer and nothing is written, which an audited change would refuse.
class Unchanged<T> extends Error { result: T; constructor(result: T) { super('UNCHANGED'); this.result = result } } // no parameter property: the tests strip types only
async function inPlan<T>(planValue: unknown, reasonValue: unknown, work: (c: Ctx, meeting: Meeting | null) => Promise<{ result: T; entry: Entry[] }>, meetingValue: unknown = null): Promise<T> {
  const person = await requireSession(true)
  const planId = uuid(planValue), reason = text(reasonValue, 200, false), meetingGiven = meetingValue === null || meetingValue === undefined || meetingValue === '' || meetingValue === 'linked' ? null : uuid(meetingValue)
  const pre = await entityManager()
  const known = await pre.findOne(InstallationPlan, { id: planId }, { fields: ['id', 'body', 'groupId', 'meetingId', 'state'] })
  if (!known || !isBody(known.body)) throw refuse('NOT_FOUND')
  const meetingId = meetingGiven ?? (meetingValue === 'linked' ? known.meetingId : null)
  const wanted = [...(await officesOfBody(pre, known.body, { archived: false })).map((o) => o.id), ...(await pre.find(InstallationItem, { planId }, { fields: ['officeId'] })).map((i) => i.officeId)]
  const ids = await lockOrder(pre, wanted)
  const actor = personActor(person, null, null) as Actor & { id: string }
  return change(actor, async (em) => {
    const now = new Date()
    const locked = meetingId ? await lockMeeting(em, meetingId) : null
    const offices = new Map<string, Office>()
    for (const id of ids) offices.set(id, await lockOffice(em, id))
    const group = known.groupId ? await lockGroup(em, known.groupId) : null
    const plan = await em.findOne(InstallationPlan, { id: planId }, write)
    if (!plan || (plan.groupId ?? null) !== (known.groupId ?? null) || (meetingId && (plan.state !== known.state || (meetingGiven === null && plan.meetingId !== meetingId)))) throw refuse('CHANGED') // what was locked for is what is there
    const via = await mayArrange(em, plan, person.id, reason) // asked again now that the locks are held
    const meeting = meetingId ? checkInstallationMeeting(locked, known.body, now, known.state === 'elect' || meetingGiven !== null) : null // after the right is asked: nobody who may not learns of a meeting
    const items = await em.find(InstallationItem, { planId }, { ...write, orderBy: { id: 'asc' } })
    if (items.some((i) => !offices.has(i.officeId))) throw refuse('CHANGED') // an item appeared for an office that was not locked: begin again
    const done = await work({ em, plan, group, offices, items, via, actor, now, reason }, meeting)
    if (!done.entry.length) throw new Unchanged(done.result)
    return done
  }).catch((error) => { if (error instanceof Unchanged) return error.result as T; throw error })
}

// The group of the confirmed plan, made when the first handover is needed.
async function groupOf(c: Ctx, entries: Entry[]): Promise<TransferGroup> {
  if (c.group) return c.group
  const name = c.plan.effectiveAt ? `Installation ${dayKey(c.plan.effectiveAt, await lodgeZone())}` : 'Installation' // no moment while its meeting is cancelled
  const group = c.em.create(TransferGroup, { name, effectiveAt: c.plan.effectiveAt, body: c.plan.body, status: 'open', createdBy: c.actor.id })
  await c.em.flush()
  if ((await c.em.nativeUpdate(InstallationPlan, { id: c.plan.id, state: 'confirmed', groupId: null }, { groupId: group.id, updatedAt: c.now })) !== 1) throw refuse('CHANGED')
  entries.push({ action: 'transfer.group.created', recordType: 'transfer_group', recordId: group.id, body: c.plan.body as Body, changes: { name: { from: null, to: name } } })
  c.group = group
  return group
}

// The welcome: one row and one job for this address and this revision of the item, never a second.
async function welcome(c: Ctx, item: InstallationItem, revision: number, email: string) {
  let mail = await c.em.findOne(InstallationMail, { itemId: item.id, kind: 'welcome', revision, seq: 1 })
  if (!mail) { mail = c.em.create(InstallationMail, { planId: c.plan.id, itemId: item.id, kind: 'welcome', email, revision, seq: 1 }); await c.em.flush() }
  await enqueue(c.em, { kind: 'installation.mail', key: `installation.mail:${mail.id}`, payload: { mailId: mail.id } })
}

// The arranged handover of one `person` item of a confirmed plan, when it has none.
async function makeTransfer(c: Ctx, item: InstallationItem, entries: Entry[]) {
  const office = c.offices.get(item.officeId)!
  if (office.archivedAt || item.seat > office.seats) throw refuse('CHANGED')
  if (await c.em.count(OfficeTransfer, { officeId: item.officeId, capacity: 'holder', seat: item.seat, openMarker: 1 })) throw refuse('OPEN_TRANSFER')
  const group = await groupOf(c, entries)
  const made = await createTransfer(c.em, { officeId: item.officeId, email: item.email!, effectiveAt: null, seat: item.seat, groupId: group.id }, office, { userId: c.actor.id, officeId: null }, { status: 'arranged', route: 'installation' })
  entries.push(...made.entry)
  if ((await c.em.nativeUpdate(InstallationItem, { id: item.id, transferId: null }, { transferId: made.result.id, updatedAt: c.now })) !== 1) throw refuse('CHANGED')
  await welcome(c, item, item.revision, item.email!)
}

// The seats of the body that matter: every active office but the Administrator's, each seat.
const seatsOf = (c: Ctx) => [...c.offices.values()].filter((o) => o.id !== ADMIN_OFFICE_ID && !o.archivedAt && scopeOf(o) === c.plan.body).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name)).flatMap((o) => Array.from({ length: o.seats }, (_, i) => ({ office: o, seat: i + 1 })))

/**
 * What the page shows: every seat, its holder, what is arranged, the state of the welcome; the chairs; the meeting and the Installation meetings that could be linked (the Elect holds no
 * right to read the calendar, so the plan's page reads them here). Read by the Elect or by a holder of installation.elect (it shows addresses). `viewer`: elect (may arrange), manager
 * (reads; arranging is the Elect's, or an Administrator's when the Elect's place is empty).
 */
export async function planView(bodyValue: unknown) {
  if (!isBody(bodyValue)) throw refuse('BAD_INPUT')
  const person = await requireSession()
  const em = await entityManager()
  const plan = await em.findOne(InstallationPlan, { body: bodyValue, openMarker: 1 })
  const head = await em.findOne(Office, { body: bodyValue, role: HEAD[bodyValue], archivedAt: null })
  const asElect = !!plan && !!head && !!(await em.count(InstallationChair, { planId: plan.id, officeId: head.id, electUserId: person.id }))
  const canElect = (await heldHere(em, await holdings(em, person.id), bodyValue)).has('installation.elect')
  if (!asElect && !canElect) throw forbidden()
  const viewer = asElect ? ('elect' as const) : ('manager' as const)
  if (!plan) {
    const last = await em.findOne(InstallationPlan, { body: bodyValue }, { orderBy: { updatedAt: 'desc' }, fields: ['state'] })
    return { plan: null, ended: last?.state === 'done' ? ('done' as const) : null, seats: [], chairs: [], meeting: null, meetings: [], viewer, canElect }
  }
  const now = new Date()
  const items = await em.find(InstallationItem, { planId: plan.id })
  const transfers = new Map((await em.find(OfficeTransfer, { id: { $in: items.flatMap((i) => (i.transferId ? [i.transferId] : [])) } }, { fields: ['id', 'heldAt'] })).map((t) => [t.id, !!t.heldAt]))
  const seats = []
  for (const office of (await officesOfBody(em, bodyValue, { archived: false })).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))) {
    for (let seat = 1; seat <= office.seats; seat++) {
      const holder = await em.findOne(OfficeAssignment, { officeId: office.id, capacity: 'holder', seat, activeMarker: 1 })
      const item = items.find((i) => i.officeId === office.id && i.seat === seat)
      const mail = item && item.outcome === 'person' ? await em.findOne(InstallationMail, { itemId: item.id, kind: 'welcome', revision: item.revision }, { orderBy: { seq: 'desc' } }) : null
      seats.push({
        officeId: office.id, office: office.name, seat, chair: !!office.role && CHAIRS[bodyValue].includes(office.role), holder: holder ? await emailOfUser(em, holder.userId) : null,
        itemId: item?.id ?? null, outcome: item?.outcome ?? null, email: item?.email ?? null, recordOnly: item?.recordOnly ?? recordOnlyFor(bodyValue, office.role ?? null, plan.principalsAppoint), updatedAt: item?.updatedAt.toISOString() ?? null,
        known: item?.email ? (await em.count(User, { email: item.email })) > 0 : false,
        undecided: !!holder && !item?.outcome, welcome: mail ? await jobStateByKey(`installation.mail:${mail.id}`) : null, sends: mail?.seq ?? 0, resendIn: mail ? Math.max(0, Math.ceil((RESEND_GAP_MS - (now.getTime() - mail.createdAt.getTime())) / 1000)) : 0,
        held: item?.transferId ? (transfers.get(item.transferId) ?? false) : false,
      })
    }
  }
  const chairs = []
  for (const c of await em.find(InstallationChair, { planId: plan.id })) chairs.push({ office: (await em.findOne(Office, { id: c.officeId }, { fields: ['name'] }))?.name ?? '', email: c.electEmail, choice: c.choice })
  const linked = plan.meetingId ? await em.findOne(Meeting, { id: plan.meetingId }) : null
  const meetings = await em.find(Meeting, { body: bodyValue, kind: 'installation', status: 'planned', endsAt: { $gt: now } }, { orderBy: { startsAt: 'asc', id: 'asc' }, limit: 20 })
  const shown = (m: Meeting) => ({ id: m.id, title: m.title, startsAt: m.startsAt.toISOString(), endsAt: m.endsAt.toISOString(), zone: m.zone, status: m.status })
  return { plan: { id: plan.id, state: plan.state, effectiveAt: plan.effectiveAt?.toISOString() ?? null, dateCame: dateCame(plan.effectiveAt, now) }, seats, chairs, meeting: linked ? shown(linked) : null, meetings: meetings.map(shown), viewer, canElect }
}

/**
 * One seat: the present holder stays (kept), a person (an address) takes it, or it is left empty. `expectedUpdatedAt` is what the page showed (null for a seat not yet arranged):
 * two people editing the same seat, one wins and the other is told CHANGED. A person typed with the present holder's address is the holder staying. A confirmed plan changes its handover
 * at once: the old one is cancelled, the new one is made, the new person is welcomed.
 */
export async function setItem(planValue: unknown, officeValue: unknown, seatValue: unknown, expectedUpdatedAt: unknown, input: { outcome: unknown; email?: unknown; reason?: unknown }): Promise<{ outcome: string }> {
  const officeId = uuid(officeValue), seat = seatOf(seatValue)
  if (typeof input?.outcome !== 'string' || !OUTCOMES.includes(input.outcome)) throw refuse('BAD_INPUT')
  let outcome = input.outcome
  const typed = outcome === 'person' ? normaliseEmail(input.email) : null
  if (outcome === 'person' && !typed) throw refuse('BAD_INPUT')
  if (expectedUpdatedAt !== null && (typeof expectedUpdatedAt !== 'string' || Number.isNaN(Date.parse(expectedUpdatedAt)))) throw refuse('BAD_INPUT')
  return inPlan(planValue, input.reason, async (c) => {
    const office = c.offices.get(officeId)
    if (!office || office.id === ADMIN_OFFICE_ID || office.archivedAt || scopeOf(office) !== c.plan.body || seat > office.seats) throw refuse('NOT_FOUND')
    if (office.role && CHAIRS[c.plan.body as Body].includes(office.role)) throw refuse('CHAIR_ITEM') // the election is changed only by setting the Elect again
    const present = await holderAt(c.em, officeId, seat)
    let email = typed
    if (outcome === 'person' && present && (await emailOfUser(c.em, present.userId)) === typed) { outcome = 'kept'; email = null }
    if (outcome === 'kept' && !present) throw refuse('NO_HOLDER')
    if (outcome === 'vacant' || outcome === 'kept') email = null
    const item = c.items.find((i) => i.officeId === officeId && i.seat === seat) ?? null
    if ((item?.updatedAt.toISOString() ?? null) !== expectedUpdatedAt) throw refuse('CHANGED')
    if (item && item.outcome === outcome && item.email === email) return { result: { outcome }, entry: [] }
    const entries: Entry[] = []
    const recordOnly = recordOnlyFor(c.plan.body as Body, office.role ?? null, c.plan.principalsAppoint)
    const was = item ? { id: item.id, outcome: item.outcome, email: item.email, revision: item.revision } : null // what the person was told, before the row changes
    const revision = item ? item.revision + (item.email === email ? 0 : 1) : 0
    const fields = { outcome, email, recordOnly, revision, updatedBy: c.actor.id, updatedAt: c.now }
    let row: InstallationItem
    if (item) {
      if ((await c.em.nativeUpdate(InstallationItem, { id: item.id, updatedAt: item.updatedAt }, fields)) !== 1) throw refuse('CHANGED')
      row = Object.assign(item, fields)
    } else {
      row = c.em.create(InstallationItem, { planId: c.plan.id, officeId, seat, transferId: null, appliedAssignmentId: null, ...fields })
      try { await c.em.flush() } catch (error) { if ((error as { code?: string }).code === '23505' || (error as { errno?: number }).errno === 1062) throw refuse('CHANGED'); throw error }
    }
    if (was && was.outcome === 'person' && (outcome !== 'person' || email !== was.email)) await queueMail(c.em, c.plan, was, 'withdrawn') // told, by the address they gave, that it is off (a welcome was sent to it, even when the plan is a draft again)
    if (c.plan.state === 'confirmed') { // the handover follows the arrangement, in this same transaction
      if (item?.transferId) {
        const old = await lockTransfer(c.em, item.transferId, { viaPlan: true })
        if (old.openMarker === 1) entries.push(await cancelLocked(c.em, old, office.name))
        await c.em.nativeUpdate(InstallationItem, { id: item.id }, { transferId: null })
        row.transferId = null
      }
      if (outcome === 'person') await makeTransfer(c, row, entries)
      if (c.group && !(await c.em.count(OfficeTransfer, { groupId: c.group.id, openMarker: 1 }))) { // nothing left to hand over: the plan has no group, and the tick finishes it by its date
        entries.push(...(await cancelGroupLocked(c.em, c.group, [])).entries)
        await c.em.nativeUpdate(InstallationPlan, { id: c.plan.id, state: 'confirmed' }, { groupId: null, updatedAt: c.now })
      }
    }
    entries.push({ action: 'installation.item.set', recordType: 'installation_plan', recordId: c.plan.id, officeId, body: c.plan.body as Body, changes: { office: { from: office.name, to: office.name }, outcome: { from: item?.outcome ?? null, to: outcome }, ...(email !== (item?.email ?? null) ? { person: { from: item?.email ?? null, to: email } } : {}), ...viaChange(c) } })
    return { result: { outcome }, entry: entries }
  })
}

/**
 * "Keep everyone who is not decided": every seat that has a holder and no decision becomes `kept`, in one press.
 */
export async function keepAllUndecided(planValue: unknown, reasonValue?: unknown): Promise<{ kept: number }> {
  return inPlan(planValue, reasonValue, async (c) => {
    let kept = 0
    for (const { office, seat } of seatsOf(c)) {
      if (office.role && CHAIRS[c.plan.body as Body].includes(office.role)) continue
      const item = c.items.find((i) => i.officeId === office.id && i.seat === seat)
      if (item?.outcome || !(await holderAt(c.em, office.id, seat))) continue
      const fields = { outcome: 'kept', email: null, recordOnly: recordOnlyFor(c.plan.body as Body, office.role ?? null, c.plan.principalsAppoint), updatedBy: c.actor.id, updatedAt: c.now }
      if (item) { if ((await c.em.nativeUpdate(InstallationItem, { id: item.id, outcome: null }, fields)) !== 1) throw refuse('CHANGED') } else c.em.create(InstallationItem, { planId: c.plan.id, officeId: office.id, seat, revision: 0, transferId: null, appliedAssignmentId: null, ...fields })
      kept++
    }
    await c.em.flush()
    return { result: { kept }, entry: kept ? [{ action: 'installation.items.kept', recordType: 'installation_plan', recordId: c.plan.id, body: c.plan.body as Body, changes: { kept: { from: 0, to: kept }, ...viaChange(c) } }] : [] }
  })
}

/**
 * Confirm: the Installation meeting (given, or the one already linked), every seat decided, every chair recorded. The moment is the meeting's planned end, copied to the plan and its group
 * and kept there by meeting.ts when the meeting moves; the meeting is locked first and must be planned and still to come. One group, one arranged handover per seat whose person changes, one
 * welcome each. A kept or empty seat is applied on the day by the completion (apply.ts). Pressing it again, or after a restore, makes only what is missing, whatever the meeting is by then.
 */
export async function confirm(planValue: unknown, input: { meeting?: unknown; reason?: unknown } = {}): Promise<{ transfers: number }> {
  return inPlan(planValue, input?.reason, async (c, meeting) => {
    const body = c.plan.body as Body
    if (c.plan.state !== 'elect' && c.plan.state !== 'confirmed') throw refuse('CHANGED')
    const first = c.plan.state === 'elect'
    if (first && !meeting) throw refuse('NO_MEETING') // the Installation is on the calendar first
    if (!first && meeting && meeting.id !== c.plan.meetingId) throw refuse('BAD_INPUT') // another meeting is linked by linkMeeting
    const effectiveAt = first ? meeting!.endsAt : c.plan.effectiveAt
    const chairs = await c.em.find(InstallationChair, { planId: c.plan.id }, write)
    for (const office of c.offices.values()) if (!office.archivedAt && scopeOf(office) === body && office.role && CHAIRS[body].includes(office.role) && !chairs.some((x) => x.officeId === office.id)) throw refuse('NO_ELECT')
    const undecided = seatsOf(c).filter(({ office, seat }) => !c.items.find((i) => i.officeId === office.id && i.seat === seat)?.outcome)
    const open: string[] = []
    for (const { office, seat } of undecided) if (await holderAt(c.em, office.id, seat)) open.push(office.name)
    if (open.length) throw refuse('UNDECIDED', open)
    const entries: Entry[] = []
    if (first) {
      if ((await c.em.nativeUpdate(InstallationPlan, { id: c.plan.id, state: 'elect' }, { state: 'confirmed', meetingId: meeting!.id, effectiveAt, confirmedBy: c.actor.id, confirmedAt: c.now, updatedAt: c.now })) !== 1) throw refuse('CHANGED')
      c.plan.state = 'confirmed'; c.plan.effectiveAt = effectiveAt; c.plan.meetingId = meeting!.id
      entries.push({ action: 'installation.confirmed', recordType: 'installation_plan', recordId: c.plan.id, body, changes: { effectiveAt: { from: null, to: effectiveAt!.toISOString() }, meeting: { from: null, to: meeting!.id }, ...viaChange(c) } })
    }
    let made = 0
    const leaving = new Set<string>()
    for (const item of c.items) {
      const office = c.offices.get(item.officeId)!
      if (item.outcome === 'person' && !item.transferId) { await makeTransfer(c, item, entries); made++ }
      if (first && (item.outcome === 'person' || item.outcome === 'vacant')) { const holder = await holderAt(c.em, item.officeId, item.seat); if (holder) leaving.add(`${holder.userId}|${office.id}`) }
    }
    if (first) { // told in the app, once: the holders who leave, and the chairs
      for (const key of leaving) { const [userId, officeId] = key.split('|') as [string, string]; await addNotices(c.em, [userId], { kind: 'installation.confirmed', officeId, officeName: c.offices.get(officeId)!.name, recordType: 'installation_plan', recordId: c.plan.id }) }
      const head = [...c.offices.values()].find((o) => o.role === HEAD[body] && !o.archivedAt)
      if (head) await addNotices(c.em, chairs.map((x) => x.electUserId), { kind: 'installation.confirmed', officeId: head.id, officeName: head.name, recordType: 'installation_plan', recordId: c.plan.id })
    }
    return { result: { transfers: made }, entry: entries }
  }, input?.meeting ?? 'linked')
}

/**
 * "Send again" for a welcome whose job failed or is uncertain (it died, and nobody can tell whether the mail left): a new row and job, at most three sends in all, 60 seconds apart.
 * Never automatic. A welcome that was handed to the mail server is not sent again, and neither is one for an address that is no longer in the list (the item's revision is the guard).
 */
export async function resendMail(itemValue: unknown, reasonValue?: unknown): Promise<{ sequence: number }> {
  await requireSession(true) // before anything is looked up: nobody signed in learns whether an item exists
  const itemId = uuid(itemValue)
  const found = await (await entityManager()).findOne(InstallationItem, { id: itemId }, { fields: ['planId'] })
  if (!found) throw refuse('NOT_FOUND')
  return inPlan(found.planId, reasonValue, async (c) => {
    const item = c.items.find((i) => i.id === itemId)
    if (!item || item.outcome !== 'person' || !item.email || c.plan.state !== 'confirmed') throw refuse('CHANGED')
    const last = await c.em.findOne(InstallationMail, { itemId, kind: 'welcome', revision: item.revision }, { ...write, orderBy: { seq: 'desc' } })
    const state = last ? await jobStateByKey(`installation.mail:${last.id}`) : null
    if (!last || (state !== 'failed' && state !== 'uncertain')) throw refuse('NOTHING_TO_SEND')
    if (last.seq >= 3) throw refuse('LIMIT')
    const wait = RESEND_GAP_MS - (c.now.getTime() - last.createdAt.getTime())
    if (wait > 0) throw refuse('TOO_SOON', { seconds: Math.ceil(wait / 1000) })
    const mail = c.em.create(InstallationMail, { planId: c.plan.id, itemId, kind: 'welcome', email: item.email, revision: item.revision, seq: last.seq + 1 })
    await c.em.flush()
    await enqueue(c.em, { kind: 'installation.mail', key: `installation.mail:${mail.id}`, payload: { mailId: mail.id } })
    const office = c.offices.get(item.officeId)!
    return { result: { sequence: mail.seq }, entry: [{ action: 'installation.mail.resent', recordType: 'installation_plan', recordId: c.plan.id, officeId: item.officeId, body: c.plan.body as Body, changes: { office: { from: office.name, to: office.name }, sends: { from: last.seq, to: mail.seq }, ...viaChange(c) } }] }
  })
}

/**
 * "Link another meeting": the Installation meeting was cancelled or is wrong. The Elect (or the Administrator, with a reason, when no Elect is recorded) names a planned Installation meeting of the
 * body still to come; a confirmed plan and its group take its end at once, and the people are told it moved, as when the meeting moves.
 */
export async function linkMeeting(planValue: unknown, meetingValue: unknown, reasonValue?: unknown): Promise<'linked'> {
  const meetingId = uuid(meetingValue)
  return inPlan(planValue, reasonValue, async (c, meeting) => {
    if (c.plan.openMarker !== 1 || !meeting) throw refuse('CHANGED')
    if (meeting.id === c.plan.meetingId) return { result: 'linked' as const, entry: [] }
    const before = c.plan.meetingId
    if ((await c.em.nativeUpdate(InstallationPlan, { id: c.plan.id, openMarker: 1 }, { meetingId: meeting.id, updatedAt: c.now })) !== 1) throw refuse('CHANGED')
    c.plan.meetingId = meeting.id
    const entries: Entry[] = [{ action: 'installation.meeting.linked', recordType: 'installation_plan', recordId: c.plan.id, body: c.plan.body as Body, changes: { meeting: { from: before, to: meeting.id }, ...viaChange(c) } }]
    if (c.plan.state === 'confirmed') entries.push(...(await setMoment(c.em, c.plan, c.group, meeting.endsAt, 'linked', c.now)))
    return { result: 'linked' as const, entry: entries }
  }, meetingId)
}

/**
 * Cancelling the whole Installation: the Master or the Secretary (mayElectNow, right.ts), or an Administrator only while both seats are empty, with a reason. The present officers stay; the arrangements and the handovers are cancelled.
 */
export async function cancelPlan(planValue: unknown, reasonValue?: unknown): Promise<'cancelled'> {
  const planId = uuid(planValue)
  const known = await (await entityManager()).findOne(InstallationPlan, { id: planId }, { fields: ['id', 'body', 'groupId'] })
  if (!known || !isBody(known.body)) throw refuse('NOT_FOUND')
  const body = known.body
  const actor = await requirePermission('installation.elect', body)
  if (actor.kind !== 'person' || !actor.id) throw forbidden() // never the pilot secret
  const person = await requireSession(true)
  if (person.id !== actor.id) throw forbidden()
  const reason = text(reasonValue, 200, false)
  const pre = await entityManager()
  const head = await pre.findOne(Office, { body, role: HEAD[body], archivedAt: null })
  if (!head) throw refuse('NO_ROLE')
  const secretary = await secretaryOf(pre, body)
  const ids = await lockOrder(pre, [head.id, ...(secretary ? [secretary.id] : []), ...(await pre.find(InstallationItem, { planId }, { fields: ['officeId'] })).map((i) => i.officeId)])
  return change(actor, async (em) => {
    for (const id of ids) await lockOffice(em, id)
    const group = known.groupId ? await lockGroup(em, known.groupId) : null
    const plan = await em.findOne(InstallationPlan, { id: planId }, write)
    if (!plan || (plan.groupId ?? null) !== (known.groupId ?? null) || plan.openMarker !== 1) throw refuse('CHANGED')
    const asHead = await mayElectNow(em, person.id, body, head.id, reason)
    const entries: Entry[] = []
    if (group) entries.push(...(await cancelGroupLocked(em, group, await em.find(OfficeTransfer, { groupId: group.id, openMarker: 1 }, { ...write, orderBy: { id: 'asc' } }))).entries)
    if ((await em.nativeUpdate(InstallationPlan, { id: planId, openMarker: 1 }, { state: 'cancelled', openMarker: null, updatedAt: new Date() })) !== 1) throw refuse('CHANGED')
    if (plan.state === 'confirmed') for (const item of await em.find(InstallationItem, { planId, outcome: 'person' })) await queueMail(em, plan, item, 'cancelled') // told by their address that it is off
    const told = [...(await em.find(InstallationChair, { planId })).map((x) => x.electUserId), ...(await em.find(User, { email: { $in: (await em.find(InstallationItem, { planId, outcome: 'person' })).flatMap((i) => (i.email ? [i.email] : [])) } }, { fields: ['id'] })).map((u) => u.id)]
    await addNotices(em, told.filter((id) => id !== person.id), { kind: 'installation.cancelled', officeId: head.id, officeName: head.name, recordType: 'installation_plan', recordId: planId })
    entries.push({ action: 'installation.cancelled', recordType: 'installation_plan', recordId: planId, body, changes: { state: { from: plan.state, to: 'cancelled' }, ...(!asHead ? { reason: { from: null, to: reason } } : {}) } })
    return { result: 'cancelled' as const, entry: entries }
  })
}

/**
 * "Complete now" by the Elect, once the day has come (the engine asks, with the plan's lock: mayCompleteNow). Starts from the plan and finds its group; a plan with no handover at all is
 * finished by finishPlan. A manager of handovers may use the existing "Complete all now" of the Installation, which also applies the kept and empty seats.
 */
export async function completeNowByElect(planValue: unknown): Promise<Done | { completed: string[]; groupId: null }> {
  const person = await requireSession(true)
  const planId = uuid(planValue)
  const em = await entityManager()
  const plan = await em.findOne(InstallationPlan, { id: planId })
  if (!plan) throw refuse('NOT_FOUND')
  await em.transactional((tx) => mayCompleteNow(tx, person.id, plan, new Date())) // the right first: what the engine would answer about the plan's state is not for a person who has none
  const by = { actor: personActor(person, null, null), userId: person.id, sessionId: person.sessionId }
  const done = plan.groupId ? await completeTransfers({ groupId: plan.groupId }, by, { ignoreDate: true, after: afterInstallation }) : await finishPlan(planId, by, { ignoreDate: true, after: afterInstallation }).then(() => ({ completed: [], groupId: null }))
  await sendNow()
  return done
}
