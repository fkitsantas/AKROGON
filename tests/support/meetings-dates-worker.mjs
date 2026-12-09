// The dates and rules of meetings. Run by tests/meetings-dates.test.mjs with the type-stripping flags; prints one result per check.
import assert from 'node:assert/strict'
const z = await import(new URL('../../src/platform/zone.ts', import.meta.url).href)
const d = await import(new URL('../../src/modules/meetings/dates.ts', import.meta.url).href)
const iso = (x) => x.toISOString()
const results = {}
const check = (name, fn) => { try { fn(); results[name] = null } catch (e) { results[name] = String(e.message).slice(0, 400) } }
const FRIDAY = 5
const nextOf = (day) => z.addDays(day, 1)
const pattern = (over) => ({ nth: 3, weekday: FRIDAY, months: [9, 11, 1, 3], fromYear: 2026, toYear: 2027, start: '19:00', end: '22:00', zone: 'Europe/London', ...over })
const clock = (at, zone) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(at)

check('expandPattern third Friday of September, November, January and March for 2026-27 gives the right days', () => {
  // 2026-27: 1 Sep 2026 is a Tuesday, 1 Nov 2026 a Sunday, 1 Jan 2027 is itself a Friday (so its third Friday is the 15th), 1 Mar 2027 a Monday.
  // Both calendar years are expanded: the screen chooses which to keep.
  assert.deepEqual(d.expandPattern(pattern({ fromYear: 2026, toYear: 2026 })).map((o) => o.day), ['2026-01-16', '2026-03-20', '2026-09-18', '2026-11-20'])
  assert.deepEqual(d.expandPattern(pattern({ fromYear: 2027, toYear: 2027 })).map((o) => o.day), ['2027-01-15', '2027-03-19', '2027-09-17', '2027-11-19'])
  assert.equal(d.expandPattern(pattern({})).length, 8)
  assert.equal(z.nthWeekdayOf(2027, 1, FRIDAY, 1), '2027-01-01', 'a month that starts on a Friday')
  assert.equal(z.nthWeekdayOf(2026, 11, FRIDAY, 3), '2026-11-20')
  assert.equal(z.nthWeekdayOf(2026, 12, 4, 'last'), '2026-12-31', 'the last Thursday of December, the month that wraps the year')
  assert.equal(z.nthWeekdayOf(2026, 2, 6, 'last'), '2026-02-28')
  assert.equal(z.weekdayOf('2026-12-09'), 3)
})
check('expandPattern takes the months in date order, even from two years', () => {
  assert.deepEqual(d.expandPattern(pattern({ months: [3, 1] })).map((o) => o.day), ['2026-01-16', '2026-03-20', '2027-01-15', '2027-03-19'])
})
check('no fifth Friday is invented', () => {
  // Fridays in 2026: February has four; May has five (1, 8, 15, 22, 29); a fifth Friday of February is not moved to March.
  assert.equal(z.nthWeekdayOf(2026, 2, FRIDAY, 5), null)
  assert.equal(z.nthWeekdayOf(2026, 5, FRIDAY, 5), '2026-05-29')
  assert.deepEqual(d.expandPattern(pattern({ nth: 5, months: [2, 5], toYear: 2026 })).map((o) => o.day), ['2026-05-29'])
  assert.equal(z.nthWeekdayOf(2026, 2, FRIDAY, 4), '2026-02-27')
})
check('a season runs from its first month: months before it fall in the next calendar year', () => {
  const season = (over) => ({ nth: 3, weekday: FRIDAY, months: [9, 11, 1, 3], startYear: 2026, firstMonth: 9, start: '19:00', end: '22:00', zone: 'Europe/London', ...over })
  assert.deepEqual(d.expandSeason(season({})).map((o) => o.day), ['2026-09-18', '2026-11-20', '2027-01-15', '2027-03-19'])
  assert.deepEqual(d.expandSeason(season({ firstMonth: 1 })).map((o) => o.day), ['2026-01-16', '2026-03-20', '2026-09-18', '2026-11-20'], 'a season that starts in January is the calendar year')
  assert.deepEqual(d.expandSeason(season({ months: [9] })).map((o) => o.day), ['2026-09-18'])
  assert.throws(() => d.expandSeason(season({ firstMonth: 13 })), RangeError)
})
check('a pattern that covers more than two years, or a bad month, is refused', () => {
  assert.throws(() => d.expandPattern(pattern({ toYear: 2028 })), RangeError)
  assert.throws(() => d.expandPattern(pattern({ toYear: 2025 })), RangeError)
  assert.throws(() => d.expandPattern(pattern({ months: [13] })), RangeError)
  assert.throws(() => d.expandPattern(pattern({ weekday: 7 })), RangeError)
  assert.deepEqual(d.expandPattern(pattern({ months: [] })), [])
})
check('a 19:00 meeting is 19:00 local on both sides of the clocks changing in London', () => {
  const [march, april] = [z.zonedInstant('2027-03-26', '19:00', 'Europe/London'), z.zonedInstant('2027-04-23', '19:00', 'Europe/London')]
  assert.equal(iso(march.at), '2027-03-26T19:00:00.000Z') // GMT
  assert.equal(iso(april.at), '2027-04-23T18:00:00.000Z') // BST
  assert.equal(march.kind, 'ok'); assert.equal(april.kind, 'ok')
  assert.equal(clock(march.at, 'Europe/London'), '19:00'); assert.equal(clock(april.at, 'Europe/London'), '19:00')
  const made = d.expandPattern(pattern({ months: [3, 4], nth: 'last', fromYear: 2027, toYear: 2027 })) // 26 March (GMT) and 30 April (BST)
  assert.deepEqual(made.map((o) => [o.day, iso(o.startsAt)]), [['2027-03-26', '2027-03-26T19:00:00.000Z'], ['2027-04-30', '2027-04-30T18:00:00.000Z']])
})
check('the same in Athens (EET/EEST) and Sydney (the southern change in October and April)', () => {
  assert.equal(iso(z.zonedInstant('2027-03-26', '19:00', 'Europe/Athens').at), '2027-03-26T17:00:00.000Z') // EET, +2
  assert.equal(iso(z.zonedInstant('2027-04-23', '19:00', 'Europe/Athens').at), '2027-04-23T16:00:00.000Z') // EEST, +3
  assert.equal(iso(z.zonedInstant('2027-03-26', '19:00', 'Australia/Sydney').at), '2027-03-26T08:00:00.000Z') // AEDT, +11
  assert.equal(iso(z.zonedInstant('2027-04-23', '19:00', 'Australia/Sydney').at), '2027-04-23T09:00:00.000Z') // AEST, +10
  assert.equal(iso(z.zonedInstant('2026-09-25', '19:00', 'Australia/Sydney').at), '2026-09-25T09:00:00.000Z') // AEST, +10, before the change on 4 October
  assert.equal(iso(z.zonedInstant('2026-10-09', '19:00', 'Australia/Sydney').at), '2026-10-09T08:00:00.000Z') // AEDT, +11
  assert.equal(iso(z.zonedInstant('2026-02-10', '19:00', 'Asia/Kolkata').at), '2026-02-10T13:30:00.000Z') // a half hour offset
})
check('a time in the spring gap is refused and one in the autumn overlap takes the first occurrence and says so', () => {
  assert.equal(z.zonedInstant('2027-03-28', '01:30', 'Europe/London').kind, 'gap') // the clocks go forward at 01:00 GMT
  assert.equal(z.zonedInstant('2027-03-28', '00:59', 'Europe/London').kind, 'ok')
  assert.equal(z.zonedInstant('2027-03-28', '02:00', 'Europe/London').kind, 'ok')
  assert.equal(z.zonedInstant('2026-03-29', '01:30', 'Europe/Athens').kind, 'ok') // Athens changes at 03:00
  assert.equal(z.zonedInstant('2026-03-29', '03:30', 'Europe/Athens').kind, 'gap')
  const autumn = z.zonedInstant('2026-10-25', '01:30', 'Europe/London')
  assert.equal(autumn.kind, 'overlap')
  assert.equal(iso(autumn.at), '2026-10-25T00:30:00.000Z', 'the first 01:30 is summer time, 00:30Z')
  assert.equal(z.zonedInstant('2026-10-25', '02:00', 'Europe/London').kind, 'ok')
  assert.equal(z.zonedInstant('2026-10-25', '00:59', 'Europe/London').kind, 'ok')
  // Sydney goes forward on 4 October 2026 at 02:00: 02:30 does not exist; and back on 4 April 2027 at 03:00: 02:30 happens twice.
  assert.equal(z.zonedInstant('2026-10-04', '02:30', 'Australia/Sydney').kind, 'gap')
  assert.equal(z.zonedInstant('2027-04-04', '02:30', 'Australia/Sydney').kind, 'overlap')
  const listed = d.expandPattern(pattern({ nth: 'last', weekday: 0, months: [3], fromYear: 2027, toYear: 2027, start: '01:30', end: '02:30' }))
  assert.equal(listed.length, 1)
  assert.deepEqual(listed[0].problems, ['That time does not exist on that night: the clocks go forward.'])
  assert.deepEqual(d.expandPattern(pattern({ months: [3], fromYear: 2027, toYear: 2027 }))[0].problems, [])
})
check('a day or time that is not written properly throws', () => {
  for (const [day, time] of [['2027-02-30', '19:00'], ['2027-03-26', '7pm'], ['2027-03-26', '24:00'], ['2027-03-26', '19:60'], ['x', '19:00'], ['2027-03-26', '']]) assert.throws(() => z.zonedInstant(day, time, 'Europe/London'), RangeError, `${day} ${time}`)
})
check('a meeting that ends after midnight ends on the next local day', () => {
  const [m] = d.expandPattern(pattern({ months: [3], fromYear: 2027, toYear: 2027, nth: 4, start: '22:00', end: '01:00' }))
  assert.equal(m.day, '2027-03-26'); assert.equal(m.endDay, '2027-03-27')
  assert.equal(iso(m.startsAt), '2027-03-26T22:00:00.000Z'); assert.equal(iso(m.endsAt), '2027-03-27T01:00:00.000Z')
  const same = d.expandPattern(pattern({ months: [3], fromYear: 2027, toYear: 2027, start: '19:00', end: '19:00' }))[0] // end equal to start is also the next day
  assert.equal(same.endDay, nextOf(same.day))
  assert.equal(d.expandPattern(pattern({ months: [3], fromYear: 2027, toYear: 2027 }))[0].endDay, '2027-03-19')
  // Across the night the clocks go forward: 22:00 on the Saturday to 03:00 on the Sunday is 4 hours, not 5.
  const [over] = d.expandPattern(pattern({ months: [3], fromYear: 2027, toYear: 2027, nth: 'last', weekday: 6, start: '22:00', end: '03:00' }))
  assert.equal(over.day, '2027-03-27'); assert.equal((over.endsAt - over.startsAt) / 3_600_000, 4)
})


