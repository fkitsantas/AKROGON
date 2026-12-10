// The checks of an imported member list (#144): pure code, runs the source as it is.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { checkRows, dayOf, guessMapping, readMapping } from '../src/modules/members/import-rows.ts'

const today = '2026-12-10'
const M = { firstName: 0, lastName: 1, email: 2, startsOn: 3, number: 4, knownAs: 5 }

test('the columns are guessed from common headings, each column once', () => {
  assert.deepEqual(guessMapping(['Forename', 'Surname', 'E-mail', 'Joined', 'Member No', 'Known as']), { firstName: 0, lastName: 1, email: 2, startsOn: 3, number: 4, knownAs: 5 })
  assert.deepEqual(guessMapping(['Name', 'Notes']), {})
})
test('the mapping from the form needs both names, valid columns and no column twice', () => {
  const form = (o) => (n) => o[n]
  assert.deepEqual(readMapping(form({ map_firstName: '0', map_lastName: '1', map_email: '' }), 3), { firstName: 0, lastName: 1 })
  assert.equal(readMapping(form({ map_firstName: '0' }), 3), null)
  assert.equal(readMapping(form({ map_firstName: '0', map_lastName: '0' }), 3), null, 'one column twice')
  assert.equal(readMapping(form({ map_firstName: '0', map_lastName: '9' }), 3), null, 'no such column')
  assert.equal(readMapping(form({ map_firstName: '0', map_lastName: '1x' }), 3), null)
})
test('dates: ISO and day first, real days only, not in the future', () => {
  assert.equal(dayOf('17/05/2024', today), '2024-05-17')
  assert.equal(dayOf('1.2.2020', today), '2020-02-01')
  assert.equal(dayOf('2024-05-17', today), '2024-05-17')
  for (const bad of ['31/02/2024', '2027-01-01', '1700-01-01', '05/17/2024', 'yesterday', '']) assert.equal(dayOf(bad, today), null, bad)
})
test('good rows pass; each fault is a row error, and the heading row is not a row', () => {
  const rows = [['f', 'l', 'e', 's', 'n', 'k'],
    ['Ann', 'Smith', 'Ann@Example.org', '01/02/2020', '12', ''],
    ['', 'Jones', '', '', '', ''],
    ['Bob', 'x'.repeat(101), '', '', '', ''],
    ['Cy', 'Dow', 'not-an-address', '', '', ''],
    ['Di', 'Eve', 'taken@example.org', '', '', ''],
    ['Ed', 'Fox', 'ann@example.org', '', '', ''],
    ['Flo', 'Gee', '', '2999-01-01', '', ''],
    ['Gus', 'Hill', '', '', '', 'Gus\u0007']]
  const { good, errors } = checkRows(rows, M, today, new Set(['taken@example.org']))
  assert.deepEqual(good.map((g) => [g.row, g.email, g.startsOn, g.number]), [[2, 'ann@example.org', '2020-02-01', '12']])
  assert.deepEqual(errors.map((e) => e.row), [3, 4, 5, 6, 7, 8, 9])
  assert.match(errors[4].message, /same as in row 2/)
  assert.match(errors[3].message, /already on file/)
  assert.ok(errors.every((e) => !/Smith|Jones|example/.test(e.message)), 'no value in an error')
})
test('phone and address are guessed and checked like the other boxes', () => {
  assert.deepEqual(guessMapping(['First name', 'Surname', 'Mobile', 'Postal address']), { firstName: 0, lastName: 1, phone: 2, address: 3 })
  const { good, errors } = checkRows([['f', 'l', 'p', 'a'], ['A', 'B', '07700 900123', '1 High St, Town'], ['C', 'D', 'x'.repeat(41), '']], { firstName: 0, lastName: 1, phone: 2, address: 3 }, today, new Set())
  assert.deepEqual([good.map((g) => [g.phone, g.address]), errors.map((e) => e.row)], [[['07700 900123', '1 High St, Town']], [3]])
})
test('an unmapped date means today, and an empty file has no rows', () => {
  assert.equal(checkRows([['f', 'l'], ['A', 'B']], { firstName: 0, lastName: 1 }, today, new Set()).good[0].startsOn, today)
  assert.deepEqual(checkRows([['f', 'l']], { firstName: 0, lastName: 1 }, today, new Set()), { good: [], errors: [] })
})
