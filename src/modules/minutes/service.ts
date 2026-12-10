import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { changedByOther, entityManager, retrying } from '../../platform/db'
import { makePdf, type Block } from '../../platform/pdf'
import { requirePerson } from '../auth/session'
import { audited, type Entry } from '../audit/service'
import { adopt, checkQuota, discard, moveGenerated, retire, write } from '../files/generated'
import { degree } from '../files/shared'
import { memberAccess } from '../members/access'
import { Membership, Person } from '../members/entities'
import { erasedActors } from '../members/erased'
import { actorShown } from '../members/names'
import { refuse, uuid, type Officer } from '../members/shared'
import { Meeting } from '../meetings/entities'
import { forbidden, heldHere, holdings, requireForRecord, requireSession } from '../offices/guard'
import { isBody, type Body } from '../offices/permissions'
import { Minutes, MinutesVersion } from './entities'

// The minutes of held meetings (docs/research/plan-minutes.md, issue 145). THE RULES EVERY FUNCTION HERE FOLLOWS:
//  - Writing needs minutes.manage in the body of the meeting, checked first and again inside the transaction after the locks (the meeting's row, then the minutes' row). A record of another body, or
//    that does not exist, is answered NOT_FOUND to a person who holds the right somewhere.
//  - Reading needs no permission: a linked active or honorary member of the body whose degree is at or above the minutes' degree sees CONFIRMED minutes (the rule of files: offices and the Administrator add nothing).
//    A draft, and the earlier versions, are seen only by holders of minutes.manage. Anything a person may not see is "not there" (null).
//  - A degree is never set above the officer's own. Audit entries carry no text and `visibleRank` = the degree.
//  - Versions are added and never changed. Confirmed minutes are not edited: a correction is a new version with a reason; the earlier ones stay.
// Errors have a `code`: FORBIDDEN, NOT_FOUND, BAD_INPUT, ABOVE_DEGREE, EXISTS (minutes of that meeting are there), NOT_HELD (the meeting was not held), NOT_DRAFT, NOT_NEXT (the confirming meeting is not the very next held one), NOT_CONFIRMED, QUOTA (no room in the files), CHANGED.
// shortcut: the text is kept to 15000 characters so that a `text` column (64 KB of utf8mb4) always holds it; upgrade with a mediumtext column if lodges write longer minutes.
// Longest text of a version, in characters.
export const TEXT_MAX = 15000
const lockWrite = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const
const lockTimeout = (error: unknown) => { const { errno, code } = (error ?? {}) as { errno?: number; code?: string }; return errno === 1205 || code === 'ER_LOCK_WAIT_TIMEOUT' || code === '55P03' }
const asBody = (value: unknown): Body => { if (!isBody(value)) throw refuse('BAD_INPUT'); return value }
const entry = (action: string, m: Minutes, extra?: Entry['changes']): Entry => ({ action, recordType: 'minutes', recordId: m.id, body: m.body as Body, visibleRank: m.minRank, ...(extra ? { changes: extra } : {}) })

function minutesText(value: unknown): string {
  if (typeof value !== 'string') throw refuse('BAD_INPUT')
  const text = value.replace(/\r\n?/g, '\n').trim()
  if (!text || text.length > TEXT_MAX || /[\p{Cc}‪-‮⁦-⁩]/u.test(text.replace(/[\n\t]/g, ' '))) throw refuse('BAD_INPUT')
  return text
}
function reasonText(value: unknown, needed: boolean): string | null {
  if (value === undefined || value === null || value === '') { if (needed) throw refuse('BAD_INPUT'); return null }
  if (typeof value !== 'string') throw refuse('BAD_INPUT')
  const text = value.trim()
  if (!text || text.length > 300 || /\p{Cc}/u.test(text)) throw refuse('BAD_INPUT')
  return text
}

// The scope of the minutes (or meeting) named by an id, read before the guard is asked.
async function ofMinutes(value: unknown): Promise<{ actor: Officer; id: string; body: Body; meetingId: string }> {
  await requireSession()
  let found: Pick<Minutes, 'id' | 'body' | 'meetingId'> | null = null
  try { found = await (await entityManager()).findOne(Minutes, { id: uuid(value) }, { fields: ['id', 'body', 'meetingId'] }) } catch { /* not an id */ }
  const actor = await requireForRecord('minutes.manage', found && isBody(found.body) ? found.body : 'any')
  if (!actor.id) throw forbidden()
  if (!found) throw refuse('NOT_FOUND')
  return { actor: actor as Officer, id: found.id, body: found.body as Body, meetingId: found.meetingId }
}

