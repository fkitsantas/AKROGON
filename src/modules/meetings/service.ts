import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { entityManager, retrying } from '../../platform/db'
import { dayKey, nextDay, zonedInstant } from '../../platform/zone'
import { audited, changed, type Actor, type Entry } from '../audit/service'
import { lodgeZone } from '../lodge/zone'
import { Office } from '../offices/entities'
import { forbidden, heldHere, holdings, requireForRecord, requirePermission, requireSession } from '../offices/guard'
import { ADMIN_OFFICE_ID, isBody, type Body, type BodyPermission } from '../offices/permissions'
import { refuse, text, uuid, when } from '../transfers/policy'
import { STANDARD_WORK, expandSeason, warningsFor, type Occurrence } from './dates'
import { Meeting, MeetingItem, MeetingWorkType } from './entities'
import { afterMeetingCommitted, onMeetingChanged, type MeetingState } from './hooks'

// The calendar of meetings (issue 89, step A3). THE RULES EVERY FUNCTION HERE FOLLOWS:
//  - It checks its own permission first, in the body of the record (a meeting of the chapter is a record that does not exist for a person who holds meetings.view or
//    meetings.edit in the lodge only), and again INSIDE the transaction after the lock, because a person's office may have ended while they waited. The pilot secret never passes.
//  - A change, its history entry and its lock are one transaction (audited()). The first statement is a locking read of the meeting's row (MariaDB and MySQL run
//    REPEATABLE READ), so two people changing one meeting, or its items, are taken one after the other. A meeting is changed only by a person who saw its latest
//    version (the time of its last change): the second of two edits is told CHANGED and nothing is written.
//  - Times are stored as UTC instants and typed as a local day and clock time in the installation's zone, copied onto the meeting (`zone`) when its time is made or edited.
//  - The history holds the kind of change, the record's id and the names of the fields, never the notes or the details, which can say anything.
// SEASON: meetings are made for a season, the twelve months from a first month (September to May is the usual lodge), not for a calendar year. The form asks for the year
// the season starts in and its first month (September when unsure); the months listed before the first month fall in the next calendar year (expandSeason).
// Errors have a `code`: FORBIDDEN, NOT_FOUND, BAD_INPUT, CHANGED, EXISTS (that meeting, or that work, is already there), TOO_MANY, ALREADY_ARCHIVED, BUSY.

// Kinds of meeting and their states, as stored.
export const KINDS = ['regular', 'installation', 'emergency', 'rehearsal', 'other'] as const
export const STATUSES = ['planned', 'held', 'cancelled'] as const
const ITEMS_MAX = 50, LIST_MAX = 500, SEASON_MAX_MONTHS = 12
const lockWrite = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const
const iso = (d: Date) => d.toISOString()

// A signed-in person who acts: the guard has accepted them and they have an id.
export type Officer = Actor & { id: string }
// Reads a body from input; BAD_INPUT when it is not one.
export const asBody = (value: unknown): Body => { if (!isBody(value)) throw refuse('BAD_INPUT'); return value }
/**
 * Checks `permission` in `body` and returns the acting person. FORBIDDEN otherwise (the pilot secret has no id and never passes).
 */
export async function member(permission: BodyPermission, body: Body): Promise<Officer> {
  const actor = await requirePermission(permission, body)
  if (!actor.id) throw forbidden()
  return actor as Officer
}
// The scope of a record named by its id, read before the guard is asked: an id that does not exist is 'any', which only a person who holds the right somewhere passes,
// and is then answered NOT_FOUND; a record of another body is answered the same way (requireForRecord).
async function memberOfRecord<T extends { body: string }>(permission: BodyPermission, value: unknown, find: (id: string, em: EntityManager) => Promise<T | null>): Promise<{ actor: Officer; id: string; body: Body }> {
  await requireSession()
  let id: string, body: Body | null = null
  try { id = uuid(value) } catch { id = '' }
  if (id) { const found = await find(id, await entityManager()); body = found && isBody(found.body) ? found.body : null }
  const actor = await requireForRecord(permission, body ?? 'any')
  if (!actor.id) throw forbidden()
  if (!body) throw refuse('NOT_FOUND')
  return { actor: actor as Officer, id, body }
}
// Like member(), for a meeting named by id: the permission is asked in the meeting's own body, and an unknown or other-body id is NOT_FOUND.
export const ofMeeting = (permission: BodyPermission, value: unknown) => memberOfRecord(permission, value, (id, em) => em.findOne(Meeting, { id }, { fields: ['id', 'body'] }))
const ofWorkType = (permission: BodyPermission, value: unknown) => memberOfRecord(permission, value, (id, em) => em.findOne(MeetingWorkType, { id }, { fields: ['id', 'body'] }))

