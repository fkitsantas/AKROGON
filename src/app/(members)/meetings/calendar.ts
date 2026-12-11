// Pure month-grid helpers for the calendar page. No I/O (it only uses weekdayOf from platform/zone), so a test can call them.

import { weekdayOf } from '../../../platform/zone'

// The month grid, pure. A month is "2027-03"; a day is "2027-03-28" in the installation's zone. Weeks start on Monday.
const MONTH = /^(\d{4})-(0[1-9]|1[0-2])$/
export const monthParam = (value: unknown, fallback: string): string => (typeof value === 'string' && MONTH.test(value) && +value.slice(0, 4) >= 2000 && +value.slice(0, 4) <= 2200 ? value : fallback)
export function shiftMonth(month: string, by: number): string {
  const n = +month.slice(0, 4) * 12 + +month.slice(5) - 1 + by
  return `${String(Math.floor(n / 12)).padStart(4, '0')}-${String((n % 12) + 1).padStart(2, '0')}`
}
// "March 2026", from a month key.
export const monthName = (month: string): string => new Date(`${month}-01T12:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' })
// Rows of seven: the day, or null outside the month.
export function weeksOf(month: string): (string | null)[][] {
  const count = new Date(Date.UTC(+month.slice(0, 4), +month.slice(5), 0)).getUTCDate()
  const cells: (string | null)[] = [...Array((weekdayOf(`${month}-01`) + 6) % 7).fill(null), ...Array.from({ length: count }, (_, i) => `${month}-${String(i + 1).padStart(2, '0')}`)]
  while (cells.length % 7) cells.push(null)
  return Array.from({ length: cells.length / 7 }, (_, w) => cells.slice(w * 7, w * 7 + 7))
}
// The first day of the month after, as a date key; the end of the range for one month.
export const nextMonthStart = (month: string): string => `${shiftMonth(month, 1)}-01`
