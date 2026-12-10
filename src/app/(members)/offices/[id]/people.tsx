// The People tab of an office: one card for each seat, former holders and past handovers.
// Display only: the assign and end dialogs appear with offices.manage and post to actions that check it again. Email addresses are shown only to those the service gave them to.

import { Dialog } from '../../../_ui/Dialog'
import { Field, Notice } from '../../../_ui/parts'
import type { officeAdmin, Workspace } from '../../../../modules/workspace/service'
import { assignPersonAction, endAssignmentAction } from '../actions'
import { ActionForm, CancelForm } from '../forms'
import { dayIn } from '../../../../platform/zone'
import { initials } from '../words'

type Admin = NonNullable<Awaited<ReturnType<typeof officeAdmin>>>

const HANDOVER: Record<string, string> = {
  draft: 'Draft: nothing has been sent', awaiting_approval: 'Waiting for approval', invited: 'Invitation sent, waiting for the new holder',
  accepted: 'Accepted, not yet completed', expired: 'The invitation has expired',
}

// Who holds the office: one card for each seat, the vacant ones too. A manager ends and assigns here, in windows over the page.
/** The People tab: one card per seat with its holder, and the handover in progress. Ending and assigning are shown only to `manage`; their actions check it. */
export function People({ view, admin, manage, dialog, here, zone }: { view: Workspace; admin: Admin | null; manage: boolean; dialog?: string; here: (dialog: string) => string; zone: string }) {
  const { office } = view
  const handover = view.openHandover
  return <section aria-labelledby="of-people" className="of-stack">
    {office.responsibilities && <section className="sheet"><h2>What it is responsible for</h2><p className="notes">{office.responsibilities}</p></section>}
    {handover && <Notice tone="info" label="A handover is open." action={(view.can.addresses || view.can.handovers) ? <a className="btn plain" id="of-handover-link" href={`/handovers/${handover.id}`}>Open the handover</a> : undefined}>{HANDOVER[handover.status] ?? 'It is in progress'}.{handover.to && <> The new holder will be {handover.to}.</>}</Notice>}
    <div className="sheet">
      <div className="top"><h2 id="of-people" tabIndex={-1}>Who holds it</h2>
        {manage && admin && <Dialog id="assign" title={`Assign a person to ${office.name}`} opener="Assign a person" open={dialog === 'assign'} href={here('assign')}>
          <ActionForm action={assignPersonAction} label="Assign" closes>
            <input type="hidden" name="id" value={office.id} />
            <Field label="Email address" hint="They sign in with this address. Use a personal address, not one shared by the lodge."><input name="email" type="email" required maxLength={120} autoComplete="off" data-first /></Field>
            <fieldset className="pick"><legend>Assign as</legend>
              <label><input type="radio" name="capacity" value="holder" defaultChecked /> <span>Holder<span className="hint">Does the office’s work and has its permissions</span></span></label>
              <label><input type="radio" name="capacity" value="deputy" /> <span>Deputy<span className="hint">Helps, and has the deputy’s permissions</span></span></label>
            </fieldset>
            {office.seats > 1
              ? <Field label="Seat number" hint="A seat already held by a holder, or by a deputy, is refused."><select name="seat" defaultValue={Math.min(...Array.from({ length: office.seats }, (_, i) => i + 1).filter((n) => !admin.active.some((a) => a.capacity === 'holder' && a.seat === n)), office.seats)}>{Array.from({ length: office.seats }, (_, i) => <option key={i} value={i + 1}>Seat {i + 1}</option>)}</select></Field>
              : <input type="hidden" name="seat" value="1" />}
          </ActionForm>
          <CancelForm />
        </Dialog>}
      </div>
      {admin ? <ul className="of-seats">
        {Array.from({ length: office.seats }, (_, i) => i + 1).map((seat) => {
          const a = admin.active.find((x) => x.capacity === 'holder' && x.seat === seat)
          return a ? <Seat key={a.id} a={a} seats={office.seats} office={office.name} manage={manage} dialog={dialog} here={here} zone={zone} />
            : <li key={`free-${seat}`} className="of-seat of-free"><span className="of-badge of-empty" aria-hidden="true" /><span className="of-who"><b>{office.seats > 1 ? `Seat ${seat} is vacant` : 'Nobody holds this office'}</b><span className="quiet">It is vacant{manage && !office.archived ? '. Use “Assign a person” to fill it' : ''}.</span></span></li>
        })}
        {admin.active.filter((a) => a.capacity === 'deputy').map((a) => <Seat key={a.id} a={a} seats={office.seats} office={office.name} manage={manage} dialog={dialog} here={here} zone={zone} />)}
      </ul> : view.holders.length === 0 ? <p className="empty">Nobody holds this office: it is vacant.</p> : view.holders[0]?.email != null
        ? <ul className="of-seats">{view.holders.map((h) => <li key={h.seat} className="of-seat"><span className="of-badge" aria-hidden="true">{initials(h.email ?? '')}</span><span className="of-who"><b>{h.email}</b><span className="quiet">Holder since {dayIn(h.since, zone)}{office.seats > 1 ? `, seat ${h.seat}` : ''}</span></span></li>)}</ul>
        : <p>{view.holders.length === 1 ? 'One person holds it.' : `${view.holders.length} people hold it.`}</p>}
      <p className="quiet">Tasks and history belong to the office. They stay when the holder changes.</p>
    </div>
    {admin && admin.history.length > 0 && <details className="of-fold sheet"><summary>Who held it before ({admin.history.length})</summary>
      <ul className="of-before">{admin.history.map((a) => <li key={a.id}>{a.email || 'A former holder'}, {a.capacity === 'holder' ? 'holder' : 'deputy'}{office.seats > 1 ? `, seat ${a.seat}` : ''}: {dayIn(a.from, zone)} to {a.to ? dayIn(a.to, zone) : 'now'}</li>)}</ul>
    </details>}
    {view.pastHandovers.length > 0 && <details className="of-fold sheet"><summary>Past handovers ({view.pastHandovers.length})</summary>
      <ul className="of-before">{view.pastHandovers.map((t) => <li key={t.id}>{dayIn(t.at, zone)}{t.from || t.to ? `: ${t.from ?? 'nobody'} to ${t.to ?? 'nobody'}` : ''}</li>)}</ul>
    </details>}
  </section>
}

/** One holder or deputy and the dialog to end their assignment. */
function Seat({ a, seats, office, manage, dialog, here, zone }: { a: Admin['active'][number]; seats: number; office: string; manage: boolean; dialog?: string; here: (dialog: string) => string; zone: string }) {
  const id = `end-${a.id}`
  return <li className="of-seat">
    <span className="of-badge" aria-hidden="true">{initials(a.email)}</span>
    <span className="of-who"><b>{a.email.replace('@', '@\u200b')}</b><span className="quiet">{a.capacity === 'holder' ? 'Holder' : 'Deputy'} since {dayIn(a.from, zone)}{seats > 1 ? `, seat ${a.seat}` : ''}</span></span>
    {manage && <Dialog id={id} title={`End ${a.email} as ${office}?`} opener={`End ${a.email}`} short="End" open={dialog === id} href={here(id)}>
      <p>They lose this office’s permissions at once. It stays in the history.</p>
      <ActionForm action={endAssignmentAction} label={`End the assignment of ${a.email}`} tone="danger" closes then={['of-people']}>
        <input type="hidden" name="assignment" value={a.id} />
      </ActionForm>
      <CancelForm label="Keep them" first />
    </Dialog>}
  </li>
}
