// What each refusal of the handover engine means, as a sentence that says what to do. No imports: the words are tested against the engine's codes
// (tests/handovers-screens.test.mjs), so a code added to the engine without a sentence here fails a test. Anything not here is a real failure and gets
// the generic answer. `detail` is what the engine adds to a refusal (the seconds to wait, the reasons a completion is not ready, its own words).
/** Which form an answer belongs to; only BAD_INPUT reads differently by context. */
export type Ctx = 'general' | 'start' | 'reason' | 'note'

/** The answer for an act that needs a sign-in from the last 15 minutes. */
export const SIGN_IN_AGAIN = 'For safety, this needs a sign-in from the last 15 minutes, and yours is older. Nothing was changed. Sign in again with a new code, and you will come back to this same page.'
const CHANGED = 'Someone else changed this handover a moment ago, so nothing was changed. Reload the page to see where it stands now, then try again.'
const MESSAGES: Record<string, string> = {
  FORBIDDEN: 'You may not do this. Your office may have changed, or you may have been signed out. Sign in again, or ask the Administrator which office you need for this.',
  NOT_FOUND: 'This handover cannot be found, or you may not see it. Go back to the list of handovers.',
  BAD_INPUT: 'Please check what you entered.',
  CHANGED,
  RESTART: CHANGED,
  SKIPPED: CHANGED,
  BUSY: 'Akrogon is busy at this moment. Wait a few seconds and try again.',
  OPEN_TRANSFER: 'This seat already has a handover open. Open that one, or cancel it, before you start another.',
  ARCHIVED: 'This office has been archived, so it cannot be handed over.',
  ALREADY_CANCELLED: 'This handover was already cancelled. There is nothing more to do.',
  CLOSED: 'This handover has already ended, so it cannot be changed. Start a new one if the office still has to change hands.',
  NOT_READY: 'It cannot be completed yet. Nothing was changed.',
  HOLDER_CHANGED: 'The person who holds this seat has changed since the handover was started, so completing it could take access from the wrong person. Cancel this handover and start a new one.',
  ALREADY_DONE: 'This handover is already complete.',
  ALREADY_HOLDS: 'The new holder already holds a seat in this office. Cancel this handover, or end their other seat first on the office page.',
  NOT_YOUR_DRAFT: 'Only the person who started this handover can change it. You can cancel it and start your own.',
  NOT_YOUR_INSTALLATION: 'Only the person who made this Installation can add to it.',
  IN_INSTALLATION: 'This handover belongs to an Installation, which has its own date and is completed as a whole.',
  BODY_MISMATCH: 'This office belongs to another body than the Installation. An Installation holds the offices of one body only.',
  ROUTE_MISMATCH: 'This Installation was arranged by the Master Elect, and handovers of the other kind cannot be added to it.',
  NOTHING_TO_SEND: 'There is nothing to send.',
  PAST_DATE: 'That date has passed. Choose a date from today on, or leave it empty to hand over as soon as everything is approved and accepted.',
  UNCHANGED: 'Nothing was different, so nothing was changed.',
  SELF_APPROVAL: 'You cannot give this approval: you started the handover, or it is for you, and another person could give it. Ask another holder of the office to approve.',
  SAME_PERSON: 'One person cannot give two approvals of the same handover. Ask another holder to approve, or ask another Administrator to stand in for the holder.',
  NOT_GRANTABLE: 'You can stand in for the holder only if you hold every permission this seat gives. Ask an Administrator who does.',
  HELD: 'This handover is paused because the website was restored from a backup. Press Continue on the handover first.',
  LIMIT: 'The limit of six sends has been reached. Cancel this handover and start a new one.',
  TOO_SOON: 'The invitation was sent a moment ago. Wait a minute before sending it again.',
  INVITATION: 'This invitation cannot be used with this address, or it has ended. Ask the person who invited you to send it again, or sign out and sign in with the other address.',
  FINISHED: 'The checklist is finished, so an item cannot be opened again.',
}
const BAD: Record<Ctx, string> = {
  general: 'Please check what you entered.',
  start: 'Please check the form. The email address must be one plain address, the seat must be one this office has, and the date must be a real date.',
  reason: 'Please write the reason in a few words (at most 200 characters).',
  note: 'Please check the note. It can be at most 500 characters, and a note is needed here.',
}
/** True when the engine's code has a sentence here. Any other code gets the generic answer. */
export const known = (code: string) => code in MESSAGES

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)
/** The sentence for a refusal of the handover engine, by its code and where it was asked (`ctx`). The code itself is never shown. */
export function explain(code: string, ctx: Ctx = 'general', detail?: unknown): string {
  if (code === 'BAD_INPUT') return BAD[ctx]
  if (code === 'TOO_SOON') {
    const seconds = Number((detail as { seconds?: unknown } | undefined)?.seconds)
    return Number.isFinite(seconds) && seconds > 0 ? `The invitation was sent a moment ago. You can send it again in ${Math.ceil(seconds)} seconds.` : MESSAGES.TOO_SOON!
  }
  if (code === 'NOT_READY') {
    const reasons = (Array.isArray(detail) ? detail : []).map((d) => text((d as { reason?: unknown })?.reason)).filter((r): r is string => !!r)
    return reasons.length ? `It cannot be completed yet: ${reasons.join(' ')} Nothing was changed.` : MESSAGES.NOT_READY!
  }
  if (code === 'SAME_PERSON') return text(detail) ?? MESSAGES.SAME_PERSON!
  return MESSAGES[code] ?? 'That could not be done. Nothing was changed. Please try again, and if it keeps happening write to support@akrogon.org.'
}
