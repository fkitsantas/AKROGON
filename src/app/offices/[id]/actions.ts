'use server'
import { refresh } from 'next/cache'
import { addTask, completeTask, editTask, reopenTask } from '../../../modules/tasks/service'
import type { Result } from '../actions'

// The tasks of one office. Each action only passes the form on: the service checks tasks.manage in that office itself. No redirect(): the page that
// comes back shows the answer. Nothing here is closed over.
const MESSAGES: Record<string, string> = {
  FORBIDDEN: 'You may not do this. Only a holder whose office allows tasks may change them.',
  NOT_FOUND: 'That task does not exist in this office.',
  BAD_INPUT: 'Please check what you entered. A title is needed (at most 200 characters), notes are at most 2000 characters, and a due date is a real date.',
  ARCHIVED: 'This office is archived, so its tasks cannot be changed.',
  TOO_MANY: 'This office already has 500 open tasks. Finish some before adding more.',
  CHANGED: 'Someone else changed this task at the same moment, so nothing was changed. Look at the list as it is now and try again.',
}

async function run(work: () => Promise<Result>): Promise<Result> {
  try {
    const result = await work()
    refresh()
    return result
  } catch (error) {
    const code = (error as { code?: string }).code ?? (error as Error).message
    if (!(code in MESSAGES)) console.error('Tasks failed:', (error as { code?: string }).code ?? (error as Error).name)
    return { error: MESSAGES[code] ?? 'That could not be done. Nothing was changed. Please try again.' }
  }
}
const field = (form: FormData, name: string) => form.get(name) ?? undefined

export async function addTaskAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await addTask(field(form, 'office'), { title: field(form, 'title'), notes: field(form, 'notes'), due: field(form, 'due') }); return { ok: 'The task was added.' } })
}
export async function completeTaskAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await completeTask(field(form, 'office'), field(form, 'task')); return { ok: 'The task was marked done.' } })
}
export async function reopenTaskAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await reopenTask(field(form, 'office'), field(form, 'task')); return { ok: 'The task was reopened.' } })
}
export async function editTaskAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => {
    const saved = await editTask(field(form, 'office'), field(form, 'task'), { title: field(form, 'title'), notes: field(form, 'notes'), due: field(form, 'due'), version: field(form, 'version') })
    return { ok: saved === 'unchanged' ? 'Nothing was different, so nothing was changed.' : 'The task was saved.' }
  })
}
