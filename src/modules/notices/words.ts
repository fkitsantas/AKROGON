// What a notice says, written once, in British English. A notice stores only its kind and the name of the office: there is no place for free text,
// an address or a name, so nothing a person typed can reach a notice or the email that carries it. `email`: whether the notice is also emailed by default.
export const NOTICE_KINDS = {
  'approval.requested': { email: true, text: (office: string) => `A handover of ${office} needs your approval.` },
  'approval.replaced': { email: true, text: (office: string) => `An Administrator gave your approval of the handover of ${office}. The reason is in its history.` },
  'transfer.stalled': { email: true, text: (office: string) => `The handover of ${office} cannot complete by itself, because the person who started it no longer manages handovers. Someone who does can press Complete now.` },
  'handover.started': { email: false, text: (office: string) => `A handover of ${office} has been started.` },
  'transfer.approved': { email: false, text: (office: string) => `The handover of ${office} has been approved. The invitation goes out with the next scheduled run, within 15 minutes.` },
  'transfer.rejected': { email: true, text: (office: string) => `The handover of ${office} was refused.` },
  'transfer.accepted': { email: false, text: (office: string) => `The new holder has accepted the office of ${office}.` },
  'transfer.accepted.self': { email: false, text: (office: string) => `You have accepted the office of ${office}. Your access starts when the lodge completes the handover.` },
  'transfer.declined': { email: true, text: (office: string) => `The invitation to hold ${office} was declined.` },
  'transfer.expired': { email: false, text: (office: string) => `The invitation for ${office} has expired. You can send it again.` },
  'transfer.cancelled': { email: true, text: (office: string) => `The handover of ${office} was cancelled.` },
  'transfer.completed': { email: false, text: (office: string) => `The handover of ${office} is complete. ${office} now has a new holder.` },
  'transfer.completed.former': { email: true, text: (office: string) => `The office of ${office} was handed over, and you no longer hold it.` }, // the outgoing holder
  'transfer.completed.self': { email: true, text: (office: string) => `You now hold the office of ${office}.` }, // the incoming person
  'handover.open': { email: false, text: (office: string) => `Some required handover items for ${office} are not finished.` },
  'mail.failed': { email: true, text: (office: string) => `An approved email from the ${office} mailbox could not be sent and was given up. Open Mail, then Drafts, to see it.` },
  'mail.uncertain': { email: true, text: (office: string) => `An email from the ${office} mailbox was being sent when the connection failed, and it is not known whether it arrived. Open Mail, then Drafts, and say what happened.` },
  'mail.held': { email: false, text: (office: string) => `An approved email from the ${office} mailbox was held back before sending. Open Mail, then Drafts, to release or withdraw it.` },
  'mail.deletefailed': { email: false, text: (office: string) => `A message deleted in Akrogon could not be removed from the ${office} mailbox on the mail server. It stays hidden here. Open Mail to try again.` },
  'mail.client.granted': { email: false, text: (office: string) => `The Administrator has let you use the ${office} mailbox in your own mail client. Open Mail, then the mailbox, to see how.` },
  'mail.client.revealed': { email: false, text: (office: string) => `A person was shown the login of the ${office} mailbox, to use in their own mail client. The history says who.` },
  'file.damaged': { email: false, text: (office: string) => `A file kept by the lodge is missing or no longer matches what was stored. The ${office} should restore it from a backup.` }, // no name: the Administrator may not open the degree
  'restore.held': { email: false, text: (office: string) => `A handover of ${office} was paused because the installation was restored from a backup.` },
  'installation.elect.set': { email: true, text: (office: string) => `You have been chosen as the next ${office}. Nothing changes until the Installation; you will be asked to arrange the officers.` }, // the welcome: the one email of the Master Elect's route
  'installation.elect.removed': { email: false, text: (office: string) => `You are no longer chosen as the next ${office}.` },
  'installation.confirmed': { email: false, text: (office: string) => `The officers for next year have been arranged, including ${office}. They take effect on the day of the Installation.` },
  'installation.cancelled': { email: false, text: (office: string) => `The Installation has been cancelled, and the arrangements for ${office} with it. Nothing changes.` },
  'installation.meeting.moved': { email: false, text: (office: string) => `The Installation has been moved to another time, and ${office} changes hands then. Open the Installation page for the new time.` },
  'installation.meeting.cancelled': { email: false, text: (office: string) => `The Installation meeting was cancelled. Nothing changes, including ${office}, until the Installation is on the calendar again.` },
  'installation.late': { email: false, text: (office: string) => `The Installation has not taken effect. Open the Installation page to see why. (${office})` },
  'installation.done': { email: false, text: (office: string) => `The Installation is complete, and the officers for next year hold their offices. (${office})` },
  'seat.by-administrator': { email: false, text: (office: string) => `The Administrator seated someone as ${office}, an office with permissions the Administrator does not hold. The history says who.` }, // no name: a notice holds only a kind and an office
  'lodgeyear.unset': { email: false, text: (office: string) => `Some by-law dates of the lodge year are not set. Open the Lodge year page to set them. (${office})` },
  'lodgeyear.reminder': { email: false, text: (office: string) => `A date in the lodge year is coming up. Open the tasks of ${office} to see which.` },
  'meeting.reply.changed': { email: false, text: () => 'A member changed their reply to a summons, or their dinner numbers. Open the replies of the meeting to see the new totals.' }, // no name: a notice holds only a kind and an office
} as const
/**
 * A key of NOTICE_KINDS.
 */