// A lock wait that timed out (MariaDB/MySQL 1205, PostgreSQL 55P03) means someone else holds the row: reported as CHANGED.
const lockTimeout = (error: unknown) => { const { errno, code } = (error ?? {}) as { errno?: number; code?: string }; return errno === 1205 || code === 'ER_LOCK_WAIT_TIMEOUT' || code === '55P03' }
// The one door: a new transaction per attempt (three at most). `meetingId` is locked first; the person's right is looked at again after it.
export async function mutate<T>(actor: Officer, permission: BodyPermission, body: Body, meetingId: string | null, work: (em: EntityManager, meeting: Meeting | null) => Promise<{ result: T; entry: Entry | Entry[] }>): Promise<T> {
  try {
    return await retrying(() => audited(actor, async (em) => {
      const meeting = meetingId ? await em.findOne(Meeting, { id: meetingId }, lockWrite) : null
      if (meetingId && !meeting) throw refuse('NOT_FOUND')
      if (meeting && meeting.body !== body) throw refuse('NOT_FOUND')
      if (!(await heldHere(em, await holdings(em, actor.id, LockMode.PESSIMISTIC_READ), body)).has(permission)) throw forbidden()
      return work(em, meeting)
    }))
  } catch (error) {
    if (lockTimeout(error)) throw refuse('CHANGED')
    throw error
  }
}
// Builds an audit entry. `changes` carries field names, never notes or details.
export const entry = (action: string, recordType: string, recordId: string, body: Body, changes?: Entry['changes']): Entry => ({ action, recordType, recordId, body, ...(changes ? { changes } : {}) })
const stateOf = (m: Meeting): MeetingState => ({ id: m.id, body: m.body, kind: m.kind, status: m.status, startsAt: m.startsAt, endsAt: m.endsAt })

// ---------- what a person typed ----------
const DAY = /^\d{4}-\d{2}-\d{2}$/, TIME = /^([01]\d|2[0-3]):([0-5]\d)$/
const record = (value: unknown): Record<string, unknown> => { if (!value || typeof value !== 'object' || Array.isArray(value)) throw refuse('BAD_INPUT'); return value as Record<string, unknown> }
const GAP = 'That time does not exist on that night: the clocks go forward.'
// A local day with a start and an end clock time becomes two instants; an end at or before the start is on the next local day. A time the clocks skip is refused.
function span(day: unknown, start: unknown, end: unknown, zone: string): { startsAt: Date; endsAt: Date } {
  if (typeof day !== 'string' || typeof start !== 'string' || typeof end !== 'string' || !DAY.test(day) || !TIME.test(start) || !TIME.test(end)) throw refuse('BAD_INPUT')
  let s, e
  try { s = zonedInstant(day, start, zone); e = zonedInstant(end <= start ? nextDay(day) : day, end, zone) } catch { throw refuse('BAD_INPUT') }
  if (s.kind === 'gap' || e.kind === 'gap') throw refuse('BAD_INPUT', GAP)
  const year = Number(day.slice(0, 4))
  if (year < 2000 || year > 2200) throw refuse('BAD_INPUT')
  return { startsAt: s.at, endsAt: e.at }
}
const clockOf = (at: Date, zone: string) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, hourCycle: 'h23', hour: '2-digit', minute: '2-digit' }).format(at)
const kindOf = (value: unknown): (typeof KINDS)[number] => { const kind = value ?? 'regular'; if (!(KINDS as readonly unknown[]).includes(kind)) throw refuse('BAD_INPUT'); return kind as (typeof KINDS)[number] }
const detailsOf = (input: Record<string, unknown>) => ({
  title: text(input.title, 150, false), place: text(input.place, 200, false), notes: text(input.notes, 2000, false), dispensationNote: text(input.dispensationNote, 300, false),
})

