// What a notice says, written once, in British English. A notice stores only its kind and the name of the office: there is no place for free text,
// an address or a name, so nothing a person typed can reach a notice or the email that carries it. `email`: whether the notice is also emailed by default.
export const NOTICE_KINDS = {
  'approval.requested': { email: true, text: (office: string) => `A handover of ${office} needs your approval.` },
  'approval.replaced': { email: true, text: (office: string) => `An Administrator gave your approval of the handover of ${office}. The reason is in its history.` },
  'transfer.stalled': { email: true, text: (office: string) => `The handover of ${office} cannot complete by itself, because the person who started it no longer manages handovers. Someone who does can press Complete now.` },
  'handover.started': { email: false, text: (office: string) => `A handover of ${office} has been started.` },
  'transfer.approved': { email: false, text: (office: string) => `The handover of ${office} has been approved and the invitation is being sent.` },
  'transfer.rejected': { email: true, text: (office: string) => `The handover of ${office} was refused.` },
  'transfer.accepted': { email: false, text: (office: string) => `The new holder has accepted the office of ${office}.` },
  'transfer.accepted.self': { email: false, text: (office: string) => `You have accepted the office of ${office}. Your access starts when the lodge completes the handover.` },
  'transfer.declined': { email: true, text: (office: string) => `The invitation to hold ${office} was declined.` },
  'transfer.expired': { email: false, text: (office: string) => `The invitation for ${office} has expired. You can send it again.` },
  'transfer.cancelled': { email: true, text: (office: string) => `The handover of ${office} was cancelled.` },
  'transfer.completed': { email: false, text: (office: string) => `The handover of ${office} is complete. ${office} now has a new holder.` },
  'transfer.completed.self': { email: true, text: (office: string) => `You now hold the office of ${office}.` }, // the incoming person
  'handover.open': { email: false, text: (office: string) => `Some required handover items for ${office} are not finished.` },
  'restore.held': { email: false, text: (office: string) => `A handover of ${office} was paused because the installation was restored from a backup.` },
} as const
export type NoticeKind = keyof typeof NOTICE_KINDS
export const isNoticeKind = (value: unknown): value is NoticeKind => typeof value === 'string' && Object.hasOwn(NOTICE_KINDS, value)
export const noticeText = (kind: string, office?: string | null): string => (isNoticeKind(kind) ? NOTICE_KINDS[kind].text(office ?? 'an office') : 'Something changed.')
