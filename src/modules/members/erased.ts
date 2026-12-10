import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { columnExists } from '../../platform/db/restore'
import { AuditEntry } from '../audit/entities'
import type { Body } from '../offices/permissions'
import { Membership, Person } from './entities'

// The one rule for showing a name to a body (#134): a sign-in is "erased" for `body` when its person's membership of that body is erased, or the person is anonymised (erased in every body);
// `null` or 'installation' (an Administrator's scope) asks only about the second. Returns sign-in id -> person id, to give to actorShown (names.ts). Names copied into the history stay as written (add-only); display code calls
// this and substitutes. A sign-in is found by the person's link now and by every member.linked entry (as anonymise.ts does), since an erased person may have no link; one that another, not erased person uses is left out.
export async function erasedActors(em: EntityManager, body: Body | 'installation' | null): Promise<Map<string, string>> {
  // A copy whose members or erasure change is still waiting has neither column: nobody is erased there, and the history still opens.
  const here = body && body !== 'installation' && (await columnExists('memberships', 'erased_at')) ? (await em.find(Membership, { body, erasedAt: { $ne: null } }, { fields: ['personId'] })).map((m) => m.personId) : []
  const gone = (await columnExists('people', 'anonymised_at')) ? (await em.find(Person, { anonymisedAt: { $ne: null } }, { fields: ['id'] })).map((p) => p.id) : []
  const ids = [...new Set([...here, ...gone])]
  const out = new Map<string, string>()
  if (!ids.length) return out
  for (const p of await em.find(Person, { id: { $in: ids }, userId: { $ne: null } }, { fields: ['id', 'userId'] })) out.set(p.userId!, p.id)
  for (const e of await em.find(AuditEntry, { action: 'member.linked', recordType: 'person', recordId: { $in: ids } }, { fields: ['actorId', 'recordId'] })) if (e.actorId) out.set(e.actorId, e.recordId)
  if (out.size) for (const p of await em.find(Person, { userId: { $in: [...out.keys()] }, id: { $nin: ids } }, { fields: ['userId'] })) out.delete(p.userId!)
  return out
}
