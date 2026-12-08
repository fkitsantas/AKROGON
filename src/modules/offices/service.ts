import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther, entityManager } from '../../platform/db'
import { AuditEntry } from '../audit/entities'
import { audited, changed, type Actor, type Entry } from '../audit/service'
import { User } from '../auth/entities'
import { normaliseEmail } from '../auth/service'
import { Office, OfficeAssignment, OfficePermission } from './entities'
import { forbidden, holdings, requirePermission } from './guard'
import { ADMIN_OFFICE_ID, CAPACITIES, PERMISSIONS, fixedPermissions, isPermission, type Capacity, type Permission } from './permissions'
import { placeStartingSet, sameName } from './starting-set'

// The office services (docs/office-and-handover-model.md). Each one checks its permission itself, and does its work in one transaction with its audit entry.
// Every change to an office or to who holds it starts by locking the office's row (docs/database-strategy.md, rule 8) and decides everything after that:
// two people doing the same thing at once are taken one after the other, so exactly one wins, on every server, and the second is told so.
// A person can give or take away only what they hold themselves: assigning or ending a seat needs every permission that seat grants, and changing a seat's
// permissions needs each permission that is added or removed. Permissions are looked at again inside the transaction, after the lock.
// MariaDB and MySQL run these transactions in REPEATABLE READ: the first plain read fixes what the whole transaction sees. So the lock on the office row is
// the first statement of every transaction (a plain read before it would leave the later checks looking at rows from before the wait), and everything
// that decides is read after it. What the lock does not protect, the actor's own assignments and permissions in other offices, is read with a shared
// locking read, which sees the latest committed rows. LOCK ORDER, everywhere, and the first statement of every transaction is
// the first of these that the function takes: (1) the Administrator office's row, the one gate for everything that depends on all the names (create,
// rename, the starting set, a move); (2) the office's own row (a move: every office that is not archived, in id order); (3) the actor's own assignment
// and permission rows, shared. A function that takes 2 without 1 never takes 1 later. Names are unique ignoring case, which the database key does not
// know (it compares bytes), so the gate is what makes "Chaplain" and "chaplain" at once come out as one winner. A deadlock, a lock wait that ran out
// (1205) or a refused write (changedByOther) is answered CHANGED, never a failure. Where an office's id has to be looked up from something else (an assignment), it is looked up before the
// transaction with a manager of its own, and checked again after the lock.
// Errors are Error objects with a `code` (the screens say what each means): FORBIDDEN, NOT_FOUND, BAD_INPUT, NAME_TAKEN, FIXED, HAS_HOLDERS, SEATS_IN_USE,
// SEAT_TAKEN, ALREADY_HOLDS, NOT_GRANTABLE, LAST_ADMINISTRATOR, ARCHIVED, UNCHANGED (nothing to do) and CHANGED (someone else got there first).
const refuse = (code: string) => Object.assign(new Error(code), { code })
export const MAX_SEATS = 20

type Officer = Actor & { id: string }
async function officer(permission: Permission): Promise<Officer> {
  const actor = await requirePermission(permission)
  // The pilot secret passes the guard while nobody is Administrator: it may not run offices. The first Administrator is made by becomeAdministrator().
  if (actor.kind !== 'person' || !actor.id) throw forbidden()
  return actor as Officer
}

async function change<T>(actor: Actor, work: (em: EntityManager) => Promise<{ result: T; entry: Entry }>): Promise<T> {
  try { return await audited(actor, work) } catch (error) {
    const { errno, code } = (error ?? {}) as { errno?: number; code?: string }
    if (changedByOther(error) || errno === 1213 || errno === 1205 || code === '40P01' || code === '55P03') throw refuse('CHANGED') // a deadlock (1213, 40P01) or a lock wait that ran out (1205, 55P03): someone else is changing this
    throw error
  }
}

// The gate: the Administrator office's row, whether or not it is the office at hand. It is missing only in a copy made by hand.
const gate = (em: EntityManager) => em.findOne(Office, { id: ADMIN_OFFICE_ID }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
const lock = async (em: EntityManager, id: string) => {
  const office = await em.findOne(Office, { id }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true })
  if (!office) throw refuse('NOT_FOUND')
  return office
}
// After the lock: does the actor still hold offices.manage, and what else do they hold?
async function heldNow(em: EntityManager, actor: Officer): Promise<Set<Permission>> {
  const held = new Set((await holdings(em, actor.id, LockMode.PESSIMISTIC_READ)).flatMap((h) => h.permissions))
  if (!held.has('offices.manage')) throw forbidden()
  return held
}
export async function seatPermissions(em: EntityManager, officeId: string, capacity: Capacity): Promise<Set<Permission>> {
  const rows = await em.find(OfficePermission, { officeId, capacity }, { refresh: true })
  return new Set([...fixedPermissions(officeId, capacity), ...rows.map((r) => r.permission).filter(isPermission)])
}
export const holdsAll = (held: Set<Permission>, needed: Iterable<Permission>) => { for (const permission of needed) if (!held.has(permission)) return false; return true }
const mustHoldAll = (held: Set<Permission>, needed: Iterable<Permission>) => { if (!holdsAll(held, needed)) throw refuse('NOT_GRANTABLE') }

