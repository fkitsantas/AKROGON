import 'server-only'
import { endClientGrantsOfLeavers } from '../mailbox/client-grants'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { entityManager } from '../../platform/db'
import type { Actor, Entry } from '../audit/service'
import { Session, User } from '../auth/entities'
import { officesOfBody, slotOf } from '../offices/bodies'
import { Office, OfficeAssignment, OfficeTransfer, TransferGroup } from '../offices/entities'
import { forbidden, heldHere, holdings, requireHolder, requireSession } from '../offices/guard'
import { ADMIN_OFFICE_ID, BODIES, HEAD_ROLES, isBody, openFrom, type Body } from '../offices/permissions'
import { changeOffices, lockGate } from '../offices/service'
import { writeStartingSet } from '../offices/starting-set'
import { LodgeSettings } from './entities'
import { InstallationSettings } from './installation'
import { joinStyles, validateBodyNames } from './schemas'

// Adding a chapter (or the lodge, to a chapter alone), taking one away and bringing it back (docs/research/plan-lodge-and-chapter.md, section 5). Only the Administrator may:
// an active HOLDER of the Administrator office, with a sign-in code from the last 15 minutes, and offices.manage for the whole installation asked again inside the
// transaction. No permission is made for it that an office could be given. Closing ends every seat of the body in bulk, so it takes the locks in the order written in
// offices/service.ts: (1) the gate, the Administrator office's row, (2) the body's offices in id order, (3) the settings rows, (4) the actor's own seats, shared. Everything that
// decides is read after the locks (MariaDB and MySQL read at REPEATABLE READ), and every bulk write checks its row count: a wrong guess is a refusal, never a half-done change.
// Errors (codes): FORBIDDEN, SIGN_IN_AGAIN, BAD_INPUT, NOT_OPEN, ALREADY_OPEN, CLOSED, NOT_CLOSED, LAST_BODY, OPEN_HANDOVER, NO_SETTINGS and CHANGED.
// Known gap: createInstallation and startTransfer in a body that is being closed meet only on the offices' rows; an empty Installation made in the same instant can land in a
// closed body, where nobody can reach it (nothing is lost: it stays in the database and a backup, and brings no access).
const refuse = (code: string, detail?: unknown) => Object.assign(new Error(code), { code, detail })

type Admin = Actor & { id: string; sessionId: string | null }
// Not a deputy: the holder of the Administrator office (checked again after the locks). `requireHolder` is the guard; the code of the last 15 minutes is the second proof.
async function administrator(): Promise<Admin> {
  const actor = await requireHolder(ADMIN_OFFICE_ID)
  const person = await requireSession(true)
  if (!actor.id) throw forbidden()
  return { ...actor, id: actor.id, sessionId: person.sessionId ?? null }
}
const isHolder = (holds: Awaited<ReturnType<typeof holdings>>) => holds.some((h) => h.officeId === ADMIN_OFFICE_ID && h.capacity === 'holder' && h.open)
// After the locks: still the holder, and still holding offices.manage for the whole installation.
async function stillAdministrator(em: EntityManager, actor: Admin): Promise<void> {
  const holds = await holdings(em, actor.id, LockMode.PESSIMISTIC_READ)
  if (!isHolder(holds) || !(await heldHere(em, holds, 'installation')).has('offices.manage')) throw forbidden()
}
const settingsRows = (em: EntityManager) => em.find(LodgeSettings, {}, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true, orderBy: { slot: 'asc' } })
const entryOf = (action: string, slot: number, changes: Entry['changes']): Entry => ({ action, recordType: 'lodge_settings', recordId: String(slot), changes })

// For the page that offers these buttons, and for nothing else: which bodies there are, and whether this person may. null for anyone who does not hold the Administrator office.
// `addable`: a body with no row yet, or the closed row with no name that setup made for a lodge that was never there (a chapter alone).
export async function bodiesAdminView(): Promise<{ open: Body[]; closed: Body[]; addable: Body[] } | null> {
  const person = await requireHolder(ADMIN_OFFICE_ID).then(() => true, () => false)
  if (!person) return null
  const rows = await (await entityManager()).find(LodgeSettings, {}, { fields: ['slot', 'closedAt', 'lodgeName'] })
  const row = (body: Body) => rows.find((r) => r.slot === slotOf(body))
  const open = openFrom(rows)
  return { open, closed: BODIES.filter((b) => !open.includes(b) && row(b)?.lodgeName), addable: BODIES.filter((b) => !open.includes(b) && !row(b)?.lodgeName) }
}

