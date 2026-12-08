import 'server-only'
import { config } from '../config'
import { migrations } from '../../migrations'
import { orm, type Run } from '../db'
import { BINARY } from './dump'

// The database side of a restore (src/platform/restore.ts has the rules). Raw SQL lives here.
// Every table and column name that reaches SQL comes from this release (the ORM's models) or from the database's own catalogue
// after the schema was rebuilt, never from the backup file. Values from the file go in as parameters.
export type Column = { name: string; type: string }
export type Schema = Map<string, string[]>
const failure = (code: string) => Object.assign(new Error(code), { code })
const postgres = () => config().database.server === 'postgres'
export const family = () => (postgres() ? 'postgres' : 'mysql')

// shortcut: a table that a migration dropped or renamed is not in the models any more, so a restore would leave it behind in a
// database where it was made, and a backup that still has it (or a column a migration dropped) is refused as UNKNOWN_SCHEMA, because
// names are checked against the models. Change both in the same migration: add the old table name here and teach restore.ts the
// retired names. tests/restore.test.mjs fails if a migration creates a table that is neither a model nor listed.
export const RETIRED_TABLES: string[] = []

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

// Removes Akrogon's own tables and nothing else: never a table the models and RETIRED_TABLES do not name. The migrations table stays,
// emptied: MikroORM remembers that it exists and would not make it again. In one statement, so tables that refer to each other go together.
export async function clear(): Promise<void> {
  const db = await orm()
  const connection = db.em.getConnection()
  const quote = (name: string) => db.em.getPlatform().quoteIdentifier(name)
  const names = [...(await knownSchema()).keys(), ...RETIRED_TABLES]
  await connection.execute(`drop table if exists ${names.map(quote).join(', ')}${postgres() ? ' cascade' : ''}`)
  await db.migrator.getPending() // makes the migrations table if it is missing
  await connection.execute(`truncate table ${quote(db.config.get('migrations').tableName as string)}${postgres() ? ' restart identity' : ''}`) // numbering starts again, so a second restore gives the same rows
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

export type Insert = (table: string, rows: (string | null)[][]) => Promise<void>

// Loads all the data in ONE transaction: either all of it is there afterwards or none, also if the process is killed.
// feed() calls insert() for each batch of rows. Everything is read as text in the backup, and converted back by the column type
// the database now has: hex to bytes for binary columns, the rest as it is. Times are read as UTC, as they were written.
// The connection's SQL mode is changed for the load because MikroORM writes values as quoted text, and NO_BACKSLASH_ESCAPES would
// read every backslash in them as itself. Both settings are put back afterwards, because the connection goes back to a pool.
// shortcut: no foreign keys exist yet. When one is added, load tables parents first (a topological order on PostgreSQL, and
// foreign_key_checks = 0 on MySQL and MariaDB), and say so in docs/deployment-strategy.md. tests/restore.test.mjs fails until then.
export async function load(live: Map<string, Column[]>, expected: Record<string, number>, feed: (insert: Insert) => Promise<void>, beforeCommit: () => Promise<void>): Promise<void> {
  const db = await orm()
  const pg = postgres()
  const quote = (name: string) => db.em.getPlatform().quoteIdentifier(name)
  await db.em.fork().transactional(async (em) => {
    const run: Run = (sql, params = []) => em.getConnection().execute(sql, params, 'all', em.getTransactionContext())
    const saved = pg ? undefined : (await run('select @@session.time_zone as zone, @@session.sql_mode as mode'))[0]
    try {
      if (pg) for (const setting of ["time zone 'UTC'", "datestyle = 'ISO, YMD'", "intervalstyle = 'iso_8601'", 'extra_float_digits = 1', "bytea_output = 'hex'", "lc_monetary = 'C'"]) await run(`set local ${setting}`)
      else await run("set time_zone = '+00:00', sql_mode = replace(@@sql_mode, 'NO_BACKSLASH_ESCAPES', '')")
      await feed(async (table, rows) => {
        if (!rows.length) return
        const columns = live.get(table)
        if (!columns) throw failure('BAD_BACKUP')
        const binary = columns.map((column) => BINARY.test(column.type))
        const params = rows.flatMap((row) => row.map((value, i) => {
          if (value === null || !binary[i]) return value
          if (!/^([0-9a-f]{2})*$/.test(value)) throw failure('BAD_BACKUP')
          return Buffer.from(value, 'hex')
        }))
        const marks = `(${columns.map(() => '?').join(', ')})`
        await run(`insert into ${quote(table)} (${columns.map((c) => quote(c.name)).join(', ')}) values ${rows.map(() => marks).join(', ')}`, params)
      })
      // Unfinished jobs may have run, or been half done, after the backup was made: a person decides (docs/architecture.md, Background work).
      if (live.has('jobs')) await run(`update jobs set status = 'uncertain', error = 'RESTORED', lease_token = null, lease_until = null where status in ('queued', 'running')`)
      for (const [table, count] of Object.entries(expected)) {
        if (!live.has(table)) throw failure('BAD_BACKUP')
        const [row] = await run(`select count(*) as n from ${quote(table)}`)
        if (Number(row?.n) !== count) throw failure('FAILED')
      }
      await beforeCommit()
    } finally {
      if (saved) await run("set time_zone = ?, sql_mode = ?", [saved.zone, saved.mode]).catch(() => {})
    }
  })
}
