import { listOnline } from '../../../modules/presence/service'
import { Empty, PageHeading, SignedOut } from '../../_ui/parts'

export const dynamic = 'force-dynamic'
const TITLE = 'Who is online'

// The same list as the pill at the foot of every page, for a browser without script. By office, never by address. The service checks the session and the office.
export default async function Online() {
  const people = await listOnline().catch(() => null)
  if (!people) return <><PageHeading title={TITLE} /><SignedOut /></>
  return <>
    <PageHeading title={TITLE} lead="People who have been on a page of the members' area in the last minute. You are not in the list." />
    <section className="sheet" aria-labelledby="now">
      <h2 id="now">{people.length} online</h2>
      {people.length ? <ul className="rows">{people.map((p, i) => <li key={i}><span className="avatar" aria-hidden="true">{p.initials}</span><b>{p.name}</b></li>)}</ul> : <Empty>Nobody else is online now.</Empty>}
      <p><a href="/account/sessions">Appear offline</a></p>
    </section>
  </>
}
