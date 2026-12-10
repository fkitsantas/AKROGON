// Server only. The SQL half of a restore: schema lookups, dropping Akrogon's own tables, and loading rows in one transaction. The rules and order are in ../restore.ts.

import 'server-only'
import { config } from '../config'
import { migrations } from '../../migrations'
import { orm, type Run } from '../db'
import { BINARY } from './dump'

// The database side of a restore (src/platform/restore.ts has the rules). Raw SQL lives here.
// Every table and column name that reaches SQL comes from this release (the ORM's models) or from the database's own catalogue
// after the schema was rebuilt, never from the backup file. Values from the file go in as parameters.
/** A column as the database reports it. */
export type Column = { name: string; type: string }
/** Table name to its column names. */
export type Schema = Map<string, string[]>
const failure = (code: string) => Object.assign(new Error(code), { code })
const postgres = () => config().database.server === 'postgres'
/** MariaDB and MySQL count as one family; backups do not cross families. */
export const family = () => (postgres() ? 'postgres' : 'mysql')

// shortcut: a table that a migration dropped or renamed is not in the models any more, so a restore would leave it behind in a
// database where it was made, and a backup that still has it (or a column a migration dropped) is refused as UNKNOWN_SCHEMA, because
// names are checked against the models. Change both in the same migration: add the old table name here and teach restore.ts the
// retired names. tests/restore.test.mjs fails if a migration creates a table that is neither a model nor listed.
/** Tables an earlier release created and a later one dropped; see the note above. */
export const RETIRED_TABLES: string[] = []
// The same for a column a migration dropped: a backup made by the release before it still has the column, and is restored into the schema of its own migrations, which has
// it too, then the migration that drops it is applied. Add the names in the same migration (the shared settings of lodge_settings moved to installation_settings).
/** Columns a later migration dropped, by table; see the note above. */
export const RETIRED_COLUMNS: Record<string, string[]> = { lodge_settings: ['currency', 'timezone', 'date_format', 'language'] }

// The tables and columns of this release, from its models. A test compares them with a database made by the migrations.
export async function knownSchema(): Promise<Schema> {
  const db = await orm()
  const known: Schema = new Map()
  for (const meta of db.getMetadata().getAll().values()) {
    if (!meta.tableName || meta.embeddable || meta.virtual) continue
    const columns = known.get(meta.tableName) ?? []
    for (const prop of Object.values(meta.properties)) for (const name of (prop.fieldNames ?? []) as string[]) if (!columns.includes(name)) columns.push(name)
    known.set(meta.tableName, columns)
  }
  return known
}

// What this release's migrations are called, in order. The same names are in the migrations table and in a backup's header.
export async function releaseMigrations(): Promise<string[]> {
  const db = await orm()
  return migrations[family()].map((Migration) => new (Migration as unknown as new (...args: unknown[]) => { name: string })(db.em.getDriver(), db.config).name)
}

// Whether a table of this name exists in the schema the app uses (information_schema, current schema only).
export async function tableExists(table: string): Promise<boolean> {
  const [exists] = await (await orm()).em.getConnection().execute(`select count(*) as n from information_schema.tables where table_schema = ${postgres() ? 'current_schema()' : 'database()'} and table_name = ?`, [table])
  return Number(exists?.n) > 0
}

// Whether a column exists: for the few reads that must work before an update's migration is applied, when the new columns are not there yet.
export async function columnExists(table: string, column: string): Promise<boolean> {
  const [exists] = await (await orm()).em.getConnection().execute(`select count(*) as n from information_schema.columns where table_schema = ${postgres() ? 'current_schema()' : 'database()'} and table_name = ? and column_name = ?`, [table, column])
  return Number(exists?.n) > 0
}

// A session on a copy whose passkeys update is waiting: the entity would insert and read back `method`, a column that copy does not have yet, so the row is written by plain statement (#147).
export async function insertSessionWithoutMethod(row: { id: string; userId: string; tokenHash: string; createdAt: Date; lastSeenAt: Date; expiresAt: Date }): Promise<void> {
  await (await orm()).em.getConnection().execute('insert into sessions (id, user_id, token_hash, created_at, last_seen_at, expires_at) values (?, ?, ?, ?, ?, ?)', [row.id, row.userId, row.tokenHash, row.createdAt, row.lastSeenAt, row.expiresAt])
}

