// The rules of "who is online" that need neither a database nor a server (no 'server-only': the pill in the browser uses initialsOf too).
export const THROTTLE_MS = 15_000 // a session's contact is written at most this often
export const ONLINE_MS = 60_000 // in contact within this long: online; a lost connection drops off after it
// `name` is what is shown (a member's style and name, else the offices they hold); `initials` come from the name, never from the style.
export type Online = { people: { name: string; initials: string }[] }

// Same origin, from what the browser itself says (Sec-Fetch-Site cannot be set by a page), else from the Origin header against the host. A POST with neither is refused;
// a GET with neither is allowed, because it only reads and some browsers send nothing on a same-origin GET.
export function sameOrigin(headers: { get(name: string): string | null }, post: boolean): boolean {
  const site = headers.get('sec-fetch-site')
  if (site) return site === 'same-origin'
  const origin = headers.get('origin'), host = headers.get('x-forwarded-host') ?? headers.get('host')
  if (!origin) return !post
  try { return !!host && new URL(origin).host === host } catch { return false }
}

// Up to two letters from the first words of a name or office ("Junior Warden" is JW, "Fotios Kitsantas" is FK); M for nothing to take them from.
export const initialsOf = (words: string): string => (words.match(/\p{L}+/gu) ?? ['Member']).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('')
