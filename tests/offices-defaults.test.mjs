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
  import { DEFAULT_OFFICES, CHAPTER_OFFICES } from './src/modules/offices/permissions.ts'
  import { STARTING_SETS } from './src/modules/offices/starting-set.ts'
  console.log(JSON.stringify({ DEFAULT_OFFICES, CHAPTER_OFFICES, same: STARTING_SETS.lodge === DEFAULT_OFFICES && STARTING_SETS.chapter === CHAPTER_OFFICES }))
`)
const NAMES = STARTING_SET

test('the starting set is the 22 offices, in the order of Rule 104 and then the two outside it, each with a role and a description of its own', () => {
  assert.deepEqual(sets.DEFAULT_OFFICES.map((o) => o.name), NAMES)
  assert.equal(new Set(sets.DEFAULT_OFFICES.map((o) => o.role)).size, 22)
  for (const role of ['master', 'senior-warden', 'junior-warden', 'immediate-past-master', 'treasurer', 'secretary', 'director-of-ceremonies', 'tyler']) assert.ok(sets.DEFAULT_OFFICES.some((o) => o.role === role), role)
  assert.ok(sets.DEFAULT_OFFICES.every((o) => o.role.length <= 32))
  assert.ok(sets.DEFAULT_OFFICES.every((o) => /^[a-z]+(-[a-z]+)*$/.test(o.role)))
  assert.equal(sets.DEFAULT_OFFICES.find((o) => o.role === 'assistant-secretary').name, 'Assistant Secretary')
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

const CHAPTER = [
  ['first-principal', 'First Principal', 1], ['second-principal', 'Second Principal', 1], ['third-principal', 'Third Principal', 1], ['scribe-e', 'Scribe E.', 1], ['scribe-n', 'Scribe N.', 1],
  ['treasurer', 'Treasurer', 1], ['director-of-ceremonies', 'Director of Ceremonies', 1], ['almoner', 'Almoner', 1], ['charity-steward', 'Charity Steward', 1], ['mentor', 'Mentor', 1],
  ['principal-sojourner', 'Principal Sojourner', 1], ['assistant-sojourner', 'Assistant Sojourner', 2], ['assistant-director-of-ceremonies', 'Assistant Director of Ceremonies', 1],
  ['organist', 'Organist', 1], ['assistant-scribe-e', 'Assistant Scribe E.', 1], ['steward', 'Steward', 2], ['janitor', 'Janitor', 1],
]
test('the chapter set is the 17 offices of the design in order, with their seats and no Membership Officer, and is the set written for the chapter', () => {
  assert.deepEqual(sets.CHAPTER_OFFICES.map((o) => [o.role, o.name, o.seats]), CHAPTER)
  assert.ok(sets.same, 'STARTING_SETS holds both lists')
  assert.ok(!sets.CHAPTER_OFFICES.some((o) => /membership|past/i.test(o.name)))
  assert.ok(sets.CHAPTER_OFFICES.every((o) => o.description.length > 10 && o.description.length < 120 && o.role.length <= 32 && /^[a-z]+(-[a-z]+)*$/.test(o.role)))
  assert.equal(new Set(sets.CHAPTER_OFFICES.map((o) => o.description)).size, 17)
})

test('in the chapter the First Principal has the Master\'s permissions and Scribe E. the Secretary\'s; every other holder only tasks.manage; nobody a deputy set', () => {
  for (const o of sets.CHAPTER_OFFICES) {
    assert.deepEqual(o.deputy, [], o.name)
    if (o.role === 'first-principal') assert.deepEqual([...o.holder].sort(), ['levels.set', 'offices.view', 'settings.view', 'tasks.manage', 'transfers.manage'])
    else if (o.role === 'scribe-e') assert.deepEqual([...o.holder].sort(), ['files.manage', 'levels.set', 'members.create', 'members.delete', 'members.invite', 'members.status', 'members.view', 'settings.view', 'tasks.manage'])
    else assert.deepEqual(o.holder, ['tasks.manage'], o.name)
  }
})
