// Server only. Finds which tables Akrogon's migrations create, to spot a database that is not empty or a table that belongs to something else.

import 'server-only'
import { config } from '../config'
import { migrations } from '../../migrations'
import type { MikroORM } from '@mikro-orm/mysql'
import { orm, pendingMigrations, query, type Run } from '../db'

// Which tables each migration creates, read from the migration itself (the names it passes to `create table`). The migration gets no
// driver, on purpose: up() is only read here, and must never be able to run SQL.
// A migration that wants the database tells nothing: its tables are neither skipped nor checked. A test keeps such migrations out.
/** The tables each migration creates, by migration name. */
export async function tablesCreatedBy(tried?: { db: MikroORM; postgres: boolean }): Promise<Map<string, string[]>> {
  const db = tried?.db ?? await orm()
  const makes = new Map<string, string[]>()
  for (const Migration of migrations[(tried?.postgres ?? config().database.server === 'postgres') ? 'postgres' : 'mysql']) {
    try {
      const migration = new Migration({} as never, db.config)
      await migration.up()
      makes.set(migration.name ?? Migration.name, migration.getQueries().flatMap((sql) => typeof sql === 'string' ? [...sql.matchAll(/create table (?:if not exists )?[`"]?(\w+)[`"]?/gi)].map((m) => m[1]!) : []))
    } catch { /* see above */ }
  }
  return makes
}

// PostgreSQL's information_schema shows only tables the connected user may use, so a table another user made would be missed: pg_tables lists all.
const tablesSql = (postgres: boolean) => postgres ? 'select tablename as name from pg_catalog.pg_tables where schemaname = current_schema()' : 'select table_name as name from information_schema.tables where table_schema = database()'

// Tables that a PENDING migration is about to create and that already exist: they belong to something else (another program sharing the
// database, or records whose migrations table was lost). Creating them would fail, and a later "remove Akrogon's tables" would drop them.
// Call it under the lock, before anything is changed.
/** Tables a pending migration would create that already exist. Call it under the lock. */
export async function clashingTables(run: Run): Promise<string[]> {
  const pending = new Set(await pendingMigrations())
  const wanted = new Set([...(await tablesCreatedBy())].filter(([name]) => pending.has(name)).flatMap(([, made]) => made))
  const rows = await run(tablesSql(config().database.server === 'postgres'))
  return rows.map((row) => String(row.name ?? row.TABLE_NAME)).filter((name) => wanted.has(name))
}

// Akrogon's tables that exist now, whatever the migrations table says. Reads only, and never makes the migrations table, so a page
// that nobody has signed in to may call it. `tried`: a database the wizard is about to save, which config.json does not name yet.
/** Akrogon's tables that exist now. */
export async function existingTables(tried?: { db: MikroORM; postgres: boolean }): Promise<string[]> {
  const wanted = new Set([...(await tablesCreatedBy(tried)).values()].flat())
  const sql = tablesSql(tried?.postgres ?? config().database.server === 'postgres')
  const rows = tried ? await tried.db.em.getConnection().execute(sql) : await query(sql)
  return rows.map((row) => String((row as Record<string, unknown>).name ?? (row as Record<string, unknown>).TABLE_NAME)).filter((name) => wanted.has(name))
}
