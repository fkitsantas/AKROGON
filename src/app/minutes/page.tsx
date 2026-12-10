// The minutes of one body that this person may read.
// Who may see which: the minutes service filters by body, degree and (for drafts) minutes.manage; this page only renders what it returns.

import { currentPerson } from '../../modules/auth/session'
import { lodgeZone } from '../../modules/lodge/zone'
import { listMinutes } from '../../modules/minutes/service'
import { dayKey, longDay } from '../../platform/zone'
import { BodyTabs } from '../_ui/BodyTabs'
import { bodyChoice, hrefIn } from '../_ui/body'
import { Members } from '../_ui/Members'
import { Empty, PageHeading, Sheet, SignedOut } from '../_ui/parts'
import { STATUS_WORDS } from './words'

export const dynamic = 'force-dynamic'
const TITLE = 'Minutes'

// The minutes of one body that this person may read: the confirmed ones at their degree or below, and for the Secretary the drafts as well. A person who is no member, or has no degree, sees the same page as one with nothing to read.
/** The minutes list page (Server Component). */
export default async function MinutesPage({ searchParams }: { searchParams: Promise<{ body?: string }> }) {
  const { body, bodies } = await bodyChoice(searchParams)
  if (!(await currentPerson().catch(() => null))) return <Members title={TITLE} current="/minutes"><PageHeading title={TITLE} /><SignedOut /></Members>
  const list = await listMinutes(body).catch((error) => { if (error.message === 'FORBIDDEN') return []; throw error })
  const zone = await lodgeZone()
  return <Members title={TITLE} current="/minutes">
    <PageHeading title={TITLE} lead={`The minutes of the ${body}’s meetings that you may read.`} />
    <BodyTabs bodies={bodies} body={body} path="/minutes" label="Which minutes" />
    <Sheet title="The minutes" id="minutes-list">
      {list.length === 0 ? <Empty>There are no minutes for you to read.</Empty> : <ul className="rows">{list.map((x) => <li key={x.id}>
        <span><a href={`${hrefIn(`/meetings/${x.meetingId}`, body)}#minutes`}><b>Minutes of {longDay(dayKey(new Date(x.startsAt), zone))}</b></a>{x.title && <span className="quiet">{x.title}</span>}</span>
        <span className="state">{STATUS_WORDS[x.status]}</span></li>)}</ul>}
    </Sheet>
  </Members>
}
