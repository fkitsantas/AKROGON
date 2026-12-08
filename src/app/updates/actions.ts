'use server'
import { refresh } from 'next/cache'
import { checkNow as check, installNow } from '../../modules/updates/service'
import { explain } from './messages'

export type Result = { installing?: string; error?: string }
export async function checkNow(): Promise<void> {
  await check()
  refresh()
}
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
