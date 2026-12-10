// What a row of an imported member list may hold, and the guess of which column is which (#144). Pure code: the service decides who may import and writes; nothing here touches a database.
// The boxes a member list may fill, in the order the mapping form shows them.
export const FIELDS = ['firstName', 'lastName', 'knownAs', 'email', 'phone', 'address', 'number', 'startsOn'] as const
export type Field = (typeof FIELDS)[number]
export const LABELS: Record<Field, string> = { firstName: 'First name', lastName: 'Last name', knownAs: 'Known as', email: 'Email address', phone: 'Phone', address: 'Address', number: 'Membership number', startsOn: 'Member since' }
export type Mapping = Partial<Record<Field, number>>

// Common spellings of the headings; the person can always choose the column. phone and address are only used when the body keeps contact details (import.ts).
const GUESS: Record<Field, RegExp> = {
  firstName: /^(first ?name|forenames?|given ?names?|christian ?name)$/i,
  lastName: /^(last ?name|sur ?name|family ?name)$/i,
  knownAs: /^(known ?as|preferred ?name|nick ?name)$/i,
  email: /^(e-?mail( ?address)?)$/i,
  phone: /^(phone|telephone|tel\.?|mobile|phone ?number|mobile ?(phone|number))$/i,
  address: /^(address|postal ?address|home ?address)$/i,
  number: /^(membership ?(no\.?|number|#)|member ?(no\.?|number|id)|number|no\.?)$/i,
  startsOn: /^(member ?since|joined( ?(on|date))?|join ?date|date ?joined|initiated|initiation ?date)$/i,
}
// Matches each box to the first unused heading that looks like it. Boxes with no match are left out for the person to choose.
export function guessMapping(headers: string[]): Mapping {
  const out: Mapping = {}, used = new Set<number>()
  for (const f of FIELDS) {
    const i = headers.findIndex((h, n) => !used.has(n) && GUESS[f].test(h.trim()))
    if (i >= 0) { out[f] = i; used.add(i) }
  }
  return out
}
// The mapping from the form: `map_<field>` holds the column's number, or nothing. A column may be used for one field only.
export function readMapping(get: (name: string) => unknown, columns: number): Mapping | null {
  const out: Mapping = {}, used = new Set<number>()
  for (const f of FIELDS) {
    const v = get(`map_${f}`)
    if (v === undefined || v === null || v === '') continue
    const i = typeof v === 'string' && /^\d{1,3}$/.test(v) ? Number(v) : -1
    if (i < 0 || i >= columns || used.has(i)) return null
    out[f] = i; used.add(i)
  }
  return out.firstName !== undefined && out.lastName !== undefined ? out : null
}

// A row that cannot be imported. `row` is the line number in the file (heading is 1).
export type RowError = { row: number; message: string }
export type GoodRow = { row: number; firstName: string; lastName: string; knownAs: string | null; email: string | null; phone: string | null; address: string | null; number: string | null; startsOn: string }
const TEXT = /^[^\p{Cc}\p{Cf}]+$/u
const clean = (v: string | undefined) => (v ?? '').trim().replace(/\s+/g, ' ')
const EMAIL = /^[^\s@<>()",;:]+@[^\s@<>()",;:]+\.[^\s@<>()",;:]{2,}$/

// 2024-05-17 or 17/05/2024 (also - and . as separators; the day first, as in the UK). A day that exists, not in the future, not before 1717.
export function dayOf(value: string, today: string): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value), uk = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value)
  const text = iso ? value : uk ? `${uk[3]}-${uk[2]!.padStart(2, '0')}-${uk[1]!.padStart(2, '0')}` : null
  const date = text ? new Date(`${text}T00:00:00Z`) : null
  return text && date && !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text && text <= today && text >= '1717-01-01' ? text : null
}

// Check every row after the heading row. `taken` holds the addresses (in small letters) already on file. Row numbers are the lines of the file, the heading being 1.
// Errors name the row and the box, never the value (the page is shown to the officer, but the log and the audit entry are not).
export function checkRows(rows: string[][], mapping: Mapping, today: string, taken: ReadonlySet<string>): { good: GoodRow[]; errors: RowError[] } {
  const good: GoodRow[] = [], errors: RowError[] = [], seen = new Map<string, number>()
  rows.slice(1).forEach((cells, k) => {
    const row = k + 2, bad = (message: string) => errors.push({ row, message })
    const at = (f: Field) => (mapping[f] === undefined ? '' : clean(cells[mapping[f] as number]))
    const long = (f: Field, max: number) => { const v = at(f); return v && (v.length > max || !TEXT.test(v)) ? (bad(`${LABELS[f]} is too long (at most ${max} characters) or has a character that cannot be used.`), true) : false }
    const before = errors.length
    if (!at('firstName')) bad('First name is empty.')
    if (!at('lastName')) bad('Last name is empty.')
    long('firstName', 100); long('lastName', 100); long('knownAs', 100); long('number', 32); long('phone', 40); long('address', 400)
    const email = at('email').toLowerCase()
    if (email) {
      if (email.length > 254 || !EMAIL.test(email)) bad('Email address is not an address.')
      else if (taken.has(email)) bad('This email address is already on file. If the person is a member of the other body, add them with "Add a member" instead.')
      else if (seen.has(email)) bad(`This email address is the same as in row ${seen.get(email)}.`)
      else seen.set(email, row)
    }
    const since = at('startsOn')
    const startsOn = since ? dayOf(since, today) : today
    if (!startsOn) bad('Member since is not a day that has passed. Write it as 17/05/2024 or 2024-05-17.')
    if (errors.length === before && startsOn) good.push({ row, firstName: at('firstName'), lastName: at('lastName'), knownAs: at('knownAs') || null, email: email || null, phone: at('phone') || null, address: at('address') || null, number: at('number') || null, startsOn })
  })
  return { good, errors }
}
