// What each refusal of the members service means, in plain words. Anything not here is a real failure and gets the generic answer.
export const MESSAGES: Record<string, string> = {
  FORBIDDEN: 'You may not do this. Sign in with an address that holds the right office.',
  NOT_FOUND: 'That member does not exist.',
  BAD_INPUT: 'Please check what you entered. A first name and a last name are needed (at most 100 characters each), the membership number is at most 32, and the start date must be a day that has passed.',
  ALREADY_MEMBER: 'This person is already a member.',
  CHANGED: 'Someone else changed this at the same moment, so nothing was changed. Look at the page as it is now and try again.',
}
export const STATUS_WORDS: Record<string, string> = {
  active: 'Active', suspended: 'Suspended', resigned: 'Resigned', ceased: 'Ceased', excluded: 'Excluded', deceased: 'Deceased', transferred_out: 'Transferred out', honorary: 'Honorary',
}
