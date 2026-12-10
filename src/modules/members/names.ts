import { styleFor } from '../levels/titles.ts'
import type { Body } from '../offices/permissions'

// How a member is shown to another (#115, #120): the style of their degree or chosen title in that body (Bro., W.Bro., Comp., E.Comp., and so on) and the name. `rank` and
// `override` are the person's in that body (levels/rank.ts, styleInputs); with neither, the plain style of the body. Never the address. No 'server-only': a test runs it as it is.
export const styledName = (person: { firstName: string; lastName: string; rank?: number; override?: string | null }, body: Body): string => `${styleFor(body, person.rank ?? 0, person.override)} ${person.firstName} ${person.lastName}`.trim()

// What an erased person is called, in one place (#134): the person's record after the last erasure, the member pages of a body that erased them, and every other page of that body that
// prints a name copied from the history or a sign-in. `erased` maps a sign-in's id to its person's id (members/erased.ts).
export const FORMER = 'Former member'
export const formerLast = (personId: string): string => `#${personId.slice(0, 8)}`
export const actorShown = (erased: ReadonlyMap<string, string>, actorId: string | null | undefined, name: string): string => {
  const person = actorId ? erased.get(actorId) : undefined
  return person ? `${FORMER} ${formerLast(person)}` : name
}
