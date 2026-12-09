import { GENERIC } from '../_ui/answer'

// What each refusal of the files service means, in plain words. A file above the officer's degree is refused as a file that does not exist.
export const MESSAGES: Record<string, string> = {
  FORBIDDEN: 'You may not do this. Only an officer who holds the right and is a member of this body with a degree recorded may.',
  NOT_FOUND: 'That file does not exist, or is not one you may change. Look at the list as it is now.',
  BAD_INPUT: 'Please check what you entered. A title is needed (at most 150 characters, on one line), the description is at most 500, and the degree is 1 to 4.',
  ABOVE_DEGREE: 'You can file only at your own degree or below.',
  UNCHANGED: 'The file is already at that degree.',
  NOT_READY: 'Adding files is not possible yet. Nothing was changed.',
  CHANGED: 'Someone else changed this at the same moment, so nothing was changed. Look at the list as it is now and try again.',
}
export { GENERIC }
