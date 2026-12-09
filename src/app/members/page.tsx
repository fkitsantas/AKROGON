import { Members } from '../_ui/Members'
import { Empty, LinkButton, PageHeading, SignedOut } from '../_ui/parts'
import { personMay } from '../../modules/offices/guard'
import { listMembers } from '../../modules/members/service'
import { STATUSES } from '../../modules/members/shared'
import { STATUS_WORDS } from './messages'

export const dynamic = 'force-dynamic'
const TITLE = 'Members'

export default async function MembersPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  const { q = '', status = '' } = await searchParams
  // The service decides who may see this. Nothing is shown to anyone it refuses.
  const list = await listMembers('lodge', { query: q, status }).catch((error) => { if (error.message === 'FORBIDDEN') return null; throw error })
  if (!list) return <Members title={TITLE} current="/members"><PageHeading title={TITLE} /><SignedOut>Only someone who holds an office that may see the members can open this.</SignedOut></Members>
  const mayAdd = await personMay('members.create', 'lodge') // display only: the service checks again
  return <Members title={TITLE} current="/members">
    <PageHeading title={TITLE} lead="The members of the lodge." actions={mayAdd ? <LinkButton href="/members/new">Add a member</LinkButton> : undefined} />
    <form method="get" className="sheet" role="search">
      <div className="field"><label htmlFor="m-q">Find a member by name</label><input id="m-q" name="q" type="search" defaultValue={q} maxLength={100} autoComplete="off" /></div>
      <div className="field"><label htmlFor="m-s">Status</label>
        <select id="m-s" name="status" defaultValue={status}><option value="">Any status</option>{STATUSES.map((s) => <option key={s} value={s}>{STATUS_WORDS[s]}</option>)}</select></div>
      <div className="acts"><button type="submit">Show the list</button>{(q || status) && <a className="btn plain" href="/members">Clear the filters</a>}</div>
    </form>
    <section className="sheet" aria-label="The members">
      {list.rows.length === 0 ? <Empty>{q || status ? 'No member matches. Clear the filters.' : 'There are no members yet.'}</Empty>
        : <ul className="rows">{list.rows.map((m) => <li key={m.id}><span><a href={`/members/${m.id}`}><b>{m.name}</b></a><span className="quiet">{[m.knownAs && `known as ${m.knownAs}`, m.number && `number ${m.number}`].filter(Boolean).join(', ')}</span></span><span className="state">{STATUS_WORDS[m.status] ?? m.status}</span></li>)}</ul>}
      {list.more && <p className="quiet">Only the first {list.rows.length} are shown. Search by name to find the others.</p>}
    </section>
  </Members>
}