// Easter Sunday 2025 to 2035. Typed from memory, then compared by hand with `ncal -e <year>` on macOS (all eleven agree). Good Friday is two days before, typed separately.
const EASTER = { 2025: '2025-04-20', 2026: '2026-04-05', 2027: '2027-03-28', 2028: '2028-04-16', 2029: '2029-04-01', 2030: '2030-04-21', 2031: '2031-04-13', 2032: '2032-03-28', 2033: '2033-04-17', 2034: '2034-04-09', 2035: '2035-03-25' }
const GOOD_FRIDAY = { 2025: '2025-04-18', 2026: '2026-04-03', 2027: '2027-03-26', 2028: '2028-04-14', 2029: '2029-03-30', 2030: '2030-04-19', 2031: '2031-04-11', 2032: '2032-03-26', 2033: '2033-04-15', 2034: '2034-04-07', 2035: '2035-03-23' }
check('Good Friday and Easter match a table of 2025 to 2035', () => {
  for (const [year, easter] of Object.entries(EASTER)) {
    assert.equal(d.easterSunday(Number(year)), easter, `Easter ${year}`)
    assert.equal(d.goodFriday(Number(year)), GOOD_FRIDAY[year], `Good Friday ${year}`)
    assert.equal(z.weekdayOf(easter), 0, `${easter} is a Sunday`)
    assert.equal(z.weekdayOf(GOOD_FRIDAY[year]), 5, `${GOOD_FRIDAY[year]} is a Friday`)
  }
})

