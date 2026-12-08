// The starting set of offices (issue 85) without a database: the list, its order, the least permissions, and where a missing office goes.
// The code is read as it is in src/ (Node strips the types), in a process of its own so that this works on Node 22.17 as well.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'

const root = path.resolve(import.meta.dirname, '..')
const run = (code) => {
  const done = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs'), '--input-type=module', '-e', code], { cwd: root, encoding: 'utf8' })
  assert.equal(done.status, 0, done.stderr)
  return JSON.parse(done.stdout)
}
const sets = run(`
  import { DEFAULT_OFFICES } from './src/modules/offices/permissions.ts'
  import { placeStartingSet } from './src/modules/offices/starting-set.ts'
  const A = 'a3d1c0de-0000-4000-8000-000000000001'
  const old = ['Worshipful Master', 'Secretary', 'Treasurer', 'Almoner', 'Membership Officer'].map((name, i) => ({ id: 'id-' + name, name, sortOrder: i + 1, archived: false }))
  const admin = { id: A, name: 'Administrator', sortOrder: 0, archived: false }
  const names = (r) => r.add.map((a) => a.preset.name)
  const fresh = placeStartingSet([admin], [], true)
  const tidyOld = placeStartingSet([admin, ...old], [], true)
  const moved = placeStartingSet([admin, ...old], [], false)
  const archived = placeStartingSet([admin, ...old.map((o) => (o.name === 'Almoner' ? { ...o, archived: true } : o))], [], true)
  const renamed = placeStartingSet([admin, ...old.filter((o) => o.name !== 'Treasurer'), { id: 'x', name: 'Lodge Treasurer', sortOrder: 9, archived: false }], ['treasurer'], true)
  const own = placeStartingSet([admin, ...old, { id: 'own', name: 'Marshal', sortOrder: 6, archived: false }], [], true)
  const again = placeStartingSet([admin, ...fresh.add.map((a, i) => ({ id: 'n' + i, name: a.preset.name.toUpperCase(), sortOrder: a.sortOrder, archived: false }))], [], true)
  console.log(JSON.stringify({ DEFAULT_OFFICES, fresh, tidyOld, moved, archived, renamed, own, again, names: { fresh: names(fresh), tidyOld: names(tidyOld), moved: names(moved), archived: names(archived), renamed: names(renamed) } }))
`)
const NAMES = [
  'Worshipful Master', 'Senior Warden', 'Junior Warden', 'Immediate Past Master', 'Chaplain', 'Treasurer', 'Secretary', 'Director of Ceremonies', 'Almoner', 'Charity Steward',
  'Membership Officer', 'Mentor', 'Senior Deacon', 'Junior Deacon', 'Assistant Director of Ceremonies', 'Organist', 'Assistant Secretary', 'Inner Guard', 'Steward', 'Tyler',
  'Royal Arch Representative', 'Lodge Preceptor',
]

test('the starting set is the 22 offices, in the order of Rule 104 and then the two outside it, each with a stable key and a description of its own', () => {
  assert.deepEqual(sets.DEFAULT_OFFICES.map((o) => o.name), NAMES)
  assert.equal(new Set(sets.DEFAULT_OFFICES.map((o) => o.key)).size, 22)
  assert.ok(sets.DEFAULT_OFFICES.every((o) => /^[a-z]+(-[a-z]+)*$/.test(o.key)))
  assert.equal(sets.DEFAULT_OFFICES.find((o) => o.key === 'assistant-secretary').name, 'Assistant Secretary')
  assert.ok(sets.DEFAULT_OFFICES.every((o) => o.description.length > 10 && o.description.length < 120))
  assert.equal(new Set(sets.DEFAULT_OFFICES.map((o) => o.description)).size, 22)
  assert.deepEqual(sets.DEFAULT_OFFICES.filter((o) => o.seats !== 1).map((o) => [o.name, o.seats]), [['Steward', 4]])
})

test('every holder gets tasks.manage; only the Master and the Secretary get more, as before; nobody has a deputy set', () => {
  for (const o of sets.DEFAULT_OFFICES) {
    assert.ok(o.holder.includes('tasks.manage'), o.name)
    assert.deepEqual(o.deputy, [], o.name)
    if (o.name === 'Worshipful Master') assert.deepEqual([...o.holder].sort(), ['offices.view', 'settings.view', 'tasks.manage'])
    else if (o.name === 'Secretary') assert.deepEqual([...o.holder].sort(), ['settings.view', 'tasks.manage'])
    else assert.deepEqual(o.holder, ['tasks.manage'], o.name)
  }
})

test('a new installation gets all 22 after the Administrator, in order; a second run finds nothing missing, whatever the case', () => {
  assert.deepEqual(sets.names.fresh, NAMES)
  assert.deepEqual(sets.fresh.add.map((a) => a.sortOrder), NAMES.map((_, i) => i + 1))
  assert.deepEqual(sets.again.add, [])
  assert.deepEqual(sets.again.renumber, [])
})

test('the old five get the other seventeen in their places, and the old ones are renumbered into the order', () => {
  assert.equal(sets.names.tidyOld.length, 17)
  assert.ok(!sets.names.tidyOld.includes('Almoner'))
  const place = Object.fromEntries([...sets.tidyOld.add.map((a) => [a.preset.name, a.sortOrder]), ...sets.tidyOld.renumber.map((r) => [r.id.slice(3), r.sortOrder])])
  assert.deepEqual(Object.keys(place).sort((a, b) => place[a] - place[b]).filter((n) => !NAMES.includes(n)), [])
  const final = [...Object.entries({ 'Worshipful Master': 1, Secretary: 2, Treasurer: 3, Almoner: 4, 'Membership Officer': 5 }).map(([n, s]) => [n, place[n] ?? s])]
  assert.deepEqual(final.sort((a, b) => a[1] - b[1]).map((e) => e[0]), ['Worshipful Master', 'Treasurer', 'Secretary', 'Almoner', 'Membership Officer'], 'Treasurer comes before Secretary now')
  assert.deepEqual(Object.values(place).sort((a, b) => a - b), [...new Set(Object.values(place))].sort((a, b) => a - b), 'no place is used twice')
})

test('after a hand-made change of order, nothing is renumbered and the new ones go to the end in their own order', () => {
  assert.deepEqual(sets.moved.renumber, [])
  assert.deepEqual(sets.moved.add.map((a) => a.sortOrder), sets.moved.add.map((_, i) => 6 + i))
  assert.deepEqual(sets.names.moved, sets.names.tidyOld)
})

test('an archived office, or one renamed away from its name, is not made again; an office of the lodge\'s own stays after the starting set', () => {
  assert.ok(!sets.names.archived.includes('Almoner'))
  assert.equal(sets.names.archived.length, 17)
  assert.ok(!sets.names.renamed.includes('Treasurer'))
  assert.equal(sets.names.renamed.length, 17)
  const marshal = sets.own.renumber.find((r) => r.id === 'own')
  assert.equal(marshal.sortOrder, 23, 'after all 22')
})
