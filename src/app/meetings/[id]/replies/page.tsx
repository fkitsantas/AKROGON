// The replies to a summons: numbers for the dinner, each reply, who has not replied, and a form to record a reply for a member.
// Who may see it: meetings.attend in the meeting's body; repliesOf and recordReplyFor check it.

import { currentPerson } from '../../../../modules/auth/session'
import { lodgeZone } from '../../../../modules/lodge/zone'
import { getMeeting } from '../../../../modules/meetings/service'
import { repliesOf } from '../../../../modules/meetings/summons'
import { dayKey, longDay } from '../../../../platform/zone'
import { ActionForm } from '../../../_ui/ActionForm'
import { Members } from '../../../_ui/Members'
import { DataTable, Empty, Field, Notice, PageHeading, Sheet, SignedOut } from '../../../_ui/parts'
import { recordReplyForAction } from '../../summons-actions'
import { KIND_WORDS } from '../../words'

export const dynamic = 'force-dynamic'
const TITLE = 'Replies'

// The Secretary's and the Director of Ceremonies' page: who is coming, the numbers for the dinner, who has not replied, and a form to record a reply for a member (also after the date).
/** The replies page (Server Component). */
export default async function Replies({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const person = await currentPerson().catch(() => null)
  if (!person) return <Members title={TITLE} current="/meetings"><PageHeading title={TITLE} /><SignedOut /></Members>
  let m, r
  try { m = await getMeeting(id); r = await repliesOf(id) } catch { return <Members title={TITLE} current="/meetings"><PageHeading title={TITLE} /><Notice tone="warn" label="Not found.">This meeting cannot be found, or you may not see its replies.</Notice></Members> }
  const zone = await lodgeZone(), n = r.numbers, name = m.title ?? KIND_WORDS[m.kind] ?? 'Meeting'
  const hidden = <input type="hidden" name="id" value={m.id} />
  return <Members title={`${TITLE}: ${name}`} current="/meetings">
    <PageHeading title={`Replies: ${name}`} back={<a href={`/meetings/${m.id}`}>The meeting</a>} lead={r.replyBy ? <>{r.closed ? 'Replies closed' : 'Replies are taken until'} {longDay(dayKey(r.replyBy, zone))}.</> : 'No date to reply by is set yet.'} />
    {!r.sent && <Notice label="Not sent yet.">The summons has not been sent, so nobody has been asked.</Notice>}
    <Sheet title="Numbers" id="numbers">
      <dl>
        <dt>Asked</dt><dd>{n.asked}</dd><dt>Coming</dt><dd>{n.attending}, with {n.guests} {n.guests === 1 ? 'guest' : 'guests'}</dd>
        <dt>Not coming</dt><dd>{n.notAttending}</dd><dt>Not yet replied</dt><dd>{n.noReply}</dd>
        {r.diningOffered && <><dt>Dining</dt><dd><b>{n.dining}</b> ({n.membersDining} {n.membersDining === 1 ? 'member' : 'members'} and {n.guestsDining} {n.guestsDining === 1 ? 'guest' : 'guests'})</dd></>}
      </dl>
    </Sheet>
    <Sheet title="Replies" id="replies">
      {r.rows.length ? <DataTable id="replies-table" caption="Replies to the summons" head={['Member', 'Coming', ...(r.diningOffered ? ['Dining'] : []), 'Guests', 'Their names', 'How']}>
        {r.rows.map((x) => <tr key={x.personId}><th scope="row">{x.name}</th><td>{x.attending === 'yes' ? 'Yes' : 'No'}</td>{r.diningOffered && <td>{x.dining === null ? '' : x.dining ? 'Yes' : 'No'}</td>}<td>{x.guests}</td><td>{x.guestNote}</td><td>{x.via === 'link' ? 'Email link' : x.via === 'app' ? 'Members’ area' : 'Recorded by an officer'}</td></tr>)}
      </DataTable> : <Empty>Nobody has replied yet.</Empty>}
      {r.noReply.length > 0 && <><h3>Not yet replied</h3><ul>{r.noReply.map((x, i) => <li key={i}>{x}</li>)}</ul></>}
    </Sheet>
    {r.sent && <Sheet title="Record a reply for a member" id="record">
      <ActionForm action={recordReplyForAction} label="Record the reply" working="Saving…">
        <div className="form">{hidden}
          <Field label="Member"><select name="person" required defaultValue=""><option value="" disabled>Choose a member</option>{r.members.map((x) => <option key={x.personId} value={x.personId}>{x.name}{x.replied ? ' (has replied)' : ''}</option>)}</select></Field>
          <fieldset><legend>Will they come?</legend><div className="pick">
            <label><input type="radio" name="attending" value="yes" required /> Yes</label>
            <label><input type="radio" name="attending" value="no" /> No</label>
          </div></fieldset>
          {r.diningOffered && <fieldset><legend>Will they dine?</legend><div className="pick">
            <label><input type="radio" name="dining" value="yes" /> Yes</label>
            <label><input type="radio" name="dining" value="no" /> No</label>
          </div></fieldset>}
          <Field label="Guests"><input name="guests" type="number" min={0} max={10} defaultValue={0} /></Field>
          <Field label="Their names" hint="Optional."><input name="guestNote" maxLength={200} /></Field>
        </div>
      </ActionForm>
      <p className="quiet">You may record a reply after the date for replies has passed. The history says that you did.</p>
    </Sheet>}
  </Members>
}
