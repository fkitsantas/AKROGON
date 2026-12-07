import 'server-only'
import { createBackup, listBackups, openBackup } from '../../platform/backup'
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
