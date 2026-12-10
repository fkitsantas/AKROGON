import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther, entityManager } from '../../platform/db'
import { dayKey } from '../../platform/zone'
import { audited } from '../audit/service'
import { lodgeZone } from '../lodge/zone'
import { openBodies } from '../offices/bodies'
import { styleInputs } from '../levels/rank'
import { styleFor } from '../levels/titles'
import { forbidden, heldHere, holdings } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { FORMER, formerLast } from './names'
import { Membership, MembershipStatus, Person } from './entities'
import { day, officer, refuse, STATUSES, uuid } from './shared'

// The members of a body (docs/research/plan-members-and-files.md, section 4). Every function checks its permission itself, in the body the page names, and nothing
// here reads a person's status or name for any body but that one: a membership of the other body is "no such member". A person is one row and has one membership
// for each body; the first status ('active') and the audit entry are written with it in one transaction. A person who is already a member of the body is refused
// (ALREADY_MEMBER), after the person's row is locked, so two officers adding the same person at once get one winner. Errors have a `code`: FORBIDDEN, NOT_FOUND, BAD_INPUT,
// ALREADY_MEMBER and CHANGED (someone else got there first). The audit entry names the fields that were filled in and keeps no value (no name, no number).
// Most rows a list or suggestion screen returns.
export const LIST_LIMIT = 200

const TEXT = /^[^\p{Cc}\p{Cf}]+$/u
const text = (value: unknown, max: number, required: boolean): string | null => {
  if (value === undefined || value === null || value === '') { if (required) throw refuse('BAD_INPUT'); return null }
  const clean = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
  if (!clean || clean.length > max || !TEXT.test(clean)) throw refuse('BAD_INPUT')
  return clean
}
// One line of the member list.
export type MemberRow = { id: string; name: string; knownAs: string | null; number: string | null; status: string }
const nameOf = (p: Pick<Person, 'firstName' | 'lastName'>) => `${p.firstName} ${p.lastName}`
// A body that erased the person (#134) shows them as the erased record does, though the shared record may still carry the name for the other body.
const shown = <T extends Pick<Person, 'id' | 'firstName' | 'lastName' | 'knownAs'>>(p: T, m: Membership): T => (m.erasedAt ? { ...p, firstName: FORMER, lastName: formerLast(p.id), knownAs: null } : p)
const same = (a: string, b: string) => a.toLocaleLowerCase('en').includes(b.toLocaleLowerCase('en'))

// The members of the body, by surname. The search is on the name only and is made here, in text, so a % or an _ in it is a letter and capitals do not matter (the
// database compares bytes). At most LIST_LIMIT rows: `more` says there are others, and a narrower search finds them.
export async function listMembers(body: Body, filter: { query?: string; status?: string } = {}): Promise<{ rows: MemberRow[]; more: boolean }> {
  await officer('members.view', body)
  const em = await entityManager()
  const status = (STATUSES as readonly string[]).includes(filter.status ?? '') ? filter.status : undefined
  const memberships = await em.find(Membership, { body, ...(status ? { currentStatus: status } : {}) })
  const people = new Map((await em.find(Person, { id: { $in: memberships.map((m) => m.personId) } })).map((p) => [p.id, p]))
  const query = (filter.query ?? '').trim().slice(0, 100)
  const rows = memberships.flatMap((m) => {
    const p = people.get(m.personId) && shown(people.get(m.personId)!, m)
    return p && (!query || same(`${nameOf(p)} ${p.knownAs ?? ''}`, query)) ? [{ id: p.id, name: nameOf(p), knownAs: p.knownAs ?? null, number: m.membershipNumber ?? null, status: m.currentStatus, last: p.lastName.toLocaleLowerCase('en'), first: p.firstName.toLocaleLowerCase('en') }] : []
  }).sort((a, b) => a.last.localeCompare(b.last, 'en') || a.first.localeCompare(b.first, 'en') || a.id.localeCompare(b.id))
  return { rows: rows.slice(0, LIST_LIMIT).map(({ last: _l, first: _f, ...row }) => row), more: rows.length > LIST_LIMIT }
}

/**
 * One member's page: the row plus link state, start day and status history.
 */
export type MemberPage = MemberRow & { linked: boolean; firstName: string; lastName: string; joinedOn: string | null; own: boolean; inChapter: boolean; history: { status: string; startsOn: string; endsOn: string | null }[] }
// One member of the body. A person with no membership of this body is NOT_FOUND, as is an id that does not exist.
export async function memberPage(body: Body, personId: unknown): Promise<MemberPage> {
  const actor = await officer('members.view', body)
  const id = uuid(personId), em = await entityManager()
  const [person, membership] = await Promise.all([em.findOne(Person, { id }), em.findOne(Membership, { personId: id, body })])
  if (!person || !membership) throw refuse('NOT_FOUND')
  const history = await em.find(MembershipStatus, { membershipId: membership.id }, { orderBy: { startsOn: 'asc', createdAt: 'asc' } })
  return {
    id: person.id, linked: !!membership.linkedAt, name: nameOf(shown(person, membership)), firstName: shown(person, membership).firstName, lastName: shown(person, membership).lastName, knownAs: shown(person, membership).knownAs ?? null, number: membership.membershipNumber ?? null, status: membership.currentStatus,
    joinedOn: history[0]?.startsOn ?? null, own: !!person.userId && person.userId === actor.id, inChapter: body === 'lodge' && (await em.count(Membership, { personId: id, body: 'chapter', erasedAt: null })) > 0, history: history.map((h) => ({ status: h.status, startsOn: h.startsOn, endsOn: h.endsOn ?? null })),
  }
}

