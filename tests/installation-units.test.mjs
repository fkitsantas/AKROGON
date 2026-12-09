// The warnings about a choice of Master Elect (issue 90, step B3), without a database. They never refuse: they only say.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'

const root = path.resolve(import.meta.dirname, '..')
const done = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs'), '--input-type=module', '-e', `
  import { electWarnings } from './src/modules/installation/warnings.ts'
  const base = { body: 'lodge', choice: 'other', servedYear: true, yearsInOffice: 1, dispensation: false }
  const codes = (o) => electWarnings({ ...base, ...o }).map((w) => w.code)
  console.log(JSON.stringify({ ok: codes({}), noYear: codes({ servedYear: false }), noYearNoted: codes({ servedYear: false, dispensation: true }), third: codes({ choice: 'continues', yearsInOffice: 2 }),
    second: codes({ choice: 'continues', yearsInOffice: 1 }), continuesNoYear: codes({ choice: 'continues', servedYear: false }), chapter: codes({ body: 'chapter', servedYear: false }) }))
`], { cwd: root, encoding: 'utf8' })
assert.equal(done.status, 0, done.stderr)
const w = JSON.parse(done.stdout)

test('a year as Master or Warden is asked for, a dispensation note silences it, and the chapter has no warnings until its Regulations are written', () => {
  assert.deepEqual(w.ok, [])
  assert.deepEqual(w.noYear, ['A_YEAR_AS_MASTER_OR_WARDEN'])
  assert.deepEqual(w.noYearNoted, [])
  assert.deepEqual(w.chapter, [])
})

test('a Master who continues is warned of a third year only, never of the year of service', () => {
  assert.deepEqual(w.third, ['THIRD_YEAR_AS_MASTER'])
  assert.deepEqual(w.second, [])
  assert.deepEqual(w.continuesNoYear, [])
})

// The moment of an Installation from its meeting (issue 124, step B5): the planned end; the time it was marked held when earlier; none while cancelled; and whether it has come.
test('the moment of an Installation follows its meeting: planned end, held time when earlier, none when cancelled', () => {
  const done = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs'), '--input-type=module', '-e', `
    import { dateCame, momentOf } from './src/modules/transfers/policy.ts'
    const now = new Date('2030-05-01T20:00:00Z'), later = new Date('2030-05-01T22:00:00Z'), earlier = new Date('2030-05-01T18:00:00Z')
    const t = (x) => x && x.toISOString()
    console.log(JSON.stringify({
      planned: t(momentOf({ status: 'planned', endsAt: later }, now)), held: t(momentOf({ status: 'held', endsAt: later }, now)), heldLate: t(momentOf({ status: 'held', endsAt: earlier }, now)),
      cancelled: momentOf({ status: 'cancelled', endsAt: later }, now), cameLater: dateCame(later, now), cameHeld: dateCame(momentOf({ status: 'held', endsAt: later }, now), new Date(now.getTime() + 1)), cameNone: dateCame(null, now),
    }))
  `], { cwd: root, encoding: 'utf8' })
  assert.equal(done.status, 0, done.stderr)
  assert.deepEqual(JSON.parse(done.stdout), { planned: '2030-05-01T22:00:00.000Z', held: '2030-05-01T20:00:00.000Z', heldLate: '2030-05-01T18:00:00.000Z', cancelled: null, cameLater: false, cameHeld: true, cameNone: false })
})
