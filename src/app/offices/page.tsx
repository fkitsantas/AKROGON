import { Members } from '../_ui/Members'
import { personMay } from '../../modules/offices/guard'
import { listOffices } from '../../modules/offices/service'
import { addDefaultOfficesAction, createOfficeAction, moveOfficeAction } from './actions'
import { ActionForm } from './forms'

export const dynamic = 'force-dynamic'


export default async function Offices() {
  if (!(await personMay('offices.view'))) return <Members title="Offices" current="/offices"><h1>Offices</h1><p><a href="/sign-in">Sign in first</a>, then come back to this page. Only someone who holds an office that may see the offices can open it.</p></Members>
  const offices = await listOffices()
  const manage = await personMay('offices.manage')
  return <Members title="Offices" current="/offices">
    <h1>Offices</h1>
    <p>An office belongs to the lodge, not to the person who holds it now. People come and go; the office, and what it did, stay.</p>
    {offices.length === 0 ? <p>There are no offices yet.</p> : <ul>
      {offices.map((o, i) => <li key={o.id}>
        <a href={`/offices/${o.id}`}>{o.name}</a>{o.archived && ' (archived)'}
        <br /><small>{o.holders.length ? `Held by ${o.holders.join(', ')}` : 'Vacant'}{o.seats > 1 ? `, ${o.seats} seats` : ''}{o.deputies ? `, ${o.deputies} ${o.deputies === 1 ? 'deputy' : 'deputies'}` : ''}</small>
        {manage && !o.archived && <>
          {i > 0 && <ActionForm action={moveOfficeAction} label={`Move ${o.name} up`}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="direction" value="up" /></ActionForm>}
          {i < offices.filter((x) => !x.archived).length - 1 && <ActionForm action={moveOfficeAction} label={`Move ${o.name} down`}><input type="hidden" name="id" value={o.id} /><input type="hidden" name="direction" value="down" /></ActionForm>}
        </>}
      </li>)}
    </ul>}
    {manage ? <>
      <h2>Add the starting set</h2>
      <p>Adds the usual offices of a Craft lodge that are not here yet (22 in all, from Worshipful Master to Lodge Preceptor), with the permissions that Akrogon can enforce today. Offices that exist, or that you renamed or archived, are left alone. If you have not moved any office yourself, they are put in the usual order; otherwise the new ones go to the end. You can change everything afterwards.</p>
      <ActionForm action={addDefaultOfficesAction} label="Add the starting set" />
      <h2>Add an office</h2>
      <ActionForm action={createOfficeAction} label="Add the office">
        <p><label>Name<input name="name" required maxLength={120} /></label></p>
        <p><label>Seats (how many people hold it at once)<input name="seats" type="number" min={1} max={20} defaultValue={1} required /></label></p>
        <p><label>What it is for (optional)<textarea name="description" rows={3} maxLength={2000} style={{ display: 'block', width: '100%', boxSizing: 'border-box' }} /></label></p>
      </ActionForm>
    </> : <p>Only someone who may manage offices can change them.</p>}
    <p><a href="/audit">History</a> · <a href="/settings">Settings</a></p>
  </Members>
}
