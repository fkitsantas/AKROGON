// Members (issue 94, step P1) without a database: who holds the permissions, and that the Administrator office holds neither. The code is read as it is in src/
// (Node strips the types), in a process of its own so that this works on Node 22.17 as well.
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
const m = run(`
  import * as p from './src/modules/offices/permissions.ts'
  import { menuFor, ITEMS } from './src/modules/offices/menu.ts'
  const sh = await import('./src/modules/members/shared.ts')
  const holders = (permission) => p.DEFAULT_OFFICES.filter((o) => o.holder.includes(permission)).map((o) => o.name)
  console.log(JSON.stringify({
    body: p.BODY_PERMISSIONS, admin: p.ADMINISTRATOR_PERMISSIONS, notForAdmin: p.NOT_FOR_ADMINISTRATOR, fixed: p.fixedPermissions(p.ADMIN_OFFICE_ID, 'holder'), labels: Object.keys(p.LABELS), planned: p.PLANNED_PERMISSIONS,
    view: holders('members.view'), create: holders('members.create'), status: holders('members.status'),
    moves: sh.MOVES, reasons: sh.REASONS, statuses: sh.STATUSES,
    deputies: p.DEFAULT_OFFICES.flatMap((o) => o.deputy),
    menuWith: menuFor([['members.view']], true).links.map((l) => l.href), menuWithout: menuFor([['tasks.manage']], true).links.map((l) => l.href),
    adminHeld: [...p.heldIn([{ body: 'installation', permissions: p.ADMINISTRATOR_PERMISSIONS }], 'lodge', ['lodge', 'chapter'])],
  }))
`)

test('members.view and members.create are permissions of a body, with words, and no longer only planned', () => {
  for (const name of ['members.view', 'members.create', 'members.status', 'members.invite', 'members.delete']) { assert.ok(m.body.includes(name)); assert.ok(m.labels.includes(name)) }
  assert.ok(!m.planned.includes('members.view'))
})

test('the Administrator office holds no member permission, fixed or declared: the office is for the website', () => {
  assert.deepEqual(m.admin.filter((x) => x.startsWith('members.')), [])
  assert.deepEqual(m.fixed.filter((x) => x.startsWith('members.')), [])
  assert.deepEqual(m.adminHeld.filter((x) => x.startsWith('members.')), [])
  assert.deepEqual([...m.notForAdmin].sort(), ['candidates.manage', 'clearance.manage', 'clearance.state', 'files.manage', 'levels.set', 'mailbox.draft', 'mailbox.manage', 'mailbox.send', 'mailbox.view', 'meetings.attend', 'meetings.door', 'meetings.edit', 'meetings.summon', 'meetings.view', 'members.contact.view', 'members.create', 'members.delete', 'members.invite', 'members.status', 'members.view', 'minutes.manage'])
})

test('the lodge\'s starting offices: the Master sees the members; the Secretary and the Membership Officer see and add them; no other office, and no deputy', () => {
  assert.deepEqual(m.view.sort(), ['Membership Officer', 'Secretary', 'Worshipful Master'])
  assert.deepEqual(m.create.sort(), ['Membership Officer', 'Secretary'])
  assert.deepEqual(m.deputies, [])
})

test('the Members link is in the menu for members.view and for nobody else', () => {
  assert.ok(m.menuWith.includes('/members'))
  assert.ok(!m.menuWithout.includes('/members'))
})

test('members.status is held by the Secretary alone: not the Membership Officer, not the Master, no deputy, and not the Administrator office', () => {
  assert.deepEqual(m.status, ['Secretary'])
})

test('every status has a row of moves, a deceased member goes nowhere, and every move is to a status that exists', () => {
  assert.deepEqual(Object.keys(m.moves).sort(), [...m.statuses].sort())
  assert.deepEqual(m.moves.deceased, [])
  for (const [from, to] of Object.entries(m.moves)) for (const t of to) { assert.ok(m.statuses.includes(t)); assert.notEqual(t, from) }
  assert.ok(m.moves.resigned.includes('active') && m.moves.excluded.includes('active'), 'an ended membership may come back')
})

test('the reasons are a short list of codes', () => {
  assert.ok(m.reasons.every((r) => /^[a-z_]+$/.test(r) && r.length <= 24))
})
