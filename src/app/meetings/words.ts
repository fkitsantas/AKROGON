// The words of the calendar screens. No imports: they load anywhere and a test reads them. A code of the meetings service that is not here is a real failure
// and gets the generic answer. `detail` is what the service adds to a refusal (the words for a time the clocks skip).
export const KIND_WORDS: Record<string, string> = { regular: 'Regular meeting', installation: 'Installation', emergency: 'Emergency meeting', rehearsal: 'Rehearsal', other: 'Other meeting' }
export const STATUS_WORDS: Record<string, string> = { planned: 'Planned', held: 'Held', cancelled: 'Cancelled' }
export const BODY_WORDS: Record<string, string> = { lodge: 'Lodge', chapter: 'Chapter' }
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const NTH: [string, string][] = [['1', 'First'], ['2', 'Second'], ['3', 'Third'], ['4', 'Fourth'], ['5', 'Fifth'], ['last', 'Last']]

export const SIGN_IN_AGAIN = 'You are signed out. Sign in again, and you will come back to this page. Nothing was changed.'
const CHANGED = 'Someone else changed this meeting a moment ago, so nothing was changed. Reload the page to see it as it is now, then try again.'
const MESSAGES: Record<string, string> = {
  FORBIDDEN: 'You may not do this. Your office may have changed, or you may have been signed out. Ask the Secretary or the Administrator which office you need for this.',
  NOT_FOUND: 'This meeting, or this item of work, cannot be found, or you may not see it. Go back to the calendar.',
  BAD_INPUT: 'Please check what you entered. The day and the times must be real, and a title or a note must be short enough.',
  CHANGED,
  BUSY: 'Akrogon is busy at this moment. Wait a few seconds and try again.',
  EXISTS: 'That is already there: a meeting of that kind at that time, or that name in the list of work. Nothing was added.',
  TOO_MANY: 'A meeting can have at most 50 items of work. Remove one first.',
  HAS_PLAN: 'This is the Installation meeting that next year’s officers are arranged for, so it cannot be changed into another kind of meeting. Ask the Master Elect to cancel the Installation first.',
  INSTALLATION_DONE: 'The officers have already changed at this Installation, so the meeting cannot be moved or cancelled.',
  INSTALLATION_PASSED: 'The time of this Installation has already passed, so it cannot be moved back. The officers have already changed, or are about to.',
  ALREADY_ARCHIVED: 'That was already taken off the list.',
}
export const known = (code: string) => code in MESSAGES
export function explain(code: string, detail?: unknown): string {
  if (code === 'BAD_INPUT' && typeof detail === 'string' && detail) return `${detail} Choose another time.`
  return MESSAGES[code] ?? 'That could not be done. Nothing was changed. Please try again, and if it keeps happening write to support@akrogon.org.'
}

// What the person has told the pattern form, from the address (GET) or the form (POST), as the service reads it.
export type PatternFields = { nth: string; weekday: string; months: string[]; startYear: string; firstMonth: string; start: string; end: string }
export const patternOf = (get: (name: string) => string | undefined, all: (name: string) => string[]): PatternFields => ({
  nth: get('nth') ?? '3', weekday: get('weekday') ?? '5', months: all('months'), startYear: get('startYear') ?? '', firstMonth: get('firstMonth') ?? '9', start: get('start') ?? '19:00', end: get('end') ?? '22:00',
})
