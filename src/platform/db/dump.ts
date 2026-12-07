import 'server-only'
import { config } from '../config'
import { orm, type Run } from '../db'

// How a value is stored in a backup: every value is read from the database as text, never as a JavaScript number or Date,
// so nothing is rounded or moved to local time.
//   - Most columns: the server's own text (bigint, decimal, json, boolean, datetime to the millisecond, float and double in shortest exact form).
//   - Binary columns: lower-case hex.
//   - SQL null is a JSON null. JSON null in a json column is the text "null", an empty string is "".
//   - Times are UTC: the session is switched to UTC for the snapshot, and set back after.
// A restore reads the column types from the table line and converts the text back.
const PAGE = 500
const BINARY = /^(binary|varbinary|tinyblob|blob|mediumblob|longblob|bit|bytea|geometry\w*|point|linestring|polygon)$/

const failure = (code: string) => Object.assign(new Error(code), { code })
type Column = { name: string; type: string }

export async function dumpTables(run: Run, write: (text: string) => Promise<void>, deadline: number): Promise<Record<string, number>> {
  const db = await orm()
  const postgres = config().database.server === 'postgres'
  const quote = (name: string) => db.em.getPlatform().quoteIdentifier(name)
  const text = (column: Column) => {
    const name = quote(column.name)
    if (!BINARY.test(column.type)) return postgres ? `${name}::text` : `cast(${name} as char)`
    return postgres ? `encode(${name}, 'hex')` : `lower(hex(${name}))`
  }
  const tables = [...db.getMetadata().getAll().values()].filter((meta) => meta.tableName && !meta.embeddable && !meta.virtual)
    .sort((a, b) => a.tableName.localeCompare(b.tableName))

  const zone = postgres ? undefined : (await run('select @@session.time_zone as zone'))[0]?.zone
  await run(postgres ? "set local time zone 'UTC'" : "set time_zone = '+00:00'")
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
      if (!columns.length) throw failure('NOT_INSTALLED')
      const keys = meta.primaryKeys.map((key) => meta.properties[key]?.fieldNames[0] as string)
      const keyAt = keys.map((key) => columns.findIndex((column) => column.name === key))
      if (!keys.length || keyAt.includes(-1) || keyAt.some((i) => BINARY.test(columns[i]!.type))) throw failure('UNSUPPORTED_KEY')
      await write(JSON.stringify({ table, columns }) + '\n')

      const select = columns.map((column, i) => `${text(column)} as ${quote('c' + i)}`).join(', ')
      const order = keys.map(quote).join(', ')
      let after: (string | null)[] | undefined
      counts[table] = 0
      for (;;) {
        if (Date.now() > deadline) throw failure('TOO_SLOW')
        // Pages follow the primary key. A whole number is written into the statement, because a string would be compared as a float.
        const marks = after?.map((value, i) => (/int/.test(columns[keyAt[i]!]!.type) && /^-?\d+$/.test(value ?? '') ? value : '?'))
        const where = after ? `where (${order}) > (${marks!.join(', ')})` : ''
        const rows = await run(`select ${select} from ${quote(table)} ${where} order by ${order} limit ${PAGE}`, after?.filter((_, i) => marks![i] === '?'))
        const lines = rows.map((row) => {
          const values = columns.map((_, i) => row['c' + i])
          if (values.some((value) => value !== null && typeof value !== 'string')) throw failure('FAILED') // the driver changed a value: refuse rather than save a wrong one
          return JSON.stringify(values) + '\n'
        })
        if (lines.length) await write(lines.join(''))
        counts[table] += lines.length
        if (rows.length < PAGE) break
        const lastRow = rows[rows.length - 1]!
        after = keyAt.map((i) => lastRow['c' + i] as string | null)
      }
    }
    return counts
  } finally {
    if (!postgres) await run('set time_zone = ?', [zone]).catch(() => {})
  }
}
