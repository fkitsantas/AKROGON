import { currentPerson } from '../../modules/auth/session'
import { ownRecord } from '../../modules/members/access'
import { Members } from '../_ui/Members'
import { Notice, PageHeading, SignedOut } from '../_ui/parts'
import { STATUS_WORDS } from '../members/messages'

export const dynamic = 'force-dynamic'
const TITLE = 'Your record'

// The signed-in person's own record, in any status (a suspended member sees it too): the name, and the status in each body. Nothing else, and nobody else's.
export default async function Me() {
  if (!(await currentPerson().catch(() => null))) return <Members title={TITLE} current="/me"><PageHeading title={TITLE} /><SignedOut /></Members>
  const record = await ownRecord().catch(() => null)
  if (!record) return <Members title={TITLE} current="/me"><PageHeading title={TITLE} /><Notice tone="info" label="No record is linked.">No member's record is linked to this sign-in. An officer can send you a link to do it.</Notice></Members>
  return <Members title={TITLE} current="/me">
    <PageHeading title={TITLE} lead={record.name} />
    <section className="sheet" aria-labelledby="bodies">
      <h2 id="bodies">Your membership</h2>
      <ul className="rows">{record.memberships.map((m) => <li key={m.body}><span><b>{m.body === 'lodge' ? 'Lodge' : 'Chapter'}</b><span className="quiet">{STATUS_WORDS[m.status] ?? m.status}{m.number ? `, number ${m.number}` : ''}</span></span></li>)}</ul>
    </section>
  </Members>
}
