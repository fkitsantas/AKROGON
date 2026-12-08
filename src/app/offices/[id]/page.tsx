import { Members } from '../../_ui/Members'
import { LABELS, PERMISSIONS } from '../../../modules/offices/permissions'
import { officeAdmin, workspace } from '../../../modules/workspace/service'
import { archiveOfficeAction, assignPersonAction, editOfficeAction, endAssignmentAction, setPermissionsAction, setSeatsAction } from '../actions'
import { ActionForm } from '../forms'
import { addTaskAction, completeTaskAction, editTaskAction, reopenTaskAction } from './actions'

export const dynamic = 'force-dynamic'

const day = (value: string) => new Date(value).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'UTC' })
const area = { display: 'block', width: '100%', boxSizing: 'border-box' } as const

const time = (value: string) => new Date(value).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'
const show = (value: unknown) => (value === null || value === '' ? 'nothing' : String(value))
const HANDOVER: Record<string, string> = {
  draft: 'Draft: nothing has been sent', awaiting_approval: 'Waiting for approval', invited: 'Invitation sent, waiting for the new holder',
  accepted: 'Accepted, not yet completed', expired: 'The invitation has expired',
}
const refusal = (error: { code?: string; message?: string }) => error.code === 'NOT_FOUND' ? 'notfound' : error.message === 'FORBIDDEN' ? 'forbidden' : null

