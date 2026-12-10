import 'server-only'
import type { EntityManager, FilterQuery } from '@mikro-orm/core'
// oxlint-disable-next-line no-restricted-imports -- the one module allowed to open a transaction
import { entityManager, transaction } from '../../platform/db'
import { columnExists, tableExists } from '../../platform/db/restore'
import { lodgeZone } from '../lodge/zone'
import { asBody, bodyOfOffice, openBodies } from '../offices/bodies'
import { memberAccess } from '../members/access'
import { erasedActors } from '../members/erased'
import { actorShown } from '../members/names'
import { ADMIN_OFFICE_ID } from '../offices/permissions'
import { heldHere, holdings, requirePermission } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { nextDay, startOfDay } from '../../platform/zone'
import { AuditEntry } from './entities'
import { KINDS, isKind } from './kinds'

// Made by the guard (src/modules/offices/guard.ts) and its system actors, from the person and the office they act in, at the moment they act.
export type Actor = { kind: string; id: string | null; name: string; officeId: string | null; officeName: string | null }

// `result` is 'success' unless the entry says what it is instead (an update that has started has not succeeded).
// `body` is the body the entry is about. It is worked out from `officeId` when there is one (an entry about the Administrator office has none: it concerns the whole
// installation); an entry that is about a body but names no office (its settings, an Installation) says it.
export type Entry = { action: string; recordType: string; recordId: string; officeId?: string; body?: Body; changes?: Record<string, { from: unknown; to: unknown }>; result?: string; visibleRank?: number }

// The only way for a module to change data. The work returns what it did as well as its result, and the entry is written in the
// same transaction: if either fails, neither happens. Lint stops other modules importing transaction(), so this is the only door.
// It cannot stop a module that writes with entityManager() and flush(): review has to catch that.
// Only a success is written: a refused or failed change rolls back, and its entry with it.
// `entry` may be a list (a handover that ends one seat and starts another, an Installation): all are written in the same transaction, in order.
// An empty list is refused, because a change with no history is the mistake this function exists to prevent.
export async function audited<T>(actor: Actor, work: (em: EntityManager) => Promise<{ result: T; entry: Entry | Entry[] }>): Promise<T> {
  return transaction(async (em) => {
    const { result, entry } = await work(em)
    const entries = Array.isArray(entry) ? entry : [entry]
    if (!entries.length) throw new Error('An audited change needs an entry')
    const bodies = new Map<string, Body | null>()
    for (const e of entries) {
      // Only when known: an entry that concerns no body (a backup, an update, the first Administrator) is written without the column, as it is without subject_office_id.
      if (!e.body && e.officeId && !bodies.has(e.officeId)) { const scope = await bodyOfOffice(em, e.officeId); bodies.set(e.officeId, scope && scope !== 'installation' ? asBody(scope) : null) }
      const body = e.body ?? (e.officeId ? bodies.get(e.officeId) : null)
      em.create(AuditEntry, { action: e.action, recordType: e.recordType, recordId: e.recordId, ...(e.officeId ? { subjectOfficeId: e.officeId } : {}), ...(body ? { body } : {}), ...(e.visibleRank ? { visibleRank: e.visibleRank } : {}), changes: e.changes ?? null, actorKind: actor.kind, actorId: actor.id, actorName: actor.name, officeId: actor.officeId, officeName: actor.officeName, result: e.result ?? 'success' })
    }
    await em.flush()
    return result
  })
}

// For what changes nothing in the database (making or downloading a backup, installing an update, applying database changes, which the database
// cannot undo): the entry is written after it succeeded, in a transaction of its own. If it cannot be written the error goes to the caller.
// A copy whose database does not have the history table yet (its changes wait to be applied, or an older backup was restored) has no history to add to.
export async function record(actor: Actor, entry: Entry): Promise<void> {
  if (!(await tableExists('audit_entries'))) return
  await audited(actor, async () => ({ result: undefined, entry }))
}

// How a module opts in to recording values: it lists the fields that are safe to keep (settings, names of things, never codes,
// passwords, message text or welfare detail). Fields not listed are never read, so a new sensitive field is left out by default.
/** The fields in `safe` whose values differ between `before` and `after`, as the `changes` of an Entry. Pure: reads and writes nothing. */
export function changed(before: Record<string, unknown> | null, after: Record<string, unknown>, safe: readonly string[]) {
  const result: Record<string, { from: unknown; to: unknown }> = {}
  for (const field of safe) if (before?.[field] !== after[field]) result[field] = { from: before?.[field] ?? null, to: after[field] }
  return result
}

