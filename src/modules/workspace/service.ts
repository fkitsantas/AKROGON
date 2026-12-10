import 'server-only'
import { entityManager } from '../../platform/db'
import { AuditEntry } from '../audit/entities'
import { User } from '../auth/entities'
import { erasedActors } from '../members/erased'
import { actorShown } from '../members/names'
import { currentPerson } from '../auth/session'
import { HandoverItem, Office, OfficeAssignment, OfficeTransfer } from '../offices/entities'
import { bodyOfOffice, scopeOf } from '../offices/bodies'
import { forbidden, heldHere, holdings } from '../offices/guard'
import { getOffice } from '../offices/service'
import { listTasks, type TaskView } from '../tasks/service'
import { refuse, uuid } from '../tasks/schemas'

// The reading side of an office's workspace page (/offices/[id]). Tasks and history belong to the office and stay when the holder changes.
// Who sees what, worked out from the person's active assignments on every call (a former holder is refused at once):
//  - the page itself: anyone with an active assignment in THIS office (holder or deputy), and anyone who holds offices.view (the administration page that
//    existed before) or audit.view (who may read every office's history anyway);
//  - the tasks: tasks.manage through this office (what the seat's set gives: a deputy has them only if the deputy's set says so), see requirePermissionIn;
//  - the history: the holder of this office, and audit.view (it names the people who held the office, so a deputy does not get it);
//  - the addresses of who holds the office now (and the open handover's new holder): the holder of this office, offices.manage, transfers.manage (checked by
//    name until it exists) and offices.view, which is labelled as showing who holds the offices;
//  - the addresses of FORMER holders (past handovers, the list of who held it before): only the holder of this office, offices.manage and transfers.manage.
//    officeAdmin() takes them out on the server for everybody else.
//  The history names the people who acted, and an entry of an assignment names the person, so audit.view sees those addresses there, as it does on /audit.
// Errors: FORBIDDEN, NOT_FOUND, BAD_INPUT (a cursor that is not this office's).
export const HISTORY_PAGE = 20

// A position in one office's history. It names the office, and the query is always about the office asked for, so a cursor cannot lead anywhere else.
const encode = (officeId: string, entry: { createdAt: Date; id: string }) => Buffer.from(JSON.stringify([officeId, entry.createdAt.getTime(), entry.id])).toString('base64url')
function decode(officeId: string, cursor: string): { at: Date; id: string } {
  try {
    const [office, time, id] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as [unknown, unknown, unknown]
    if (office !== officeId || typeof time !== 'number' || typeof id !== 'string') throw new Error()
    const at = new Date(time)
    if (Number.isNaN(at.getTime())) throw new Error() // a time too large for a date
    return { at, id: uuid(id) }
  } catch { throw refuse('BAD_INPUT') }
}

// The ids that name a handover of this office that was never sent, in the history: the handover itself, its checklist items and its Installation group.
async function neverSent(em: Awaited<ReturnType<typeof entityManager>>, officeId: string): Promise<string[]> {
  const candidates = await em.find(OfficeTransfer, { officeId, status: { $in: ['draft', 'cancelled'] } })
  if (!candidates.length) return []
  const submitted = new Set((await em.find(AuditEntry, { action: 'transfer.submitted', recordId: { $in: candidates.map((t) => t.id) } })).map((e) => e.recordId))
  const never = candidates.filter((t) => t.status === 'draft' || !submitted.has(t.id))
  if (!never.length) return []
  const items = await em.find(HandoverItem, { transferId: { $in: never.map((t) => t.id) } })
  return [...never.map((t) => t.id), ...items.map((i) => i.id), ...never.map((t) => t.groupId).filter((g): g is string => !!g)]
}

/**
 * The page data of an office workspace.
 */
export type Workspace = Awaited<ReturnType<typeof workspace>>

/**
 * The data of one office's workspace page, for what the person may see (see the rules above). Reads only: it changes nothing and audits nothing.
 * Refuses FORBIDDEN when the person has no part in the office and no office-wide view, NOT_FOUND for an unknown office, BAD_INPUT for a cursor
 * that is not this office's. Tasks are left out (null) when the right to them was taken away meanwhile.
 */
