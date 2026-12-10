import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import { config } from '../../platform/config'
import { User } from '../auth/entities'
import { Office, OfficeAssignment, OfficeTransfer } from '../offices/entities'
import { officeByHead, officesOfBody, scopeOf, scopeOfOffice } from '../offices/bodies'
import { heldHere, holdings, requireForRecord, requirePermission, requireSession } from '../offices/guard'
import { ADMIN_OFFICE_ID, type Body, type Capacity, type RecordScope } from '../offices/permissions'
import { holdsAll, seatPermissions } from '../offices/service'
import { policyFor, readPolicy, refuse, uuid, type Policy } from './policy'
import { outgoingUser, scopeOfTransfer } from './service'

// What the "Start a handover" screen and a draft need to say BEFORE anything is sent: who will be asked to approve, and whether the Administrator may be
// added. Read only, no lock, no change. It repeats what the engine will decide (policyFor at the start, the seat rule at the send) from the same functions,
// and the engine decides again when the person presses the button: this is only the words, never the authority.

/** What the screen says before anything is sent: who will be asked to approve, and whether the Administrator's approval may be added. */
export type Plan = { approvers: string[]; adminMayJoin: boolean }
/** One seat that can be handed over: its present holder, any open handover for it, and the Plan. */
export type Choice = { officeId: string; office: string; seat: number; seats: number; holder: string | null; openId: string | null } & Plan

async function describe(em: EntityManager, policy: Policy, of: { officeId: string; scope: RecordScope; capacity: string; createdBy: string; outgoing: string | null }, memo: Map<string, unknown>): Promise<Plan> {
  const once = async <T>(key: string, make: () => Promise<T>): Promise<T> => { if (!memo.has(key)) memo.set(key, await make()); return memo.get(key) as T }
  const names = await once('names', async () => new Map((await em.find(Office, {})).map((o) => [o.id, o.name])))
  const email = of.outgoing ? await once(`email:${of.outgoing}`, async () => (await em.findOne(User, { id: of.outgoing! }, { fields: ['email'] }))?.email ?? null) : null
  const approvers = policy.approvals.map((a) => (a.kind === 'holder' ? `${email ?? 'The present holder'}, who holds it now` : `Whoever holds ${names.get(a.officeId) ?? 'another office'}`))
  const needs = await once(`needs:${of.officeId}:${of.capacity}`, () => seatPermissions(em, of.officeId, of.capacity as Capacity))
  const holds = async (userId: string | null) => (userId ? once(`holds:${userId}:${of.officeId}`, async () => holdsAll(await heldHere(em, await holdings(em, userId), of.scope), needs)) : false)
  const guaranteed = (await holds(of.createdBy)) || (policy.approvals.some((a) => a.kind === 'holder') && (await holds(of.outgoing)))
  return { approvers, adminMayJoin: !guaranteed && !policy.approvals.some((a) => a.officeId === ADMIN_OFFICE_ID) }
}

/**
 * Every seat of the body that can be handed over, with the plan for it as the person who asks would start it. The Administrator's is in every body's list.
 */
export async function startChoices(body: Body): Promise<{ choices: Choice[]; smtp: boolean }> {
  await requirePermission('transfers.manage', body)
  const person = await requireSession()
  const em = await entityManager()
  const admin = (await heldHere(em, await holdings(em, person.id), 'installation')).has('transfers.manage') // the Administrator's seats are offered to whoever may hand them over
  const offices = (await officesOfBody(em, body, { archived: false, admin })).sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'en'))
  const active = await em.find(OfficeAssignment, { capacity: 'holder', activeMarker: 1 })
  const open = await em.find(OfficeTransfer, { openMarker: 1 }, { fields: ['id', 'officeId', 'seat'] })
  const emails = new Map((await em.find(User, { id: { $in: [...new Set(active.map((a) => a.userId))] } }, { fields: ['id', 'email'] })).map((u) => [u.id, u.email]))
  const master = await officeByHead(em, body) // the Master of this body: a chapter's handover is never sent to the lodge's Master
  const masterOfficeId = master && active.some((a) => a.officeId === master.id) ? master.id : null
  const memo = new Map<string, unknown>()
  const choices: Choice[] = []
  for (const o of offices) {
    for (let seat = 1; seat <= o.seats; seat++) {
      const holder = active.find((a) => a.officeId === o.id && a.seat === seat) ?? null
      const policy = policyFor({ officeId: o.id, hasOutgoing: !!holder, masterOfficeId, adminOfficeId: ADMIN_OFFICE_ID })
      const plan = await describe(em, policy, { officeId: o.id, scope: scopeOf(o), capacity: 'holder', createdBy: person.id, outgoing: holder?.userId ?? null }, memo)
      choices.push({ officeId: o.id, office: o.name, seat, seats: o.seats, holder: holder ? (emails.get(holder.userId) ?? null) : null, openId: open.find((t) => t.officeId === o.id && t.seat === seat)?.id ?? null, ...plan })
    }
  }
  return { choices, smtp: !!config().smtp }
}

/**
 * The same words for a draft that exists: its own policy (copied onto it when it was started), and what the send will add.
 */
export async function draftPlan(id: unknown): Promise<Plan & { smtp: boolean }> {
  await requireForRecord('transfers.manage', await scopeOfTransfer(id))
  const em = await entityManager()
  const t = await em.findOne(OfficeTransfer, { id: uuid(id) })
  if (!t) throw refuse('NOT_FOUND')
  const scope = await scopeOfOffice(t.officeId, em)
  return { ...(await describe(em, readPolicy(t.policy), { officeId: t.officeId, scope, capacity: t.capacity, createdBy: t.createdBy, outgoing: await outgoingUser(em, t) }, new Map())), smtp: !!config().smtp }
}
