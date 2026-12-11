import 'server-only'
import { entityManager } from '../../platform/db'
import { makePdf } from '../../platform/pdf'
import { clockIn, dayKey, longDay } from '../../platform/zone'
import { lodgeZone } from '../lodge/zone'
import { styleInputs } from '../levels/rank'
import { Membership, Person } from '../members/entities'
import { FORMER, formerLast, styledName } from '../members/names'
import type { BodyPermission } from '../offices/permissions'
import { refuse } from '../transfers/policy'
import { doorDocument, doorSheet, type DoorSheet } from './door-rules'
import { Meeting, MeetingAttendance, MeetingRecipient, MeetingReply, MeetingSummons } from './entities'
import { ofMeeting } from './service'

// The door sheet of one meeting, read only and never stored. Who may see it: the door officers (meetings.door) and, in the same body, whoever may see the replies (meetings.attend) or send the summons
// (meetings.summon). Each is asked for this meeting's body, so a right held in the other body opens nothing. Errors: FORBIDDEN, NOT_FOUND, CLOSED (a cancelled meeting has no door).
const RIGHTS: readonly BodyPermission[] = ['meetings.door', 'meetings.attend', 'meetings.summon']
const refused = (e: unknown) => ['FORBIDDEN', 'NOT_FOUND'].includes((e as Error).message) || ['FORBIDDEN', 'NOT_FOUND'].includes((e as { code?: string }).code ?? '')
async function ofDoor(idValue: unknown) {
  let first: unknown // the answer to the door right: NOT_FOUND for someone who holds it only in the other body, as every other meeting service says
  for (const right of RIGHTS) {
    try { return await ofMeeting(right, idValue) } catch (e) { if (!refused(e)) throw e; first ??= e }
  }
  throw first
}

// The door sheet of one meeting, for someone who holds one of the door rights (RIGHTS) in its body. A cancelled meeting has none.
export async function doorSheetOf(idValue: unknown): Promise<DoorSheet> {
  const { id, body } = await ofDoor(idValue)
  const em = await entityManager()
  const meeting = await em.findOne(Meeting, { id })
  if (!meeting || meeting.body !== body) throw refuse('NOT_FOUND')
  if (meeting.status === 'cancelled') throw refuse('CLOSED')
  const zone = await lodgeZone()
  const summons = await em.findOne(MeetingSummons, { meetingId: id })
  const sent = !!summons?.sentAt
  const [recipients, replies, attendance] = await Promise.all([em.find(MeetingRecipient, { meetingId: id }, { fields: ['personId'] }), em.find(MeetingReply, { meetingId: id }), em.find(MeetingAttendance, { meetingId: id }, { orderBy: { recordedAt: 'asc', id: 'asc' } })])
  const ids = [...new Set([...recipients.map((r) => r.personId), ...replies.map((r) => r.personId)])]
  const people = ids.length ? await em.find(Person, { id: { $in: ids } }) : []
  const erased = new Set((ids.length ? await em.find(Membership, { body, personId: { $in: ids }, erasedAt: { $ne: null } }, { fields: ['personId'] }) : []).map((m) => m.personId))
  const styles = await styleInputs(em, people, body)
  const name = (personId: string) => {
    const p = people.find((x) => x.id === personId)
    if (!p) return FORMER
    return erased.has(p.id) || p.anonymisedAt ? `${FORMER} ${formerLast(p.id)}` : styledName({ firstName: p.firstName, lastName: p.lastName, rank: styles.get(p.id)?.rank, override: styles.get(p.id)?.override }, body)
  }
  const replied = new Set(replies.map((r) => r.personId))
  const day = dayKey(meeting.startsAt, zone)
  return doorSheet({
    title: meeting.title ?? (body === 'lodge' ? 'Lodge meeting' : 'Chapter meeting'), when: `${longDay(day)}, ${clockIn(meeting.startsAt, zone)}`, place: meeting.place ?? null,
    diningOffered: summons?.diningOffered ?? false, sent,
    replies: replies.map((r) => ({ name: name(r.personId), attending: r.attending, dining: r.dining ?? null, guests: r.guests, guestNote: r.guestNote ?? null })),
    noReply: recipients.filter((r) => !replied.has(r.personId)).map((r) => name(r.personId)),
    visitors: attendance.flatMap((r) => (r.visitorName ? [{ name: r.visitorName, lodge: r.visitorLodge ?? null }] : [])),
  })
}

// The same sheet as a PDF, made now.
export async function doorPdfOf(idValue: unknown): Promise<Buffer> {
  const sheet = await doorSheetOf(idValue)
  const zone = await lodgeZone(), now = new Date()
  return makePdf(doorDocument(sheet, `${longDay(dayKey(now, zone))}, ${clockIn(now, zone)}`))
}
