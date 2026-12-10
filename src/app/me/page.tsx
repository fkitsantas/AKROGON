// The signed-in person's own record and the link to download their own data. It shows nobody else's data.

import { currentPerson } from '../../modules/auth/session'
import { ownRecord } from '../../modules/members/access'
import { Members } from '../_ui/Members'
import { Notice, PageHeading, SignedOut } from '../_ui/parts'
import { STATUS_WORDS } from '../members/messages'

export const dynamic = 'force-dynamic'
const TITLE = 'Your record'

// The signed-in person's own record, in any status (a suspended member sees it too): the name, and the status in each body. Nothing else, and nobody else's.
/** The 'Your record' page (Server Component). */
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
    <section className="sheet" aria-labelledby="mine">
      <h2 id="mine">Your data</h2>
      <p className="quiet">Everything this lodge keeps about you, as one file: your record, your sign-in (with when you were last seen online) and your degrees. It needs a sign-in from the last 15 minutes. Files are not part of it: nobody’s opening of a file is recorded.</p>
      <p><a href="/me/export" download>Download my data</a></p>
    </section>
  </Members>
}
