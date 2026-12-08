import 'server-only'
import { exclusive } from './db'
import { clear, family, knownSchema, liveSchema, load, rebuild, releaseMigrations, type Schema } from './db/restore'
import { MAX_LINE, verifyBackup } from './verify-backup'

// Puts a backup file (docs/deployment-strategy.md, "Backup and recovery") into the database, replacing what is there.
//
// restoreBackup(file, { deadline?, onProgress? }) resolves with what was restored once ALL the data is committed and the lock is released.
// A caller that must know sooner gets onProgress({ phase: 'loaded' }), sent just after the commit, while the lock is still held.
// It is only the engine: the caller makes sure nobody else uses the site (maintenance), pins the file, and records what it did.
//
// Order, and what is true after each failure (every error has a `code`; `detail` may carry the database's own error code, never its text):
// Every error also has `changed`: false means the database was not touched, true means the first drop was started.
//   1. The whole file is read and checked before the database is touched, outside the lock: hash, structure, counts, database family,
//      migrations, tables and columns. Codes: BAD_BACKUP, TOO_SLOW (the only step `deadline` applies to), CROSS_FAMILY, NEWER_BACKUP,
//      UNKNOWN_SCHEMA. Then the lock is taken: BUSY. After any of these nothing has changed.
//   2. Akrogon's own tables are dropped, the schema of the backup's migrations is built again, and its names are checked against the
//      file (SCHEMA_MISMATCH). From the first drop on, a failure leaves the database empty or partly built, and the site must stay
//      closed. Running restoreBackup again with the same file is always the way out, and gives the same result as an uninterrupted run.
//   3. The data goes in as one transaction, so after FAILED the tables are empty, never half full. Unfinished jobs come back `uncertain`.
//   4. A backup of an older release restores that release's schema. The caller then runs the remaining migrations (`pending`).
// The lock is held from step 2 to the end, which is as long as the drop, the migrations and the load take. Others get BUSY meanwhile.
export type Progress = { phase: 'checked' | 'dropping' | 'dropped' | 'rebuilt' | 'loading' | 'loaded'; table?: string; rows?: number }
export type Restored = { version: string; createdAt: string; migrations: string[]; pending: string[]; rows: Record<string, number> }

const CODES = new Set(['BAD_BACKUP', 'TOO_SLOW', 'CROSS_FAMILY', 'NEWER_BACKUP', 'UNKNOWN_SCHEMA', 'BUSY', 'SCHEMA_MISMATCH', 'FAILED'])
const failure = (code: string) => Object.assign(new Error(code), { code })
// The file is read line by line, so MAX_LINE and the batch size bound the memory used.
const BATCH_ROWS = 500, BATCH_CHARS = 4 * 2 ** 20

// Reads the lines of the file and refuses anything this release does not know. Names go no further than this unless they are in `known`.
function inspect(known: Schema, release: string[], handle: { onTable: (table: string, columns: string[], full: boolean) => void | Promise<void>; onRow: (row: (string | null)[], chars: number) => void | Promise<void> }) {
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
      return handle.onRow(value as (string | null)[], line.length)
    }
    const { table, columns: described, ...extra } = (value ?? {}) as { table?: unknown; columns?: unknown }
    if (typeof table !== 'string' || Object.keys(extra).length || !Array.isArray(described) || seen.has(table)) throw failure('BAD_BACKUP')
    const names = described.map((column) => (typeof column?.name === 'string' && typeof column.type === 'string' ? column.name : undefined))
    if (!names.length || names.some((name) => name === undefined) || new Set(names).size !== names.length) throw failure('BAD_BACKUP')
    const allowed = known.get(table)
    if (!allowed || names.some((name) => !allowed.includes(name as string))) throw failure('UNKNOWN_SCHEMA')
    seen.add(table)
    columns = names as string[]
    await handle.onTable(table, columns, full)
  }
}

export async function restoreBackup(file: string, { deadline = Infinity, onProgress }: { deadline?: number; onProgress?: (progress: Progress) => void | Promise<void> } = {}): Promise<Restored> {
  let changed = false
  try {
    const known = await knownSchema()
    const release = await releaseMigrations()
    const progress = async (p: Progress) => { await onProgress?.(p) }

    // Step 1: nothing is written.
    const described: Schema = new Map()
    const summary = await verifyBackup(file, { maxLine: MAX_LINE, deadline, onLine: inspect(known, release, { onTable: (table, columns) => { described.set(table, columns) }, onRow: () => {} }) })
    const full = summary.migrations.length === release.length
    if (full && [...known].some(([table, columns]) => described.get(table)?.join() !== columns.join())) throw failure('UNKNOWN_SCHEMA') // a backup of this release has every table, with every column, in order
    await progress({ phase: 'checked' })

    await exclusive('BUSY', async (run) => {
      // Step 2.
      changed = true
      await progress({ phase: 'dropping' })
      await clear()
      await progress({ phase: 'dropped' })
      await rebuild(summary.migrations)
      const live = await liveSchema()
      if (live.size !== described.size || [...live].some(([table, columns]) => described.get(table)?.join() !== columns.map((c) => c.name).join())) throw failure('SCHEMA_MISMATCH')
      await progress({ phase: 'rebuilt' })

      // Step 3: the same checks again while the rows go in, because the file is read a second time.
      await load(live, summary.rows, async (insert) => {
        let table = '', batch: (string | null)[][] = [], chars = 0, total = 0
        const flush = async () => {
          if (!batch.length) return
          await insert(table, batch)
          total += batch.length
          batch = []; chars = 0
          await progress({ phase: 'loading', table, rows: total })
        }
        const again = await verifyBackup(file, {
          maxLine: MAX_LINE, // no deadline now: stopping would only leave the database empty, and a second try would stop in the same place
          onLine: inspect(known, release, {
            onTable: async (name, columns) => {
              await flush()
              if (live.get(name)?.map((c) => c.name).join() !== columns.join()) throw failure('SCHEMA_MISMATCH')
              table = name; total = 0
            },
            onRow: async (row, size) => {
              batch.push(row); chars += size
              if (batch.length >= BATCH_ROWS || chars >= BATCH_CHARS) await flush()
            },
          }),
        })
        if (JSON.stringify(again.rows) !== JSON.stringify(summary.rows)) throw failure('BAD_BACKUP') // the file changed between the readings
        await flush() // only now: the hash of the file is checked, so a damaged file loads nothing
      }, async () => { await run('select 1') }) // fails if the connection holding the lock was lost: then something else may have run
      await progress({ phase: 'loaded' })
    })
    return { version: summary.version, createdAt: summary.createdAt, migrations: summary.migrations, pending: release.slice(summary.migrations.length), rows: summary.rows }
  } catch (error) {
    const { code, errno } = (error ?? {}) as { code?: unknown; errno?: unknown }
    if (typeof code === 'string' && CODES.has(code)) throw Object.assign(error as Error, { changed })
    throw Object.assign(failure('FAILED'), { changed, detail: typeof code === 'string' ? code : typeof errno === 'number' ? String(errno) : (error as Error)?.name })
  }
}