// ---------- what a person sees ----------
const view = (m: Meeting, warnings: ReturnType<typeof warningsFor>) => ({
  id: m.id, body: m.body as Body, kind: m.kind, status: m.status, title: m.title, startsAt: iso(m.startsAt), endsAt: iso(m.endsAt), zone: m.zone, place: m.place, notes: m.notes,
  dispensationNote: m.dispensationNote, version: iso(m.updatedAt), warnings, // `version` is what an edit sends back
})
export type MeetingView = ReturnType<typeof view>
const itemView = (i: MeetingItem) => ({ id: i.id, position: i.position, typeId: i.typeId, title: i.title, detail: i.detail, officeId: i.officeId })
export type ItemView = ReturnType<typeof itemView>

const inOrder = (em: EntityManager, meetingId: string) => em.find(MeetingItem, { meetingId }, { orderBy: [{ position: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }], refresh: true })
// Positions are 1..n with no gap, rewritten in the transaction that changed the list (the index is not unique, so a swap never collides).
async function renumber(em: EntityManager, items: MeetingItem[]) {
  items.forEach((item, i) => { item.position = i + 1 })
  await em.flush()
}
const clean = (list: Meeting[]) => list.map((m) => ({ id: m.id, status: m.status, startsAt: m.startsAt, zone: m.zone }))
const warned = (m: Meeting, around: Meeting[]) => warningsFor(m.body as Body, m, clean(around.filter((o) => o.id !== m.id)))

// Meetings from a day to a day (both optional, YYYY-MM-DD in the installation's zone, the last day not included), soonest first, at most 500.
export async function listMeetings(bodyValue: unknown, range: { from?: unknown; to?: unknown } = {}): Promise<MeetingView[]> {
  const body = asBody(bodyValue)
  await member('meetings.view', body)
  const zone = await lodgeZone(), from = when(range.from, zone), to = when(range.to, zone)
  const rows = await (await entityManager()).find(Meeting, { body, ...(from || to ? { startsAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lt: to } : {}) } } : {}) }, { orderBy: { startsAt: 'asc', id: 'asc' }, limit: LIST_MAX })
  return rows.map((m) => view(m, warned(m, rows)))
}

/**
 * One meeting with its items and warnings. Needs meetings.view in its body; NOT_FOUND for another body's meeting.
 */
export async function getMeeting(idValue: unknown): Promise<MeetingView & { items: ItemView[] }> {
  const { id, body } = await ofMeeting('meetings.view', idValue)
  const em = await entityManager()
  const m = await em.findOne(Meeting, { id })
  if (!m || m.body !== body) throw refuse('NOT_FOUND')
  const near = await em.find(Meeting, { body, startsAt: { $gte: new Date(m.startsAt.getTime() - 2 * 86_400_000), $lt: new Date(m.startsAt.getTime() + 2 * 86_400_000) } })
  return { ...view(m, warned(m, near)), items: (await inOrder(em, id)).map(itemView) }
}

/**
 * Needs meetings.edit in the body. Refuses EXISTS for the same start and kind. The Installation hook can add entries in the same transaction.
 */
export async function createMeeting(bodyValue: unknown, value: unknown): Promise<{ id: string }> {
  const body = asBody(bodyValue), input = record(value)
  const actor = await member('meetings.edit', body)
  const zone = await lodgeZone(), kind = kindOf(input.kind), { startsAt, endsAt } = span(input.day, input.start, input.end, zone), details = detailsOf(input)
  return mutate(actor, 'meetings.edit', body, null, async (em) => {
    if (await em.count(Meeting, { body, startsAt, kind })) throw refuse('EXISTS')
    const m = em.create(Meeting, { body, kind, status: 'planned', startsAt, endsAt, zone, ...details, createdBy: actor.id, createdByOffice: actor.officeId })
    await em.flush()
    const more = await onMeetingChanged(em, null, stateOf(m))
    return { result: { id: m.id }, entry: [entry('meeting.created', 'meeting', m.id, body, { kind: { from: null, to: kind }, startsAt: { from: null, to: iso(startsAt) } }), ...more] }
  })
}

