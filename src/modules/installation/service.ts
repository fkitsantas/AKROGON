import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import type { Actor, Entry } from '../audit/service'
import { User } from '../auth/entities'
import { normaliseEmail } from '../auth/service'
import { addNotices } from '../notices/service'
import { Office, OfficeAssignment, OfficeTransfer } from '../offices/entities'
import { forbidden, requirePermission, requireSession } from '../offices/guard'
import { isBody, type Body } from '../offices/permissions'
import { cancelGroupLocked } from '../transfers/groups'
import { refuse, text, uuid } from '../transfers/policy'
import { change, lockGroup, lockOffice } from '../transfers/service'
import { InstallationChair, InstallationItem, InstallationPlan } from './entities'
import { queueMail } from './meeting'
import { CHAIRS, HEAD, mayElectNow, secretaryOf } from './right'
import { electWarnings, type ElectWarning } from './warnings'

// Setting the Master Elect (lodge) and the Principals Elect (chapter), step B3 of #90 (docs/research/plan-calendar-and-master-elect.md). The rules, from the owner:
//  - The head of the body (the Worshipful Master, or the First Principal) or the Secretary (Scribe E.), either, sets the elect. Anyone may be chosen; the acting Senior Warden (Second Principal for the First,
//    Third for the Second) is only the suggestion; the present holder may be chosen again ("continues").
//  - The Administrator office alone may set it only while the seats of both are empty (a death), with a reason (right.ts, mayElectNow).
//  - Nobody chooses themself, except the head who continues in his own chair.
//  - The elect route skips the seat rule (the election recorded here is the authority), and the Elect is welcomed by one notice email; nothing else is emailed.
// Offices are found by role, never by name. A body whose head has no role gets NO_ROLE: the feature says so and does nothing.
// Lock order (the transfers service's, written there): the offices ascending by id, then the group, then the plan, then the group's transfers ascending, then the rows of the plan.
// Not here: arranging the officers, confirming and cancelling the plan (arrange.ts). The meeting at which the election happened is not recorded: electedMeetingId is written as null.
const SUGGESTED_FROM: Record<string, string> = { master: 'senior-warden', 'first-principal': 'second-principal', 'second-principal': 'third-principal' }
const CHOICES = ['suggested', 'other', 'continues'], HOWS = ['ballot', 'sole_nominee']
const write = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const

const roleOffice = async (em: EntityManager, body: Body, role: string) => (await em.find(Office, { body, role, archivedAt: null }, { orderBy: { id: 'asc' } }))[0] ?? null
const holderOf = async (em: EntityManager, officeId: string) => (await em.findOne(OfficeAssignment, { officeId, capacity: 'holder', activeMarker: 1 }, { orderBy: { seat: 'asc' } }))
const emailOfUser = async (em: EntityManager, userId: string) => (await em.findOneOrFail(User, { id: userId }, { fields: ['email'] })).email

async function elector(bodyValue: unknown): Promise<{ body: Body; actor: Actor & { id: string } }> {
  if (!isBody(bodyValue)) throw refuse('BAD_INPUT')
  const actor = await requirePermission('installation.elect', bodyValue)
  if (actor.kind !== 'person' || !actor.id) throw forbidden() // never the pilot secret
  return { body: bodyValue, actor: actor as Actor & { id: string } }
}

/**
 * What the page shows: for each chair, who holds it, who is suggested, and who has been chosen. Read by a holder of installation.elect in that body.
 */
export async function electView(bodyValue: unknown) {
  const { body } = await elector(bodyValue)
  const em = await entityManager()
  const plan = await em.findOne(InstallationPlan, { body, openMarker: 1 })
  const chairs = plan ? await em.find(InstallationChair, { planId: plan.id }) : []
  const out = []
  for (const role of CHAIRS[body]) {
    const office = await roleOffice(em, body, role)
    if (!office) continue
    const holder = await holderOf(em, office.id)
    const from = SUGGESTED_FROM[role] ? await roleOffice(em, body, SUGGESTED_FROM[role]!) : null
    const suggested = from ? await holderOf(em, from.id) : null
    const chosen = chairs.find((c) => c.officeId === office.id)
    out.push({
      officeId: office.id, office: office.name, role,
      holder: holder ? await emailOfUser(em, holder.userId) : null, suggestion: suggested ? await emailOfUser(em, suggested.userId) : null,
      elect: chosen ? { choice: chosen.choice, email: chosen.electEmail, how: chosen.electedHow, dispensationNote: chosen.dispensationNote } : null,
    })
  }
  const head = await roleOffice(em, body, HEAD[body])
  return { plan: plan ? { id: plan.id, state: plan.state, reason: plan.reason } : null, headSeatEmpty: !!head && !(await holderOf(em, head.id)), chairs: out }
}

