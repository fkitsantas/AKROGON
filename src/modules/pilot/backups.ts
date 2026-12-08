import 'server-only'
import { createBackup, listBackups, openBackup } from '../../platform/backup'
import { lastRestore, restoreChosen } from '../../platform/recovery'
import { requireAccess } from './access'

// Each function checks access itself: the page, the action and the download route may all be reached directly.
export async function makeBackup() {
  await requireAccess()
  return createBackup()
}
export async function backups() {
  await requireAccess()
  return listBackups()
}
export async function downloadBackup(name: string) {
  await requireAccess()
  return openBackup(name)
}

export const CONFIRM_WORD = 'RESTORE'
// The person types the word as a second step. The name is looked up among our own files (restoreChosen), never used as a path.
export async function restoreBackup(name: string, word: string) {
  await requireAccess()
  if (word.trim().toUpperCase() !== CONFIRM_WORD) throw Object.assign(new Error('BAD_CONFIRM'), { code: 'BAD_CONFIRM' })
  return restoreChosen(name)
}
export async function lastRestoreResult() {
  await requireAccess()
  return lastRestore()
}
