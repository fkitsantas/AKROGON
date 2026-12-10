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
import { KINDS, WHAT, dueNow, type Occurrence } from './dates'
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

// Once a year (the proof row is the body's 'not_set' of 1 January of the year), when a by-law date is not set: one task for the Secretary (the first Principal's Scribe E. in a chapter), in the
// name of the person who holds that office, and a notice to them. Nothing is written when the office has no holder or does not exist: the next day looks again.
const NIL = '00000000-0000-4000-8000-000000000000'
async function remindUnset(body: (typeof BODIES)[number], today: string): Promise<void> {
  const occursOn = `${today.slice(0, 4)}-01-01`
  await retrying(() => audited(scheduleActor, async (em) => {
    const [office] = await em.find(Office, { body, role: WHAT.election.roles[body][0], archivedAt: null }, { lockMode: LockMode.PESSIMISTIC_WRITE, limit: 1 }) // the first statement
    const holders = office ? await holdersOf(em, office.id) : []
    if (!office || !holders.length) throw refuse('ALREADY')
    if (await em.count(LodgeYearReminder, { body, kind: 'not_set', occursOn })) throw refuse('ALREADY')
    const proof = em.create(LodgeYearReminder, { dateId: NIL, body, kind: 'not_set', occursOn })
    em.create(OfficeTask, { officeId: office.id, title: 'Set the by-law dates of the lodge year', notes: null, dueAt: null, status: 'open', createdBy: holders[0]!, createdByOffice: office.id })
    await em.flush()
    await addNotices(em, holders, { kind: 'lodgeyear.unset', officeId: office.id, officeName: office.name, recordType: 'lodge_year_reminder', recordId: proof.id }, { email: false })
    return { result: null, entry: { action: 'lodgeyear.unset', recordType: 'lodge_year_reminder', recordId: proof.id, body, changes: { day: { from: null, to: occursOn } } } }
  })).catch((error) => { if ((error as { code?: string }).code !== 'ALREADY' && (error as { errno?: number }).errno !== 1062 && (error as { code?: string }).code !== '23505') throw error })
}

const log = (error: unknown) => console.error('A lodge-year reminder failed:', (error as { code?: string }).code ?? (error as Error).name)
export const lodgeYearHandlers: Handlers = {
  'lodgeyear.due': {
    repeatable: true,
    run: async () => {
      const em = await entityManager(), today = dayKey(new Date(), await lodgeZone()), open = await openBodies(em)
      for (const body of BODIES.filter((b) => open.includes(b))) {
        const rows = await em.find(LodgeYearDate, { body })
        if (KINDS.some((k) => !rows.some((r) => r.kind === k))) await remindUnset(body, today).catch(log)
        for (const o of dueNow(rows, today)) {
          const date = rows.find((r) => r.id === o.dateId)
          if (date) await remind(date, o).catch(log) // one failing leaves the others, and tomorrow looks again
        }
      }
    },
  },
}
