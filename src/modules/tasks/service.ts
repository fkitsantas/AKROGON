import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther, entityManager } from '../../platform/db'
import { audited, type Actor, type Entry } from '../audit/service'
import { Office, OfficeTask } from '../offices/entities'
import { forbidden, holdings, requirePermissionIn } from '../offices/guard'
import { OPEN_MAX, dueOf, notesOf, refuse, titleOf, uuid } from './schemas'

// Office tasks (docs/office-and-handover-model.md). A task belongs to the office, not to the person: when the holder changes, the same rows are there for
// the next one. Each function checks tasks.manage in THAT office itself (requirePermissionIn), and every change is made in one transaction with its
// history entry. The transaction starts by locking the office's row, so two people changing the tasks of one office are taken one after the other (on
// MariaDB and MySQL a plain read before the lock would fix what the transaction sees), and the right is looked at again after the lock: a holder who has just
// been replaced is refused. An archived office refuses every change.
// Two people editing one task: the form carries the version it was made from (the time of the last change). If the task has changed since, the second
// is told CHANGED and nothing is written, so nobody's change is lost without a word. Done and reopen name the state they expect, with the same effect.
// The history entry holds the kind of change, the task's id, and for an edit only the names of the fields: never the title or the notes, which can say
// anything (docs/security-model.md: no free text in the history). Who did it is the entry's actor, and createdBy, completedBy: they never change.
// Errors: FORBIDDEN, NOT_FOUND (also for a task of another office), BAD_INPUT, ARCHIVED, TOO_MANY, CHANGED (someone got there first).

type Officer = Actor & { id: string }
async function member(officeId: string): Promise<Officer> {
  const actor = await requirePermissionIn('tasks.manage', officeId)
  if (!actor.id) throw forbidden()
  return actor as Officer
}

async function mutate<T>(actor: Officer, officeId: string, work: (em: EntityManager) => Promise<{ result: T; entry: Entry }>): Promise<T> {
  try {
    return await audited(actor, async (em) => {
      const office = await em.findOne(Office, { id: officeId }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true }) // the first statement
      if (!office) throw refuse('NOT_FOUND')
      const stillHolds = (await holdings(em, actor.id, LockMode.PESSIMISTIC_READ)).some((h) => h.officeId === officeId && h.permissions.includes('tasks.manage'))
      if (!stillHolds) throw forbidden()
      if (office.archivedAt) throw refuse('ARCHIVED')
      return work(em)
    })
  } catch (error) {
    const { errno, code } = (error ?? {}) as { errno?: number; code?: string }
    if (changedByOther(error) || errno === 1213 || errno === 1205 || code === '40P01' || code === '55P03') throw refuse('CHANGED') // a deadlock or a lock wait that ran out
    throw error
  }
}

const find = async (em: EntityManager, officeId: string, id: string) => {
  const task = await em.findOne(OfficeTask, { id, officeId }, { refresh: true }) // the office is part of the question: another office's id is simply not found
  if (!task || (task.status !== 'open' && task.status !== 'done')) throw refuse('NOT_FOUND')
  return task
}
const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null)
const view = (t: OfficeTask) => ({
  id: t.id, title: t.title, notes: t.notes, dueAt: iso(t.dueAt), done: t.status === 'done', createdAt: t.createdAt.toISOString(), completedAt: iso(t.completedAt),
  version: t.updatedAt.toISOString(), // what an edit form sends back
})
/**
 * A task as a page sees it. `version` is what an edit form sends back.
 */
export type TaskView = ReturnType<typeof view>

