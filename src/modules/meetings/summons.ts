import 'server-only'
import { LockMode, type EntityManager } from '@mikro-orm/core'
import { entityManager, lockTimeout, retrying } from '../../platform/db'
import { nextDay, startOfDay } from '../../platform/zone'
import { enqueue, jobStateByKey } from '../../platform/db/jobs'
import { audited, type Actor, type Entry } from '../audit/service'
import { User } from '../auth/entities'
import { isToken, sha256 } from '../auth/session'
import { sharedSettings } from '../lodge/shared'
import { lodgeZone } from '../lodge/zone'
import { styleInputs } from '../levels/rank'
import { memberAccess, requireMemberOf } from '../members/access'
import { Membership, Person } from '../members/entities'
import { Notice } from '../offices/entities'
import { addNotices, noticeHolders } from '../notices/service'
import { FORMER, formerLast, styledName } from '../members/names'
import { forbidden, heldHere, holdings, personActor } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { refuse, text, uuid } from '../transfers/policy'
import { Meeting, MeetingAttendance, MeetingRecipient, MeetingReply, MeetingSummons } from './entities'
import { entry, mutate, ofMeeting } from './service'
import { parsePrice, parseReply, parseVisitor, replyByProblem, tally } from './summons-rules'

// The summons of a meeting, the replies to it and who came (issue 146; docs/research/plan-summons.md). THE RULES, besides those of service.ts that these functions follow (own permission first, the
// meeting row locked before anything else, the change and its history entry in one transaction, the history naming fields and never what was written):
//  - The Secretary prepares and sends (meetings.summon); the Secretary and the Director of Ceremonies see the replies and record attendance (meetings.attend). Both are rights of ONE body.
//  - A member replies by being a linked, active (or honorary) member of the body, not by holding an office; a member sees only the meetings of the body they belong to, and only once the summons was sent.
//  - A reply link carries a token of 32 random bytes made by the mail job; only its SHA-256 is stored. The token can do one thing: record (and, until the meeting ends, change) that person's reply to that
//    meeting. It never signs anybody in, is not an authorisation for anything else, and is not in the history or any log. Opening the page changes nothing: only a form sent from it does. Every unusable
//    link has the one answer REPLY_LINK.
//  - No money is taken: the price is a number in minor units for the email and the page.
// Errors have a `code`: FORBIDDEN, NOT_FOUND, BAD_INPUT, CHANGED, NO_SUMMONS, CLOSED (the meeting is cancelled, held or over), PAST (it has begun), NO_REPLY_BY (no usable date for replies; sending only), NOT_STARTED (attendance before the meeting), TOO_MANY, REPLY_LINK.
// Most recipients one Send queues; most people and visitors one attendance list holds.
export const SEND_MAX = 1000, PRESENT_MAX = 1000, VISITORS_MAX = 100
const lockWrite = { lockMode: LockMode.PESSIMISTIC_WRITE, refresh: true } as const
const GOOD = ['active', 'honorary']
const iso = (d: Date) => d.toISOString()
// Job keys: one job per recipient and revision (changed) or per send number (mail), so a repeat press cannot send twice.
export const changedKey = (recipientId: string, revision: number) => `summons.changed:${recipientId}:${revision}`
export const mailKey = (recipientId: string, seq: number) => `summons.mail:${recipientId}:${seq}`

// The members of a body who can be written to: a current membership that was not erased, a person who was not anonymised or deleted.
async function membersOf(em: EntityManager, body: Body): Promise<{ person: Person; membership: Membership }[]> {
  const memberships = await em.find(Membership, { body, currentStatus: { $in: GOOD }, erasedAt: null })
  if (!memberships.length) return []
  const people = new Map((await em.find(Person, { id: { $in: memberships.map((m) => m.personId) }, anonymisedAt: null, deletedAt: null })).map((p) => [p.id, p]))
  return memberships.flatMap((membership) => { const person = people.get(membership.personId); return person ? [{ person, membership }] : [] })
}
// Where a summons goes: the address of the sign-in linked for this body, otherwise the address on the record. null when there is none: the person is counted, never guessed at.
export async function addressOf(em: EntityManager, person: Person, membership: Membership): Promise<string | null> {
  if (membership.linkedAt && person.userId) { const user = await em.findOne(User, { id: person.userId }, { fields: ['email'] }); if (user?.email) return user.email }
  return person.email ?? null
}
const shown = (person: Person, erased: boolean, style: { rank: number; override: string | null } | undefined, body: Body) =>
  erased || person.anonymisedAt ? `${FORMER} ${formerLast(person.id)}` : styledName({ firstName: person.firstName, lastName: person.lastName, rank: style?.rank, override: style?.override }, body)
