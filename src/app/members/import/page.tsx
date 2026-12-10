// Page for importing members from a CSV file into one body.
// Who may use it: members.create in the body; this page only decides what to show, and the import services check again at every step.
// The steps themselves are in ImportFlow and importAction.

import { BodyTabs } from '../../_ui/BodyTabs'
import { bodyChoice, hrefIn } from '../../_ui/body'
import { Members } from '../../_ui/Members'
import { PageHeading, SignedOut } from '../../_ui/parts'
import { personMay } from '../../../modules/offices/guard'
import { ImportFlow } from './ImportFlow'

export const dynamic = 'force-dynamic'
const TITLE = 'Import members'

/** The import page (Server Component). */
export default async function ImportMembers({ searchParams }: { searchParams: Promise<{ body?: string }> }) {
  const { body, bodies } = await bodyChoice(searchParams)
  // Display only: the services check the permission again at every step.
  if (!(await personMay('members.create', body))) return <Members title={TITLE} current="/members"><PageHeading title={TITLE} /><SignedOut>Only someone who holds an office that may add members can open this.</SignedOut></Members>
  return <Members title={TITLE} current="/members">
    <PageHeading title={TITLE} back={<a href={hrefIn('/members', body)}>All members</a>} lead={`Add many members of the ${body} from a spreadsheet. Everyone is added as an active member with no degree: a degree is recorded by an officer, never by a file. A person whose email address is already on file is refused.`} />
    <BodyTabs bodies={bodies} body={body} path="/members/import" label="Which body" />
    <ImportFlow body={body} />
  </Members>
}