// The one door for writing: locks the meeting, then the minutes (when there are some), looks at the right again, and runs the work with the audit entry in the same transaction.
async function mutate<T>(actor: Officer, body: Body, meetingId: string, minutesId: string | null, work: (em: EntityManager, meeting: Meeting, minutes: Minutes | null) => Promise<{ result: T; entry: Entry | Entry[] }>): Promise<T> {
  try {
    return await retrying(() => audited(actor, async (em) => {
      const meeting = await em.findOne(Meeting, { id: meetingId }, lockWrite)
      if (!meeting || meeting.body !== body) throw refuse('NOT_FOUND')
      const minutes = minutesId ? await em.findOne(Minutes, { id: minutesId }, lockWrite) : null
      if (minutesId && (!minutes || minutes.body !== body)) throw refuse('NOT_FOUND')
      if (!(await heldHere(em, await holdings(em, actor.id, LockMode.PESSIMISTIC_READ), body)).has('minutes.manage')) throw forbidden()
      return work(em, meeting, minutes)
    }))
  } catch (error) {
    if (lockTimeout(error) || changedByOther(error)) throw refuse('CHANGED')
    throw error
  }
}
// The officer's own degree, after the locks: a person who is not a linked member of the body with a degree manages nothing there.
async function ownRank(em: EntityManager, actor: Officer, body: Body): Promise<number> {
  const access = await memberAccess(em, actor.id, body)
  if (!access || access.rank < 1) throw forbidden()
  return access.rank
}
// The first held meeting of the body that starts after `meeting`: the only one that may confirm its minutes.
const nextHeld = async (em: EntityManager, body: Body, meeting: Meeting) => (await em.find(Meeting, { body, status: 'held', startsAt: { $gt: meeting.startsAt } }, { orderBy: { startsAt: 'asc', id: 'asc' }, limit: 1, refresh: true }))[0] ?? null
const nextNumber = async (em: EntityManager, minutesId: string) => ((await em.find(MinutesVersion, { minutesId }, { fields: ['number'], orderBy: { number: 'desc' }, limit: 1 }))[0]?.number ?? 0) + 1
const addVersion = async (em: EntityManager, minutesId: string, actor: Officer, text: string, reason: string | null) => {
  const number = await nextNumber(em, minutesId)
  em.create(MinutesVersion, { minutesId, number, text, reason, authorUserId: actor.id, authorName: actor.name, authorOffice: actor.officeName ?? '' })
  return number
}

// Start the minutes of a held meeting: version 1, at a degree at or below the officer's own.
export async function draftMinutes(meetingIdValue: unknown, input: Record<string, unknown>): Promise<{ id: string }> {
  await requireSession()
  let meetingId: string, body: Body | null = null
  try { meetingId = uuid(meetingIdValue) } catch { meetingId = '' }
  if (meetingId) { const m = await (await entityManager()).findOne(Meeting, { id: meetingId }, { fields: ['id', 'body'] }); body = m && isBody(m.body) ? m.body : null }
  const actor = (await requireForRecord('minutes.manage', body ?? 'any')) as Officer
  if (!actor.id) throw forbidden()
  if (!body) throw refuse('NOT_FOUND')
  const text = minutesText(input.text), minRank = degree(input.minRank)
  return mutate(actor, body, meetingId, null, async (em, meeting) => {
    if (meeting.status !== 'held') throw refuse('NOT_HELD')
    if (await em.count(Minutes, { meetingId })) throw refuse('EXISTS')
    if (minRank > (await ownRank(em, actor, body))) throw refuse('ABOVE_DEGREE')
    const m = em.create(Minutes, { body, meetingId, minRank, status: 'draft' })
    await em.flush()
    await addVersion(em, m.id, actor, text, null)
    return { result: { id: m.id }, entry: entry('minutes.drafted', m) }
  })
}

