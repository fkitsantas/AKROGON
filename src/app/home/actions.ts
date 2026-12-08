'use server'
import { refresh } from 'next/cache'
import { answering, type Answer } from '../_ui/answer'
import { markAllRead } from '../../modules/notices/service'
import { completeTask, reopenTask } from '../../modules/tasks/service'

// What the person does on Home. Each action only passes the form on: the service checks the right itself (tasks.manage in THAT office, or the person's own
// session for notices). No redirect(): the page is drawn again with `refresh()`, and the answer is returned for the page to say.
const MESSAGES: Record<string, string> = {
  FORBIDDEN: 'You may not change the tasks of this office.',
  NOT_FOUND: 'That task is no longer there.',
  ARCHIVED: 'This office is archived, so its tasks cannot be changed.',
  CHANGED: 'Someone else changed this task at the same moment, so nothing was changed. The list is now as it is.',
}
const field = (form: FormData, name: string) => { const value = form.get(name); return typeof value === 'string' ? value : '' }

const change = (work: () => Promise<unknown>, ok: string): Promise<Answer> => answering('Tasks on Home', MESSAGES, async () => { await work(); return { ok } })
export const completeAction = async (form: FormData): Promise<Answer> => change(() => completeTask(field(form, 'office'), field(form, 'task')), 'The task was marked done.')
export const reopenAction = async (form: FormData): Promise<Answer> => change(() => reopenTask(field(form, 'office'), field(form, 'task')), 'The task is open again.')
export async function readAction(): Promise<Answer> {
  try { await markAllRead(); refresh(); return { ok: 'Marked as read.' } } catch { return { error: 'That could not be done. Please try again.' } }
}
