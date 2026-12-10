// The list of members of one body (`?body=`), with a name search and a status filter, and the switch for keeping phone and address.
// Who may see it: members.view in that body, checked by listMembers; this page only renders, and shows the same refusal page to anyone the service refuses.
// The buttons shown follow personMay and are display only: each action's service checks again.

import { BodyTabs } from '../_ui/BodyTabs'
import { bodyChoice, hrefIn } from '../_ui/body'
import { Members } from '../_ui/Members'
import { Empty, LinkButton, PageHeading, SignedOut } from '../_ui/parts'
import { personMay } from '../../modules/offices/guard'
import { ActionForm } from '../_ui/ActionForm'
import { contactSetting } from '../../modules/members/contacts'
import { listMembers } from '../../modules/members/service'
import { STATUSES } from '../../modules/members/shared'
import { setContactSettingAction } from './actions'
import { STATUS_WORDS } from './messages'

export const dynamic = 'force-dynamic'
const TITLE = 'Members'

/** The members page (Server Component). Search and status come from the address, so the list can be bookmarked and works without script. */
export default async function MembersPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string; body?: string }> }) {
  const { body, bodies } = await bodyChoice(searchParams)
  const { q = '', status = '' } = await searchParams
  // The service decides who may see this. Nothing is shown to anyone it refuses.
  const list = await listMembers(body, { query: q, status }).catch((error) => { if (error.message === 'FORBIDDEN') return null; throw error })
  if (!list) return <Members title={TITLE} current="/members"><PageHeading title={TITLE} /><SignedOut>Only someone who holds an office that may see the members can open this.</SignedOut></Members>
  const mayAdd = await personMay('members.create', body) // display only: the service checks again
  const contactsOn = await contactSetting(body).catch(() => null) // null: not for this person (settings.edit)
  return <Members title={TITLE} current="/members">
    <PageHeading title={TITLE} lead={`The members of the ${body}.`} actions={<>{mayAdd && <LinkButton href={hrefIn('/members/new', body)}>Add a member</LinkButton>}{mayAdd && <LinkButton plain href={hrefIn('/members/import', body)}>Import from a file</LinkButton>}{(await personMay('candidates.manage', body)) && <LinkButton plain href={hrefIn('/members/candidates', body)}>Candidates</LinkButton>}<LinkButton plain href={hrefIn('/members/export', body)}>Download the list</LinkButton></>} />
    <BodyTabs bodies={bodies} body={body} path="/members" label="Which members" />
    <form method="get" className="sheet" role="search">
      <input type="hidden" name="body" value={body} />
      <div className="field"><label htmlFor="m-q">Find a member by name</label><input id="m-q" name="q" type="search" defaultValue={q} maxLength={100} autoComplete="off" /></div>
      <div className="field"><label htmlFor="m-s">Status</label>
        <select id="m-s" name="status" defaultValue={status}><option value="">Any status</option>{STATUSES.map((s) => <option key={s} value={s}>{STATUS_WORDS[s]}</option>)}</select></div>
      <div className="acts"><button type="submit">Show the list</button>{(q || status) && <a className="btn plain" href={hrefIn('/members', body)}>Clear the filters</a>}</div>
    </form>
    <section className="sheet" aria-label="The members">
      {list.rows.length === 0 ? <Empty>{q || status ? 'No member matches. Clear the filters.' : `There are no members of the ${body} yet.`}</Empty>
        : <ul className="rows">{list.rows.map((m) => <li key={m.id}><span><a href={hrefIn(`/members/${m.id}`, body)}><b>{m.name}</b></a><span className="quiet">{[m.knownAs && `known as ${m.knownAs}`, m.number && `number ${m.number}`].filter(Boolean).join(', ')}</span></span><span className="state">{STATUS_WORDS[m.status] ?? m.status}</span></li>)}</ul>}
      {list.more && <p className="quiet">Only the first {list.rows.length} are shown. Search by name to find the others.</p>}
    </section>
    {contactsOn !== null && <section className="sheet" aria-label="Contact details">
      <h2>Phone and address</h2>
      <p className="quiet">{contactsOn ? 'The members’ phone and address can be kept. Only officers who hold the right to see contact details can see them.' : 'Phone and address are not kept. Switch them on only if the officers need them: they are personal data.'}</p>
      <ActionForm action={setContactSettingAction} label={contactsOn ? 'Switch off' : 'Switch on'} tone="plain"><input type="hidden" name="body" value={body} /><input type="hidden" name="on" value={contactsOn ? 'no' : 'yes'} /></ActionForm>
    </section>}
  </Members>
}
