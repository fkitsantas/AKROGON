// What the sign-in page counts down. The same numbers as the server's (CODE_MS and GAP_MS in modules/auth/service.ts; a test compares them).
// The page counts from the moment its own answer arrived, so the count is the same for a known and an unknown address.
export const CODE_MS = 10 * 60_000
export const GAP_MS = 60_000

export const clock = (ms: number): string => {
  const s = Math.max(0, Math.ceil(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}