export default async function OfficePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ history?: string }> }) {
  const { id } = await params
  const { history: cursor } = await searchParams
  // The service decides who may see the page: a holder of this office, or someone who may see the offices. Nothing is drawn for anyone it refuses.
  let view: Awaited<ReturnType<typeof workspace>> | null = null, problem: string | null = null
  try { view = await workspace(id, cursor) } catch (error) {
    const code = (error as { code?: string }).code
    problem = code === 'BAD_INPUT' ? 'cursor' : refusal(error as Error)
    if (!problem) throw error
  }
  if (problem === 'cursor') view = await workspace(id)
  if (!view) return problem === 'notfound'
    ? <Members title="Office" current="/offices"><h1>Office</h1><p>There is no such office. <a href="/offices">Back to the offices</a>.</p></Members>
    : <Members title="Office" current="/offices"><h1>Office</h1><p><a href="/sign-in">Sign in first</a>, then come back to this page.</p></Members>
  const admin = view.can.viewOffices ? await officeAdmin(id, view.can.addresses) : null
  const { office, can } = view
  const manage = !!admin && can.manageOffices && !office.archived
  const hidden = <input type="hidden" name="id" value={office.id} />
  const mine = <input type="hidden" name="office" value={office.id} />
  return <Members title="Office" current="/offices">
    {view.can.viewOffices && <p><a href="/offices">All offices</a></p>}
    <h1>{office.name}{office.archived && ' (archived)'}</h1>
    {office.description && <p style={{ whiteSpace: 'pre-wrap' }}>{office.description}</p>}
    {office.responsibilities && <><h2>Responsibilities</h2><p style={{ whiteSpace: 'pre-wrap' }}>{office.responsibilities}</p></>}
    {admin?.office.fixed && <p>This is the Administrator office. Its name and the holder&apos;s permissions are fixed, it cannot be archived, and its last holder cannot be ended.</p>}
    <p>Tasks and history belong to the office. They stay when the holder changes.</p>

    <h2>Who holds it now</h2>
    {admin ? <>
      <p>{admin.office.seats === 1 ? 'One seat.' : `${admin.office.seats} seats.`}</p>
      {admin.active.length === 0 ? <p>Nobody: the office is vacant.</p> : <ul>
        {admin.active.map((a) => <li key={a.id}>
          {a.email}, {a.capacity === 'holder' ? 'holder' : 'deputy'}{office.seats > 1 ? `, seat ${a.seat}` : ''}, since {day(a.from)}
          {manage && <ActionForm action={endAssignmentAction} label={`End the assignment of ${a.email}`}><input type="hidden" name="assignment" value={a.id} /></ActionForm>}
        </li>)}
      </ul>}
      {manage && <>
        <h3>Assign a person</h3>
        <p>The person signs in with this address to use the office. Check that it is a personal address.</p>
        <ActionForm action={assignPersonAction} label="Assign">
          {hidden}
          <p><label>Email address<input name="email" type="email" required maxLength={120} autoComplete="off" /></label></p>
          <p><label>As<select name="capacity"><option value="holder">Holder</option><option value="deputy">Deputy</option></select></label></p>
          <p><label>Seat<input name="seat" type="number" min={1} max={office.seats} defaultValue={1} required /></label></p>
        </ActionForm>
      </>}
    </> : view.holders.length === 0 ? <p>Nobody: the office is vacant.</p> : <p>{view.holders.length === 1 ? 'One person holds it.' : `${view.holders.length} people hold it.`}</p>}
    {can.present && !admin && view.holders.length > 0 && <ul>{view.holders.map((h) => <li key={h.seat}>Held by {h.email}, since {day(h.since)}</li>)}</ul>}
    {view.openHandover && <p>A handover of this office is open: {HANDOVER[view.openHandover.status] ?? view.openHandover.status}.{view.openHandover.to && <> The new holder will be {view.openHandover.to}.</>} <a href={`/transfers/${view.openHandover.id}`}>Open the handover</a></p>}

    {view.tasks && <section aria-labelledby="tasks">
      <h2 id="tasks">Tasks</h2>
      {view.tasks.length === 0 ? <p>There are no tasks yet.</p> : <ul>
        {view.tasks.map((t) => <li key={t.id}>
          <p><strong>{t.title}</strong>{t.done ? ' (done' + (t.completedAt ? ` on ${day(t.completedAt)}` : '') + ')' : t.dueAt ? ` (due ${day(t.dueAt)})` : ''}</p>
          {t.notes && <p style={{ whiteSpace: 'pre-wrap' }}>{t.notes}</p>}
          {!office.archived && <>
            {t.done
              ? <ActionForm action={reopenTaskAction} label={`Reopen: ${t.title}`}>{mine}<input type="hidden" name="task" value={t.id} /></ActionForm>
              : <ActionForm action={completeTaskAction} label={`Mark done: ${t.title}`}>{mine}<input type="hidden" name="task" value={t.id} /></ActionForm>}
            <details>
              <summary>Change this task</summary>
              <ActionForm action={editTaskAction} label={`Save: ${t.title}`}>
                {mine}<input type="hidden" name="task" value={t.id} /><input type="hidden" name="version" value={t.version} />
                <p><label>Title<input name="title" defaultValue={t.title} required maxLength={200} /></label></p>
                <p><label>Notes<textarea name="notes" rows={3} maxLength={2000} defaultValue={t.notes ?? ''} style={area} /></label></p>
                <p><label>Due date (optional)<input name="due" type="date" defaultValue={t.dueAt?.slice(0, 10) ?? ''} /></label></p>
              </ActionForm>
            </details>
          </>}
        </li>)}
      </ul>}
      {office.archived ? <p>This office is archived, so its tasks cannot be changed.</p> : <>
        <h3>Add a task</h3>
        <ActionForm action={addTaskAction} label="Add the task">
          {mine}
          <p><label>Title<input name="title" required maxLength={200} /></label></p>
          <p><label>Notes (optional)<textarea name="notes" rows={3} maxLength={2000} style={area} /></label></p>
          <p><label>Due date (optional)<input name="due" type="date" /></label></p>
        </ActionForm>
      </>}
    </section>}

    {admin && <>
      <h2>What it may do</h2>
      {(['holder', 'deputy'] as const).map((capacity) => {
        const granted = admin.permissions[capacity]
        const fixed = admin.office.fixed && capacity === 'holder'
        return <section key={capacity}>
          <h3>{capacity === 'holder' ? 'The holder' : 'A deputy'}</h3>
          {!manage || fixed
            ? (granted.length ? <ul>{granted.map((p) => <li key={p}>{LABELS[p]}</li>)}</ul> : <p>Nothing yet.</p>)
            : <ActionForm action={setPermissionsAction} label={`Save the ${capacity === 'holder' ? 'holder' : 'deputy'} permissions`}>
              {hidden}<input type="hidden" name="capacity" value={capacity} />
              {PERMISSIONS.map((p) => {
                const held = admin.mayGrant.includes(p), on = granted.includes(p)
                // A permission the person does not hold is shown but cannot be changed: it is sent as it is, so that saving does not take it away.
                return <p key={p}>
                  {!held && on && <input type="hidden" name="permission" value={p} />}
                  <label><input type="checkbox" name={held ? 'permission' : undefined} value={p} defaultChecked={on} disabled={!held} /> {LABELS[p]}{!held && ' (you do not hold this yourself)'}</label>
                </p>
              })}
            </ActionForm>}
        </section>
      })}

      {manage && <>
        <h2>Change the office</h2>
        <ActionForm action={editOfficeAction} label="Save">
          {hidden}
          <p><label>Name<input name="name" defaultValue={office.name} required maxLength={120} readOnly={admin.office.fixed} /></label></p>
          <p><label>What it is for<textarea name="description" rows={3} maxLength={2000} defaultValue={office.description ?? ''} style={area} /></label></p>
          <p><label>Responsibilities<textarea name="responsibilities" rows={5} maxLength={4000} defaultValue={office.responsibilities ?? ''} style={area} /></label></p>
        </ActionForm>
        <ActionForm action={setSeatsAction} label="Save the seats">
          {hidden}
          <p><label>Seats<input name="seats" type="number" min={1} max={20} defaultValue={office.seats} required /></label></p>
        </ActionForm>
        {!admin.office.fixed && <>
          <h2>Archive</h2>
          <p>An archived office is kept with its history but can no longer be changed or held. It must have nobody in it.</p>
          <ActionForm action={archiveOfficeAction} label="Archive this office">{hidden}</ActionForm>
        </>}
      </>}

      <h2>Who held it before</h2>
      {admin.history.length === 0 ? <p>Nobody has held this office before.</p> : <ul>
        {admin.history.map((a) => <li key={a.id}>{a.email || 'A former holder'}, {a.capacity === 'holder' ? 'holder' : 'deputy'}{office.seats > 1 ? `, seat ${a.seat}` : ''}: {day(a.from)} to {a.to ? day(a.to) : 'now'}</li>)}
      </ul>}
    </>}

    {view.history && <section aria-labelledby="history">
      <h2 id="history">History of this office</h2>
      {view.history.entries.length === 0 ? <p>Nothing has been recorded about this office yet.</p> : <ul>
        {view.history.entries.map((e) => <li key={e.id}>
          {time(e.at)}: {e.actor}{e.office ? `, ${e.office}` : ''}: {e.action} on {e.recordType}
          {e.changes && Object.keys(e.changes).length > 0 && <ul>{Object.entries(e.changes).map(([name, { from, to }]) => <li key={name}>{`${name}: ${show(from)} to ${show(to)}`}</li>)}</ul>}
        </li>)}
      </ul>}
      {view.history.next && <p><a href={`/offices/${office.id}?history=${view.history.next}#history`}>Show more</a></p>}
      {cursor && <p><a href={`/offices/${office.id}#history`}>Back to the newest</a></p>}
    </section>}

    {view.pastHandovers.length > 0 && <section aria-labelledby="past">
      <h2 id="past">Past handovers</h2>
      <ul>{view.pastHandovers.map((t) => <li key={t.id}>{day(t.at)}{t.from || t.to ? `: ${t.from ?? 'nobody'} to ${t.to ?? 'nobody'}` : ''}</li>)}</ul>
    </section>}
  </Members>
}
