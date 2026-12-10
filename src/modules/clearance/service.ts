import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther, entityManager, retrying } from '../../platform/db'
import { dayKey } from '../../platform/zone'
import { audited, type Entry } from '../audit/service'
import { lodgeZone } from '../lodge/zone'
import { Membership, MembershipStatus, Person } from '../members/entities'
import { erasedActors } from '../members/erased'
import { actorShown } from '../members/names'
import { day, officer, refuse, uuid, type Officer } from '../members/shared'
import { openBodies } from '../offices/bodies'
import { requirePerson } from '../auth/session'
import { forbidden, heldHere, holdings, requireForRecord } from '../offices/guard'
import { isBody, type Body, type BodyPermission } from '../offices/permissions'
import { caseOf, type Case } from './case'
import { ClearanceRequest } from './entities'

// Requests for a clearance certificate, Rule 175 (docs/research/plan-clearance.md, issue 155). THE RULES EVERY FUNCTION HERE FOLLOWS:
//  - Opening and withdrawing need clearance.manage; stating whether the member is indebted needs clearance.state, and nobody states for his own record. Each is checked first and again
//    inside the transaction after the locks. A request of another body, or that does not exist, is answered NOT_FOUND to a person who holds the right somewhere.
//  - Reading needs either permission in the body. Arrears never stop a request: the statement is a fact on the certificate.
//  - Audit entries name what was done, never the statement itself.
// Errors have a `code`: FORBIDDEN, NOT_FOUND, BAD_INPUT, DECEASED (no certificate for a deceased member), EXISTS (the person has an open request), NOT_OPEN, CHANGED.
const CHANNELS = ['in_person', 'letter', 'email'] as const
const lockWrite = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const
const lockTimeout = (error: unknown) => { const { errno, code } = (error ?? {}) as { errno?: number; code?: string }; return errno === 1205 || code === 'ER_LOCK_WAIT_TIMEOUT' || code === '55P03' }
const asBody = (value: unknown): Body => { if (!isBody(value)) throw refuse('BAD_INPUT'); return value }
const entry = (action: string, r: ClearanceRequest, fields?: string): Entry => ({ action, recordType: 'clearance_request', recordId: r.id, body: r.body as Body, ...(fields ? { changes: { details: { from: null, to: fields } } } : {}) })
const optionalDay = (value: unknown, today: string): string | null => (value === undefined || value === null || value === '' ? null : day(value, today))

// Run `work` as one audited change. The work locks its row first and then calls `still`, which reads the officer's right again; so a right taken away a moment ago is not used.
async function mutate<T>(actor: Officer, work: (em: EntityManager) => Promise<{ result: T; entry: Entry | Entry[] }>): Promise<T> {
  try { return await retrying(() => audited(actor, work)) } catch (error) {
    if (lockTimeout(error) || changedByOther(error)) throw refuse('CHANGED')
    throw error
  }
}
const still = async (em: EntityManager, actor: Officer, permission: BodyPermission, body: Body) => {
  if (!(await heldHere(em, await holdings(em, actor.id, LockMode.PESSIMISTIC_READ), body)).has(permission) || !(await openBodies(em)).includes(body)) throw forbidden()
}

// The scope of the request named by an id, then the guard, so that another body's request is not there.
async function ofRequest(permission: BodyPermission, value: unknown): Promise<{ actor: Officer; id: string; body: Body }> {
  let found: Pick<ClearanceRequest, 'id' | 'body'> | null = null
  try { found = await (await entityManager()).findOne(ClearanceRequest, { id: uuid(value) }, { fields: ['id', 'body'] }) } catch { /* not an id */ }
  const actor = await requireForRecord(permission, found && isBody(found.body) ? found.body : 'any')
  if (!actor.id) throw forbidden()
  if (!found) throw refuse('NOT_FOUND')
  return { actor: actor as Officer, id: found.id, body: found.body as Body }
}

