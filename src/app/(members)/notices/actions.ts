'use server'
import { answering, type Answer } from '../../_ui/answer'
import { markAllRead, markNoticeRead, unreadCount } from '../../../modules/notices/service'

// A person's own notices only: the service names the signed-in person in every query. Reading is the person's own state, so it has no history entry.
// This is the one way to mark notices as read: Home and the Notices page both use these two.
export type Result = Answer

/** Marks one of the signed-in person's notices as read. Permission: the person's own (the service names them). Refusals show the service's words. */
export async function readAction(_: Result, form: FormData): Promise<Result> {
  return answering('Notices', {}, async () => { await markNoticeRead(form.get('notice')); return { ok: 'Marked as read.', unread: await unreadCount() } })
}
/** Marks all the person's notices as read. Permission: the person's own. The answer says whether anything was new. */
export async function readAllAction(): Promise<Result> {
  return answering('Notices', {}, async () => ({ ok: (await markAllRead()) ? 'Every notice is marked as read.' : 'There was nothing new.', unread: 0 }))
}
