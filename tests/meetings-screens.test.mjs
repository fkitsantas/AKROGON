// The calendar screens' pure parts (issue 117, step A4 of 89): the month grid, the words, the menu entry. No database, no browser; the pages themselves need a build.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'

const flags = ['--experimental-strip-types', '--no-warnings', '--import', new URL('support/ts-hooks.mjs', import.meta.url).pathname]
const run = (script) => {
  const done = spawnSync(process.execPath, [...flags, '--input-type=module', '-e', script], { encoding: 'utf8', cwd: new URL('..', import.meta.url).pathname })
  assert.equal(done.status, 0, done.stderr)
  return JSON.parse(done.stdout)
}
const load = (file) => `await import(${JSON.stringify(new URL(`../${file}`, import.meta.url).href)})`

test('a month grid starts on Monday, has whole weeks and holds every day once', () => {
  const [mar, feb, apr] = run(`const c = ${load('src/app/(members)/meetings/calendar.ts')}; console.log(JSON.stringify(['2027-03', '2027-02', '2027-05'].map(c.weeksOf)))`)
  assert.equal(mar[0][0], '2027-03-01', '1 March 2027 is a Monday')
  assert.equal(feb.length, 4, 'February 2027 is four whole weeks')
  assert.deepEqual(apr[0].slice(0, 5), [null, null, null, null, null], 'May 2027 starts on a Saturday')
  for (const [weeks, days] of [[mar, 31], [feb, 28], [apr, 31]]) {
    assert.ok(weeks.every((w) => w.length === 7))
    assert.equal(weeks.flat().filter(Boolean).length, days)
  }
  assert.ok(mar.flat().includes('2027-03-28'), 'the day the clocks go forward is a cell like any other')
})

test('months are moved and read safely', () => {
  const r = run(`const c = ${load('src/app/(members)/meetings/calendar.ts')}; console.log(JSON.stringify([c.shiftMonth('2026-12', 1), c.shiftMonth('2027-01', -1), c.monthParam('2027-13', '2026-12'), c.monthParam('nonsense', '2026-12'), c.monthParam('2027-03', 'x'), c.monthName('2027-03'), c.nextMonthStart('2026-12')]))`)
  assert.deepEqual(r, ['2027-01', '2026-12', '2026-12', '2026-12', '2027-03', 'March 2027', '2027-01-01'])
})

test('every refusal of the meetings service has a sentence, and a time the clocks skip is explained in its own words', () => {
  const r = run(`const w = ${load('src/app/(members)/meetings/words.ts')}; console.log(JSON.stringify({ known: ['FORBIDDEN','NOT_FOUND','BAD_INPUT','CHANGED','BUSY','EXISTS','TOO_MANY','ALREADY_ARCHIVED'].map(w.known), gap: w.explain('BAD_INPUT', 'That time does not exist on that night: the clocks go forward.'), other: w.explain('WHAT'), plain: w.explain('BAD_INPUT') }))`)
  assert.ok(r.known.every(Boolean))
  assert.match(r.gap, /clocks go forward/); assert.match(r.other, /support@akrogon\.org/); assert.match(r.plain, /check what you entered/)
})

test('the pattern form is read the same from the address and from a posted form', () => {
  const r = run(`const w = ${load('src/app/(members)/meetings/words.ts')}; console.log(JSON.stringify(w.patternOf((n) => ({ nth: 'last' })[n], (n) => n === 'months' ? ['9', '1'] : [])))`)
  assert.deepEqual(r, { nth: 'last', weekday: '5', months: ['9', '1'], startYear: '', firstMonth: '9', start: '19:00', end: '22:00' })
})

test('the menu shows Meetings to a person who may see the calendar, and to nobody else', () => {
  const r = run(`const m = ${load('src/modules/offices/menu.ts')}; const names = (a) => m.menuFor(a, true).links.map((l) => l.label); console.log(JSON.stringify([names([['meetings.view']]), names([['offices.view']])]))`)
  assert.ok(r[0].includes('Meetings')); assert.ok(!r[1].includes('Meetings'))
})
