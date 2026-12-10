import type { EntityManager } from '@mikro-orm/core'
import type { Run } from '../db'

// How many live files have a `file.damaged` entry newer than their last good check (or any, if never checked): files.scrub (src/modules/files/jobs.ts) sets verified_at past the
// entry when it finds the file whole again, which lifts the refusal by itself. Raw SQL stays in src/platform/db. Two reads and a comparison here, not a join: the entry keeps the id
// as text and the file as a uuid, which PostgreSQL will not compare, and the entries are few (one per failure).
/** Counts live files with an unresolved `file.damaged` history entry; a backup is refused while any exist. */
export async function damagedLiveFiles(run: Run): Promise<number> {
  const entries = (await run(`select record_id, max(created_at) as at from audit_entries where action = 'file.damaged' group by record_id`)) as unknown as { record_id: string; at: Date | string }[]
  let count = 0
  for (let i = 0; i < entries.length; i += 500) {
    const part = entries.slice(i, i + 500)
    const live = (await run(`select id, verified_at from files where removed_at is null and id in (${part.map(() => '?').join(', ')})`, part.map((e) => e.record_id))) as unknown as { id: string; verified_at: Date | string | null }[]
    const checked = new Map(live.map((f) => [f.id, f.verified_at]))
    for (const e of part) if (checked.has(e.record_id)) { const v = checked.get(e.record_id); if (!v || new Date(e.at) > new Date(v)) count++ }
  }
  return count
}

// Which of these ids are files attached to mail drafts (the table `mail_attachments`; their bytes are in the same file store, so the sweep must not take them for strays).
export async function attachedIds(em: EntityManager, ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set()
  const rows = (await em.getConnection().execute(`select id from mail_attachments where id in (${ids.map(() => '?').join(', ')})`, ids)) as { id: string }[]
  return new Set(rows.map((r) => r.id))
}
