import 'server-only'
import { filesFolder, manifest, relink } from './backup-files'
import { exclusive } from './db'
import { applied, dropOwn, family, knownSchema, liveSchema, load, maxPacket, rebuild, releaseMigrations, resetMigrations, RETIRED_COLUMNS, type Schema } from './db/restore'
import { MAX_LINE, verifyBackup } from './verify-backup'

// Puts a backup file (docs/deployment-strategy.md, "Backup and recovery") into the database, replacing what is there.
//
// restoreBackup(file, { deadline?, lockWaitSeconds?, onProgress? }) resolves with what was restored once ALL the data is committed and the
// lock is released. A caller that must know sooner gets onProgress({ phase: 'loaded' }), sent just after the commit, while the lock is
// still held. It is only the engine: the caller makes sure nobody else uses the site (maintenance), pins the file, and records what it did.
//
// CONDITION: call it from the newest release that has touched this database (for an update that failed, the NEW release, before the
// pointer goes back). It drops the tables its own models name. A table that a newer release made and this one does not know would stay,
// and the next update would fail with "table exists". The migrations table is checked for names this release lacks (NEWER_DATABASE),
// which catches a migration that finished, but not the tables of one that failed before it was recorded.
//
// Order, and what is true after each failure (every error has a `code`; `detail` may carry the database's own error code, never its text).
// Every error also has `changed`: false means the database was not touched, true means the first drop was started.
//   1. The whole file is read and checked before the database is touched, outside the lock: hash, structure, counts, database family,
//      migrations, tables and columns, and that no row is too big for the server's max_allowed_packet. Codes: BAD_BACKUP, TOO_SLOW
//      (the only step `deadline` applies to), CROSS_FAMILY, NEWER_BACKUP, UNKNOWN_SCHEMA, ROW_TOO_LARGE. Then the lock is taken: BUSY.
//      Then NEWER_DATABASE. After any of these nothing has changed.
//      Still before the database is touched: every file the backup names that the store lacks is linked back from the backup's folder <file>.files (FILES_MISSING if
//      the folder lacks one; NO_LINKS). This only adds, so running it again changes nothing, and a restore that fails later leaves harmless extra files for the sweep.
//   2. Akrogon's own tables are dropped, the schema of the backup's migrations is built again, and its names are checked against the
//      file (SCHEMA_MISMATCH). If another connection holds a table so that the drop cannot get it within lockWaitSeconds (default 30),
//      the code is LOCKED and, because the drop is all or nothing, `changed` is false. From the first drop on, any other failure leaves
//      the database empty or partly built, and the site must stay closed. Running restoreBackup again with the same file is always
//      the way out, and gives the same result as an uninterrupted run. The lock is proved still held after the drop, after the rebuild,
//      after every batch and before the commit; if it is lost the code is FAILED.
//   3. The file is read a second time, and must be the same file (its sha256 is compared; else BAD_BACKUP). The data goes in as one
//      transaction, so after FAILED the tables are empty, never half full. Unfinished jobs come back `uncertain`.
//   4. A backup of an older release restores that release's schema. The caller then runs the remaining migrations (`pending`).
// The lock is held from step 2 to the end, which is as long as the drop, the migrations and the load take. Others get BUSY meanwhile.
/** The stages a restore reports, in order. */
export type Progress = { phase: 'checked' | 'dropping' | 'dropped' | 'rebuilt' | 'loading' | 'loaded'; table?: string; rows?: number }
/** What a restore did: the backup's version and time, its migrations, those still to run (`pending`), and rows per table. */
export type Restored = { version: string; createdAt: string; migrations: string[]; pending: string[]; rows: Record<string, number> }

/** The error codes that restoreBackup and clearOwn pass on; anything else becomes FAILED. */
export const CODES = new Set(['BAD_BACKUP', 'TOO_SLOW', 'CROSS_FAMILY', 'NEWER_BACKUP', 'UNKNOWN_SCHEMA', 'ROW_TOO_LARGE', 'BUSY', 'NEWER_DATABASE', 'LOCKED', 'SCHEMA_MISMATCH', 'FILES_MISSING', 'NO_LINKS', 'FAILED'])
const failure = (code: string) => Object.assign(new Error(code), { code })
// The file is read line by line, so MAX_LINE and the batch size bound the memory used.
const BATCH_ROWS = 500, BATCH_BYTES = 8 * 2 ** 20
const RESERVED = 64 * 2 ** 10 // of max_allowed_packet: the statement's own text, the column names and a margin
const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((name) => b.includes(name))