// Start a request. The member's status rows decide the case; a deceased member has none.
export async function openRequest(bodyValue: unknown, personIdValue: unknown, input: Record<string, unknown>): Promise<{ id: string }> {
  const body = asBody(bodyValue), actor = await officer('clearance.manage', body), personId = uuid(personIdValue)
  const channel = (CHANNELS as readonly unknown[]).includes(input.channel) ? (input.channel as string) : (() => { throw refuse('BAD_INPUT') })()
  const today = dayKey(new Date(), await lodgeZone()), requestedOn = optionalDay(input.requestedOn, today) ?? today
  return mutate(actor, async (em) => {
    const membership = await em.findOne(Membership, { personId, body }, lockWrite)
    await still(em, actor, 'clearance.manage', body)
    const person = membership && !membership.erasedAt ? await em.findOne(Person, { id: personId }) : null
    if (!membership || !person || person.anonymisedAt || person.deletedAt) throw refuse('NOT_FOUND')
    const rows = await em.find(MembershipStatus, { membershipId: membership.id }, { refresh: true })
    const found = caseOf(rows)
    if (found.kind === 'none') throw refuse(found.reason === 'deceased' ? 'DECEASED' : 'NOT_FOUND')
    if (await em.count(ClearanceRequest, { personId, body, openMarker: 1 })) throw refuse('EXISTS')
    const r = em.create(ClearanceRequest, { body, personId, requestedOn, channel, status: 'open', openMarker: 1, createdBy: actor.id })
    await em.flush()
    return { result: { id: r.id }, entry: entry('clearance.opened', r) }
  })
}

// The Treasurer's statement: whether the member is indebted, the day he has paid to, and (when indebted) the day a debt was discharged. While the request is open it may be stated again.
export async function stateStanding(idValue: unknown, input: Record<string, unknown>): Promise<void> {
  const { actor, id, body } = await ofRequest('clearance.state', idValue)
  const indebted = input.indebted === true || input.indebted === 'yes' ? true : input.indebted === false || input.indebted === 'no' ? false : (() => { throw refuse('BAD_INPUT') })()
  const today = dayKey(new Date(), await lodgeZone()), clearTo = optionalDay(input.clearTo, today), dischargedOn = optionalDay(input.dischargedOn, today)
  if (dischargedOn && !indebted) throw refuse('BAD_INPUT') // a debt is discharged only if there was one
  await mutate(actor, async (em) => {
    const r = await em.findOne(ClearanceRequest, { id }, lockWrite)
    await still(em, actor, 'clearance.state', body)
    if (!r || r.body !== body) throw refuse('NOT_FOUND')
    if (r.status !== 'open') throw refuse('NOT_OPEN')
    const person = await em.findOne(Person, { id: r.personId })
    if (person?.userId && person.userId === actor.id) throw forbidden() // nobody states his own standing
    Object.assign(r, { indebted, clearTo, dischargedOn, statedAt: new Date(), statedByUserId: actor.id, statedByOffice: actor.officeName ?? '', updatedAt: new Date() })
    await em.flush()
    return { result: undefined, entry: entry('clearance.stated', r, 'standing') }
  })
}

// The member no longer wants it, or it was opened by mistake. The request stays as a record.
export async function withdrawRequest(idValue: unknown): Promise<void> {
  const { actor, id, body } = await ofRequest('clearance.manage', idValue)
  await mutate(actor, async (em) => {
    const r = await em.findOne(ClearanceRequest, { id }, lockWrite)
    await still(em, actor, 'clearance.manage', body)
    if (!r || r.body !== body) throw refuse('NOT_FOUND')
    if (r.status !== 'open') throw refuse('NOT_OPEN')
    r.status = 'withdrawn'; r.openMarker = null; r.updatedAt = new Date()
    await em.flush()
    return { result: undefined, entry: entry('clearance.withdrawn', r) }
  })
}

