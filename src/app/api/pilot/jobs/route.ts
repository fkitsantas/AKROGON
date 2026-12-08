import { setTimeout } from 'node:timers/promises'
import { entityManager } from '../../../../platform/db'
import { Job } from '../../../../platform/db/job'
import { enqueue } from '../../../../platform/db/jobs'
import { pilotPermitted } from '../../../../modules/offices/guard'
import { forbidden } from '../../../../modules/pilot/access'

type Body = { jobs: { kind: string; key: string; payload?: Record<string, unknown> }[]; rollback?: boolean; pause?: number }
const valid = (b: unknown): b is Body => {
  const body = b as Body
  return !!body && typeof body === 'object' && Array.isArray(body.jobs) && body.jobs.length <= 100
    && body.jobs.every((j) => !!j && typeof j.kind === 'string' && /^pilot\.[a-z]+$/.test(j.kind) && j.kind.length <= 64 && typeof j.key === 'string' && j.key.length > 0 && j.key.length <= 191
      && (j.payload === undefined || (!!j.payload && typeof j.payload === 'object' && !Array.isArray(j.payload))))
    && (body.pause === undefined || (typeof body.pause === 'number' && body.pause >= 0 && body.pause <= 5000))
}

// Adds jobs in one transaction, and with `rollback` fails after adding them, to show that they vanish with it.
// `pause` reads something first and waits, so another session can commit the same key in between.
export async function POST(request: Request) {
  if (!(await pilotPermitted())) return forbidden()
  const body: unknown = await request.json().catch(() => null)
  if (!valid(body)) return Response.json({ error: 'INVALID' }, { status: 400 })
  const { jobs, rollback, pause } = body
  const em = await entityManager()
  try {
    const added = await em.transactional(async (tx) => {
      if (pause !== undefined) { await tx.count(Job); await setTimeout(pause) }
      const results = []
      for (const job of jobs) results.push(await enqueue(tx, job))
      if (rollback) throw new Error('ROLLBACK')
      return results
    })
    return Response.json({ added })
  } catch (error) {
    return Response.json({ error: (error as Error).message === 'ROLLBACK' ? 'ROLLBACK' : 'FAILED' }, { status: 409 })
  }
}
