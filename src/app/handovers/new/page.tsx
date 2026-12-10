// Page to start a handover of an office.
// Who may use it: transfers.manage, checked by startChoices; this page only renders what it returns, and asks for a fresh sign-in first.

import { currentPerson } from '../../../modules/auth/session'
import { startChoices } from '../../../modules/transfers/choices'
import { bodyFrom, hrefIn } from '../../_ui/body'
import { Members } from '../../_ui/Members'
import { Notice, PageHeading, SignedOut } from '../../_ui/parts'
import { SignInAgain, stale } from '../SignInAgain'
import { StartForm } from '../StartForm'

export const dynamic = 'force-dynamic'
const TITLE = 'Start a handover'

/** The start-handover page (Server Component). `?office=` preselects an office. */
export default async function NewHandover({ searchParams }: { searchParams: Promise<{ office?: string; body?: string }> }) {
  const body = await bodyFrom(searchParams)
  const person = await currentPerson().catch(() => null)
  if (!person) return <Members title={TITLE} current={hrefIn('/handovers', body)}><PageHeading title={TITLE} /><SignedOut /></Members>
  const { office } = await searchParams
  let data: Awaited<ReturnType<typeof startChoices>> | null = null, broken = false
  try { data = await startChoices(body) } catch (error) { if ((error as Error).message !== 'FORBIDDEN') { broken = true; console.error('Handovers failed:', (error as { code?: string }).code ?? (error as Error).name) } }
  return <Members title={TITLE} current={hrefIn('/handovers', body)}>
    <PageHeading title={TITLE} back={<a href={hrefIn('/handovers', body)}>All handovers</a>} lead="Hand an office to another person. The present holder keeps it, with all its access, until you complete the handover. The office keeps its records either way." />
    {broken && <Notice tone="warn" label="Not available now.">The offices cannot be read at the moment. Try again in a minute.</Notice>}
    {!data && !broken && <Notice label="Not for you.">Only someone whose office allows managing handovers can start one. Ask the Administrator if you should be able to.</Notice>}
    {data && stale(person) && <SignInAgain next="/handovers/new" />}
    {data && !stale(person) && <StartForm choices={data.choices} smtp={data.smtp} office={typeof office === 'string' ? office : undefined} />}
  </Members>
}