/**
 * Needs meetings.edit. `expectedVersion` is the `version` the person saw: CHANGED when the meeting moved on. Returns 'unchanged' when nothing differs.
 */
export async function editMeeting(idValue: unknown, expectedVersion: unknown, value: unknown): Promise<'saved' | 'unchanged'> {
  const { actor, id, body } = await ofMeeting('meetings.edit', idValue)
  const input = record(value)
  if (typeof expectedVersion !== 'string') throw refuse('BAD_INPUT')
  const kind = kindOf(input.kind), details = detailsOf(input), now = await lodgeZone()
  try {
    return await mutate(actor, 'meetings.edit', body, id, async (em, m) => {
      if (!m) throw refuse('NOT_FOUND')
      if (iso(m.updatedAt) !== expectedVersion) throw refuse('CHANGED')
      // The time is read again only when it was changed: a meeting made in another zone keeps its zone and its instants while its day and clock times are as they were.
      const same = input.day === dayKey(m.startsAt, m.zone) && input.start === clockOf(m.startsAt, m.zone) && input.end === clockOf(m.endsAt, m.zone)
      const { startsAt, endsAt } = same ? m : span(input.day, input.start, input.end, now), zone = same ? m.zone : now
      const before = stateOf(m), was = { kind: m.kind, startsAt: iso(m.startsAt), endsAt: iso(m.endsAt), zone: m.zone }
      const fields = [kind !== m.kind && 'kind', iso(startsAt) !== was.startsAt && 'start', iso(endsAt) !== was.endsAt && 'end', ...(['title', 'place', 'notes', 'dispensationNote'] as const).filter((f) => details[f] !== m[f])].filter(Boolean)
      if (!fields.length) throw refuse('UNCHANGED')
      if (kind !== m.kind || iso(startsAt) !== was.startsAt) {
        const twin = await em.count(Meeting, { body, startsAt, kind, id: { $ne: id } })
        if (twin) throw refuse('EXISTS')
      }
      Object.assign(m, { kind, startsAt, endsAt, zone, ...details })
      await em.flush()
      const more = await onMeetingChanged(em, before, stateOf(m))
      return { result: 'saved' as const, entry: [entry('meeting.edited', 'meeting', id, body, { ...changed(was, { kind, startsAt: iso(startsAt), endsAt: iso(endsAt), zone }, ['kind', 'startsAt', 'endsAt', 'zone']), fields: { from: null, to: fields.join(', ') } }), ...more] }
    })
  } catch (error) {
    if ((error as { code?: string }).code === 'UNCHANGED') return 'unchanged'
    throw error
  }
}

// planned to held or cancelled, held or cancelled back to planned (a meeting marked held by mistake, or a cancelled one that goes ahead). Held to cancelled is not a thing.
const MOVES: Record<string, readonly string[]> = { planned: ['held', 'cancelled'], held: ['planned'], cancelled: ['planned'] }
// 'applied' or 'waiting': the meeting was an Installation's and was marked held (the officers changed now, or not yet).
export async function setMeetingStatus(idValue: unknown, statusValue: unknown, expectedVersion: unknown): Promise<'saved' | 'applied' | 'waiting'> {
  const { actor, id, body } = await ofMeeting('meetings.edit', idValue)
  if (typeof statusValue !== 'string' || !(STATUSES as readonly string[]).includes(statusValue) || typeof expectedVersion !== 'string') throw refuse('BAD_INPUT')
  const seen: { before?: MeetingState; after?: MeetingState } = {}
  const result = await mutate(actor, 'meetings.edit', body, id, async (em, m) => {
    if (!m) throw refuse('NOT_FOUND')
    if (iso(m.updatedAt) !== expectedVersion) throw refuse('CHANGED')
    if (!MOVES[m.status]?.includes(statusValue)) throw refuse('BAD_INPUT')
    const before = stateOf(m), from = m.status
    m.status = statusValue
    await em.flush()
    const more = await onMeetingChanged(em, before, stateOf(m))
    seen.before = before; seen.after = stateOf(m)
    return { result: 'saved' as const, entry: [entry('meeting.status', 'meeting', id, body, { status: { from, to: statusValue } }), ...more] }
  })
  // After the commit, and only the last attempt's state: a meeting marked held applies a confirmed Installation now. Best effort: the tick does it otherwise, and says so when it cannot.
  const applied = seen.before && seen.after ? await afterMeetingCommitted(seen.before, seen.after).catch((error) => { console.error('Applying the Installation failed:', (error as { code?: string }).code ?? (error as Error).name); return 'waiting' as const }) : null
  return applied ?? result
}