// The migrations this database says it has had: a release that does not know all of them is older than the database, and a restore
// from it would leave the newer release's tables behind.
export async function applied(): Promise<string[]> {
  const db = await orm()
  const connection = db.em.getConnection()
  const quote = (name: string) => db.em.getPlatform().quoteIdentifier(name)
  const table = db.config.get('migrations').tableName as string
  if (!(await tableExists(table))) return []
  return ((await connection.execute(`select ${quote('name')} as name from ${quote(table)}`)) as { name: string }[]).map((row) => row.name)
}

// How many bytes the server takes in one statement. PostgreSQL's limit (1 GB) is not one a restore can reach.
export async function maxPacket(): Promise<number> {
  if (postgres()) return Infinity
  const [row] = await (await orm()).em.getConnection().execute('select @@max_allowed_packet as n')
  return Number(row?.n)
}

// Runs work on one connection that gives up waiting for another connection's lock after `seconds` instead of waiting for ever
// (a query of someone else, or a migration that is still running, can hold a table). The error is code LOCKED.
async function patient<T>(seconds: number, work: (run: Run) => Promise<T>, on?: Run): Promise<T> {
  const db = await orm()
  const pg = postgres()
  const timeout = (error: unknown) => {
    const { errno, code } = (error ?? {}) as { errno?: number; code?: string }
    return errno === 1205 || code === 'ER_LOCK_WAIT_TIMEOUT' || code === '55P03' ? failure('LOCKED') : error
  }
  try {
    // `on`: the connection that holds the migration lock (MySQL and MariaDB), so that a lost lock means the statement cannot run at all.
    if (on) {
      const [old] = await on('select @@session.lock_wait_timeout as n')
      await on(`set session lock_wait_timeout = ${Math.ceil(seconds)}`)
      try { return await work(on) } finally { await on('set session lock_wait_timeout = ?', [old?.n]).catch(() => {}) }
    }
    return await db.em.fork().transactional(async (em) => {
      const run: Run = (sql, params = []) => em.getConnection().execute(sql, params, 'all', em.getTransactionContext())
      if (pg) { await run(`set local lock_timeout = '${Math.ceil(seconds)}s'`); return work(run) }
      const [old] = await run('select @@session.lock_wait_timeout as n')
      await run(`set session lock_wait_timeout = ${Math.ceil(seconds)}`)
      try { return await work(run) } finally { await run('set session lock_wait_timeout = ?', [old?.n]).catch(() => {}) }
    })
  } catch (error) { throw timeout(error) }
}

// Removes Akrogon's own tables and nothing else: never a table the models and RETIRED_TABLES do not name. In one statement, so tables
// that refer to each other go together, and on both families all or none: if another connection holds one of them, nothing is dropped.
export async function dropOwn(seconds: number, on?: Run): Promise<void> {
  const db = await orm()
  const q = (name: string) => db.em.getPlatform().quoteIdentifier(name)
  const names = [...(await knownSchema()).keys(), ...RETIRED_TABLES]
  await patient(seconds, (run) => run(`drop table if exists ${names.map(q).join(', ')}${postgres() ? ' cascade' : ''}`), on)
}

// The migrations table stays, emptied: MikroORM remembers that it exists and would not make it again. Numbering starts again, so a
// second restore gives the same rows.
export async function resetMigrations(seconds: number, on?: Run): Promise<void> {
  const db = await orm()
  await db.migrator.getPending() // makes the migrations table if it is missing
  const table = db.em.getPlatform().quoteIdentifier(db.config.get('migrations').tableName as string)
  await patient(seconds, (run) => run(`truncate table ${table}${postgres() ? ' restart identity' : ''}`), on)
}

// Builds the schema of exactly these migrations, with this release's own code: the migrator writes the migrations table too.
export async function rebuild(names: string[]): Promise<void> {
  if (!names.length) return
  const done = (await (await orm()).migrator.up(names)).map((m) => m.name)
  if (done.join() !== names.join()) throw failure('FAILED') // an unknown name is skipped by the migrator, never an error
}

// The tables of this release as the database now has them, with their column types, in column order.
export async function liveSchema(): Promise<Map<string, Column[]>> {
  const own = new Set([...(await knownSchema()).keys(), ...RETIRED_TABLES])
  const rows = (await (await orm()).em.getConnection().execute(
    `select table_name as t, column_name as name, data_type as type from information_schema.columns where table_schema = ${postgres() ? 'current_schema()' : 'database()'} order by table_name, ordinal_position`,
  )) as { t: string; name: string; type: string }[]
  const live = new Map<string, Column[]>()
  for (const { t, name, type } of rows) if (own.has(t)) live.set(t, [...(live.get(t) ?? []), { name, type }])
  return live
}

/** Inserts one batch of rows (as text) into a table, in the order of the given column names. */
export type Insert = (table: string, names: string[], rows: (string | null)[][]) => Promise<void>

