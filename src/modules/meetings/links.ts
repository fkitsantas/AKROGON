import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import type { Body } from '../offices/permissions'
import { Meeting, MeetingRecipient, MeetingReply } from './entities'

// What ending or erasing a membership does to the meetings' personal data (#146): the person's reply links stop working at once (the recipient row stays, so the summons is not sent again), and, when erasing, the
// guest names they typed are removed. Their replies and attendance stay as records; their name on a page comes from the display-time helpers (members/names.ts). `body` null is every body (the last erasure).
async function meetingIds(em: EntityManager, body: Body | null): Promise<string[]> {
  return (await em.find(Meeting, body ? { body } : {}, { fields: ['id'] })).map((m) => m.id)
}
export async function cutReplyLinks(em: EntityManager, personId: string, body: Body | null, erase = false): Promise<void> {
  const ids = await meetingIds(em, body)
  if (!ids.length) return
  await em.nativeUpdate(MeetingRecipient, { personId, meetingId: { $in: ids } }, { tokenHash: null, expiresAt: null })
  if (erase) await em.nativeUpdate(MeetingReply, { personId, meetingId: { $in: ids } }, { guestNote: null })
}
