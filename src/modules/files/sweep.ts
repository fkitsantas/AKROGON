import 'server-only'
import { createHash } from 'node:crypto'
import { open, storeRoot, unlink, unlinkIncoming, walk } from '../../platform/filestore'

// The work of the two jobs that keep the store clean (src/modules/files/jobs.ts), without the database: it is given what it needs to ask. Each call works until its deadline and
// says where to go on, so a run stays inside the job's lease and a slice that runs out of time is continued by a job of its own. Nothing is kept in memory between calls.
export const GRACE_MS = 24 * 3600_000 // a store entry with no row, or an unfinished upload, is left alone this long: a put and its row are not one step
const BATCH = 200

// Where a sweep stopped: the phase (store, incoming uploads, removed files) and the last key seen.
export type SweepCursor = { phase: 'store' | 'incoming' | 'removed'; after: string | null }
// What the sweep asks of the database, passed in so this file never touches it.
export type SweepDeps = {
  rowsOf: (ids: string[]) => Promise<Set<string>> // which of these ids have a `files` row
  incomingInUse: (uploadIds: string[]) => Promise<Set<string>> // the upload ids that an open or finishing upload (file_uploads) still names
  removedDue: (after: string | null, limit: number) => Promise<string[]> // ids of rows with removed_at set and delete_after past, in id order, after `after`
}
// The result of one slice: where to go on (null when finished) and how many names were unlinked.
export type Slice = { next: SweepCursor | null; unlinked: number }

// Returns the cursor to go on from, or null when the whole sweep is done.
export async function sweepSlice(deps: SweepDeps, from: SweepCursor, deadline: number, now = Date.now(), root = storeRoot()): Promise<Slice> {
  let cursor = from, unlinked = 0
  while (Date.now() < deadline) {
    if (cursor.phase === 'removed') {
      const ids = await deps.removedDue(cursor.after, BATCH)
      for (const id of ids) { unlink(id, root); unlinked++ } // the row stays; unlinking a name that is already gone does nothing
      if (ids.length < BATCH) return { next: null, unlinked }
      cursor = { phase: 'removed', after: ids[ids.length - 1]! }
      continue
    }
    const { entries, done } = walk(cursor.phase, cursor.after, BATCH, root)
    const old = entries.filter((e) => now - e.mtimeMs > GRACE_MS)
    const keep = cursor.phase === 'store' ? await deps.rowsOf(old.map((e) => e.id)) : await deps.incomingInUse(old.map((e) => e.id))
    for (const e of old) if (!keep.has(e.id)) { (cursor.phase === 'store' ? unlink : unlinkIncoming)(e.id, root); unlinked++ }
    cursor = done ? { phase: cursor.phase === 'store' ? 'incoming' : 'removed', after: null } : { phase: cursor.phase, after: entries[entries.length - 1]!.key }
  }
  return { next: cursor, unlinked }
}

// What the scrub asks of the database, passed in.
export type ScrubDeps = {
  next: (failed: string[]) => Promise<{ id: string; sha256: string } | null> // the live file whose check is oldest (never checked first), leaving out those that failed in this round
  verified: (id: string) => Promise<void>
  failed: (id: string) => Promise<void> // records the failure (an entry in the history and a notice to the Administrator)
}
export const MAX_FAILED_PER_ROUND = 500 // a round that finds this many stops: something is wrong with the disk, not with single files

// SHA-256 of a stored file, or null when it is missing or cannot be read.
const hashOf = async (id: string, root: string): Promise<string | null> => {
  const file = open(id, undefined, root)
  if (!file) return null
  const hash = createHash('sha256')
  try { for await (const chunk of file.stream) hash.update(chunk) } catch { return null } // a read that fails is a failure of the file
  return hash.digest('hex')
}

// Checks files one at a time until the deadline (a file that is being hashed is finished first). Returns the ids that failed so far and whether files are left to check.
export async function scrubSlice(deps: ScrubDeps, failed: string[], deadline: number, root = storeRoot()): Promise<{ failed: string[]; more: boolean }> {
  const bad = [...failed]
  while (Date.now() < deadline && bad.length < MAX_FAILED_PER_ROUND) {
    const file = await deps.next(bad)
    if (!file) return { failed: bad, more: false }
    if ((await hashOf(file.id, root)) === file.sha256) await deps.verified(file.id)
    else { await deps.failed(file.id); bad.push(file.id) }
  }
  return { failed: bad, more: bad.length < MAX_FAILED_PER_ROUND }
}
