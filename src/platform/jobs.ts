// Server only. The runner of the jobs table: background work for cPanel, called from the cron tick (docs/architecture.md).
import 'server-only'
import { randomUUID } from 'node:crypto'
import { entityManager } from './db'
import { Job } from './db/job'
import { inMaintenance } from './maintenance'

// Runs the jobs table (docs/architecture.md, "Background work"). Nothing here is kept in memory between ticks: any process may
// run any job, several at once, and a process may be killed at any moment.
//
// A runner owns a job only while its lease_token is on the row. Every change a runner makes (claiming, finishing, failing)
// is an update that names the state the runner last saw, and the runner that changes one row owns the result. This is
// portable: it needs no row locks, so it behaves the same on MariaDB, MySQL and PostgreSQL.
/** What runs one kind of job, and whether running it twice is harmless. */
export type Handler = {
  // Safe to run again if its runner died in the middle. false: it may have had an outside effect (an email sent), so the
  // job becomes `uncertain` and waits for a person. The same when it throws: it may have had its effect before the error.
  repeatable: boolean
  run: (job: { id: string; payload: Record<string, unknown>; attempt: number }) => Promise<void>
}
/** Handlers by job kind. */
export type Handlers = Record<string, Handler>
/** What one tick did, counted by outcome. */
export type Summary = { ran: number; retried: number; failed: number; uncertain: number; lost: number }

/** How long a runner owns a job. */
export const LEASE_MS = 120_000 // longer than a tick's budget plus the slowest handler: there is no heartbeat
/** Tries before a repeatable job is marked failed. */
export const MAX_ATTEMPTS = 5
// shortcut: no heartbeat, so a handler must finish within the lease; add one when a job can run for minutes.
const backoff = (attempt: number) => Math.min(60_000 * 2 ** (attempt - 1), 3600_000) // 1, 2, 4, 8 minutes, at most an hour
const code = (error: unknown) => { const c = (error as { code?: unknown })?.code; return typeof c === 'string' && /^[A-Z][A-Z0-9_]{0,31}$/.test(c) ? c : 'FAILED' }

/** Runs due jobs of the given kinds until the time budget ends or maintenance starts. */
export async function runDue(handlers: Handlers, budgetMs: number): Promise<Summary> {
  const deadline = Date.now() + budgetMs
  const summary: Summary = { ran: 0, retried: 0, failed: 0, uncertain: 0, lost: 0 }
  const kinds = Object.keys(handlers)
  while (Date.now() < deadline && !inMaintenance()) { // a tick that began before maintenance does not start another job
    const claimed = await claim(handlers, kinds, summary)
    if (!claimed) break
    const { job, token } = claimed
    const em = (await entityManager())
    // false when the lease was lost: another runner took the job over and owns it now.
    const settle = async (changes: Record<string, unknown>) => (await em.nativeUpdate(Job, { id: job.id, leaseToken: token, status: 'running' }, { leaseToken: null, leaseUntil: null, ...changes })) === 1
    try {
      await handlers[job.kind]!.run({ id: job.id, payload: job.payload, attempt: job.attempts + 1 })
      if (await settle({ status: 'done', error: null, finishedAt: new Date() })) summary.ran++
      else summary.lost++
    } catch (error) {
      const failedAttempt = job.attempts + 1
      // A kind that is not repeatable may have had its outside effect before it threw, so it is never run again by itself.
      const unsafe = !handlers[job.kind]!.repeatable
      const final = failedAttempt >= MAX_ATTEMPTS
      const changes = unsafe || final
        ? { status: unsafe ? 'uncertain' : 'failed', error: code(error), finishedAt: new Date() }
        : { status: 'queued', error: code(error), runAt: new Date(Date.now() + backoff(failedAttempt)) }
      if (!(await settle(changes))) summary.lost++
      else if (unsafe) summary.uncertain++
      else if (final) summary.failed++
      else summary.retried++
    }
  }
  return summary
}

// Finished jobs are kept for 30 days, so a problem can still be looked into, then deleted. Failed and uncertain ones stay until a person deals with them.
/** Days a finished job is kept. */
export const RETENTION_DAYS = 30
/** The jobs the platform itself owns. */
export const platformHandlers: Handlers = {
  'jobs.cleanup': {
    repeatable: true,
    run: async () => {
      const em = await entityManager()
      const before = new Date(Date.now() - RETENTION_DAYS * 86_400_000)
      for (let batch = 0; batch < 20; batch++) { // a backlog is cleared over several days, so one run stays short
        const old = await em.find(Job, { status: 'done', finishedAt: { $lt: before } }, { limit: 500, fields: ['id'], disableIdentityMap: true })
        if (!old.length) return
        await em.nativeDelete(Job, { id: { $in: old.map((job) => job.id) } })
      }
    },
  },
}

// Takes the next due job, or returns null. A job whose lease ran out belongs to a runner that died.
async function claim(handlers: Handlers, kinds: string[], summary: Summary): Promise<{ job: Job; token: string } | null> {
  const em = await entityManager()
  for (;;) {
    const now = new Date()
    const [job] = await em.find(Job, { kind: { $in: kinds }, $or: [{ status: 'queued', runAt: { $lte: now } }, { status: 'running', leaseUntil: { $lt: now } }] }, { orderBy: { runAt: 'asc', id: 'asc' }, limit: 1, disableIdentityMap: true })
    if (!job) return null
    const dead = job.status === 'running'
    // The update names the state just read. Whoever changes the row owns it; anyone else matches nothing and looks again.
    const was = dead ? { status: 'running', leaseToken: job.leaseToken } : { status: 'queued', attempts: job.attempts }
    if (dead && (job.attempts >= MAX_ATTEMPTS || !handlers[job.kind]!.repeatable)) {
      const exhausted = job.attempts >= MAX_ATTEMPTS && handlers[job.kind]!.repeatable
      if (await em.nativeUpdate(Job, { id: job.id, ...was }, { status: exhausted ? 'failed' : 'uncertain', error: 'RUNNER_LOST', leaseToken: null, leaseUntil: null, finishedAt: now }) === 1) summary[exhausted ? 'failed' : 'uncertain']++
      continue
    }
    const token = randomUUID()
    if (await em.nativeUpdate(Job, { id: job.id, ...was }, { status: 'running', leaseToken: token, leaseUntil: new Date(now.getTime() + LEASE_MS), attempts: job.attempts + 1, error: null }) === 1) return { job, token }
  }
}
