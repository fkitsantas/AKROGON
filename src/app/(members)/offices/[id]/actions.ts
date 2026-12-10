// Server Actions for the tasks of one office. Thin: each passes the form to the tasks service, which checks tasks.manage in that office.

'use server'
import { answering } from '../../../_ui/answer'
import { addTask, completeTask, editTask, reopenTask } from '../../../../modules/tasks/service'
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

// `typed`: what the person wrote, said back after CHANGED because the form is emptied when the answer arrives and the new version of the task is
// drawn: nothing they typed is lost without their noticing.
const run = (work: () => Promise<Result>, typed?: () => string) => answering('Tasks', MESSAGES, work, (code) => (code === 'CHANGED' && typed ? ` What you wrote was: ${typed()}` : ''))
const field = (form: FormData, name: string) => form.get(name) ?? undefined

/** Adds a task to the office. Permission and refusals: addTask() (`tasks.manage` in that office). */
export async function addTaskAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await addTask(field(form, 'office'), { title: field(form, 'title'), notes: field(form, 'notes'), due: field(form, 'due') }); return { ok: 'The task was added.' } })
}
/** Marks a task done. Permission and refusals: completeTask() (`tasks.manage` in that office). */
export async function completeTaskAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await completeTask(field(form, 'office'), field(form, 'task')); return { ok: 'The task was marked done.' } })
}
/** Opens a done task again. Permission and refusals: reopenTask() (`tasks.manage` in that office). */
export async function reopenTaskAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => { await reopenTask(field(form, 'office'), field(form, 'task')); return { ok: 'The task was reopened.' } })
}
/** Saves a changed task. `version` refuses a save made on top of someone else's (CHANGED). Permission and refusals: editTask(). */
export async function editTaskAction(_: Result, form: FormData): Promise<Result> {
  return run(async () => {
    const saved = await editTask(field(form, 'office'), field(form, 'task'), { title: field(form, 'title'), notes: field(form, 'notes'), due: field(form, 'due'), version: field(form, 'version') })
    return { ok: saved === 'unchanged' ? 'Nothing was different, so nothing was changed.' : 'The task was saved.' }
  }, () => [field(form, 'title'), field(form, 'notes')].filter((v): v is string => typeof v === 'string' && !!v).map((v) => `“${v.slice(0, 2200)}”`).join(' and notes '))
}