// ---------- a pattern: "the third Friday of September, November, January and March" for one season ----------
function patternOf(value: unknown, zone: string) {
  const p = record(value)
  const nth = p.nth === 'last' ? 'last' : Number(p.nth), weekday = Number(p.weekday), startYear = Number(p.startYear), firstMonth = Number(p.firstMonth)
  const months = Array.isArray(p.months) ? p.months.map(Number) : null
  if (!(nth === 'last' || (Number.isInteger(nth) && nth >= 1 && nth <= 5)) || !months || !months.length || months.length > SEASON_MAX_MONTHS) throw refuse('BAD_INPUT')
  if (typeof p.start !== 'string' || typeof p.end !== 'string' || !TIME.test(p.start) || !TIME.test(p.end) || startYear < 2000 || startYear > 2199) throw refuse('BAD_INPUT')
  const pattern = { nth, weekday, months, startYear, firstMonth, start: p.start, end: p.end, zone } as Parameters<typeof expandSeason>[0]
  try { expandSeason(pattern) } catch { throw refuse('BAD_INPUT') }
  return pattern
}
const existing = (em: EntityManager, body: Body, list: Occurrence[]) => list.length ? em.find(Meeting, { body, kind: 'regular', startsAt: { $in: list.map((o) => o.startsAt) } }, { fields: ['startsAt'] }) : Promise.resolve([])

/**
 * The meetings a pattern would make, with warnings and which already exist. Needs meetings.edit in the body. Writes nothing.
 */
export async function previewPattern(bodyValue: unknown, value: unknown) {
  const body = asBody(bodyValue)
  await member('meetings.edit', body)
  const zone = await lodgeZone(), list = expandSeason(patternOf(value, zone))
  const em = await entityManager()
  const there = new Set((await existing(em, body, list)).map((m) => m.startsAt.getTime()))
  const first = list[0], last = list.at(-1)
  const around = first && last ? await em.find(Meeting, { body, startsAt: { $gte: addInstant(first.startsAt, -2), $lt: addInstant(last.startsAt, 2) } }) : []
  return list.map((o) => ({ day: o.day, startsAt: iso(o.startsAt), endsAt: iso(o.endsAt), problems: o.problems, exists: there.has(o.startsAt.getTime()), warnings: warningsFor(body, { kind: 'regular', startsAt: o.startsAt, zone }, clean(around)) }))
}
const addInstant = (at: Date, days: number) => new Date(at.getTime() + days * 86_400_000)

// The server works the list out again from the pattern, whatever the browser showed. `skipDays` are the days the person unticked. A meeting already there is skipped.
export async function createFromPattern(bodyValue: unknown, value: unknown, skipDaysValue: unknown = []): Promise<{ created: number; skipped: number }> {
  const body = asBody(bodyValue)
  const actor = await member('meetings.edit', body)
  const zone = await lodgeZone(), all = expandSeason(patternOf(value, zone))
  if (!Array.isArray(skipDaysValue) || skipDaysValue.length > 366 || skipDaysValue.some((d) => typeof d !== 'string' || !DAY.test(d))) throw refuse('BAD_INPUT')
  const skipDays = new Set<string>(skipDaysValue), wanted = all.filter((o) => !skipDays.has(o.day))
  if (wanted.some((o) => o.problems.length)) throw refuse('BAD_INPUT', GAP)
  try {
    return await mutate(actor, 'meetings.edit', body, null, async (em) => {
      const there = new Set((await existing(em, body, wanted)).map((m) => m.startsAt.getTime()))
      const fresh = wanted.filter((o) => !there.has(o.startsAt.getTime()))
      if (!fresh.length) throw refuse('NOTHING_TO_ADD', { created: 0, skipped: all.length })
      const made = fresh.map((o) => em.create(Meeting, { body, kind: 'regular', status: 'planned', startsAt: o.startsAt, endsAt: o.endsAt, zone, createdBy: actor.id, createdByOffice: actor.officeId }))
      await em.flush() // a twin made meanwhile fails here on the unique key: retrying runs the whole thing again and finds it
      return { result: { created: made.length, skipped: all.length - made.length }, entry: made.map((m) => entry('meeting.created', 'meeting', m.id, body, { kind: { from: null, to: 'regular' }, startsAt: { from: null, to: iso(m.startsAt) } })) }
    })
  } catch (error) {
    if ((error as { code?: string }).code === 'NOTHING_TO_ADD') return (error as { detail: { created: number; skipped: number } }).detail
    throw error
  }
}

