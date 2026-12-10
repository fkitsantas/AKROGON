import type { Body } from '../offices/permissions'

// What the page says about a choice of Master Elect. Pure; a warning never blocks, it names the rule and the person decides (the lodge may have a dispensation).
// The chapter has none: its Regulations on who may be a Principal are not written here yet (docs/research/plan-calendar-and-master-elect.md, question Q1).

/** A warning about a choice of Elect: a code for the tests, and the words for the page. */
export type ElectWarning = { code: 'A_YEAR_AS_MASTER_OR_WARDEN' | 'THIRD_YEAR_AS_MASTER'; text: string }
/** The warnings for a choice of Elect, for a lodge without a dispensation: no year as Master or Warden, or a third year as Master. */
export function electWarnings(input: { body: Body; choice: string; servedYear: boolean; yearsInOffice: number; dispensation: boolean }): ElectWarning[] {
  if (input.body !== 'lodge' || input.dispensation) return []
  const out: ElectWarning[] = []
  if (input.choice !== 'continues' && !input.servedYear) out.push({ code: 'A_YEAR_AS_MASTER_OR_WARDEN', text: 'Akrogon holds no record of a year as Master or Warden for this person. The Book of Constitutions asks for a year, or a dispensation (Rules 105 and 109, to be checked).' })
  if (input.choice === 'continues' && input.yearsInOffice >= 2) out.push({ code: 'THIRD_YEAR_AS_MASTER', text: 'This would be a third year as Master. The Book of Constitutions needs a dispensation for it (Rule 115, to be checked).' })
  return out
}
