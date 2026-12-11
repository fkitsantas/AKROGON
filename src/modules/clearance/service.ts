import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther, entityManager, retrying } from '../../platform/db'
import { makePdf } from '../../platform/pdf'
import { dayKey, longDay } from '../../platform/zone'
import { audited, type Entry } from '../audit/service'
import { LodgeSettings } from '../lodge/entities'
import { lodgeZone } from '../lodge/zone'
import { Membership, MembershipStatus, Person } from '../members/entities'
import { erasedActors } from '../members/erased'
import { actorShown } from '../members/names'
import { day, officer, refuse, uuid, type Officer } from '../members/shared'
import { openBodies, slotOf } from '../offices/bodies'
import { requirePerson } from '../auth/session'
import { forbidden, heldHere, holdings, requireForRecord, requireSession } from '../offices/guard'
import { isBody, type Body, type BodyPermission } from '../offices/permissions'
import { caseOf, type Case } from './case'
import { certificateBlocks, envelopeBlocks, TEMPLATE_VERSION } from './certificate'
import { ClearanceRequest } from './entities'

// Requests for a clearance certificate, Rule 175 (docs/research/plan-clearance.md, issue 155). THE RULES EVERY FUNCTION HERE FOLLOWS:
//  - Opening and withdrawing need clearance.manage; stating whether the member is indebted needs clearance.state, and nobody states for his own record. Each is checked first and again
//    inside the transaction after the locks. A request of another body, or that does not exist, is answered NOT_FOUND to a person who holds the right somewhere.
//  - Reading needs either permission in the body. Arrears never stop a request: the statement is a fact on the certificate.
//  - Audit entries name what was done, never the statement itself.
// Errors have a `code`: FORBIDDEN, NOT_FOUND, BAD_INPUT, DECEASED (no certificate for a deceased member), EXISTS (the person has an open request), NOT_OPEN, NOT_ISSUED (delivery is recorded only for a certificate that was made), NOT_STATED (the Treasurer has not yet stated), CHANGED (a lock timed out or another change won).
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
  await requireSession()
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
  issued: { at: string; by: string; office: string } | null
  delivery: { how: string; on: string; reference: string | null; by: string; office: string } | null
  canState: boolean; canManage: boolean; canIssue: boolean; canDeliver: boolean // canIssue: stated, a case that has a certificate, and not his own record
}

// Either permission, held in the body, lets a signed-in person read its requests (the pilot secret never does). Neither is FORBIDDEN; for a record that is not there or is another body's, a person who
// holds either right somewhere is told NOT_FOUND, the same for both, so nothing is learnt about the other body.
async function reader(scope: Body | 'any', record: boolean): Promise<{ manage: boolean; state: boolean; userId: string }> {
  const person = await requirePerson(), em = await entityManager(), holds = await holdings(em, person.id)
  const held = await heldHere(em, holds, scope)
  const here = { manage: held.has('clearance.manage'), state: held.has('clearance.state'), userId: person.id }
  if (here.manage || here.state) return here
  const anywhere = await heldHere(em, holds, 'any')
  throw record && (anywhere.has('clearance.manage') || anywhere.has('clearance.state')) ? refuse('NOT_FOUND') : forbidden()
}

// An officer as a name read now: the person linked to that sign-in, or "Former member #…" once erased; never the sign-in's address.
async function officerShown(em: EntityManager, body: Body, userId: string | null | undefined): Promise<string> {
  if (!userId) return ''
  const erased = await erasedActors(em, body)
  const person = await em.findOne(Person, { userId, anonymisedAt: null, deletedAt: null }, { fields: ['firstName', 'lastName'] })
  return erased.has(userId) ? actorShown(erased, userId, '') : person ? `${person.firstName} ${person.lastName}` : 'An officer'
}

