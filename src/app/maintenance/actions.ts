'use server'
import { cookies } from 'next/headers'
import { refresh } from 'next/cache'
import { COOKIE, SESSION_SECONDS, startSession } from '../../modules/maintenance/access'
import { applyChanges, backupAgain, cancelUpdate, restoreFresh, restorePinned, startAgain } from '../../modules/maintenance/service'
import { explain } from './messages'

export type Result = { error?: string }

// A wrong code gives no hint. It has 128 bits, so there is nothing to count or lock.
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
export async function apply(): Promise<Result> { return attempt(applyChanges) }
export async function newBackup(): Promise<Result> { return attempt(backupAgain) }
export async function cancel(): Promise<Result> { return attempt(cancelUpdate) }
export async function restore(): Promise<Result> { return attempt(restorePinned) }
export async function startOverAction(): Promise<Result> { return attempt(startAgain) }
export async function restoreFreshAction(): Promise<Result> { return attempt(restoreFresh) }