// ---------- the work to be done ----------
async function officeOfBody(em: EntityManager, officeId: unknown, body: Body): Promise<string | null> {
  if (officeId === undefined || officeId === null || officeId === '') return null
  const id = uuid(officeId)
  if (id === ADMIN_OFFICE_ID || !(await em.findOne(Office, { id, body, archivedAt: null }, { fields: ['id'] }))) throw refuse('BAD_INPUT') // the other body's office is not this meeting's
  return id
}

// `{ typeId }` (a type the lodge added) or `{ title }` (a standard one, or typed freely); `detail` and `officeId` (the office responsible) are optional.
export async function addItem(meetingIdValue: unknown, value: unknown): Promise<{ id: string }> {
  const { actor, id, body } = await ofMeeting('meetings.edit', meetingIdValue)
  const input = record(value), detail = text(input.detail, 2000, false)
  return mutate(actor, 'meetings.edit', body, id, async (em) => {
    let title: string, typeId: string | null = null
    if (input.typeId !== undefined && input.typeId !== null && input.typeId !== '') {
      const type = await em.findOne(MeetingWorkType, { id: uuid(input.typeId), body, archivedAt: null })
      if (!type) throw refuse('BAD_INPUT')
      title = type.name; typeId = type.id
    } else title = text(input.title, 150, true)!
    const officeId = await officeOfBody(em, input.officeId, body)
    const items = await inOrder(em, id)
    if (items.length >= ITEMS_MAX) throw refuse('TOO_MANY')
    const item = em.create(MeetingItem, { meetingId: id, position: items.length + 1, typeId, title, detail, officeId })
    await em.flush()
    return { result: { id: item.id }, entry: entry('meeting.item.added', 'meeting', id, body, { item: { from: null, to: item.id } }) }
  })
}

// Changes an item's title, detail or office. Needs meetings.edit; 'unchanged' when nothing differs.
export async function editItem(meetingIdValue: unknown, itemIdValue: unknown, value: unknown): Promise<'saved' | 'unchanged'> {
  const { actor, id, body } = await ofMeeting('meetings.edit', meetingIdValue)
  const itemId = uuid(itemIdValue), input = record(value), title = text(input.title, 150, true), detail = text(input.detail, 2000, false)
  try {
    return await mutate(actor, 'meetings.edit', body, id, async (em) => {
      const item = await em.findOne(MeetingItem, { id: itemId, meetingId: id }, { refresh: true })
      if (!item) throw refuse('NOT_FOUND')
      const officeId = await officeOfBody(em, input.officeId, body)
      const fields = [title !== item.title && 'title', detail !== item.detail && 'detail', officeId !== item.officeId && 'office'].filter(Boolean)
      if (!fields.length) throw refuse('UNCHANGED')
      Object.assign(item, { title, detail, officeId })
      await em.flush()
      return { result: 'saved' as const, entry: entry('meeting.item.edited', 'meeting', id, body, { item: { from: itemId, to: fields.join(', ') } }) }
    })
  } catch (error) {
    if ((error as { code?: string }).code === 'UNCHANGED') return 'unchanged'
    throw error
  }
}

