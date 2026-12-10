// The pure rules of the summons (issue 146): what a reply may say, what the numbers are, how money in minor units is shown. No 'server-only': tests run it as it is.
const refuse = (code: string) => Object.assign(new Error(code), { code })

export const GUESTS_MAX = 10
export const PRICE_MAX = 100_000_000 // minor units: a million pounds is far more than a dinner, and keeps the number a safe integer everywhere
export type Reply = { attending: 'yes' | 'no'; dining: boolean | null; guests: number; guestNote: string | null }

const yesNo = (value: unknown): boolean | null => (value === true || value === 'yes' || value === 'true' || value === 'on' ? true : value === false || value === 'no' || value === 'false' ? false : null)

// What a person (or a form) sent as a reply, made exact. Someone who will not attend has no dinner and no guests, whatever else was sent; where no dinner is offered, nobody dines.
// Where a dinner is offered, a person who will attend must say yes or no to it: silence is not a no.
export function parseReply(value: unknown, diningOffered: boolean): Reply {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw refuse('BAD_INPUT')
  const input = value as Record<string, unknown>
  const attending = yesNo(input.attending)
  if (attending === null) throw refuse('BAD_INPUT')
  if (!attending) return { attending: 'no', dining: null, guests: 0, guestNote: null }
  let dining: boolean | null = null
  if (diningOffered) { dining = yesNo(input.dining); if (dining === null) throw refuse('BAD_INPUT') }
  const raw = input.guests === undefined || input.guests === '' || input.guests === null ? 0 : typeof input.guests === 'string' && /^\d{1,2}$/.test(input.guests) ? Number(input.guests) : input.guests
  if (typeof raw !== 'number' || !Number.isInteger(raw) || raw < 0 || raw > GUESTS_MAX) throw refuse('BAD_INPUT')
  const note = input.guestNote === undefined || input.guestNote === null ? '' : input.guestNote
  if (typeof note !== 'string') throw refuse('BAD_INPUT')
  const clean = note.replace(/\r\n?/g, '\n').trim()
  if (clean.length > 200 || /[\p{Cc}\p{Cf}]/u.test(clean)) throw refuse('BAD_INPUT')
  return { attending: 'yes', dining, guests: raw, guestNote: raw && clean ? clean : null }
}

// The numbers the Secretary and the Director of Ceremonies work from. `asked` is how many members were sent the summons; a guest dines when the member who brings them does.
export type Counted = { attending: string; dining: boolean | null; guests: number }
export function tally(replies: readonly Counted[], asked: number) {
  const yes = replies.filter((r) => r.attending === 'yes')
  const dining = yes.filter((r) => r.dining === true)
  return {
    asked, replied: replies.length, noReply: Math.max(0, asked - replies.length), attending: yes.length, notAttending: replies.length - yes.length,
    guests: yes.reduce((n, r) => n + r.guests, 0), membersDining: dining.length, guestsDining: dining.reduce((n, r) => n + r.guests, 0),
    dining: dining.length + dining.reduce((n, r) => n + r.guests, 0),
  }
}

// A price in minor units (pence, cents): a whole number, nought or more, and within PRICE_MAX. Empty means no price is given.
export function parsePrice(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null
  const n = typeof value === 'string' && /^\d{1,9}$/.test(value) ? Number(value) : value
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0 || n > PRICE_MAX) throw refuse('BAD_INPUT')
  return n
}
// 2500 in GBP is £25.00; 2500 in JPY is ¥2,500: the number of decimals comes from the currency itself.
export function formatMinor(minor: number, currency: string): string {
  let format: Intl.NumberFormat
  try { format = new Intl.NumberFormat('en-GB', { style: 'currency', currency }) } catch { format = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }) }
  return format.format(minor / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2))
}

// A visitor, as the Secretary types him: a name and a lodge, plain text of sensible length.
export function parseVisitor(value: unknown): { name: string; lodge: string | null } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw refuse('BAD_INPUT')
  const input = value as Record<string, unknown>
  const one = (v: unknown, max: number, required: boolean) => {
    if (v === undefined || v === null || v === '') { if (required) throw refuse('BAD_INPUT'); return null }
    if (typeof v !== 'string') throw refuse('BAD_INPUT')
    const clean = v.trim()
    if ((!clean && required) || clean.length > max || /[\p{Cc}\p{Cf}]/u.test(clean)) throw refuse('BAD_INPUT')
    return clean || null
  }
  return { name: one(input.name, 120, true) as string, lodge: one(input.lodge, 150, false) }
}
