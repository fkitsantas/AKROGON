import { GENERIC } from '../../_ui/answer'

// What each refusal of the files service means, in plain words. A file above the officer's degree is refused as a file that does not exist.
export const MESSAGES: Record<string, string> = {
  FORBIDDEN: 'You may not do this. Only an officer who holds the right and is a member of this body with a degree recorded may.',
  NOT_FOUND: 'That file does not exist, or is not one you may change. Look at the list as it is now.',
  BAD_INPUT: 'Please check what you entered. A title is needed (at most 150 characters, on one line), the description is at most 500, and the degree is 1 to 4. A file must be 1 byte to 150 MB.',
  ABOVE_DEGREE: 'You can file only at your own degree or below.',
  UNCHANGED: 'The file is already at that degree.',
  QUOTA: 'The files would take more space than this website is allowed to use for them. Remove a file you no longer need, or ask the Administrator.',
  NO_SPACE: 'The server has no room for this file. Nothing was added.',
  BUSY: 'This part is already being sent. Please wait a moment and try again.',
  BAD_TYPE: 'This is not a kind of file that can be kept here. It can be a PDF, an eBook (EPUB or MOBI) or a photograph (JPEG, PNG, WebP or HEIC). The kind is read from the file itself, not from its name.',
  INCOMPLETE: 'Some of the file did not arrive. Please try again.',
  CLOSED: 'This upload has ended. Please start again.',
  MAINTENANCE: 'The website is closed for an update. Please try again later.',
  CHANGED: 'Someone else changed this at the same moment, so nothing was changed. Look at the list as it is now and try again.',
}
/** The generic answer, re-exported for the files screens. */
export { GENERIC }
