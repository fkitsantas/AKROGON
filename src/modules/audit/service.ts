import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
// oxlint-disable-next-line no-restricted-imports -- the one module allowed to open a transaction
import { entityManager, transaction } from '../../platform/db'
import { tableExists } from '../../platform/db/restore'
import { requirePermission } from '../offices/guard'
import { AuditEntry } from './entities'

// Made only by the guard (src/modules/offices/guard.ts), from the person and the office they act in, at the moment they act.
export type Actor = { kind: string; id: string | null; name: string; officeId: string | null; officeName: string | null }

// `result` is 'success' unless the entry says what it is instead (an update that has started has not succeeded).
export type Entry = { action: string; recordType: string; recordId: string; officeId?: string; changes?: Record<string, { from: unknown; to: unknown }>; result?: string }

// The only way for a module to change data. The work returns what it did as well as its result, and the entry is written in the
// same transaction: if either fails, neither happens. Lint stops other modules importing transaction(), so this is the only door.
// It cannot stop a module that writes with entityManager() and flush(): review has to catch that.
// Only a success is written: a refused or failed change rolls back, and its entry with it.
// `entry` may be a list (a handover that ends one seat and starts another, an Installation): all are written in the same transaction, in order.
// An empty list is refused, because a change with no history is the mistake this function exists to prevent.
export async function audited<T>(actor: Actor, work: (em: EntityManager) => Promise<{ result: T; entry: Entry | Entry[] }>): Promise<T> {
  return transaction(async (em) => {
    const { result, entry } = await work(em)
    const entries = Array.isArray(entry) ? entry : [entry]
    if (!entries.length) throw new Error('An audited change needs an entry')
    for (const e of entries) em.create(AuditEntry, { action: e.action, recordType: e.recordType, recordId: e.recordId, ...(e.officeId ? { subjectOfficeId: e.officeId } : {}), changes: e.changes ?? null, actorKind: actor.kind, actorId: actor.id, actorName: actor.name, officeId: actor.officeId, officeName: actor.officeName, result: e.result ?? 'success' })
    await em.flush()
    return result
  })
}

// For what changes nothing in the database (making or downloading a backup, installing an update, applying database changes, which the database
// cannot undo): the entry is written after it succeeded, in a transaction of its own. If it cannot be written the error goes to the caller.
// A copy whose database does not have the history table yet (its changes wait to be applied, or an older backup was restored) has no history to add to.
export async function record(actor: Actor, entry: Entry): Promise<void> {
  if (!(await tableExists('audit_entries'))) return
  await audited(actor, async () => ({ result: undefined, entry }))
}

// How a module opts in to recording values: it lists the fields that are safe to keep (settings, names of things, never codes,
// passwords, message text or welfare detail). Fields not listed are never read, so a new sensitive field is left out by default.
export function changed(before: Record<string, unknown> | null, after: Record<string, unknown>, safe: readonly string[]) {
  const result: Record<string, { from: unknown; to: unknown }> = {}
  for (const field of safe) if (before?.[field] !== after[field]) result[field] = { from: before?.[field] ?? null, to: after[field] }
  return result
}

export async function recentEntries(limit = 100) {
  await requirePermission('audit.view')
  const rows = await (await entityManager()).find(AuditEntry, {}, { orderBy: { createdAt: 'desc', id: 'desc' }, limit, fields: ['id', 'createdAt', 'actorName', 'officeName', 'action', 'recordType', 'recordId', 'changes', 'result'] }) // not subject_office_id: a copy whose offices change is still waiting has no such column
  return rows.map((r) => ({
    id: r.id, at: r.createdAt.toISOString(), actor: r.actorName, office: r.officeName, action: r.action,
    recordType: r.recordType, recordId: r.recordId, changes: r.changes, result: r.result,
  }))
}
