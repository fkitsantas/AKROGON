import type { Body } from '../offices/permissions'

// How a member is shown to another (#115). For now only the plain style of the body: "Bro." in the lodge, "Comp." in the chapter. #94 P4 (degrees and titles) replaces
// this with the real style (W.Bro., E.Comp., and so on). Never the address. No 'server-only': a test runs it as it is.
export const styledName = (person: { firstName: string; lastName: string }, body: Body): string => `${body === 'chapter' ? 'Comp.' : 'Bro.'} ${person.firstName} ${person.lastName}`.trim()
