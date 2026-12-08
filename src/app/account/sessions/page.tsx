import { currentPerson } from '../../../modules/auth/session'
import { listOwnSessions } from '../../../modules/auth/sessions'
import { Members } from '../../_ui/Members'
import { Empty, Notice, PageHeading, SignedOut } from '../../_ui/parts'
import { EndOneForm, EndOthersForm } from '../forms'

export const dynamic = 'force-dynamic'
const TITLE = 'Your sessions'
const time = (value: Date) => value.toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'

// A list, not a table, so that it fits at 320 px. Nothing about a browser is stored, so none is shown.
export default async function Sessions() {
  const person = await currentPerson().catch(() => null)
  if (!person) return <Members title={TITLE} current="/account/sessions"><PageHeading title={TITLE} /><SignedOut /></Members>
  const sessions = await listOwnSessions().catch(() => null)
  if (!sessions) return <Members title={TITLE} current="/account/sessions"><PageHeading title={TITLE} /><Notice tone="warn" label="Not available now.">The sessions cannot be shown at the moment. Try again later.</Notice></Members>
  return <Members title={TITLE} current="/account/sessions">
    <PageHeading title={TITLE} lead={<>Each one is a browser where <strong>{person.email}</strong> is signed in. End any you do not know.</>} />
    <section className="sheet" aria-labelledby="open">
      <h2 id="open">Open sessions</h2>
      <ul className="rows">{sessions.map((s) => <li key={s.id} className="wrap">
        <span><b>{s.current ? 'This browser' : 'Another browser'}</b><span className="quiet">Started {time(s.startedAt)}</span><span className="quiet">Last used {time(s.lastUsedAt)}</span></span>
        {!s.current && <EndOneForm id={s.id} />}
      </li>)}</ul>
      {sessions.some((s) => !s.current) ? <EndOthersForm /> : <Empty>No other session is open.</Empty>}
    </section>
  </Members>
}