const uuid = (value: unknown): string => {
  if (typeof value !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(value)) throw refuse('NOT_FOUND')
  return value
}
const capacityOf = (value: unknown): Capacity => {
  if (!CAPACITIES.includes(value as Capacity)) throw refuse('BAD_INPUT')
  return value as Capacity
}
const number = (value: unknown, min: number, max: number): number => {
  const n = typeof value === 'string' && /^\d{1,4}$/.test(value.trim()) ? Number(value) : typeof value === 'number' ? value : NaN
  if (!Number.isInteger(n) || n < min || n > max) throw refuse('BAD_INPUT')
  return n
}
const NAME_CHARS = /^[^\p{Cc}\p{Cf}]+$/u
const nameOf = (value: unknown): string => {
  const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''
  if (!name || name.length > 120 || !NAME_CHARS.test(name)) throw refuse('BAD_INPUT')
  return name
}
const longText = (value: unknown, max: number): string | null => {
  if (value === undefined || value === null) return null
  if (typeof value !== 'string' || value.length > max) throw refuse('BAD_INPUT')
  return value.replace(/\r\n?/g, '\n').trim() || null
}
const details = (input: Record<string, unknown>) => ({ name: nameOf(input.name), description: longText(input.description, 2000), responsibilities: longText(input.responsibilities, 4000) })
const nextSort = async (em: EntityManager) => ((await em.find(Office, {}, { orderBy: { sortOrder: 'desc' }, limit: 1, fields: ['sortOrder'] }))[0]?.sortOrder ?? 0) + 1
// Nothing to do: the work is undone and the caller says "unchanged".
const unchanged = () => refuse('UNCHANGED')
const orUnchanged = async <T>(work: () => Promise<T>): Promise<T | 'unchanged'> => {
  try { return await work() } catch (error) { if ((error as { code?: string }).code === 'UNCHANGED') return 'unchanged'; throw error }
}

export async function createOffice(input: Record<string, unknown>): Promise<{ id: string }> {
  const actor = await officer('offices.manage')
  const v = details(input), seats = number(input.seats ?? 1, 1, MAX_SEATS)
  return change(actor, async (em) => {
    await gate(em)
    await heldNow(em, actor)
    if ((await em.find(Office, {}, { fields: ['name'] })).some((o) => sameName(o.name, v.name))) throw refuse('NAME_TAKEN')
    const office = em.create(Office, { ...v, seats, sortOrder: await nextSort(em) })
    await em.flush() // two creators of the same name meet on the name's unique key: one waits, then fails
    return { result: { id: office.id }, entry: { action: 'office.created', recordType: 'office', recordId: office.id, officeId: office.id, changes: changed(null, { name: v.name, seats }, ['name', 'seats']) } }
  })
}

export async function editOffice(id: unknown, input: Record<string, unknown>): Promise<'saved' | 'unchanged'> {
  const actor = await officer('offices.manage')
  const officeId = uuid(id), v = details(input)
  const result = await orUnchanged(() => change(actor, async (em) => {
    await gate(em)
    const office = await lock(em, officeId)
    await heldNow(em, actor)
    if (office.archivedAt) throw refuse('ARCHIVED')
    if (officeId === ADMIN_OFFICE_ID && v.name !== office.name) throw refuse('FIXED') // its name is how a copy without its row finds it
    if (v.name !== office.name && (await em.find(Office, {}, { fields: ['name'] })).some((o) => o.id !== officeId && sameName(o.name, v.name))) throw refuse('NAME_TAKEN')
    const before = { name: office.name, description: office.description, responsibilities: office.responsibilities }
    const changes = changed(before, v, ['name', 'description', 'responsibilities'])
    if (!Object.keys(changes).length) throw unchanged()
    Object.assign(office, v)
    await em.flush()
    return { result: 'saved' as const, entry: { action: 'office.edited', recordType: 'office', recordId: officeId, officeId, changes } }
  }))
  return result
}