// The bytes this row takes in an insert statement, at most: the text in UTF-8, one more for each character that is written with a
// backslash or a doubled quote, and the quotes, comma and null. Binary values are hex digits in the file and in the statement.
// A loop and not a regular expression: a row may be 16 MB, and a list of matches would be as big as the row.
function bytes(row: (string | null)[]) {
  let total = 2
  for (const value of row) {
    if (value === null) { total += 6; continue }
    total += Buffer.byteLength(value) + 4
    for (let i = 0; i < value.length; i++) {
      const c = value.charCodeAt(i)
      if (c === 0 || c === 10 || c === 13 || c === 26 || c === 34 || c === 39 || c === 92) total++
    }
  }
  return total
}

// Reads the lines of the file and refuses anything this release does not know. Names go no further than this unless they are in `known`.
function inspect(known: Schema, release: string[], handle: { onTable: (table: string, columns: string[], full: boolean) => void | Promise<void>; onRow: (row: (string | null)[]) => void | Promise<void> }) {
  let columns: string[] | undefined, full = false
  const seen = new Set<string>()
  return async (line: string, index: number) => {
    let value: unknown
    try { value = JSON.parse(line) } catch { throw failure('BAD_BACKUP') }
    if (index === 0) {
      const header = value as { format?: unknown; database?: unknown; migrations?: unknown }
      if (header?.format !== 1 || !Array.isArray(header.migrations) || header.migrations.some((name) => typeof name !== 'string')) throw failure('BAD_BACKUP')
      if (header.database !== 'mysql' && header.database !== 'postgres') throw failure('BAD_BACKUP')
      if (header.database !== family()) throw failure('CROSS_FAMILY') // the text of booleans and times differs, so it is refused, not guessed
      const names = header.migrations as string[]
      if (names.some((name) => !release.includes(name))) throw failure('NEWER_BACKUP')
      if (names.length > release.length || names.some((name, i) => name !== release[i])) throw failure('BAD_BACKUP')
      full = names.length === release.length
      return
    }
    if (Array.isArray(value)) {
      if (!columns || value.length !== columns.length || value.some((v) => v !== null && typeof v !== 'string')) throw failure('BAD_BACKUP')
      return handle.onRow(value as (string | null)[])
    }
    const { table, columns: described, ...extra } = (value ?? {}) as { table?: unknown; columns?: unknown }
    if (typeof table !== 'string' || Object.keys(extra).length || !Array.isArray(described) || seen.has(table)) throw failure('BAD_BACKUP')
    const names = described.map((column) => (typeof column?.name === 'string' && typeof column.type === 'string' ? column.name : undefined))
    if (!names.length || names.some((name) => name === undefined) || new Set(names).size !== names.length) throw failure('BAD_BACKUP')
    const current = known.get(table), allowed = current && [...current, ...(RETIRED_COLUMNS[table] ?? [])] // a column the release dropped is still in a backup of the one before
    if (!allowed || names.some((name) => !allowed.includes(name as string))) throw failure('UNKNOWN_SCHEMA')
    seen.add(table)
    columns = names as string[]
    await handle.onTable(table, columns, full)
  }
}

// The way out of a failed first installation, which has no backup to restore: removes Akrogon's own tables and the rows of the migrations
// table (never another program's table), so that setup can start again. Only the caller can know that no migration was applied before the
// failed run (src/platform/recovery.ts checks the marker). The same lock, codes and `changed` as restoreBackup; running it again is always safe.
/** Empties Akrogon's own tables after a failed first installation, so setup can start again. Takes the migration lock (BUSY); refuses NEWER_DATABASE. The caller has checked permission. */
export async function clearOwn({ lockWaitSeconds = 30, onProgress }: { lockWaitSeconds?: number; onProgress?: (progress: Progress) => void | Promise<void> } = {}): Promise<void> {
  let changed = false
  try {
    const release = await releaseMigrations()
    await exclusive('BUSY', async (run) => {
      if ((await applied()).some((name) => !release.includes(name))) throw failure('NEWER_DATABASE')
      changed = true
      await onProgress?.({ phase: 'dropping' })
      await run('select 1') // the lock is proved right before the drop
      const on = family() === 'mysql' ? run : undefined
      try { await dropOwn(lockWaitSeconds, on) } catch (error) { if ((error as { code?: string }).code === 'LOCKED') changed = false; throw error }
      await resetMigrations(lockWaitSeconds, on)
      await run('select 1') // fails if the lock was lost
      await onProgress?.({ phase: 'dropped' })
    })
  } catch (error) {
    const { code, errno } = (error ?? {}) as { code?: unknown; errno?: unknown }
    if (typeof code === 'string' && CODES.has(code)) throw Object.assign(error as Error, { changed })
    throw Object.assign(failure('FAILED'), { changed, detail: typeof code === 'string' ? code : typeof errno === 'number' ? String(errno) : (error as Error)?.name })
  }
}