const open = (m: Meeting) => m.status === 'planned' && m.endsAt.getTime() > Date.now()

// ---------- what the Secretary prepares ----------
// The summons as the Secretary edits it. `version` is what a save sends back.
export type SummonsView = { replyBy: string | null; business: string | null; diningOffered: boolean; diningDetails: string | null; diningPrice: number | null; sentAt: string | null; currency: string; version: string }
const viewOf = (s: MeetingSummons, currency: string): SummonsView => ({ replyBy: s.replyBy ? iso(s.replyBy) : null, business: s.business ?? null, diningOffered: s.diningOffered, diningDetails: s.diningDetails ?? null, diningPrice: s.diningPrice ?? null, sentAt: s.sentAt ? iso(s.sentAt) : null, currency, version: iso(s.updatedAt) })

// The meeting's summons or null when none is prepared. Needs meetings.summon in the meeting's body.
export async function getSummons(idValue: unknown): Promise<SummonsView | null> {
  const { id } = await ofMeeting('meetings.summon', idValue)
  const em = await entityManager()
  const row = await em.findOne(MeetingSummons, { meetingId: id })
  return row ? viewOf(row, (await sharedSettings()).currency) : null
}

// Makes or changes the summons (it may be changed until the meeting is over; a change sends no second email: members see it on the page). Whoever saves last wins: the meeting row is locked, so two saves are taken one after the other.
export async function saveSummons(idValue: unknown, value: unknown): Promise<'saved' | 'unchanged'> {
  const { actor, id, body } = await ofMeeting('meetings.summon', idValue)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw refuse('BAD_INPUT')
  const input = value as Record<string, unknown>
  const business = text(input.business, 4000, false), offered = input.diningOffered === true || input.diningOffered === 'on' || input.diningOffered === 'yes'
  const details = offered ? text(input.diningDetails, 300, false) : null, price = offered ? parsePrice(input.diningPrice) : null
  const replyDay = input.replyBy === undefined || input.replyBy === null || input.replyBy === '' ? null : typeof input.replyBy === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(input.replyBy) ? input.replyBy : (() => { throw refuse('BAD_INPUT') })()
  const zone = await lodgeZone()
  // The end of that day in the installation's zone: replies are taken to the last minute of it.
  const replyBy = replyDay ? (() => { const next = startOfDay(nextDay(replyDay), zone); if (!next) throw refuse('BAD_INPUT'); return new Date(next.getTime() - 1) })() : null
  try { return await mutate(actor, 'meetings.summon', body, id, async (em, meeting) => {
    if (!meeting || !open(meeting)) throw refuse('CLOSED')
    const row = await em.findOne(MeetingSummons, { meetingId: id }, lockWrite)
    if (replyBy && replyBy.getTime() !== row?.replyBy?.getTime()) { const problem = replyByProblem(replyBy, new Date(), meeting.startsAt); if (problem) throw refuse('REPLY_BY') }
    if (!row) {
      em.create(MeetingSummons, { meetingId: id, body, replyBy,business, diningOffered: offered, diningDetails: details, diningPrice: price, sentAt: null, sentBy: null, createdBy: actor.id })
      await em.flush()
      return { result: 'saved' as const, entry: entry('meeting.summons.saved', 'meeting_summons', id, body, { summons: { from: null, to: 'created' } }) }
    }
    const fields = ([['replyBy', row.replyBy?.getTime() ?? null, replyBy?.getTime() ?? null], ['business', row.business, business], ['diningOffered', row.diningOffered, offered], ['diningDetails', row.diningDetails, details], ['diningPrice', row.diningPrice, price]] as const).filter(([, a, b]) => a !== b).map(([n]) => n)
    if (!fields.length) throw refuse('UNCHANGED') // nothing changed, nothing written
    Object.assign(row, { replyBy, business, diningOffered: offered, diningDetails: details, diningPrice: price })
    // A summons that was sent and then changed is sent again to everyone it went to (owner's decision on #146): one job each, keyed by the revision, in this transaction, so a double save is one change and one email.
    let again = 0
    if (row.sentAt) {
      row.revision += 1
      await em.flush()
      for (const r of await em.find(MeetingRecipient, { meetingId: id, mailedAt: { $ne: null } }, { fields: ['id'] })) { await enqueue(em, { kind: 'summons.changed', key: changedKey(r.id, row.revision), payload: { recipientId: r.id, revision: row.revision } }); again++ }
    }
    await em.flush()
    return { result: 'saved' as const, entry: entry('meeting.summons.saved', 'meeting_summons', id, body, { fields: { from: null, to: fields.join(', ') }, ...(again ? { emailed: { from: null, to: again } } : {}) }) }
  }) } catch (error) { if ((error as { code?: string }).code === 'UNCHANGED') return 'unchanged'; throw error }
}