export async function setSeats(id: unknown, value: unknown): Promise<'saved' | 'unchanged'> {
  const actor = await officer('offices.manage')
  const officeId = uuid(id), seats = number(value, 1, MAX_SEATS)
  return orUnchanged(() => change(actor, async (em) => {
    const office = await lock(em, officeId)
    await heldNow(em, actor)
    if (office.archivedAt) throw refuse('ARCHIVED')
    if (seats === office.seats) throw unchanged()
    // Under the lock, so an assignment to a high seat cannot slip in between this check and the change.
    const active = await em.find(OfficeAssignment, { officeId, activeMarker: 1 }, { refresh: true })
    if (active.some((a) => a.seat > seats)) throw refuse('SEATS_IN_USE')
    const from = office.seats
    office.seats = seats
    await em.flush()
    return { result: 'saved' as const, entry: { action: 'office.seats.set', recordType: 'office', recordId: officeId, officeId, changes: { seats: { from, to: seats } } } }
  }))
}

// Moves an office one place up or down the list of offices that are not archived. All of them are locked, in id order, so that two moves at once
// are taken one after the other and each starts from the order the other left.
export async function moveOffice(id: unknown, direction: unknown): Promise<'saved' | 'unchanged'> {
  const actor = await officer('offices.manage')
  const officeId = uuid(id)
  if (direction !== 'up' && direction !== 'down') throw refuse('BAD_INPUT')
  return orUnchanged(() => change(actor, async (em) => {
    await gate(em)
    const all = await em.find(Office, { archivedAt: null }, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true, orderBy: { id: 'asc' } })
    await heldNow(em, actor)
    const ordered = all.sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'en'))
    const at = ordered.findIndex((o) => o.id === officeId)
    if (at < 0) throw refuse('NOT_FOUND')
    const to = direction === 'up' ? at - 1 : at + 1
    if (to < 0 || to >= ordered.length) throw unchanged()
    ;[ordered[at], ordered[to]] = [ordered[to]!, ordered[at]!]
    ordered.forEach((o, i) => { o.sortOrder = i + 1 })
    await em.flush()
    return { result: 'saved' as const, entry: { action: 'office.moved', recordType: 'office', recordId: officeId, officeId, changes: { position: { from: at + 1, to: to + 1 } } } }
  }))
}

// Archived, never deleted: its history stays. Only an office with nobody in it, and never the Administrator.
export async function archiveOffice(id: unknown): Promise<'saved'> {
  const actor = await officer('offices.manage')
  const officeId = uuid(id)
  return change(actor, async (em) => {
    const office = await lock(em, officeId)
    await heldNow(em, actor)
    if (officeId === ADMIN_OFFICE_ID) throw refuse('FIXED')
    if (office.archivedAt) throw refuse('CHANGED')
    if (await em.count(OfficeAssignment, { officeId, activeMarker: 1 })) throw refuse('HAS_HOLDERS')
    office.archivedAt = new Date()
    await em.flush()
    return { result: 'saved' as const, entry: { action: 'office.archived', recordType: 'office', recordId: officeId, officeId } }
  })
}

// What the holder, or a deputy, of an office may do. The Administrator's holder set is fixed in code. Only what is offered (PERMISSIONS) can be set,
// and only what the actor holds can be added or taken away.
export async function setPermissions(id: unknown, capacityValue: unknown, requested: unknown): Promise<'saved' | 'unchanged'> {
  const actor = await officer('offices.manage')
  const officeId = uuid(id), capacity = capacityOf(capacityValue)
  const list = Array.isArray(requested) ? requested : []
  if (!list.every(isPermission)) throw refuse('BAD_INPUT')
  const wanted = new Set<Permission>(list)
  return orUnchanged(() => change(actor, async (em) => {
    const office = await lock(em, officeId)
    const held = await heldNow(em, actor)
    if (office.archivedAt) throw refuse('ARCHIVED')
    if (officeId === ADMIN_OFFICE_ID && capacity === 'holder') throw refuse('FIXED')
    const rows = await em.find(OfficePermission, { officeId, capacity }, { refresh: true })
    const current = new Set(rows.map((r) => r.permission).filter(isPermission))
    const added = PERMISSIONS.filter((p) => wanted.has(p) && !current.has(p)), removed = PERMISSIONS.filter((p) => !wanted.has(p) && current.has(p))
    if (!added.length && !removed.length) throw unchanged()
    mustHoldAll(held, [...added, ...removed])
    for (const row of rows) if (removed.includes(row.permission as Permission)) em.remove(row)
    for (const permission of added) em.create(OfficePermission, { officeId, capacity, permission })
    await em.flush()
    const show = (set: Iterable<Permission>) => [...set].sort().join(', ')
    return { result: 'saved' as const, entry: { action: 'office.permissions.set', recordType: 'office', recordId: officeId, officeId, changes: { [`${capacity}Permissions`]: { from: show(current), to: show(wanted) } } } }
  }))
}

