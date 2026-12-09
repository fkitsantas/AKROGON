// The starting set of offices as the owner wrote it down (Rule 104(d) and (g) of the United Grand Lodge of England's Book of Constitutions, then two outside
// it), written out here by hand and not read from the code, so that a test fails when the code's list or its order drifts.
import { spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import path from 'node:path'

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
    await d.q(`insert into offices (id, name, description, created_at, seats, sort_order) values (?, ?, ?, ${d.ago(0)}, ?, ?)`, [id, o.name, o.description, o.seats, i + 1])
    for (const capacity of ['holder', 'deputy']) for (const permission of o[capacity]) await d.q('insert into office_permissions (id, office_id, capacity, permission) values (?, ?, ?, ?)', [randomUUID(), id, capacity, permission])
  }
}
