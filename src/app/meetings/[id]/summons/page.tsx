// The Secretary's page to prepare and send a meeting's summons: date to reply by, business, dinner and price.
// Who may use it: meetings.summon in the meeting's body, checked again by getSummons, saveSummons and sendSummons. Prices are shown from minor units in the lodge's currency.

import { currentPerson } from '../../../../modules/auth/session'
import { sharedSettings } from '../../../../modules/lodge/shared'
import { lodgeZone } from '../../../../modules/lodge/zone'
import { getMeeting } from '../../../../modules/meetings/service'
import { getSummons } from '../../../../modules/meetings/summons'
import { majorFromMinor, replyByProblem } from '../../../../modules/meetings/summons-rules'
import { dateTimeIn, dayKey, zoneShort } from '../../../../platform/zone'
import { ActionForm } from '../../../_ui/ActionForm'
import { Members } from '../../../_ui/Members'
import { Confirm, Field, Notice, PageHeading, Sheet, SignedOut } from '../../../_ui/parts'
import { saveSummonsAction, sendSummonsAction } from '../../summons-actions'
import { BODY_WORDS, KIND_WORDS } from '../../words'
import { UUID } from '../../../_ui/ids'

export const dynamic = 'force-dynamic'
const TITLE = 'Summons'

// The Secretary's page: the business, the dinner, the date to reply by, and the button that sends the summons. Display only: the services check meetings.summon again, in the body of the meeting.
/** The summons page (Server Component). */
export default async function SummonsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  const person = await currentPerson().catch(() => null)
  const shell = (children: React.ReactNode) => <Members title={TITLE} current="/meetings"><PageHeading title={TITLE} back={<a href={UUID.test(id) ? `/meetings/${id}` : '/meetings'}>The meeting</a>} />{children}</Members>
  if (!person) return shell(<SignedOut />)
  let m, s
  try { m = await getMeeting(id); s = await getSummons(id) } catch { return shell(<Notice tone="warn" label="Not found.">This meeting cannot be found, or you may not prepare its summons.</Notice>) }
  const zone = await lodgeZone(), currency = (await sharedSettings()).currency
  const problem = s ? replyByProblem(s.replyBy ? new Date(s.replyBy) : null, new Date(), new Date(m.startsAt)) : 'missing'
  const name = m.title ?? KIND_WORDS[m.kind] ?? 'Meeting'
  const hidden = <input type="hidden" name="id" value={m.id} />
  return <Members title={`${TITLE}: ${name}`} current="/meetings">
    <PageHeading title={`Summons: ${name}`} back={<a href={`/meetings/${m.id}`}>The meeting</a>} lead={<>{BODY_WORDS[m.body]}, {dateTimeIn(m.startsAt, m.zone)}.</>} />
    {s?.sentAt && <Notice tone="ok" label="Sent." role="status">The summons was sent on {dateTimeIn(s.sentAt, zone)}. If you change it now, everyone it was sent to is written to again, with a new reply link that replaces the old one.</Notice>}
    {s && problem && problem !== 'missing' && <Notice tone="warn" label="Reply-by date.">{problem === 'past' ? 'The date to reply by has passed.' : 'The date to reply by is not before the meeting starts (the meeting may have moved).'} Set a new date and save before sending.</Notice>}
    <Sheet title="The summons" id="summons">
      <ActionForm key={s?.version} action={saveSummonsAction} label={s ? 'Save the summons' : 'Make the summons'} working="Saving…">
        <div className="form">{hidden}
          <Field label="Reply by" hint={`The last day members can reply, in ${zoneShort(m.startsAt, zone)}. Today or later, and before the meeting. Required before the summons can be sent.`}>
            <input name="replyBy" type="date" required defaultValue={s?.replyBy ? dayKey(s.replyBy, zone) : ''} />
          </Field>
          <Field label="Business" hint="What the meeting will do, in the order of the agenda. Optional. At most 4,000 characters."><textarea name="business" rows={6} maxLength={4000} defaultValue={s?.business ?? ''} /></Field>
          <label className="check"><input type="checkbox" name="diningOffered" defaultChecked={s?.diningOffered} /> A meal follows the meeting</label>
          <Field label="About the meal" hint="Optional: the menu, the place, dress."><input name="diningDetails" maxLength={300} defaultValue={s?.diningDetails ?? ''} /></Field>
          <Field label={`Price a head (${currency})`} hint="Optional, for example 32.50. Nothing is taken here: the price only goes in the summons."><input name="diningPrice" inputMode="decimal" defaultValue={s?.diningPrice == null ? '' : majorFromMinor(s.diningPrice, currency)} /></Field>
        </div>
      </ActionForm>
    </Sheet>
    {s && <Sheet title="Send it" id="send">
      <p>{s.sentAt ? 'Sending again writes only to members who were missed, or whose earlier email failed.' : 'This writes to every member of the body who has an email address on record or a linked sign-in. Save the summons first: the email says what is saved now.'}</p>
      <Confirm summary={s.sentAt ? 'Send to those still missing…' : 'Send the summons…'}><p>This sends email to members now. It cannot be called back.</p>
        <ActionForm action={sendSummonsAction} label={s.sentAt ? 'Send to those still missing' : 'Send the summons'} working="Sending…" tone="danger">{hidden}</ActionForm></Confirm>
    </Sheet>}
    {s && <p><a href={`/meetings/${m.id}/replies`}>See the replies</a></p>}
  </Members>
}
