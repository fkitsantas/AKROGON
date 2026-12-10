import 'server-only'
import { pendingMigrations } from '../../platform/db'
import { applyDatabaseChanges } from '../../platform/migration'
import { checkForUpdate, currentVersion, installUpdate, lastCheck, newer, settings, updateState } from '../../platform/updates'
import { changeConfig } from '../../platform/setup'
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
  const names = await applyDatabaseChanges(actor)
  if (names.length) await record(actor, { action: 'database.applied', recordType: 'migration', recordId: names.at(-1)!, changes: { applied: { from: null, to: names } } })
  return names
}
// How many database changes wait, for the Updates page (for example after an older backup was restored). Only for those who may apply them.
export async function pendingCount(): Promise<number> {
  await requirePermission('database.apply')
  return (await pendingMigrations()).length
}

// The switch on the Updates page. Written to config.json with every other key kept, then recorded. Checked here, not only by the page.
// Switching it on lets the schedule apply database changes, which by hand needs `database.apply`: so the person needs both. Switching it off needs only `updates.manage`.
export async function setAutomatic(on: boolean) {
  const actor = await requirePermission('updates.manage')
  if (on) await requirePermission('database.apply')
  const before = !!settings().automatic
  changeConfig((raw) => { raw.updates = { ...(raw.updates as object | undefined), automatic: on } })
  if (before !== on) await record(actor, { action: 'update.automatic', recordType: 'settings', recordId: 'updates.automatic', changes: { automatic: { from: before, to: on } } })
}
