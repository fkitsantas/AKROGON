import { Empty, Field } from '../../../_ui/parts'
import type { SharingView } from '../../../../modules/mailbox/grants'
import { ActionForm } from '../forms'
import { endGrantAction, grantMailboxAction } from './mailbox-actions'

const LEVELS = [[1, 'Read: see the shared mail'], [2, 'Draft: also write replies for approval'], [3, 'Send: also approve and send']] as const

// Which other offices of the body may use this office's mailboxes, and how far. Display only: the service checks that the person manages the mailbox, again on every action.
// Private threads and the levels of others stay with the owning office. Without script every button is a plain form.
export function Sharing({ view, old }: { view: SharingView; old: boolean }) {
  return <section aria-labelledby="of-sharing" className="of-stack">
    <h2 id="of-sharing">Sharing the mailbox</h2>
    <p className="quiet">An office of the same body can be given a level in a mailbox: read, draft or send. The Assistant Secretary, for example, can draft replies that the Secretary approves. A level lasts only while the office is held, and you can end it at any time.{old && ' Giving or ending one needs a sign-in from the last 15 minutes.'}</p>
    {view.mailboxes.map((m) => <div key={m.id} className="of-stack">
      <h3>{m.address}</h3>
      {m.grants.length === 0 ? <Empty>This mailbox is not shared with any other office.</Empty> : <ul className="rows">{m.grants.map((g) => <li key={g.officeId}>
        <span><b>{g.officeName}</b><span className="quiet">{LEVELS.find(([n]) => n === g.level)?.[1]}</span></span>
        <ActionForm action={endGrantAction} label={`End: ${g.officeName}`} tone="danger"><input type="hidden" name="mailbox" value={m.id} /><input type="hidden" name="office" value={g.officeId} /></ActionForm>
      </li>)}</ul>}
      <ActionForm action={grantMailboxAction} label="Give or change a level">
        <input type="hidden" name="mailbox" value={m.id} />
        <Field label="Office" id={`sh-office-${m.id}`}><select id={`sh-office-${m.id}`} name="office" required defaultValue=""><option value="" disabled>Choose an office</option>{view.offices.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>
        <Field label="Level" id={`sh-level-${m.id}`}><select id={`sh-level-${m.id}`} name="level" defaultValue="1">{LEVELS.map(([n, text]) => <option key={n} value={n}>{text}</option>)}</select></Field>
      </ActionForm>
    </div>)}
  </section>
}
