import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { entityManager, transaction } from '../../platform/db'
import { requireAccess } from '../pilot/access'
import { AuditEntry } from './entities'

// Until sign-in and offices exist (steps 7 onwards) the only person is the pilot administrator, and no office is held.
// Step 7 replaces this with the real person and office, taken when the action is done.
export type Actor = { kind: string; id: string | null; name: string; officeId: string | null; officeName: string | null }
export const pilotActor: Actor = { kind: 'pilot-administrator', id: null, name: 'Pilot administrator', officeId: null, officeName: null }

export type Entry = { action: string; recordType: string; recordId: string; changes?: Record<string, { from: unknown; to: unknown }> }

// The only way for a module to change data. The work returns what it did as well as its result, and the entry is written in the
// same transaction: if either fails, neither happens. A module that wants to change data without an entry has no way to ask for a transaction.
// Only a success is written: a refused or failed change rolls back, and its entry with it.
export async function audited<T>(actor: Actor, work: (em: EntityManager) => Promise<{ result: T; entry: Entry }>): Promise<T> {
  return transaction(async (em) => {
    const { result, entry } = await work(em)
    em.create(AuditEntry, { ...entry, changes: entry.changes ?? null, actorKind: actor.kind, actorId: actor.id, actorName: actor.name, officeId: actor.officeId, officeName: actor.officeName, result: 'success' })
    await em.flush()
    return result
  })
}

// How a module opts in to recording values: it lists the fields that are safe to keep (settings, names of things, never codes,
// passwords, message text or welfare detail). Fields not listed are never read, so a new sensitive field is left out by default.
export function changed(before: Record<string, unknown> | null, after: Record<string, unknown>, safe: readonly string[]) {
  const result: Record<string, { from: unknown; to: unknown }> = {}
  for (const field of safe) if (before?.[field] !== after[field]) result[field] = { from: before?.[field] ?? null, to: after[field] }
  return result
}

export async function recentEntries(limit = 100) {
  await requireAccess()
  const rows = await (await entityManager()).find(AuditEntry, {}, { orderBy: { createdAt: 'desc', id: 'desc' }, limit })
  return rows.map((r) => ({
    id: r.id, at: r.createdAt.toISOString(), actor: r.actorName, office: r.officeName, action: r.action,
    recordType: r.recordType, recordId: r.recordId, changes: r.changes, result: r.result,
  }))
}
