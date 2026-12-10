// The Tasks tab of an office: add, tick, reopen and change tasks, split into overdue, to do and done.
// Display only: the actions check tasks.manage in this office. Tasks belong to the office and stay when the holder changes.

import { Dialog } from '../../../_ui/Dialog'
import { Field, Notice } from '../../../_ui/parts'
import type { TaskView } from '../../../../modules/tasks/service'
import { ActionForm, CancelForm } from '../forms'
import { dayIn } from '../../../../platform/zone'
import { day, daysFrom, plural } from '../words'
import { addTaskAction, completeTaskAction, editTaskAction, reopenTaskAction } from './actions'

// The tasks of one office: the part the lodge uses every week. Ticking says so in a message with Undo; the way back also stays on the page (Reopen, in Done).
// Without script every tick, edit and add is a plain form.
/** The Tasks tab of an office: add, tick, edit and reopen. Each action checks `tasks.manage` in this office (see offices/[id]/actions.ts). */
export function Tasks({ officeId, tasks, archived, dialog, here, now, zone }: { officeId: string; tasks: TaskView[]; archived: boolean; dialog?: string; here: (dialog: string) => string; now: Date; zone: string }) {
  const open = tasks.filter((t) => !t.done), done = tasks.filter((t) => t.done)
  const late = (t: TaskView) => !!t.dueAt && daysFrom(t.dueAt, now, zone) < 0
  const overdue = open.filter(late), rest = open.filter((t) => !late(t))
  const mine = <input type="hidden" name="office" value={officeId} />
  const due = (t: TaskView) => {
    if (!t.dueAt) return null
    const n = daysFrom(t.dueAt, now, zone)
    return n < 0 ? <span className="state late">Overdue by {plural(-n, 'day')}</span> : <span className="state">{n === 0 ? 'Due today' : `Due ${day(t.dueAt)}`}</span>
  }
  const task = (t: TaskView) => <li key={t.id} className={t.done ? 'of-task of-done' : 'of-task'}>
    {archived ? <span className="of-box" aria-hidden="true" /> : t.done
      ? <ActionForm action={reopenTaskAction} label={`Reopen: ${t.title}`} tone="plain" toastText={`Opened again: ${t.title}`}>{mine}<input type="hidden" name="task" value={t.id} /></ActionForm>
      : <ActionForm action={completeTaskAction} label={`Mark done: ${t.title}`} tone="of-tick" toastText={`Done: ${t.title}`} undo={{ action: reopenTaskAction, fields: { office: officeId, task: t.id } }}>{mine}<input type="hidden" name="task" value={t.id} /></ActionForm>}
    <span className="of-what">
      <strong>{t.title}</strong>
      {t.notes && <span className="quiet of-notes">{t.notes}</span>}
    </span>
    {t.done ? <span className="state ok">Done{t.completedAt ? ` on ${dayIn(t.completedAt, zone)}` : ''}</span> : due(t)}
    {!archived && <Dialog id={`task-${t.id}`} title="Change this task" opener={`Change ${t.title}`} open={dialog === `task-${t.id}`} href={here(`task-${t.id}`)}>
      <ActionForm action={editTaskAction} label={`Save: ${t.title}`} closes>
        {mine}<input type="hidden" name="task" value={t.id} /><input type="hidden" name="version" value={t.version} />
        <Field label="Title"><input name="title" defaultValue={t.title} required maxLength={200} data-first /></Field>
        <Field label="Notes"><textarea name="notes" rows={3} maxLength={2000} defaultValue={t.notes ?? ''} /></Field>
        <Field label="Due date (optional)"><input name="due" type="date" defaultValue={t.dueAt?.slice(0, 10) ?? ''} /></Field>
      </ActionForm>
      <CancelForm />
    </Dialog>}
  </li>
  return <section aria-labelledby="of-tasks" className="of-stack">
    <h2 id="of-tasks">Tasks</h2>
    {archived ? <Notice tone="warn" label="Archived.">This office is archived, so its tasks cannot be changed.</Notice> : <div className="of-quick sheet">
      <ActionForm action={addTaskAction} label="Add the task">
        {mine}
        <Field label="Add a task"><input name="title" required maxLength={200} autoComplete="off" placeholder="For example, send out the summons" /></Field>
        <details className="of-fold"><summary>Add a date or notes</summary>
          <Field label="Due date (optional)"><input name="due" type="date" /></Field>
          <Field label="Notes (optional)"><textarea name="notes" rows={3} maxLength={2000} /></Field>
        </details>
      </ActionForm>
    </div>}
    <p className="of-summary">{plural(open.length, 'task')} to do{overdue.length > 0 && <>, <b className="state late">{overdue.length} overdue</b></>}. {done.length > 0 && `${done.length} done.`}</p>
    {tasks.length === 0 && <p className="empty">No tasks yet. {archived ? '' : 'Add the first one, for example “Send out the summons”.'}</p>}
    {overdue.length > 0 && <section className="sheet" aria-labelledby="of-overdue"><h3 id="of-overdue" className="state late">Overdue</h3><ul className="of-tasks">{overdue.map(task)}</ul></section>}
    {rest.length > 0 && <section className="sheet" aria-labelledby="of-open"><h3 id="of-open">To do</h3><ul className="of-tasks">{rest.map(task)}</ul></section>}
    {done.length > 0 && <details className="of-fold sheet"><summary>Done ({done.length})</summary><ul className="of-tasks">{done.map(task)}</ul></details>}
  </section>
}