async function viewOf(em: EntityManager, r: ClearanceRequest, who: { manage: boolean; state: boolean; userId: string }): Promise<RequestView> {
  const person = await em.findOne(Person, { id: r.personId }), membership = await em.findOne(Membership, { personId: r.personId, body: r.body })
  const named = person && !person.anonymisedAt && !membership?.erasedAt ? person : null
  const rows = membership ? await em.find(MembershipStatus, { membershipId: membership.id }, { refresh: true }) : []
  return {
    id: r.id, body: r.body as Body, personId: r.personId, name: named ? `${named.firstName} ${named.lastName}` : 'Former member', number: named ? membership?.membershipNumber ?? null : null,
    requestedOn: r.requestedOn, channel: r.channel, status: r.status, case: caseOf(rows),
    statement: r.indebted === null || r.indebted === undefined || !r.statedAt ? null : { indebted: r.indebted, clearTo: r.clearTo ?? null, dischargedOn: r.dischargedOn ?? null, statedAt: r.statedAt.toISOString(), statedBy: await officerShown(em, r.body as Body, r.statedByUserId), statedByOffice: r.statedByOffice ?? '' },
    issued: r.status === 'issued' && r.issuedAt ? { at: r.issuedAt.toISOString(), by: await officerShown(em, r.body as Body, r.issuedByUserId), office: r.issuedByOffice ?? '' } : null,
    delivery: r.status === 'issued' && r.deliveredHow && r.deliveredOn ? { how: r.deliveredHow, on: r.deliveredOn, reference: r.postReference ?? null, by: await officerShown(em, r.body as Body, r.deliveredByUserId), office: r.deliveredByOffice ?? '' } : null,
    canDeliver: who.manage && r.status === 'issued' && !(person?.userId && person.userId === who.userId),
    canState: who.state && r.status === 'open' && !(person?.userId && person.userId === who.userId), canManage: who.manage && r.status === 'open',
    canIssue: who.manage && r.status === 'open' && r.indebted !== null && r.indebted !== undefined && !!named && caseOf(rows).kind !== 'none' && !(person?.userId && person.userId === who.userId),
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

// The members who may be named in a new request: not deceased, not erased, with no open request. Names as the member pages show them.
export async function requestChoices(bodyValue: unknown): Promise<{ id: string; name: string; number: string | null }[]> {
  const body = asBody(bodyValue), actor = await officer('clearance.manage', body), em = await entityManager()
  await still(em, actor, 'clearance.manage', body)
  const members = await em.find(Membership, { body, erasedAt: null, currentStatus: { $ne: 'deceased' } }, { fields: ['personId', 'membershipNumber'], limit: 1000 })
  const open = new Set((await em.find(ClearanceRequest, { body, openMarker: 1 }, { fields: ['personId'] })).map((r) => r.personId))
  const people = members.length ? await em.find(Person, { id: { $in: members.map((m) => m.personId) }, anonymisedAt: null, deletedAt: null }, { fields: ['id', 'firstName', 'lastName'], orderBy: { lastName: 'asc', firstName: 'asc' } }) : []
  return people.filter((x) => !open.has(x.id)).map((x) => ({ id: x.id, name: `${x.firstName} ${x.lastName}`, number: members.find((m) => m.personId === x.id)?.membershipNumber ?? null }))
}

// Make the certificate: needs the Treasurer's statement; never for the officer's own record (another officer makes it); the arrears are never a reason to refuse. Nothing is stored in Files: the request records the case
// as it was read now (no names), who made it and the template version, and the PDF is made on demand by certificatePdf. The member's status row is locked as well, so the case read is the case recorded.
export async function issueCertificate(idValue: unknown): Promise<void> {
  const { actor, id, body } = await ofRequest('clearance.manage', idValue)
  await mutate(actor, async (tx) => {
    const r = await tx.findOne(ClearanceRequest, { id }, lockWrite)
    await still(tx, actor, 'clearance.manage', body)
    if (!r || r.body !== body) throw refuse('NOT_FOUND')
    if (r.status !== 'open') throw refuse('NOT_OPEN')
    const membership = await tx.findOne(Membership, { personId: r.personId, body }, lockWrite), person = await tx.findOne(Person, { id: r.personId })
    if (!person || person.anonymisedAt || person.deletedAt || !membership || membership.erasedAt) throw refuse('NOT_FOUND')
    if (person.userId && person.userId === actor.id) throw forbidden() // the maker is never the subject: another officer issues it
    const found = caseOf(await tx.find(MembershipStatus, { membershipId: membership.id }, { refresh: true }))
    if (found.kind === 'none') throw refuse('DECEASED')
    if (r.indebted === null || r.indebted === undefined || !r.statedAt) throw refuse('NOT_STATED')
    Object.assign(r, { status: 'issued', openMarker: null, issuedAt: new Date(), issuedByUserId: actor.id, issuedByOffice: actor.officeName ?? '', issuedCase: JSON.stringify(found), templateVersion: TEMPLATE_VERSION, updatedAt: new Date() })
    await tx.flush()
    return { result: undefined, entry: entry('clearance.issued', r) }
  })
}

// Either clearance right in the body reads what an issued request makes: the certificate, and the cover sheet. Another body's request, or one that does not exist, is NOT_FOUND to a person who holds the right somewhere.
// The name is read now ("Former member" once erased). Nothing is written and nothing is kept.
async function issuedOf(idValue: unknown) {
  let id = ''
  try { id = uuid(idValue) } catch { /* not an id */ }
  const em = await entityManager()
  const r = id ? await em.findOne(ClearanceRequest, { id }, { refresh: true }) : null
  await reader(r && isBody(r.body) ? (r.body as Body) : 'any', true)
  if (!r || !isBody(r.body)) throw refuse('NOT_FOUND')
  if (r.status !== 'issued' || !r.issuedAt || !r.issuedCase || !r.statedAt || r.indebted === null || r.indebted === undefined) throw refuse('NOT_OPEN')
  const body = r.body as Body
  const person = await em.findOne(Person, { id: r.personId }), membership = await em.findOne(Membership, { personId: r.personId, body })
  const named = person && !person.anonymisedAt && !membership?.erasedAt ? person : null
  const settings = await em.findOne(LodgeSettings, { slot: slotOf(body) })
  return { em, r, body, membership, settings, name: named ? `${named.firstName} ${named.lastName}` : 'Former member', number: named ? membership?.membershipNumber ?? null : null, zone: await lodgeZone() }
}

// Makes the PDF of an issued certificate. Nothing of it is stored: it is made again on each download.
export async function certificatePdf(idValue: unknown): Promise<{ bytes: Buffer; fileName: string }> {
  const { em, r, body, settings, name, number, zone } = await issuedOf(idValue)
  const bytes = makePdf({ title: 'Clearance certificate', blocks: certificateBlocks({
    body, bodyName: settings?.lodgeName ?? '', bodyNumber: settings?.lodgeNumber ?? '', name, number,
    found: JSON.parse(r.issuedCase ?? '') as Exclude<Case, { kind: 'none' }>, indebted: !!r.indebted, clearTo: r.clearTo ?? null, dischargedOn: r.dischargedOn ?? null,
    statedBy: await officerShown(em, body, r.statedByUserId), statedOn: dayKey(r.statedAt as Date, zone), issuedOn: dayKey(r.issuedAt as Date, zone), signer: await officerShown(em, body, r.issuedByUserId), office: r.issuedByOffice ?? '',
  }, longDay) })
  return { bytes: Buffer.from(bytes), fileName: `clearance-certificate-${r.id.slice(0, 8)}.pdf` }
}

// The cover sheet marked "Private and Confidential", made on demand like the certificate: same readers, only once issued, no name in the file name, nothing kept.
export async function envelopePdf(idValue: unknown): Promise<{ bytes: Buffer; fileName: string }> {
  const { r, body, settings, name } = await issuedOf(idValue)
  const bytes = makePdf({ title: 'Private and Confidential', blocks: envelopeBlocks({ body, bodyName: settings?.lodgeName ?? '', bodyNumber: settings?.lodgeNumber ?? '', name }) })
  return { bytes: Buffer.from(bytes), fileName: `clearance-envelope-${r.id.slice(0, 8)}.pdf` }
}

// How and when the issued certificate was given: handed over, or posted (with the post office's reference, if there is one). Recorded facts only; it may be corrected, each time with its own audit entry that names no value.
// Needs clearance.manage; not for the officer's own record (as issuing); the day is not in the future and not before the certificate was made.
export async function recordDelivery(idValue: unknown, input: Record<string, unknown>): Promise<void> {
  const { actor, id, body } = await ofRequest('clearance.manage', idValue)
  const how = input.how === 'handed' || input.how === 'posted' ? input.how : (() => { throw refuse('BAD_INPUT') })()
  const today = dayKey(new Date(), await lodgeZone()), on = optionalDay(input.on, today) ?? today
  const reference = typeof input.reference === 'string' ? input.reference.trim() : ''
  if (reference && (how !== 'posted' || reference.length > 60 || /\p{C}/u.test(reference))) throw refuse('BAD_INPUT')
  await mutate(actor, async (tx) => {
    const r = await tx.findOne(ClearanceRequest, { id }, lockWrite)
    await still(tx, actor, 'clearance.manage', body)
    if (!r || r.body !== body) throw refuse('NOT_FOUND')
    if (r.status !== 'issued' || !r.issuedAt) throw refuse('NOT_ISSUED')
    const person = await tx.findOne(Person, { id: r.personId })
    if (person?.userId && person.userId === actor.id) throw forbidden() // his own record: another officer records it
    if (on < dayKey(r.issuedAt, await lodgeZone())) throw refuse('BAD_INPUT') // not before it was made
    Object.assign(r, { deliveredHow: how, deliveredOn: on, postReference: reference || null, deliveredAt: new Date(), deliveredByUserId: actor.id, deliveredByOffice: actor.officeName ?? '', updatedAt: new Date() })
    await tx.flush()
    return { result: undefined, entry: entry('clearance.delivered', r, 'delivery') }
  })
}