export type NoticeKind = keyof typeof NOTICE_KINDS
// What an email about a notice is called: what it is about, never a code, a token or an address.
const SUBJECTS: Record<NoticeKind, (office: string) => string> = {
  'approval.requested': (o) => `Your approval is needed: the handover of ${o}`,
  'approval.replaced': (o) => `An Administrator approved the handover of ${o} for you`,
  'transfer.stalled': (o) => `The handover of ${o} needs someone to complete it`,
  'handover.started': (o) => `A handover of ${o} has been started`,
  'transfer.approved': (o) => `The handover of ${o} is approved`,
  'transfer.rejected': (o) => `The handover of ${o} was refused`,
  'transfer.accepted': (o) => `The new holder accepted ${o}`,
  'transfer.accepted.self': (o) => `You accepted ${o}`,
  'transfer.declined': (o) => `The invitation to hold ${o} was declined`,
  'transfer.expired': (o) => `The invitation for ${o} has expired`,
  'transfer.cancelled': (o) => `The handover of ${o} was cancelled`,
  'transfer.completed': (o) => `The handover of ${o} is complete`,
  'transfer.completed.former': (o) => `You no longer hold ${o}`,
  'transfer.completed.self': (o) => `You now hold ${o}`,
  'handover.open': (o) => `Handover items for ${o} are not finished`,
  'mail.failed': (o) => `An email from the ${o} mailbox could not be sent`,
  'mail.uncertain': (o) => `Not known whether an email from the ${o} mailbox arrived`,
  'mail.held': (o) => `An email from the ${o} mailbox was held back`,
  'mail.deletefailed': (o) => `A deleted message could not be removed from the ${o} mailbox on the server`,
  'mail.client.granted': (o) => `You may use the ${o} mailbox in your own mail client`,
  'mail.client.revealed': (o) => `The login of the ${o} mailbox was shown to a person`,
  'file.damaged': (o) => `A file kept by the lodge needs attention from the ${o}`,
  'restore.held': (o) => `The handover of ${o} was paused`,
  'lodgeyear.unset': () => 'Some by-law dates of the lodge year are not set',
  'lodgeyear.reminder': (o) => `A date in the lodge year is coming up for ${o}`,
  'installation.elect.set': (o) => `You have been chosen as the next ${o}`,
  'installation.elect.removed': (o) => `You are no longer chosen as the next ${o}`,
  'installation.confirmed': () => 'The officers for next year have been arranged',
  'installation.cancelled': () => 'The Installation has been cancelled',
  'installation.meeting.moved': () => 'The Installation has been moved',
  'installation.meeting.cancelled': () => 'The Installation meeting was cancelled',
  'installation.late': () => 'The Installation has not taken effect',
  'installation.done': () => 'The Installation is complete',
  'meeting.reply.changed': () => 'A reply to a summons has changed',
  'seat.by-administrator': (o) => `The Administrator seated someone as ${o}`,
}
/**
 * Email subject for a kind. Unknown kinds get a neutral line.
 */
export const noticeSubject = (kind: string, office?: string | null): string => (isNoticeKind(kind) ? SUBJECTS[kind](office ?? 'an office') : 'A notice from your lodge')
/**
 * True for a known kind.
 */
export const isNoticeKind = (value: unknown): value is NoticeKind => typeof value === 'string' && Object.hasOwn(NOTICE_KINDS, value)
/**
 * The sentence for a kind and an office name. Unknown kinds get a neutral line.
 */
export const noticeText = (kind: string, office?: string | null): string => (isNoticeKind(kind) ? NOTICE_KINDS[kind].text(office ?? 'an office') : 'Something changed.')
