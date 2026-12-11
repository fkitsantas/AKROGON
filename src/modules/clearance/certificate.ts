import type { Block } from '../../platform/pdf'
import type { Case } from './case'

// The words of the certificate (docs/research/plan-clearance.md, step 3). Pure: the service gives it facts and a way to write a day, and it gives back the blocks the PDF writer lays out. Plain text only:
// no logo, crest, border or Grand Lodge name. The amount owed is never an input, so it cannot be printed. DRAFT: the wording has not been checked by someone with current knowledge of the Book of
// Constitutions (technical risk R17); while TEMPLATE_DRAFT is true every certificate says so at its top. `TEMPLATE_VERSION` is stored on each issued request.
export const TEMPLATE_VERSION = 1
export const TEMPLATE_DRAFT = true
export type Facts = {
  body: 'lodge' | 'chapter'; bodyName: string; bodyNumber: string; name: string; number: string | null; found: Exclude<Case, { kind: 'none' }>
  indebted: boolean; clearTo: string | null; dischargedOn: string | null; statedBy: string; statedOn: string; issuedOn: string; signer: string; office: string
}
const LEFT: Record<string, string> = { resigned: 'resignation', excluded: 'exclusion', ceased: 'ceasing to be a member', transferred_out: 'transferring out' }

// The text blocks of a certificate for a member or former member, for the PDF. `say` formats a day in the lodge's own style.
export function certificateBlocks(f: Facts, say: (day: string) => string): Block[] {
  const noun = f.body, title = f.body === 'lodge' ? 'Brother' : 'Companion', who = `${title} ${f.name}${f.number ? ` (membership number ${f.number})` : ''}`
  const place = `${f.bodyName}, No. ${f.bodyNumber}`
  const suspended = f.found.suspensions.map((s) => ({ paragraph: s.to ? `He was suspended from the ${noun} from ${say(s.from)} to ${say(s.to)}.` : `He has been suspended from the ${noun} since ${say(s.from)}.` }))
  const debt = f.found.kind === 'member'
    ? f.indebted ? `He is indebted to the ${noun}.` : `He is not indebted to the ${noun}.`
    : f.indebted ? `When he left he was indebted to the ${noun}. ${f.dischargedOn ? `The debt was discharged on ${say(f.dischargedOn)}.` : 'The Treasurer states that it has not been discharged.'}` : `When he left he was not indebted to the ${noun}.`
  const blocks: Block[] = [
    ...(TEMPLATE_DRAFT ? [{ paragraph: 'DRAFT WORDING. The text of this certificate has not yet been checked by someone with current knowledge of the Book of Constitutions. Have it checked before it is given to a Brother.' }] : []),
    { heading: place },
    { heading: 'Clearance certificate' },
    { paragraph: f.found.kind === 'member' ? `This is to certify that ${who} is a member of ${place}.` : `This is to certify that ${who} was a member of ${place} and ceased to be a member on ${say(f.found.leftOn)} by ${LEFT[f.found.cause] ?? f.found.cause}.` },
    ...suspended,
    { paragraph: `${debt}${f.clearTo ? ` His dues are paid to ${say(f.clearTo)}.` : ''}` },
    { paragraph: `This statement of indebtedness was made by the Treasurer, ${f.statedBy}, on ${say(f.statedOn)}. It was made from the Treasurer's knowledge and has not been checked against the accounts by Akrogon.` },
    { paragraph: `Given free of charge on ${say(f.issuedOn)}.` },
    { paragraph: `Signed: ______________________________    ${f.signer}, ${f.office}` },
  ]
  return blocks
}

// The cover sheet to hold or post with the certificate. Plain text: the name as read now and the body it comes from. No address is printed (the Secretary writes it), and nothing about arrears.
export function envelopeBlocks(f: Pick<Facts, 'body' | 'bodyName' | 'bodyNumber' | 'name'>): Block[] {
  const title = f.body === 'lodge' ? 'Brother' : 'Companion'
  return [
    { heading: 'Private and Confidential' },
    { paragraph: 'To be opened by the person named only.' },
    { heading: `${title} ${f.name}` },
    { paragraph: `From the Secretary, ${f.bodyName}, No. ${f.bodyNumber}.` },
  ]
}
