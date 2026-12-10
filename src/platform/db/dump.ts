// Server only. Reads every table of the models into a backup, as text, on both database families. Called by backup.ts inside snapshot(); permission is checked by
// whoever asked for the backup. The restore side is db/restore.ts.

import 'server-only'
import { config } from '../config'
import type { EntityMetadata } from '@mikro-orm/core'
import { appliedMigrations, orm, pendingMigrations, type Run } from '../db'
import { tablesCreatedBy } from './created'
import { RETIRED_TABLES } from './restore'
import { BINARY, pageSize, refuseNull, requiredColumns } from './dump-rules'
export { BINARY } from './dump-rules'

// How a value is stored in a backup: every value is read from the database as text, never as a JavaScript number or Date,
// so nothing is rounded or moved to local time.
//   - Most columns: the server's own text (bigint, decimal, json, boolean, datetime to the millisecond, double in its shortest exact form).
//     PostgreSQL's text depends on session settings (DateStyle, IntervalStyle, extra_float_digits), so they are set for the snapshot.
//   - MySQL and MariaDB FLOAT: its own text keeps only about 6 digits, so it is read as a double, which holds the same value exactly.
//   - Binary columns: lower-case hex.
//   - SQL null is a JSON null. JSON null in a json column is the text "null", an empty string is "".
//   - Times are UTC: the session is switched to UTC for the snapshot, and set back after.
// A restore converts the text back using the column types of the schema it has just rebuilt, not the ones in the file.
// Rows are read in pages by primary key: 500, fewer for a table with bytes (dump-rules.ts). A null in a column the model requires refuses the backup.
const failure = (code: string) => Object.assign(new Error(code), { code })
type Column = { name: string; type: string }

