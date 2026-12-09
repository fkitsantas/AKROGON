import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import { requirePerson, type Person as Signed } from '../auth/session'
import { openBodies } from '../offices/bodies'
import { forbidden } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { Membership, Person } from './entities'

// The single door (docs/research/plan-members-and-files.md, section 3): the only module that decides "is this signed-in user a member of that body". Nothing else reads
// people.user_id to decide access (a test lists the importers). The link comes only from an accepted invitation (link.ts), never from an address that matches. Offices, titles,
// the Administrator office and a verified email add nothing. Read from the database on every call: never kept in a variable, the session, a cookie or module scope.
// `rank` is 0 until degrees exist (a later step): 0 opens nothing.
export type MemberAccess = { personId: string; membershipId: string; body: Body; status: 'active' | 'honorary'; rank: 0 | 1 | 2 | 3 | 4 }

export async function memberAccess(em: EntityManager, userId: string, body: Body): Promise<MemberAccess | null> {
  if (!userId || !(await openBodies(em)).includes(body)) return null
  const person = await em.findOne(Person, { userId, anonymisedAt: null, deletedAt: null })
  if (!person) return null
  const membership = await em.findOne(Membership, { personId: person.id, body, currentStatus: { $in: ['active', 'honorary'] } })
  return membership ? { personId: person.id, membershipId: membership.id, body, status: membership.currentStatus as 'active' | 'honorary', rank: 0 } : null
}

// The signed-in person who is a member of the body, or FORBIDDEN: the guard of what only members may do. A suspended, ended or unlinked person is refused.
export async function requireMemberOf(body: Body): Promise<{ person: Signed; access: MemberAccess }> {
  const person = await requirePerson()
  const access = await memberAccess(await entityManager(), person.id, body)
  if (!access) throw forbidden()
  return { person, access }
}

// A person's own record and nothing else, in any status: the one place that answers for a suspended or ended member. It is for the person's own page only, and gives no access.
export type OwnRecord = { name: string; memberships: { body: Body; status: string; number: string | null }[] }
export async function ownRecord(): Promise<OwnRecord | null> {
  const { id: userId } = await requirePerson()
  const em = await entityManager()
  const person = await em.findOne(Person, { userId, anonymisedAt: null, deletedAt: null })
  if (!person) return null
  const rows = await em.find(Membership, { personId: person.id })
  return { name: `${person.firstName} ${person.lastName}`, memberships: rows.map((m) => ({ body: m.body as Body, status: m.currentStatus, number: m.membershipNumber ?? null })).sort((a, b) => a.body.localeCompare(b.body)) }
}
