import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther, entityManager } from '../../platform/db'
import { dayKey } from '../../platform/zone'
import { audited, type Entry } from '../audit/service'
import { recordCandidate, withdrawIfNotErased } from '../../platform/revocations'
import { PersonLevel } from '../levels/entities'
import { lodgeZone } from '../lodge/zone'
import { Meeting } from '../meetings/entities'
import { openBodies } from '../offices/bodies'
import { forbidden, heldHere, holdings } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { Candidate, Membership, MembershipStatus, Person } from './entities'
import { day, officer, refuse, uuid, type Officer } from './shared'

// Candidates for membership of a body (#144; owner's decision of 10 December 2026). Akrogon has no ballot, no vote and no count: the body decides among itself, and the person with candidates.manage records
// the OUTCOME it reached (elected, not elected, withdrawn). A candidate who is not elected or withdraws loses the name, the address, the proposer, the seconder and the meeting when the outcome is recorded:
// only the body, the outcome and the day stay, and the history entry names nobody. An elected candidate is made a member by `initiate` (an Initiate in the lodge, exalted in the chapter): the person, the
// membership, the first status and the first degree are written with the audit entry in one transaction, and the candidate row then loses the name and the address too. Every function checks
// candidates.manage in the body itself, and again after the lock on the row. Errors have a `code`: FORBIDDEN, NOT_FOUND, BAD_INPUT, BAD_STATE (not pending, not elected, already initiated), EMAIL_ON_FILE, CHANGED.
/**
 * One candidate as the officer's list shows it. Names of proposer and seconder are already hidden for people this body erased.
 */
export type CandidateRow = { id: string; name: string | null; email: string | null; proposer: string | null; seconder: string | null; meetingDay: string | null; outcome: string; decidedOn: string | null; initiated: boolean }
const OUTCOMES = ['elected', 'not_elected', 'withdrawn'] as const
const TEXT = /^[^\p{Cc}\p{Cf}]+$/u
const checkText = (value: unknown, max: number, required: boolean): string | null => {
  if (value === undefined || value === null || value === '') { if (required) throw refuse('BAD_INPUT'); return null }
  const clean = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
  if (!clean || clean.length > max || !TEXT.test(clean)) throw refuse('BAD_INPUT')
  return clean
}
const checkEmail = (value: unknown): string | null => {
  const v = checkText(value, 254, false)?.toLowerCase() ?? null
  if (v && !/^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/.test(v)) throw refuse('BAD_INPUT')
  return v
}
const nameOf = (p?: Pick<Person, 'firstName' | 'lastName'>) => (p ? `${p.firstName} ${p.lastName}` : null)