// Removes one item and closes the gap in the numbering. Needs meetings.edit.
export async function removeItem(meetingIdValue: unknown, itemIdValue: unknown): Promise<'saved'> {
  const { actor, id, body } = await ofMeeting('meetings.edit', meetingIdValue)
  const itemId = uuid(itemIdValue)
  return mutate(actor, 'meetings.edit', body, id, async (em) => {
    const items = await inOrder(em, id), item = items.find((i) => i.id === itemId)
    if (!item) throw refuse('NOT_FOUND')
    em.remove(item)
    await renumber(em, items.filter((i) => i !== item))
    return { result: 'saved' as const, entry: entry('meeting.item.removed', 'meeting', id, body, { item: { from: itemId, to: null } }) }
  })
}

// Moves an item one place 'up' or 'down'; 'unchanged' when it is already first or last. Needs meetings.edit.
export async function moveItem(meetingIdValue: unknown, itemIdValue: unknown, direction: unknown): Promise<'saved' | 'unchanged'> {
  const { actor, id, body } = await ofMeeting('meetings.edit', meetingIdValue)
  const itemId = uuid(itemIdValue)
  if (direction !== 'up' && direction !== 'down') throw refuse('BAD_INPUT')
  try {
    return await mutate(actor, 'meetings.edit', body, id, async (em) => {
      const items = await inOrder(em, id), at = items.findIndex((i) => i.id === itemId), to = direction === 'up' ? at - 1 : at + 1
      if (at < 0) throw refuse('NOT_FOUND')
      if (to < 0 || to >= items.length) throw refuse('UNCHANGED') // already first or last
      items.splice(to, 0, ...items.splice(at, 1))
      await renumber(em, items)
      return { result: 'saved' as const, entry: entry('meeting.item.moved', 'meeting', id, body, { item: { from: itemId, to: direction } }) }
    })
  } catch (error) {
    if ((error as { code?: string }).code === 'UNCHANGED') return 'unchanged'
    throw error
  }
}

// ---------- what the lodge adds to the list of work (the standard list is in code) ----------
// The standard work for the body and the lodge's own additions. Needs meetings.view.
export async function listWorkTypes(bodyValue: unknown): Promise<{ standard: string[]; own: { id: string; name: string }[] }> {
  const body = asBody(bodyValue)
  await member('meetings.view', body)
  const own = await (await entityManager()).find(MeetingWorkType, { body, archivedAt: null }, { orderBy: { sortOrder: 'asc', name: 'asc' } })
  return { standard: STANDARD_WORK[body], own: own.map((t) => ({ id: t.id, name: t.name })) }
}

// Adds a kind of work to the body's list. Needs meetings.edit; EXISTS when it matches a standard or live own name.
export async function addWorkType(bodyValue: unknown, nameValue: unknown): Promise<{ id: string }> {
  const body = asBody(bodyValue)
  const actor = await member('meetings.edit', body)
  const name = text(nameValue, 150, true)!
  return mutate(actor, 'meetings.edit', body, null, async (em) => {
    if (STANDARD_WORK[body].some((s) => s.toLowerCase() === name.toLowerCase())) throw refuse('EXISTS')
    const same = await em.findOne(MeetingWorkType, { body, name }) // names are unique in a body; an archived one comes back
    if (same && !same.archivedAt) throw refuse('EXISTS')
    const last = await em.find(MeetingWorkType, { body }, { orderBy: { sortOrder: 'desc' }, limit: 1 })
    const type = same ?? em.create(MeetingWorkType, { body, name, sortOrder: (last[0]?.sortOrder ?? 0) + 1 })
    type.archivedAt = null
    await em.flush()
    return { result: { id: type.id }, entry: entry('meeting.worktype.added', 'meeting_work_type', type.id, body) }
  })
}

// Hides an own work type from new use; items already using it keep their title. Needs meetings.edit; ALREADY_ARCHIVED when done.
export async function archiveWorkType(idValue: unknown): Promise<'saved'> {
  const { actor, id, body } = await ofWorkType('meetings.edit', idValue)
  return mutate(actor, 'meetings.edit', body, null, async (em) => {
    const type = await em.findOne(MeetingWorkType, { id }, lockWrite)
    if (!type || type.body !== body) throw refuse('NOT_FOUND')
    if (type.archivedAt) throw refuse('ALREADY_ARCHIVED')
    type.archivedAt = new Date()
    await em.flush()
    return { result: 'saved' as const, entry: entry('meeting.worktype.archived', 'meeting_work_type', id, body) }
  })
}
