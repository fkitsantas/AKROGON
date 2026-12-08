'use server'
import { refresh } from 'next/cache'
import { markAllRead, markNoticeRead } from '../../modules/notices/service'

// A person's own notices only: the service names the signed-in person in every query. Reading is the person's own state, so it has no history entry.
export type Result = { ok?: string; error?: string }
const FAILED = 'That could not be done. Nothing was changed. Please try again.'

export async function readAction(_: Result, form: FormData): Promise<Result> {
  try {
    await markNoticeRead(form.get('notice'))
    refresh()
    return { ok: 'Marked as read.' }
  } catch (error) { console.error('Notices failed:', (error as { code?: string }).code ?? (error as Error).name); return { error: FAILED } }
}
export async function readAllAction(): Promise<Result> {
  try {
    const n = await markAllRead()
    refresh()
    return { ok: n ? 'Every notice is marked as read.' : 'There was nothing new.' }
  } catch (error) { console.error('Notices failed:', (error as { code?: string }).code ?? (error as Error).name); return { error: FAILED } }
}
