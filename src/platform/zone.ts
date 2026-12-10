// Days and times in the lodge's time zone (the setting of the lodge), across the change of the clocks. Pure: no database, no React.
// An instant is stored in UTC. A day, for the person reading, is the day in the lodge's zone: "Today", the day a history entry is grouped under, and the days of
// the from / to filter all use it. A due date of a task is a calendar day (kept as midnight UTC): it is read as that date, whatever the zone.

/** Used when the lodge has not set a valid zone. */
export const FALLBACK_ZONE = 'Europe/London'
/** The zone if the runtime knows it, else the fallback. */
export const validZone = (zone: string | undefined | null): string => {
  if (!zone) return FALLBACK_ZONE
  try { new Intl.DateTimeFormat('en-GB', { timeZone: zone }); return zone } catch { return FALLBACK_ZONE }
}

const parts = (at: Date, zone: string) => {
  const found: Record<string, string> = {}
  for (const p of new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(at)) found[p.type] = p.value
  return found
}
/** The day, "2026-03-29", that this instant falls on in the zone. */
export const dayKey = (at: Date | string, zone: string): string => { const p = parts(new Date(at), zone); return `${p.year}-${p.month}-${p.day}` }
/** How far the zone is ahead of UTC at this instant, in milliseconds. */
const offsetAt = (at: Date, zone: string): number => {
  const p = parts(at, zone)
  return Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour), Number(p.minute), Number(p.second)) - Math.floor(at.getTime() / 1000) * 1000
}
const DAY = /^(\d{4})-(\d{2})-(\d{2})$/
/** The first instant of the day "2026-03-29" in the zone, or null if it is not a real day. Right on a day of 23 or 25 hours. */
export function startOfDay(day: string | undefined, zone: string): Date | null {
  const m = day ? DAY.exec(day) : null
  if (!m) return null
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  const guess = Date.UTC(y, mo - 1, d)
  if (new Date(guess).toISOString().slice(0, 10) !== day) return null
  let at = guess - offsetAt(new Date(guess), zone)
  at = guess - offsetAt(new Date(at), zone) // the offset at the answer, which differs from the offset at the guess when the clocks change that day
  const found = new Date(at)
  return dayKey(found, zone) === day ? found : new Date(guess - offsetAt(new Date(at - 3_600_000), zone))
}
/** The day after "2026-03-29", as text. */
export const nextDay = (day: string): string => new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)) + 1)).toISOString().slice(0, 10)
const wholeDays = (a: string, b: string) => Math.round((Date.UTC(Number(a.slice(0, 4)), Number(a.slice(5, 7)) - 1, Number(a.slice(8, 10))) - Date.UTC(Number(b.slice(0, 4)), Number(b.slice(5, 7)) - 1, Number(b.slice(8, 10)))) / 86_400_000)

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/
/**
 * The instant of a local day and time, "2027-03-26" and "19:00", in the zone.
 * kind 'gap': the clocks skip that time (01:30 on the night they go forward): the caller must refuse it; `at` is then only the reading with the offset before the change.
 * kind 'overlap': the clocks show it twice (01:30 on the night they go back): `at` is the first one, in summer time.
 * Throws RangeError for a day or time that is not written as YYYY-MM-DD and HH:MM.
 */
export function zonedInstant(day: string, time: string, zone: string): { at: Date; kind: 'ok' | 'gap' | 'overlap' } {
  if (!TIME.test(time) || !startOfDay(day, 'UTC')) throw new RangeError(`Not a local day and time: ${day} ${time}`)
  const guess = Date.parse(`${day}T${time}:00Z`)
  // The offsets in force a day either side are the only ones that can apply (the clocks change at most once in 48 hours).
  const offsets = [...new Set([offsetAt(new Date(guess - 86_400_000), zone), offsetAt(new Date(guess + 86_400_000), zone)])]
  const real = offsets.map((o) => guess - o).filter((at) => offsetAt(new Date(at), zone) === guess - at).sort((a, b) => a - b)
  const first = real[0]
  if (first === undefined) return { at: new Date(guess - (offsets[0] ?? 0)), kind: 'gap' }
  return { at: new Date(first), kind: real.length > 1 ? 'overlap' : 'ok' }
}