// Sends the summons to every member of the body who has not been sent it and has an address: one job each, in the same transaction as the list, so a member is never sent it twice and pressing the
// button again only reaches those who were missed (a new member, or someone whose address was added). Returns how many were queued and how many have no address.
export async function sendSummons(idValue: unknown): Promise<{ queued: number; noAddress: number; already: number; retried: number }> {
  const { actor, id, body } = await ofMeeting('meetings.summon', idValue)
  return mutate(actor, 'meetings.summon', body, id, async (em, meeting) => {
    if (!meeting || meeting.status !== 'planned') throw refuse('CLOSED')
    if (meeting.startsAt.getTime() <= Date.now()) throw refuse('PAST')
    const row = await em.findOne(MeetingSummons, { meetingId: id }, lockWrite)
    if (!row) throw refuse('NO_SUMMONS')
    if (replyByProblem(row.replyBy, new Date(), meeting.startsAt)) throw refuse('NO_REPLY_BY') // none, gone, or not before the meeting (a meeting moved earlier): a new date first
    const members = await membersOf(em, body)
    if (members.length > SEND_MAX) throw refuse('TOO_MANY')
    const existing = await em.find(MeetingRecipient, { meetingId: id })
    const have = new Set(existing.map((r) => r.personId))
    let queued = 0, noAddress = 0, retried = 0
    // A send that failed, or died where it cannot be told whether the email went (the job is `uncertain`), is tried again with a new link: the next number makes a new job, and the old link is cut.
    for (const r of existing) {
      if (r.mailedAt) continue
      const state = await jobStateByKey(mailKey(r.id, r.sendSeq))
      if (state !== 'failed' && state !== 'uncertain') continue
      r.sendSeq += 1; r.tokenHash = null; r.expiresAt = null
      await em.flush()
      await enqueue(em, { kind: 'summons.mail', key: mailKey(r.id, r.sendSeq), payload: { recipientId: r.id, seq: r.sendSeq } })
      retried++
    }
    for (const { person, membership } of members) {
      if (have.has(person.id)) continue
      if (!(await addressOf(em, person, membership))) { noAddress++; continue }
      const recipient = em.create(MeetingRecipient, { meetingId: id, personId: person.id, tokenHash: null, expiresAt: null, mailedAt: null })
      await em.flush()
      await enqueue(em, { kind: 'summons.mail', key: mailKey(recipient.id, 1), payload: { recipientId: recipient.id, seq: 1 } })
      queued++
    }
    if (!row.sentAt) { row.sentAt = new Date(); row.sentBy = actor.id }
    await em.flush()
    return { result: { queued, noAddress, already: have.size, retried }, entry: entry('meeting.summons.sent', 'meeting_summons', id, body, { queued: { from: have.size, to: have.size + queued }, retried: { from: null, to: retried } }) }
  })
}