// Save the text as a new version. Draft: any save. Confirmed: only a correction, which must say why; the earlier versions stay and the PDF, if there is one, is out of date until made again.
export async function saveMinutes(idValue: unknown, input: Record<string, unknown>): Promise<{ version: number }> {
  const { actor, id, body, meetingId } = await ofMinutes(idValue)
  const text = minutesText(input.text)
  return mutate(actor, body, meetingId, id, async (em, _meeting, m) => {
    const reason = reasonText(input.reason, m!.status === 'confirmed')
    if (m!.minRank > (await ownRank(em, actor, body))) throw refuse('NOT_FOUND')
    const version = await addVersion(em, id, actor, text, reason)
    m!.updatedAt = new Date()
    await em.flush()
    return { result: { version }, entry: entry(m!.status === 'confirmed' ? 'minutes.corrected' : 'minutes.saved', m!) }
  })
}

// Confirm: the next meeting approved them. That meeting is the very next held meeting of the same body after the minutes' own (NOT_NEXT otherwise); the Master (First Principal) who presided is a present member of the body.
export async function confirmMinutes(idValue: unknown, input: Record<string, unknown>): Promise<void> {
  const { actor, id, body, meetingId } = await ofMinutes(idValue)
  const confirmingId = uuid(input.confirmingMeetingId), chairId = uuid(input.chairPersonId)
  await mutate(actor, body, meetingId, id, async (em, meeting, m) => {
    if (m!.status !== 'draft') throw refuse('NOT_DRAFT')
    const confirming = await em.findOne(Meeting, { id: confirmingId }, { refresh: true })
    if (!confirming || confirming.body !== body || confirming.status !== 'held' || confirming.startsAt.getTime() <= meeting.startsAt.getTime()) throw refuse('BAD_INPUT')
    if ((await nextHeld(em, body, meeting))?.id !== confirmingId) throw refuse('NOT_NEXT') // only the very next held meeting of the body approves the minutes (owner's decision, #145)
    const person = await em.findOne(Person, { id: chairId, anonymisedAt: null, deletedAt: null })
    if (!person || !(await em.count(Membership, { personId: chairId, body, erasedAt: null, currentStatus: { $in: ['active', 'honorary'] } }))) throw refuse('BAD_INPUT')
    if (m!.minRank > (await ownRank(em, actor, body))) throw refuse('NOT_FOUND')
    m!.status = 'confirmed'; m!.confirmedByMeetingId = confirmingId; m!.confirmedAt = new Date(); m!.chairPersonId = chairId; m!.updatedAt = new Date()
    await em.flush()
    return { result: undefined, entry: entry('minutes.confirmed', m!) }
  })
}

// Change who may read them, and the degree of their PDF with it. Both the old and the new degree must be at or below the officer's own.
export async function setMinutesDegree(idValue: unknown, rankValue: unknown): Promise<void> {
  const { actor, id, body, meetingId } = await ofMinutes(idValue)
  const to = degree(rankValue)
  await mutate(actor, body, meetingId, id, async (em, _meeting, m) => {
    const own = await ownRank(em, actor, body)
    if (m!.minRank > own) throw refuse('NOT_FOUND')
    if (to > own) throw refuse('ABOVE_DEGREE')
    if (to === m!.minRank) throw refuse('UNCHANGED')
    const higher = Math.max(m!.minRank, to)
    m!.minRank = to
    if (m!.pdfFileId) await moveGenerated(em, m!.pdfFileId, to)
    await em.flush()
    return { result: undefined, entry: { ...entry('minutes.degree', m!), visibleRank: higher } }
  })
}

const longDay = (at: Date, zone: string) => new Intl.DateTimeFormat('en-GB', { timeZone: zone, dateStyle: 'long' }).format(at)
// The title of the person who presides, by body.
const HEAD = { lodge: 'Worshipful Master', chapter: 'First Principal' } as const

