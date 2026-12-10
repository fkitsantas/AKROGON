import { currentPerson } from '../../../modules/auth/session'
import { noticesFor } from '../../../modules/notices/service'
import { ActionForm } from '../../_ui/ActionForm'
import { Members } from '../../_ui/Members'
import { Empty, Notice, PageHeading, Sheet, SignedOut } from '../../_ui/parts'
import { lodgeZone } from '../../../modules/lodge/zone'
import { dateTimeIn } from '../../../platform/zone'
import { handoverWork, linkable } from '../home/work'
import { readAction, readAllAction } from './actions'

export const dynamic = 'force-dynamic'
const TITLE = 'Notices'

// The address that the emails about a notice link to, so a notice can always be found again. The person who is told is the one who reads it:
// the new holder cannot yet open the handover itself, so those notices have no link.
export default async function Notices() {
  const person = await currentPerson().catch(() => null)
  if (!person) return <Members title={TITLE} current="/notices"><PageHeading title={TITLE} /><SignedOut /></Members>
  const zone = await lodgeZone()
  const list = await noticesFor().catch(() => null)
  const work = await handoverWork(person)
  const unread = list?.filter((n) => !n.read).length ?? 0
  return <Members title={TITLE} current="/notices">
    <PageHeading title={TITLE} lead="What happened to your offices and to handovers you are part of, newest first." />
    {list === null && <Notice tone="warn" label="Not available now.">Your notices cannot be read at the moment. Try again in a minute.</Notice>}
    {list?.length === 0 && <Empty>Nothing yet. When a handover needs you, or one that you are part of moves on, it is told here.</Empty>}
    {list && list.length > 0 && <Sheet title={unread ? `${unread} new` : 'All read'} id="notices">
      {unread > 0 && <ActionForm action={readAllAction} label="Mark all as read" tone="plain" working="Marking…" />}
      <ul className="rows">{list.map((n) => { const open = n.recordType === 'office_transfer' && n.recordId && !n.kind.endsWith('.self') && linkable(work, n.recordId); return <li key={n.id}>
        <span><b id={`n-${n.id}`} tabIndex={-1}>{n.text}</b><span className="quiet">{dateTimeIn(n.at, zone)}</span></span>
        <span className={n.read ? 'state' : 'state warn'}>{n.read ? 'Read' : 'New'}</span>
        {(open || !n.read) && <div className="acts">
          {open && <a href={`/handovers/${n.recordId}`}>Open the handover</a>}
          {!n.read && <ActionForm action={readAction} label="Mark as read" tone="plain" working="Marking…" then={[`n-${n.id}`]}><input type="hidden" name="notice" value={n.id} /></ActionForm>}
        </div>}
      </li> })}</ul>
    </Sheet>}
  </Members>
}
