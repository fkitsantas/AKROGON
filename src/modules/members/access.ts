import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import { requirePerson, type Person as Signed } from '../auth/session'
import { openBodies } from '../offices/bodies'
import { ranksOf } from '../levels/rank'
import { forbidden } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { Membership, Person } from './entities'

// The single door (docs/research/plan-members-and-files.md, section 3): the only module that decides "is this signed-in user a member of that body". Nothing else reads
// people.user_id to decide access. The link comes only from an accepted invitation (link.ts), never from an address that matches. Offices, titles,
// the Administrator office and a verified email add nothing. Read from the database on every call: never kept in a variable, the session, a cookie or module scope.
// `rank` is the person's degree in this body, 1 to 4 (levels/rank.ts: the highest row not voided, and never one the person's own sign-in set); 0 is none, and opens nothing.
export type MemberAccess = { personId: string; membershipId: string; body: Body; status: 'active' | 'honorary'; rank: 0 | 1 | 2 | 3 | 4 }

/**
 * Whether this sign-in is an active or honorary, linked member of an open body, read fresh from the database.
 * Returns the access (with the degree rank) or null; it throws nothing and checks no permission, because membership is the thing asked.
 */
export async function memberAccess(em: EntityManager, userId: string, body: Body): Promise<MemberAccess | null> {
  if (!userId || !(await openBodies(em)).includes(body)) return null
  const person = await em.findOne(Person, { userId, anonymisedAt: null, deletedAt: null })
  if (!person) return null
  const membership = await em.findOne(Membership, { personId: person.id, body, linkedAt: { $ne: null }, erasedAt: null, currentStatus: { $in: ['active', 'honorary'] } })
  if (!membership) return null
  const rank = (await ranksOf(em, [person], body)).get(person.id) as MemberAccess['rank']
  return { personId: person.id, membershipId: membership.id, body, status: membership.currentStatus as 'active' | 'honorary', rank }
}

// The signed-in person who is a member of the body, or FORBIDDEN: the guard of what only members may do. A suspended, ended or unlinked person is refused.
export async function requireMemberOf(body: Body): Promise<{ person: Signed; access: MemberAccess }> {
  const person = await requirePerson()
  const access = await memberAccess(await entityManager(), person.id, body)
  if (!access) throw forbidden()
  return { person, access }
}

// A person's own record and nothing else, in any status, for the bodies whose link they accepted: the one place that answers for a suspended or ended member. It is for the person's own page only, and gives no access.
export type OwnRecord = { name: string; memberships: { body: Body; status: string; number: string | null }[] }
/**
 * The signed-in person's own record for the personal page, or null when no person is linked. Any signed-in user may call it; it reads nobody else.
 */
export async function ownRecord(): Promise<OwnRecord | null> {
  const { id: userId } = await requirePerson()
  const em = await entityManager()
  const person = await em.findOne(Person, { userId, anonymisedAt: null, deletedAt: null })
  if (!person) return null
  const rows = await em.find(Membership, { personId: person.id, linkedAt: { $ne: null }, erasedAt: null })
  return { name: `${person.firstName} ${person.lastName}`, memberships: rows.map((m) => ({ body: m.body as Body, status: m.currentStatus, number: m.membershipNumber ?? null })).sort((a, b) => a.body.localeCompare(b.body)) }
}

// The same rule as memberAccess for many people at once (who is online, #115): for each signed-in user who is linked to a person, the person, the name and the bodies, among `bodies`
// (the caller passes only open ones), where the person is an active or honorary member. A user with no link, or with no such membership, is not in the answer.
export async function memberBodies(em: EntityManager, userIds: string[], bodies: Body[]): Promise<Map<string, { personId: string; firstName: string; lastName: string; bodies: Body[] }>> {
  const out = new Map<string, { personId: string; firstName: string; lastName: string; bodies: Body[] }>()
  if (!userIds.length || !bodies.length) return out
  const people = await em.find(Person, { userId: { $in: userIds }, anonymisedAt: null, deletedAt: null }, { fields: ['id', 'userId', 'firstName', 'lastName'] })
  if (!people.length) return out
  const rows = await em.find(Membership, { personId: { $in: people.map((p) => p.id) }, body: { $in: bodies }, linkedAt: { $ne: null }, erasedAt: null, currentStatus: { $in: ['active', 'honorary'] } }, { fields: ['personId', 'body'] })
  for (const person of people) {
    const mine = rows.filter((m) => m.personId === person.id).map((m) => m.body as Body)
    if (mine.length && person.userId) out.set(person.userId, { personId: person.id, firstName: person.firstName, lastName: person.lastName, bodies: mine })
  }
  return out
}