// A person by email into a seat, as the holder or as a deputy. An address that has never signed in gets a user with no access of its own: the access
// comes from this assignment and ends with it. (Until invitations exist, whoever can sign in with that address holds the seat: check the address.)
export async function assignPerson(id: unknown, emailValue: unknown, capacityValue: unknown, seatValue: unknown): Promise<{ id: string }> {
  const actor = await officer('offices.manage')
  const officeId = uuid(id), capacity = capacityOf(capacityValue), email = normaliseEmail(emailValue)
  if (!email) throw refuse('BAD_INPUT')
  const seat = number(seatValue ?? 1, 1, MAX_SEATS)
  return change(actor, async (em) => {
    const office = await lock(em, officeId)
    const held = await heldNow(em, actor)
    if (office.archivedAt) throw refuse('ARCHIVED')
    if (seat > office.seats) throw refuse('BAD_INPUT')
    mustHoldAll(held, await seatPermissions(em, officeId, capacity))
    let user = await em.findOne(User, { email })
    if (user && (await em.count(OfficeAssignment, { officeId, userId: user.id, activeMarker: 1 }))) throw refuse('ALREADY_HOLDS')
    if (await em.count(OfficeAssignment, { officeId, capacity, seat, activeMarker: 1 })) throw refuse('SEAT_TAKEN')
    user ??= em.create(User, { email })
    const assignment = em.create(OfficeAssignment, { officeId, userId: user.id, capacity, seat, startedAt: new Date(), endedAt: null, activeMarker: 1 })
    await em.flush() // the seat's unique key is the last word: of two at once, one waits and then fails
    return {
      result: { id: assignment.id },
      entry: { action: 'office.assignment.started', recordType: 'office_assignment', recordId: assignment.id, officeId, changes: { person: { from: null, to: email }, capacity: { from: null, to: capacity }, seat: { from: null, to: seat }, office: { from: null, to: office.name } } },
    }
  })
}

// The row stays, as history. The last holder of the Administrator office cannot be ended (a successor must come first).
export async function endAssignment(assignmentId: unknown): Promise<'saved'> {
  const actor = await officer('offices.manage')
  const id = uuid(assignmentId)
  const first = await (await entityManager()).findOne(OfficeAssignment, { id }, { fields: ['officeId'] }) // before the transaction, so that the lock is its first statement
  if (!first) throw refuse('NOT_FOUND')
  return change(actor, async (em) => {
    const office = await lock(em, first.officeId)
    const held = await heldNow(em, actor)
    const assignment = await em.findOne(OfficeAssignment, { id }, { refresh: true })
    if (!assignment || assignment.officeId !== office.id || assignment.activeMarker !== 1 || assignment.endedAt) throw refuse('CHANGED') // someone else ended it first
    mustHoldAll(held, await seatPermissions(em, office.id, assignment.capacity as Capacity))
    if (office.id === ADMIN_OFFICE_ID && assignment.capacity === 'holder' && (await em.count(OfficeAssignment, { officeId: office.id, capacity: 'holder', activeMarker: 1 })) < 2) throw refuse('LAST_ADMINISTRATOR')
    const who = (await em.findOne(User, { id: assignment.userId }))?.email ?? ''
    assignment.endedAt = new Date()
    assignment.activeMarker = null
    await em.flush()
    return {
      result: 'saved' as const,
      entry: { action: 'office.assignment.ended', recordType: 'office_assignment', recordId: id, officeId: office.id, changes: { person: { from: who, to: null }, office: { from: office.name, to: null }, capacity: { from: assignment.capacity, to: null }, seat: { from: assignment.seat, to: null } } },
    }
  })
}

