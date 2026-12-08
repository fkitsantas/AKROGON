import 'server-only'
import { entityManager } from '../../platform/db'
import { existingTables } from '../../platform/db/created'
import { applied, releaseMigrations, tableExists } from '../../platform/db/restore'
import { markSetupDone, setupDone, setupMode } from '../../platform/setup'
import { OfficeAssignment } from '../offices/entities'
import { ADMIN_OFFICE_ID } from '../offices/permissions'

// Where the installation stands. Derived every time from the files and the database, never stored:
//   config         no settings yet (setup mode)
//   tables         settings, and a database with none of Akrogon's tables
//   administrator  tables made, and nobody has ever held the Administrator office
//   closed         somebody has held it, active or ended: setup is over for good (a 404)
//   blocked        anything else, including every error and a database whose tables and migrations table disagree (also a 404)
// Only `config`, `tables` and `administrator` are open. A failure never means open.
export type Stage = 'config' | 'tables' | 'administrator' | 'closed' | 'blocked'
export const isOpen = (stage: Stage) => stage === 'config' || stage === 'tables' || stage === 'administrator'

export async function stage(): Promise<Stage> {
  if (setupDone()) return 'closed' // the marker decides without the database: an emptied database or an older backup does not reopen setup
  if (setupMode()) return 'config'
  try {
    const done = await applied()
    const release = await releaseMigrations()
    if (!done.length) return (await existingTables()).length ? 'blocked' : 'tables'
    if (done.length !== release.length || release.some((name) => !done.includes(name))) return 'blocked' // some applied, or newer than this release
    if (!(await tableExists('office_assignments'))) return 'blocked'
    if ((await (await entityManager()).count(OfficeAssignment, { officeId: ADMIN_OFFICE_ID })) === 0) return 'administrator'
    try { markSetupDone() } catch { /* the database still says closed */ }
    return 'closed'
  } catch (error) {
    console.error('Setup check failed:', (error as { code?: string }).code ?? (error as Error).name)
    return 'blocked'
  }
}
