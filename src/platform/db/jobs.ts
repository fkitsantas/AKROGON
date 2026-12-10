import 'server-only'
import { randomUUID } from 'node:crypto'
import type { EntityManager } from '@mikro-orm/core'
import { config } from '../config'
import { entityManager } from '../db'

// Adds a job inside the caller's transaction: it exists only if that transaction commits. The same key twice leaves one job
// and returns its id. Raw SQL because "insert, or do nothing if the key exists" differs between the database families, and a
// failed insert would abort a PostgreSQL transaction.
//
// Contract: if this throws, the caller's whole transaction fails and may be run again from the start; nothing is half done.
// It does not retry here. On MariaDB with innodb_snapshot_isolation=ON (the default from 11.8), a transaction that has already
// read something and then meets a row another session committed with the same key fails with error 1020, because its snapshot
// is stale. Only a new transaction has a fresh one. Where that setting is off, the existing job is returned instead.
/** Adds a job in the caller's transaction, or returns the one that has the same key (`created` is then false). */
export async function enqueue(em: EntityManager, job: { kind: string; key: string; payload?: Record<string, unknown>; runAt?: Date }): Promise<{ id: string; created: boolean }> {
  const run = (sql: string, params: unknown[]) => em.getConnection().execute(sql, params, 'all', em.getTransactionContext()) as Promise<Record<string, unknown>[]>
  const id = randomUUID(), now = new Date()
  const conflict = config().database.server === 'postgres' ? 'on conflict (idempotency_key) do nothing' : 'on duplicate key update id = id'
  await run(
    `insert into jobs (id, kind, payload, idempotency_key, status, run_at, attempts, created_at) values (?, ?, ?, ?, 'queued', ?, 0, ?) ${conflict}`,
    [id, job.kind, JSON.stringify(job.payload ?? {}), job.key, job.runAt ?? now, now],
  )
  // A locking read sees the other transaction's committed row even when this one reads from an older snapshot.
  const [row] = await run('select id from jobs where idempotency_key = ? for update', [job.key])
  return { id: String(row?.id), created: row?.id === id }
}

// What the page may say about a job: its state and nothing else (no payload, no error text). null when there is no such job.
/** The state of the job with this key, for a page to show. */
export async function jobStateByKey(key: string): Promise<'queued' | 'running' | 'done' | 'failed' | 'uncertain' | null> {
  const [row] = await (await entityManager()).getConnection().execute('select status from jobs where idempotency_key = ?', [key]) as { status: string }[]
  return (row?.status as 'queued' | 'running' | 'done' | 'failed' | 'uncertain' | undefined) ?? null
}
