// Pieces of the Installation screens: the Elect form, one row for each seat, the meeting link and the cancel and complete buttons. They only draw and post to ./actions.ts; the services decide.

import type { ReactNode } from 'react'
import type { electView } from '../../../modules/installation/service'
import type { planView } from '../../../modules/installation/arrange'
import { dateTimeIn } from '../../../platform/zone'
import { ActionForm } from '../../_ui/ActionForm'
import { Field } from '../../_ui/parts'
import { cancelPlanAction, completeNowAction, linkAction, resendAction, setElectAction, setItemAction } from './actions'
import { ChoiceFields, HowFields } from './ChoiceFields'
import { mailTone, mailWord, OUTCOME_WORDS } from './words'

/** Shapes taken from the service's own return types. */
export type Plan = Awaited<ReturnType<typeof planView>>
export type Seat = Plan['seats'][number]
export type Chair = Awaited<ReturnType<typeof electView>>['chairs'][number]
export type Meeting = Plan['meetings'][number]

/** The office whose holder is usually chosen next, for each head of a body. */
const NEXT_DOWN: Record<string, string> = { master: 'Senior Warden', 'first-principal': 'Second Principal', 'second-principal': 'Third Principal' }
/** A meeting's start and end in its own zone. */
export const meetingWhen = (m: { startsAt: string; endsAt: string; zone: string }) => `${dateTimeIn(m.startsAt, m.zone)} to ${new Date(m.endsAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: m.zone })}`

// A bar of how far the officers are decided: a real <progress>, so a screen reader reads it, drawn by ui.css.
export const Progress = ({ done, of, label }: { done: number; of: number; label: string }) => <p className="meter"><progress value={done} max={Math.max(of, 1)} aria-label={`${label}: ${done} of ${of}`} /><span aria-hidden="true">{done} of {of} decided</span></p>

// The Master Elect (or one Principal Elect): who holds the chair, the three choices, how the lodge elected, a note for a dispensation. It records the election; it does not replace it.
export function ElectForm({ body, chair, empty, lodge }: { body: string; chair: Chair; empty: boolean; lodge: boolean }) {
  const down = NEXT_DOWN[chair.role]
  const initial = chair.elect?.choice ?? (chair.suggestion ? 'suggested' : 'other')
  const ID = `elect-${chair.role}`
  return <ActionForm key={`${chair.elect?.email}-${chair.elect?.choice}-${chair.elect?.how}`} action={setElectAction} label={chair.elect ? 'Change who is chosen' : 'Save who is chosen'} working="Saving…">
    <div className="form">
      <input type="hidden" name="body" value={body} /><input type="hidden" name="chair" value={chair.officeId} />
      <ChoiceFields id={ID} legend={`Who is the next ${chair.office}?`} name="choice" initial={initial} emailName="email" initialEmail={chair.elect?.choice === 'other' ? chair.elect.email : ''}
        choices={[
          { value: 'suggested', label: <>{down ? `The present ${down}` : 'The next officer down'}{chair.suggestion && <>, {chair.suggestion} <span className="cue">Suggested</span></>}</>, hint: chair.suggestion ? 'The usual choice.' : `Nobody holds the ${down ?? 'next'} office now, so nobody is suggested.`, disabled: !chair.suggestion },
          { value: 'other', label: 'Another person', hint: 'Anyone the lodge has elected.' },
          { value: 'continues', label: `The present ${chair.office}${chair.holder ? `, ${chair.holder},` : ''} stays for another year`, disabled: !chair.holder },
        ]} />
      <HowFields initial={chair.elect?.how === 'sole_nominee' ? 'sole_nominee' : 'ballot'} />
      {lodge && <Field label="Dispensation" hint="Optional. Write it if the person has not served a year as Master or Warden, or if this is a third year as Master. Akrogon warns about these; it never blocks."><textarea name="note" rows={2} maxLength={300} defaultValue={chair.elect?.dispensationNote ?? ''} /></Field>}
      {!lodge && <input type="hidden" name="note" value="" />}
      {empty && <Field label="Reason" hint="Needed when the Administrator sets this because nobody holds the head’s or the Secretary’s office."><input name="reason" maxLength={200} /></Field>}
    </div>
  </ActionForm>
}

// What is shown of a seat's state, in words (never colour alone).
const status = (s: Seat): { word: string; tone?: 'ok' | 'warn' } => s.outcome === 'person' ? { word: `${OUTCOME_WORDS.person}: ${s.email}` } : s.outcome ? { word: OUTCOME_WORDS[s.outcome] ?? '', tone: undefined } : s.undecided ? { word: 'Not decided', tone: 'warn' } : { word: 'Empty now, nobody chosen' }

