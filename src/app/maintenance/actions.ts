'use server'
// Server Actions of the maintenance page, reached while the site is closed. Each service function checks the maintenance code's session itself (cookie Path /maintenance).
// A FORBIDDEN is thrown on; any other failure is logged by its code only and answered in plain words.
import { cookies } from 'next/headers'
import { refresh } from 'next/cache'
import { COOKIE, SESSION_SECONDS, startSession } from '../../modules/maintenance/access'
import { applyChanges, backupAgain, cancelUpdate, restoreFresh, restorePinned, startAgain } from '../../modules/maintenance/service'
import { explain } from './messages'

export type Result = { error?: string }

// A wrong code gives no hint. It has 128 bits, so there is nothing to count or lock.
/** Opens the maintenance session when the code matches. A wrong code gets the same words every time. */
export async function signIn(_: Result, form: FormData): Promise<Result> {
  const session = startSession(String(form.get('code') ?? ''))
  if (!session) return { error: 'That code is not right. Check it again against the code in the file under “Where is the code?”. Capital or small letters, and spaces, do not matter.' }
  ;(await cookies()).set(COOKIE, session, { httpOnly: true, secure: true, sameSite: 'strict', path: '/maintenance', maxAge: SESSION_SECONDS })
  refresh()
  return {}
}

async function attempt(work: () => Promise<unknown>): Promise<Result> {
  try { await work() } catch (error) {
    if ((error as Error).message === 'FORBIDDEN') throw error
    const raw = (error as { code?: string }).code ?? ''
    const code = raw === 'ENOSPC' || raw === 'EDQUOT' ? 'DISK_FULL' : raw
    console.error('Maintenance action failed:', code || (error as Error).name)
    refresh()
    return { error: explain(code) }
  }
  refresh()
  return {}
}
/** Applies the waiting database changes (after the backup made for this update). */
export async function apply(): Promise<Result> { return attempt(applyChanges) }
/** Makes a new backup before the changes are applied. */
export async function newBackup(): Promise<Result> { return attempt(backupAgain) }
/** Undoes the update before any database change was made. */
export async function cancel(): Promise<Result> { return attempt(cancelUpdate) }
/** Restores the backup that this update made (the one the maintenance file names). */
export async function restore(): Promise<Result> { return attempt(restorePinned) }
/** Removes the Akrogon tables of a first installation that had nothing in it, so setup can start again. */
export async function startOverAction(): Promise<Result> { return attempt(startAgain) }
/** Restores the backup made just before a restore, instead of the chosen one. */
export async function restoreFreshAction(): Promise<Result> { return attempt(restoreFresh) }
