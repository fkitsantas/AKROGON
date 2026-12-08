import 'server-only'
import { createBackup, listBackups, openBackup } from '../../platform/backup'
import { lastRestore, restoreChosen } from '../../platform/recovery'
import { record } from '../audit/service'
import { requirePermission } from '../offices/guard'
import { maintenanceSessionFor } from '../maintenance/access'

// Each function checks access itself: the page, the action and the download route may all be reached directly.
export async function makeBackup() {
  const actor = await requirePermission('backups.manage')
  const name = await createBackup()
  await record(actor, { action: 'backup.created', recordType: 'backup', recordId: name })
  return name
}
export async function backups() {
  await requirePermission('backups.manage')
  return listBackups()
}
// The entry comes first and is not optional: if it cannot be written, no byte is sent (the file is closed again). Nothing is written for a name that is not there.
export async function downloadBackup(name: string) {
  const actor = await requirePermission('backups.manage')
  const file = openBackup(name)
  if (!file) return null
  try { await record(actor, { action: 'backup.downloaded', recordType: 'backup', recordId: name }) } catch (error) { file.stream.destroy(); throw error }
  return file
}

export const CONFIRM_WORD = 'RESTORE'
// The person types the word as a second step. The name is looked up among our own files (restoreChosen), never used as a path.
export async function restoreBackup(name: string, word: string) {
  // Checked before the restore starts, because while it runs (and after) the sign-in tables are being replaced and cannot answer.
  const actor = await requirePermission('backups.restore')
  if (word.trim().toUpperCase() !== CONFIRM_WORD) throw Object.assign(new Error('BAD_CONFIRM'), { code: 'BAD_CONFIRM' })
  try { return await restoreChosen(name, actor) } catch (error) {
    // The person is allowed, and the page they are on is closed to them if their own restore closed the site: the maintenance session
    // is made here, for this attempt only, and never from a check made after the restore began.
    const attempt = (error as { attempt?: string }).attempt
    if (attempt) (error as { maintenanceSession?: string | null }).maintenanceSession = maintenanceSessionFor(attempt)
    throw error
  }
}
export async function lastRestoreResult() {
  await requirePermission('backups.manage')
  return lastRestore()
}