/** Replaces the database with a backup file. The caller has checked permission, closed the site and pinned the file. Each error has a code and `changed`, as described above. */
export async function restoreBackup(file: string, { deadline = Infinity, lockWaitSeconds = 30, onProgress }: { deadline?: number; lockWaitSeconds?: number; onProgress?: (progress: Progress) => void | Promise<void> } = {}): Promise<Restored> {
  let changed = false
  try {
    const known = await knownSchema()
    const release = await releaseMigrations()
    const progress = async (p: Progress) => { await onProgress?.(p) }
    const rowLimit = (await maxPacket()) - RESERVED // Infinity on PostgreSQL
    const batchLimit = Math.min(BATCH_BYTES, rowLimit)

    // Step 1: nothing is written.
    const described: Schema = new Map()
    const found = manifest()
    const look = inspect(known, release, {
      onTable: (table, columns) => { described.set(table, columns) },
      onRow: (row) => { if (bytes(row) > rowLimit) throw failure('ROW_TOO_LARGE') }, // one row at a time, so the file is never held in memory
    })
    const summary = await verifyBackup(file, { maxLine: MAX_LINE, deadline, onLine: async (line, index) => { await look(line, index); if (index > 0) found.onLine(line) } })
    const full = summary.migrations.length === release.length
    // A backup of this release has every table with every column. A database upgraded by ALTER TABLE has new columns last, so only the set is compared.
    if (full && [...known].some(([table, columns]) => !described.has(table) || !sameSet(described.get(table)!, columns))) throw failure('UNKNOWN_SCHEMA')
    relink(found.entries, filesFolder(file))
    await progress({ phase: 'checked' })

    await exclusive('BUSY', async (run) => {
      const alive = async () => { await run('select 1') } // fails if the connection holding the lock was lost: then something else may have run
      if ((await applied()).some((name) => !release.includes(name))) throw failure('NEWER_DATABASE')
      // Step 2.
      changed = true
      await progress({ phase: 'dropping' })
      await alive() // the lock is proved right before the drop (a process frozen earlier may wake after another run has finished)
      // MySQL and MariaDB: the drop and the truncate run on the connection that holds the lock, so a lost lock means they cannot run.
      const on = family() === 'mysql' ? run : undefined
      try { await dropOwn(lockWaitSeconds, on) } catch (error) { if ((error as { code?: string }).code === 'LOCKED') changed = false; throw error }
      await resetMigrations(lockWaitSeconds, on)
      await alive()
      await progress({ phase: 'dropped' })
      await rebuild(summary.migrations)
      await alive()
      const live = await liveSchema()
      if (live.size !== described.size || [...live].some(([table, columns]) => !sameSet(described.get(table) ?? [], columns.map((c) => c.name)))) throw failure('SCHEMA_MISMATCH')
      await progress({ phase: 'rebuilt' })

      // Step 3: the same checks again while the rows go in, because the file is read a second time.
      await load(live, summary.rows, async (insert) => {
        let table = '', names: string[] = [], batch: (string | null)[][] = [], size = 0, total = 0
        const flush = async () => {
          if (!batch.length) return
          await insert(table, names, batch)
          total += batch.length
          batch = []; size = 0
          await progress({ phase: 'loading', table, rows: total })
        }
        const again = await verifyBackup(file, {
          maxLine: MAX_LINE, // no deadline now: stopping would only leave the database empty, and a second try would stop in the same place
          onLine: inspect(known, release, {
            onTable: async (name, columns) => {
              await flush()
              if (!sameSet(live.get(name)?.map((c) => c.name) ?? [], columns)) throw failure('SCHEMA_MISMATCH')
              table = name; names = columns; total = 0
            },
            onRow: async (row) => {
              const n = bytes(row)
              if (batch.length && size + n > batchLimit) await flush()
              if (n > rowLimit) throw failure('ROW_TOO_LARGE')
              batch.push(row); size += n
              if (batch.length >= BATCH_ROWS || size >= batchLimit) await flush()
            },
          }),
        })
        if (again.sha256 !== summary.sha256) throw failure('BAD_BACKUP') // the file changed between the readings
        await flush() // only now: the hash of the file is checked, so a damaged file loads nothing
      }, alive)
      await progress({ phase: 'loaded' })
      // Uploads in parts that were open are ended inside the load's transaction (src/platform/db/restore.ts): their bytes are not in a backup.
    })
    return { version: summary.version, createdAt: summary.createdAt, migrations: summary.migrations, pending: release.slice(summary.migrations.length), rows: summary.rows }
  } catch (error) {
    const { code, errno } = (error ?? {}) as { code?: unknown; errno?: unknown }
    if (typeof code === 'string' && CODES.has(code)) throw Object.assign(error as Error, { changed })
    throw Object.assign(failure('FAILED'), { changed, detail: typeof code === 'string' ? code : typeof errno === 'number' ? String(errno) : (error as Error)?.name })
  }
}
