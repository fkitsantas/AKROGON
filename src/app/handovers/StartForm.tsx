'use client'
import { useActionState, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Choice } from '../../modules/transfers/choices'
import { INVITE_DAYS } from '../../modules/transfers/policy'
import { ActionButton } from '../_ui/ActionButton'
import { Field, Notice, Sheet } from '../_ui/parts'
import { startAction, type Result } from './actions'

const long = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { dateStyle: 'long', timeZone: 'UTC' })

// The form that starts a handover, with what will happen written under it and changing as the choices change. The preview only repeats what the engine
// will do (choices.ts reads the same rules); the engine decides again when the button is pressed. Without JavaScript the preview shows the first
// office, the date box is always there, and the page after the button shows exactly who was asked.
export function StartForm({ choices, smtp, office: wanted }: { choices: Choice[]; smtp: boolean; office?: string }) {
  const [state, run] = useActionState<Result, FormData>(startAction, {})
  const first = choices.find((c) => c.officeId === wanted) ?? choices[0]
  const [officeId, setOfficeId] = useState(first?.officeId ?? '')
  const [seat, setSeat] = useState(1)
  const [email, setEmail] = useState('')
  const [when, setWhen] = useState<'now' | 'date'>('now')
  const [date, setDate] = useState('')
  const js = useSyncExternalStore(() => () => {}, () => true, () => false) // false while the server draws it, and without script
  const message = useRef<HTMLParagraphElement>(null)
  const last = useRef(state)
  useEffect(() => {
    if (last.current === state) return
    last.current = state
    if (state.error) { const box = state.field ? document.getElementById(`ha-${state.field}`) : null; (box ?? message.current)?.focus(); return }
    if (state.ok && state.id) window.location.assign(`/handovers/${state.id}`)
  }, [state])
  const seats = choices.filter((c) => c.officeId === officeId)
  const pick = seats.find((c) => c.seat === seat) ?? seats[0]
  const offices = choices.filter((c) => c.seat === 1)
  if (!pick) return <Notice tone="warn" label="No office to hand over.">There is no office that can be handed over yet. Add offices first.</Notice>
  const mark = (c: Choice) => (c.holder ? `held by ${c.holder}` : 'vacant')
  const typed = email.trim() || 'the new holder'
  const when_ = when === 'date' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null
  return <form action={run}>
    <div className="form">
      <Field id="ha-office" label="Office" hint="The office whose holder changes.">
        <select name="office" value={officeId} onChange={(e) => { setOfficeId(e.target.value); setSeat(1) }}>
          {offices.map((o) => <option key={o.officeId} value={o.officeId}>{o.office}{o.seats === 1 ? ` (${mark(o)})` : ''}</option>)}
        </select>
      </Field>
      {seats.length > 1
        ? <Field id="ha-seat" label="Seat" hint={`${pick.office} has ${pick.seats} seats. Choose the one that changes hands.`}>
          <select name="seat" value={pick.seat} onChange={(e) => setSeat(Number(e.target.value))}>
            {seats.map((c) => <option key={c.seat} value={c.seat}>Seat {c.seat} ({mark(c)})</option>)}
          </select>
        </Field>
        : <input type="hidden" name="seat" value="1" />}
      <Field id="ha-email" label="The new holder's email address" hint="They sign in with this address to accept. It must be their own." error={state.field === 'email' ? state.error : undefined}>
        <input name="email" type="email" required maxLength={120} autoComplete="off" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <fieldset>
        <legend>When does the office change hands?</legend>
        <div className="pick">
          <label><input type="radio" name="when" value="now" checked={when === 'now'} onChange={() => { setWhen('now'); setDate('') }} />As soon as everything is approved and accepted</label>
          <label><input type="radio" name="when" value="date" checked={when === 'date'} onChange={() => setWhen('date')} />On a date</label>
        </div>
      </fieldset>
      <div hidden={js && when !== 'date'}>
        <Field id="ha-date" label="Date" hint="Leave it empty to hand over as soon as everything is approved and accepted." error={state.field === 'date' ? state.error : undefined}>
          <input name="date" type="date" value={date} onChange={(e) => { setDate(e.target.value); if (e.target.value) setWhen('date') }} />
        </Field>
      </div>
    </div>

    <Sheet title="What will happen" id="ha-plan">
      <ol>
        <li>{pick.approvers.length === 1 ? 'This person is asked' : 'These people are asked'} to approve first: {pick.approvers.join('; ')}. Nobody is emailed before that.{pick.adminMayJoin && ' You may not hold every permission this seat gives, so an Administrator is probably asked too.'}</li>
        <li>When every approval is given, an invitation is emailed to {typed}. The link works for {INVITE_DAYS} days, and you can send it again.</li>
        <li>They sign in with that address and accept. Accepting gives no access yet.</li>
        <li>{when_ ? `On ${long(when_)}, if everything is approved and accepted by then, the office changes hands by itself.` : 'As soon as it is approved and accepted, the office changes hands by itself, with no further press. You can also complete it earlier with Complete now.'}</li>
        <li>{pick.holder ? `At that moment ${pick.holder} loses access to ${pick.office} and ${typed} gains it.` : `${pick.office} is vacant now, so nobody loses access.`} The office keeps its records, tasks and history.</li>
      </ol>
      <p>Until then nothing changes: {pick.holder ? `${pick.holder} keeps` : 'the seat stays as it is'}. You can cancel it at any time before.</p>
    </Sheet>
    {!smtp && <Notice tone="warn" label="Email is not set up.">The invitation cannot be sent until the Administrator sets up email in Settings. You can still start the handover and the approvals.</Notice>}
    {pick.openId && <Notice tone="warn" label="Already open.">This seat already has a handover. <a href={`/handovers/${pick.openId}`}>Open it</a>, or cancel it, before you start another.</Notice>}

    <div className="acts">
      <ActionButton working="Starting…">Start the handover and ask for approval</ActionButton>
      <p role="status" tabIndex={-1} ref={message} aria-live={state.error ? 'off' : undefined} className={state.error ? 'say bad' : state.ok ? 'say ok' : 'say'}>
        {state.error && state.field === undefined && <><b>Problem: </b>{state.error}{state.id && <> <a href={`/handovers/${state.id}`}>Open the handover</a></>}</>}
        {state.error && state.field !== undefined && <><b>Problem: </b>Please correct the box named above.</>}
        {!state.error && state.ok && <>{state.ok} Opening it… <a href={`/handovers/${state.id}`}>Open the handover</a></>}
      </p>
    </div>
  </form>
}
