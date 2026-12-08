import 'server-only'
import { entityManager } from '../../platform/db'
import { AuditEntry } from '../audit/entities'
import { User } from '../auth/entities'
import { currentPerson } from '../auth/session'
import { Office, OfficeAssignment, OfficeTransfer } from '../offices/entities'
import { forbidden, holdings } from '../offices/guard'
import { listTasks, type TaskView } from '../tasks/service'
import { refuse, uuid } from '../tasks/schemas'

// The reading side of an office's workspace page (/offices/[id]). Tasks and history belong to the office and stay when the holder changes.
// Who sees what, worked out from the person's active assignments on every call (a former holder is refused at once):
//  - the page itself: anyone with an active assignment in THIS office (holder or deputy), and anyone who holds offices.view (the administration page that
//    existed before) or audit.view (who may read every office's history anyway);
//  - the tasks: tasks.manage through this office (what the seat's set gives: a deputy has them only if the deputy's set says so), see requirePermissionIn;
//  - the history: the holder of this office, and audit.view (it names the people who held the office, so a deputy does not get it);
//  - holders' addresses and past handovers' addresses: the holder of this office and offices.manage (and transfers.manage once it exists).
// Errors: FORBIDDEN, NOT_FOUND, BAD_INPUT (a cursor that is not this office's).
export const HISTORY_PAGE = 20

// A position in one office's history. It names the office, and the query is always about the office asked for, so a cursor cannot lead anywhere else.
const encode = (officeId: string, entry: { createdAt: Date; id: string }) => Buffer.from(JSON.stringify([officeId, entry.createdAt.getTime(), entry.id])).toString('base64url')
function decode(officeId: string, cursor: string): { at: Date; id: string } {
  try {
    const [office, time, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as [unknown, unknown, unknown]
    if (office !== officeId || typeof time !== 'number' || !Number.isFinite(time) || typeof id !== 'string') throw new Error()
    return { at: new Date(time), id: uuid(id) }
  } catch { throw refuse('BAD_INPUT') }
}

export type Workspace = Awaited<ReturnType<typeof workspace>>

export async function workspace(officeIdValue: unknown, cursor?: unknown) {
  const person = await currentPerson()
  if (!person) throw forbidden()
  const officeId = uuid(officeIdValue)
  const em = await entityManager()
  const held = await holdings(em, person.id)
  const here = held.filter((h) => h.officeId === officeId)
  const everything = new Set<string>(held.flatMap((h) => h.permissions))
  if (!here.length && !everything.has('offices.view') && !everything.has('audit.view')) throw forbidden() // before anything is looked up: nobody learns which ids exist
  const office = await em.findOne(Office, { id: officeId })
  if (!office) throw refuse('NOT_FOUND')

  const holder = here.some((h) => h.capacity === 'holder')
  const can = {
    tasks: here.some((h) => h.permissions.includes('tasks.manage')),
    history: holder || everything.has('audit.view'),
    addresses: holder || everything.has('offices.manage') || everything.has('transfers.manage'),
    viewOffices: everything.has('offices.view'),
    manageOffices: everything.has('offices.manage'),
  }
  if (cursor !== undefined && cursor !== null && cursor !== '' && typeof cursor !== 'string') throw refuse('BAD_INPUT')

  const assignments = await em.find(OfficeAssignment, { officeId, activeMarker: 1, capacity: 'holder' }, { orderBy: { seat: 'asc' } })
  const open = await em.findOne(OfficeTransfer, { officeId, status: { $in: ['draft', 'awaiting_approval', 'invited', 'accepted', 'expired'] } }, { orderBy: { createdAt: 'desc' } })
  const finished = await em.find(OfficeTransfer, { officeId, status: 'completed' }, { orderBy: { completedAt: 'desc', id: 'asc' }, limit: 20 })

  // The addresses are looked up only for a viewer who may see them.
  const outgoing = finished.length && can.addresses ? await em.find(OfficeAssignment, { id: { $in: finished.map((t) => t.outgoingAssignmentId).filter((v): v is string => !!v) } }) : []
  const wanted = can.addresses ? [...assignments.map((a) => a.userId), ...outgoing.map((a) => a.userId)] : []
  const emails = new Map((wanted.length ? await em.find(User, { id: { $in: [...new Set(wanted)] } }) : []).map((u) => [u.id, u.email]))

  let history: { entries: { id: string; at: string; actor: string; office: string | null; action: string; recordType: string; changes: Record<string, { from: unknown; to: unknown }> | null }[]; next: string | null } | null = null
  if (can.history) {
    const after = cursor ? decode(officeId, cursor) : null
    const where = after ? { subjectOfficeId: officeId, $or: [{ createdAt: { $lt: after.at } }, { createdAt: after.at, id: { $lt: after.id } }] } : { subjectOfficeId: officeId }
    const rows = await em.find(AuditEntry, where, { orderBy: { createdAt: 'desc', id: 'desc' }, limit: HISTORY_PAGE + 1 })
    const page = rows.slice(0, HISTORY_PAGE)
    history = {
      entries: page.map((r) => ({ id: r.id, at: r.createdAt.toISOString(), actor: r.actorName, office: r.officeName ?? null, action: r.action, recordType: r.recordType, changes: r.changes ?? null })),
      next: rows.length > HISTORY_PAGE ? encode(officeId, page[page.length - 1]!) : null,
    }
  }

  return {
    office: { id: office.id, name: office.name, description: office.description, responsibilities: office.responsibilities, seats: office.seats, archived: !!office.archivedAt },
    can,
    holders: assignments.map((a) => ({ seat: a.seat, since: a.startedAt.toISOString(), email: can.addresses ? (emails.get(a.userId) ?? '') : null })),
    openHandover: open ? { id: open.id, status: open.status, effectiveAt: open.effectiveAt?.toISOString() ?? null, to: can.addresses ? open.incomingEmail : null } : null,
    tasks: can.tasks ? await listTasks(officeId) : (null as TaskView[] | null),
    history,
    pastHandovers: finished.map((t) => ({
      id: t.id, at: (t.completedAt ?? t.createdAt).toISOString(),
      from: can.addresses ? (emails.get(outgoing.find((a) => a.id === t.outgoingAssignmentId)?.userId ?? '') ?? null) : null,
      to: can.addresses ? t.incomingEmail : null,
    })),
  }
}
