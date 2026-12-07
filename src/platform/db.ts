import 'server-only'
import { config } from './config'
import { ormOptions } from './orm-options'
import { migrations } from '../migrations'
import type { EntityManager, MikroORM } from '@mikro-orm/mysql'

async function open(): Promise<MikroORM> {
  const { server, url } = config().database
  const postgres = server === 'postgres'
  const driver = postgres ? await import('@mikro-orm/postgresql') : server === 'mariadb' ? await import('@mikro-orm/mariadb') : await import('@mikro-orm/mysql')
  return (driver.MikroORM as unknown as typeof MikroORM).init({
    ...ormOptions(postgres),
    clientUrl: url,
    pool: { max: 3 },
    migrations: { migrationsList: migrations[postgres ? 'postgres' : 'mysql'], snapshot: false },
  })
}

// Next loads this module, and every entity class, once for pages and actions and again for route handlers.
// Each copy needs its own ORM, because an ORM only recognises its own copy of the classes. Do not share it on
// globalThis. The pool is small for that reason: 2 x 3 connections per process.
let shared: Promise<MikroORM> | undefined
// A failed connection is not kept, so a corrected config works without a restart.
export const orm = () => (shared ??= open().catch((error) => { shared = undefined; throw error }))
export const entityManager = async () => (await orm()).em.fork() as EntityManager

export async function query<T = Record<string, unknown>>(sql: string): Promise<T[]> {
  return (await entityManager()).getConnection().execute(sql)
}

export const pendingMigrations = async () => (await (await orm()).migrator.getPending()).map((m) => m.name)

// MikroORM's migrator takes no lock. This one belongs to the connection held by the outer transaction,
// so the database releases it if the process dies.
export async function migrate(): Promise<string[]> {
  const db = await orm()
  const postgres = config().database.server === 'postgres'
  return db.em.fork().transactional(async (em) => {
    const run = (sql: string) => em.getConnection().execute(sql, [], 'all', em.getTransactionContext())
    // MySQL lock names are server-wide, so include the database: other lodges may share this server.
    const name = "left(concat('akrogon:', database()), 64)"
    const [lock] = await run(postgres ? 'select pg_try_advisory_lock(4711001) as ok' : `select get_lock(${name}, 0) as ok`)
    if (!lock?.ok || Number(lock.ok) !== 1) throw new Error('MIGRATION_IN_PROGRESS')
    try {
      return (await db.migrator.up()).map((m) => m.name)
    } finally {
      await run(postgres ? 'select pg_advisory_unlock(4711001)' : `select release_lock(${name})`)
    }
  })
}