// Make the PDF of confirmed minutes (the current version) and keep it in Files at the minutes' degree, replacing the earlier PDF. The bytes are written first and removed if the transaction fails.
export async function issueMinutesPdf(idValue: unknown): Promise<{ fileId: string }> {
  const { actor, id, body, meetingId } = await ofMinutes(idValue)
  const em = await entityManager()
  const m = await em.findOne(Minutes, { id }, { refresh: true }), meeting = await em.findOne(Meeting, { id: meetingId }, { refresh: true })
  if (!m || !meeting || m.status !== 'confirmed') throw refuse('NOT_CONFIRMED')
  const [version] = await em.find(MinutesVersion, { minutesId: id }, { orderBy: { number: 'desc' }, limit: 1, refresh: true })
  const confirming = await em.findOne(Meeting, { id: m.confirmedByMeetingId ?? '' }), chair = await em.findOne(Person, { id: m.chairPersonId ?? '' })
  const blocks: Block[] = [
    { heading: 'The meeting' },
    { paragraph: [`${longDay(meeting.startsAt, meeting.zone)}`, meeting.place ? `at ${meeting.place}` : ''].filter(Boolean).join(', ') },
    { heading: 'Minutes' },
    ...version!.text.split(/\n{2,}/).map((paragraph) => ({ paragraph })),
    { heading: 'Confirmation' },
    { paragraph: `Confirmed at the meeting of ${confirming ? longDay(confirming.startsAt, confirming.zone) : 'a later date'}, the ${HEAD[body]}${chair ? `, ${chair.firstName} ${chair.lastName}` : ''}, presiding.` },
    { table: { head: ['Version', 'Written by', 'Office', 'Saved'], rows: [[String(version!.number), actorShown(await erasedActors(em, body), version!.authorUserId, version!.authorName), version!.authorOffice, longDay(version!.createdAt, meeting.zone)]] } },
  ]
  const label = meeting.title ?? `${body === 'lodge' ? 'Lodge' : 'Chapter'} meeting`
  const bytes = makePdf({ title: `Minutes: ${label}, ${longDay(meeting.startsAt, meeting.zone)}`, blocks })
  const made = await write(bytes)
  try {
    await mutate(actor, body, meetingId, id, async (tx, _meeting, locked) => {
      if (locked!.status !== 'confirmed') throw refuse('NOT_CONFIRMED')
      const own = await ownRank(tx, actor, body)
      if (locked!.minRank > own) throw refuse('NOT_FOUND')
      const latest = await tx.find(MinutesVersion, { minutesId: id }, { orderBy: { number: 'desc' }, limit: 1, refresh: true })
      if (latest[0]?.number !== version!.number) throw refuse('CHANGED') // corrected while the PDF was made
      if (locked!.pdfFileId) await retire(tx, locked!.pdfFileId, actor)
      await checkQuota(tx, made.size)
      adopt(tx, made, actor, { body, minRank: locked!.minRank, title: `Minutes: ${label}, ${longDay(meeting.startsAt, meeting.zone)}`.slice(0, 150), fileName: `minutes-${meeting.startsAt.toISOString().slice(0, 10)}.pdf` })
      locked!.pdfFileId = made.id
      await tx.flush()
      return { result: undefined, entry: entry('minutes.pdf', locked!) }
    })
  } catch (error) { discard(made.id); throw error }
  return { fileId: made.id }
}

// ---------- what a person sees ----------
// What a person who may see the minutes gets back, with the earlier versions listed only for managers.
export type MinutesView = { id: string; body: Body; meetingId: string; status: string; minRank: number; text: string; version: number; confirmedAt: string | null; pdfFileId: string | null; canManage: boolean; versions: { number: number; reason: string | null; authorName: string; authorOffice: string; createdAt: string }[] }

// Who the signed-in person is for one body: whether they hold minutes.manage and their degree (0 when not a member). Read now, never kept.
async function viewer(em: EntityManager, body: Body) {
  const person = await requirePerson()
  const manage = (await heldHere(em, await holdings(em, person.id), body)).has('minutes.manage')
  const access = await memberAccess(em, person.id, body)
  return { manage, member: !!access, rank: access?.rank ?? 0 }
}
// The degree rule is the same for everyone, managers included: minutes above a person's own degree are not there for them. Drafts only for managers.
const seen = (v: { manage: boolean; member: boolean; rank: number }, m: Minutes) => v.rank >= m.minRank && (v.manage || m.status === 'confirmed')

