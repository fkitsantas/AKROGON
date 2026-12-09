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
  import { DEFAULT_OFFICES, HEAD_ROLES } from './src/modules/offices/permissions.ts'
  console.log(JSON.stringify({ DEFAULT_OFFICES, HEAD_ROLES }))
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

test('every holder gets tasks.manage and meetings.view; the Master, the Secretary and the Director of Ceremonies also meetings.edit; the rest as before; nobody has a deputy set', () => {
  for (const o of sets.DEFAULT_OFFICES) {
    assert.ok(o.holder.includes('tasks.manage') && o.holder.includes('meetings.view'), o.name)
    assert.equal(o.holder.includes('meetings.edit'), ['Worshipful Master', 'Secretary', 'Director of Ceremonies'].includes(o.name), o.name)
    assert.deepEqual(o.deputy, [], o.name)
    const rest = o.holder.filter((x) => !x.startsWith('meetings.')).sort()
    if (o.name === 'Worshipful Master') assert.deepEqual(rest, ['installation.elect', 'offices.view', 'settings.view', 'tasks.manage', 'transfers.manage'])
    else if (o.name === 'Secretary') assert.deepEqual(rest, ['installation.elect', 'settings.view', 'tasks.manage'])
    else assert.deepEqual(rest, ['tasks.manage'], o.name)
  }
})

test('the starting set marks the offices that features look for by role, and the Master by role master', () => {
  const roles = Object.fromEntries(sets.DEFAULT_OFFICES.filter((o) => o.role).map((o) => [o.key, o.role]))
  assert.equal(roles['worshipful-master'], 'master')
  assert.deepEqual(Object.keys(roles).sort(), ['director-of-ceremonies', 'immediate-past-master', 'junior-warden', 'secretary', 'senior-warden', 'treasurer', 'tyler', 'worshipful-master'])
  assert.ok(sets.DEFAULT_OFFICES.every((o) => !o.role || o.role.length <= 32))
  assert.deepEqual(sets.DEFAULT_OFFICES.filter((o) => sets.HEAD_ROLES.includes(o.role)).map((o) => o.key), ['worshipful-master'], 'one head in the lodge starting set (bootstrap gives it head_marker)')
})

test('meetings.view and meetings.edit are permissions of a body, offered on the screens, and the Administrator has neither', () => {
  const m = run(`
    import * as m from './src/modules/offices/permissions.ts'
    console.log(JSON.stringify({ body: m.BODY_PERMISSIONS, planned: m.PLANNED_PERMISSIONS, admin: m.ADMINISTRATOR_PERMISSIONS, labels: Object.keys(m.LABELS) }))
  `)
  for (const permission of ['meetings.view', 'meetings.edit']) {
    assert.ok(m.body.includes(permission) && m.labels.includes(permission) && !m.planned.includes(permission) && !m.admin.includes(permission), permission)
  }
})
