import { SIGN_IN_AGAIN } from '../handovers/messages'

// What each refusal of the members service means, in plain words. Anything not here is a real failure and gets the generic answer.
export const MESSAGES: Record<string, string> = {
  FORBIDDEN: 'You may not do this. Sign in with an address that holds the right office.',
  NOT_FOUND: 'That member does not exist.',
  BAD_INPUT: 'Please check what you entered. A first name and a last name are needed (at most 100 characters each), the membership number is at most 32, and the start date must be a day that has passed.',
  ALREADY_MEMBER: 'This person is already a member.',
  BAD_TRANSITION: 'That change is not possible from the member’s present status, or someone has just changed it. Look at the page as it is now.',
  SIGN_IN_AGAIN,
  ALREADY_LINKED: 'This record, or this sign-in, is already linked.',
  TOO_SOON: 'A link was sent to this person a moment ago. Wait a minute before sending another.',
  LIMIT: 'Five links have been sent to this person in the last hour. Wait before sending another.',
  NOT_LINKED: 'This record has no sign-in linked to it.',
  INVITATION: 'This link cannot be used with this address, or it has ended. Ask the officer who invited you to send it again, or sign out and sign in with the other address.',
  CONFIRM: 'This is the highest degree, and it opens the files of that degree. Tick the box to say you mean it.',
  STILL_MEMBER: 'Only a person whose every membership has ended can be erased. Record the resignation or the death first.',
  HOLDS_OFFICE: 'This person’s sign-in still holds an office. Hand the office over first.',
  IN_HANDOVER: 'A handover of an office, or an Installation, still names this person. Finish or cancel it first.',
  BAD_FILE: 'The file could not be read. Save it as CSV (comma separated) from your spreadsheet and try again.',
  TOO_BIG: 'The file is too big. At most 256 KB and 2 000 rows can be imported at once; split it and import the parts one after the other.',
  NOTHING: 'The file has no members in it.',
  HAS_ERRORS: 'Some rows have a fault, so nothing was imported. Correct the file and send it again.',
  BAD_STATE: 'That is not possible in the candidate’s present state: the outcome is recorded once, only an elected candidate can be made a member, and only once.',
  EMAIL_ON_FILE: 'This email address is already on file for a person, so a second person cannot be made with it. Remove the address from the candidate or check the person.',
  OFF: 'This body does not keep contact details. Switch them on in the list of members first.',
  CHANGED: 'Someone else changed this at the same moment, so nothing was changed. Look at the page as it is now and try again.',
}
/** A member's status code as the screens say it. */
export const STATUS_WORDS: Record<string, string> = {
  active: 'Active', suspended: 'Suspended', resigned: 'Resigned', ceased: 'Ceased', excluded: 'Excluded', deceased: 'Deceased', transferred_out: 'Transferred out', honorary: 'Honorary',
}
/** Reasons for a status change, in the Craft's words. */
export const REASON_WORDS: Record<string, string> = {
  own_request: 'At their own request', non_payment: 'Dues not paid', lodge_decision: 'Decision of the lodge', grand_lodge_decision: 'Decision of the Grand Lodge', not_known: 'Whereabouts not known', other: 'Other reason',
}
// The words of the Craft and of the Royal Arch for the two decisions that differ.
export const REASON_WORDS_CHAPTER: Record<string, string> = { ...REASON_WORDS, lodge_decision: 'Decision of the chapter', grand_lodge_decision: 'Decision of Supreme Grand Chapter' }
/** The body's name in the middle of a sentence. */
export const BODY_NAME = { lodge: 'lodge', chapter: 'chapter' } as const
