import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import { LockMode } from '@mikro-orm/core'
import { entityManager, retrying } from '../../platform/db'
import { enqueue } from '../../platform/db/jobs'
import type { Handlers } from '../../platform/jobs'
import { dayKey, longDay } from '../../platform/zone'
import { audited } from '../audit/service'
import { lodgeZone } from '../lodge/zone'
import { addNotices } from '../notices/service'
import { openBodies } from '../offices/bodies'
import { Office, OfficeTask } from '../offices/entities'
import { scheduleActor } from '../offices/guard'
import { BODIES } from '../offices/permissions'
import { holdersOf } from '../transfers/service'
import { refuse } from '../transfers/policy'
import { WHAT, dueNow, type Occurrence } from './dates'
import { LodgeYearDate, LodgeYearReminder } from './entities'

// lodgeyear.due: once a day (the tick enqueues it under the key of the day), the offices are reminded of every by-law date whose lead has begun. Nothing is kept in
// memory. Each occurrence is one transaction that writes its proof row first (unique on body, kind and day), so a second run, or two at once, reminds nobody twice;
// it makes one open task for each office of the body that has the role (not archived) and tells each current holder, and writes one history entry. A date that was
// changed or cleared meanwhile is left (CHANGED); the next day looks again. A task is made in the name of the person who set the date, as the office's own.
const dailyKey = (day: string) => `lodgeyear.due:${day}`
export const enqueueLodgeYear = (em: EntityManager, now = new Date()) => enqueue(em, { kind: 'lodgeyear.due', key: dailyKey(now.toISOString().slice(0, 10)) })

async function remind(date: LodgeYearDate, o: Occurrence): Promise<'reminded' | 'already'> {
  const body = date.body as (typeof BODIES)[number]
  try {
    return await retrying(() => audited(scheduleActor, async (em) => {
      const row = await em.findOne(LodgeYearDate, { id: date.id }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true }) // the first statement
      if (!row || row.month !== date.month || row.day !== date.day) throw refuse('CHANGED')
      if (await em.count(LodgeYearReminder, { body, kind: o.kind, occursOn: o.occursOn })) throw refuse('ALREADY')
      const proof = em.create(LodgeYearReminder, { dateId: row.id, body, kind: o.kind, occursOn: o.occursOn })
      await em.flush()
      const offices = await em.find(Office, { body, role: { $in: WHAT[o.kind].roles[body] }, archivedAt: null })
      for (const office of offices) {
        em.create(OfficeTask, { officeId: office.id, title: `${WHAT[o.kind].label}: ${longDay(o.occursOn)} (${WHAT[o.kind].rule})`.slice(0, 200), notes: null, dueAt: new Date(`${o.occursOn}T00:00:00Z`), status: 'open', createdBy: row.setBy, createdByOffice: row.setByOffice })
        await em.flush()
        await addNotices(em, await holdersOf(em, office.id), { kind: 'lodgeyear.reminder', officeId: office.id, officeName: office.name, recordType: 'lodge_year_reminder', recordId: proof.id }, { email: false })
      }
      return { result: 'reminded' as const, entry: { action: 'lodgeyear.reminded', recordType: 'lodge_year_reminder', recordId: proof.id, body, changes: { kind: { from: null, to: o.kind }, day: { from: null, to: o.occursOn } } } }
    }))
  } catch (error) {
    const { code, errno } = (error ?? {}) as { code?: string; errno?: number }
    if (code === 'ALREADY' || code === '23505' || errno === 1062) return 'already' // someone else got there first: the proof row exists
    throw error
  }
}

const log = (error: unknown) => console.error('A lodge-year reminder failed:', (error as { code?: string }).code ?? (error as Error).name)
export const lodgeYearHandlers: Handlers = {
  'lodgeyear.due': {
    repeatable: true,
    run: async () => {
      const em = await entityManager(), today = dayKey(new Date(), await lodgeZone()), open = await openBodies(em)
      for (const body of BODIES.filter((b) => open.includes(b))) {
        const rows = await em.find(LodgeYearDate, { body })
        for (const o of dueNow(rows, today)) {
          const date = rows.find((r) => r.id === o.dateId)
          if (date) await remind(date, o).catch(log) // one failing leaves the others, and tomorrow looks again
        }
      }
    },
  },
}
