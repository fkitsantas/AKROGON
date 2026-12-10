// Pieces shared by the two pages where a member replies to a summons: the members' own page (/meetings/mine) and the reply-link page (/reply/<token>).
// They only draw; the reply actions and services decide who may reply.

import type { ReactNode } from 'react'
import type { MyMeeting } from '../../../modules/meetings/summons'
import { formatMinor } from '../../../modules/meetings/summons-rules'
import { clockIn, dayKey, longDay } from '../../../platform/zone'
import { ActionForm } from '../../_ui/ActionForm'
import { Field, Notice } from '../../_ui/parts'
import { KIND_WORDS } from './words'

type Act = Parameters<typeof ActionForm>[0]['action']

// What the summons says, as a list of facts: used by the members' page and by the reply link's page.
/** The summons as a list of facts: when, where, business, dinner. */
export function Facts({ m }: { m: MyMeeting }) {
  return <dl>
    <dt>When</dt><dd>{longDay(dayKey(m.startsAt, m.zone))}, {clockIn(m.startsAt, m.zone)} to {clockIn(m.endsAt, m.zone)}</dd>
    {m.place && <><dt>Where</dt><dd>{m.place}</dd></>}
    {m.business && <><dt>Business</dt><dd className="pre">{m.business}</dd></>}
    {m.diningOffered && <><dt>Dining</dt><dd>{[m.diningDetails, m.diningPrice === null ? null : `${formatMinor(m.diningPrice, m.currency)} a head`].filter(Boolean).join(', ') || 'A meal follows.'}</dd></>}
  </dl>
}
/** Who to write to: the Secretary in a lodge, Scribe E. in a chapter. */
export const secretaryOf = (body: string) => (body === 'chapter' ? 'Scribe E.' : 'the Secretary')
const replyDay = (m: MyMeeting) => (m.replyBy ? longDay(dayKey(m.replyBy, m.zone)) : '')
// Before the date: when to reply by. After it: the replies are closed and the form is not offered.
/** Says by when to reply, or that replies have closed. Draws nothing when the summons has no date. */
export const ReplyBy = ({ m, body }: { m: MyMeeting; body: string }) => m.replyBy && (m.closed
  ? <Notice tone="warn" label="Replies closed." role="status">Replies closed on {replyDay(m)}. Please contact {secretaryOf(body)}.</Notice>
  : <p><b>Please reply by {replyDay(m)}.</b></p>)
/** The meeting's title, or the word for its kind. */
export const nameOfMeeting = (m: MyMeeting) => m.title ?? KIND_WORDS[m.kind] ?? 'Meeting'

// The sentence about the reply already given, for the members' page and the reply link's page.
export const repliedSentence = (m: MyMeeting) => m.reply ? `You have replied: ${m.reply.attending === 'yes' ? 'coming' : 'not coming'}${m.reply.attending === 'yes' && m.diningOffered && m.reply.dining !== null ? (m.reply.dining ? ', dining' : ', not dining') : ''}.` : 'You have not replied yet.'

// The reply form: plain radio buttons and a number, so that it works without script. `hidden` carries the meeting's id or the link's token.
/** The reply form. `hidden` carries the meeting id or the link token. Draws nothing once replies are closed. */
export function ReplyForm({ m, action, hidden }: { m: MyMeeting; action: Act; hidden: ReactNode }) {
  const r = m.reply
  if (m.closed) return null
  return <ActionForm key={JSON.stringify(r)} action={action} label={`${r ? 'Change my reply' : 'Send my reply'} to ${nameOfMeeting(m)}`} working="Saving…">
    <div className="form">
      {hidden}
      <fieldset><legend>Will you come?</legend><div className="pick">
        <label><input type="radio" name="attending" value="yes" required defaultChecked={r?.attending === 'yes'} /> Yes, I will be there</label>
        <label><input type="radio" name="attending" value="no" defaultChecked={r?.attending === 'no'} /> No, I cannot come</label>
      </div></fieldset>
      {m.diningOffered && <fieldset><legend>Will you dine? (if you are coming)</legend><div className="pick">
        <label><input type="radio" name="dining" value="yes" defaultChecked={r?.dining === true} /> Yes, I will dine</label>
        <label><input type="radio" name="dining" value="no" defaultChecked={r?.dining === false} /> No dinner for me</label>
      </div></fieldset>}
      <Field label="Guests you bring" hint="0 to 10. They dine if you do."><input name="guests" type="number" inputMode="numeric" min={0} max={10} defaultValue={r?.guests ?? 0} /></Field>
      <Field label="Their names" hint="Optional, for the Tyler’s list. At most 200 characters."><input name="guestNote" maxLength={200} defaultValue={r?.guestNote ?? ''} /></Field>
    </div>
  </ActionForm>
}