/**
 * Adds a body (or brings the lodge into a chapter-only installation). Administrator only, with a recent code. Audit entries body.added and office.defaults.added in one transaction.
 */
export async function addBody(body: Body, input: Record<string, unknown>): Promise<'added'> {
  if (!isBody(body)) throw refuse('BAD_INPUT')
  const actor = await administrator()
  const { values, errors } = validateBodyNames(input, body)
  if (Object.keys(errors).length) throw refuse('BAD_INPUT', errors)
  const join = typeof input.joinStyle === 'string' && input.joinStyle ? input.joinStyle : 'soft' // the installation becomes one with both: how the colours meet is asked now
  if (!(joinStyles as readonly string[]).includes(join)) throw refuse('BAD_INPUT', { joinStyle: 'Choose how the blue and the red meet.' })
  return changeOffices(actor, async (em) => {
    await lockGate(em)
    const rows = await settingsRows(em)
    await stillAdministrator(em, actor)
    const slot = slotOf(body), row = rows.find((r) => r.slot === slot), now = new Date()
    if (openFrom(rows).includes(body)) throw refuse('ALREADY_OPEN')
    if (row?.lodgeName) throw refuse('CLOSED') // it was taken away: bring it back instead
    if (row) { // the closed row that setup made for a lodge that was never there
      if ((await em.nativeUpdate(LodgeSettings, { slot, version: row.version, closedAt: { $ne: null } }, { ...values, closedAt: null, version: row.version + 1, updatedAt: now })) !== 1) throw refuse('CHANGED')
    } else em.create(LodgeSettings, { slot, version: 1, ...values, jurisdiction: '', financialYearStartMonth: 1, financialYearStartDay: 1, updatedAt: now, closedAt: null })
    const names = writeStartingSet(em, body) // empty offices, nobody gains access
    const shared = await em.findOne(InstallationSettings, { slot: 1 }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
    const joinBefore = shared?.joinStyle ?? 'soft'
    if (shared) Object.assign(shared, { joinStyle: join, version: shared.version + 1, updatedAt: now })
    else em.create(InstallationSettings, { slot: 1, look: 'full', updatedAt: now, joinStyle: join })
    await em.flush()
    const entries = [entryOf('body.added', slot, { name: { from: null, to: values.lodgeName }, number: { from: null, to: values.lodgeNumber }, joinStyle: { from: joinBefore, to: join } })]
    if (names.length) entries.push({ action: 'office.defaults.added', recordType: 'office', recordId: 'defaults', body, changes: { offices: { from: null, to: names.join(', ') } } })
    return { result: 'added' as const, entry: entries }
  })
}

/**
 * Takes a body away: ends its seats, archives its offices and closes it. Administrator only. Refused for the last open body or an open handover. One entry per seat, then body.closed.
 */
export async function closeBody(body: Body): Promise<'closed'> {
  if (!isBody(body)) throw refuse('BAD_INPUT')
  const actor = await administrator()
  return changeOffices(actor, async (em) => {
    await lockGate(em)
    const all = await officesOfBody(em, body, { lock: true }) // never the Administrator office, which is the whole installation's
    const offices = all.filter((o) => !o.archivedAt)
    const rows = await settingsRows(em)
    await stillAdministrator(em, actor)
    const slot = slotOf(body), row = rows.find((r) => r.slot === slot), open = openFrom(rows)
    if (!row || !open.includes(body)) throw refuse(row ? 'NOT_OPEN' : 'NO_SETTINGS')
    if (open.length < 2) throw refuse('LAST_BODY')
    const ids = offices.map((o) => o.id), everyId = all.map((o) => o.id)
    // A handover or an Installation that is open stops it: it would be left half way, with nobody able to finish it.
    const transfers = everyId.length ? await em.find(OfficeTransfer, { officeId: { $in: everyId }, openMarker: 1 }, { lockMode: LockMode.PESSIMISTIC_READ, fields: ['id'] }) : []
    const groups = await em.find(TransferGroup, { body, status: 'open' }, { lockMode: LockMode.PESSIMISTIC_READ, fields: ['id'] })
    if (transfers.length || groups.length) throw refuse('OPEN_HANDOVER')
    const seats = ids.length ? await em.find(OfficeAssignment, { officeId: { $in: ids }, activeMarker: 1 }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true, orderBy: { id: 'asc' } }) : []
    const now = new Date() // one moment for the seats, the offices and the body: reopenBody finds the offices to bring back by this archive time (an archived head office also gives up its head marker)
    if (seats.length && (await em.nativeUpdate(OfficeAssignment, { id: { $in: seats.map((s) => s.id) }, activeMarker: 1 }, { endedAt: now, activeMarker: null })) !== seats.length) throw refuse('CHANGED')
    if (ids.length && (await em.nativeUpdate(Office, { id: { $in: ids }, archivedAt: null }, { archivedAt: now, headMarker: null })) !== ids.length) throw refuse('CHANGED')
    if ((await em.nativeUpdate(LodgeSettings, { slot, version: row.version, closedAt: null }, { closedAt: now, version: row.version + 1, updatedAt: now })) !== 1) throw refuse('CHANGED')
    // A person who now holds nothing at all is signed out everywhere but here, as a handover does; the page they have open is refused at once either way.
    const former = [...new Set(seats.map((s) => s.userId))]
    for (const userId of former) {
      if ((await em.find(OfficeAssignment, { userId, activeMarker: 1 }, { lockMode: LockMode.PESSIMISTIC_READ, refresh: true, fields: ['id'] })).length) continue
      await em.nativeDelete(Session, { userId, ...(actor.sessionId ? { id: { $ne: actor.sessionId } } : {}) })
    }
    const who = new Map((await em.find(User, { id: { $in: former } })).map((u) => [u.id, u.email]))
    const named = new Map(offices.map((o) => [o.id, o.name]))
    const entries: Entry[] = seats.map((a) => ({ action: 'office.assignment.ended', recordType: 'office_assignment', recordId: a.id, officeId: a.officeId, changes: { person: { from: who.get(a.userId) ?? '', to: null }, office: { from: named.get(a.officeId) ?? '', to: null }, capacity: { from: a.capacity, to: null }, seat: { from: a.seat, to: null } } }))
    entries.push(...(await endClientGrantsOfLeavers(em, former, actor.id))) // the leave to use a mailbox in their own mail client ends with the seat (#192)
    entries.push(entryOf('body.closed', slot, { closed: { from: null, to: now.toISOString() }, seats: { from: seats.length, to: 0 }, offices: { from: ids.length, to: 0 } })) // the last write: if it fails, none of the rest stays
    return { result: 'closed' as const, entry: entries }
  })
}