// ---------- what a member sees and answers ----------
// A member's own answer, or null when they have not replied.
export type ReplyView = { attending: 'yes' | 'no'; dining: boolean | null; guests: number; guestNote: string | null } | null
// A meeting as a member sees it: the summons and their own reply. Nothing about other members.
export type MyMeeting = { replyBy: string | null; closed: boolean; id: string; kind: string; title: string | null; startsAt: string; endsAt: string; zone: string; place: string | null; business: string | null; diningOffered: boolean; diningDetails: string | null; diningPrice: number | null; currency: string; reply: ReplyView }
const replyView = (r: MeetingReply | null): ReplyView => (r ? { attending: r.attending as 'yes' | 'no', dining: r.dining ?? null, guests: r.guests, guestNote: r.guestNote ?? null } : null)

// The meetings of the body a member belongs to whose summons has been sent and which are still to come (or going on), with the member's own answer. Nothing of another body, and nothing for
// a person who is not a linked member of this one.
export async function myMeetings(bodyValue: unknown): Promise<MyMeeting[]> {
  const body = bodyValue === 'lodge' || bodyValue === 'chapter' ? bodyValue : (() => { throw refuse('BAD_INPUT') })()
  const { access } = await requireMemberOf(body)
  const em = await entityManager(), currency = (await sharedSettings()).currency
  const summons = await em.find(MeetingSummons, { body, sentAt: { $ne: null } })
  if (!summons.length) return []
  const meetings = await em.find(Meeting, { id: { $in: summons.map((s) => s.meetingId) }, body, status: 'planned', endsAt: { $gt: new Date() } }, { orderBy: { startsAt: 'asc' }, limit: 50 })
  const replies = await em.find(MeetingReply, { personId: access.personId, meetingId: { $in: meetings.map((m) => m.id) } })
  return meetings.map((m) => { const s = summons.find((x) => x.meetingId === m.id)!; return { replyBy: s.replyBy ? iso(s.replyBy) : null, closed: !!s.replyBy && s.replyBy.getTime() < Date.now(), id: m.id, kind: m.kind, title: m.title ?? null, startsAt: iso(m.startsAt), endsAt: iso(m.endsAt), zone: m.zone, place: m.place ?? null, business: s.business ?? null, diningOffered: s.diningOffered, diningDetails: s.diningDetails ?? null, diningPrice: s.diningPrice ?? null, currency, reply: replyView(replies.find((r) => r.meetingId === m.id) ?? null) } })
}

// The actor recorded in history for a reply made through an emailed link: it is not a signed-in person.
const linkActor: Actor = { kind: 'reply-link', id: null, name: 'Reply link', officeId: null, officeName: null }
// Writes one person's reply to one meeting, under the meeting's lock. The caller has proved who the person is; this checks that the meeting still takes replies and the person is still a member.
async function writeReply(actor: Actor, meetingId: string, personId: string, via: 'link' | 'app' | 'office', value: unknown, proof: (em: EntityManager) => Promise<void>): Promise<'saved'> {
  try {
    return await retrying(() => audited(actor, async (em) => {
      const meeting = await em.findOne(Meeting, { id: meetingId }, lockWrite)
      const summons = meeting && (await em.findOne(MeetingSummons, { meetingId }))
      if (!meeting || !summons?.sentAt) throw refuse('NOT_FOUND')
      await proof(em) // after the lock: a link used, or an office or membership ended, while this waited is looked at again
      if (!open(meeting)) throw refuse('CLOSED')
      if (via !== 'office' && summons.replyBy && summons.replyBy.getTime() < Date.now()) throw refuse('REPLIES_CLOSED') // the Secretary and the Director of Ceremonies may still record one
      const asked = await memberAccess(em, (await em.findOne(Person, { id: personId }, { fields: ['userId'] }))?.userId ?? '', meeting.body as Body)
      const stillMember = (await membersOf(em, meeting.body as Body)).some((m) => m.person.id === personId) && (via !== 'app' || !!asked)
      if (!stillMember) throw refuse('NOT_FOUND')
      const reply = parseReply(value, summons.diningOffered)
      const row = await em.findOne(MeetingReply, { meetingId, personId }, lockWrite)
      const before = row && { attending: row.attending, dining: row.dining ?? null, guests: row.guests, via: row.via } // read before the row is changed
      if (row) Object.assign(row, { ...reply, via })
      else em.create(MeetingReply, { meetingId, personId, ...reply, via })
      await em.flush()
      // A member changing an answer already given (not the first answer, not a reply recorded by an officer) changes the numbers: the officers who keep them are told, in the same transaction.
      if (before && via !== 'office' && (before.attending !== reply.attending || before.dining !== (reply.dining ?? null) || before.guests !== reply.guests)) {
        const replier = (await em.findOne(Person, { id: personId }, { fields: ['userId'] }))?.userId // a Secretary changing their own reply is not told of it
        const unread = new Set((await em.find(Notice, { kind: 'meeting.reply.changed', recordId: meetingId, readAt: null }, { fields: ['userId'] })).map((n) => n.userId)) // one unread notice for each holder and meeting: no spam
        await addNotices(em, (await attendersOf(em, meeting.body as Body)).filter((u) => u !== replier && !unread.has(u)), { kind: 'meeting.reply.changed', officeId: null, officeName: null, recordType: 'meeting', recordId: meetingId })
      }
      return { result: 'saved' as const, entry: { action: 'meeting.reply', recordType: 'meeting_reply', recordId: meetingId, body: meeting.body as Body, changes: { person: { from: null, to: personId }, attending: { from: before?.attending ?? null, to: reply.attending }, dining: { from: before?.dining ?? null, to: reply.dining ?? null }, guests: { from: before?.guests ?? null, to: reply.guests }, via: { from: before?.via ?? null, to: via } } } satisfies Entry }
    }))
  } catch (error) {
    if (lockTimeout(error)) throw refuse('CHANGED')
    throw error
  }
}

