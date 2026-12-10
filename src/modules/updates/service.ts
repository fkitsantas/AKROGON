import 'server-only'
import { pendingMigrations } from '../../platform/db'
import { applyDatabaseChanges } from '../../platform/migration'
import { checkForUpdate, currentVersion, installUpdate, lastCheck, newer, settings, updateState } from '../../platform/updates'
import { changeConfig } from '../../platform/setup'
import { record } from '../audit/service'
import { requirePermission } from '../offices/guard'

// Service for the Updates page (src/app/(members)/updates). Every function checks permission itself (`updates.manage`, or `database.apply`
// where the database changes are involved), because the page and the actions can each be reached directly. Records go in the audit log.
/** The Updates page's data: settings, the last check, the install state and the running version. Permission: `updates.manage`. */
export async function updatesView() {
  await requirePermission('updates.manage')
  return { settings: settings(), check: lastCheck(), state: updateState(), running: currentVersion(), newer }
}
/** Checks the release feed now and records the answer. Permission: `updates.manage`. Returns the check. */
export async function checkNow() {
  await requirePermission('updates.manage')
  return checkForUpdate()
}
/**
 * Installs `version` (the one the person was shown) and asks the host to start it; the database changes wait for Apply. Permission: `updates.manage`.
 * Refuses as installUpdate() does. Audits `update.started` once the release is in place.
 */
export async function installNow(version: string) {
  const actor = await requirePermission('updates.manage')
  await installUpdate(version)
  // Said as it is at this moment: the new release has been put in place and the host asked to start it. The launcher may still take it back.
  await record(actor, { action: 'update.started', recordType: 'release', recordId: version, result: 'started' })
}
/**
 * Applies the waiting database changes by hand (the Apply button). Permission: `database.apply`. Refuses as applyDatabaseChanges() does.
 * Audits `database.applied` with the names applied. Returns those names.
 */
export async function applyNow(): Promise<string[]> {
  const actor = await requirePermission('database.apply')
  const names = await applyDatabaseChanges(actor)
  if (names.length) await record(actor, { action: 'database.applied', recordType: 'migration', recordId: names.at(-1)!, changes: { applied: { from: null, to: names } } })
  return names
}
/** How many database changes wait. Permission: `database.apply`. */
export async function pendingCount(): Promise<number> {
  await requirePermission('database.apply')
  return (await pendingMigrations()).length
}

// Switching it on lets the schedule apply database changes, which by hand needs `database.apply`: so the person needs both. Switching it off needs only `updates.manage`.
/**
 * Turns automatic updates on or off in config.json (other keys kept) and audits a change. Permission: `updates.manage`; turning on also needs
 * `database.apply`, because the schedule then applies database changes itself.
 */
export async function setAutomatic(on: boolean) {
  const actor = await requirePermission('updates.manage')
  if (on) await requirePermission('database.apply')
  const before = !!settings().automatic
  changeConfig((raw) => { raw.updates = { ...(raw.updates as object | undefined), automatic: on } })
  if (before !== on) await record(actor, { action: 'update.automatic', recordType: 'settings', recordId: 'updates.automatic', changes: { automatic: { from: before, to: on } } })
}
