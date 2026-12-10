'use server'
// Server Actions of the Backups page. They stay thin: makeBackup and restoreBackup check the permission (`backups.manage`, `backups.restore`) and write the audit entry themselves.
// A FORBIDDEN is thrown on, not turned into words; any other failure is logged by its code only and answered in plain words.
import { cookies } from 'next/headers'
import { refresh } from 'next/cache'
import { COOKIE, SESSION_SECONDS } from '../../../modules/maintenance/access'
import { makeBackup, restoreBackup } from '../../../modules/pilot/backups'
import { readMaintenance } from '../../../platform/maintenance'
import { explain as explainRestore } from '../../maintenance/messages'
import { explain } from './messages'

export type Result = { made?: string; error?: string }
/** Makes a backup and checks it. Permission: `backups.manage`, checked by makeBackup(). Refusals come back as words (see messages.ts). */
export async function backupNow(): Promise<Result> {
  try {
    const made = await makeBackup()
    refresh()
    return { made }
  } catch (error) {
    const code = (error as { code?: string }).code ?? ''
    if ((error as Error).message === 'FORBIDDEN') throw error
    console.error('Backup failed:', code || (error as Error).name)
    return { error: explain(code) }
  }
}

export type RestoreResult = { done?: string; fresh?: string; error?: string; closed?: boolean }
// No redirect (it can leak the session cookie on shared hosts): the answer says where to go, and the closed site's page is /maintenance.
/**
 * Puts a chosen backup back (`file` and the typed `confirm` word). Permission: `backups.restore`, checked by restoreBackup(). Refusals come back as words;
 * the closed site is shown on /maintenance, where the maintenance cookie is set for this browser only when this call closed it.
 */
export async function restoreNow(_: RestoreResult, form: FormData): Promise<RestoreResult> {
  const file = String(form.get('file') ?? '')
  try {
    const { fresh } = await restoreBackup(file, String(form.get('confirm') ?? ''))
    // No refresh: the restore ended this person's own session, so the page would only turn into a sign-in prompt and lose what the form says.
    return { done: file, fresh }
  } catch (error) {
    if ((error as Error).message === 'FORBIDDEN') throw error
    const raw = (error as { code?: string }).code ?? ''
    const code = raw === 'ENOSPC' || raw === 'EDQUOT' ? 'DISK_FULL' : raw
    console.error('Restore failed:', code || (error as Error).name)
    const attempt = (error as { attempt?: string }).attempt
    const closed = !!attempt && readMaintenance()?.id === attempt // only this call's own marker: the site is closed because of what this person started
    if (closed) { // only if this call's own restore is what closed the site: then the maintenance page is where the result is
      const session = (error as { maintenanceSession?: string | null }).maintenanceSession
      if (session) (await cookies()).set(COOKIE, session, { httpOnly: true, secure: true, sameSite: 'strict', path: '/maintenance', maxAge: SESSION_SECONDS })
    }
    refresh()
    return { error: explainRestore(code), fresh: (error as { fresh?: string }).fresh, closed }
  }
}
