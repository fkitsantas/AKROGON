'use server'
import { answering, type Answer } from '../_ui/answer'
import { markAllRead, markNoticeRead } from '../../modules/notices/service'

// A person's own notices only: the service names the signed-in person in every query. Reading is the person's own state, so it has no history entry.
// This is the one way to mark notices as read: Home and the Notices page both use these two.
export type Result = Answer

export const readAction = (_: Result, form: FormData): Promise<Result> =>
  answering('Notices', {}, async () => { await markNoticeRead(form.get('notice')); return { ok: 'Marked as read.' } })
export const readAllAction = (): Promise<Result> =>
  answering('Notices', {}, async () => ({ ok: (await markAllRead()) ? 'Every notice is marked as read.' : 'There was nothing new.' }))
