import { personMay } from '../../../modules/offices/guard'
import { LABELS, PERMISSIONS } from '../../../modules/offices/permissions'
import { getOffice } from '../../../modules/offices/service'
import { archiveOfficeAction, assignPersonAction, editOfficeAction, endAssignmentAction, setPermissionsAction, setSeatsAction } from '../actions'
import { ActionForm } from '../forms'

export const dynamic = 'force-dynamic'
export const metadata = { title: 'Office' }
const day = (value: string) => new Date(value).toLocaleDateString('en-GB', { dateStyle: 'medium', timeZone: 'UTC' })
const area = { display: 'block', width: '100%', boxSizing: 'border-box' } as const

export default async function OfficePage({ params }: { params: Promise<{ id: string }> }) {
  if (!(await personMay('offices.view'))) return <main><h1>Office</h1><p><a href="/sign-in">Sign in first</a>, then come back to this page.</p></main>
  const { id } = await params
  const data = await getOffice(id).catch((error: { code?: string }) => { if (error.code === 'NOT_FOUND') return null; throw error })
  if (!data) return <main><h1>Office</h1><p>There is no such office. <a href="/offices">Back to the offices</a>.</p></main>
  const { office, permissions, active, history, mayGrant } = data
  const manage = (await personMay('offices.manage')) && !office.archived
  const hidden = <input type="hidden" name="id" value={office.id} />
  return <main>
    <p><a href="/offices">All offices</a></p>
    <h1>{office.name}{office.archived && ' (archived)'}</h1>
    {office.description && <p style={{ whiteSpace: 'pre-wrap' }}>{office.description}</p>}
    {office.responsibilities && <><h2>Responsibilities</h2><p style={{ whiteSpace: 'pre-wrap' }}>{office.responsibilities}</p></>}
    {office.fixed && <p>This is the Administrator office. Its name and the holder&apos;s permissions are fixed, it cannot be archived, and its last holder cannot be ended.</p>}

    <h2>Who holds it now</h2>
    <p>{office.seats === 1 ? 'One seat.' : `${office.seats} seats.`}</p>
    {active.length === 0 ? <p>Nobody: the office is vacant.</p> : <ul>
      {active.map((a) => <li key={a.id}>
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

    <h2>What it may do</h2>
    {(['holder', 'deputy'] as const).map((capacity) => {
      const granted = permissions[capacity]
      const fixed = office.fixed && capacity === 'holder'
      return <section key={capacity}>
        <h3>{capacity === 'holder' ? 'The holder' : 'A deputy'}</h3>
        {!manage || fixed
          ? (granted.length ? <ul>{granted.map((p) => <li key={p}>{LABELS[p]}</li>)}</ul> : <p>Nothing yet.</p>)
          : <ActionForm action={setPermissionsAction} label={`Save the ${capacity === 'holder' ? 'holder' : 'deputy'} permissions`}>
            {hidden}<input type="hidden" name="capacity" value={capacity} />
            {PERMISSIONS.map((p) => {
              const mine = mayGrant.includes(p), on = granted.includes(p)
              // A permission the person does not hold is shown but cannot be changed: it is sent as it is, so that saving does not take it away.
              return <p key={p}>
                {!mine && on && <input type="hidden" name="permission" value={p} />}
                <label><input type="checkbox" name={mine ? 'permission' : undefined} value={p} defaultChecked={on} disabled={!mine} /> {LABELS[p]}{!mine && ' (you do not hold this yourself)'}</label>
              </p>
            })}
          </ActionForm>}
      </section>
    })}

    {manage && <>
      <h2>Change the office</h2>
      <ActionForm action={editOfficeAction} label="Save">
        {hidden}
        <p><label>Name<input name="name" defaultValue={office.name} required maxLength={120} readOnly={office.fixed} /></label></p>
        <p><label>What it is for<textarea name="description" rows={3} maxLength={2000} defaultValue={office.description ?? ''} style={area} /></label></p>
        <p><label>Responsibilities<textarea name="responsibilities" rows={5} maxLength={4000} defaultValue={office.responsibilities ?? ''} style={area} /></label></p>
      </ActionForm>
      <ActionForm action={setSeatsAction} label="Save the seats">
        {hidden}
        <p><label>Seats<input name="seats" type="number" min={1} max={20} defaultValue={office.seats} required /></label></p>
      </ActionForm>
      {!office.fixed && <>
        <h2>Archive</h2>
        <p>An archived office is kept with its history but can no longer be changed or held. It must have nobody in it.</p>
        <ActionForm action={archiveOfficeAction} label="Archive this office">{hidden}</ActionForm>
      </>}
    </>}

    <h2>History</h2>
    {history.length === 0 ? <p>Nobody has held this office before.</p> : <ul>
      {history.map((a) => <li key={a.id}>{a.email}, {a.capacity === 'holder' ? 'holder' : 'deputy'}{office.seats > 1 ? `, seat ${a.seat}` : ''}: {day(a.from)} to {a.to ? day(a.to) : 'now'}</li>)}
    </ul>}
    <p><a href="/audit">The history of all changes</a></p>
  </main>
}
