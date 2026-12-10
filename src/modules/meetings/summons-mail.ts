import 'server-only'
import { randomBytes } from 'node:crypto'
import { config } from '../../platform/config'
import { entityManager } from '../../platform/db'
import type { Handlers } from '../../platform/jobs'
import { sendMail } from '../../platform/mail'
import { dateTimeIn } from '../../platform/zone'
import { audited } from '../audit/service'
import { sha256 } from '../auth/session'
import { brandForMail } from '../lodge/service'
import { sharedSettings } from '../lodge/shared'
import { Membership, Person } from '../members/entities'
import { scheduleActor } from '../offices/guard'
import type { Body } from '../offices/permissions'
import { Meeting, MeetingRecipient, MeetingSummons } from './entities'
import { addressOf } from './summons'
import { summonsWords } from './summons-words'

// The job that makes one member's reply link and sends the summons (key summons.mail:<meeting>:<person>, payload { recipientId } and nothing else). Not repeatable: the token is made, only its SHA-256 is
// kept, and the email goes out; a send that died or failed stays `uncertain` and is never repeated by itself (a second email with a second link is worse than none, and the first link still works).
// The token is in the memory of this job and in the email: not in the jobs table, the history or a log. A summons that was cancelled, or a meeting that is over, sends nothing.
const SKIP = 'SKIPPED'
export const summonsHandlers: Handlers = {
  'summons.mail': {
    repeatable: false,
    run: async ({ payload }) => {
      const recipientId = typeof payload.recipientId === 'string' ? payload.recipientId : ''
      if (!/^[0-9a-f-]{36}$/.test(recipientId)) return
      const em = await entityManager()
      const recipient = await em.findOne(MeetingRecipient, { id: recipientId })
      if (!recipient || recipient.tokenHash || recipient.mailedAt) return // already made: never twice
      const meeting = await em.findOne(Meeting, { id: recipient.meetingId })
      const summons = meeting && (await em.findOne(MeetingSummons, { meetingId: meeting.id }))
      if (!meeting || !summons?.sentAt || meeting.status !== 'planned' || meeting.endsAt.getTime() <= Date.now()) return
      const body = meeting.body as Body
      const person = await em.findOne(Person, { id: recipient.personId, anonymisedAt: null, deletedAt: null })
      const membership = person && (await em.findOne(Membership, { personId: person.id, body, currentStatus: { $in: ['active', 'honorary'] }, erasedAt: null }))
      const to = person && membership ? await addressOf(em, person, membership) : null
      if (!to) return
      const token = randomBytes(32).toString('hex')
      try {
        await audited(scheduleActor, async (tx) => {
          if ((await tx.nativeUpdate(MeetingRecipient, { id: recipient.id, tokenHash: null, mailedAt: null }, { tokenHash: sha256(token), expiresAt: meeting.endsAt })) !== 1) throw Object.assign(new Error(SKIP), { code: SKIP })
          return { result: undefined, entry: { action: 'meeting.summons.link', recordType: 'meeting_recipient', recordId: recipient.id, body, changes: { link: { from: null, to: 'made' } } } }
        })
      } catch (error) {
        if ((error as { code?: string }).code === SKIP) return
        throw error
      }
      const brand = await brandForMail(body), settings = await sharedSettings()
      const words = summonsWords({
        body, name: brand.name ?? null, title: meeting.title ?? null, when: dateTimeIn(meeting.startsAt, meeting.zone), place: meeting.place ?? null, business: summons.business ?? null,
        diningOffered: summons.diningOffered, diningDetails: summons.diningDetails ?? null, diningPrice: summons.diningPrice ?? null, currency: settings.currency, link: `https://${config().hosts[0]}/reply/${token}`,
      })
      // From here a throw, or a runner killed at any point, leaves the job `uncertain`.
      await sendMail(to, words.subject, words.text, brand)
      await em.nativeUpdate(MeetingRecipient, { id: recipient.id }, { mailedAt: new Date() })
    },
  },
}