// The people who are members of the OTHER open bodies and not yet of this one, offered when an officer adds a member (owner's decision on #113, option C): the one read across
// bodies, and only of what that screen shows: the person's id, name, style and email. For holders of members.create in THIS body; nothing is audited for a read. Choosing one is
// addMember with their `personId`, which adds a membership of this body to the same person.
export type Suggestion = { personId: string; name: string; style: string; email: string | null }
export async function suggestMembers(body: Body): Promise<Suggestion[]> {
  await officer('members.create', body)
  const em = await entityManager(), open = await openBodies(em)
  if (!open.includes(body)) return []
  const rows = await em.find(Membership, { body: { $in: open.filter((b) => b !== body) }, currentStatus: { $in: ['active', 'honorary'] }, erasedAt: null })
  const here = new Set((await em.find(Membership, { personId: { $in: rows.map((m) => m.personId) }, body }, { fields: ['personId'] })).map((m) => m.personId))
  const people = new Map((await em.find(Person, { id: { $in: rows.filter((m) => !here.has(m.personId)).map((m) => m.personId) }, anonymisedAt: null, deletedAt: null })).map((p) => [p.id, p]))
  const out: (Suggestion & { last: string })[] = []
  for (const other of new Set(rows.map((m) => m.body as Body))) {
    const mine = rows.filter((m) => m.body === other).flatMap((m) => (people.get(m.personId) && !out.some((o) => o.personId === m.personId) ? [people.get(m.personId)!] : []))
    const styles = await styleInputs(em, mine, other)
    for (const p of mine) out.push({ personId: p.id, name: nameOf(p), style: styleFor(other, styles.get(p.id)?.rank ?? 0, styles.get(p.id)?.override), email: p.email ?? null, last: `${p.lastName} ${p.firstName}`.toLocaleLowerCase('en') })
  }
  return out.sort((a, b) => a.last.localeCompare(b.last, 'en') || a.personId.localeCompare(b.personId)).slice(0, LIST_LIMIT).map(({ last: _l, ...x }) => x)
}

// Add a person to the body as an active member: a new person from the names, or one the caller names by `personId` (never found by name or address).
/**
 * Needs members.create in the body. Refuses ALREADY_MEMBER (an erased membership counts) and NOT_FOUND for an anonymised or deleted person.
 * Writes the person (if new), membership, first status and audit entry in one transaction, under a lock on the person.
 */
export async function addMember(body: Body, input: Record<string, unknown>): Promise<{ id: string }> {
  const actor = await officer('members.create', body)
  const today = dayKey(new Date(), await lodgeZone())
  const existing = input.personId === undefined || input.personId === '' ? null : uuid(input.personId)
  const v = {
    firstName: existing ? null : text(input.firstName, 100, true), lastName: existing ? null : text(input.lastName, 100, true), knownAs: existing ? null : text(input.knownAs, 100, false),
    number: text(input.membershipNumber, 32, false), startsOn: input.startsOn === undefined || input.startsOn === '' ? today : day(input.startsOn, today),
  }
  try {
    return await audited(actor, async (em: EntityManager) => {
      // After the lock on the person (the first statement when the person exists), what decides is read again: the actor still holds the permission in this body, and the body is open.
      const person = existing ? await em.findOne(Person, { id: existing }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true }) : em.create(Person, { firstName: v.firstName as string, lastName: v.lastName as string, knownAs: v.knownAs })
      if (!person || person.anonymisedAt || person.deletedAt) throw refuse('NOT_FOUND')
      if (!(await heldHere(em, await holdings(em, actor.id, LockMode.PESSIMISTIC_READ), body)).has('members.create')) throw forbidden()
      if (!(await openBodies(em)).includes(body)) throw refuse('NOT_FOUND')
      if (existing && (await em.count(Membership, { personId: person.id, body }))) throw refuse('ALREADY_MEMBER') // an erased membership stays: the body erased this person
      const membership = em.create(Membership, { personId: person.id, body, membershipNumber: v.number, currentStatus: 'active' })
      em.create(MembershipStatus, { membershipId: membership.id, status: 'active', startsOn: v.startsOn, endsOn: null, reasonCode: null, activeMarker: 1, setByUserId: actor.id, setByName: actor.name })
      await em.flush()
      const filled = [existing ? 'an existing person' : 'name', v.knownAs && 'known as', v.number && 'membership number', 'start date'].filter(Boolean).join(', ')
      return { result: { id: person.id }, entry: { action: 'member.added', recordType: 'membership', recordId: membership.id, body, changes: { details: { from: null, to: filled } } } }
    })
  } catch (error) {
    if (changedByOther(error)) throw refuse('CHANGED')
    throw error
  }
}
