import 'server-only'
import { pendingMigrations } from '../../platform/db'
import { applyDatabaseChanges } from '../../platform/migration'
import { checkForUpdate, currentVersion, installUpdate, lastCheck, newer, settings, updateState } from '../../platform/updates'
import { record } from '../audit/service'
import { requirePermission } from '../offices/guard'

// Each function checks permission itself: the page and the actions may all be reached directly.
export async function updatesView() {
  await requirePermission('updates.manage')
  return { settings: settings(), check: lastCheck(), state: updateState(), running: currentVersion(), newer }
}
/**
 * Checks akrogon.org for a newer release. Needs updates.manage.
 */
export async function checkNow() {
  await requirePermission('updates.manage')
  return checkForUpdate()
}
/**
 * Installs a release. Needs updates.manage. Records update.started afterwards, with result "started".
 */
export async function installNow(version: string) {
  const actor = await requirePermission('updates.manage')
  await installUpdate(version)
  // Said as it is at this moment: the new release has been put in place and the host asked to start it. The launcher may still take it back.
  await record(actor, { action: 'update.started', recordType: 'release', recordId: version, result: 'started' })
}
/**
 * Applies waiting database changes. Needs database.apply. Records database.applied afterwards. Returns the names applied.
 */
export async function applyNow(): Promise<string[]> {
  const actor = await requirePermission('database.apply')
  const names = await applyDatabaseChanges()
  if (names.length) await record(actor, { action: 'database.applied', recordType: 'migration', recordId: names.at(-1)!, changes: { applied: { from: null, to: names } } })
  return names
}
// How many database changes wait, for the Updates page (for example after an older backup was restored). Only for those who may apply them.
export async function pendingCount(): Promise<number> {
  await requirePermission('database.apply')
  return (await pendingMigrations()).length
}
