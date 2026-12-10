'use server'
// Server Actions of the Updates page. They stay thin: the updates service checks `updates.manage` (`database.apply` for the database changes) itself. A FORBIDDEN is thrown on;
// any other failure is logged by its code only and answered in plain words.
import { refresh } from 'next/cache'
import { applyNow, checkNow as check, installNow, setAutomatic } from '../../../modules/updates/service'
import { explain, explainApply } from './messages'

// A form with a button that says what to do next: no script needed, and no redirect.
export async function switchAutomatic(form: FormData): Promise<void> {
  const value = form.get('automatic')
  if (value !== 'on' && value !== 'off') throw new Error('BAD_INPUT')
  await setAutomatic(value === 'on')
  refresh()
}

export type Result = { installing?: string; error?: string }
/** Asks the download site whether a newer version exists. */
export async function checkNow(): Promise<void> {
  await check()
  refresh()
}
/** Downloads and installs `version` (checked against the signature by the service). The app restarts on the next request. */
export async function updateNow(_: Result, form: FormData): Promise<Result> {
  const version = String(form.get('version') ?? '')
  try {
    await installNow(version)
    return { installing: version }
  } catch (error) {
    if ((error as Error).message === 'FORBIDDEN') throw error
    const code = (error as { code?: string }).code ?? ''
    console.error('Update failed:', code || (error as Error).name)
    return { error: explain(code) }
  }
}

export type Applied = { done?: boolean; error?: string }
// Database changes waiting after an older backup was restored, or a copy was uploaded over a newer database: applied here by the Administrator alone.
export async function applyChanges(): Promise<Applied> {
  try {
    await applyNow()
    refresh()
    return { done: true }
  } catch (error) {
    if ((error as Error).message === 'FORBIDDEN') throw error
    const code = (error as { code?: string }).code ?? ''
    console.error('Applying database changes failed:', /^[A-Za-z0-9_]{1,32}$/.test(code) ? code : (error as Error).name)
    return { error: explainApply(code) }
  }
}
