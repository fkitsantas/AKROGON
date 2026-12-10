import 'server-only'
import { UPDATE_LIMIT_MS, createBackup, listBackups, openBackup } from '../../platform/backup'
import { pendingMigrations } from '../../platform/db'
import { change, pinned, settle, stale } from '../../platform/maintenance'
import { applyDatabaseChanges } from '../../platform/migration'
import { resume, startOver, restoreFreshBackup } from '../../platform/recovery'
import { cancelUpdate as cancel, currentVersion } from '../../platform/updates'
import { record } from '../audit/service'
import { maintenanceActor } from '../offices/guard'
import { maintenanceAllowed, requireMaintenanceAccess } from './access'

// Each function checks access itself (requireMaintenanceAccess: the maintenance code, not an office), because the page, the actions and the
// download route can all be reached directly. Nothing here is shown to a stranger; see src/modules/maintenance/access.ts.
/** The maintenance page's data, or null when the site is not in maintenance. Reads the marker and the backups' names; the database is optional. */
export async function maintenanceView() {
  await requireMaintenanceAccess()
  const state = settle()
  if (!state) return null
  const find = (name: string | null | undefined) => (name ? listBackups().find((file) => file.name === name) ?? null : null)
  const backup = find(state.backup)
  const fresh = find(state.restore?.fresh)
  // The database may be what is broken: the page works without it.
  const pending = await Promise.race([pendingMigrations().catch(() => null), new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000))])
  return { state, backup, fresh, chosen: find(state.restore?.chosen), pending, version: currentVersion() }
}

// What the maintenance page's own follower may know, and no more: the state it was drawn in, whether that run is alive, a count and a phase code.
// It reads the marker file only, never a table (they may be missing), and gives the same answer to a stranger as to a finished job: "look again".
export type MaintenanceProgress = { moved: boolean; state?: string; kind?: string; phase?: string | null; finished?: number }
export async function maintenanceProgress(at: string): Promise<MaintenanceProgress> {
  if (!(await maintenanceAllowed())) return { moved: true }
  const m = settle()
  const alive = m?.state === 'restoring' ? !!m.restore?.active && !stale(m) : !!m && !stale(m)
  if (!m || m.state !== at || !alive) return { moved: true }
  return { moved: false, state: m.state, kind: m.restore?.kind, phase: m.restore?.phase ?? null, finished: m.completed.length }
}

/** Applies the waiting database changes from the maintenance page. Access: the maintenance code. Audits `database.applied`; refusals as applyDatabaseChanges(). */
export async function applyChanges() {
  await requireMaintenanceAccess()
  const names = await applyDatabaseChanges(maintenanceActor)
  if (names.length) await record(maintenanceActor, { action: 'database.applied', recordType: 'migration', recordId: names.at(-1)!, changes: { applied: { from: null, to: names } } })
  return names
}

// A new backup while waiting, for example when records changed after the first one was made.
/** Makes a new backup while the site waits in `prepared`, and points the marker at it. Refuses UNFINISHED otherwise. Audits `backup.created`. */
export async function backupAgain() {
  await requireMaintenanceAccess()
  const state = settle()
  if (state?.state !== 'prepared') throw Object.assign(new Error('UNFINISHED'), { code: 'UNFINISHED' })
  const backup = await createBackup(UPDATE_LIMIT_MS)
  change(state.id, { backup }, ['prepared'])
  await record(maintenanceActor, { action: 'backup.created', recordType: 'backup', recordId: backup })
}

// Only the backups the file names: the page offers no other, and a stranger's name is not looked up.
/** Opens a backup the marker pins, or returns null. Access: the maintenance code. Audits `backup.downloaded` (see below). */
export async function downloadPinnedBackup(name: string) {
  await requireMaintenanceAccess()
  const file = pinned().includes(name) ? openBackup(name) : null
  if (!file) return null
  // Unlike /backups, a failure to write the entry does not stop the download (and neither does a database that does not answer, hence the
  // limit of 3 seconds): this page is where a person gets the backup out when the database may be the thing that is broken, and refusing it
  // would put the records at risk to protect the history. Not while a restore is running either: the tables are being replaced, and an
  // entry written between the drop and the load would make the load's own count of rows fail.
  if (settle()?.state !== 'restoring') {
    const written = record(maintenanceActor, { action: 'backup.downloaded', recordType: 'backup', recordId: name })
    await Promise.race([written, new Promise((resolve) => setTimeout(resolve, 3000))]).catch((error) => console.error('The download could not be recorded:', (error as { code?: string }).code ?? (error as Error).name))
    written.catch(() => {}) // a late failure is only the same story
  }
  return file
}

// The way out of `failed` (and "Run it again" for a restore that stopped). Never run by anything but a person pressing the button.
/** Restores the pinned backup (resume). Access: the maintenance code. Never run by the schedule or the visitors' requests. */
export async function restorePinned() {
  await requireMaintenanceAccess()
  await resume(maintenanceActor)
}
// A failed first installation, which has no backup.
/** Starts the first installation over: removes Akrogon's own tables. Access: the maintenance code. Only for a first installation with no backup. */
export async function startAgain() {
  await requireMaintenanceAccess()
  await startOver()
}
// After the restore of a chosen file failed: the backup made just before is restored instead.
/** Restores the backup made just before a restore (`fresh`). Access: the maintenance code. */
export async function restoreFresh() {
  await requireMaintenanceAccess()
  await restoreFreshBackup(maintenanceActor)
}

// Only before a migration has begun, when nothing in the database has changed: the previous release is put back.
/** Cancels a prepared update (cancelUpdate in platform/updates). Access: the maintenance code. */
export async function cancelUpdate() {
  await requireMaintenanceAccess()
  await cancel()
}