// The minutes, or null for anything the person may not see (an id that does not exist, a draft, a degree that is too low, another body). `version` asks for an earlier version: managers only.
export async function getMinutes(idValue: unknown, versionNumber?: unknown): Promise<MinutesView | null> {
  let id: string
  try { id = uuid(idValue) } catch { return null }
  const em = await entityManager()
  const m = await em.findOne(Minutes, { id }, { refresh: true })
  if (!m || !isBody(m.body)) return null
  const v = await viewer(em, m.body)
  if (!seen(v, m)) return null
  const versions = await em.find(MinutesVersion, { minutesId: id }, { orderBy: { number: 'asc' }, refresh: true })
  const last = versions[versions.length - 1]!
  const erased = await erasedActors(em, m.body) // an author erased in this body is shown as a former member
  const chosen = versionNumber === undefined ? last : versions.find((x) => x.number === versionNumber)
  if (!chosen || (chosen !== last && !v.manage)) return null
  return {
    id, body: m.body, meetingId: m.meetingId, status: m.status, minRank: m.minRank, text: chosen.text, version: chosen.number, confirmedAt: m.confirmedAt?.toISOString() ?? null, pdfFileId: m.pdfFileId ?? null, canManage: v.manage,
    versions: v.manage ? versions.map((x) => ({ number: x.number, reason: x.reason ?? null, authorName: actorShown(erased, x.authorUserId, x.authorName), authorOffice: x.authorOffice, createdAt: x.createdAt.toISOString() })) : [],
  }
}

// The minutes of a body this person may see, newest meeting first, with the meeting's day. No text.
export async function listMinutes(bodyValue: unknown): Promise<{ id: string; meetingId: string; status: string; startsAt: string; title: string | null }[]> {
  const body = asBody(bodyValue), em = await entityManager(), v = await viewer(em, body)
  if (!v.member) throw forbidden() // as the list of files: a person who is not a member of the body, a manager too
  if (v.rank < 1) return []
  const rows = await em.find(Minutes, { body, minRank: { $lte: v.rank }, ...(v.manage ? {} : { status: 'confirmed' }) }, { refresh: true })
  const meetings = rows.length ? await em.find(Meeting, { id: { $in: rows.map((r) => r.meetingId) } }, { fields: ['id', 'startsAt', 'title'] }) : []
  return rows.flatMap((r) => { const meeting = meetings.find((x) => x.id === r.meetingId); return meeting ? [{ id: r.id, meetingId: r.meetingId, status: r.status, startsAt: meeting.startsAt.toISOString(), title: meeting.title ?? null }] : [] }).sort((a, b) => b.startsAt.localeCompare(a.startsAt) || a.id.localeCompare(b.id))
}

// The minutes of one meeting, if this person may see them (the same rule as getMinutes), for the meeting page: the id and the status, or null. Nothing says whether minutes exist that the person may not see.
export async function minutesOfMeeting(meetingIdValue: unknown): Promise<{ id: string; status: string } | null> {
  let meetingId: string
  try { meetingId = uuid(meetingIdValue) } catch { return null }
  const em = await entityManager()
  const m = await em.findOne(Minutes, { meetingId }, { refresh: true })
  if (!m || !isBody(m.body) || !seen(await viewer(em, m.body), m)) return null
  return { id: m.id, status: m.status }
}

// What the form to confirm needs: the very next held meeting of the body after the minutes' own (none until there is one), and the members who may have presided (active or honorary). Managers who may see these minutes only.
export async function confirmChoices(idValue: unknown): Promise<{ meetings: { id: string; startsAt: string; title: string | null }[]; people: { id: string; name: string }[] }> {
  const { actor, body, meetingId, id } = await ofMinutes(idValue)
  const em = await entityManager()
  const m = await em.findOne(Minutes, { id }, { refresh: true })
  if (!m || m.minRank > ((await memberAccess(em, actor.id, body))?.rank ?? 0)) throw refuse('NOT_FOUND')
  const meeting = await em.findOne(Meeting, { id: meetingId })
  const next = meeting ? await nextHeld(em, body, meeting) : null
  const later = next ? [next] : []
  const members = await em.find(Membership, { body, erasedAt: null, currentStatus: { $in: ['active', 'honorary'] } }, { fields: ['personId'], limit: 500 })
  const people = members.length ? await em.find(Person, { id: { $in: members.map((x) => x.personId) }, anonymisedAt: null, deletedAt: null }, { fields: ['id', 'firstName', 'lastName'], orderBy: { lastName: 'asc', firstName: 'asc' } }) : []
  return { meetings: later.map((x) => ({ id: x.id, startsAt: x.startsAt.toISOString(), title: x.title ?? null })), people: people.map((x) => ({ id: x.id, name: `${x.firstName} ${x.lastName}` })) }
}
