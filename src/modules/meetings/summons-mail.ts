import 'server-only'
import { randomBytes } from 'node:crypto'
import { config } from '../../platform/config'
import { entityManager } from '../../platform/db'
import type { Handlers } from '../../platform/jobs'
import { sendMail } from '../../platform/mail'
import { dateTimeIn, dayKey, longDay } from '../../platform/zone'
import { audited } from '../audit/service'
import { sha256 } from '../auth/session'
import { brandForMail } from '../lodge/service'
import { sharedSettings } from '../lodge/shared'
import { Membership, Person } from '../members/entities'
import { scheduleActor } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { Meeting, MeetingRecipient, MeetingReply, MeetingSummons } from './entities'
import { addressOf } from './summons'
import { summonsWords } from './summons-words'

// The job that makes one member's reply link and sends the summons (key summons.mail:<recipient>:<number>, payload { recipientId, seq } and nothing else; pressing Send again after a failed or uncertain send makes the next number). Not repeatable: the token is made, only its SHA-256 is
// kept, and the email goes out; a send that died or failed stays `uncertain` and is never repeated by itself (a second email with a second link is worse than none, and the first link still works).
// The token is in the memory of this job and in the email: not in the jobs table, the history or a log. A summons that was cancelled, or a meeting that is over, sends nothing.
const SKIP = 'SKIPPED'
// One delivery, for the first summons and for a changed one. `changed` carries the revision it is for: a newer change, or a recipient whose link was cut (the membership ended), sends nothing. A changed email
// makes a NEW link (only the hash of the old one is kept, so the old token cannot be read back) and replaces the old: the email says so.
async function deliver(recipientId: string, changed: number | null, seq = 0) {
  if (!/^[0-9a-f-]{36}$/.test(recipientId)) return
  const em = await entityManager()
  const recipient = await em.findOne(MeetingRecipient, { id: recipientId })
  if (!recipient) return
  const meeting = await em.findOne(Meeting, { id: recipient.meetingId })
  const summons = meeting && (await em.findOne(MeetingSummons, { meetingId: meeting.id }))
  if (!meeting || !summons?.sentAt || meeting.status !== 'planned' || meeting.endsAt.getTime() <= Date.now()) return
  if (changed === null ? recipient.mailedAt || recipient.tokenHash || recipient.sendSeq !== seq : !recipient.mailedAt || summons.revision !== changed) return // the first email: not twice, and not for a send that a newer press has taken over
  const body = meeting.body as Body
  const person = await em.findOne(Person, { id: recipient.personId, anonymisedAt: null, deletedAt: null })
  const membership = person && (await em.findOne(Membership, { personId: person.id, body, currentStatus: { $in: ['active', 'honorary'] }, erasedAt: null }))
  const to = person && membership ? await addressOf(em, person, membership) : null
  if (!to) return
  const was = recipient.tokenHash, token = randomBytes(32).toString('hex')
  try {
    await audited(scheduleActor, async (tx) => {
      if ((await tx.nativeUpdate(MeetingRecipient, { id: recipient.id, tokenHash: was }, { tokenHash: sha256(token), expiresAt: meeting.endsAt })) !== 1) throw Object.assign(new Error(SKIP), { code: SKIP })
      return { result: undefined, entry: { action: 'meeting.summons.link', recordType: 'meeting_recipient', recordId: recipient.id, body, changes: { link: { from: was ? 'made' : null, to: 'made' } } } }
    })
  } catch (error) {
    if ((error as { code?: string }).code === SKIP) return
    throw error
  }
  const brand = await brandForMail(body), settings = await sharedSettings()
  const mine = changed === null ? null : await em.findOne(MeetingReply, { meetingId: meeting.id, personId: recipient.personId })
  const words = summonsWords({
    body, name: brand.name ?? null, title: meeting.title ?? null, when: dateTimeIn(meeting.startsAt, meeting.zone), place: meeting.place ?? null, business: summons.business ?? null,
    diningOffered: summons.diningOffered, diningDetails: summons.diningDetails ?? null, diningPrice: summons.diningPrice ?? null, currency: settings.currency, link: `https://${config().hosts[0]}/reply/${token}`,
    replyBy: summons.replyBy ? longDay(dayKey(summons.replyBy, meeting.zone)) : null, changed: changed !== null, reply: mine ? replyWords(mine, summons.diningOffered) : null,
  })
  // From here a throw, or a runner killed at any point, leaves the job `uncertain`.
  await sendMail(to, words.subject, words.text, brand)
  if (changed === null) await em.nativeUpdate(MeetingRecipient, { id: recipient.id }, { mailedAt: new Date() })
}
// Describes a reply for the "changed" email, so the member can check it still suits.
const replyWords = (r: MeetingReply, dining: boolean) => r.attending === 'no' ? 'you will not come' : `you will come${dining ? (r.dining ? ' and dine' : ' and not dine') : ''}${r.guests ? `, with ${r.guests} ${r.guests === 1 ? 'guest' : 'guests'}` : ''}`
// The two mail jobs: the first summons, and a changed one. Neither is repeatable.
export const summonsHandlers: Handlers = {
  'summons.mail': { repeatable: false, run: ({ payload }) => deliver(typeof payload.recipientId === 'string' ? payload.recipientId : '', null, Number(payload.seq)) },
  'summons.changed': { repeatable: false, run: ({ payload }) => deliver(typeof payload.recipientId === 'string' ? payload.recipientId : '', Number.isInteger(payload.revision) ? Number(payload.revision) : -1) },
}
