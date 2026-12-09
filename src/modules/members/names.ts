import { styleFor } from '../levels/titles.ts'
import type { Body } from '../offices/permissions'

// How a member is shown to another (#115, #120): the style of their degree or chosen title in that body (Bro., W.Bro., Comp., E.Comp., and so on) and the name. `rank` and
// `override` are the person's in that body (levels/rank.ts, styleInputs); with neither, the plain style of the body. Never the address. No 'server-only': a test runs it as it is.
export const styledName = (person: { firstName: string; lastName: string; rank?: number; override?: string | null }, body: Body): string => `${styleFor(body, person.rank ?? 0, person.override)} ${person.firstName} ${person.lastName}`.trim()
