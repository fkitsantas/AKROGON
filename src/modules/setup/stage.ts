import 'server-only'
import { entityManager } from '../../platform/db'
import { existingTables } from '../../platform/db/created'
import { applied, releaseMigrations, tableExists } from '../../platform/db/restore'
import { markSetupDone, setupDone, setupMode } from '../../platform/setup'
import { LodgeSettings } from '../lodge/entities'
import { OfficeAssignment } from '../offices/entities'
import { ADMIN_OFFICE_ID } from '../offices/permissions'

// Where the installation stands. Derived every time from the files and the database, never stored:
//   config         no settings yet (setup mode)
//   tables         settings, and a database with none of Akrogon's tables
//   bodies         tables made, no body of the installation answered yet (lodge, chapter or both), and nobody has ever held the Administrator office
//   administrator  a body is answered, and nobody has ever held the Administrator office
//   closed         somebody has held it, active or ended: setup is over for good (a 404)
//   blocked        anything else, including every error and a database whose tables and migrations table disagree (also a 404)
// Only `config`, `tables`, `bodies` and `administrator` are open. A failure never means open.
export type Stage = 'config' | 'tables' | 'bodies' | 'administrator' | 'closed' | 'blocked'
/**
 * True for the stages where setup screens may be used.
 */
export const isOpen = (stage: Stage) => stage === 'config' || stage === 'tables' || stage === 'bodies' || stage === 'administrator'

/**
 * Works out the stage from files and database. Needs no permission. Any error gives blocked, never open.
 */
export async function stage(): Promise<Stage> {
  if (setupDone()) return 'closed' // the marker decides without the database: an emptied database or an older backup does not reopen setup
  if (setupMode()) return 'config'
  try {
    const done = await applied()
    const release = await releaseMigrations()
    if (!done.length) return (await existingTables()).length ? 'blocked' : 'tables'
    if (done.length !== release.length || release.some((name) => !done.includes(name))) return 'blocked' // some applied, or newer than this release
    if (!(await tableExists('office_assignments'))) return 'blocked'
    const em = await entityManager()
    // A copy with settings rows (set up by hand, or answered already) is not asked. Chapter-only answers write a closed row for the lodge, so a row always exists after the question.
    if ((await em.count(OfficeAssignment, { officeId: ADMIN_OFFICE_ID })) === 0) return (await em.count(LodgeSettings)) === 0 ? 'bodies' : 'administrator'
    try { markSetupDone() } catch { /* the database still says closed */ }
    return 'closed'
  } catch (error) {
    console.error('Setup check failed:', (error as { code?: string }).code ?? (error as Error).name)
    return 'blocked'
  }
}