/** Writes the tables, header first, through `write`, and returns the row count per table. Refuses UNKNOWN_TABLE, NOT_INSTALLED, UNSUPPORTED_KEY, NULL_BYTES, TOO_SLOW. Call it inside snapshot(). */
export async function dumpTables(run: Run, write: (text: string) => Promise<void>, deadline: number): Promise<Record<string, number>> {
  const db = await orm()
  const postgres = config().database.server === 'postgres'
  const quote = (name: string) => db.em.getPlatform().quoteIdentifier(name)
  const text = (table: string, column: Column) => {
    const name = `${quote(table)}.${quote(column.name)}`
    if (!postgres && column.type === 'float') return `cast(${name} + 0e0 as char)`
    if (!BINARY.test(column.type)) return postgres ? `${name}::text` : `cast(${name} as char)`
    return postgres ? `encode(${name}, 'hex')` : `lower(hex(${name}))`
  }
  // One entry per table: single-table inheritance gives several entities one table. Many-to-many pivot tables are entities of their own in the metadata.
  const byTable = new Map<string, EntityMetadata>()
  for (const meta of db.getMetadata().getAll().values()) if (meta.tableName && !meta.embeddable && !meta.virtual && !byTable.has(meta.tableName)) byTable.set(meta.tableName, meta)
  const tables = [...byTable.values()].sort((a, b) => a.tableName.localeCompare(b.tableName))

  // Which tables each migration creates, read from the migration itself. A missing table is skipped only if a pending migration creates it
  // (a copy about to be updated), and a table that an applied migration created must be one the models name: otherwise a rename or a drop
  // in a later release, or a table lost by accident, would drop its records from the backup without a word. Foreign tables (other software
  // in the same database) are never looked at.
  const pending = new Set(await pendingMigrations()), applied = new Set(await appliedMigrations())
  const makes = await tablesCreatedBy()
  const madeBy = (names: Set<string>) => new Set([...makes].filter(([name]) => names.has(name)).flatMap(([, made]) => made))
  const mayBeMissing = madeBy(pending), appliedMade = madeBy(applied)
  const present = new Set((await run(`select table_name as name from information_schema.tables where table_schema = ${postgres ? 'current_schema()' : 'database()'}`)).map((row) => String(row.name ?? row.TABLE_NAME)))
  const unknown = [...appliedMade].filter((name) => present.has(name) && !byTable.has(name) && !RETIRED_TABLES.includes(name)) // a retired table is one restore knows to drop
  if (unknown.length) throw failure('UNKNOWN_TABLE')
  const zone = postgres ? undefined : (await run('select @@session.time_zone as zone'))[0]?.zone
  if (postgres) for (const setting of ["time zone 'UTC'", "datestyle = 'ISO, YMD'", "intervalstyle = 'iso_8601'", 'extra_float_digits = 1', "bytea_output = 'hex'", "lc_monetary = 'C'"]) await run(`set local ${setting}`)
  else await run("set time_zone = '+00:00'")
  try {
    // The first read of the data starts the snapshot, so this one comes before everything else.
    const migrationTable = db.config.get('migrations').tableName as string
    const applied = await run(`select ${quote('name')} as name from ${quote(migrationTable)} order by ${quote('id')}`)
    await write(JSON.stringify({ format: 1, version: process.env.AKROGON_VERSION ?? '0.0.0', database: postgres ? 'postgres' : 'mysql', migrations: applied.map((m) => m.name), createdAt: new Date().toISOString() }) + '\n')

    const counts: Record<string, number> = {}
    for (const meta of tables) {
      const table = meta.tableName
      const columns = (await run(
        `select column_name as name, data_type as type from information_schema.columns where table_schema = ${postgres ? 'current_schema()' : 'database()'} and table_name = ? order by ordinal_position`,
        [table],
      )) as Column[]
      // A table that a pending migration creates does not exist yet, so a copy that is about to be updated can still be backed up.
      if (!columns.length) { if (mayBeMissing.has(table)) continue; throw failure('NOT_INSTALLED') }
      const keys = meta.primaryKeys.flatMap((key) => (meta.properties[key]?.fieldNames ?? []) as string[])
      const keyAt = keys.map((key) => columns.findIndex((column) => column.name === key))
      if (!keys.length || keyAt.includes(-1) || keyAt.some((i) => BINARY.test(columns[i]!.type))) throw failure('UNSUPPORTED_KEY')
      const page = pageSize(table, columns) // refuses a table with bytes and no small page, before any of it is written
      const required = requiredColumns(meta.properties, columns)
      await write(JSON.stringify({ table, columns }) + '\n')

      const select = columns.map((column, i) => `${text(table, column)} as ${quote('c' + i)}`).join(', ')
      const order = keys.map((key) => `${quote(table)}.${quote(key)}`).join(', ')
      let after: (string | null)[] | undefined
      counts[table] = 0
      for (;;) {
        if (Date.now() > deadline) throw failure('TOO_SLOW')
        // Pages follow the primary key. A whole number is written into the statement, because a string would be compared as a float.
        // A backslash in a string key could be read as an escape, depending on the server's sql_mode, so such a table is refused.
        if (after?.some((value, i) => !/int/.test(columns[keyAt[i]!]!.type) && value?.includes('\\'))) throw failure('UNSUPPORTED_KEY')
        const marks = after?.map((value, i) => (/int/.test(columns[keyAt[i]!]!.type) && /^-?\d+$/.test(value ?? '') ? value : '?'))
        const where = after ? `where (${order}) > (${marks!.join(', ')})` : ''
        const rows = await run(`select ${select} from ${quote(table)} ${where} order by ${order} limit ${page}`, after?.filter((_, i) => marks![i] === '?'))
        const lines = rows.map((row) => {
          const values = columns.map((_, i) => row['c' + i])
          if (values.some((value) => value !== null && typeof value !== 'string')) throw failure('FAILED') // the driver changed a value: refuse rather than save a wrong one
          refuseNull(required, values as (string | null)[])
          return JSON.stringify(values) + '\n'
        })
        if (lines.length) await write(lines.join(''))
        counts[table] += lines.length
        if (rows.length < page) break
        const lastRow = rows[rows.length - 1]!
        after = keyAt.map((i) => lastRow['c' + i] as string | null)
      }
    }
    return counts
  } finally {
    if (!postgres) await run('set time_zone = ?', [zone]).catch(() => {})
  }
}

// The entries that the closed site and the update itself add after a backup is made (the backup that is waited on is downloaded, an update
// is started, another backup is made). They are left out of the count of the history, in the file and in the database, so that they do not
// stop the migration the backup is for; every other entry, like every other table, must be exactly as many as the backup has.
export const UPDATE_HISTORY = ['backup.created', 'backup.downloaded', 'update.started']

// Live row counts of the named tables (only ones the ORM knows), to see whether anything was written since a backup was made.
export async function countRows(run: Run, names: string[]): Promise<Record<string, number>> {
  const db = await orm()
  const known = new Set([...db.getMetadata().getAll().values()].map((meta) => meta.tableName))
  const counts: Record<string, number> = {}
  for (const name of names) {
    if (!known.has(name)) continue
    const left = name === 'audit_entries' ? ` where action not in (${UPDATE_HISTORY.map((action) => `'${action}'`).join(', ')})` : ''
    counts[name] = Number((await run(`select count(*) as n from ${db.em.getPlatform().quoteIdentifier(name)}${left}`))[0]?.n)
  }
  return counts
}