// Everybody who holds meetings.attend in the body now (the Secretary and the Director of Ceremonies by default), each asked by the one rule (heldHere), so another body's holders are not told.
async function attendersOf(em: EntityManager, body: Body): Promise<string[]> {
  const found: string[] = []
  for (const userId of await noticeHolders(em, { permission: 'meetings.attend' })) if ((await heldHere(em, await holdings(em, userId), body)).has('meetings.attend')) found.push(userId)
  return found
}

// A member's reply from the members' area. The signed-in person must be a linked member of the meeting's body now.
export async function replyInApp(idValue: unknown, value: unknown): Promise<'saved'> {
  const em = await entityManager()
  let id: string
  try { id = uuid(idValue) } catch { throw forbidden() }
  const meeting = await em.findOne(Meeting, { id }, { fields: ['id', 'body'] })
  if (!meeting) throw forbidden() // the same answer as for a body that is not the person's
  const { person, access } = await requireMemberOf(meeting.body as Body)
  return writeReply(personActor(person, null, null), id, access.personId, 'app', value, async () => {})
}

// What the reply page may know before anything is sent: whether the link is usable and the meeting it is for. Read only; every unusable link is the one answer.
export async function replyLinkFor(tokenValue: unknown): Promise<MyMeeting & { lodge: Body }> {
  if (!isToken(tokenValue)) throw refuse('REPLY_LINK')
  const em = await entityManager()
  const found = await em.findOne(MeetingRecipient, { tokenHash: sha256(tokenValue) })
  const meeting = found && (await em.findOne(Meeting, { id: found.meetingId }))
  const summons = meeting && (await em.findOne(MeetingSummons, { meetingId: meeting.id }))
  if (!found || !meeting || !summons?.sentAt || !open(meeting)) throw refuse('REPLY_LINK')
  // Still a current member of the body, as writeReply asks: a person who resigned or was erased reads nothing.
  if (!(await membersOf(em, meeting.body as Body)).some((m) => m.person.id === found.personId)) throw refuse('REPLY_LINK')
  const reply = await em.findOne(MeetingReply, { meetingId: meeting.id, personId: found.personId })
  return { replyBy: summons.replyBy ? iso(summons.replyBy) : null, closed: !!summons.replyBy && summons.replyBy.getTime() < Date.now(), id: meeting.id, lodge: meeting.body as Body, kind: meeting.kind, title: meeting.title ?? null, startsAt: iso(meeting.startsAt), endsAt: iso(meeting.endsAt), zone: meeting.zone, place: meeting.place ?? null, business: summons.business ?? null, diningOffered: summons.diningOffered, diningDetails: summons.diningDetails ?? null, diningPrice: summons.diningPrice ?? null, currency: (await sharedSettings()).currency, reply: replyView(reply) }
}

