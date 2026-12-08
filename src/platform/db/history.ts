import 'server-only'
import { createHash } from 'node:crypto'
// oxlint-disable-next-line no-restricted-imports -- the restore must write its own entry, and the platform may not reach up into modules otherwise (as in orm-options.ts)
import { AuditEntry } from '../../modules/audit/entities.ts'
import { orm } from '../db'
import { tableExists } from './restore'

// The person who did it, copied by name (never looked up again: after a restore they may not exist in the data that came back).
export type HistoryActor = { kind: string; id: string | null; name: string; officeId: string | null; officeName: string | null }

// The one entry a restore writes, after the data is back and before the site opens (src/platform/recovery.ts, finish()). The id is the
// restore attempt's own, so a finish that is run again after a kill finds the entry there and writes nothing more: one entry, never two.
// shortcut: the entry is written with this release's AuditEntry into the schema the backup brought back. The first migration that changes audit_entries
// will make this fail for a backup from before it, and keep the restored site closed ("Run it again" fails the same way). Change both together:
// write the entry as raw SQL for the columns the old schema has, or skip it when they differ.
// A backup from before the history table existed has no such table: there is no history to add to ('no-table').
// The same attempt always gives the same id, and it is always a UUID, whatever the attempt's own id looks like (PostgreSQL refuses anything else).
const entryId = (attempt: string) => { const h = createHash('sha256').update(`restore:${attempt}`).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}` }

export async function writeRestoreEntry(entry: { id: string; actor: HistoryActor; file: string; fresh: string | null }): Promise<'written' | 'exists' | 'no-table'> {
  if (!(await tableExists('audit_entries'))) return 'no-table'
  const em = (await orm()).em.fork()
  const id = entryId(entry.id)
  if (await em.findOne(AuditEntry, { id })) return 'exists'
  const { actor } = entry
  em.create(AuditEntry, {
    id, actorKind: actor.kind, actorId: actor.id, actorName: actor.name.slice(0, 120), officeId: actor.officeId, officeName: actor.officeName,
    action: 'backup.restored', recordType: 'backup', recordId: entry.file,
    changes: entry.fresh ? { freshBackup: { from: null, to: entry.fresh } } : null, result: 'success',
  })
  await em.flush()
  return 'written'
}
