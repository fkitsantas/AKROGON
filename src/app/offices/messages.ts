// Plain-words answers for the codes the office services refuse with (used by actions.ts).

// What each refusal of the office services means, in plain words. Anything not here is a real failure and gets the generic answer.
export const MESSAGES: Record<string, string> = {
  FORBIDDEN: 'You may not do this. Sign in with an address that holds the right office.',
  NOT_FOUND: 'That office or assignment does not exist.',
  BAD_INPUT: 'Please check what you entered. A name is needed (at most 120 characters), seats are from 1 to 20, and an email address must be one plain address.',
  NAME_TAKEN: 'Another office already has that name.',
  FIXED: 'The Administrator office is fixed: it cannot be renamed, archived or have its own permissions changed.',
  HAS_HOLDERS: 'Someone still holds this office. End their assignments first, then archive it.',
  SEATS_IN_USE: 'Someone holds a seat above that number. End that assignment first.',
  SEAT_TAKEN: 'That seat is already held. End the current assignment first.',
  ALREADY_HOLDS: 'That person already holds a seat in this office.',
  NOT_GRANTABLE: 'You can only give, or take away, permissions that you hold yourself.',
  NOT_FOR_ADMINISTRATOR: 'You cannot seat yourself in an office that carries permissions you do not hold. Ask someone else to take the seat.',
  LAST_ADMINISTRATOR: 'The last Administrator cannot be ended. Appoint a successor first (the Administrator office may need another seat).',
  ARCHIVED: 'This office is archived, so it cannot be changed.',
  CHANGED: 'Someone else changed this at the same moment, so nothing was changed. Look at the page as it is now and try again.',
}