// A reply by the link in the email. Signs nobody in. Safe to send again: the second answer replaces the first until the meeting ends, which is all the person could do in the app.
export async function replyByLink(tokenValue: unknown, value: unknown): Promise<'saved'> {
  if (!isToken(tokenValue)) throw refuse('REPLY_LINK')
  const hash = sha256(tokenValue)
  const found = await (await entityManager()).findOne(MeetingRecipient, { tokenHash: hash }, { fields: ['meetingId', 'personId'] })
  if (!found) throw refuse('REPLY_LINK')
  try {
    return await writeReply(linkActor, found.meetingId, found.personId, 'link', value, async (em) => {
      if (!(await em.count(MeetingRecipient, { tokenHash: hash, meetingId: found.meetingId, personId: found.personId }))) throw refuse('REPLY_LINK')
    })
  } catch (error) {
    if ((error as { code?: string }).code === 'NOT_FOUND' || (error as { code?: string }).code === 'CLOSED') throw refuse('REPLY_LINK')
    throw error
  }
}

// ---------- what the Secretary and the Director of Ceremonies see ----------
// One reply as the Secretary and the Director of Ceremonies see it.
export type ReplyRow = { personId: string; name: string; attending: string; dining: boolean | null; guests: number; guestNote: string | null; via: string; repliedAt: string }
// The replies, who has not replied, and the totals (tally). Needs meetings.attend in the meeting's body.
export async function repliesOf(idValue: unknown) {
  const { id, body } = await ofMeeting('meetings.attend', idValue)
  const em = await entityManager()
  const meeting = await em.findOne(Meeting, { id })
  if (!meeting || meeting.body !== body) throw refuse('NOT_FOUND')
  const summons = await em.findOne(MeetingSummons, { meetingId: id })
  const recipients = await em.find(MeetingRecipient, { meetingId: id }, { fields: ['personId'] })
  const replies = await em.find(MeetingReply, { meetingId: id })
  const ids = [...new Set([...recipients.map((r) => r.personId), ...replies.map((r) => r.personId)])]
  const people = ids.length ? await em.find(Person, { id: { $in: ids } }) : []
  const erased = new Set((ids.length ? await em.find(Membership, { body, personId: { $in: ids }, erasedAt: { $ne: null } }, { fields: ['personId'] }) : []).map((m) => m.personId))
  const styles = await styleInputs(em, people, body)
  const name = (personId: string) => { const p = people.find((x) => x.id === personId); return p ? shown(p, erased.has(p.id), styles.get(p.id), body) : FORMER }
  const rows: ReplyRow[] = replies.map((r) => ({ personId: r.personId, name: name(r.personId), attending: r.attending, dining: r.dining ?? null, guests: r.guests, guestNote: r.guestNote ?? null, via: r.via, repliedAt: iso(r.updatedAt) })).sort((a, b) => a.name.localeCompare(b.name))
  const replied = new Set(replies.map((r) => r.personId))
  return {
    sent: !!summons?.sentAt, diningOffered: summons?.diningOffered ?? false, numbers: tally(replies.map((r) => ({ attending: r.attending, dining: r.dining ?? null, guests: r.guests })), new Set([...recipients.map((r) => r.personId), ...replies.map((r) => r.personId)]).size),
    rows, replyBy: summons?.replyBy ? iso(summons.replyBy) : null, closed: !!summons?.replyBy && summons.replyBy.getTime() < Date.now(),
    members: ids.map((pid) => ({ personId: pid, name: name(pid), replied: replied.has(pid) })).sort((a, b) => a.name.localeCompare(b.name)),
    noReply: recipients.filter((r) => !replied.has(r.personId)).map((r) => name(r.personId)).sort((a, b) => a.localeCompare(b)),
  }
}