// After the lock on the row: the permission and the open body, read again.
async function still(em: EntityManager, actor: Officer, body: Body): Promise<void> {
  if (!(await heldHere(em, await holdings(em, actor.id, LockMode.PESSIMISTIC_READ), body)).has('candidates.manage')) throw forbidden()
  if (!(await openBodies(em)).includes(body)) throw refuse('NOT_FOUND')
}
const retry = (error: unknown): never => { if (changedByOther(error)) throw refuse('CHANGED'); throw error }
const entry = (action: string, id: string, body: Body, fields: string): Entry => ({ action, recordType: 'candidate', recordId: id, body, changes: { details: { from: null, to: fields } } }) // field names, never a value
async function lockCandidate(em: EntityManager, body: Body, id: string): Promise<Candidate> {
  const c = await em.findOne(Candidate, { id, body }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
  if (!c) throw refuse('NOT_FOUND')
  return c
}
// A member of this body who may propose: active or honorary, and not erased.
async function sponsor(em: EntityManager, body: Body, personId: unknown): Promise<string> {
  const id = uuid(personId)
  const m = await em.findOne(Membership, { personId: id, body, erasedAt: null, currentStatus: { $in: ['active', 'honorary'] } }, { fields: ['id'] })
  if (!m) throw refuse('BAD_INPUT')
  return id
}

/**
 * The body's candidates, newest first. Needs candidates.manage in the body (FORBIDDEN otherwise). Reads only.
 */
export async function listCandidates(body: Body): Promise<CandidateRow[]> {
  await officer('candidates.manage', body)
  const em = await entityManager()
  const rows = await em.find(Candidate, { body }, { orderBy: { createdAt: 'desc' } })
  const people = new Map((await em.find(Person, { id: { $in: rows.flatMap((c) => [c.proposerId, c.seconderId]).filter((x): x is string => !!x) } })).map((p) => [p.id, p]))
  const meetings = new Map((await em.find(Meeting, { id: { $in: rows.flatMap((c) => (c.meetingId ? [c.meetingId] : [])) }, body })).map((m) => [m.id, dayKey(m.startsAt, m.zone)]))
  const erased = new Set((await em.find(Membership, { body, personId: { $in: [...people.keys()] }, erasedAt: { $ne: null } }, { fields: ['personId'] })).map((m) => m.personId)) // this body erased them
  const shown = (id: string | null | undefined) => { const p = id ? people.get(id) : undefined; return p && !p.anonymisedAt && !erased.has(p.id) ? nameOf(p) : id ? 'Former member' : null }
  return rows.map((c) => ({ id: c.id, name: c.lastName ? `${c.firstName} ${c.lastName}` : null, email: c.email ?? null, proposer: shown(c.proposerId), seconder: shown(c.seconderId), meetingDay: c.meetingId ? (meetings.get(c.meetingId) ?? null) : null, outcome: c.outcome, decidedOn: c.decidedOn ?? null, initiated: !!c.personId }))
}

// Record a candidate. The proposer and the seconder are two different members of the body; the meeting, when given, is one of the body's own.
export async function addCandidate(body: Body, input: Record<string, unknown>): Promise<{ id: string }> {
  const actor = await officer('candidates.manage', body)
  const firstName = checkText(input.firstName, 100, true), lastName = checkText(input.lastName, 100, true), email = checkEmail(input.email)
  const proposer = uuid(input.proposerId), seconder = uuid(input.seconderId)
  if (proposer === seconder) throw refuse('BAD_INPUT')
  const meetingId = input.meetingId === undefined || input.meetingId === '' ? null : uuid(input.meetingId)
  try {
    return await audited(actor, async (em) => {
      await still(em, actor, body)
      await sponsor(em, body, proposer); await sponsor(em, body, seconder)
      if (meetingId && !(await em.findOne(Meeting, { id: meetingId, body }, { fields: ['id'] }))) throw refuse('BAD_INPUT')
      const c = em.create(Candidate, { body, firstName, lastName, email, proposerId: proposer, seconderId: seconder, meetingId, outcome: 'pending', decidedOn: null, personId: null, createdBy: actor.id })
      await em.flush()
      return { result: { id: c.id }, entry: entry('candidate.added', c.id, body, ['name', email && 'email address', 'proposer', 'seconder', meetingId && 'meeting'].filter(Boolean).join(', ')) }
    })
  } catch (error) { return retry(error) }
}

// Record the outcome the body reached, once. `decidedOn` is the day (today when empty); `meetingId` the meeting of the calendar when it is known. Not elected or withdrawn: the person is forgotten.
export async function recordOutcome(body: Body, candidateId: unknown, outcome: unknown, input: Record<string, unknown> = {}): Promise<void> {
  const actor = await officer('candidates.manage', body)
  const id = uuid(candidateId)
  if (typeof outcome !== 'string' || !(OUTCOMES as readonly string[]).includes(outcome)) throw refuse('BAD_INPUT')
  const today = dayKey(new Date(), await lodgeZone())
  let line: string | undefined
  const decidedOn = input.decidedOn === undefined || input.decidedOn === '' ? today : day(input.decidedOn, today)
  const meetingId = input.meetingId === undefined || input.meetingId === '' ? null : uuid(input.meetingId)
  try {
    await audited(actor, async (em) => {
      const c = await lockCandidate(em, body, id)
      await still(em, actor, body)
      if (c.outcome !== 'pending') throw refuse('BAD_STATE')
      if (meetingId && !(await em.findOne(Meeting, { id: meetingId, body }, { fields: ['id'] }))) throw refuse('BAD_INPUT')
      c.outcome = outcome; c.decidedOn = decidedOn
      if (outcome === 'elected') c.meetingId = meetingId ?? c.meetingId
      else { c.firstName = null; c.lastName = null; c.email = null; c.proposerId = null; c.seconderId = null; c.meetingId = null }
      await em.flush()
      if (outcome !== 'elected') line = recordCandidate(id, body, 'clear') // last before the commit: a restore of an older backup must not bring the name back (platform/revocations.ts)
      return { result: undefined, entry: entry('candidate.outcome', id, body, outcome === 'elected' ? 'outcome, day' : 'outcome, day; the name and address were deleted') }
    })
  } catch (error) {
    if (line) await withdrawIfNotErased(line, async () => { const c = await (await entityManager()).findOne(Candidate, { id }, { refresh: true }); return !!c && c.outcome !== 'pending' && c.lastName === null })
    retry(error)
  }
}

// Make an elected candidate a member: the first degree (Entered Apprentice in the lodge, Companion in the chapter, by the rank 1 of the ladder), an active status from the day given (today when empty),
// all in one transaction with the entry. The address must not be on file already. The candidate's own name and address are deleted, the row keeps the person's id.
export async function initiate(body: Body, candidateId: unknown, input: Record<string, unknown> = {}): Promise<{ id: string }> {
  const actor = await officer('candidates.manage', body)
  const id = uuid(candidateId)
  const today = dayKey(new Date(), await lodgeZone())
  const on = input.on === undefined || input.on === '' ? today : day(input.on, today)
  try {
    return await audited(actor, async (em) => {
      const c = await lockCandidate(em, body, id)
      await still(em, actor, body)
      if (c.outcome !== 'elected' || c.personId || !c.firstName || !c.lastName) throw refuse('BAD_STATE')
      if (c.email && (await em.find(Person, { email: { $ne: null }, anonymisedAt: null }, { fields: ['email'] })).some((p) => p.email?.toLowerCase() === c.email)) throw refuse('EMAIL_ON_FILE')
      const person = em.create(Person, { firstName: c.firstName, lastName: c.lastName, knownAs: null, email: c.email })
      const membership = em.create(Membership, { personId: person.id, body, membershipNumber: null, currentStatus: 'active' })
      em.create(MembershipStatus, { membershipId: membership.id, status: 'active', startsOn: on, endsOn: null, reasonCode: null, activeMarker: 1, setByUserId: actor.id, setByName: actor.name })
      em.create(PersonLevel, { personId: person.id, body, degreeRank: 1, onDate: on, source: 'here', setByUserId: actor.id, setByName: actor.name, setByOffice: actor.officeName, voidedAt: null, voidedByUserId: null, voidReason: null })
      c.personId = person.id; c.firstName = null; c.lastName = null; c.email = null; c.proposerId = null; c.seconderId = null
      await em.flush()
      return { result: { id: person.id }, entry: [entry('candidate.initiated', id, body, 'member, first degree, status'), { action: 'member.added', recordType: 'membership', recordId: membership.id, body, changes: { details: { from: null, to: 'name, start date, from a candidate' } } }] }
    })
  } catch (error) { return retry(error) }
}

// Take a candidate off the list before the outcome is final: a pending one, or an elected one who will not join (no member made). Deletes the row, name and address with it.
export async function removeCandidate(body: Body, candidateId: unknown): Promise<void> {
  const actor = await officer('candidates.manage', body)
  const id = uuid(candidateId)
  let line: string | undefined
  try {
    await audited(actor, async (em) => {
      const c = await lockCandidate(em, body, id)
      await still(em, actor, body)
      if (c.personId || (c.outcome !== 'pending' && c.outcome !== 'elected')) throw refuse('BAD_STATE')
      em.remove(c)
      await em.flush()
      line = recordCandidate(id, body, 'delete')
      return { result: undefined, entry: entry('candidate.removed', id, body, 'the row, with the name and address') }
    })
  } catch (error) {
    if (line) await withdrawIfNotErased(line, async () => !(await (await entityManager()).findOne(Candidate, { id }, { refresh: true })))
    retry(error)
  }
}
