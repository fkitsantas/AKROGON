// What the sign-in says, for every address alike. The numbers are the server's (GAP_MS, PER_ADDRESS and CODE_MS in modules/auth/service.ts):
// a test compares them. Nothing here may claim a sending as done: a code goes out only if the address can be used.
export const GAP_MS = 60_000 // between two codes for one address: the page counts it from its own sending, the same for every address
export const BAD_ADDRESS = 'That does not look like an email address. Type it like this: name@example.org. Do not leave spaces.'
export const HINT = 'Signs you in at the eighth digit'
// The page a person asked for before signing in: a path of this same site and nothing else (no other site, no scheme, no backslash, no control character).
export const safeNext = (value: unknown): string | undefined => (typeof value === 'string' && value.length <= 200 && /^\/(?![/\\])[\w\-./?=&%#~]*$/.test(value) && !value.startsWith('/api/') ? value : undefined)
export const LASTS = 'It works once, for 10 minutes.'
export const AGAIN = 'Press Sign in to try again.' // after a wrong code nothing is sent by itself any more
export const WRONG = 'That code did not work. Check the newest email, or ask for a new code.'
export const RULES = 'Akrogon sends one code a minute and no more than five an hour. A code works once, for 10 minutes, and only the newest one works.'
