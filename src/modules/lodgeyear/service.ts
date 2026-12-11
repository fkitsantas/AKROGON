import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { entityManager, retrying } from '../../platform/db'
import { dayKey, longDay, startOfDay } from '../../platform/zone'
import { audited, type Entry } from '../audit/service'
import { lodgeZone } from '../lodge/zone'
import { Meeting } from '../meetings/entities'
import { asBody, member } from '../meetings/service'
import { forbidden, heldHere, holdings } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { refuse } from '../transfers/policy'
import { KINDS, LEAD_MAX, RETURN_MONTHS_MAX, WHAT, isKind, nextOfEach, validDayMonth } from './dates'
import { LodgeYearDate } from './entities'

// The lodge year (docs/research/plan-lodge-year.md, issue 160). Reading needs meetings.view and changing needs meetings.edit, in the body, each checked here and again
// inside the transaction after the lock (a person's office may have ended while they waited). A change and its history entry are one transaction; the entry holds the
// kind and the new day, never anything typed (there is nothing typed). A date that falls in a meeting is shown with that meeting's id, and the meeting is never copied.
// Errors have a `code`: FORBIDDEN, BAD_INPUT, NOT_FOUND, CHANGED, BUSY.

const FOR_MEETING: Partial<Record<string, string>> = { election: 'regular', installation: 'installation' } // the kind of meeting an event of the year is held at

const kindOf = (value: unknown) => { if (!isKind(value)) throw refuse('BAD_INPUT'); return value }
const input = (value: unknown) => {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const optional = (x: unknown) => (x === undefined || x === null || x === '' ? undefined : Number(x))
  const month = Number(v.month), day = Number(v.day), leadDays = optional(v.leadDays), returnMonths = optional(v.returnMonths)
  if (!validDayMonth(month, day) || (leadDays !== undefined && (!Number.isInteger(leadDays) || leadDays < 0 || leadDays > LEAD_MAX))) throw refuse('BAD_INPUT')
  if (returnMonths !== undefined && (!Number.isInteger(returnMonths) || returnMonths < 1 || returnMonths > RETURN_MONTHS_MAX)) throw refuse('BAD_INPUT')
  return { month, day, leadDays, returnMonths }
}

// The dates of one body with the next occurrence of each and the meeting that falls on it, if one is planned. Needs meetings.view in the body.
export async function listLodgeYear(bodyValue: unknown) {
  const body = asBody(bodyValue)
  await member('meetings.view', body)
  const em = await entityManager(), zone = await lodgeZone(), today = dayKey(new Date(), zone)
  const rows = await em.find(LodgeYearDate, { body })
  const next = nextOfEach(rows, today)
  const dates = await Promise.all(KINDS.map(async (kind) => {
    const row = rows.find((r) => r.kind === kind), coming = next.find((n) => n.kind === kind)
    const meetingKind = FOR_MEETING[kind], from = coming && startOfDay(coming.occursOn, zone)
    const meeting = meetingKind && from ? await em.findOne(Meeting, { body, kind: meetingKind, status: 'planned', startsAt: { $gte: from } }, { orderBy: { startsAt: 'asc' }, fields: ['id'] }) : null
    return { kind, label: WHAT[kind].label, rule: WHAT[kind].rule, month: row?.month ?? null, day: row?.day ?? null, leadDays: row?.leadDays ?? WHAT[kind].lead, returnMonths: row?.returnMonths ?? 1, nextOn: coming?.occursOn ?? null, nextText: coming ? longDay(coming.occursOn) : null, meetingId: meeting?.id ?? null }
  }))
  const returnDue = next.find((n) => n.kind === 'return_due') // derived: shown, never typed
  return { dates, returnDue: returnDue ? { label: WHAT.return_due.label, rule: WHAT.return_due.rule, nextOn: returnDue.occursOn, nextText: longDay(returnDue.occursOn) } : null }
}

type Officer = Awaited<ReturnType<typeof member>>
async function change<T>(body: Body, actor: Officer, work: (em: EntityManager) => Promise<{ result: T; entry: Entry }>): Promise<T> {
  try {
    return await retrying(() => audited(actor, async (em) => {
      if (!(await heldHere(em, await holdings(em, actor.id, LockMode.PESSIMISTIC_READ), body)).has('meetings.edit')) throw forbidden()
      return work(em)
    }))
  } catch (error) {
    const { code, errno } = (error ?? {}) as { code?: string; errno?: number }
    if (code === '23505' || errno === 1062 || errno === 1205 || code === '55P03') throw refuse('CHANGED') // the same date made at once by another person, or a lock wait that ran out
    throw error
  }
}

// Sets (makes or changes) one date. The row is locked first when it exists. Nothing different: 'unchanged' and nothing is written.
export async function setLodgeYearDate(bodyValue: unknown, kindValue: unknown, value: unknown): Promise<'saved' | 'unchanged'> {
  const body = asBody(bodyValue), kind = kindOf(kindValue), actor = await member('meetings.edit', body), { month, day, leadDays, returnMonths } = input(value)
  try {
    return await change(body, actor, async (em) => {
      const row = await em.findOne(LodgeYearDate, { body, kind }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
      const lead = leadDays ?? row?.leadDays ?? WHAT[kind].lead, months = kind === 'year_end' ? (returnMonths ?? row?.returnMonths ?? 1) : 1 // only the year end has a return
      if (row && row.month === month && row.day === day && row.leadDays === lead && row.returnMonths === months) throw refuse('UNCHANGED')
      const saved = row ?? em.create(LodgeYearDate, { body, kind, month, day, leadDays: lead, returnMonths: months, setBy: actor.id, setByOffice: actor.officeId })
      const was = row ? { date: `${row.month}-${row.day}`, leadDays: row.leadDays } : { date: null, leadDays: null }
      Object.assign(saved, { month, day, leadDays: lead, returnMonths: months, setBy: actor.id, setByOffice: actor.officeId })
      await em.flush()
      return { result: 'saved' as const, entry: { action: row ? 'lodgeyear.changed' : 'lodgeyear.set', recordType: 'lodge_year_date', recordId: saved.id, body, changes: { kind: { from: null, to: kind }, date: { from: was.date, to: `${month}-${day}` }, leadDays: { from: was.leadDays, to: lead }, returnMonths: { from: row?.returnMonths ?? null, to: months } } } }
    })
  } catch (error) {
    if ((error as { code?: string }).code === 'UNCHANGED') return 'unchanged'
    throw error
  }
}

// Removes one date and its reminders. Needs meetings.edit in the body; the change is audited.
export async function clearLodgeYearDate(bodyValue: unknown, kindValue: unknown): Promise<'saved'> {
  const body = asBody(bodyValue), kind = kindOf(kindValue), actor = await member('meetings.edit', body)
  return change(body, actor, async (em) => {
    const row = await em.findOne(LodgeYearDate, { body, kind }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
    if (!row) throw refuse('NOT_FOUND')
    await em.remove(row).flush()
    return { result: 'saved' as const, entry: { action: 'lodgeyear.cleared', recordType: 'lodge_year_date', recordId: row.id, body, changes: { kind: { from: kind, to: null } } } }
  })
}
