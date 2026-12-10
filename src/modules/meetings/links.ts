import 'server-only'
import type { EntityManager } from '@mikro-orm/core'
import type { Body } from '../offices/permissions'
import { Meeting, MeetingRecipient, MeetingReply } from './entities'

// What ending or erasing a membership does to the meetings' personal data (#146): the person's reply links stop working at once (the recipient row is deleted, so a member who comes back is sent the
// summons by the next Send, with a new row and a new job), and, when erasing, the guest names they typed are removed. Their replies and attendance stay as records; their name on a page comes from the display-time helpers (members/names.ts). `body` null is every body (the last erasure).
// The ids of the meetings of one body, or of every body when `body` is null.
async function meetingIds(em: EntityManager, body: Body | null): Promise<string[]> {
  return (await em.find(Meeting, body ? { body } : {}, { fields: ['id'] })).map((m) => m.id)
}
/**
 * Deletes the person's recipient rows (so their reply links stop working) and, when `erase` is true, clears the guest notes they typed.
 * No permission check: callers are the status change (status.ts) and erasure (anonymise.ts), which have made theirs and hold the transaction.
 */
export async function cutReplyLinks(em: EntityManager, personId: string, body: Body | null, erase = false): Promise<void> {
  const ids = await meetingIds(em, body)
  if (!ids.length) return
  await em.nativeDelete(MeetingRecipient, { personId, meetingId: { $in: ids } })
  if (erase) await em.nativeUpdate(MeetingReply, { personId, meetingId: { $in: ids } }, { guestNote: null })
}