// Brings back the offices that the closing archived, and no seat: the Administrator seats everyone again by handovers. What was archived by hand earlier stays archived.
export async function reopenBody(body: Body): Promise<'reopened'> {
  if (!isBody(body)) throw refuse('BAD_INPUT')
  const actor = await administrator()
  return changeOffices(actor, async (em) => {
    await lockGate(em)
    const offices = await officesOfBody(em, body, { lock: true })
    const rows = await settingsRows(em)
    await stillAdministrator(em, actor)
    const slot = slotOf(body), row = rows.find((r) => r.slot === slot)
    if (!row?.closedAt || !row.lodgeName) throw refuse('NOT_CLOSED') // an empty name is the placeholder of a body that was never there: add it, do not bring it back
    const closedAt = row.closedAt
    const back = offices.filter((o) => o.archivedAt?.getTime() === closedAt.getTime()).map((o) => o.id)
    if (back.length && (await em.nativeUpdate(Office, { id: { $in: back }, archivedAt: closedAt }, { archivedAt: null })) !== back.length) throw refuse('CHANGED')
    if (back.length) await em.nativeUpdate(Office, { id: { $in: back }, role: { $in: [...HEAD_ROLES] } }, { headMarker: 1 }) // the Master or the First Principal takes the place again
    if ((await em.nativeUpdate(LodgeSettings, { slot, version: row.version, closedAt }, { closedAt: null, version: row.version + 1, updatedAt: new Date() })) !== 1) throw refuse('CHANGED')
    return { result: 'reopened' as const, entry: entryOf('body.reopened', slot, { closed: { from: closedAt.toISOString(), to: null }, offices: { from: 0, to: back.length } }) }
  })
}
