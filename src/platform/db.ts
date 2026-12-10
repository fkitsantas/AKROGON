// Server only. The connection to the lodge's database through MikroORM, and the helpers every module's transactions rest on: the migration lock, snapshots,
// retry on a lost race. The same code serves MariaDB, MySQL and PostgreSQL; where they differ, the comment says so. Raw SQL belongs in src/platform/db.
import 'server-only'
import { config } from './config'
import { ormOptions } from './orm-options'
import { migrations } from '../migrations'
import { UniqueConstraintViolationException } from '@mikro-orm/core'
import type { EntityManager, MikroORM } from '@mikro-orm/mysql'

// Also used by the setup wizard to try a database that config.json does not name yet (src/platform/db/probe.ts).
/** Opens an ORM on any server and url. The pool is 3, and a MariaDB or MySQL session never runs with NO_BACKSLASH_ESCAPES. */
export async function openOrm(server: 'mariadb' | 'mysql' | 'postgres', url: string): Promise<MikroORM> {
  const postgres = server === 'postgres'
  const driver = postgres ? await import('@mikro-orm/postgresql') : server === 'mariadb' ? await import('@mikro-orm/mariadb') : await import('@mikro-orm/mysql')
  return (driver.MikroORM as unknown as typeof MikroORM).init({
    ...ormOptions(postgres),
    clientUrl: url,
    pool: { max: 3 },
    // MikroORM writes values into the SQL itself, with backslash escapes. A server with NO_BACKSLASH_ESCAPES would read them
    // differently, and a crafted value could break out of its quotes. So that mode is switched off on every connection.
    ...(postgres ? {} : { onCreateConnection: async (connection: unknown) => {
      await (connection as { executeQuery: (query: unknown) => Promise<unknown> }).executeQuery({ sql: "set session sql_mode = replace(@@sql_mode, 'NO_BACKSLASH_ESCAPES', '')", parameters: [], query: { kind: 'RawNode' } })
    } }),
    migrations: { migrationsList: migrations[postgres ? 'postgres' : 'mysql'], snapshot: false },
  })
}

// Next loads this module, and every entity class, once for pages and actions and again for route handlers.
// Each copy needs its own ORM, because an ORM only recognises its own copy of the classes. Do not share it on
// globalThis. The pool is small for that reason: 2 x 3 connections per process.
let shared: Promise<MikroORM> | undefined
async function open(): Promise<MikroORM> {
  const { server, url } = config().database
  return openOrm(server, url)
}
// A failed connection is not kept, so a corrected config works without a restart.
/** This module copy's ORM, opened on first use. */
export const orm = () => (shared ??= open().catch((error) => { shared = undefined; throw error }))
/** A fresh entity manager (its own identity map) for one piece of work. */
export const entityManager = async () => (await orm()).em.fork() as EntityManager

// Everything inside commits or rolls back together. Modules reach it only through audited(): lint forbids importing it elsewhere in src/modules.
/** Runs `work` in one database transaction. */
export async function transaction<T>(work: (em: EntityManager) => Promise<T>): Promise<T> {
  return (await orm()).em.fork().transactional((em) => work(em as EntityManager))
}

// True when a write failed because someone else changed or added the same row first. MariaDB with innodb_snapshot_isolation=ON (the
// default from 11.8) fails the write with error 1020 (ER_CHECKREAD) instead of matching no rows or a duplicate key, and 40001 is
// PostgreSQL's serialization failure. MikroORM passes these on with `errno` and `code` unchanged; checked on mariadb:11.4.
/** True when a write lost a race: a duplicate key, or MariaDB's snapshot-isolation refusal. */
export const changedByOther = (error: unknown) => {
  const { errno, code } = (error ?? {}) as { errno?: number; code?: string }
  return error instanceof UniqueConstraintViolationException || errno === 1020 || code === 'ER_CHECKREAD' || code === '40001'
}