// One seat of the list of officers. `edit` false: read only (a Master who is not the Elect, a plan that is not open).
export function SeatRow({ planId, seat, edit, confirmed }: { planId: string; seat: Seat; edit: boolean; confirmed: boolean }) {
  const st = status(seat)
  const name = `${seat.office}${seat.seat > 1 ? `, seat ${seat.seat}` : ''}`
  const id = `seat-${seat.officeId}-${seat.seat}`
  const choice = seat.outcome === 'person' ? 'person' : (seat.outcome ?? (seat.holder ? 'kept' : 'vacant'))
  return <li className="seat" id={id}>
    <div className="seat-head">
      <span><b>{name}</b><span className="quiet">Now: {seat.holder ?? 'nobody'}.{seat.recordOnly && ' Elected: this records the result of the election.'}</span></span>
      <span className={st.tone ? `state ${st.tone}` : 'state'}>{st.word}</span>
    </div>
    {seat.outcome === 'person' && <p className="seat-mail">
      <span className={mailTone(seat.welcome) ? `state ${mailTone(seat.welcome)}` : 'state'}>{mailWord(seat.welcome, confirmed)}.</span>
      {!seat.known && <span className="state warn"> Not known to Akrogon yet: an account is made for this address when the Installation takes effect.</span>}
    </p>}
    {edit && seat.outcome === 'person' && (seat.welcome === 'failed' || seat.welcome === 'uncertain') && seat.itemId && (seat.sends >= 3
      ? <p className="quiet">It has been sent three times. Check the address with the person, then correct it below.</p>
      : <>{seat.resendIn > 0 && <p className="quiet">Sent a moment ago. You can send it again in {seat.resendIn} seconds: reload then.</p>}
        <ActionForm action={resendAction} label={`Send the welcome email again to ${seat.email}`} working="Queuing…" tone="plain" toastText="Queued again.">
          <input type="hidden" name="item" value={seat.itemId} />
        </ActionForm></>)}
    {edit && <details className="how seat-edit" open={seat.undecided}>
      <summary>{seat.outcome ? `Change ${name}` : `Decide ${name}`}</summary>
      <ActionForm key={`${seat.updatedAt}`} action={setItemAction} label={`Save ${name}`} working="Saving…" toastText={`${seat.office} saved.`}>
        <div className="form">
          <input type="hidden" name="plan" value={planId} /><input type="hidden" name="office" value={seat.officeId} /><input type="hidden" name="seat" value={seat.seat} /><input type="hidden" name="version" value={seat.updatedAt ?? ''} />
          <ChoiceFields id={id} legend={`Next year’s ${name}`} name="outcome" initial={choice === 'person' || choice === 'kept' || choice === 'vacant' ? choice : 'kept'} emailName="email" emailValue="person" initialEmail={seat.email ?? ''}
            emailLabel="Their email address" emailHint={confirmed ? 'Check it carefully: a wrong address gives the office to somebody else. They are sent a welcome email.' : 'Check it carefully: a wrong address gives the office to somebody else.'}
            choices={[
              { value: 'kept', label: `${seat.holder ?? 'The present holder'} stays`, hint: seat.holder ? undefined : 'Nobody holds it now.', disabled: !seat.holder },
              { value: 'person', label: 'Another person' },
              { value: 'vacant', label: 'Leave it empty' },
            ]} />
        </div>
      </ActionForm>
    </details>}
  </li>
}

/** Choose a planned Installation meeting to follow. */
export function LinkMeeting({ planId, meetings, linked, label }: { planId: string; meetings: Meeting[]; linked: string | null; label: string }) {
  return <ActionForm action={linkAction} label={label} working="Linking…" toastText="Linked.">
    <input type="hidden" name="plan" value={planId} />
    <Field label="Installation meeting" hint="From the calendar: planned, and still to come. The officers take effect when it is due to end."><select name="meeting" defaultValue={linked ?? ''} required>
      <option value="" disabled>Choose a meeting</option>
      {meetings.map((m) => <option key={m.id} value={m.id}>{m.title ?? 'Installation'}: {meetingWhen(m)}</option>)}
    </select></Field>
  </ActionForm>
}

/** The cancel form. Needs a reason from the Administrator. */
export const CancelPlan = ({ planId, children }: { planId: string; children?: ReactNode }) => <ActionForm action={cancelPlanAction} label="Cancel the Installation" working="Cancelling…" tone="danger">
  <input type="hidden" name="plan" value={planId} />{children}
  <Field label="Reason" hint="Optional, at most 200 characters. Needed if you are the Administrator."><input name="reason" maxLength={200} /></Field>
</ActionForm>

/** The button that makes the Installation take effect now. */
export const CompleteNow = ({ planId }: { planId: string }) => <ActionForm action={completeNowAction} label="Make it take effect now" working="Completing…" tone="danger"><input type="hidden" name="plan" value={planId} /></ActionForm>
