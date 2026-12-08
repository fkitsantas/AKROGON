import 'server-only'
import { UPDATE_LIMIT_MS, createBackup, listBackups, openBackup } from '../../platform/backup'
import { pendingMigrations } from '../../platform/db'
import { change, readMaintenance, settle } from '../../platform/maintenance'
import { applyDatabaseChanges } from '../../platform/migration'
import { cancelUpdate as cancel, currentVersion } from '../../platform/updates'
import { requireMaintenanceAccess } from './access'

// Each function checks access itself: the page, the actions and the download route can all be reached directly.
export async function maintenanceView() {
  await requireMaintenanceAccess()
  const state = settle()
  if (!state) return null
  const backup = state.backup ? listBackups().find((file) => file.name === state.backup) ?? null : null
  // The database may be what is broken: the page works without it.
  const pending = await Promise.race([pendingMigrations().catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000))])
  return { state, backup, pending, version: currentVersion() }
}

export async function applyChanges() {
  await requireMaintenanceAccess()
  return applyDatabaseChanges()
}

// A new backup while waiting, for example when records changed after the first one was made.
export async function backupAgain() {
  await requireMaintenanceAccess()
  const state = settle()
  if (state?.state !== 'prepared') throw Object.assign(new Error('UNFINISHED'), { code: 'UNFINISHED' })
  change(state.id, { backup: await createBackup(UPDATE_LIMIT_MS) }, ['prepared'])
}

// Only the backup the file names: the page offers no other, and a stranger's name is not looked up.
export async function downloadPinnedBackup(name: string) {
  await requireMaintenanceAccess()
  const state = readMaintenance()
  return state?.backup && state.backup === name ? openBackup(name) : null
}

// Only before a migration has begun, when nothing in the database has changed: the previous release is put back.
export async function cancelUpdate() {
  await requireMaintenanceAccess()
  await cancel()
}
