// The words of the mail screens. No imports: they load anywhere. A code of the mailbox services that is not here is a real failure and gets the generic answer.
export const MAIL_MESSAGES: Record<string, string> = {
  FORBIDDEN: 'You may not do this, or you have been signed out.',
  NOT_FOUND: 'That mailbox cannot be found, or you may not read it.',
  PAUSED: 'This mailbox is paused, so nothing is fetched for it.',
  ARCHIVED: 'The office of this mailbox is archived, so nothing is fetched for it.',
}
export const NOT_HERE = 'This mailbox cannot be found, or you may not read it.'
