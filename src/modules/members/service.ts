import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther, entityManager } from '../../platform/db'
import { dayKey } from '../../platform/zone'
import { audited, type Actor } from '../audit/service'
import { lodgeZone } from '../lodge/zone'
import { openBodies } from '../offices/bodies'
import { forbidden, heldHere, holdings, requirePermission } from '../offices/guard'
import { isBody, type Body } from '../offices/permissions'
import { Membership, MembershipStatus, Person } from './entities'

// The members of a body (docs/research/plan-members-and-files.md, section 4). Every function checks its permission itself, in the body the page names, and nothing
// here reads a person's status or name for any body but that one: a membership of the other body is "no such member". A person is one row and has one membership
// for each body; the first status ('active') and the audit entry are written with it in one transaction. A person who is already a member of the body is refused
// (ALREADY_MEMBER), after the person's row is locked, so two officers adding the same person at once get one winner. Errors have a `code`: FORBIDDEN, NOT_FOUND, BAD_INPUT,
// ALREADY_MEMBER and CHANGED (someone else got there first). The audit entry names the fields that were filled in and keeps no value (no name, no number).
const refuse = (code: string) => Object.assign(new Error(code), { code })
export const STATUSES = ['active', 'suspended', 'resigned', 'ceased', 'excluded', 'deceased', 'transferred_out', 'honorary'] as const
export const LIST_LIMIT = 200

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const uuid = (value: unknown): string => { if (typeof value !== 'string' || !UUID.test(value)) throw refuse('NOT_FOUND'); return value }
const TEXT = /^[^\p{Cc}\p{Cf}]+$/u
const text = (value: unknown, max: number, required: boolean): string | null => {
  if (value === undefined || value === null || value === '') { if (required) throw refuse('BAD_INPUT'); return null }
  const clean = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
  if (!clean || clean.length > max || !TEXT.test(clean)) throw refuse('BAD_INPUT')
  return clean
}
// A day that exists, 'YYYY-MM-DD', not in the future and not before the first lodge of the English constitution (1717).
const day = (value: unknown, today: string): string => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value || value > today || value < '1717-01-01') throw refuse('BAD_INPUT')
  return value
}

// A person who acts: the pilot secret passes the guard while nobody is Administrator, and it may not run members.
type Officer = Actor & { id: string }
async function officer(permission: 'members.view' | 'members.create', body: Body): Promise<Officer> {
  if (!isBody(body)) throw forbidden()
  const actor = await requirePermission(permission, body)
  if (actor.kind !== 'person' || !actor.id) throw forbidden()
  return actor as Officer
}

export type MemberRow = { id: string; name: string; knownAs: string | null; number: string | null; status: string }
const nameOf = (p: Pick<Person, 'firstName' | 'lastName'>) => `${p.firstName} ${p.lastName}`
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
    const p = people.get(m.personId)
    return p && (!query || same(`${nameOf(p)} ${p.knownAs ?? ''}`, query)) ? [{ id: p.id, name: nameOf(p), knownAs: p.knownAs ?? null, number: m.membershipNumber ?? null, status: m.currentStatus, last: p.lastName.toLocaleLowerCase('en'), first: p.firstName.toLocaleLowerCase('en') }] : []
  }).sort((a, b) => a.last.localeCompare(b.last, 'en') || a.first.localeCompare(b.first, 'en') || a.id.localeCompare(b.id))
  return { rows: rows.slice(0, LIST_LIMIT).map(({ last: _l, first: _f, ...row }) => row), more: rows.length > LIST_LIMIT }
}

export type MemberPage = MemberRow & { firstName: string; lastName: string; joinedOn: string | null; history: { status: string; startsOn: string; endsOn: string | null }[] }
// One member of the body. A person with no membership of this body is NOT_FOUND, as is an id that does not exist.
export async function memberPage(body: Body, personId: unknown): Promise<MemberPage> {
  await officer('members.view', body)
  const id = uuid(personId), em = await entityManager()
  const [person, membership] = await Promise.all([em.findOne(Person, { id }), em.findOne(Membership, { personId: id, body })])
  if (!person || !membership) throw refuse('NOT_FOUND')
  const history = await em.find(MembershipStatus, { membershipId: membership.id }, { orderBy: { startsOn: 'asc', createdAt: 'asc' } })
  return {
    id: person.id, name: nameOf(person), firstName: person.firstName, lastName: person.lastName, knownAs: person.knownAs ?? null, number: membership.membershipNumber ?? null, status: membership.currentStatus,
    joinedOn: history[0]?.startsOn ?? null, history: history.map((h) => ({ status: h.status, startsOn: h.startsOn, endsOn: h.endsOn ?? null })),
  }
}

// Add a person to the body as an active member: a new person from the names, or one the caller names by `personId` (never found by name or address).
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
      if (existing && (await em.count(Membership, { personId: person.id, body }))) throw refuse('ALREADY_MEMBER')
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
