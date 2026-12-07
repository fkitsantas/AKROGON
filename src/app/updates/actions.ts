'use server'
import { refresh } from 'next/cache'
import { requireAccess } from '../../modules/pilot/access'
import { checkForUpdate, installUpdate } from '../../platform/updates'
import { explain } from './messages'

export type Result = { installing?: string; error?: string }
export async function checkNow(): Promise<void> {
  await requireAccess()
  await checkForUpdate()
  refresh()
}
export async function updateNow(_: Result, form: FormData): Promise<Result> {
  await requireAccess()
  const version = String(form.get('version') ?? '')
  try {
    await installUpdate(version, form.get('backedUp') === 'yes')
    return { installing: version }
  } catch (error) {
    const code = (error as { code?: string }).code ?? ''
    console.error('Update failed:', code || (error as Error).name)
    return { error: explain(code) }
  }
}