// The history of one body. What belongs to no body (backups, updates, setup, a body closed) is shown with the lodge's, and with the chapter's only while the lodge is not open
// (a chapter-only installation, or a lodge that is closed), so somebody always sees it: the Administrator, who may open the history of any open body, included.
// The entries about the Administrator office belong to the whole installation: they are shown only to a person who holds audit.view in that scope (the Administrator, or the one body's officer while it is the only body).
const ofBody = async (body: Body, actorId: string | null): Promise<FilterQuery<AuditEntry>> => {
  if (!(await columnExists('audit_entries', 'body'))) return {} // a copy whose bodies change is still waiting has one body and no such columns: all the history is the lodge's, as before
  const em = await entityManager()
  const noBody = body === 'lodge' || !(await openBodies(em)).includes('lodge')
  const mine: FilterQuery<AuditEntry> = noBody ? { $or: [{ body }, { body: null }] } : { body }
  // An entry about a file carries the degree that opens the file (visibleRank): the viewer's own degree in this body, read from the database now, decides, whatever they hold. The Administrator office
  // alone has none. It is in the query, so the page sizes and the cursors are as if the entry did not exist. While the column's migration is still waiting no entry carries it, and the query leaves it out.
  const rank = actorId ? ((await memberAccess(em, actorId, body))?.rank ?? 0) : 0
  const seen: FilterQuery<AuditEntry> = (await columnExists('audit_entries', 'visible_rank')) ? { $or: [{ visibleRank: null }, { visibleRank: { $lte: rank } }] } : {}
  return actorId && (await heldHere(em, await holdings(em, actorId), 'installation')).has('audit.view') ? { $and: [mine, seen] } : { $and: [mine, seen, { $or: [{ subjectOfficeId: null }, { subjectOfficeId: { $ne: ADMIN_OFFICE_ID } }] }] }
}

/**
 * The newest entries of a body's history. Needs audit.view in that body (FORBIDDEN otherwise). Shows what the viewer's degree allows.
 */
export async function recentEntries(body: Body, limit = 100) {
  const actor = await requirePermission('audit.view', body)
  const em = await entityManager(), erased = await erasedActors(em, body)
  const rows = await em.find(AuditEntry, await ofBody(body, actor.id), { orderBy: { createdAt: 'desc', id: 'desc' }, limit, fields: ['id', 'createdAt', 'actorId', 'actorName', 'actorKind', 'officeName', 'action', 'recordType', 'recordId', 'changes', 'result'] })
  return rows.map((r) => ({
    id: r.id, at: r.createdAt.toISOString(), actor: actorShown(erased, r.actorId, r.actorName), kind: r.actorKind, office: r.officeName, action: r.action,
    recordType: r.recordType, recordId: r.recordId, changes: r.changes, result: r.result,
  }))
}

// One page of the history, narrowed on the server because the history is long. Every filter is optional and a value that makes no sense is ignored, never an error.
// A page is found by the position of the last row (time, id) of the
// page before, so an entry arriving meanwhile cannot move a row from one page to the next.
export type HistoryFilter = { person?: string; office?: string; kind?: string; from?: string; to?: string; cursor?: string }
const contains = (text: string) => ({ $like: `%${text.slice(0, 120).replace(/[\\%_]/g, '\\$&')}%` })
function position(cursor: string | undefined): { at: Date; id: string } | null {
  try {
    const [time, id] = JSON.parse(Buffer.from(cursor ?? '', 'base64url').toString('utf8')) as [unknown, unknown]
    const at = new Date(typeof time === 'number' ? time : NaN)
    return typeof id === 'string' && /^[0-9a-f-]{36}$/.test(id) && !Number.isNaN(at.getTime()) ? { at, id } : null
  } catch { return null }
}
/**
 * One page of a body's history, filtered on the server. Needs audit.view in that body. Returns the zone used for days, a cursor for the next page and the entries.
 */
export async function historyPage(body: Body, filter: HistoryFilter, size = 30) {
  const actor = await requirePermission('audit.view', body)
  const and: FilterQuery<AuditEntry>[] = [await ofBody(body, actor.id)]
  // An erased person is found by no name: the search must not tell what the page does not show.
  const em = await entityManager(), erased = await erasedActors(em, body)
  if (filter.person?.trim()) and.push({ actorName: contains(filter.person.trim()), ...(erased.size ? { $or: [{ actorId: null }, { actorId: { $nin: [...erased.keys()] } }] } : {}) })
  if (filter.office?.trim()) and.push({ officeName: contains(filter.office.trim()) })
  if (isKind(filter.kind)) and.push({ $or: KINDS[filter.kind].prefixes.map((prefix) => ({ action: { $like: `${prefix}%` } })) })
  // The days of the filter are days in the lodge's zone: from the start of the first to the start of the day after the last, across the change of the clocks.
  const zone = await lodgeZone()
  const from = startOfDay(filter.from, zone), to = filter.to && startOfDay(filter.to, zone) ? startOfDay(nextDay(filter.to), zone) : null
  if (from) and.push({ createdAt: { $gte: from } })
  if (to) and.push({ createdAt: { $lt: to } })
  const after = position(filter.cursor)
  if (after) and.push({ $or: [{ createdAt: { $lt: after.at } }, { createdAt: after.at, id: { $lt: after.id } }] })
  const rows = await em.find(AuditEntry, { $and: and }, { orderBy: { createdAt: 'desc', id: 'desc' }, limit: size + 1, fields: ['id', 'createdAt', 'actorId', 'actorName', 'actorKind', 'officeName', 'action', 'recordType', 'recordId', 'changes', 'result'] })
  const last = rows[size - 1]
  return {
    zone,
    next: rows.length > size && last ? Buffer.from(JSON.stringify([last.createdAt.getTime(), last.id])).toString('base64url') : null,
    entries: rows.slice(0, size).map((r) => ({ id: r.id, at: r.createdAt.toISOString(), actor: actorShown(erased, r.actorId, r.actorName), kind: r.actorKind, office: r.officeName, action: r.action, recordType: r.recordType, recordId: r.recordId, changes: r.changes, result: r.result })),
  }
}
