// The scheduled call (docs/deployment-strategy.md): the hosting account's cron job posts here about every 15 minutes with the tick secret. It runs the
// due jobs, the scheduled update and, while the site is closed, the scheduled apply. It is the only route that starts that work; nothing runs at startup.
import { config } from '../../../../platform/config'
import { settle } from '../../../../platform/maintenance'
import { enqueue } from '../../../../platform/db/jobs'
import { entityManager } from '../../../../platform/db'
import { forbidden, same } from '../../../../modules/pilot/access'
import { pilotHandlers } from '../../../../modules/pilot/jobs'
import { record } from '../../../../modules/pilot/service'
import { platformHandlers, runDue } from '../../../../platform/jobs'
import { runScheduledApply, runScheduledUpdate } from '../../../../modules/updates/scheduled'
import { transferHandlers, transfersDue } from '../../../../modules/transfers/jobs'

const BUDGET_MS = 20_000 // docs/deployment-strategy.md: shared hosts stop a request soon after this
const handlers = { ...platformHandlers, ...pilotHandlers, ...transferHandlers } // a fixed map: nothing is registered at run time

/**
 * The tick (`POST /api/internal/tick`). Permission: the `x-akrogon-tick` header must match the secret in config.json; anything else gets 403 and nothing
 * runs. Returns a short JSON answer (update, jobs, apply) and records the tick (`pilot` event) unless an install has just begun.
 */
export async function POST(request: Request) {
  if (!same(request.headers.get('x-akrogon-tick') ?? '', config().tickSecret)) return forbidden()
  // In maintenance a tick does nothing: no job, no update, and no database access at all (the database may be what is being repaired).
  // The one exception: an update that the schedule installed and that changes the database is applied by the schedule (the same path as the Apply button).
  if (settle()) {
    const apply = await runScheduledApply().catch((error) => String(error.code ?? 'FAILED'))
    return Response.json(apply === 'waiting' ? { ok: true, maintenance: true } : { ok: true, maintenance: true, apply })
  }
  // Jobs run first and have their own budget. Each part fails alone: the update check does not need the jobs table, and a failing job never stops the check.
  const jobs = await (async () => {
    const em = await entityManager()
    await em.transactional((tx) => enqueue(tx, { kind: 'jobs.cleanup', key: `jobs.cleanup:${new Date().toISOString().slice(0, 10)}` }))
    // Handovers: only when a cheap look finds something to do (an invitation to mark expired, a handover whose date has come), one job a minute at most.
    if (await transfersDue().catch(() => false)) await em.transactional((tx) => enqueue(tx, { kind: 'transfers.due', key: `transfers.due:${new Date().toISOString().slice(0, 16)}` }))
    return runDue(handlers, BUDGET_MS)
  })().catch((error) => String(error.code ?? 'FAILED'))
  const update = await runScheduledUpdate().catch((error) => String(error.code ?? 'FAILED')) // a failed update must not stop other work
  // Not once an install has begun: its backup is taken, and the apply refuses a database that has gained a row since (CHANGED_SINCE_BACKUP).
  if (update !== 'installing') await record('tick', { update, jobs })
  return Response.json({ ok: true, update, jobs })
}
