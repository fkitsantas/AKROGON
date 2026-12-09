// The starting set of offices (issue 85) without a database: the list, its order, the least permissions, and where a missing office goes.
// The code is read as it is in src/ (Node strips the types), in a process of its own so that this works on Node 22.17 as well.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { test } from 'node:test'
import { STARTING_SET } from './support/starting-set.mjs'

const root = path.resolve(import.meta.dirname, '..')
const run = (code) => {
  const done = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs'), '--input-type=module', '-e', code], { cwd: root, encoding: 'utf8' })
  assert.equal(done.status, 0, done.stderr)
  return JSON.parse(done.stdout)
}
const sets = run(`
  import { DEFAULT_OFFICES } from './src/modules/offices/permissions.ts'
  console.log(JSON.stringify({ DEFAULT_OFFICES }))
`)
const NAMES = STARTING_SET

test('the starting set is the 22 offices, in the order of Rule 104 and then the two outside it, each with a stable key and a description of its own', () => {
  assert.deepEqual(sets.DEFAULT_OFFICES.map((o) => o.name), NAMES)
  assert.equal(new Set(sets.DEFAULT_OFFICES.map((o) => o.key)).size, 22)
  assert.ok(sets.DEFAULT_OFFICES.every((o) => /^[a-z]+(-[a-z]+)*$/.test(o.key)))
  assert.equal(sets.DEFAULT_OFFICES.find((o) => o.key === 'assistant-secretary').name, 'Assistant Secretary')
  assert.ok(sets.DEFAULT_OFFICES.every((o) => o.description.length > 10 && o.description.length < 120))
  assert.equal(new Set(sets.DEFAULT_OFFICES.map((o) => o.description)).size, 22)
  assert.deepEqual(sets.DEFAULT_OFFICES.filter((o) => o.seats !== 1).map((o) => [o.name, o.seats]), [['Steward', 4]])
})

test('every holder gets tasks.manage; only the Master, the Secretary, the Membership Officer and the Mentor get more; nobody has a deputy set', () => {
  for (const o of sets.DEFAULT_OFFICES) {
    assert.ok(o.holder.includes('tasks.manage'), o.name)
    assert.deepEqual(o.deputy, [], o.name)
    if (o.name === 'Worshipful Master') assert.deepEqual([...o.holder].sort(), ['levels.set', 'members.view', 'offices.view', 'settings.view', 'tasks.manage', 'transfers.manage'])
    else if (o.name === 'Secretary') assert.deepEqual([...o.holder].sort(), ['files.manage', 'levels.set', 'members.create', 'members.delete', 'members.invite', 'members.status', 'members.view', 'settings.view', 'tasks.manage'])
    else if (o.name === 'Membership Officer') assert.deepEqual([...o.holder].sort(), ['levels.set', 'members.create', 'members.invite', 'members.view', 'tasks.manage'])
    else if (o.name === 'Mentor') assert.deepEqual([...o.holder].sort(), ['files.manage', 'tasks.manage'])
    else assert.deepEqual(o.holder, ['tasks.manage'], o.name)
  }
})
