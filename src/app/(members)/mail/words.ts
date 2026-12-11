// The words of the mail screens. No imports: they load anywhere. A code of the mailbox services that is not here is a real failure and gets the generic answer.
export const MAIL_MESSAGES: Record<string, string> = {
  FORBIDDEN: 'You may not do this, or you have been signed out.',
  NOT_FOUND: 'That mailbox cannot be found, or you may not read it.',
  PAUSED: 'This mailbox is paused, so nothing is fetched for it.',
  BAD_INPUT: 'Please check what you entered: at least one full email address to write to (no more than 20 people in all), a subject on one line, and some text.',
  CHANGED: 'Someone else changed this at the same moment, or it has already moved on, so nothing was changed. Look at the page as it is now and try again.',
  NEW_MESSAGE: 'A new message has come into this conversation since the draft was written. Read it below, then approve again.',
  TOO_LATE: 'It is already being sent, so it can no longer be stopped.',
  ARCHIVED: 'The office of this mailbox is archived, so nothing is fetched for it.',
  BAD_TYPE: 'That file cannot be attached. Only PDF, Word, Excel, PowerPoint, OpenDocument, text and picture (PNG, JPEG, GIF) files are allowed, and the file must really be of the kind its name says.',
  TOO_BIG: 'That file is too big. A draft may carry 10 MB of attachments in all.',
  EDITING: 'Someone else is editing this draft. You can edit it when they have finished, or when their five minutes have run out.',
  TOO_MANY: 'A draft may have at most 10 attachments.',
}
// What each state of a draft is called on the screen.
export const STATE_WORDS: Record<string, string> = {
  editing: 'Being written', submitted: 'Waiting for approval', returned: 'Sent back', approved: 'Approved, waiting to be sent', held: 'Held', sending: 'Being sent', sent: 'Sent', uncertain: 'Not known whether it was sent', failed: 'Could not be sent', withdrawn: 'Withdrawn',
}
// The entries of a draft's history.
export const EVENT_WORDS: Record<string, string> = { submitted: 'Submitted', edited: 'Changed by someone else', returned: 'Sent back', approved: 'Approved' }
// Why a mail was held back instead of sent, by the code the sending job recorded.
export const HELD_WORDS: Record<string, string> = {
  HASH_MISMATCH: 'The text is not what was approved.', UNREADABLE: 'The saved text or password cannot be read; the website’s keys may have changed.', PAUSED: 'The mailbox is paused.', ARCHIVED: 'The office is archived.',
  NEW_MESSAGE: 'A new message came into the conversation after this was approved. Read it, then release the mail or withdraw it.',
  ATTACHMENT_MISSING: 'An attached file is missing or is not the file that was approved. Write the message again with the file attached.',
  APPROVER_LEFT: 'The person who approved it may no longer send from this mailbox.', NO_BODY: 'The office has no lodge or chapter.',
}
// The answer for a mailbox that does not exist or that the person may not read: the same words for both.
export const NOT_HERE = 'This mailbox cannot be found, or you may not read it.'