const lodge = (over) => ({ kind: 'regular', startsAt: '2027-03-19T19:00:00Z', zone: 'Europe/London', ...over })
const codes = (list) => list.map((w) => w.code)
check('a quiet Friday has no warnings and the others name their rule', () => {
  assert.deepEqual(d.warningsFor('lodge', lodge({})), [])
  const sunday = d.warningsFor('lodge', lodge({ startsAt: '2027-03-21T19:00:00Z' }))
  assert.deepEqual(sunday.map((w) => [w.code, w.rule]), [['SUNDAY', 'Rule 139']])
  assert.deepEqual(d.warningsFor('lodge', lodge({ startsAt: '2026-12-25T19:00:00Z' })).map((w) => [w.code, w.rule]), [['CHRISTMAS_DAY', 'Rule 139']]) // a Friday
  assert.deepEqual(d.warningsFor('lodge', lodge({ startsAt: '2027-03-26T19:00:00Z' })).map((w) => [w.code, w.rule]), [['GOOD_FRIDAY', 'Rule 139']])
  assert.deepEqual(codes(d.warningsFor('lodge', lodge({ startsAt: '2022-12-25T19:00:00Z' }))), ['SUNDAY', 'CHRISTMAS_DAY'], 'Christmas on a Sunday gives both')
  assert.ok(sunday[0].text.includes('Rule 139'))
})
check('warnings use the local day, not the UTC day', () => {
  // 23:30Z on Saturday 20 March 2027 is 10:30 on Sunday 21 March in Sydney (AEDT): a Sunday there.
  assert.deepEqual(codes(d.warningsFor('lodge', lodge({ startsAt: '2027-03-20T23:30:00Z', zone: 'Australia/Sydney' }))), ['SUNDAY'])
  assert.deepEqual(codes(d.warningsFor('lodge', lodge({ startsAt: '2027-03-20T23:30:00Z', zone: 'Europe/London' }))), [], 'the same instant is Saturday in London')
  // Sunday 00:30 BST on 25 July 2027 is Saturday 23:30Z: still a Sunday locally.
  assert.deepEqual(codes(d.warningsFor('lodge', lodge({ startsAt: '2027-07-24T23:30:00Z' }))), ['SUNDAY'])
  // 23:30Z on Sunday 25 July 2027 is already Monday in London in summer: no warning.
  assert.deepEqual(codes(d.warningsFor('lodge', lodge({ startsAt: '2027-07-25T23:30:00Z' }))), [])
  // Christmas Eve 23:30Z in Athens (EET, +2) is 01:30 on Christmas Day.
  assert.deepEqual(codes(d.warningsFor('lodge', lodge({ startsAt: '2026-12-24T23:30:00Z', zone: 'Europe/Athens' }))), ['CHRISTMAS_DAY'])
})
check('second meeting the same day warns; a cancelled one does not count', () => {
  const other = { id: 'b', status: 'planned', startsAt: '2027-03-19T12:00:00Z' }
  assert.deepEqual(codes(d.warningsFor('lodge', lodge({ id: 'a' }), [other])), ['SAME_DAY'])
  assert.equal(d.warningsFor('lodge', lodge({ id: 'a' }), [other])[0].rule, 'Rule 140')
  assert.deepEqual(d.warningsFor('lodge', lodge({ id: 'a' }), [{ ...other, status: 'cancelled' }]), [])
  assert.deepEqual(codes(d.warningsFor('lodge', lodge({ id: 'a' }), [{ ...other, status: 'held' }])), ['SAME_DAY'])
  assert.deepEqual(d.warningsFor('lodge', lodge({ id: 'a' }), [{ ...other, startsAt: '2027-03-20T12:00:00Z' }]), [], 'another day')
  assert.deepEqual(d.warningsFor('lodge', lodge({ id: 'a' }), [{ ...other, id: 'a' }]), [], 'the meeting itself is not a second meeting')
  assert.deepEqual(d.warningsFor('lodge', lodge({ id: 'a' }), [{ ...other, body: 'chapter' }]), [], 'a meeting of the other body does not count')
  // The local day decides: 23:30Z and 00:30Z the next day are the same day in Athens in winter (01:30 and 02:30 local) but not in London.
  const late = lodge({ startsAt: '2027-03-19T23:30:00Z', zone: 'Europe/Athens' })
  assert.deepEqual(codes(d.warningsFor('lodge', late, [{ status: 'planned', startsAt: '2027-03-20T00:30:00Z' }])), ['SAME_DAY'])
  assert.deepEqual(codes(d.warningsFor('lodge', lodge({ startsAt: '2027-03-19T23:30:00Z' }), [{ status: 'planned', startsAt: '2027-03-20T00:30:00Z' }])), [])
})
check('emergency without dispensation warns, with a note it does not', () => {
  assert.deepEqual(d.warningsFor('lodge', lodge({ kind: 'emergency' })).map((w) => [w.code, w.rule]), [['EMERGENCY_NO_DISPENSATION', 'Rule 140']])
  assert.deepEqual(codes(d.warningsFor('lodge', lodge({ kind: 'emergency', dispensationNote: '   ' }))), ['EMERGENCY_NO_DISPENSATION'])
  assert.deepEqual(codes(d.warningsFor('lodge', lodge({ kind: 'emergency', dispensationNote: null }))), ['EMERGENCY_NO_DISPENSATION'])
  assert.deepEqual(d.warningsFor('lodge', lodge({ kind: 'emergency', dispensationNote: 'Granted by the Provincial Grand Master' })), [])
  assert.deepEqual(d.warningsFor('lodge', lodge({ kind: 'regular' })), [])
})
check('the chapter has no warnings yet', () => {
  assert.deepEqual(d.warningsFor('chapter', lodge({ startsAt: '2027-03-21T19:00:00Z', kind: 'emergency' }), [{ status: 'planned', startsAt: '2027-03-21T09:00:00Z' }]), [])
})
check('the standard work is the eleven items of the issue, in order; the chapter has only Other', () => {
  assert.equal(d.STANDARD_WORK.lodge.length, 11)
  assert.deepEqual([d.STANDARD_WORK.lodge[0], d.STANDARD_WORK.lodge[6], d.STANDARD_WORK.lodge[7], d.STANDARD_WORK.lodge[10]], ['First Degree Ceremony', 'Installation', 'Election of Master and Treasurer', 'Other'])
  assert.deepEqual(d.STANDARD_WORK.chapter, ['Other'])
  assert.equal(new Set(d.STANDARD_WORK.lodge).size, 11)
})
check('nthWeekdayOf gives the right weekday, in the right month, for every month of 1990 to 2060', () => {
  for (let year = 1990; year <= 2060; year++) for (let month = 1; month <= 12; month++) for (let weekday = 0; weekday < 7; weekday++) {
    const first = z.nthWeekdayOf(year, month, weekday, 1), last = z.nthWeekdayOf(year, month, weekday, 'last')
    assert.equal(z.weekdayOf(first), weekday); assert.equal(z.weekdayOf(last), weekday)
    assert.ok(first.slice(0, 7) === last.slice(0, 7) && Number(first.slice(8)) <= 7 && Number(last.slice(8)) > 21, `${year}-${month}-${weekday}`)
  }
})
console.log('RESULT ' + JSON.stringify(results))
process.exit(0)
