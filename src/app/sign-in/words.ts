// What the sign-in says, for every address alike. The numbers are the server's (GAP_MS, PER_ADDRESS and CODE_MS in modules/auth/service.ts):
// a test compares them. Nothing here may claim a sending as done: a code goes out only if the address can be used.
export const BAD_ADDRESS = 'That does not look like an email address. Type it like this: name@example.org. Do not leave spaces.'
export const RULE = 'You can ask for a new one after a minute, and five times an hour. A code works once, for 10 minutes.'
export const WRONG = 'That code did not work. Check the newest email, because a new code makes the older one stop working. You can try again, or ask for a new code.'
