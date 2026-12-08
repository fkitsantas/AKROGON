// Days in the lodge's time zone, across the change of the clocks. Run by tests/zone.test.mjs with the type-stripping flags.
const z = await import(new URL('../../src/platform/zone.ts', import.meta.url).href)
const iso = (d) => d && d.toISOString()
const out = {}
// Europe/London: the clocks go forward on 2026-03-29 (a day of 23 hours) and back on 2026-10-25 (25 hours).
out.londonWinter = iso(z.startOfDay('2026-01-15', 'Europe/London')) === '2026-01-15T00:00:00.000Z'
out.londonSpringDay = iso(z.startOfDay('2026-03-29', 'Europe/London')) === '2026-03-29T00:00:00.000Z' && iso(z.startOfDay('2026-03-30', 'Europe/London')) === '2026-03-29T23:00:00.000Z'
out.londonSummer = iso(z.startOfDay('2026-07-01', 'Europe/London')) === '2026-06-30T23:00:00.000Z'
out.londonAutumnDay = iso(z.startOfDay('2026-10-25', 'Europe/London')) === '2026-10-24T23:00:00.000Z' && iso(z.startOfDay('2026-10-26', 'Europe/London')) === '2026-10-26T00:00:00.000Z'
out.athensSpring = iso(z.startOfDay('2026-03-29', 'Europe/Athens')) === '2026-03-28T22:00:00.000Z' && iso(z.startOfDay('2026-03-30', 'Europe/Athens')) === '2026-03-29T21:00:00.000Z'
out.halfHourZone = iso(z.startOfDay('2026-02-10', 'Asia/Kolkata')) === '2026-02-09T18:30:00.000Z'
out.utc = iso(z.startOfDay('2026-02-10', 'UTC')) === '2026-02-10T00:00:00.000Z'
out.notADay = z.startOfDay('2026-02-30', 'UTC') === null && z.startOfDay('x', 'UTC') === null && z.startOfDay(undefined, 'UTC') === null
// The day an instant falls on: 23:30 UTC in summer is already the next day in London, and 00:30 on the clock-change night stays in its day.
out.dayAfterMidnightLocal = z.dayKey('2026-07-01T23:30:00Z', 'Europe/London') === '2026-07-02' && z.dayKey('2026-07-01T22:59:00Z', 'Europe/London') === '2026-07-01'
out.dayKeyAthens = z.dayKey('2026-03-28T22:00:00Z', 'Europe/Athens') === '2026-03-29'
out.nextDay = z.nextDay('2026-03-29') === '2026-03-30' && z.nextDay('2026-12-31') === '2027-01-01'
// A filter "from 2026-03-29 to 2026-03-29" is the 23 hours of that day in London.
const from = z.startOfDay('2026-03-29', 'Europe/London'), to = z.startOfDay(z.nextDay('2026-03-29'), 'Europe/London')
out.twentyThreeHours = (to - from) / 3_600_000 === 23
const autumn = (z.startOfDay('2026-10-26', 'Europe/London') - z.startOfDay('2026-10-25', 'Europe/London')) / 3_600_000
out.twentyFiveHours = autumn === 25
// Headings and clock follow the zone.
const now = new Date('2026-07-01T23:30:00Z') // 00:30 on 2 July in London
out.today = z.heading('2026-07-02T08:00:00Z', now, 'Europe/London') === 'Today' && z.heading('2026-07-01T10:00:00Z', now, 'Europe/London') === 'Yesterday'
out.todayInUtcWouldDiffer = z.heading('2026-07-02T08:00:00Z', now, 'UTC') === 'Tomorrow' || z.heading('2026-07-02T08:00:00Z', now, 'UTC') !== 'Today'
out.clock = /^14:05 (BST|GMT\+1)$/.test(z.clockIn('2026-07-01T13:05:00Z', 'Europe/London'))
out.dueDay = z.daysUntilCalendarDay('2026-07-02T00:00:00.000Z', now, 'Europe/London') === 0 && z.daysUntilCalendarDay('2026-07-01T00:00:00.000Z', now, 'Europe/London') === -1
out.zoneFallback = z.validZone('Mars/Base') === 'Europe/London' && z.validZone(undefined) === 'Europe/London' && z.validZone('Europe/Athens') === 'Europe/Athens'
// The planned date of a handover begins at midnight in the lodge's zone (policy.when), also across the change of the clocks.
try {
  const { when } = await import(new URL('../../src/modules/transfers/policy.ts', import.meta.url).href)
  out.plannedLondon = iso(when('2026-03-29', 'Europe/London')) === '2026-03-29T00:00:00.000Z' && iso(when('2026-03-30', 'Europe/London')) === '2026-03-29T23:00:00.000Z' && iso(when('2026-10-25', 'Europe/London')) === '2026-10-24T23:00:00.000Z'
  out.plannedAthens = iso(when('2026-03-29', 'Europe/Athens')) === '2026-03-28T22:00:00.000Z'
  out.plannedDefaultUtc = iso(when('2026-03-30')) === '2026-03-30T00:00:00.000Z' && when('') === null
  out.plannedInstantKept = iso(when('2026-03-30T10:00:00Z', 'Europe/London')) === '2026-03-30T10:00:00.000Z'
} catch (e) { out.plannedLoad = String(e).slice(0, 120) }
console.log('RESULT ' + JSON.stringify(out))
process.exit(0)
