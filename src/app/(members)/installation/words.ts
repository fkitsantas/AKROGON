// The words of the Installation screens. No imports: they load anywhere and a test calls them. A code of the installation module that is not here is a real failure and gets the
// generic answer. `detail` is what the service adds to a refusal (the offices still undecided, the seconds to wait).
/** The answer for an act that needs a sign-in from the last 15 minutes. */
export const SIGN_IN_AGAIN = 'For safety, this needs a sign-in from the last 15 minutes, and yours is older. Nothing was changed. Sign in again with a new code, and you will come back to this same page.'
const CHANGED = 'Someone else changed this a moment ago, so nothing was changed. The page has been drawn again from what is there now. Look at it, then try again.'
/** Plain words for each code of the installation module. */
export const MESSAGES: Record<string, string> = {
  FORBIDDEN: 'You may not do this. Your office may have changed, or the Elect may be someone else now. Reload the page to see who may arrange the officers.',
  NOT_FOUND: 'This Installation, office or meeting cannot be found, or you may not see it.',
  BAD_INPUT: 'Please check what you entered. An email address must be one plain address, and a note must be short enough.',
  CHANGED,
  RESTART: CHANGED,
  BUSY: 'Akrogon is busy at this moment. Wait a few seconds and try again.',
  NO_ROLE: 'The head of this body has no role set, so Akrogon cannot tell who the Elect would be. Ask the Administrator to set the role of the Worshipful Master (the First Principal in a chapter) on the office page.',
  HEAD_HOLDS: 'The head of the body or its Secretary is in office, so they set the Elect, and the Administrator cannot.',
  NO_HOLDER: 'Nobody holds that office now, so nobody can stay in it. Choose another person.',
  NO_SUGGESTION: 'Nobody holds the office that the suggestion comes from (the Senior Warden’s, for the Master), so nobody is suggested. Choose another person.',
  SELF: 'Nobody chooses themself. Another officer sets the Elect, unless the present holder stays for another year.',
  CHAIR_ITEM: 'The Master’s chair is changed by setting the Master Elect, on the Installation page, not here.',
  OPEN_TRANSFER: 'This seat already has a handover open during the year. Finish or cancel that one first.',
  NO_MEETING: 'Choose the Installation meeting first. The officers take effect when it is due to end.',
  NO_ELECT: 'The Elect has not been set yet. Set the Elect on the Installation page first.',
  BAD_MEETING: 'That meeting is not a planned Installation meeting of this lodge. Choose one from the list, or ask the Secretary to put the Installation on the calendar.',
  PAST_DATE: 'That meeting has already ended. Choose one that is still to come.',
  HAS_PLAN: 'This is the Installation meeting for next year’s officers, so it cannot be changed into another kind of meeting while they are arranged.',
  INSTALLATION_DONE: 'The officers have already changed at this Installation, so it cannot be moved or cancelled.',
  INSTALLATION_PASSED: 'The time of the Installation has already passed, so it cannot be moved back.',
  NOTHING_TO_SEND: 'There is nothing to send again: the email was sent, or it has not been tried yet.',
  LIMIT: 'The email has been sent three times already. Check the address with the person and correct it.',
  NOT_READY: 'It cannot take effect yet. Nothing was changed.',
  ALREADY_DONE: 'The Installation has already taken effect.',
  ALREADY_CANCELLED: 'The Installation was already cancelled.',
  HOLDER_CHANGED: 'The person who holds an office changed after the list was made, so the change was not made. Look at the list again.',
}
/** True for a code that has words here. */
export const known = (code: string) => code in MESSAGES
const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null)
/** The plain-words answer for a code, using `detail` for UNDECIDED, TOO_SOON and NOT_READY. */
export function explain(code: string, detail?: unknown): string {
  if (code === 'UNDECIDED') {
    const names = (Array.isArray(detail) ? detail : []).map(text).filter((n): n is string => !!n)
    return names.length ? `Not everyone is decided yet: ${names.join(', ')}. Press “Keep everyone not yet decided”, or choose for each, then confirm again.` : 'Not everyone is decided yet.'
  }
  if (code === 'TOO_SOON') {
    const seconds = Number((detail as { seconds?: unknown } | undefined)?.seconds)
    return Number.isFinite(seconds) && seconds > 0 ? `It was sent a moment ago. You can send it again in ${Math.ceil(seconds)} seconds.` : 'It was sent a moment ago. Wait a minute before sending it again.'
  }
  if (code === 'NOT_READY') {
    const reasons = (Array.isArray(detail) ? detail : []).map((d) => text((d as { reason?: unknown })?.reason)).filter((r): r is string => !!r)
    return reasons.length ? `It cannot take effect yet: ${reasons.join(' ')} Nothing was changed.` : MESSAGES.NOT_READY!
  }
  return MESSAGES[code] ?? 'That could not be done. Nothing was changed. Please try again, and if it keeps happening write to support@akrogon.org.'
}

// What the person is told about the email to a person arranged (the job's state). Nothing but the state: never the text, never an error.
export const MAIL_WORDS: Record<string, string> = {
  queued: 'Welcome email waiting to go out', running: 'Welcome email being sent now', done: 'Welcome email sent',
  failed: 'Welcome email not sent', uncertain: 'Welcome email: not known whether it was sent',
}
/** The state of a welcome email in words. */
export const mailWord = (state: string | null, confirmed: boolean): string => state ? (MAIL_WORDS[state] ?? 'Welcome email') : confirmed ? 'Welcome email not queued' : 'Welcome email goes out when you confirm'
/** The tone for that state; undefined when nothing needs attention. */
export const mailTone = (state: string | null): 'ok' | 'warn' | undefined => state === 'done' ? 'ok' : state === 'failed' || state === 'uncertain' ? 'warn' : undefined

/** The outcome of a seat in words. */
export const OUTCOME_WORDS: Record<string, string> = { kept: 'Stays', person: 'A new holder', vacant: 'Left empty' }
/** The steps of the stepper. */
export const STEPS = ['Master Elect', 'Officers', 'Confirmed', 'Installed'] as const
// The step the Installation is at (1 based): no plan 1; a draft 2; confirmed 3.
export const stepAt = (state: string | null): number => (state === 'confirmed' ? 3 : state === 'elect' ? 2 : 1)
