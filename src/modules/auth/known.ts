import { createHmac, timingSafeEqual } from 'node:crypto'

// A browser that has signed in to an address before may ask for a few more codes than a stranger (issue 57). The proof is a cookie holding
// `expiry.HMAC`: the HMAC covers the address and the expiry, so the address is not in the cookie and the cookie works for that address only.
// It is made and checked with the FIRST login key only, so a new first key ends every cookie. It never decides whether a code is sent: the code is.
export const KNOWN_COOKIE = '__Host-akrogon_known'
export const KNOWN_MS = 30 * 24 * 3600_000 // provisional
export const KNOWN_EXTRA = 3 // provisional: codes an hour beyond the address's limit, for a browser that proves it; 60 seconds still apart
const mac = (key: string, email: string, expires: string) => createHmac('sha256', key).update(`known-browser\n${email}\n${expires}`).digest('hex')

/**
 * Makes the "known browser" cookie value for one address, valid for KNOWN_MS. `key` is the first login key. Returns the value and its max age in seconds.
 */
export function knownValue(key: string, email: string, now: number): { value: string; maxAge: number } {
  const expires = String(Math.floor((now + KNOWN_MS) / 1000))
  return { value: `${expires}.${mac(key, email, expires)}`, maxAge: Math.floor(KNOWN_MS / 1000) }
}

// Does the same work whatever the cookie holds, so a missing or damaged cookie costs the same.
export function isKnown(key: string, email: string, value: unknown, now: number): boolean {
  const found = typeof value === 'string' ? /^(\d{1,12})\.([0-9a-f]{64})$/.exec(value) : null
  const [expires, given] = found ? [found[1]!, found[2]!] : ['0', '0'.repeat(64)]
  const equal = timingSafeEqual(Buffer.from(mac(key, email, expires)), Buffer.from(given))
  const ms = Number(expires) * 1000
  return !!found && equal && ms > now && ms <= now + KNOWN_MS + 60_000
}