export async function workspace(officeIdValue: unknown, cursor?: unknown) {
  const person = await currentPerson()
  if (!person) throw forbidden()
  const officeId = uuid(officeIdValue)
  const em = await entityManager()
  const held = await holdings(em, person.id)
  const here = held.filter((h) => h.officeId === officeId)
  // What the person holds is counted in the body of THIS office (an office that does not exist is counted in any open body, and refused or not found as before): the lodge's
  // offices.view opens no office of the chapter. Only the body is read before the refusal, and nobody is told anything by it.
  const everything = await heldHere(em, held, (await bodyOfOffice(em, officeId)) ?? 'any')
  if (!here.length && !everything.has('offices.view') && !everything.has('audit.view')) { // before anything is looked up: nobody learns which ids exist
    const anywhere = await heldHere(em, held, 'any') // refused for the want of the body: told as of an office that does not exist
    throw anywhere.has('offices.view') || anywhere.has('audit.view') ? refuse('NOT_FOUND') : forbidden()
  }
  const office = await em.findOne(Office, { id: officeId })
  if (!office) throw refuse('NOT_FOUND')

  const holder = here.some((h) => h.capacity === 'holder')
  const can = {
    tasks: here.some((h) => h.permissions.includes('tasks.manage')),
    history: holder || everything.has('audit.view'),
    addresses: holder || everything.has('offices.manage') || everything.has('transfers.manage'), // former holders, past handovers
    present: holder || everything.has('offices.manage') || everything.has('transfers.manage') || everything.has('offices.view'), // who holds it now
    viewOffices: everything.has('offices.view'),
    manageOffices: everything.has('offices.manage'),
    handovers: everything.has('transfers.manage'), // display only: the handover screens and the engine check the right themselves
  }
  if (cursor !== undefined && cursor !== null && cursor !== '' && typeof cursor !== 'string') throw refuse('BAD_INPUT')

  const assignments = await em.find(OfficeAssignment, { officeId, activeMarker: 1, capacity: 'holder' }, { orderBy: { seat: 'asc' } })
  // A draft is not shown to anyone who does not manage handovers: to them it does not exist yet.
  const openStatuses = everything.has('transfers.manage') ? ['draft', 'awaiting_approval', 'invited', 'accepted', 'expired'] : ['awaiting_approval', 'invited', 'accepted', 'expired']
  const open = await em.findOne(OfficeTransfer, { officeId, status: { $in: openStatuses as OfficeTransfer['status'][] } }, { orderBy: { createdAt: 'desc' } })
  const finished = await em.find(OfficeTransfer, { officeId, status: 'completed' }, { orderBy: { completedAt: 'desc', id: 'asc' }, limit: 20 })

  // The addresses are looked up only for a viewer who may see them.
  const outgoing = finished.length && can.addresses ? await em.find(OfficeAssignment, { id: { $in: finished.map((t) => t.outgoingAssignmentId).filter((v): v is string => !!v) } }) : []
  const wanted = [...(can.present ? assignments.map((a) => a.userId) : []), ...outgoing.map((a) => a.userId)]
  const emails = new Map((wanted.length ? await em.find(User, { id: { $in: [...new Set(wanted)] } }) : []).map((u) => [u.id, u.email]))

  let history: { entries: { id: string; at: string; actor: string; kind: string; office: string | null; action: string; recordType: string; changes: Record<string, { from: unknown; to: unknown }> | null }[]; next: string | null } | null = null
  if (can.history) {
    const after = cursor ? decode(officeId, cursor) : null
    // A handover that was never sent (a draft, or one cancelled as a draft) is not the holder's to see: leave out its entries, its checklist's and its
    // group's, in the query, so a page keeps its size and its place. Whoever manages handovers or may read every history sees them, as on /audit.
    const unsent = everything.has('transfers.manage') || everything.has('audit.view') ? [] : await neverSent(em, officeId)
    const hide = unsent.length ? { recordId: { $nin: unsent } } : {}
    const where = { subjectOfficeId: officeId, ...hide, ...(after ? { $or: [{ createdAt: { $lt: after.at } }, { createdAt: after.at, id: { $lt: after.id } }] } : {}) }
    const rows = await em.find(AuditEntry, where, { orderBy: { createdAt: 'desc', id: 'desc' }, limit: HISTORY_PAGE + 1 })
    const page = rows.slice(0, HISTORY_PAGE)
    const erased = await erasedActors(em, scopeOf(office))
    history = {
      entries: page.map((r) => ({ id: r.id, at: r.createdAt.toISOString(), actor: actorShown(erased, r.actorId, r.actorName), kind: r.actorKind, office: r.officeName ?? null, action: r.action, recordType: r.recordType, changes: r.changes ?? null })),
      next: rows.length > HISTORY_PAGE ? encode(officeId, page[page.length - 1]!) : null,
    }
  }

  return {
    office: { id: office.id, name: office.name, description: office.description, responsibilities: office.responsibilities, seats: office.seats, archived: !!office.archivedAt, scope: scopeOf(office) },
    can,
    holders: assignments.map((a) => ({ seat: a.seat, since: a.startedAt.toISOString(), email: can.present ? (emails.get(a.userId) ?? '') : null })),
    openHandover: open ? { id: open.id, status: open.status, effectiveAt: open.effectiveAt?.toISOString() ?? null, to: can.present ? open.incomingEmail : null } : null,
    tasks: can.tasks ? await listTasks(officeId).catch((error: Error) => { if (error.message === 'FORBIDDEN') return null; throw error }) as TaskView[] | null : null, // a right taken away meanwhile: the page without tasks
    history,
    pastHandovers: finished.map((t) => ({
      id: t.id, at: (t.completedAt ?? t.createdAt).toISOString(),
      from: can.addresses ? (emails.get(outgoing.find((a) => a.id === t.outgoingAssignmentId)?.userId ?? '') ?? null) : null,
      to: can.addresses ? t.incomingEmail : null,
    })),
  }
}

// The administration data of the page (permissions, who holds it, who held it before), for somebody who may see the offices: null when a right is gone
// by now, the normal refusal and not a failure. The addresses of former holders are taken out here unless `former` says the viewer may see them.
/** Lists the admin data of one office for a viewer of the offices. Permission: `offices.view` through getOffice(); the former holders' addresses only when `former` is true. */
export async function officeAdmin(officeId: string, former: boolean) {
  try {
    const data = await getOffice(officeId)
    return former ? data : { ...data, history: data.history.map((a) => ({ ...a, email: '' })) }
  } catch (error) {
    if ((error as Error).message === 'FORBIDDEN') return null
    throw error
  }
}
