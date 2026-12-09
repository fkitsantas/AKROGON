import { Members } from '../../_ui/Members'
import { PageHeading, Sheet, SignedOut } from '../../_ui/parts'
import { longDay } from '../../../platform/zone'
import { memberPage } from '../../../modules/members/service'
import { STATUS_WORDS } from '../messages'

export const dynamic = 'force-dynamic'

export default async function MemberPageView({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  // A person who may not see members, and a member who does not exist, are given the same page.
  const m = await memberPage('lodge', id).catch((error) => { if (error.message === 'FORBIDDEN' || error.code === 'NOT_FOUND') return null; throw error })
  if (!m) return <Members title="Member" current="/members"><PageHeading title="Member" /><SignedOut>This member does not exist, or you may not see the members.</SignedOut></Members>
  return <Members title={m.name} current="/members">
    <PageHeading title={m.name} back={<a href="/members">All members</a>} lead={`${STATUS_WORDS[m.status] ?? m.status}${m.number ? `, number ${m.number}` : ''}${m.knownAs ? `, known as ${m.knownAs}` : ''}`} />
    <Sheet title="Status">
      <ul className="rows">{m.history.map((h, i) => <li key={i}><span><b>{STATUS_WORDS[h.status] ?? h.status}</b><span className="quiet">from {longDay(h.startsOn)}{h.endsOn ? ` to ${longDay(h.endsOn)}` : ''}</span></span></li>)}</ul>
    </Sheet>
  </Members>
}