const dayNumber = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10))) / 86_400_000
const dayText = (n: number) => new Date(n * 86_400_000).toISOString().slice(0, 10)
/** The weekday of a calendar day: 0 Sunday to 6 Saturday. No zone: a calendar day is not an instant. */
export const weekdayOf = (day: string): number => new Date(`${day}T12:00:00Z`).getUTCDay()
/** The day that is `count` days after (or, negative, before) a calendar day. */
export const addDays = (day: string, count: number): string => dayText(dayNumber(day) + count)
/**
 * The nth weekday (0 Sunday to 6 Saturday) of a month (1 to 12), as "2026-09-18"; n is 1 to 5 or 'last'.
 * Null when that month has no such day (a fifth Friday): the day is not moved to another month.
 */
export function nthWeekdayOf(year: number, month: number, weekday: number, n: 1 | 2 | 3 | 4 | 5 | 'last'): string | null {
  const pad = (v: number) => String(v).padStart(2, '0')
  const first = dayNumber(`${String(year).padStart(4, '0')}-${pad(month)}-01`)
  const last = dayNumber(`${String(month === 12 ? year + 1 : year).padStart(4, '0')}-${pad(month === 12 ? 1 : month + 1)}-01`) - 1
  if (n === 'last') return dayText(last - ((new Date(last * 86_400_000).getUTCDay() - weekday + 7) % 7))
  const found = first + ((weekday - new Date(first * 86_400_000).getUTCDay() + 7) % 7) + (n - 1) * 7
  return found <= last ? dayText(found) : null
}

/** "14:05 BST": the time of an instant in the zone, with the zone's own short name. */
export const clockIn = (at: Date | string, zone: string): string => new Date(at).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZoneName: 'short', timeZone: zone })
/** "29 March 2026, 14:05 BST" */
export const dateTimeIn = (at: Date | string, zone: string): string => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZoneName: 'short', timeZone: zone })
/** "29 Mar 2026": the day an instant falls on in the zone. */
// The short name of the zone at that moment, such as GMT or BST, for a person who should not read "Europe/London".
export const zoneShort = (at: Date | string, zone: string): string => new Intl.DateTimeFormat('en-GB', { timeZone: zone, timeZoneName: 'short' }).formatToParts(new Date(at)).find((p) => p.type === 'timeZoneName')?.value ?? zone

export const dayIn = (at: Date | string, zone: string): string => new Date(at).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: zone })
/** "29 Mar 2026": a calendar day kept as midnight UTC (a due date). */
export const calendarDay = (at: Date | string): string => dayIn(at, 'UTC')
/** "29 March 2026" for a day key. */
export const longDay = (day: string): string => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' })
/** Whole days from today (in the zone) to the day an instant falls on (negative: in the past). */
export const daysFrom = (at: Date | string, now: Date, zone: string): number => wholeDays(dayKey(at, zone), dayKey(now, zone))
/** Whole days from today (in the zone) to a calendar day kept as midnight UTC. */
export const daysUntilCalendarDay = (at: Date | string, now: Date, zone: string): number => wholeDays(new Date(at).toISOString().slice(0, 10), dayKey(now, zone))
/** "Today", "Yesterday", "29 March" (with the year when it is far away): a heading for a group of entries. */
export function heading(at: Date | string, now: Date, zone: string): string {
  const n = daysFrom(at, now, zone)
  return n === 0 ? 'Today' : n === -1 ? 'Yesterday' : new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', ...(Math.abs(n) > 300 ? { year: 'numeric' } : {}), timeZone: zone })
}
