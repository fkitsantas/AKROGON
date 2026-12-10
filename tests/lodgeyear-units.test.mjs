// The pure rules of the lodge year (src/modules/lodgeyear/dates.ts). No database, no browser.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { KINDS, WHAT, dueNow, nextOfEach, occurrenceOn, occurrences, validDayMonth } from '../src/modules/lodgeyear/dates.ts'

const row = (kind, month, day, leadDays = 30) => ({ id: `id-${kind}`, kind, month, day, leadDays })

test('a day that does not exist in the year falls on the last day of the month, never into the next', () => {
  assert.equal(occurrenceOn(2, 29, 2028), '2028-02-29')
  assert.equal(occurrenceOn(2, 29, 2027), '2027-02-28')
  assert.equal(occurrenceOn(4, 31, 2027), '2027-04-30')
  assert.equal(occurrenceOn(3, 5, 987), '0987-03-05')
})

test('only a real day and month are accepted (29 February is, 30 February and 31 April are not)', () => {
  for (const [m, d] of [[1, 1], [12, 31], [2, 29], [4, 30]]) assert.equal(validDayMonth(m, d), true, `${m}-${d}`)
  for (const [m, d] of [[2, 30], [4, 31], [0, 1], [13, 1], [1, 0], [1, 32], [1.5, 1], [NaN, 1], ['3', '1'], [null, undefined]]) assert.equal(validDayMonth(m, d), false, `${m}-${d}`)
})

test('the next occurrence is this year\'s or the next, and a date today is still coming', () => {
  const next = (r, today) => nextOfEach([r], today).find((o) => o.kind === r.kind).occursOn
  assert.equal(next(row('election', 3, 15), '2027-03-15'), '2027-03-15')
  assert.equal(next(row('election', 3, 15), '2027-03-16'), '2028-03-15')
  assert.equal(next(row('election', 1, 5), '2026-12-20'), '2027-01-05', 'a January date is seen in December')
})

test('a reminder begins its lead days before and ends with the day itself', () => {
  const r = row('installation', 3, 15, 42)
  assert.deepEqual(dueNow([r], '2027-01-31'), [], 'the lead has not begun')
  assert.deepEqual(dueNow([r], '2027-02-01').map((o) => [o.kind, o.occursOn]), [['installation', '2027-03-15']], 'the first day of the lead')
  assert.equal(dueNow([r], '2027-03-15').length, 1, 'on the day')
  assert.equal(dueNow([r], '2027-03-16').length, 0, 'the day after, next year\'s lead has not begun')
})

test('a date set after its lead began is reminded once, on the day it is run', () => {
  assert.equal(dueNow([row('accounts', 6, 30, 30)], '2027-06-20').length, 1)
})

test('the annual return is derived from the year end, one month later, with its own lead', () => {
  const rows = [row('year_end', 3, 31)]
  const ret = occurrences(rows, '2027-04-01').find((o) => o.kind === 'return_due')
  assert.equal(ret.occursOn, '2027-04-30')
  assert.equal(ret.remindFrom, '2027-04-16')
  assert.deepEqual(dueNow(rows, '2027-04-16').map((o) => o.kind), ['return_due'])
  assert.equal(occurrences([row('year_end', 1, 31)], '2027-01-01').find((o) => o.kind === 'return_due').occursOn, '2027-02-28', 'a month after 31 January is the last day of February')
  assert.equal(occurrences([row('year_end', 12, 31)], '2027-01-01').find((o) => o.occursOn > '2028-01-01' && o.kind === 'return_due').occursOn, '2028-01-31', 'December rolls into the next year')
  assert.equal(nextOfEach([row('election', 3, 1)], '2027-01-01').some((o) => o.kind === 'return_due'), false, 'no year end, no return')
})

test('every kind has words, a rule, a lead and the offices of both bodies, and unknown kinds in the table are ignored', () => {
  for (const kind of [...KINDS, 'return_due']) {
    assert.ok(WHAT[kind].label && WHAT[kind].rule && WHAT[kind].lead >= 0 && WHAT[kind].lead <= 120, kind)
    for (const body of ['lodge', 'chapter']) assert.ok(WHAT[kind].roles[body].length > 0, `${kind} ${body}`)
  }
  assert.deepEqual(occurrences([row('party', 1, 1)], '2027-01-01'), [])
})

test('the order is by day, and the same inputs give the same answer (nothing is remembered)', () => {
  const rows = [row('accounts', 9, 1), row('election', 3, 1), row('year_end', 6, 30)]
  const days = occurrences(rows, '2027-01-01').map((o) => o.occursOn)
  assert.deepEqual(days, [...days].sort())
  assert.deepEqual(occurrences(rows, '2027-01-01'), occurrences(rows, '2027-01-01'))
})

test('a body that sets three months for its return has it due three months after the year end', () => {
  const ret = occurrences([{ ...row('year_end', 3, 31), returnMonths: 3 }], '2027-04-01').find((o) => o.kind === 'return_due')
  assert.equal(ret.occursOn, '2027-06-30')
  assert.equal(ret.remindFrom, '2027-06-16')
})