// The starting set (DEFAULT_OFFICES): the offices of it whose names are not taken, with the permissions it gives (those that some module enforces today).
// Added by the first Administrator's action and by a button, never by a migration. Offices that exist are left alone, so pressing it twice, or two people
// pressing it, adds each once. An office is not made again if it exists under that name, archived or not, or if the history says it was renamed away from it.
// Where they go: see placeStartingSet(). The order is touched only while no office was ever moved by hand. Locks as moveOffice(): the gate, then every office
// (here the archived ones too, because their names count).
export async function addDefaultOffices(): Promise<string[]> {
  const actor = await officer('offices.manage')
  const result = await orUnchanged(() => change(actor, async (em) => {
    await gate(em)
    const all = await em.find(Office, {}, { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true, orderBy: { id: 'asc' } })
    const held = await heldNow(em, actor)
    const edits = await em.find(AuditEntry, { action: 'office.edited' }, { fields: ['changes'] })
    const renamedFrom = edits.flatMap((e) => { const from = e.changes?.name?.from; return typeof from === 'string' ? [from] : [] })
    const tidy = (await em.count(AuditEntry, { action: 'office.moved' })) === 0
    const { add, renumber } = placeStartingSet(all.map((o) => ({ id: o.id, name: o.name, sortOrder: o.sortOrder, archived: !!o.archivedAt })), renamedFrom, tidy)
    if (!add.length) throw unchanged() // nothing new: a renumbering alone is not worth an entry
    for (const { id, sortOrder } of renumber) all.find((o) => o.id === id)!.sortOrder = sortOrder
    for (const { preset, sortOrder } of add) {
      mustHoldAll(held, [...preset.holder, ...preset.deputy])
      const office = em.create(Office, { name: preset.name, description: preset.description, seats: preset.seats, sortOrder })
      for (const capacity of CAPACITIES) for (const permission of preset[capacity]) em.create(OfficePermission, { officeId: office.id, capacity, permission })
    }
    await em.flush() // two at once meet on the names' unique key: one wins
    const added = add.map((a) => a.preset.name)
    return { result: added, entry: { action: 'office.defaults.added', recordType: 'office', recordId: 'defaults', changes: { offices: { from: null, to: added.join(', ') }, ...(renumber.length ? { reordered: { from: null, to: String(renumber.length) } } : {}) } } }
  }))
  return result === 'unchanged' ? [] : result
}

const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null)

export async function listOffices() {
  await officer('offices.view')
  const em = await entityManager()
  const offices = (await em.find(Office, {})).sort((a, b) => Number(!!a.archivedAt) - Number(!!b.archivedAt) || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name, 'en'))
  const active = await em.find(OfficeAssignment, { activeMarker: 1 })
  const users = new Map((await em.find(User, { id: { $in: [...new Set(active.map((a) => a.userId))] } })).map((u) => [u.id, u.email]))
  return offices.map((o) => ({
    id: o.id, name: o.name, description: o.description, seats: o.seats, archived: !!o.archivedAt,
    holders: active.filter((a) => a.officeId === o.id && a.capacity === 'holder').sort((a, b) => a.seat - b.seat).map((a) => users.get(a.userId) ?? ''),
    deputies: active.filter((a) => a.officeId === o.id && a.capacity === 'deputy').length,
  }))
}

export async function getOffice(id: unknown) {
  const actor = await officer('offices.view')
  const officeId = uuid(id)
  const em = await entityManager()
  const office = await em.findOne(Office, { id: officeId })
  if (!office) throw refuse('NOT_FOUND')
  const assignments = await em.find(OfficeAssignment, { officeId }, { orderBy: { startedAt: 'desc', id: 'asc' } })
  const users = new Map((await em.find(User, { id: { $in: [...new Set(assignments.map((a) => a.userId))] } })).map((u) => [u.id, u.email]))
  const rows = await em.find(OfficePermission, { officeId })
  const granted = (capacity: Capacity) => PERMISSIONS.filter((p) => fixedPermissions(officeId, capacity).includes(p) || rows.some((r) => r.capacity === capacity && r.permission === p))
  const row = (a: OfficeAssignment) => ({ id: a.id, email: users.get(a.userId) ?? '', capacity: a.capacity as Capacity, seat: a.seat, from: a.startedAt.toISOString(), to: iso(a.endedAt) })
  return {
    office: { id: office.id, name: office.name, description: office.description, responsibilities: office.responsibilities, seats: office.seats, archived: iso(office.archivedAt), fixed: officeId === ADMIN_OFFICE_ID },
    permissions: { holder: granted('holder'), deputy: granted('deputy') },
    active: assignments.filter((a) => a.activeMarker === 1).sort((a, b) => a.capacity.localeCompare(b.capacity) || a.seat - b.seat).map(row),
    history: assignments.filter((a) => a.activeMarker !== 1).slice(0, 100).map(row),
    // What this person could add to or take from the seats: the permissions they hold themselves.
    mayGrant: [...new Set((await holdings(em, actor.id)).flatMap((h) => h.permissions))],
  }
}
