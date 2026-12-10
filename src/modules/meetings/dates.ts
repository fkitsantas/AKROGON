// The dates and rules of meetings: Easter, the pattern "third Friday of September, November...", and the warnings that name a rule. Pure: no database, no React.
// The warnings only warn and never block. The wording of the Rules named here has NOT been checked against the Book of Constitutions: a person with current knowledge must (docs/research/plan-calendar-and-master-elect.md, A1).
import { addDays, dayKey, nextDay, nthWeekdayOf, weekdayOf, zonedInstant } from '../../platform/zone'
import type { Body } from '../offices/permissions'

/** Easter Sunday of a year as "2027-03-28" (the anonymous Gregorian algorithm, for years 1583 and later). */
export function easterSunday(year: number): string {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3)
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451)
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}
// The Friday before Easter Sunday, as a day string.
export const goodFriday = (year: number): string => addDays(easterSunday(year), -2)

// A rule for repeating meetings: the nth weekday (0 = Sunday) of the listed months, between two years, with local start and end clock times in `zone`.
export type Pattern = { nth: 1 | 2 | 3 | 4 | 5 | 'last'; weekday: number; months: number[]; fromYear: number; toYear: number; start: string; end: string; zone: string }
// One meeting a pattern produces. `problems` is non-empty when a time falls in the hour the clocks skip.
export type Occurrence = { day: string; startsAt: Date; endsAt: Date; endDay: string; problems: string[] }
const GAP = 'That time does not exist on that night: the clocks go forward.'
/**
 * The meetings of a pattern, in date order, for the months of the years fromYear to toYear (at most two years).
 * A month without that weekday (a fifth Friday) gives no meeting. An end at or before the start is on the next local day (endDay).
 * A start or end in the hour the clocks skip is listed with a problem: the caller refuses to save it.
 */
export function expandPattern(p: Pattern): Occurrence[] {
  if (!Number.isInteger(p.fromYear) || p.toYear < p.fromYear || p.toYear > p.fromYear + 1) throw new RangeError('A pattern covers one or two years.')
  if (!Number.isInteger(p.weekday) || p.weekday < 0 || p.weekday > 6 || p.months.some((m) => !Number.isInteger(m) || m < 1 || m > 12)) throw new RangeError('Not a weekday or month.')
  const out: Occurrence[] = []
  for (let year = p.fromYear; year <= p.toYear; year++) {
    for (const month of [...new Set(p.months)].sort((a, b) => a - b)) {
      const day = nthWeekdayOf(year, month, p.weekday, p.nth)
      if (!day) continue
      const endDay = p.end <= p.start ? nextDay(day) : day
      const s = zonedInstant(day, p.start, p.zone), e = zonedInstant(endDay, p.end, p.zone)
      out.push({ day, startsAt: s.at, endsAt: e.at, endDay, problems: s.kind === 'gap' || e.kind === 'gap' ? [GAP] : [] })
    }
  }
  return out
}

// A pattern for one season instead of calendar years; see expandSeason.
export type SeasonPattern = Omit<Pattern, 'fromYear' | 'toYear'> & { startYear: number; firstMonth: number }
/**
 * The meetings of a pattern in one season: the twelve months from `firstMonth` of `startYear`. A lodge meets in a season (September to May), not in a calendar year,
 * so a listed month before `firstMonth` falls in the next calendar year: September, November, January, March from September 2026 is 2026-09, 2026-11, 2027-01, 2027-03.
 */
export function expandSeason(p: SeasonPattern): Occurrence[] {
  if (!Number.isInteger(p.firstMonth) || p.firstMonth < 1 || p.firstMonth > 12) throw new RangeError('Not a month.')
  return expandPattern({ ...p, fromYear: p.startYear, toYear: p.startYear + 1 }).filter((o) => (Number(o.day.slice(5, 7)) >= p.firstMonth) === (Number(o.day.slice(0, 4)) === p.startYear))
}

// A warning about one meeting. It names the Rule it rests on and never blocks saving.
export type Warning = { code: 'SUNDAY' | 'CHRISTMAS_DAY' | 'GOOD_FRIDAY' | 'SAME_DAY' | 'EMERGENCY_NO_DISPENSATION'; rule: string; text: string }
// The fields of a meeting that warningsFor reads.
export type MeetingForWarnings = { id?: string; kind: string; startsAt: Date | string; zone: string; dispensationNote?: string | null }
// The fields of another meeting of the body that warningsFor compares against.
export type OtherMeeting = { id?: string; body?: Body; status: string; startsAt: Date | string; zone?: string }
/**
 * What to warn about for one meeting. `others` are the other meetings of the same body. Days are the local days in the meeting's zone, never the UTC date.
 * The chapter has no warnings yet: nobody with current knowledge has supplied its Regulations.
 */
export function warningsFor(body: Body, meeting: MeetingForWarnings, others: OtherMeeting[] = []): Warning[] {
  if (body !== 'lodge') return []
  const day = dayKey(meeting.startsAt, meeting.zone)
  const found: Warning[] = []
  if (weekdayOf(day) === 0) found.push({ code: 'SUNDAY', rule: 'Rule 139', text: 'This meeting is on a Sunday (Rule 139).' })
  if (day.slice(5) === '12-25') found.push({ code: 'CHRISTMAS_DAY', rule: 'Rule 139', text: 'This meeting is on Christmas Day (Rule 139).' })
  if (day === goodFriday(Number(day.slice(0, 4)))) found.push({ code: 'GOOD_FRIDAY', rule: 'Rule 139', text: 'This meeting is on Good Friday (Rule 139).' })
  if (others.some((o) => (!o.body || o.body === body) && o.status !== 'cancelled' && (meeting.id === undefined || o.id !== meeting.id) && dayKey(o.startsAt, o.zone ?? meeting.zone) === day)) {
    found.push({ code: 'SAME_DAY', rule: 'Rule 140', text: 'Another meeting of this lodge is planned for the same day (Rule 140).' })
  }
  if (meeting.kind === 'emergency' && !meeting.dispensationNote?.trim()) found.push({ code: 'EMERGENCY_NO_DISPENSATION', rule: 'Rule 140', text: 'An emergency meeting needs its dispensation noted (Rule 140).' })
  return found
}

/** The work a meeting can have, in the order of issue #89. The lodge's own additions come after these. */
export const STANDARD_WORK: Record<Body, string[]> = {
  lodge: ['First Degree Ceremony', 'Double First Degree Ceremony', 'Second Degree Ceremony', 'Double Second Degree Ceremony', 'Third Degree Ceremony', 'Double Third Degree Ceremony', 'Installation', 'Election of Master and Treasurer', 'Ballot for a candidate', 'Lecture or talk', 'Other'],
  chapter: ['Other'], // until someone with current knowledge supplies the chapter's list
}