// Open tasks first (the ones with a date, soonest first), then the latest 50 done. One query, so a task that changes meanwhile cannot appear twice:
// open sorts after done by name, so the order is turned round, and the limit (500 open at most, then 50) keeps every open task.
export async function listTasks(officeIdValue: unknown): Promise<TaskView[]> {
  const officeId = uuid(officeIdValue)
  await member(officeId)
  const em = await entityManager()
  const all = await em.find(OfficeTask, { officeId, status: { $in: ['open', 'done'] } }, { orderBy: [{ status: 'desc' }, { completedAt: 'desc' }, { id: 'asc' }], limit: OPEN_MAX + 50 })
  const due = (t: OfficeTask) => t.dueAt?.getTime() ?? Infinity
  const open = all.filter((t) => t.status === 'open').sort((a, b) => due(a) - due(b) || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
  return [...open, ...all.filter((t) => t.status === 'done').slice(0, 50)].map(view)
}

/**
 * Adds an open task. Needs tasks.manage in the office. Audit entry task.added. TOO_MANY at 500 open.
 */
export async function addTask(officeIdValue: unknown, input: Record<string, unknown>): Promise<{ id: string }> {
  const officeId = uuid(officeIdValue)
  const actor = await member(officeId)
  const title = titleOf(input.title), notes = notesOf(input.notes), dueAt = dueOf(input.due)
  return mutate(actor, officeId, async (em) => {
    if ((await em.count(OfficeTask, { officeId, status: 'open' })) >= OPEN_MAX) throw refuse('TOO_MANY')
    const task = em.create(OfficeTask, { officeId, title, notes, dueAt, status: 'open', createdBy: actor.id, createdByOffice: officeId })
    await em.flush()
    return { result: { id: task.id }, entry: { action: 'task.added', recordType: 'office_task', recordId: task.id, officeId } }
  })
}

/**
 * Marks a task done. Needs tasks.manage. Audit entry task.completed. CHANGED if it was not open.
 */
export async function completeTask(officeIdValue: unknown, taskId: unknown): Promise<'saved'> {
  const officeId = uuid(officeIdValue), id = uuid(taskId)
  const actor = await member(officeId)
  return mutate(actor, officeId, async (em) => {
    const task = await find(em, officeId, id)
    if (task.status !== 'open') throw refuse('CHANGED') // someone else marked it done first
    task.status = 'done'
    task.completedBy = actor.id
    task.completedAt = new Date()
    await em.flush()
    return { result: 'saved' as const, entry: { action: 'task.completed', recordType: 'office_task', recordId: id, officeId, changes: { status: { from: 'open', to: 'done' } } } }
  })
}

/**
 * Reopens a done task. Needs tasks.manage. Audit entry task.reopened. CHANGED if it was not done.
 */
export async function reopenTask(officeIdValue: unknown, taskId: unknown): Promise<'saved'> {
  const officeId = uuid(officeIdValue), id = uuid(taskId)
  const actor = await member(officeId)
  return mutate(actor, officeId, async (em) => {
    const task = await find(em, officeId, id)
    if (task.status !== 'done') throw refuse('CHANGED')
    task.status = 'open'
    task.completedBy = null
    task.completedAt = null
    await em.flush()
    return { result: 'saved' as const, entry: { action: 'task.reopened', recordType: 'office_task', recordId: id, officeId, changes: { status: { from: 'done', to: 'open' } } } }
  })
}

// `version` is the one the form was made from (see view()). Nothing different: 'unchanged', and nothing is written.
export async function editTask(officeIdValue: unknown, taskId: unknown, input: Record<string, unknown>): Promise<'saved' | 'unchanged'> {
  const officeId = uuid(officeIdValue), id = uuid(taskId)
  const actor = await member(officeId)
  const title = titleOf(input.title), notes = notesOf(input.notes), dueAt = dueOf(input.due)
  if (typeof input.version !== 'string') throw refuse('BAD_INPUT')
  const version = input.version
  try {
    return await mutate(actor, officeId, async (em) => {
      const task = await find(em, officeId, id)
      if (task.updatedAt.toISOString() !== version) throw refuse('CHANGED')
      const fields = [title !== task.title && 'title', notes !== task.notes && 'notes', iso(dueAt) !== iso(task.dueAt) && 'due date'].filter(Boolean)
      if (!fields.length) throw refuse('UNCHANGED')
      Object.assign(task, { title, notes, dueAt })
      await em.flush()
      return { result: 'saved' as const, entry: { action: 'task.edited', recordType: 'office_task', recordId: id, officeId, changes: { fields: { from: null, to: fields.join(', ') } } } }
    })
  } catch (error) {
    if ((error as { code?: string }).code === 'UNCHANGED') return 'unchanged'
    throw error
  }
}