// ---------- what a person sees ----------
export type RequestView = {
  id: string; body: Body; personId: string; name: string; number: string | null; requestedOn: string; channel: string; status: string; case: Case
  statement: { indebted: boolean; clearTo: string | null; dischargedOn: string | null; statedAt: string; statedBy: string; statedByOffice: string } | null
  canState: boolean; canManage: boolean
}

// Either permission, held in the body, lets a signed-in person read its requests (the pilot secret never does). Neither is FORBIDDEN; for a record that is not there or is another body's, a person who
// holds either right somewhere is told NOT_FOUND, the same for both, so nothing is learnt about the other body.
async function reader(scope: Body | 'any', record: boolean): Promise<{ manage: boolean; state: boolean }> {
  const person = await requirePerson(), em = await entityManager(), holds = await holdings(em, person.id)
  const held = await heldHere(em, holds, scope)
  const here = { manage: held.has('clearance.manage'), state: held.has('clearance.state') }
  if (here.manage || here.state) return here
  const anywhere = await heldHere(em, holds, 'any')
  throw record && (anywhere.has('clearance.manage') || anywhere.has('clearance.state')) ? refuse('NOT_FOUND') : forbidden()
}

// Who stated it, as a name read now: the person linked to that sign-in, or "Former member #…" once erased; never the sign-in's address.
async function officerShown(em: EntityManager, r: ClearanceRequest): Promise<string> {
  if (!r.statedByUserId) return ''
  const erased = await erasedActors(em, r.body as Body)
  const person = await em.findOne(Person, { userId: r.statedByUserId, anonymisedAt: null, deletedAt: null }, { fields: ['firstName', 'lastName'] })
  return erased.has(r.statedByUserId) ? actorShown(erased, r.statedByUserId, '') : person ? `${person.firstName} ${person.lastName}` : 'An officer'
}

async function viewOf(em: EntityManager, r: ClearanceRequest, who: { manage: boolean; state: boolean }): Promise<RequestView> {
  const person = await em.findOne(Person, { id: r.personId }), membership = await em.findOne(Membership, { personId: r.personId, body: r.body })
  const named = person && !person.anonymisedAt && !membership?.erasedAt ? person : null
  const rows = membership ? await em.find(MembershipStatus, { membershipId: membership.id }, { refresh: true }) : []
  return {
    id: r.id, body: r.body as Body, personId: r.personId, name: named ? `${named.firstName} ${named.lastName}` : 'Former member', number: named ? membership?.membershipNumber ?? null : null,
    requestedOn: r.requestedOn, channel: r.channel, status: r.status, case: caseOf(rows),
    statement: r.indebted === null || r.indebted === undefined || !r.statedAt ? null : { indebted: r.indebted, clearTo: r.clearTo ?? null, dischargedOn: r.dischargedOn ?? null, statedAt: r.statedAt.toISOString(), statedBy: await officerShown(em, r), statedByOffice: r.statedByOffice ?? '' },
    canState: who.state && r.status === 'open', canManage: who.manage && r.status === 'open',
  }
}

// One request. An id that does not exist and another body's request are both NOT_FOUND.
export async function getRequest(idValue: unknown): Promise<RequestView> {
  let id = ''
  try { id = uuid(idValue) } catch { /* not an id */ }
  const em = await entityManager()
  const r = id ? await em.findOne(ClearanceRequest, { id }, { refresh: true }) : null
  const who = await reader(r && isBody(r.body) ? (r.body as Body) : 'any', true)
  if (!r || !isBody(r.body)) throw refuse('NOT_FOUND')
  return viewOf(em, r, who)
}

// The body's requests, open first then the newest.
export async function listRequests(bodyValue: unknown): Promise<RequestView[]> {
  const body = asBody(bodyValue), who = await reader(body, false), em = await entityManager()
  const rows = await em.find(ClearanceRequest, { body }, { refresh: true, orderBy: { requestedOn: 'desc', id: 'asc' }, limit: 500 })
  const views = await Promise.all(rows.map((r) => viewOf(em, r, who)))
  return views.sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open'))
}
