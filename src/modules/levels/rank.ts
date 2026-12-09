import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import type { Body } from '../offices/permissions'
import { PersonLevel, PersonTitle } from './entities'

// The one reader of degrees for access (memberAccess, members/access.ts) and for display. The degree is the highest row that is not voided, EXCEPT a row set by the sign-in that
// is now linked to the person: nobody's own degree counts, whatever the order of setting and linking (so a Secretary who records their own unlinked record and later links it gets
// nothing, and unlinking and relinking cannot revive it). 0 means no degree, and opens nothing. Read from the database on every call, never kept.
export async function ranksOf(em: EntityManager, people: { id: string; userId?: string | null }[], body: Body): Promise<Map<string, number>> {
  const out = new Map(people.map((x) => [x.id, 0]))
  if (!people.length) return out
  const rows = await em.find(PersonLevel, { personId: { $in: people.map((x) => x.id) }, body, voidedAt: null }, { fields: ['personId', 'degreeRank', 'setByUserId'] })
  const linked = new Map(people.map((x) => [x.id, x.userId ?? null]))
  for (const row of rows) if (row.setByUserId !== linked.get(row.personId) && row.degreeRank > (out.get(row.personId) ?? 0)) out.set(row.personId, row.degreeRank)
  return out
}

// What the style of a name needs, for many people at once (who is online): their rank and their chosen style in the body. Display only; it gives no access.
export async function styleInputs(em: EntityManager, people: { id: string; userId?: string | null }[], body: Body): Promise<Map<string, { rank: number; override: string | null }>> {
  const ranks = await ranksOf(em, people, body)
  const titles = people.length ? await em.find(PersonTitle, { personId: { $in: people.map((x) => x.id) }, body }, { fields: ['personId', 'override'] }) : []
  return new Map(people.map((x) => [x.id, { rank: ranks.get(x.id) ?? 0, override: titles.find((t) => t.personId === x.id)?.override ?? null }]))
}