// Loads all the data in ONE transaction: either all of it is there afterwards or none, also if the process is killed.
// feed() calls insert() for each batch of rows, with the column names of the file, which may be in another order than the database's
// (a column added by an upgrade is last). Everything is read as text in the backup, and converted back by the column type the
// database now has: hex to bytes for binary columns, the rest as it is. Times are read as UTC, as they were written.
// alive() is called after every batch and before the commit: it throws if the lock is gone.
// shortcut: no foreign keys exist yet. When one is added, load tables parents first (a topological order on PostgreSQL, and
// foreign_key_checks = 0 on MySQL and MariaDB), and say so in docs/deployment-strategy.md. tests/restore.test.mjs fails until then.
export async function load(live: Map<string, Column[]>, expected: Record<string, number>, feed: (insert: Insert) => Promise<void>, alive: () => Promise<void>): Promise<void> {
  const db = await orm()
  const pg = postgres()
  const quote = (name: string) => db.em.getPlatform().quoteIdentifier(name)
  await db.em.fork().transactional(async (em) => {
    const run: Run = (sql, params = []) => em.getConnection().execute(sql, params, 'all', em.getTransactionContext())
    const zone = pg ? undefined : (await run('select @@session.time_zone as zone'))[0]?.zone
    try {
      if (pg) for (const setting of ["time zone 'UTC'", "datestyle = 'ISO, YMD'", "intervalstyle = 'iso_8601'", 'extra_float_digits = 1', "bytea_output = 'hex'", "lc_monetary = 'C'"]) await run(`set local ${setting}`)
      else await run("set time_zone = '+00:00'")
      await feed(async (table, names, rows) => {
        if (!rows.length) return
        const columns = live.get(table)
        if (!columns || names.some((name) => !columns.some((column) => column.name === name))) throw failure('BAD_BACKUP')
        const binary = names.map((name) => BINARY.test(columns.find((column) => column.name === name)!.type))
        const params = rows.flatMap((row) => row.map((value, i) => {
          if (value === null || !binary[i]) return value
          if (!/^([0-9a-f]{2})*$/.test(value)) throw failure('BAD_BACKUP')
          return Buffer.from(value, 'hex')
        }))
        const marks = `(${names.map(() => '?').join(', ')})`
        await run(`insert into ${quote(table)} (${names.map(quote).join(', ')}) values ${rows.map(() => marks).join(', ')}`, params)
        await alive()
      })
      // Unfinished jobs may have run, or been half done, after the backup was made: a person decides (docs/architecture.md, Background work).
      if (live.has('jobs')) await run(`update jobs set status = 'uncertain', error = 'RESTORED', lease_token = null, lease_until = null where status in ('queued', 'running')`)
      for (const [table, count] of Object.entries(expected)) {
        if (!live.has(table)) throw failure('BAD_BACKUP')
        const [row] = await run(`select count(*) as n from ${quote(table)}`)
        if (Number(row?.n) !== count) throw failure('FAILED')
      }
      // Every sign-in ends with the restore, in the same transaction as the data: a session that was revoked after the backup was made
      // must not come back to life, and a code that was never sent to anyone must not be guessable. After the counts, which describe the file.
      for (const table of ['sessions', 'sign_in_challenges', 'passkey_challenges']) if (live.has(table)) await run(`delete from ${quote(table)}`)
      // A link that was used or cancelled after the backup was made would work again: every invitation not yet used expires now. The rows stay, for an officer to see.
      const now = pg ? 'now()' : 'utc_timestamp(3)'
      if (live.has('invitations')) await run(`update invitations set expires_at = ${now} where used_at is null and expires_at > ${now}`)
      // An upload in parts that was open at the backup has lost its bytes (incoming/ is not in a backup): it ends now, the space it reserved is free, and the person starts it again.
      if (live.has('file_uploads')) await run(`update file_uploads set state = 'aborted', reserved = 0, updated_at = ${now} where state in ('open', 'finishing')`)
      if (live.has('file_upload_parts')) await run('delete from file_upload_parts')
      // Every handover still open is paused until a person continues or cancels it: what was done after the backup (approvals, replies, a completion) is gone,
      // and the people involved were told by email what the lost world said. Nothing moves while held_at is set. No notice is written here.
      if (live.has('office_transfers')) await run(`update office_transfers set held_at = ${now} where open_marker = 1 and held_at is null`)
      await alive()
    } finally {
      if (zone !== undefined) await run('set time_zone = ?', [zone]).catch(() => {})
    }
  })
}
