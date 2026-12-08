import 'server-only'
import { pendingMigrations } from '../../platform/db'
import { applyDatabaseChanges } from '../../platform/migration'
import { checkForUpdate, currentVersion, installUpdate, lastCheck, newer, settings, updateState } from '../../platform/updates'
import { requirePermission } from '../offices/guard'

// Each function checks permission itself: the page and the actions may all be reached directly.
export async function updatesView() {
  await requirePermission('updates.manage')
  return { settings: settings(), check: lastCheck(), state: updateState(), running: currentVersion(), newer }
}
export async function checkNow() {
  await requirePermission('updates.manage')
  return checkForUpdate()
}
export async function installNow(version: string) {
  await requirePermission('updates.manage')
  return installUpdate(version)
}
export async function applyNow(): Promise<string[]> {
  await requirePermission('database.apply')
  return applyDatabaseChanges()
}
// How many database changes wait, for the Updates page (for example after an older backup was restored). Only for those who may apply them.
export async function pendingCount(): Promise<number> {
  await requirePermission('database.apply')
  return (await pendingMigrations()).length
}
