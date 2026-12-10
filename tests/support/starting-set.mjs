// The starting set of offices as the owner wrote it down (Rule 104(d) and (g) of the United Grand Lodge of England's Book of Constitutions, then two outside
// it), written out here by hand and not read from the code, so that a test fails when the code's list or its order drifts.
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import path from 'node:path'

/** The 22 starting offices in the order the owner wrote them; the test compares this list with the code. */
export const STARTING_SET = [
  'Worshipful Master', 'Senior Warden', 'Junior Warden', 'Immediate Past Master', 'Chaplain', 'Treasurer', 'Secretary', 'Director of Ceremonies', 'Almoner', 'Charity Steward',
  'Membership Officer', 'Mentor', 'Senior Deacon', 'Junior Deacon', 'Assistant Director of Ceremonies', 'Organist', 'Assistant Secretary', 'Inner Guard', 'Steward', 'Tyler',
  'Royal Arch Representative', 'Lodge Preceptor',
]

// For a test whose database was made with the Administrator put in by hand: the offices that setup makes with the first Administrator, written as setup writes them
// (the list is read from the code; that it is the right list is tests/offices-defaults.test.mjs). Setup itself is tried in tests/setup-database.test.mjs.
export async function seedStartingSet(d) {
  const root = path.resolve(import.meta.dirname, '../..')
  const done = spawnSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--import', path.join(root, 'tests/support/ts-hooks.mjs'), '--input-type=module', '-e',
    `import { DEFAULT_OFFICES } from './src/modules/offices/permissions.ts'; console.log(JSON.stringify(DEFAULT_OFFICES))`], { cwd: root, encoding: 'utf8' })
  if (done.status !== 0) throw new Error(done.stderr)
  for (const [i, o] of JSON.parse(done.stdout).entries()) {
    const id = randomUUID()
    await d.q(`insert into offices (id, name, description, created_at, seats, sort_order, role, head_marker) values (?, ?, ?, ${d.ago(0)}, ?, ?, ?, ?)`, [id, o.name, o.description, o.seats, i + 1, o.role, ['master', 'first-principal'].includes(o.role) ? 1 : null])
    for (const capacity of ['holder', 'deputy']) for (const permission of o[capacity]) await d.q('insert into office_permissions (id, office_id, capacity, permission) values (?, ?, ?, ?)', [randomUUID(), id, capacity, permission])
  }
}

// What setup leaves in office_permissions, from the owner's list and not from the code: 75 rows, none for deputies, transfers.manage only for the Master, the calendar to see for every office and to edit for three,
// installation.elect for the Master and the Secretary, and the sets of the Secretary and the Assistant Secretary. `d` is a database of tests/support/sign-in.mjs.
export async function assertStartingPermissions(assert, d) {
  const rows = await d.q('select o.name, p.capacity, p.permission from office_permissions p join offices o on o.id = p.office_id')
  assert.equal(rows.length, 78, 'the Master 9, the Secretary 18, the Treasurer 3, the Membership Officer 6, the Mentor 3, the Director of Ceremonies 4, the Inner Guard and the Tyler 3, every other office 2')
  assert.equal(rows.filter((r) => r.capacity !== 'holder').length, 0, 'nobody has a deputy set')
  const of = (name) => rows.filter((r) => r.name === name).map((r) => r.permission).sort()
  assert.deepEqual(rows.filter((r) => r.permission === 'transfers.manage').map((r) => r.name), ['Worshipful Master'])
  assert.deepEqual(of('Worshipful Master'), ['installation.elect', 'levels.set', 'meetings.edit', 'meetings.view', 'members.view', 'offices.view', 'settings.view', 'tasks.manage', 'transfers.manage'])
  assert.deepEqual(of('Secretary'), ['candidates.manage', 'clearance.manage', 'files.manage', 'installation.elect', 'levels.set', 'meetings.attend', 'meetings.edit', 'meetings.summon', 'meetings.view', 'members.contact.view', 'members.create', 'members.delete', 'members.invite', 'members.status', 'members.view', 'minutes.manage', 'settings.view', 'tasks.manage'])
  assert.deepEqual(of('Treasurer'), ['clearance.state', 'meetings.view', 'tasks.manage'])
  assert.deepEqual(of('Membership Officer'), ['levels.set', 'meetings.view', 'members.create', 'members.invite', 'members.view', 'tasks.manage'])
  assert.deepEqual(rows.filter((r) => r.permission.startsWith('members.') || r.permission === 'levels.set').map((r) => `${r.name} ${r.permission}`).sort(), ['Membership Officer levels.set', 'Membership Officer members.create', 'Membership Officer members.invite', 'Membership Officer members.view', 'Secretary levels.set', 'Secretary members.contact.view', 'Secretary members.create', 'Secretary members.delete', 'Secretary members.invite', 'Secretary members.status', 'Secretary members.view', 'Worshipful Master levels.set', 'Worshipful Master members.view'], 'only the Master, the Secretary and the Membership Officer, never the Administrator')
  assert.deepEqual(of('Director of Ceremonies'), ['meetings.attend', 'meetings.edit', 'meetings.view', 'tasks.manage'])
  assert.deepEqual(of('Assistant Secretary'), ['meetings.view', 'tasks.manage'])
  assert.equal(rows.filter((r) => r.permission === 'meetings.view').length, 22, 'every office sees the calendar')
  assert.deepEqual(rows.filter((r) => r.permission === 'meetings.edit').map((r) => r.name).sort(), ['Director of Ceremonies', 'Secretary', 'Worshipful Master'])
  assert.deepEqual(rows.filter((r) => r.permission === 'meetings.summon').map((r) => r.name), ['Secretary'])
  assert.deepEqual(rows.filter((r) => r.permission === 'meetings.attend').map((r) => r.name).sort(), ['Director of Ceremonies', 'Secretary'])
  assert.deepEqual(rows.filter((r) => r.permission === 'meetings.door').map((r) => r.name).sort(), ['Inner Guard', 'Tyler'])
  assert.deepEqual(rows.filter((r) => r.permission === 'installation.elect').map((r) => r.name).sort(), ['Secretary', 'Worshipful Master'])
  assert.equal(rows.filter((r) => r.permission === 'tasks.manage').length, 22, 'every office has tasks.manage')
  assert.deepEqual([...new Set(rows.map((r) => r.permission))].sort(), ['candidates.manage', 'clearance.manage', 'clearance.state', 'files.manage', 'installation.elect', 'levels.set', 'meetings.attend', 'meetings.door', 'meetings.edit', 'meetings.summon', 'meetings.view', 'members.contact.view', 'members.create', 'members.delete', 'members.invite', 'members.status', 'members.view', 'minutes.manage', 'offices.view', 'settings.view', 'tasks.manage', 'transfers.manage'])
}
