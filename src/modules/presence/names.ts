// Pure parts of "who is online": how a person is shown, and when someone counts as online. No database, so unit tests need none.
// People are shown by the office they hold, never by an address: names and Masonic styles wait for the members link (#113, #94).
export const ONLINE_MS = 60_000 // dropped after about a minute without a beat
export const WRITE_MS = 10_000 // a person's last contact is written at most this often
export type Online = { name: string; initials: string }

const join = (names: string[]) => names.length < 2 ? (names[0] ?? '') : `${names[0]} and ${names.length - 1} more`

/** Two letters at most, from the first words of the first office; "M" for a person with no usable name. */
export const initialsOf = (name: string) => (name.match(/\p{L}+/gu) ?? []).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('') || 'M'

/** One entry for a person: their offices in the order given, the first one named. */
export const shown = (offices: string[]): Online => ({ name: join(offices) || 'Member', initials: initialsOf(offices[0] ?? '') })

export const isOnline = (seenAt: Date | null, now: number) => !!seenAt && seenAt.getTime() > now - ONLINE_MS
