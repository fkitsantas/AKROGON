// The words of the minutes screens. No imports: they load anywhere. A code of the minutes service that is not here is a real failure and gets the generic answer.
export const MESSAGES: Record<string, string> = {
  FORBIDDEN: 'You may not do this. Your office or your degree may have changed, or you may have been signed out. Ask the Secretary which office you need for this.',
  NOT_FOUND: 'These minutes, or this meeting, cannot be found, or you may not see them.',
  BAD_INPUT: 'Please check what you entered. The minutes must have some text (at most 15,000 characters), a correction must say why, and the meeting and the person who presided must be chosen from the lists.',
  ABOVE_DEGREE: 'You cannot open minutes to a degree above your own.',
  EXISTS: 'The minutes of this meeting have already been started. Reload the page.',
  NOT_HELD: 'The minutes can be started only after the meeting is marked as held.',
  NOT_NEXT: 'Minutes are confirmed only at the very next meeting of the body that was held after the one they record.',
  NOT_DRAFT: 'These minutes are already confirmed. A confirmed minute is changed only by a correction, which is a new version with a reason.',
  NOT_CONFIRMED: 'The PDF is made only from confirmed minutes.',
  UNCHANGED: 'Nothing was different, so nothing was changed.',
  QUOTA: 'The files would take more space than this website is allowed to use for them. Remove a file you no longer need, or ask the Administrator.',
  CHANGED: 'Someone else changed these minutes a moment ago, so nothing was changed. Reload the page to see them as they are now, then try again.',
}
/** Status of minutes as the screens say it. */
export const STATUS_WORDS: Record<string, string> = { draft: 'Draft', confirmed: 'Confirmed' }
/** Who presides, by body. */
export const HEAD_WORDS: Record<string, string> = { lodge: 'Worshipful Master', chapter: 'First Principal' }