// Runs one whole operation again, as a new transaction with a new snapshot, when another session got in the way: a refused write
// (changedByOther) or a deadlock (MySQL and MariaDB errno 1213, PostgreSQL 40P01). Three attempts; then BUSY and nothing was done. `work` must
// be the whole transaction, never a part of one, and must not catch these errors itself.
/** True for a deadlock. */
export const deadlocked = (error: unknown) => { const { errno, code } = (error ?? {}) as { errno?: number; code?: string }; return errno === 1213 || code === 'ER_LOCK_DEADLOCK' || code === '40P01' }
/** True when a lock wait ran out (MySQL and MariaDB 1205, PostgreSQL 55P03). */
export const lockTimeout = (error: unknown) => { const { errno, code } = (error ?? {}) as { errno?: number; code?: string }; return errno === 1205 || code === 'ER_LOCK_WAIT_TIMEOUT' || code === '55P03' }
/** Runs `work` again on a lost race or deadlock, up to `attempts` times, then throws BUSY. */
export async function retrying<T>(work: () => Promise<T>, attempts = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try { return await work() } catch (error) {
      if (!changedByOther(error) && !deadlocked(error)) throw error
      if (attempt >= attempts) throw Object.assign(new Error('BUSY'), { code: 'BUSY' })
    }
  }
}

/** Runs one SQL text and returns the rows. Use only for SQL written in code. */
export async function query<T = Record<string, unknown>>(sql: string): Promise<T[]> {
  return (await entityManager()).getConnection().execute(sql)
}

/** Names of migrations not yet applied. */
export const pendingMigrations = async () => (await (await orm()).migrator.getPending()).map((m) => m.name)

// MikroORM's migrator takes no lock. This one belongs to the connection held by the outer transaction.
// MySQL releases it if the process dies. On PostgreSQL it is a transaction lock, so a failed transaction cannot leave it behind.
// Migrations and backups share it, so they never overlap.
/** Runs one SQL statement on the connection that holds the lock. */
export type Run = (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>
/** Runs `work` while this installation holds the one migration-and-backup lock, or throws `busy` as the code if someone else has it. */
export async function exclusive<T>(busy: string, work: (run: Run) => Promise<T>): Promise<T> {
  const db = await orm()
  const postgres = config().database.server === 'postgres'
  return db.em.fork().transactional(async (em) => {
    const run: Run = (sql, params = []) => em.getConnection().execute(sql, params, 'all', em.getTransactionContext())
    // MySQL lock names are server-wide, so include the database: other lodges may share this server.
    const name = "left(concat('akrogon:', database()), 64)"
    const [lock] = await run(postgres ? 'select pg_try_advisory_xact_lock(4711001) as ok' : `select get_lock(${name}, 0) as ok`)
    if (!lock?.ok || Number(lock.ok) !== 1) throw Object.assign(new Error(busy), { code: busy })
    try {
      return await work(run)
    } finally {
      // If this fails the connection may go back to the pool still holding the lock, and later runs are refused until it closes.
      if (!postgres) await run(`select release_lock(${name})`).catch((error) => console.error('Releasing the lock failed:', error?.code ?? error?.name))
    }
  })
}

// A consistent view of the data on a second connection: repeatable read and read only. Call it inside exclusive(), after the
// lock is taken, so the view cannot be older than a migration that has just finished. The pool of 3 is enough, because a
// competitor fails its try-lock at once and gives its connection back.
/** Reads on a second, read-only connection with one consistent view. */
export async function snapshot<T>(read: (run: Run) => Promise<T>): Promise<T> {
  const db = await orm()
  return db.em.fork().transactional(
    (em) => read((sql, params = []) => em.getConnection().execute(sql, params, 'all', em.getTransactionContext())),
    { isolationLevel: 'repeatable read', readOnly: true },
  )
}

/** Names of migrations already applied. */
export const appliedMigrations = async () => (await (await orm()).migrator.getExecuted()).map((m) => m.name)

// The only place that applies migrations, and only src/platform/migration.ts calls it: it refuses unless the update has been accepted,
// a checked backup exists and the maintenance file says so. One migration at a time, so the file always names the one that may be half done.
/** Applies pending migrations one at a time under exclusive(). Throws MIGRATION_IN_PROGRESS if another run holds the lock. Returns the names applied. */
export async function migrateUnderLock(hooks: {
  start: (pending: string[], run: Run) => Promise<void> // before any SQL of any migration; may refuse
  step: (name: string, apply: () => Promise<unknown>) => Promise<void>
}): Promise<string[]> {
  return exclusive('MIGRATION_IN_PROGRESS', async (run) => {
    const { migrator } = await orm()
    const pending = (await migrator.getPending()).map((m) => m.name)
    if (!pending.length) return []
    await hooks.start(pending, run)
    for (const name of pending) await hooks.step(name, () => migrator.up({ migrations: [name] }))
    return pending
  })
}
