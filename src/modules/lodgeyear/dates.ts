// The yearly by-law dates of a body and when to remind. Pure: no database, no React. Days are calendar days ("2027-03-15") in the lodge's zone.
// The rule numbers have NOT been checked against the Book of Constitutions: somebody with current knowledge must (docs/research/plan-lodge-year.md).
import { addDays } from '../../platform/zone.ts'
import type { Body } from '../offices/permissions'

export const KINDS = ['election', 'installation', 'year_end', 'accounts'] as const
export type Kind = (typeof KINDS)[number]
export const RETURN = 'return_due' // derived from year_end, never typed
export type ReminderKind = Kind | typeof RETURN
export const RETURN_MONTHS = 1, RETURN_MONTHS_MAX = 6, RETURN_LEAD_DAYS = 14, LEAD_MAX = 120 // [CHECK] RETURN_MONTHS: one month in London and the Provinces, three elsewhere (146); the body sets its own on its year end

type Words = { label: string; rule: string; lead: number; roles: Record<Body, string[]> }
export const WHAT: Record<ReminderKind, Words> = {
  election: { label: 'Election meeting', rule: 'Rules 105, 112 and 153(c)', lead: 42, roles: { lodge: ['secretary', 'master'], chapter: ['scribe-e', 'first-principal'] } },
  installation: { label: 'Installation', rule: 'Rules 105(b) and 116', lead: 42, roles: { lodge: ['secretary', 'master', 'director-of-ceremonies'], chapter: ['scribe-e', 'first-principal', 'director-of-ceremonies'] } },
  year_end: { label: 'Subscription year end', rule: 'Rules 145 and 146', lead: 30, roles: { lodge: ['treasurer', 'secretary'], chapter: ['treasurer', 'scribe-e'] } },
  accounts: { label: 'Accounts date', rule: 'Rule 153', lead: 30, roles: { lodge: ['treasurer', 'secretary'], chapter: ['treasurer', 'scribe-e'] } },
  return_due: { label: 'Annual return due', rule: 'Rules 146 and 147', lead: RETURN_LEAD_DAYS, roles: { lodge: ['secretary', 'treasurer', 'master'], chapter: ['scribe-e', 'treasurer', 'first-principal'] } },
}
// True when the value is one of the known kinds of date.
export const isKind = (value: unknown): value is Kind => (KINDS as readonly unknown[]).includes(value)

const pad = (n: number, width = 2) => String(n).padStart(width, '0')
const lastDayOf = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()
/** The day in that year: 29 February falls on the 28th in a common year, and 31 April on the 30th. */
export const occurrenceOn = (month: number, day: number, year: number): string => `${pad(year, 4)}-${pad(month)}-${pad(Math.min(day, lastDayOf(year, month)))}`
/** A day and month are real (not 30 February, which would fall on another day without anyone meaning it). */
export const validDayMonth = (month: unknown, day: unknown): boolean => Number.isInteger(month) && Number.isInteger(day) && (month as number) >= 1 && (month as number) <= 12 && (day as number) >= 1 && (day as number) <= (month === 2 ? 29 : lastDayOf(2001, month as number))
const plusMonths = (day: string, months: number): string => { const t = Number(day.slice(5, 7)) - 1 + months; return occurrenceOn((t % 12) + 1, Number(day.slice(8, 10)), Number(day.slice(0, 4)) + Math.floor(t / 12)) }

export type DateRow = { id: string; kind: string; month: number; day: number; leadDays: number; returnMonths?: number }
export type Occurrence = { dateId: string; kind: ReminderKind; occursOn: string; remindFrom: string }
/** The next occurrences (this year's and next year's, so a January date is seen in December) of every date and of the derived return, from `today` on, soonest first. */
export function occurrences(rows: readonly DateRow[], today: string): Occurrence[] {
  const year = Number(today.slice(0, 4)), out: Occurrence[] = []
  for (const row of rows) {
    if (!isKind(row.kind)) continue
    for (const y of [year - 1, year, year + 1]) {
      const on = occurrenceOn(row.month, row.day, y)
      out.push({ dateId: row.id, kind: row.kind, occursOn: on, remindFrom: addDays(on, -row.leadDays) })
      if (row.kind === 'year_end') { const due = plusMonths(on, row.returnMonths ?? RETURN_MONTHS); out.push({ dateId: row.id, kind: RETURN, occursOn: due, remindFrom: addDays(due, -RETURN_LEAD_DAYS) }) }
    }
  }
  return out.filter((o) => o.occursOn >= today).sort((a, b) => a.occursOn.localeCompare(b.occursOn) || a.kind.localeCompare(b.kind))
}
/** Those whose reminder has begun and whose day has not passed. A date set after its lead began is still reminded once, today. */
export const dueNow = (rows: readonly DateRow[], today: string): Occurrence[] => occurrences(rows, today).filter((o) => o.remindFrom <= today)
/** The first coming occurrence of each kind (the derived return too), for the page. */
export function nextOfEach(rows: readonly DateRow[], today: string): Occurrence[] {
  const seen = new Set<string>()
  return occurrences(rows, today).filter((o) => !seen.has(o.kind) && !!seen.add(o.kind))
}