// ---------- attendance ----------
// A visitor on the attendance roll: a name and, if given, the lodge.
export type Visitor = { name: string; lodge: string | null }
// The roll of the meeting: the members of the body to tick (with what they replied), who was recorded, and the visitors. `recorded` is false until somebody has saved a list.
export async function attendanceOf(idValue: unknown) {
  const { id, body } = await ofMeeting('meetings.attend', idValue)
  const em = await entityManager()
  const meeting = await em.findOne(Meeting, { id })
  if (!meeting || meeting.body !== body) throw refuse('NOT_FOUND')
  const rows = await em.find(MeetingAttendance, { meetingId: id }, { orderBy: { recordedAt: 'asc', id: 'asc' } })
  const present = new Set(rows.flatMap((r) => (r.personId ? [r.personId] : [])))
  const members = await membersOf(em, body)
  const extra = [...present].filter((pid) => !members.some((m) => m.person.id === pid)) // recorded, and since resigned or erased
  const more = extra.length ? await em.find(Person, { id: { $in: extra } }) : []
  const erased = new Set((await em.find(Membership, { body, erasedAt: { $ne: null } }, { fields: ['personId'] })).map((m) => m.personId))
  const everyone = [...members.map((m) => m.person), ...more]
  const styles = await styleInputs(em, everyone, body)
  const replies = new Map((await em.find(MeetingReply, { meetingId: id })).map((r) => [r.personId, r.attending]))
  const roll = everyone.map((p) => ({ personId: p.id, name: shown(p, erased.has(p.id), styles.get(p.id), body), replied: (replies.get(p.id) as 'yes' | 'no' | undefined) ?? null, present: present.has(p.id) })).sort((a, b) => a.name.localeCompare(b.name))
  return { recorded: rows.length > 0, startsAt: iso(meeting.startsAt), roll, visitors: rows.flatMap((r) => (r.visitorName ? [{ name: r.visitorName, lodge: r.visitorLodge } as Visitor] : [])) }
}

// Records who was present, replacing any list saved before, in one transaction. Only once the meeting has begun, and not for a cancelled one. A person must be a member of this body (of any status: a
// member who resigned the next day was there); a visitor is a name and, if given, a lodge. The history holds the counts, never the names.
export async function recordAttendance(idValue: unknown, value: unknown): Promise<'saved'> {
  const { actor, id, body } = await ofMeeting('meetings.attend', idValue)
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw refuse('BAD_INPUT')
  const input = value as Record<string, unknown>
  const list = (v: unknown): unknown[] => (v === undefined || v === null ? [] : Array.isArray(v) ? v : (() => { throw refuse('BAD_INPUT') })())
  const people = [...new Set(list(input.present).map(uuid))], visitors = list(input.visitors).map(parseVisitor)
  if (people.length > PRESENT_MAX || visitors.length > VISITORS_MAX) throw refuse('TOO_MANY')
  return mutate(actor, 'meetings.attend', body, id, async (em, meeting) => {
    if (!meeting || meeting.status === 'cancelled') throw refuse('CLOSED')
    if (meeting.startsAt.getTime() > Date.now()) throw refuse('NOT_STARTED')
    if (people.length && (await em.count(Membership, { body, personId: { $in: people } })) !== people.length) throw refuse('BAD_INPUT')
    const old = await em.count(MeetingAttendance, { meetingId: id })
    await em.nativeDelete(MeetingAttendance, { meetingId: id })
    for (const personId of people) em.create(MeetingAttendance, { meetingId: id, personId, visitorName: null, visitorLodge: null, recordedBy: actor.id })
    for (const v of visitors) em.create(MeetingAttendance, { meetingId: id, personId: null, visitorName: v.name, visitorLodge: v.lodge, recordedBy: actor.id })
    await em.flush()
    return { result: 'saved' as const, entry: entry('meeting.attendance.recorded', 'meeting', id, body, { present: { from: old, to: people.length + visitors.length }, visitors: { from: null, to: visitors.length } }) }
  })
}

// The Secretary or the Director of Ceremonies records a member's reply, also after the date for replies (a member who telephoned). The meeting must still be to come, and the person a current member of its body.
export async function recordReplyFor(idValue: unknown, personValue: unknown, value: unknown): Promise<'saved'> {
  const { actor, id, body } = await ofMeeting('meetings.attend', idValue)
  const personId = uuid(personValue)
  return writeReply(actor, id, personId, 'office', value, async (em) => {
    if (!(await heldHere(em, await holdings(em, actor.id!, LockMode.PESSIMISTIC_READ), body)).has('meetings.attend')) throw forbidden()
  })
}
