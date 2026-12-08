import { currentPerson } from '../../modules/auth/session'
import { noticesFor } from '../../modules/notices/service'
import { Act } from '../handovers/Act'
import { Members } from '../_ui/Members'
import { Empty, Notice, PageHeading, Sheet, SignedOut } from '../_ui/parts'
import { readAction, readAllAction } from './actions'

export const dynamic = 'force-dynamic'
const TITLE = 'Notices'
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { dateStyle: 'long', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'

// The address that the emails about a notice link to, so a notice can always be found again. The person who is told is the one who reads it:
// the new holder cannot yet open the handover itself, so those notices have no link.
export default async function Notices() {
  const person = await currentPerson().catch(() => null)
  if (!person) return <Members title={TITLE} current="/notices"><PageHeading title={TITLE} /><SignedOut /></Members>
  const list = await noticesFor().catch(() => null)
  const unread = list?.filter((n) => !n.read).length ?? 0
  return <Members title={TITLE} current="/notices">
    <PageHeading title={TITLE} lead="What happened to your offices and to handovers you are part of, newest first." />
    {list === null && <Notice tone="warn" label="Not available now.">Your notices cannot be read at the moment. Try again in a minute.</Notice>}
    {list?.length === 0 && <Empty>Nothing yet. When a handover needs you, or one that you are part of moves on, it is told here.</Empty>}
    {list && list.length > 0 && <Sheet title={unread ? `${unread} new` : 'All read'} id="notices">
      {unread > 0 && <Act action={readAllAction} label="Mark all as read" className="plain" working="Marking…" />}
      <ul className="rows">{list.map((n) => <li key={n.id}>
        <span><b id={`n-${n.id}`} tabIndex={-1}>{n.text}</b><span className="quiet">{when(n.at)}</span></span>
        <span className={n.read ? 'state' : 'state warn'}>{n.read ? 'Read' : 'New'}</span>
        {n.recordType === 'office_transfer' && n.recordId && !n.kind.endsWith('.self') && <a href={`/handovers/${n.recordId}`}>Open the handover</a>}
        {!n.read && <Act action={readAction} label="Mark as read" className="plain" working="Marking…" after={`n-${n.id}`}><input type="hidden" name="notice" value={n.id} /></Act>}
      </li>)}</ul>
    </Sheet>}
  </Members>
}