/** What the Elect form sends, as typed: nothing in it is trusted yet. */
export type ElectInput = { choice: unknown; email?: unknown; how?: unknown; dispensationNote?: unknown; reason?: unknown }
/**
 * Sets or changes the Elect of one chair. Needs installation.elect in the body and a sign-in within 15 minutes; asked again after the locks (mayElectNow). Locks the offices, the group, then the plan.
 * Refuses SELF, NO_ROLE, NO_HOLDER, NO_SUGGESTION, CHANGED. A confirmed plan goes back to a draft when the person changes. History, notices and mail are in the same transaction. Returns the plan, its state and the warnings (which never refuse).
 */
export async function setElect(bodyValue: unknown, chairOfficeValue: unknown, input: ElectInput): Promise<{ planId: string; state: string; warnings: ElectWarning[] }> {
  const { body, actor } = await elector(bodyValue)
  const person = await requireSession(true)
  if (person.id !== actor.id) throw forbidden()
  const chairId = uuid(chairOfficeValue)
  if (typeof input?.choice !== 'string' || !CHOICES.includes(input.choice)) throw refuse('BAD_INPUT')
  let choice = input.choice
  let how: string | null = null
  if (choice !== 'continues') { if (typeof input.how !== 'string' || !HOWS.includes(input.how)) throw refuse('BAD_INPUT'); how = input.how }
  const typed = choice === 'other' ? normaliseEmail(input.email) : null
  if (choice === 'other' && !typed) throw refuse('BAD_INPUT')
  const note = text(input.dispensationNote, 300, false), reason = text(input.reason, 200, false)

  // What to lock is looked up first and checked again under the locks: the role of an office cannot change, and a chair archived meanwhile is refused below.
  const first = await entityManager()
  const chairRow = await first.findOne(Office, { id: chairId, body, archivedAt: null })
  if (!chairRow || !chairRow.role || !CHAIRS[body].includes(chairRow.role)) throw refuse('NOT_FOUND')
  const chairRole = chairRow.role
  const head = await roleOffice(first, body, HEAD[body])
  if (!head) throw refuse('NO_ROLE') // "the head of this body has no role: nothing is guessed from its name"
  const secretary = await secretaryOf(first, body)
  const ipm = body === 'lodge' ? await roleOffice(first, body, 'immediate-past-master') : null
  const from = SUGGESTED_FROM[chairRole] ? await roleOffice(first, body, SUGGESTED_FROM[chairRole]!) : null
  const known = await first.findOne(InstallationPlan, { body, openMarker: 1 }, { fields: ['id', 'groupId'] })
  const officeIds = [...new Set([chairId, head.id, ...(secretary ? [secretary.id] : []), ...(ipm ? [ipm.id] : []), ...(from ? [from.id] : [])])].sort()

  return change(actor, async (em) => {
    const offices = new Map<string, Office>()
    for (const id of officeIds) offices.set(id, await lockOffice(em, id))
    if (offices.get(chairId)!.archivedAt || offices.get(head.id)!.archivedAt) throw refuse('CHANGED')
    const group = known?.groupId ? await lockGroup(em, known.groupId) : null
    let plan = await em.findOne(InstallationPlan, { body, openMarker: 1 }, write)
    if ((plan?.id ?? null) !== (known?.id ?? null) || (plan?.groupId ?? null) !== (known?.groupId ?? null)) throw refuse('CHANGED')

    // Who may, asked again now that the locks are held.
    const asHead = await mayElectNow(em, person.id, body, head.id, reason) // an Administrator, or anyone else who holds the right: only while the head's seat is empty, and with a reason

    // Who is chosen.
    const present = await holderOf(em, chairId)
    let electId: string, electEmail: string
    if (choice === 'continues') {
      if (!present) throw refuse('NO_HOLDER')
      electId = present.userId; electEmail = await emailOfUser(em, electId)
    } else if (choice === 'suggested') {
      const sitting = from ? await holderOf(em, from.id) : null
      if (!sitting) throw refuse('NO_SUGGESTION') // the address is taken from the office here, never from the form
      electId = sitting.userId; electEmail = await emailOfUser(em, electId)
    } else {
      electEmail = typed!
      const user = (await em.findOne(User, { email: electEmail })) ?? em.create(User, { email: electEmail }) // an account with no access: it comes with the seat, at the Installation
      electId = user.id
    }
    if (present && present.userId === electId && choice !== 'continues') { choice = 'continues'; how = null } // the same person again is the present holder continuing
    if (electId === person.id && !(choice === 'continues' && present?.userId === person.id)) throw refuse('SELF') // nobody chooses themself, but the holder continuing
    await em.flush()

    const now = new Date()
    const entries: Entry[] = []
    if (!plan) {
      plan = em.create(InstallationPlan, { body, state: 'elect', openMarker: 1, setBy: actor.id, setByOffice: actor.officeId, reason: asHead ? null : reason })
      await em.flush()
    } else if (!asHead && (await em.nativeUpdate(InstallationPlan, { id: plan.id, state: plan.state }, { reason, updatedAt: now })) !== 1) throw refuse('CHANGED')
    const chair = await em.findOne(InstallationChair, { planId: plan.id, officeId: chairId }, write)
    const person_changed = !chair || chair.electUserId !== electId || chair.choice !== choice

    // A confirmed Installation whose chair changes goes back to a draft: its handovers are cancelled and the people stay in the list.
    let state = plan.state
    if (state === 'confirmed' && person_changed) {
      if (group) entries.push(...(await cancelGroupLocked(em, group, await em.find(OfficeTransfer, { groupId: group.id, openMarker: 1 }, { ...write, orderBy: { id: 'asc' } }))).entries)
      if ((await em.nativeUpdate(InstallationPlan, { id: plan.id, state: 'confirmed' }, { state: 'elect', groupId: null, confirmedBy: null, confirmedAt: null, updatedAt: now })) !== 1) throw refuse('CHANGED')
      await em.nativeUpdate(InstallationItem, { planId: plan.id }, { transferId: null, updatedAt: now })
      state = 'elect'
    }

    const fields = { choice, electUserId: electId, electEmail, electedMeetingId: null, electedHow: how, dispensationNote: note, previousUserId: chair && chair.electUserId !== electId ? chair.electUserId : (chair?.previousUserId ?? null), updatedAt: now }
    if (chair) await em.nativeUpdate(InstallationChair, { id: chair.id }, fields)
    else em.create(InstallationChair, { planId: plan.id, officeId: chairId, ...fields })

    // The list of officers: the chair holds the elect; in a lodge the present Master takes the Immediate Past Master's seat (a Master who continues changes nothing there).
    const put = async (officeId: string, outcome: string | null, email: string | null, recordOnly: boolean) => {
      const item = await em.findOne(InstallationItem, { planId: plan!.id, officeId, seat: 1 }, write)
      if (!item) em.create(InstallationItem, { planId: plan!.id, officeId, seat: 1, outcome, email, revision: 0, transferId: null, recordOnly, appliedAssignmentId: null, updatedBy: actor.id })
      else {
        if (item.outcome === 'person' && (outcome !== 'person' || item.email !== email)) await queueMail(em, plan!, item, 'withdrawn') // a person welcomed for this seat is told it is off (only if a welcome was queued for this address)
        await em.nativeUpdate(InstallationItem, { id: item.id }, { outcome, email, recordOnly, revision: item.email === email ? item.revision : item.revision + 1, transferId: null, updatedBy: actor.id, updatedAt: now })
      }
    }
    if (person_changed) { // the same person again (only the note or the way changed) leaves the list, and any handovers made from it, as they are
      await put(chairId, choice === 'continues' ? 'kept' : 'person', choice === 'continues' ? null : electEmail, body === 'chapter')
      if (ipm && choice === 'continues') await em.nativeDelete(InstallationItem, { planId: plan.id, officeId: ipm.id, seat: 1 })
      else if (ipm) await put(ipm.id, present ? 'person' : null, present ? await emailOfUser(em, present.userId) : null, false)
    }
    await em.flush()

    // The warnings: they never refuse.
    const roles = await em.find(Office, { body, role: { $in: ['master', 'senior-warden', 'junior-warden'] } }, { fields: ['id'] })
    const served = await em.find(OfficeAssignment, { userId: electId, capacity: 'holder', officeId: { $in: roles.map((o) => o.id) } })
    const kept = present ? await em.count(InstallationItem, { officeId: chairId, outcome: 'kept', appliedAssignmentId: present.id }) : 0
    const warnings = electWarnings({ body, choice, servedYear: served.some((a) => (a.endedAt ?? now).getTime() - a.startedAt.getTime() >= 365 * 86_400_000), yearsInOffice: 1 + kept, dispensation: !!note })

    // Told: the new Elect is welcomed (the one email), the one chosen before is told in the app only.
    const about = { kind: 'installation.elect.set' as const, officeId: chairId, officeName: offices.get(chairId)!.name, recordType: 'installation_plan', recordId: plan.id }
    if (electId !== present?.userId && (!chair || chair.electUserId !== electId)) await addNotices(em, [electId], about)
    if (chair && chair.electUserId !== electId && chair.electUserId !== present?.userId) await addNotices(em, [chair.electUserId], { ...about, kind: 'installation.elect.removed' })

    entries.push({
      action: chair ? 'installation.elect.changed' : 'installation.elect.set', recordType: 'installation_plan', recordId: plan.id, officeId: chairId, body,
      changes: {
        office: { from: null, to: offices.get(chairId)!.name }, elect: { from: chair?.electEmail ?? null, to: electEmail }, choice: { from: chair?.choice ?? null, to: choice },
        ...(how ? { how: { from: chair?.electedHow ?? null, to: how } } : {}), ...(note ? { dispensation: { from: null, to: 'noted' } } : {}), ...(!asHead ? { reason: { from: null, to: reason } } : {}),
        ...(warnings.length ? { warnings: { from: null, to: warnings.map((w) => w.code).join(', ') } } : {}),
      },
    })
    return { result: { planId: plan.id, state, warnings }, entry: entries }
  })
}
