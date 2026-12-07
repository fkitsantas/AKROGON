'use server'
import { refresh } from 'next/cache'
import { makeBackup } from '../../modules/pilot/backups'
import { explain } from './messages'

export type Result = { made?: string; error?: string }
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
